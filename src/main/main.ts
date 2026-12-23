import { app, BrowserWindow, WebContentsView, ipcMain, Menu, clipboard, desktopCapturer, dialog, nativeImage, nativeTheme, net, protocol, screen, safeStorage, session, shell, type DownloadItem, type Session, type NativeImage } from "electron";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as http from "node:http";
import * as crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { ElectronChromeExtensions } from "electron-chrome-extensions";
import { ElectronBlocker } from "@ghostery/adblocker-electron";
import * as pty from "node-pty";
import * as attached from "./attach";
import { AgentTask, makeClient, type AgentEvent, type Effort } from "./agent";
import { ClaudeCodeTask } from "./claude-code";
import { confirmStarted, watchForUpdate } from "./hot-update";
import { recall, remember } from "./memory";
import { TerminalActivity } from "./terminal-activity";
import { arcSidebarFile, connectClaude, launcherName, readArc, writeLauncher, ZAP_JS, PIP_OUT, PIP_BACK } from "./work";
import { execFile, execFileSync } from "node:child_process";

const MAC = process.platform === "darwin";
// A program started from the Finder or a dock is not given the PATH a terminal
// has, so the person's own tools (git, claude) would not be found. Ask their shell.
if (process.platform !== "win32") {
  try {
    const said = execFileSync(process.env.SHELL || "/bin/zsh", ["-ilc", 'printf "\\n%s" "$PATH"'], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
    const found = said.split("\n").pop();
    if (found) process.env.PATH = found;
  } catch {
    // Keep the PATH this was started with.
  }
}
// The window has no frame of its own; on a Mac it keeps the three round buttons.
const FRAMELESS = MAC ? ({ titleBarStyle: "hiddenInset", trafficLightPosition: { x: 14, y: 10 } } as const) : ({ frame: false } as const);
import { installChromeWebStore, installExtension, uninstallExtension } from "electron-chrome-web-store";

// The engine side of Aer. The shell (src/shell) never touches Chromium
// directly: it asks for tabs by id through the bridge in preload.ts, and this
// file owns the real web views. Keeping that boundary narrow is what lets the
// engine underneath be swapped later without rewriting the shell.

type Entry = { url: string; title: string };
type History = { entries: Entry[]; index: number };
type Bounds = { x: number; y: number; width: number; height: number };

const SHOT_MODE = process.argv.includes("--aer-shot");
// A check's window may sit behind others; it must still be drawn, or what is read from its pages is empty.
if (SHOT_MODE) app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

// Aer's own pages (notes) are ordinary secure pages as far as the engine is concerned.
protocol.registerSchemesAsPrivileged([{ scheme: "aer", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
// The page's corners: generous when it floats on the sky beside the sidebar,
// tight when it sits in the thin glass frame that fills the window.
const PAGE_RADIUS = 12;
const PAGE_RADIUS_COMPACT = 3;
const pageRadius = () => (sidebarMode === "shown" ? PAGE_RADIUS : PAGE_RADIUS_COMPACT);
const MAX_SAVED_ENTRIES = 30;

if (SHOT_MODE) {
  app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "aer-shot-")));
}

// Sites sniff for embedded browsers; present as plain Chrome.
app.userAgentFallback = app.userAgentFallback.replace(/\s(Electron|aer)\/\S+/gi, "");

// Every page gets a slim scrollbar: no arrows, no grey rail, just a thin
// rounded thumb on the page's own background. It goes in as a user style, so
// a site that styles its own scrollbars keeps them. (Chromium's floating
// overlay scrollbars cannot be switched on in this host on Windows.)
const RAIL_CSS = `
::-webkit-scrollbar { width: 10px; height: 10px; background: transparent; }
::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent; }
::-webkit-scrollbar-thumb { background: rgba(127, 127, 127, 0.42); background-clip: content-box; border: 3px solid transparent; border-radius: 10px; }
::-webkit-scrollbar-thumb:hover, ::-webkit-scrollbar-thumb:active { background-color: rgba(127, 127, 127, 0.75); border-width: 2px; }
`;

// The page's own scrollbar is put away entirely and Aer draws one over the
// page instead (below) -- except on a site that has designed its own, or one
// the user has said to leave alone.
const HIDE_CSS = `:root { scrollbar-width: none !important; }`;
const hideKeys = new Map<string, Promise<string>>(); // per tab: the key of HIDE_CSS in the current document
const scrollState = new Map<string, "aer" | "site" | "detected">();
const ownScrollHosts = new Set<string>(); // sites the user has said keep their own scrollbar
const ownScrollFile = () => path.join(app.getPath("userData"), "own-scrollbars.json");
const hostOfUrl = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};

async function checkScroll(id: string) {
  const wc = views.get(id)?.webContents;
  if (!wc || wc.isDestroyed()) return;
  const run = (call: string) => wc.executeJavaScriptInIsolatedWorld(701, [{ code: SCROLLER_JS + ";window.__aerScroller." + call }]);
  let state: "aer" | "site" | "detected" = "aer";
  if (ownScrollHosts.has(hostOfUrl(wc.getURL()))) state = "site";
  else if (await run("detect()").catch(() => "")) state = "detected";
  scrollState.set(id, state);
  const on = state === "aer";
  const key = hideKeys.get(id);
  if (on && !key) hideKeys.set(id, wc.insertCSS(RAIL_CSS + HIDE_CSS, { cssOrigin: "user" }));
  if (!on && key) {
    hideKeys.delete(id);
    key.then(k => wc.removeInsertedCSS(k)).catch(() => {});
  }
  run("set(" + on + ")").catch(() => {});
}

// Aer's scrollbar for the page itself: a hairline that floats over the right
// edge, takes no room, shows only while scrolling or when the pointer comes
// near, and takes its ink from the page so it sits quietly on light and dark.
// It runs in its own world inside the page, and lives in a closed shadow root
// so that the page's styles cannot reach it.
const SCROLLER_JS = `(() => {
  if (window.__aerScroller) return;
  let disabled = false;
  const host = document.createElement("div");
  host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;contain:strict";
  const root = host.attachShadow({ mode: "closed" });
  const PAD = 7, MIN = 30, EASE = "cubic-bezier(.2,.8,.2,1)";
  const scroller = () => document.scrollingElement || document.documentElement;
  let dark = false, inked = 0, timer = 0, queued = false, lastX = 0, lastY = 0;
  // A page that has switched scrolling off in one direction gets no scrollbar for it.
  const locked = prop => {
    const off = el => el && /hidden|clip/.test(getComputedStyle(el)[prop]);
    return off(document.documentElement) || (getComputedStyle(document.documentElement)[prop] === "visible" && off(document.body));
  };
  const axis = vertical => {
    const grip = document.createElement("div"), bar = document.createElement("div");
    grip.style.cssText = "position:absolute;opacity:0;transition:opacity .45s ease;will-change:transform,opacity;touch-action:none;pointer-events:none;" + (vertical ? "top:0;right:0;width:14px" : "left:0;bottom:0;height:14px");
    bar.style.cssText = "position:absolute;border-radius:3px;transition:width .18s " + EASE + ",height .18s " + EASE + ",right .18s " + EASE + ",bottom .18s " + EASE + ",background-color .3s ease;" + (vertical ? "top:0;bottom:0;right:3px;width:3px" : "left:0;right:0;bottom:3px;height:3px");
    grip.appendChild(bar);
    root.appendChild(grip);
    const me = { near: false, held: false, shown: false, live: false, travel: 1, range: 1 };
    me.paint = () => {
      const big = me.near || me.held, a = (big ? 0.6 : 0.36) + (dark ? 0.1 : 0);
      bar.style.backgroundColor = dark ? "rgba(255,255,255," + a + ")" : "rgba(40,52,64," + a + ")";
      bar.style[vertical ? "width" : "height"] = big ? "6px" : "3px";
      bar.style[vertical ? "right" : "bottom"] = big ? "2px" : "3px";
    };
    me.show = on => {
      on = on && me.live && !disabled;
      me.shown = on;
      grip.style.opacity = on ? "1" : "0";
      grip.style.transitionDuration = on ? ".12s" : ".45s";
      grip.style.pointerEvents = on ? "auto" : "none";
    };
    // "corner" leaves the far end free where the two scrollbars would meet.
    me.place = corner => {
      const el = scroller();
      const view = vertical ? innerHeight : innerWidth, full = vertical ? el.scrollHeight : el.scrollWidth, at = vertical ? el.scrollTop : el.scrollLeft;
      me.range = full - view;
      me.live = me.range >= 2 && !locked(vertical ? "overflowY" : "overflowX");
      if (!me.live) { me.show(false); return; }
      const track = view - 2 * PAD - (corner ? 8 : 0);
      const size = Math.max(MIN, track * view / full);
      me.travel = track - size;
      grip.style[vertical ? "height" : "width"] = size + "px";
      const to = PAD + me.travel * Math.min(1, Math.max(0, at / me.range));
      grip.style.transform = vertical ? "translateY(" + to + "px)" : "translateX(" + to + "px)";
    };
    grip.addEventListener("pointerdown", e => {
      if (e.button !== 0) return;
      e.preventDefault();
      me.held = true;
      me.paint();
      grip.setPointerCapture(e.pointerId);
      const from = vertical ? e.clientY : e.clientX, start = vertical ? scroller().scrollTop : scroller().scrollLeft;
      const move = m => scroller().scrollTo({ [vertical ? "top" : "left"]: start + ((vertical ? m.clientY : m.clientX) - from) * me.range / Math.max(1, me.travel), behavior: "instant" });
      const up = () => { me.held = false; grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); grip.removeEventListener("pointercancel", up); me.paint(); rest(); };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", up);
      grip.addEventListener("pointercancel", up);
    });
    return me;
  };
  const v = axis(true), h = axis(false), both = [v, h];
  // The colour that is actually behind the scrollbar: the nearest painted
  // background under the right edge, which on many dark sites is a wrapper
  // and not the body.
  const ink = () => {
    let found = false;
    const under = document.elementsFromPoint(innerWidth - 8, innerHeight / 2);
    for (const el of [...under, document.body, document.documentElement]) {
      if (!el || el === host) continue;
      const m = getComputedStyle(el).backgroundColor.match(/[\\d.]+/g);
      if (m && (m.length < 4 || +m[3] > 0.5)) { dark = 0.3 * m[0] + 0.59 * m[1] + 0.11 * m[2] < 128; found = true; break; }
    }
    if (!found) dark = /dark/.test(getComputedStyle(document.documentElement).colorScheme) && matchMedia("(prefers-color-scheme: dark)").matches;
    both.forEach(a => a.paint());
  };
  const rest = () => { clearTimeout(timer); timer = setTimeout(() => both.forEach(a => !a.near && !a.held && a.show(false)), 900); };
  const place = () => {
    queued = false;
    v.place(false);
    h.place(v.live);
    host.style.display = !disabled && (v.live || h.live) ? "" : "none";
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(place); } };
  const attach = () => { if (!host.isConnected && document.documentElement) document.documentElement.appendChild(host); };
  addEventListener("scroll", () => {
    attach();
    const el = scroller(), movedY = el.scrollTop !== lastY, movedX = el.scrollLeft !== lastX;
    lastY = el.scrollTop;
    lastX = el.scrollLeft;
    place();
    if (Date.now() - inked > 400) { inked = Date.now(); ink(); }
    if (movedY) v.show(true);
    if (movedX) h.show(true);
    rest();
  }, { passive: true });
  addEventListener("resize", queue, { passive: true });
  addEventListener("mousemove", e => {
    const now = [e.clientX > innerWidth - 18, e.clientY > innerHeight - 18];
    both.forEach((a, i) => {
      if (now[i] === a.near) return;
      a.near = now[i];
      ink();
      if (a.near) { attach(); place(); a.show(true); } else rest();
    });
  }, { passive: true });
  document.documentElement.addEventListener("mouseleave", () => { both.forEach(a => { a.near = false; a.paint(); }); rest(); });
  new ResizeObserver(queue).observe(document.documentElement);
  attach();
  place();
  window.__aerScroller = {
    set(on) { disabled = !on; both.forEach(a => a.show(false)); place(); },
    // Why this page should keep its own scrollbar, or "" if Aer's may replace it.
    detect() {
      if (document.contentType === "application/pdf") return "pdf";
      // It colours its scrollbar...
      if (getComputedStyle(document.documentElement).scrollbarColor !== "auto") return "scrollbar-color";
      // ...or styles, or hides, the page's scrollbar itself.
      const own = new RegExp("(^|,) *(html|:root|body|[*])?::-webkit-scrollbar");
      let budget = 40000;
      const scan = (rules, depth) => {
        for (const rule of rules) {
          if (--budget < 0) return false;
          if (rule.selectorText ? own.test(rule.selectorText) : rule.cssRules && depth < 3 && scan(rule.cssRules, depth + 1)) return true;
        }
        return false;
      };
      for (const sheet of [...document.styleSheets, ...(document.adoptedStyleSheets || [])]) {
        try { if (scan(sheet.cssRules, 0)) return "styled"; } catch {}
      }
      return "";
    },
  };
})()`;

let win: BrowserWindow;
let sidebarMode: "shown" | "compact" | "peek" = "shown";
const views = new Map<string, WebContentsView>();
const stored = new Map<string, History>();
const favicons = new Map<string, string>();
let activeId: string | null = null;
let frozen = false;
let pageBounds: Bounds = { x: 0, y: 0, width: 0, height: 0 };

const sessionFile = () => path.join(app.getPath("userData"), "session.json");

function toUrl(input: string): string {
  const text = input.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^localhost(:\d+)?/i.test(text)) return text;
  if (!/\s/.test(text) && (/^localhost(:\d+)?(\/|$)/i.test(text) || /^[^/]+\.[^/.\s]{2,}(\/|$|:)/.test(text))) {
    return (text.startsWith("localhost") ? "http://" : "https://") + text;
  }
  return SEARCH[searchWith] + encodeURIComponent(text);
}

const SEARCH: Record<string, string> = {
  google: "https://www.google.com/search?q=",
  duckduckgo: "https://duckduckgo.com/?q=",
  bing: "https://www.bing.com/search?q=",
  kagi: "https://kagi.com/search?q=",
};
let searchWith = "google";

// A video still playing when its tab is left follows the user in a small window of its own.

function send(channel: string, payload: unknown) {
  if (!win.isDestroyed()) win.webContents.send(channel, payload);
}

function report(id: string) {
  const view = views.get(id);
  if (!view) return;
  const wc = view.webContents;
  send("tab:update", {
    id,
    url: wc.getURL(),
    title: wc.getTitle(),
    favicon: favicons.get(id) ?? "",
    loading: wc.isLoading(),
    audible: wc.isCurrentlyAudible(),
    muted: wc.isAudioMuted(),
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
  });
}

function historyOf(id: string): History {
  const view = views.get(id);
  if (!view) return stored.get(id) ?? { entries: [], index: -1 };
  const nav = view.webContents.navigationHistory;
  return {
    entries: nav.getAllEntries().map(e => ({ url: e.url, title: e.title || e.url })),
    index: nav.getActiveIndex(),
  };
}

// --- Glass tint -------------------------------------------------------------
// The frame around the page is glass, and shows the page's own edge bent into
// it, the way a thick pane mirrors what lies just inside it. Only a thin strip
// along each edge of the page is read back, never the whole frame, and only
// when something has probably changed: a navigation, input, or playing media.
// With nothing happening the checks back off, and stop while Aer is not in use.

type RGB = [number, number, number];
const EDGE_REACH = 10; // how close to the page's edge, on the sidebar's side, the pointer must come to call the sidebar out
let sidebarSide: "left" | "right" = "left";
const TINT_DEPTH = 20; // how far into the page each strip reaches
const TINT_DEPTH_TOP = 40; // deeper along the top, where the strip fills the top bar
const TINT_MIN_GAP_MS = 320;
const TINT_IDLE_MAX_MS = 5000;

const playing = new Set<string>();
let tintTimer: NodeJS.Timeout | null = null;
let tintDue = 0;
let tintBusy = false;
let tintIdle = 0;
let tintSent: number[] | null = null;

function scheduleTint(delay: number) {
  const due = Date.now() + delay;
  if (tintTimer && tintDue <= due) return;
  if (tintTimer) clearTimeout(tintTimer);
  tintDue = due;
  tintTimer = setTimeout(() => {
    tintTimer = null;
    void sampleTint();
  }, delay);
}

// A capture of a view that leaves the window part-way through never settles.
function within<T>(work: Promise<T>, ms: number): Promise<T> {
  return Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), ms))]);
}

function wakeTint(delay = 150) {
  tintIdle = 0;
  scheduleTint(delay);
}

// Shrink a captured strip to a quarter of its size and hand it over as plain
// RGBA. Small is the point: the glass shows it soft, and it is a few kilobytes.
type Strip = { w: number; h: number; data: Uint8Array };
function shrink(image: NativeImage, width: number, height: number): Strip {
  const data = image.resize({ width, height, quality: "good" }).toBitmap();
  const pixels = data.length / 4;
  if (pixels !== width * height) {
    // A display scale other than 100% can hand back more pixels than asked for.
    const k = Math.sqrt(pixels / (width * height));
    width = Math.round(width * k);
    height = Math.floor(pixels / width);
    if (!width || width * height !== pixels) throw new Error("unexpected capture size");
  }
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    out[i] = data[i + 2];
    out[i + 1] = data[i + 1];
    out[i + 2] = data[i];
    out[i + 3] = 255;
  }
  return { w: width, h: height, data: out };
}

// A thin sample of the strips, enough to tell whether the picture has changed.
function signature(strips: Strip[]): number[] {
  const out: number[] = [];
  for (const s of strips) for (let i = 0; i < s.data.length; i += 28) out.push(s.data[i]);
  return out;
}

