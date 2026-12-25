// The paper ledges (src/shell/ledge.ts): what a card is about stands on one as
// the card opens. The graphics chip draws them, so what is on a ledge is read off
// the picture itself: how much of it is paper, and how far its ink goes. And the
// rule for what opens, which is that it answers to the hand and not to the list.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Hosted, STAND_IN, closeAll, sleep, startSite, until } from "./harness.mjs";
import { page, startWeb } from "./web.mjs";

let web;
let site;
let aer;
let drawable = false;
const ids = {};

const quoted = JSON.stringify;
const inShell = expression => aer.shell.eval(expression);
const rowOf = name => `.tab[data-id="${ids[name]}"]`;
const move = (x, y, held = false) => aer.shell.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, ...(held ? { button: "left", buttons: 1 } : {}) });
const like = scheme => aer.shell.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, ...(scheme ? [scheme] : [])] });

// A flight an hour and a half into three hours, a parcel at the last van, and the weather.
const minutes = n => Math.round(Date.now() / 1000) + n * 60;
const FLIGHT = { iataIdent: "BA117", cancelled: false, diverted: false, origin: { iata: "LHR", friendlyLocation: "London", TZ: ":Europe/London" }, destination: { iata: "JFK", friendlyLocation: "New York, NY", TZ: ":America/New_York" }, gateDepartureTimes: { scheduled: minutes(-100), actual: minutes(-100) }, takeoffTimes: { scheduled: minutes(-90), actual: minutes(-90) }, landingTimes: { scheduled: minutes(80), actual: null }, gateArrivalTimes: { scheduled: minutes(90), estimated: minutes(90), actual: null } };
const HOURS = [["Now", "Sunny"], ["9 am", "Sunny"], ["10 am", "Cloudy"], ["11 am", "Sunny"], ["12 pm", "Sunny"], ["4 pm", "Sunny"], ["5 pm", "Sunny"], ["6 pm", "Sunny"], ["10 pm", "Clear Night"]];
const PAGES = {
  "flightaware.com": page("BA117 Flight Tracking", `<h1>British Airways 117</h1><script>var trackpollBootstrap = ${quoted({ version: "2.24", flights: { "BAW117-1": FLIGHT } })};</script>`),
  "tools.usps.com": page("USPS", `<h2 style="font-size: 28px">Out for Delivery</h2>`),
  "weather.com": page(
    "Weather",
    `<div data-testid="current-conditions">High 57° Low 37°</div>
     ${HOURS.map(([when, sky], n) => `<a href="/hourbyhour#${n}" aria-label="${when}, ${50 + n}°"><svg><title>${sky}</title></svg></a>`).join("")}
     <a href="/sun"><svg><title>Sunrise</title></svg><p>7:00 am</p><svg><title>Sunset</title></svg><p>5:00 pm</p></a>`,
  ),
};

