// Aer's host for the Chromium build. Chromium itself is only a browser; the
// parts of Aer that need a real program around them (the agent, and in time
// terminals, tasks and the rest) run here, in the same code the Electron
// build uses.
//
// The host starts the browser and holds its debugging pipe: a private channel
// between the two processes, not a port, so nothing else on the machine can
// drive the browser through it. Over that channel it answers the shell's
// calls and works in the browser's tabs.
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { AgentTask, makeClient, type AgentEvent, type Effort } from "../main/agent";
import { ClaudeCodeTask } from "../main/claude-code";
import { recall, remember } from "../main/memory";
import { TerminalActivity } from "../main/terminal-activity";
import * as pty from "node-pty";
import { GUIDE } from "./card-guide";
import { siteLayer } from "./sites";
import { holeLayer } from "./hole";
import { type Build, confirmStarted, dataDir, fetchUpdate, readJson } from "./update";
import { launcherName, writeLauncher, arcSidebarFile, readArc, connectClaude, createTask, diffOf, fetchFavicon, removeTask, ZAP_JS } from "../main/work";

const WINDOWS = process.platform === "win32";
const MAC = process.platform === "darwin";
// Whether a command is on the path.
const FIND = WINDOWS ? "where" : "which";
const option = (name: string, fallback = "") => {
  const at = process.argv.indexOf("--" + name);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const chrome = option("chrome", process.env.AER_CHROME ?? "F:\\aer-chromium\\chromium\\src\\out\\Aer\\chrome.exe");
const shellDir = path.resolve(option("shell", path.join(__dirname, "chromium")));
const profile = path.resolve(option("user-data-dir", path.join(dataDir(), "Chromium")));
// The blocker of ads and trackers Aer comes with, if it has been fetched
// (node chromium/fetch-blocker.mjs).
const blocker = path.resolve(option("blocker", process.env.AER_BLOCKER ?? path.join(__dirname, "..", "vendor", "blocker")));
const data = path.join(profile, "aer-host");
fs.mkdirSync(data, { recursive: true });

// ---- the channel to the browser

const browser = spawn(
  chrome,
  [`--user-data-dir=${profile}`, `--aer-shell=${shellDir}`, "--remote-debugging-pipe", "--enable-features=OverlayScrollbar,FluentOverlayScrollbar", ...(fs.existsSync(path.join(blocker, "manifest.json")) ? [`--aer-blocker=${blocker}`] : []), "--no-first-run", "--no-default-browser-check", ...process.argv.slice(2).filter(a => a.startsWith("--pass=")).map(a => a.slice(7)), ...process.argv.slice(2).filter(a => /^https?:/.test(a))],
  { stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"] },
);
// Restarting to take an update: the browser is closed first, so the next one finds the profile free.
let restarting = false;
browser.on("exit", code => {
  if (restarting && process.env.AER_LAUNCHER) spawn(process.env.AER_LAUNCHER, [], { detached: true, stdio: "ignore" }).unref();
  process.exit(code ?? 0);
});
const toBrowser = browser.stdio[3] as NodeJS.WritableStream;
const fromBrowser = browser.stdio[4] as NodeJS.ReadableStream;

type Answer = { result?: any; error?: { message: string } };
let nextCall = 1;
const calls = new Map<number, (answer: Answer) => void>();
const listeners = new Set<(method: string, params: any, session?: string) => void>();

function cdp(method: string, params: object = {}, session?: string): Promise<any> {
  return new Promise((ok, fail) => {
    const id = nextCall++;
    calls.set(id, answer => (answer.error ? fail(new Error(method + ": " + answer.error.message)) : ok(answer.result)));
    toBrowser.write(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }) + "\0");
  });
}

let pending = Buffer.alloc(0);
fromBrowser.on("data", (chunk: Buffer) => {
  pending = Buffer.concat([pending, chunk]);
  for (let end = pending.indexOf(0); end >= 0; end = pending.indexOf(0)) {
    const message = JSON.parse(pending.subarray(0, end).toString("utf8"));
    pending = pending.subarray(end + 1);
    if (message.id) {
      calls.get(message.id)?.(message);
      calls.delete(message.id);
    } else for (const listener of listeners) listener(message.method, message.params, message.sessionId);
  }
});

// ---- tabs, by the browser's own id for each

type Page = { target: string; session: string; url: string; title: string; bound?: boolean };
const TERMINAL = "chrome://aer/terminal.html";
const REVIEW = "chrome://aer/diff.html";
// A terminal's page talks to the host the way the shell does.
const bindTerminal = (page: Page) => {
  if (page.bound || !(page.url.startsWith(TERMINAL) || page.url.startsWith(REVIEW))) return;
  page.bound = true;
  void cdp("Runtime.enable", {}, page.session).then(() => cdp("Runtime.addBinding", { name: "aerHost" }, page.session)).catch(() => {});
};
const pages = new Map<string, Page>();
let shell: Page | null = null;

listeners.add((method, params) => {
  if (method === "Target.attachedToTarget" && params.targetInfo.type === "page") {
    const page: Page = { target: params.targetInfo.targetId, session: params.sessionId, url: params.targetInfo.url, title: params.targetInfo.title };
    pages.set(page.target, page);
    if (page.url.startsWith("chrome://aer/index.html")) void adoptShell(page);
    bindTerminal(page);
    void dress(page);
  }
  if (method === "Target.targetInfoChanged") {
    const page = pages.get(params.targetInfo.targetId);
    if (page) Object.assign(page, { url: params.targetInfo.url, title: params.targetInfo.title });
    if (page && !shell && page.url.startsWith("chrome://aer/index.html")) void adoptShell(page);
    if (page) bindTerminal(page);
  }
  if (method === "Target.detachedFromTarget") {
    for (const [id, page] of pages)
      if (page.session === params.sessionId) {
        pages.delete(id);
        endShell(id);
        sites.gone(id);
        holes.gone(id);
      }
    if (shell?.session === params.sessionId) shell = null;
  }
});

