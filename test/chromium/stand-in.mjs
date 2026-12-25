#!/usr/bin/env node
// Plays the fork on a machine that has no build of it, so the real host and the
// real shell can be run and tested there: ordinary Chrome, headless, with this
// program between it and the host. The shell is served over HTTP and shown to
// the host as chrome://aer, and the calls the C++ engine would answer are
// answered here, as far as the shell needs them. Not for Windows, which starts
// no scripts as programs and has the build itself. To look around with it:
//   node build.mjs && AER_CHROME=test/chromium/stand-in.mjs node dist/host.cjs
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { Socket } from "node:net";
import { extname, join } from "node:path";
import { MODEL } from "./stand-in-media.mjs";

const PLAIN = process.env.AER_PLAIN_CHROME ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "google-chrome");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const args = process.argv.slice(2);
const option = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? "";
const profile = option("user-data-dir");
const shellDir = option("aer-shell");
const sessionFile = join(profile, "aer-stand-in-session.json");
mkdirSync(profile, { recursive: true });

const web = createServer((request, answer) => {
  const file = join(shellDir, new URL(request.url, "http://x").pathname);
  let body = null;
  try {
    body = readFileSync(file);
  } catch {
    // Not one of the shell's files.
  }
  answer.writeHead(body ? 200 : 404, { "content-type": TYPES[extname(file)] ?? "text/plain", "cache-control": "no-store" }).end(body);
});
await new Promise(ready => web.listen(0, "127.0.0.1", ready));
const outside = `http://127.0.0.1:${web.address().port}/`;
const INSIDE = "chrome://aer/";

// Whatever the host asks for that ordinary Chrome understands is passed on.
const passed = args.filter(a => !/^--(user-data-dir|aer-[a-z]+|remote-debugging-pipe|window-position|enable-features)/.test(a) && !/^https?:/.test(a));
const chrome = spawn(
  PLAIN,
  ["--headless=new", `--user-data-dir=${profile}`, "--remote-debugging-pipe", "--window-size=1200,800", "--mute-audio", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--hide-scrollbars", ...passed, "about:blank"],
  { stdio: ["ignore", "ignore", process.env.AER_STAND_IN_LOUD ? "inherit" : "ignore", "pipe", "pipe"] },
);
chrome.on("exit", code => process.exit(code ?? 0));
// Asked of a page that is gone by then, as all are when Chrome closes.
process.on("unhandledRejection", error => console.error("stand-in:", error?.message ?? error));

const fromHost = new Socket({ fd: 3 });
const toHost = new Socket({ fd: 4 });
const frames = (stream, then) => {
  let rest = Buffer.alloc(0);
  stream.on("data", chunk => {
    rest = Buffer.concat([rest, chunk]);
    for (let end; (end = rest.indexOf(0)) >= 0; rest = rest.subarray(end + 1)) then(rest.subarray(0, end).toString("utf8"));
  });
};
// When the host goes, so does the browser, as the fork does.
fromHost.on("close", () => chrome.kill());
fromHost.on("error", () => chrome.kill());
toHost.on("error", () => {});
chrome.stdio[3].on("error", () => {});
frames(fromHost, text => chrome.stdio[3].write(text.replaceAll(INSIDE, outside) + "\0"));

// This program's own calls travel the same pipe, told apart by their numbers and sessions.
const OURS = 1e9;
let next = OURS;
const calls = new Map();
const mine = new Set();
const send = (method, params = {}, sessionId) =>
  new Promise((ok, fail) => {
    const id = next++;
    calls.set(id, answer => (answer.error ? fail(new Error(method + ": " + answer.error.message)) : ok(answer.result)));
    chrome.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0");
  });
frames(chrome.stdio[4], text => {
  const message = JSON.parse(text);
  if (message.id >= OURS) {
    calls.get(message.id)?.(message);
    calls.delete(message.id);
  } else if (mine.has(message.sessionId)) heard(message.method, message.params, message.sessionId);
  else toHost.write(text.replaceAll(outside, INSIDE) + "\0");
});

// ---- the engine's part

const tabs = new Map(); // by the shell's id
const ofTarget = target => [...tabs.values()].find(t => t.target === target);
let root = "";
let shell = { target: "", session: "" };
let blank = "";
let front = null;
let bounds = null;
const visited = [];
const asked = []; // the addresses the shell itself asked for, not those a link led to
const quiet = promise => promise.catch(() => {});
const run = async (session, expression, more = {}) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, ...more }, session)).result.value;
const emit = (channel, payload) => quiet(run(shell.session, `window.aerBridge?.emit(${JSON.stringify(channel)}, ${JSON.stringify(payload)})`));

