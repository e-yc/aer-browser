// What was begun and left before its end (src/shell/begun.ts), in the browser:
// a long talk listened to a good way in stands on the page a new tab opens on,
// with how much of it is left; a press opens it again and it goes on from where
// it was; played to its end it is forgotten; and it can be forgotten, or not
// kept at all. The talk is ten minutes of silence.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Hosted, STAND_IN, closeAll, silence, sleep, square, until } from "./harness.mjs";
import { page, startWeb } from "./web.mjs";

const quoted = JSON.stringify;
let web;
let aer;

const inShell = expression => aer.shell.eval(expression);
const shortcut = name => inShell(`aerBridge.emit("shortcut", ${quoted(name)})`);
const started = () => aer.start([], [...web.flags, "--disable-audio-output"], { AER_GH: "aer-test-has-no-gh" });

// A talk: what it is called, and whether its player is part of the page or only of its program.
const talk = (title, inPage = true) =>
  page(
    title,
    `<h1>${title}</h1><button id="start" style="position:fixed;left:40px;top:40px;width:120px;height:40px">Play</button>${inPage ? '<audio id="sound"></audio>' : ""}<script>
      ${inPage ? "" : "window.sound = new Audio();"}
      navigator.mediaSession.metadata = new MediaMetadata({ title: ${quoted(title)}, artist: "The Long Talks", artwork: [{ src: "/cover.png", sizes: "96x96", type: "image/png" }] });
      start.onclick = () => sound.play();
      fetch("/ten-minutes.wav").then(answer => answer.blob()).then(all => (sound.src = URL.createObjectURL(all)));
    </script>`,
  );
// A square of one colour, as its picture.
const COVER = square(40, 90, 160);

/** What the page a new tab opens on offers to go on with. */
const offered = () =>
  inShell(`[...document.querySelectorAll(".newtab-going")].filter(each => each.getBoundingClientRect().width > 0).map(each => ({
    name: each.querySelector(".newtab-going-name").innerText,
    left: each.querySelector(".newtab-going-left").innerText,
    far: Number(each.querySelector(".newtab-far").getAttribute("aria-valuenow")),
    picture: (each.querySelector("img")?.naturalWidth ?? 0) > 0,
  }))`);
// Whatever goes wrong in the shell from here on.
const watchForFaults = () =>
  inShell(`(() => {
    window.__wrong = [];
    addEventListener("error", e => __wrong.push(e.message));
    addEventListener("unhandledrejection", e => __wrong.push(String(e.reason)));
  })()`);
