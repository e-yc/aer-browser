// The parts of the sites' cards that need no browser: finding a code in a
// letter, reading a price or a calendar, cutting a report to size, and which
// cards stand at the foot of the sidebar. Run with `npm run test:sites`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const load = async (path, again = "") => {
  const { outputFiles } = await build({ entryPoints: [path], bundle: true, write: false, format: "esm", platform: "node", jsx: "automatic", jsxImportSource: "preact", logLevel: "error" });
  return import("data:text/javascript;base64," + Buffer.from(outputFiles[0].text + "\n//" + again).toString("base64"));
};
const [mail, kit, github, calendars, shops, journeys, figures, news, index, ics, host, cards] = await Promise.all(["src/sites/mail.ts", "src/sites/kit.ts", "src/sites/github.ts", "src/sites/calendar.ts", "src/sites/shops.ts", "src/sites/journeys.ts", "src/sites/figures.ts", "src/sites/news.ts", "src/sites/index.ts", "src/host/calendar.ts", "src/host/sites.ts", "src/shell/cards.tsx"].map(path => load(path)));

const MINUTE = 60_000;

test("a code is found in the letters that carry one, and in no others", () => {
  const code = (subject, text = "") => mail.codeIn({ subject, text });
  assert.equal(code("Your GitHub launch code", "Here's your GitHub launch code: 48291357"), "48291357");
  assert.equal(code("[GitHub] Please verify your device", "Verification code: 482913. If you did not attempt to sign in"), "482913");
  assert.equal(code("482 913 is your Amazon OTP"), "482913");
  assert.equal(code("Your Steam Guard code", "Your code is 4XK-9TQ"), "4XK-9TQ");
  assert.equal(code("Your login code is 4821"), "4821");
  assert.equal(code("G-482913 is your Google verification code"), "482913");
  // Written in two halves to be read, and entered as one number.
  assert.equal(code("Your code is 482-913"), "482913");
  // Numbers that are something else.
  assert.equal(code("Use this code for one-day delivery"), null);
  assert.equal(code("Your order 48291357 has shipped", "Track it any time"), null);
  assert.equal(code("Security update for 2026", "Our security policy changes in 2026"), null);
  assert.equal(code("Lunch?", "I am at 482913 Main Street"), null);
  assert.equal(code("Verify your invoice", "Total $482913.00"), null);
});

test("a code is offered for ten minutes, the newest first", () => {
  const now = Date.now();
  const letter = (minutes, code) => ({ id: code, from: "", subject: "Your code is " + code, text: "", at: now - minutes * MINUTE });
  assert.equal(mail.recentCode([letter(1, "111222"), letter(5, "333444")], now).code, "111222");
  assert.equal(mail.recentCode([letter(11, "333444")], now), null);
});

test("prices are read however they are written", () => {
  for (const [text, value] of [["$1,299.00", 1299], ["1.299,00 €", 1299], ["1 299,50 kr", 1299.5], ["£39", 39], ["$1,299", 1299], ["0.99", 0.99], ["CHF 1'299.90", 1299.9], ["¥12800", 12800], ["€0.0459", 0.0459], ["free", 0]]) assert.equal(kit.amount(text), value, text);
  // And what a shop writes for programs, by their rules, or for people all the same.
  for (const [value, currency, meant] of [["49.990", "USD", 49.99], ["1299.00", "EUR", 1299], ["12.500", "KWD", 12.5], [39, "USD", 39], ["1,299.00", "USD", 1299], ["49.990", "CLP", 49990], [undefined, "USD", 0]]) assert.equal(kit.figure(value, currency), meant, value + " " + currency);
});

