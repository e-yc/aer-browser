// What opens under the hand in the sidebar (src/shell/cards.tsx): a card at its
// foot, or the panel under a tab's row. What an open card has for the hand: the
// whole of what plays and the rest of its buttons, what a page says of a flight.
// And the rule for what opens, which is that it answers to the hand and not to
// the list.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Hosted, STAND_IN, closeAll, sleep, startSite, until } from "./harness.mjs";
import { page, startWeb } from "./web.mjs";

let web;
let site;
let aer;
const ids = {};

const quoted = JSON.stringify;
const inShell = expression => aer.shell.eval(expression);
const rowOf = name => `.tab[data-id="${ids[name]}"]`;
const move = (x, y, held = false) => aer.shell.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, ...(held ? { button: "left", buttons: 1 } : {}) });
const like = scheme => aer.shell.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, ...(scheme ? [scheme] : [])] });

// A flight an hour and a half into three hours, a parcel at the last van, and the weather.
const minutes = n => Math.round(Date.now() / 1000) + n * 60;
const FLIGHT = { iataIdent: "BA117", cancelled: false, diverted: false, origin: { iata: "LHR", friendlyLocation: "London", TZ: ":Europe/London" }, destination: { iata: "JFK", friendlyLocation: "New York, NY", TZ: ":America/New_York" }, gateDepartureTimes: { scheduled: minutes(-100), actual: minutes(-100) }, takeoffTimes: { scheduled: minutes(-90), actual: minutes(-90) }, landingTimes: { scheduled: minutes(80), actual: null }, gateArrivalTimes: { scheduled: minutes(90), estimated: minutes(90), actual: null } };
const HOURS = [["Now", "Sunny"], ["9 am", "Sunny"], ["10 am", "Cloudy"], ["11 am", "Sunny"], ["12 pm", "Sunny"], ["4 pm", "Sunny"], ["5 pm", "Sunny"], ["6 pm", "Sunny"], ["10 pm", "Clear Night"]];
const PAGES = {
  "flightaware.com": page("BA117 Flight Tracking", `<h1>British Airways 117</h1><script>var trackpollBootstrap = ${quoted({ version: "2.24", flights: { "BAW117-1": FLIGHT } })};</script>`),
  "tools.usps.com": page("USPS", `<h2 style="font-size: 28px">Out for Delivery</h2>`),
  "weather.com": page(
    "Weather",
    `<div data-testid="current-conditions">High 57° Low 37°</div>
     ${HOURS.map(([when, sky], n) => `<a href="/hourbyhour#${n}" aria-label="${when}, ${50 + n}°"><svg><title>${sky}</title></svg></a>`).join("")}
     <a href="/sun"><svg><title>Sunrise</title></svg><p>7:00 am</p><svg><title>Sunset</title></svg><p>5:00 pm</p></a>`,
  ),
};

before(async () => {
  [web, site] = await Promise.all([startWeb(), startSite()]);
  for (const [host, body] of Object.entries(PAGES)) web.site(host, () => body);
  aer = new Hosted();
  aer.room = [1240, 1000];
  await aer.start([], [...web.flags, "--disable-audio-output", ...(STAND_IN ? ["--window-size=1240,1000"] : [])], { AER_GH: "aer-test-has-no-gh" });
  await aer.newTab();
  await like();
  await inShell(`(() => {
    window.__wrong = [];
    addEventListener("error", e => __wrong.push(e.message));
    // What the cards ask of the pages, as well as asking it.
    window.__asked = [];
    const { mediaAct } = aer;
    aer.mediaAct = (...asked) => (__asked.push(asked), mediaAct(...asked));
  })()`);
  // The song has to be pressed once to play, and then its tab goes out of sight.
  ids.song = await aer.openTab(site.origin + "/song");
  const song = await aer.page("/song");
  const start = await until("the song's button", () => song.eval(`document.readyState === "complete" && !!document.getElementById("sound").src && (r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }))(document.getElementById("start").getBoundingClientRect())`));
  // It lasts a minute, and the tests take longer.
  await song.eval("document.getElementById('sound').loop = true");
  await song.click(start.x, start.y);
  ids.front = await aer.openTab(site.origin + "/one");
  for (const [name, url] of [["flight", "https://www.flightaware.com/live/flight/BAW117"], ["parcel", "https://tools.usps.com/go/TrackConfirmAction?tLabels=1"], ["weather", "https://weather.com/weather/today/l/1"]]) ids[name] = await aer.openTab(url, true);
  for (const name of ["flight", "parcel", "weather"]) await until("what the page of the " + name + " says", () => inShell(`!!__t.sites[${quoted(ids[name])}]?.model`));
  await named("song", "First song", "img.live-art");
  await named("flight", "BA117");
});
after(() => closeAll(aer, web, site));

