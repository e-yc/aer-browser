// A site's mark at its best, for a favourite's tile (src/main/mark.ts): which of
// the marks a page names is taken, what is not taken for one, and what is said
// of who asks (nothing).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { build } from "esbuild";
import { square } from "./chromium/harness.mjs";

const { outputFiles } = await build({ entryPoints: ["src/main/mark.ts"], bundle: true, write: false, format: "esm", platform: "node", logLevel: "error" });
const mark = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64"));

// One site, whose front page and pictures each test sets before it asks.
let front = "";
let files = {};
const asked = [];
const site = createServer((request, answer) => {
  asked.push({ path: request.url, cookie: request.headers.cookie, referer: request.headers.referer });
  const [type, body] = request.url === "/" ? ["text/html", front] : (files[request.url] ?? []);
  if (body === undefined) return void answer.writeHead(404).end();
  answer.writeHead(200, { "content-type": type }).end(body);
});
site.listen(0, "127.0.0.1");
await once(site, "listening");
after(() => site.close());
const origin = "http://127.0.0.1:" + site.address().port;
const DRAWN = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7"/></svg>`;
const png = side => ["image/png", square(200, 40, 40, side)];
const is = (answer, [type, body]) => assert.equal(answer, "data:" + type + ";base64," + Buffer.from(body).toString("base64"));
async function ask(page, pictures, address = origin + "/") {
  front = `<!doctype html><html><head><title>A site</title>${page}</head><body></body></html>`;
  files = pictures;
  asked.length = 0;
  return mark.largeMark(address);
}

test("a mark drawn to any size is taken before any picture", async () => {
  const drawn = ["image/svg+xml", DRAWN];
  is(await ask(`<link rel="icon" sizes="192x192" href="/large.png"><link rel="alternate icon" type="image/svg+xml" href="/mark.svg"><link rel="apple-touch-icon" href="/home.png">`, { "/mark.svg": drawn, "/large.png": png(192), "/home.png": png(180) }), drawn);
  // And by its ending alone, where the page does not say what kind it is.
  is(await ask(`<link rel=icon href='/mark.svg?v=3'><link rel="icon" sizes="192x192" href="/large.png">`, { "/mark.svg?v=3": drawn, "/large.png": png(192) }), drawn);
});

test("of its pictures, the one nearest to what a tile can use", async () => {
  const pictures = { "/16.png": png(16), "/32.png": png(32), "/96.png": png(96), "/192.png": png(192), "/512.png": png(512), "/home.png": png(180) };
  const page = [16, 32, 512, 192, 96].map(side => `<link rel="icon" type="image/png" sizes="${side}x${side}" href="/${side}.png">`).join("") + `<link rel="apple-touch-icon" sizes="180x180" href="/home.png">`;
  is(await ask(page, pictures), pictures["/96.png"]);
  assert.deepEqual(asked.map(one => one.path), ["/", "/96.png"]);
});

test("the picture for a home screen where it names no other large one, and at its usual place where it names none", async () => {
  is(await ask(`<link rel="shortcut icon" href="/favicon.ico"><link rel="icon" sizes="32x32" href="/32.png"><link rel="apple-touch-icon-precomposed" sizes="152x152" href="/home.png">`, { "/32.png": png(32), "/home.png": png(152) }), png(152));
  is(await ask(`<link rel="shortcut icon" href="/favicon.ico">`, { "/apple-touch-icon.png": png(180) }), png(180));
});

test("nothing where the site has nothing larger than a tab shows already", async () => {
  assert.equal(await ask(`<link rel="shortcut icon" href="/favicon.ico"><link rel="icon" sizes="32x32" href="/32.png">`, { "/32.png": png(32), "/favicon.ico": ["image/x-icon", Buffer.alloc(40)] }), "");
  assert.equal(await ask("", {}), "");
  assert.equal(await mark.largeMark("aer://settings"), "");
  assert.equal(await mark.largeMark("not an address"), "");
});

