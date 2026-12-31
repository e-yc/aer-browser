// Aer's host for the Chromium build. Chromium itself is only a browser; the
// parts of Aer that need a real program around them (the agent, and in time
// terminals, tasks and the rest) run here, in the same code the Electron
// build uses.
//
// The host starts the browser and holds its debugging pipe: a private channel
// between the two processes, not a port, so nothing else on the machine can
// drive the browser through it. Over that channel it answers the shell's
// calls and works in the browser's tabs.
//
// Aer.app alone goes the other way about it: an app on a Mac is one process, and
// that has to be the browser. See chromium/launcher-mac.c.
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { Script } from "node:vm";
import { AgentTask, makeClient, type AgentEvent, type Effort } from "../main/agent";
import { ClaudeCodeTask } from "../main/claude-code";
import { recall, remember } from "../main/memory";
import { TerminalActivity } from "../main/terminal-activity";
import * as pty from "node-pty";
import { GUIDE } from "./card-guide";
import { siteLayer } from "./sites";
import { holeLayer } from "./hole";
import { goOnLayer } from "./go-on";
import { begun } from "../main/begun";
import { addressOf } from "../shell/begun";
import { buildLayer } from "./builds";
import { ownCopy } from "./shell-copy";
import { dataDir, sayGone, sayRunning, startAgain } from "./update";
import { asFromTerminal, forOthers, launcherName, writeLauncher, arcSidebarFile, readArc, connectClaude, createTask, diffOf, fetchFavicon, removeTask, userName, ZAP_JS } from "../main/work";
import { photographs } from "../main/photo";
import { asMark, largeMark, rankMarks, type Link } from "../main/mark";