before(async () => {
  [web, site] = await Promise.all([startWeb(), startSite()]);
  for (const [host, body] of Object.entries(PAGES)) web.site(host, () => body);
  aer = new Hosted();
  aer.room = [1240, 1000];
  await aer.start([], [...web.flags, "--disable-audio-output", ...(STAND_IN ? ["--window-size=1240,1000"] : [])], { AER_GH: "aer-test-has-no-gh" });
  await aer.newTab();
  await like();
  drawable = await inShell(`!!new OffscreenCanvas(1, 1).getContext("webgl2", { failIfMajorPerformanceCaveat: true })?.getExtension("EXT_color_buffer_float")`);
  // Every picture a ledge is given is counted, and looked at while a test asks for it.
  await inShell(`(() => {
    window.__ledge = { frames: 0, seen: null, textures: 0, places: [], wrong: [] };
    addEventListener("error", e => __ledge.wrong.push(e.message));
    const shadow = (data, i) => data[i + 3] > 8 && data[i + 3] < 200 && data[i] + data[i + 1] + data[i + 2] < 120;
    const read = (picture, width = picture.width, height = picture.height) => {
      const pen = new OffscreenCanvas(width, height).getContext("2d");
      pen.drawImage(picture, 0, 0);
      const { data } = pen.getImageData(0, 0, width, height);
      let paper = 0, light = 0, dark = 0, red = 0, ink = 0, above = 0, across = 0, shade = 0, steps = 0, warm = 0, left = width, right = 0, top = height, foot = 0, from = width, to = 0, bright = width, low = 0;
      const tops = Array(24).fill(height);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4, [r, g, b, a] = data.subarray(i, i + 4);
        // A shadow is black that lets something through. It is smooth, so it goes on from one pixel to the next as it did before.
        if (x > 1 && shadow(data, i) && shadow(data, i - 4) && shadow(data, i - 8)) shade++, (steps += Math.abs(a - 2 * data[i - 1] + data[i - 5]));
        // Lines are finer than a pixel, so theirs are neither solid nor black. Under the ledge, where the
        // shadow is as deep to begin with, there are none.
        if (a > 110 && r + g + b < 240 && y < 47 * devicePixelRatio) ink = Math.max(ink, x);
        if (a > 110 && r + g + b > 480 && y < 47 * devicePixelRatio) bright = Math.min(bright, x);
        if (a < 200) continue;
        paper++, (light += (r + g + b) / 765), (from = Math.min(from, x)), (to = Math.max(to, x));
        // How far down paper goes, and how far up in each part of the width.
        const part = Math.floor((x / width) * tops.length);
        (low = y), (tops[part] = Math.min(tops[part], y));
        if (r + g + b < 150) dark++;
        if (r > 150 && g < 90 && b < 90) red++, (left = Math.min(left, x)), (right = Math.max(right, x)), (top = Math.min(top, y)), (foot = Math.max(foot, y));
        else warm += (r - (g + b) / 2) / 255;
        if (y < 47 * devicePixelRatio) above++, (across += x);
      }
      const all = width * height;
      return { paper: paper / all, light: paper ? light / paper : 0, grain: shade ? steps / shade : 0, dark: dark / all, red: red / all, shape: red ? (right - left + 1) / (foot - top + 1) : 0, warm: paper > red ? warm / (paper - red) : 0, ink: ink ? (ink - from) / (to - from) : 0, bright: (bright - from) / (to - from), from: from / width, to: to / width, low: low / devicePixelRatio, tops: tops.map(y => y / devicePixelRatio), sky: above / all, sun: above ? across / above / width : null };
    };
    // A canvas goes by its own size, whatever it was given.
    const sizes = new WeakMap();
    __ledge.look = selector => (canvas => sizes.has(canvas) ? { ...read(canvas, ...sizes.get(canvas)), tall: canvas.parentElement.clientHeight } : null)(document.querySelector(selector + " .ledge canvas"));
    const { transferFromImageBitmap } = ImageBitmapRenderingContext.prototype;
    ImageBitmapRenderingContext.prototype.transferFromImageBitmap = function (picture) {
      if (picture) __ledge.frames++, sizes.set(this.canvas, [picture.width, picture.height]), __ledge.seen?.push(read(picture));
      return transferFromImageBitmap.call(this, picture);
    };
    const { getContext } = OffscreenCanvas.prototype;
    OffscreenCanvas.prototype.getContext = function (kind, ...more) {
      if (kind === "webgl2" && __ledge.none) return null;
      const made = getContext.call(this, kind, ...more);
      if (kind === "webgl2" && made) __ledge.places.push(made);
      return made;
    };
    // A place to draw in takes a while to be made ready, and longer if a test says so. It can also be
    // lost, in the middle of a picture if it has to be.
    const { getProgramParameter, getQueryParameter, useProgram } = WebGL2RenderingContext.prototype;
    // It says how long a picture took it, or what a test would have it say, in milliseconds.
    WebGL2RenderingContext.prototype.getQueryParameter = function (query, what) {
      const said = getQueryParameter.call(this, query, what);
      return what === this.QUERY_RESULT && __ledge.takes ? __ledge.takes * 1e6 : said;
    };
    WebGL2RenderingContext.prototype.useProgram = function (program) {
      if (__ledge.losing) (__ledge.losing = false), this.getExtension("WEBGL_lose_context").loseContext();
      return useProgram.call(this, program);
    };
    WebGL2RenderingContext.prototype.getProgramParameter = function (program, what) {
      return !(what === 0x91b1 && __ledge.slow) && getProgramParameter.call(this, program, what);
    };
    for (const [name, by] of [["createTexture", 1], ["deleteTexture", -1]]) {
      const real = WebGL2RenderingContext.prototype[name];
      WebGL2RenderingContext.prototype[name] = function (...given) { __ledge.textures += by; return real.apply(this, given); };
    }
  })()`);
  // The song has to be pressed once to play, and then its tab goes out of sight.
  ids.song = await aer.openTab(site.origin + "/song");
  const song = await aer.page("/song");
  const start = await until("the song's button", () => song.eval(`document.readyState === "complete" && !!document.getElementById("sound").src && (r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }))(document.getElementById("start").getBoundingClientRect())`));
  // It lasts a minute, and the tests take longer.
  await song.eval("document.getElementById('sound').loop = true");
  await song.click(start.x, start.y);
  ids.front = await aer.openTab(site.origin + "/one");
  for (const [name, url] of [["flight", "https://www.flightaware.com/live/flight/BAW117"], ["parcel", "https://tools.usps.com/go/TrackConfirmAction?tLabels=1"], ["weather", "https://weather.com/weather/today/l/1"]]) ids[name] = await aer.openTab(url, true);
  for (const name of ["flight", "parcel", "weather"]) await until("what the page of the " + name + " says", () => inShell(`!!__t.sites[${quoted(ids[name])}]?.model`));
  await named("song", "First song", "img.live-art");
  await named("flight", "BA117");
});
after(() => closeAll(aer, web, site));