const agentTabs = new Set<string>(); // the tabs agents may reach, by target

// What Aer puts into a page of the web: the person's boost, and the site's own
// frontend. Unless the page is watched the browser gives them to the first
// document only, and has forgotten them by the next.
async function dress(page: Page) {
  if (page.url.startsWith("chrome://aer/")) return;
  if (agentTabs.has(page.target)) void drive(page);
  await cdp("Page.enable", {}, page.session).catch(() => {});
  void boostPage(page);
  void sites.begin(page).then(() => holes.begin(page)).catch(() => {});
}

const evaluate = async (page: Page, expression: string) => {
  const done = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, page.session);
  if (done.exceptionDetails) throw new Error(done.exceptionDetails.exception?.description ?? done.exceptionDetails.text);
  return done.result.value;
};

// ---- the shell's calls

async function adoptShell(page: Page) {
  shell = page;
  await cdp("Runtime.enable", {}, page.session);
  await cdp("Runtime.addBinding", { name: "aerHost" }, page.session);
  // What the shell had to say before there was anyone to hear it.
  await evaluate(page, "window.aerBridge?.hosted?.()").catch(() => {});
  sites.all();
  watchForUpdates();
}

// An installed Aer asks now and then whether a newer build has been published,
// fetches it, and tells the shell. Nothing restarts by itself: terminals and
// agents in tabs would be lost.
let watching = false;
function watchForUpdates() {
  const running = readJson<Build>(path.join(__dirname, "build.json"));
  if (watching || !process.env.AER_PACKAGED || !running) return;
  watching = true;
  // The shell is up, so this build is no longer on trial.
  confirmStarted(running);
  const check = () =>
    fetchUpdate(running)
      .then(ready => ready && tellShell("update:ready", ready.stamp))
      .catch(error => console.error("Looking for an update:", error instanceof Error ? error.message : error));
  setTimeout(check, 4000);
  setInterval(check, Number(process.env.AER_UPDATE_EVERY) || 120_000);
}

const tellShell = (channel: string, payload: unknown) => shell && void evaluate(shell, `window.aerBridge && aerBridge.emit(${JSON.stringify(channel)}, ${JSON.stringify(payload ?? null)})`).catch(() => {});

// ---- the sites' own frontends, drawn by the shell as cards and panels

const frontends = path.join(__dirname, "sites.js");
const program = fs.existsSync(frontends) ? fs.readFileSync(frontends, "utf8") : "";
const sites = siteLayer({ cdp, listeners, pages, front: () => front, beside: () => beside, tell: tellShell, data, program });
const holes = holeLayer({ cdp, listeners, pages, program });

listeners.add(async (method, params, session) => {
  if (method !== "Runtime.bindingCalled" || params.name !== "aerHost") return;
  const { id, channel, payload } = JSON.parse(params.payload) as { id: number; channel: string; payload: any };
  if (session !== shell?.session) {
    const page = [...pages.values()].find(p => p.session === session);
    if (page?.url.startsWith(REVIEW) && channel === "diff:get") {
      const options = terminalOptions.get(await tabOfPage(page)) ?? {};
      const found = await diffOf(options.cwd, options.base);
      return void evaluate(page, `aerPageReply(${id}, ${JSON.stringify(found)})`).catch(() => {});
    }
    if (page?.url.startsWith(TERMINAL)) void fromTerminal(page, channel, payload).catch(error => console.error("aer host:", channel, error));
    return;
  }
  void Promise.resolve()
    .then(() => fromShell(channel, payload))
    .catch(error => (console.error("aer host:", channel, error), null))
    .then(value => id && shell && evaluate(shell, `aerBridge.reply(${id}, ${JSON.stringify(value ?? null)})`).catch(() => {}));
});

// ---- boosts: a site's own extra style, kept per site and put into its pages

const boostFile = path.join(data, "boosts.json");
let boosts: Record<string, string> = {};
try {
  boosts = JSON.parse(fs.readFileSync(boostFile, "utf8"));
} catch {
  // None yet.
}
const boostScript = () => `(() => {
  const css = (${JSON.stringify(boosts)})[location.hostname] || "";
  const put = () => {
    let style = document.getElementById("aer-boost");
    if (!css) return void style?.remove();
    if (!style) {
      style = document.createElement("style");
      style.id = "aer-boost";
      (document.head || document.documentElement).append(style);
    }
    style.textContent = css;
  };
  // This runs before the page has anything in it, so it waits for the first element.
  if (document.documentElement) put();
  else new MutationObserver((_, watcher) => document.documentElement && (watcher.disconnect(), put())).observe(document, { childList: true });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", put);
})()`;
const boostIds = new Map<string, string>(); // by session, the script each page starts with
async function boostPage(page: Page) {
  if (page.url.startsWith("chrome://")) return;
  const old = boostIds.get(page.session);
  if (old) await cdp("Page.removeScriptToEvaluateOnNewDocument", { identifier: old }, page.session).catch(() => {});
  const made = await cdp("Page.addScriptToEvaluateOnNewDocument", { source: boostScript() }, page.session).catch(() => null);
  if (made) boostIds.set(page.session, made.identifier);
  await evaluate(page, boostScript()).catch(() => {});
}
function setBoost(site: string, css: string) {
  if (css.trim()) boosts[site] = css;
  else delete boosts[site];
  fs.writeFileSync(boostFile, JSON.stringify(boosts));
  for (const page of pages.values()) void boostPage(page);
}

// ---- terminals

const shells = new Map<string, pty.IPty>(); // by the terminal page's target
const terminalOptions = new Map<string, { cwd?: string; run?: string; base?: string }>(); // by the shell's tab id
const terminalOutput = new Map<string, string>();
const activity = new Map<string, TerminalActivity>();
const plain = (text: string) => text.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "").replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "").replace(/\x1b[@-Z\\-_]/g, "").replace(/\r(?!\n)/g, "");
const endShell = (target: string) => {
  const running = shells.get(target);
  shells.delete(target);
  activity.get(target)?.end();
  activity.delete(target);
  try {
    running?.kill();
  } catch {
    // Already gone.
  }
};
const tabOfPage = async (page: Page) => {
  for (let i = 0; i < 20 && shell; i++) {
    const id = await evaluate(shell, `aerBridge.tabOf(${JSON.stringify(page.target)})`).catch(() => null);
    if (id) return id as string;
    await new Promise(r => setTimeout(r, 150));
  }
  return "";
};