const WINDOWS = process.platform === "win32";
const MAC = process.platform === "darwin";
// Whether a command is on the path.
const FIND = WINDOWS ? "where" : "which";
const option = (name: string, fallback = "") => {
  const at = process.argv.indexOf("--" + name);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const chrome = option("chrome", process.env.AER_CHROME ?? "F:\\aer-chromium\\chromium\\src\\out\\Aer\\chrome.exe");
const profile = path.resolve(option("user-data-dir", path.join(dataDir(), "Chromium")));
// The blocker of ads and trackers Aer comes with, if it has been fetched
// (node chromium/fetch-blocker.mjs).
const blocker = path.resolve(option("blocker", process.env.AER_BLOCKER ?? path.join(__dirname, "..", "vendor", "blocker")));
const data = path.join(profile, "aer-host");
fs.mkdirSync(data, { recursive: true });
// The photographs that lie behind a new tab, a few of them kept.
const photos = photographs(path.join(data, "photos"));
// What the person began to watch or listen to and left before its end.
const unfinished = begun(data);
// One started on a profile somewhere else, to try something, has no part in what
// is laid out for the person's own Aer, and is not taken for it.
const away = path.relative(dataDir(), profile);
const persons = !!process.env.AER_PACKAGED || !(away.startsWith("..") || path.isAbsolute(away));
const shellFiles = ownCopy(data, path.resolve(option("shell", path.join(__dirname, "chromium"))));

// Where the browser is to load the blocker from, by its real path, as the browser
// knows it by that. It writes its index of the rules in there as well, and an app
// on a Mac is not to be written to: there the blocker is copied out of it first.
function readyBlocker(): string {
  if (!fs.existsSync(path.join(blocker, "manifest.json"))) return "";
  if (!MAC || !process.env.AER_PACKAGED) return fs.realpathSync(blocker);
  const copy = path.join(data, "blocker");
  const release = (dir: string) => fs.existsSync(path.join(dir, "RELEASE")) && fs.readFileSync(path.join(dir, "RELEASE"), "utf8");
  if (release(copy) !== release(blocker) || !fs.existsSync(copy)) {
    // Under another name until it is whole, in case Aer is closed meanwhile.
    fs.rmSync(copy + ".new", { recursive: true, force: true });
    fs.cpSync(blocker, copy + ".new", { recursive: true, mode: fs.constants.COPYFILE_FICLONE });
    fs.rmSync(copy, { recursive: true, force: true });
    fs.renameSync(copy + ".new", copy);
  }
  return fs.realpathSync(copy);
}

// ---- the channel to the browser

const blocking = readyBlocker();
const words = [
  `--user-data-dir=${profile}`,
  `--aer-shell=${shellFiles.dir}`,
  "--remote-debugging-pipe",
  "--enable-features=OverlayScrollbar,FluentOverlayScrollbar",
  // A Chromium that is not Google's own tries out every feature still being worked
  // on, some eight hundred of them. Aer is what Chrome is without them.
  "--disable-field-trial-config",
  ...(blocking ? [`--aer-blocker=${blocking}`] : []),
  // What is known of a crash is kept in the profile. On a Mac it would go to the folder of the person's own Chromium.
  ...(MAC ? [`--breakpad-dump-location=${path.join(profile, "Crashpad")}`] : []),
  "--no-first-run",
  "--no-default-browser-check",
  ...process.argv.slice(2).filter(a => a.startsWith("--pass=")).map(a => a.slice(7)),
  ...process.argv.slice(2).filter(a => /^https?:/.test(a)),
];
let toBrowser: NodeJS.WritableStream;
let fromBrowser: NodeJS.ReadableStream;
// Restarting to take an update: the browser is closed first, so the next one finds the profile free.
let restarting = false;
function ended(code: number) {
  sayGone();
  shellFiles.gone();
  if (restarting) startAgain();
  process.exit(code);
}
// Should this process end, the browser closes, with every terminal and agent in
// it. So what goes wrong in one place, often no more than a page that was gone
// before it had answered, is written down and is not to cost the rest. Only a
// start that comes to nothing ends here: the next then takes an earlier build.
let everUp = false;
process.on("unhandledRejection", error => console.error("aer host:", error));
process.on("uncaughtException", error => {
  console.error("aer host:", error);
  if (!everUp) ended(1);
});
// Set where the browser is this one's parent, and waits to be told what to start
// with. Nothing that is started from here is to have it as well.
const BESIDE = !!process.env.AER_BESIDE_BROWSER;
delete process.env.AER_BESIDE_BROWSER;
if (BESIDE) {
  const browser = process.ppid;
  fromBrowser = new net.Socket({ fd: 3, readable: true, writable: false });
  toBrowser = new net.Socket({ fd: 4, readable: false, writable: true });
  // Its channel is closed a while before the browser itself is gone.
  fromBrowser.on("close", () => {
    const late = Date.now() + 15_000;
    setInterval(() => (process.ppid !== browser || Date.now() > late) && ended(0), 50);
  });
  fs.writeFileSync(5, words.map(word => word + "\0").join(""));
  fs.closeSync(5);
} else {
  const browser = spawn(chrome, words, { stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"] });
  // It has no code if something put an end to it.
  browser.on("exit", code => ended(code ?? 1));
  toBrowser = browser.stdio[3] as NodeJS.WritableStream;
  fromBrowser = browser.stdio[4] as NodeJS.ReadableStream;
}
// Nobody reads any more what is written as the browser closes.
toBrowser.on("error", () => {});

// Whatever needs the person's own tools waits for this, or would find none of them.
const surroundings = BESIDE ? asFromTerminal() : Promise.resolve();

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
const SHELL = "chrome://aer/index.html";
let shell: Page | null = null;
// Whose pages these are, as the browser names the person's own. Any other is a private window's.
let own = "";

listeners.add((method, params) => {
  const { targetId: target, type, url, title, browserContextId: whose } = params?.targetInfo ?? {};
  // Only a window of the person's own has the shell.
  if (url?.startsWith(SHELL)) own ||= whose;
  // What is done in a private window is not read, and nothing about it is kept.
  const kept = !own || whose === own;
  if (method === "Target.attachedToTarget" && type === "page" && kept) {
    const page: Page = { target, session: params.sessionId, url, title };
    pages.set(page.target, page);
    if (url.startsWith(SHELL) && !shell) void adoptShell(page);
    bindTerminal(page);
    dress(page);
  }
  // The browser holds a new tab until it is let go, and with a window that a page
  // opens by script that page as well; a small floating page is one too, and not of
  // the type "page". What Aer puts into a page has been asked for by now, so it is
  // there before anything of the page's own.
  if (method === "Target.attachedToTarget") {
    void cdp("Runtime.runIfWaitingForDebugger", {}, params.sessionId).catch(() => {});
    if (!kept) void cdp("Target.detachFromTarget", { sessionId: params.sessionId }).catch(() => {});
  }
  if (method === "Target.targetInfoChanged") {
    const page = pages.get(target);
    if (page) Object.assign(page, { url, title });
    if (page && !shell && url.startsWith(SHELL)) void adoptShell(page);
    if (page) bindTerminal(page);
  }
  if (method === "Target.detachedFromTarget") {
    for (const [id, page] of pages)
      if (page.session === params.sessionId) {
        pages.delete(id);
        attending.delete(page.session);
        endShell(id);
        sites.gone(id);
        holes.gone(id);
      }
    if (shell?.session === params.sessionId) shell = null;
  }
});

const agentTabs = new Set<string>(); // the tabs agents may reach, by target

// What Aer puts into a page of the web: the person's boost, and the site's own
// frontend. All of it is asked for at once and nothing waited for, as the page is
// let go right after. Unless it is watched the browser gives them to the first
// document only, and has forgotten them by the next.
function dress(page: Page) {
  if (page.url.startsWith("chrome://aer/")) return;
  if (agentTabs.has(page.target)) void drive(page);
  void cdp("Page.enable", {}, page.session).catch(() => {});
  void boostPage(page);
  void sites.begin(page).then(() => holes.begin(page)).catch(() => {});
}

const evaluate = async (page: Page, expression: string) => {
  const done = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, page.session);
  if (done.exceptionDetails) throw new Error(done.exceptionDetails.exception?.description ?? done.exceptionDetails.text);
  return done.result.value;
};

const hostOf = (address: string) => {
  try {
    return new URL(address).hostname;
  } catch {
    return "";
  }
};

// A site's mark at its best by way of a page that is open on it. The page says which marks it names once its
// scripts have run, and the browser fetches the picture as itself, with what the page may send: a site that
// turns the host away lets its own page in.
async function markThrough(page: Page): Promise<string> {
  if (!/^https?:/.test(page.url)) return "";
  const links = (await evaluate(
    page,
    `(async () => {
      for (let turn = 0; turn < 40 && document.readyState !== "complete"; turn++) await new Promise(done => setTimeout(done, 200));
      return [...document.querySelectorAll("link[rel][href]")].map(link => ({ rel: link.rel, href: link.href, sizes: link.getAttribute("sizes") || "", type: link.type || "" }));
    })()`,
  )) as Link[];
  const frame = (await cdp("Page.getFrameTree", {}, page.session)).frameTree.frame.id;
  for (const { address } of rankMarks(links, page.url)) {
    const { resource } = await cdp("Network.loadNetworkResource", { frameId: frame, url: address, options: { disableCache: false, includeCredentials: true } }, page.session).catch(() => ({ resource: null }));
    if (!resource?.success || !resource.stream) continue;
    const parts: Buffer[] = [];
    try {
      // Never more than a tile's picture may weigh, and a little: the rest of a heavier one is not waited for.
      for (let read = 0; read < 500_000; ) {
        const part = await cdp("IO.read", { handle: resource.stream, size: 131072 }, page.session);
        const bytes = Buffer.from(part.data ?? "", part.base64Encoded ? "base64" : "utf8");
        parts.push(bytes);
        read += bytes.length;
        if (part.eof || !bytes.length) break;
      }
    } finally {
      void cdp("IO.close", { handle: resource.stream }, page.session).catch(() => {});
    }
    const mark = asMark(Buffer.concat(parts));
    if (mark) return mark;
  }
  return "";
}

// A page out of sight stands still: it draws nothing, and neither a key nor a
// press gets to it. For whoever works in one, or looks at a picture of it, it
// goes on as if it were in front of the person, until the last of them is done.
const attending = new Map<string, Set<string>>(); // by session
async function attend(page: Page, who: string, on: boolean) {
  const those = attending.get(page.session) ?? new Set<string>();
  const before = those.size > 0;
  if (on) those.add(who);
  else those.delete(who);
  attending.set(page.session, those);
  if (before === those.size > 0) return;
  // A page the computer's own engine draws goes on in a window nobody sees, which the browser keeps for it.
  const tab = drawnOf(page);
  if (tab && drivesDrawn) void driveDrawn(tab, { what: "attend", on }).catch(() => {});
  await cdp("Emulation.setFocusEmulationEnabled", { enabled: on }, page.session);
  // It hears a press once it has been drawn.
  const drawn = "new Promise(drawn => requestAnimationFrame(() => setTimeout(drawn)))";
  if (on) await Promise.race([(tab && drivesDrawn ? inDrawnPage(tab, "await " + drawn) : evaluate(page, drawn)).catch(() => {}), sleep(700)]);
}

// ---- a page the computer's own web engine draws, for something other than a person
//
// Chromium's page for such a tab is an empty one that nothing can be read from or pressed in. The browser has
// that engine's ear: it is asked through the shell, and does there what an agent's tools do in Chromium's pages.

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
/** Whether this browser can have something other than a person work in such a page. An older one cannot. */
let drivesDrawn = false;
/** Whether the person has any site open in protected tabs. */
let protects = false;
/** The tabs of that engine whose page has come, by target. */
const drawnThere = new Set<string>();
const TOO_OLD = "this Aer cannot yet work in a protected tab: it needs a newer build of the browser";
function askShell(expression: string, ms = 30_000): Promise<any> {
  if (!shell) return Promise.reject(new Error("Aer's window is not there to ask through"));
  return Promise.race([evaluate(shell, expression), new Promise((_, fail) => setTimeout(() => fail(new Error("the page took too long to answer")), ms).unref())]);
}
/** The shell's name for the tab, where the computer's own engine draws this page. */
const drawnOf = (page: Page) => sites.drawnTab(page.target);
/** What the browser does there for something other than a person: see Protected, in the browser's own code. */
async function driveDrawn(tab: string, what: Record<string, unknown>): Promise<unknown> {
  if (!drivesDrawn) throw new Error(TOO_OLD);
  return askShell(`aer.driveProtected(${JSON.stringify(tab)}, ${JSON.stringify(what)})`);
}
/** Runs the body of a function in such a page, apart from the page's own programs or among them, and gives what it returned. */
async function inDrawnPage(tab: string, body: string, apart = true): Promise<any> {
  if (!drivesDrawn) throw new Error(TOO_OLD);
  const said = await askShell(`aer.runProtected(${JSON.stringify(tab)}, ${JSON.stringify(body)}, ${apart}, true)`);
  if (!said || typeof said !== "object") throw new Error("the page did not answer");
  if (typeof said.error === "string") throw new Error(said.error);
  return said.value;
}

// ---- the shell's calls

async function adoptShell(page: Page) {
  shell = page;
  everUp = true;
  await cdp("Runtime.enable", {}, page.session);
  await cdp("Runtime.addBinding", { name: "aerHost" }, page.session);
  // What the shell had to say before there was anyone to hear it.
  await evaluate(page, "window.aerBridge?.hosted?.()").catch(() => {});
  sites.all();
  // Where a tab can be drawn by the computer's own engine, a page that is refused protected playback is worth noticing.
  void evaluate(page, "window.aerBridge?.can?.()").then(
    can => {
      if (!Array.isArray(can)) return;
      if (can.includes("protected")) sites.noticing();
      // And whether something other than a person can work in such a tab.
      drivesDrawn = can.includes("driven");
    },
    () => {},
  );
  beFound();
}
// What a shell that has only just come up cannot know: the browser tells it of the
// tabs, and this of what goes on here. Some of it may have changed while none was there.
function greet() {
  for (const [target, tab] of terminalTabs) tellShell("tab:working", { id: tab, working: activity.get(target)?.working === true, ranFor: 0 });
}

// While one shell takes another's place, what is said only once is kept for the next.
let held: [string, unknown][] | null = null;
function tellShell(channel: string, payload: unknown) {
  if (held && /^(agent:event|tab:working|tab:attention)$/.test(channel)) return void held.push([channel, payload]);
  if (shell) void evaluate(shell, `window.aerBridge && aerBridge.emit(${JSON.stringify(channel)}, ${JSON.stringify(payload ?? null)})`).catch(() => {});
}
function hold(on: boolean) {
  const kept = held;
  held = on ? (kept ?? []) : null;
  if (!on) for (const [channel, payload] of kept ?? []) tellShell(channel, payload);
}

// ---- the sites' own frontends, drawn by the shell as cards and panels

const frontends = path.join(__dirname, "sites.js");
const program = fs.existsSync(frontends) ? fs.readFileSync(frontends, "utf8") : "";
// A page the computer's own web engine draws is out of this program's reach. The shell can have the browser run something there.
const inDrawn = (tab: string, expression: string) => {
  if (!shell) return Promise.reject(new Error("there is no shell to ask through"));
  return evaluate(shell, `aer.runProtected(${JSON.stringify(tab)}, ${JSON.stringify("return " + expression)}, true)`);
};
const sites = siteLayer({ cdp, listeners, pages, front: () => front, beside: () => beside, attend, tell: tellShell, surroundings, data, program, inDrawn });
const holes = holeLayer({ cdp, listeners, pages, program });
const goingOn = goOnLayer({ cdp, pages, same: (a, b) => addressOf(a) === addressOf(b) });

// ---- newer builds

const builds = buildLayer({
  cdp,
  listeners,
  shell: () => shell?.session,
  ask: expression => (shell ? evaluate(shell, expression) : Promise.reject(new Error("there is no shell"))),
  tell: tellShell,
  hold,
  files: shellFiles,
  use(program) {
    holes.use(program);
    return sites.use(program);
  },
  restart() {
    restarting = true;
    void cdp("Browser.close").catch(() => {});
  },
  watches: persons,
  fetches: !!process.env.AER_PACKAGED,
});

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
  // In the page that is there as well, which may have only just begun.
  const made = await cdp("Page.addScriptToEvaluateOnNewDocument", { source: boostScript(), runImmediately: true }, page.session).catch(() => null);
  if (made) boostIds.set(page.session, made.identifier);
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
const terminalTabs = new Map<string, string>(); // the shell's tab for each, by target
const plain = (text: string) => text.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "").replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "").replace(/\x1b[@-Z\\-_]/g, "").replace(/\r(?!\n)/g, "");
const endShell = (target: string) => {
  const running = shells.get(target);
  shells.delete(target);
  activity.get(target)?.end();
  activity.delete(target);
  terminalTabs.delete(target);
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
  // The shell in it knows the way to the tools by itself, and is not kept waiting for that.
  await Promise.race([surroundings, new Promise(r => setTimeout(r, 5000))]);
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
    env: { ...forOthers(), TERM_PROGRAM: "Aer", COLORTERM: "truecolor", AER_BROWSER: address, AER_TOKEN: token, PATH: data + path.delimiter + (process.env.PATH ?? ""), Path: data + path.delimiter + (process.env.Path ?? process.env.PATH ?? "") } as Record<string, string>,
  });
  shells.set(page.target, made);
  const working = new TerminalActivity((on, ranFor) => tellShell("tab:working", { id: tab, working: on, ranFor }));
  activity.set(page.target, working);
  terminalTabs.set(page.target, tab);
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
/** Whether the person has a program of this name. */
async function has(command: string) {
  await surroundings;
  return new Promise<boolean>(done => spawn(FIND, [command], { windowsHide: true }).on("error", () => done(false)).on("close", code => done(code === 0)));
}
async function findAgents() {
  const found = await Promise.all(AGENTS.map(async ([command, name]) => (await has(command)) && { id: command, name, command }));
  return found.filter(Boolean);
}

