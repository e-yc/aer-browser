// The hole a video leaves in its page when it is lifted out, and the corner it
// is lifted by. Both are inside the video element, where a page cannot look and
// DevTools can, so that is how they are seen here.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Hosted, Target, closeAll, sleep, until } from "./harness.mjs";
import { page, startWeb } from "./web.mjs";

let web;
let aer;

// A player as sites make them: the video, and over it a sheet with the site's
// own controls, which gets every press. The page writes down all it hears.
const HEAD = `<style>
  body { margin: 0; height: 3000px }
  .player { position: absolute; left: 40px; top: 60px; width: 480px; height: 270px; border-radius: 12px; overflow: hidden; background: #000 }
  video { width: 100%; height: 100%; display: block; box-sizing: border-box }
  .over { position: absolute; inset: 0 }
</style><script>
  window.heard = [];
  window.toggled = 0;
  addEventListener("click", event => event.target.closest?.(".over") && toggled++);
  for (const kind of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "keydown"]) addEventListener(kind, event => heard.push(kind), true);
  const film = (video, width = 640, height = 360) => {
    const canvas = Object.assign(document.createElement("canvas"), { width, height }), pen = canvas.getContext("2d");
    setInterval(() => { pen.fillStyle = "hsl(" + (Date.now() / 20) % 360 + " 60% 50%)"; pen.fillRect(0, 0, width, height); }, 100);
    video.muted = true;
    video.playsInline = true;
    video.srcObject = canvas.captureStream(10);
    return video.play();
  };
  // One of a second, as pages are decorated with: a piece of the other, recorded.
  const clip = async video => {
    await film(video);
    const parts = [], recorder = new MediaRecorder(video.srcObject, { mimeType: "video/webm;codecs=vp8" }), source = new MediaSource();
    const next = (it, name) => new Promise(done => it.addEventListener(name, done, { once: true }));
    recorder.ondataavailable = event => parts.push(event.data);
    recorder.start();
    setTimeout(() => recorder.stop(), 800);
    await next(recorder, "stop");
    video.srcObject = null;
    video.src = URL.createObjectURL(source);
    await next(source, "sourceopen");
    const buffer = source.addSourceBuffer('video/webm; codecs="vp8"');
    buffer.appendBuffer(await new Blob(parts).arrayBuffer());
    await next(buffer, "updateend");
    source.endOfStream();
    video.play();
  };
</script>`;
const player = (over = "", { video = "", box = "", size = "" } = {}) => `<div class="player" style="${box}"><video id="v" ${video}></video><div class="over">${over}</div></div><script>film(v${size && "," + size})</script>`;
const PAGES = {
  "/plain": player(),
  "/other": "Nothing to see",
  // Shapes: where the picture is not the whole of the element, or not upright.
  "/bars": player("", { box: "width: 700px" }),
  "/filled": player("", { box: "width: 700px", video: `style="object-fit: cover"` }),
  "/padded": player("", { video: `style="padding: 20px 30px; border: 5px solid"` }),
  "/card": player("", { box: "height: 400px; border-radius: 24px", video: `style="height: 270px"` }),
  "/own-corners": player("", { box: "overflow: visible; border-radius: 0", video: `style="border-radius: 20px"` }),
  "/small": player("", { box: "width: 200px; height: 112px" }),
  "/mirrored": player("", { video: `style="transform: scaleX(-1)"` }),
  "/scaled": player("", { box: "transform: scale(1.5); transform-origin: 0 0" }),
  "/uneven": player("", { box: "width: 517px; height: 290.7px; border-radius: 12px; background: #000" }),
  // Things in the corner's way.
  "/buttons": player(`<button aria-label="Later" style="position: absolute; right: 0; top: 0; width: 60px; height: 40px; background: none; border: 0"></button><a href="/" style="position: absolute; left: 0; top: 0; width: 200px; height: 30px">The film</a>`),
  "/logo": player(`<img alt="" style="position: absolute; right: 0; top: 0; width: 60px; height: 40px"><div style="position: absolute; left: 12px; top: 12px">Live</div>`),
  "/poster": player(`<div style="position: absolute; inset: 0; background: #222"></div>`),
  "/heading": `<header style="position: fixed; left: 0; right: 0; top: 0; height: 120px; background: #eee; z-index: 2">A heading</header>${player()}`,
  "/dialog": `${player()}<dialog id="d" style="width: 700px; height: 500px">Sign in</dialog><script>d.showModal()</script>`,
  "/link": `<a href="/other">${player()}</a>`,
  "/link-over": player(`<a href="/other" style="position: absolute; inset: 0"></a>`),
  "/ornament": player("", { video: "loop" }),
  "/clip": player().replace("film(v)", "clip(v)"),
  "/held": player("", { video: "disablepictureinpicture" }),
  "/native": player("", { video: "controls" }).replace(/<div class="over">.*?<\/div>/, ""),
  "/tall": player("", { box: "width: 800px; height: 450px; text-align: center", video: `style="width: 253px; margin: auto"`, size: "360,640" }),
  // Its button takes a moment to come, and the pointer is at rest by then.
  "/middle": player(`<style>.over button { position: absolute; left: calc(50% - 28px); top: calc(50% - 28px); width: 56px; height: 56px; visibility: hidden } .over:hover button { visibility: visible; transition: visibility 0s .5s }</style><button>Pause</button>`),
  // Videos that are not the page's own.
  "/component": `<my-player></my-player><script>customElements.define("my-player", class extends HTMLElement { connectedCallback() { const root = this.attachShadow({ mode: "open" }); root.innerHTML = document.querySelector("style").outerHTML + ${JSON.stringify(player().replace(/<script>.*/, ""))}; film(window.v = root.querySelector("video")); } })</script>`,
  "/slotted": `<my-player class="player"><video id="v" slot="film"></video></my-player><script>customElements.define("my-player", class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: "open" }).innerHTML = '<slot name="film"></slot><div style="position: absolute; inset: 0"><button style="position: absolute; right: 0; top: 0; width: 60px; height: 40px">Later</button></div>'; film(v); } })</script>`,
  "/framed": `<iframe allowfullscreen style="position: absolute; left: 100px; top: 100px; width: 600px; height: 400px; border: 0" src="/plain"></iframe>`,
  "/embedded": `<iframe allow="autoplay; picture-in-picture" style="position: absolute; left: 100px; top: 100px; width: 600px; height: 400px; border: 0" src="https://player.example/plain"></iframe>`,
};

