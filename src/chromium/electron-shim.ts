// Stands in for Electron's renderer modules when the shell runs inside the
// Chromium build. The same preload.ts is compiled against this, so the shell's
// bridge is one definition for both engines. Calls about the browser itself
// travel through the page's chrome.send to the C++ engine; calls for the parts
// of Aer that live in the host program go through the binding it installs.
// Either side answers through window.aerBridge.
declare const chrome: { send: (name: string, args: unknown[]) => void };

type Listener = (event: unknown, payload: any) => void;
const waiting = new Map<number, { channel: string; done: (value: any) => void }>();
const LISTS = new Set(["agents:list", "logins:list", "logins:remove", "extensions:list", "extensions:remove", "windows:list", "history:search", "history:recent"]);
const HOSTED = /^(agent:|term:|task:|arc:|boost:|update:|site:|hole:|begun:|agents:list$|folder:pick$|mcp:connect$|favicon:(fetch|large)$|user:name$|photo:get$)/;
// Where the last right-click on a page was, for hiding the element there.
let menuAt = { id: "", x: 0, y: 0 };
const listeners = new Map<string, Set<Listener>>();
let next = 1;

// The browser's own id for each tab, which is what the host knows tabs by.
const targetOf = new Map<string, string>();
const tabOf = new Map<string, string>();
const agentTargets = new Set<string>();
// The tabs that have a video out of their page, which the host is told of.
const floating = new Set<string>();
// The tab in front and the one beside it, as the shell last said. The host is
// told which pages those are, as soon as the browser has named them.
const inSight: Record<string, string | null> = { "host:active": null, "host:beside": null };
const nowInSight = (channel: string, id: string | null) => {
  inSight[channel] = id;
  if (!id || targetOf.has(id)) tellHost(channel, targetOf.get(id ?? "") ?? null);
};
// The host may take a moment to be there. What it was told before then is kept
// for it, the last word on each matter.
const unheard = new Map<string, unknown>();
const tellHost = (channel: string, payload: unknown) => {
  const host = (window as any).aerHost as ((message: string) => void) | undefined;
  if (host) host(JSON.stringify({ id: 0, channel, payload }));
  else unheard.set(channel, payload);
};
// What sites said of tabs the browser has not yet named to the shell.
const unnamed = new Map<string, any>();
// The tabs the computer's own web engine draws, and how each stands: where it is, and whether its page has
// come. The host cannot reach such a page as it reaches Chromium's. It reads it through the shell, and is told
// here which tabs those are.
const drawn = new Map<string, string>();
const tellDrawn = (id: string, stands: string | null) => {
  const target = targetOf.get(id);
  if (target) tellHost("host:drawn", { target, id, url: stands === null ? null : stands.split("\n")[0], there: stands !== null && stands.endsWith("\nthere") });
};
// The program for those pages has two parts: what the shell carries, which says what plays, and the sites'
// own readers, which the host has. The browser is given both as one, whenever either is new.
let carried: string | null = null;
let fromHost = "";
const giveProgram = () => carried !== null && chrome.send("aer", [0, "protected:program", JSON.stringify(carried + "\n;" + fromHost)]);

// What happens before the shell has its tabs waits until it does, in its order. A
// tab a page opened then would be lost, and a shortcut would find nothing to act on.
let early: [string, any][] | null = [];
const deliver = (channel: string, payload: any) => {
  if (early) return void early.push([channel, payload]);
  for (const listener of listeners.get(channel) ?? []) listener(null, payload);
};
function catchUp() {
  const kept = early ?? [];
  early = null;
  for (const [channel, payload] of kept) deliver(channel, payload);
}

