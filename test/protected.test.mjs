// Which sites open in protected tabs (src/shell/protected.ts): the known ones,
// those the person added, without those they took off; which of them an
// address is on; and what becomes of that when the person asks for a site to
// open in a protected tab, or in an ordinary one again. Run with
// `npm run test:protected`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

const { outputFiles } = await build({ entryPoints: ["src/shell/protected.ts"], bundle: true, write: false, format: "esm", platform: "node", logLevel: "error" });
const { KNOWN, listed, siteOf, sitesFor, withSite } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64"));

const refused = await build({ entryPoints: ["src/sites/refused.ts"], bundle: true, write: false, format: "esm", platform: "node", logLevel: "error" });
const { watchedAt } = await import("data:text/javascript;base64," + Buffer.from(refused.outputFiles[0].text).toString("base64"));

const fresh = { protect: true, protectMore: [], protectLess: [] };

test("with nothing settled, the known services open in protected tabs", () => {
  assert.deepEqual(sitesFor(fresh), [...KNOWN].sort());
  assert.ok(KNOWN.includes("netflix.com"));
});

test("one who wants none has none, whatever they added before", () => {
  assert.deepEqual(sitesFor({ protect: false, protectMore: ["films.example"], protectLess: [] }), []);
});

test("a site is named by where it is at, without the www in front, and only if it is a site", () => {
  assert.equal(siteOf("https://www.Netflix.com/browse?jbv=1"), "netflix.com");
  assert.equal(siteOf("http://watch.films.example:8080/a"), "watch.films.example");
  assert.equal(siteOf("aer://terminal/#1"), "");
  assert.equal(siteOf("about:blank"), "");
  assert.equal(siteOf("not an address"), "");
});

test("an address is on a site of the list when it is that site or lies under it, not when it only ends alike", () => {
  const sites = sitesFor(fresh);
  assert.equal(listed("https://www.netflix.com/watch/1", sites), "netflix.com");
  assert.equal(listed("https://help.netflix.com/", sites), "netflix.com");
  assert.equal(listed("https://tv.apple.com/us", sites), "tv.apple.com");
  assert.equal(listed("https://www.apple.com/", sites), null);
  assert.equal(listed("https://notnetflix.com/", sites), null);
  assert.equal(listed("https://www.youtube.com/watch?v=1", sites), null);
  assert.equal(listed("aer://terminal/", sites), null);
});

test("a site the person asks for is added, once, and is on the list from then", () => {
  const once = withSite(fresh, "https://www.films.example/title/7", true);
  assert.deepEqual(once.protectMore, ["films.example"]);
  assert.equal(listed("https://films.example/", sitesFor(once)), "films.example");
  assert.deepEqual(withSite(once, "https://films.example/other", true), once);
});

test("asking for a site that is on the list already changes nothing", () => {
  assert.deepEqual(withSite(fresh, "https://www.netflix.com/", true), fresh);
});

test("a known site taken off stays off, also from a page under it, until it is asked for again", () => {
  const off = withSite(fresh, "https://help.netflix.com/node/1", false);
  assert.deepEqual(off.protectLess, ["netflix.com"]);
  assert.equal(listed("https://www.netflix.com/", sitesFor(off)), null);
  assert.equal(sitesFor(off).length, KNOWN.length - 1);
  const again = withSite(off, "https://www.netflix.com/browse", true);
  assert.deepEqual(again, fresh);
});

test("a site the person added and took off again is simply gone", () => {
  const added = withSite(fresh, "https://films.example/", true);
  assert.deepEqual(withSite(added, "https://films.example/title/7", false), fresh);
});

test("taking off a site that was never on changes nothing, and neither does what is no site", () => {
  assert.deepEqual(withSite(fresh, "https://elsewhere.example/", false), fresh);
  assert.deepEqual(withSite(fresh, "aer://terminal/", true), fresh);
});

test("an address reads like a page to watch on by the words sites use for that, and not by letters that happen to be in it", () => {
  for (const path of ["/watch/the-long-way-home", "/us/watch/live-tv/", "/video/12", "/tv/films/7", "/play", "/title/tt0111161/", "/Movies/heat", "/live", "/shows/x/episode-3"]) assert.equal(watchedAt(path), true, path);
  for (const path of ["/", "/news/world", "/display/settings", "/playground", "/olive-oil", "/subtitles", "/filmset/x", "/delivery"]) assert.equal(watchedAt(path), false, path);
});