before(async () => {
  web = await startWeb();
  for (const host of ["films.example", "player.example"]) web.site(host, url => PAGES[url.pathname] && page("A film", PAGES[url.pathname], HEAD));
  aer = new Hosted();
  await aer.start([], web.flags, { AER_GH: "aer-test-has-no-gh" });
  await aer.closeBar();
});
after(() => closeAll(aer, web));

let opened = 0;
const open = async path => {
  const address = `films.example${path}?${++opened}`;
  const tab = await aer.openTab("https://" + address);
  const target = await aer.page(address);
  await until("the page", () => target.eval(`document.title && document.readyState === "complete" && (!window.v || v.videoWidth > 0 && !v.paused)`));
  return Object.assign(target, { tab });
};
// A frame from another site is a target of its own.
const embedded = () => until("the frame", async () => {
  const info = (await aer.targets()).find(t => t.type === "iframe" && t.url.startsWith("https://player.example"));
  return info && Target.open(info);
});
// A real pointer that goes into such a frame is told to the page around it as
// well. DevTools gives its own to the frame alone, so that half is played here.
const enter = holder => holder.eval(`void document.querySelector("iframe").dispatchEvent(new PointerEvent("pointerover", { bubbles: true, composed: true }))`);
const move = (target, x, y) => target.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
const wander = async (target, x, y) => {
  for (let i = 0; i < 4; i++) await move(target, x + 6 * i, y + 3 * i).then(() => sleep(70));
};
const middle = ({ x, y, w, h }) => [x + w / 2, y + h / 2];

