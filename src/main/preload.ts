import { contextBridge, ipcRenderer } from "electron";
import { injectBrowserAction } from "electron-chrome-extensions/browser-action";

// The row of extension buttons in the top bar is an element this provides.
injectBrowserAction();

// The whole surface the shell may use. Everything the shell knows about the
// engine goes through here.
const on = (channel: string) => (handler: (payload: any) => void) => {
  const listener = (_e: unknown, payload: any) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

// The small window for links from other apps has three things to say for itself.
contextBridge.exposeInMainWorld("aerLittle", {
  keep: () => ipcRenderer.send("little:keep"),
  close: () => ipcRenderer.send("little:close"),
  onUpdate: on("little:update"),
});

contextBridge.exposeInMainWorld("aer", {
  // The Chromium build's shell is an ordinary page, which has only this to go by.
  platform: typeof process !== "undefined" ? process.platform : navigator.platform.startsWith("Mac") ? "darwin" : "win32",
  // `protect` says which engine draws it, where there are two: yes or no; left out, the tab's site decides.
  loadTab: (id: string, url: string | null, link = false, protect?: boolean) => ipcRenderer.invoke("tab:load", protect === undefined ? { id, url, link } : { id, url, link, protected: protect }),
  activateTab: (id: string | null) => ipcRenderer.invoke("tab:activate", id),
  closeTab: (id: string, keepHistory = false) => ipcRenderer.invoke("tab:close", { id, keepHistory }),
  freezePage: () => ipcRenderer.invoke("page:freeze"),
  freezeBeside: () => ipcRenderer.invoke("page:freeze-beside"),
  thawPage: () => ipcRenderer.invoke("page:thaw"),
  hidePage: () => ipcRenderer.invoke("page:hide"),
  popupMenu: (items: { id?: string; label?: string; separator?: boolean }[]) => ipcRenderer.invoke("menu:popup", items),
  copyText: (text: string) => ipcRenderer.send("clipboard:write", text),
  navigate: (id: string, input: string) => ipcRenderer.invoke("tab:navigate", { id, input }),
  command: (id: string, command: string) => ipcRenderer.invoke("tab:command", { id, command }),
  history: (id: string) => ipcRenderer.invoke("tab:history", id),
  goToIndex: (id: string, index: number) => ipcRenderer.invoke("tab:go-to-index", { id, index }),
  setPageBounds: (bounds: { x: number; y: number; width: number; height: number }) => ipcRenderer.send("page:bounds", bounds),
  windowControl: (action: "minimise" | "maximise" | "fullscreen" | "close" | "flash") => ipcRenderer.send("window:control", action),
  loadSession: () => ipcRenderer.invoke("session:load"),
  saveSession: (data: unknown) => ipcRenderer.send("session:save", data),
  onTabUpdate: on("tab:update"),
  onTabOpened: on("tab:opened"),
  onShortcut: on("shortcut"),
  onShotHover: on("shot:hover"),
  setSidebarMode: (mode: "shown" | "compact" | "peek") => ipcRenderer.send("sidebar:mode", mode),
  frameWindow: (frame: { radius: number; buttons: boolean }) => ipcRenderer.invoke("window:frame", frame),
  pointer: () => ipcRenderer.invoke("window:pointer"),
  floatNote: (note: { picture: string; x: number; y: number; width: number; height: number } | null) => ipcRenderer.send("note:float", note),
  setTheme: (theme: "light" | "dark" | "black" | "auto") => ipcRenderer.send("theme:set", theme),
  onEdgeTouched: on("edge:touched"),
  onPageEntered: on("page:entered"),
  onPageMenu: on("page:menu"),
  find: (id: string, text: string, forward: boolean, fresh: boolean) => ipcRenderer.send("find", { id, text, forward, fresh }),
  stopFind: (id: string) => ipcRenderer.send("find:stop", id),
  onFindResult: on("find:result"),
  onPermissionAsk: on("permission:ask"),
  answerPermission: (ask: string, ok: boolean) => ipcRenderer.send("permission:answer", { ask, ok }),
  onDownload: on("download:update"),
  downloadAct: (id: string, file: string, action: "open" | "show" | "cancel") => ipcRenderer.send("download:act", { id, file, action }),
  searchHistory: (query: string) => ipcRenderer.invoke("history:search", query),
  onNote: on("note"),
  connectClaude: () => ipcRenderer.invoke("mcp:connect"),
  onCramped: on("attached:cramped"),
  listWindows: () => ipcRenderer.invoke("windows:list"),
  attachWindow: (hwnd: string) => ipcRenderer.invoke("windows:attach", hwnd),
  createTask: (repo: string, name: string) => ipcRenderer.invoke("task:create", { repo, name }),
  removeTask: (repo: string, dir: string) => ipcRenderer.invoke("task:remove", { repo, dir }),
  setTerminal: (id: string, options: { cwd?: string; run?: string; base?: string }) => ipcRenderer.send("term:options", { id, options }),
  listAgents: () => ipcRenderer.invoke("agents:list"),
  pickFolder: () => ipcRenderer.invoke("folder:pick"),
  onTabWorking: on("tab:working"),
  onTabAttention: on("tab:attention"),
  fetchFavicon: (url: string) => ipcRenderer.invoke("favicon:fetch", url),
  fetchLargeMark: (url: string, target?: string) => ipcRenderer.invoke("favicon:large", target ? { url, target } : url),
  onLoginOffer: on("login:offer"),
  answerLogin: (offer: string, ok: boolean) => ipcRenderer.send("login:answer", { offer, ok }),
  listLogins: () => ipcRenderer.invoke("logins:list"),
  removeLogin: (id: string) => ipcRenderer.invoke("logins:remove", id),
  getBoost: (host: string) => ipcRenderer.invoke("boost:get", host),
  setBoost: (host: string, css: string) => ipcRenderer.send("boost:set", { host, css }),
  listExtensions: () => ipcRenderer.invoke("extensions:list"),
  removeExtension: (id: string) => ipcRenderer.invoke("extensions:remove", id),
  onTabAdopted: on("tab:adopted"),
  onTabSelect: on("tab:select"),
  onTabRemove: on("tab:remove"),
  setProfile: (id: string, partition: string) => ipcRenderer.send("tab:profile", { id, partition }),
  recentHistory: () => ipcRenderer.invoke("history:recent"),
  // For the page a new tab opens on: the sites gone to most, and the name the computer knows its person by.
  topSites: () => ipcRenderer.invoke("history:top"),
  userName: () => ipcRenderer.invoke("user:name"),
  // The photograph that lies behind it: the day's, or another. "have" is the one the shell shows already.
  photo: (have?: string, another?: boolean) => ipcRenderer.invoke("photo:get", { have, another }),
  // What was begun and left before its end, which that page offers to go on with: all of it, one more
  // or one less (all, with no address), and a page that is to put one back where it was left.
  begun: () => ipcRenderer.invoke("begun:list"),
  keepBegun: (one: Record<string, unknown>) => ipcRenderer.send("begun:keep", one),
  dropBegun: (url: string | null) => ipcRenderer.send("begun:drop", url),
  goOn: (url: string, at: number, length: number) => ipcRenderer.invoke("begun:go-on", { url, at, length }),
  clearHistory: () => ipcRenderer.send("history:clear"),
  arcAvailable: () => ipcRenderer.invoke("arc:available"),
  readArc: () => ipcRenderer.invoke("arc:read"),
  setGlance: (glance: { id: string; bounds: { x: number; y: number; width: number; height: number } } | null) => ipcRenderer.send("page:glance", glance),
  onGlance: on("glance:open"),
  setPinned: (ids: string[]) => ipcRenderer.send("tabs:pinned", ids),
  setSettings: (settings: { search: string; pip: boolean; glance: boolean; block: boolean; little: boolean; side: "left" | "right"; protected?: string[] }) => ipcRenderer.send("settings:set", settings),
  setCompanion: (companion: { id: string; bounds: { x: number; y: number; width: number; height: number } } | null) => ipcRenderer.send("page:companion", companion),
  onSplitFocus: on("split:focus"),
  agentState: () => ipcRenderer.invoke("agent:state"),
  setAgentKey: (key: string) => ipcRenderer.invoke("agent:key", key),
  setAgentEngine: (engine: string) => ipcRenderer.invoke("agent:engine", engine),
  agentSend: (request: { task: string; prompt: string; effort: string; confirm: boolean; tab: string | null }) => ipcRenderer.send("agent:send", request),
  agentAnswer: (ask: string, answer: string) => ipcRenderer.send("agent:answer", { ask, answer }),
  agentStop: (task: string) => ipcRenderer.send("agent:stop", task),
  agentForget: (task: string) => ipcRenderer.send("agent:forget", task),
  agentMemory: () => ipcRenderer.send("agent:memory"),
  onAgentEvent: on("agent:event"),
  onTabAgent: on("tab:agent"),
  // In the Chromium build the extension buttons are the shell's to draw.
  ownActions: typeof (globalThis as any).aerBridge === "object",
  onActions: on("actions:update"),
  askActions: () => ipcRenderer.send("actions:list"),
  runAction: (id: string, bounds: { x: number; y: number; width: number; height: number }) => ipcRenderer.send("actions:run", { id, bounds }),
  // What each tab is playing, or the call it is in. Only the Chromium build
  // tells, and only copies of it new enough to; elsewhere nothing ever comes.
  onMedia: on("media:update"),
  askMedia: () => ipcRenderer.send("media:list"),
  mediaAct: (id: string, action: string, seconds?: number) => ipcRenderer.send("media:act", { id, action, seconds }),
  // Where each site's floating video, or small page of its own, was last put.
  // The browser forgets it between runs, so it is told at the start.
  setFloating: (places: Record<string, unknown>[]) => ipcRenderer.send("floating:set", places),
  onFloating: on("floating:place"),
  // What a page lies on, which shows where a video has been lifted out of it, and whether it has a corner to be lifted by.
  setPaper: (paper: { ground: string; dark: boolean; corner: boolean }) => ipcRenderer.send("hole:paper", paper),
  // What each site's own frontend has to say, and what can be pressed there.
  // Told by the host program, which only the Chromium build has.
  onSite: on("site:update"),
  askSites: () => ipcRenderer.send("site:list"),
  siteAct: (id: string, act: string, value = "") => ipcRenderer.invoke("site:act", { id, act, value }),
  setSites: (settings: { cards: boolean; quietSites: string[]; pulls: boolean; calendars: string[] }) => ipcRenderer.send("site:settings", settings),
  refreshList: (name: "pulls" | "mail" | "calendar") => ipcRenderer.send("site:refresh", name),
  onPulls: on("list:pulls"),
  onMail: on("list:mail"),
  onCalendar: on("list:calendar"),
  // What Aer looks at again by itself, and the cards an agent has written or offers.
  onWatching: on("list:watching"),
  watchSeen: (url: string, stop = false) => ipcRenderer.send("site:watched", { url, stop }),
  onCards: on("list:cards"),
  answerCard: (id: string, keep: boolean) => ipcRenderer.send("site:answer", { id, keep }),
  dropCard: (site: string) => ipcRenderer.send("site:drop", site),
  // A moving picture of a tab out of sight, for as long as it is asked for.
  lookAt: (id: string | null) => ipcRenderer.send("site:look", id),
  onCardPicture: on("card:picture"),
  onUpdateReady: on("update:ready"),
  takeUpdate: () => ipcRenderer.send("update:take"),
  // Where a newer build's shell takes this one's place without a restart: what the one leaves for the other.
  onLeave: on("shell:leave"),
  leftBehind: () => ipcRenderer.invoke("update:left"),
  keyboard: (shells: boolean) => ipcRenderer.send("keyboard", shells),
  // What this engine can do that not every engine can, by name. "protected": a tab's page can be drawn by the
  // computer's own web engine, which plays video under protection that Chromium has no part in.
  can: () => ipcRenderer.invoke("engine:can").then((can: unknown) => (Array.isArray(can) ? can : []), () => []),
  // Which engine draws a tab's page, by the person's own word; and a small program run in a page the computer's draws.
  protectTab: (id: string, on: boolean, url?: string) => ipcRenderer.invoke("tab:protect", { id, on, url }),
  // `telling` has it answer { value } or { error }, for whoever needs to know why nothing came of it.
  runProtected: (id: string, script: string, apart = false, telling = false) => ipcRenderer.invoke("protected:run", { id, script, apart, telling }),
  // What something other than a person does in such a page, as an agent in a tab of its own: that it is at work
  // there, a press, a key, typed text, another address, a picture of the page. It answers whether that could be done.
  driveProtected: (id: string, what: Record<string, unknown>) => ipcRenderer.invoke("protected:drive", { ...what, id }),
  // The program that goes into every page that engine draws, to say what plays there and work it.
  setProtectedProgram: (script: string) => ipcRenderer.send("protected:program", script),
  // A page was refused the protected playback it asked for, the person having just pressed something there.
  onRefused: on("site:refused"),
});