async function fromTerminal(page: Page, channel: string, payload: any) {
  const running = shells.get(page.target);
  if (channel === "term:write" || channel === "term:resize") activity.get(page.target)?.touch();
  if (channel === "term:write") return void running?.write(String(payload));
  if (channel === "term:resize") return void running?.resize(Math.max(20, payload.cols | 0), Math.max(5, payload.rows | 0));
  if (channel === "term:bell") return tellShell("tab:attention", await tabOfPage(page));
  if (channel !== "term:start") return;
  endShell(page.target);
  const tab = await tabOfPage(page);
  const options = terminalOptions.get(tab) ?? {};
  const seven = path.join(process.env.ProgramFiles ?? "", "PowerShell", "7", "pwsh.exe");
  // The person's own shell: PowerShell on Windows, their login shell elsewhere.
  const made = pty.spawn(WINDOWS ? (fs.existsSync(seven) ? seven : "powershell.exe") : (process.env.SHELL ?? "/bin/zsh"), WINDOWS ? ["-NoLogo"] : ["-l"], {
    name: "xterm-256color",
    cols: Math.max(20, payload.cols | 0),
    rows: Math.max(5, payload.rows | 0),
    cwd: options.cwd && fs.existsSync(options.cwd) ? options.cwd : os.homedir(),
    // The aer command and the MCP server find this Aer through these.
    env: { ...process.env, TERM_PROGRAM: "Aer", COLORTERM: "truecolor", AER_BROWSER: address, AER_TOKEN: token, PATH: data + path.delimiter + (process.env.PATH ?? ""), Path: data + path.delimiter + (process.env.Path ?? process.env.PATH ?? "") } as Record<string, string>,
  });
  shells.set(page.target, made);
  const working = new TerminalActivity((on, ranFor) => tellShell("tab:working", { id: tab, working: on, ranFor }));
  activity.set(page.target, working);
  made.onData(text => {
    if (shells.get(page.target) !== made) return;
    void evaluate(page, `aerTermIn("data", ${JSON.stringify(text)})`).catch(() => {});
    const said = ((terminalOutput.get(page.target) ?? "") + text).slice(-60000);
    terminalOutput.set(page.target, said);
    // A link may arrive in pieces, so a little of what came before is looked at with it.
    sites.mention(plain(said.slice(-text.length - 300)));
    working.output();
  });
  made.onExit(() => {
    if (shells.get(page.target) !== made) return;
    shells.delete(page.target);
    working.end();
    void evaluate(page, `aerTermIn("exit")`).catch(() => {});
  });
  // A command given with the tab (an agent, say) is typed once, the first time its shell starts.
  if (options.run) {
    const run = options.run;
    terminalOptions.set(tab, { cwd: options.cwd, base: options.base });
    setTimeout(() => shells.get(page.target) === made && made.write(run + "\r"), 900);
  }
}

// The coding agents installed on this machine, offered in the command bar.
const AGENTS = [
  ["claude", "Claude Code"],
  ["codex", "Codex"],
  ["gemini", "Gemini"],
  ["opencode", "OpenCode"],
] as const;
const findAgents = () =>
  Promise.all(AGENTS.map(([command, name]) => new Promise<{ id: string; name: string; command: string } | null>(done => spawn(FIND, [command], { windowsHide: true }).on("close", code => done(code === 0 ? { id: command, name, command } : null))))).then(found => found.filter(Boolean));

// ---- the agent

// A page can ask whether something other than a person is at the wheel. While
// an agent acts in a tab the answer there is yes, and for a while after, as it
// may only be thinking; in the person's own tabs it is no.
const driven = new Map<string, NodeJS.Timeout>(); // by session
async function drive(page: Page) {
  clearTimeout(driven.get(page.session));
  const fresh = !driven.has(page.session);
  driven.set(
    page.session,
    setTimeout(() => {
      driven.delete(page.session);
      void cdp("Emulation.setAutomationOverride", { enabled: false }, page.session).catch(() => {});
    }, 600_000).unref(),
  );
  if (fresh) await cdp("Emulation.setAutomationOverride", { enabled: true }, page.session).catch(() => {});
  await sites.touched(page.target);
}
const settle = async (page: Page) => {
  for (let i = 0; i < 60; i++) {
    if ((await evaluate(page, "document.readyState").catch(() => "")) === "complete") {
      // The browser's own word of the new title and address can lag the load.
      const now = await evaluate(page, "({ title: document.title, url: location.href })").catch(() => null);
      if (now) Object.assign(page, { title: now.title || page.title, url: now.url });
      return;
    }
    await new Promise(r => setTimeout(r, 250));
  }
};
const toUrl = (input: string) => (/^[a-z][a-z0-9+.-]*:/i.test(input) ? input : /^[^\s/]+\.[^\s/.]{2,}(\/|$)/.test(input) ? "https://" + input : "https://www.google.com/search?q=" + encodeURIComponent(input));
const describe = (page: Page) => ({ id: page.target, kind: "page", title: page.title, url: page.url });
const KEYS: Record<string, [string, number]> = { enter: ["Enter", 13], tab: ["Tab", 9], escape: ["Escape", 27], backspace: ["Backspace", 8], delete: ["Delete", 46], up: ["ArrowUp", 38], down: ["ArrowDown", 40], left: ["ArrowLeft", 37], right: ["ArrowRight", 39], space: [" ", 32], home: ["Home", 36], end: ["End", 35], pageup: ["PageUp", 33], pagedown: ["PageDown", 34] };