test("a page that promises more than its picture has, or something that is no picture, is passed over", async () => {
  // It says 192 dots and has sixteen; the next it names is what it says.
  is(await ask(`<link rel="icon" sizes="192x192" href="/said.png"><link rel="apple-touch-icon" href="/home.png">`, { "/said.png": png(16), "/home.png": png(180) }), png(180));
  // A page in the place of a picture, as a site gives for whatever it does not have.
  is(await ask(`<link rel="icon" sizes="128x128" href="/gone.png"><link rel="apple-touch-icon" href="/home.png">`, { "/gone.png": ["image/png", "<!doctype html><title>Not found</title>"], "/home.png": png(180) }), png(180));
  // Never more than four are tried.
  const many = Array.from({ length: 9 }, (_, n) => `<link rel="icon" sizes="${100 + n}x${100 + n}" href="/none-${n}.png">`).join("");
  assert.equal(await ask(many, {}), "");
  assert.equal(asked.length, 5);
});

test("the site is asked for its front page and a picture, and told nothing of who asks or of the page", async () => {
  is(await ask(`<link rel="icon" sizes="128x128" href="/mark.png">`, { "/mark.png": png(128) }, origin + "/account/4711/letters?to=someone#draft"), png(128));
  assert.deepEqual(asked.map(one => one.path), ["/", "/mark.png"]);
  for (const one of asked) assert.deepEqual([one.cookie, one.referer], [undefined, undefined]);
});

test("the links of an open page are ranked the same way, against the page's own address", () => {
  const ranked = mark.rankMarks(
    [
      { rel: "mask-icon", href: "/mask.svg" },
      { rel: "stylesheet", href: "/look.css" },
      { rel: "icon", href: "data:image/png;base64,AAAA" },
      { rel: "ICON", href: "favicon-48.png", sizes: "48x48" },
      { rel: "apple-touch-icon", href: "//pictures.example/home.png", sizes: "120x120 180x180" },
      { rel: "icon", href: "mark.png", sizes: "256x256", type: "image/png" },
      { rel: "icon", href: "https://pictures.example/mark.svg", type: "image/svg+xml" },
    ],
    "https://a.example/letters/inbox",
  );
  assert.deepEqual(ranked.map(one => one.address), ["https://pictures.example/mark.svg", "https://a.example/letters/mark.png", "https://pictures.example/home.png"]);
  // Where it names no picture for a home screen, the usual place for one is tried last.
  assert.deepEqual(mark.rankMarks([], "https://a.example/letters/inbox").map(one => one.address), ["https://a.example/apple-touch-icon.png"]);
  assert.deepEqual(mark.linksIn(`<LINK REL='shortcut icon' data-base-href="/wrong" HREF=/a.png sizes=64x64><link rel="icon" href="b.svg?x=1&amp;y=2" type="image/svg+xml">`), [
    { rel: "shortcut icon", href: "/a.png", sizes: "64x64", type: "" },
    { rel: "icon", href: "b.svg?x=1&y=2", sizes: "", type: "image/svg+xml" },
  ]);
});

test("a fetched mark is kept by what it is, whatever it was called", () => {
  assert.ok(mark.asMark(square(1, 2, 3, 64)).startsWith("data:image/png;base64,"));
  assert.equal(mark.asMark(square(1, 2, 3, 48)), "");
  assert.ok(mark.asMark(Buffer.from(`<?xml version="1.0"?>\n<!-- a mark -->\n` + DRAWN)).startsWith("data:image/svg+xml;base64,"));
  assert.equal(mark.asMark(Buffer.from("<!doctype html><svg></svg>")), "");
  assert.equal(mark.asMark(Buffer.alloc(0)), "");
  assert.equal(mark.asMark(Buffer.concat([square(1, 2, 3, 96), Buffer.alloc(400_000)])), "");
});
