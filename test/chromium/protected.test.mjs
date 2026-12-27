// A protected tab: a tab whose page is drawn by the computer's own web engine
// and not by Chromium. On a Mac that engine plays video under Apple's
// protection, which Chromium has no part in, so the services that send such
// video play in Aer after all. To the person it is a tab like any other: it
// has its row, its address, its way back and on. This looks at that, with
// pages of this machine's own; whether a protected film then plays there is
// for a film to show, and no test asks the internet for one.
//
// The browser does this, and only a Mac has such an engine, so it needs a
// build of the fork there. The tests go on from one another.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hosted, STAND_IN, closeAll, sleep, startSite, until } from "./harness.mjs";

const skip = (STAND_IN || process.platform !== "darwin") && "only the fork's own build on a Mac can hand a tab to the computer's engine";
// Nothing these pages are signed in to is kept past the run. And the host is to ask nobody about pull requests.
const FORGETS = ["--aer-protected-forgets"];
const ALONE = { AER_GH: "aer-test-has-no-gh" };
let site;
let aer;
// The same pages under another name are another site, which is on no list.
let other;

const quoted = JSON.stringify;
// What the shell was last told of a tab, and what its row says.
const told = id => aer.shell.eval(`__t.updates[${quoted(id)}] ?? null`);
const rowOf = async id => (await aer.tabs()).find(t => t.id === id);
const front = async () => (await aer.tabs()).find(t => t.current)?.id;
// What a small program says when run in the page the other engine draws.
const inPage = (id, script) => aer.shell.eval(`aer.runProtected(${quoted(id)}, ${quoted(script)})`);
// Chromium's own pages, by their addresses: a page the other engine draws is not among them.
const chromiums = async () => (await aer.targets()).filter(t => t.type === "page").map(t => t.url);
const drawnBy = (id, which, title) =>
  until(`tab ${id} to be ${which}${title ? " at " + title : ""}`, async () => {
    const now = await told(id);
    return now && now.protected === (which === "the computer's") && !now.loading && (!title || now.title === title) ? now : null;
  });
// A choice from the menu of a tab's row.
async function choose(id, label) {
  await aer.shell.eval(`document.querySelector('.tab[data-id="${id}"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 60, clientY: 200 }))`);
  await until(`"${label}" in the tab's menu`, () => aer.shell.eval(`(it => it && (it.click(), true))([...document.querySelectorAll(".menu button")].find(b => b.innerText === ${quoted(label)}))`));
}
const menuHas = async (id, label) => {
  await aer.shell.eval(`document.querySelector('.tab[data-id="${id}"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 60, clientY: 200 }))`);
  const labels = await until("the tab's menu", () => aer.shell.eval(`(all => all.length ? all.map(b => b.innerText) : null)([...document.querySelectorAll(".menu button")])`));
  await aer.shell.eval(`document.querySelector(".menu-layer")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))`);
  await until("the menu to go", () => aer.shell.eval(`!document.querySelector(".menu-layer")`));
  return labels.includes(label);
};
const sitesShown = () => aer.shell.eval(`[...document.querySelectorAll('[aria-label="Sites in protected tabs"] .extension span')].map(s => s.innerText)`);

before(async () => {
  if (skip) return;
  site = await startSite();
  other = site.origin.replace("127.0.0.1", "localhost");
  // Started as an installed Aer is, by its host: the packaged app can be tried this way as well.
  aer = new Hosted();
  // A reader of the person's own for these pages, as an agent writes one for a site: it says what the heading is,
  // and has a button that renames the page.
  mkdirSync(join(aer.profile, "aer-host", "cards"), { recursive: true });
  writeFileSync(
    join(aer.profile, "aer-host", "cards", "127.0.0.1.js"),
    `{
  read() {
    const head = $("h1");
    return head ? { site: "Tester", lines: [["It says", words(head, 40)]], acts: [{ id: "press", name: "Press it" }] } : null;
  },
  acts: { press: () => void (document.title = "Aer test pressed by its card") },
}`,
  );
  await aer.start([], FORGETS, ALONE);
});

after(async () => {
  if (skip) return;
  await closeAll(aer, site);
});

test("the browser says it can hand a tab to the computer's own engine", { skip }, async () => {
  assert.ok((await aer.shell.eval(`aer.can()`)).includes("protected"));
});