/** What there is of a kind inside the page's videos, as it is seen: "hole", "corner". */
async function inside(target, kind) {
  const { root } = await target.send("DOM.getDocument", { depth: -1, pierce: true });
  const search = node => {
    const names = (node.attributes?.[node.attributes.indexOf("class") + 1] ?? "").split(" ");
    if (names.includes("aer-" + kind)) return node;
    for (const next of [...(node.shadowRoots ?? []), ...(node.children ?? []), ...(node.contentDocument ? [node.contentDocument] : [])]) {
      const found = search(next);
      if (found) return found;
    }
    return null;
  };
  const found = search(root);
  if (!found) return null;
  const { object } = await target.send("DOM.resolveNode", { nodeId: found.nodeId });
  const { result } = await target.send("Runtime.callFunctionOn", {
    objectId: object.objectId,
    returnByValue: true,
    functionDeclaration: `function () {
      const place = e => (r => ({ x: r.x, y: r.y, w: r.width, h: r.height }))(e.getBoundingClientRect()), style = getComputedStyle(this);
      const button = this.querySelector("button");
      return { ...place(this), radius: style.borderRadius, ground: style.backgroundColor, ink: style.color, turned: style.transform, names: this.className, seen: this.checkVisibility() && Number(style.opacity) * Number(getComputedStyle(this.parentElement).opacity), words: [...this.children].filter(e => e.checkVisibility()).map(e => e.textContent), back: button?.checkVisibility() ? place(button) : null };
    }`,
  });
  return result.value;
}
const seen = (target, kind) => until("the " + kind, async () => (it => it?.seen === 1 && it)(await inside(target, kind)));
const isOut = target => target.eval("!!(window.v?.getRootNode() ?? document).pictureInPictureElement");
const at = ({ x, y, w, h }) => [x, y, w, h].map(Math.round);
/** Lifts the video by its corner, as a person does. A frame's measure is its own, `off` from the page's. */
const lift = async (target, off = 0) => {
  await wander(target, off + 200, off + 200);
  const corner = await seen(target, "corner");
  const [x, y] = middle(corner);
  await move(target, off + x, off + y);
  await target.click(off + x, off + y);
  return corner;
};
/** Lifts it as the site's own button would, with the pointer elsewhere. */
const float = target => target.send("Runtime.evaluate", { expression: "v.requestPictureInPicture().then(() => 1)", userGesture: true, awaitPromise: true });
const done = async target => {
  await target.eval("document.exitPictureInPicture().catch(() => {})");
  await target.send("Page.close").catch(() => {});
};

test("a video is lifted by its corner and leaves a hole, and the page hears of nothing", async () => {
  const film = await open("/plain");
  const before = await film.eval("document.documentElement.outerHTML");
  const corner = await lift(film);
  assert.deepEqual(at(corner), [40 + 480 - 40, 70, 30, 30]);
  await until("it to be out", () => isOut(film));
  const hole = await seen(film, "hole");
  assert.deepEqual(at(hole), [40, 60, 480, 270], "it is as large as the picture was");
  assert.equal(hole.radius, "12px", "and as round");
  assert.deepEqual(hole.words, ["Playing outside its page", "Put it back"]);
  assert.equal(hole.ground, await aer.shell.eval(`getComputedStyle(document.querySelector(".window")).backgroundColor`), "what shows is the ground the page lies on");
  // A double press is still one press, and the second half is not the site's either.
  const [x, y] = middle(hole.back);
  await move(film, x, y);
  for (const clickCount of [1, 2]) for (const type of ["mousePressed", "mouseReleased"]) await film.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount });
  await until("it to be back", async () => !(await isOut(film)));
  await until("the hole to be mended", async () => !(await inside(film, "hole"))?.seen);
  assert.deepEqual(await film.eval("heard"), []);
  assert.deepEqual(await film.eval("[v.shadowRoot, document.adoptedStyleSheets.length, v.paused]"), [null, 0, false]);
  assert.equal(await film.eval("document.documentElement.outerHTML"), before);
  // Elsewhere on the video the site hears every press, as ever.
  await film.click(200, 200);
  assert.deepEqual(await film.eval("heard"), ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]);
  await done(film);
});

test("it is put back with the keyboard as well, and the site hears neither key nor press", async () => {
  const film = await open("/plain");
  await float(film);
  await seen(film, "hole");
  await until("the focus to be on it", async () => (await film.key("Tab", "Tab", 9), film.eval("document.activeElement === v")));
  await film.eval("heard.length = 0");
  for (const type of ["rawKeyDown", "char", "keyUp"]) await film.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "char" ? { text: "\r" } : {}) });
  await until("it to be back", async () => !(await isOut(film)));
  assert.deepEqual(await film.eval("heard"), []);
  await done(film);
});

