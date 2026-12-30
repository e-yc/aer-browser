// The sites' cards, from the page to the sidebar and back: what a site says is
// drawn, and what is pressed is done in the page. The sites are made up (see
// web.mjs), under the names of the real ones. They show that Aer does the
// right thing with a page built as it expects; whether the real site is still
// built that way only the real site can tell.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hosted, STAND_IN, closeAll, sleep, until } from "./harness.mjs";
import { page, startWeb } from "./web.mjs";
import { startClaude } from "./claude.mjs";

const MINUTE = 60_000;
let web;
let aer;
let plain; // a server the host itself can reach
let plainAsked = [];
let calendar = "";
let calendarDown = false;
let claude; // the model behind Aer's own agent, which says what a test has it say
let script = () => [[[{ type: "text", text: "Nothing to do." }], "end_turn"]];

before(async () => {
  web = await startWeb();
  plain = createServer((request, response) => {
    plainAsked.push(request.url);
    const { pathname, searchParams } = new URL(request.url, origin());
    if (pathname === "/shop") return response.writeHead(200, { "content-type": "text/html" }).end(goods(searchParams.get("picture")));
    if (pathname === "/turn.png") return response.writeHead(302, { location: "/kept.png" }).end();
    // A calendar that takes its time, with nothing in it.
    if (pathname === "/slow.ics") return setTimeout(() => response.writeHead(200, { "content-type": "text/calendar" }).end("BEGIN:VCALENDAR\r\nEND:VCALENDAR"), 1200);
    if (pathname === "/mine.ics" && calendarDown) return response.writeHead(503).end();
    if (pathname === "/astray.png") return response.writeHead(302, { location: `http://localhost:${plain.address().port}/on-this-machine.png` }).end();
    response.writeHead(200, { "content-type": request.url.endsWith(".ics") ? "text/calendar" : "image/png" }).end(request.url.endsWith(".ics") ? calendar : Buffer.alloc(40));
  });
  await new Promise(ready => plain.listen(0, "127.0.0.1", ready));
  claude = await startClaude(shared => script(shared));
  aer = new Hosted();
  // Never the GitHub account of whoever runs this, nor their agent.
  // A site's own tools are on trial in Chromium, and here every site takes part.
  await aer.start([], [...web.flags, "--enable-blink-features=WebMCP"], { AER_GH: "aer-test-has-no-gh", AER_WATCH_MS: "500", AER_AGENT_URL: claude.url, AER_AGENT_KEY: "test-key" });
  await aer.newTab();
});
after(() => closeAll(aer, web, plain, claude));

const origin = () => "http://127.0.0.1:" + plain.address().port;
const quoted = JSON.stringify;
const inShell = expression => aer.shell.eval(expression);
const rowOf = id => `.tab[data-id="${id}"]`;
const has = (id, selector) => inShell(`!!document.querySelector(${quoted(rowOf(id) + " " + selector)})`);
const textAt = selector => inShell(`document.querySelector(${quoted(selector)})?.innerText.replace(/\\s+/g, " ").trim() ?? null`);
const tagOf = id => textAt(rowOf(id) + " .tab-tag");
const reportOf = id => inShell(`__t.sites[${quoted(id)}] ?? null`);
const said = (id, wanted = r => r) => until("what the site says", async () => ((r => r && wanted(r) && r)(await reportOf(id))) || null);
// Rests on a tab's row until its panel is open, and gives what the panel says.
async function panel(id) {
  await aer.hover(rowOf(id) + " .tab-name");
  await until("the panel", () => has(id, ".panel:not([inert])"));
  return textAt(rowOf(id) + " .panel");
}
const away = () => aer.shell.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 640, y: 300 });
// Presses a button by the words on it.
async function pressWord(within, word) {
  await until(`"${word}"`, () => inShell(`(() => { const b = [...document.querySelectorAll(${quoted(within + " button")})].find(b => (b.getAttribute("aria-label") ?? b.innerText).trim() === ${quoted(word)}); document.querySelectorAll("[data-press]").forEach(e => e.removeAttribute("data-press")); b?.setAttribute("data-press", ""); return !!b; })()`));
  await sleep(350); // unfolding moves it
  await aer.press("[data-press]");
}
// Chooses from the menu of whatever is under the pointer.
async function choose(selector, word) {
  const at = await aer.hover(selector);
  await aer.shell.click(at.x, at.y, "right");
  await pressWord(".menu-layer", word);
  await until("the menu to close", () => inShell(`!document.querySelector(".menu-layer")`));
}
// The cards at the foot of the sidebar, as they read.
const foot = () => inShell(`[...document.querySelectorAll(".live-card:not(.gone)")].map(c => c.querySelector(".live-row").innerText.replace(/\\s+/g, " ").trim())`);
const card = words => until("a card saying " + words, async () => (await foot()).find(text => text.includes(words)) ?? null);
// The title of the card with these words on it, to be pressed.
const onCard = async words => {
  await card(words);
  await inShell(`(document.querySelectorAll("[data-card]").forEach(e => e.removeAttribute("data-card")), [...document.querySelectorAll(".live-card:not(.gone)")].find(c => c.innerText.includes(${quoted(words)})).querySelector(".live-title").setAttribute("data-card", ""), 0)`);
  return "[data-card]";
};
const noCard = words => until("no card saying " + words, async () => !(await foot()).some(text => text.includes(words)));
async function close(path) {
  const target = await aer.page(path);
  await target.send("Page.close").catch(() => {});
  await until("the tab to go", async () => !(await aer.target(t => t.url.includes(path)).catch(() => null)));
}
// Presses Watch on a tab's panel.
async function watch(id) {
  await panel(id);
  await pressWord(rowOf(id) + " .panel", "Watch");
  await until("it to be watched", () => inShell(`[...document.querySelectorAll(${quoted(rowOf(id) + " .panel button")})].some(b => b.innerText === "Stop watching")`));
  await away();
}
// Presses something in a page as a person does.
async function pick(part, selector) {
  const it = await aer.page(part);
  await it.attend();
  const at = await until(selector + " in the page", () => it.eval(`(r => r && { x: r.x + r.width / 2, y: r.y + r.height / 2 })(document.querySelector(${quoted(selector)})?.getBoundingClientRect())`));
  await it.click(at.x, at.y);
}
// What Aer keeps of the things it watches, as it is on the disk.
const watching = part => {
  try {
    return JSON.parse(readFileSync(join(aer.profile, "aer-host", "watching.json"), "utf8")).find(w => w.url.includes(part)) ?? null;
  } catch {
    return null;
  }
};
const looksAt = part => web.asked.filter(url => url.includes(part)).length;
const looks = (part, more, from = looksAt(part)) => until(more + " more looks at " + part, () => looksAt(part) >= from + more);
const up = () => assert.ok(aer.alive(), "the browser exited: " + (aer.fatal() ?? "no reason in its log"));

const chatPage = () =>
  page(
    "Signing our own build",
    `<div data-message-author-role="assistant"><p id="said">Looking at how the signing works</p></div>
     <form><textarea id="prompt-textarea"></textarea><button type="button" id="b" data-testid="stop-button" aria-label="Stop generating">Stop</button></form>
     <script>
       const rest = () => { b.dataset.testid = "send-button"; b.setAttribute("aria-label", "Send message"); b.textContent = "Send"; };
       b.onclick = () => { if (b.dataset.testid === "stop-button") return document.body.dataset.stopped = "yes", rest(); const box = document.querySelector("textarea"); document.body.dataset.asked = box.value; box.value = ""; };
       const finish = () => { said.textContent = "Yes, it can be signed."; rest(); };
     </script>`,
  );

test("an answer being written shows on its tab, and wants a look once it is done", async () => {
  web.site("chatgpt.com", chatPage);
  await aer.openTab("https://plain.example/");
  const id = await aer.openTab("https://chatgpt.com/c/one", true);
  await until("the ring of work", () => has(id, ".tab-state.busy"));
  assert.match(await panel(id), /^Working \d:\d\d Looking at how the signing works Stop$/);
  const chat = await aer.page("/c/one");
  await inShell(`(window.__asked = [], (was => (aer.windowControl = what => (__asked.push(what), was(what))))(aer.windowControl), 0)`);
  await chat.eval("finish()");
  await until("the ring that wants a look", () => has(id, ".tab-state.wants"));
  assert.deepEqual(await inShell("__asked"), ["flash"], "the window asks for the person, who may be in another program");
  // The box to answer in, typed into as a person does.
  await aer.press(rowOf(id) + " .panel-field");
  await aer.shell.type("And on Windows?");
  await aer.shell.key("Enter", "Enter", 13);
  await until("the page to be asked", async () => (await chat.eval("document.body.dataset.asked")) === "And on Windows?");
  // What is being written stays, though the page's box goes, and the pointer to other tabs.
  await until("the field to be free", async () => !(await inShell(`document.querySelector(${quoted(rowOf(id) + " .panel-field")}).readOnly`)));
  await aer.press(rowOf(id) + " .panel-field");
  await aer.shell.type("A long thought");
  await chat.eval("(window.box = document.querySelector('form')).remove()");
  await until("the page to have no box", async () => !(await reportOf(id)).reply);
  await aer.hover('.tab:not([data-id="' + id + '"]) .tab-name');
  await sleep(700);
  assert.ok(await has(id, ".panel:not([inert])"), "it is taken away while it is being written in");
  await aer.shell.key("Enter", "Enter", 13);
  await until("the person to be told", () => inShell(`document.body.innerText.includes("There is nowhere to write")`));
  const written = () => inShell(`document.querySelector(${quoted(rowOf(id) + " .panel-field")})?.value ?? null`);
  assert.equal(await written(), "A long thought");
  await chat.eval("document.body.append(box)");
  await until("the page to have its box again", async () => !!(await reportOf(id)).reply);
  await aer.shell.key("Enter", "Enter", 13);
  await until("the page to be asked that too", async () => (await chat.eval("document.body.dataset.asked")) === "A long thought");
  // Nothing more is being written, and the pointer is on another tab.
  await until("the panel to fold", async () => !(await has(id, ".panel:not([inert])")));
  await panel(id);
  assert.equal(await written(), "");
  // Nor is anything lost to a page that is busy with another question.
  await aer.press(rowOf(id) + " .panel-field");
  await aer.shell.type("One more");
  await chat.eval(`(b.dataset.testid = "stop-button", b.setAttribute("aria-label", "Stop generating"))`);
  await until("the ring of work", () => has(id, ".tab-state.busy"));
  await aer.shell.key("Enter", "Enter", 13);
  await until("the person to be told", () => inShell(`document.body.innerText.includes("It is still answering")`));
  assert.equal(await written(), "One more");
  assert.equal(await chat.eval("document.querySelector('textarea').value"), "", "nor is anything put in its box");
  await chat.eval("finish()");
  await until("it to be done", async () => !(await has(id, ".tab-state.busy")));
  await aer.shell.key("Enter", "Enter", 13);
  await until("the page to be asked at last", async () => (await chat.eval("document.body.dataset.asked")) === "One more");
  await until("the field to be empty", async () => !(await written()));
  await away();
  await close("/c/one");
  up();
});

