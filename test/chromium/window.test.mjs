// The window itself: a page that fills the screen, and the keys that Chromium
// would have answered with an interface of its own, which nobody sees in Aer.
// Full screen needs a build of the fork. So do the keys, but what the shell
// does once it is told of one is tested on any engine.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { Hosted, STAND_IN, closeAll, sleep, startSite, until } from "./harness.mjs";

const skip = STAND_IN && "ordinary Chrome has a window of its own kind";
let site;
let aer;

before(async () => {
  site = await startSite();
  aer = new Hosted();
  // Without a key, and with no Claude Code on this computer, the agent's panel would have a form for one in place of its box.
  await aer.start([], [], { AER_GH: "aer-test-has-no-gh", AER_AGENT_KEY: "test-key" });
  await aer.newTab();
  for (const path of ["/one", "/two", "/three"]) await aer.openTab(site.origin + path);
});
after(() => closeAll(aer, site));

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
// A page is given the screen only in answer to something the person does. A Mac
// slides the window back once the one before it is done, and until it has, a build
// with Chromium's own checks in it does not stand for another.
async function fill(page) {
  if (process.platform === "darwin") await sleep(1000);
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
    // The last of them may not have said its name yet.
    return names.length === 3 && names[0].includes("two") && names;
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

test("what is typed goes to the box a shortcut opens, and to the page once that is closed", { skip }, async () => {
  const page = await front("/one", "Aer test one");
  const has = (target, what) => until(what + " to have the keyboard", () => target.eval("document.hasFocus()"));
  await has(page, "the page");
  for (const [shortcut, box, close] of [
    ["agent", ".agent textarea", `aerBridge.emit("shortcut", "agent")`],
    ["find", ".find input", `document.querySelector('.find [aria-label="Close find"]').click()`],
    ["new-tab", ".newtab-field input", `document.querySelector(".newtab-field input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))`],
  ]) {
    await aer.shell.eval(`aerBridge.emit("shortcut", ${JSON.stringify(shortcut)})`);
    await until(box + " to be the one in use", () => aer.shell.eval(`!!document.querySelector(${JSON.stringify(box)}) && document.activeElement === document.querySelector(${JSON.stringify(box)})`));
    await has(aer.shell, box);
    assert.equal(await page.eval("document.hasFocus()"), false, "and not the page with " + box);
    await aer.shell.eval(close);
    await has(page, "the page, after " + box + ",");
  }
  up();
});

test("a tab that is gone to takes the place of what lies over the page, and that opens again", { skip }, async () => {
  const one = await front("/one", "Aer test one");
  const two = await aer.page("/two");
  const shortcut = name => aer.shell.eval(`aerBridge.emit("shortcut", ${JSON.stringify(name)})`);
  const inFront = page => until("the page in front", () => page.eval(`document.visibilityState === "visible" && document.hasFocus()`));
  // A tab's number is its place in the sidebar, and one that was pinned above has moved.
  const names = (await aer.tabs()).map(t => t.text);
  const numberOf = name => "tab-" + (names.findIndex(text => text.includes(name)) + 1);
  const [toOne, toTwo] = ["Aer test one", "Aer test two"].map(numberOf);
  for (const [name, what] of [["new-tab", ".newtab"], ["settings", ".picker.settings"]]) {
    await inFront(one);
    for (const [there, next] of [[two, toTwo], [one, toOne]]) {
      await shortcut(name);
      await until(what + " to have the keyboard", () => aer.shell.eval(`document.hasFocus() && !!document.activeElement.closest(${JSON.stringify(what)})`));
      await shortcut(next);
      await inFront(there);
      await until(what + " to be gone", async () => !(await showing(what)));
    }
  }
  // For a new tab the page in front goes out of sight. One that is gone to in the middle of that is there to stay.
  for (const moment of [0, 20, 40, 60, 90, 130, 180]) {
    await aer.shell.eval(`(async () => {
      aerBridge.emit("shortcut", "new-tab");
      await new Promise(r => setTimeout(r, ${moment}));
      aerBridge.emit("shortcut", "${toTwo}");
    })()`);
    await sleep(500);
    assert.equal(await two.eval("document.visibilityState"), "visible", `gone to after ${moment} ms`);
    await aer.pressTab((await aer.tabNamed("Aer test one")).id);
    await inFront(one);
  }
  up();
});

test("a page is there again once what lay over it is closed, however soon that is", { skip }, async () => {
  const page = await front("/one", "Aer test one");
  // A new tab takes its place, and is left again with Escape.
  for (const moment of [0, 15, 30, 60, 90, 120, 400]) {
    await aer.shell.eval(`(async () => {
      aerBridge.emit("shortcut", "new-tab");
      while (!document.querySelector(".newtab-field input")) await new Promise(r => setTimeout(r));
      await new Promise(r => setTimeout(r, ${moment}));
      document.querySelector(".newtab-field input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    })()`);
    await sleep(500);
    assert.equal(await page.eval("document.visibilityState"), "visible", `left after ${moment} ms`);
  }
  // Behind the command bar it is a picture of itself, and it takes a moment to change places with that.
  for (const moment of [0, 15, 30, 60, 90, 120, 400]) {
    await aer.shell.eval(`(async () => {
      aerBridge.emit("shortcut", "focus-address");
      while (!document.querySelector(".bar input")) await new Promise(r => setTimeout(r));
      await new Promise(r => setTimeout(r, ${moment}));
      document.querySelector(".bar input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    })()`);
    await sleep(500);
    assert.equal(await page.eval("document.visibilityState"), "visible", `closed after ${moment} ms`);
  }
  up();
});

test("a page that opens a window by script goes on, and so does the window", async () => {
  const page = await front("/three", "Aer test three");
  for (const [what, opening] of [
    ["a pop-up", `window.open("/two?opened", "_blank", "width=500,height=400")`],
    ["a small floating page", `documentPictureInPicture.requestWindow({ width: 300, height: 200 })`],
  ]) {
    const opened = page.send("Runtime.evaluate", { expression: `(async () => !!(window.small = await ${opening}))()`, userGesture: true, awaitPromise: true, returnByValue: true });
    const { result } = await Promise.race([opened, sleep(6000).then(() => ({ result: { value: "no answer for six seconds" } }))]);
    assert.equal(result.value, true, what);
    await until(what + " to be ready", () => page.eval(`small.document.readyState === "complete"`));
    await page.eval("small.close()");
  }
  up();
});

test("what Aer puts into a page is there before any code of the page's own", async () => {
  await aer.shell.eval(`aer.setBoost("127.0.0.1", "h1 { color: rgb(1, 2, 3) }")`);
  // Several, since it would be a race, and most of them might be won.
  for (let i = 1; i <= 6; i++) {
    await aer.openTab(`${site.origin}/first?${i}`);
    const page = await aer.page(`/first?${i}`);
    assert.equal(await until("the page", () => page.eval("window.first")), "rgb(1, 2, 3)", `tab ${i}`);
    await page.send("Page.close").catch(() => {});
  }
  await aer.shell.eval(`aer.setBoost("127.0.0.1", "")`);
  up();
});

test("a new tab runs nothing until whoever holds it lets it go", { skip }, async () => {
  const browser = await aer.browser();
  const held = [];
  const hear = ({ data }) => {
    const { method, params } = JSON.parse(data);
    if (method === "Target.attachedToTarget" && params.waitingForDebugger) held.push(params.sessionId);
  };
  browser.socket.addEventListener("message", hear);
  try {
    // The host lets go of it soon enough to win most races, so this is one that takes its time.
    await browser.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: "page" }] });
    await aer.openTab(`${site.origin}/first?held`);
    await until("the tab to be held", () => held.length);
    const page = await aer.page("/first?held");
    await sleep(700);
    assert.equal(await page.eval("window.first ?? location.href"), "about:blank");
    await browser.send("Runtime.runIfWaitingForDebugger", {}, held.at(-1));
    await until("the page", () => page.eval("window.first"));
  } finally {
    browser.socket.removeEventListener("message", hear);
    await browser.send("Target.setAutoAttach", { autoAttach: false, waitForDebuggerOnStart: false, flatten: true });
  }
  up();
});

