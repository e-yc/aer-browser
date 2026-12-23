// Where a site's floating window goes: to the place the person last had it.
// The browser puts it there, so that half needs a build of the fork; that the
// shell keeps the places and hands them back is tested on any engine.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Hosted, STAND_IN, closeAll, sleep, until } from "./harness.mjs";
import { page, startWeb } from "./web.mjs";

const skip = STAND_IN && "ordinary Chrome places its windows its own way";
let web;
let aer;

const FLOATS = `<button id="float" style="position:fixed;left:40px;top:40px;width:120px;height:40px">Float</button><script>
  float.onclick = async () => {
    window.small = await documentPictureInPicture.requestWindow({ width: 400, height: 300 });
    small.document.title = "a small page";
  };
</script>`;
const film = (width, height) => `<button id="float" style="position:fixed;left:40px;top:40px;width:120px;height:40px">Float</button><canvas id="c" width="${width}" height="${height}"></canvas><video id="v" muted autoplay playsinline></video><script>
  const pen = c.getContext("2d");
  setInterval(() => ((pen.fillStyle = "hsl(" + (Date.now() / 20) % 360 + " 60% 50%)"), pen.fillRect(0, 0, c.width, c.height)), 100);
  v.srcObject = c.captureStream(10);
  float.onclick = async () => (window.small = await v.requestPictureInPicture());
</script>`;

before(async () => {
  web = await startWeb();
  web.site("call.example", () => page("A call", FLOATS));
  web.site("film.example", url => page("A film", url.pathname === "/tall" ? film(180, 320) : film(320, 180)));
  aer = new Hosted();
  await aer.start([], web.flags, { AER_GH: "aer-test-has-no-gh" });
  await aer.closeBar();
});
after(() => closeAll(aer, web));

const float = async (path, ready) => {
  const target = await aer.page(path);
  await until("the page", () => target.eval(ready ?? `document.readyState === "complete"`));
  await sleep(300);
  await target.click(100, 60);
  await until("the floating window", () => target.eval("!!window.small && (small.outerWidth ?? small.width) > 0"));
  await sleep(500);
  return target;
};
const box = target => target.eval("({ x: small.screenX, y: small.screenY, width: small.outerWidth, height: small.outerHeight })");
const near = (got, want) => assert.ok(["x", "y", "width", "height"].every(k => want[k] === undefined || Math.abs(got[k] - want[k]) <= 2), JSON.stringify(got) + " is not " + JSON.stringify(want));

test("a site's small page opens again where the person had it", { skip }, async () => {
  await aer.openTab("https://call.example/one");
  let opener = await float("call.example/one");
  const small = await until("its target", () => aer.target(t => t.title === "a small page"));
  const { windowId } = await small.send("Browser.getWindowForTarget");
  await small.send("Browser.setWindowBounds", { windowId, bounds: { left: 90, top: 110, width: 520, height: 420 } });
  const told = await until("the shell to be told", () => aer.shell.eval(`__t.floating.findLast(p => p.site === "call.example" && p.width === 520)`));
  // Counted from the edge of the screen's room for windows, which a Dock at the side takes some of.
  assert.deepEqual([told.kind, told.right, told.bottom, told.x], ["page", false, false, 90 - (await opener.eval("screen.availLeft"))]);
  const left = await box(opener);
  await opener.send("Page.close").catch(() => {});
  await sleep(500);
  // Another tab, so that nothing Chromium itself remembers can have a part in it.
  await aer.openTab("https://call.example/two");
  opener = await float("call.example/two");
  near(await box(opener), left);
  await opener.send("Page.close").catch(() => {});
});

test("a site's video is as large as the person made the last", { skip }, async () => {
  await aer.shell.eval(`aer.setFloating([{ site: "film.example", kind: "video", right: false, bottom: false, x: 60, y: 70, width: 480, height: 270 }])`);
  for (const [path, width, height] of [["film.example/wide", 480, 270], ["film.example/tall", 284, 505]]) {
    await aer.openTab("https://" + path);
    const target = await float(path, "v.videoWidth > 0");
    const got = await target.eval("({ width: small.width, height: small.height })");
    near(got, { width, height });
    await target.send("Page.close").catch(() => {});
    await sleep(500);
  }
});

test("the shell keeps the places, and hands them back when it starts again", async () => {
  const place = (site, x) => ({ site, kind: "video", right: true, bottom: false, x, y: 24, width: 480, height: 270 });
  for (const each of [place("one.example", 10), place("two.example", 20), place("one.example", 30)]) await aer.shell.eval(`aerBridge.emit("floating:place", ${JSON.stringify(each)})`);
  const kept = await until("them to be saved", async () => ((list => list?.some(p => p.x === 30) && list)((await aer.shell.eval("aer.loadSession()"))?.floating)) || null);
  assert.deepEqual(kept.filter(p => p.site.endsWith(".example") && p.kind === "video" && p.y === 24).map(p => [p.site, p.x]), [["two.example", 20], ["one.example", 30]]);
  // The shell's page is loaded afresh, with an ear to what it says.
  await aer.shell.send("Page.enable");
  await aer.shell.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `{
      window.__said = [];
      window.chrome ??= {};
      let say = chrome.send;
      Object.defineProperty(chrome, "send", { configurable: true, set: to => (say = to), get: () => say && ((name, args) => (__said.push(args), say.call(chrome, name, args))) });
    }`,
  });
  await aer.shell.send("Page.reload");
  await sleep(500);
  await aer.shellUp();
  const said = await until("it to hand them back", () => aer.shell.eval(`__said.find(([, channel]) => channel === "floating:set") ?? null`));
  assert.deepEqual(JSON.parse(said[2]), kept);
  assert.ok(aer.alive(), "the browser exited: " + (aer.fatal() ?? "no reason in its log"));
});