const newTab = async () => {
  await shortcut("new-tab");
  await aer.newTab();
};
/** Opens a talk, starts it by a press, puts it at a place and stops it there after a while. */
async function listen(address, place, { stop = true, wait = 5600 } = {}) {
  await aer.openTab("https://" + address);
  const target = await aer.page(address);
  await until("the talk to load", () => target.eval("sound.readyState === 4"));
  await sleep(300);
  await target.click(100, 60);
  await until("it to play", () => target.eval("!sound.paused && sound.currentTime > 0"));
  await target.eval(`sound.currentTime = ${place}`);
  // What plays and where it plays have to be seen together for a while before the one is kept under the other.
  await sleep(wait);
  if (stop) await target.eval("sound.pause()");
  return target;
}
const closeTab = async target => {
  await target.send("Page.close").catch(() => {});
  await sleep(400);
};
async function choose(selector, word) {
  const at = await aer.hover(selector);
  await aer.shell.click(at.x, at.y, "right");
  await until("the menu", () => inShell(`!!document.querySelector(".menu-layer button")`));
  const found = await inShell(`(item => (item?.click(), !!item))([...document.querySelectorAll(".menu-layer button")].find(b => b.innerText === ${quoted(word)}))`);
  assert.ok(found, `nothing in the menu says "${word}"`);
  await until("the menu to go", () => inShell(`!document.querySelector(".menu-layer")`));
}
const setting = async (label, value) => {
  await inShell(`document.querySelector('[aria-label="Settings"]').click()`);
  await until("the settings", () => inShell(`!!document.querySelector(".settings")`));
  await inShell(`[...document.querySelector('.setting[aria-label=${quoted(label)}]').querySelectorAll("button")].find(b => b.textContent === ${quoted(value)}).click()`);
  await inShell(`document.querySelector(".settings").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await until("the settings to go", () => inShell(`!document.querySelector(".settings")`));
};

before(async () => {
  web = await startWeb();
  const sound = silence(600);
  web.site("talks.example.com", url => (url.pathname === "/ten-minutes.wav" ? { type: "audio/wav", body: sound } : url.pathname === "/cover.png" ? { type: "image/png", body: COVER } : talk(url.pathname === "/rivers" ? "How rivers find the sea" : url.pathname === "/hidden" ? "A talk with no player to see" : "Talk " + url.pathname.slice(1), url.pathname !== "/hidden")));
  aer = new Hosted();
  await started();
  await aer.newTab();
  await watchForFaults();
});
after(() => closeAll(aer, web));

test("a talk listened to a good way in stands on a new tab's page, with how much of it is left", async () => {
  assert.deepEqual(await offered(), [], "something is offered before anything was played");
  const target = await listen("talks.example.com/rivers", 200);
  await newTab();
  const [one, ...more] = await until("it to be offered", async () => (now => now.length && now)(await offered()));
  assert.deepEqual(more, []);
  assert.equal(one.name, "How rivers find the sea");
  // Stopped a few seconds after 200 of 600: seven minutes are left, and a third is done.
  assert.equal(one.left, "7 min left");
  assert.ok(one.far >= 33 && one.far <= 36, "its line says " + one.far + " of a hundred");
  await until("its picture", async () => (await offered())[0]?.picture);
  // What plays this minute is in its card at the foot of the sidebar, and is not offered here as well.
  await target.eval("sound.play()");
  await until("it to be gone while it plays", async () => (await offered()).length === 0);
  await target.eval("sound.pause()");
  await until("it to be back", async () => (await offered()).length === 1);
  await aer.leaveNewTab();
  await closeTab(target);
});

test("a press opens it again, and it goes on from a little before where it was left", async () => {
  await newTab();
  await until("it to be offered", async () => (await offered()).length === 1);
  const before = (await aer.tabs()).length;
  await aer.press(".newtab-going");
  await until("its tab", async () => (await aer.tabs()).length === before + 1);
  const target = await aer.page("talks.example.com/rivers");
  // Nobody pressed anything in the page: it was started for the person, where they had left it.
  const at = await until("it to play from there", () => target.eval("!sound.paused && sound.currentTime > 190 && sound.currentTime"));
  assert.ok(at < 215, "it plays from " + at);
  assert.equal(await inShell(`!document.querySelector(".newtab")`), true, "the page a new tab opens on is still there");
  await target.eval("sound.pause()");
  await closeTab(target);
});

test("played to its end, a talk is forgotten", async () => {
  await newTab();
  assert.ok((await offered()).some(one => one.name === "How rivers find the sea"));
  const target = await listen("talks.example.com/rivers", 585);
  await newTab();
  await until("it to be gone", async () => !(await offered()).some(one => one.name === "How rivers find the sea"));
  await aer.leaveNewTab();
  await closeTab(target);
});

test("a talk whose player the page does not show is put at its place once the person starts it", { skip: STAND_IN && "the stand-in hears only of players that are part of their page" }, async () => {
  await closeTab(await listen("talks.example.com/hidden", 300));
  await newTab();
  await until("it to be offered", async () => (await offered()).some(one => one.name === "A talk with no player to see"));
  await aer.press(".newtab-going");
  const target = await aer.page("talks.example.com/hidden");
  await until("the talk to load", () => target.eval("sound.readyState === 4"));
  await sleep(1200);
  assert.equal(await target.eval("sound.paused"), true, "it was started though nothing of it is in the page");
  await target.click(100, 60);
  const place = await until("it to be put at its place", () => target.eval("sound.currentTime > 280 && sound.currentTime"));
  assert.ok(place < 320, "it plays from " + place);
  await target.eval("sound.pause()");
  await closeTab(target);
});

test("come to by another way, its card offers to go on from where it was left", async () => {
  await closeTab(await listen("talks.example.com/sixth", 300));
  // Opened as any page is, it starts from the beginning.
  await aer.openTab("https://talks.example.com/sixth");
  const target = await aer.page("talks.example.com/sixth");
  await until("the talk to load", () => target.eval("sound.readyState === 4"));
  await sleep(300);
  await target.click(100, 60);
  await until("it to play", () => target.eval("!sound.paused && sound.currentTime > 0"));
  // What plays in the tab in front has no card: but for a moment it has one, with the way further on.
  const card = '.live-card:not(.gone)';
  const word = await until("the offer in its card", () => inShell(`document.querySelector(${quoted(card + " .live-word")})?.innerText`));
  assert.match(word, /^From 5:0\d$/);
  assert.match(await inShell(`document.querySelector(${quoted(card + " .live-word")}).title`), /^Go on from 5:0\d, where you left it$/);
  await aer.press(card + " .live-word");
  const place = await until("it to be there", () => target.eval("sound.currentTime > 290 && sound.currentTime"));
  assert.ok(place < 320, "it plays from " + place);
  // Taken up, the offer is gone, and with it the card of what is in front.
  await until("the card to be gone", () => inShell(`!document.querySelector(${quoted(card)})`));
  await target.eval("sound.pause()");
  await closeTab(target);
});

test("one can be forgotten by itself, and nothing is kept for one who would not have it", async () => {
  await closeTab(await listen("talks.example.com/second", 100));
  await closeTab(await listen("talks.example.com/third", 300));
  await newTab();
  await until("the two of them", async () => (await offered()).length >= 2 && (await offered())[0].name === "Talk third");
  assert.deepEqual((await offered()).slice(0, 2).map(one => [one.name, one.left]), [["Talk third", "5 min left"], ["Talk second", "8 min left"]], "the last played is not the first");
  await choose(".newtab-going", "Forget this one");
  await until("the other to be first", async () => (await offered())[0]?.name === "Talk second");
  await setting("What you left unfinished", "Not kept");
  await until("none of them", async () => (await offered()).length === 0);
  await closeTab(await listen("talks.example.com/fourth", 100));
  await newTab();
  await sleep(600);
  assert.deepEqual(await offered(), []);
  // Wanted again, there is nothing from before: it was forgotten, not hidden.
  await setting("What you left unfinished", "Offered");
  await sleep(800);
  assert.deepEqual(await offered(), []);
});

test("what was left is there again after Aer has been closed and opened", async () => {
  await closeTab(await listen("talks.example.com/fifth", 100));
  assert.deepEqual(await inShell("__wrong"), []);
  await sleep(2500); // the shell saves a moment after a change
  await aer.quit();
  assert.equal(aer.fatal(), null);
  await started();
  await watchForFaults();
  await newTab();
  const kept = await until("what was kept", async () => (now => now.length && now)(await offered()));
  assert.deepEqual(kept.map(one => [one.name, one.left]), [["Talk fifth", "8 min left"]]);
  assert.equal(kept[0].picture, true, "its picture was not kept with it");
});

test("nothing went wrong in the shell", async () => {
  assert.deepEqual(await inShell("__wrong"), []);
  assert.ok(aer.alive(), "the browser exited: " + (aer.fatal() ?? "no reason in its log"));
});
