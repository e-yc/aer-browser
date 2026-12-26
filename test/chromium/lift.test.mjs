// The lift: a video taken out of a page that is in sight does not appear in
// its floating window out of nothing. The window starts where the video lies
// in the page, as large as it is there, and glides to its place; put back, it
// glides home first, and only then does the page have the video again. With
// the page out of sight there is nowhere to glide from or to, and nothing
// waits. The browser does this, so it needs a build of the fork.
//
// A page hears little of its video's window: how large it is when it comes,
// each size it comes to rest at, and when it is gone. That is what is looked
// at here. Where the window is on the screen was looked at by hand.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Hosted, STAND_IN, closeAll, sleep, until } from "./harness.mjs";
import { page, startWeb } from "./web.mjs";

const skip = STAND_IN && "ordinary Chrome puts its windows where it likes, all at once";
let web;
let aer;
let still = false;

// A film 480 by 270 in its page. What its window is like is written down each time the page hears of it.
const FILM = `<button id="float" style="position:fixed;left:40px;top:40px;width:120px;height:40px">Float</button>
<canvas id="c" width="320" height="180" style="display:none"></canvas>
<video id="v" muted autoplay playsinline style="position:absolute;left:260px;top:180px;width:480px;height:270px"></video>
<div style="height:3000px"></div>
<script>
  const pen = c.getContext("2d");
  setInterval(() => ((pen.fillStyle = "hsl(" + (Date.now() / 20) % 360 + " 60% 50%)"), pen.fillRect(0, 0, c.width, c.height)), 100);
  v.srcObject = c.captureStream(10);
  window.heard = [];
  const note = what => heard.push({ what, width: window.small?.width, height: window.small?.height, at: Math.round(performance.now()) });
  v.addEventListener("enterpictureinpicture", event => {
    window.small = event.pictureInPictureWindow;
    note("out");
    small.onresize = () => note("size");
  });
  v.addEventListener("leavepictureinpicture", () => note("back"));
  float.onclick = () => v.requestPictureInPicture();
  window.putBack = async () => {
    const began = performance.now();
    await document.exitPictureInPicture();
    return Math.round(performance.now() - began);
  };
</script>`;

before(async () => {
  if (skip) return;
  web = await startWeb();
  web.site("film.example", () => page("A film", FILM));
  web.site("paper.example.com", () => page("The Paper", "<h1>The Paper</h1>"));
  aer = new Hosted();
  await aer.start([], web.flags, { AER_GH: "aer-test-has-no-gh" });
  await aer.newTab();
  // The site's videos float at 400 by 225, as if the person had made one so.
  await aer.shell.eval(`aer.setFloating([{ site: "film.example", kind: "video", right: false, bottom: false, x: 60, y: 70, width: 400, height: 225 }])`);
  await aer.openTab("https://film.example/watch");
  const target = await aer.page("film.example/watch");
  await until("the film", () => target.eval("v.videoWidth > 0"));
  // One who has asked the computer for less motion has none of this.
  still = await target.eval(`matchMedia("(prefers-reduced-motion: reduce)").matches`);
  await sleep(300);
});
after(() => closeAll(aer, web));

const film = () => aer.page("film.example/watch");
const heard = async () => (await film()).eval("heard");
const near = (got, wide, tall) => Math.abs(got.width - wide) <= 2 && Math.abs(got.height - tall) <= 2;
const forget = async () => (await film()).eval("heard.length = 0");
const lift = async () => {
  const target = await film();
  await target.click(100, 60);
  await until("the video to be out", () => target.eval("!!document.pictureInPictureElement"));
};

test("lifted out of its page, a video's window is first as large as the video lies there, and then at its place", { skip }, async () => {
  await lift();
  const came = await until("the window to come to rest", async () => (all => all.some(each => each.what === "size") && all)(await heard()));
  const [out, ...sizes] = came;
  assert.equal(out.what, "out");
  if (still) return void assert.ok(near(out, 400, 225), "with no motion wanted it is at its place at once: " + JSON.stringify(out));
  assert.ok(near(out, 480, 270), "it did not start as the video lies in its page: " + JSON.stringify(out));
  // The page hears of the size it comes to rest at, and of none on the way.
  assert.equal(sizes.length, 1, JSON.stringify(sizes));
  assert.ok(near(sizes[0], 400, 225), JSON.stringify(sizes[0]));
  const took = sizes[0].at - out.at;
  assert.ok(took > 250 && took < 1500, "the way there took " + took + " ms");
});

test("put back, the window goes home first: the page has its video again only then", { skip }, async () => {
  await forget();
  const target = await film();
  const took = await target.eval("putBack()");
  await until("the page to have it back", async () => (await heard()).some(each => each.what === "back"));
  if (!still) assert.ok(took > 250 && took < 1500, "it was back after " + took + " ms");
  // Nothing of the way home was said to the page, nor kept as the place the person would have it.
  assert.deepEqual((await heard()).map(each => each.what), ["back"]);
  await sleep(700);
  const kept = await aer.shell.eval(`__t.floating.filter(place => place.site === "film.example")`);
  assert.deepEqual(kept, [], "the way was taken for the person's doing: " + JSON.stringify(kept));
});

test("the next time it is lifted, it goes to the same place from the same spot", { skip }, async () => {
  await forget();
  await lift();
  const came = await until("the window to come to rest", async () => (all => (still ? all.length : all.some(each => each.what === "size")) && all)(await heard()));
  assert.ok(near(came[0], ...(still ? [400, 225] : [480, 270])), JSON.stringify(came[0]));
  assert.ok(near(came.at(-1), 400, 225), JSON.stringify(came.at(-1)));
});

test("scrolled out of sight, the video has no place to go home to, and is back at once", { skip }, async () => {
  await forget();
  const target = await film();
  await target.eval("scrollTo(0, 1500)");
  await sleep(300);
  const took = await target.eval("putBack()");
  assert.ok(took < 250, "it was waited for " + took + " ms");
  await target.eval("scrollTo(0, 0)");
  await sleep(300);
});

test("from a page that is out of sight a video comes out at its place, and goes back without a way", { skip }, async () => {
  await forget();
  // The person goes to another tab, and what plays goes along by itself.
  await aer.openTab("https://paper.example.com/");
  const target = await film();
  await until("the video to be out", () => target.eval("!!document.pictureInPictureElement"));
  await sleep(700);
  const came = await heard();
  assert.deepEqual(came.map(each => each.what), ["out"], "it was on a way, with nobody to see it");
  assert.ok(near(came[0], 400, 225), JSON.stringify(came[0]));
  const took = await target.eval("putBack()");
  assert.ok(took < 250, "it was waited for " + took + " ms");
});

test("nothing went wrong", { skip }, async () => {
  assert.ok(aer.alive(), "the browser exited: " + (aer.fatal() ?? "no reason in its log"));
});
