// The window itself: a page that fills the screen, and the keys that Chromium
// would have answered with an interface of its own, which nobody sees in Aer.
// Full screen needs a build of the fork. So do the keys, but what the shell
// does once it is told of one is tested on any engine.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Hosted, STAND_IN, startSite, until, sleep } from "./harness.mjs";

const skip = STAND_IN && "ordinary Chrome has a window of its own kind";
let site;
let aer;

before(async () => {
  site = await startSite();
  aer = new Hosted();
  await aer.start([], [], { AER_GH: "aer-test-has-no-gh" });
  await aer.closeBar();
  for (const path of ["/one", "/two", "/three"]) await aer.openTab(site.origin + path);
});
after(async () => {
  await aer?.dispose();
  await site?.close();
});

const up = () => assert.ok(aer.alive(), "the browser exited: " + (aer.fatal() ?? "no reason in its log"));
const size = target => target.eval("({ width: innerWidth, height: innerHeight })");
const same = (a, b) => Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1;
const showing = text => aer.shell.eval(`document.querySelector(${JSON.stringify(text)}) != null`);

// The page of a tab, once the person has gone to it.
async function front(path, name) {
  await aer.pressTab((await aer.tabNamed(name)).id);
  const page = await aer.page(path);
  await until("the page to be in front", () => page.eval(`document.visibilityState === "visible" && document.readyState === "complete"`));
  await sleep(300);
  return page;
}
// The stand-in has none of Aer's keys, so there the shell is told what the fork would tell it.
const press = (target, name, key, how) => (STAND_IN ? aer.shell.eval(`aerBridge.emit("shortcut", ${JSON.stringify(name)})`) : target.shortcut(key, how));
const heard = async t => STAND_IN || (await aer.inFront()) || t.skip("the test window is not in front, and a Mac gives keys only to the one that is");

const filling = page => page.eval("document.fullscreenElement != null");
// A page is given the screen only in answer to something the person does.
async function fill(page) {
  await page.send("Runtime.evaluate", { expression: "document.documentElement.requestFullscreen()", userGesture: true, awaitPromise: true });
  await until("the page to have the whole window", async () => (await filling(page)) && same(await size(page), await size(aer.shell)));
}

test("a page in full screen has all of the screen, and its place in the window afterwards", { skip }, async () => {
  const page = await front("/one", "Aer test one");
  const place = await size(page);
  assert.ok(place.width < (await size(aer.shell)).width, "it starts out inside the shell");
  await fill(page);
  await until("it to be as wide as the screen", () => page.eval("Math.abs(innerWidth - screen.width) <= 1"));
  await until("the shell to know", () => aer.shell.eval(`matchMedia("(display-mode: fullscreen)").matches`));
  await page.eval("document.exitFullscreen()");
  await until("the page to be back in its place", async () => same(await size(page), place));
  await until("the shell to know of that too", () => aer.shell.eval(`!matchMedia("(display-mode: fullscreen)").matches`));
  up();
});

test("a window that fills the screen keeps its sidebar, until a page asks for all of it", { skip }, async () => {
  const page = await front("/one", "Aer test one");
  const { windowId } = await page.send("Browser.getWindowForTarget");
  await page.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "fullscreen" } });
  await until("the window to fill the screen", () => aer.shell.eval("Math.abs(innerWidth - screen.width) <= 1"));
  await sleep(500);
  const place = await size(page);
  assert.ok(place.width < (await size(aer.shell)).width, "the sidebar is still beside the page");
  await fill(page);
  await page.eval("document.exitFullscreen()");
  await until("the page to be beside the sidebar again", async () => same(await size(page), place));
  await page.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
  await until("the window to be itself again", () => aer.shell.eval("innerWidth < screen.width - 1"));
  up();
});

