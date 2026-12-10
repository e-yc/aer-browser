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
const HOSTED = /^(agent:|term:|task:|arc:|boost:|agents:list$|folder:pick$|mcp:connect$|favicon:fetch$)/;
// Where the last right-click on a page was, for hiding the element there.
let menuAt = { id: "", x: 0, y: 0 };
const listeners = new Map<string, Set<Listener>>();
let next = 1;

// The browser's own id for each tab, which is what the host knows tabs by.
const targetOf = new Map<string, string>();
const tabOf = new Map<string, string>();
const agentTargets = new Set<string>();

const deliver = (channel: string, payload: any) => {
  for (const listener of listeners.get(channel) ?? []) listener(null, payload);
};

(window as any).aerBridge = {
  reply(id: number, value: any) {
    const call = waiting.get(id);
    waiting.delete(id);
    // What an engine does not answer yet comes back empty; calls that give a
    // list give an empty one.
    call?.done(value === null && LISTS.has(call.channel) ? [] : value);
  },
  // For the host: which of the shell's tabs a browser tab is.
  tabOf: (target: string) => tabOf.get(target) ?? null,
  emit(channel: string, payload: any) {
    if ((channel === "tab:update" || channel === "tab:adopted") && payload?.target) {
      targetOf.set(payload.id, payload.target);
      tabOf.set(payload.target, payload.id);
      if (channel === "tab:adopted" && agentTargets.has(payload.target)) payload = { ...payload, agent: true };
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
  // Hiding an element is a boost, and boosts are the host's.
  if (channel === "tab:command" && (payload as { command: string }).command === "zap") {
    channel = "boost:zap";
    payload = { target: targetOf.get(menuAt.id) ?? null, x: menuAt.x, y: menuAt.y };
  }
  if (HOSTED.test(channel)) {
    const host = (window as any).aerHost as ((message: string) => void) | undefined;
    if (!host) return void (id && queueMicrotask(() => (window as any).aerBridge.reply(id, null)));
    if (channel === "agent:send") payload = { ...(payload as object), target: targetOf.get((payload as { tab: string }).tab) ?? null };
    return host(JSON.stringify({ id, channel, payload: payload === undefined ? null : payload }));
  }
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
