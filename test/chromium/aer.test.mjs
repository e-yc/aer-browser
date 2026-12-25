// End-to-end tests of Aer on its Chromium build. Run with:
//   node build.mjs && node --test test/chromium/
// One browser is started with an empty throwaway profile and the tests walk
// through it in order, as a person would; each also checks the browser is
// still up, because a crash is the failure most worth catching here.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Aer, closeAll, sleep, startSite, until } from "./harness.mjs";

let site;
let aer;

before(async () => {
  site = await startSite();
  aer = new Aer();
  await aer.start();
});

after(() => closeAll(aer, site));

const up = () => assert.ok(aer.alive(), "the browser exited: " + (aer.fatal() ?? "no reason in its log"));
const idOf = async text => (await aer.tabNamed(text)).id;

test("the shell is the window's interface", async () => {
  assert.equal(await aer.shell.eval("location.href"), "chrome://aer/index.html");
  assert.equal(await aer.shell.eval("typeof aer.navigate"), "function");
  assert.match(await aer.shell.eval("document.body.innerText"), /New tab/);
  assert.equal(await aer.shell.eval("document.visibilityState"), "visible");
});

test("the start page Chromium opens with is cleared away, and the window stays", async () => {
  await until("the start page to go", async () => !(await aer.targets()).some(t => t.type === "page" && /^chrome:\/\/(newtab|new-tab-page)/.test(t.url)));
  await sleep(500);
  up();
  assert.deepEqual(await aer.tabs(), []);
});

test("a page opened behind in an empty window is as large from the start as it will be in front", async () => {
  await aer.shell.eval(`aerBridge.emit("tab:opened", ${JSON.stringify({ url: site.origin + "/two", parentId: "", background: true })})`);
  const page = await aer.page("/two");
  await until("the page to load", () => page.eval(`document.readyState === "complete"`));
  const place = await aer.shell.eval(`(r => ({ width: Math.round(r.width), height: Math.round(r.height) }))(document.querySelector(".page").getBoundingClientRect())`);
  assert.deepEqual(await page.eval("({ width: innerWidth, height: innerHeight })"), place);
  await aer.shell.eval(`aerBridge.emit("tab:remove", ${JSON.stringify((await aer.tabNamed("Aer test two")).id)})`);
  await until("the tab to go", async () => !(await aer.tabs()).length);
  up();
});

test("an address typed for a new tab opens in one", async () => {
  await aer.visit(site.origin + "/one");
  const page = await aer.page("/one");
  await until("the page to load", async () => (await page.eval("document.title")) === "Aer test one");
  const tab = await aer.tabNamed("Aer test one");
  assert.ok(tab.current, "the new tab is the current one");
  up();
});

test("the video and audio most of the web uses can be played", async () => {
  const page = await aer.page("/one");
  assert.equal(await page.eval(`document.createElement("video").canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"')`), "probably", "H.264 with AAC");
  assert.equal(await page.eval(`document.createElement("video").canPlayType('video/webm; codecs="vp9, opus"')`), "probably", "VP9 with Opus");
});

test("the tab's icon reaches the sidebar as data, never as the site's address", async () => {
  const tab = await until("the tab's icon", async () => {
    const found = (await aer.tabs()).find(t => t.text.includes("Aer test one"));
    return found?.icon ? found : null;
  });
  assert.match(tab.icon, /^data:image\/png;base64,/);
  const loaded = await aer.shell.eval(`[...document.querySelectorAll(".tab img")].every(i => i.complete && i.naturalWidth > 0)`);
  assert.ok(loaded, "the icon image decoded");
});

test("the page sits exactly where the shell puts it", async () => {
  const want = await aer.shell.eval(`(() => { const r = document.querySelector(".page").getBoundingClientRect(); return { width: Math.round(r.width), height: Math.round(r.height) }; })()`);
  const page = await aer.page("/one");
  const have = await until("the page to take its size", async () => {
    const size = await page.eval("({ width: innerWidth, height: innerHeight })");
    return Math.abs(size.width - want.width) <= 1 && Math.abs(size.height - want.height) <= 1 ? size : null;
  });
  assert.ok(have);
  assert.equal(await page.eval("document.visibilityState"), "visible");
});

test("a second tab opens, and pressing a tab in the sidebar switches to it", async () => {
  await aer.visit(site.origin + "/two");
  const two = await aer.page("/two");
  const one = await aer.page("/one");
  await until("tab two to be shown", async () => (await two.eval("document.visibilityState")) === "visible");
  await until("tab one to be hidden", async () => (await one.eval("document.visibilityState")) === "hidden");
  await aer.pressTab(await idOf("Aer test one"));
  await until("tab one to be shown again", async () => (await one.eval("document.visibilityState")) === "visible");
  assert.ok((await aer.tabNamed("Aer test one")).current);
  up();
});