test("a reply leaves alone what is begun in the page's own box", async () => {
  const talk = (said, box, script) => page("A talk", `${said}${box}<button type="button" id="b" aria-label="Send message">Send</button><script>const box = document.querySelector("textarea, [contenteditable]"); b.onclick = () => { ${script} };</script>`);
  // One of these writes in a plain field, the other in a rich editor with a hint in it that no one has written.
  web.site("chatgpt.com", () => talk(`<div data-message-author-role="assistant"><p>Yes.</p></div>`, `<textarea id="prompt-textarea"></textarea>`, `document.body.dataset.asked = box.value; box.value = "";`));
  web.site("claude.ai", () => talk(`<div data-is-streaming="false"><p>Yes.</p></div>`, `<div data-testid="chat-input" contenteditable="true"><p><span contenteditable="false">How can I help?</span><br></p></div>`, `document.body.dataset.asked = box.innerText.trim(); box.textContent = "";`));
  for (const [address, begin, held] of [["chatgpt.com/c/three", `box.value = "Half a thought"`, "box.value"], ["claude.ai/chat/three", `box.innerHTML = "<p>Half a thought</p>"`, "box.innerText.trim()"]]) {
    const id = await aer.openTab("https://" + address, true);
    await said(id, r => r.reply);
    const chat = await aer.page(address);
    const hint = await chat.eval("box.innerHTML");
    await chat.eval(`(${begin}, 0)`);
    await panel(id);
    await aer.press(rowOf(id) + " .panel-field");
    await aer.shell.type("On Windows?");
    await aer.shell.key("Enter", "Enter", 13);
    const told = () => inShell(`document.body.innerText.includes("Something is begun in the page's own box")`);
    await until("the person to be told", told);
    assert.deepEqual([await chat.eval(held), await chat.eval("document.body.dataset.asked ?? null")], ["Half a thought", null], address);
    assert.equal(await inShell(`document.querySelector(${quoted(rowOf(id) + " .panel-field")}).value`), "On Windows?", "and what they wrote is still theirs");
    await chat.eval(`(box.value = "", box.innerHTML = ${quoted(hint)}, 0)`);
    await aer.shell.key("Enter", "Enter", 13);
    await until("the page to be asked", async () => (await chat.eval("document.body.dataset.asked ?? null")) === "On Windows?");
    await until("the word about it to go", async () => !(await told()), 15000);
    await away();
    await close(address);
  }
  up();
});

test("Stop stops the page", async () => {
  web.site("chatgpt.com", chatPage);
  const id = await aer.openTab("https://chatgpt.com/c/two", true);
  await until("the ring of work", () => has(id, ".tab-state.busy"));
  await panel(id);
  await pressWord(rowOf(id) + " .panel", "Stop");
  await until("the page to have stopped", async () => (await (await aer.page("/c/two")).eval("document.body.dataset.stopped")) === "yes");
  await until("the ring to go", async () => !(await has(id, ".tab-state.busy")));
  await away();
  await close("/c/two");
});

test("what a page begins to say while the pointer rests on its tab opens there", async () => {
  web.site("chatgpt.com", () => page("Nothing asked", `<textarea id="prompt-textarea"></textarea>`));
  const id = await aer.openTab("https://chatgpt.com/c/new", true);
  const chat = await aer.page("/c/new");
  await aer.hover(rowOf(id) + " .tab-name");
  await sleep(700);
  assert.deepEqual([await has(id, ".panel"), await inShell(`document.querySelector(${quoted(rowOf(id))}).classList.contains("open")`)], [false, false], "there is nothing to show");
  await chat.eval(`(document.body.insertAdjacentHTML("afterbegin", '<div data-message-author-role="assistant"><p>Hello there</p></div>'), 0)`);
  await until("the panel", () => has(id, ".panel:not([inert])"));
  assert.match(await textAt(rowOf(id) + " .panel"), /Hello there/);
  await away();
  await until("it to fold again", async () => !(await has(id, ".panel:not([inert])")));
  await close("/c/new");
  up();
});

test("a favourite shows that its page is at work, and has the panel under it", async () => {
  web.site("chatgpt.com", chatPage);
  const id = await aer.openTab("https://chatgpt.com/c/three", true);
  const fav = `.fav[data-id="${id}"]`;
  await until("the ring of work", () => has(id, ".tab-state.busy"));
  await choose(rowOf(id) + " .tab-name", "Add to favourites");
  await until("the ring on the favourite", () => inShell(`!!document.querySelector(${quoted(fav + " .tab-state.busy")})`));
  await aer.hover(fav);
  await until("its panel", () => inShell(`!!document.querySelector(".fav-panel.open .panel:not([inert])")`));
  assert.match(await textAt(".fav-panel .panel"), /^Working \d:\d\d Looking at how the signing works Stop$/);
  await pressWord(".fav-panel", "Stop");
  await until("the page to have stopped", async () => (await (await aer.page("/c/three")).eval("document.body.dataset.stopped")) === "yes");
  await away();
  // Half a reply to one is not there under the next, and still there under its own.
  const other = await aer.openTab("https://chatgpt.com/c/four", true);
  await until("the ring of work", () => has(other, ".tab-state.busy"));
  await (await aer.page("/c/four")).eval("finish()");
  await choose(rowOf(other) + " .tab-name", "Add to favourites");
  const under = async of => {
    await aer.hover(`.fav[data-id="${of}"]`);
    await until("its panel", () => inShell(`!!document.querySelector(".fav-panel.open .panel:not([inert]) .panel-field")`));
    return inShell(`document.querySelector(".fav-panel .panel-field").value`);
  };
  assert.equal(await under(id), "");
  await aer.press(".fav-panel .panel-field");
  await aer.shell.type("For the first");
  await inShell(`document.activeElement.blur()`);
  await until("the panel of the other", async () => (await under(other)) === "");
  await until("the first's again, with its words", async () => (await under(id)) === "For the first");
  await away();
  await choose(`.fav[data-id="${other}"]`, "Remove from favourites");
  await choose(fav, "Remove from favourites");
  await until("them to be tabs again", async () => (await has(id, ".tab-name")) && (await has(other, ".tab-name")));
  await close("/c/four");
  await away();
  await close("/c/three");
});

test("a search is stepped through from the pages it leads to", async () => {
  const long = ", its makers, its valves and what the papers said of it";
  const results = ["alpha", "beta", "gamma"].map(name => `<article><h2><a data-testid="result-title-a" href="https://${name}.example/radio">The ${name} radio${name === "gamma" ? long : ""}</a></h2></article>`).join("");
  web.site("duckduckgo.com", () => page("radio at DuckDuckGo", results));
  for (const name of ["alpha", "beta", "gamma"]) web.site(name + ".example", () => page("Radio, by " + name, "<p>Short.</p>"));
  const id = await aer.openTab("https://duckduckgo.com/?q=radio");
  await said(id, r => r.trail);
  assert.equal(await panel(id), `The alpha radio alpha.example The beta radio beta.example The gamma radio${long} gamma.example`);
  const lines = () => inShell(`(name => Math.round(name.offsetHeight / parseFloat(getComputedStyle(name).lineHeight)))(document.querySelector(${quoted(rowOf(id) + " .panel-item:nth-child(3) .panel-name")}))`);
  assert.equal(await lines(), 1, "a long title has one line");
  await aer.press(rowOf(id) + " .panel-item:nth-child(2)");
  await until("the result", () => aer.target(t => t.url === "https://beta.example/radio"));
  const marked = () => textAt(rowOf(id) + ' .panel-item[aria-current="true"] .panel-name');
  await until("the list to stay, with this one marked", async () => (await panel(id)) && (await marked()) === "The beta radio");
  await aer.press(rowOf(id) + " .panel-item:nth-child(3)");
  await until("the next result", () => aer.target(t => t.url === "https://gamma.example/radio"));
  await until("the mark to move", async () => (await panel(id)) && (await marked()) === "The gamma radio" + long);
  assert.ok((await lines()) > 1, "the one the person is at can be read");
  await away();
  await close("gamma.example");
});

test("long words stay within a card, and what goes with a title goes under it", async () => {
  const answers = {
    "/api/v2/status.json": { page: { name: "Wide" }, status: { indicator: "minor", description: "Partially Degraded Service" } },
    "/api/v2/summary.json": {
      components: [
        { name: "platform.wide.example (formerly console.wide.example)", status: "degraded_performance" },
        { name: "Sign in", status: "partial_outage" },
      ],
      incidents: [{ id: "i", name: "Elevated errors on requests to several models", status: "investigating", shortlink: "https://status.wide.example/incidents/i" }],
    },
  };
  web.site("status.wide.example", url => (answers[url.pathname] ? { type: "application/json", body: quoted(answers[url.pathname]) } : page("Wide Status", "<h1>Wide</h1>")));
  const id = await aer.openTab("https://status.wide.example/");
  await said(id, r => r.lines?.length === 3);
  await panel(id);
  const drawn = await inShell(`(panel => {
    const edge = panel.getBoundingClientRect().right;
    const [title, more] = [...panel.querySelector(".panel-item").children].map(e => e.getBoundingClientRect());
    return {
      lines: [...panel.querySelectorAll(".panel-line")].map(line => [...line.children].map(e => (e.getBoundingClientRect().right > edge ? "outside" : e.scrollWidth > e.clientWidth ? "cut" : "whole")).join()),
      under: more.top >= title.bottom - 1,
    };
  })(document.querySelector(${quoted(rowOf(id) + " .panel")}))`);
  assert.deepEqual(drawn, { lines: ["whole,whole", "cut,whole", "whole,whole"], under: true });
  await away();
  await close("status.wide.example");
});

// The host asks for pictures itself, and the only server it can reach here is
// this machine's, by two names: the page's own, and one it has no part in.
test("a site's picture comes with what it says, but not from just anywhere", async () => {
  const good = await aer.openTab(origin() + "/shop?picture=/turn.png", true);
  await said(good, r => r.picture?.startsWith("data:image/png"));
  const bad = await aer.openTab(origin() + "/shop?picture=/astray.png", true);
  await said(bad);
  await until("the picture to be asked for", () => plainAsked.includes("/astray.png"));
  await sleep(600);
  assert.ok(!plainAsked.includes("/on-this-machine.png"), "it was led astray");
  assert.ok(!(await reportOf(bad)).picture);
  await close("picture=/turn.png");
  await close("picture=/astray.png");
});

let price = 49;
const goods = picture => page("A clock", `<h1>A clock</h1>`, `<script type="application/ld+json">${quoted({ "@context": "https://schema.org", "@type": "Product", name: "A clock", image: origin() + (typeof picture === "string" ? picture : "/on-this-machine.png"), offers: { "@type": "Offer", price, priceCurrency: "USD", availability: "https://schema.org/InStock" } })}</script>`);

test("a price is on the tab, and a fall since the first look is told", async () => {
  web.site("shop.example", goods);
  const id = await aer.openTab("https://shop.example/clock");
  await until("the price", async () => (await tagOf(id)) === "$49");
  price = 39;
  await (await aer.page("shop.example")).send("Page.reload");
  await until("the fall", async () => (await tagOf(id)) === "↓ $39");
  assert.match(await panel(id), /Price \$39 Stock in stock Today \$49/);
  // A page may not have Aer fetch a picture from this machine for it.
  assert.ok(!plainAsked.includes("/on-this-machine.png"));
  await pressWord(rowOf(id) + " .panel", "Watch");
  await pressWord(rowOf(id) + " .panel", "Stop watching");
  await pressWord(rowOf(id) + " .panel", "Watch");
  await until("it to be watched", () => watching("shop.example"));
  await away();
  await close("shop.example");
  up();
});