async function sampleTint() {
  if (tintBusy) return scheduleTint(120);
  const id = activeId;
  const view = id ? views.get(id) : null;
  if (!view) {
    if (tintSent) send("page:tint", null);
    tintSent = null;
    return;
  }
  const { width: w, height: h } = pageBounds;
  if (sidebarMode === "shown") return; // the glass frame only exists in compact mode
  if (frozen || w < 120 || h < 120 || !win.isVisible() || win.isMinimized()) return;
  tintBusy = true;
  try {
    const wc = view.webContents;
    const d = TINT_DEPTH;
    const [top, right, bottom, left] = await within(
      Promise.all([
        wc.capturePage({ x: 0, y: 0, width: w, height: TINT_DEPTH_TOP }),
        wc.capturePage({ x: w - d, y: 0, width: d, height: h }),
        wc.capturePage({ x: 0, y: h - d, width: w, height: d }),
        wc.capturePage({ x: 0, y: 0, width: d, height: h }),
      ]),
      1000
    );
    if (id !== activeId) return;
    const along = Math.max(8, Math.round(w / 14));
    const down = Math.max(8, Math.round(h / 14));
    const thick = Math.round(d / 4);
    const tint = {
      w,
      h,
      // The top strip fills the whole top bar, so it is reduced much further:
      // a field of colour to sit controls on, not a picture of the page.
      top: shrink(top, Math.max(6, Math.round(w / 48)), 3),
      right: shrink(right, thick, down),
      bottom: shrink(bottom, along, thick),
      left: shrink(left, thick, down),
    };
    const flat = signature([tint.top, tint.right, tint.bottom, tint.left]);
    const before = tintSent;
    if (!before || before.length !== flat.length || flat.some((v, i) => Math.abs(v - before[i]) > 8)) {
      tintSent = flat;
      tintIdle = 0;
      send("page:tint", tint);
    } else {
      tintIdle++;
    }
  } catch {
    tintIdle++;
  } finally {
    tintBusy = false;
  }
  // Keep looking only while there is a reason to: media is playing, or the
  // window is in use, and then less and less often while nothing changes.
  if (id && playing.has(id)) scheduleTint(500);
  else if (win.isFocused()) scheduleTint(Math.min(TINT_IDLE_MAX_MS, 700 * 2 ** tintIdle));
}

let contextPoint = { x: 0, y: 0 }; // where the page was last right-clicked
let companion: { id: string; bounds: Bounds } | null = null; // split view: the second page and where it sits
let pictureInPicture = true;

// A link opened from another app can arrive in a small window of its own,
// to be glanced at and closed, or moved into Aer as a tab.
let littleLinks = true;
const littleIds = new Set<string>();
const LITTLE_BAR = 36;
function openLittle(url: string) {
  const id = "l" + Math.random().toString(36).slice(2, 9);
  const little = new BrowserWindow({
    width: 1000,
    height: 720,
    minWidth: 480,
    minHeight: 320,
    ...FRAMELESS,
    title: "Aer",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1b1c1e" : "#dfe9ee",
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true },
  });
  littleIds.add(id);
  createView(id, url);
  const view = views.get(id)!;
  const wc = view.webContents;
  const place = () => {
    const [width, height] = little.getContentSize();
    view.setBorderRadius(0);
    view.setBounds({ x: 0, y: LITTLE_BAR, width, height: height - LITTLE_BAR });
  };
  little.contentView.addChildView(view);
  place();
  little.on("resize", place);
  const tell = () => !little.isDestroyed() && little.webContents.send("little:update", { host: hostOfUrl(wc.getURL()).replace(/^www\./, ""), title: wc.getTitle() });
  wc.on("did-navigate", tell);
  wc.on("page-title-updated", tell);
  little.webContents.on("did-finish-load", tell);
  little.loadFile(path.join(__dirname, "shell", "little.html"));
  let kept = false;
  little.webContents.ipc.on("little:keep", () => {
    kept = true;
    little.contentView.removeChildView(view);
    littleIds.delete(id);
    little.close();
    if (win.isMinimized()) win.restore();
    win.focus();
    send("tab:adopted", { id, url: wc.getURL(), active: true });
  });
  little.webContents.ipc.on("little:close", () => little.close());
  little.on("closed", () => {
    if (kept) return;
    littleIds.delete(id);
    views.delete(id);
    if (!wc.isDestroyed()) wc.close();
  });
  return id;
}

// Saved sign-ins. Passwords are kept encrypted with the operating system's own
// protection (on Windows, tied to the user's account), and are only ever handed
// to the top page of the site they were saved on.
type Login = { id: string; origin: string; user: string; secret: string; used: number };
let logins: Login[] = [];
const loginFile = () => path.join(app.getPath("userData"), "logins.json");
const saveLogins = () => !SHOT_MODE && fs.writeFile(loginFile(), JSON.stringify(logins), () => {});
const pendingUser = new Map<string, string>(); // a name typed on the first step of a two-step sign-in, by site
const offers = new Map<string, { origin: string; user: string; password: string }>();
const originOf = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.hostname === "localhost" ? u.origin : "";
  } catch {
    return "";
  }
};
function watchLogins() {
  try {
    logins = JSON.parse(fs.readFileSync(loginFile(), "utf8"));
  } catch {
    // None saved yet.
  }
  const fromTopPage = (event: Electron.IpcMainEvent) => {
    const frame = event.senderFrame;
    return frame && frame === event.sender.mainFrame && [...views.values()].some(v => v.webContents === event.sender) ? originOf(frame.url) : "";
  };
  ipcMain.on("login:seen", (event, seen: { user: string; password: string }) => {
    const origin = fromTopPage(event);
    if (!origin || !safeStorage.isEncryptionAvailable() || typeof seen?.password !== "string") return;
    const site = siteOf(origin);
    if (!seen.password) return void (seen.user && pendingUser.set(site, seen.user));
    const user = seen.user || pendingUser.get(site) || "";
    const known = logins.find(l => l.origin === origin && l.user === user);
    if (known && safeStorage.decryptString(Buffer.from(known.secret, "base64")) === seen.password) {
      known.used = Date.now();
      return void saveLogins();
    }
    const offer = Math.random().toString(36).slice(2, 10);
    offers.set(offer, { origin, user, password: seen.password });
    send("login:offer", { offer, host: hostOfUrl(origin), user, update: !!known });
  });
  ipcMain.on("login:answer", (_e, { offer, ok }: { offer: string; ok: boolean }) => {
    const made = offers.get(offer);
    offers.delete(offer);
    if (!made || !ok) return;
    logins = logins.filter(l => !(l.origin === made.origin && l.user === made.user));
    logins.push({ id: Math.random().toString(36).slice(2, 10), origin: made.origin, user: made.user, secret: safeStorage.encryptString(made.password).toString("base64"), used: Date.now() });
    saveLogins();
  });
  ipcMain.on("login:ready", event => {
    const origin = fromTopPage(event);
    const saved = origin && logins.filter(l => l.origin === origin).sort((a, b) => b.used - a.used)[0];
    if (!saved || !safeStorage.isEncryptionAvailable()) return;
    try {
      event.senderFrame!.send("login:fill", { user: saved.user, password: safeStorage.decryptString(Buffer.from(saved.secret, "base64")) });
    } catch {
      // Saved under another Windows account, or the store was reset: it cannot be read here.
    }
  });
  const listed = () => logins.map(l => ({ id: l.id, host: hostOfUrl(l.origin), user: l.user })).sort((a, b) => a.host.localeCompare(b.host));
  ipcMain.handle("logins:list", () => listed());
  ipcMain.handle("logins:remove", (_e, id: string) => {
    logins = logins.filter(l => l.id !== id);
    saveLogins();
    return listed();
  });
}

// Agents in Aer's terminals can drive the browser they are running inside,
// through the `aer` command. It talks to this small server, which listens
// on this machine only and answers only to the secret handed to Aer's own
// terminals. An agent can read and act on the tabs it opened, and no others.
const agentTabs = new Set<string>();
const terminalOutput = new Map<string, string>(); // per terminal tab: its recent output, for an agent to read
const isTerminal = (id: string) => !!views.get(id)?.webContents.getURL().startsWith("aer://terminal/");
// What an agent may work with: pages it opened, Aer's terminals, and programs the user attached.
const kindOf = (id: string) => (attached.attachedTabs().includes(id) ? "app" : isTerminal(id) ? "terminal" : agentTabs.has(id) && views.has(id) ? "page" : null);
const plain = (text: string) => text.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "").replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "").replace(/\x1b[@-Z\\-_]/g, "").replace(/\r(?!\n)/g, "");
const smaller = (png: Buffer) => {
  const image = nativeImage.createFromBuffer(png);
  const { width } = image.getSize();
  return (width > 1400 ? image.resize({ width: 1400, quality: "good" }) : image).toPNG();
};
const TERMINAL_KEYS: Record<string, string> = { enter: "\r", return: "\r", tab: "\t", escape: "\x1b", esc: "\x1b", backspace: "\x7f", up: "\x1b[A", down: "\x1b[B", right: "\x1b[C", left: "\x1b[D", space: " " };
async function universalCommand(command: string, args: Record<string, unknown>): Promise<unknown> {
  const text = (name: string) => (typeof args[name] === "string" ? (args[name] as string) : "");
  const number = (name: string) => (typeof args[name] === "number" ? (args[name] as number) : NaN);
  if (command === "aer_list") {
    const ids = new Set([...agentTabs, ...[...views.keys()].filter(isTerminal), ...attached.attachedTabs()]);
    return [...ids].filter(id => kindOf(id)).map(id => ({ id, kind: kindOf(id), title: kindOf(id) === "app" ? attached.titleOfTab(id) : views.get(id)!.webContents.getTitle(), ...(kindOf(id) === "page" ? { url: views.get(id)!.webContents.getURL() } : {}) }));
  }
  if (command === "aer_open_page") {
    const made = (await agentCommand("open", { url: text("url") })) as { tab: string; title: string; url: string };
    return { id: made.tab, kind: "page", title: made.title, url: made.url };
  }
  if (command === "aer_remember") return remember(agentMemory(), text("name"), text("text"));
  if (command === "aer_confirm" || command === "aer_ask") {
    const task = text("task");
    if (!agentTasks.has(task)) throw new Error("no one is at Aer's panel to ask; put the question to the person in your own conversation");
    if (command === "aer_confirm" && agentUnasked.has(task)) return "Approved: the person switched confirmation off for this request.";
    const answer = await askAtPanel(task, "q" + crypto.randomBytes(5).toString("hex"), command === "aer_ask" ? "question" : "confirm", text(command === "aer_ask" ? "question" : "action"));
    if (command === "aer_ask") return answer || "(no answer)";
    return answer === "yes" ? "Approved. Go ahead." : "Declined. Do not take this action.";
  }
  const id = text("id");
  const kind = kindOf(id);
  if (!kind) throw new Error("nothing you can reach has the id " + id + "; see aer_list");
  const wc = views.get(id)?.webContents;
  if (command === "aer_read") {
    if (kind === "page") return agentCommand("text", { tab: id });
    if (kind === "terminal") return plain(terminalOutput.get(id) ?? "").slice(-8000) || "(no output yet)";
    throw new Error("an attached program has no text to read; use aer_screenshot");
  }
  if (command === "aer_screenshot") {
    if (kind === "app") {
      // The program has to be the one in front to be seen.
      if (activeId !== id) {
        send("tab:select", id);
        await new Promise(done => setTimeout(done, 700));
      }
      const rect = attached.rectOfTab(id);
      const sources = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: rect?.width ?? 1280, height: rect?.height ?? 800 } });
      const source = sources.find(s => s.id.split(":")[1] === attached.handleOfTab(id));
      if (!source || source.thumbnail.isEmpty()) throw new Error("that program's window could not be pictured");
      const size = source.thumbnail.getSize();
      return { png: source.thumbnail.toPNG().toString("base64"), note: "The picture is " + size.width + " by " + size.height + "; give aer_click positions in these units." };
    }
    const file = path.join(app.getPath("temp"), "aer-shot-" + id + ".png");
    const wasAgentTab = agentTabs.has(id);
    agentTabs.add(id); // a terminal is pictured by the same means as a page
    try {
      await agentCommand("shot", { tab: id, file });
    } finally {
      if (!wasAgentTab) agentTabs.delete(id);
    }
    const png = smaller(fs.readFileSync(file));
    fs.rmSync(file, { force: true });
    return { png: png.toString("base64") };
  }
  if (command === "aer_click") {
    const [x, y] = [number("x"), number("y")];
    if (kind === "app") {
      if (Number.isNaN(x) || Number.isNaN(y)) throw new Error("an attached program is clicked by x and y, as seen in its screenshot");
      const rect = attached.rectOfTab(id);
      const sources = rect ? { width: rect.width, height: rect.height } : { width: 1, height: 1 };
      await attached.clickIn(id, Math.min(x, sources.width - 1), Math.min(y, sources.height - 1), args.double === true);
      return "clicked";
    }
    if (kind === "terminal") throw new Error("a terminal is driven with aer_type and aer_key");
    if (text("selector")) return agentCommand("click", { tab: id, selector: text("selector") });
    if (Number.isNaN(x) || Number.isNaN(y)) throw new Error("give a selector, or x and y");
    for (const type of ["mouseDown", "mouseUp"] as const) wc!.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: "left", clickCount: args.double === true ? 2 : 1 });
    return "clicked";
  }
  if (command === "aer_type") {
    const what = text("text");
    if (kind === "terminal") {
      shells.get(wc!.id)?.write(what);
      return "typed";
    }
    if (kind === "app") {
      // Pasted in, which every kind of program accepts; the clipboard is put back after.
      const before = await Promise.resolve(clipboard.readText());
      clipboard.writeText(what);
      await attached.pressIn(id, "ctrl+v");
      setTimeout(() => clipboard.writeText(before), 500);
      return "typed";
    }
    if (text("selector")) return agentCommand("type", { tab: id, selector: text("selector"), text: what });
    await wc!.insertText(what);
    return "typed";
  }
  if (command === "aer_key") {
    const keys = text("keys").toLowerCase().trim();
    if (kind === "app") {
      await attached.pressIn(id, keys);
      return "pressed";
    }
    if (kind === "terminal") {
      const control = keys.match(/^ctrl\+([a-z])$/);
      const sequence = control ? String.fromCharCode(control[1].charCodeAt(0) - 96) : TERMINAL_KEYS[keys];
      if (sequence === undefined) throw new Error("in a terminal, use a key such as enter, tab, escape, up, or ctrl with a letter");
      shells.get(wc!.id)?.write(sequence);
      return "pressed";
    }
    const parts = keys.split("+").map(part => part.trim());
    const key = parts.pop() ?? "";
    const modifiers = parts.map(part => (part === "ctrl" ? "control" : part)) as Electron.InputEvent["modifiers"];
    const keyCode = key.length === 1 ? key : key.charAt(0).toUpperCase() + key.slice(1);
    wc!.sendInputEvent({ type: "keyDown", keyCode, modifiers });
    if (key.length === 1 && !parts.length) wc!.sendInputEvent({ type: "char", keyCode: key });
    wc!.sendInputEvent({ type: "keyUp", keyCode, modifiers });
    return "pressed";
  }
  if (kind !== "page") throw new Error("that only works on a page");
  if (command === "aer_eval") return agentCommand("eval", { tab: id, code: text("code") });
  if (command === "aer_navigate") return agentCommand("go", { tab: id, url: text("url") });
  if (command === "aer_close") return agentCommand("close", { tab: id });
  throw new Error("unknown tool: " + command);
}
// The agent built into Aer. Its key is kept encrypted for this Windows
// account; a key in the environment is used when none has been saved.
const agentKeyFile = () => path.join(app.getPath("userData"), "agent-key");
function agentKey(): string {
  if (process.env.AER_AGENT_KEY) return process.env.AER_AGENT_KEY;
  try {
    if (safeStorage.isEncryptionAvailable()) return safeStorage.decryptString(fs.readFileSync(agentKeyFile()));
  } catch {
    // None saved.
  }
  return process.env.ANTHROPIC_API_KEY ?? "";
}
const agentTasks = new Map<string, AgentTask | ClaudeCodeTask>();
const agentMemory = () => path.join(app.getPath("userData"), "memory");
const agentQuestions = new Map<string, (answer: string) => void>();
const agentUnasked = new Set<string>(); // tasks whose person switched confirmation off
const askAtPanel = (task: string, id: string, kind: "confirm" | "question", text: string) =>
  new Promise<string>(answer => {
    agentQuestions.set(id, answer);
    send("agent:event", { task, type: "ask", id, kind, text } satisfies AgentEvent);
  });
// Which engine the panel runs on: the person's Claude Code when it is
// installed, unless they chose their own API key.
const agentChoiceFile = () => path.join(app.getPath("userData"), "agent-engine");
let claudeCodeFound = false;
const agentEngine = (): "claude-code" | "key" => {
  let chosen = "";
  try {
    chosen = fs.readFileSync(agentChoiceFile(), "utf8").trim();
  } catch {
    // No choice made.
  }
  if (process.env.AER_AGENT_URL) return "key"; // the test's stand-in speaks the API
  if (chosen === "key" || chosen === "claude-code") return chosen === "claude-code" && !claudeCodeFound ? "key" : chosen;
  return claudeCodeFound ? "claude-code" : "key";
};
function watchAgent() {
  execFile("where", ["claude"], { windowsHide: true }, (error, out) => (claudeCodeFound = !error && !!String(out).trim()));
  const state = () => ({ hasKey: !!agentKey(), claudeCode: claudeCodeFound, engine: agentEngine() });
  ipcMain.handle("agent:engine", (_e, engine: string) => {
    fs.writeFileSync(agentChoiceFile(), engine === "key" ? "key" : "claude-code");
    for (const task of agentTasks.values()) task.stop();
    agentTasks.clear();
    return state();
  });
  ipcMain.handle("agent:state", state);
  ipcMain.handle("agent:key", (_e, key: string) => {
    const trimmed = String(key ?? "").trim();
    if (!trimmed) fs.rmSync(agentKeyFile(), { force: true });
    else if (safeStorage.isEncryptionAvailable()) fs.writeFileSync(agentKeyFile(), safeStorage.encryptString(trimmed));
    agentTasks.clear(); // conversations made with the old key end here
    return state();
  });
  ipcMain.on("agent:send", (_e, { task, prompt, effort, confirm, tab }: { task: string; prompt: string; effort: Effort; confirm: boolean; tab: string | null }) => {
    const engine = agentEngine();
    const key = agentKey();
    if (engine === "key" && !key) return send("agent:event", { task, type: "done", reason: "failed", message: "Add an Anthropic API key to use the agent." } satisfies AgentEvent);
    let running = agentTasks.get(task);
    if (!running) {
      running =
        engine === "claude-code"
          ? new ClaudeCodeTask(task, {
              dir: path.join(app.getPath("userData"), "agent", task),
              launcher: path.join(agentBin, launcherName("aer-mcp")),
              address: agentAddress,
              token: agentToken,
              emit: event => send("agent:event", event),
            })
          : new AgentTask(task, makeClient(key, process.env.AER_AGENT_URL), {
              run: universalCommand,
              ask: (_task, id, kind, text) => askAtPanel(task, id, kind, text),
              emit: event => send("agent:event", event),
            });
      agentTasks.set(task, running);
    }
    if (confirm) agentUnasked.delete(task);
    else agentUnasked.add(task);
    // The page in front is shared with the agent for this conversation.
    const wc = tab ? views.get(tab)?.webContents : null;
    const shared = wc && /^https?:/.test(wc.getURL()) ? { id: tab!, title: wc.getTitle(), url: wc.getURL() } : null;
    if (shared) agentTabs.add(shared.id);
    void running.send(prompt, { effort, confirm, shared, memory: recall(agentMemory()) });
  });
  ipcMain.on("agent:memory", () => {
    fs.mkdirSync(agentMemory(), { recursive: true });
    void shell.openPath(agentMemory());
  });
  ipcMain.on("agent:answer", (_e, { ask, answer }: { ask: string; answer: string }) => {
    agentQuestions.get(ask)?.(answer);
    agentQuestions.delete(ask);
  });
  ipcMain.on("agent:stop", (_e, task: string) => agentTasks.get(task)?.stop());
  ipcMain.on("agent:forget", (_e, task: string) => {
    agentTasks.get(task)?.stop();
    agentTasks.delete(task);
  });
}

