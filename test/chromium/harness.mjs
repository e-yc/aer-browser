// What the Chromium tests stand on: a local site to browse, a way to start
// and stop the Chromium build of Aer with a throwaway profile, and a small
// client for its debugging port. Nothing here touches the internet or the
// profile of a copy the user is running.
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const CHROME = process.env.AER_CHROME ?? "F:\\aer-chromium\\chromium\\src\\out\\Aer\\chrome.exe";
export const SHELL = resolve(process.env.AER_SHELL ?? "dist/chromium");
const PORT = Number(process.env.AER_TEST_PORT ?? 9455);

export const sleep = ms => new Promise(r => setTimeout(r, ms));

// Asks again until the answer is truthy; the failure names what was awaited.
export async function until(what, ask, ms = 10000) {
  const end = Date.now() + ms;
  let last;
  for (;;) {
    try {
      last = await ask();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}` + (last instanceof Error ? `: ${last.message}` : ""));
    await sleep(150);
  }
}

// A one-pixel red PNG, so a page has a real icon for the sidebar to show.
const ICON = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

const page = (title, body) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><link rel="icon" href="/icon.png"></head><body>${body}</body></html>`;

const PAGES = {
  "/one": page("Aer test one", `<h1>One</h1><a id="next" href="/two">to two</a><p>needle and needle and one more needle</p>`),
  "/two": page("Aer test two", `<h1>Two</h1><p>second page</p>`),
  "/three": page("Aer test three", `<h1>Three</h1>`),
  "/remote-image": page("Aer test image", `<h1>Image</h1>`),
  "/ask": page("Aer test ask", `<h1>Ask</h1><script>navigator.geolocation.getCurrentPosition(() => (document.title = "asked: allowed"), error => (document.title = "asked: " + (error.code === 1 ? "denied" : "allowed")));</script>`),
  "/notify": page("Aer test notify", `<h1>Notify</h1><script>Notification.requestPermission().then(answer => (document.title = "notify: " + answer));</script>`),
  "/tall": page("Aer test tall", `<h1>Tall</h1><div style="height: 5000px"></div>`),
  "/login": page("Aer test login", `<h1>Login</h1><form action="/two" method="post"><input id="u" name="username" autocomplete="username"><input id="p" name="password" type="password" autocomplete="current-password"><button id="go">Sign in</button></form>`),
  "/opener": page("Aer test opener", `<h1>Opener</h1><a id="blank" href="/three" target="_blank">new tab</a>`),
};

export async function startSite() {
  const server = createServer((req, res) => {
    const path = req.url.split("?")[0];
    if (path === "/icon.png") return res.writeHead(200, { "content-type": "image/png" }).end(ICON);
    if (path === "/file.bin") return res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="aer-test-file.bin"' }).end(Buffer.alloc(2048, 7));
    // A page whose link leads to another site: the same server under its other name.
    if (path === "/pinned") return res.writeHead(200, { "content-type": "text/html" }).end(page("Aer test pinned", `<h1>Pinned</h1><a id="out" href="http://localhost:${server.address().port}/three">elsewhere</a>`));
    if (PAGES[path]) return res.writeHead(200, { "content-type": "text/html" }).end(PAGES[path]);
    res.writeHead(404).end("not found");
  });
  await new Promise(r => server.listen(0, r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, close: () => new Promise(r => server.close(r)) };
}

// One connection to one target of the debugging port.
export class Target {
  constructor(info, socket) {
    this.info = info;
    this.socket = socket;
    this.next = 1;
    this.waiting = new Map();
    socket.onmessage = message => {
      const data = JSON.parse(message.data);
      const done = this.waiting.get(data.id);
      if (!done) return;
      this.waiting.delete(data.id);
      done(data);
    };
    socket.onclose = () => {
      for (const done of this.waiting.values()) done({ error: { message: "target closed" } });
      this.waiting.clear();
    };
  }
  static async open(info) {
    const socket = new WebSocket(info.webSocketDebuggerUrl);
    await new Promise((ok, fail) => {
      socket.onopen = ok;
      socket.onerror = () => fail(new Error("could not connect to " + info.url));
    });
    return new Target(info, socket);
  }
  send(method, params = {}) {
    return new Promise((ok, fail) => {
      if (this.socket.readyState !== WebSocket.OPEN) return fail(new Error(`${method}: target closed`));
      const id = this.next++;
      setTimeout(() => this.waiting.delete(id) && fail(new Error(`${method}: no answer`)), 20000);
      this.waiting.set(id, data => (data.error ? fail(new Error(`${method}: ${data.error.message}`)) : ok(data.result)));
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  // Runs an expression in the page and gives back its value.
  async eval(expression) {
    const result = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error("page threw: " + (result.exceptionDetails.exception?.description ?? result.exceptionDetails.text));
    return result.result.value;
  }
  async click(x, y, button = "left") {
    for (const type of ["mousePressed", "mouseReleased"]) await this.send("Input.dispatchMouseEvent", { type, x, y, button, buttons: type === "mousePressed" ? (button === "right" ? 2 : 1) : 0, clickCount: 1 });
  }
  async key(key, code, vk, modifiers = 0) {
    for (const type of ["rawKeyDown", "keyUp"]) await this.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk, modifiers });
  }
  async type(text) {
    await this.send("Input.insertText", { text });
  }
  close() {
    this.socket.close();
  }
}

export class Aer {
  constructor() {
    if (!existsSync(CHROME)) throw new Error(`no Chromium build of Aer at ${CHROME} (set AER_CHROME)`);
    if (!existsSync(join(SHELL, "bridge.js"))) throw new Error(`no shell at ${SHELL}; run "node build.mjs" first`);
    this.profile = mkdtempSync(join(tmpdir(), "aer-test-"));
    this.log = join(this.profile, "chrome.log");
    this.open = new Map();
    this.pids = [];
  }

  // `extras` are further switches for the browser, such as extensions to load.
  async start(urls = [], extras = []) {
    const out = createWriteStream(this.log, { flags: "a" });
    this.child = spawn(
      CHROME,
      [
        `--user-data-dir=${this.profile}`,
        `--aer-shell=${SHELL}`,
        `--remote-debugging-port=${PORT}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--enable-logging=stderr",
        "--window-size=1200,800",
        "--window-position=60,60",
        // A window behind others would stop drawing, and the tests read what is drawn.
        "--disable-features=CalculateNativeWinOcclusion,DisableLoadExtensionCommandLineSwitch",
        ...extras,
        ...urls,
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    this.child.stderr.pipe(out);
    this.pids.push(this.child.pid);
    this.exited = new Promise(r => this.child.once("exit", r));
    this.shell = await until("the shell's page", () => this.target(t => t.url.startsWith("chrome://aer/")), 30000);
    await until("the shell to draw", () => this.shell.eval(`!!document.querySelector(".page") && typeof aer === "object"`), 15000);
    await this.listen();
  }

  // Keeps what the engine tells the shell, so a test can read it afterwards.
  // Asked again whenever the shell's page has been loaded afresh.
  async listen() {
    await this.shell.eval(`(() => {
      window.__t = { updates: {}, finds: [], downloads: {}, asks: [], menus: [], focused: [], glances: [] };
      aer.onGlance(g => __t.glances.push(g));
      aer.onPageMenu(m => __t.menus.push(m));
      aer.onSplitFocus(id => __t.focused.push(id));
      aer.onTabUpdate(u => (__t.updates[u.id] = u));
      aer.onFindResult(r => __t.finds.push(r));
      aer.onDownload(d => (__t.downloads[d.id] = d));
      aer.onPermissionAsk(a => __t.asks.push(a));
    })()`);
  }

  alive() {
    return this.child && this.child.exitCode === null;
  }

  async targets() {
    return (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  }

  // The first target the test accepts, connected. Connections are kept.
  async target(accept) {
    const info = (await this.targets()).find(t => t.type === "page" && accept(t));
    if (!info) return null;
    if (!this.open.has(info.id)) this.open.set(info.id, await Target.open(info));
    return this.open.get(info.id);
  }

  page(path) {
    return until(`a page at ${path}`, () => this.target(t => t.url.includes(path)));
  }

  // Opens an address the way a person does: the command bar, typed, Enter.
  async visit(address) {
    await this.shell.eval(`aerBridge.emit("shortcut", "new-tab")`);
    await until("the command bar", () => this.shell.eval(`document.activeElement?.closest?.(".bar") != null`));
    await this.shell.type(address);
    await this.shell.key("Enter", "Enter", 13);
  }

  tabs() {
    return this.shell.eval(`[...document.querySelectorAll(".tab[data-id]")].map(t => ({ id: t.dataset.id, text: t.innerText.trim(), current: t.classList.contains("current"), icon: t.querySelector("img")?.src ?? "" }))`);
  }

  async tabNamed(text) {
    return until(`a tab named ${text}`, async () => (await this.tabs()).find(t => t.text.includes(text)));
  }

  // A real press on a tab's row in the sidebar.
  async pressTab(id) {
    const at = await this.shell.eval(`(() => { const r = document.querySelector('.tab[data-id="${id}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await this.shell.click(at.x, at.y);
  }

  logText() {
    try {
      return readFileSync(this.log, "utf8");
    } catch {
      return "";
    }
  }

  // The reason the browser itself gave up, if it did.
  fatal() {
    // Only the browser's own process counts; a page's process may be killed on purpose.
    const line = this.logText().split("\n").find(l => l.includes(":FATAL:") && this.pids.some(pid => l.startsWith(`[${pid}:`)));
    return line ? line.trim().slice(0, 300) : null;
  }

  // What Windows is told a point of the window is: 1 the page or a control,
  // 2 a handle to move the window by, 10 to 17 an edge or corner to resize by.
  hitTest(points) {
    const script = `
Add-Type @"
using System; using System.Runtime.InteropServices;
public class AerHit { [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
public struct RECT { public int L, T, R, B; } }
"@
[AerHit]::SetProcessDPIAware() | Out-Null
$h = (Get-Process -Id ${this.child.pid}).MainWindowHandle
$r = New-Object AerHit+RECT; [AerHit]::GetWindowRect($h, [ref]$r) | Out-Null
$out = @()
foreach ($p in "${points.map(p => p.join(",")).join(" ")}".Split(" ")) { $x,$y = $p -split ","
  $sx = if ([int]$x -lt 0) { $r.R + [int]$x } else { $r.L + [int]$x }; $sy = if ([int]$y -lt 0) { $r.B + [int]$y } else { $r.T + [int]$y }
  $l = [IntPtr]((($sy -band 0xFFFF) -shl 16) -bor ($sx -band 0xFFFF)); $out += [int][AerHit]::SendMessage($h, 0x84, [IntPtr]::Zero, $l) }
$out -join ","`;
    return execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim().split(",").map(Number);
  }

  // Presses a key with Ctrl held, as the keyboard would, but only if the test
  // window could be brought to the front; otherwise the keys would land in
  // whatever the person at the machine is using. Gives back whether it pressed.
  pressWithCtrl(vk) {
    const script = `
Add-Type @"
using System; using System.Runtime.InteropServices;
public class AerKey { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra); }
"@
$h = (Get-Process -Id ${this.child.pid}).MainWindowHandle
[AerKey]::SetForegroundWindow($h) | Out-Null; Start-Sleep -Milliseconds 400
if ([AerKey]::GetForegroundWindow() -ne $h) { "no"; exit }
[AerKey]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero); [AerKey]::keybd_event(${vk}, 0, 0, [UIntPtr]::Zero)
[AerKey]::keybd_event(${vk}, 0, 2, [UIntPtr]::Zero); [AerKey]::keybd_event(0x11, 0, 2, [UIntPtr]::Zero); "yes"`;
    return execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim() === "yes";
  }

  // Closes the browser the polite way, so it saves what it would save.
  async quit() {
    if (!this.alive()) return;
    for (const target of this.open.values()) target.close();
    this.open.clear();
    try {
      const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
      const browser = await Target.open({ webSocketDebuggerUrl, url: "browser" });
      await browser.send("Browser.close").catch(() => {});
    } catch {}
    await Promise.race([this.exited, sleep(8000)]);
    if (this.alive()) this.child.kill();
    await Promise.race([this.exited, sleep(3000)]);
  }

  async dispose() {
    await this.quit();
    await sleep(500);
    try {
      rmSync(this.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch {}
  }
}