test("what is watched is looked at again with no tab open, and a new price makes a card", async () => {
  const before = web.asked.filter(url => url.includes("shop.example")).length;
  await until("another look", () => web.asked.filter(url => url.includes("shop.example/clock")).length > before + 1);
  assert.ok(!(await foot()).some(text => text.includes("A clock")), "nothing is new yet");
  price = 29;
  assert.equal(await card("A clock"), "S A clock Now $29, was $39");
  // What is no longer so is not told any more, and the rest is measured by what the person last saw.
  price = 45;
  await noCard("A clock");
  price = 29;
  assert.equal(await card("A clock"), "S A clock Now $29, was $39");
  await aer.press(await onCard("A clock"));
  await until("the page to open", () => aer.target(t => t.url === "https://shop.example/clock"));
  await noCard("Now $29");
  await until("the card to be put away", () => inShell(`![...document.querySelectorAll(".live-card")].some(c => c.textContent.includes("A clock"))`));
  // It is still watched, and says so where it can be ended.
  const { id } = await until("its tab", async () => (await aer.tabs()).find(t => t.current && t.text.includes("A clock")) ?? null);
  await said(id);
  await panel(id);
  await pressWord(rowOf(id) + " .panel", "Stop watching");
  await until("it to be watched no more", () => inShell(`[...document.querySelectorAll(${quoted(rowOf(id) + " .panel button")})].some(b => b.innerText === "Watch")`));
  await away();
  await close("shop.example");
});

const thing = (name, amount, currency = "USD", more = "") => page(name, `<h1>${name}</h1>${more}`, `<script type="application/ld+json">${quoted({ "@context": "https://schema.org", "@type": "Product", name, offers: { "@type": "Offer", price: amount, priceCurrency: currency } })}</script>`);

test("news of one watched thing is not taken away with another's, and the page in front has to say it for it to be seen", async () => {
  const costs = { lamp: 80, chair: 49 };
  const ids = {};
  for (const name of ["lamp", "chair"]) {
    web.site(name + "s.example", () => thing("A " + name, costs[name]));
    ids[name] = await aer.openTab(`https://${name}s.example/${name}`, true);
    await said(ids[name]);
    await watch(ids[name]);
  }
  // Another tab of the same thing knows that it is watched, and when it is no more.
  const twin = await aer.openTab("https://lamps.example/lamp#twin", true);
  const button = async () => (await reportOf(twin))?.acts?.find(a => a.id === "aer:watch")?.name;
  await until("its button to say so", async () => (await button()) === "Stop watching");
  for (const word of ["Watch", "Stop watching"]) {
    await panel(ids.lamp);
    await pressWord(rowOf(ids.lamp) + " .panel", word === "Watch" ? "Stop watching" : "Watch");
    await until("the button to say " + word, async () => (await button()) === word);
  }
  await away();
  await close("#twin");
  Object.assign(costs, { lamp: 60, chair: 39 });
  assert.match(await card("A lamp"), /Now \$60, was \$80$/);
  assert.match(await card("A chair"), /Now \$39, was \$49$/);
  // By its row the person comes to a page that still has the old price.
  await aer.press(rowOf(ids.lamp) + " .tab-name");
  await until("it to be in front", async () => (await aer.tabs()).some(t => t.id === ids.lamp && t.current));
  // Something else on it may change. The price there is no newer for that.
  await (await aer.page("lamps.example")).eval(`(e => (e.textContent = e.textContent.replace('"price":80', '"price":80,"availability":"SoldOut"'), 0))(document.querySelector("[type='application/ld+json']"))`);
  await said(ids.lamp, r => r.lines.some(([, what]) => what === "sold out"));
  await sleep(800);
  assert.equal(await tagOf(ids.lamp), "$80");
  assert.ok((await foot()).some(text => text.includes("A lamp Now $60")), "it is taken for seen");
  // The card brings the page up to date, and only then is there nothing more to tell.
  await aer.press(await onCard("A lamp"));
  await until("the page to say so too", async () => (await tagOf(ids.lamp)) === "↓ $60");
  await noCard("A lamp");
  await sleep(700);
  assert.ok((await foot()).some(text => text.includes("A chair Now $39")), "the other's card went with it");
  await choose(await onCard("A chair"), "Hide this card");
  await noCard("A chair");
  await looks("chairs.example", 2);
  assert.deepEqual([await foot(), !!watching("chairs.example")], [[], true], "it is watched on, and there is nothing new");
  for (const name of ["lamp", "chair"]) {
    await panel(ids[name]);
    await pressWord(rowOf(ids[name]) + " .panel", "Stop watching");
    await away();
    await close(name + "s.example");
  }
  assert.ok(!watching("s.example/"));
  up();
});

test("a size chosen in the tab is no fall in price", async () => {
  // The same ring in two sizes. The address stays, as at many shops.
  let from = 25;
  web.site("etsy.com", url => page("Ring " + url.pathname.split("/")[2], `<h1>Silver ring</h1><div data-buy-box-region="price"><p>$${from}.00+</p></div>${Object.entries({ large: 40, small: 15 }).map(([size, cost]) => `<button id="${size}" onclick="document.querySelector('p').textContent = '$${cost}.00'">${size}</button>`).join("")}`));
  const ring = async (address, choose) => {
    const id = await choose(address);
    await said(id, r => r.price.value === 40);
    await watch(id);
    await until("the first look", () => watching(address)?.looked);
    await looks(address, 2);
    assert.deepEqual([watching(address).now, watching(address).news ?? null], ["$25.00", null], address);
    return id;
  };
  await ring("etsy.com/listing/1/ring", async address => {
    const id = await aer.openTab("https://" + address, true);
    await said(id, r => r.price.value === 25);
    await pick(address, "#large");
    return id;
  });
  // Nor for someone who comes back, and chooses a smaller one.
  await close("etsy.com/listing/1");
  const again = await aer.openTab("https://etsy.com/listing/1/ring", true);
  await said(again, r => r.price.value === 25);
  await pick("etsy.com/listing/1/ring", "#small");
  await until("its price, and no fall", async () => (await tagOf(again)) === "$15.00");
  // Nor if it was an agent that chose.
  await ring("etsy.com/listing/2/ring", async address => {
    const { id } = await ask("aer_open_page", { url: "https://" + address });
    const { id: tab } = await until("the agent's tab", async () => (await aer.tabs()).find(t => t.text.includes("Ring 2")) ?? null);
    await said(tab, r => r.price.value === 25);
    await ask("aer_click", { id, selector: "#large" });
    return tab;
  });
  assert.deepEqual(await foot(), []);
  // What it costs from the start is what is watched.
  from = 20;
  assert.match(await card("$20.00"), /Now \$20\.00, was \$25\.00$/);
  for (const n of [1, 2]) {
    await close("etsy.com/listing/" + n);
    await until("its card", () => watching("/listing/" + n).news);
    await choose(await onCard("Ring " + n), "Stop watching");
  }
  await until("neither to be watched", () => !watching("etsy.com"));
  up();
});

test("clearing the history also clears what things cost, and where windows floated", async () => {
  let cost = 60;
  web.site("fans.example", () => thing("A fan", cost));
  const id = await aer.openTab("https://fans.example/fan", true);
  await until("the price", async () => (await tagOf(id)) === "$60");
  const file = join(aer.profile, "aer-host", "prices.json");
  const remembered = () => existsSync(file) && readFileSync(file, "utf8").includes("fans.example");
  await until("it to be remembered", remembered);
  const places = async () => (await inShell("aer.loadSession()"))?.floating ?? [];
  await inShell(`aerBridge.emit("floating:place", ${quoted({ site: "fans.example", kind: "video", right: true, bottom: true, x: 24, y: 24, width: 480, height: 270 })})`);
  await until("the place to be kept", async () => (await places()).some(p => p.site === "fans.example"));
  await inShell(`aerBridge.emit("shortcut", "history")`);
  await pressWord(".bar", "Clear browsing history");
  await until("the price to be forgotten", () => !remembered());
  await until("the place to be forgotten", async () => !(await places()).length);
  // With nothing to measure it by, a lower price is only a price.
  cost = 40;
  await (await aer.page("fans.example")).send("Page.reload");
  await until("the new price", async () => (await tagOf(id))?.endsWith("$40"));
  assert.equal(await tagOf(id), "$40");
  await close("fans.example");
});

test("a price in other money says nothing about this one", async () => {
  let [cost, currency] = [49, "USD"];
  web.site("abroad.example", () => thing("A cup", cost, currency));
  await watch(await (async id => (await said(id), id))(await aer.openTab("https://abroad.example/cup", true)));
  await close("abroad.example");
  [cost, currency] = [46, "EUR"];
  await until("a look at the other price", () => watching("abroad.example").now === "€46");
  assert.equal(watching("abroad.example").news ?? null, null);
  const id = await aer.openTab("https://abroad.example/cup", true);
  await until("its price, and no fall", async () => (await tagOf(id)) === "€46");
  await close("abroad.example");
  cost = 40;
  assert.match(await card("A cup"), /Now €40, was €46$/);
  await choose(await onCard("A cup"), "Stop watching");
  up();
});

test("a price the page itself puts right as it opens is no fall in price", async () => {
  web.site("hasty.example", url => (url.pathname === "/today" ? sleep(400).then(() => "70") : thing("A jug", 30, "USD", `<script>fetch("/today").then(got => got.text()).then(price => { const said = document.querySelector("[type='application/ld+json']"); said.textContent = said.textContent.replace("30", price); })</script>`)));
  const id = await aer.openTab("https://hasty.example/jug", true);
  await said(id, r => r.price.value === 70);
  assert.ok(!(await reportOf(id)).lines.some(([name]) => name === "Today"), "that is no earlier price");
  await watch(id);
  await looks("hasty.example/jug", 3);
  assert.deepEqual([watching("hasty.example").now, watching("hasty.example").news ?? null], ["$70", null]);
  await panel(id);
  await pressWord(rowOf(id) + " .panel", "Stop watching");
  await away();
  await close("hasty.example");
  up();
});

test("a shop that goes on to other goods without loading a page keeps their prices apart", async () => {
  // The address comes first there, and what was on the page before stands a while longer.
  const onward = `<script>function onward() {
    history.pushState({}, "", "/knife");
    document.body.append("One moment");
    setTimeout(() => { for (const e of document.querySelectorAll("title, h1, [type='application/ld+json']")) e.textContent = e.textContent.replace("fork", "knife").replace("30", "49"); }, 900);
  }</script><button onclick="onward()">Next</button>`;
  web.site("onward.example", url => (url.pathname === "/knife" ? thing("A knife", 49) : thing("A fork", 30, "USD", onward)));
  const knife = await aer.openTab("https://onward.example/knife", true);
  await said(knife);
  await watch(knife);
  await close("onward.example/knife");
  const id = await aer.openTab("https://onward.example/fork", true);
  await said(id, r => r.price.value === 30);
  await pick("onward.example/fork", "button");
  await until("the price of the other, and no fall", async () => (await tagOf(id)) === "$49");
  assert.equal(watching("onward.example").news ?? null, null);
  await panel(id);
  await pressWord(rowOf(id) + " .panel", "Stop watching");
  await away();
  await close("onward.example");
  up();
});

test("a page that cannot be looked at is told of once, and looked at again", async () => {
  // A shop that lets the person in, and asks everyone else to prove that they are one.
  let [cost, shut] = [80, false];
  const shop = () => (shut ? page("One moment", "<p>Prove that you are a person.</p>") : thing("A vase", cost));
  web.site("strict.example", shop);
  const id = await aer.openTab("https://strict.example/vase", true);
  await said(id);
  shut = true;
  await watch(id);
  assert.match(await card("A vase"), /A vase Can only be read in its tab$/);
  await choose(await onCard("A vase"), "Hide this card");
  await noCard("A vase");
  await looks("strict.example", 2);
  assert.ok(!(await foot()).length, "it is told again and again");
  [cost, shut] = [60, false];
  assert.match(await card("A vase"), /Now \$60, was \$80$/, "a page that opens up again is taken up again");
  assert.ok(!watching("strict.example").unread);
  await choose(await onCard("A vase"), "Hide this card");
  // One that could be read before.
  shut = true;
  assert.match(await card("A vase"), /A vase Cannot be read for now$/);
  shut = false;
  await noCard("A vase");
  // Without a connection there is nothing to be said about any site.
  web.cut(true);
  await sleep(4000);
  assert.deepEqual([await foot(), watching("strict.example").now], [[], "$60"]);
  cost = 50;
  web.cut(false);
  assert.match(await card("A vase"), /Now \$50, was \$60$/);
  await choose(await onCard("A vase"), "Stop watching");
  await close("strict.example");
  up();
});