const icons = new Map();
// Through the browser, which in a test knows only the test's own sites.
async function fetched(tab, address) {
  const { resource } = await send("Network.loadNetworkResource", { frameId: tab.target, url: address, options: { disableCache: false, includeCredentials: false } }, tab.session);
  const type = Object.entries(resource.headers ?? {}).find(([name]) => name.toLowerCase() === "content-type")?.[1] ?? "";
  if (!resource.success || !/^image/.test(type)) return "";
  const parts = [];
  for (let part; !part?.eof; parts.push(Buffer.from(part.data, part.base64Encoded ? "base64" : "utf8"))) part = await send("IO.read", { handle: resource.stream }, tab.session);
  await quiet(send("IO.close", { handle: resource.stream }, tab.session));
  return `data:${type.split(";")[0]};base64,${Buffer.concat(parts).toString("base64")}`;
}
async function iconOf(tab) {
  const address = await run(tab.session, `document.querySelector('link[rel~="icon"]')?.href || (location.protocol.startsWith("http") ? location.origin + "/favicon.ico" : "")`).catch(() => "");
  if (!address || address.startsWith("data:")) return address ?? "";
  if (!icons.has(address)) icons.set(address, fetched(tab, address).catch(() => ""));
  return icons.get(address);
}
async function report(tab) {
  const history = await send("Page.getNavigationHistory", {}, tab.session).catch(() => null);
  if (!history || tabs.get(tab.id) !== tab) return;
  const { currentIndex: at, entries } = history;
  const url = entries[at]?.url ?? tab.url;
  if (url === "about:blank") return;
  tab.title = entries[at].title || tab.title;
  visited.unshift({ url, title: tab.title });
  await emit("tab:update", { id: tab.id, target: tab.target, url: url.replace(outside + "terminal.html", "aer://terminal/").replace(outside + "diff.html", "aer://diff/"), title: tab.title, favicon: tab.icon ?? "", loading: !!tab.loading, audible: !!tab.media?.playing && !tab.muted, muted: !!tab.muted, canGoBack: at > 0 && entries[at - 1].url !== "about:blank", canGoForward: at < entries.length - 1 });
}

async function hold(tab, target) {
  tabs.set(tab.id, tab);
  tab.target = target;
  tab.session = (await send("Target.attachToTarget", { targetId: target, flatten: true }, root)).sessionId;
  mine.add(tab.session);
  await send("Page.enable", {}, tab.session);
  await send("Page.addScriptToEvaluateOnNewDocument", { source: MODEL }, tab.session);
  await size(tab);
  void watch(tab);
}
// One look at a time: of two under way, the earlier could be passed on last, and stay.
async function watch(tab) {
  for (; tabs.get(tab.id) === tab; await new Promise(r => setTimeout(r, 200))) {
    // Muting a tab makes Chromium let go of what it plays, so the shell hears of nothing.
    const { title, media } = await run(tab.session, `({ title: document.title, media: ${tab.muted ? null : `window.__aerMedia ? __aerMedia.changed(${JSON.stringify(tab.media ? 1 : 0)}) : undefined`} })`).catch(() => ({}));
    // DevTools says nothing of a title that a page changes by itself.
    if (title && title !== tab.shown) ((tab.shown = title), await report(tab));
    if (media === undefined || (media === null && !tab.media)) continue;
    const audible = tab.media?.playing;
    tab.media = media;
    await emit("media:update", { id: tab.id, media });
    if (audible !== media?.playing) await report(tab);
  }
}
const size = tab => bounds && quiet(send("Emulation.setDeviceMetricsOverride", { width: bounds.width, height: bounds.height, deviceScaleFactor: 0, mobile: false }, tab.session));
const inward = url => url.replace(/^aer:\/\/(terminal|diff)\/?/, (_, page) => outside + page + ".html");
const addressOf = input => (/^[a-z][a-z0-9+.-]*:/i.test(input) ? inward(input) : /^[^\s/]+\.[^\s/.]{2,}(\/|$)/.test(input) ? "https://" + input : "https://duckduckgo.com/?q=" + encodeURIComponent(input));