test("a right-click on a page goes to the shell's own menu", async () => {
  const page = await aer.page("/one");
  await until("the page to finish loading", () => page.eval(`document.readyState === "complete"`));
  const at = await page.eval(`(() => { const r = document.getElementById("next").getBoundingClientRect(); return { x: r.x + 4, y: r.y + 4 }; })()`);
  await page.click(at.x, at.y, "right");
  const menu = await until("the shell to hear of the right-click", () => aer.shell.eval(`__t.menus[__t.menus.length - 1]`));
  assert.equal(menu.id, await idOf("Aer test one"));
  assert.ok(menu.link.endsWith("/two"), "the link under the pointer is named");
  assert.equal(menu.editable, false);
  // The menu is the shell's, drawn over a still of the page; pressing beside it puts the page back.
  await until("the shell's menu to open", () => aer.shell.eval(`document.querySelector(".menu-layer") != null`));
  await aer.shell.click(8, 400);
  await until("the menu to close", () => aer.shell.eval(`document.querySelector(".menu-layer") == null`));
  await until("the page to be back", async () => (await page.eval("innerWidth")) > 0 && (await page.eval("document.visibilityState")) === "visible");
  await sleep(400);
  up();
});

test("a second tab can be shown beside the first, and taken away again", async () => {
  const one = await aer.page("/one");
  const two = await aer.page("/two");
  const id = (await aer.tabs()).find(t => t.text.includes("Aer test two")).id;
  assert.equal(await two.eval("document.visibilityState"), "hidden");
  const place = await aer.shell.eval(`(() => { const r = document.querySelector(".page").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y, width: Math.floor(r.width / 2), height: Math.floor(r.height) }; })()`);
  await aer.shell.eval(`aer.setCompanion({ id: "${id}", bounds: ${JSON.stringify(place)} })`);
  await until("the second page to be shown at its size", async () => (await two.eval("document.visibilityState")) === "visible" && Math.abs((await two.eval("innerWidth")) - place.width) <= 1);
  assert.equal(await one.eval("document.visibilityState"), "visible", "the first page stays");
  await aer.shell.eval(`aer.setCompanion(null)`);
  await until("the second page to go", async () => (await two.eval("document.visibilityState")) === "hidden");
  up();
});

test("back and forward follow the tab's history", async () => {
  const id = await idOf("Aer test one");
  const page = await aer.page("/one");
  // A real press, once the page has finished loading: a page that moves on
  // by itself before then replaces its history entry instead of adding one.
  await until("the page to finish loading", () => page.eval(`document.readyState === "complete"`));
  const at = await page.eval(`(() => { const r = document.getElementById("next").getBoundingClientRect(); return { x: r.x + 4, y: r.y + 4 }; })()`);
  await page.click(at.x, at.y);
  await until("the link to load", () => aer.shell.eval(`__t.updates["${id}"]?.url.endsWith("/two") && __t.updates["${id}"].canGoBack === true`));
  await aer.shell.eval(`aer.command("${id}", "back")`);
  await until("back", () => aer.shell.eval(`__t.updates["${id}"]?.url.endsWith("/one") && __t.updates["${id}"].canGoForward === true`));
  const history = await aer.shell.eval(`aer.history("${id}")`);
  assert.equal(history.entries.length, 2);
  assert.equal(history.index, 0);
  await aer.shell.eval(`aer.command("${id}", "forward")`);
  await until("forward", () => aer.shell.eval(`__t.updates["${id}"]?.url.endsWith("/two")`));
  await aer.shell.eval(`aer.goToIndex("${id}", 0)`);
  await until("going to an entry by its place", () => aer.shell.eval(`__t.updates["${id}"]?.url.endsWith("/one")`));
});

test("find in page counts its matches", async () => {
  const id = await idOf("Aer test one");
  await aer.shell.eval(`aer.find("${id}", "needle", true, true)`);
  // Counts arrive as the page is searched; the last word is three matches, the first of them current.
  const result = await until("the find to settle on its count", () => aer.shell.eval(`__t.finds.findLast(f => f.id === "${id}" && f.matches === 3 && f.active === 1)`));
  assert.ok(result);
  await aer.shell.eval(`aer.stopFind("${id}")`);
});