// ---- the agent

// A page can ask whether something other than a person is at the wheel. While
// an agent acts in a tab the answer there is yes, and for a while after, as it
// may only be thinking; in the person's own tabs it is no.
const driven = new Map<string, NodeJS.Timeout>(); // by session
const attended = new Map<string, NodeJS.Timeout>();
// Whether this is the first there is to do in a page for some time. `after` is for when there has been nothing for that long.
const first = (timers: Map<string, NodeJS.Timeout>, page: Page, ms: number, after: () => Promise<unknown>) => {
  const running = timers.get(page.session);
  clearTimeout(running);
  timers.set(page.session, setTimeout(() => (timers.delete(page.session), void after().catch(() => {})), ms).unref());
  return !running;
};
// For an agent that looks at a page or works in it, the page goes on as it would in front, and for a minute after.
async function look(page: Page) {
  if (first(attended, page, 60_000, () => attend(page, "agent", false))) await attend(page, "agent", true).catch(() => {});
}
async function drive(page: Page) {
  const tell = (enabled: boolean) => {
    // A page the computer's own engine draws is told by the browser.
    const tab = drawnOf(page);
    if (tab && drivesDrawn) void driveDrawn(tab, { what: "driven", on: enabled }).catch(() => {});
    return cdp("Emulation.setAutomationOverride", { enabled }, page.session);
  };
  if (first(driven, page, 600_000, () => tell(false))) await tell(true).catch(() => {});
  await look(page);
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
// A tab whose site the computer's own engine draws is handed to it on the way there, and the page is waited for
// in that engine. Chromium's own page for the tab stands at an empty mark by then; word of the hand-over comes
// through the shell.
async function arrive(page: Page) {
  await settle(page);
  for (let i = 0; i < 20 && !drawnOf(page) && /^about:blank#/.test(page.url); i++) await sleep(100);
  const tab = drawnOf(page);
  if (!tab || !drivesDrawn) return;
  for (let i = 0; i < 60; i++) {
    if (drawnThere.has(page.target) && (await inDrawnPage(tab, "return document.readyState").catch(() => "")) === "complete") return;
    await sleep(250);
  }
}
const describe = async (page: Page) => {
  const tab = drawnOf(page);
  if (!tab) return { id: page.target, kind: "page", title: page.title, url: page.url };
  // What stands in the tab is the other engine's page.
  const now = drivesDrawn ? await inDrawnPage(tab, "return { title: document.title, url: location.href }").catch(() => null) : null;
  return { id: page.target, kind: "page", title: String(now?.title ?? ""), url: String(now?.url ?? sites.drawnUrl(page.target) ?? ""), protected: true };
};
const KEYS: Record<string, [string, number]> = { enter: ["Enter", 13], tab: ["Tab", 9], escape: ["Escape", 27], backspace: ["Backspace", 8], delete: ["Delete", 46], up: ["ArrowUp", 38], down: ["ArrowDown", 40], left: ["ArrowLeft", 37], right: ["ArrowRight", 39], space: [" ", 32], home: ["Home", 36], end: ["End", 35], pageup: ["PageUp", 33], pagedown: ["PageDown", 34] };
const MAC_EDITS: Record<"plain" | "command", Record<string, string>> = {
  plain: { backspace: "deleteBackward", delete: "deleteForward", up: "moveUp", down: "moveDown", left: "moveLeft", right: "moveRight", home: "moveToBeginningOfLine", end: "moveToEndOfLine" },
  command: { a: "selectAll", c: "copy", v: "paste", x: "cut", z: "undo" },
};

// A key as a Mac's keyboard would send it to a page of the Mac's own engine: the keyboard's number for it, what
// it types, and what the system counts as held with it.
const HELD = { shift: 1 << 17, ctrl: 1 << 18, alt: 1 << 19, command: 1 << 20, pad: 1 << 21, fn: 1 << 23 };
const MAC_KEYS: Record<string, [number, string, number]> = {
  enter: [36, "\r", 0], tab: [48, "\t", 0], escape: [53, "\x1b", 0], backspace: [51, "\x7f", 0], space: [49, " ", 0],
  delete: [117, "\uf728", HELD.fn], up: [126, "\uf700", HELD.pad | HELD.fn], down: [125, "\uf701", HELD.pad | HELD.fn], left: [123, "\uf702", HELD.pad | HELD.fn], right: [124, "\uf703", HELD.pad | HELD.fn],
  home: [115, "\uf729", HELD.fn], end: [119, "\uf72b", HELD.fn], pageup: [116, "\uf72c", HELD.fn], pagedown: [121, "\uf72d", HELD.fn],
};
// The keys that type something, in the order of their numbers.
const MAC_ROW = "asdfhgzxcv\0bqweryt123465=97-80]ou[ip\0lj'k;\\,/nm.";
function macKey(keys: string) {
  const parts = keys.toLowerCase().split("+").map(part => part.trim());
  const name = parts.pop() ?? "";
  const held = (...names: string[]) => names.some(each => parts.includes(each));
  const known = MAC_KEYS[name];
  if (!known && [...name].length !== 1) throw new Error("no key is called " + JSON.stringify(name) + "; use one such as enter, tab, escape, backspace, up, or a letter with ctrl, alt, shift or cmd");
  // What Ctrl does to text elsewhere, Command does on a Mac.
  const command = held("cmd", "command", "meta") || (held("ctrl") && name in MAC_EDITS.command);
  const control = held("ctrl") && !command;
  const plain = known ? known[1] : held("shift") ? name.toUpperCase() : name;
  // With Control held a letter types the sign that stands for it.
  const types = !known && control && /^[a-z]$/.test(name) ? String.fromCharCode(name.charCodeAt(0) - 96) : plain;
  return { code: known ? known[0] : Math.max(0, MAC_ROW.indexOf(name)), types, plain, held: (held("shift") ? HELD.shift : 0) | (control ? HELD.ctrl : 0) | (held("alt", "option") ? HELD.alt : 0) | (command ? HELD.command : 0) | (known ? known[2] : 0) };
}

// What stands at a place in a page, when it is something that opens outside the page: a list of choices, or a
// chooser of the system's own. Looked for as far as Aer can see: through the page's own parts and the frames of
// its own site. It is given the keyboard, and named.
const CHOOSER_AT = (x: number, y: number) => `
  const at = (doc, x, y) => {
    let el = doc.elementFromPoint(x, y);
    for (let inner; el && el.shadowRoot && (inner = el.shadowRoot.elementFromPoint(x, y)) && inner !== el; ) el = inner;
    return el;
  };
  let [x, y] = [${x}, ${y}];
  let el = at(document, x, y);
  for (let depth = 0; depth < 5 && el && /^I?FRAME$/.test(el.tagName); depth++) {
    let inner = null;
    try { inner = el.contentDocument; } catch {}
    if (!inner) break;
    const box = el.getBoundingClientRect();
    x -= box.left + el.clientLeft;
    y -= box.top + el.clientTop;
    el = at(inner, x, y);
  }
  const CHOOSERS = "select, input[type=file], input[type=color], input[type=date], input[type=datetime-local], input[type=month], input[type=week], input[type=time]";
  const it = el && el.closest ? el.closest(CHOOSERS) || (control => (control && control.matches(CHOOSERS) ? control : null))((el.closest("label") || {}).control) : null;
  if (!it) return "";
  it.focus();
  return it.tagName === "SELECT" ? "a list of choices" : "a field with a chooser of the system's own";`;

// The same tools in a page the computer's own web engine draws.
async function drawnTool(command: string, args: Record<string, unknown>, page: Page, tab: string): Promise<unknown> {
  const text = (name: string) => (typeof args[name] === "string" ? (args[name] as string) : "");
  // Done once the page has had it: what is asked of the page next comes after.
  const done = async (what: Record<string, unknown>) => {
    if ((await driveDrawn(tab, what)) !== true) throw new Error("the page is no longer there");
    await sleep(15);
    await inDrawnPage(tab, "return 0").catch(() => {});
  };
  const found = async (body: string) => {
    if (!(await inDrawnPage(tab, `const el = document.querySelector(${JSON.stringify(text("selector"))}); if (!el) return false; el.scrollIntoView({ block: "center" }); ${body} return true;`, false))) throw new Error("nothing on the page matches " + text("selector"));
  };
  if (command === "aer_read") return String(await inDrawnPage(tab, "return document.body ? document.body.innerText : ''")).slice(0, 60000);
  if (command === "aer_screenshot") {
    // It is drawn for the picture as it would be in front.
    await look(page);
    const picture = await driveDrawn(tab, { what: "picture" });
    if (typeof picture !== "string" || !picture.startsWith("data:image/png;base64,")) throw new Error("the page gave no picture of itself");
    // The system leaves video under protection out of every picture, and whoever looks should not take that for a fault.
    const kept = await inDrawnPage(tab, `return [...document.querySelectorAll("video")].some(video => video.mediaKeys || video.webkitKeys)`).catch(() => false);
    return { png: picture.slice(picture.indexOf(",") + 1), ...(kept ? { note: "A video on this page is under protection, and the system leaves such video out of every picture: its place is black or empty here while it plays. Ask the video itself with aer_eval, for its currentTime, paused, readyState and error." } : {}) };
  }
  // Looking on is not driving; all the rest is.
  await drive(page);
  if (command === "aer_eval") {
    // One expression is given back as it stands, awaited. Anything longer is run as a program and its last value
    // given back; in a page that lets no text be run so, as the body of a function, which gives back what it returns.
    const code = text("code").trim().replace(/;+$/, "");
    let expression = true;
    try {
      new Script("(async () => (" + code + "\n))");
    } catch {
      expression = false;
    }
    if (expression) return inDrawnPage(tab, `return (${code}\n);`, false);
    const ran = await inDrawnPage(tab, `try { return { value: await (0, eval)(${JSON.stringify(text("code"))}) }; } catch (error) { if (error instanceof EvalError) return { refused: true }; throw error; }`, false);
    return ran?.refused ? inDrawnPage(tab, text("code"), false) : ran?.value;
  }
  if (command === "aer_navigate") {
    const url = toUrl(text("url"));
    if (!/^https?:/i.test(url)) throw new Error("a protected tab goes to addresses of the web only");
    await done({ what: "load", url });
    // Word that it has set off comes through the shell, and may take a moment.
    for (let i = 0; i < 15 && drawnThere.has(page.target); i++) await sleep(100);
    await arrive(page);
    return describe(page);
  }
  if (command === "aer_click") {
    if (text("selector")) return await found("el.click();"), "clicked";
    const [x, y] = [Number(args.x), Number(args.y)];
    if (Number.isNaN(x) || Number.isNaN(y)) throw new Error("give a selector, or x and y");
    // Pressed, such a thing would open on the person's screen with no page to be seen under it.
    const outside = await inDrawnPage(tab, CHOOSER_AT(x, y)).catch(() => "");
    if (outside) return `not pressed: at that place is ${outside}, which opens outside the page. It has the keyboard now; set its value with aer_eval.`;
    await done({ what: "press", x, y, clicks: args.double === true ? 2 : 1 });
    return "clicked";
  }
  if (command === "aer_type") {
    if (text("selector")) await found(`el.focus(); if ("select" in el) el.select();`);
    await done({ what: "type", text: text("text") });
    return "typed";
  }
  if (command === "aer_key") return await done({ what: "key", ...macKey(text("keys")) }), "pressed";
  throw new Error("unknown tool: " + command);
}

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
    // Where the computer's own engine draws the tab, the page is at that engine's address.
    const at = page ? (sites.drawnUrl(page.target) ?? page.url) : "";
    if (!page || !/^https?:/.test(at)) throw new Error("no page you can reach has the id " + text("id") + "; see aer_list");
    const site = new URL(at).hostname.replace(/^www\./, "");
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
  if (command === "aer_list") return [...(await Promise.all([...agentTabs].filter(id => pages.has(id)).map(id => describe(pages.get(id)!)))), ...[...shells.keys()].filter(id => pages.has(id)).map(id => ({ id, kind: "terminal", title: pages.get(id)!.title }))];
  if (command === "aer_open_page") {
    const url = toUrl(text("url"));
    // Asked for in a protected tab, whatever its site: the tab is made empty, and handed over before it goes anywhere.
    const own = args.protected === true;
    if (own && !drivesDrawn) throw new Error("this Aer has no protected tabs to open one in");
    if (own && !protects) throw new Error("protected tabs are switched off in Aer's settings");
    if (own && !/^https?:/i.test(url)) throw new Error("a protected tab goes to addresses of the web only");
    const { targetId } = await cdp("Target.createTarget", { url: own ? "about:blank" : url, background: true });
    agentTabs.add(targetId);
    for (let i = 0; i < 40 && !pages.has(targetId); i++) await sleep(100);
    const page = pages.get(targetId);
    if (!page) throw new Error("the tab did not open");
    await drive(page);
    // The shell hears of the tab from the browser; this tells it whose it is.
    tellShell("tab:agent", targetId);
    if (own) {
      // The shell names the tab once the browser has told it of it.
      let tab: unknown = null;
      for (let i = 0; i < 40 && !(tab = await askShell(`aerBridge.tabOf(${JSON.stringify(targetId)})`).catch(() => null)); i++) await sleep(100);
      if (typeof tab !== "string" || (await askShell(`aer.protectTab(${JSON.stringify(tab)}, true, ${JSON.stringify(url)})`).catch(() => false)) !== true) {
        agentTabs.delete(targetId);
        void cdp("Target.closeTarget", { targetId }).catch(() => {});
        throw new Error("the tab could not be handed to the computer's own web engine");
      }
      for (let i = 0; i < 40 && !drawnOf(page); i++) await sleep(100);
    } else {
      // A new tab is blank, and "loaded", for a moment before it sets off.
      for (let i = 0; i < 40 && (await evaluate(page, "location.href").catch(() => "about:blank")) === "about:blank"; i++) await sleep(100);
    }
    await arrive(page);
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
  if (command === "aer_close") {
    agentTabs.delete(page.target);
    await cdp("Target.closeTarget", { targetId: page.target });
    return "closed";
  }
  // A page the computer's own web engine draws is worked in through the browser.
  const drawnTab = running ? null : drawnOf(page);
  if (drawnTab) return drawnTool(command, args, page, drawnTab);
  if (command === "aer_read") return String(await evaluate(page, "document.body ? document.body.innerText : ''")).slice(0, 60000);
  // Looking on is not driving; all the rest is.
  if (command !== "aer_screenshot" && !running) await drive(page);
  if (command === "aer_eval") return evaluate(page, text("code"));
  if (command === "aer_screenshot") return { png: (await cdp("Page.captureScreenshot", { format: "png" }, page.session)).data };
  if (command === "aer_navigate") {
    await cdp("Page.navigate", { url: toUrl(text("url")) }, page.session);
    await sleep(300);
    // It may lead to a site the computer's own engine draws.
    await arrive(page);
    return describe(page);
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
    const held = (...names: string[]) => names.some(each => parts.includes(each));
    const plain = /^[a-z0-9]$/.test(name);
    const [key, number] = KEYS[name] ?? [held("shift") ? name.toUpperCase() : name, plain ? name.toUpperCase().charCodeAt(0) : 0];
    // What Ctrl does to text elsewhere, Command does on a Mac.
    const command = held("cmd", "command", "meta") || (MAC && held("ctrl") && name in MAC_EDITS.command);
    const modifiers = (held("alt") ? 1 : 0) | (held("ctrl") && !command ? 2 : 0) | (command ? 4 : 0) | (held("shift") ? 8 : 0);
    // A key is pressed, to a page, if it comes with what it types: that is what sends a form.
    const types = modifiers & 7 ? "" : key === "Enter" ? "\r" : key.length === 1 ? key : "";
    // What a key does to text is for the system to say on a Mac, and it is not asked here.
    const edit = MAC ? (command ? MAC_EDITS.command : modifiers ? {} : MAC_EDITS.plain)[name] : undefined;
    const pressed = { key, code: key === " " ? "Space" : KEYS[name] ? key : plain ? (/\d/.test(name) ? "Digit" : "Key") + name.toUpperCase() : "", windowsVirtualKeyCode: number, modifiers };
    await cdp("Input.dispatchKeyEvent", { type: types ? "keyDown" : "rawKeyDown", ...pressed, ...(types ? { text: types } : {}), ...(edit ? { commands: [edit] } : {}) }, page.session);
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", ...pressed }, page.session);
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
let claudeCode = false;
// Both take a moment to find. Told before then that there is neither, the
// agent's panel would ask for a key.
const looked = Promise.all([
  (async () => {
    if (!key && fs.existsSync(keyFile)) key = await protect(fs.readFileSync(keyFile, "utf8"), true);
    key ||= process.env.ANTHROPIC_API_KEY ?? "";
  })(),
  has("claude").then(found => (claudeCode = found)),
]);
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
const listening = new Promise<void>(done => server.listen(0, "127.0.0.1", done)).then(() => {
  address = "http://127.0.0.1:" + (server.address() as { port: number }).port;
});
// Says where this Aer is to be found, once it has a shell: one that was started
// while another runs never does, and that other is still the one to be found.
async function beFound() {
  await listening;
  const link = path.join(data, "agent.json");
  fs.writeFileSync(link, JSON.stringify({ address, token, cards: true }));
  writeLauncher(data, "aer-mcp", process.execPath, path.join(__dirname, "aer-mcp.cjs"), [link], false);
  writeLauncher(data, "aer", process.execPath, path.join(__dirname, "aer-cli.cjs"), [], false);
  if (persons) sayRunning();
}

// Which page is in front and which is beside it, so a video left playing in a
// tab that goes out of sight can float over the screen until its tab is back.
let front: string | null = null;
let beside: string | null = null;
let floats = true;
// A tab the computer's own engine draws is asked through the shell, the way a card's button asks it: Aer's
// program in its page sends the video out into the system's small window, and calls it home.
const askDrawn = (tab: string, what: "leave" | "home") => {
  if (shell) void evaluate(shell, `aer.mediaAct(${JSON.stringify(tab)}, ${JSON.stringify(what)})`).catch(() => {});
};
function nowInFront(target: string | null) {
  const left = front;
  front = target;
  if (left === target) return;
  sites.fronted(target);
  const back = target ? pages.get(target) : undefined;
  const drawnBack = target ? sites.drawnTab(target) : null;
  if (drawnBack) askDrawn(drawnBack, "home");
  else if (back && /^https?:/.test(back.url)) void holes.home(back).catch(() => {});
  const away = () => !!left && floats && left !== front && left !== beside;
  // A moment, so a tab that only moved to the other half of a split stays put.
  setTimeout(() => {
    if (!left || !away()) return;
    const tab = sites.drawnTab(left);
    if (tab) {
      askDrawn(tab, "leave");
      // The system takes its small window back when it is asked for while the one before is still on its way
      // home. The program there lets that pass, and is asked once more: asked twice, it does it once.
      return void setTimeout(() => away() && sites.drawnTab(left) === tab && askDrawn(tab, "leave"), 2400);
    }
    const page = pages.get(left);
    if (page && /^https?:/.test(page.url)) void holes.leave(page).catch(() => {});
  }, 150);
}

async function fromShell(channel: string, payload: any): Promise<unknown> {
  if (channel === "update:left") return builds.begun();
  if (channel === "update:take") return void builds.take();
  if (channel === "host:active") return void nowInFront(typeof payload === "string" ? payload : null);
  if (channel === "host:beside") return void ((beside = typeof payload === "string" ? payload : null), sites.fronted(beside));
  if (channel === "host:settings") return void ((floats = payload?.pip !== false), (protects = Array.isArray(payload?.protected) && payload.protected.length > 0));
  if (channel === "host:floating") {
    const page = pages.get(String(payload));
    return void (page && holes.out(page).catch(() => {}));
  }
  if (channel === "hole:paper") return void holes.paper({ ground: String(payload?.ground), dark: payload?.dark === true, corner: payload?.corner !== false });
  if (channel === "host:forget") return void sites.forget();
  if (channel === "host:drawn") {
    const [target, tab, url] = [String(payload?.target), String(payload?.id), typeof payload?.url === "string" ? payload.url : null];
    sites.drawnAt(target, tab, url);
    if (url && payload?.there === true) drawnThere.add(target);
    else drawnThere.delete(target);
    // An agent may be at work in the tab already, as in one it has just opened: the page that has now come to the
    // other engine is told so, however often word of it comes.
    const page = url && drivesDrawn ? pages.get(target) : undefined;
    if (page && attending.get(page.session)?.size) void driveDrawn(tab, { what: "attend", on: true }).catch(() => {});
    if (page && driven.has(page.session)) void driveDrawn(tab, { what: "driven", on: true }).catch(() => {});
    return;
  }
  if (channel === "site:list") return void sites.all();
  if (channel === "site:act") return sites.act(String(payload.target), String(payload.act), String(payload.value ?? ""));
  if (channel === "site:look") return void sites.look(typeof payload === "string" ? payload : null);
  if (channel === "site:refresh") return void sites.refresh(String(payload));
  if (channel === "site:settings") {
    sites.set(payload ?? {});
    // The first thing a shell says once it has its tabs.
    if (builds.up()) greet();
    return;
  }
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
  if (channel === "favicon:large") {
    // The page that is open on the site is asked first, and the site's front page where there is none or it has nothing.
    const url = String(typeof payload === "string" ? payload : (payload?.url ?? ""));
    const page = typeof payload === "object" && payload?.target ? pages.get(String(payload.target)) : undefined;
    // A tab only just opened is not on its site yet: it is given a moment to get there.
    for (let turn = 0; page && turn < 40 && hostOf(page.url) !== hostOf(url); turn++) await new Promise(done => setTimeout(done, 200));
    return (page && hostOf(page.url) === hostOf(url) && (await markThrough(page).catch(() => ""))) || largeMark(url);
  }
  if (channel === "user:name") return userName();
  if (channel === "photo:get") return photos.of({ have: payload?.have ? String(payload.have) : undefined, another: !!payload?.another });
  if (channel === "begun:list") return unfinished.all();
  if (channel === "begun:keep") return void unfinished.keep(payload);
  if (channel === "begun:drop") return void (typeof payload === "string" ? unfinished.drop(payload) : unfinished.clear());
  if (channel === "begun:go-on") return goingOn.goOn(String(payload?.url), Number(payload?.at), Number(payload?.length));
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
  if (/^agent:(state|engine|key|send)$/.test(channel)) await looked;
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
  // Not to the workers behind pages: one that is watched never goes to rest, and
  // every site ever opened would keep its own running.
  const filter = [...["browser", "tab", "service_worker", "shared_worker"].map(type => ({ type, exclude: true })), {}];
  await cdp("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter });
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
      // With the sidebar tucked away the page has the window but for a margin, as wide on every side.
      await inShell(`aerBridge.emit("shortcut", "toggle-sidebar")`);
      await wait(700);
      console.log("AER_HOST_TEST compact", JSON.stringify(await inShell(`(page => [page.left, innerWidth - page.right, innerHeight - page.bottom])(document.querySelector(".page").getBoundingClientRect())`)));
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
    // Asked from a new tab: several words, then Ctrl+Enter.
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