test("what the person takes out stays out, and what went with them comes home", async () => {
  const other = await aer.openTab("https://films.example/other");
  let film = await open("/plain");
  const away = async () => {
    await aer.pressTab(other);
    await sleep(700);
  };
  const back = async () => {
    await aer.pressTab(film.tab);
    await sleep(700);
  };
  await away();
  assert.ok(await isOut(film), "it goes along as the tab is left");
  await back();
  assert.ok(!(await isOut(film)), "and comes home with the person");
  await lift(film);
  await until("it to be out", () => isOut(film));
  await away();
  await back();
  assert.ok(await isOut(film), "what they took out stays where they put it");
  const hole = await seen(film, "hole");
  await film.click(...middle(hole.back));
  await until("it to be back", async () => !(await isOut(film)));
  await away();
  assert.ok(await isOut(film));
  await back();
  assert.ok(!(await isOut(film)));
  // Put back and popped out again from the sidebar, with another page in view, it is theirs from then on.
  await away();
  await film.eval("document.exitPictureInPicture()");
  await float(film);
  await back();
  assert.ok(await isOut(film), "what they popped out from elsewhere stays out too");
  await done(film);
  // In a component of the site's own nobody hears of it, but Aer did not send it out.
  film = await open("/component");
  await float(film);
  await away();
  await back();
  assert.ok(await isOut(film), "and so does what they took out with a button of the site's");
  await done(film);
});

test("the hole has the shape of what was taken out", async () => {
  const shapes = {
    "/bars": { at: [150, 60, 480, 270], radius: "0px", words: 2 },
    "/filled": { at: [40, 60, 700, 270], radius: "12px", words: 2 },
    // 480 by 270 less 5 of border and 30 or 20 of padding is 410 by 220, and in that the picture keeps its shape.
    "/padded": { at: [84, 85, 392, 220], words: 2 },
    "/card": { at: [40, 60, 480, 270], radius: "24px 24px 0px 0px", words: 2 },
    "/own-corners": { at: [40, 60, 480, 270], radius: "20px", words: 2 },
    "/small": { at: [40, 60, 200, 112], radius: "12px", words: 1 },
    "/mirrored": { at: [40, 60, 480, 270], words: 2, turned: "matrix(-1, 0, 0, 1, 0, 0)" },
    "/scaled": { at: [40, 60, 720, 405], words: 2 },
  };
  for (const [path, want] of Object.entries(shapes)) {
    const film = await open(path);
    await float(film);
    const hole = await seen(film, "hole");
    assert.ok(at(hole).every((side, i) => Math.abs(side - want.at[i]) <= 1), `${path}: ${at(hole)} is not ${want.at}`);
    if (want.radius) assert.equal(hole.radius, want.radius, path);
    if (want.turned) assert.equal(hole.turned, want.turned, path);
    assert.equal(hole.words.length, want.words, path);
    await done(film);
  }
});

test("neither the black a player lies on nor the picture shows around the hole", async () => {
  await aer.shell.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  const film = await open("/uneven");
  await float(film);
  const hole = await seen(film, "hole");
  const { data } = await film.send("Page.captureScreenshot", { format: "png", clip: { x: hole.x - 4, y: hole.y - 4, width: hole.w + 9, height: hole.h + 9, scale: 2 } });
  // On white paper, within eight of the edge. The film goes through all the colours, and there is none in paper. What is darkest is
  // the shadow, and a light one; at the lower right there is next to none, so anything dark would be of the player.
  const [darkest, corner, brightest] = await film.eval(`(async () => {
    const image = await createImageBitmap(await (await fetch("data:image/png;base64,${data}")).blob());
    const { width: w, height: h } = image, pen = new OffscreenCanvas(w, h).getContext("2d");
    pen.drawImage(image, 0, 0);
    const dots = pen.getImageData(0, 0, w, h).data;
    let least = 255, last = 255, most = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.min(x, y, w - 1 - x, h - 1 - y) < 24) {
      const dot = dots.slice(4 * (y * w + x), 4 * (y * w + x) + 3);
      least = Math.min(least, dot[1]);
      if (x > w - 60 && y > h - 60) last = Math.min(last, dot[1]);
      most = Math.max(most, Math.max(...dot) - Math.min(...dot));
    }
    return [least / 255, last / 255, most / 255];
  })()`);
  assert.ok(darkest > 0.7, `the darkest of it is ${darkest.toFixed(2)}`);
  assert.ok(corner > 0.8, `the darkest at the lower right is ${corner.toFixed(2)}`);
  assert.ok(brightest < 0.05, `the most colourful of it is ${brightest.toFixed(2)}`);
  await aer.shell.send("Emulation.setEmulatedMedia", { features: [] });
  await done(film);
});

