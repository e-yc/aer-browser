// The photograph behind a new tab (src/main/photo.ts, src/shell/newtab.tsx).
// The host program fetches the day's, and it lies there out of focus with whose
// it is; another is one press away; what came is there the next time with
// nothing asked for; and where none is to be had, or none is wanted, the
// painted place is there. The photographs come from a stand-in (../photos.mjs):
// no test asks anyone else for one.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Hosted, STAND_IN, closeAll, sleep, until } from "./harness.mjs";
import { page, startWeb } from "./web.mjs";
import { startPhotos } from "../photos.mjs";

const quoted = JSON.stringify;
let web;
let photos;
let aer;

const inShell = expression => aer.shell.eval(expression);
const shortcut = name => inShell(`aerBridge.emit("shortcut", ${quoted(name)})`);
const started = () => aer.start([], [...web.flags], { AER_GH: "aer-test-has-no-gh", AER_PHOTOS: photos.from });
// What lies behind the page: how many pictures, and of the one on top what it is, how it is shown and
// whether it came in over what was there; whose it is said to be; and how wide the place under it was painted.
const behind = () =>
  inShell(`(page => {
    const all = [...page.querySelectorAll(".newtab-pictures img")], top = all.at(-1);
    return {
      pictures: all.length,
      loaded: !!top && top.naturalWidth > 0,
      kind: top?.src.slice(0, 23) ?? "",
      size: top?.src.length ?? 0,
      filter: top ? getComputedStyle(top).filter : "",
      came: !!top?.classList.contains("coming"),
      pale: page.classList.contains("pale"),
      credit: page.querySelector(".newtab-credit")?.innerText ?? "",
      painted: page.querySelector(".newtab-backdrop").width,
      wide: Math.round(page.getBoundingClientRect().width),
    };
  })(document.querySelector(".newtab"))`);
