// What the Chromium tests stand on: a local site to browse, a way to start
// and stop the Chromium build of Aer with a throwaway profile, and a small
// client for its debugging port. Nothing here touches the internet or the
// profile of a copy the user is running.
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { crc32, deflateSync } from "node:zlib";

/** A packaged Aer to test in place of the host and the shell in dist: its Aer.exe, or Aer.app/Contents/MacOS/Aer. */
const PACKAGE = process.env.AER_PACKAGE;
export const CHROME = process.env.AER_CHROME ?? PACKAGE ?? "F:\\aer-chromium\\chromium\\src\\out\\Aer\\chrome.exe";
/** Ordinary Chrome playing the fork's part (see stand-in.mjs). */
export const STAND_IN = CHROME.includes("stand-in");
export const SHELL = resolve(process.env.AER_SHELL ?? "dist/chromium");
const PORT = Number(process.env.AER_TEST_PORT ?? 9455);
const MAC = process.platform === "darwin";
/** What every browser under test is started with: without the features Chromium is trying out, as Aer itself, and on a Mac without a word to the person's keychain. */
export const ALWAYS = ["--disable-field-trial-config", ...(MAC ? ["--use-mock-keychain"] : [])];
// On a Mac the fork hands the tabs of some sites to the computer's own web engine. No switch of Chromium's
// reaches that engine, so a made-up page under such a site's name would be fetched from the site itself. No tab
// is handed over, then, except where a test is about just that, and says so by this switch of its own.
const OWN_ENGINE = "--aer-protected-forgets";
const chromiumOnly = extras => (extras.includes(OWN_ENGINE) ? [] : ["--aer-protected-off"]);
// The keys the tests press: which one it is, and its number to Windows and to a Mac.
const KEYS = { g: ["KeyG", 0x47, 5], l: ["KeyL", 0x4c, 37], t: ["KeyT", 0x54, 17], "=": ["Equal", 0xbb, 24], Tab: ["Tab", 9, 48] };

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

// A square of one colour as a PNG, big enough to pass for a song's artwork unless another size is asked for.
export function square(red, green, blue, SIZE = 96) {
  const part = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const length = Buffer.alloc(4);
    const check = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(SIZE, 0);
  head.writeUInt32BE(SIZE, 4);
  head.set([8, 2], 8); // eight bits each of red, green and blue
  const row = Buffer.from([0, ...Array(SIZE).fill([red, green, blue]).flat()]);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), part("IHDR", head), part("IDAT", deflateSync(Buffer.concat(Array(SIZE).fill(row)))), part("IEND", Buffer.alloc(0))]);
}

// Silence as a WAV file, eight bits at 8 kHz.
export function silence(seconds) {
  const RATE = 8000;
  const sound = Buffer.alloc(44 + RATE * seconds, 128);
  sound.write("RIFF", 0);
  sound.writeUInt32LE(sound.length - 8, 4);
  sound.write("WAVEfmt ", 8);
  sound.writeUInt32LE(16, 16);
  sound.writeUInt16LE(1, 20);
  sound.writeUInt16LE(1, 22);
  sound.writeUInt32LE(RATE, 24);
  sound.writeUInt32LE(RATE, 28);
  sound.writeUInt16LE(1, 32);
  sound.writeUInt16LE(8, 34);
  sound.write("data", 36);
  sound.writeUInt32LE(RATE * seconds, 40);
  return sound;
}

const FILES = {
  "/red.png": ["image/png", square(255, 0, 0)],
  "/blue.png": ["image/png", square(0, 0, 255)],
  // A sound of a few seconds would be taken for an effect, which has no buttons.
  "/minute.wav": ["audio/wav", silence(60)],
  "/worker.js": ["text/javascript", "addEventListener('fetch', () => {});"],
};

