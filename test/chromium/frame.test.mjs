// What is around the page: the address at the head of the sidebar, and compact
// mode, where nothing is left around it but an even margin. Whatever Aer has to
// say then has to find a place, and the sidebar comes out over a picture of the
// page. The places are the shell's own; how large the page is, the page is asked.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Hosted, STAND_IN, closeAll, sleep, square, until } from "./harness.mjs";
import { page, startWeb } from "./web.mjs";

const MAC = process.platform === "darwin";
const quoted = JSON.stringify;
let web;
let aer;
const ids = {};

const inShell = expression => aer.shell.eval(expression);
const shortcut = name => inShell(`aerBridge.emit("shortcut", ${quoted(name)})`);
const box = selector => inShell(`(r => r && { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom })(document.querySelector(${quoted(selector)})?.getBoundingClientRect())`);
const is = name => inShell(`document.querySelector(".window").classList.contains(${quoted(name)})`);
const move = (x, y) => aer.shell.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
// The left button of the mouse: pressed, moved while it is held, and let go.
const held = (type, x, y) => aer.shell.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
const middle = async selector => (r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }))(await box(selector));
// What is being carried, as it is drawn: a tile or a row, how it is turned, how large, and what it shows.
const carried = () =>
  inShell(`(ghost => ghost && (style => ({ tile: ghost.classList.contains("tile"), turned: style.rotate, width: ghost.offsetWidth, height: ghost.offsetHeight, left: ghost.offsetLeft, top: ghost.offsetTop, picture: ghost.querySelector("img")?.src ?? "", says: ghost.innerText.trim(), line: style.borderTopWidth + " " + style.outlineStyle, shadow: style.boxShadow }))(getComputedStyle(ghost)))(document.querySelector(".drag-ghost"))`);