(window as any).aerBridge = {
  reply(id: number, value: any) {
    const call = waiting.get(id);
    waiting.delete(id);
    // What an engine does not answer yet comes back empty; calls that give a
    // list give an empty one.
    call?.done(value === null && LISTS.has(call.channel) ? [] : value);
  },
  /** The host is there, and is told what it missed. */
  hosted() {
    unheard.delete("host:drawn");
    for (const [channel, payload] of unheard) tellHost(channel, payload);
    unheard.clear();
    for (const [id, stands] of drawn) tellDrawn(id, stands);
  },
  // For the host, when a newer build is to take this one's place: whether the
  // browser is up to it, and what the shell has that is kept nowhere else.
  can: () => ipcRenderer.invoke("engine:can"),
  leave() {
    let left: unknown = null;
    if (!early) deliver("shell:leave", (what: unknown) => (left = what));
    return left;
  },
  // For the host: which of the shell's tabs a browser tab is.
  tabOf: (target: string) => tabOf.get(target) ?? null,
  emit(channel: string, payload: any) {
    if ((channel === "tab:update" || channel === "tab:adopted") && payload?.target) {
      const other = targetOf.get(payload.id) !== payload.target;
      targetOf.set(payload.id, payload.target);
      if (other) for (const [where, id] of Object.entries(inSight)) if (id === payload.id) tellHost(where, payload.target);
      tabOf.set(payload.target, payload.id);
      if (channel === "tab:adopted" && agentTargets.has(payload.target)) payload = { ...payload, agent: true };
      const said = unnamed.get(payload.target);
      if (said) queueMicrotask(() => deliver("site:update", { id: tabOf.get(said.target), report: said.report }));
      unnamed.delete(payload.target);
    }
    if (channel === "tab:update" && payload) {
      // Told again when its page has come, and not only when it goes elsewhere: until then there is nothing to read.
      const stands = payload.url + "\n" + (payload.loading ? "coming" : "there");
      if (payload.protected && payload.url && drawn.get(payload.id) !== stands) {
        drawn.set(payload.id, stands);
        tellDrawn(payload.id, stands);
      } else if (payload.protected === false && drawn.delete(payload.id)) tellDrawn(payload.id, null);
    }
    if (channel === "tab:remove") drawn.delete(payload);
    if (channel === "site:program") {
      fromHost = String(payload ?? "");
      return void giveProgram();
    }
    if (channel === "site:refused") {
      // Told by the host, by target; the shell knows the tab by its own id.
      const id = tabOf.get(payload?.target);
      if (!id) return;
      payload = { id, url: payload.url };
    }
    if (channel === "media:update") {
      const target = targetOf.get(payload.id);
      if (!payload.media?.floating) floating.delete(payload.id);
      else if (target && !floating.has(payload.id)) {
        floating.add(payload.id);
        tellHost("host:floating", target);
      }
    }
    if (channel === "site:update" || channel === "card:picture") {
      const { target, ...rest } = payload;
      const id = tabOf.get(target);
      if (!id) return void (channel === "site:update" && (payload.report ? unnamed.set(target, payload) : unnamed.delete(target)));
      payload = { id, ...rest };
    }
    if (channel === "page:menu") menuAt = { id: payload.id, x: payload.x, y: payload.y };
    if (channel === "tab:agent") {
      // Told by the host, by target; the shell knows the tab by its own id.
      agentTargets.add(payload);
      if (!tabOf.has(payload)) return;
      payload = tabOf.get(payload);
    }
    deliver(channel, payload);
  },
};

const post = (id: number, channel: string, payload: unknown) => {
  // The first thing a shell says once it has its tabs.
  if (channel === "site:settings" && early) queueMicrotask(catchUp);
  // Hiding an element is a boost, and boosts are the host's.
  if (channel === "tab:command" && (payload as { command: string }).command === "zap") {
    channel = "boost:zap";
    payload = { target: targetOf.get(menuAt.id) ?? null, x: menuAt.x, y: menuAt.y };
  }
  if (HOSTED.test(channel)) {
    const host = (window as any).aerHost as ((message: string) => void) | undefined;
    if (channel === "site:act") payload = { ...(payload as object), target: targetOf.get((payload as { id: string }).id) ?? "" };
    if (channel === "site:look") payload = (payload && targetOf.get(payload as string)) ?? null;
    // A favourite's page is known to the shell by its tab and to the host by the browser's name for it.
    if (channel === "favicon:large" && payload && typeof payload === "object") payload = { ...(payload as object), target: targetOf.get((payload as { target: string }).target) ?? "" };
    if (!host) return void (id ? queueMicrotask(() => (window as any).aerBridge.reply(id, null)) : unheard.set(channel, payload === undefined ? null : payload));
    if (channel === "agent:send") payload = { ...(payload as object), target: targetOf.get((payload as { tab: string }).tab) ?? null };
    return host(JSON.stringify({ id, channel, payload: payload === undefined ? null : payload }));
  }
  // The host keeps a few things about the pages too: which one is in front,
  // which is beside it, and what the settings say.
  if (channel === "tab:activate") nowInSight("host:active", (payload as string | null) ?? null);
  if (channel === "page:companion") nowInSight("host:beside", (payload as { id?: string } | null)?.id ?? null);
  if (channel === "settings:set") tellHost("host:settings", payload);
  if (channel === "protected:program") {
    carried = String(payload ?? "");
    return void giveProgram();
  }
  if (channel === "history:clear") tellHost("host:forget", null);
  chrome.send("aer", [id, channel, JSON.stringify(payload === undefined ? null : payload)]);
};

export const ipcRenderer = {
  invoke(channel: string, payload?: unknown) {
    return new Promise<any>(resolve => {
      const id = next++;
      waiting.set(id, { channel, done: resolve });
      post(id, channel, payload);
    });
  },
  send(channel: string, payload?: unknown) {
    post(0, channel, payload);
  },
  on(channel: string, listener: Listener) {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel)!.add(listener);
  },
  removeListener(channel: string, listener: Listener) {
    listeners.get(channel)?.delete(listener);
  },
};

export const contextBridge = {
  exposeInMainWorld(name: string, api: unknown) {
    (window as any)[name] = api;
  },
};

// The extension buttons are Chromium's own in this build.
export const injectBrowserAction = () => {};