test("the hole's words make way for a button of the site's", async () => {
  const film = await open("/middle");
  await float(film);
  const { back } = await seen(film, "hole");
  assert.ok(Math.abs(back.x + back.w / 2 - 280) <= 1 && Math.abs(back.y - 195) <= 6, "they are in the middle: " + at(back));
  await wander(film, 100, 100);
  const aside = await until("them to have moved", async () => (now => now.y > back.y + 40 && now)((await inside(film, "hole")).back));
  await sleep(250);
  const [x, y] = middle((await inside(film, "hole")).back);
  assert.ok(y > 195 + 28 + 14, `clear of the button: ${at(aside)}`);
  await move(film, x, y);
  await film.click(x, y);
  await until("it to be back", async () => !(await isOut(film)));
  assert.deepEqual(await film.eval("heard"), []);
  await done(film);
});

test("the corner keeps out of the site's way", async () => {
  const [right, middling] = [40 + 480 - 40, 60 + 120];
  const places = {
    "/buttons": [right, middling],
    "/logo": [right, middling],
    "/heading": [right, middling],
    "/native": [right, 70],
    "/tall": [40 + (800 - 253) / 2 + 253 - 40, 70],
    "/slotted": [50, 70],
    "/scaled": [40 + 1.5 * 440, 60 + 1.5 * 10],
  };
  for (const [path, want] of Object.entries(places)) {
    const film = await open(path);
    await wander(film, ...({ "/tall": [420, 200], "/scaled": [600, 300] }[path] ?? [200, 200]));
    const [x, y] = at(await seen(film, "corner"));
    assert.ok(Math.abs(x - want[0]) <= 1 && Math.abs(y - want[1]) <= 1, `${path}: ${[x, y]} is not ${want}`);
    await done(film);
  }
});

test("what is no player, or has something over it, offers no corner", async () => {
  // The pointer is on a heading that the video has scrolled under, or on the black bars beside the picture.
  const places = { "/small": [100, 90], "/heading": [200, 90], "/bars": [60, 200] };
  for (const path of ["/poster", "/heading", "/dialog", "/link", "/link-over", "/ornament", "/clip", "/held", "/small", "/mirrored", "/bars"]) {
    const film = await open(path);
    if (path === "/clip") await until("the clip", () => film.eval("v.duration < 8 && v.videoWidth > 0"));
    await wander(film, ...(places[path] ?? [200, 200]));
    await sleep(300);
    assert.ok(!(await inside(film, "corner"))?.seen, path + " has none");
    await done(film);
  }
});

test("the corner goes when the pointer rests, but not from under it", async () => {
  const film = await open("/plain");
  await wander(film, 200, 200);
  const corner = await seen(film, "corner");
  await until("it to go", async () => !(await inside(film, "corner")).seen);
  await wander(film, 210, 200);
  await seen(film, "corner");
  const [x, y] = middle(corner);
  await move(film, x, y);
  await film.eval(`document.querySelector(".over").insertAdjacentHTML("beforeend", '<button style="position: absolute; right: 0; top: 0; width: 60px; height: 40px">Later</button>')`);
  await move(film, x + 2, y);
  await sleep(2600);
  assert.deepEqual(at(await seen(film, "corner")), at(corner), "nor does it give way to what the site then puts there");
  await film.click(x, y);
  await until("it to be out", () => isOut(film));
  await done(film);
});

test("the pages a tab goes on to, and back to, have them as well", async () => {
  const film = await open("/plain");
  const first = await film.eval("location.pathname + location.search");
  const go = async (step, there) => {
    await film.eval(`void setTimeout(() => ${step})`);
    await until(there, () => film.eval(`location.pathname + location.search === ${JSON.stringify(there)} && document.readyState === "complete" && v.videoWidth > 0 && !v.paused`));
  };
  await lift(film);
  await seen(film, "hole");
  await go(`location.assign("https://player.example/filled?next")`, "/filled?next");
  await lift(film);
  assert.deepEqual(at(await seen(film, "hole")), [40, 60, 700, 270]);
  await go("history.back()", first);
  await lift(film);
  assert.deepEqual(at(await seen(film, "hole")), [40, 60, 480, 270]);
  await done(film);
});