const agentToken = crypto.randomBytes(18).toString("hex");
let agentAddress = "";
let agentBin = "";
async function agentCommand(command: string, args: Record<string, string>): Promise<unknown> {
  const page = () => {
    const view = agentTabs.has(args.tab) ? views.get(args.tab) : null;
    if (!view) throw new Error("no such tab among those opened with aer open: " + args.tab);
    return view;
  };
  const settle = (wc: Electron.WebContents) =>
    new Promise<void>(done => {
      const finish = () => done();
      wc.once("did-finish-load", finish);
      wc.once("did-fail-load", finish);
      setTimeout(finish, 15000);
    });
  const describe = (id: string) => ({ tab: id, title: views.get(id)?.webContents.getTitle() ?? "", url: views.get(id)?.webContents.getURL() ?? "" });
  if (command === "open") {
    const id = "g" + Math.random().toString(36).slice(2, 8);
    const url = toUrl(args.url);
    createView(id, url);
    agentTabs.add(id);
    // Not on screen, but laid out at a real size, so the page is what a person would see.
    views.get(id)!.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
    send("tab:adopted", { id, url, active: false, agent: true });
    await settle(views.get(id)!.webContents);
    return describe(id);
  }
  if (command === "tabs") return [...agentTabs].filter(id => views.has(id)).map(describe);
  const view = page();
  const wc = view.webContents;
  const inPage = (code: string) => wc.executeJavaScript(code, true);
  if (command === "text") return String(await inPage("document.body ? document.body.innerText : ''")).slice(0, 60000);
  if (command === "eval") return await inPage(args.code);
  if (command === "go") {
    void wc.loadURL(toUrl(args.url)).catch(() => {});
    await settle(wc);
    return describe(args.tab);
  }
  if (command === "click" || command === "type") {
    const found = await inPage(`(() => {
      const el = document.querySelector(${JSON.stringify(args.selector)});
      if (!el) return false;
      el.scrollIntoView({ block: "center" });
      if (${command === "click"}) { el.click(); return true; }
      el.focus();
      const text = ${JSON.stringify(args.text ?? "")};
      if (el.isContentEditable) el.textContent = text;
      else Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, text);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`);
    if (!found) throw new Error("nothing on the page matches " + args.selector);
    return "ok";
  }
  if (command === "shot") {
    // A page that is not the one on screen is put in the window, behind the one that is, for as long as the picture takes.
    const hidden = args.tab !== activeId && companion?.id !== args.tab;
    if (hidden) {
      // Underneath the page on screen, where it is drawn but not seen.
      win.contentView.addChildView(view, 0);
      view.setBounds(pageBounds.width > 0 ? pageBounds : { x: 0, y: 0, width: 1280, height: 800 });
      await new Promise(done => setTimeout(done, 500));
    }
    // Asked of the page's own renderer, which can draw a frame for a page nobody is looking at.
    let png: Buffer;
    try {
      if (!wc.debugger.isAttached()) wc.debugger.attach("1.3");
      const shot = (await wc.debugger.sendCommand("Page.captureScreenshot", { format: "png" })) as { data: string };
      png = Buffer.from(shot.data, "base64");
    } catch {
      png = (await wc.capturePage()).toPNG();
    } finally {
      try {
        wc.debugger.detach();
      } catch {
        // Was never attached.
      }
      if (hidden) applyActive();
    }
    fs.writeFileSync(args.file, png);
    return args.file;
  }
  if (command === "close") {
    agentTabs.delete(args.tab);
    send("tab:remove", args.tab);
    return "closed";
  }
  throw new Error("unknown command: " + command);
}
function startAgentServer() {
  const server = http.createServer((request, response) => {
    const answer = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.method !== "POST" || request.headers.authorization !== "Bearer " + agentToken) return answer(401, { error: "not allowed" });
    let body = "";
    request.on("data", chunk => (body += chunk));
    request.on("end", async () => {
      try {
        const { command, args } = JSON.parse(body);
        answer(200, { result: String(command).startsWith("aer_") ? await universalCommand(String(command), args ?? {}) : await agentCommand(String(command), args ?? {}) });
      } catch (error) {
        answer(200, { error: error instanceof Error ? error.message : String(error) });
      }
    });
  });
  server.listen(0, "127.0.0.1", () => (agentAddress = "http://127.0.0.1:" + (server.address() as { port: number }).port));
  // The command itself: a one-line launcher on the PATH of Aer's terminals.
  try {
    agentBin = path.join(app.getPath("userData"), "bin");
    fs.mkdirSync(agentBin, { recursive: true });
    // The MCP server's launcher, and where it finds this Aer when it is not started from one of Aer's own terminals.
    const link = path.join(app.getPath("userData"), "agent.json");
    writeLauncher(agentBin, "aer-mcp", process.execPath, path.join(__dirname, "aer-mcp.cjs"), [link]);
    server.on("listening", () => !SHOT_MODE && fs.writeFileSync(link, JSON.stringify({ address: "http://127.0.0.1:" + (server.address() as { port: number }).port, token: agentToken })));
    app.on("before-quit", () => !SHOT_MODE && fs.rmSync(link, { force: true }));
    writeLauncher(agentBin, "aer", process.execPath, path.join(__dirname, "aer-cli.cjs"));
  } catch {
    agentBin = "";
  }
}

// Terminal tabs. Each terminal page gets a shell of its own, which ends when
// the page goes. Only Aer's own terminal page, as the top page of a tab, may
// start or drive one.
const shells = new Map<number, pty.IPty>();
// What the shell (which owns the tabs) has said about a terminal tab: the
// folder it opens in, and a command to run once when it first starts.
const terminalOptions = new Map<string, { cwd?: string; run?: string; base?: string }>();
const git = (cwd: string, args: string[]) =>
  new Promise<{ ok: boolean; out: string }>(done => {
    import("node:child_process").then(({ execFile }) =>
      execFile("git", args, { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => done({ ok: !error, out: error ? String(stderr || error.message) : String(stdout) })),
    );
  });
const activity = new Map<number, TerminalActivity>(); // per terminal page: whether something in it is working
// The coding agents found on this machine, by the command that starts each.
const AGENTS = [
  { command: "claude", name: "Claude Code" },
  { command: "codex", name: "Codex" },
  { command: "gemini", name: "Gemini" },
  { command: "opencode", name: "OpenCode" },
];
let agentsFound: Promise<{ command: string; name: string }[]> | null = null;
function findAgents() {
  agentsFound ??= Promise.all(
    AGENTS.map(
      agent =>
        new Promise<typeof agent | null>(done => {
          import("node:child_process").then(({ execFile }) => execFile(process.platform === "win32" ? "where.exe" : "which", [agent.command], { windowsHide: true }, error => done(error ? null : agent)));
        }),
    ),
  ).then(list => list.filter((a): a is (typeof AGENTS)[number] => !!a));
  return agentsFound;
}
function watchTerminals() {
  const terminalPage = (event: Electron.IpcMainEvent) =>
    event.senderFrame === event.sender.mainFrame && event.senderFrame?.url.startsWith("aer://terminal/") && [...views.values()].some(v => v.webContents === event.sender);
  ipcMain.on("term:start", (event, size: { cols: number; rows: number }) => {
    if (!terminalPage(event)) return;
    const wc = event.sender;
    shells.get(wc.id)?.kill();
    const program = process.platform === "win32" ? (fs.existsSync(path.join(process.env.ProgramFiles ?? "", "PowerShell", "7", "pwsh.exe")) ? path.join(process.env.ProgramFiles!, "PowerShell", "7", "pwsh.exe") : "powershell.exe") : process.env.SHELL || "bash";
    const tabId = idOfContents(wc) ?? "";
    const options = terminalOptions.get(tabId) ?? {};
    const folder = options.cwd && fs.existsSync(options.cwd) ? options.cwd : app.getPath("home");
    const shell = pty.spawn(program, process.platform === "win32" ? ["-NoLogo"] : [], {
      name: "xterm-256color",
      cols: Math.max(20, size.cols | 0),
      rows: Math.max(5, size.rows | 0),
      cwd: folder,
      env: { ...process.env, TERM_PROGRAM: "Aer", COLORTERM: "truecolor", AER_BROWSER: agentAddress, AER_TOKEN: agentToken, ...(agentBin ? { PATH: agentBin + path.delimiter + (process.env.PATH ?? ""), Path: agentBin + path.delimiter + (process.env.Path ?? process.env.PATH ?? "") } : {}) } as Record<string, string>,
    });
    shells.set(wc.id, shell);
    activity.get(wc.id)?.end();
    const working = new TerminalActivity((on, ranFor) => send("tab:working", { id: tabId, working: on, ranFor }));
    activity.set(wc.id, working);
    shell.onData(data => {
      if (wc.isDestroyed()) return;
      wc.send("term:data", data);
      terminalOutput.set(tabId, ((terminalOutput.get(tabId) ?? "") + data).slice(-60000));
      working.output();
    });
    // A command given with the tab (an agent, say) is typed once, the first time its shell starts.
    if (options.run) {
      const run = options.run;
      terminalOptions.set(tabId, { cwd: options.cwd });
      setTimeout(() => shells.get(wc.id) === shell && shell.write(run + String.fromCharCode(13)), 900);
    }
    shell.onExit(() => {
      if (shells.get(wc.id) === shell) shells.delete(wc.id);
      working.end();
      if (!wc.isDestroyed()) wc.send("term:exit");
    });
    const end = () => {
      if (shells.get(wc.id) === shell) shells.delete(wc.id);
      working.end();
      if (activity.get(wc.id) === working) activity.delete(wc.id);
      try {
        shell.kill();
      } catch {
        // Already gone.
      }
    };
    wc.once("destroyed", end);
    wc.once("did-start-navigation", (_e, url, _inPlace, isMainFrame) => isMainFrame && !url.startsWith("aer://terminal/") && end());
  });
  ipcMain.on("term:bell", event => {
    const tabId = terminalPage(event) ? idOfContents(event.sender) : null;
    if (!tabId) return;
    send("tab:attention", tabId);
    if (!win.isFocused()) win.flashFrame(true);
  });
  ipcMain.on("term:options", (_e, { id, options }: { id: string; options: { cwd?: string; run?: string } }) => {
    const text = (value: unknown) => (typeof value === "string" ? value : undefined);
    terminalOptions.set(id, { cwd: text(options?.cwd), run: text(options?.run), base: text((options as { base?: string })?.base) });
  });
  ipcMain.handle("agents:list", () => findAgents());
  // Tell Claude Code about Aer's MCP server, for every project of this user.
  ipcMain.handle("mcp:connect", () => connectClaude(path.join(agentBin, launcherName("aer-mcp"))));
  // A task: a branch and a working copy of its own beside the project, so that
  // several agents can work on the same project without touching each other's files.
  ipcMain.handle("task:create", async (_e, { repo, name }: { repo: string; name: string }) => {
    const top = await git(repo, ["rev-parse", "--show-toplevel"]);
    if (!top.ok) return { error: "The project folder is not a Git repository" };
    const root = path.normalize(top.out.trim());
    const base = (await git(root, ["rev-parse", "HEAD"])).out.trim();
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "task";
    const home = path.join(path.dirname(root), path.basename(root) + "-tasks");
    let dir = path.join(home, slug);
    let branch = "aer/" + slug;
    for (let n = 2; fs.existsSync(dir) || (await git(root, ["rev-parse", "--verify", "--quiet", branch])).ok; n++) {
      dir = path.join(home, slug + "-" + n);
      branch = "aer/" + slug + "-" + n;
    }
    const made = await git(root, ["worktree", "add", "-b", branch, dir]);
    return made.ok ? { repo: root, path: dir, branch, base } : { error: made.out.trim().split("\n").pop() };
  });
  ipcMain.handle("task:remove", async (_e, { repo, dir }: { repo: string; dir: string }) => {
    const gone = await git(repo, ["worktree", "remove", dir]);
    return gone.ok ? {} : { error: gone.out.trim().split("\n").pop() };
  });
  ipcMain.handle("diff:get", async event => {
    const frame = event.senderFrame;
    const tabId = frame && frame === event.sender.mainFrame && frame.url.startsWith("aer://diff/") ? idOfContents(event.sender) : null;
    const options = tabId ? terminalOptions.get(tabId) : null;
    if (!options?.cwd || !fs.existsSync(options.cwd)) return { error: "The folder for this review is gone" };
    const cwd = options.cwd;
    const diff = await git(cwd, ["diff", "--no-color", options.base || "HEAD"]);
    if (!diff.ok) return { error: diff.out.trim().split("\n")[0] };
    const status = await git(cwd, ["status", "--porcelain", "--untracked-files=all"]);
    const untracked = [];
    for (const line of status.out.split("\n").filter(l => l.startsWith("?? ")).slice(0, 40)) {
      const file = line.slice(3).trim().replace(/^"|"$/g, "");
      try {
        const bytes = fs.readFileSync(path.join(cwd, file));
        if (bytes.length < 200000 && !bytes.subarray(0, 4000).includes(0)) untracked.push({ file, text: bytes.toString("utf8").replace(/\n$/, "") });
        else untracked.push({ file, text: "(not shown: large or not text)" });
      } catch {
        // Gone again already.
      }
    }
    const branch = (await git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).out.trim();
    return { name: path.basename(cwd), branch, diff: diff.out.slice(0, 3000000), untracked };
  });
  ipcMain.handle("folder:pick", async () => {
    const picked = await dialog.showOpenDialog(win, { title: "Project folder", properties: ["openDirectory"] });
    return picked.canceled ? null : picked.filePaths[0];
  });
  ipcMain.on("term:write", (event, data: string) => {
    if (!terminalPage(event) || typeof data !== "string") return;
    activity.get(event.sender.id)?.touch();
    shells.get(event.sender.id)?.write(data);
  });
  ipcMain.on("term:resize", (event, size: { cols: number; rows: number }) => {
    if (!terminalPage(event)) return;
    activity.get(event.sender.id)?.touch();
    shells.get(event.sender.id)?.resize(Math.max(20, size.cols | 0), Math.max(5, size.rows | 0));
  });
}

// Boosts: a site restyled to taste. Each site can carry CSS of the user's own,
// which is also where "hide this element" keeps its rules.
const boosts: Record<string, string> = {};
const boostFile = () => path.join(app.getPath("userData"), "boosts.json");
const boostKeys = new Map<string, Promise<string>>();
function applyBoost(id: string) {
  const wc = views.get(id)?.webContents;
  if (!wc || wc.isDestroyed()) return;
  const old = boostKeys.get(id);
  boostKeys.delete(id);
  old?.then(key => wc.removeInsertedCSS(key)).catch(() => {});
  const css = boosts[hostOfUrl(wc.getURL())];
  if (css) boostKeys.set(id, wc.insertCSS(css));
}
function setBoost(host: string, css: string) {
  if (css.trim()) boosts[host] = css;
  else delete boosts[host];
  if (!SHOT_MODE) fs.writeFile(boostFile(), JSON.stringify(boosts), () => {});
  for (const [id, view] of views) if (hostOfUrl(view.webContents.getURL()) === host) applyBoost(id);
}

// Ads and trackers are blocked by Aer itself, in every profile. (Blocking
// extensions cannot do it here: the engine lacks the feature they depend on.)
let blocker: ElectronBlocker | null = null;
let blocking = true;
const allSessions = new Set<Session>();
const blockedIn = new Set<Session>();
function applyBlocking() {
  if (!blocker) return;
  for (const ses of allSessions) {
    if (blocking && !blockedIn.has(ses)) {
      blocker.enableBlockingInSession(ses);
      blockedIn.add(ses);
    } else if (!blocking && blockedIn.has(ses)) {
      blocker.disableBlockingInSession(ses);
      blockedIn.delete(ses);
    }
  }
}
async function startBlocker() {
  const cache = path.join(app.getPath("userData"), "blocker.bin");
  blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch, { path: cache, read: fs.promises.readFile, write: fs.promises.writeFile });
  applyBlocking();
}

// Chrome extensions, in the common profile: installed from the Chrome Web
// Store, with their buttons in the top bar. An extension may open, select and
// close tabs; those requests are passed to the shell, which owns the tabs.
let extensions: ElectronChromeExtensions | null = null;
const idOfContents = (wc: Electron.WebContents) => [...views].find(([, view]) => view.webContents === wc)?.[0];
async function startExtensions() {
  extensions = new ElectronChromeExtensions({
    license: "GPL-3.0",
    session: session.defaultSession,
    async createTab(details) {
      const id = "x" + Math.random().toString(36).slice(2, 9);
      createView(id, details.url ?? null);
      send("tab:adopted", { id, url: details.url ?? "", active: details.active !== false });
      return [views.get(id)!.webContents, win];
    },
    selectTab(wc) {
      const id = idOfContents(wc);
      if (id) send("tab:select", id);
    },
    removeTab(wc) {
      const id = idOfContents(wc);
      if (id) send("tab:remove", id);
    },
  } as ConstructorParameters<typeof ElectronChromeExtensions>[0]);
  await installChromeWebStore({ session: session.defaultSession }).catch(error => console.log("Chrome Web Store support did not start:", error));
}
const extensionList = () =>
  session.defaultSession.extensions
    .getAllExtensions()
    .filter(e => !e.manifest?.key || e.manifest?.name)
    .map(e => ({ id: e.id, name: e.name, version: e.version }));