const pictured = what => until(what, async () => (await behind()).loaded && (await behind()));
const dim = filter => Number(/brightness\(([\d.]+)\)/.exec(filter)?.[1]);
async function choose(word) {
  await aer.press(".newtab-cog");
  await until("the menu", () => inShell(`!!document.querySelector(".menu-layer button")`));
  const found = await inShell(`(item => (item?.click(), !!item))([...document.querySelectorAll(".menu-layer button")].find(b => b.innerText === ${quoted(word)}))`);
  assert.ok(found, `nothing in the menu says "${word}"`);
  await until("the menu to go", () => inShell(`!document.querySelector(".menu-layer")`));
}
const offered = async () => {
  await aer.press(".newtab-cog");
  await until("the menu", () => inShell(`!!document.querySelector(".menu-layer button")`));
  const words = await inShell(`[...document.querySelectorAll(".menu-layer button")].map(b => b.innerText)`);
  // A press beside it puts it away. Escape would too, and pressed a moment late would leave the page as well.
  await inShell(`document.querySelector(".menu-layer").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))`);
  await until("the menu to go", () => inShell(`!document.querySelector(".menu-layer")`));
  return words;
};
const setting = async (label, value) => {
  await inShell(`document.querySelector('[aria-label="Settings"]').click()`);
  await until("the settings", () => inShell(`!!document.querySelector(".settings")`));
  await inShell(`[...document.querySelector('.setting[aria-label=${quoted(label)}]').querySelectorAll("button")].find(b => b.textContent === ${quoted(value)}).click()`);
  await inShell(`document.querySelector(".settings").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await until("the settings to go", () => inShell(`!document.querySelector(".settings")`));
};

before(async () => {
  [web, photos] = await Promise.all([startWeb(), startPhotos()]);
  web.site("unsplash.com", url => page("A photograph" + url.pathname, "<h1>A photograph</h1>"));
  web.site("paper.example.com", () => page("The Paper", "<h1>The Paper</h1>"));
  // The first one is a while in coming.
  photos.how = "later";
  aer = new Hosted();
  await started();
  await aer.newTab();
});
after(() => {
  photos?.close();
  return closeAll(aer, web);
});

test("until the day's photograph has come the painted place lies there, and then it comes in over it, out of focus, with whose it is", async () => {
  await until("it to be asked for", () => photos.asked.length > 0);
  await sleep(400);
  const first = await behind();
  assert.deepEqual([first.pictures, first.credit], [0, ""]);
  assert.equal(first.painted, first.wide, "no place was painted meanwhile");
  photos.release();
  const shown = await pictured("the photograph");
  assert.equal(shown.kind, "data:image/jpeg;base64,");
  assert.equal(shown.came, true, "it was there all at once");
  assert.match(shown.filter, /blur\(/, "it is not out of focus: " + shown.filter);
  assert.ok(dim(shown.filter) < 1, "it is not dimmed for the writing: " + shown.filter);
  assert.match(shown.credit, /^Photograph by \S.+/);
  // It was asked for once, by its number and the size of a large screen.
  assert.equal(photos.asked.length, 1);
  const [asked] = photos.asked;
  assert.deepEqual([asked.width, asked.height], [2560, 1600]);
  assert.match(asked.id, /^\d+$/);
  for (const header of ["cookie", "referer", "authorization"]) assert.equal(asked.headers[header], undefined, header + " was sent");
  // The stand-in's photographs with an odd number are pale, and a pale one is dimmed more for the white writing.
  assert.equal(shown.pale, Number(asked.id) % 2 === 1);
  assert.ok(Math.abs(dim(shown.filter) / (shown.pale ? 0.68 : 0.86) - 1) < 0.2, "it is dimmed as the other kind is: " + shown.filter);
});

test("the next new tab has it at once, and nothing is asked for again", async () => {
  await aer.visit("https://paper.example.com/");
  await until("the page", async () => (await aer.tabs()).some(tab => tab.current && tab.text.includes("The Paper")));
  await shortcut("new-tab");
  await aer.newTab();
  const shown = await behind();
  assert.deepEqual([shown.pictures, shown.loaded, shown.came], [1, true, false], "it had to come in again");
  assert.equal(shown.painted, 300, "a place was painted under it for nothing");
  await sleep(600);
  assert.equal(photos.asked.length, 1);
  await aer.leaveNewTab();
});

test("another photograph is one press away, and comes in over the one before", async () => {
  await shortcut("new-tab");
  await aer.newTab();
  const before = await pictured("the photograph");
  assert.deepEqual(await offered(), ["Another photograph", "Show it sharp", "Use a picture of your own"]);
  // Every picture that lies there, from now on, to see one come in over the other.
  await inShell(`(window.__layers = [], new MutationObserver(() => __layers.push(document.querySelectorAll(".newtab-pictures img").length)).observe(document.querySelector(".newtab-pictures"), { childList: true }), 0)`);
  await choose("Another photograph");
  await until("another to be asked for", () => photos.asked.length === 2);
  assert.notEqual(photos.asked[1].id, photos.asked[0].id);
  // It comes in over the one before, which goes once the new one is all there. Two days' photographs can be alike
  // to look at, both dark or both pale, so it is the coming and going that says the other one is there.
  await until("the other photograph to come in over the one before, and that one to go", async () => (await inShell("__layers")).join() === "2,1");
  const shown = await behind();
  assert.deepEqual([shown.pictures, shown.loaded, shown.pale], [1, true, Number(photos.asked[1].id) % 2 === 1]);
  assert.match((await behind()).credit, /^Photograph by \S.+/);
  assert.equal((await behind()).size > 0 && (await behind()).kind, before.kind);
});

test("it is shown sharp for the asking, and its credit is the way to where it stands", async () => {
  await choose("Show it sharp");
  await until("it sharp", async () => !/blur\(/.test((await behind()).filter));
  assert.ok(dim((await behind()).filter) < 1, "sharp, it is not dimmed for the writing");
  assert.deepEqual((await offered())[1], "Show it out of focus");
  await choose("Show it out of focus");
  await until("it out of focus again", async () => /blur\(/.test((await behind()).filter));
  await aer.press(".newtab-credit");
  const tab = await until("the photograph's own page", async () => (await aer.tabs()).find(tab => tab.current && tab.text.includes("A photograph/photos/")));
  assert.match(tab.text, /A photograph\/photos\/[\w-]{6,}/);
});

test("what came is there when Aer is started again, and nothing is asked for", async () => {
  await shortcut("new-tab");
  await aer.newTab();
  const before = await pictured("the photograph");
  await sleep(2500); // the shell saves a moment after a change
  await aer.quit();
  assert.equal(aer.fatal(), null);
  await started();
  await shortcut("new-tab");
  await aer.newTab();
  const shown = await pictured("the photograph of last time");
  assert.deepEqual([shown.size, shown.credit, shown.pale], [before.size, before.credit, before.pale]);
  // The shell has it at once from what it keeps for itself. The stand-in's shell is at another address each
  // time it starts, and finds nothing kept there: it has the photograph from the host a moment later.
  if (!STAND_IN) assert.equal(shown.painted, 300, "a place was painted first, for the photograph to take the place of");
  // The host is asked which the day's is, and has it.
  await sleep(1500);
  assert.equal(photos.asked.length, 2);
});

test("with no way out the photograph stays as it is, and the person is told that no other came", async () => {
  photos.how = "badly";
  const before = await behind();
  await choose("Another photograph");
  await until("word that none came", async () => (await inShell(`document.querySelector(".note")?.innerText ?? ""`)) === "No other photograph could be fetched just now");
  assert.equal(photos.asked.length, 3);
  const shown = await behind();
  assert.deepEqual([shown.pictures, shown.size, shown.credit], [1, before.size, before.credit]);
  photos.how = "well";
});

test("a painted place is had for the asking, and then nothing is fetched", async () => {
  const before = await behind();
  await setting("Behind a new tab", "A painted place");
  await until("the place alone", async () => (await behind()).pictures === 0);
  const place = await behind();
  assert.equal(place.credit, "");
  assert.equal(place.painted, place.wide, "the place is not painted");
  assert.deepEqual(await offered(), ["Use a picture of your own", "Back to the photograph of the day"]);
  // Somewhere else and back: the next new tab asks for none either.
  await aer.visit("https://paper.example.com/");
  await until("the page", async () => (await aer.tabs()).some(tab => tab.current && tab.text.includes("The Paper")));
  await shortcut("new-tab");
  await aer.newTab();
  await sleep(700);
  assert.equal((await behind()).pictures, 0);
  assert.equal(photos.asked.length, 3);
  await choose("Back to the photograph of the day");
  const back = await pictured("the photograph again");
  assert.deepEqual([back.size, back.credit], [before.size, before.credit]);
  assert.equal(photos.asked.length, 3);
});

test("one who would have a painted place has nothing fetched, not even as Aer starts", async () => {
  await setting("Behind a new tab", "A painted place");
  await until("the place alone", async () => (await behind()).pictures === 0);
  await sleep(2500); // the shell saves a moment after a change
  await aer.quit();
  assert.equal(aer.fatal(), null);
  // With none kept, the host would have to fetch one to answer anybody who asked.
  const kept = path.join(aer.profile, "aer-host", "photos");
  assert.ok(fs.readdirSync(kept).some(name => name.endsWith(".jpg")), "nothing was kept there to begin with");
  fs.rmSync(kept, { recursive: true });
  const asked = photos.asked.length;
  await started();
  await shortcut("new-tab");
  await aer.newTab();
  await sleep(2500);
  const place = await behind();
  assert.deepEqual([place.pictures, place.credit], [0, ""]);
  assert.equal(place.painted, place.wide);
  assert.equal(photos.asked.length, asked, "a photograph was fetched for someone who wants none");
  // And one who would have a photograph again has the day's fetched then.
  await setting("Behind a new tab", "A photograph");
  await pictured("the photograph");
  assert.equal(photos.asked.length, asked + 1);
});
