import { contextBridge, ipcRenderer } from "electron";

// On Aer's own terminal page, and only there, the page can talk to a shell
// that the engine runs for it. The engine checks the page's address again
// before it listens.
if (window.top === window && location.protocol === "aer:" && location.hostname === "terminal") {
  contextBridge.exposeInMainWorld("aerTerm", {
    start: (cols: number, rows: number) => ipcRenderer.send("term:start", { cols, rows }),
    write: (data: string) => ipcRenderer.send("term:write", data),
    resize: (cols: number, rows: number) => ipcRenderer.send("term:resize", { cols, rows }),
    onData: (handler: (data: string) => void) => void ipcRenderer.on("term:data", (_e, data: string) => handler(data)),
    onExit: (handler: () => void) => void ipcRenderer.on("term:exit", () => handler()),
    bell: () => ipcRenderer.send("term:bell"),
  });
}

// The page that shows what changed in a folder asks the engine for it; which folder is the engine's to say.
if (window.top === window && location.protocol === "aer:" && location.hostname === "diff") {
  contextBridge.exposeInMainWorld("aerDiff", { get: () => ipcRenderer.invoke("diff:get") });
}

// Runs inside every page, apart from the page's own scripts. Its one job is
// sign-in forms: noticing a name and password as they are submitted, so Aer
// can offer to keep them, and filling them in on a later visit.
if (window.top === window) {
  const visible = (el: HTMLElement) => el.offsetParent !== null && el.offsetWidth > 0;
  const fields = (root: ParentNode, selector: string) => [...root.querySelectorAll<HTMLInputElement>(selector)].filter(visible);
  const NAME = 'input[type="email"], input[type="text"], input[type="tel"], input:not([type]), input[autocomplete="username"]';

  // The name that goes with a password: the last name-like field before it in the same form.
  const nameFor = (password: HTMLInputElement) => {
    const before = fields(password.form ?? document, NAME).filter(el => el.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING);
    return before[before.length - 1];
  };

  let last = "";
  const notice = () => {
    const password = fields(document, 'input[type="password"]').find(el => el.value);
    // A sign-in in two steps shows the name alone first; it is remembered for the step that follows.
    const names = password ? [] : fields(document, 'input[type="email"], input[autocomplete="username"]').filter(el => el.value);
    const seen = password ? { user: nameFor(password)?.value ?? "", password: password.value } : names.length === 1 ? { user: names[0].value, password: "" } : null;
    if (!seen || JSON.stringify(seen) === last) return;
    last = JSON.stringify(seen);
    ipcRenderer.send("login:seen", seen);
  };
  document.addEventListener("submit", notice, true);
  document.addEventListener("click", event => (event.target as Element | null)?.closest?.('button, input[type="submit"], [role="button"], a') && notice(), true);
  document.addEventListener("keydown", event => event.key === "Enter" && (event.target as Element | null)?.matches?.("input") && notice(), true);

  // Typing into a field the way a person would, so that the page's own scripts see it.
  const type = (el: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  ipcRenderer.on("login:fill", (_event, saved: { user: string; password: string }) => {
    const password = fields(document, 'input[type="password"]').find(el => !el.value);
    if (password) {
      const name = nameFor(password);
      if (name && !name.value) type(name, saved.user);
      type(password, saved.password);
    } else {
      const names = fields(document, 'input[type="email"], input[autocomplete="username"]').filter(el => !el.value);
      if (names.length === 1) type(names[0], saved.user);
    }
    last = JSON.stringify({ user: saved.user, password: saved.password });
  });

  // Ask for a saved sign-in when the page has somewhere to put it, now or later.
  let asked = 0;
  const ask = () => {
    if (Date.now() - asked < 1500) return;
    if (!fields(document, 'input[type="password"], input[autocomplete="username"]').some(el => !el.value)) return;
    asked = Date.now();
    ipcRenderer.send("login:ready");
  };
  window.addEventListener("DOMContentLoaded", () => {
    ask();
    let queued = false;
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      setTimeout(() => {
        queued = false;
        ask();
      }, 600);
    }).observe(document.documentElement, { childList: true, subtree: true });
  });
}