test("a video in a component or a frame is lifted the same way", async () => {
  const component = await open("/component");
  await lift(component);
  assert.deepEqual(at(await seen(component, "hole")), [40, 60, 480, 270]);
  await done(component);

  const framed = await open("/framed");
  await lift(framed, 100);
  assert.deepEqual(at(await seen(framed, "hole")), [40, 60, 480, 270]);
  await done(framed);

  const holder = await open("/embedded");
  const frame = await embedded();
  await until("the film", () => frame.eval("window.v?.videoWidth > 0"));
  await enter(holder);
  // The program comes to such a frame when the pointer does, which takes a moment. A hand is still moving then.
  const corner = await until("the corner", async () => {
    await wander(holder, 300, 300);
    return (it => it?.seen === 1 && it)(await inside(frame, "corner"));
  });
  await holder.click(100 + corner.x + 15, 100 + corner.y + 15);
  await until("it to be out", () => isOut(frame));
  const hole = await seen(frame, "hole");
  assert.deepEqual(at(hole), [40, 60, 480, 270]);
  await holder.click(100 + middle(hole.back)[0], 100 + middle(hole.back)[1]);
  await until("it to be back", async () => !(await isOut(frame)));
  // The program came to this frame after the site's own, which may hear a press before it. Its player does not.
  assert.equal(await frame.eval("toggled"), 0);
  await done(holder);
});

test("one that goes out by other means is found, wherever it is", async () => {
  // What the browser says of a tab whose sound comes from a window of its own.
  const told = async ({ info, tab }) => {
    await until("the shell to know the tab", () => aer.shell.eval(`aerBridge.tabOf(${JSON.stringify(info.id)})`));
    await aer.shell.eval(`aerBridge.emit("media:update", ${JSON.stringify({ id: tab, media: { capturing: [], playing: true, controllable: true, video: true, floating: true, can: ["exit-picture-in-picture"] } })})`);
  };
  const component = await open("/component");
  await float(component);
  await told(component);
  assert.deepEqual(at(await seen(component, "hole")), [40, 60, 480, 270]);
  await done(component);
  const holder = await open("/embedded");
  const frame = await embedded();
  await until("the film", () => frame.eval("window.v?.videoWidth > 0"));
  await float(frame);
  await told(holder);
  assert.deepEqual(at(await seen(frame, "hole")), [40, 60, 480, 270]);
  await done(holder);
});

test("the hole takes its colours from the shell, and the corner its leave", async () => {
  const ground = () => aer.shell.eval(`(() => { const e = document.querySelector(".window"); e.style.transition = "none"; const c = getComputedStyle(e).backgroundColor; e.style.transition = ""; return c; })()`);
  // Every space has a colour of its own.
  const first = await ground();
  await aer.press('[aria-label="New space"]');
  await until("the new space", async () => (await ground()) !== first);
  const film = await open("/plain");
  await float(film);
  const day = await seen(film, "hole");
  assert.equal(day.ground, await ground());
  const dark = on => aer.shell.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: on ? "dark" : "light" }] });
  await dark(!(await aer.shell.eval(`document.documentElement.classList.contains("dark")`)));
  const night = await until("the other colour", async () => (hole => hole.ground !== day.ground && hole)(await inside(film, "hole")));
  assert.equal(night.ground, await ground());
  assert.notEqual(night.ink, day.ink);
  await dark(false);
  await film.eval("document.exitPictureInPicture()");
  await wander(film, 200, 200);
  await seen(film, "corner");
  const turn = async name => {
    await aer.press('[aria-label="Settings"]');
    await aer.shell.eval(`[...document.querySelectorAll('[aria-label="Lift a video out by its corner"] button')].find(b => b.innerText === "${name}").click()`);
    // The settings lie over the page, and the pointer has to get at that.
    await aer.shell.key("Escape", "Escape", 27);
    await until("the settings to close", () => aer.shell.eval(`!document.querySelector('[aria-label="Lift a video out by its corner"]')`));
  };
  await turn("Off");
  await until("the corner to go", async () => !(await inside(film, "corner")).seen);
  await wander(film, 210, 200);
  await sleep(300);
  assert.ok(!(await inside(film, "corner")).seen, "there is none once it is turned off");
  await turn("On");
  await wander(film, 220, 210);
  await seen(film, "corner");
  await done(film);
  assert.ok(aer.alive(), "the browser exited: " + (aer.fatal() ?? "no reason in its log"));
});
