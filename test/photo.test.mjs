// The photographs behind a new tab (src/main/photo.ts): which one a day has,
// that it is fetched once and kept, what is said of the person in asking for it
// (nothing), and what there is with no way out to the network.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { DARK, PALE, startPhotos } from "./photos.mjs";

const { outputFiles } = await build({ entryPoints: ["src/main/photo.ts"], bundle: true, write: false, format: "esm", platform: "node", logLevel: "error" });
const photo = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64"));

const photos = await startPhotos();
const folders = [];
const folder = () => folders[folders.push(fs.mkdtempSync(path.join(os.tmpdir(), "aer-photos-"))) - 1];
after(() => {
  photos.close();
  for (const made of folders) fs.rmSync(made, { recursive: true, force: true });
});

// Noon on a day so many days after another.
const noon = (days = 0) => new Date(2026, 11, 25 + days, 12);
const today = photo.dayOf(noon());
const kept = dir => fs.readdirSync(dir).filter(name => name.endsWith(".jpg")).sort();
const pictureOf = given => Buffer.from(given.image.replace(/^data:image\/jpeg;base64,/, ""), "base64");

test("each day has another photograph, and none comes round again before all have been", () => {
  const all = Array.from({ length: photo.HOW_MANY }, (_, n) => photo.photoFor(today + n));
  assert.equal(new Set(all).size, photo.HOW_MANY);
  assert.equal(photo.photoFor(today + photo.HOW_MANY), all[0]);
  // Asking for another brings the next day's, and so on.
  for (const turn of [1, 2, 5]) assert.equal(photo.photoFor(today, turn), all[turn]);
  // A day is the person's own: it begins at their midnight, wherever they are.
  assert.equal(photo.dayOf(new Date(2026, 11, 25, 0, 0, 1)), today);
  assert.equal(photo.dayOf(new Date(2026, 11, 25, 23, 59, 59)), today);
  assert.equal(photo.dayOf(new Date(2026, 11, 26, 0, 0, 1)), today + 1);
  assert.ok(photo.photoFor(-3) > 0, "a day before the count began has none");
});

test("the day's is fetched once, as large as a large screen, and nothing is said of who asks", async () => {
  const dir = folder(), before = photos.asked.length;
  const first = await photo.photographs(dir, photos.from).of({ now: noon() });
  const id = photo.photoFor(today);
  assert.equal(first.id, String(id));
  assert.ok(first.by.length > 2, "nobody is named for it");
  assert.match(first.page, /^https:\/\/unsplash\.com\/photos\/[\w-]+$/);
  assert.ok(pictureOf(first).equals(id % 2 ? PALE : DARK), "what came is not what was sent");
  assert.deepEqual(kept(dir), [id + ".jpg"]);
  const [asked] = photos.asked.slice(before);
  assert.equal(photos.asked.length, before + 1);
  assert.deepEqual([asked.id, asked.width, asked.height], [String(id), 2560, 1600]);
  // No name, no place, nothing kept from a visit before, and not where the request came from.
  for (const header of ["cookie", "authorization", "referer", "origin", "from"]) assert.equal(asked.headers[header], undefined, header + " was sent");
  const said = JSON.stringify(asked.headers).toLowerCase() + asked.url.toLowerCase();
  for (const word of [os.userInfo().username, os.hostname()]) assert.ok(!word || !said.includes(word.toLowerCase()), "the request names the person or the computer");
});

test("one that is kept is not fetched again, and one the shell has is not sent again", async () => {
  const dir = folder();
  const all = photo.photographs(dir, photos.from);
  const first = await all.of({ now: noon() });
  const before = photos.asked.length;
  assert.deepEqual(await all.of({ now: noon() }), first);
  const again = await all.of({ now: noon(), have: first.id });
  assert.deepEqual(again, { id: first.id, by: first.by, page: first.page });
  // Nor by an Aer that was started anew, nor by two who ask at once.
  const later = photo.photographs(dir, photos.from);
  assert.deepEqual(await later.of({ now: noon() }), first);
  assert.equal(photos.asked.length, before);
  const [one, other] = await Promise.all([later.of({ now: noon(1) }), later.of({ now: noon(1) })]);
  assert.deepEqual(one, other);
  assert.equal(photos.asked.length, before + 1);
});