let first;
test("a tab handed over is drawn by that engine, in the page's place, and says what it shows", { skip }, async () => {
  await aer.visit(site.origin + "/one");
  await aer.page("/one");
  first = await front();
  await drawnBy(first, "Chromium's", "Aer test one");
  assert.equal(await aer.shell.eval(`aer.protectTab(${quoted(first)}, true)`), true);
  const update = await drawnBy(first, "the computer's", "Aer test one");
  assert.equal(update.url, site.origin + "/one");
  // It is the other engine that answers: Safari's, by the name it gives itself.
  const agent = await inPage(first, "return navigator.userAgent");
  assert.match(agent, /Version\/[\d.]+ Safari\//);
  assert.doesNotMatch(agent, /Chrome/);
  // As large as the place the shell keeps for the page, and seen.
  const place = await aer.shell.eval(`(r => ({ width: Math.round(r.width), height: Math.round(r.height) }))(document.querySelector(".page").getBoundingClientRect())`);
  const size = await until("the page to have its size", async () => {
    const now = await inPage(first, "return { width: innerWidth, height: innerHeight, hidden: document.hidden }");
    return now && now.width === place.width ? now : null;
  });
  assert.deepEqual(size, { ...place, hidden: false });
  // A video there may take the whole screen, as the engine does it.
  assert.equal(await inPage(first, "return document.fullscreenEnabled ?? document.webkitFullscreenEnabled"), true);
  // Chromium's own page for the tab has left the site, and the row and the address are the tab's as ever.
  await until("Chromium's page to leave the site", async () => !(await chromiums()).some(url => url.startsWith(site.origin)));
  assert.ok((await rowOf(first)).text.includes("Aer test one"));
  assert.equal(await aer.shell.eval(`document.querySelector(".address-site").innerText`), new URL(site.origin).host);
  assert.equal(await aer.shell.eval(`document.querySelector(".address-mark")?.getAttribute("aria-label")`), "Protected tab");
});

test("it has its own way on and back, and its history is listed as any tab's", { skip }, async () => {
  await inPage(first, `location.href = "/two"; return true`);
  let update = await drawnBy(first, "the computer's", "Aer test two");
  assert.equal(update.canGoBack, true);
  assert.equal(update.canGoForward, false);
  await aer.shell.eval(`aer.command(${quoted(first)}, "back")`);
  update = await drawnBy(first, "the computer's", "Aer test one");
  assert.equal(update.canGoForward, true);
  const history = await aer.shell.eval(`aer.history(${quoted(first)})`);
  assert.deepEqual(
    history.entries.map(entry => entry.title),
    ["Aer test one", "Aer test two"],
  );
  assert.equal(history.index, 0);
  await aer.shell.eval(`aer.goToIndex(${quoted(first)}, 1)`);
  await drawnBy(first, "the computer's", "Aer test two");
});

test("the shell has a still picture of it to draw over, and the page comes back after", { skip }, async () => {
  const picture = await aer.shell.eval(`aer.freezePage()`);
  assert.match(picture, /^data:image\/jpeg;base64,/);
  assert.ok(picture.length > 2000, "the picture is of nothing");
  await aer.shell.eval(`aer.hidePage()`);
  await aer.shell.eval(`aer.thawPage()`);
  await until("the page to be seen again", async () => (await inPage(first, "return document.hidden")) === false);
});

test("taken back by the person's word, the tab is Chromium's again where it stood", { skip }, async () => {
  await aer.shell.eval(`aer.protectTab(${quoted(first)}, false)`);
  const update = await drawnBy(first, "Chromium's", "Aer test two");
  assert.equal(update.url, site.origin + "/two");
  await aer.page("/two");
  assert.equal(await aer.shell.eval(`document.querySelector(".address-mark")`), null);
});

test("going back and on through the tab's history changes the engine with the page", { skip }, async () => {
  // Behind the page it stands on lies the place where it was handed over, and behind that the page Chromium had.
  await aer.shell.eval(`aer.command(${quoted(first)}, "back")`);
  let update = await drawnBy(first, "the computer's", "Aer test one");
  assert.equal(update.canGoBack, true, "the way back to Chromium's page is gone");
  await aer.shell.eval(`aer.command(${quoted(first)}, "back")`);
  update = await drawnBy(first, "Chromium's", "Aer test one");
  assert.equal(update.canGoForward, true);
  await aer.shell.eval(`aer.command(${quoted(first)}, "forward")`);
  await drawnBy(first, "the computer's", "Aer test one");
  await aer.shell.eval(`aer.command(${quoted(first)}, "forward")`);
  await drawnBy(first, "Chromium's", "Aer test two");
});

let second;
test("a site the person asks for opens in protected tabs: the tabs that are open go over at once", { skip }, async () => {
  await aer.visit(site.origin + "/three");
  await aer.page("/three");
  second = await until("the new tab", async () => (id => (id && id !== first ? id : null))(await front()));
  await drawnBy(second, "Chromium's", "Aer test three");
  assert.equal(await menuHas(second, "Open in an ordinary tab"), false);
  await choose(second, "Open in a protected tab");
  await drawnBy(second, "the computer's", "Aer test three");
  await drawnBy(first, "the computer's", "Aer test two");
  assert.deepEqual(await chromiums().then(all => all.filter(url => url.startsWith(site.origin))), []);
  assert.equal(await menuHas(second, "Open in an ordinary tab"), true);
  assert.equal(await menuHas(second, "Open in a protected tab"), false);
});

test("what its site has to say reaches the sidebar from there too, and its buttons press the page", { skip }, async () => {
  const said = await until("what the site says of the tab", async () => (now => (now?.lines?.[0]?.[1] === "Three" ? now : null))(await aer.shell.eval(`__t.sites[${quoted(second)}] ?? null`)));
  assert.equal(said.site, "Tester");
  assert.deepEqual(said.acts.map(act => act.name), ["Press it"]);
  await aer.shell.eval(`aer.siteAct(${quoted(second)}, "press")`);
  await drawnBy(second, "the computer's", "Aer test pressed by its card");
  // It says so anew when the tab goes on to another page.
  await inPage(second, `location.href = "/two"; return true`);
  await until("what the site says of the next page", async () => (await aer.shell.eval(`__t.sites[${quoted(second)}]?.lines?.[0]?.[1] ?? null`)) === "Two");
});

let third;
test("a new tab written to such a site is the other engine's from the start", { skip }, async () => {
  await aer.visit(site.origin + "/tall");
  third = await until("the new tab", async () => (id => (id && id !== second && id !== first ? id : null))(await front()));
  const update = await drawnBy(third, "the computer's", "Aer test tall");
  assert.equal(update.url, site.origin + "/tall");
  assert.equal(update.canGoBack, false);
  assert.deepEqual(await chromiums().then(all => all.filter(url => url.startsWith(site.origin))), []);
});

test("what plays there is told as it is for any tab, and the card's buttons work it", { skip }, async () => {
  await aer.visit(site.origin + "/song");
  const song = await until("the new tab", async () => (id => (id && ![first, second, third].includes(id) ? id : null))(await front()));
  await drawnBy(song, "the computer's", "Aer test song");
  const playing = () => aer.shell.eval(`__t.media[${quoted(song)}] ?? null`);
  await until("the song to be there", async () => (await inPage(song, `return document.querySelector("#sound").readyState`)) > 0);
  await inPage(song, `document.querySelector("#start").click(); return true`);
  let media = await until("it to be told as playing, with its picture", async () => (now => (now?.playing && now.artwork ? now : null))(await playing()));
  assert.deepEqual([media.title, media.artist, media.album, media.video, media.live, media.controllable], ["First song", "The Testers", "Harness", false, false, true]);
  assert.equal(Math.round(media.duration), 60);
  assert.match(media.artwork, /^data:image\/png;base64,/);
  assert.ok(media.can.includes("pause") && media.can.includes("seek-to") && !media.can.includes("play"));
  assert.equal(media.rate, 1);
  await aer.shell.eval(`aer.mediaAct(${quoted(song)}, "pause")`);
  media = await until("it to be told as paused", async () => (now => (now && !now.playing ? now : null))(await playing()));
  assert.ok(media.can.includes("play"));
  assert.equal(media.rate, 0);
  await aer.shell.eval(`aer.mediaAct(${quoted(song)}, "seek-to", 30)`);
  media = await until("it to be told at half a minute", async () => (now => (now && Math.abs(now.position - 30) < 1 ? now : null))(await playing()));
  await aer.shell.eval(`aer.mediaAct(${quoted(song)}, "seek-forward", 10)`);
  await until("it to be told ten seconds on", async () => (now => (now && Math.abs(now.position - 40) < 1 ? now : null))(await playing()));
  // The site's mark comes from the page as well, as data the shell may show.
  const update = await until("the site's mark", async () => (now => (now?.favicon ? now : null))(await told(song)));
  assert.match(update.favicon, /^data:image\/png;base64,/);
  assert.ok((await rowOf(song)).icon?.startsWith("data:image/png"));
  // With its tab out of sight the song plays on, and is told of as before.
  await aer.shell.eval(`aer.mediaAct(${quoted(song)}, "play")`);
  await until("it to play again", async () => (await playing())?.playing === true);
  await aer.pressTab(third);
  await until("another tab in front", async () => (await front()) === third);
  const was = await inPage(song, `return document.querySelector("#sound").currentTime`);
  await until("the song to have gone on", async () => (await inPage(song, `return document.querySelector("#sound").currentTime`)) > was + 1.5);
  assert.equal((await told(song)).audible, true);
  await aer.pressTab(song);
  await until("its tab in front again", async () => (await front()) === song);
  // Going elsewhere, the song is over and nothing is said to play.
  await inPage(song, `location.href = "/one"; return true`);
  await until("nothing to be told to play", async () => (await playing()) === null);
  await aer.shell.eval(`aer.closeTab(${quoted(song)})`);
});

test("words are looked for in it, counted, and gone through in turn", { skip }, async () => {
  await aer.pressTab(third);
  await until("the tab in front", async () => (await front()) === third);
  await inPage(third, `document.body.insertAdjacentHTML("beforeend", "<p>a needle here</p><p>one Needle more</p><p>and a third needle</p>"); return true`);
  const found = (matches, active) => until(`${active} of ${matches}`, () => aer.shell.eval(`__t.finds.findLast(f => f.id === ${quoted(third)})`).then(last => (last && last.matches === matches && last.active === active ? last : null)));
  await aer.shell.eval(`aer.find(${quoted(third)}, "needle", true, true)`);
  await found(3, 1);
  await aer.shell.eval(`aer.find(${quoted(third)}, "needle", true, false)`);
  await found(3, 2);
  await aer.shell.eval(`aer.find(${quoted(third)}, "needle", false, false)`);
  await found(3, 1);
  await aer.shell.eval(`aer.find(${quoted(third)}, "haystack", true, true)`);
  await found(0, 0);
  await aer.shell.eval(`aer.stopFind(${quoted(third)})`);
});

test("it is light or dark as the shell is told to be", { skip }, async () => {
  const dark = () => inPage(third, `return matchMedia("(prefers-color-scheme: dark)").matches`);
  await aer.shell.eval(`aer.setTheme("dark")`);
  await until("the page to be dark", dark);
  await aer.shell.eval(`aer.setTheme("light")`);
  await until("the page to be light", async () => !(await dark()));
  await aer.shell.eval(`aer.setTheme("auto")`);
});

test("with the keyboard in it the browser's keys still work, and it is made larger as any page is", { skip }, async t => {
  await aer.shell.eval(`(window.__notes = [], aer.onNote(n => __notes.push(n)), aer.keyboard(false), 0)`);
  const wide = await inPage(third, "return innerWidth");
  if (!(await aer.pressWithCtrl("="))) return t.skip("the key could not be pressed as a person would");
  await until("the size in the top bar", async () => (await aer.shell.eval("__notes")).includes("110%"));
  await until("the page to be drawn larger", async () => Math.abs((await inPage(third, "return innerWidth")) - wide / 1.1) < 2);
  assert.ok(await aer.pressWithCtrl("t"));
  await until("a new tab's page", () => aer.shell.eval(`document.activeElement?.closest?.(".newtab-field") != null`), 4000);
  await aer.shell.key("Escape", "Escape", 27);
  await until("Escape to leave it", () => aer.shell.eval(`document.querySelector(".newtab") == null`), 4000);
});

test("a shell loaded anew finds the tab as it was, its page untouched", { skip }, async () => {
  await inPage(third, `window.kept = "the same page"; return true`);
  await aer.shell.send("Page.reload");
  await aer.shellUp();
  const back = await until("the tab in front again", front);
  assert.equal(back, third);
  // The new shell knows it for what it is, and nothing was loaded again.
  await until("the mark of a protected tab at the address", () => aer.shell.eval(`!!document.querySelector(".address-mark")`));
  assert.equal(await inPage(back, "return window.kept"), "the same page");
  assert.equal(await inPage(back, "return document.hidden"), false);
  // And it still hears from the page: the tab says where it goes.
  await inPage(back, `location.href = "/three"; return true`);
  await drawnBy(back, "the computer's", "Aer test three");
});

test("what was gone to there is in the history, and counts among the sites gone to most", { skip }, async () => {
  const found = await until("the song's page in the history", async () => (all => (all.some(visit => visit.url === site.origin + "/song" && visit.title === "Aer test song") ? all : null))(await aer.shell.eval(`aer.searchHistory("Aer test song")`)));
  assert.ok(found.length >= 1);
  // The page written into a new tab counts as a site gone to; the ones a link led to do not add to it.
  await until("the site among those gone to most", async () => (await aer.shell.eval(`aer.topSites()`)).some(one => one.url.startsWith(site.origin)));
});

test("a link that leads there from another site is followed by it, and the way back leads to that site again", { skip }, async () => {
  await aer.shell.eval(`aer.navigate(${quoted(third)}, ${quoted(other + "/one")})`);
  await drawnBy(third, "Chromium's", "Aer test one");
  const page = await aer.page(other.replace("http://", "") + "/one");
  await page.eval(`location.href = ${quoted(site.origin + "/two")}`);
  let update = await drawnBy(third, "the computer's", "Aer test two");
  assert.equal(update.canGoBack, true);
  await aer.shell.eval(`aer.command(${quoted(third)}, "back")`);
  update = await drawnBy(third, "Chromium's", "Aer test one");
  assert.equal(update.url, other + "/one");
  await aer.shell.eval(`aer.command(${quoted(third)}, "forward")`);
  await drawnBy(third, "the computer's", "Aer test two");
});

test("a page that asks for a window of its own gets a tab, drawn as its site is", { skip }, async () => {
  await inPage(third, `location.href = "/opener"; return true`);
  await drawnBy(third, "the computer's", "Aer test opener");
  const before = (await aer.tabs()).map(t => t.id);
  await inPage(third, `document.querySelector("#blank").click(); return true`);
  const opened = await until("the tab it opened", async () => (await aer.tabs()).find(t => !before.includes(t.id)));
  await drawnBy(opened.id, "the computer's", "Aer test three");
  await aer.shell.eval(`aer.closeTab(${quoted(opened.id)})`);
});

test("a window its own program opens is a tab tied to it: the two speak across, and it closes itself", { skip }, async () => {
  const before = (await aer.tabs()).map(t => t.id);
  assert.equal(await inPage(third, `window.small = window.open("/two"); return !!window.small`), true);
  const opened = await until("the tab it opened", async () => (await aer.tabs()).find(t => !before.includes(t.id)));
  await drawnBy(opened.id, "the computer's", "Aer test two");
  // The page that asked can read the one it opened, and that one knows who opened it: signing in by such a window depends on it.
  assert.equal(await inPage(third, `return window.small.document.title`), "Aer test two");
  assert.equal(await inPage(opened.id, `return window.opener ? window.opener.document.title : "nobody"`), "Aer test opener");
  await inPage(opened.id, `setTimeout(() => window.close(), 50); return true`);
  await until("its tab to go with it", async () => !(await aer.tabs()).some(t => t.id === opened.id));
});

test("a page of another site that is refused protected playback is offered a protected tab, if the person had pressed something", { skip }, async () => {
  await aer.visit(other + "/tall");
  const asking = await until("the new tab", async () => (id => (id && ![first, second, third].includes(id) ? id : null))(await front()));
  await drawnBy(asking, "Chromium's", "Aer test tall");
  const page = await aer.page(other.replace("http://", "") + "/tall");
  // What a player does before it plays something protected: it asks the browser for the means, and here is told no.
  const ask = `navigator.requestMediaKeySystemAccess("com.widevine.alpha", [{ initDataTypes: ["cenc"], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }] }]).then(() => "granted", () => "refused")`;
  const offered = () => aer.shell.eval(`document.querySelector('.ask[aria-label="Protected video"]')?.innerText.replace(/\\s+/g, " ") ?? null`);
  // Asked with nobody having pressed anything, on a page whose address says nothing of watching: it is only looking what the browser can do.
  assert.equal(await page.eval(ask), "refused");
  await sleep(7500);
  assert.equal(await offered(), null);
  // Asked after a press: the person wanted to play, and nothing does.
  await page.click(30, 30);
  assert.equal(await page.eval(ask), "refused");
  const said = await until("the offer", offered, 12000);
  assert.match(said, /This video needs a protected tab/);
  await aer.shell.eval(`[...document.querySelectorAll('.ask[aria-label="Protected video"] button')].find(b => b.innerText === "Open it there").click()`);
  await drawnBy(asking, "the computer's", "Aer test tall");
  assert.equal(await offered(), null);
  // The site is on the list from now on, where it can be taken off again.
  assert.equal(await menuHas(asking, "Open in an ordinary tab"), true);
  await choose(asking, "Open in an ordinary tab");
  await drawnBy(asking, "Chromium's", "Aer test tall");
  // Closed as the person closes a tab, so that the shell goes on to another one.
  await aer.shell.eval(`aerBridge.emit("shortcut", "close-tab")`);
  await until("the tab to go, and another to be in front", async () => (now => now && now !== asking)(await front()));
});

test("after a restart the tabs come back to the engine they had", { skip }, async () => {
  await sleep(2500); // the shell saves a moment after a change
  await aer.quit();
  assert.equal(aer.fatal(), null);
  await aer.start([], FORGETS, ALONE);
  const back = await until("the tab in front again", front);
  const update = await drawnBy(back, "the computer's");
  assert.ok(update.url.startsWith(site.origin), "it came back somewhere else: " + update.url);
  assert.deepEqual(await chromiums().then(all => all.filter(url => url.startsWith(site.origin))), []);
});

test("settings name the sites, and one taken off there is Chromium's again in every tab", { skip }, async () => {
  await aer.shell.eval(`aerBridge.emit("shortcut", "settings")`);
  const shown = await until("the sites in the settings", async () => (all => (all.length ? all : null))(await sitesShown()));
  assert.ok(shown.includes("127.0.0.1") && shown.includes("netflix.com"));
  await aer.shell.eval(`document.querySelector('[aria-label="Open 127.0.0.1 in ordinary tabs"]').click()`);
  await until("it to go from the list", async () => !(await sitesShown()).includes("127.0.0.1"));
  await aer.shell.eval(`document.querySelector(".settings-done").click()`);
  await until("the settings to go", () => aer.shell.eval(`!document.querySelector(".settings")`));
  const back = await front();
  await drawnBy(back, "Chromium's");
  assert.ok((await chromiums()).some(url => url.startsWith(site.origin)));
});

test("with protected video not played, no site is handed over and nothing is said of it", { skip }, async () => {
  await aer.shell.eval(`aerBridge.emit("shortcut", "settings")`);
  await until("the choice", () => aer.shell.eval(`!!document.querySelector('[aria-label="Protected video, as on Netflix"]')`));
  await aer.shell.eval(`[...document.querySelectorAll('[aria-label="Protected video, as on Netflix"] button')].find(b => b.innerText === "Not played").click()`);
  await until("the sites to go", async () => (await sitesShown()).length === 0);
  await aer.shell.eval(`document.querySelector(".settings-done").click()`);
  // A menu opened while the settings are still going would go with them.
  await until("the settings to go", () => aer.shell.eval(`!document.querySelector(".settings")`));
  const id = await front();
  assert.equal(await menuHas(id, "Open in a protected tab"), false);
  assert.equal(await menuHas(id, "Open in an ordinary tab"), false);
});

test("nothing died along the way", { skip }, async () => {
  assert.ok(aer.alive(), "the browser exited: " + (aer.fatal() ?? "no reason in its log"));
});