test("what a page's data says is said as a person would", () => {
  for (const [length, minutes] of [["PT1H15M", 75], ["P0Y0M0DT1H5M0.000S", 65], ["PT40M", 40], ["P1DT2H", 1560], ["PT1.5H", 90], ["PT5400S", 90], ["PT0S", 0], ["an hour", 0], [undefined, 0]]) assert.equal(kit.minutesIn(length), minutes, String(length));
  for (const [minutes, text] of [[0, "0 min"], [45, "45 min"], [60, "1 h"], [75, "1 h 15 min"], [600, "10 h"]]) assert.equal(kit.lasting(minutes), text);
  for (const [data, text] of [["Fish &amp; chips", "Fish & chips"], ["one<br />two", "one two"], ["5 < 6 & 7 > 2", "5 < 6 & 7 > 2"], ["6 &#8211; 8 &#x2019;til done", "6 – 8 ’til done"], ["a &nothing; b", "a &nothing; b"], [6, "6"], [undefined, ""]]) assert.equal(kit.plain(data), text);
  // What tells whether a page has changed: its price, its own words for it, or its first line.
  assert.equal(kit.gist({ site: "a", price: { of: "a", value: 1, text: "$1" }, follow: "b", lines: [["c", "d"]] }), "$1");
  assert.equal(kit.gist({ site: "a", follow: "b", lines: [["c", "d"]] }), "b");
  assert.equal(kit.gist({ site: "a", follow: true, lines: [["c", "d"]], tag: "e" }), "d");
});

test("a flight is told by the clocks of each place, and only what matters about it is news", () => {
  const at = time => Date.parse(`2026-12-22T${time}:00Z`) / 1000;
  const flight = more => ({
    iataIdent: "BA117",
    cancelled: false,
    diverted: false,
    origin: { iata: "LHR", friendlyLocation: "London, United Kingdom", gate: "C61", TZ: ":Europe/London" },
    destination: { iata: "JFK", friendlyLocation: "New York, NY", gate: null, terminal: "8", TZ: ":America/New_York" },
    gateDepartureTimes: { scheduled: at("13:20"), estimated: at("13:20"), actual: null },
    takeoffTimes: { scheduled: at("13:35"), estimated: at("13:35"), actual: null },
    landingTimes: { scheduled: at("21:05"), estimated: at("21:05"), actual: null },
    gateArrivalTimes: { scheduled: at("21:20"), estimated: at("21:20"), actual: null },
    ...more,
  });
  const told = (more, now = "12:00") => journeys.flightReport(flight(more), at(now) * 1000);
  const leaving = told({});
  assert.deepEqual([leaving.lines[0], leaving.follow, leaving.live.title, leaving.live.sub, leaving.live.until], [["Now", "On time"], "On time, gate C61", "BA117 to New York", "Gate C61,", at("13:20") * 1000]);
  // It leaves at 13:20 in London and arrives at 16:20 in New York, wherever this is run.
  assert.match(leaving.lines[1].join(), /^Leaves,.*(1|13)[:.]20.*, gate C61$/);
  assert.match(leaving.lines[2].join(), /^Arrives,.*(4|16)[:.]20.*, terminal 8$/);
  assert.equal(told({}, "09:00").live, undefined, "it leaves only this afternoon");
  // A few minutes are told, and are not news.
  const [bit, much] = [5, 40].map(late => told({ gateDepartureTimes: { scheduled: at("13:20"), estimated: at("13:20") + late * 60, actual: null } }));
  assert.deepEqual([bit.lines[0][1], bit.follow], ["5 min late", "On time, gate C61"]);
  assert.deepEqual([much.lines[0][1], much.follow], ["40 min late", "About 45 min late, gate C61"]);
  assert.equal(told({ gateDepartureTimes: { scheduled: at("13:20"), estimated: at("13:29"), actual: null } }).follow, "On time, gate C61", "nor are nine");
  const up = { gateDepartureTimes: { scheduled: at("13:20"), actual: at("13:22") }, takeoffTimes: { scheduled: at("13:35"), actual: at("13:40") }, gateArrivalTimes: { scheduled: at("21:20"), estimated: at("21:00"), actual: null } };
  const flying = told(up, "17:20");
  assert.deepEqual([flying.lines[0][1], flying.follow, flying.live.sub, flying.live.at, flying.state], ["In the air, 20 min early", "In the air", "In the air,", 0.5, undefined]);
  assert.match(flying.tag, /(4|16)[:.]00/);
  assert.equal(told(up, "21:10").live.sub, "Landing", "it is later than it was to arrive");
  const down = told({ ...up, landingTimes: { scheduled: at("21:05"), actual: at("20:50") }, destination: { iata: "JFK", gate: "B12", TZ: ":America/New_York" } }, "20:55");
  assert.deepEqual([down.tag, down.state, down.follow, down.live, down.lines[0][1]], ["landed", "wants", false, undefined, "Landed"]);
  const off = told({ cancelled: true });
  assert.deepEqual([off.tag, off.state, off.live, off.lines.length], ["cancelled", "wants", undefined, 2]);
  // Its model stands at the gate until it is up, falls short of the end until it is down, and is not there for one that goes elsewhere.
  assert.deepEqual([leaving, told({}, "13:30"), flying, told(up, "21:10"), down, off, told({ ...up, diverted: true }, "17:20")].map(r => r.model?.at), [0, 0, 0.5, 0.97, 1, undefined, undefined]);
  // With the page's data goes everything around it, and a page without any says nothing.
  assert.equal(journeys.flightIn(`<p>}</p><script>var trackpollBootstrap = ${JSON.stringify({ flights: { "BAW117-1": flight({}) } })};</script><script>var other = {};</script>`).iataIdent, "BA117");
  assert.equal(journeys.flightIn("<p>No such flight</p>"), null);
});