const favourites = () => inShell(`[...document.querySelectorAll(".fav")].map(tile => tile.dataset.id)`);
const stillPicture = () => inShell(`!!document.querySelector(".page").style.backgroundImage`);
// What is left of the window on each side of the page, all around.
const around = () => inShell(`(r => [r.left, r.top, innerWidth - r.right, innerHeight - r.bottom].map(n => Math.round(n * 10) / 10))(document.querySelector(".page").getBoundingClientRect())`);
const size = target => target.eval("[innerWidth, innerHeight]");
// The page's own word for how large it is: as large as the place the shell has kept for it.
async function fills(path) {
  const it = await aer.page(path);
  await until("the page to have all of its place", async () => {
    const [is, place] = [await size(it), await box(".page")];
    return Math.abs(is[0] - place.width) <= 1 && Math.abs(is[1] - place.height) <= 1;
  });
}
async function setting(label, value) {
  await inShell(`document.querySelector('[aria-label="Settings"]').click()`);
  await until("the settings", () => inShell(`!!document.querySelector(".settings")`));
  await inShell(`[...document.querySelector('.setting[aria-label=${quoted(label)}]').querySelectorAll("button")].find(b => b.textContent === ${quoted(value)}).click()`);
  await inShell(`document.querySelector(".settings").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await until("the settings to go", () => inShell(`!document.querySelector(".settings")`));
}
async function choose(selector, label) {
  const at = await aer.hover(selector);
  await aer.shell.click(at.x, at.y, "right");
  await until("the menu", () => inShell(`!!document.querySelector(".menu-layer button")`));
  await inShell(`[...document.querySelectorAll(".menu-layer button")].find(b => b.innerText === ${quoted(label)}).click()`);
  await until("the menu to close", () => inShell(`!document.querySelector(".menu-layer")`));
}
async function callOut() {
  await inShell(`document.querySelector(".edge").dispatchEvent(new MouseEvent("mouseenter"))`);
  await until("the sidebar over the page", () => is("peek"));
  await sleep(300);
}
const putBack = () => until("the page to be live again", async () => !(await is("peek")) && !(await inShell(`document.querySelector(".page").style.backgroundImage`)));

before(async () => {
  web = await startWeb();
  for (const [host, title, body] of [
    ["notes.example", "Notes", "<h1>Notes</h1><p>a needle, and another needle</p>"],
    ["plain.example", "Plain", "<h1>Plain</h1>"],
    ["sign-in.accounts.western-europe.somewhere.example", "Sign in", "<h1>Sign in</h1>"],
  ]) web.site(host, () => page(title, body));
  aer = new Hosted();
  await aer.start([], [...web.flags], { AER_GH: "aer-test-has-no-gh", AER_AGENT_KEY: "test-key" });
  await aer.newTab();
  await setting("Address", "In the sidebar");
  ids.long = await aer.openTab("https://sign-in.accounts.western-europe.somewhere.example/v3/start?from=mail#top");
  ids.plain = await aer.openTab("https://plain.example/");
  ids.notes = await aer.openTab("https://notes.example/a/caf%C3%A9?draft=1");
  await until("the address of the last", () => inShell(`document.querySelector(".side-bar .address-site")?.innerText === "notes.example"`));
});
after(() => closeAll(aer, web));

test("the address says whose page it is first, and where in it more quietly", async () => {
  const [site, rest] = await inShell(`[".address-site", ".address-rest"].map(what => (e => [e.innerText, getComputedStyle(e).color, Number(getComputedStyle(e).fontWeight)])(document.querySelector(".side-bar " + what)))`);
  assert.deepEqual([site[0], rest[0]], ["notes.example", "/a/café"], "what is asked of the page is not part of where it is");
  assert.ok(site[1] !== rest[1] && site[2] > rest[2], `both look the same: ${site} and ${rest}`);
  // Of a page that is all of its site there is only that.
  await aer.pressTab(ids.plain);
  await until("the other's", () => inShell(`document.querySelector(".side-bar .address").innerText.trim() === "plain.example"`));
});

test("of a long name the end stays in sight, which is the part that says whose it is", async () => {
  await aer.pressTab(ids.long);
  const long = "sign-in.accounts.western-europe.somewhere.example";
  await until("its address", () => inShell(`document.querySelector(".side-bar .address-site").textContent === ${quoted(long)}`));
  const [name, room] = [await box(".side-bar .address-site bdi"), await box(".side-bar .address-site")];
  assert.ok(name.width > room.width + 20, "there is room for all of it, and nothing to be seen here");
  assert.ok(Math.abs(name.right - room.right) <= 1, `it ends ${name.right - room.right} past what can be seen`);
});

test("a space takes no room for a name until given one, and can be cleared again", async () => {
  assert.equal(await box(".space-name"), undefined);
  const rename = async (name, key = "Enter") => {
    await choose(".space-dot.current", "Rename");
    await until("the name to have the keyboard", () => inShell(`document.activeElement.matches("input.space-name")`));
    await inShell(`document.activeElement.value = ${quoted(name)}`);
    await aer.shell.key(key, key, key === "Enter" ? 13 : 27);
    await until("editing to end", () => inShell(`!document.querySelector("input.space-name")`));
  };
  await rename("  Home  ");
  assert.ok((await box("button.space-name")).height <= 26);
  await until("the name to be saved", async () => (await inShell("aer.loadSession()"))?.spaces[0].name === "Home");
  await rename("", "Escape");
  assert.equal(await inShell(`document.querySelector(".space-name").textContent`), "Home");
  await rename("   ");
  assert.equal(await box(".space-name"), undefined);
  await until("the name to be saved empty", async () => (await inShell("aer.loadSession()"))?.spaces[0].name === "");
});

test("swiping away while naming a new space leaves the name with that space", async () => {
  await aer.press('[aria-label="New space"]');
  await until("the new space's empty field", () => inShell(`document.activeElement.matches("input.space-name") && document.activeElement.value === ""`));
  await aer.shell.type("Work");
  await inShell(`document.querySelector(".sidebar").dispatchEvent(new WheelEvent("wheel", { deltaX: -100, bubbles: true }))`);
  await until("the first space", () => box(".space-dot:first-child.current"));
  assert.equal(await box(".space-name"), undefined);
  assert.equal(await inShell(`document.querySelector(".space-dot:nth-child(2)").title`), "Work");
  await choose(".space-dot:nth-child(2)", "Delete space");
});

test("favourites fill each row equally, up to three across", async () => {
  const added = [];
  for (let n = 1; n <= 5; n++) {
    const id = await aer.openTab("https://plain.example/fav/" + n, true);
    added.push(id);
    await choose(`.tab[data-id="${id}"] .tab-name`, "Add to favourites");
    await until("the favourite", () => box(`.fav[data-id="${id}"]`));
    const tiles = await inShell(`[...document.querySelectorAll(".fav")].map(b => ({ row: b.offsetTop, x: b.offsetLeft, width: b.offsetWidth }))`);
    const rows = Object.values(Object.groupBy(tiles, tile => tile.row));
    assert.deepEqual(rows.map(row => row.length), n <= 3 ? [n] : [3, n - 3]);
    const width = (await box(".favs")).width;
    for (const row of rows) {
      assert.ok(row.every(tile => Math.abs(tile.width - row[0].width) <= 1));
      assert.ok(Math.abs(row.at(-1).x + row.at(-1).width - row[0].x - width) <= 1);
    }
  }
  for (const id of added) {
    await choose(`.fav[data-id="${id}"]`, "Remove from favourites");
    await inShell(`document.querySelector('.tab[data-id="${id}"] .tab-close').click()`);
  }
});

test("favourites keep the site's colour and tint their tiles even in the background", async () => {
  for (const [name, rgb] of [["red", [228, 36, 30]], ["blue", [28, 80, 215]]]) {
    web.site(name + ".example", url => url.pathname === "/favicon.ico" ? { type: "image/png", body: square(...rgb) } : page(name, ""));
    const id = await aer.openTab("https://" + name + ".example/", true);
    const row = `.tab[data-id="${id}"]`, fav = `.fav[data-id="${id}"]`;
    await choose(row + " .tab-name", "Add to favourites");
    await until("the site's colour", () => inShell(`document.querySelector('${fav} .fav-icon')?.style.getPropertyValue("--accent")`));
    const mark = await inShell(`(() => {
      const img = document.querySelector('${fav}:not(.current) img');
      const style = getComputedStyle(img);
      const pen = new OffscreenCanvas(1, 1).getContext("2d");
      pen.fillStyle = getComputedStyle(img.parentElement).backgroundColor;
      pen.fillRect(0, 0, 1, 1);
      return { width: img.width, pixels: img.naturalWidth, scale: devicePixelRatio, filter: style.filter, opacity: style.opacity,
        tint: [...pen.getImageData(0, 0, 1, 1).data] };
    })()`);
    assert.equal(mark.width, 20);
    if (mark.scale >= 2) assert.ok(mark.pixels >= 32, "the 2x frame was lost");
    assert.equal(mark.filter, "none");
    assert.equal(mark.opacity, "1");
    const [red, , blue, alpha] = mark.tint;
    assert.ok(alpha > 0 && alpha < 100 && (name === "red" ? red > blue : blue > red), "the tile's colour: " + mark.tint);
    await choose(fav, "Remove from favourites");
    await inShell(`document.querySelector('${row} .tab-close').click()`);
  }
});

test("the favourite one is on stands out from the paper, with its shadow down to the right", async () => {
  await aer.pressTab(ids.plain);
  await choose(`.tab[data-id="${ids.plain}"] .tab-name`, "Add to favourites");
  await until("the favourite", () => inShell(`!!document.querySelector(".fav.current")`));
  const { border, shadow } = await inShell(`(style => ({ border: style.borderTopWidth, shadow: style.boxShadow }))(getComputedStyle(document.querySelector(".fav.current")))`);
  assert.equal(border, "0px");
  // Each as Chromium writes it: a colour, then how far to the right and down, how soft, and how much larger.
  const thrown = shadow.split(/,(?![^(]*\))/).map(one => one.replace(/(rgba?|color|oklab|oklch)\([^)]*\)/, "").match(/-?[\d.]+px/g).map(parseFloat));
  const under = thrown.filter(([right, down, soft]) => soft > 0 && (right || down));
  assert.ok(under.length && under.every(([right, down]) => right > 0 && down > 0), "it is thrown elsewhere: " + shadow);
  // And it is a shadow alone: no line round the tile, and none of light along its edge.
  assert.doesNotMatch(shadow, /inset/);
  assert.ok(thrown.every(([right, down]) => right > 0 && down > 0), "there is a line round it: " + shadow);
});

test("under the hand a favourite gets the thin outline everything gets, and no shadow", async () => {
  await choose(`.tab[data-id="${ids.notes}"] .tab-name`, "Add to favourites");
  const other = `.fav[data-id="${ids.notes}"]`;
  await until("the second favourite", () => box(other));
  const look = () => inShell(`(style => ({ line: style.outlineStyle + " " + style.outlineWidth, clear: /, 0\\)$/.test(style.outlineColor), shadow: style.boxShadow, ground: style.backgroundColor }))(getComputedStyle(document.querySelector(${quoted(other)})))`);
  await move(600, 500);
  const rest = await until("it to be at rest", async () => (state => state.clear && state)(await look()));
  assert.deepEqual([rest.line, rest.shadow], ["solid 1px", "none"]);
  await aer.hover(other);
  const pointed = await until("its outline", async () => (state => !state.clear && state)(await look()));
  assert.deepEqual([pointed.line, pointed.shadow, pointed.ground], ["solid 1px", "none", rest.ground]);
  await move(600, 500);
});

test("a favourite that is picked up is carried as itself, upright, and leaves its place empty", async () => {
  const fav = `.fav[data-id="${ids.notes}"]`;
  const [from, at, before] = [await box(fav), await middle(fav), await favourites()];
  const shown = await inShell(`document.querySelector(${quoted(fav)} + " img, " + ${quoted(fav)} + " .mark")?.src ?? ""`);
  await held("mousePressed", at.x, at.y);
  await held("mouseMoved", at.x + 4, at.y + 3);
  await held("mouseMoved", at.x + 9, at.y + 7);
  const it = await until("what is carried", carried);
  assert.equal(it.tile, true);
  assert.equal(it.turned, "none");
  assert.deepEqual([it.width, it.height], [Math.round(from.width), Math.round(from.height)]);
  // It has left from where it lay, by as much as the hand has moved.
  assert.ok(Math.abs(it.left - (from.x + 9)) <= 1 && Math.abs(it.top - (from.y + 7)) <= 1, "it is at " + [it.left, it.top]);
  assert.equal(it.picture, shown);
  assert.equal(it.line, "0px none");
  assert.notEqual(it.shadow, "none");
  // Where it lay there is an empty place, drawn as any place a thing can be put.
  const place = await inShell(`(tile => ({ lifted: tile.classList.contains("lifted"), line: getComputedStyle(tile).outlineStyle, inside: getComputedStyle(tile.firstElementChild).visibility }))(document.querySelector(${quoted(fav)}))`);
  assert.deepEqual(place, { lifted: true, line: "dashed", inside: "hidden" });
  // Within the sidebar nothing lies over the page, which stays as it is.
  assert.equal(await stillPicture(), false);
  await held("mouseReleased", at.x + 9, at.y + 7);
  await until("it to be put down", async () => !(await carried()));
  assert.deepEqual(await favourites(), before);
});

test("carried out over the page it lies over a picture of it, and the page is live again once it is let go", { skip: STAND_IN && "ordinary Chrome has no page above the shell" }, async () => {
  const fav = `.fav[data-id="${ids.notes}"]`;
  const [at, over, before] = [await middle(fav), await middle(".page"), await favourites()];
  await held("mousePressed", at.x, at.y);
  await held("mouseMoved", at.x + 6, at.y);
  await held("mouseMoved", over.x, over.y);
  await until("the page to be a picture", stillPicture);
  const it = await carried();
  assert.equal(it.tile, true);
  const room = await box(".page");
  assert.ok(it.left > room.x && it.top > room.y && it.left + it.width < room.right && it.top + it.height < room.bottom, "it is not over the page");
  // Let go there, it goes nowhere: back to where it lay.
  await held("mouseReleased", over.x, over.y);
  await until("it to be put down", async () => !(await carried()));
  await until("the page to be live again", async () => !(await stillPicture()));
  assert.deepEqual(await favourites(), before);
});

test("over the tabs it is a row with its name, and let go before another favourite it lies there", async () => {
  const [fav, first] = [`.fav[data-id="${ids.notes}"]`, `.fav[data-id="${ids.plain}"]`];
  const [at, tabs, before] = [await middle(fav), await middle(`.tab[data-id="${ids.long}"]`), await favourites()];
  assert.deepEqual(before, [ids.plain, ids.notes]);
  await held("mousePressed", at.x, at.y);
  await held("mouseMoved", at.x, at.y + 6);
  await held("mouseMoved", tabs.x, tabs.y);
  const row = await until("it to be a row", async () => (it => it && !it.tile && it)(await carried()));
  assert.equal(row.turned, "none");
  assert.match(row.says, /Notes|notes\.example/);
  // Back over the favourites it is a tile again, and the one it would lie before shows where.
  const there = await box(first);
  await held("mouseMoved", there.x + 6, there.y + there.height / 2);
  await until("it to be a tile again", async () => (await carried())?.tile);
  await until("where it would land", () => inShell(`document.querySelector(${quoted(first)}).classList.contains("drop-before")`));
  await held("mouseReleased", there.x + 6, there.y + there.height / 2);
  await until("it to lie first", async () => (await favourites())[0] === ids.notes);
  assert.deepEqual(await favourites(), [ids.notes, ids.plain]);
  await until("it to be put down", async () => !(await carried()));
  await choose(fav, "Remove from favourites");
});

test("a favourite's tile shows its site's larger mark, taken through its page", { skip: STAND_IN && "the host is the one that asks" }, async () => {
  web.site("marked.example", url =>
    url.pathname === "/mark.png" ? { type: "image/png", body: square(20, 120, 200, 192) } : url.pathname === "/favicon.ico" ? { type: "image/png", body: square(20, 120, 200, 32) } : page("Marked", "", `<link rel="icon" sizes="192x192" href="/mark.png">`),
  );
  const id = await aer.openTab("https://marked.example/", true);
  const [row, fav] = [`.tab[data-id="${id}"]`, `.fav[data-id="${id}"]`];
  await choose(row + " .tab-name", "Add to favourites");
  // As many dots as a tile can use, and no more than that is kept.
  const mark = await until("its larger mark", () => inShell(`(img => img && img.naturalWidth > 64 && { width: img.width, dots: img.naturalWidth })(document.querySelector(${quoted(fav + " img")}))`));
  assert.deepEqual(mark, { width: 20, dots: 128 });
  await choose(fav, "Remove from favourites");
  await inShell(`document.querySelector('${row} .tab-close').click()`);
});

test("with the sidebar put away the page has the window, but for the same margin all around", async () => {
  await aer.pressTab(ids.notes);
  await fills("notes.example");
  await shortcut("toggle-sidebar");
  await until("the page to have the window", async () => (await around()).every(n => n === 6));
  assert.ok(!(await box(".top")), "there is still a bar");
  await fills("notes.example");
  // The page's corners have the same middle as the window's, unless that would leave hardly any.
  const round = await inShell(`parseFloat(getComputedStyle(document.querySelector(".page")).borderTopLeftRadius)`);
  const { corner } = await inShell(`aer.frameWindow({ radius: ${round}, buttons: false })`);
  assert.equal(round, Math.max(3, corner - 6));
});

test("something to answer brings a bar, and the page has its room back afterwards", async () => {
  await shortcut("find");
  await until("the bar", () => box(".top .find"));
  const [, above, , below] = await around();
  assert.ok(above > 20 && below === 6, `the page has ${above} above it and ${below} below`);
  await fills("notes.example");
  await inShell(`document.querySelector(".find input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await until("the bar to go", async () => (await around()).every(n => n === 6));
  await fills("notes.example");
});