test("a peek can have the whole screen, and is a peek again afterwards", { skip }, async () => {
  await aer.openTab(site.origin + "/pinned");
  const under = await front("/pinned", "Aer test pinned");
  await aer.shell.eval(`aerBridge.emit("shortcut", "toggle-pin")`);
  await sleep(700);
  const at = await under.eval(`(() => { const r = document.getElementById("out").getBoundingClientRect(); return { x: r.x + 4, y: r.y + 4 }; })()`);
  await under.click(at.x, at.y);
  const peek = await until("the peek's page", () => aer.target(t => t.url.startsWith("http://localhost") && t.url.endsWith("/three")));
  await until("the peek to be shown", async () => (await peek.eval("document.visibilityState")) === "visible" && (await size(peek)).width > 100);
  await sleep(500);
  const place = await size(peek);
  await fill(peek);
  await peek.eval("document.exitFullscreen()");
  await until("the peek to be back over the tab", async () => same(await size(peek), place));
  const veil = await aer.shell.eval(`(() => { const r = document.querySelector(".glance-veil").getBoundingClientRect(); return { x: r.x + 6, y: r.y + 6 }; })()`);
  await aer.shell.click(veil.x, veil.y);
  await until("the peek to close", async () => !(await showing(".glance-veil")));
  up();
});

test("a site's question is seen by leaving full screen", { skip }, async () => {
  const page = await front("/one", "Aer test one");
  await fill(page);
  await page.send("Runtime.evaluate", { expression: "void Notification.requestPermission()", userGesture: true });
  await until("the question in the top bar", () => showing(".ask-text"));
  await until("the page to be out of full screen", async () => !(await filling(page)));
  await aer.shell.eval(`aer.answerPermission(__t.asks.at(-1).ask, false)`);
  up();
});

test("Aer's keys work from full screen, and leave it for what they open", { skip }, async t => {
  if (!(await heard(t))) return;
  const page = await front("/one", "Aer test one");
  await fill(page);
  // Chromium itself would not hear this one: its address bar is away in full screen.
  await page.shortcut("l");
  await until("the address to be open for typing", () => aer.shell.eval(`document.activeElement?.closest?.(".bar") != null`));
  await until("the page to be out of full screen", async () => !(await filling(page)));
  await aer.shell.key("Escape", "Escape", 27);
  await until("the bar to close", async () => !(await showing(".bar")));
  up();
});

test("Ctrl+Tab goes by the sidebar's order", async t => {
  if (!(await heard(t))) return;
  // With the second of three pinned, the sidebar has them in an order that is not the one they came in.
  await front("/two", "Aer test two");
  await aer.shell.eval(`aerBridge.emit("shortcut", "toggle-pin")`);
  const order = await until("the pinned tab to go to the top", async () => {
    const names = (await aer.tabs()).map(t => t.text).filter(t => /one|two|three/.test(t));
    return names[0].includes("two") && names;
  });
  assert.deepEqual(order.map(t => t.split("\n")[0]), ["Aer test two", "Aer test one", "Aer test three"]);
  const current = async () => (await aer.tabs()).find(t => t.current)?.text ?? "";
  await press(await front("/two", "Aer test two"), "next-tab", "Tab", { ctrl: true });
  await until("the tab under it", async () => (await current()).includes("one"));
  await sleep(300);
  await press(await aer.page("/one"), "previous-tab", "Tab", { ctrl: true, shift: true });
  await until("the tab above again", async () => (await current()).includes("two"));
  up();
});

test("Ctrl+G opens Aer's find bar, and then goes from match to match", async t => {
  if (!(await heard(t))) return;
  const page = await front("/one", "Aer test one");
  const count = said => until("the bar to say " + said, async () => (await aer.shell.eval(`document.querySelector(".find-count")?.textContent`)) === said);
  await press(page, "find-next", "g");
  await until("the bar to be ready for typing", () => aer.shell.eval(`document.activeElement?.closest?.(".find") != null`));
  await aer.shell.type("needle");
  await count("1 of 3");
  await press(aer.shell, "find-next", "g");
  await count("2 of 3");
  await press(page, "find-next", "g");
  await count("3 of 3");
  await press(page, "find-previous", "g", { shift: true });
  await count("2 of 3");
  assert.equal(await aer.shell.eval(`document.querySelector(".find input").value`), "needle", "the words are still there");
  await aer.shell.eval(`document.querySelector('.find [aria-label="Close find"]').click()`);
  await until("the bar to close", async () => !(await showing(".find")));
  up();
});
