// What was begun and left before its end (src/shell/begun.ts, src/main/begun.ts):
// what is worth keeping of what a tab plays, under which address, when it is
// over, how a tab is put back where something was left, and the file it is all
// kept in. Run with `npm run test:begun`.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";

const load = async entry => {
  const { outputFiles } = await build({ entryPoints: [entry], bundle: true, write: false, format: "esm", platform: "node", logLevel: "error" });
  return import("data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64"));
};
const [shell, kept] = await Promise.all([load("src/shell/begun.ts"), load("src/main/begun.ts")]);

const folders = [];
const folder = () => folders[folders.push(fs.mkdtempSync(path.join(os.tmpdir(), "aer-begun-"))) - 1];
after(() => folders.forEach(made => fs.rmSync(made, { recursive: true, force: true })));

// A tab that plays, and what the watch says about it. Time is counted in seconds from a start.
const START = 1_800_000_000_000;
function watching(pictures = {}, kept = []) {
  const said = [];
  const urls = new Map();
  const watch = shell.begunWatch({
    known: url => kept.find(each => each.url === url),
    urlOf: id => urls.get(id),
    keep: one => said.push(["keep", one.url, one.title, Math.round(one.at), one.picture ?? ""]),
    drop: url => said.push(["drop", url]),
    seek: (id, seconds) => said.push(["seek", id, seconds]),
    small: async artwork => pictures[artwork],
  });
  const film = { controllable: true, playing: true, live: false, video: true, title: "A long film", artist: "Someone", site: "films.example", duration: 3600, position: 0, rate: 1, artwork: "", can: ["seek-to"], capturing: [] };
  return {
    said,
    watch,
    at: (id, url) => urls.set(id, url),
    hear: (id, seconds, media) => watch.heard(id, media && { ...film, ...media }, START + seconds * 1000),
    tick: seconds => watch.tick(START + seconds * 1000),
    last: () => said.at(-1),
  };
}

test("something long is kept once the person is a good way in, and told of again as it goes on", () => {
  const t = watching();
  t.at("a", "https://films.example/watch/1");
  t.hear("a", 0, { position: 0 });
  t.tick(15);
  assert.deepEqual(t.said, [], "the first seconds are not yet a place to come back to");
  t.tick(31);
  assert.deepEqual(t.last(), ["keep", "https://films.example/watch/1", "A long film", 31, ""]);
  t.tick(46);
  assert.deepEqual(t.last(), ["keep", "https://films.example/watch/1", "A long film", 46, ""]);
  // Paused, it stays where it is, and nothing is said twice.
  t.hear("a", 50, { position: 50, playing: false });
  const told = t.said.length;
  t.tick(65);
  t.tick(80);
  assert.equal(t.said.length, told);
  assert.deepEqual(t.last().slice(0, 4), ["keep", "https://films.example/watch/1", "A long film", 50]);
});

test("a song, a broadcast, a sound without buttons and a page that is no web page are not kept", () => {
  for (const [what, media, url] of [
    ["a song", { duration: 200, position: 100 }],
    ["a broadcast", { live: true, duration: undefined, position: 400 }],
    ["a sound of the page's own", { controllable: false, position: 400 }],
    ["something without a name", { title: "", position: 400 }],
    ["a file", { position: 400 }, "file:///films/one.mp4"],
  ]) {
    const t = watching();
    t.at("a", url ?? "https://films.example/watch/1");
    t.hear("a", 0, media);
    t.tick(20);
    t.hear("a", 40, { ...media, position: media.position + 40 });
    assert.deepEqual(t.said, [], what);
  }
});

test("played to its end, or to its credits, it is forgotten", () => {
  const t = watching();
  t.at("a", "https://films.example/watch/1");
  t.hear("a", 0, { position: 1000 });
  t.tick(10);
  assert.equal(t.last()[0], "keep");
  // An hour's film has more than its last half minute for credits.
  t.hear("a", 20, { position: 3500 });
  assert.deepEqual(t.last(), ["drop", "https://films.example/watch/1"]);
  const told = t.said.length;
  t.tick(40);
  assert.equal(t.said.length, told, "it was said once");
  assert.ok(shell.over(590, 600) && !shell.over(560, 600) && shell.over(3500, 3600) && !shell.over(3400, 3600));
});

test("a site that moves on to the next thing does not have the one taken for the other", () => {
  const t = watching();
  t.at("a", "https://films.example/watch/1");
  t.hear("a", 0, { position: 600 });
  t.tick(10);
  // The address changes first, while the film before still plays: it is kept under its own.
  t.at("a", "https://films.example/watch/2");
  t.hear("a", 20, { position: 620 });
  assert.deepEqual(t.last(), ["keep", "https://films.example/watch/1", "A long film", 620, ""]);
  // Then the next one's name comes. Nothing was said of the new address with the old film.
  t.hear("a", 21, { title: "Another film", duration: 1800, position: 0 });
  t.tick(30);
  assert.ok(!t.said.some(([, url, title]) => url === "https://films.example/watch/2" && title === "A long film"));
  t.tick(60);
  assert.deepEqual(t.last(), ["keep", "https://films.example/watch/2", "Another film", 39, ""]);
});