const page = (title, body) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><link rel="icon" href="/icon.png"></head><body>${body}</body></html>`;

const PAGES = {
  "/one": page("Aer test one", `<h1>One</h1><a id="next" href="/two">to two</a><p>needle and needle and one more needle</p>`),
  "/two": page("Aer test two", `<h1>Two</h1><p>second page</p>`),
  "/three": page("Aer test three", `<h1>Three</h1>`),
  "/remote-image": page("Aer test image", `<h1>Image</h1>`),
  "/ask": page("Aer test ask", `<h1>Ask</h1><script>navigator.geolocation.getCurrentPosition(() => (document.title = "asked: allowed"), error => (document.title = "asked: " + (error.code === 1 ? "denied" : "allowed")));</script>`),
  "/notify": page("Aer test notify", `<h1>Notify</h1><script>Notification.requestPermission().then(answer => (document.title = "notify: " + answer));</script>`),
  // What the page finds when its first own code runs, and a worker behind a page.
  "/first": page("Aer test first", `<h1>First</h1><script>window.first = getComputedStyle(document.querySelector("h1")).color</script>`),
  "/worker": page("Aer test worker", `<h1>Worker</h1><script>navigator.serviceWorker.register("/worker.js").then(() => navigator.serviceWorker.ready).then(() => (window.ready = true));</script>`),
  "/tall": page("Aer test tall", `<h1>Tall</h1><div style="height: 5000px"></div>`),
  "/login": page("Aer test login", `<h1>Login</h1><form action="/two" method="post"><input id="u" name="username" autocomplete="username"><input id="p" name="password" type="password" autocomplete="current-password"><button id="go">Sign in</button></form>`),
  "/opener": page("Aer test opener", `<h1>Opener</h1><a id="blank" href="/three" target="_blank">new tab</a>`),
  // Two songs in turn. The sound is kept in the page, so any place in it can be gone to.
  "/song": page("Aer test song", `<h1>Song</h1><button id="start">Play</button><audio id="sound"></audio><script>
    const session = navigator.mediaSession;
    const songs = [["First song", "red"], ["Second song", "blue"]];
    const show = ([title, colour]) => (session.metadata = new MediaMetadata({ title, artist: "The Testers", album: "Harness", artwork: [{ src: "/" + colour + ".png", sizes: "96x96", type: "image/png" }] }));
    session.setActionHandler("nexttrack", () => show(songs.reverse()[0]));
    start.onclick = () => (show(songs[0]), sound.play());
    fetch("/minute.wav").then(answer => answer.blob()).then(minute => (sound.src = URL.createObjectURL(minute)));
  </script>`),
  // Two songs as a music site plays them: going on to the next, it puts its player away, says all the while that
  // it is playing, and has the next song in the player a moment later.
  "/album": page("Aer test album", `<h1>Album</h1><button id="start">Play</button><audio id="sound"></audio><script>
    const session = navigator.mediaSession;
    const songs = [["First song", "red"], ["Second song", "blue"]];
    let minute;
    const show = ([title, colour]) => (session.metadata = new MediaMetadata({ title, artist: "The Testers", album: "Harness", artwork: [{ src: "/" + colour + ".png", sizes: "96x96", type: "image/png" }] }));
    const play = () => ((sound.src = minute), sound.play());
    session.setActionHandler("nexttrack", () => {
      sound.removeAttribute("src");
      sound.load();
      setTimeout(() => (show(songs.reverse()[0]), play()), 400);
    });
    start.onclick = () => (show(songs[0]), (session.playbackState = "playing"), play());
    fetch("/minute.wav").then(answer => answer.blob()).then(blob => (minute = URL.createObjectURL(blob)));
  </script>`),
  // A film with its sound on: a drawing that changes, shown by a video, and a sound with it that nobody can hear.
  // A film with no sound at all is stopped by the Mac's own engine when its tab is out of sight.
  "/film": page("Aer test film", `<h1>Film</h1><button id="start">Play</button><canvas id="c" width="320" height="180"></canvas><video id="v" playsinline style="width:320px;height:180px"></video><script>
    const pen = c.getContext("2d");
    let n = 0;
    setInterval(() => ((pen.fillStyle = "hsl(" + ((n += 20) % 360) + " 80% 50%)"), pen.fillRect(0, 0, 320, 180)), 100);
    start.onclick = () => {
      const sound = new AudioContext();
      const heard = sound.createMediaStreamDestination();
      const tone = sound.createOscillator();
      const quiet = sound.createGain();
      quiet.gain.value = 0;
      tone.connect(quiet).connect(heard);
      tone.start();
      const film = c.captureStream(10);
      film.addTrack(heard.stream.getAudioTracks()[0]);
      v.srcObject = film;
      return v.play();
    };
  </script>`),
  // What an agent works at: a button, a patch of red, a form that is sent, a field for a password, a list of
  // choices and a link into a tab of its own; and a note of what reaches the page, and whether it came as from a
  // person's hands.
  "/desk": page("Aer test desk", `<button id="b" style="position: fixed; left: 40px; top: 40px; width: 200px; height: 60px" onclick="this.textContent = 'pressed'; got.push('click ' + event.isTrusted)">Press</button>
    <div style="position: fixed; left: 300px; top: 40px; width: 100px; height: 60px; background: rgb(200, 30, 30)"></div>
    <form onsubmit="document.title = 'sent ' + it.value; return false"><input id="it" style="position: fixed; left: 40px; top: 140px; width: 200px"></form>
    <input id="pw" type="password" style="position: fixed; left: 40px; top: 200px; width: 200px">
    <select id="pick" style="position: fixed; left: 40px; top: 260px; width: 200px"><option>one</option><option>two</option></select>
    <a id="away" href="/three" target="_blank" style="position: fixed; left: 40px; top: 320px">in a tab of its own</a>
    <script>
      const got = [];
      let frames = 0;
      (function tick() { frames++; requestAnimationFrame(tick); })();
      for (const type of ["keydown", "beforeinput"]) document.addEventListener(type, event => got.push(type + " " + (event.key ?? event.inputType) + " " + event.isTrusted), true);
    </script>`),
  // A call with nobody but oneself in it. Hearing the call is what makes it one to Chromium.
  "/call": page("Aer test call", `<h1>Call</h1><button id="join">Join</button><video id="others"></video><script>
    const session = navigator.mediaSession;
    let microphone = true;
    let camera = true;
    session.setActionHandler("togglemicrophone", () => session.setMicrophoneActive((microphone = !microphone)));
    session.setActionHandler("togglecamera", () => session.setCameraActive((camera = !camera)));
    session.setActionHandler("hangup", () => {
      for (const track of others.srcObject.getTracks()) track.stop();
      others.srcObject = null;
      document.title = "Aer test call over";
    });
    join.onclick = async () => {
      others.srcObject = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      await others.play();
      session.setMicrophoneActive(microphone);
      session.setCameraActive(camera);
    };
  </script>`),
};

export async function startSite() {
  const server = createServer((req, res) => {
    const path = req.url.split("?")[0];
    if (path === "/icon.png") return res.writeHead(200, { "content-type": "image/png" }).end(ICON);
    if (FILES[path]) return res.writeHead(200, { "content-type": FILES[path][0] }).end(FILES[path][1]);
    if (path === "/file.bin") return res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="aer-test-file.bin"' }).end(Buffer.alloc(2048, 7));
    // A page whose link leads to another site: the same server under its other name.
    if (path === "/pinned") return res.writeHead(200, { "content-type": "text/html" }).end(page("Aer test pinned", `<h1>Pinned</h1><a id="out" href="http://localhost:${server.address().port}/three">elsewhere</a>`));
    if (PAGES[path]) return res.writeHead(200, { "content-type": "text/html" }).end(PAGES[path]);
    res.writeHead(404).end("not found");
  });
  // On this address alone: a Mac lets another program listen here on a number
  // taken for every address, and that one would be asked instead.
  await new Promise(r => server.listen(0, "127.0.0.1", r));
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
  send(method, params = {}, sessionId) {
    return new Promise((ok, fail) => {
      if (this.socket.readyState !== WebSocket.OPEN) return fail(new Error(`${method}: target closed`));
      const id = this.next++;
      // Once it is answered, and once the tests are over, nothing is left to wait for.
      const timer = setTimeout(() => this.waiting.delete(id) && fail(new Error(`${method}: no answer`)), 20000).unref();
      this.waiting.set(id, data => (clearTimeout(timer), data.error ? fail(new Error(`${method}: ${data.error.message}`)) : ok(data.result)));
      this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  // Runs an expression in the page and gives back its value.
  async eval(expression) {
    const result = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error("page threw: " + (result.exceptionDetails.exception?.description ?? result.exceptionDetails.text));
    return result.result.value;
  }
  /** As if someone were at this page: one in a tab out of sight hears no press, unless DevTools says so and it has been drawn. */
  async attend() {
    await this.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await this.eval("new Promise(drawn => requestAnimationFrame(() => setTimeout(drawn)))");
  }
  async click(x, y, button = "left") {
    for (const type of ["mousePressed", "mouseReleased"]) await this.send("Input.dispatchMouseEvent", { type, x, y, button, buttons: type === "mousePressed" ? (button === "right" ? 2 : 1) : 0, clickCount: 1 });
  }
  async key(key, code, vk, modifiers = 0) {
    for (const type of ["rawKeyDown", "keyUp"]) await this.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk, modifiers });
  }
  // Presses a key with Ctrl held (Command on a Mac, unless `ctrl` is asked for),
  // as the keyboard would: the page may have it first, and then the browser's
  // own shortcuts hear it. Of a key that comes without its number they do not,
  // and on a Mac only while the window is in front (see inFront).
  async shortcut(key, { ctrl = !MAC, shift = false } = {}) {
    const [code, windows, mac] = KEYS[key];
    const text = key === "Tab" ? "\t" : key;
    for (const type of ["rawKeyDown", "keyUp"]) {
      const sent = this.send("Input.dispatchKeyEvent", { type, key, code, text, unmodifiedText: text, windowsVirtualKeyCode: windows, nativeVirtualKeyCode: MAC ? mac : windows, modifiers: (ctrl ? 2 : 4) | (shift ? 8 : 0) });
      // A key that puts the page away may get no answer.
      await Promise.race([sent.catch(() => {}), sleep(1000)]);
    }
  }
  async type(text) {
    await this.send("Input.insertText", { text });
  }
  close() {
    this.socket.close();
  }
}

/** What Chromium has written down of its processes that died, by the names of the files. */
export function crashesIn(profile) {
  try {
    return readdirSync(join(profile, "Crashpad"), { recursive: true }).filter(name => name.endsWith(".dmp"));
  } catch {
    return []; // nothing was
  }
}

export class Aer {
  /** How many of its processes a test has ended on purpose. */
  meant = 0;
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
        `--breakpad-dump-location=${join(this.profile, "Crashpad")}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--enable-logging=stderr",
        // A window behind others would stop drawing, and the tests read what is drawn.
        "--disable-features=CalculateNativeWinOcclusion,DisableLoadExtensionCommandLineSwitch",
        ...ALWAYS,
        ...chromiumOnly(extras),
        ...extras,
        ...urls,
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    this.child.stderr.pipe(out);
    this.pids.push(this.child.pid);
    this.exited = new Promise(r => this.child.once("exit", r));
    await this.shellUp();
  }

  async shellUp() {
    this.whole = null; // it may be a browser started anew
    // The stand-in engine serves the shell from an address of its own. And the first time a Mac runs
    // a program it looks through it before, for half a minute if it is busy.
    const gone = this.exited.then(() => Promise.reject(new Error("the browser closed while starting: " + this.logText().slice(-600))));
    gone.catch(() => {});
    this.shell = await Promise.race([gone, until("the shell's page", () => this.target(t => t.url.startsWith("chrome://aer/index") || /^http:\/\/127\.0\.0\.1:\d+\/index\.html/.test(t.url)), 90000)]);
    await until("the shell to draw", () => this.shell.eval(`!!document.querySelector(".page") && typeof aer === "object"`), 15000);
    // Which is the host's child, if a host has started it.
    const { processInfo } = await (await this.browser()).send("SystemInfo.getProcessInfo");
    this.pids.push(processInfo.find(p => p.type === "browser").id);
    // The switch for its size would have every window so, the small ones that float as well.
    if (!STAND_IN) await this.size(...this.room);
    await this.listen();
  }

  room = [1200, 800];
  async size(width, height) {
    const browser = await this.browser();
    const { targetInfos } = await browser.send("Target.getTargets");
    // The shell is no tab, so a window is not found by it.
    for (const { targetId } of targetInfos.filter(t => t.type === "page")) {
      const { windowId } = await browser.send("Browser.getWindowForTarget", { targetId }).catch(() => ({}));
      if (windowId) return browser.send("Browser.setWindowBounds", { windowId, bounds: { left: 60, top: 60, width, height } });
    }
  }

  // Keeps what the engine tells the shell, so a test can read it afterwards.
  // Asked again whenever the shell's page has been loaded afresh.
  async listen() {
    await this.shell.eval(`(() => {
      window.__t = { updates: {}, finds: [], downloads: {}, asks: [], menus: [], focused: [], glances: [], media: {}, sites: {} };
      aer.onSite(s => (__t.sites[s.id] = s.report));
      __t.floating = [];
      aer.onFloating(place => __t.floating.push(place));
      aer.onMedia(m => (__t.media[m.id] = m.media));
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
    return this.child && this.child.exitCode === null && this.child.signalCode === null;
  }

  /** The browser as a whole, for what no one page can be asked. */
  async browser() {
    return (this.whole ??= await Target.open(await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()));
  }
  async targets() {
    return (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  }

  // The first target the test accepts, connected. Connections are kept.
  /** Opens a tab without the shell having asked for it, at its address from the start. */
  openOutside(url) {
    return fetch(`http://127.0.0.1:${PORT}/json/new?${url}`, { method: "PUT" });
  }

  async target(accept) {
    const info = (await this.targets()).find(t => t.type === "page" && accept(t));
    if (!info) return null;
    if (!this.open.has(info.id)) this.open.set(info.id, await Target.open(info));
    return this.open.get(info.id);
  }

  page(path) {
    return until(`a page at ${path}`, () => this.target(t => t.url.includes(path)));
  }

  // Opens an address the way a person does: a new tab, typed, Enter.
  async visit(address) {
    await this.shell.eval(`aerBridge.emit("shortcut", "new-tab")`);
    await this.newTab();
    await this.shell.type(address);
    await this.shell.key("Enter", "Enter", 13);
  }

  // With no tab in front the window shows the page a new tab opens on, and what is typed goes into its field.
  newTab() {
    return until("a new tab's page, with the keyboard in its field", () => this.shell.eval(`document.activeElement?.closest?.(".newtab-field") != null`));
  }

  tabs() {
    return this.shell.eval(`[...document.querySelectorAll(".tab[data-id]")].map(t => ({ id: t.dataset.id, text: t.innerText.trim(), current: t.classList.contains("current"), icon: t.querySelector("img")?.src ?? "" }))`);
  }

  async tabNamed(text) {
    return until(`a tab named ${text}`, async () => (await this.tabs()).find(t => t.text.includes(text)));
  }

  // A real press on a tab's row in the sidebar.
  /**
   * What is there to be pressed and would move the window instead, by name; nothing if all is well. A press is
   * the window's to take before any page gets it, and a press the shell is sent from here never asks the window.
   * So this works it out as the browser does: every element of the shell says whether it moves the window or
   * does not, or says nothing and has it from the one it lies in, and in the document's order the last one to
   * speak for a place has it.
   */
  async dragsInstead() {
    return this.shell.eval(`(() => {
      const says = el => (style => style.getPropertyValue("-webkit-app-region") || style.getPropertyValue("app-region"))(getComputedStyle(el));
      const seen = el => (box => box.width > 0 && box.height > 0 && getComputedStyle(el).visibility === "visible" && box)(el.getBoundingClientRect());
      const words = [...document.querySelectorAll("*")].map(el => [says(el), seen(el)]).filter(([word, box]) => box && (word === "drag" || word === "no-drag"));
      const moves = (x, y) => words.reduce((moves, [word, box]) => (x >= box.left && x < box.right && y >= box.top && y < box.bottom ? word === "drag" : moves), false);
      return [...document.querySelectorAll("button, input, select, textarea, a[href], [role=button], [role=slider]")]
        .filter(el => {
          const box = seen(el);
          if (!box || el.closest("[inert]")) return false;
          const x = box.left + box.width / 2, y = box.top + box.height / 2;
          // Only what is on top at its place, within the window, can be pressed at all.
          const top = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? document.elementFromPoint(x, y) : null;
          return !!top && (el === top || el.contains(top)) && moves(x, y);
        })
        .map(el => (el.getAttribute("aria-label") || el.title || el.innerText || el.className || el.tagName).toString().trim().slice(0, 40));
    })()`);
  }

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
    const line = this.logText().split("\n").find(l => (l.includes(":FATAL:") && this.pids.some(pid => l.startsWith(`[${pid}:`))) || l.startsWith("[DanglingSignature]"));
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

  // Whether a key sent to one of the pages would get as far as the browser's
  // own shortcuts. A Mac gives those to the window in front alone.
  async inFront() {
    if (!MAC) return true;
    const ask = (...what) => execFileSync("lsappinfo", what, { encoding: "utf8" }).trim();
    const front = Number(ask("info", "-only", "pid", ask("front")).match(/=(\d+)/)?.[1]);
    const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
    const browser = await Target.open({ webSocketDebuggerUrl, url: "browser" });
    const { processInfo } = await browser.send("SystemInfo.getProcessInfo");
    browser.close();
    return processInfo.some(p => p.type === "browser" && p.id === front);
  }

  // Presses a key of the real keyboard with Ctrl held, but only if the test
  // window could be brought to the front: it would otherwise land in whatever
  // the person at the machine is using. Gives back whether it pressed. On a Mac
  // these keys are the menu bar's, and nothing DevTools presses gets there.
  async pressWithCtrl(key) {
    if (MAC) return false;
    const vk = KEYS[key][1];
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

  // A picture of the window as a person sees it: the shell, and the page in
  // front where the shell has made room for it.
  async shot() {
    const shell = (await this.shell.send("Page.captureScreenshot", { format: "png" })).data;
    const room = await this.shell.eval(`(() => { const r = document.querySelector(".page").getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, id: document.querySelector(".tab.current")?.dataset.id ?? "", url: __t.updates[document.querySelector(".tab.current")?.dataset.id]?.url ?? "" }; })()`);
    const front = room.url && (await this.target(t => t.url === room.url).catch(() => null));
    if (!front) return Buffer.from(shell, "base64");
    const page = (await front.send("Page.captureScreenshot", { format: "png" })).data;
    const both = await this.shell.eval(`(async () => {
      const load = async data => { const image = new Image(); image.src = "data:image/png;base64," + data; await image.decode(); return image; };
      const [shell, page] = [await load(${JSON.stringify(shell)}), await load(${JSON.stringify(page)})];
      const canvas = new OffscreenCanvas(shell.width, shell.height), pen = canvas.getContext("2d"), k = shell.width / innerWidth;
      pen.drawImage(shell, 0, 0);
      pen.beginPath();
      pen.roundRect(${room.x} * k, ${room.y} * k, ${room.w} * k, ${room.h} * k, 12 * k);
      pen.clip();
      pen.drawImage(page, ${room.x} * k, ${room.y} * k, ${room.w} * k, ${room.h} * k);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      let text = "";
      for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return btoa(text);
    })()`);
    return Buffer.from(both, "base64");
  }

  // Closes the browser the polite way, so it saves what it would save.
  async quit() {
    if (!this.alive()) return;
    for (const target of this.open.values()) target.close();
    this.whole?.close();
    this.open.clear();
    try {
      const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
      const browser = await Target.open({ webSocketDebuggerUrl, url: "browser" });
      await browser.send("Browser.close").catch(() => {});
    } catch {}
    await Promise.race([this.exited, sleep(8000)]);
    const late = this.alive();
    if (late) this.child.kill();
    await Promise.race([this.exited, sleep(3000)]);
    // Its window is gone long before it is, so nobody would see that go wrong.
    if (late) throw new Error("the browser was still there 8 seconds after it was closed");
    if (this.child.exitCode !== 0) throw new Error(`the browser crashed as it closed (${this.child.signalCode ?? this.child.exitCode}): ${this.fatal() ?? "no reason in its log"}`);
    // A page's process can die, or the shell's, and be back before anybody looks.
    const crashes = STAND_IN ? [] : crashesIn(this.profile);
    if (crashes.length <= this.meant) return;
    this.meant = crashes.length;
    const kept = mkdtempSync(join(tmpdir(), "aer-crash-"));
    for (const name of crashes) cpSync(join(this.profile, "Crashpad", name), join(kept, basename(name)));
    throw new Error("a process of the browser died that was not meant to; what is known of it is in " + kept);
  }

  async dispose() {
    try {
      await this.quit();
    } finally {
      await sleep(500);
      try {
        rmSync(this.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
      } catch {}
    }
  }
}

/** Closes what a test file had open, one after the other, and each in any case: a server left open keeps the run from ever ending. */
export async function closeAll(...open) {
  let wrong;
  for (const one of open) {
    try {
      await (one?.dispose ? one.dispose() : one?.close());
    } catch (error) {
      wrong ??= error;
    }
  }
  if (wrong) throw wrong;
}

// The same browser started by Aer's host, as an installed one is, for what the
// host and the shell do between them. `env` is added to the host's own.
export class Hosted extends Aer {
  async start(urls = [], extras = [], env = {}) {
    const out = createWriteStream(this.log, { flags: "a" });
    const passed = [`--remote-debugging-port=${PORT}`, "--disable-features=CalculateNativeWinOcclusion", ...ALWAYS, ...chromiumOnly(extras), ...extras];
    const [program, ...own] = PACKAGE ? [resolve(PACKAGE)] : [process.execPath, resolve("dist/host.cjs"), "--chrome", resolve(CHROME), "--shell", SHELL];
    // Its updates are kept beside the profile, and never where the person's own Aer has them.
    // What has been published for people has no part in a test: nobody answers there.
    // Nor has the name of whoever runs the test: the page a new tab opens on greets this one.
    // Nor is anyone asked for a photograph to lie behind that page, unless a test says where from.
    const about = { AER_HOST_QUIET: "1", AER_DATA: this.profile, AER_UPDATE_URL: "http://127.0.0.1:9/", AER_NAME: "Ada", AER_PHOTOS: "off", ...env };
    this.begin = urls => spawn(program, [...own, "--user-data-dir", this.profile, ...passed.map(a => "--pass=" + a), ...urls], { env: { ...process.env, ...about }, stdio: ["ignore", "pipe", "pipe"] });
    this.child = this.begin(urls);
    this.child.stdout.pipe(out);
    this.child.stderr.pipe(out);
    this.pids.push(this.child.pid);
    this.exited = new Promise(r => this.child.once("exit", r));
    await this.shellUp();
  }

  /** Aer started once more while it runs, as by a second double-click. It hands over what it was to open, and ends. */
  async again(urls = []) {
    const second = this.begin(urls);
    const ended = new Promise(r => second.once("exit", r));
    const code = await Promise.race([ended, sleep(15000).then(() => "still there after 15 seconds")]);
    second.kill();
    return code;
  }

  // Leaves a new tab's page for the tab that was in front before, as Escape does: once for what was written there, and once for the page.
  async leaveNewTab() {
    await this.newTab();
    await until("the new tab's page to go", async () => {
      await this.shell.eval(`document.querySelector(".newtab-field input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))`);
      return this.shell.eval(`!document.querySelector(".newtab")`);
    });
  }

  // Puts an address in a tab of its own and gives back the tab's id. In the
  // background, the page in front stays where it is.
  async openTab(url, background = false) {
    const before = (await this.tabs()).map(t => t.id);
    await this.shell.eval(`aerBridge.emit("tab:opened", ${JSON.stringify({ url, parentId: "", background })})`);
    return (await until("the new tab", async () => (await this.tabs()).find(t => !before.includes(t.id)))).id;
  }

  // Rests the pointer on the first thing in the shell that matches, once it is
  // where it stays: a card grows into its place, and is not under the pointer
  // while it does.
  async hover(selector) {
    const at = await until("something at rest at " + selector, () =>
      this.shell.eval(`(async () => {
        const e = document.querySelector(${JSON.stringify(selector)});
        e?.scrollIntoView({ block: "nearest" });
        const place = () => (r => r && r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null)(e?.getBoundingClientRect());
        // One that is about to start counts too, and so does anything that changes its height: the rest makes room.
        // A ring that turns for ever does not.
        const moving = () => document.getAnimations().some(a => a.playState !== "finished" && Number.isFinite(a.effect?.getComputedTiming().endTime) && (a.effect.target?.contains(e) || /^(height|margin)/.test(a.transitionProperty ?? "")));
        const frame = () => new Promise(requestAnimationFrame);
        const was = place();
        if (!was || moving()) return null;
        await frame().then(frame);
        const is = place();
        return is && !moving() && is.x === was.x && is.y === was.y ? is : null;
      })()`),
    );
    await this.shell.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x - 2, y: at.y });
    await this.shell.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
    return at;
  }

  async press(selector) {
    const at = await this.hover(selector);
    await this.shell.click(at.x, at.y);
  }
}