test("a parcel is as far along as its carrier's words put it", () => {
  for (const [text, at] of [["Delivered", 1], ["Delivered, front door", 1], ["Out for delivery", 0.85], ["Arriving today by 9 PM", 0.85], ["Label created, not yet in system", 0.08], ["Preparing your order", 0.08], ["In transit to next facility", 0.45], ["Departed Köln", 0.45], ["Zugestellt", undefined]]) assert.equal(journeys.stageOf(text), at, text);
});

test("the sky is known by the name of its picture, an hour by how it is written, and the moon by the hour", () => {
  for (const [name, sky] of [["Sunny", "clear"], ["Clear Night", "clear"], ["Mostly Clear Day", "some"], ["Partly Cloudy Night", "some"], ["Mostly Cloudy", "clouds"], ["Cloudy", "clouds"], ["Fog", "clouds"], ["Light Rain", "rain"], ["Scattered Thunderstorms", "rain"], ["Rain and Snow", "snow"], ["Snow Showers", "snow"], ["Icy", "snow"], ["Not Available", undefined], ["", undefined]]) assert.equal(figures.skyOf(name), sky, name);
  for (const [text, hour] of [["4 pm", 16], ["12 am", 0], ["12 pm", 12], ["7:21 am", 7.35], ["4:54 pm", 16.9], ["16:00", 16], ["9", 9]]) assert.equal(figures.hourOf(text), hour, text);
  for (const [hour, sky, mark] of [[7, "clear", "clear"], [12, "some", "some"], [16.9, "clear", "clear"], [17, "clear", "moon"], [3.5, "some", "clouds"], [6.9, "clear", "moon"], [23, "rain", "rain"], [2, "clouds", "clouds"], [12, "snow", "snow"]]) assert.equal(cards.skyAt(hour, sky, [7, 17]), mark, hour + " " + sky);
});

test("two addresses are one page when they name the same thing", () => {
  const same = (a, b) => cards.samePage("https://" + a, "https://" + b);
  assert.ok(same("example.com/a/?utm_source=mail&id=1", "www.example.com/a?id=1&fbclid=x"));
  assert.ok(same("meet.google.com/abc-defg-hij", "meet.google.com/abc-defg-hij?authuser=1&hs=122"));
  assert.ok(same("example.com/a#part-two", "example.com/a"));
  for (const [a, b] of [["tools.usps.com/go/TrackConfirmAction?tLabels=A", "tools.usps.com/go/TrackConfirmAction?tLabels=B"], ["www.youtube.com/watch?v=one", "www.youtube.com/watch?v=two"], ["t.17track.net/en#nums=A", "t.17track.net/en#nums=B"], ["example.com/a", "example.com/b"], ["example.com:8080/", "example.com/"]]) assert.ok(!same(a, b), a);
});

// The page a reader finds itself in, as far as these need one.
const visit = (t, address, answer, scripts = []) => {
  const { hash, host, hostname, href, pathname, search } = new URL(address);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.mock.property(globalThis, "location", { hash, host, hostname, href, pathname, search });
  t.mock.property(globalThis, "document", { querySelectorAll: () => scripts.map(textContent => ({ textContent })) });
  const asked = [];
  t.mock.method(globalThis, "fetch", async path => (asked.push(path), { status: 200, url: path, text: async () => answer(path) }));
  return asked;
};