test("a site slow to say what the next thing is has what was said of it meanwhile taken back", () => {
  const t = watching();
  t.at("a", "https://films.example/watch/1");
  t.hear("a", 0, { position: 600 });
  t.at("a", "https://films.example/watch/2");
  t.hear("a", 10, { position: 610 });
  // Seven seconds on, the old film is still what is said to play at the new address.
  t.tick(17);
  assert.deepEqual(t.last(), ["keep", "https://films.example/watch/2", "A long film", 617, ""]);
  t.hear("a", 18, { title: "Another film", duration: 1800, position: 0 });
  assert.deepEqual(t.last(), ["drop", "https://films.example/watch/2"]);
});

test("when the tab closes, where it was is kept", () => {
  const t = watching();
  t.at("a", "https://films.example/watch/1");
  t.hear("a", 0, { position: 100 });
  t.tick(6);
  t.hear("a", 12, null);
  assert.deepEqual(t.last(), ["keep", "https://films.example/watch/1", "A long film", 112, ""]);
  const told = t.said.length;
  t.tick(40);
  assert.equal(t.said.length, told, "nothing plays there any more");
});

test("its picture is made small once, and told of when it is there", async () => {
  const t = watching({ "data:large": "data:small" });
  t.at("a", "https://films.example/watch/1");
  t.hear("a", 0, { position: 100, artwork: "data:large", playing: false });
  await new Promise(soon => setTimeout(soon, 20));
  t.hear("a", 6, { position: 100, artwork: "data:large", playing: false });
  assert.deepEqual(t.last(), ["keep", "https://films.example/watch/1", "A long film", 100, "data:small"]);
});

test("the address a thing is kept under is without the place some sites write into it", () => {
  for (const [given, kept] of [
    ["https://www.youtube.com/watch?v=abc&t=120s", "https://www.youtube.com/watch?v=abc"],
    ["https://www.youtube.com/watch?v=abc&list=xyz&start=30", "https://www.youtube.com/watch?v=abc&list=xyz"],
    ["https://youtu.be/abc?t=90", "https://youtu.be/abc"],
    ["https://www.twitch.tv/videos/123?t=1h2m3s", "https://www.twitch.tv/videos/123"],
    ["https://vimeo.com/123#t=90s", "https://vimeo.com/123"],
    // Elsewhere those names may mean anything, and so may what follows the "#".
    ["https://forum.example/viewtopic.php?t=4711", "https://forum.example/viewtopic.php?t=4711"],
    ["https://player.example/#/episode/12", "https://player.example/#/episode/12"],
  ])
    assert.equal(shell.addressOf(given), kept);
});

test("how much is left is said as a clock would", () => {
  for (const [at, length, words] of [[200, 600, "7 min left"], [0, 3600, "1 h left"], [600, 5400, "1 h 20 min left"], [590, 600, "1 min left"], [100, 7300, "2 h left"]]) assert.equal(shell.leftOf({ at, length }), words);
});

test("a tab opened to go on with something is put a little before where it was left, once it plays that thing", () => {
  const t = watching();
  t.at("a", "https://films.example/watch/1");
  t.watch.want("a", { at: 1200, length: 3600 }, START);
  // Something else plays first, as an advertisement does.
  t.hear("a", 1, { title: "Buy this", duration: 20, position: 0 });
  assert.deepEqual(t.said, []);
  t.hear("a", 22, { position: 0 });
  assert.deepEqual(t.last(), ["seek", "a", 1197]);
  // Once, and no more.
  t.hear("a", 23, { position: 5 });
  assert.equal(t.said.filter(([what]) => what === "seek").length, 1);
});

test("one that the site put there itself is left where it is, and so is one that cannot be moved", () => {
  for (const [what, media] of [["already there", { position: 1195 }], ["further on", { position: 2000 }], ["no way to move it", { position: 0, can: ["play", "pause"] }]]) {
    const t = watching();
    t.at("a", "https://films.example/watch/1");
    t.watch.want("a", { at: 1200, length: 3600 }, START);
    t.hear("a", 2, media);
    assert.ok(!t.said.some(([did]) => did === "seek"), what);
  }
  // After a few minutes it is no longer waited for.
  const t = watching();
  t.at("a", "https://films.example/watch/1");
  t.watch.want("a", { at: 1200, length: 3600 }, START);
  t.hear("a", 200, { position: 0 });
  assert.deepEqual(t.said, []);
});