// What is open is written down once, and a terminal, the agent and the cards are there once.
const shells = async () => (await aer.targets()).filter(t => t.url.startsWith("chrome://aer/index.html") || t.url.includes("/index.html?aer")).length;
// Every file Aer itself writes, for what it may have noted. Its interface is laid out there as well, and that is no note.
const noted = words => {
  const found = [];
  const look = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const at = join(dir, entry.name);
      if (entry.isDirectory()) /^(blocker|shell-\d+)$/.test(entry.name) || look(at);
      else if (/^aer/.test(relative(aer.profile, at).split(sep).at(-1)) || at.includes("aer-host")) readFileSync(at, "utf8").includes(words) && found.push(entry.name);
    }
  };
  look(aer.profile);
  return found;
};

test("a private window has no part in Aer, and nothing of it is kept", async () => {
  const tabs = (await aer.tabs()).length, before = await shells();
  await aer.shell.eval(`aer.setBoost("localhost", "h1 { color: rgb(1, 2, 3) }")`);
  const browser = await aer.browser();
  const { browserContextId } = await browser.send("Target.createBrowserContext");
  const url = site.origin.replace("127.0.0.1", "localhost") + "/first?";
  // The same site in the person's own window shows that it would have been noticed.
  await aer.openTab(url + "for-all-to-see");
  const own = await aer.page("for-all-to-see");
  assert.equal(await until("the person's own page", () => own.eval("window.first")), "rgb(1, 2, 3)");
  await browser.send("Target.createTarget", { url: url + "for-nobody", browserContextId, newWindow: true });
  const page = await aer.page("for-nobody");
  assert.notEqual(await until("the private page", () => page.eval("window.first")), "rgb(1, 2, 3)", "Aer was at work in it");
  // Long enough for it to have been written down.
  await until("the person's own page to be noted", () => STAND_IN || noted("for-all-to-see").length);
  await sleep(1200);
  assert.deepEqual(noted("for-nobody"), []);
  assert.equal(await shells(), before, "it has a shell");
  assert.equal((await aer.tabs()).length, tabs + 1, "it is among the tabs");
  await browser.send("Target.disposeBrowserContext", { browserContextId });
  await aer.shell.eval(`aer.setBoost("localhost", "")`);
  up();
});