test("nothing is looked at for a site kept quiet, nor with logins that are not the tab's", async () => {
  let cost = 80;
  web.site("hushed.example", () => thing("A bowl", cost, "USD", `<script>const small = () => (e => (e.textContent = e.textContent.replace("60", "30")))(document.querySelector("[type='application/ld+json']"))</script><button onclick="small()">Small</button>`));
  const id = await aer.openTab("https://hushed.example/bowl", true);
  await said(id);
  await watch(id);
  cost = 60;
  await card("A bowl");
  await choose(await onCard("A bowl"), "No cards from hushed.example");
  await noCard("A bowl");
  await sleep(1500); // one may be under way
  const before = looksAt("hushed.example");
  await sleep(2500);
  assert.equal(looksAt("hushed.example"), before, "it is asked all the same");
  await close("hushed.example");
  // A size chosen while no one was listening is not taken for the price either.
  const chosen = await aer.openTab("https://hushed.example/bowl", true);
  await pick("hushed.example", "button");
  await sleep(1500); // out of sight its timers run once a second
  await inShell(`aer.setSites({ cards: true, quietSites: [], pulls: true, calendars: [] })`);
  await said(chosen, r => r.price.value === 30);
  assert.equal(watching("hushed.example").now, "$60");
  await inShell(`aer.watchSeen("https://hushed.example/bowl", true)`);
  await close("hushed.example");
  // A space with logins of its own: Aer would look with the others'.
  web.site("own.example", () => thing("A plate", 12));
  await aer.press(".space-add");
  await inShell(`(document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })), document.activeElement.blur(), 0)`);
  await choose(".space-dot.current", "Keep logins separate here");
  const own = await aer.openTab("https://own.example/plate", true);
  await said(own);
  assert.match(await panel(own), /Price \$12/);
  assert.ok(!/Watch/.test(await panel(own)), "it is offered there");
  await away();
  await close("own.example");
  await choose(".space-dot.current", "Delete space");
  up();
});

test("a call has its own buttons on a card, and they press the page's", async () => {
  web.site("meet.google.com", () =>
    page(
      "Meet - Design review",
      `<button id="mic" aria-label="Turn off microphone (⌘ + d)">m</button><button id="cam" aria-label="Turn on camera (⌘ + e)">c</button><button id="out" aria-label="Leave call">l</button>
       <script>
         mic.onclick = () => mic.setAttribute("aria-label", mic.ariaLabel.startsWith("Turn off") ? "Turn on microphone (⌘ + d)" : "Turn off microphone (⌘ + d)");
         out.onclick = () => (document.body.textContent = "You left the call");
       </script>`,
    ),
  );
  await aer.openTab("https://meet.google.com/abc-defg-hij", true);
  assert.match(await card("Design review"), /^M Design review \d:\d\d$/);
  await pressWord(".live-card", "Mute");
  await until("the page to be muted", async () => (await (await aer.page("abc-defg-hij")).eval("mic.ariaLabel")).startsWith("Turn on"));
  await pressWord(".live-card", "Unmute");
  await until("the page to be heard again", async () => (await (await aer.page("abc-defg-hij")).eval("mic.ariaLabel")).startsWith("Turn off"));
  await pressWord(".live-card", "Leave the call");
  await noCard("Design review");
  await close("abc-defg-hij");
  up();
});

test("resting on a call's card shows the call as it is, and only for that long", async () => {
  web.site("meet.google.com", () => page("Meet - Standup", `<button aria-label="Turn off microphone">m</button><button aria-label="Leave call">l</button><div id="all" style="position: fixed; inset: 0"></div><script>setInterval(() => (all.style.background = "hsl(" + ((Date.now() / 10) % 360) + " 90% 50%)"), 100)</script>`));
  await aer.openTab("https://meet.google.com/aaa-bbbb-ccc", true);
  await card("Standup");
  await inShell(`(window.__pictures = 0, aer.onCardPicture(() => __pictures++), 0)`);
  await aer.hover(".live-card .live-title");
  const picture = () => inShell(`(i => i?.naturalWidth > 100 && i.src)(document.querySelector(".live-card.open .live-picture.call img"))`);
  const first = await until("a picture of the call", picture);
  await until("a later one", async () => (await picture()) !== first);
  await away();
  await until("the card to fold", () => inShell(`!document.querySelector(".live-card.open")`));
  await sleep(500);
  const taken = await inShell("__pictures");
  await sleep(700);
  assert.equal(await inShell("__pictures"), taken, "pictures are still being taken");
  await close("aaa-bbbb-ccc");
  await noCard("Standup");
});

test("a meeting in the calendar has a card with its way in, until the person is in it", async () => {
  const at = ms => new Date(Date.now() + ms).toISOString().replace(/[-:]|\.\d+/g, "");
  calendar = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:one", "SUMMARY:Weekly sync", "DTSTART:" + at(4.5 * MINUTE), "DTEND:" + at(34 * MINUTE), "DESCRIPTION:https://meet.google.com/xyz-abcd-efg", "END:VEVENT", "BEGIN:VEVENT", "UID:two", "SUMMARY:Much later", "DTSTART:" + at(300 * MINUTE), "DTEND:" + at(330 * MINUTE), "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  // The second is added while the first is still being asked.
  const [slow, mine] = [origin() + "/slow.ics", origin() + "/mine.ics"];
  const calendars = urls => inShell(`aer.setSites({ cards: true, quietSites: [], pulls: true, calendars: ${quoted(urls)} })`);
  await calendars([slow]);
  await until("the first to be asked", () => plainAsked.includes("/slow.ics"));
  await calendars([slow, mine]);
  assert.match(await card("Weekly sync"), /^\d{1,2}[:.]\d\d Weekly sync in 5 min Join$/);
  // One that does not answer for once keeps its meetings.
  calendarDown = true;
  const asked = plainAsked.length;
  await inShell(`aer.refreshList("calendar")`);
  await until("it to have been asked", () => plainAsked.slice(asked).includes("/mine.ics"));
  await sleep(500);
  assert.ok((await foot()).some(text => text.includes("Weekly sync")), "its meeting is gone");
  calendarDown = false;
  assert.ok(!(await foot()).some(text => text.includes("Much later")));
  web.site("meet.google.com", () => page("Meet - Weekly sync", `<button aria-label="Turn off microphone">m</button><button aria-label="Leave call">l</button>`));
  await pressWord(".live-card", "Join");
  await until("the call to open", () => aer.target(t => t.url.includes("xyz-abcd-efg")));
  await noCard("Weekly sync");
  await close("xyz-abcd-efg");
  await card("Weekly sync");
  await calendars([]);
  await noCard("Weekly sync");
});

const letter = (code, minutes = 0) => `<entry><title>${code} is your code</title><summary>Your code is ${code}.</summary><link rel="alternate" href="https://mail.google.com/mail/u/0?message_id=${code}" type="text/html"/><issued>${new Date(Date.now() - minutes * MINUTE).toISOString()}</issued><id>${code}</id><author><name>GitHub</name><email>noreply@github.com</email></author></entry>`;
let post = "";
test("a code that came by mail is filled in where it is wanted", async () => {
  post = letter("482913");
  web.site("mail.google.com", url => (url.pathname.endsWith("/feed/atom") ? { type: "application/atom+xml", body: `<?xml version="1.0"?><feed version="0.3" xmlns="http://purl.org/atom/ns#"><title>Gmail</title><fullcount>2</fullcount>${post}</feed>` } : page("Inbox (2) - someone@example.com - Gmail", "<p>Letters</p>")));
  const id = await aer.openTab("https://mail.google.com/mail/u/0/", true);
  await until("how many are unread", async () => (await tagOf(id)) === "2");
  assert.equal(await card("482913"), "482913 Code from GitHub Copy");
  web.site("wants.example", () => page("Two steps", `<input name="code" autocomplete="one-time-code">`));
  await aer.openTab("https://wants.example/");
  assert.equal(await card("Fill in"), "482913 Code from GitHub Fill in");
  await pressWord(".live-card", "Fill in");
  await until("the code in its box", async () => (await (await aer.page("wants.example")).eval(`document.querySelector("input").value`)) === "482913");
  await noCard("482913");
  // With no tab open on it the post is still looked at, and what was used stays used.
  await close("mail.google.com/mail/u/0/");
  await inShell(`aer.refreshList("mail")`);
  await sleep(2500);
  assert.ok(!(await foot()).some(text => text.includes("482913")));
  post = letter("775533") + letter("482913", 1);
  await inShell(`aer.refreshList("mail")`);
  await card("775533");
  post = "";
  await inShell(`aer.refreshList("mail")`);
  await noCard("775533");
  await close("wants.example");
  up();
});

test("an open Gmail tab stops asking for mail when cards are off or Gmail is quiet", async () => {
  const inbox = "mail.google.com/mail/u/0/";
  const requests = () => looksAt(inbox + "feed/atom");
  const settings = (cards, quietSites = []) => inShell(`aer.setSites({ cards: ${cards}, quietSites: ${quoted(quietSites)}, pulls: true, calendars: [] })`);
  let count = 2;
  web.site("mail.google.com", url => {
    if (url.pathname.endsWith("/feed/atom")) return { type: "application/atom+xml", body: `<feed xmlns="http://purl.org/atom/ns#"><fullcount>${count}</fullcount></feed>` };
    return page(`Inbox (${count}) - Gmail`, "<p>Letters</p>");
  });
  const id = await aer.openTab("https://" + inbox);
  const tab = await aer.page(inbox);
  try {
    await said(id, report => report.tag === "2");
    for (const cards of [false, true]) {
      await settings(cards, cards ? ["mail.google.com"] : []);
      await until("Gmail to be quiet", async () => !(await reportOf(id)));
      const before = requests();
      // A change in the unread count asks for mail immediately, even before the regular poll.
      await tab.eval(`document.title = "Inbox (${++count}) - Gmail"`);
      await sleep(1500);
      assert.equal(requests(), before, "Gmail was asked after its title changed");
      if (cards) {
        const loaded = await tab.eval("performance.timeOrigin");
        await tab.send("Page.reload");
        await until("the inbox to reload", () => tab.eval(`performance.timeOrigin !== ${loaded} && document.readyState === 'complete'`));
        await sleep(1500);
      } else {
        await sleep(21000); // past the 20-second poll
      }
      assert.equal(requests(), before, "a quiet inbox still asked for mail");
      await settings(true);
      await said(id, report => report.tag === String(count));
      assert.ok(requests() > before, "Gmail was not asked again when enabled");
    }
  } finally {
    await settings(true);
    await close(inbox);
  }
});