async function load(id, url, link = false) {
  if (!id || !url || tabs.has(id)) return;
  if (!link) asked.unshift(addressOf(url));
  const tab = { id, target: "", session: "", title: "", url };
  tabs.set(id, tab);
  const { targetId } = await send("Target.createTarget", { url: "about:blank", background: true }, root);
  await hold(tab, targetId);
  if (front === id) await quiet(send("Target.activateTarget", { targetId }, root));
  await send("Page.navigate", { url: addressOf(url) }, tab.session);
}

function heard(method, params, session) {
  if (session === shell.session) {
    if (method === "Runtime.bindingCalled" && params.name === "aerStandIn") {
      const [id, channel, json] = JSON.parse(params.payload);
      void handle(channel, JSON.parse(json))
        .catch(error => (console.error("stand-in:", channel, error.message), null))
        .then(value => id && quiet(run(shell.session, `aerBridge.reply(${id}, ${JSON.stringify(value ?? null)})`)));
    }
    return;
  }
  const tab = [...tabs.values()].find(t => t.session === session);
  if (tab && (method === "Page.frameStartedLoading" || method === "Page.frameStoppedLoading") && params.frameId === tab.target) {
    tab.loading = method === "Page.frameStartedLoading";
    void report(tab);
    if (!tab.loading) void iconOf(tab).then(icon => icon !== tab.icon && ((tab.icon = icon), report(tab)));
  }
  if (method === "Page.javascriptDialogOpening") void quiet(send("Page.handleJavaScriptDialog", { accept: true }, session));
  if (session !== root) return;
  if (method === "Target.targetInfoChanged") {
    const known = ofTarget(params.targetInfo.targetId);
    if (known && (known.title !== params.targetInfo.title || known.url !== params.targetInfo.url)) {
      Object.assign(known, { title: params.targetInfo.title, url: params.targetInfo.url });
      void report(known);
    }
  }
  if (method === "Target.targetCreated" && params.targetInfo.type === "page") {
    // One that the shell did not ask for: opened by a page, or by the host for an agent.
    const { targetId, url, openerId, browserContextId } = params.targetInfo;
    setTimeout(async () => {
      if (ofTarget(targetId) || targetId === shell.target || targetId === blank) return;
      // A private window's are nobody's business.
      const { targetInfo } = await send("Target.getTargetInfo", { targetId: shell.target }, root);
      if (browserContextId !== targetInfo.browserContextId) return;
      const id = "s" + targetId.slice(0, 10).toLowerCase();
      const tab = { id, title: "", url };
      try {
        await hold(tab, targetId);
      } catch {
        return void tabs.delete(id); // it was gone again before anybody had looked at it
      }
      await emit("tab:adopted", { id, target: targetId, url, active: !!openerId });
      // It may have loaded in the meantime, and then nothing more is heard of it.
      tab.icon = await iconOf(tab);
      await report(tab);
    }, 120);
  }
  if (method === "Target.targetDestroyed") {
    const gone = ofTarget(params.targetId);
    if (!gone) return;
    tabs.delete(gone.id);
    void emit("media:update", { id: gone.id, media: null });
    void emit("tab:remove", gone.id);
  }
}