test("come to by another way, something left further on the time before can be gone on with from there", () => {
  const kept = [{ url: "https://films.example/watch/1", title: "A long film", at: 1200, length: 3600 }];
  const t = watching({}, kept);
  t.at("a", "https://films.example/watch/1");
  t.hear("a", 0, { position: 0 });
  assert.deepEqual(t.watch.leftAt("a", START), { at: 1200, fresh: true });
  // It stays on offer while the person watches from the start, though what is kept moves along with them.
  t.tick(40);
  assert.deepEqual(t.last().slice(0, 4), ["keep", "https://films.example/watch/1", "A long film", 40]);
  assert.deepEqual(t.watch.leftAt("a", START + 40000), { at: 1200, fresh: false }, "it is put before the person only for a moment");
  t.watch.goOn("a");
  assert.deepEqual(t.last(), ["seek", "a", 1197]);
  assert.equal(t.watch.leftAt("a", START + 41000), undefined, "it is offered once");
  // Nothing is offered for what is already there, or past it, or for another thing at the same address.
  for (const [what, media] of [["nearly there", { position: 1180 }], ["past it", { position: 2000 }], ["another length", { position: 0, duration: 1800 }]]) {
    const other = watching({}, kept);
    other.at("a", "https://films.example/watch/1");
    other.hear("a", 0, media);
    assert.equal(other.watch.leftAt("a", START), undefined, what);
  }
  // One who gets there by watching is no longer offered it.
  const through = watching({}, kept);
  through.at("a", "https://films.example/watch/1");
  through.hear("a", 0, { position: 0 });
  through.hear("a", 10, { position: 1175 });
  assert.equal(through.watch.leftAt("a", START + 10000), undefined);
  through.hear("a", 20, { position: 0 });
  assert.equal(through.watch.leftAt("a", START + 20000), undefined, "it came back after they had been there");
});

test("what is kept is the last played first, a dozen of them, one for each address, and comes back after the program has ended", () => {
  const dir = folder();
  const store = kept.begun(dir);
  const one = n => ({ url: "https://films.example/watch/" + n, title: "Film " + n, site: "films.example", at: 100 + n, length: 3600, video: true });
  for (let n = 0; n < 14; n++) store.keep(one(n), START + n);
  assert.deepEqual(store.all(START + 20).map(each => each.title), Array.from({ length: 12 }, (_, n) => "Film " + (13 - n)));
  // The same address again takes its place at the front, and does not stand there twice.
  store.keep({ ...one(5), at: 900 }, START + 30);
  const now = store.all(START + 40);
  assert.deepEqual([now.length, now[0].title, now[0].at, now.filter(each => each.url === one(5).url).length], [12, "Film 5", 900, 1]);
  const again = kept.begun(dir).all(START + 50);
  assert.deepEqual(again, now);
  assert.deepEqual(fs.readdirSync(dir), ["begun.json"], "something was left lying beside it");
});

test("a telling without its picture does not lose the picture, and what says too little is not kept", () => {
  const store = kept.begun(folder());
  const film = { url: "https://films.example/watch/1", title: "Film", site: "films.example", at: 100, length: 3600, picture: "data:image/jpeg;base64,AAAA" };
  store.keep(film, START);
  store.keep({ ...film, at: 200, picture: undefined }, START + 1);
  assert.deepEqual([store.all(START + 2)[0].at, store.all(START + 2)[0].picture], [200, "data:image/jpeg;base64,AAAA"]);
  for (const [what, bad] of [
    ["no address", { ...film, url: "" }],
    ["not of the web", { ...film, url: "file:///film.mp4" }],
    ["no name", { ...film, title: " " }],
    ["further than its end", { ...film, at: 4000 }],
    ["no length", { ...film, length: 0 }],
    ["not a number", { ...film, at: "100" }],
  ]) {
    const empty = kept.begun(folder());
    empty.keep(bad, START);
    assert.deepEqual(empty.all(START), [], what);
  }
  // A picture that is no picture, or far too large, is left out and the rest kept.
  const picky = kept.begun(folder());
  picky.keep({ ...film, picture: "https://elsewhere.example/a.jpg" }, START);
  picky.keep({ ...film, url: film.url + "2", picture: "data:image/jpeg;base64," + "A".repeat(200000) }, START);
  assert.deepEqual(picky.all(START).map(each => each.picture), [undefined, undefined]);
});

test("one is forgotten by its address, all of them at once, and each by itself after a month", () => {
  const dir = folder();
  const store = kept.begun(dir);
  const one = (n, when) => store.keep({ url: "https://films.example/watch/" + n, title: "Film " + n, site: "films.example", at: 100, length: 3600 }, when);
  one(1, START);
  one(2, START + 86400000);
  store.drop("https://films.example/watch/1");
  assert.deepEqual(store.all(START + 86400001).map(each => each.title), ["Film 2"]);
  one(3, START + 20 * 86400000);
  assert.deepEqual(kept.begun(dir).all(START + 32 * 86400000).map(each => each.title), ["Film 3"], "the one of a month ago is still there");
  store.clear();
  assert.deepEqual([store.all(START), kept.begun(dir).all(START)], [[], []]);
});

test("a file that cannot be read is nothing kept, and the next thing is kept all the same", () => {
  const dir = folder();
  fs.writeFileSync(path.join(dir, "begun.json"), "{ not what it should be");
  const store = kept.begun(dir);
  assert.deepEqual(store.all(START), []);
  store.keep({ url: "https://films.example/watch/1", title: "Film", site: "films.example", at: 100, length: 3600 }, START);
  assert.equal(kept.begun(dir).all(START + 1).length, 1);
});