test("a sleeping Gmail tab still tells of its own account, and of none that is to be quiet", async () => {
  let work = 7;
  const feed = (count, from) => ({ type: "application/atom+xml", body: `<?xml version="1.0"?><feed version="0.3" xmlns="http://purl.org/atom/ns#"><title>Gmail</title><fullcount>${count}</fullcount><entry><title>Hello</title><link rel="alternate" href="https://mail.google.com/mail/?message_id=m" type="text/html"/><issued>2026-01-01T00:00:00Z</issued><id>1</id><author><name>${from}</name></author></entry></feed>` });
  web.site("mail.google.com", url => (url.pathname.endsWith("/feed/atom") ? (url.pathname.includes("/u/1/") ? feed(work, "Work") : feed(3, "Home")) : page("Gmail", "<p>Letters</p>")));
  const ids = [];
  for (const [account, count] of [[0, "3"], [1, "7"]]) {
    const id = await aer.openTab(`https://mail.google.com/mail/u/${account}/`, true);
    await until("how many are unread", async () => (await tagOf(id)) === count);
    await choose(rowOf(id) + " .tab-name", "Pin");
    await until("it to be pinned", () => inShell(`!!document.querySelector(${quoted(".pins " + rowOf(id) + ", .pinned " + rowOf(id))})`)).catch(() => {});
    await choose(rowOf(id) + " .tab-name", "Put to sleep");
    await until("it to sleep", () => inShell(`document.querySelector(${quoted(rowOf(id))}).classList.contains("asleep")`));
    ids.push(id);
  }
  // Going to sleep is what has them asked for.
  await until("each to have its own count", async () => (await tagOf(ids[0])) === "3" && (await tagOf(ids[1])) === "7");
  assert.equal(await panel(ids[1]), "Work Hello");
  // One that wakes, hears of more and goes to sleep again has not told the list. It is asked anew.
  work = 8;
  await aer.press(rowOf(ids[1]) + " .tab-name");
  await until("its own word", async () => (await tagOf(ids[1])) === "8");
  await choose(rowOf(ids[1]) + " .tab-name", "Put to sleep");
  await until("it to sleep", () => inShell(`document.querySelector(${quoted(rowOf(ids[1]))}).classList.contains("asleep")`));
  await sleep(300);
  await until("the list to say the same", async () => (await tagOf(ids[1])) === "8");
  await inShell(`aer.setSites({ cards: true, quietSites: ["mail.google.com"], pulls: true, calendars: [] })`);
  await until("both to be quiet", async () => !(await tagOf(ids[0])) && !(await tagOf(ids[1])));
  const asked = web.asked.length;
  await inShell(`aer.refreshList("mail")`);
  await sleep(1500);
  assert.ok(!web.asked.slice(asked).some(url => url.includes("/feed/atom")), "it is asked all the same");
  await inShell(`aer.setSites({ cards: true, quietSites: [], pulls: true, calendars: [] })`);
  await until("the counts again", async () => (await tagOf(ids[0])) === "3");
  for (const id of ids) {
    await choose(rowOf(id) + " .tab-name", "Unpin");
    await choose(rowOf(id) + " .tab-name", "Close");
  }
  await until("both to be gone", async () => !(await aer.tabs()).some(t => ids.includes(t.id)));
  await away();
  up();
});

test("a parcel that moves on in a tab out of sight is news, and pressing that goes to the very one", async () => {
  const at = { A: "In transit", B: "In transit" };
  web.site("tools.usps.com", url => page("USPS " + url.searchParams.get("tLabels"), `<h2 style="font-size: 28px">${at[url.searchParams.get("tLabels")]}</h2>`));
  const track = "tools.usps.com/go/TrackConfirmAction?tLabels=";
  const other = await aer.openTab("https://" + track + "B", true);
  const id = await aer.openTab("https://" + track + "A", true);
  await said(other);
  await said(id);
  await panel(id);
  await pressWord(rowOf(id) + " .panel", "Watch");
  await until("it to be watched", () => inShell(`[...document.querySelectorAll(${quoted(rowOf(id) + " .panel button")})].some(b => b.innerText === "Stop watching")`));
  assert.ok(!(await reportOf(other)).acts.some(a => a.name === "Stop watching"), "and the other one is not");
  await away();
  at.A = "Out for delivery";
  await (await aer.page("tLabels=A")).eval(`document.querySelector("h2").textContent = "Out for delivery"`);
  await until("the news", () => inShell(`!!document.querySelector(".live-card.due")`));
  await sleep(900);
  assert.deepEqual((await foot()).map(text => text.replace(/^T /, "")), ["USPS A Out for delivery"], "it is taken for seen, or told twice");
  await aer.press(await onCard("USPS A"));
  await until("its tab to be in front", async () => (await aer.tabs()).some(tab => tab.id === id && tab.current));
  await noCard("Out for delivery");
  // The tab in front goes on saying what was so when it was loaded. There the news has yet to be seen.
  at.A = "Delivered, front door";
  await card("Delivered, front door");
  await sleep(900);
  assert.deepEqual([(await reportOf(id)).lines[0][1], (await foot()).length], ["Out for delivery", 1]);
  await aer.press(await onCard("USPS A"));
  await until("the page to say it", async () => (await reportOf(id)).lines[0][1] === "Delivered, front door");
  await noCard("Delivered");
  assert.ok(!watching("tLabels=A"), "and there the story ends");
  assert.ok(!/watching/.test(await panel(id)));
  await away();
  await close("tLabels=A");
  // With no tab open it ends when its card is put away.
  await watch(other);
  await close("tLabels=B");
  at.B = "Delivered, front door";
  await card("USPS B");
  await choose(await onCard("USPS B"), "Hide this card");
  await until("it to be watched no more", () => !watching("tLabels=B"));
  up();
});

test("a look that set out before its tab moved on does not take the news back", async () => {
  let state = "In transit", asked = 0, letGo;
  const parcel = said => page("USPS C", `<h2 style="font-size: 28px">${said}</h2>`);
  const held = new Promise(go => (letGo = go));
  // The first look is answered late, with what was so when it was asked for.
  web.site("tools.usps.com", url => (url.pathname.startsWith("/go/") && ++asked === 2 ? held.then(() => parcel("In transit")) : parcel(state)));
  const id = await aer.openTab("https://tools.usps.com/go/TrackConfirmAction?tLabels=C", true);
  await said(id);
  await watch(id);
  await until("a look to set out", () => asked === 2);
  state = "Out for delivery";
  await (await aer.page("tLabels=C")).eval(`document.querySelector("h2").textContent = "Out for delivery"`);
  await until("the news", () => inShell(`!!document.querySelector(".live-card.due:not(.gone)")`));
  await inShell(`(window.__gaps = 0, window.__watch = setInterval(() => document.querySelector(".live-card.due:not(.gone)") || __gaps++, 20), 0)`);
  letGo();
  await until("two more looks", () => asked >= 4);
  assert.equal(await inShell("(clearInterval(__watch), __gaps)"), 0, "it was gone for a while");
  await panel(id);
  await pressWord(rowOf(id) + " .panel", "Stop watching");
  await noCard("USPS C");
  await away();
  await close("tLabels=C");
  up();
});

// A flight an hour from leaving, as the page that follows it has it.
const flying = (more = {}) => {
  const at = minutes => Math.round((Date.now() + minutes * MINUTE) / 1000);
  const times = (minutes, actual) => ({ scheduled: at(minutes), estimated: at(minutes), actual: actual ? at(minutes) : null });
  const flight = { iataIdent: "BA117", cancelled: false, diverted: false, origin: { iata: "LHR", friendlyLocation: "London, United Kingdom", gate: "C61", TZ: ":Europe/London" }, destination: { iata: "JFK", friendlyLocation: "New York, NY", terminal: "8", TZ: ":America/New_York" }, gateDepartureTimes: times(60), takeoffTimes: times(75), landingTimes: times(520), gateArrivalTimes: times(540), ...more };
  return page("(2) BA117 Flight Tracking", `<h1>British Airways 117</h1><script>var trackpollBootstrap = ${quoted({ version: "2.24", flights: { "BAW117-1": flight } })};</script>`);
};

test("a watched flight is news when it matters, and not for a few minutes", async () => {
  let gate = "C61", late = 0;
  web.site("flightaware.com", () => flying({ origin: { iata: "LHR", friendlyLocation: "London", gate, TZ: ":Europe/London" }, gateDepartureTimes: { scheduled: soonAt.getTime() / 1000, estimated: soonAt.getTime() / 1000 + late * 60, actual: null } }));
  const address = "https://www.flightaware.com/live/flight/BAW117";
  const looks = () => web.asked.filter(url => url === address).length;
  const id = await aer.openTab(address, true);
  await said(id, r => r.follow === "On time, gate C61");
  await watch(id);
  await close("flightaware.com");
  late = 5;
  const before = looks();
  await until("two more looks", () => looks() > before + 2);
  assert.ok(!(await foot()).some(text => text.includes("BA117")), "five minutes are nobody's news");
  gate = "B4";
  assert.match(await card("gate B4"), /^\S+ BA117 Flight Tracking On time, gate B4$/, "it goes by the page's own name, without what is unread there");
  await aer.press(await onCard("BA117"));
  const { id: again } = await until("its tab", async () => (await aer.tabs()).find(t => t.current && t.text.includes("BA117")) ?? null);
  await said(again);
  await noCard("On time, gate B4");
  await panel(again);
  await pressWord(rowOf(again) + " .panel", "Stop watching");
  await until("it to be watched no more", () => inShell(`[...document.querySelectorAll(${quoted(rowOf(again) + " .panel button")})].some(b => b.innerText === "Watch")`));
  await away();
  await close("flightaware.com");
  up();
});

test("news told as it happens is watched by its newest entry, with no tab open", async () => {
  const entries = ["People are here", "Fuel is in", "Doors are shut"];
  let quietFor = 0;
  web.site("launch.example", () => {
    const latest = entries.map((headline, n) => ({ "@id": String(n), headline, datePublished: new Date(Date.now() - (entries.length - n) * MINUTE - quietFor).toISOString() })).reverse();
    return page("(3) The launch, live", `<script type="application/ld+json">${quoted({ "@type": "LiveBlogPosting", headline: "The launch, live", liveBlogUpdate: latest })}</script>${latest.map(e => `<article id="block-${e["@id"]}"><h2>${e.headline}</h2><p style="height: 900px">Words</p></article>`).join("")}`);
  });
  const id = await aer.openTab("https://launch.example/", true);
  await said(id, r => r.follow === "Doors are shut" && r.items.length === 3);
  await watch(id);
  await close("launch.example");
  entries.push("It is up");
  assert.match(await card("It is up"), /The launch, live It is up$/);
  // Half a day after the last of it, it is over. No one is told, and no one looks again.
  await choose(await onCard("It is up"), "Hide this card");
  await noCard("It is up");
  assert.equal(watching("launch.example").now, "It is up");
  quietFor = 13 * 60 * MINUTE;
  await until("it to be watched no more", () => !watching("launch.example"));
  assert.deepEqual(await foot(), []);
  up();
});

test("a number in a title is what is unread, and a percentage is how far it has come", async () => {
  web.site("talk.example", () => page("(2) Everyone's news", "<p>Hello</p>"));
  await aer.openTab("https://plain.example/titles");
  const id = await aer.openTab("https://talk.example/", true);
  const talk = await aer.page("talk.example");
  const named = title => talk.eval(`document.title = ${quoted(title)}`);
  const name = () => textAt(rowOf(id) + " .tab-name");
  // It may be a part of the name, until it changes and the name does not.
  await until("its name", async () => (await name()) === "(2) Everyone's news");
  assert.equal(await tagOf(id), null);
  await named("(3) Everyone's news");
  await until("the count", async () => (await tagOf(id)) === "3" && (await name()) === "Everyone's news");
  await named("Everyone's news");
  await until("no count", async () => !(await tagOf(id)) && (await name()) === "Everyone's news");
  await named("100% wool");
  await until("the new name", async () => (await name()) === "100% wool");
  assert.equal(await tagOf(id), null);
  for (const done of [4, 17, 38]) {
    assert.ok(!(await has(id, ".tab-state")) && !(await tagOf(id)), "one number is no progress");
    await named(done + "% Uploading");
    await until("the new name", async () => (await name()) === done + "% Uploading");
  }
  await until("how far it is", async () => (await tagOf(id)) === "38%" && (await has(id, ".tab-state.busy")));
  await named("Uploaded");
  await until("the ring that wants a look", async () => (await has(id, ".tab-state.wants")) && !(await tagOf(id)));
  await close("talk.example");
  await close("plain.example/titles");
  up();
});