test("history remembers what was visited", async () => {
  const found = await until("history to hold the visit", async () => {
    const list = await aer.shell.eval(`aer.searchHistory("Aer test")`);
    return list.length ? list : null;
  });
  assert.ok(found.some(entry => entry.url.startsWith(site.origin)));
  const recent = await aer.shell.eval(`aer.recentHistory()`);
  assert.ok(recent.length >= 2);
  assert.ok(recent.every(entry => typeof entry.last === "number" && entry.title));
  assert.deepEqual(await aer.shell.eval(`aer.searchHistory("")`), []);
});

test("Windows is told which parts of the window move and resize it", { skip: process.platform !== "win32" && "it is Windows that is asked" }, async () => {
  const [bar, address, edge, right, page] = aer.hitTest([[300, 16], [600, 16], [600, 2], [-3, 400], [700, 400]]);
  assert.equal(bar, 2, "the empty top bar moves the window");
  assert.equal(address, 1, "the address is a control");
  assert.equal(edge, 12, "the top edge resizes");
  assert.equal(right, 11, "the right edge resizes");
  assert.equal(page, 1, "the page is the page");
});

test("Chromium's shortcuts reach the shell", async t => {
  // On Windows with the real keyboard, all the way from the system, so only with the window in front.
  if (!(await aer.pressWithCtrl("t"))) return t.skip("the key could not be pressed as a person would");
  await until("Ctrl+T to open a new tab", () => aer.shell.eval(`document.activeElement?.closest?.(".newtab-field") != null`), 4000);
  await aer.shell.key("Escape", "Escape", 27);
  await until("Escape to leave it", () => aer.shell.eval(`document.querySelector(".newtab") == null`), 4000);
});

test("a link that opens a new tab gives the shell a tab", async () => {
  await aer.visit(site.origin + "/opener");
  const opener = await aer.page("/opener");
  await until("the page to finish loading", () => opener.eval(`document.readyState === "complete" && !!document.getElementById("blank")`));
  const at = await opener.eval(`(() => { const r = document.getElementById("blank").getBoundingClientRect(); return { x: r.x + 4, y: r.y + 4 }; })()`);
  await opener.click(at.x, at.y);
  await aer.page("/three");
  await aer.tabNamed("Aer test three");
  up();
});

test("the shell survives a page asking it to show a remote image", async () => {
  // What crashed the first build: the shell's own page may load nothing from the web.
  await aer.shell.eval(`new Promise(done => { const i = new Image(); i.onload = i.onerror = () => done(); i.src = "${site.origin}/icon.png"; })`);
  await sleep(600);
  up();
  assert.equal(await aer.shell.eval("typeof aer.navigate"), "function");
  assert.ok(!/bad Mojo message/.test(aer.logText()), "the shell's process was not killed");
});

test("the shell survives the graphics chip being reset before a picture of it was shown", async t => {
  // What crashed it on a Mac, now and then: such a picture goes with the chip it was drawn by.
  const drawn = aer.shell.eval(`(async () => {
    const canvas = document.body.appendChild(document.createElement("canvas")), away = new OffscreenCanvas(9, 9), chip = away.getContext("webgl2");
    if (!chip) return "no chip";
    canvas.style.cssText = "position: fixed; top: 0; left: 0";
    await new Promise(requestAnimationFrame);
    canvas.getContext("bitmaprenderer").transferFromImageBitmap(away.transferToImageBitmap());
    chip.getExtension("WEBGL_lose_context").loseContext();
    await new Promise(later => setTimeout(later, 300));
    canvas.remove();
    return "still there";
  })()`);
  const said = await Promise.race([drawn.catch(error => error.message), sleep(5000).then(() => "it went")]);
  if (said === "no chip") return t.skip("this browser has no graphics chip to draw with");
  assert.equal(said, "still there");
  up();
});