// A glance: a link followed out of a pinned tab opens in a page floating over it, leaving the pinned tab where it was.
let glance: { id: string; bounds: Bounds } | null = null;
let glanceLinks = true;
const pinnedIds = new Set<string>();
const lastClick = new Map<string, number>();
const siteOf = (url: string) => hostOfUrl(url).split(".").slice(-2).join(".");

// Moving in from Arc: read its sidebar file and hand the shell its spaces,
// favourites, pinned tabs (with their folders) and open tabs. Nothing of
// Arc's is changed.
let fullscreenId: string | null = null; // the tab whose page has taken the whole screen

// Downloads go straight to the Downloads folder, never over a file already there.
const downloads = new Map<string, DownloadItem>();
// A space can keep its own logins: its tabs then live in a profile of their own.
const partitions = new Map<string, string>(); // per tab: the profile its page belongs to, if not the common one
const prepared = new WeakSet<Session>();
function sessionFor(id: string): Session {
  const partition = partitions.get(id);
  const ses = partition ? session.fromPartition(partition) : session.defaultSession;
  if (!prepared.has(ses)) {
    prepared.add(ses);
    // Aer's own pages, such as notes, live at aer:// addresses.
    ses.protocol.handle("aer", request => {
      const { hostname, pathname } = new URL(request.url);
      const pages: Record<string, string[]> = { note: ["note.html"], terminal: ["terminal.html", "terminal.js", "xterm.css"], diff: ["diff.html"] };
      // Behind an attached window there is only a quiet blank.
      if (hostname === "window") return new Response('<!doctype html><title>Attached window</title><style>:root{color-scheme:light dark}body{margin:0;background:#fbfcfc}@media(prefers-color-scheme:dark){body{background:#18191b}}</style>', { headers: { "content-type": "text/html" } });
      const file = pathname === "/" ? pages[hostname]?.[0] : pages[hostname]?.find(name => "/" + name === pathname);
      return file ? net.fetch(pathToFileURL(path.join(__dirname, "shell", file)).toString()) : new Response("Not found", { status: 404 });
    });
    allSessions.add(ses);
    applyBlocking();
    watchDownloads(ses);
    watchPermissions(ses);
  }
  return ses;
}

function watchDownloads(ses: Session) {
  ses.on("will-download", (_e, item) => {
    const id = Math.random().toString(36).slice(2, 10);
    const original = item.getFilename() || "download";
    const ext = path.extname(original);
    const base = path.basename(original, ext);
    const folder = (SHOT_MODE && process.env.AER_SHOT_DIR) || app.getPath("downloads");
    let file = path.join(folder, original);
    for (let n = 1; fs.existsSync(file); n++) file = path.join(folder, `${base} (${n})${ext}`);
    item.setSavePath(file);
    downloads.set(id, item);
    const tell = (state: string) => send("download:update", { id, name: path.basename(file), file, received: item.getReceivedBytes(), total: item.getTotalBytes(), state });
    tell("going");
    item.on("updated", () => tell("going"));
    item.once("done", (_e2, state) => {
      downloads.delete(id);
      tell(state === "completed" ? "done" : "failed");
    });
  });
}

// What a site may do. Harmless things are allowed, a short list is asked
// about once per site and the answer kept, and everything else is refused.
const FREE = new Set(["fullscreen", "pointerLock", "clipboard-sanitized-write"]);
const ASKED = new Set(["media", "geolocation", "notifications", "midi", "midiSysex", "clipboard-read"]);
const permissions: Record<string, "allow" | "block"> = {};
const permissionFile = () => path.join(app.getPath("userData"), "permissions.json");
const waiting = new Map<string, (ok: boolean) => void>();
function watchPermissions(ses: Session) {
  try {
    Object.assign(permissions, JSON.parse(fs.readFileSync(permissionFile(), "utf8")));
  } catch {
    // Nothing has been asked yet.
  }
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (wc === win.webContents || FREE.has(permission)) return callback(true);
    if (!ASKED.has(permission)) return callback(false);
    const host = hostOfUrl(details.requestingUrl || wc.getURL());
    const types: string[] = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
    const what = permission === "media" ? [...types].sort().join("+") || "audio+video" : permission;
    const key = host + "|" + what;
    if (permissions[key]) return callback(permissions[key] === "allow");
    const ask = Math.random().toString(36).slice(2, 10);
    waiting.set(ask, ok => {
      permissions[key] = ok ? "allow" : "block";
      if (!SHOT_MODE) fs.writeFile(permissionFile(), JSON.stringify(permissions), () => {});
      callback(ok);
    });
    send("permission:ask", { ask, host, what });
  });
  ses.setPermissionCheckHandler((wc, permission, origin) => {
    if (wc === win?.webContents || FREE.has(permission) || permission === "media") return true;
    return permissions[hostOfUrl(origin) + "|" + permission] === "allow";
  });
}

// Pages visited, for the command bar to suggest from.
type Visit = { url: string; title: string; count: number; last: number };
const visits = new Map<string, Visit>();
const visitFile = () => path.join(app.getPath("userData"), "history.json");
let visitTimer: NodeJS.Timeout | null = null;
function recordVisit(url: string, title: string, counts: boolean) {
  if (SHOT_MODE || !/^https?:/.test(url)) return;
  const seen = visits.get(url);
  visits.set(url, { url, title: title || seen?.title || "", count: (seen?.count ?? 0) + (counts ? 1 : 0), last: Date.now() });
  if (visitTimer) return;
  visitTimer = setTimeout(() => {
    visitTimer = null;
    const kept = [...visits.values()].sort((a, b) => b.last - a.last).slice(0, 4000);
    fs.writeFile(visitFile(), JSON.stringify(kept), () => {});
  }, 3000);
}
function searchVisits(query: string): Entry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const now = Date.now();
  return [...visits.values()]
    .filter(v => words.every(w => v.url.toLowerCase().includes(w) || v.title.toLowerCase().includes(w)))
    .map(v => ({ v, score: v.count + 8 / (1 + (now - v.last) / 86400000) + (hostOfUrl(v.url).replace(/^www\./, "").startsWith(words[0]) ? 6 : 0) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ v }) => ({ url: v.url, title: v.title || v.url }));
}

function createView(id: string, url: string | null) {
  if (views.has(id)) return;
  const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, session: sessionFor(id), preload: path.join(__dirname, "page.js") } });
  view.setBorderRadius(pageRadius());
  views.set(id, view);
  const wc = view.webContents;
  if (wc.session === session.defaultSession) extensions?.addTab(wc, win);
  const update = () => report(id);
  wc.on("did-start-loading", update);
  wc.on("did-stop-loading", update);
  wc.on("did-navigate", update);
  wc.on("did-navigate-in-page", update);
  wc.on("page-title-updated", update);
  wc.on("page-favicon-updated", (_e, urls) => {
    if (urls[0]) favicons.set(id, urls[0]);
    update();
  });
  const wake = () => {
    if (id === activeId) wakeTint();
  };
  wc.on("dom-ready", wake);
  wc.on("did-navigate", (_e, to) => {
    // A new document: hide its scrollbar from the first frame, then look at what the site does.
    hideKeys.delete(id);
    if (!ownScrollHosts.has(hostOfUrl(to))) hideKeys.set(id, wc.insertCSS(RAIL_CSS + HIDE_CSS, { cssOrigin: "user" }));
  });
  wc.on("dom-ready", () => void checkScroll(id));
  wc.on("did-finish-load", () => void checkScroll(id));
  wc.on("did-stop-loading", wake);
  wc.on("did-navigate", wake);
  wc.on("did-navigate-in-page", wake);
  wc.on("did-change-theme-color", wake);
  wc.on("input-event", (_e, input) => {
    const type = input.type;
    // The sidebar is only peeking out; the pointer going back to the page puts it away.
    if (sidebarMode === "peek" && (type === "mouseMove" || type === "mouseEnter")) {
      sidebarMode = "compact";
      send("page:entered", null);
    } else if (sidebarMode === "compact" && type === "mouseMove" && (sidebarSide === "right" ? (input as Electron.MouseInputEvent).x >= view.getBounds().width - EDGE_REACH : (input as Electron.MouseInputEvent).x <= EDGE_REACH)) {
      // The window's outer few pixels belong to Windows for resizing, so the
      // shell cannot rely on seeing the pointer there; the page's own left
      // edge counts as touching the edge too.
      sidebarMode = "peek";
      send("edge:touched", null);
    }
    // Clicking the other half of a split view makes it the one in charge.
    if (type === "mouseDown" && companion?.id === id) send("split:focus", id);
    if (type === "mouseUp") lastClick.set(id, Date.now());
    if (id !== activeId) return;
    if (type === "mouseWheel" || type === "mouseUp" || type === "keyUp" || type === "gestureScrollEnd") wakeTint(TINT_MIN_GAP_MS);
  });
  wc.on("media-started-playing", () => {
    playing.add(id);
    wake();
  });
  wc.on("media-paused", () => playing.delete(id));
  wc.on("audio-state-changed", update);
  wc.on("did-navigate", () => {
    boostKeys.delete(id);
    applyBoost(id);
  });
  wc.on("will-navigate", (event, to) => {
    // Only a link the user has just clicked, and only one that leaves the pinned site.
    if (!glanceLinks || glance || frozen || !pinnedIds.has(id) || id !== activeId) return;
    if (Date.now() - (lastClick.get(id) ?? 0) > 1500 || !/^https?:/.test(to)) return;
    const from = siteOf(wc.getURL());
    if (!from || siteOf(to) === from) return;
    event.preventDefault();
    send("glance:open", { url: to, parentId: id });
  });
  wc.on("did-navigate", (_e, to) => recordVisit(to, "", true));
  wc.on("did-navigate-in-page", (_e, to, isMainFrame) => isMainFrame && recordVisit(to, wc.getTitle(), true));
  wc.on("page-title-updated", (_e, title) => recordVisit(wc.getURL(), title, false));
  wc.on("found-in-page", (_e, result) => send("find:result", { id, matches: result.matches, active: result.activeMatchOrdinal }));
  // A video or a page that asks for the whole screen gets it, and gives it back.
  wc.on("enter-html-full-screen", () => {
    fullscreenId = id;
    win.setFullScreen(true);
    setTimeout(applyActive, 120);
    applyActive();
  });
  wc.on("leave-html-full-screen", () => {
    fullscreenId = null;
    win.setFullScreen(false);
    setTimeout(applyActive, 120);
    applyActive();
  });
  // A right-click on the page is handed to the shell, which draws the menu.
  wc.on("context-menu", (_e, p) => {
    contextPoint = { x: p.x, y: p.y };
    win?.webContents.send("page:menu", {
      id,
      x: p.x,
      y: p.y,
      link: p.linkURL,
      image: p.mediaType === "image" ? p.srcURL : "",
      selection: p.selectionText.trim(),
      editable: p.isEditable,
      canCopy: p.editFlags.canCopy,
      canPaste: p.editFlags.canPaste,
      scroll: scrollState.get(id) ?? "aer",
      host: hostOfUrl(wc.getURL()),
      boosted: !!boosts[hostOfUrl(wc.getURL())],
    });
  });
  // Web pages may not send a tab to one of Aer's own pages.
  wc.on("will-navigate", (event, to) => {
    if (to.startsWith("aer:") && !wc.getURL().startsWith("aer:")) event.preventDefault();
  });
  wc.setWindowOpenHandler(details => {
    if (details.url.startsWith("aer:")) return { action: "deny" };
    // Links that ask for a new window become a tab next to the one they came from.
    send("tab:opened", { url: details.url, parentId: id, background: details.disposition === "background-tab" });
    return { action: "deny" };
  });
  const saved = stored.get(id);
  if (saved && saved.entries.length) {
    wc.navigationHistory.restore({ entries: saved.entries, index: saved.index }).catch(() => {
      if (url) wc.loadURL(url);
    });
  } else if (url) {
    wc.loadURL(url).catch(() => {});
  }
}

// Attached windows (other programs shown in a tab) follow the page area: the one
// whose tab is in front lies exactly over it, and the rest are out of sight.
let crampedSaid = "";
function placeAttached() {
  const tabs = attached.attachedTabs();
  if (!tabs.length || !win || win.isDestroyed()) return;
  const showable = win.isVisible() && !win.isMinimized() && !frozen && !glance && fullscreenId === null && pageBounds.width > 0;
  const content = win.getContentBounds();
  for (const id of tabs) {
    const shown = showable && id === activeId;
    const wants = attached.place(id, shown ? screen.dipToScreenRect(win, { x: content.x + pageBounds.x, y: content.y + pageBounds.y, width: pageBounds.width, height: pageBounds.height }) : null);
    if (!shown) continue;
    // Tell the shell when the program in front will not fit, in the shell's own units, and when it fits again.
    const need = wants ? screen.screenToDipRect(win, { x: 0, y: 0, width: wants.width, height: wants.height }) : null;
    const said = need ? id + ":" + need.width + "x" + need.height : "";
    if (said !== crampedSaid) {
      crampedSaid = said;
      send("attached:cramped", need ? { id, width: need.width, height: need.height } : null);
    }
  }
}

function applyActive() {
  setTimeout(placeAttached, 0);
  for (const [id, view] of views) {
    if (littleIds.has(id)) continue; // it lives in a window of its own
    const beside = companion?.id === id && id !== activeId && fullscreenId === null;
    const shown = (id === activeId && pageBounds.width > 0) || beside;
    if (glance?.id === id) {
      win.contentView.addChildView(view);
      view.setBorderRadius(12);
      view.setBounds(glance.bounds);
    } else if (shown) {
      win.contentView.addChildView(view);
      // While the shell draws over the page, the page is slid out of sight but
      // stays in the window. Taking it out would put it to sleep, and it comes
      // back from sleep with an empty frame, which shows as a flash.
      const whole = fullscreenId === id;
      const [width, height] = win.getContentSize();
      view.setBorderRadius(whole ? 0 : pageRadius());
      const place = beside ? companion!.bounds : pageBounds;
      view.setBounds(whole ? { x: 0, y: 0, width, height } : frozen ? { ...place, x: -place.width - 4000 } : place);
    } else {
      win.contentView.removeChildView(view);
    }
  }
}

function buildMenu() {
  // On a Mac the same shortcuts are on Command, and a few follow that system's habits.
  const MAC_KEYS: Record<string, string> = { "Alt+Left": "Cmd+[", "Alt+Right": "Cmd+]", "Ctrl+Tab": "Ctrl+Tab", "Ctrl+Shift+Tab": "Ctrl+Shift+Tab", "Ctrl+H": "Cmd+Y", F12: "Alt+Cmd+I", "Ctrl+Shift+F12": "Alt+Cmd+Shift+I" };
  const key = (accelerator: string) => (MAC ? (MAC_KEYS[accelerator] ?? accelerator.replace(/^Ctrl\+/, "Cmd+")) : accelerator);
  const shortcut = (label: string, accelerator: string, name: string) => ({
    label,
    accelerator: key(accelerator),
    click: () => send("shortcut", name),
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "Aer",
        submenu: [
          shortcut("New tab", "Ctrl+T", "new-tab"),
          shortcut("Close tab", "Ctrl+W", "close-tab"),
          shortcut("Edit address", "Ctrl+L", "focus-address"),
          shortcut("Reload", "Ctrl+R", "reload"),
          shortcut("Back", "Alt+Left", "back"),
          shortcut("Forward", "Alt+Right", "forward"),
          shortcut("Next tab", "Ctrl+Tab", "next-tab"),
          shortcut("Previous tab", "Ctrl+Shift+Tab", "previous-tab"),
          shortcut("Reopen closed tab", "Ctrl+Shift+T", "reopen-tab"),
          shortcut("Copy link", "Ctrl+Shift+C", "copy-link"),
          shortcut("Show or hide sidebar", "Ctrl+S", "toggle-sidebar"),
          shortcut("Agent", "Ctrl+E", "agent"),
          shortcut("Pin or unpin tab", "Ctrl+D", "toggle-pin"),
          {
            label: "Find in page",
            accelerator: key("Ctrl+F"),
            click: () => {
              win.webContents.focus();
              send("shortcut", "find");
            },
          },
          ...[
            ["Zoom in", "Ctrl+=", 0.5],
            ["Zoom in", "Ctrl+Plus", 0.5],
            ["Zoom out", "Ctrl+-", -0.5],
            ["Actual size", "Ctrl+0", 0],
          ].map(([label, accelerator, step], index) => ({
            label: label as string,
            accelerator: key(accelerator as string),
            visible: index !== 1,
            click: () => {
              const wc = activeId ? views.get(activeId)?.webContents : null;
              if (!wc) return;
              wc.setZoomLevel(step ? Math.max(-4, Math.min(5, wc.getZoomLevel() + (step as number))) : 0);
              send("note", Math.round(wc.getZoomFactor() * 100) + "%");
            },
          })),
          shortcut("History", "Ctrl+H", "history"),
          shortcut("New terminal", "Ctrl+`", "new-terminal"),
          { label: "Print", accelerator: key("Ctrl+P"), click: () => activeId && views.get(activeId)?.webContents.print() },
          ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => ({ ...shortcut("Tab " + n, "Ctrl+" + n, "tab-" + n), visible: false })),
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
          ...(MAC ? ([{ role: "undo" }, { role: "redo" }, { role: "hide" }, { role: "minimize" }, { role: "togglefullscreen" }] as const) : []),
          { type: "separator" },
          {
            label: "Inspect page",
            accelerator: key("F12"),
            click: () => activeId && views.get(activeId)?.webContents.openDevTools({ mode: "detach" }),
          },
          { label: "Inspect shell", accelerator: key("Ctrl+Shift+F12"), click: () => win.webContents.openDevTools({ mode: "detach" }) },
          { role: "quit" },
        ],
      },
    ])
  );
}