test("a page opened as a peek still has its say once it is kept as a tab", async () => {
  price = 49;
  web.site("shop.example", goods);
  web.site("other.example", () => page("Another", "<p>Hello</p>"));
  const from = await aer.openTab("https://other.example/");
  await until("its name", async () => (await aer.tabs()).some(t => t.id === from && t.text.includes("Another")));
  await inShell(`aerBridge.emit("glance:open", ${quoted({ url: "https://shop.example/clock", parentId: from })})`);
  const peek = await until("the peek to say its price", () => inShell(`Object.entries(__t.sites).find(([, r]) => r?.tag === "$49")?.[0] ?? null`));
  // Anything that happens to another tab meanwhile.
  await (await aer.page("other.example")).eval(`document.title = "Changed"`);
  await until("the other tab to be renamed", async () => (await aer.tabs()).some(t => t.text.includes("Changed")));
  await inShell(`[...document.querySelectorAll("button")].find(b => b.innerText === "Open as tab").click()`);
  await until("the price on its tab", async () => (await tagOf(peek)) === "$49");
  await close("shop.example");
  await close("other.example");
  up();
});

test("a tab that began on a page of the browser's own has its say wherever it goes on to", async () => {
  price = 49;
  web.site("shop.example", goods);
  const before = (await aer.tabs()).map(t => t.id);
  await aer.openOutside("chrome://version/");
  const { id } = await until("its tab", async () => (await aer.tabs()).find(t => !before.includes(t.id)) ?? null);
  const target = await aer.page("chrome://version");
  await sleep(400);
  await target.send("Page.navigate", { url: "https://shop.example/clock" });
  await until("the price", async () => (await tagOf(id)) === "$49");
  await close("shop.example");
});

test("a shop that offers to say what is in the cart has that on its tab, and the way to pay", async t => {
  web.site("corner.example", url =>
    url.pathname.startsWith("/checkouts")
      ? page("Checkout", `<h1>Checkout</h1>`)
      : page(
          "Corner shop",
          `<h1>Everything</h1><button id="add">Add to cart</button><p id="count"></p><p id="clock"></p>
           <script>
             let held = 0;
             window.asked = 0;
             const price = () => ({ amount: held * 1100, currency: "USD", display: "$" + held * 11 + ".00" });
             const offer = (name, readOnlyHint, execute) => document.modelContext?.registerTool({ name, description: "The shop's " + name, inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint }, execute });
             offer("get_cart", true, async () => (asked++, { content: [{ type: "text", text: "Your cart" }], structuredContent: { item_count: held, total_price: price(), line_items: held ? [{ quantity: held, line_price: price(), item: { title: "A lamp", variant_title: "Default Title", url: location.origin + "/lamp" } }] : [] } }));
             offer("proceed_to_checkout", false, async () => ((location.href = "/checkouts/1"), new Promise(() => {})));
             // The page says so before the shop has heard.
             add.onclick = () => ((count.textContent = "Added"), setTimeout(() => held++, 500));
             // The page stirs all the time, which is no reason to ask.
             setInterval(() => (clock.textContent = Date.now()), 300);
           </script>`,
        ),
  );
  const id = await aer.openTab("https://corner.example/", true);
  const shop = await aer.page("corner.example");
  await until("the shop", async () => (await shop.eval("document.readyState")) === "complete");
  if ((await shop.eval("typeof document.modelContext")) === "undefined") return t.skip("this browser knows nothing of a page's own tools");
  await until("the cart to be asked for", async () => (await shop.eval("asked")) === 1);
  await sleep(600);
  assert.equal(await tagOf(id), null, "an empty cart is nothing to go back for");
  const at = await shop.eval("(r => ({ x: r.x + 5, y: r.y + 5 }))(add.getBoundingClientRect())");
  await shop.attend();
  await shop.click(at.x, at.y);
  await until("the cart on its tab", async () => (await tagOf(id)) === "1 in cart");
  await shop.click(at.x, at.y);
  await until("the cart on its tab", async () => (await tagOf(id)) === "2 in cart");
  assert.ok((await shop.eval("asked")) <= 4, "it is asked for only when something was pressed");
  assert.equal(await panel(id), "Cart 2 things, $22.00 A lamp 2 of them, $22.00 Check out");
  await pressWord(rowOf(id) + " .panel", "Check out");
  await until("the way to pay", () => aer.target(t => t.url.endsWith("/checkouts/1")));
  await until("it to be in front", async () => (await aer.tabs()).some(tab => tab.id === id && tab.current));
  await until("the cart to be off the tab", async () => !(await tagOf(id)));
  assert.ok(!(await inShell(`/context|navigated/i.test(document.body.innerText)`)), "leading to another page is no trouble");
  await away();
  await close("/checkouts/1");
  up();
});

test("pull requests come by themselves, and only news of them is pointed out", async () => {
  const pull = (number, title) => ({ repoNameWithOwner: "someone/thing", number, title, permalink: "https://github.com/someone/thing/pull/" + number, author: { displayLogin: "someone" }, isDraft: false, updatedAt: new Date().toISOString() });
  const state = { 14: "IN_PROGRESS", 13: "FAILURE", 9: "SUCCESS" };
  web.site("github.com", url => {
    const json = body => ({ type: "application/json", body: quoted(body) });
    if (url.pathname === "/pulls") return json({ payload: { pullsDashboardSurfaceContentRoute: { results: url.searchParams.get("q").includes("author:@me") ? [pull(14, "Media bridge"), pull(13, "Window buttons"), pull(9, "Old thing")] : [] } } });
    const [, number, what] = url.pathname.match(/^\/someone\/thing\/pull\/(\d+)(?:\/page_data\/(\w+))?$/) ?? [];
    if (what === "status_checks") return json({ statusChecks: [{ displayName: "build", state: state[number] }] });
    if (what === "merge_box") return json({ pullRequest: { reviewDecision: number === "13" ? "CHANGES_REQUESTED" : null } });
    if (what === "header") return json({ pullRequest: { state: "OPEN", title: "Media bridge", baseBranch: "main" } });
    if (number) return page(`Media bridge by someone · Pull Request #${number} · someone/thing · GitHub`, `<section aria-label="Checks"><h3>Some checks haven't completed yet</h3></section>`);
    return null;
  });
  const id = await aer.openTab("https://github.com/someone/thing/pull/14");
  await until("the folder of pull requests", () => inShell(`document.querySelectorAll(".pulls .tab").length === 3`), 15000);
  const rows = await inShell(`[...document.querySelectorAll(".pulls .tab")].map(t => [t.querySelector(".mark").innerText, t.querySelector(".tab-name").innerText, t.querySelector(".tab-state")?.className ?? "", t.dataset.id ?? ""])`);
  assert.deepEqual(rows, [
    ["14", "Media bridge", "tab-state busy", id],
    ["13", "Window buttons", "tab-state wants", ""],
    ["9", "Old thing", "", ""],
  ]);
  assert.equal(await inShell(`document.querySelectorAll(${quoted(rowOf(id))}).length`), 1, "its tab is not listed twice");
  // One without a tab has its say all the same.
  await aer.hover(".pulls .tab:nth-child(2) .tab-name");
  await until("its panel", () => inShell(`!!document.querySelector(".pulls .tab.open .panel")`));
  assert.equal(await textAt(".pulls .tab.open .panel"), "In someone/thing Checks failed Review changes asked for Give it to an agent");
  // With no project folder it goes to Aer's own agent, to be read before it is sent.
  await pressWord(".pulls .tab.open .panel", "Give it to an agent");
  const task = await until("the agent to have it", () => inShell(`document.querySelector(".agent textarea")?.value`));
  assert.match(task, /^Look at https:\/\/github\.com\/someone\/thing\/pull\/13 and .* ask me before you push\.$/);
  assert.equal(claude.seen.requests, 0, "nothing has been sent");
  await aer.press('.agent [aria-label="Close agent"]');
  await away();
  // Closed, the folder lets out what is news, and what is in front.
  await aer.press(".pulls .folder-row");
  await until("the folder to close", () => inShell(`document.querySelectorAll(".pulls .tab").length === 2`));
  await aer.press(".pulls .folder-row");
  await aer.press(".pulls .tab:nth-child(2) .tab-name");
  await until("a tab on it", () => aer.target(t => t.url.endsWith("/pull/13")));
  await until("it to be news no more", () => inShell(`!document.querySelector(".pulls .tab:nth-child(2) .tab-state.wants")`));
  await close("/pull/13");
  // Seen once, it is no news with its tab closed either.
  await until("its row to have no tab", () => inShell(`document.querySelector(".pulls .tab:nth-child(2)")?.dataset.id === undefined`));
  await sleep(300);
  assert.equal(await inShell(`document.querySelector(".pulls .tab:nth-child(2) .tab-state")?.className ?? ""`), "");
  await close("/pull/14");
  up();
});

test("a boost is still there after the page is loaded again", async () => {
  web.site("boosted.example", () => page("Boosted", "<p>Hello</p>"));
  await inShell(`aer.setBoost("boosted.example", "body { color: rgb(1, 2, 3) }")`);
  await aer.openTab("https://boosted.example/");
  const target = await aer.page("boosted.example");
  const colour = () => target.eval("getComputedStyle(document.body).color");
  await until("the boost", async () => (await colour()) === "rgb(1, 2, 3)");
  for (let i = 0; i < 2; i++) {
    await target.eval("document.body.dataset.old = 1");
    await target.send("Page.reload");
    await until("the boost again", async () => (await target.eval("document.body?.dataset.old ?? 'new'")) === "new" && (await colour()) === "rgb(1, 2, 3)");
  }
  await inShell(`aer.setBoost("boosted.example", "")`);
  await close("boosted.example");
});

test("private pages are not read, and a site kept quiet says nothing", async () => {
  price = 5;
  web.site("chase.com", goods);
  web.site("loud.example", goods);
  await aer.openTab("https://www.chase.com/clock", true);
  const id = await aer.openTab("https://loud.example/clock", true);
  await until("the price", async () => (await tagOf(id)) === "$5");
  assert.equal(await inShell(`[...document.querySelectorAll(".tab-tag")].length`), 1);
  await inShell(`aer.setSites({ cards: true, quietSites: ["loud.example"], pulls: true, calendars: [] })`);
  await until("quiet", async () => !(await tagOf(id)));
  await inShell(`aer.setSites({ cards: true, quietSites: [], pulls: true, calendars: [] })`);
  await until("the price again", async () => (await tagOf(id)) === "$5");
  await close("chase.com");
  await close("loud.example");
});

// What an agent in a terminal asks of Aer.
async function ask(command, args) {
  const { address, token } = JSON.parse(readFileSync(join(aer.profile, "aer-host", "agent.json"), "utf8"));
  const got = await (await fetch(address, { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: quoted({ command, args }) })).json();
  if (got.error) throw new Error(got.error);
  return got.result;
}
const cardFile = site => join(aer.profile, "aer-host", "cards", site + ".js");