test("the shell comes back by itself if its process dies", async () => {
  const before = aer.shell;
  const names = async () => (await aer.tabs()).map(({ id, text, current }) => ({ id, text, current }));
  const front = (await names()).find(t => t.current).id;
  await sleep(600); // by then it has written down what is open
  // All but this one, which has only just come.
  await aer.visit(site.origin + "/two?just-now");
  await aer.page("/two?just-now");
  await until("it to be in front", async () => (await names()).find(t => t.current)?.text.includes("Aer test two"));
  const had = await names(), pages = async () => (await aer.targets()).filter(t => t.url.startsWith("http")).length;
  const open = await pages();
  aer.meant++;
  before.send("Page.crash").catch(() => {});
  await sleep(1500);
  aer.open.clear();
  aer.shell = await until("the shell to return", async () => {
    const target = await aer.target(t => t.url.startsWith("chrome://aer/"));
    return target && (await target.eval(`!!document.querySelector(".page") && typeof aer === "object"`).catch(() => false)) ? target : null;
  }, 15000);
  await aer.listen();
  // The pages outlived it. It has each of them once, and the same one in front.
  await sleep(1500);
  assert.deepEqual(await names(), had);
  assert.equal(await pages(), open, "none was loaded a second time");
  await aer.shell.eval(`aerBridge.emit("shortcut", "close-tab")`);
  await until("the last one to be gone", async () => (await names()).length === had.length - 1);
  await aer.pressTab(front);
  up();
});

test("a download is reported to the shell", async () => {
  const page = await aer.page("/opener");
  await page.eval(`location.href = "/file.bin"`);
  const done = await until("the download to finish", () => aer.shell.eval(`Object.values(__t.downloads).find(d => d.state === "done")`), 15000);
  assert.match(done.name, /aer-test-file/);
  assert.equal(done.total, 2048);
  up();
});

test("a site's request for a permission is put to the person by the shell, and a no is a no", async () => {
  await aer.visit(site.origin + "/ask");
  const page = await aer.page("/ask");
  const asked = await until("the shell to be asked", () => aer.shell.eval(`__t.asks.find(a => a.what === "geolocation")`));
  assert.equal(asked.host, "127.0.0.1");
  assert.match(await aer.shell.eval("document.body.innerText"), /know your location/, "the question is on screen");
  await aer.shell.eval(`aer.answerPermission("${asked.ask}", false)`);
  await until("the page to be refused", async () => (await page.eval("document.title")) === "asked: denied");
  up();
});

test("a yes grants the permission", async () => {
  await aer.visit(site.origin + "/notify");
  const page = await aer.page("/notify");
  const asked = await until("the shell to be asked", () => aer.shell.eval(`__t.asks.find(a => a.what === "notifications")`));
  await aer.shell.eval(`aer.answerPermission("${asked.ask}", true)`);
  await until("the page to be granted", async () => (await page.eval("document.title")) === "notify: granted");
  up();
});

test("a link out of a pinned tab opens as a peek, and the tab stays put", async () => {
  await aer.visit(site.origin + "/pinned");
  const page = await aer.page("/pinned");
  await until("the page to finish loading", () => page.eval(`document.readyState === "complete"`));
  const id = (await aer.tabNamed("Aer test pinned")).id;
  // Pinned the way a person pins it, so the shell's own list of pinned tabs holds it.
  await aer.shell.eval(`aerBridge.emit("shortcut", "toggle-pin")`);
  await sleep(700);
  const at = await page.eval(`(() => { const r = document.getElementById("out").getBoundingClientRect(); return { x: r.x + 4, y: r.y + 4 }; })()`);
  await page.click(at.x, at.y);
  const peek = await until("the shell to be told of the link", () => aer.shell.eval(`__t.glances[0]`));
  assert.equal(peek.parentId, id);
  assert.ok(peek.url.startsWith("http://localhost:") && peek.url.endsWith("/three"), "the link is the one clicked: " + peek.url);
  // The shell opens the link floating over the tab.
  const floating = await until("the peek's page", () => aer.target(t => t.url.includes("localhost") && t.url.endsWith("/three")));
  const main = await aer.shell.eval(`Math.round(document.querySelector(".page").getBoundingClientRect().width)`);
  await until("the peek to be shown, smaller than the tab", async () => (await floating.eval("document.visibilityState")) === "visible" && (await floating.eval("innerWidth")) > 100 && (await floating.eval("innerWidth")) < main);
  assert.equal(await page.eval("location.pathname"), "/pinned", "the pinned tab did not move");
  // Pressing beside the peek closes it.
  const veil = await aer.shell.eval(`(() => { const r = document.querySelector(".glance-veil").getBoundingClientRect(); return { x: r.x + 6, y: r.y + 6 }; })()`);
  await aer.shell.click(veil.x, veil.y);
  await until("the peek to close", () => aer.shell.eval(`document.querySelector(".glance-veil") == null`));
  await sleep(500);
  up();
});