test("what a service or a flight last said holds until it says something else", async t => {
  globalThis.location ??= globalThis.document ??= undefined;
  let answer = path => JSON.stringify(path.endsWith("status.json") ? { page: { name: "Example Status" }, status: { indicator: "major", description: "Partial System Outage" } } : { components: [{ name: "API", status: "major_outage" }] });
  const said = async () => (await news.status.read())?.lines;
  visit(t, "https://status.service.example/", path => answer(path));
  const down = [["Now", "Partial System Outage"], ["API", "major outage"]];
  assert.deepEqual(await said(), down);
  // While it is down its own page may well stumble. That is not the end of it.
  const before = answer;
  for (const stumble of [() => "<html>503 Service Unavailable</html>", () => "{}", () => "{ broken", () => { throw new Error("no answer"); }]) {
    answer = stumble;
    t.mock.timers.tick(200_000);
    assert.deepEqual(await said(), down, String(stumble));
  }
  answer = before;
  t.mock.timers.tick(200_000);
  assert.deepEqual(await said(), down);

  // A flight is asked for again once its page has grown old, and an answer without one is no answer.
  const leaving = gate => `<script>var trackpollBootstrap = ${JSON.stringify({ flights: { a: { iataIdent: "BA117", origin: { iata: "LHR", gate }, destination: { iata: "JFK" }, gateDepartureTimes: { scheduled: Date.now() / 1000 + 9000 }, takeoffTimes: {}, landingTimes: {}, gateArrivalTimes: { scheduled: Date.now() / 1000 + 36000 } } } })};</script>`;
  t.mock.restoreAll();
  t.mock.timers.reset();
  t.mock.method(performance, "now", () => 400_000);
  visit(t, "https://www.flightaware.com/live/flight/BAW117", () => answer(), [leaving("A1").replace(/<\/?script>/g, "")]);
  answer = () => leaving("B2");
  assert.equal((await journeys.flight.read()).follow, "On time, gate B2");
  answer = () => "Too many requests";
  t.mock.timers.tick(400_000);
  // The first reading asks, and the next has what came of that.
  for (const reading of ["first", "next"]) {
    assert.equal((await journeys.flight.read()).follow, "On time, gate B2", reading);
    await new Promise(setImmediate);
  }
});

test("a site that is only called like a status page is asked once whether it is one", async t => {
  const fresh = await load("src/sites/news.ts", "once more");
  const asked = visit(t, "https://status.quo.example/", () => "<html>A band</html>");
  assert.equal(await fresh.status.read(), null);
  t.mock.timers.tick(200_000);
  assert.equal(await fresh.status.read(), null);
  assert.deepEqual(asked, ["/api/v2/status.json"]);
});

test("goods go by the same name however the person came to them, and no two by one", () => {
  const { place } = shops;
  assert.equal(place("https://www.amazon.com/A-Clock/dp/B000000001/ref=sr_1_3?keywords=clock&qid=1"), place("https://www.amazon.com/dp/B000000001?th=1"));
  assert.equal(place("https://www.etsy.com/listing/12/lamp?ga_order=most&sts=1"), place("https://www.etsy.com/listing/12/lamp"));
  // Its number is what counts, whatever the seller calls it now. Where the address says which size, that is another thing to buy.
  for (const [one, same] of [["www.etsy.com/listing/12/lamp", "www.etsy.com/uk/listing/12/a-better-lamp?click_key=3"], ["www.ebay.com/itm/12345", "www.ebay.com/itm/Old-Lamp-1970/12345?hash=item9"], ["www.walmart.com/ip/Lamp/12345", "www.walmart.com/ip/12345"], ["store.steampowered.com/app/730/Counter", "store.steampowered.com/app/730"], ["www.aliexpress.com/item/100500.html", "www.aliexpress.com/item/100500.html?spm=a2g0o"]]) assert.equal(place("https://" + one), place("https://" + same), one);
  for (const [one, other] of [["www.ebay.com/itm/12345?var=1", "www.ebay.com/itm/12345?var=2"], ["www.ebay.com/itm/12345?var=1", "www.ebay.com/itm/12345"], ["www.etsy.com/listing/12/lamp?variation0=7", "www.etsy.com/listing/12/lamp"], ["www.target.com/p/lamp/-/A-12?preselect=34", "www.target.com/p/lamp/-/A-12"], ["www.etsy.com/listing/12/lamp", "www.etsy.com/listing/13/lamp"], ["www.zillow.com/homedetails/1-Main-St/12_zpid/", "www.zillow.com/homedetails/1-Main-St/13_zpid/"]]) assert.notEqual(place("https://" + one), place("https://" + other), one);
  // Where the page's own address leaves something out, it is noise. A variant is not.
  assert.equal(place("https://shop.example/lamp?pos=3&_sid=9", "https://shop.example/lamp"), place("https://shop.example/lamp", "https://shop.example/lamp"));
  assert.notEqual(place("https://shop.example/lamp?variant=1", "https://shop.example/lamp"), place("https://shop.example/lamp?variant=2", "https://shop.example/lamp"));
  // Some shops name all their goods after the question mark, whatever address they call their own.
  const one = "https://old.example/index.php?route=product/product&product_id=1", two = one.replace(/1$/, "2");
  for (const canonical of [undefined, one, "https://old.example/", "/lamp"]) assert.notEqual(place(one, canonical), place(two, canonical), String(canonical));
});

