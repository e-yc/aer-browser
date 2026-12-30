// What the shell is told about a tab that plays something or is in a call, and
// what its buttons do there. The song is a minute of silence, and the call has
// Chromium's own made-up camera and microphone, so nothing is heard or filmed.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Aer, Hosted, STAND_IN, closeAll, sleep, startSite, until } from "./harness.mjs";

let site;
let aer;
// The shell's own ids for the two tabs.
let song;
let call;

before(async () => {
  site = await startSite();
  aer = STAND_IN ? new Hosted() : new Aer(); // the stand-in is started by the host alone
  // Chromium's switch for allowing the camera unasked would also keep it from
  // noting what is being captured, so the call asks and is told yes. Nothing
  // goes to the machine's own sound, which can hold up both pages if it stalls.
  await aer.start([], ["--use-fake-device-for-media-stream", "--disable-audio-output"]);
});

after(() => closeAll(aer, site));

const up = () => assert.ok(aer.alive(), "the browser exited: " + (aer.fatal() ?? "no reason in its log"));
// What was last told about a tab: null if that was "nothing", undefined if it was never mentioned.
const told = id => aer.shell.eval(`__t.media["${id}"]`);
const heard = (what, id, wanted) =>
  until(what, async () => {
    const media = await told(id);
    return media && wanted(media) ? media : null;
  });
const act = (id, action, seconds) => aer.shell.eval(`aer.mediaAct("${id}", "${action}", ${seconds})`);
const near = (a, b, by = 1) => Math.abs(a - b) < by;