test("another is the one after, and the days that follow go on from there", async () => {
  const dir = folder();
  const all = photo.photographs(dir, photos.from);
  const first = await all.of({ now: noon() });
  const other = await all.of({ now: noon(), another: true, have: first.id });
  assert.equal(other.id, String(photo.photoFor(today, 1)));
  assert.ok(other.image, "it came without its picture");
  // It is the day's from then on, also for an Aer that is started anew.
  assert.equal((await all.of({ now: noon() })).id, other.id);
  const later = photo.photographs(dir, photos.from);
  assert.equal((await later.of({ now: noon() })).id, other.id);
  assert.equal((await later.of({ now: noon(1) })).id, String(photo.photoFor(today + 1, 1)));
  assert.equal((await later.of({ now: noon(), another: true })).id, String(photo.photoFor(today, 2)));
});

test("with no way out the last one stays, another is not to be had, and nothing that is no photograph is kept", async () => {
  const dir = folder();
  const all = photo.photographs(dir, photos.from);
  const first = await all.of({ now: noon() });
  for (const how of ["badly", "strangely"]) {
    photos.how = how;
    const fresh = photo.photographs(dir, photos.from);
    const before = photos.asked.length;
    assert.deepEqual(await fresh.of({ now: noon(1) }), first, "the last one is gone: " + how);
    // It is not asked for over and over while there is no way out.
    assert.deepEqual(await fresh.of({ now: noon(1), have: first.id }), { id: first.id, by: first.by, page: first.page });
    assert.equal(photos.asked.length, before + 1, "it was asked for again at once: " + how);
    // Whoever asks for another is answered at once, though, and told there is none.
    assert.equal(await fresh.of({ now: noon(1), another: true }), false);
    assert.equal(photos.asked.length, before + 2);
    assert.deepEqual(kept(dir), [first.id + ".jpg"]);
    assert.deepEqual(fs.readdirSync(dir).filter(name => !/^(\d+\.jpg|turn\.json)$/.test(name)), [], "something else was left there");
  }
  // With none kept either, there is none.
  assert.equal(await photo.photographs(folder(), photos.from).of({ now: noon() }), false);
  photos.how = "well";
  // Once there is a way out again, the day gets its own, and what was asked for in vain was not counted.
  const back = photo.photographs(dir, photos.from);
  assert.equal((await back.of({ now: noon(1) })).id, String(photo.photoFor(today + 1)));
});

test("no more are kept than a week has days, the latest among them", async () => {
  const dir = folder();
  const all = photo.photographs(dir, photos.from);
  const ids = [];
  for (let day = 0; day < 10; day++) {
    ids.push((await all.of({ now: noon(day) })).id);
    // Each is a day older than the next, though all were fetched in this moment.
    const when = new Date(Date.now() - (30 - day) * 86400000);
    fs.utimesSync(path.join(dir, ids.at(-1) + ".jpg"), when, when);
  }
  assert.deepEqual(kept(dir), ids.slice(-7).map(id => id + ".jpg").sort());
  // Whatever else is in the folder is nobody's to take away.
  fs.writeFileSync(path.join(dir, "holiday.jpg"), PALE);
  await all.of({ now: noon(10) });
  assert.ok(fs.existsSync(path.join(dir, "holiday.jpg")));
});

test("where none are wanted, none are asked for", async () => {
  const dir = folder(), before = photos.asked.length;
  const none = photo.photographs(dir, "off");
  assert.equal(await none.of({ now: noon() }), false);
  assert.equal(await none.of({ now: noon(), another: true }), false);
  assert.equal(photos.asked.length, before);
  assert.deepEqual(fs.readdirSync(dir), []);
});