test("a passing note floats over the page, which stays as it is", async () => {
  // The shell draws it and hands it to the browser, which has no page for a test to ask about it.
  await inShell(`(window.__floated = [], aer.floatNote = (real => note => (__floated.push(note), real(note)))(aer.floatNote), window.__moved = 0, window.__watch = new ResizeObserver(() => __moved++), __watch.observe(document.querySelector(".page")), 0)`);
  await sleep(200);
  await inShell(`(__moved = 0, aerBridge.emit("note", "Copied"), 0)`);
  const note = await until("the note", () => inShell(`__floated.find(Boolean)`));
  await until("it to be put away", () => inShell(`__floated.length > 1 && __floated.at(-1) === null`));
  const [wide] = await inShell("[innerWidth]");
  assert.match(note.picture, /^data:image\/png;base64,/);
  assert.ok(Math.abs(note.x + note.width / 2 - wide / 2) <= 1 && note.y < 40, "it is not at the top in the middle: " + quoted({ ...note, picture: "" }));
  const drawn = await inShell(`(async () => { const image = new Image(); image.src = __floated.find(Boolean).picture; await image.decode(); return image.width / devicePixelRatio; })()`);
  assert.ok(Math.abs(drawn - note.width) <= 1, `it is ${drawn} wide, in a place of ${note.width}`);
  assert.equal(await inShell("__moved"), 0, "the page moved");
  await inShell("(__watch.disconnect(), 0)");
});