test("a second window is Chromium's own, and leaves what is in Aer's as it is", { skip }, async () => {
  const tabs = (await aer.tabs()).map(t => t.id);
  const { targetId } = await (await aer.browser()).send("Target.createTarget", { url: site.origin + "/two?beside", newWindow: true });
  const page = await aer.page("/two?beside");
  await until("its page", () => page.eval(`document.readyState === "complete"`));
  await sleep(1500);
  assert.equal(await shells(), 1);
  assert.deepEqual((await aer.tabs()).map(t => t.id), tabs);
  assert.deepEqual(noted("beside"), []);
  // The host still answers the window that was there first.
  assert.notEqual(await aer.shell.eval(`Promise.race([aer.agentState().then(s => s ?? "none"), new Promise(r => setTimeout(r, 4000, "no answer"))])`), "no answer");
  await (await aer.browser()).send("Target.closeTarget", { targetId });
  up();
});

test("started once more, Aer opens what it is given in the window it has, and else no window at all", { skip }, async () => {
  const tabs = (await aer.tabs()).length;
  assert.equal(await aer.again(), 0);
  await sleep(1500);
  assert.equal(await shells(), 1);
  assert.equal((await aer.tabs()).length, tabs);
  const windows = async () => new Set(await Promise.all((await aer.targets()).filter(t => t.type === "page" && t.url.startsWith("http")).map(async t => (await (await aer.browser()).send("Browser.getWindowForTarget", { targetId: t.id })).windowId))).size;
  assert.equal(await windows(), 1);
  assert.equal(await aer.again([site.origin + "/two?again"]), 0);
  await until("the page it was given to be a tab", async () => (await aer.tabs()).length === tabs + 1);
  assert.equal(await windows(), 1);
  assert.equal(await shells(), 1);
  up();
});

test("the worker behind a page is left alone, so that it can go to rest", async () => {
  await aer.openTab(site.origin + "/worker");
  const page = await aer.page("/worker");
  await until("the worker", () => page.eval("window.ready"));
  const { targetInfos } = await (await aer.browser()).send("Target.getTargets", { filter: [{}] });
  const workers = targetInfos.filter(t => t.type === "service_worker" && t.url.startsWith(site.origin));
  // Chromium lets no worker rest while somebody watches it.
  assert.deepEqual(workers.map(t => t.attached), [false]);
  up();
});