test("a card's code cannot get out of the frame that keeps it to its site", () => {
  const flaw = code => host.flawIn("jobs.example", code);
  for (const good of ["{ read() { return null; } }", "{ read() { return { site: `a ${1}` }; }, acts: { go: () => [1, 2] } } // done", "({ read: () => null })"]) assert.equal(flaw(good), "", good);
  for (const bad of ["{ read() { return null } }) }; })() || evil() || (() => { return { ...({}", "{}), ...evil(), ...({}", "{} ], [ {}", "{ read() { return null }", "", "{} /* ", "{ read() { return 010; } }", "{}\n) }; })(); evil(); (() => { return { ...({}"]) assert.match(flaw(bad), /not one JavaScript object/, bad);
});

test("the checks of a pull request come down to one word", () => {
  const checks = (...states) => github.checksOf({ groups: [{ checks: states.map(state => ({ state, displayName: "a" })) }] });
  assert.equal(checks("SUCCESS", "SUCCESS", "SKIPPED"), "passed");
  assert.equal(checks("SUCCESS", "IN_PROGRESS"), "running");
  assert.equal(checks("IN_PROGRESS", "FAILURE"), "failed");
  assert.equal(checks(), undefined);
  // A state that is not a check's is not counted.
  assert.equal(github.checksOf({ pullRequest: { state: "OPEN" } }), undefined);
});

test("an event is read from what a calendar says of it aloud", () => {
  const event = calendars.eventOf("10:30am to 11am, Weekly sync, Ann Lee, Accepted, Location: Room 2, December 22, 2026", "e1");
  assert.equal(event.title, "Weekly sync");
  assert.equal(event.where, "Room 2");
  assert.equal(event.start, new Date(2026, 11, 22, 10, 30).getTime());
  assert.equal(event.end, new Date(2026, 11, 22, 11, 0).getTime());
  assert.equal(calendars.eventOf("9 to 10:30am, Standup, December 22, 2026", "e2").start, new Date(2026, 11, 22, 9, 0).getTime());
  assert.equal(calendars.eventOf("11pm to 1am, Release, December 22, 2026", "e3").end, new Date(2026, 11, 23, 1, 0).getTime());
  assert.equal(calendars.eventOf("10:30am to 11am, Weekly sync, Declined, December 22, 2026", "e4"), null);
  assert.equal(calendars.eventOf("All day, Holiday, December 25, 2026", "e5"), null);
  // Days are not hours, and nor is a part of a name.
  for (const days of ["All day, Trip, Ann Lee, Accepted, No location, December 22 – 24, 2026", "All day, Trip, December 26 – 30, 2026", "Trip, all day event, December 22, 2026 to December 24, 2026", "Trip, December 22 – 24, 2026"]) assert.equal(calendars.eventOf(days, "e6"), null, days);
  const sprint = calendars.eventOf("Sprint 22 – 24, 10:00 AM to 11:00 AM, Tuesday, December 22, 2026", "e7");
  assert.equal(sprint.title, "Sprint 22 – 24");
  assert.equal(sprint.start, new Date(2026, 11, 22, 10, 0).getTime());
  assert.equal(calendars.eventOf("Handball 30:28 to 31:29, 10:00 AM to 11:00 AM, December 22, 2026", "e9").start, new Date(2026, 11, 22, 10, 0).getTime());
  assert.equal(calendars.eventOf("14:00 to 15:30, Standup, 22 December 2026", "e8").end, new Date(2026, 11, 22, 15, 30).getTime());
});