test("the agent's panel stands beside the page, not under it", async () => {
  await shortcut("agent");
  await until("the panel", () => box(".agent-form"));
  await until("the page to make room", async () => (await box(".page")).right <= (await box(".agent")).x);
  await fills("notes.example");
  // Nothing in it lies on anything else, as narrow as it is.
  const [last, go] = [await box(".agent-efforts button:last-child"), await box(".agent-go")];
  assert.ok(last.right <= go.x || last.bottom <= go.y, "the last of the choices lies under the button");
  await shortcut("agent");
  await until("the page to have the window again", async () => (await around()).every(n => n === 6));
});

test("the sidebar comes out over a picture of the page, and has the address with it", async () => {
  await callOut();
  const [sidebar, above] = [await box(".sidebar"), await box(".side-bar .address")];
  assert.ok(sidebar.x === 0 && sidebar.y === 0 && above.y > 20 && above.right < sidebar.right);
  assert.deepEqual(await around(), [6, 6, 6, 6], "the page has moved under it");
  if (!STAND_IN) assert.match(await inShell(`document.querySelector(".page").style.backgroundImage`), /^url\("data:image\/jpeg/);
  // The hand on the page puts it away.
  await move(100, 300);
  await move(700, 400);
  await putBack();
});

test("a hand that leaves the sidebar over the top of the window puts it away as well", async () => {
  await callOut();
  await move(100, 300);
  // The head moves the window, so the shell hears of the pointer there only that it is gone. Then the browser is asked.
  await inShell(`(window.__at = { x: 120, y: 12 }, window.__real = aer.pointer, aer.pointer = async () => __at, document.querySelector(".sidebar").dispatchEvent(new MouseEvent("mouseleave", { clientX: 120, clientY: 12 })), 0)`);
  await sleep(700);
  assert.ok(await is("peek"), "it went while the hand was on its head");
  await inShell(`(__at = { x: 120, y: -30 }, 0)`);
  await until("it to go", async () => !(await is("peek")));
  await inShell(`(aer.pointer = __real, 0)`);
  await putBack();
});

test("of two pages side by side both can be seen while the sidebar is out", { skip: STAND_IN && "ordinary Chrome shows one page at a time" }, async () => {
  await shortcut("toggle-sidebar");
  await choose(`.tab[data-id="${ids.long}"] .tab-name`, "Open in split view");
  await until("the second page", () => box(".page.other"));
  await shortcut("toggle-sidebar");
  await until("both to have the window", async () => (await box(".page.focus")).x === 6);
  await sleep(500);
  await callOut();
  const seen = await inShell(`[...document.querySelectorAll(".page")].map(p => /^url\\("data:image\\/jpeg/.test(p.style.backgroundImage) && p.style.backgroundImage.length)`);
  assert.ok(seen.length === 2 && seen.every(Boolean) && seen[0] !== seen[1], "what is in their places: " + quoted(seen));
  await move(100, 300);
  await move(900, 400);
  await putBack();
  assert.equal(await inShell(`document.querySelector(".page.other").style.backgroundImage`), "");
});

test("on the right, the sidebar that comes out has the window's three buttons in its head", { skip: !MAC && "elsewhere the window's buttons are the shell's own" }, async () => {
  await shortcut("toggle-sidebar");
  await setting("Sidebar on the", "Right");
  await shortcut("toggle-sidebar");
  await until("the page to have the window", async () => (await box(".page")).x === 6);
  await callOut();
  await move((await inShell("innerWidth")) - 60, 300);
  assert.equal(await inShell(`document.querySelectorAll(".sidebar .lights button").length`), 3);
  const said = await inShell(`(() => { const said = [], real = aer.windowControl; aer.windowControl = what => said.push(what); document.querySelectorAll(".lights button").forEach(b => b.click()); aer.windowControl = real; return said; })()`);
  assert.deepEqual(said, ["close", "minimise", "fullscreen"]);
});

test("what is there to be pressed does not move the window instead: in the sidebar, in the settings, on a new tab's page", async () => {
  assert.deepEqual(await aer.dragsInstead(), [], "with a page in front");
  // The settings lie where the page does, and are the shell's own.
  await aer.shell.eval(`aerBridge.emit("shortcut", "settings")`);
  await until("the settings", () => aer.shell.eval(`document.querySelectorAll(".settings button").length > 10`));
  assert.deepEqual(await aer.dragsInstead(), [], "in the settings");
  await aer.shell.eval(`document.querySelector(".settings-done").click()`);
  await until("the settings to go", () => aer.shell.eval(`!document.querySelector(".settings")`));
  // So is the page a new tab opens on.
  await aer.shell.eval(`aerBridge.emit("shortcut", "new-tab")`);
  await aer.newTab();
  assert.deepEqual(await aer.dragsInstead(), [], "on a new tab's page");
  await aer.leaveNewTab();
});

test("the browser's log holds no fatal error", async () => {
  await sleep(300);
  assert.equal(aer.fatal(), null);
});