// A real press, since a page may not play anything before it has had one.
async function press(page, id) {
  await until("the page to finish loading", () => page.eval(`document.readyState === "complete"`));
  const at = await page.eval(`(() => { const r = document.getElementById("${id}").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await page.click(at.x, at.y);
}

// The colour a picture given as data has when the shell draws it.
const colourOf = picture =>
  aer.shell.eval(`(async () => {
    const image = new Image();
    image.src = ${JSON.stringify(picture)};
    await image.decode();
    const pen = new OffscreenCanvas(1, 1).getContext("2d");
    pen.drawImage(image, 0, 0, 1, 1);
    return [...pen.getImageData(0, 0, 1, 1).data];
  })()`);

test("a page with nothing to play is never mentioned", async () => {
  await aer.visit(site.origin + "/one");
  const { id } = await aer.tabNamed("Aer test one");
  await sleep(600);
  assert.equal(await told(id), undefined);
  up();
});

test("a song is told of once it plays: its name, its length, its buttons", async () => {
  await aer.visit(site.origin + "/song");
  const page = await aer.page("/song");
  await until("the song to load", () => page.eval("sound.readyState === 4"));
  song = (await aer.tabNamed("Aer test song")).id;
  await sleep(300);
  assert.equal(await told(song), undefined, "having buttons ready is not playing");
  await press(page, "start");
  const media = await heard("the song", song, m => m.playing && m.title === "First song" && m.duration);
  assert.equal(media.artist, "The Testers");
  assert.equal(media.album, "Harness");
  assert.equal(media.controllable, true);
  assert.equal(media.video, false);
  assert.equal(media.live, false);
  assert.equal(media.rate, 1);
  assert.ok(near(media.duration, 60), `a minute long, not ${media.duration}`);
  assert.deepEqual(media.capturing, []);
  for (const action of ["pause", "seek-to", "next-track"]) assert.ok(media.can.includes(action), `${action} is on offer`);
  assert.ok(!media.can.includes("previous-track"), "the page has no way back");
  up();
});

test("its artwork reaches the shell as data, in its own colours", async () => {
  const { artwork } = await heard("the artwork", song, m => m.artwork);
  assert.match(artwork, /^data:image\/jpeg;base64,/);
  const [red, , blue] = await colourOf(artwork);
  assert.ok(red > 200 && blue < 60, `red came out as ${red} red and ${blue} blue`);
});

test("the shell's buttons pause it, move it and play it", async () => {
  const page = await aer.page("/song");
  await act(song, "pause");
  await heard("the pause", song, m => !m.playing);
  assert.equal(await page.eval("sound.paused"), true);
  await act(song, "seek-to", 30);
  await heard("half a minute in", song, m => near(m.position, 30));
  await act(song, "seek-forward", 5);
  await heard("five seconds on", song, m => near(m.position, 35));
  await act(song, "seek-backward"); // ten seconds, unless told otherwise
  await heard("ten seconds back", song, m => near(m.position, 25));
  assert.ok(near(await page.eval("sound.currentTime"), 25));
  await act(song, "play");
  await heard("it to go on", song, m => m.playing);
  assert.equal(await page.eval("sound.paused"), false);
  up();
});

test("the next song brings its own name and picture", async () => {
  const { artwork } = await told(song);
  await act(song, "next-track");
  const media = await heard("the second song", song, m => m.title === "Second song" && m.artwork && m.artwork !== artwork);
  const [red, , blue] = await colourOf(media.artwork);
  assert.ok(blue > 200 && red < 60, `blue came out as ${red} red and ${blue} blue`);
  up();
});

test("a button for something not on offer does nothing", async () => {
  for (const [action, seconds] of [["previous-track"], ["hang-up"], ["nonsense"], ["seek-to"], ["seek-forward", 0]]) await act(song, action, seconds);
  await act("no-such-tab", "play");
  await sleep(500);
  const media = await told(song);
  assert.equal(media.title, "Second song");
  assert.equal(media.playing, true);
  up();
});

test("stopping puts the song away, and playing it again brings it back", async () => {
  await act(song, "stop");
  await until("nothing to be playing", async () => (await told(song)) === null);
  await act(song, "stop");
  await press(await aer.page("/song"), "start");
  await heard("the song again", song, m => m.playing);
  up();
});

test("a call is told of with what it captures and its own buttons", async () => {
  await aer.visit(site.origin + "/call");
  const page = await aer.page("/call");
  call = (await aer.tabNamed("Aer test call")).id;
  await press(page, "join");
  // The stand-in says yes by itself.
  if (!STAND_IN) {
    const asked = await until("the shell to be asked", () => aer.shell.eval(`__t.asks.find(a => a.what === "audio+video")`));
    await aer.shell.eval(`aer.answerPermission("${asked.ask}", true)`);
  }
  const media = await heard("the call", call, m => m.capturing.length === 2 && m.can?.includes("hang-up") && m.microphone && m.camera);
  assert.deepEqual(media.capturing, ["microphone", "camera"]);
  assert.equal(media.playing, true);
  assert.equal(media.controllable, false, "a call cannot be paused");
  await act(call, "toggle-microphone");
  await heard("the microphone to be off", call, m => m.microphone === false && m.camera);
  await act(call, "toggle-camera");
  await heard("the camera to be off", call, m => m.camera === false);
  up();
});

test("a shell that has just come up can ask what there is", async () => {
  await aer.shell.eval("(__t.media = {}), aer.askMedia()");
  await heard("the song", song, m => m.title === "Second song");
  await heard("the call", call, m => m.can.includes("hang-up"));
});

test("a card that nobody has opened works the song: pause, the next one, and where it is", async () => {
  // The call is in front, and the song is at the foot of the sidebar. All of it is there before a hand comes near.
  await aer.shell.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 300 });
  const card = `[...document.querySelectorAll(".live-card:not(.open)")].find(c => c.innerText.includes("Second song"))`;
  await until("the card, folded, with a line along it", () => aer.shell.eval(`!!${card}?.querySelector('[aria-label="Position"]')`));
  const places = await aer.shell.eval(`(() => {
    const card = ${card}, within = card.getBoundingClientRect();
    return Object.fromEntries(["Pause", "Next", "Position"].map(name => {
      const r = card.querySelector('[aria-label="' + name + '"]').getBoundingClientRect();
      return [name, r.width > 0 && r.height > 0 && r.top >= within.top && r.bottom <= within.bottom + 1 && r.right <= within.right && { x: r.x + r.width / 2, y: r.y + r.height / 2 }];
    }));
  })()`);
  for (const [name, at] of Object.entries(places)) assert.ok(at, `${name} is not to be seen on it`);
  const click = name => aer.shell.click(places[name].x, places[name].y);
  await click("Pause");
  await heard("the pause", song, m => !m.playing);
  await click("Position");
  await heard("the middle of it", song, m => near(m.position, m.duration / 2, 2));
  await click("Next");
  await heard("the other song", song, m => m.title === "First song");
  await aer.shell.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 300 });
  up();
});

test("hanging up ends the call and what is told of it", async () => {
  await act(call, "hang-up");
  await until("the call to be gone", async () => (await told(call)) === null);
  assert.equal(await (await aer.page("/call")).eval("document.title"), "Aer test call over");
  up();
});

test("closing the tab takes the song with it", async () => {
  assert.ok(await told(song));
  await aer.shell.eval(`aer.closeTab("${song}")`);
  await until("the song to be gone", async () => (await told(song)) === null);
  await sleep(500);
  up();
});

test("between two songs the card of what plays stays as it is, and goes a moment after the last song has", async () => {
  await aer.visit(site.origin + "/album");
  const page = await aer.page("/album");
  await until("the songs to load", () => page.eval("!!minute"));
  const album = (await aer.tabNamed("Aer test album")).id;
  await press(page, "start");
  await heard("the first song", album, m => m.playing && m.controllable && m.title === "First song");
  // Another tab in front, so that the song has its card at the foot of the sidebar.
  await aer.visit(site.origin + "/two");
  const card = `[...document.querySelectorAll(".live-card")].find(c => /(First|Second) song/.test(c.innerText))`;
  const there = () => aer.shell.eval(`(card => !!card && !card.classList.contains("gone"))(${card})`);
  await until("the card", there);
  // What the shell is told of the tab from here on, and how its card stands at every frame.
  await aer.shell.eval(`(() => {
    window.__album = { told: [], cards: [] };
    aer.onMedia(m => m.id === ${JSON.stringify(album)} && __album.told.push(m.media ? (m.media.controllable ? "works" : "nothing to work") + ": " + m.media.title : "nothing"));
    let last;
    (function look() {
      const card = ${card};
      const now = !card ? "no card" : (card.classList.contains("gone") ? "going: " : "") + (card.innerText.match(/(First|Second) song/)?.[0] ?? "?");
      if (now !== last) __album.cards.push((last = now));
      requestAnimationFrame(look);
    })();
  })()`);
  await act(album, "next-track");
  await heard("the second song", album, m => m.playing && m.controllable && m.title === "Second song");
  await sleep(700); // a card that was on its way out would be gone by now
  const seen = await aer.shell.eval("__album");
  // The page did put its player away in between, as a music site does: that is what this is about.
  assert.ok(seen.told.some(each => !each.startsWith("works")), "the tab was never without something to work: " + seen.told.join(" | "));
  assert.deepEqual(seen.cards, ["First song", "Second song"], "told: " + seen.told.join(" | "));
  // A song that is over, with no other coming, takes its card with it: not at once, in case one is, and not long after.
  await act(album, "stop");
  await until("nothing left to work", async () => !(await told(album))?.controllable);
  await sleep(900);
  assert.equal(await there(), true, "the card went at once");
  await until("the card to go", async () => !(await there()), 6000);
  up();
});

test("the browser's log holds no fatal error", async () => {
  await sleep(300);
  assert.equal(aer.fatal(), null);
});