const calendar = (...events) => ["BEGIN:VCALENDAR", ...events.flatMap(e => ["BEGIN:VEVENT", ...e, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const between = (text, from, to) => ics.eventsOf(text, Date.parse(from), Date.parse(to)).map(m => new Date(m.start).toISOString().slice(0, 16) + " " + m.title);

test("a calendar file gives its meetings, repeated, moved and called off", () => {
  const weekly = ["UID:a", "SUMMARY:Sync\\, weekly", "DTSTART:20261201T170000Z", "DTEND:20261201T173000Z", "RRULE:FREQ=WEEKLY;BYDAY=TU", "EXDATE:20261215T170000Z", "DESCRIPTION:Join at https://meet.google.com/abc-defg-hij"];
  const moved = ["UID:a", "SUMMARY:Sync\\, weekly", "RECURRENCE-ID:20261222T170000Z", "DTSTART:20261222T190000Z", "DTEND:20261222T193000Z"];
  assert.deepEqual(between(calendar(weekly, moved), "2026-12-06T00:00Z", "2026-12-30T00:00Z"), ["2026-12-08T17:00 Sync, weekly", "2026-12-22T19:00 Sync, weekly", "2026-12-29T17:00 Sync, weekly"]);
  assert.equal(ics.eventsOf(calendar(weekly), Date.parse("2026-12-08T00:00Z"), Date.parse("2026-12-09T00:00Z"))[0].join, "https://meet.google.com/abc-defg-hij");
  assert.deepEqual(between(calendar([...weekly, "STATUS:CANCELLED"]), "2026-12-06T00:00Z", "2026-12-30T00:00Z"), []);
});

test("a calendar's own time zone holds, on both sides of a change of the clocks", () => {
  const zone = ["BEGIN:VTIMEZONE", "TZID:Made/Up", "BEGIN:STANDARD", "DTSTART:20251102T020000", "TZOFFSETFROM:-0700", "TZOFFSETTO:-0800", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD", "BEGIN:DAYLIGHT", "DTSTART:20260308T020000", "TZOFFSETFROM:-0800", "TZOFFSETTO:-0700", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT", "END:VTIMEZONE"];
  const text = calendar(["UID:b", "SUMMARY:Lunch", "DTSTART;TZID=Made/Up:20261026T120000", "DTEND;TZID=Made/Up:20261026T130000", "RRULE:FREQ=WEEKLY"]).replace("BEGIN:VEVENT", zone.join("\r\n") + "\r\nBEGIN:VEVENT");
  assert.deepEqual(between(text, "2026-10-25T00:00Z", "2026-11-04T00:00Z"), ["2026-10-26T19:00 Lunch", "2026-11-02T20:00 Lunch"]);
});

test("pages of money, health and signing in are never read", () => {
  for (const url of ["https://www.chase.com/personal", "https://accounts.google.com/signin", "https://login.microsoftonline.com/", "https://mychart.example.org/", "https://secure.somebank.com/", "https://www.paypal.com/activity", "https://my.1password.com/"]) assert.ok(index.PRIVATE(new URL(url)), url);
  for (const url of ["https://github.com/", "https://www.amazon.com/dp/B000000000", "https://chatgpt.com/", "https://en.wikipedia.org/wiki/River_bank", "https://news.ycombinator.com/"]) assert.ok(!index.PRIVATE(new URL(url)), url);
});

test("what a page says is cut to size, and only addresses of the web are passed on", () => {
  const report = host.tidy({ site: "x".repeat(200), tag: "far too long a tag for a row", said: "y".repeat(5000), picture: "file:///etc/passwd", lines: Array(40).fill(["a", "b"]), items: [{ id: 1, title: "one", url: "javascript:alert(1)" }, { id: 2, title: "two", url: "https://example.com/" }], state: "odd", extra: "no", live: { title: "t", at: 7 } });
  assert.equal(report.site.length, 40);
  assert.equal(report.tag.length, 14);
  assert.equal(report.said.length, 600);
  assert.equal(report.lines.length, 8);
  assert.equal(report.picture, undefined);
  assert.equal(report.state, undefined);
  assert.equal(report.extra, undefined);
  assert.equal(report.live.at, undefined);
  assert.deepEqual(report.items.map(i => i.url), [undefined, "https://example.com/"]);
  assert.equal(host.tidy({ follow: "z".repeat(300) }).follow.length, 120);
  for (const [given, kept] of [[true, true], [false, false], ["", undefined], [undefined, undefined], [null, undefined], [1, true]]) assert.equal(host.tidy({ follow: given }).follow, kept, String(given));
  assert.equal(host.tidy("text"), null);
});

test("a model is passed on only if it can be drawn from what it says", () => {
  const model = raw => host.tidy({ site: "a", model: raw }).model;
  assert.deepEqual(model({ on: "parcel", at: 0.5, more: "no" }), { on: "parcel", at: 0.5 });
  for (const at of [-0.1, 1.1, NaN, "0.5", null, undefined]) assert.equal(model({ on: "flight", at }), undefined, String(at));
  const sky = { on: "weather", hours: [[9.5, "some"], [12, "rain"]], sun: [7.3, 16.9] };
  assert.deepEqual(model(sky), sky);
  assert.equal(model({ ...sky, hours: Array(20).fill([9, "clear"]) }).hours.length, 8);
  for (const wrong of [{ hours: [] }, { hours: "noon" }, { hours: [null] }, { hours: [[25, "some"]] }, { hours: [[9.5, "some"], [12, "frogs"]] }, { sun: [16.9, 7.3] }, { sun: [7.3] }, { sun: 7.3 }, { on: "boat" }]) assert.equal(model({ ...sky, ...wrong }), undefined, JSON.stringify(wrong));
  assert.equal(model("flight"), undefined);
});

// What stands at the foot of the sidebar.
const now = Date.now();
const tab = (id, url = "https://" + id + ".example/") => ({ id, url, title: id });
const foot = ({ tabs = [], reports = {}, media = {}, lists = {}, meetings = [], quiet = () => false, hidden = [] }) =>
  cards.entriesOf({ tabs, quiet, hidden: new Set(hidden), now, sites: { kept: { reports: new Map(Object.entries(reports)), media: new Map(Object.entries(media)), before: new Map(), calls: new Map(), lists }, meetings: () => meetings } }).map(e => e.key);
const playing = { capturing: [], playing: true, controllable: true, at: now };
const paused = ms => ({ capturing: [], playing: false, controllable: true, at: now, paused: now - ms });

test("the foot of the sidebar holds calls first, then what will not wait, then what plays", () => {
  const all = {
    tabs: ["song", "call", "auction", "old", "older"].map(id => tab(id)),
    media: { song: playing, call: { capturing: ["microphone"], playing: true, controllable: false, at: now }, old: paused(5 * MINUTE), older: paused(9 * MINUTE) },
    reports: { auction: { site: "eBay", live: { title: "Radio", until: now + MINUTE } } },
    lists: { watching: { things: [{ of: "shop.example/a", url: "https://shop.example/a", title: "Clock", news: "Now $39, was $49" }, { of: "shop.example/b", url: "https://shop.example/b", title: "Lamp" }] }, cards: { sites: [], offers: [{ id: "o1", site: "a.example", code: "{}" }] } },
    meetings: [{ id: "m", title: "Review", start: now + 10 * MINUTE, end: now + 40 * MINUTE }, { id: "late", title: "Tomorrow", start: now + 900 * MINUTE, end: now + 930 * MINUTE }],
  };
  assert.deepEqual(foot(all), ["call:call", "meeting:m", "offer:o1", "thing:auction", "news:https://shop.example/aNow $39, was $49", "media:song", "media:old"]);
  assert.ok(!foot({ ...all, quiet: url => url.includes("song") }).includes("media:song"));
  assert.ok(!foot({ ...all, hidden: ["media:song"] }).includes("media:song"));
});

test("a meeting the person is already in is not announced, and a song long paused is put away", () => {
  const meeting = { id: "m", title: "Review", start: now - MINUTE, end: now + 30 * MINUTE, join: "https://meet.google.com/abc-defg-hij" };
  assert.deepEqual(foot({ meetings: [meeting], tabs: [tab("call", meeting.join + "?authuser=0")], media: { call: { capturing: ["camera"], at: now } } }), ["call:call"]);
  assert.deepEqual(foot({ tabs: [tab("old")], media: { old: paused(31 * MINUTE) } }), []);
});

test("a code in the post of any account is offered once, whoever tells of it", () => {
  const code = title => ({ site: "Gmail", live: { title, acts: [{ id: "code:" + title, name: "Fill in" }] } });
  const lists = { mail: { accounts: { 0: code("111222"), 1: code("333444") } } };
  assert.deepEqual(foot({ lists }), ["code:111222", "code:333444"]);
  assert.deepEqual(foot({ lists, tabs: [tab("post")], reports: { post: code("333444") } }), ["code:333444", "code:111222"]);
});

test("only news of a pull request is pointed out", () => {
  const pull = more => ({ id: "a#1", repo: "a/a", number: 1, title: "", url: "", author: "", draft: false, updated: 0, mine: true, ...more });
  assert.equal(cards.isNews(pull({ checks: "running" }), undefined), false);
  assert.equal(cards.isNews(pull({ checks: "failed" }), cards.standOf(pull({ checks: "running" }))), true);
  assert.equal(cards.isNews(pull({ checks: "failed" }), cards.standOf(pull({ checks: "failed" }))), false);
  assert.equal(cards.isNews(pull({ checks: "passed" }), cards.standOf(pull({ checks: "running" }))), true);
  assert.equal(cards.isNews(pull({ checks: "passed" }), undefined), false);
  // One that waits for this person's review is news until it has been seen.
  assert.equal(cards.isNews(pull({ mine: false }), undefined), true);
  assert.equal(cards.isNews(pull({ mine: false }), cards.standOf(pull({ mine: false }))), false);
});

// ---- the page a new tab opens on

const [newtab, backdrop] = await Promise.all(["src/shell/newtab.tsx", "src/shell/backdrop.ts"].map(path => load(path)));

test("a site is called by its name alone, and the sites gone to most are counted by their pages", () => {
  assert.equal(newtab.siteName("https://github.com/e-yc/aer-browser"), "github");
  assert.equal(newtab.siteName("https://www.bbc.co.uk/news"), "bbc");
  assert.equal(newtab.siteName("https://mail.google.com/mail/u/0/"), "mail.google");
  assert.equal(newtab.siteName("http://localhost:3000/"), "localhost:3000");
  // Where the browser keeps no count: the site seen most often of late comes first, each at its front door, and only the web's.
  const pages = ["https://b.example.com/1", "https://a.example.com/x", "https://www.b.example.com/2", "aer://terminal/#1", "https://b.example.com/3"].map(url => ({ url }));
  assert.deepEqual(newtab.sitesOf(pages).map(site => site.url), ["https://b.example.com/", "https://a.example.com/"]);
});

test("the picture behind a new tab goes with the colour of its space, and white shows on all of it", () => {
  const tints = ["#c3d9e6", "#cfe0d2", "#ecd6d4", "#e9dfc6", "#d9d5ea", "#c6d2f0", "#f0d8c2", "#cde6e0", "#e8d2e2", "#d9dcdf", "oklch(0.87 0.1 250)"];
  const [l, c, h] = backdrop.toneOf("#c3d9e6");
  assert.ok(Math.abs(l - 0.86) < 0.02 && c > 0.02 && c < 0.05 && h > 215 && h < 245, `a pale blue was read as ${[l, c, h]}`);
  assert.deepEqual(backdrop.toneOf("oklch(0.87 0.05 120)"), [0.87, 0.05, 120]);
  const bodies = new Set();
  for (const tint of tints) {
    const day = backdrop.coloursOf({ tint: backdrop.toneOf(tint), dark: false, black: false, day: 1 });
    const night = backdrop.coloursOf({ tint: backdrop.toneOf(tint), dark: true, black: false, day: 1 });
    const black = backdrop.coloursOf({ tint: backdrop.toneOf(tint), dark: true, black: true, day: 1 });
    // The body of the picture is where the writing stands: dark enough by day, darker at night, and without colour in black.
    assert.ok(day.body[0] <= 0.56 && day.deep[0] < day.body[0] && day.body[0] < day.pale[0], tint + " by day: " + day.body);
    assert.ok(night.body[0] < day.body[0] && black.body[0] < night.body[0], tint + " at night");
    assert.ok(Object.values(black).every(tone => tone[1] === 0), tint + " in black keeps a colour");
    bodies.add(day.body.join());
  }
  // A grey space has snow and rock, and of the others no two the same place but the two blues.
  assert.equal(bodies.size, tints.length - 1);
});
