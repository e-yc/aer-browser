// The page a new tab opens on, which is also what the window shows whenever no
// tab is in front: the time and the day, a greeting, a field to say where to
// go, and the sites gone to most, on a picture out of focus. It is the shell's
// own drawing, so the shell is asked what is there; the pages are asked whether
// they are in sight.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { Hosted, STAND_IN, closeAll, sleep, until } from "./harness.mjs";
import { page, startWeb } from "./web.mjs";

const quoted = JSON.stringify;
let web;
let aer;

const inShell = expression => aer.shell.eval(expression);
const shortcut = name => inShell(`aerBridge.emit("shortcut", ${quoted(name)})`);
const there = () => inShell(`!!document.querySelector(".newtab")`);
const written = () => inShell(`document.querySelector(".newtab-field input")?.value`);
const key = name => inShell(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: ${quoted(name)}, bubbles: true, cancelable: true }))`);
const sites = () => inShell(`[...document.querySelectorAll(".newtab-site")].map(site => site.title)`);
const inFront = async () => (await aer.tabs()).find(tab => tab.current)?.text ?? null;
const middleOf = selector => inShell(`(r => r && { x: r.x + r.width / 2, y: r.y + r.height / 2 })(document.querySelector(${quoted(selector)})?.getBoundingClientRect())`);
// A place on the page itself, where nothing else is: near its upper left corner.
const bare = () => inShell(`(r => ({ x: r.x + 36, y: r.y + 36 }))(document.querySelector(".newtab").getBoundingClientRect())`);
const greeting = () => inShell(`(line => line && (line.innerText.replace(/\\s+/g, " ").trim() + " " + (line.querySelector("input")?.value ?? "")).trim())(document.querySelector(".newtab-greeting"))`);
async function choose(word) {
  await until("the menu", () => inShell(`!!document.querySelector(".menu-layer button")`));
  const found = await inShell(`(item => (item?.click(), !!item))([...document.querySelectorAll(".menu-layer button")].find(b => b.innerText.includes(${quoted(word)})))`);
  assert.ok(found, `nothing in the menu says "${word}"`);
  await until("the menu to go", () => inShell(`!document.querySelector(".menu-layer")`));
}
// Goes somewhere by its name, as a person does, and waits for the page.
async function goTo(address, title) {
  await aer.visit(address);
  await until("the page of " + address, async () => (await inFront())?.includes(title), 15000);
}
// A picture of one colour, as a file of 32 by 32.
function picture([r, g, b]) {
  const crc = bytes => {
    let c = ~0;
    for (const byte of bytes) for (let k = 0, x = (c ^= byte); k < 8; k++) c = x = (x >>> 1) ^ (0xedb88320 & -(x & 1));
    return ~c >>> 0;
  };
  const part = (kind, body) => {
    const all = Buffer.concat([Buffer.alloc(4), Buffer.from(kind, "latin1"), body, Buffer.alloc(4)]);
    all.writeUInt32BE(body.length, 0);
    all.writeUInt32BE(crc(all.subarray(4, all.length - 4)), all.length - 4);
    return all;
  };
  const head = Buffer.from([0, 0, 0, 32, 0, 0, 0, 32, 8, 2, 0, 0, 0]);
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: 32 }, () => Buffer.from([r, g, b]))]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", head), part("IDAT", deflateSync(Buffer.concat(Array(32).fill(row)))), part("IEND", Buffer.alloc(0))]);
}

// The names end as real ones do. One that does not is taken by the browser for
// a machine in the house, and every first visit to it counts as asked for by name.
before(async () => {
  web = await startWeb();
  for (const [host, title, colour] of [
    ["paper.example.com", "The Paper", [20, 20, 20]],
    ["notes.example.com", "Notes", [240, 200, 60]],
    ["shop.example.com", "The Shop", [200, 60, 60]],
  ]) web.site(host, url => (url.pathname === "/favicon.ico" ? { type: "image/png", body: picture(colour) } : page(title + (url.pathname.length > 1 ? " " + url.pathname.slice(1) : ""), `<h1>${title}</h1>`)));
  aer = new Hosted();
  await aer.start([], [...web.flags], { AER_GH: "aer-test-has-no-gh", AER_AGENT_KEY: "test-key" });
  await aer.newTab();
});
after(() => closeAll(aer, web));

test("an empty window opens on it: the day, the time, a greeting by name, and the keyboard in its field", async () => {
  const [day, time] = await inShell(`[document.querySelector(".newtab-day").innerText, document.querySelector(".newtab-time").innerText.trim()]`);
  assert.match(day, /\d/, "the day is not said: " + day);
  // Without the half of the day, which the greeting says.
  assert.match(time, /^\d{1,2}\D\d\d$/);
  // The name is the host's to tell, which may be a moment in coming.
  await until("the greeting by name", async () => /^Good (morning|afternoon|evening), Ada$/.test(await greeting()));
  // It has no address: the row of a new tab is the one in the list, and the bar says its name.
  assert.equal(await inShell(`document.querySelector(".address").innerText.trim()`), "New tab");
  assert.ok(await inShell(`document.querySelector(".new-tab").classList.contains("current")`));
  assert.equal(await inShell(`document.querySelector(".newtab-none")?.innerText`), "The sites you go to most will gather here.");
  // The picture behind it is painted by the graphics chip. Where there is none, its colours lie there plainly.
  const [painted, plain] = await inShell(`[document.querySelector(".newtab-backdrop").width > 0, document.querySelector(".newtab").style.background]`);
  assert.ok(painted && (STAND_IN || !plain), "no picture: " + plain);
  // It is written in white whatever the window's own ink is, in thin letters.
  const [ink, weight] = await inShell(`(style => [style.color, Number(style.fontWeight)])(getComputedStyle(document.querySelector(".newtab-time")))`);
  assert.equal(ink, "rgb(255, 255, 255)");
  assert.ok(weight <= 300, "the time is written in letters of weight " + weight);
});

test("what is written there opens in a tab of its own, and the page makes way for it", async () => {
  assert.equal((await aer.tabs()).length, 0);
  await goTo("https://paper.example.com/", "The Paper");
  assert.equal(await there(), false);
  const it = await aer.page("paper.example.com");
  await until("the page in sight", () => it.eval(`document.visibilityState === "visible"`));
  assert.equal((await aer.tabs()).length, 1);
});

test("a new tab leaves the list as it is; Escape drops what was begun, and then leads back", async () => {
  const it = await aer.page("paper.example.com");
  await shortcut("new-tab");
  await aer.newTab();
  await until("the page out of sight", () => it.eval(`document.visibilityState === "hidden"`));
  assert.equal((await aer.tabs()).length, 1, "a new tab is no row before it goes somewhere");
  assert.equal(await inFront(), null);
  assert.ok(await inShell(`document.querySelector(".new-tab").classList.contains("current")`));
  // Once something is written the field offers what the command bar would, and the sites make way.
  await aer.shell.type("not");
  await until("what it offers", () => inShell(`document.querySelectorAll(".newtab-rows .bar-row").length > 0`));
  assert.equal(await inShell(`document.querySelector(".newtab-rows .bar-row.picked .bar-hint").innerText`), "Search or open");
  await key("Escape");
  await until("the field to be empty", async () => (await written()) === "");
  assert.ok(await there(), "the first Escape is for what was written");
  await key("Escape");
  await until("the page that was in front", async () => (await inFront())?.includes("The Paper"));
  await until("it in sight", () => it.eval(`document.visibilityState === "visible"`));
  assert.equal(await there(), false);
  // Closing a new tab is the same as leaving it.
  await shortcut("new-tab");
  await aer.newTab();
  await shortcut("close-tab");
  await until("the page that was in front", async () => (await inFront())?.includes("The Paper"));
  assert.equal((await aer.tabs()).length, 1);
});

test("with nothing written, the arrows bring out what the field can do without a word", async () => {
  await shortcut("new-tab");
  await aer.newTab();
  assert.equal(await inShell(`document.querySelectorAll(".newtab-rows .bar-row").length`), 0);
  await key("ArrowDown");
  await until("what it offers", () => inShell(`document.querySelector(".newtab-rows .bar-row.picked .bar-label")?.innerText === "New note"`));
  await key("Escape");
  await until("that to go", () => inShell(`!document.querySelector(".newtab-rows")`));
  assert.ok(await there());
  await aer.leaveNewTab();
});

test("the sites gone to by name gather there, the most often first; a link and a search do not count", async () => {
  for (const address of ["https://paper.example.com/today", "https://paper.example.com/weather"]) await goTo(address, "The Paper");
  await goTo("https://notes.example.com/", "Notes");
  // Words are searched for, which is a visit to no site.
  await aer.visit("how tall is the eiffel tower");
  await until("the search in a tab", async () => (await aer.tabs()).length === 5);
  // And a page that a link led to was not asked for by name.
  await aer.openTab("https://shop.example.com/");
  await aer.tabNamed("The Shop");
  // What the browser writes down of a visit, it writes a moment after.
  await sleep(700);
  await shortcut("new-tab");
  await aer.newTab();
  await until("the two that count", async () => (await sites()).length === 2);
  assert.deepEqual(await sites(), ["paper.example.com", "notes.example.com"]);
  // Each as a tile with the site's own mark. Its name is said when it is pointed at.
  await until("their marks", () => inShell(`[...document.querySelectorAll(".newtab-site")].every(site => site.querySelector("img")?.naturalWidth > 0)`));
  assert.deepEqual(await inShell(`[...document.querySelectorAll(".newtab-site-name")].map(name => name.textContent)`), ["paper.example", "notes.example"]);
  assert.equal(await inShell(`document.querySelector(".newtab-none")`), null);
});

test("a tile goes to its site: to the tab that is open on it already, or behind the page with the middle button", async () => {
  const before = (await aer.tabs()).length;
  await aer.press('.newtab-site[title="notes.example.com"]');
  await until("the tab that is on it", async () => (await inFront())?.includes("Notes"));
  assert.equal((await aer.tabs()).length, before, "it opened once more");
  await shortcut("new-tab");
  await aer.newTab();
  const at = await middleOf('.newtab-site[title="paper.example.com"] .newtab-tile');
  await aer.shell.click(at.x, at.y, "middle");
  await until("a tab behind the page", async () => (await aer.tabs()).length === before + 1);
  assert.ok(await there(), "the page was left");
  const last = (await aer.tabs()).at(-1);
  await until("its name", async () => (await aer.tabs()).at(-1).text.includes("The Paper"));
  assert.equal(last.current, false);
});

test("a site can be left out, and brought back from the page itself", async () => {
  const at = await middleOf('.newtab-site[title="notes.example.com"] .newtab-tile');
  await aer.shell.click(at.x, at.y, "right");
  await choose("Leave notes.example.com out");
  await until("it to go", async () => (await sites()).join() === "paper.example.com");
  // What it has to say of this is said where there is room for it.
  const page = await bare();
  await aer.shell.click(page.x, page.y, "right");
  await choose("Show notes.example.com again");
  await until("it to be back", async () => (await sites()).join() === "paper.example.com,notes.example.com");
});

test("the name is the person's own to change where it stands, and to take away", async () => {
  const name = await middleOf(".newtab-name");
  await aer.shell.click(name.x, name.y);
  await until("the name to be written in", () => inShell(`document.activeElement?.matches(".newtab-name")`));
  await inShell(`document.activeElement.select()`);
  await aer.shell.type("Grace");
  await aer.shell.key("Enter", "Enter", 13);
  await until("the new name", async () => /, Grace$/.test(await greeting()));
  // Escape there is for the name, not for the page.
  await aer.shell.click(name.x, name.y);
  await until("the name to be written in", () => inShell(`document.activeElement?.matches(".newtab-name")`));
  await aer.shell.type("x");
  await aer.shell.key("Escape", "Escape", 27);
  await sleep(200);
  assert.ok(await there());
  assert.match(await greeting(), /, Grace$/);
  // Without a name it greets all the same, and one can be given again.
  await aer.shell.click(name.x, name.y);
  await until("the name to be written in", () => inShell(`document.activeElement?.matches(".newtab-name")`));
  await inShell(`document.activeElement.select()`);
  await aer.shell.key("Backspace", "Backspace", 8);
  await aer.shell.key("Enter", "Enter", 13);
  await until("a greeting for nobody", async () => /^Good \w+$/.test(await greeting()));
  await aer.press("button.newtab-greeting");
  await until("the name to be written in", () => inShell(`document.activeElement?.matches(".newtab-name")`));
  await aer.shell.type("Ada");
  await aer.shell.key("Enter", "Enter", 13);
  await until("the name", async () => /, Ada$/.test(await greeting()));
});

test("a picture dropped on the page lies behind it from then on, out of focus or sharp, and dimmed for the writing", async () => {
  const drop = colour =>
    inShell(`(async () => {
      const sheet = new OffscreenCanvas(640, 400), pen = sheet.getContext("2d");
      pen.fillStyle = ${quoted(colour)};
      pen.fillRect(0, 0, 640, 400);
      const carried = new DataTransfer();
      carried.items.add(new File([await sheet.convertToBlob({ type: "image/png" })], "picture.png", { type: "image/png" }));
      const page = document.querySelector(".newtab");
      for (const kind of ["dragover", "drop"]) page.dispatchEvent(new DragEvent(kind, { dataTransfer: carried, bubbles: true, cancelable: true }));
    })()`);
  // Whether it is there, whether it is taken for a pale one, and how it is shown.
  const shown = () => inShell(`(page => [document.querySelector(".newtab-picture")?.naturalWidth > 0, page.classList.contains("pale"), getComputedStyle(document.querySelector(".newtab-picture") ?? page).filter])(document.querySelector(".newtab"))`);
  const dim = filter => Number(/brightness\(([\d.]+)\)/.exec(filter)?.[1]);
  await drop("#0b1622");
  await until("a dark picture behind it", async () => (await shown())[0]);
  const dark = await shown();
  assert.equal(dark[1], false);
  assert.match(dark[2], /blur\(/, "it is not out of focus: " + dark[2]);
  await drop("#f3ede2");
  await until("a pale one behind it", async () => (await shown())[1]);
  assert.ok(dim((await shown())[2]) < dim(dark[2]), "a pale picture is dimmed more, for the white writing");
  // It is kept: there the next time the page comes up.
  await aer.press('.newtab-site[title="notes.example.com"]');
  await until("the page to go", async () => !(await there()));
  await shortcut("new-tab");
  await aer.newTab();
  await until("the picture again", async () => (await shown())[0]);
  // The cog in the corner says what can be changed: the picture as it is, and then what the day has again. No
  // photograph is fetched for a test unless it says where from, so that is the painted place.
  await aer.press(".newtab-cog");
  await choose("Show it sharp");
  await until("it sharp", async () => !/blur\(/.test((await shown())[2]));
  const page = await bare();
  await aer.shell.click(page.x, page.y, "right");
  await choose("Back to the photograph of the day");
  await until("the painted place", () => inShell(`document.querySelector(".newtab-backdrop").width > 300 && !document.querySelector(".newtab-picture")`));
  await aer.leaveNewTab();
});

test("what opens over it leaves it as it was, and no blank page comes up in its place", { skip: STAND_IN && "the stand-in has no page of the browser's own" }, async () => {
  await shortcut("new-tab");
  await aer.newTab();
  // The browser has a blank tab of its own for when none of the shell's is in front. It is never to be seen.
  const blank = await aer.target(t => t.url === "about:blank");
  assert.ok(blank, "the browser's blank tab was not found");
  await until("its blank page out of sight", () => blank.eval(`document.visibilityState === "hidden"`));
  await inShell(`document.querySelector('[aria-label="Settings"]').click()`);
  await until("the settings", () => inShell(`!!document.querySelector(".settings")`));
  await inShell(`document.querySelector(".settings").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await until("the settings to go", () => inShell(`!document.querySelector(".settings")`));
  await shortcut("history");
  await until("the history", () => inShell(`document.querySelector(".bar input")?.placeholder === "Search your history"`));
  await inShell(`document.querySelector(".bar input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await until("it to go", () => inShell(`!document.querySelector(".bar")`));
  await sleep(500);
  assert.equal(await blank.eval(`document.visibilityState`), "hidden");
  assert.ok(await there());
  await aer.leaveNewTab();
});

test("when the last tab closes the page is there, ready to be written in", async () => {
  const open = await aer.tabs();
  await aer.pressTab(open[0].id);
  for (let left = open.length; left > 0; left--) {
    await until("a tab in front", async () => (await inFront()) !== null);
    await shortcut("close-tab");
    await until("one tab fewer", async () => (await aer.tabs()).length === left - 1);
    // Between two of them the next tab comes to the front, and nothing else.
    if (left > 1) assert.equal(await there(), false);
  }
  await aer.newTab();
  assert.equal(await written(), "");
});