async function handle(channel, said) {
  const tab = tabs.get(said?.id);
  if (channel === "session:load") {
    try {
      return JSON.parse(readFileSync(sessionFile, "utf8"));
    } catch {
      return null;
    }
  }
  if (channel === "session:save") return void writeFileSync(sessionFile, JSON.stringify(said));
  if (channel === "tab:load") return void (await load(said.id, said.url, said.link));
  if (channel === "tab:navigate") {
    if (tab) asked.unshift(addressOf(said.input));
    return void (tab ? await send("Page.navigate", { url: addressOf(said.input) }, tab.session) : await load(said.id, said.input));
  }
  if (channel === "tab:activate") {
    front = typeof said === "string" ? said : null;
    const targetId = tabs.get(front)?.target || blank;
    return void (await quiet(send("Target.activateTarget", { targetId }, root)));
  }
  if (channel === "tab:close" && tab) {
    tabs.delete(said.id);
    await quiet(send("Target.closeTarget", { targetId: tab.target }, root));
    return void (await emit("media:update", { id: said.id, media: null }));
  }
  if (channel === "tab:command" && tab) {
    if (said.command === "reload") await send("Page.reload", {}, tab.session);
    if (said.command === "back" || said.command === "forward") await run(tab.session, `history.${said.command}()`);
    if (said.command === "toggle-mute") {
      tab.muted = !tab.muted;
      if (tab.muted) ((tab.media = null), await emit("media:update", { id: tab.id, media: null }));
      else await run(tab.session, `window.__aerMedia?.changed(0)`).then(media => media && ((tab.media = media), emit("media:update", { id: tab.id, media })));
      await report(tab);
    }
    return null;
  }
  if (channel === "tab:history") {
    const held = tabs.get(said);
    if (!held) return { entries: [], index: 0 };
    const { currentIndex, entries } = await send("Page.getNavigationHistory", {}, held.session);
    const kept = entries.filter(e => e.url !== "about:blank");
    return { entries: kept.map(e => ({ url: e.url, title: e.title })), index: currentIndex - (entries.length - kept.length) };
  }
  if (channel === "find" && tab) {
    const matches = said.text ? await run(tab.session, `document.body.innerText.toLowerCase().split(${JSON.stringify(said.text.toLowerCase())}).length - 1`) : 0;
    const on = said.fresh ? 0 : tab.found - 1 + (said.forward ? 1 : matches - 1);
    tab.found = matches && (on % matches) + 1;
    return void (await emit("find:result", { id: tab.id, matches, active: tab.found }));
  }
  if (channel === "history:search" || channel === "history:recent") return visited.filter(v => channel === "history:recent" || (v.url + v.title).toLowerCase().includes(String(said).toLowerCase())).slice(0, 8);
  // The sites gone to most, each at its front door and with its mark. A search is no visit to the place that searches.
  if (channel === "history:top") {
    const sites = new Map();
    for (const address of asked) {
      const at = new URL(address);
      if (!/^https?:$/.test(at.protocol) || at.host === "duckduckgo.com") continue;
      const site = sites.get(at.host) ?? { url: at.origin + "/", title: at.host, icon: [...tabs.values()].find(t => t.icon && t.url.startsWith(at.origin + "/"))?.icon ?? "", count: 0 };
      site.count++;
      sites.set(at.host, site);
    }
    return [...sites.values()].sort((a, b) => b.count - a.count).slice(0, 20).map(({ count, ...site }) => site);
  }
  if (channel === "page:bounds") {
    if (said?.width > 0) bounds = { width: Math.round(said.width), height: Math.round(said.height) };
    for (const each of tabs.values()) if (each.session) await size(each);
    return null;
  }
  if (channel === "window:frame") return { corner: 8, floats: true };
  if (channel === "media:list") for (const each of tabs.values()) if (each.media) await emit("media:update", { id: each.id, media: each.media });
  if (channel === "media:act" && tab) await run(tab.session, `window.__aerMedia?.act(${JSON.stringify(said.action)}, ${JSON.stringify(said.seconds ?? null)})`, { userGesture: true });
  return null;
}

root = (await send("Target.attachToBrowserTarget")).sessionId;
mine.add(root);
shell.target = (await send("Target.getTargets", {}, root)).targetInfos.find(t => t.type === "page").targetId;
shell.session = (await send("Target.attachToTarget", { targetId: shell.target, flatten: true }, root)).sessionId;
mine.add(shell.session);
await send("Page.enable", {}, shell.session);
await send("Runtime.enable", {}, shell.session);
await send("Runtime.addBinding", { name: "aerStandIn" }, shell.session);
await send("Emulation.setFocusEmulationEnabled", { enabled: true }, shell.session);
await send("Page.addScriptToEvaluateOnNewDocument", { source: `window.chrome ??= {}; chrome.send = (name, args) => aerStandIn(JSON.stringify(args));` }, shell.session);
// The pages get a window of their own, with a blank tab that is in front when no other is.
blank = (await send("Target.createTarget", { url: "about:blank", newWindow: true }, root)).targetId;
await send("Target.setDiscoverTargets", { discover: true }, root);
await send("Page.navigate", { url: outside + "index.html" }, shell.session);