function registerBridge() {
  try {
    for (const host of JSON.parse(fs.readFileSync(ownScrollFile(), "utf8"))) ownScrollHosts.add(String(host));
  } catch {
    // No sites have been set aside yet.
  }
  ipcMain.handle("tab:load", (_e, { id, url }: { id: string; url: string | null }) => {
    createView(id, url);
    applyActive();
  });
  ipcMain.on("page:glance", (_e, next: { id: string; bounds: Bounds } | null) => {
    glance = next && { id: next.id, bounds: { x: Math.round(next.bounds.x), y: Math.round(next.bounds.y), width: Math.round(next.bounds.width), height: Math.round(next.bounds.height) } };
    applyActive();
    if (glance) {
      // Drawn last, so it lies above the page it came from.
      const view = views.get(glance.id);
      if (view) {
        win.contentView.addChildView(view);
        view.webContents.focus();
      }
    }
  });
  ipcMain.on("tabs:pinned", (_e, ids: string[]) => {
    pinnedIds.clear();
    ids.forEach(id => pinnedIds.add(id));
  });
  ipcMain.on("settings:set", (_e, settings: { search?: string; pip?: boolean; glance?: boolean }) => {
    glanceLinks = settings.glance !== false;
    blocking = (settings as { block?: boolean }).block !== false;
    littleLinks = (settings as { little?: boolean }).little !== false;
    sidebarSide = (settings as { side?: string }).side === "right" ? "right" : "left";
    applyBlocking();
    if (settings.search && SEARCH[settings.search]) searchWith = settings.search;
    pictureInPicture = settings.pip !== false;
  });
  ipcMain.on("tab:profile", (_e, { id, partition }: { id: string; partition: string }) => {
    if (partition) partitions.set(id, partition);
    else partitions.delete(id);
  });
  ipcMain.handle("history:recent", () =>
    [...visits.values()]
      .sort((a, b) => b.last - a.last)
      .slice(0, 80)
      .map(v => ({ url: v.url, title: v.title || v.url, last: v.last })),
  );
  ipcMain.on("history:clear", () => {
    visits.clear();
    fs.writeFile(visitFile(), "[]", () => {});
  });
  try {
    Object.assign(boosts, JSON.parse(fs.readFileSync(boostFile(), "utf8")));
  } catch {
    // No boosts yet.
  }
  ipcMain.handle("boost:get", (_e, host: string) => boosts[host] ?? "");
  ipcMain.on("boost:set", (_e, { host, css }: { host: string; css: string }) => setBoost(host, css));
  // A site's icon for a tab that has not been opened yet (an imported one, say),
  // asked of the site itself: its favicon.ico, or failing that the icon its page names.
  ipcMain.handle("favicon:fetch", async (_e, url: string) => {
    const image = async (address: string) => {
      const res = await net.fetch(address, { signal: AbortSignal.timeout(6000) });
      const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
      if (!res.ok || !type.startsWith("image/")) return "";
      const bytes = Buffer.from(await res.arrayBuffer());
      return bytes.length && bytes.length < 80000 ? "data:" + type + ";base64," + bytes.toString("base64") : "";
    };
    try {
      const origin = new URL(url).origin;
      if (!/^https?:/.test(origin)) return "";
      const plain = await image(origin + "/favicon.ico").catch(() => "");
      if (plain) return plain;
      const page = await net.fetch(origin + "/", { signal: AbortSignal.timeout(6000) });
      const head = (await page.text()).slice(0, 150000);
      const links = head.match(/<link[^>]*>/gi) ?? [];
      const named = links.find(tag => /rel=["']?[^"'>]*icon/i.test(tag) && !/mask-icon/i.test(tag));
      const href = named?.match(/href=["']?([^"'s>]+)/i)?.[1];
      return href ? await image(new URL(href.replace(/&amp;/g, "&"), page.url || origin).toString()) : "";
    } catch {
      return "";
    }
  });
  ipcMain.handle("extensions:list", () => extensionList());
  ipcMain.handle("extensions:remove", async (_e, id: string) => {
    await uninstallExtension(id, { session: session.defaultSession }).catch(() => session.defaultSession.extensions.removeExtension(id));
    return extensionList();
  });
  ipcMain.handle("arc:available", () => !!arcSidebarFile());
  ipcMain.handle("arc:read", () => {
    try {
      return readArc();
    } catch {
      return null;
    }
  });
  ipcMain.on("find", (_e, { id, text, forward, fresh }: { id: string; text: string; forward: boolean; fresh: boolean }) => {
    const wc = views.get(id)?.webContents;
    if (!wc) return;
    if (text) wc.findInPage(text, { forward, findNext: fresh });
    else wc.stopFindInPage("clearSelection");
  });
  ipcMain.on("find:stop", (_e, id: string) => {
    const wc = views.get(id)?.webContents;
    wc?.stopFindInPage("keepSelection");
    wc?.focus();
  });
  ipcMain.on("permission:answer", (_e, { ask, ok }: { ask: string; ok: boolean }) => {
    waiting.get(ask)?.(ok);
    waiting.delete(ask);
  });
  ipcMain.on("download:act", (_e, { id, file, action }: { id: string; file: string; action: string }) => {
    if (action === "open") void shell.openPath(file);
    if (action === "show") shell.showItemInFolder(file);
    if (action === "cancel") downloads.get(id)?.cancel();
  });
  ipcMain.handle("history:search", (_e, query: string) => searchVisits(query));
  try {
    for (const visit of JSON.parse(fs.readFileSync(visitFile(), "utf8")) as Visit[]) visits.set(visit.url, visit);
  } catch {
    // No history yet.
  }
  ipcMain.handle("tab:activate", (_e, id: string | null) => {
    if (activeId && activeId !== id) {
      const left = views.get(activeId)?.webContents;
      left?.stopFindInPage("clearSelection");
      if (left && playing.has(activeId) && companion?.id !== activeId && pictureInPicture) void left.executeJavaScript(PIP_OUT, true).catch(() => {});
    }
    if (id) void views.get(id)?.webContents.executeJavaScript(PIP_BACK, true).catch(() => {});
    activeId = id;
    applyActive();
    if (id) report(id);
    const chosen = id ? views.get(id)?.webContents : null;
    if (chosen && chosen.session === session.defaultSession) extensions?.selectTab(chosen);
    if (id) views.get(id)?.webContents.focus();
    wakeTint(60);
  });
  ipcMain.handle("windows:list", () => attached.listWindows([process.pid, ...app.getAppMetrics().map(m => m.pid)]));
  ipcMain.handle("windows:attach", (_e, hwnd: string) => {
    const id = "w" + Math.random().toString(36).slice(2, 9);
    const title = attached.attach(id, hwnd, Number(win.getNativeWindowHandle().readBigInt64LE(0)));
    if (title === null) return false;
    send("tab:adopted", { id, url: "aer://window/#" + id, active: true, name: title });
    return true;
  });
  ipcMain.handle("tab:close", (_e, { id, keepHistory }: { id: string; keepHistory: boolean }) => {
    attached.release(id);
    if (keepHistory) stored.set(id, historyOf(id));
    const view = views.get(id);
    if (view) {
      win.contentView.removeChildView(view);
      view.webContents.close();
      views.delete(id);
      playing.delete(id);
    }
    if (!keepHistory) stored.delete(id);
  });
  ipcMain.handle("tab:navigate", (_e, { id, input }: { id: string; input: string }) => {
    const url = toUrl(input);
    if (views.has(id)) views.get(id)!.webContents.loadURL(url).catch(() => {});
    else createView(id, url);
    applyActive();
    views.get(id)?.webContents.focus();
  });
  ipcMain.handle("tab:command", async (_e, { id, command }: { id: string; command: string }) => {
    const wc = views.get(id)?.webContents;
    if (!wc) return;
    if (command === "back") wc.navigationHistory.goBack();
    if (command === "forward") wc.navigationHistory.goForward();
    if (command === "reload") wc.reload();
    if (command === "toggle-scroll") {
      const host = hostOfUrl(wc.getURL());
      if (!ownScrollHosts.delete(host)) ownScrollHosts.add(host);
      fs.writeFile(ownScrollFile(), JSON.stringify([...ownScrollHosts]), () => {});
      for (const [other, view] of views) if (hostOfUrl(view.webContents.getURL()) === host) void checkScroll(other);
    }
    if (command === "zap") {
      const selector = await wc.executeJavaScript(ZAP_JS(contextPoint.x, contextPoint.y)).catch(() => "");
      const host = hostOfUrl(wc.getURL());
      if (selector && host) setBoost(host, (boosts[host] ? boosts[host] + "\n" : "") + selector + " { display: none !important; }");
    }
    if (command === "toggle-mute") {
      wc.setAudioMuted(!wc.isAudioMuted());
      report(id);
    }
    if (command === "copy") wc.copy();
    if (command === "cut") wc.cut();
    if (command === "paste") wc.paste();
    if (command === "select-all") wc.selectAll();
    if (command === "copy-image") wc.copyImageAt(contextPoint.x, contextPoint.y);
    if (command === "inspect") {
      wc.inspectElement(contextPoint.x, contextPoint.y);
    }
  });
  ipcMain.handle("tab:history", (_e, id: string) => historyOf(id));
  ipcMain.handle("tab:go-to-index", (_e, { id, index }: { id: string; index: number }) => {
    if (!views.has(id)) {
      const saved = stored.get(id);
      if (saved) stored.set(id, { entries: saved.entries, index });
      createView(id, null);
    } else {
      views.get(id)!.webContents.navigationHistory.goToIndex(index);
    }
  });
  ipcMain.on("page:companion", (_e, next: { id: string; bounds: Bounds } | null) => {
    companion = next && { id: next.id, bounds: { x: Math.round(next.bounds.x), y: Math.round(next.bounds.y), width: Math.round(next.bounds.width), height: Math.round(next.bounds.height) } };
    applyActive();
  });
  ipcMain.on("page:bounds", () => setTimeout(placeAttached, 0));
  ipcMain.on("page:bounds", (_e, bounds: Bounds) => {
    pageBounds = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    };
    applyActive();
    wakeTint(250);
  });
  // The page is a native layer above the shell, so anything the shell draws
  // over it (the command bar) first swaps the page for a still picture of it.
  ipcMain.handle("page:freeze", async () => {
    const view = activeId ? views.get(activeId) : null;
    let image: string | null = null;
    if (view && !frozen) {
      image = await Promise.race([
        view.webContents.capturePage().then(shot => (shot.isEmpty() ? null : "data:image/jpeg;base64," + shot.toJPEG(92).toString("base64"))),
        new Promise<null>(resolve => setTimeout(() => resolve(null), 400)),
      ]).catch(() => null);
    }
    win.webContents.focus();
    return image;
  });
  // The shell calls this only once the picture is on screen, so there is never
  // a frame with neither the page nor its picture.
  ipcMain.handle("page:hide", () => {
    frozen = true;
    applyActive();
  });
  // Whether what is typed is the shell's now, or goes to the page in front.
  ipcMain.on("keyboard", (_e, shells: boolean) => ((!shells && activeId && views.get(activeId)) || win).webContents.focus());
  ipcMain.handle("page:thaw", () => {
    frozen = false;
    applyActive();
    wakeTint();
    if (activeId) views.get(activeId)?.webContents.focus();
  });
  ipcMain.handle("menu:popup", (_e, items: { id?: string; label?: string; separator?: boolean }[]) =>
    new Promise<string | null>(resolve => {
      let chosen: string | null = null;
      const menu = Menu.buildFromTemplate(
        items.map(item => (item.separator ? { type: "separator" as const } : { label: item.label, click: () => (chosen = item.id ?? null) }))
      );
      menu.popup({ window: win, callback: () => setTimeout(() => resolve(chosen), 0) });
    })
  );
  ipcMain.on("sidebar:mode", (_e, mode: typeof sidebarMode) => {
    sidebarMode = mode;
    for (const view of views.values()) view.setBorderRadius(pageRadius());
    wakeTint();
  });
  // The shell's light or dark choice is also what pages are told the system prefers.
  ipcMain.on("theme:set", (_e, theme: string) => {
    nativeTheme.themeSource = theme === "light" ? "light" : theme === "dark" || theme === "black" ? "dark" : "system";
  });
  ipcMain.on("clipboard:write", (_e, text: string) => clipboard.writeText(text));
  ipcMain.on("window:control", (_e, action: string) => {
    if (action === "minimise") win.minimize();
    if (action === "maximise") win.isMaximized() ? win.unmaximize() : win.maximize();
    if (action === "close") win.close();
  });
  ipcMain.on("update:take", () => {
    app.relaunch();
    app.quit();
  });
  ipcMain.handle("session:load", () => {
    confirmStarted();
    if (SHOT_MODE) return shotSession();
    try {
      const data = JSON.parse(fs.readFileSync(sessionFile(), "utf8"));
      for (const [id, history] of Object.entries<History>(data.histories ?? {})) stored.set(id, history);
      return data;
    } catch {
      return null;
    }
  });
  ipcMain.on("session:save", (_e, data: { tabs: { id: string }[]; activeId: string | null }) => {
    if (SHOT_MODE) return;
    const histories: Record<string, History> = {};
    for (const tab of data.tabs) {
      const h = historyOf(tab.id);
      if (!h.entries.length) continue;
      const from = Math.max(0, Math.min(h.index, h.entries.length - MAX_SAVED_ENTRIES));
      histories[tab.id] = { entries: h.entries.slice(from, from + MAX_SAVED_ENTRIES), index: h.index - from };
    }
    fs.writeFile(sessionFile(), JSON.stringify({ ...data, histories }), () => {});
  });
}

// A fixed session used only by `npm run shot`, so a screenshot shows tabs with history.
function shotSession() {
  const a: History = {
    entries: [
      { url: "https://example.com/", title: "Example Domain" },
      { url: "https://www.iana.org/help/example-domains", title: "Example Domains" },
    ],
    index: 1,
  };
  stored.set("a", a);
  return {
    spaces: [
      { id: "s1", name: "Personal", tint: 0 },
      { id: "s2", name: "Work", tint: 1 },
    ],
    spaceId: "s1",
    tabs: [
      { id: "f1", kind: "fav", spaceId: "s1", url: "https://example.org/", title: "Example", favicon: "" },
      { id: "f2", kind: "fav", spaceId: "s1", url: "https://www.wikipedia.org/", title: "Wikipedia", favicon: "https://www.wikipedia.org/static/favicon/wikipedia.ico" },
      { id: "p1", kind: "pin", spaceId: "s1", url: "https://en.wikipedia.org/wiki/Dieter_Rams", title: "Dieter Rams" },
      { id: "a", kind: "tab", spaceId: "s1", url: a.entries[1].url, title: a.entries[1].title },
      { id: "b", kind: "tab", spaceId: "s1", url: "https://en.wikipedia.org/wiki/Braun_T1000", title: "Braun T1000, the world receiver from 1963" },
      { id: "c", kind: "tab", spaceId: "s1", url: process.env.AER_SHOT_URL || "https://stripe.com/", title: "Colour test" },
      { id: "w", kind: "tab", spaceId: "s2", url: "https://example.net/", title: "Work tab" },
    ],
    activeId: "c",
    theme: process.env.AER_SHOT_THEME || "light",
  };
}

async function takeShots() {
  const out = process.env.AER_SHOT_DIR || process.cwd();
  await new Promise(r => setTimeout(r, 6000));
  const sent = tintSent;
  const t0 = process.hrtime.bigint();
  tintSent = null;
  await sampleTint();
  const sampleMs = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log("AER_SHOT_TINT", JSON.stringify({ sampleMs, had: !!sent, samples: (tintSent as number[] | null)?.length }));
  if (process.env.AER_SHOT_LOOK) {
    // Each trial stylesheet in a folder, drawn by the real shell over a still of the real page.
    const dir = process.env.AER_SHOT_LOOK;
    const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
    const shown = activeId ? views.get(activeId) : null;
    fs.writeFileSync(path.join(out, "dom.html"), await win.webContents.executeJavaScript(`document.querySelector(".window").outerHTML`));
    for (const look of ["", ...fs.readdirSync(dir).filter(name => name.endsWith(".css")).sort()]) {
      const key = look ? await win.webContents.insertCSS(fs.readFileSync(path.join(dir, look), "utf8")) : "";
      await pause(900);
      if (shown) {
        const still = (await shown.webContents.capturePage()).toDataURL();
        await win.webContents.executeJavaScript(`document.querySelector(".page").style.backgroundImage = "url(${still})", 1`);
        shown.setVisible(false);
        await pause(400);
      }
      fs.writeFileSync(path.join(out, (look ? look.replace(/\.css$/, "") : "0-now") + ".png"), (await win.webContents.capturePage()).toPNG());
      if (shown) {
        shown.setVisible(true);
        await win.webContents.executeJavaScript(`document.querySelector(".page").style.backgroundImage = "", 1`);
      }
      if (key) await win.webContents.removeInsertedCSS(key);
    }
    app.quit();
    return;
  }
  if (process.env.AER_SHOT_COMPACT) {
    // Walk the compact round trip with real pointer events and report each step.
    const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
    const look = (step: string) =>
      win.webContents
        .executeJavaScript(`(() => { const b = document.querySelector(".nav button").getBoundingClientRect(); return { hit: (document.elementFromPoint(3, 300) || {}).className, still: !!document.querySelector(".page").style.backgroundImage, cls: document.querySelector(".window").className, x: b.x + b.width / 2, y: b.y + b.height / 2, shown: b.width > 0 }; })()`)
        .then(state => (console.log("AER_SHOT_STEP", step, JSON.stringify({ ...state, pageBounds })), state));
    const click = async (x: number, y: number) => {
      win.webContents.sendInputEvent({ type: "mouseMove", x, y });
      win.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
      win.webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
      await wait(700);
    };
    let at = await look("start");
    await click(at.x, at.y);
    at = await look("after hide click");
    win.webContents.sendInputEvent({ type: "mouseMove", x: 3, y: 300 });
    await wait(1500);
    at = await look("after touching edge");
    fs.writeFileSync(path.join(out, "peek.png"), (await win.webContents.capturePage()).toPNG());
    win.webContents.sendInputEvent({ type: "mouseMove", x: 700, y: 300 });
    await wait(700);
    await look("after leaving sidebar");
    console.log("AER_SHOT_STEP frozen after leaving:", frozen);
  }
  // The shell's own screenshot leaves out the page, which is a separate layer; paint a capture of it in.
  const shown = activeId ? views.get(activeId) : null;
  if (shown) {
    const still = await within(shown.webContents.capturePage(), 2000).then(i => i.toDataURL()).catch(() => null);
    if (still) await win.webContents.executeJavaScript(`document.querySelector(".page").style.background = "url(${still}) center / cover"; document.querySelector(".page-mark")?.remove()`);
  }
  if (process.env.AER_SHOT_DRAG) {
    const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
    const spot = (sel: string) => win.webContents.executeJavaScript(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    const order = () => win.webContents.executeJavaScript(`[...document.querySelectorAll(".sidebar [data-id]")].map(el => (el.closest(".favs") ? "fav:" : el.closest(".pinned") ? "pin:" : "tab:") + el.dataset.id).join(" ")`);
    console.log("AER_SHOT_DRAG before", await order());
    const from = await spot('.tab[data-id="b"]');
    const to = await spot('.tab[data-id="p1"]');
    win.webContents.sendInputEvent({ type: "mouseMove", x: from.x, y: from.y });
    win.webContents.sendInputEvent({ type: "mouseDown", x: from.x, y: from.y, button: "left", clickCount: 1 });
    for (let i = 1; i <= 6; i++) {
      win.webContents.sendInputEvent({ type: "mouseMove", x: from.x + 4 * i, y: Math.round(from.y + ((to.y - 8 - from.y) * i) / 6), button: "left", modifiers: ["leftbuttondown"] });
      await wait(60);
    }
    await wait(300);
    console.log("AER_SHOT_DRAG ghost", await win.webContents.executeJavaScript(`(() => { const g = document.querySelector(".drag-ghost"); return g ? g.getAttribute("style") + " | " + JSON.stringify(g.getBoundingClientRect()) + getComputedStyle(g).position : "none"; })()`));
    fs.writeFileSync(path.join(out, "drag.png"), (await win.webContents.capturePage()).toPNG());
    win.webContents.sendInputEvent({ type: "mouseUp", x: from.x + 24, y: to.y - 8, button: "left", clickCount: 1 });
    await wait(500);
    console.log("AER_SHOT_DRAG after", await order());
  }
  if (process.env.AER_SHOT_PAGEMENU && activeId) {
    await new Promise(r => setTimeout(r, 2500));
    const pageView = views.get(activeId)!.webContents;
    pageView.sendInputEvent({ type: "mouseMove", x: 500, y: 300 });
    pageView.sendInputEvent({ type: "mouseDown", x: 500, y: 300, button: "right", clickCount: 1 });
    pageView.sendInputEvent({ type: "mouseUp", x: 500, y: 300, button: "right", clickCount: 1 });
    await new Promise(r => setTimeout(r, 1500));
    fs.writeFileSync(path.join(out, "pagemenu.png"), (await win.webContents.capturePage()).toPNG());
    console.log("AER_SHOT_PAGEMENU", frozen, await win.webContents.executeJavaScript(`(() => { const m = document.querySelector(".menu"); return m ? JSON.stringify(m.getBoundingClientRect()) + JSON.stringify(m.innerText) : "none"; })()`));
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    await new Promise(r => setTimeout(r, 500));
    console.log("AER_SHOT_PAGEMENU closed", await win.webContents.executeJavaScript(`!document.querySelector(".menu")`), "frozen", frozen);
  }
  if (process.env.AER_SHOT_SCROLL && activeId) {
    await new Promise(r => setTimeout(r, 2500));
    const pv = views.get(activeId)!.webContents;
    console.log("AER_SHOT_SCROLL width", await pv.executeJavaScript("innerWidth - document.documentElement.clientWidth"), "state", scrollState.get(activeId));
    pv.sendInputEvent({ type: "mouseWheel", x: 500, y: 300, deltaX: 0, deltaY: -900 });
    await new Promise(r => setTimeout(r, 500));
    fs.writeFileSync(path.join(out, "scroll.png"), (await pv.capturePage()).toPNG());
    pv.sendInputEvent({ type: "mouseMove", x: pageBounds.width - 6, y: 300 });
    await new Promise(r => setTimeout(r, 400));
    fs.writeFileSync(path.join(out, "scroll-near.png"), (await pv.capturePage()).toPNG());
    pv.sendInputEvent({ type: "mouseWheel", x: 500, y: 300, deltaX: -700, deltaY: 0 });
    await new Promise(r => setTimeout(r, 500));
    fs.writeFileSync(path.join(out, "scroll-h.png"), (await pv.capturePage()).toPNG());
    pv.sendInputEvent({ type: "mouseMove", x: 400, y: pageBounds.height - 6 });
    await new Promise(r => setTimeout(r, 400));
    fs.writeFileSync(path.join(out, "scroll-h-near.png"), (await pv.capturePage()).toPNG());
    console.log("AER_SHOT_SCROLL x y", await pv.executeJavaScript("scrollX + ' ' + scrollY + ' inner ' + innerWidth + 'x' + innerHeight + ' client ' + document.documentElement.clientWidth + 'x' + document.documentElement.clientHeight"));
  }
  if (process.env.AER_SHOT_SETTINGS) {
    await win.webContents.executeJavaScript(`document.querySelector('.spaces [aria-label="Settings"]').click(), 1`);
    await new Promise(r => setTimeout(r, 1200));
    fs.writeFileSync(path.join(out, "settings.png"), (await win.webContents.capturePage()).toPNG());
  }
  if (process.env.AER_SHOT_ICONS) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    const js = (code: string) => win.webContents.executeJavaScript(code);
    await js(`(() => { const d = document.querySelector(".space-dot").getBoundingClientRect(); document.querySelector(".space-dot").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: d.x + 12, clientY: d.y + 12 })); })(), 1`);
    await tick(400);
    await js(`[...document.querySelectorAll(".menu-item")].find(b => b.textContent === "Appearance").click(), 1`);
    await tick(600);
    const pad = await js(`(() => { const r = document.querySelector(".pad").getBoundingClientRect(); return { x: Math.round(r.x + r.width * Number(${JSON.stringify(process.env.AER_SHOT_HUE || "0.62")})), y: Math.round(r.y + 6) }; })()`);
    win.webContents.sendInputEvent({ type: "mouseMove", x: pad.x, y: pad.y });
    win.webContents.sendInputEvent({ type: "mouseDown", x: pad.x, y: pad.y, button: "left", clickCount: 1 });
    win.webContents.sendInputEvent({ type: "mouseUp", x: pad.x, y: pad.y, button: "left", clickCount: 1 });
    await tick(300);
    await js(`document.querySelector('.picker-item[aria-label="leaf"]').click(), 1`);
    await tick(500);
    console.log("AER_SHOT_ICONS", await js(`JSON.stringify({ picker: !!document.querySelector(".picker"), dot: !!document.querySelector(".space-dot .glyph"), name: !!document.querySelector(".space-name .glyph") })`));
    fs.writeFileSync(path.join(out, "picker.png"), (await win.webContents.capturePage()).toPNG());
  }
  if (process.env.AER_SHOT_DAILY && activeId) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    const js = (code: string) => win.webContents.executeJavaScript(code);
    const pv = views.get(activeId)!.webContents;
    await tick(2500);
    win.webContents.focus();
    send("shortcut", "find");
    await tick(400);
    for (const key of "Rams") win.webContents.sendInputEvent({ type: "char", keyCode: key });
    await tick(900);
    console.log("AER_SHOT_DAILY find", await js(`(document.querySelector(".find-count") || {}).textContent`));
    fs.writeFileSync(path.join(out, "find.png"), (await win.webContents.capturePage()).toPNG());
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    await tick(300);
    console.log("AER_SHOT_DAILY find closed", await js(`!document.querySelector(".find")`));
    void pv.executeJavaScript(`navigator.geolocation.getCurrentPosition(() => {}, () => {}); const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["hello from Aer"], { type: "text/plain" })); a.download = "aer-test.txt"; document.body.appendChild(a); a.click(); 1`, true);
    await tick(1500);
    console.log("AER_SHOT_DAILY ask", await js(`(document.querySelector(".ask") || {}).innerText`), "| downloads", await js(`[...document.querySelectorAll(".download")].map(d => d.className + ":" + d.innerText).join(";")`));
    fs.writeFileSync(path.join(out, "daily.png"), (await win.webContents.capturePage()).toPNG());
    await js(`document.querySelector(".ask button").click(), 1`);
    await tick(300);
    console.log("AER_SHOT_DAILY answered", await js(`!document.querySelector(".ask")`), JSON.stringify(permissions));
  }
  if (process.env.AER_SHOT_SPLIT) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    const js = (code: string) => win.webContents.executeJavaScript(code);
    await tick(1500);
    await js(`document.querySelector('.tab[data-id="b"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 120, clientY: 230 })), 1`);
    await tick(400);
    await js(`[...document.querySelectorAll(".menu-item")].find(b => b.textContent === "Open in split view").click(), 1`);
    await tick(2500);
    const where = () => JSON.stringify({ activeId, pageBounds, companion, attached: [...views].filter(([, v]) => win.contentView.children.includes(v)).map(([id, v]) => id + ":" + JSON.stringify(v.getBounds())) });
    console.log("AER_SHOT_SPLIT open", where());
    fs.writeFileSync(path.join(out, "split.png"), (await win.capturePage()).toPNG());
    views.get("b")?.webContents.sendInputEvent({ type: "mouseDown", x: 100, y: 100, button: "left", clickCount: 1 });
    views.get("b")?.webContents.sendInputEvent({ type: "mouseUp", x: 100, y: 100, button: "left", clickCount: 1 });
    await tick(800);
    console.log("AER_SHOT_SPLIT after click on right", where());
  }
  if (process.env.AER_SHOT_FOLDER) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    const js = (code: string) => win.webContents.executeJavaScript(code);
    await tick(1000);
    await js(`document.querySelector('.tab[data-id="p1"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 120, clientY: 140 })), 1`);
    await tick(400);
    console.log("AER_SHOT_FOLDER menu", await js(`JSON.stringify([...document.querySelectorAll(".menu-item")].map(b => b.textContent))`));
    await js(`[...document.querySelectorAll(".menu-item")].find(b => b.textContent === "New folder").click(), 1`);
    await tick(500);
    for (const key of "Design") win.webContents.sendInputEvent({ type: "char", keyCode: key });
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
    await tick(500);
    console.log("AER_SHOT_FOLDER made", await js(`JSON.stringify({ name: (document.querySelector(".folder-row") || {}).innerText, inside: [...document.querySelectorAll(".folder-tabs .tab")].map(t => t.dataset.id) })`));
    fs.writeFileSync(path.join(out, "folder.png"), (await win.webContents.capturePage()).toPNG());
    await js(`document.querySelector("button.folder-row").click(), 1`);
    await tick(300);
    console.log("AER_SHOT_FOLDER closed", await js(`document.querySelectorAll(".folder-tabs .tab").length`));
  }
  if (process.env.AER_SHOT_SETTINGS) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    const js = (code: string) => win.webContents.executeJavaScript(code);
    await tick(800);
    await js(`document.querySelector('.space-add[aria-label="Settings"]').click(), 1`);
    await tick(500);
    await js(`[...document.querySelectorAll(".settings .theme")].find(b => b.textContent === "DuckDuckGo").click(), 1`);
    await tick(300);
    console.log("AER_SHOT_SETTINGS", searchWith, toUrl("hello world"), await js(`JSON.stringify([...document.querySelectorAll(".settings .theme")].filter(b => b.scrollWidth > b.clientWidth).map(b => b.textContent))`));
    fs.writeFileSync(path.join(out, "settings.png"), (await win.webContents.capturePage()).toPNG());
  }
  if (process.env.AER_SHOT_ARC) {
    const found = readArc();
    console.log("AER_SHOT_ARC", found ? JSON.stringify({ spaces: found.spaces.length, folders: found.folders.length, favs: found.tabs.filter(t => t.kind === "fav").length, pins: found.tabs.filter(t => t.kind === "pin").length, tabs: found.tabs.filter(t => t.kind === "tab").length, urlsOk: found.tabs.every(t => /^[a-z-]+:/.test(t.url)) }) : "none");
    await win.webContents.executeJavaScript(`document.querySelector('.space-add[aria-label="Settings"]').click(), 1`);
    await new Promise(r => setTimeout(r, 500));
    await win.webContents.executeJavaScript(`document.querySelector(".arc-import").click(), 1`);
    await new Promise(r => setTimeout(r, 800));
    console.log("AER_SHOT_ARC shell", await win.webContents.executeJavaScript(`JSON.stringify({ spaces: document.querySelectorAll(".space-dot").length, note: (document.querySelector(".address.note") || {}).textContent })`));
  }
  if (process.env.AER_SHOT_BATCH) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    const js = (code: string) => win.webContents.executeJavaScript(code);
    await tick(2500);
    console.log("AER_SHOT_BATCH page", activeId, activeId && views.get(activeId)?.webContents.getTitle());
    // multi-select: ctrl-click two tabs, open the group menu
    await js(`for (const id of ["a", "b"]) document.querySelector('.tab[data-id="' + id + '"] .tab-title').dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); 1`);
    await tick(300);
    await js(`document.querySelector('.tab[data-id="b"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 120, clientY: 230 })), 1`);
    await tick(400);
    console.log("AER_SHOT_BATCH group", await js(`JSON.stringify({ selected: [...document.querySelectorAll(".tab.selected")].map(t => t.dataset.id), menu: [...document.querySelectorAll(".menu-item")].map(b => b.textContent) })`));
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    await tick(300);
    // per-space logins
    await js(`document.querySelector(".space-name").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 60, clientY: 50 })), 1`);
    await tick(400);
    await js(`[...document.querySelectorAll(".menu-item")].find(b => b.textContent === "Keep logins separate here").click(), 1`);
    await tick(3000);
    const wc = activeId ? views.get(activeId)?.webContents : null;
    console.log("AER_SHOT_BATCH profile", JSON.stringify({ partition: activeId && partitions.get(activeId), own: !!wc && wc.session !== session.defaultSession, title: wc?.getTitle() }));
    // history view
    send("shortcut", "history");
    await tick(900);
    console.log("AER_SHOT_BATCH history", await js(`JSON.stringify({ bar: !!document.querySelector(".bar"), placeholder: (document.querySelector(".bar input") || {}).placeholder })`));
  }
  if (process.env.AER_SHOT_GLANCE) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    await tick(1500);
    await win.webContents.executeJavaScript(`document.querySelector('.tab[data-id="p1"] .tab-title').click(), 1`);
    await tick(3500);
    const pv = views.get("p1")!.webContents;
    await pv.executeJavaScript(`(() => { const a = document.createElement("a"); a.href = "https://example.org/"; a.textContent = "out"; a.style.cssText = "position:fixed;left:0;top:0;width:200px;height:100px;z-index:99999;background:#fff"; document.body.appendChild(a); })(), 1`);
    pv.sendInputEvent({ type: "mouseMove", x: 50, y: 50 });
    pv.sendInputEvent({ type: "mouseDown", x: 50, y: 50, button: "left", clickCount: 1 });
    pv.sendInputEvent({ type: "mouseUp", x: 50, y: 50, button: "left", clickCount: 1 });
    await tick(3000);
    const state = () => JSON.stringify({ glance, parentUrl: pv.getURL().slice(0, 40), glanceUrl: glance && views.get(glance.id)?.webContents.getURL(), frozen, views: views.size });
    console.log("AER_SHOT_GLANCE open", state(), await win.webContents.executeJavaScript(`(document.querySelector(".ask") || {}).textContent`));
    fs.writeFileSync(path.join(out, "glance.png"), (await win.capturePage()).toPNG());
    await win.webContents.executeJavaScript(`[...document.querySelectorAll(".ask button")].find(b => b.textContent === "Open as tab").click(), 1`);
    await tick(1200);
    console.log("AER_SHOT_GLANCE kept", state(), activeId && views.get(activeId)?.webContents.getURL(), await win.webContents.executeJavaScript(`[...document.querySelectorAll(".today .tab")].length`));
  }
  if (process.env.AER_SHOT_DRM && activeId) {
    await new Promise(r => setTimeout(r, 3000));
    console.log("AER_SHOT_DRM components", JSON.stringify(components?.status() ?? "none"));
    const probe = (robustness: string) => views.get(activeId!)!.webContents.executeJavaScript(`navigator.requestMediaKeySystemAccess("com.widevine.alpha", [{ initDataTypes: ["cenc"], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"', robustness: "${robustness}" }] }]).then(a => a.createMediaKeys()).then(() => "ok").catch(e => "fail: " + e.name + " " + e.message)`);
    console.log("AER_SHOT_DRM software", await probe("SW_SECURE_CRYPTO"));
    console.log("AER_SHOT_DRM hardware", await probe("HW_SECURE_ALL"));
    if (process.env.AER_SHOT_DRM === "play") {
      const played = await views.get(activeId!)!.webContents.executeJavaScript(`(async () => {
        if (!window.shaka) return "no player on this page";
        const video = document.createElement("video");
        video.muted = true;
        video.style.cssText = "position:fixed;left:0;top:0;width:640px;z-index:99999";
        document.body.appendChild(video);
        const player = new shaka.Player();
        await player.attach(video);
        player.configure({ drm: { servers: { "com.widevine.alpha": "https://cwip-shaka-proxy.appspot.com/no_auth" } } });
        try { await player.load("https://storage.googleapis.com/shaka-demo-assets/angel-one-widevine/dash.mpd"); } catch (e) { return "load failed: " + e.code + " " + (e.message || ""); }
        await video.play().catch(() => {});
        await new Promise(r => setTimeout(r, 6000));
        return JSON.stringify({ time: video.currentTime, ready: video.readyState, keySystem: player.keySystem(), width: video.videoWidth });
      })()`, true).catch(e => "error: " + e);
      console.log("AER_SHOT_DRM playback", played);
    }
  }
  if (process.env.AER_SHOT_EXT && activeId) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    const before = extensionList().map(e => e.name);
    if (process.env.AER_SHOT_EXT === "block") {
      await tick(6000);
      const pv = views.get(activeId)!.webContents;
      pv.loadURL("https://www.speedtest.net/").catch(() => {});
      await tick(8000);
      console.log("AER_SHOT_EXT blocker", !!blocker, blockedIn.size, pv.getTitle(), await pv.executeJavaScript(`JSON.stringify({ adFrames: document.querySelectorAll('iframe[id^="google_ads"], iframe[src*="doubleclick"]').length, scripts: [...document.scripts].filter(s => /doubleclick|googlesyndication|adsystem/.test(s.src)).length })`).catch(e => String(e)));
      return;
    }
    const UBOL = "ddkjiahejlhfcafbddmgiahcphecmpfh"; // uBlock Origin Lite, removed again at the end unless it was already there
    const had = extensionList().some(e => e.id === UBOL);
    console.log("AER_SHOT_EXT before", JSON.stringify(before));
    try {
      if (!had) await installExtension(UBOL, { session: session.defaultSession });
      await tick(2500);
      console.log("AER_SHOT_EXT installed", JSON.stringify(extensionList()));
      console.log("AER_SHOT_EXT buttons", await win.webContents.executeJavaScript(`(() => { const l = document.querySelector("browser-action-list"); return JSON.stringify({ element: !!l, defined: !!customElements.get("browser-action-list"), width: l ? Math.round(l.getBoundingClientRect().width) : 0 }); })()`));
      const pv = views.get(activeId)!.webContents;
      pv.loadURL("https://www.speedtest.net/").catch(() => {});
      await tick(7000);
      console.log("AER_SHOT_EXT page", pv.getTitle(), await pv.executeJavaScript(`JSON.stringify({ adFrames: document.querySelectorAll('iframe[id^="google_ads"], iframe[src*="doubleclick"]').length, scripts: [...document.scripts].filter(s => /doubleclick|googlesyndication|adsystem/.test(s.src)).length })`).catch(e => String(e)));
      fs.writeFileSync(path.join(out, "ext.png"), (await win.capturePage()).toPNG());
    } catch (error) {
      console.log("AER_SHOT_EXT failed", String(error));
    }
    if (!had) await uninstallExtension(UBOL, { session: session.defaultSession }).catch(e => console.log("AER_SHOT_EXT uninstall failed", String(e)));
    console.log("AER_SHOT_EXT after", JSON.stringify(extensionList().map(e => e.name)));
  }
  if (process.env.AER_SHOT_BOOST && activeId) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    const js = (code: string) => win.webContents.executeJavaScript(code);
    await tick(3000);
    const pv = views.get(activeId)!.webContents;
    const host = hostOfUrl(pv.getURL());
    const shown = () => pv.executeJavaScript(`getComputedStyle(document.querySelector("h1")).display`);
    console.log("AER_SHOT_BOOST before", await shown(), "selector:", await pv.executeJavaScript(ZAP_JS(600, 145)));
    setBoost(host, "h1 { display: none !important; }");
    await tick(500);
    console.log("AER_SHOT_BOOST boosted", await shown());
    setBoost(host, "");
    await tick(500);
    console.log("AER_SHOT_BOOST cleared", await shown());
    // nested folders
    await js(`document.querySelector('.tab[data-id="p1"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 120, clientY: 140 })), 1`);
    await tick(400);
    await js(`[...document.querySelectorAll(".menu-item")].find(b => b.textContent === "New folder").click(), 1`);
    await tick(400);
    await js(`document.querySelector("input.folder-row").dispatchEvent(new Event("blur")), 1`);
    await tick(300);
    await js(`document.querySelector("button.folder-row").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 60, clientY: 138 })), 1`);
    await tick(400);
    await js(`[...document.querySelectorAll(".menu-item")].find(b => b.textContent === "New folder inside").click(), 1`);
    await tick(400);
    await js(`document.querySelector("input.folder-row").dispatchEvent(new Event("blur")), 1`);
    await tick(300);
    console.log("AER_SHOT_BOOST folders", await js(`JSON.stringify({ top: document.querySelectorAll(".pinned > .folder").length, nested: document.querySelectorAll(".folder-tabs > .folder").length, tabsInside: document.querySelectorAll(".folder-tabs .tab").length })`));
    fs.writeFileSync(path.join(out, "nested.png"), (await win.webContents.capturePage()).toPNG());
  }
  if (process.env.AER_SHOT_LOGIN && activeId) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    const http = await import("node:http");
    const server = http.createServer((_q, res) => {
      res.setHeader("content-type", "text/html");
      res.end('<form onsubmit="event.preventDefault(); document.title = \'sent\'"><input type="email" name="u"><input type="password" name="p"><button>Sign in</button></form>');
    });
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    const url = "http://localhost:" + (server.address() as { port: number }).port + "/";
    const pv = views.get(activeId)!.webContents;
    await pv.loadURL(url);
    await tick(800);
    await pv.executeJavaScript(`document.querySelector("[name=u]").value = "eric@example.com"; document.querySelector("[name=p]").value = "correct horse"; document.querySelector("button").click(); 1`, true);
    await tick(1000);
    console.log("AER_SHOT_LOGIN offer", await win.webContents.executeJavaScript(`(document.querySelector(".ask-text") || {}).textContent`), "encryption", safeStorage.isEncryptionAvailable());
    await win.webContents.executeJavaScript(`document.querySelector(".ask button").click(), 1`);
    await tick(500);
    console.log("AER_SHOT_LOGIN stored", JSON.stringify(logins.map(l => ({ origin: l.origin, user: l.user, plain: l.secret.includes("correct"), length: l.secret.length }))));
    await pv.loadURL(url);
    await tick(1500);
    console.log("AER_SHOT_LOGIN filled", await pv.executeJavaScript(`JSON.stringify({ u: document.querySelector("[name=u]").value, p: document.querySelector("[name=p]").value.length })`));
    server.close();
  }
  if (process.env.AER_SHOT_LITTLE) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    const id = openLittle("https://example.org/");
    await tick(3500);
    const little = BrowserWindow.getAllWindows().find(w => w !== win)!;
    console.log("AER_SHOT_LITTLE open", JSON.stringify({ windows: BrowserWindow.getAllWindows().length, strip: await little.webContents.executeJavaScript(`document.getElementById("host").textContent`), page: views.get(id)?.webContents.getURL(), inMain: win.contentView.children.includes(views.get(id)!) }));
    fs.writeFileSync(path.join(out, "little.png"), (await little.capturePage()).toPNG());
    await little.webContents.executeJavaScript(`document.getElementById("keep").click(), 1`);
    await tick(1500);
    console.log("AER_SHOT_LITTLE kept", JSON.stringify({ windows: BrowserWindow.getAllWindows().length, activeId: activeId === id, inMain: win.contentView.children.includes(views.get(id)!), alive: !views.get(id)?.webContents.isDestroyed(), tabs: await win.webContents.executeJavaScript(`document.querySelectorAll(".today .tab").length`) }));
    // a note
    await win.webContents.executeJavaScript(`1`);
    send("tab:opened", { url: "aer://note/#test", parentId: "", background: false });
    await tick(2000);
    const note = activeId ? views.get(activeId)?.webContents : null;
    await note?.executeJavaScript(`document.querySelector("main").textContent = "Shopping\\nmilk"; document.querySelector("main").dispatchEvent(new Event("input")); 1`);
    await tick(600);
    console.log("AER_SHOT_LITTLE note", JSON.stringify({ url: note?.getURL(), title: note?.getTitle(), saved: await note?.executeJavaScript(`localStorage.getItem("note:test")`) }));
  }
  if (process.env.AER_SHOT_MARKS) {
    await new Promise(r => setTimeout(r, 6000));
    console.log("AER_SHOT_MARKS", await win.webContents.executeJavaScript(`JSON.stringify([...document.querySelectorAll(".tab")].map(t => t.dataset.id + ":" + (t.querySelector("img.mark") ? "icon" : "letter " + t.querySelector(".mark").textContent)))`), await win.webContents.executeJavaScript(`document.querySelector(".build").textContent`));
    fs.writeFileSync(path.join(out, "marks.png"), (await win.webContents.capturePage()).toPNG());
  }
  if (process.env.AER_SHOT_TERM) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    await tick(1500);
    send("shortcut", "new-terminal");
    setTimeout(() => activeId && views.get(activeId)?.webContents.on("console-message", (_e, _l, message) => console.log("AER_SHOT_TERM page says", message)), 300);
    await tick(5000);
    const term = activeId ? views.get(activeId)?.webContents : null;
    term?.sendInputEvent({ type: "mouseDown", x: 200, y: 200, button: "left", clickCount: 1 });
    term?.sendInputEvent({ type: "mouseUp", x: 200, y: 200, button: "left", clickCount: 1 });
    for (const key of "echo aer-says-$(6*7)") term?.sendInputEvent({ type: "char", keyCode: key });
    term?.sendInputEvent({ type: "keyDown", keyCode: "Return" });
    term?.sendInputEvent({ type: "char", keyCode: "\r" });
    await tick(2500);
    shells.get(term?.id ?? -1)?.write("echo aer-direct-$(6*7)" + String.fromCharCode(13));
    await tick(2500);
    console.log("AER_SHOT_TERM engine heard", JSON.stringify((terminalOutput.get(activeId ?? "") ?? "").slice(-160)));
    console.log("AER_SHOT_TERM debug", await term?.executeJavaScript('JSON.stringify({ bridge: typeof aerTerm, rows: document.querySelectorAll(".xterm-rows > div").length, html: (document.querySelector(".xterm-rows") || {}).innerHTML ? document.querySelector(".xterm-rows").innerHTML.length : -1, box: (() => { const r = document.getElementById("terminal").getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })(), scripts: document.scripts.length, err: window.__err || "" })').catch(e => String(e)));
    console.log("AER_SHOT_TERM", JSON.stringify({ url: term?.getURL(), shells: shells.size, title: term?.getTitle(), text: await term?.executeJavaScript('(document.querySelector(".xterm-rows") || document.body).innerText.split(String.fromCharCode(10)).filter(Boolean).slice(0, 8).join(" | ").slice(0, 400)').catch(e => String(e)) }));
  }
  if (process.env.AER_SHOT_ASK) {
    // The built-in agent, start to finish, against a stand-in for Claude that
    // plays a fixed script: read the shared page, open a tab, ask to confirm, answer.
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    const js = (code: string) => win.webContents.executeJavaScript(code);
    type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown };
    const seen: { model?: string; effort?: string; tools?: number; results: string[] } = { results: [] };
    let turn = 0;
    const claude = http.createServer((req, res) => {
      let body = "";
      req.on("data", chunk => (body += chunk));
      req.on("end", () => {
        const asked = JSON.parse(body);
        seen.model = asked.model;
        seen.effort = asked.output_config?.effort;
        seen.tools = asked.tools?.length;
        const last = asked.messages[asked.messages.length - 1];
        if (Array.isArray(last.content)) for (const block of last.content) if (block.type === "tool_result") seen.results.push((typeof block.content === "string" ? block.content : JSON.stringify(block.content)).slice(0, 90));
        const shared = (String(asked.system).match(/shared with you: id ([A-Za-z0-9]+),/) ?? [])[1] ?? "none";
        const script: [Block[], string][] = [
          [[{ type: "text", text: "I'll read the page first." }, { type: "tool_use", id: "toolu_1", name: "read_page", input: { tab: shared } }], "tool_use"],
          [[{ type: "tool_use", id: "toolu_2", name: "open_tab", input: { url: "https://example.org/" } }], "tool_use"],
          [[{ type: "tool_use", id: "toolu_3", name: "confirm_with_user", input: { action: "Send a note to the owner of example.org saying the page was read" } }], "tool_use"],
          [[{ type: "text", text: "This is the Example Domain page, kept for use in documentation. I opened example.org beside it and, as you allowed, the note would be sent." }], "end_turn"],
        ];
        const [blocks, stop] = script[Math.min(turn++, script.length - 1)];
        const events: [string, object][] = [
          ["message_start", { message: { id: "msg_" + turn, type: "message", role: "assistant", model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } }],
          ...blocks.flatMap((block, index): [string, object][] =>
            block.type === "text"
              ? [
                  ["content_block_start", { index, content_block: { type: "text", text: "" } }],
                  ...block.text.split(/(?<= )/).map((piece): [string, object] => ["content_block_delta", { index, delta: { type: "text_delta", text: piece } }]),
                  ["content_block_stop", { index }],
                ]
              : [
                  ["content_block_start", { index, content_block: { type: "tool_use", id: block.id, name: block.name, input: {} } }],
                  ["content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } }],
                  ["content_block_stop", { index }],
                ],
          ),
          ["message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 20 } }],
          ["message_stop", {}],
        ];
        res.writeHead(200, { "content-type": "text/event-stream" });
        for (const [type, data] of events) res.write("event: " + type + "\ndata: " + JSON.stringify({ type, ...data }) + "\n\n");
        res.end();
      });
    });
    await new Promise<void>(done => claude.listen(0, "127.0.0.1", done));
    process.env.AER_AGENT_URL = "http://127.0.0.1:" + (claude.address() as { port: number }).port;
    process.env.AER_AGENT_KEY = "test-key";
    await tick(2500);
    // A busy machine can take a while to draw the shell; ask until the panel is there.
    for (let i = 0; i < 40 && !(await js('!!document.querySelector(".agent")').catch(() => false)); i++) {
      if (i % 8 === 0) send("shortcut", "agent");
      await tick(500);
    }
    await tick(900);
    console.log("AER_SHOT_ASK panel", await js('JSON.stringify({ open: !!document.querySelector(".agent"), form: !!document.querySelector(".agent-form"), page: Math.round(document.querySelector(".page").getBoundingClientRect().width) })'), JSON.stringify(pageBounds));
    await js('(() => { const t = document.querySelector(".agent textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, "What is this page? Then tell its owner you read it."); t.dispatchEvent(new Event("input", { bubbles: true })); })()');
    await tick(200);
    await js('document.querySelector(".agent-form").requestSubmit()');
    for (let i = 0; i < 80 && !(await js('!!document.querySelector(".agent-ask")')); i++) await tick(250);
    await tick(400);
    console.log("AER_SHOT_ASK asked", await js('JSON.stringify({ ask: document.querySelector(".agent-ask p")?.innerText, steps: [...document.querySelectorAll(".agent-step")].map(s => s.className.replace("agent-step ", "") + ": " + s.innerText.split(String.fromCharCode(10)).join(" ")), agentTabs: [...document.querySelectorAll(".agent-tabs .tab")].length })'));
    fs.writeFileSync(path.join(process.env.AER_SHOT_DIR || process.cwd(), "agent-ask.png"), (await win.webContents.capturePage()).toPNG());
    await js('document.querySelector(".agent-ask-row button").click()');
    for (let i = 0; i < 60 && (await js('[...document.querySelectorAll(".agent-go")].some(b => b.innerText === "Stop")')); i++) await tick(250);
    await tick(500);
    console.log("AER_SHOT_ASK done", await js('JSON.stringify({ said: [...document.querySelectorAll(".agent-said")].map(s => s.innerText), answered: document.querySelector(".agent-ask-done")?.innerText, notes: [...document.querySelectorAll(".agent-note")].map(s => s.innerText) })'));
    console.log("AER_SHOT_ASK claude saw", JSON.stringify(seen));
    fs.writeFileSync(path.join(process.env.AER_SHOT_DIR || process.cwd(), "agent-done.png"), (await win.webContents.capturePage()).toPNG());
    claude.close();
  }
  if (process.env.AER_SHOT_CC) {
    // The same panel on the person's real Claude Code, driving this browser over MCP.
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    const js = (code: string) => win.webContents.executeJavaScript(code);
    await tick(3000);
    send("shortcut", "agent");
    await tick(900);
    console.log("AER_SHOT_CC engine", await js('document.querySelector(".agent-engine")?.innerText'), "found", claudeCodeFound);
    await js('(() => { const t = document.querySelector(".agent textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, ' + JSON.stringify(process.env.AER_SHOT_CC) + '); t.dispatchEvent(new Event("input", { bubbles: true })); })()');
    await tick(200);
    await js('document.querySelector(".agent-form").requestSubmit()');
    await tick(1500);
    for (let i = 0; i < 480 && (await js('[...document.querySelectorAll(".agent-go")].some(b => b.innerText === "Stop")')); i++) {
      // Whatever it asks, the test allows.
      await js('document.querySelector(".agent-ask:not(.answered) .agent-ask-row button")?.click()');
      await tick(500);
    }
    console.log("AER_SHOT_CC done", await js('JSON.stringify({ said: [...document.querySelectorAll(".agent-said")].map(s => s.innerText), steps: [...document.querySelectorAll(".agent-step")].map(s => s.className.replace("agent-step ", "") + ": " + s.innerText.split(String.fromCharCode(10)).join(" ")), asks: [...document.querySelectorAll(".agent-ask p")].map(s => s.innerText), notes: [...document.querySelectorAll(".agent-note")].map(s => s.innerText), agentTabs: [...document.querySelectorAll(".agent-tabs .tab")].map(t => t.innerText) })'));
    fs.writeFileSync(path.join(process.env.AER_SHOT_DIR || process.cwd(), "agent-cc.png"), (await win.webContents.capturePage()).toPNG());
  }
  if (process.env.AER_SHOT_ADE) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    const js = (code: string) => win.webContents.executeJavaScript(code);
    console.log("AER_SHOT_ADE agents", JSON.stringify(await findAgents()));
    await tick(1500);
    send("shortcut", "new-terminal");
    await tick(4000);
    const termId = activeId!;
    const term = views.get(termId)!.webContents;
    // A long run that ends with a bell, started just before looking at another tab.
    shells.get(term.id)?.write("1..8 | % { Start-Sleep -Milliseconds 900; echo step-$_ }; Write-Host ([char]7)" + String.fromCharCode(13));
    await tick(600);
    await js(`document.querySelector('.tab[data-id="a"] .tab-title').click(), 1`);
    await tick(3000);
    console.log("AER_SHOT_ADE during", await js(`JSON.stringify([...document.querySelectorAll(".tab")].filter(t => t.querySelector(".tab-state")).map(t => t.querySelector(".tab-name").textContent + ":" + t.querySelector(".tab-state").className))`));
    await tick(9000);
    console.log("AER_SHOT_ADE after", await js(`JSON.stringify([...document.querySelectorAll(".tab")].filter(t => t.querySelector(".tab-state")).map(t => t.querySelector(".tab-name").textContent + ":" + t.querySelector(".tab-state").className))`));
    fs.writeFileSync(path.join(out, "ade.png"), (await win.webContents.capturePage()).toPNG());
    console.log("AER_SHOT_ADE row", await js(`(() => { const t = document.querySelector(".tab.work"); return t ? JSON.stringify({ group: !!t.closest(".work-group"), name: t.querySelector(".work-name").textContent, sub: t.querySelector(".work-sub").textContent, height: Math.round(t.getBoundingClientRect().height) }) : "no work row"; })()`));
    await js(`[...document.querySelectorAll('.tab')].find(t => t.querySelector('.tab-state')).querySelector('.tab-title').click(), 1`);
    await tick(600);
    console.log("AER_SHOT_ADE looked at", await js(`document.querySelectorAll(".tab-state").length`));
  }
  if (process.env.AER_SHOT_TASK) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    // A throwaway repository, so the test touches nothing real.
    const repo = path.join(os.tmpdir(), "aer-task-test-" + Date.now());
    fs.mkdirSync(repo, { recursive: true });
    await git(repo, ["init", "-q"]);
    fs.writeFileSync(path.join(repo, "hello.txt"), "one\ntwo\n");
    await git(repo, ["add", "."]);
    await git(repo, ["-c", "user.name=Aer", "-c", "user.email=aer@example.invalid", "commit", "-q", "-m", "first"]);
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (e: unknown, a: unknown) => Promise<{ repo: string; path: string; branch: string; base: string; error?: string }>> })._invokeHandlers;
    const task = await handlers.get("task:create")!({}, { repo, name: "Fix the login page!" });
    console.log("AER_SHOT_TASK made", JSON.stringify({ branch: task.branch, dir: task.path && path.relative(path.dirname(repo), task.path), exists: !!task.path && fs.existsSync(path.join(task.path, "hello.txt")), error: task.error }));
    fs.writeFileSync(path.join(task.path, "hello.txt"), "one\ntwo changed\nthree\n");
    fs.writeFileSync(path.join(task.path, "new.txt"), "brand new\n");
    send("tab:opened", { url: "aer://diff/#test", parentId: "", background: false });
    await tick(1500);
    terminalOptions.set(activeId!, { cwd: task.path, base: task.base });
    const page = views.get(activeId!)!.webContents;
    await page.executeJavaScript("show()");
    await tick(800);
    console.log("AER_SHOT_TASK diff", await page.executeJavaScript(`JSON.stringify({ summary: document.getElementById("summary").textContent, files: [...document.querySelectorAll("section h2")].map(h => h.textContent), adds: document.querySelectorAll(".add").length, dels: document.querySelectorAll(".del").length })`));
    fs.writeFileSync(path.join(out, "diff.png"), (await page.capturePage().catch(() => win.capturePage())).toPNG());
    const gone = await (handlers.get("task:remove") as unknown as (e: unknown, a: unknown) => Promise<{ error?: string }>)({}, { repo: task.repo, dir: task.path });
    console.log("AER_SHOT_TASK remove with changes", JSON.stringify(gone));
    await git(task.repo, ["worktree", "remove", "--force", task.path]);
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(path.dirname(task.path), { recursive: true, force: true });
  }
  if (process.env.AER_SHOT_AGENT) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    await tick(1500);
    const { execFile } = await import("node:child_process");
    const cli = (...args: string[]) =>
      new Promise<string>(done => execFile(path.join(agentBin, launcherName("aer")), args, { env: { ...process.env, AER_BROWSER: agentAddress, AER_TOKEN: agentToken }, shell: true, windowsHide: true }, (error, stdout, stderr) => done((stdout + stderr).trim() || String(error))));
    const opened = await cli("open", "https://example.org/");
    console.log("AER_SHOT_AGENT open", opened.replace(/\s+/g, " "));
    const tab = (opened.match(/"tab": "(\w+)"/) ?? [])[1] ?? "";
    console.log("AER_SHOT_AGENT text", (await cli("text", tab)).slice(0, 80).replace(/\s+/g, " "));
    console.log("AER_SHOT_AGENT eval", await cli("eval", tab, "document.links.length"));
    console.log("AER_SHOT_AGENT click", await cli("click", tab, "a"));
    const file = path.join(out, "agent-shot.png");
    console.log("AER_SHOT_AGENT shot", await cli("shot", tab, file), fs.existsSync(file) ? fs.statSync(file).size : 0);
    console.log("AER_SHOT_AGENT other tab refused", await cli("text", activeId ?? "c"));
    console.log("AER_SHOT_AGENT no token", await new Promise(done => execFile(path.join(agentBin, launcherName("aer")), ["tabs"], { env: { ...process.env, AER_BROWSER: agentAddress, AER_TOKEN: "wrong" }, shell: true, windowsHide: true }, (_e, stdout, stderr) => done((stdout + stderr).trim()))));
    console.log("AER_SHOT_AGENT sidebar", await win.webContents.executeJavaScript(`document.querySelectorAll(".today .tab").length`));
  }
  if (process.env.AER_SHOT_ATTACH) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    const { spawn } = await import("node:child_process");
    // A window of our own making to attach: a small Windows Forms window, closed again at the end.
    const child = spawn("powershell.exe", ["-NoProfile", "-Command", "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.Form; $f.Text = 'Aer attach test window'; $f.Width = 500; $f.Height = 300; if ($env:AER_TEST_MIN) { $f.MinimumSize = New-Object System.Drawing.Size([int]$env:AER_TEST_MIN, 300) }; [System.Windows.Forms.Application]::Run($f)"], { windowsHide: false, env: { ...process.env, AER_TEST_MIN: process.env.AER_SHOT_ATTACH === "cramped" || process.env.AER_SHOT_ATTACH === "clip" ? String(Math.round((pageBounds.width + (process.env.AER_SHOT_ATTACH === "clip" ? 700 : 120)) * screen.getPrimaryDisplay().scaleFactor)) : "" } });
    await tick(4000);
    const list = attached.listWindows([process.pid, ...app.getAppMetrics().map(m => m.pid)]);
    const target = list.find(w => w.title === "Aer attach test window");
    console.log("AER_SHOT_ATTACH listed", list.length, "found test window", !!target);
    if (target) {
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (e: unknown, a: unknown) => unknown> })._invokeHandlers;
      console.log("AER_SHOT_ATTACH attach", await handlers.get("windows:attach")!({}, target.hwnd));
      if (process.env.AER_SHOT_ATTACH !== "1") {
        await tick(2500);
        console.log("AER_SHOT_ATTACH cramped", crampedSaid, "| shell", await win.webContents.executeJavaScript(`JSON.stringify({ window: document.querySelector(".window").className, note: (document.querySelector(".address.note") || {}).textContent })`), "| page area", JSON.stringify(pageBounds));
      }
      await tick(1500);
      const rectOf = () => new Promise<string>(done => {
        const ps = spawn("powershell.exe", ["-NoProfile", "-Command", "Add-Type 'using System;using System.Runtime.InteropServices;public class W{[DllImport(\"user32.dll\")]public static extern bool GetWindowRect(IntPtr h,out R r);[DllImport(\"user32.dll\")]public static extern bool IsWindowVisible(IntPtr h);[DllImport(\"user32.dll\")]public static extern long GetWindowLongPtr(IntPtr h,int i);public struct R{public int l,t,r,b;}}'; $r = New-Object W+R; [void][W]::GetWindowRect([IntPtr]" + target.hwnd + ", [ref]$r); \"$($r.l),$($r.t) $($r.r - $r.l)x$($r.b - $r.t) visible=$([W]::IsWindowVisible([IntPtr]" + target.hwnd + ")) caption=$((([W]::GetWindowLongPtr([IntPtr]" + target.hwnd + ", -16)) -band 0xC00000) -ne 0)\""]);
        let text = "";
        ps.stdout.on("data", d => (text += d));
        ps.on("close", () => done(text.trim()));
      });
      const content = win.getContentBounds();
      console.log("AER_SHOT_ATTACH page area", JSON.stringify(screen.dipToScreenRect(win, { x: content.x + pageBounds.x, y: content.y + pageBounds.y, width: pageBounds.width, height: pageBounds.height })), "window now", await rectOf(), "active", activeId);
      await win.webContents.executeJavaScript(`document.querySelector('.tab[data-id="a"] .tab-title').click(), 1`);
      await tick(900);
      console.log("AER_SHOT_ATTACH other tab in front:", await rectOf());
      const mine = attached.attachedTabs()[0];
      await win.webContents.executeJavaScript(`document.querySelector('.tab[data-id="${mine}"] .tab-close').click(), 1`);
      await tick(900);
      console.log("AER_SHOT_ATTACH released:", await rectOf(), "still attached", attached.attachedTabs().length);
    }
    child.kill();
  }
  if (process.env.AER_SHOT_MCP) {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    const { spawn } = await import("node:child_process");
    await tick(1500);
    send("shortcut", "new-terminal");
    await tick(4000);
    const form = spawn("powershell.exe", ["-NoProfile", "-Command", "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.Form; $f.Text = 'Aer attach test window'; $f.Width = 600; $f.Height = 400; $t = New-Object System.Windows.Forms.TextBox; $t.Multiline = $true; $t.Dock = 'Fill'; $f.Controls.Add($t); $f.Add_FormClosing({ [Console]::Out.WriteLine('TEXT:' + $t.Text.Replace([Environment]::NewLine, '|')) }); [System.Windows.Forms.Application]::Run($f)"]);
    let formSaid = "";
    form.stdout.on("data", d => (formSaid += d));
    await tick(4000);
    const target = attached.listWindows([process.pid, ...app.getAppMetrics().map(m => m.pid)]).find(w => w.title === "Aer attach test window");
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (e: unknown, a: unknown) => unknown> })._invokeHandlers;
    if (target) await handlers.get("windows:attach")!({}, target.hwnd);
    await tick(1200);
    // Speak MCP to the server exactly as Claude Code would.
    const server = spawn(path.join(agentBin, launcherName("aer-mcp")), [], { shell: true, env: { ...process.env, AER_BROWSER: agentAddress, AER_TOKEN: agentToken } });
    let buffer = "";
    const waiting = new Map<number, (message: { result?: { content?: { type: string; text?: string; data?: string }[]; isError?: boolean; tools?: { name: string }[]; serverInfo?: unknown } }) => void>();
    server.stdout.on("data", chunk => {
      buffer += chunk;
      for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (!line.startsWith("{")) continue;
        const message = JSON.parse(line);
        waiting.get(message.id)?.(message);
      }
    });
    let next = 1;
    const ask = (method: string, params: unknown) =>
      new Promise<{ result?: { content?: { type: string; text?: string; data?: string }[]; isError?: boolean; tools?: { name: string }[]; serverInfo?: unknown } }>(done => {
        const id = next++;
        waiting.set(id, done);
        server.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
        setTimeout(() => done({ result: { content: [{ type: "text", text: "(no answer)" }] } }), 25000);
      });
    const call = async (name: string, args: unknown) => {
      const answer = (await ask("tools/call", { name, arguments: args })).result;
      const first = answer?.content?.[0];
      return (answer?.isError ? "ERROR " : "") + (first?.type === "image" ? "image of " + Math.round((first.data?.length ?? 0) * 0.75) + " bytes" + (answer?.content?.[1]?.text ? " (" + answer.content[1].text + ")" : "") : String(first?.text).replace(/\s+/g, " ").slice(0, 230));
    };
    console.log("AER_SHOT_MCP initialize", JSON.stringify((await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } })).result?.serverInfo));
    console.log("AER_SHOT_MCP tools", ((await ask("tools/list", {})).result?.tools ?? []).map(t => t.name).join(" "));
    const opened = await call("aer_open_page", { url: "https://example.org/" });
    console.log("AER_SHOT_MCP open", opened);
    const page = (opened.match(/"id": "(\w+)"/) ?? [])[1];
    console.log("AER_SHOT_MCP list", await call("aer_list", {}));
    console.log("AER_SHOT_MCP page read", await call("aer_read", { id: page }));
    console.log("AER_SHOT_MCP page shot", await call("aer_screenshot", { id: page }));
    const terminal = [...views.keys()].find(isTerminal)!;
    await call("aer_type", { id: terminal, text: "echo mcp-says-$(6*7)" });
    await call("aer_key", { id: terminal, keys: "enter" });
    await tick(1500);
    console.log("AER_SHOT_MCP terminal read", (await call("aer_read", { id: terminal })).slice(-110));
    const program = attached.attachedTabs()[0];
    if (program) {
      console.log("AER_SHOT_MCP app shot", await call("aer_screenshot", { id: program }));
      console.log("AER_SHOT_MCP app click", await call("aer_click", { id: program, x: 200, y: 150 }));
      console.log("AER_SHOT_MCP app type", await call("aer_type", { id: program, text: "typed by an agent" }));
      console.log("AER_SHOT_MCP app key", await call("aer_key", { id: program, keys: "enter" }));
      await tick(900);
    } else console.log("AER_SHOT_MCP no program attached");
    console.log("AER_SHOT_MCP out of reach", await call("aer_read", { id: "c" }));
    server.kill();
    // Closing the test window makes it print what ended up in its text box.
    if (program) {
      attached.release(program);
      await tick(300);
      spawn("powershell.exe", ["-NoProfile", "-Command", "(New-Object -ComObject WScript.Shell).AppActivate('Aer attach test window') | Out-Null; Start-Sleep -Milliseconds 300; [void][System.Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms'); [System.Windows.Forms.SendKeys]::SendWait('%{F4}')"]);
      await tick(2500);
      console.log("AER_SHOT_MCP program received", JSON.stringify(formSaid.trim()));
    }
    form.kill();
  }
  if (process.env.AER_SHOT_MENU) {
    const at = await win.webContents.executeJavaScript(`(() => { const r = document.querySelector('.tab[data-id="b"]').getBoundingClientRect(); return { x: Math.round(r.x + 150), y: Math.round(r.y + 16) }; })()`);
    win.webContents.sendInputEvent({ type: "mouseMove", x: at.x, y: at.y });
    win.webContents.sendInputEvent({ type: "contextMenu", x: at.x, y: at.y } as any);
    await new Promise(r => setTimeout(r, 300));
    await win.webContents.executeJavaScript(`document.querySelector('.tab[data-id="b"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: ${at.x}, clientY: ${at.y} })), 1`);
    await new Promise(r => setTimeout(r, 300));
    win.webContents.sendInputEvent({ type: "mouseMove", x: at.x - 60, y: at.y + 50 });
    await new Promise(r => setTimeout(r, 500));
    fs.writeFileSync(path.join(out, "menu.png"), (await win.webContents.capturePage()).toPNG());
    console.log("AER_SHOT_MENU", await win.webContents.executeJavaScript(`(() => { const m = document.querySelector(".menu"); return m ? JSON.stringify(m.getBoundingClientRect()) + " " + JSON.stringify(m.innerText) : "none"; })()`));
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    await new Promise(r => setTimeout(r, 300));
    console.log("AER_SHOT_MENU closed", await win.webContents.executeJavaScript(`!document.querySelector(".menu")`));
  }
  win.webContents.send("shot:hover", "a");
  await new Promise(r => setTimeout(r, 1200));
  fs.writeFileSync(path.join(out, "shell.png"), (await win.webContents.capturePage()).toPNG());
  win.webContents.send("shortcut", "new-tab");
  await new Promise(r => setTimeout(r, 900));
  win.webContents.sendInputEvent({ type: "char", keyCode: "b" });
  win.webContents.sendInputEvent({ type: "char", keyCode: "r" });
  await new Promise(r => setTimeout(r, 500));
  fs.writeFileSync(path.join(out, "bar.png"), (await win.webContents.capturePage()).toPNG());
  const view = activeId ? views.get(activeId) : null;
  let page: unknown = null;
  if (view) {
    page = await view.webContents.executeJavaScript("({ scrollbar: innerWidth - document.documentElement.clientWidth, title: document.title, text: document.body.innerText.length, w: innerWidth, h: innerHeight })").catch(e => String(e));
  }
  console.log("AER_SHOT", JSON.stringify({ activeId, pageBounds, views: [...views.keys()], history: activeId && historyOf(activeId), page }));
  app.quit();
}