test("a note opens as one of Aer's own pages", async () => {
  await aer.shell.eval(`aerBridge.emit("tab:opened", { url: "aer://note/#suite", parentId: "", background: false })`);
  const note = await until("the note's page", () => aer.target(t => t.url.startsWith("chrome://aer/note.html")));
  await until("the note to be ready to write in", () => note.eval(`document.querySelector("textarea, [contenteditable]") != null`));
  // The shell knows it by Aer's own address, not the browser's.
  await until("the shell's tab for it", async () => Object.values(await aer.shell.eval("__t.updates")).some(u => u.url.startsWith("aer://note/")));
  up();
});

test("the search engine in settings is the one typed words go to", async () => {
  await aer.shell.eval(`aer.setSettings({ search: "duckduckgo", pip: true, glance: true, block: true, little: true })`);
  await sleep(2500); // the browser's list of engines may still be loading
  await aer.shell.eval(`aer.setSettings({ search: "duckduckgo", pip: true, glance: true, block: true, little: true })`);
  await aer.visit("aer suite words");
  await until("a search at the chosen engine", async () => (await aer.targets()).some(t => t.type === "page" && t.url.includes("duckduckgo.com") && t.url.includes("aer") && t.url.includes("suite")));
  up();
});

test("closing the tab under an open peek does not bring the browser down", async () => {
  // What crashed a build: with the tab gone, Chromium could pick the peeked
  // tab as the next one to show, while the peek was still showing it.
  const page = await aer.page("/pinned");
  const id = (await aer.tabNamed("Aer test pinned")).id;
  await aer.pressTab(id);
  await until("the pinned test tab to be in front", async () => (await page.eval("document.visibilityState")) === "visible");
  await aer.shell.eval(`(__t.glances = [])`);
  const at = await page.eval(`(() => { const r = document.getElementById("out").getBoundingClientRect(); return { x: r.x + 4, y: r.y + 4 }; })()`);
  await page.click(at.x, at.y);
  await until("the peek to open", () => aer.shell.eval(`document.querySelector(".glance-veil") != null`));
  await sleep(800);
  await aer.shell.eval(`aer.closeTab("${id}")`);
  await sleep(1500);
  up();
  assert.equal(await aer.shell.eval("typeof aer.navigate"), "function");
  // Leave things as the next test expects: no peek, and the shell told its tab is gone.
  await aer.shell.eval(`aerBridge.emit("tab:remove", "${id}")`);
  if (await aer.shell.eval(`document.querySelector(".glance-veil") != null`)) {
    const veil = await aer.shell.eval(`(() => { const r = document.querySelector(".glance-veil").getBoundingClientRect(); return { x: r.x + 6, y: r.y + 6 }; })()`);
    await aer.shell.click(veil.x, veil.y);
  }
  await until("the peek to be gone", () => aer.shell.eval(`document.querySelector(".glance-veil") == null`));
});

test("closing every tab leaves the window open", async () => {
  // Closed the way the shortcut closes them, so the shell and the engine agree.
  // Pinned tabs are kept by design, so these are the day's ordinary tabs.
  const open = () => aer.shell.eval(`document.querySelectorAll(".today .tab[data-id]").length`);
  for (let left = await open(); left > 0; left--) {
    if (!(await aer.tabs()).some(t => t.current)) await aer.pressTab(await aer.shell.eval(`document.querySelector(".today .tab[data-id]").dataset.id`));
    await aer.shell.eval(`aerBridge.emit("shortcut", "close-tab")`);
    await until("a tab to close", async () => (await open()) < left);
  }
  await until("the pages to go", async () => !(await aer.targets()).some(t => t.type === "page" && t.url.startsWith(site.origin)));
  await sleep(500);
  up();
  assert.equal(await aer.shell.eval("typeof aer.navigate"), "function");
});

test("tabs come back after the browser is closed and opened again", async () => {
  await aer.visit(site.origin + "/two");
  await aer.page("/two");
  await aer.tabNamed("Aer test two");
  await sleep(2500); // the shell saves a moment after a change
  await aer.quit();
  assert.equal(aer.fatal(), null);
  await aer.start();
  const tab = await aer.tabNamed("Aer test two");
  assert.ok(tab, "the tab is listed again");
  const page = await aer.page("/two").catch(async error => {
    const tabs = (await aer.tabs()).map(t => `${t.text}${t.current ? " (current)" : ""}`);
    const pages = (await aer.targets()).filter(t => t.type === "page").map(t => t.url);
    throw new Error(`${error.message}; tabs: ${tabs.join(", ")}; pages: ${pages.join(", ")}`);
  });
  await until("the page to load", async () => (await page.eval("document.title")) === "Aer test two");
  up();
});

test("the browser's log holds no fatal error", () => {
  assert.equal(aer.fatal(), null);
});
