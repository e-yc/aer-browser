// Tests of the features carried over from the Electron build after the first
// round: extensions and their buttons, spaces with their own logins, and
// clearing history. A browser of its own, started with two small extensions.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { Aer, closeAll, sleep, startSite, until } from "./harness.mjs";

// The blocker Aer comes with, when it has been fetched.
const BLOCKER = existsSync("vendor/blocker") && realpathSync("vendor/blocker");
let site;
let aer;

before(async () => {
  site = await startSite();
  aer = new Aer();
  await aer.start([], [...(BLOCKER ? ["--aer-blocker=" + BLOCKER] : []), "--load-extension=" + ["extension-click", "extension-popup"].map(name => resolve("test/chromium", name)).join(",")]);
});

after(() => closeAll(aer, site));

const up = () => assert.ok(aer.alive(), "the browser exited: " + (aer.fatal() ?? "no reason in its log"));
const buttons = () => aer.shell.eval(`[...document.querySelectorAll(".caption .action")].map(b => ({ title: b.title, icon: b.querySelector("img")?.src.slice(0, 22) ?? "", badge: b.querySelector(".action-badge")?.innerText ?? "" }))`);
const press = async title => {
  const at = await aer.shell.eval(`(() => { const r = [...document.querySelectorAll(".caption .action")].find(b => b.title === ${JSON.stringify(title)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await aer.shell.click(at.x, at.y);
};

test("each extension has a button in the top bar, with its icon as data", async () => {
  await aer.visit(site.origin + "/one");
  await aer.page("/one");
  const shown = await until("both buttons with their icons", async () => {
    const found = await buttons();
    return found.length === 2 && found.every(b => b.icon) ? found : null;
  });
  assert.deepEqual(shown.map(b => b.title).sort(), ["Aer test clicker", "Aer test popup"]);
  assert.ok(shown.every(b => b.icon === "data:image/png;base64,"), "icons travel as data: " + JSON.stringify(shown));
  up();
});

test("pressing an extension's button reaches the extension", async () => {
  const answered = async () => (await buttons()).find(b => b.title === "Aer test clicker")?.badge === "hi";
  // It was loaded a moment ago. Until it has run for the first time Chromium lets a press go by.
  for (let tries = 0; tries < 5 && !(await answered()); tries++) {
    await press("Aer test clicker");
    await until("an answer", answered, 1500).catch(() => {});
  }
  assert.ok(await answered(), "the extension's answer is on its button");
  up();
});

test("an extension's popup opens from its button", async () => {
  await press("Aer test popup");
  await until("the popup's page", async () => (await aer.targets()).some(t => t.url.endsWith("/popup.html")));
  up();
});

test("settings lists the extensions, and one can be removed", async () => {
  const listed = await aer.shell.eval("aer.listExtensions()");
  assert.deepEqual(listed.map(e => e.name + " " + e.version).sort(), ["Aer test clicker 1.0", "Aer test popup 2.0"]);
  const left = await aer.shell.eval(`aer.removeExtension(${JSON.stringify(listed.find(e => e.name === "Aer test popup").id)})`);
  assert.deepEqual(left.map(e => e.name), ["Aer test clicker"]);
  await until("its button to go", async () => (await buttons()).length === 1);
  up();
});

test("a space with its own logins keeps its cookies apart, wherever its tab goes", async () => {
  const common = await aer.page("/one");
  await common.eval(`document.cookie = "who=common; path=/"`);
  // A tab of such a space, made the way the shell makes one.
  await aer.shell.eval(`(aer.setProfile("t-apart", "persist:space-test"), aer.loadTab("t-apart", ${JSON.stringify(site.origin + "/two?apart")}))`);
  const apart = await aer.page("/two?apart");
  assert.equal(await apart.eval("document.cookie"), "", "the common profile's cookie is not seen");
  await apart.eval(`document.cookie = "who=apart; path=/"`);
  assert.equal(await common.eval("document.cookie"), "who=common");
  // Off to another site and back: still the space's own storage.
  const elsewhere = site.origin.replace("127.0.0.1", "localhost");
  await apart.eval(`location.href = ${JSON.stringify(elsewhere + "/three?apart")}`);
  const away = await aer.page("localhost");
  await until("the other site", async () => (await away.eval("document.title")) === "Aer test three");
  await away.eval(`location.href = ${JSON.stringify(site.origin + "/tall?apart")}`);
  const back = await aer.page("/tall?apart");
  await until("the way back", async () => (await back.eval("document.title")) === "Aer test tall");
  assert.equal(await back.eval("document.cookie"), "who=apart");
  // A second tab of the same space shares it.
  await aer.shell.eval(`(aer.setProfile("t-apart-2", "persist:space-test"), aer.loadTab("t-apart-2", ${JSON.stringify(site.origin + "/three?second")}))`);
  const second = await aer.page("/three?second");
  assert.equal(await second.eval("document.cookie"), "who=apart");
  up();
});

test("a login used on a site is offered to be kept, and settings lists it and can forget it", async () => {
  await aer.shell.eval(`(window.__offers = [], aer.onLoginOffer(o => __offers.push(o)), 0)`);
  await aer.visit(site.origin + "/login");
  const page = await aer.page("/login");
  await until("the form", async () => (await page.eval("document.title")) === "Aer test login");
  const at = async id => page.eval(`(() => { const r = document.getElementById("${id}").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const user = await at("u");
  await page.click(user.x, user.y);
  await page.type("sam");
  const pass = await at("p");
  await page.click(pass.x, pass.y);
  await page.type("s3cret-pass-for-aer");
  const go = await at("go");
  await page.click(go.x, go.y);
  const offer = await until("the offer to keep it", () => aer.shell.eval("__offers[0]"), 15000);
  assert.deepEqual({ host: offer.host, user: offer.user, update: offer.update }, { host: "127.0.0.1", user: "sam", update: false });
  await aer.shell.eval(`aer.answerLogin(${JSON.stringify(offer.offer)}, true)`);
  const kept = await until("the login in settings", async () => {
    const listed = await aer.shell.eval("aer.listLogins()");
    return listed.length ? listed : null;
  });
  assert.deepEqual(kept.map(l => l.host + " " + l.user), ["127.0.0.1 sam"]);
  assert.deepEqual(await aer.shell.eval(`aer.removeLogin(${JSON.stringify(kept[0].id)})`), []);
  up();
});

test("making a page larger says how large in the top bar", async t => {
  await aer.shell.eval(`(window.__notes = [], aer.onNote(n => __notes.push(n)), 0)`);
  // Ctrl and the plus key, as the keyboard sends them.
  if (!(await aer.pressWithCtrl("="))) return t.skip("the key could not be pressed as a person would");
  await until("the size in the top bar", async () => (await aer.shell.eval("__notes")).includes("110%"));
  up();
});

test("ads and trackers are blocked by the blocker Aer comes with, and the setting turns it off", async t => {
  if (!BLOCKER) return t.skip("the blocker has not been fetched (node chromium/fetch-blocker.mjs)");
  const page = await aer.page("/one");
  // The same server under its other name is another site to the page, as an
  // ad server would be. An address that reaches it answers "not found"; a
  // blocked one never leaves the browser.
  const ad = site.origin.replace("127.0.0.1", "localhost") + "/ad_banner_728x90.png";
  const reached = () => page.eval(`fetch(${JSON.stringify(ad)}, { mode: "no-cors" }).then(() => true, () => false)`);
  await until("the blocker to be at work", async () => !(await reached()), 20000);
  assert.deepEqual(await aer.shell.eval("aer.listExtensions()").then(list => list.filter(e => /uBlock|extName/.test(e.name))), [], "the blocker is part of Aer, not an extension to manage");
  const settings = on => aer.shell.eval(`aer.setSettings({ search: "google", pip: true, glance: true, block: ${on}, little: true, side: "left" })`);
  await settings(false);
  await until("the address to be reached with blocking off", reached);
  await settings(true);
  await until("blocking to be back", async () => !(await reached()));
  up();
});

test("history can be cleared", async () => {
  await until("the visit in history", async () => (await aer.shell.eval("aer.recentHistory()")).length > 0);
  await aer.shell.eval("aer.clearHistory()");
  await until("history to empty", async () => (await aer.shell.eval("aer.recentHistory()")).length === 0);
  up();
});

test("the browser's log holds no fatal error", async () => {
  await sleep(300);
  assert.equal(aer.fatal(), null);
});