// Marks a card at the foot by the words on it, once it has all it is to have.
const named = (name, words, also = "div") => until("the card of the " + name, () => inShell(`(card => card && (card.setAttribute("data-${name}", ""), true))([...document.querySelectorAll(".live-card:not(.gone)")].find(c => c.innerText.includes(${quoted(words)}) && c.querySelector(${quoted(also)})))`));
const SONG = "[data-song]";
const isOpen = selector => inShell(`!!document.querySelector(${quoted(selector + ".open")})`);
const opens = selector => until(selector + " to open", () => isOpen(selector));
const look = selector => inShell(`__ledge.look(${quoted(selector)})`);
// When no more has been drawn for a while.
async function still() {
  let last = -1, same = 0;
  await until("the drawing to come to rest", async () => {
    const now = await inShell("__ledge.frames");
    same = now === last ? same + 1 : 0;
    last = now;
    return same > 2;
  });
}
const away = async () => {
  await move(700, 400);
  await until("everything to fold away", () => inShell(`!document.querySelector(".tab.open, .live-card.open")`));
  await sleep(700);
};
const needsChip = t => drawable || (t.skip("this browser has no graphics chip to draw with"), false);
const setting = async (label, value) => {
  await inShell(`document.querySelector('[aria-label="Settings"]').click()`);
  await until("the settings", () => inShell(`!!document.querySelector(".settings")`));
  await inShell(`[...document.querySelector('.setting[aria-label=${quoted(label)}]').querySelectorAll("button")].find(b => b.textContent === ${quoted(value)}).click()`);
  await inShell(`document.querySelector(".settings").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await until("the settings to go", () => inShell(`!document.querySelector(".settings")`));
};
const HALF_WAY = 0.45; // of the ledge's width: where a plane begins that is half way
const near = (a, b, by) => assert.ok(Math.abs(a - b) < by, `${a} is not about ${b}`);
// How far paper reaches up from the foot of the ledge, in one part of the width or anywhere.
const over = ({ tall, tops }, part) => tall - 16 - (part === undefined ? Math.min(...tops) : tops[part]);
// The ledge begins and ends with the words under it.
async function asWideAsWords(selector) {
  const { from, to } = await look(selector);
  const words = await inShell(`((canvas, line) => [line.firstElementChild.getBoundingClientRect().left, line.lastElementChild.getBoundingClientRect().right].map(x => (x - canvas.left) / canvas.width))(document.querySelector(${quoted(selector + " .ledge canvas")}).getBoundingClientRect(), document.querySelector(${quoted(selector + " .panel-line")}))`);
  near(from, words[0], 0.02);
  near(to, words[1], 0.02);
}

test("a plane goes along its route as far as the flight is, and later on from there", async t => {
  if (!needsChip(t)) return;
  // The ink on the route ends where the plane begins, which is half way and hides the end of it.
  const open = async () => {
    await inShell("(__ledge.seen = [], 0)");
    await aer.hover(rowOf("flight") + " .tab-name");
    await opens(rowOf("flight"));
    await still();
    const seen = await inShell("__ledge.seen");
    await inShell("(__ledge.seen = null, 0)");
    return seen.map(it => it.ink);
  };
  const first = await open();
  const there = await look(rowOf("flight"));
  assert.ok(there.paper > 0.04, "hardly anything is drawn: " + quoted(there));
  near(there.ink, HALF_WAY, 0.03);
  assert.ok(over(there) > 40, "no wing is over the route: " + quoted(there.tops));
  assert.ok(Math.min(...first) < 0.2, "it was there from the start: " + quoted(first));
  await asWideAsWords(rowOf("flight"));
  await away();
  const again = await open();
  assert.ok(again.length > 5 && Math.min(...again) > HALF_WAY - 0.1, "it set out from the gate again: " + quoted(again));
  await away();
  // The flight's card at the foot has the same.
  await aer.hover("[data-flight] .live-title");
  await opens("[data-flight]");
  await still();
  near((await look("[data-flight]")).ink, HALF_WAY, 0.03);
  await away();
});

test("a plane stands on the ledge before it leaves and once it has landed", async t => {
  if (!needsChip(t)) return;
  const tab = await aer.page("flightaware.com");
  const say = async (more, at) => {
    await tab.eval(`(document.querySelector("script").textContent = ${quoted("var trackpollBootstrap = " + quoted({ version: "2.24", flights: { "BAW117-1": { ...FLIGHT, ...more } } }) + ";")}, 0)`);
    await until("the page to say so", async () => Math.abs((await inShell(`__t.sites[${quoted(ids.flight)}]?.model?.at ?? -1`)) - at) < 0.1);
  };
  for (const [more, at, ink, tail] of [
    [{ gateDepartureTimes: { scheduled: minutes(50) }, takeoffTimes: { scheduled: minutes(60) } }, 0, 0, 3],
    [{ landingTimes: { actual: minutes(-9) }, gateArrivalTimes: { scheduled: minutes(90), actual: minutes(-2) } }, 1, 0.885, 21],
  ]) {
    await say(more, at);
    await aer.hover(rowOf("flight") + " .tab-name");
    await opens(rowOf("flight"));
    await still();
    const seen = await look(rowOf("flight"));
    near(seen.ink, ink, 0.03);
    // It is level there, and between the ends of the ledge: nothing of it is past them, or below.
    near(over(seen, tail), 15, 2);
    assert.ok(seen.low < seen.tall - 15, `at ${at} it goes through the ledge, down to ${seen.low} of ${seen.tall}`);
    await asWideAsWords(rowOf("flight"));
    await away();
  }
  await say({}, 0.5);
});
test("the line along the ledge ends where the parcel is", async t => {
  if (!needsChip(t)) return;
  await aer.hover(rowOf("parcel") + " .tab-name");
  await opens(rowOf("parcel"));
  await still();
  const { ink } = await look(rowOf("parcel"));
  near(ink, 0.67, 0.02);
  await away();
});

test("the record is out of its sleeve while the song plays", async t => {
  if (!needsChip(t)) return;
  // The cover is there once: small beside the name, or on the ledge, and then the name goes to the edge.
  const beside = () => inShell(`((art, name, line) => [Math.round(art.width), Math.round(name.left - line.left)])(...["img.live-art", ".live-title", ".live-line"].map(what => document.querySelector(${quoted(SONG)}).querySelector(what).getBoundingClientRect()))`);
  assert.equal((await beside())[0], 33);
  await aer.hover(SONG + " .live-title");
  await opens(SONG);
  await still();
  const [art, name] = await beside();
  assert.ok(art < 6 && Math.abs(name) < 6, `the small one is ${art} wide, and the name ${name} from where the line begins`);
  assert.equal(await inShell(`document.querySelectorAll(${quoted(SONG + ` [aria-label="Position"]`)}).length`), 1, "opened, it has a second line to be dragged");
  const playing = await look(SONG);
  assert.ok(playing.red > 0.1, "the sleeve is not the song's: " + quoted(playing));
  assert.ok(playing.dark > 0.03, "there is no record beside it: " + quoted(playing));
  // The hand stays where it is: a song also stops by itself.
  const press = name => inShell(`document.querySelector(${quoted(SONG + ` [aria-label="${name}"]`)}).click()`);
  await press("Pause");
  await until("the record to go back in", async () => (await look(SONG)).dark < 0.004);
  await press("Play");
  await until("the record to come out again", async () => (await look(SONG)).dark > 0.03);
  // The next song has a sleeve of its own, and the one after it is the first again.
  for (const red of [false, true]) {
    await still();
    await press("Next");
    await until("the other sleeve", async () => (await look(SONG)).red > 0.1 === red);
  }
  await away();
  assert.equal((await beside())[0], 33);
});

test("a film stands there in its own shape, and lights the paper", async t => {
  if (!needsChip(t)) return;
  const id = await aer.openTab(site.origin + "/two?film", true);
  // The same film, as wide as it is, and as many sites give it: 4 by 3, with a black bar over it and one under.
  for (const [name, height, bar] of [["wide", 180, 0], ["barred", 240, 30]]) {
    const artwork = await inShell(`(() => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: ${height} }), pen = canvas.getContext("2d");
      pen.fillRect(0, 0, 320, ${height});
      pen.fillStyle = "red";
      pen.fillRect(0, ${bar}, 320, 180);
      return canvas.toDataURL();
    })()`);
    await inShell(`aerBridge.emit("media:update", ${quoted({ id, media: { capturing: [], playing: true, controllable: true, video: true, rate: 1, title: "A " + name + " film", artwork, can: ["play", "pause"] } })})`);
    await named(name, "A " + name + " film", "img.live-art");
    await aer.hover(`[data-${name}] .live-title`);
    await opens(`[data-${name}]`);
    await still();
    const film = await look(`[data-${name}]`);
    near(film.shape, 1.72, 0.06);
    // The paper by itself is a little blue.
    assert.ok(film.red > 0.25 && film.warm > -0.004, "it gives no light: " + quoted(film));
    await away();
  }
  await inShell(`document.querySelector(${quoted(`.tab[data-id="${id}"] .tab-close`)}).click()`);
  await until("its tab to go", () => inShell(`!document.querySelector(${quoted(`.tab[data-id="${id}"]`)}) && ![...document.querySelectorAll(".live-card")].some(card => card.innerText.includes("barred film"))`));
});

test("the sun stands where it is at the hour the hand goes to", async t => {
  if (!needsChip(t)) return;
  const line = n => rowOf("weather") + ` .panel-line:nth-of-type(${n + 2})`;
  const sunAt = async n => {
    await aer.hover(n === undefined ? rowOf("weather") + " .tab-name" : line(n));
    await sleep(200);
    await still();
    return { ...(await look(rowOf("weather"))), on: await inShell(`document.querySelector(".panel-line.on")?.innerText.replace(/\\s+/g, " ") ?? ""`) };
  };
  await aer.hover(rowOf("weather") + " .tab-name");
  await opens(rowOf("weather"));
  const said = await inShell(`__t.sites[${quoted(ids.weather)}].model`);
  assert.deepEqual([said.sun, Math.floor(said.hours[0][0]), said.hours.slice(1).map(([hour]) => hour)], [[7, 17], 8, [10, 16, 22]]);
  const now = await sunAt();
  assert.equal(now.on, "");
  assert.ok(now.sun < 0.36, "it is early, and the sun is not on the left: " + quoted(now));
  const later = await sunAt(2);
  assert.match(later.on, /^4 pm/);
  assert.ok(later.sun > 0.68, "it is late, and the sun is not on the right: " + quoted(later));
  // At night it is the moon, a third of the way over: a crescent, and less of it than of the sun.
  const [morning, night] = [await sunAt(1), await sunAt(3)];
  assert.deepEqual([morning.on.slice(0, 5), night.on.slice(0, 5)], ["10 am", "10 pm"]);
  near(night.sun, 0.4, 0.05);
  assert.ok(morning.sky > now.sky * 2.5, `under clouds there is ${morning.sky} in the sky, and under none ${now.sky}`);
  assert.ok(night.sky > 0 && night.sky < now.sky * 0.6, `there is ${night.sky} of the moon, and ${now.sky} of the sun`);
  // The line under the hours is about the day, so it is now again. So it is with the hand on none of them.
  const day = await sunAt(4);
  assert.deepEqual([day.on, day.sun < 0.36], ["", true]);
  assert.ok((await sunAt(2)).sun > 0.6);
  assert.ok((await sunAt()).sun < 0.36, "the hour stayed, though the hand has gone from it");
  await away();
});

test("nothing more is drawn once all is still, and what is folded away leaves nothing behind", async t => {
  if (!needsChip(t)) return;
  await away();
  assert.equal(await inShell("__ledge.textures"), 0, "something was left behind before this");
  await aer.hover(rowOf("parcel") + " .tab-name");
  await opens(rowOf("parcel"));
  await still();
  const frames = await inShell("__ledge.frames");
  await sleep(900);
  assert.equal(await inShell("__ledge.frames"), frames, "it goes on drawing");
  assert.ok((await inShell("__ledge.textures")) > 0);
  // The eye goes with the pointer, and comes to rest with it. One movement is enough, after all has been still.
  const at = await aer.hover(rowOf("parcel") + " .tab-name");
  await still();
  const before = await inShell("__ledge.frames");
  await move(at.x + 60, at.y);
  await until("it to be drawn from there", async () => (await inShell("__ledge.frames")) > before);
  await still();
  await away();
  await until("everything to be given back", async () => (await inShell("__ledge.textures")) === 0);
});

test("a slow chip is given less to do in each frame, and has it come clean over more of them", async t => {
  if (!needsChip(t) || !(await inShell(`!!new OffscreenCanvas(1, 1).getContext("webgl2").getExtension("EXT_disjoint_timer_query_webgl2")`))) return;
  const framesWhen = async takes => {
    await away();
    const before = await inShell(`(__ledge.takes = ${takes}, __ledge.frames)`);
    await aer.hover(rowOf("parcel") + " .tab-name");
    await opens(rowOf("parcel"));
    await still();
    return (await inShell("__ledge.frames")) - before;
  };
  // Twice, as the first time begins with what the chip could do before.
  await framesWhen(0.2);
  const quick = await framesWhen(0.2);
  await framesWhen(200);
  const slow = await framesWhen(200);
  await inShell("(__ledge.takes = 0, 0)");
  assert.ok(slow > quick + 100, `it took ${quick} frames on a quick chip and ${slow} on a slow one`);
  await away();
});

test("where less motion is asked for, everything stands in its place at once", async t => {
  if (!needsChip(t)) return;
  await like({ name: "prefers-reduced-motion", value: "reduce" });
  await away();
  // Seen at the end of its way before, so it is made to come from elsewhere: a page it has not been on.
  await (await aer.page("flightaware.com")).eval(`history.replaceState(null, "", "/live/flight/BAW117/history")`);
  await until("the tab to be at the other address", () => inShell(`__t.updates[${quoted(ids.flight)}]?.url.endsWith("/history")`));
  await until("what the page says there", () => inShell(`!!__t.sites[${quoted(ids.flight)}]?.model`));
  await inShell("(__ledge.seen = [], 0)");
  await aer.hover(rowOf("flight") + " .tab-name");
  await opens(rowOf("flight"));
  await still();
  const seen = await inShell("__ledge.seen");
  await inShell("(__ledge.seen = null, 0)");
  assert.ok(seen.length > 0);
  for (const { ink } of seen) near(ink, HALF_WAY, 0.03);
  await like();
  await away();
});

test("what comes to lie under a hand at rest does not open, and one thing is open at a time", async () => {
  // Rows with nothing to say, for the hand to be over once the others have slid.
  const plain = [];
  for (const n of [1, 2, 3]) plain.push(await aer.openTab(site.origin + "/two?" + n, true));
  const bare = async () => {
    const at = await inShell(`(side => { const r = side.getBoundingClientRect(), x = r.x + r.width / 2; for (let y = r.bottom - 6; y > r.y; y -= 5) { const el = document.elementFromPoint(x, y); if (side.contains(el) && !el.closest("[data-rest]")) return { x, y }; } })(document.querySelector(".sidebar"))`);
    await move(at.x, at.y);
  };
  await aer.hover(rowOf("flight") + " .tab-name");
  await opens(rowOf("flight"));
  await sleep(600);
  // The flight folds away, and the list slides up under the hand by as much.
  const at = await aer.hover(rowOf("parcel") + " .tab-name");
  await opens(rowOf("parcel"));
  assert.equal(await isOpen(rowOf("flight")), false);
  await sleep(900);
  const under = await inShell(`document.elementFromPoint(${at.x}, ${at.y})?.closest("[data-rest]")?.dataset.rest ?? ""`);
  assert.ok([ids.weather, ...plain].includes(under), "no other row slid under the hand");
  assert.equal(await isOpen(rowOf("parcel")), true, "it closed, though the hand went nowhere");
  // Trembling is not going anywhere.
  for (const d of [2, 5, 3, 0]) await move(at.x + d, at.y + d).then(() => sleep(60));
  await sleep(900);
  assert.equal(await isOpen(rowOf("parcel")), true, "it closed as the hand trembled over another");
  // Nor does it close as the hand goes off over bare paper, for it is the card that went away from the hand.
  await bare();
  await sleep(900);
  assert.equal(await isOpen(rowOf("parcel")), true, "it closed before the hand had found it again");
  await aer.hover(rowOf("parcel") + " .tab-name");
  await sleep(100);
  await bare();
  await until("it to close", async () => !(await isOpen(rowOf("parcel"))));
  // One that opened above the last has not gone anywhere, and closes as soon as the hand goes off it.
  await aer.hover(rowOf("weather") + " .tab-name");
  await opens(rowOf("weather"));
  await sleep(600);
  const on = await aer.hover(rowOf("parcel") + " .tab-name");
  await opens(rowOf("parcel"));
  await sleep(600);
  await move(on.x + 2, on.y);
  await bare();
  await until("it to close again", async () => !(await isOpen(rowOf("parcel"))));
  // Going to another is going somewhere.
  await aer.hover(rowOf("parcel") + " .tab-name");
  await opens(rowOf("parcel"));
  await aer.hover(rowOf("weather") + " .tab-name");
  await opens(rowOf("weather"));
  assert.equal(await isOpen(rowOf("parcel")), false);
  await aer.hover(SONG + " .live-title");
  await opens(SONG);
  assert.equal(await inShell(`document.querySelectorAll(".tab.open, .live-card.open").length`), 1);
  await away();
});

test("an hour that slides under a hand at rest is not gone to", async () => {
  await aer.hover(rowOf("parcel") + " .tab-name");
  await opens(rowOf("parcel"));
  await sleep(600);
  const at = await aer.hover(rowOf("weather") + " .tab-name");
  await opens(rowOf("weather"));
  await sleep(900);
  const line = () => inShell(`document.elementFromPoint(${at.x}, ${at.y})?.closest(".panel-line")?.innerText.replace(/\\s+/g, " ") ?? ""`);
  const on = () => inShell(`document.querySelector(".panel-line.on")?.innerText.replace(/\\s+/g, " ") ?? ""`);
  // How far the list slides depends on whether there is a ledge, so it is slid on until an hour is under the hand.
  const by = await inShell(`(r => ${at.y} - r.y - r.height / 2)(document.querySelector(${quoted(rowOf("weather") + " .panel-line:nth-of-type(3)")}).getBoundingClientRect())`);
  await inShell(`(document.querySelector(${quoted(rowOf("flight"))}).style.marginTop = "${by}px", 0)`);
  await until("an hour to be under the hand", async () => /^\d+ [ap]m/.test(await line()));
  await sleep(500);
  assert.equal(await on(), "", "it was gone to by itself");
  // Windows also tells of a pointer that has not moved.
  await move(at.x, at.y);
  await sleep(200);
  assert.equal(await on(), "", "it was gone to by a hand that did not move");
  await move(at.x + 1, at.y);
  assert.equal(await until("the hour to be gone to", on), await line());
  await inShell(`(document.querySelector(${quoted(rowOf("flight"))}).style.marginTop = "", 0)`);
  await away();
});

test("what is held in a card holds it open", async () => {
  await aer.hover(SONG + " .live-title");
  await opens(SONG);
  await sleep(500);
  const at = await aer.hover(SONG + ` input[type="range"]`);
  await aer.shell.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", buttons: 1, clickCount: 1 });
  await move(700, at.y - 40, true);
  await sleep(900);
  assert.equal(await isOpen(SONG), true, "it closed while its scrubber was held");
  await aer.shell.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 700, y: at.y - 40, button: "left", buttons: 0, clickCount: 1 });
  await until("it to fold away once let go", async () => !(await isOpen(SONG)));
  await away();
});

test("along the top nothing unfolds", async () => {
  await setting("Tabs", "Across the top");
  const frames = await inShell("__ledge.frames");
  await aer.hover(rowOf("flight") + " .tab-name");
  await sleep(900);
  await aer.hover(".live-card:not(.gone) .live-go");
  await sleep(700);
  assert.deepEqual(await inShell(`[document.querySelectorAll(".tab.open, .live-card.open").length, __ledge.frames]`), [0, frames]);
  await setting("Tabs", "In a sidebar");
  await away();
});

test("shadows are clean at rest, and as good as clean while the pointer moves", async t => {
  if (!needsChip(t)) return;
  await away();
  // As much in every frame as is ever asked for, whatever this machine can do.
  await inShell("(__ledge.takes = 1, 0)");
  const at = await aer.hover(rowOf("parcel") + " .tab-name");
  await opens(rowOf("parcel"));
  await still();
  const rest = (await look(rowOf("parcel"))).grain;
  await inShell("(__ledge.seen = [], 0)");
  for (let n = 1; n <= 40; n++) await move(at.x + n * 1.5, at.y).then(() => sleep(12));
  const moving = (await inShell("__ledge.seen")).slice(10).map(it => it.grain).sort((a, b) => a - b);
  await inShell("(__ledge.seen = null, __ledge.takes = 0, 0)");
  // How far a pixel is from where the two before it lead, in 256ths. It is about 1.1 at rest and 1.4 in motion.
  const usual = moving[moving.length >> 1];
  assert.ok(rest < 1.5 && usual < 1.8, `the shadows are rough by ${rest} at rest, and by ${usual} as the pointer moves`);
  await away();
});

test("at night the paper is dark, and it gets dark on a ledge that is out too", async t => {
  if (!needsChip(t)) return;
  await aer.hover(rowOf("parcel") + " .tab-name");
  await opens(rowOf("parcel"));
  await still();
  const day = (await look(rowOf("parcel"))).light;
  await aer.shell.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await until("it to get dark", async () => (await look(rowOf("parcel"))).light < 0.6);
  await still();
  const night = (await look(rowOf("parcel"))).light;
  await aer.hover(rowOf("flight") + " .tab-name");
  await opens(rowOf("flight"));
  await still();
  const { bright } = await look(rowOf("flight"));
  await like();
  // What stands on it is paler than the ledge.
  assert.ok(day > 0.8 && night > 0.2 && night < 0.5, `by day the paper is ${day} light, and at night ${night}`);
  // And the way flown, which is a dark line by day, is a light one from its beginning.
  assert.ok(bright < 0.2, `what is light begins at ${bright}`);
  await away();
});

test("a panel grows as it first opens, and goes from one favourite's height to the next one's", async () => {
  // How tall it is, frame by frame.
  const heights = async (selector, over) => {
    await inShell(`(() => {
      const seen = (__ledge.tall = []);
      const look = () => __ledge.tall === seen && (seen.push(Math.round(document.querySelector(${quoted(selector)})?.getBoundingClientRect().height ?? 0)), requestAnimationFrame(look));
      look();
    })()`);
    await aer.hover(over);
    await opens(selector.replace(" .panel", ""));
    await sleep(900);
    return inShell(`(seen => (__ledge.tall = null, seen))(__ledge.tall)`);
  };
  const favourite = async (selector, word) => {
    const at = await aer.hover(selector);
    await aer.shell.click(at.x, at.y, "right");
    await until("the menu", () => inShell(`!!document.querySelector(".menu-layer button")`));
    await inShell(`[...document.querySelectorAll(".menu-layer button")].find(b => b.innerText === ${quoted(word)}).click()`);
    await until("the menu to go", () => inShell(`!document.querySelector(".menu-layer")`));
    await away();
  };
  const row = await heights(rowOf("flight") + " .panel", rowOf("flight") + " .tab-name");
  assert.ok(row.at(-1) > 60 && row.some(tall => tall > 0 && tall < row.at(-1) * 0.6), "it was there at once: " + row.join(" "));
  await away();
  for (const name of ["flight", "weather"]) await favourite(rowOf(name) + " .tab-name", "Add to favourites");
  const fav = name => `.fav[data-id="${ids[name]}"]`;
  const first = await heights(".fav-panel .panel", fav("flight"));
  assert.ok(first.some(tall => tall > 0 && tall < first.at(-1) * 0.6), "it was there at once: " + first.join(" "));
  const next = await heights(".fav-panel .panel", fav("weather"));
  assert.ok(next[0] === first.at(-1) && next.at(-1) !== next[0], "they are as tall as each other: " + next.join(" "));
  assert.ok(Math.min(...next) >= Math.min(next[0], next.at(-1)) - 1 && Math.max(...next) <= Math.max(next[0], next.at(-1)) + 1, "it hopped: " + next.join(" "));
  await away();
  for (const name of ["flight", "weather"]) await favourite(fav(name), "Remove from favourites");
});

test("a card is as it was where no models are wanted, or none can be drawn", async t => {
  const flat = async why => {
    await aer.hover(SONG + " .live-title");
    await opens(SONG);
    await sleep(400);
    assert.deepEqual(await inShell(`[!!document.querySelector(${quoted(SONG + " .live-picture img")}), !!document.querySelector(${quoted(SONG + " .ledge")})]`), [true, false], why);
    await aer.hover(rowOf("flight") + " .tab-name");
    await opens(rowOf("flight"));
    assert.deepEqual(await inShell(`[document.querySelectorAll(${quoted(rowOf("flight") + " .panel-line")}).length > 1, !!document.querySelector(${quoted(rowOf("flight") + " .ledge")})]`), [true, false], why);
    await away();
  };
  await setting("Paper models in the cards", "Off");
  await flat("they are turned off");
  await setting("Paper models in the cards", "On");
  if (!needsChip(t)) return;
  // The chip is reset while a ledge unfolds. The next to open has a new place to be drawn in, once
  // that is ready; one that was not as its card opened does not rise under the hand.
  const drawn = () => inShell(`!!document.querySelector(${quoted(SONG + " .ledge")})`);
  await aer.hover(rowOf("parcel") + " .tab-name");
  await opens(rowOf("parcel"));
  const [places, frames] = await inShell("[__ledge.places.length, __ledge.frames]");
  await inShell("(__ledge.slow = __ledge.losing = true, 0)");
  await sleep(300);
  assert.equal(await inShell("__ledge.losing"), false, "it had come to rest already");
  assert.deepEqual(await inShell("__ledge.wrong"), []);
  await away();
  await aer.hover(SONG + " .live-title");
  await opens(SONG);
  await inShell("(__ledge.slow = false, 0)");
  if (!(await drawn())) {
    // The card of what plays is drawn afresh every second.
    await sleep(1500);
    assert.equal(await drawn(), false, "it rose while it was being looked at");
    await away();
    await aer.hover(SONG + " .live-title");
    await opens(SONG);
  }
  await until("it to be drawn", async () => (await inShell("__ledge.frames")) > frames + 20);
  await still();
  assert.equal(await inShell("__ledge.places.length"), places + 1);
  assert.ok((await look(SONG)).red > 0.1, "there is nothing on the new one");
  await inShell(`(__ledge.none = true, __ledge.places.at(-1).getExtension("WEBGL_lose_context").loseContext(), 0)`);
  await sleep(300);
  await away();
  await flat("there is no chip");
  assert.ok(aer.alive(), "the browser exited: " + (aer.fatal() ?? "no reason in its log"));
});