test("what an agent presses and types in a tab out of sight reaches the page", async () => {
  web.site("form.example", () =>
    page("A form", `<button style="position: fixed; left: 40px; top: 40px; width: 200px; height: 60px" onclick="this.textContent = 'pressed'">Press</button>
      <form onsubmit="document.title = 'sent ' + it.value; return false"><input id="it" style="position: fixed; left: 40px; top: 140px"></form>`));
  const { id } = await ask("aer_open_page", { url: "https://form.example/" });
  await ask("aer_click", { id, x: 140, y: 70 });
  // Some of it is taken back, all of it typed over, and then the form is sent.
  const field = () => ask("aer_eval", { id, code: "it.value" });
  await ask("aer_type", { id, selector: "#it", text: "hello" });
  for (const keys of ["left", "backspace"]) await ask("aer_key", { id, keys });
  assert.equal(await field(), "helo");
  await ask("aer_key", { id, keys: "ctrl+a" });
  await ask("aer_key", { id, keys: "shift+x" });
  assert.equal(await field(), "X");
  await ask("aer_key", { id, keys: "enter" });
  const now = () => ask("aer_eval", { id, code: `[document.querySelector("button").textContent, document.title].join()` });
  await until("it to be sent", async () => (await now()).includes("sent"));
  assert.equal(await now(), "pressed,sent X");
  await ask("aer_close", { id });
  up();
});

test("a card an agent writes stays only if the person keeps it", async () => {
  web.site("jobs.example", () => page("Jobs", `<ul><li data-job="7" data-state="failed">Nightly</li></ul><button aria-label="Retry">r</button><script>for (const [name, readOnlyHint] of [["how_long", true], ["wipe", false]]) document.modelContext?.registerTool({ name, description: "Of the jobs: " + name, inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint }, execute: async () => ({ minutes: 4 }) }); document.querySelector("button").onclick = () => document.querySelector("li").dataset.state = "running";</script>`));
  assert.match(await ask("aer_card", { action: "help" }), /read\(\) runs whenever the page changes/);
  const { id } = await ask("aer_open_page", { url: "https://jobs.example/" });
  const code = `{
    read() { const job = $("[data-job]"); return { site: "Jobs", tag: job.dataset.state, lines: [[words(job), job.dataset.state]], acts: [{ id: "retry", name: "Retry" }] }; },
    acts: { retry: () => press(button(/^retry$/i)) },
  }`;
  assert.match((await ask("aer_card", { action: "try", id, code: "{ read() { return nothing.here } }" })).trouble, /nothing is not defined/);
  assert.deepEqual((await ask("aer_card", { action: "try", id, code })).report.lines, [["Nightly", "failed"]]);
  await assert.rejects(ask("aer_card", { action: "try", id: "someone-elses", code }), /no page you can reach/);
  // It works on the tab while it is on trial, as it would if it were kept.
  const { id: trial } = await until("the agent's tab", async () => (await aer.tabs()).find(t => t.text.includes("Jobs")) ?? null);
  await until("its word on the tab", async () => (await tagOf(trial)) === "failed");
  await panel(trial);
  await pressWord(rowOf(trial) + " .panel", "Retry");
  await until("the page to have done it", async () => (await tagOf(trial)) === "running");
  await away();
  // What the site itself offers is told, and can be asked. Only a press may have it do anything.
  const own = await ask("aer_card", { action: "try", id, code: `{ async read() { return { site: "Jobs", tag: (await consult("how_long"))?.minutes + " min" }; } }` });
  if (own.offers) {
    assert.deepEqual(own.offers.sort(), ["how_long (only reads): Of the jobs: how_long", "wipe: Of the jobs: wipe"]);
    assert.equal(own.report.tag, "4 min");
    for (const reach of ["consult", "use"]) assert.match((await ask("aer_card", { action: "try", id, code: `{ async read() { await ${reach}("wipe"); } }` })).trouble, /leave it to a button|use\(\) is for acts/);
  }
  // Code that would close the frame it is put in, to run on every site, is not even tried.
  const astray = "{ read() { return null } }) }; })() || (window.astray = 1) || (() => { return { ...({}";
  assert.match((await ask("aer_card", { action: "try", id, code: astray })).trouble, /not one JavaScript object by itself/);
  await assert.rejects(ask("aer_card", { action: "save", id, code: astray }), /does not run yet/);
  const file = cardFile("jobs.example");
  // No is no.
  let answer = ask("aer_card", { action: "save", id, code });
  assert.equal(await card("jobs.example"), "J jobs.example Card by an agent Keep");
  // A press on it shows the whole of the code, which is only shown there and not run.
  await aer.press(await onCard("jobs.example"));
  const shown = await until("its code as a page", () => aer.target(t => t.url.startsWith("data:text/html")));
  assert.equal(await until("the code", () => shown.eval(`document.querySelector("pre")?.textContent`)), code);
  await shown.send("Page.close").catch(() => {});
  await pressWord(".live-card", "Do not keep it");
  assert.match(await answer, /did not keep it/);
  assert.ok(!existsSync(file));
  await noCard("jobs.example");
  await until("it to be off the tab it was tried on", async () => !(await tagOf(trial)));
  answer = ask("aer_card", { action: "save", id, code });
  await card("jobs.example");
  await pressWord(".live-card", "Keep");
  assert.match(await answer, /kept it/);
  assert.ok(existsSync(file));
  // From now on it speaks for every page of the site, and works it, whatever becomes of another card's file.
  writeFileSync(cardFile("broken.example"), "{ read() {");
  const tab = await aer.openTab("https://jobs.example/another", true);
  await until("its word on the tab", async () => (await tagOf(tab)) === "failed");
  await panel(tab);
  await pressWord(rowOf(tab) + " .panel", "Retry");
  await until("the page to have done it", async () => (await tagOf(tab)) === "running");
  await inShell(`aer.dropCard("jobs.example")`);
  await until("it to be gone", async () => !existsSync(file) && !(await tagOf(tab)));
  rmSync(cardFile("broken.example"));
  await away();
  await close("jobs.example/another");
  await (await aer.page("jobs.example")).send("Page.close").catch(() => {});
  up();
});

test("a card for a part of a site comes before the one for all of it, and outlives it", async () => {
  web.site("team.example", () => page("Team", "<p>Hello</p>"));
  web.site("docs.team.example", () => page("Docs", "<p>Hello</p>"));
  for (const [host, tag] of [["docs.team.example", "part"], ["team.example", "whole"]]) {
    const { id } = await ask("aer_open_page", { url: `https://${host}/` });
    const answer = ask("aer_card", { action: "save", id, code: `{ read() { return { site: "Team", name: "x", tag: "${tag}" }; }, name: "another name" }` });
    await card(host);
    await pressWord(".live-card", "Keep");
    assert.match(await answer, /kept it/);
  }
  const [part, whole] = [await aer.openTab("https://docs.team.example/mine", true), await aer.openTab("https://team.example/mine", true)];
  await until("each to have its own", async () => (await tagOf(part)) === "part" && (await tagOf(whole)) === "whole");
  await inShell(`aer.dropCard("team.example")`);
  await until("the one to go", async () => !(await tagOf(whole)));
  await sleep(300);
  assert.equal(await tagOf(part), "part");
  await inShell(`aer.dropCard("docs.team.example")`);
  await until("the other to go", async () => !(await tagOf(part)));
  for (const path of ["docs.team.example/mine", "/team.example/mine", "docs.team.example", "/team.example"]) await close(path);
  up();
});

test("Aer's own agent writes a card too, and hears what the person said to it", async () => {
  web.site("lamps.example", () => page("Lamps", `<p data-lamp="on">Hall</p>`));
  const tab = await aer.openTab("https://lamps.example/");
  await until("the page", async () => (await (await aer.page("lamps.example")).eval("document.readyState")) === "complete");
  const code = `{ read() { return { site: "Lamps", tag: $("[data-lamp]").dataset.lamp }; } }`;
  const use = (n, input) => [[{ type: "tool_use", id: "toolu_" + n, name: "site_card", input }], "tool_use"];
  script = shared => [use(1, { action: "help" }), use(2, { action: "try", tab: shared, code }), use(3, { action: "save", tab: shared, code }), [[{ type: "text", text: "Your lamps have a card." }], "end_turn"]];
  await inShell(`aerBridge.emit("shortcut", "agent")`);
  await until("the agent's box", () => inShell(`document.querySelector(".agent textarea") != null`));
  await aer.press(".agent textarea");
  await inShell(`document.querySelector(".agent textarea").select()`);
  await aer.shell.type("Make a card for my lamps");
  await aer.shell.key("Enter", "Enter", 13);
  await card("lamps.example");
  await pressWord(".live-card", "Keep");
  await until("the agent to be done", () => inShell(`document.querySelector(".agent").innerText.includes("Your lamps have a card.")`));
  assert.ok(claude.seen.tools.includes("site_card"), "it was offered the tool");
  const [guide, tried, saved] = claude.seen.results;
  assert.match(guide, /read\(\) runs whenever the page changes/);
  assert.match(tried, /"tag":\s*"on"/);
  assert.match(saved, /kept it/);
  assert.match(await textAt(".agent"), /Reading how cards are written.*Trying the card.*Offering the card/);
  await until("its word on the tab", async () => (await tagOf(tab)) === "on");
  await inShell(`aer.dropCard("lamps.example")`);
  await aer.press('.agent [aria-label="Close agent"]');
  await close("lamps.example");
  up();
});

test("a page hears that it is automated only where an agent is at work", { skip: STAND_IN && "Chrome without a window tells every page so" }, async () => {
  web.site("asks.example", () => page("Asks", `<script>document.title = "Asks " + navigator.webdriver</script>`));
  await aer.openTab("https://asks.example/mine");
  assert.equal(await (await aer.page("asks.example/mine")).eval("navigator.webdriver"), false);
  const { id } = await ask("aer_open_page", { url: "https://asks.example/its" });
  await ask("aer_navigate", { id, url: "https://asks.example/next" });
  assert.equal(await (await aer.page("asks.example/next")).eval("document.title"), "Asks true");
  assert.equal(await (await aer.page("asks.example/mine")).eval("navigator.webdriver"), false);
  await close("asks.example/mine");
  await close("asks.example/next");
});