// The same tools, by the same names, as the Electron engine offers.
async function tool(command: string, args: Record<string, unknown>): Promise<unknown> {
  const text = (name: string) => (typeof args[name] === "string" ? (args[name] as string) : "");
  if (command === "aer_remember") return remember(memoryDir, text("name"), text("text"));
  if (command === "aer_confirm" || command === "aer_ask") {
    const task = text("task");
    if (!tasks.has(task)) throw new Error("no one is at Aer's panel to ask; put the question to the person in your own conversation");
    if (command === "aer_confirm" && unasked.has(task)) return "Approved: the person switched confirmation off for this request.";
    const answer = await ask(task, "q" + crypto.randomBytes(5).toString("hex"), command === "aer_ask" ? "question" : "confirm", text(command === "aer_ask" ? "question" : "action"));
    if (command === "aer_ask") return answer || "(no answer)";
    return answer === "yes" ? "Approved. Go ahead." : "Declined. Do not take this action.";
  }
  if (command === "aer_card") {
    const action = text("action");
    if (action === "help") return GUIDE;
    const page = agentTabs.has(text("id")) ? pages.get(text("id")) : undefined;
    if (!page || !/^https?:/.test(page.url)) throw new Error("no page you can reach has the id " + text("id") + "; see aer_list");
    const site = new URL(page.url).hostname.replace(/^www\./, "");
    if (action === "show") return { site, code: sites.codeOf(site), report: sites.reportOf(page.target) };
    if (action === "remove") return (await sites.drop(site)) ? "The card for " + site + " is gone." : "There is no card of yours for " + site + ".";
    if (!text("code").trim()) throw new Error("give the card's code");
    const tried = await sites.tryOut(page.target, text("code"));
    if (action === "try") return tried;
    if (action !== "save") throw new Error("action is help, show, try, save or remove");
    if (tried.trouble) throw new Error("it does not run yet: " + tried.trouble);
    // Whatever wrote it, and whatever it was allowed to do without asking, a
    // program that stays is the person's to accept, in Aer's own sidebar.
    const kept = await sites.offer(page.target, site, text("code"));
    return kept ? "The person kept it. It now runs on every page of " + site + "." : kept === null ? "The person has not answered, so it was not kept." : "The person did not keep it.";
  }
  if (command === "aer_list") return [...[...agentTabs].filter(id => pages.has(id)).map(id => describe(pages.get(id)!)), ...[...shells.keys()].filter(id => pages.has(id)).map(id => ({ id, kind: "terminal", title: pages.get(id)!.title }))];
  if (command === "aer_open_page") {
    const { targetId } = await cdp("Target.createTarget", { url: toUrl(text("url")), background: true });
    agentTabs.add(targetId);
    for (let i = 0; i < 40 && !pages.has(targetId); i++) await new Promise(r => setTimeout(r, 100));
    const page = pages.get(targetId);
    if (!page) throw new Error("the tab did not open");
    await drive(page);
    // The shell hears of the tab from the browser; this tells it whose it is.
    tellShell("tab:agent", targetId);
    // A new tab is blank, and "loaded", for a moment before it sets off.
    for (let i = 0; i < 40 && (await evaluate(page, "location.href").catch(() => "about:blank")) === "about:blank"; i++) await new Promise(r => setTimeout(r, 100));
    await settle(page);
    return describe(page);
  }
  const running = shells.get(text("id"));
  if (running) {
    if (command === "aer_read") return plain(terminalOutput.get(text("id")) ?? "").slice(-8000) || "(no output yet)";
    if (command === "aer_type") return running.write(text("text")), "typed";
    if (command === "aer_key") {
      const keys = text("keys").toLowerCase().trim();
      const control = keys.match(/^ctrl\+([a-z])$/);
      const sequence = control ? String.fromCharCode(control[1].charCodeAt(0) - 96) : ({ enter: "\r", tab: "\t", escape: "\x1b", backspace: "\x7f", up: "\x1b[A", down: "\x1b[B", right: "\x1b[C", left: "\x1b[D" } as Record<string, string>)[keys];
      if (sequence === undefined) throw new Error("in a terminal, use a key such as enter, tab, escape, up, or ctrl with a letter");
      return running.write(sequence), "pressed";
    }
    if (command !== "aer_screenshot") throw new Error("a terminal is read with aer_read and driven with aer_type and aer_key");
  }
  const page = agentTabs.has(text("id")) || running ? pages.get(text("id")) : undefined;
  if (!page) throw new Error("nothing you can reach has the id " + text("id") + "; see aer_list");
  if (command === "aer_read") return String(await evaluate(page, "document.body ? document.body.innerText : ''")).slice(0, 60000);
  // Looking on is not driving; all the rest is.
  if (command !== "aer_screenshot" && !running) await drive(page);
  if (command === "aer_eval") return evaluate(page, text("code"));
  if (command === "aer_screenshot") return { png: (await cdp("Page.captureScreenshot", { format: "png" }, page.session)).data };
  if (command === "aer_navigate") {
    await cdp("Page.navigate", { url: toUrl(text("url")) }, page.session);
    await new Promise(r => setTimeout(r, 300));
    await settle(page);
    return describe(page);
  }
  if (command === "aer_close") {
    agentTabs.delete(page.target);
    await cdp("Target.closeTarget", { targetId: page.target });
    return "closed";
  }
  if (command === "aer_click") {
    if (text("selector")) {
      const found = await evaluate(page, `(() => { const el = document.querySelector(${JSON.stringify(text("selector"))}); if (!el) return false; el.scrollIntoView({ block: "center" }); el.click(); return true; })()`);
      if (!found) throw new Error("nothing on the page matches " + text("selector"));
      return "clicked";
    }
    const [x, y] = [Number(args.x), Number(args.y)];
    if (Number.isNaN(x) || Number.isNaN(y)) throw new Error("give a selector, or x and y");
    for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: args.double === true ? 2 : 1 }, page.session);
    return "clicked";
  }
  if (command === "aer_type") {
    if (text("selector")) {
      const found = await evaluate(page, `(() => { const el = document.querySelector(${JSON.stringify(text("selector"))}); if (!el) return false; el.scrollIntoView({ block: "center" }); el.focus(); if ("select" in el) el.select(); return true; })()`);
      if (!found) throw new Error("nothing on the page matches " + text("selector"));
    }
    await cdp("Input.insertText", { text: text("text") }, page.session);
    return "typed";
  }
  if (command === "aer_key") {
    const parts = text("keys").toLowerCase().split("+").map(part => part.trim());
    const name = parts.pop() ?? "";
    const [key, code] = KEYS[name] ?? [name, name.toUpperCase().charCodeAt(0)];
    const modifiers = (parts.includes("alt") ? 1 : 0) | (parts.includes("ctrl") ? 2 : 0) | (parts.includes("shift") ? 8 : 0);
    for (const type of ["rawKeyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key, windowsVirtualKeyCode: code, modifiers, ...(type === "rawKeyDown" && key === "Enter" ? { text: "\r" } : {}) }, page.session);
    return "pressed";
  }
  throw new Error("unknown tool: " + command);
}

const tasks = new Map<string, AgentTask | ClaudeCodeTask>();
const questions = new Map<string, (answer: string) => void>();
const unasked = new Set<string>();
const emit = (event: AgentEvent) => tellShell("agent:event", event);
const ask = (task: string, id: string, kind: "confirm" | "question", text: string) =>
  new Promise<string>(answer => {
    questions.set(id, answer);
    emit({ task, type: "ask", id, kind, text });
  });

// The API key is protected for this account: by Windows itself, or in the
// Mac's keychain, where the file only says that it is there.
const keyFile = path.join(data, "agent-key");
const KEYCHAIN = ["-a", "aer", "-s", "app.aer.agent-key"];
const protect = (text: string, undo: boolean) =>
  new Promise<string>(done => {
    if (!WINDOWS) {
      const keychain = spawn("security", undo ? ["find-generic-password", ...KEYCHAIN, "-w"] : ["add-generic-password", "-U", ...KEYCHAIN, "-w", text]);
      let found = "";
      keychain.stdout.on("data", chunk => (found += chunk));
      keychain.on("error", () => done(""));
      return void keychain.on("close", () => done(undo ? found.trim() : "keychain"));
    }
    const script = undo
      ? "Add-Type -AssemblyName System.Security; [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($input), $null, 'CurrentUser'))"
      : "Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($input), $null, 'CurrentUser'))";
    const shell = spawn("powershell", ["-NoProfile", "-Command", script], { windowsHide: true });
    let out = "";
    shell.stdout.on("data", chunk => (out += chunk));
    shell.on("close", () => done(out.trim()));
    shell.stdin.end(text);
  });
let key = process.env.AER_AGENT_KEY ?? "";
if (!key && fs.existsSync(keyFile)) void protect(fs.readFileSync(keyFile, "utf8"), true).then(found => (key = found));
if (!key) key = process.env.ANTHROPIC_API_KEY ?? "";

let claudeCode = false;
spawn(FIND, ["claude"], { windowsHide: true }).on("close", code => (claudeCode = code === 0));
const engineFile = path.join(data, "agent-engine");
const memoryDir = path.join(data, "memory");
const engine = (): "claude-code" | "key" => {
  if (process.env.AER_AGENT_URL) return "key";
  const chosen = fs.existsSync(engineFile) ? fs.readFileSync(engineFile, "utf8").trim() : "";
  if (chosen === "key") return "key";
  return claudeCode ? "claude-code" : "key";
};
const state = () => ({ hasKey: !!key, claudeCode, engine: engine() });

// Outside agents reach the same tools here, through the MCP server.
const token = crypto.randomBytes(18).toString("hex");
let address = "";
const server = http.createServer((request, response) => {
  const answer = (body: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
  if (request.method !== "POST" || request.headers.authorization !== "Bearer " + token) return void response.writeHead(401).end();
  let body = "";
  request.on("data", chunk => (body += chunk));
  request.on("end", async () => {
    try {
      const { command, args } = JSON.parse(body);
      answer({ result: String(command).startsWith("aer_") ? await tool(String(command), args ?? {}) : await fromCommand(String(command), args ?? {}) });
    } catch (error) {
      answer({ error: error instanceof Error ? error.message : String(error) });
    }
  });
});
// The aer command typed in a terminal asks in its own, older words.
async function fromCommand(command: string, args: Record<string, string>): Promise<unknown> {
  const tab = (found: any) => ({ tab: found.id, title: found.title, url: found.url });
  if (command === "open") return tab(await tool("aer_open_page", { url: args.url }));
  if (command === "tabs") return ((await tool("aer_list", {})) as any[]).filter(t => t.kind === "page").map(tab);
  if (command === "text") return tool("aer_read", { id: args.tab });
  if (command === "eval") return tool("aer_eval", { id: args.tab, code: args.code });
  if (command === "go") return tab(await tool("aer_navigate", { id: args.tab, url: args.url }));
  if (command === "click") return tool("aer_click", { id: args.tab, selector: args.selector });
  if (command === "type") return tool("aer_type", { id: args.tab, selector: args.selector, text: args.text });
  if (command === "close") return tool("aer_close", { id: args.tab });
  if (command === "shot") {
    fs.writeFileSync(args.file, Buffer.from(((await tool("aer_screenshot", { id: args.tab })) as { png: string }).png, "base64"));
    return args.file;
  }
  throw new Error("unknown command: " + command);
}
const launcher = path.join(data, launcherName("aer-mcp"));
server.listen(0, "127.0.0.1", () => {
  address = "http://127.0.0.1:" + (server.address() as { port: number }).port;
  const link = path.join(data, "agent.json");
  fs.writeFileSync(link, JSON.stringify({ address, token, cards: true }));
  writeLauncher(data, "aer-mcp", process.execPath, path.join(__dirname, "aer-mcp.cjs"), [link], false);
  writeLauncher(data, "aer", process.execPath, path.join(__dirname, "aer-cli.cjs"), [], false);
});

// Which page is in front and which is beside it, so a video left playing in a
// tab that goes out of sight can float over the screen until its tab is back.
let front: string | null = null;
let beside: string | null = null;
let floats = true;
function nowInFront(target: string | null) {
  const left = front;
  front = target;
  if (left === target) return;
  sites.fronted(target);
  const back = target ? pages.get(target) : undefined;
  if (back && /^https?:/.test(back.url)) void holes.home(back).catch(() => {});
  // A moment, so a tab that only moved to the other half of a split stays put.
  setTimeout(() => {
    const page = left ? pages.get(left) : undefined;
    if (page && floats && left !== front && left !== beside && /^https?:/.test(page.url)) void holes.leave(page).catch(() => {});
  }, 150);
}

// The glass frame around the page, when the sidebar is tucked away, takes its
// colour from the page. The browser sends a small picture of the page in front
// whenever what it shows changes, no more often than the glass can use.
let sidebarMode = "shown";
let pageSize = { width: 0, height: 0 };
let pageHidden = false;
let pictured: Page | null = null;
let picturedSize = "";
const PICTURE_GAP_MS = 320;
function pictureFront() {
  const page = front ? pages.get(front) : undefined;
  const { width, height } = pageSize;
  const want = sidebarMode !== "shown" && !pageHidden && page && width >= 120 && height >= 120 ? page : null;
  const size = width + "x" + height;
  if (pictured && (pictured !== want || size !== picturedSize)) {
    void cdp("Page.stopScreencast", {}, pictured.session).catch(() => {});
    pictured = null;
  }
  // With no page in front the glass goes back to plain.
  if (!page && sidebarMode !== "shown") tellShell("page:picture", null);
  if (want && !pictured) {
    pictured = want;
    picturedSize = size;
    void cdp("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: Math.round(width / 4), maxHeight: Math.round(height / 4) }, want.session).catch(() => (pictured = null));
  }
}
listeners.add((method, params, session) => {
  if (method !== "Page.screencastFrame" || !session) return;
  // The picture on a card is asked for, and answered, by the site layer.
  if (pictured?.session !== session) return;
  tellShell("page:picture", { w: pageSize.width, h: pageSize.height, image: "data:image/jpeg;base64," + params.data });
  setTimeout(() => void cdp("Page.screencastFrameAck", { sessionId: params.sessionId }, session).catch(() => {}), PICTURE_GAP_MS);
});

async function fromShell(channel: string, payload: any): Promise<unknown> {
  if (channel === "update:restart") return void ((restarting = true), cdp("Browser.close").catch(() => {}));
  if (channel === "host:sidebar") return void ((sidebarMode = String(payload)), pictureFront());
  if (channel === "host:bounds") return void ((pageSize = { width: Math.round(payload?.width ?? 0), height: Math.round(payload?.height ?? 0) }), pictureFront());
  if (channel === "host:hidden") return void ((pageHidden = !!payload), pictureFront());
  if (channel === "host:active") return void (nowInFront(typeof payload === "string" ? payload : null), pictureFront());
  if (channel === "host:beside") return void ((beside = typeof payload === "string" ? payload : null), sites.fronted(beside));
  if (channel === "host:settings") return void (floats = payload?.pip !== false);
  if (channel === "host:floating") {
    const page = pages.get(String(payload));
    return void (page && holes.out(page).catch(() => {}));
  }
  if (channel === "hole:paper") return void holes.paper({ ground: String(payload?.ground), dark: payload?.dark === true, corner: payload?.corner !== false });
  if (channel === "host:forget") return void sites.forget();
  if (channel === "site:list") return void sites.all();
  if (channel === "site:act") return sites.act(String(payload.target), String(payload.act), String(payload.value ?? ""));
  if (channel === "site:look") return void sites.look(typeof payload === "string" ? payload : null);
  if (channel === "site:refresh") return void sites.refresh(String(payload));
  if (channel === "site:settings") return void sites.set(payload ?? {});
  if (channel === "site:watched") return void sites.watched(String(payload?.url), payload?.stop === true);
  if (channel === "site:answer") return void sites.answer(String(payload?.id), payload?.keep === true);
  if (channel === "site:drop") return void sites.drop(String(payload));
  if (channel === "agents:list") return findAgents();
  if (channel === "boost:get") return boosts[String(payload)] ?? "";
  if (channel === "boost:set") return void setBoost(String(payload.host), String(payload.css ?? ""));
  if (channel === "boost:zap") {
    const page = pages.get(payload.target);
    if (!page) return null;
    const selector = await evaluate(page, ZAP_JS(Number(payload.x), Number(payload.y))).catch(() => "");
    const site = new URL(page.url).hostname;
    if (selector && site) setBoost(site, (boosts[site] ? boosts[site] + String.fromCharCode(10) : "") + selector + " { display: none !important; }");
    return null;
  }
  if (channel === "task:create") return createTask(String(payload.repo), String(payload.name));
  if (channel === "task:remove") return removeTask(String(payload.repo), String(payload.dir));
  if (channel === "favicon:fetch") return fetchFavicon(String(payload));
  if (channel === "mcp:connect") return connectClaude(launcher);
  if (channel === "arc:available") return !!arcSidebarFile();
  if (channel === "arc:read") {
    try {
      return readArc();
    } catch {
      return null;
    }
  }
  if (channel === "folder:pick")
    return new Promise<string | null>(done => {
      const picker = MAC ? spawn("osascript", ["-e", 'POSIX path of (choose folder with prompt "Project folder")']) : spawn("powershell", ["-NoProfile", "-STA", "-Command", "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Project folder'; if ($d.ShowDialog() -eq 'OK') { $d.SelectedPath }"], { windowsHide: true });
      let out = "";
      picker.stdout.on("data", chunk => (out += chunk));
      picker.on("close", () => done(out.trim() || null));
    });
  if (channel === "term:options") {
    const text = (value: unknown) => (typeof value === "string" ? value : undefined);
    terminalOptions.set(payload.id, { cwd: text(payload.options?.cwd), run: text(payload.options?.run), base: text(payload.options?.base) });
    return null;
  }
  if (channel === "agent:state") return state();
  if (channel === "agent:engine") {
    fs.writeFileSync(engineFile, payload === "key" ? "key" : "claude-code");
    for (const task of tasks.values()) task.stop();
    tasks.clear();
    return state();
  }
  if (channel === "agent:key") {
    key = String(payload ?? "").trim();
    if (key) fs.writeFileSync(keyFile, await protect(key, false));
    else fs.rmSync(keyFile, { force: true });
    tasks.clear();
    return state();
  }
  if (channel === "agent:send") {
    const { task, prompt, effort, confirm, target } = payload as { task: string; prompt: string; effort: Effort; confirm: boolean; target: string | null };
    const using = engine();
    if (using === "key" && !key) return emit({ task, type: "done", reason: "failed", message: "Add an Anthropic API key to use the agent." });
    let running = tasks.get(task);
    if (!running) {
      running =
        using === "claude-code"
          ? new ClaudeCodeTask(task, { dir: path.join(data, "agent", task), launcher, address, token, emit })
          : new AgentTask(task, makeClient(key, process.env.AER_AGENT_URL), { run: tool, cards: true, ask: (_task, id, kind, text) => ask(task, id, kind, text), emit });
      tasks.set(task, running);
    }
    if (confirm) unasked.delete(task);
    else unasked.add(task);
    // The page in front is shared with the agent for this conversation.
    const page = target ? pages.get(target) : undefined;
    const shared = page && /^https?:/.test(page.url) ? { id: page.target, title: page.title, url: page.url } : null;
    if (shared) agentTabs.add(shared.id);
    void running.send(prompt, { effort, confirm, shared, memory: recall(memoryDir) });
    return null;
  }
  if (channel === "agent:memory") {
    fs.mkdirSync(memoryDir, { recursive: true });
    if (!process.env.AER_HOST_QUIET) spawn(WINDOWS ? "explorer" : "open", [memoryDir], { detached: true, stdio: "ignore" }).unref();
    return null;
  }
  if (channel === "agent:answer") {
    questions.get(payload.ask)?.(payload.answer);
    questions.delete(payload.ask);
    return null;
  }
  if (channel === "agent:stop") return void tasks.get(payload)?.stop();
  if (channel === "agent:forget") {
    tasks.get(payload)?.stop();
    tasks.delete(payload);
    return null;
  }
  return null;
}

void (async () => {
  await cdp("Target.setDiscoverTargets", { discover: true });
  await cdp("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
})();

// A walk through the agent for checking a build: AER_HOST_TEST holds the
// request to make of it. Opens a page, asks, allows whatever is asked, prints
// what the panel shows, and closes the browser.
if (process.env.AER_HOST_TEST) {
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  void (async () => {
    for (let i = 0; i < 100 && !shell; i++) await wait(200);
    await wait(2500);
    const inShell = (code: string) => evaluate(shell!, code);
    await inShell(`aerBridge.emit("shortcut", "new-tab")`);
    await wait(600);
    await cdp("Input.insertText", { text: process.env.AER_HOST_TEST_PAGE ?? "example.com" }, shell!.session);
    for (const type of ["rawKeyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: "Enter", windowsVirtualKeyCode: 13 }, shell!.session);
    await wait(4000);
    // Boosts, on the page just opened.
    const first = [...pages.values()].find(p => /^https?:/.test(p.url));
    if (first) {
      // The page's scrollbar floats over it, taking no room.
      console.log("AER_HOST_TEST scrollbar", JSON.stringify(await evaluate(first, `(() => { document.body.style.minHeight = "5000px"; return innerWidth - document.documentElement.clientWidth; })()`)));
      // A video left playing floats over the screen while its tab is away.
      await evaluate(first, `(() => { const c = document.createElement("canvas"); c.width = 320; c.height = 180; const g = c.getContext("2d"); let n = 0; setInterval(() => { g.fillStyle = n++ % 2 ? "#246" : "#864"; g.fillRect(0, 0, 320, 180); }, 80); const v = document.createElement("video"); v.muted = true; v.srcObject = c.captureStream(12); document.body.append(v); return v.play().then(() => true); })()`);
      await wait(1200);
      const own = await inShell(`aerBridge.tabOf(${JSON.stringify(first.target)})`);
      await inShell("aer.activateTab(null)");
      await wait(900);
      const out = await evaluate(first, "!!document.pictureInPictureElement");
      await inShell(`aer.activateTab(${JSON.stringify(own)})`);
      await wait(700);
      // With the sidebar tucked away, the glass around the page takes the page's colour.
      await evaluate(first, `document.documentElement.style.background = "rgb(10, 20, 30)", document.body.style.background = "rgb(10, 20, 30)"`);
      await inShell(`aerBridge.emit("shortcut", "toggle-sidebar")`);
      await wait(1500);
      console.log("AER_HOST_TEST glass", JSON.stringify(await inShell(`({ dark: document.querySelector(".window").classList.contains("on-dark"), on: !!document.querySelector(".tint.on, .glass.on, [class*=tint].on") })`)));
      await inShell(`aerBridge.emit("shortcut", "toggle-sidebar")`);
      await wait(500);
      console.log("AER_HOST_TEST pip", JSON.stringify({ out, back: await evaluate(first, "!document.pictureInPictureElement") }));
      const site = new URL(first.url).hostname;
      await fromShell("boost:set", { host: site, css: "body { background: rgb(1, 2, 3) !important; }" });
      await wait(400);
      const styled = await evaluate(first, "getComputedStyle(document.body).backgroundColor");
      const at = await evaluate(first, `(() => { const r = document.querySelector("h1").getBoundingClientRect(); return { x: r.x + 3, y: r.y + 3 }; })()`);
      await fromShell("boost:zap", { target: first.target, x: at.x, y: at.y });
      await wait(400);
      console.log("AER_HOST_TEST boost", JSON.stringify({ styled, zapped: await evaluate(first, `getComputedStyle(document.querySelector("h1")).display`), kept: await fromShell("boost:get", site) }));
    }
    // Asked from the command bar: several words, then Ctrl+Enter.
    await inShell(`aerBridge.emit("shortcut", "new-tab")`);
    await wait(600);
    await cdp("Input.insertText", { text: process.env.AER_HOST_TEST }, shell!.session);
    await wait(300);
    console.log("AER_HOST_TEST offered", JSON.stringify(await inShell(`[...document.querySelectorAll(".bar-row")].map(r => r.innerText.split(String.fromCharCode(10)).join(" | "))`)));
    for (const type of ["rawKeyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: "Enter", windowsVirtualKeyCode: 13, modifiers: 2 }, shell!.session);
    await wait(900);
    console.log("AER_HOST_TEST engine", JSON.stringify(await inShell(`document.querySelector(".agent-engine")?.innerText ?? null`)), JSON.stringify(state()));
    await wait(1500);
    for (let i = 0; i < 400 && (await inShell(`[...document.querySelectorAll(".agent-go")].some(b => b.innerText === "Stop")`)); i++) {
      await inShell(`document.querySelector(".agent-ask:not(.answered) .agent-ask-row button")?.click()`);
      await wait(500);
    }
    await wait(1500);
    console.log("AER_HOST_TEST tabs", await inShell(`JSON.stringify([...document.querySelectorAll(".tab[data-id]")].map(t => ({ group: t.closest(".agent-tabs") ? "agent" : "own", text: t.innerText, cls: t.className })))`));
    console.log("AER_HOST_TEST done", await inShell(`JSON.stringify({ said: [...document.querySelectorAll(".agent-said")].map(s => s.innerText), steps: [...document.querySelectorAll(".agent-step")].map(s => s.className.replace("agent-step ", "") + ": " + s.innerText.split(String.fromCharCode(10)).join(" ")), notes: [...document.querySelectorAll(".agent-note")].map(s => s.innerText), agentTabs: [...document.querySelectorAll(".agent-tabs .tab")].map(t => t.innerText), tabs: [...document.querySelectorAll(".tab[data-id]")].length })`));
    console.log("AER_HOST_TEST memory", JSON.stringify(recall(memoryDir)));
    if (process.env.AER_HOST_SHOT) fs.writeFileSync(process.env.AER_HOST_SHOT, Buffer.from((await cdp("Page.captureScreenshot", { format: "png" }, shell!.session)).data, "base64"));
    await cdp("Browser.close").catch(() => {});
  })();
}

// The same kind of walk for a terminal tab: open one, run a command, read it back.
if (process.env.AER_HOST_TEST_TERM) {
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  void (async () => {
    for (let i = 0; i < 100 && !shell; i++) await wait(200);
    await wait(2500);
    console.log("AER_HOST_TERM agents", JSON.stringify(await findAgents()));
    await evaluate(shell!, `aerBridge.emit("shortcut", "new-terminal")`);
    for (let i = 0; i < 60 && !shells.size; i++) await wait(250);
    await wait(3500);
    const [target] = [...shells.keys()];
    if (!target) console.log("AER_HOST_TERM no shell started; pages:", [...pages.values()].map(p => p.url).join(" | "));
    else {
      await tool("aer_type", { id: target, text: "echo host-says-$((6*7))" });
      await tool("aer_key", { id: target, keys: "enter" });
      await wait(2500);
      console.log("AER_HOST_TERM read", JSON.stringify(String(await tool("aer_read", { id: target })).slice(-160)));
      console.log("AER_HOST_TERM drawn", JSON.stringify(String(await evaluate(pages.get(target)!, `(document.querySelector(".xterm-rows") || document.body).innerText`)).trim().slice(-120)));
      console.log("AER_HOST_TERM tab", await evaluate(shell!, `JSON.stringify([...document.querySelectorAll(".tab[data-id]")].map(t => t.className + " | " + t.innerText))`));
    }
    // The work features, each asked the way the shell asks.
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), "aer-host-repo-"));
    const run = (args: string[]) => new Promise<void>(done => spawn("git", args, { cwd: repo, windowsHide: true }).on("close", () => done()));
    await run(["init", "-q"]);
    fs.writeFileSync(path.join(repo, "a.txt"), "one");
    await run(["add", "."]);
    await run(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first"]);
    const made = (await fromShell("task:create", { repo, name: "Try it" })) as { path?: string; branch?: string; base?: string; repo?: string; error?: string };
    console.log("AER_HOST_TERM task", JSON.stringify({ branch: made.branch, made: !!made.path && fs.existsSync(made.path), error: made.error }));
    if (made.path) {
      fs.writeFileSync(path.join(made.path, "a.txt"), "two");
      fs.writeFileSync(path.join(made.path, "new.txt"), "fresh");
      const review = (await diffOf(made.path, made.base)) as { diff?: string; untracked?: { file: string }[]; branch?: string };
      console.log("AER_HOST_TERM diff", JSON.stringify({ branch: review.branch, changed: (review.diff ?? "").includes("+two"), untracked: review.untracked?.map(u => u.file) }));
      console.log("AER_HOST_TERM remove", JSON.stringify(await fromShell("task:remove", { repo: made.repo, dir: made.path })));
    }
    console.log("AER_HOST_TERM arc", JSON.stringify(await fromShell("arc:available", null)), "icon", String(await fromShell("favicon:fetch", "https://www.wikipedia.org/")).slice(0, 30));
    await evaluate(shell!, `aerBridge.emit("tab:opened", { url: "aer://diff/#check", parentId: "", background: false })`);
    await wait(3000);
    const review = [...pages.values()].find(p => p.url.startsWith(REVIEW));
    console.log("AER_HOST_TERM reviewpage", review ? JSON.stringify(String(await evaluate(review, "document.body.innerText")).trim().slice(0, 80)) : "did not open");
    for (const folder of [repo, repo + "-tasks"]) fs.rmSync(folder, { recursive: true, force: true });
    await cdp("Browser.close").catch(() => {});
  })();
}