// Marks a card at the foot by the words on it, once it has all it is to have.
const named = (name, words, also = "div") => until("the card of the " + name, () => inShell(`(card => card && (card.setAttribute("data-${name}", ""), true))([...document.querySelectorAll(".live-card:not(.gone)")].find(c => c.innerText.includes(${quoted(words)}) && c.querySelector(${quoted(also)})))`));
const SONG = "[data-song]";
const PLANE = "[data-flight]";
const FILM = "[data-film]";
const isOpen = selector => inShell(`!!document.querySelector(${quoted(selector + ".open")})`);
const opens = selector => until(selector + " to open", () => isOpen(selector));
const away = async () => {
  await move(700, 400);
  await until("everything to fold away", () => inShell(`!document.querySelector(".tab.open, .live-card.open")`));
  await sleep(700);
};
// Rests on a card until it is open and has come to its full height.
const rest = async (card, on = " .live-go") => {
  await aer.hover(card + on);
  await opens(card);
  await sleep(700);
};
// Presses a button of a card, as a hand would, by what it is called.
const pressIn = async (card, label) => {
  const at = await aer.hover(card + ` [aria-label=${quoted(label)}]`);
  await aer.shell.click(at.x, at.y);
};
const labels = (card, within) => inShell(`[...document.querySelectorAll(${quoted(card + " " + within + " button")})].map(b => b.ariaLabel)`);
const setting = async (label, value) => {
  await inShell(`document.querySelector('[aria-label="Settings"]').click()`);
  await until("the settings", () => inShell(`!!document.querySelector(".settings")`));
  await inShell(`[...document.querySelector('.setting[aria-label=${quoted(label)}]').querySelectorAll("button")].find(b => b.textContent === ${quoted(value)}).click()`);
  await inShell(`document.querySelector(".settings").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await until("the settings to go", () => inShell(`!document.querySelector(".settings")`));
};
const near = (a, b, by) => assert.ok(Math.abs(a - b) < by, `${a} is not about ${b}`);
const inFront = () => inShell(`document.querySelector(".tab.current")?.dataset.id ?? ""`);

test("what plays opens into its name in full beside its picture, and its row stays under the hand", async () => {
  // Where the row's buttons and the line are, from the card's left and its foot.
  const row = () => inShell(`(card => (within => Object.fromEntries([...card.querySelectorAll(".live-row .live-act, input.live-line")].map(e => (r => [e.ariaLabel, [Math.round(r.x - within.x), Math.round(within.bottom - r.bottom), Math.round(r.width)]])(e.getBoundingClientRect()))))(card.getBoundingClientRect()))(document.querySelector(${quoted(SONG)}))`);
  await away();
  const folded = await row();
  for (const name of ["Pause", "Next", "Position"]) assert.ok(folded[name], name + " is not on the folded card");
  assert.equal(await inShell(`document.querySelector(${quoted(SONG + " .live-fold")}).clientHeight`), 0);
  await rest(SONG, " .live-title");
  assert.deepEqual(await row(), folded, "the row went from under the hand");
  const said = await inShell(`(card => (within => ({
    name: card.querySelector(".live-name").innerText,
    by: [...card.querySelectorAll(".live-by")].map(e => e.innerText.trim()),
    cover: (i => !!i && i.naturalWidth > 0 && Math.round(i.getBoundingClientRect().width))(card.querySelector(".live-cover")),
    small: Math.round(card.querySelector("img.live-art").getBoundingClientRect().width),
    row: card.querySelector(".live-go").innerText.trim(),
    thumb: getComputedStyle(card.querySelector("input.live-line"), "::-webkit-slider-thumb").transform,
    // Everything it has is within it, and nothing of it is drawn by the graphics chip.
    within: [...card.querySelectorAll(".live-more *")].every(e => (r => r.left >= within.left && r.right <= within.right && r.top >= within.top && r.bottom <= within.bottom)(e.getBoundingClientRect())),
    drawn: document.querySelectorAll(".live canvas, .panel canvas").length,
  }))(card.getBoundingClientRect()))(document.querySelector(${quoted(SONG)}))`);
  assert.equal(said.name, "First song");
  assert.deepEqual(said.by, ["The Testers — Harness", new URL(site.origin).host]);
  assert.equal(said.cover, 54);
  assert.equal(said.small, 0, "its picture is there twice");
  assert.match(said.row, /^0:\d\d \/ 1:00$/, "the row does not say how far along it is");
  assert.equal(said.thumb, "none", "the line has nothing to take it by");
  assert.ok(said.within, "something reaches out of the card");
  assert.equal(said.drawn, 0);
  await away();
  // Folded, it is as it was: the name and whose it is, beside the picture.
  assert.deepEqual(await inShell(`(card => [card.querySelector(".live-title").innerText, card.querySelector(".live-sub").innerText.trim(), Math.round(card.querySelector("img.live-art").getBoundingClientRect().width)])(document.querySelector(${quoted(SONG)}))`), ["First song", "The Testers", 33]);
});

test("an open card has the buttons its row has no room for, and they work the page", async () => {
  const song = await aer.page("/song");
  await rest(SONG, " .live-title");
  // The row goes back ten seconds and on to the next song, so the way on by ten seconds is over it.
  assert.deepEqual(await labels(SONG, ".live-row"), ["Go to First song", "Back 10 seconds", "Pause", "Next"]);
  assert.deepEqual(await labels(SONG, ".live-extra"), ["Ahead 10 seconds", "Mute"]);
  await pressIn(SONG, "Pause");
  await until("the song to stop", () => song.eval("sound.paused"));
  await song.eval("(sound.currentTime = 5, 0)");
  await sleep(300);
  await pressIn(SONG, "Ahead 10 seconds");
  await until("the song to be ten seconds on", async () => Math.abs((await song.eval("sound.currentTime")) - 15) < 1);
  await until("the row to say so", () => inShell(`document.querySelector(${quoted(SONG + " .live-go")}).innerText.trim() === "0:15 / 1:00"`));
  await pressIn(SONG, "Play");
  await until("the song to play on, and the card to say so", async () => (await song.eval("!sound.paused")) && (await labels(SONG, ".live-row")).includes("Pause"));
  // A tab that is muted says so where the song is started and stopped, and that is where it is given its sound back.
  await pressIn(SONG, "Mute");
  await until("the card to say it is muted", () => inShell(`(card => !!card?.querySelector('.live-row [aria-label="Unmute"]') && card.querySelector(".live-go").innerText.trim() === "Muted" && !card.querySelector('.live-extra [aria-label="Mute"]'))(document.querySelector(${quoted(SONG)}))`));
  await pressIn(SONG, "Unmute");
  await until("it to be heard again", () => inShell(`!!document.querySelector(${quoted(SONG + ' .live-extra [aria-label="Mute"]')}) && !!document.querySelector(${quoted(SONG + ' .live-row [aria-label="Pause"]')})`));
  // None of them led anywhere: the page in front is the one that was.
  assert.equal(await inFront(), ids.front);
  assert.equal(await isOpen(SONG), true);
  await away();
});

test("a film's card has a picture as wide as a film, and the way to pop it out", async () => {
  ids.film = await aer.openTab(site.origin + "/three", true);
  const still = await inShell(`(c => (c.width = 160, c.height = 90, c.getContext("2d").fillRect(0, 0, 160, 90), c.toDataURL()))(document.createElement("canvas"))`);
  const film = { capturing: [], playing: false, controllable: true, video: true, live: false, rate: 1, title: "A film with a name that is too long for one line of a card", artist: "Someone", artwork: still, duration: 600, position: 120, can: ["play", "pause", "seek-to", "seek-backward", "seek-forward", "enter-picture-in-picture"] };
  const tell = media => inShell(`(aerBridge.emit("media:update", ${quoted({ id: ids.film, media })}), 0)`);
  await tell(film);
  await named("film", "A film with", "img.live-art");
  await rest(FILM, " .live-title");
  const seen = await inShell(`(card => ({ cover: (r => [Math.round(r.width), Math.round(r.height)])(card.querySelector(".live-cover").getBoundingClientRect()), name: (e => [e.scrollHeight > e.clientHeight, Math.round(e.clientHeight / parseFloat(getComputedStyle(e).lineHeight))])(card.querySelector(".live-name")), row: card.querySelector(".live-go").innerText.trim() }))(document.querySelector(${quoted(FILM)}))`);
  assert.deepEqual(seen.cover, [86, 54]);
  assert.deepEqual(seen.name, [true, 2], "a long name takes two lines, and no more");
  assert.equal(seen.row, "2:00 / 10:00");
  // The row goes ten seconds either way itself.
  assert.deepEqual(await labels(FILM, ".live-row"), ["Go to " + film.title, "Back 10 seconds", "Play", "Ahead 10 seconds"]);
  assert.deepEqual(await labels(FILM, ".live-extra"), ["Pop the video out", "Mute"]);
  await inShell("(__asked.length = 0)");
  await pressIn(FILM, "Pop the video out");
  assert.deepEqual(await inShell("__asked"), [[ids.film, "enter-picture-in-picture", null]]);
  await tell({ ...film, floating: true, can: [...film.can.slice(0, -1), "exit-picture-in-picture"] });
  await until("the way to put it back", async () => (await labels(FILM, ".live-extra")).join() === "Put the video back,Mute");
  await pressIn(FILM, "Put the video back");
  assert.deepEqual((await inShell("__asked")).at(-1), [ids.film, "exit-picture-in-picture", null]);
  // One with no picture has its name at the edge, and the row keeps its mark.
  await tell({ ...film, artwork: undefined });
  await until("the card without its picture", () => inShell(`(card => !card.querySelector(".live-cover") && card.querySelector(".live-row .live-art").getBoundingClientRect().width > 30 && Math.round(card.querySelector(".live-name").getBoundingClientRect().left - card.getBoundingClientRect().left) < 12)(document.querySelector(${quoted(FILM)}))`));
  await away();
  await tell(null);
  await until("its card to go", () => inShell(`!document.querySelector(${quoted(FILM)})`));
});

test("what an open card says is the way to the page, as its row is", async () => {
  await rest(SONG, " .live-title");
  const at = await aer.hover(SONG + " .live-name");
  await aer.shell.click(at.x, at.y);
  await until("the song's page to be in front", async () => (await inFront()) === ids.song);
  await until("its card to go", () => inShell(`document.querySelector(${quoted(SONG)}).classList.contains("gone")`));
  await move(700, 400);
  await aer.pressTab(ids.front);
  await until("its card to come back", () => inShell(`!document.querySelector(${quoted(SONG)}).classList.contains("gone")`));
  await away();
});

test("a flight's card opens into what its page says, and the line at its foot stays", async () => {
  await rest(PLANE, " .live-title");
  const seen = await inShell(`(card => ({
    lines: [...card.querySelectorAll(".live-facts .panel-line")].map(l => l.firstElementChild.innerText),
    ways: card.querySelectorAll(".panel-way").length,
    at: Number(getComputedStyle(card).getPropertyValue("--at")),
    line: (l => [getComputedStyle(l).opacity, l.getBoundingClientRect().width / card.clientWidth])(card.querySelector("span.live-line")),
    title: card.querySelector(".live-title").innerText,
  }))(document.querySelector(${quoted(PLANE)}))`);
  assert.deepEqual(seen.lines, ["Now", "Left", "Arrives"]);
  near(seen.at, 0.5, 0.05);
  assert.equal(seen.line[0], "1");
  near(seen.line[1], seen.at, 0.03);
  assert.equal(seen.ways, 0, "how far along it is, is shown twice");
  assert.equal(seen.title, "BA117 to New York");
  await away();
  // The parcel's page says no more than its card does already, so there is nothing to open that one for.
  await named("parcel", "Out for Delivery");
  await aer.hover("[data-parcel] .live-title");
  await sleep(900);
  assert.deepEqual(await inShell(`(card => [card.classList.contains("open"), !!card.querySelector(".live-fold"), card.innerText.replace(/\\s+/g, " ")])(document.querySelector("[data-parcel]"))`), [false, false, "T USPS Out for Delivery"]);
  await away();
});

test("a tab's panel shows how far along a journey is, and the sky beside each hour of the weather", async () => {
  const panel = async name => {
    await aer.hover(rowOf(name) + " .tab-name");
    await opens(rowOf(name));
    await sleep(500);
    return inShell(`(panel => ({ way: (w => w && [w.getAttribute("role"), Number(w.ariaValueNow), getComputedStyle(w).getPropertyValue("--at")])(panel.querySelector(".panel-way")), lines: [...panel.querySelectorAll(".panel-line")].map(l => [l.firstElementChild.innerText.trim(), l.dataset.sky ?? "", l.querySelectorAll("svg").length, l.firstElementChild.title]), drawn: panel.querySelectorAll("canvas").length }))(document.querySelector(${quoted(rowOf(name) + " .panel")}))`);
  };
  const flight = await panel("flight");
  assert.equal(flight.way[0], "progressbar");
  near(flight.way[1], 50, 5);
  near(Number(flight.way[2]), 0.5, 0.05);
  assert.deepEqual(flight.lines.map(([name, sky, marks]) => [name, sky, marks]), [["Now", "", 0], ["Left", "", 0], ["Arrives", "", 0]]);
  const parcel = await panel("parcel");
  assert.equal(parcel.way[1], 85);
  // The sun is up from seven to five. Now is before nine, and at ten at night a clear sky has the moon in it.
  const weather = await panel("weather");
  assert.equal(weather.way, null);
  assert.deepEqual(weather.lines.slice(0, 4), [["Now", "clear", 1, "Now, clear"], ["10 am", "clouds", 1, "10 am, cloudy"], ["4 pm", "clear", 1, "4 pm, clear"], ["10 pm", "moon", 1, "10 pm, clear"]]);
  assert.ok(weather.lines.length > 4 && weather.lines.slice(4).every(([, sky, marks]) => !sky && !marks), "something that is no hour has a sky");
  assert.equal(flight.drawn + parcel.drawn + weather.drawn, 0);
  await away();
});

test("what comes to lie under a hand at rest does not open, and one thing is open at a time", async () => {
  // Rows with nothing to say, for the hand to be over once the others have slid.
  const plain = [];
  for (const n of [1, 2, 3]) plain.push(await aer.openTab(site.origin + "/two?" + n, true));
  const bare = async () => {
    const at = await inShell(`(side => { const r = side.getBoundingClientRect(), x = r.x + r.width / 2; for (let y = r.bottom - 6; y > r.y; y -= 5) { const el = document.elementFromPoint(x, y); if (side.contains(el) && !el.closest("[data-rest]")) return { x, y }; } })(document.querySelector(".sidebar"))`);
    await move(at.x, at.y);
  };
  await aer.hover(rowOf("flight") + " .tab-name");
  await opens(rowOf("flight"));
  await sleep(600);
  // The flight folds away, and the list slides up under the hand by as much.
  const at = await aer.hover(rowOf("parcel") + " .tab-name");
  await opens(rowOf("parcel"));
  assert.equal(await isOpen(rowOf("flight")), false);
  await sleep(900);
  const under = await inShell(`document.elementFromPoint(${at.x}, ${at.y})?.closest("[data-rest]")?.dataset.rest ?? ""`);
  assert.ok([ids.weather, ...plain].includes(under), "no other row slid under the hand");
  assert.equal(await isOpen(rowOf("parcel")), true, "it closed, though the hand went nowhere");
  // Trembling is not going anywhere.
  for (const d of [2, 5, 3, 0]) await move(at.x + d, at.y + d).then(() => sleep(60));
  await sleep(900);
  assert.equal(await isOpen(rowOf("parcel")), true, "it closed as the hand trembled over another");
  // Nor does it close as the hand goes off over bare paper, for it is the card that went away from the hand.
  await bare();
  await sleep(900);
  assert.equal(await isOpen(rowOf("parcel")), true, "it closed before the hand had found it again");
  await aer.hover(rowOf("parcel") + " .tab-name");
  await sleep(100);
  await bare();
  await until("it to close", async () => !(await isOpen(rowOf("parcel"))));
  // One that opened above the last has not gone anywhere, and closes as soon as the hand goes off it.
  await aer.hover(rowOf("weather") + " .tab-name");
  await opens(rowOf("weather"));
  await sleep(600);
  const on = await aer.hover(rowOf("parcel") + " .tab-name");
  await opens(rowOf("parcel"));
  await sleep(600);
  await move(on.x + 2, on.y);
  await bare();
  await until("it to close again", async () => !(await isOpen(rowOf("parcel"))));
  // Going to another is going somewhere.
  await aer.hover(rowOf("parcel") + " .tab-name");
  await opens(rowOf("parcel"));
  await aer.hover(rowOf("weather") + " .tab-name");
  await opens(rowOf("weather"));
  assert.equal(await isOpen(rowOf("parcel")), false);
  await aer.hover(SONG + " .live-title");
  await opens(SONG);
  assert.equal(await inShell(`document.querySelectorAll(".tab.open, .live-card.open").length`), 1);
  await away();
});


test("what is held in a card holds it open", async () => {
  await aer.hover(SONG + " .live-title");
  await opens(SONG);
  await sleep(500);
  const at = await aer.hover(SONG + ` input[type="range"]`);
  await aer.shell.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", buttons: 1, clickCount: 1 });
  await move(700, at.y - 40, true);
  await sleep(900);
  assert.equal(await isOpen(SONG), true, "it closed while its scrubber was held");
  await aer.shell.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 700, y: at.y - 40, button: "left", buttons: 0, clickCount: 1 });
  await until("it to fold away once let go", async () => !(await isOpen(SONG)));
  await away();
});


test("along the top nothing unfolds", async () => {
  await setting("Tabs", "Across the top");
  await aer.hover(rowOf("flight") + " .tab-name");
  await sleep(900);
  await aer.hover(".live-card:not(.gone) .live-go");
  await sleep(700);
  assert.equal(await inShell(`document.querySelectorAll(".tab.open, .live-card.open").length`), 0);
  await setting("Tabs", "In a sidebar");
  await away();
});

test("a panel grows as it first opens, and goes from one favourite's height to the next one's", async () => {
  // How tall it is, frame by frame.
  const heights = async (selector, over) => {
    await inShell(`(() => {
      const seen = (window.__tall = []);
      const look = () => __tall === seen && (seen.push(Math.round(document.querySelector(${quoted(selector)})?.getBoundingClientRect().height ?? 0)), requestAnimationFrame(look));
      look();
    })()`);
    await aer.hover(over);
    await opens(selector.replace(" .panel", ""));
    await sleep(900);
    return inShell(`(seen => (__tall = null, seen))(__tall)`);
  };
  const favourite = async (selector, word) => {
    const at = await aer.hover(selector);
    await aer.shell.click(at.x, at.y, "right");
    await until("the menu", () => inShell(`!!document.querySelector(".menu-layer button")`));
    await inShell(`[...document.querySelectorAll(".menu-layer button")].find(b => b.innerText === ${quoted(word)}).click()`);
    await until("the menu to go", () => inShell(`!document.querySelector(".menu-layer")`));
    await away();
  };
  const row = await heights(rowOf("flight") + " .panel", rowOf("flight") + " .tab-name");
  assert.ok(row.at(-1) > 60 && row.some(tall => tall > 0 && tall < row.at(-1) * 0.6), "it was there at once: " + row.join(" "));
  await away();
  // A parcel's page says less than the weather's.
  for (const name of ["parcel", "weather"]) await favourite(rowOf(name) + " .tab-name", "Add to favourites");
  const fav = name => `.fav[data-id="${ids[name]}"]`;
  const first = await heights(".fav-panel .panel", fav("parcel"));
  assert.ok(first.some(tall => tall > 0 && tall < first.at(-1) * 0.6), "it was there at once: " + first.join(" "));
  const next = await heights(".fav-panel .panel", fav("weather"));
  assert.ok(next[0] === first.at(-1) && next.at(-1) !== next[0], "they are as tall as each other: " + next.join(" "));
  assert.ok(Math.min(...next) >= Math.min(next[0], next.at(-1)) - 1 && Math.max(...next) <= Math.max(next[0], next.at(-1)) + 1, "it hopped: " + next.join(" "));
  await away();
  for (const name of ["parcel", "weather"]) await favourite(fav(name), "Remove from favourites");
});

test("nothing went wrong in the shell", async () => {
  assert.deepEqual(await inShell("__wrong"), []);
  assert.ok(aer.alive(), "the browser exited: " + (aer.fatal() ?? "no reason in its log"));
});