// A link opened from another app arrives here as a second launch; it becomes a tab in the window already open.
const linkIn = (argv: string[]) => {
  // A web address, or an HTML file opened with Aer.
  const arg = argv.slice(1).find(a => /^https?:\/\//i.test(a) || /\.html?$/i.test(a));
  return arg && !/^https?:/i.test(arg) ? "file:///" + path.resolve(arg).split("\\").join("/") : arg;
};
if (!SHOT_MODE && !app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", (_e, argv) => {
  if (!win || win.isDestroyed()) return;
  const url = linkIn(argv);
  if (url && littleLinks) return void openLittle(url);
  if (win.isMinimized()) win.restore();
  win.focus();
  if (url) send("tab:opened", { url, parentId: "", background: false });
});

// Protected video (Netflix, Spotify and the like) needs Widevine. The build of
// Electron Aer runs on carries it as a component that is fetched on first
// launch; on a build without it, this is simply skipped.
type Components = { whenReady(): Promise<unknown>; status(): unknown };
const components = (require("electron") as { components?: Components }).components;

app.whenReady().then(async () => {
  await Promise.race([components?.whenReady().catch(error => console.log("Widevine did not load:", error)), new Promise(done => setTimeout(done, 20000))]);
  registerBridge();
  buildMenu();
  sessionFor("");
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 720,
    minHeight: 480,
    ...FRAMELESS,
    show: false,
    backgroundColor: "#D3E0E6",
    title: "Aer",
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true },
  });
  win.loadFile(path.join(__dirname, "shell", "index.html"));
  win.once("ready-to-show", () => win.show());
  win.on("focus", () => win.flashFrame(false));
  for (const event of ["move", "resize", "minimize", "restore", "show", "hide", "maximize", "unmaximize"] as const) win.on(event as "move", () => placeAttached());
  // A program that closes its own window takes its tab with it.
  setInterval(() => {
    for (const id of attached.goneTabs()) {
      attached.release(id);
      send("tab:remove", id);
    }
  }, 1500);
  // Leaving Aer gives every attached window back as it was.
  app.on("before-quit", () => attached.attachedTabs().forEach(id => attached.release(id)));
  win.on("close", () => attached.attachedTabs().forEach(id => attached.release(id)));
  const firstLink = SHOT_MODE ? undefined : linkIn(process.argv);
  if (firstLink) win.webContents.once("did-finish-load", () => setTimeout(() => send("tab:opened", { url: firstLink, parentId: "", background: false }), 800));
  watchLogins();
  watchTerminals();
  watchAgent();
  startAgentServer();
  await startExtensions();
  startBlocker().catch(error => console.log("The ad blocker did not start:", error));
  for (const event of ["focus", "show", "restore"] as const) win.on(event as "focus", () => wakeTint());
  win.on("maximize", () => send("window:state", { maximised: true }));
  win.on("unmaximize", () => send("window:state", { maximised: false }));
  if (!SHOT_MODE) watchForUpdate(stamp => send("update:ready", { stamp, restart: true }));
  if (SHOT_MODE) {
    win.webContents.on("console-message", (_e, _level, message) => console.log("AER_SHOT_CONSOLE", message));
    takeShots();
  }
});

app.on("window-all-closed", () => app.quit());