// Every other site, once each: a page as the site builds it, and what is to be said of it.
const soonAt = new Date(Date.now() + 40 * MINUTE);
const READERS = {
  "https://www.youtube.com/watch?v=abc": [
    page("A talk - YouTube", `<video class="html5-main-video"></video>${[["0:00", "Opening"], ["1:07", "The middle"], ["1:02:03", "The end"]].map(([time, title]) => `<ytd-macro-markers-list-item-renderer><h3>${title}</h3><div id="time">${time}</div></ytd-macro-markers-list-item-renderer>`).join("")}`),
    r => r.items.map(i => i.id + " " + i.title + (i.on ? "*" : "")).join() === "0 Opening*,67 The middle,3723 The end",
  ],
  "https://www.twitch.tv/somebody": [page("somebody - Twitch", `<h1>somebody</h1><p data-a-target="stream-title">Building a radio</p><a data-a-target="stream-game-link">Science</a><span data-a-target="animated-channel-viewers-count">1,204</span>`), r => r.tag === "live" && r.lines[1][1] === "1,204"],
  "https://www.netflix.com/watch/1": [page("Netflix", `<button data-uia="player-skip-intro">Skip Intro</button>`), r => r.acts[0].name === "Skip Intro" && r.acts[0].card],
  "https://claude.ai/chat/one": [page("A question - Claude", `<div data-is-streaming="false" class="font-claude-response"><p>Here is the answer.</p></div><div data-testid="chat-input" class="ProseMirror" contenteditable="true"></div>`), r => r.said === "Here is the answer." && r.reply && !r.state],
  "https://gemini.google.com/app/one": [page("Google Gemini", `<message-content><p>Thinking about it</p></message-content><button aria-label="Stop response">s</button>`), r => r.state === "busy" && r.said === "Thinking about it"],
  "https://github.com/someone/thing/actions/runs/1": [page("Run", `<div aria-label="Workflow run summary"><span>Status</span> <span>Failure</span> <span>Total duration</span> <span>2m 11s</span> <span>Artifacts</span></div>`), r => r.state === "wants" && r.lines[0][1] === "failure" && r.lines[1][1] === "2m 11s"],
  "https://www.ebay.com/itm/1": [page("Radio | eBay", `<h1 class="x-item-title__mainTitle">A radio</h1><div class="x-price-primary">US $41.00</div><div class="x-bid-count">7 bids</div><div class="ux-timer">Ends in 22m 10s</div>`), r => r.tag === "$41.00" && r.live?.title === "A radio" && r.live.until > Date.now() + 20 * MINUTE],
  "https://tools.usps.com/go/TrackConfirmAction?tLabels=1": [page("USPS", `<h2 style="font-size:28px">Out for Delivery, Expected Delivery by 9:00pm</h2><p>How do I track a parcel?</p>`), r => r.live?.title === "USPS" && /^Out for Delivery/.test(r.lines[0][1]) && r.acts.some(a => a.name === "Watch") && r.model.on === "parcel" && r.model.at === 0.85],
  "https://www.ups.com/track?tracknum=1": [page("UPS", `<h1 style="font-size:30px">Delivered</h1>`), r => r.tag === "here" && r.state === "wants" && r.model.at === 1],
  "https://www.tradingview.com/symbols/USDJPY/": [page("USDJPY Chart — TradingView", `<div data-qa-id="quote"><div><span data-qa-id="symbol-last-value">161.4<span>82</span></span><span>JPY</span></div><span>−0.108</span><span>−0.07%</span><span>Last update at 5:29</span></div>`), r => r.tag === "−0.07%" && r.lines.map(l => l[1]).join() === "161.482,−0.108,−0.07%"],
  "https://www.tradingview.com/symbols/EURUSD/": [page("EURUSD Chart — TradingView", `<div data-qa-id="quote"><div><span data-qa-id="symbol-last-value">1.17<span>420</span></span><span>USD</span></div><div><span>−0.00008</span><span>0.00%</span></div><span>As of today at 06:05 GMT-5</span></div>`), r => r.tag === "1.17420" && r.lines.map(l => l.join(" ")).join() === "Price 1.17420,Today −0.00008"],
  "https://www.tradingview.com/chart/": [page("USDJPY 161.489 ▼ −0.08%", "<canvas></canvas>"), r => r.tag === "−0.08%" && r.lines[0][1] === "161.489"],
  "https://www.flightaware.com/live/flight/BAW117": [
    flying({ gateDepartureTimes: { scheduled: Date.now() / 1000 - 7200, actual: Date.now() / 1000 - 7200 }, takeoffTimes: { actual: Date.now() / 1000 - 6000 }, gateArrivalTimes: { scheduled: Date.now() / 1000 + 6000, estimated: Date.now() / 1000 + 6000 } }),
    r => r.live.title === "BA117 to New York" && Math.round(r.live.at * 10) === 5 && r.lines[0][1] === "In the air, on time" && r.follow === "In the air" && r.model.on === "flight" && Math.round(r.model.at * 10) === 5,
  ],
  "https://weather.com/weather/today/l/1": [
    page("Weather", `<div data-testid="current-conditions">High 57° Low 37° Chance of Rain 40%</div>${[["Now", "Mostly Cloudy"], ["1 pm", "Cloudy"], ["2 pm", "Light Rain"], ["3 pm", "Rain"], ["4 pm", "Rain"], ["5 pm", "Clear Night"]].map(([when, sky], n) => `<a href="/hourbyhour" aria-label="${when}, ${50 - n}°"><svg><title>${sky}</title></svg></a>`).join("")}<a href="/sun"><svg><title>Sunrise</title></svg>Sunrise 7:21 am <svg><title>Sunset</title></svg>Sunset 4:54 pm</a>`),
    r => r.tag === "50°" && r.lines.map(l => l.join(" ")).join() === "Now 50°,2 pm 48°,5 pm 45°,High and low 57° 37°,Rain 40%" && Math.floor(r.model.hours[0][0]) === 12 && r.model.hours.map(([hour, sky], n) => (n ? hour : "now") + " " + sky).join() === "now clouds,14 rain,17 clear" && r.model.sun.join() === "7.35,16.9",
  ],
  "https://status.service.example/": [page("Service Status", "<h1>Service</h1>"), r => r.tag === "major" && r.state === "busy" && r.live.title === "Service" && r.live.sub === "Partial System Outage" && r.lines.map(l => l.join(": ")).join() === "Now: Partial System Outage,Sign in & out: partial outage,Regions: degraded" && r.items[0].title === "Signing in fails" && r.items[0].sub === "identified" && r.follow === true],
  "https://news.example/live": [
    page(
      "Live: the launch",
      `<script type="application/ld+json">${quoted({ "@type": "LiveBlogPosting", headline: "The launch, as it happens", liveBlogUpdate: [["a1", "It is up", 3], ["a2", "The launch, as it happens", 20, "The clock has been stopped at four minutes, says the engineer. It will go on."], ["a3", "Doors are shut", 40], ["a4", "An older one", 90]].map(([id, headline, , articleBody]) => ({ "@type": "BlogPosting", "@id": id, headline, articleBody, datePublished: "2026-12-22T00:00:00Z" })) })}</script>
       <article id="block-a1"><time datetime="${new Date(Date.now() - 3 * MINUTE).toISOString()}">now</time><h2>It is up</h2><p style="height:900px">Words</p></article>
       <article id="block-a2"><time datetime="${new Date(Date.now() - 20 * MINUTE).toISOString()}">then</time><p style="height:900px">The clock has been stopped.</p></article>
       <article id="block-a3"><h2>Doors are shut</h2><p style="height:900px">Words</p></article>
       <article id="block-a4" style="display:none"><h2>An older one</h2></article>`,
    ),
    r => r.follow === "It is up" && r.items.length === 3 && r.items[0].title === "It is up" && r.items[0].sub && /^The clock has been stopped/.test(r.items[1].title) && !r.items[2].sub && r.light,
  ],
  "https://cooking.example/soup": [
    page(
      "Soup",
      `<script type="application/ld+json">${quoted({ "@graph": [{ "@type": ["Recipe"], name: "Soup", prepTime: "PT15M", cookTime: "PT1H", recipeYield: ["4", "4 bowls"], recipeIngredient: ["1 onion", "Salt &amp; pepper"], recipeInstructions: [{ "@type": "HowToSection", name: "First", itemListElement: [{ "@type": "HowToStep", text: "Cut - the onion into small pieces." }] }, { "@type": "HowToStep", text: "Boil it for an hour." }] }] })}</script>
       <p>My grandmother had a pot.</p><ol><li>Cut <b>–</b> the onion into small pieces.</li><li>Boil it for an hour.</li></ol>`,
    ),
    r => r.tag === "1 h 15 min" && r.said === "1 onion · Salt & pepper" && r.lines.join("|") === "Takes,1 h 15 min|Makes,4 bowls" && r.items.map(i => i.title).join("|") === "Cut - the onion into small pieces.|Boil it for an hour.",
  ],
  "https://tickets.queue-it.net/?c=1": [page("The big show", `<div>Number of users in line ahead of you: <span id="MainPart_lbUsersInLineAheadOfYou">1,482</span></div>`), r => r.state === "busy" && r.live.sub === "1,482 ahead of you"],
  "https://www.espn.com/nfl/scoreboard": [
    page("NFL Scores", ["Final", "5:31 - 3rd"].map((time, i) => `<section class="Scoreboard" id="40${i}"><div class="ScoreCell__Time">${time}</div><ul>${["Home", "Guests"].map(n => `<li class="ScoreboardScoreCell__Item"><div class="ScoreCell__TeamName">${n}${i}</div><div class="ScoreCell__Score">2${i}</div></li>`).join("")}</ul><a href="/nfl/game/_/gameId/40${i}">Gamecast</a></section>`).join("")),
    r => r.tag === "1 on now" && r.items[0].title === "Home1 21, Guests1 21" && r.items[1].sub === "Final",
  ],
  "https://www.reddit.com/r/radios/comments/1/a": [page("A radio", `<shreddit-comment depth="0" author="ann"><div slot="comment">Lovely thing</div></shreddit-comment><shreddit-comment depth="1" author="bob"><div slot="comment">Yes</div></shreddit-comment>`), r => r.items.length === 1 && r.items[0].sub === "ann"],
  "https://news.ycombinator.com/item?id=1": [page("HN", `<table><tr class="athing comtr"><td class="ind" indent="0"></td><td><span class="comhead"><a href="user?id=ann">ann</a></span><div class="commtext">Lovely thing</div></td></tr></table>`), r => r.items[0].title === "Lovely thing" && r.items[0].sub === "ann"],
  "https://stackoverflow.com/questions/1/how": [page("How?", `<div class="answer accepted-answer" data-score="42"><div class="js-post-body">Like this</div></div>`), r => r.items[0].title === "Like this" && r.items[0].sub === "42 · accepted"],
  "https://school.instructure.com/": [page("Dashboard", "<p>Courses</p>"), r => r.tag === "1" && r.items[0].title === "Essay" && r.live?.title === "Essay"],
  "https://calendar.google.com/calendar/u/0/r": [page("Calendar", `<div role="main"><div role="button" data-eventid="e1"><div>${soonAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, "").toLowerCase()} to ${new Date(soonAt.getTime() + 30 * MINUTE).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, "").toLowerCase()}, Planning, Someone, Accepted, No location, ${soonAt.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}</div></div></div>`), r => r.meetings[0].title === "Planning" && Math.abs(r.meetings[0].start - soonAt) < MINUTE && r.meetings[0].act === "e1"],
  "https://outlook.live.com/mail/0/": [page("Mail", `<div role="treeitem" title="Inbox - 3 items (2 unread)">Inbox 2</div>`), r => r.site === "Outlook"],
  "https://long.example/essay": [page("An essay", `<article>${["One", "Two", "Three", "Four"].map(h => `<h2>${h}</h2><p style="height:900px">Words</p>`).join("")}</article>`), r => r.items.map(i => i.title).join() === "One,Two,Three,Four" && r.items[0].on],
};

test("every other site says what it should", async t => {
  const canvas = [{ plannable_id: 1, plannable_type: "assignment", plannable_date: soonAt.toISOString(), html_url: "/courses/1/assignments/1", context_name: "History", plannable: { title: "Essay" }, submissions: false }];
  const service = {
    "/api/v2/status.json": { page: { name: "Service Status" }, status: { indicator: "major", description: "Partial System Outage" } },
    "/api/v2/summary.json": { components: [{ name: "Sign in &amp; out", status: "partial_outage" }, { name: "Regions", status: "degraded_performance" }, { name: "One region", status: "partial_outage", group_id: "r" }, { name: "Mail", status: "operational" }], incidents: [{ id: "i", name: "Signing in fails", status: "identified", shortlink: "https://status.service.example/incidents/i" }] },
  };
  const byHost = Map.groupBy(Object.entries(READERS), ([url]) => new URL(url).hostname.replace(/^www\./, ""));
  for (const [host, pages] of byHost) web.site(host, url => (url.pathname === "/api/v1/planner/items" ? { type: "application/json", body: "while(1);" + quoted(canvas) } : host === "status.service.example" && service[url.pathname] ? { type: "application/json", body: quoted(service[url.pathname]) } : (pages.find(([known]) => new URL(known).pathname === url.pathname)?.[1][0] ?? null)));
  // All at once, as a person's tabs are.
  const opened = [];
  for (const [url, [, good]] of Object.entries(READERS)) opened.push([url, good, await aer.openTab(url, true)]);
  for (const [url, good, id] of opened)
    await t.test(new URL(url).hostname, async () => {
      await said(id, r => {
        try {
          return good(r);
        } catch {
          return false;
        }
      }).catch(async () => assert.fail("it says " + quoted(await reportOf(id))));
    });
  up();
});
