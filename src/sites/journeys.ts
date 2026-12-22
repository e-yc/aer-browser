// Things on their way: a parcel, a dinner, a car, a place in a queue. Every
// carrier words and builds its page differently, but all of them put where the
// thing is now in the largest letters on the page, so that is what is read.
import type { Live, Report, Site } from "./types";
import { $, $$, ask, at, cut, kept, lasting, meta, shown, words } from "./kit";

const CARRIERS: [string, (url: URL) => boolean][] = [
  ["USPS", url => at("tools.usps.com")(url) && /track/i.test(url.pathname)],
  ["UPS", url => at("ups.com")(url) && /track/i.test(url.pathname)],
  ["FedEx", url => at("fedex.com")(url) && /track/i.test(url.pathname)],
  ["DHL", url => at("dhl.com", "dhl.de")(url) && /track|sendungsverfolgung/i.test(url.pathname)],
  ["Royal Mail", url => at("royalmail.com")(url) && /track/i.test(url.pathname)],
  ["Canada Post", url => at("canadapost-postescanada.ca")(url) && /track/i.test(url.pathname)],
  ["Australia Post", url => at("auspost.com.au")(url) && /track/i.test(url.pathname)],
  ["DPD", url => /(^|\.)dpd\.[a-z.]+$/.test(url.hostname) && /track|parcel/i.test(url.pathname)],
  ["OnTrac", url => at("ontrac.com")(url) && /track/i.test(url.pathname)],
  ["Amazon", url => /(^|\.)amazon\.[a-z.]{2,6}$/.test(url.hostname) && /progress-tracker|ship-track|\/gp\/css\/shiptrack/i.test(url.pathname)],
  ["Narvar", at("narvar.com")],
  ["Shop", url => at("shop.app")(url) && /\/orders?\//.test(url.pathname)],
  ["17TRACK", url => at("17track.net")(url)],
  ["DoorDash", url => at("doordash.com")(url) && /\/orders\/[\w-]{8,}|\/order_tracking/.test(url.pathname)],
  ["Uber Eats", url => at("ubereats.com")(url) && /\/orders\//.test(url.pathname)],
  ["Grubhub", url => at("grubhub.com")(url) && /track|\/order/.test(url.pathname)],
  ["Instacart", url => at("instacart.com")(url) && /\/orders\//.test(url.pathname)],
  ["Deliveroo", url => /(^|\.)deliveroo\.[a-z.]+$/.test(url.hostname) && /\/orders?\//.test(url.pathname)],
  ["Uber", url => at("m.uber.com", "riders.uber.com")(url)],
  ["Lyft", url => at("ride.lyft.com")(url)],
];

const DONE = /\b(delivered|picked up by|collected|completed|enjoy your)\b/i;
const CLOSE = /\b(out for delivery|arriving (today|now|in|soon|by)|arrives? in|on (its|the) way|heading|nearby|driver|dasher|courier|picking up|preparing|\d+\s?(-|–|to)?\s?\d*\s?min(ute)?s?)\b/i;
const MOVING = /\b(in transit|on its way|on the way|shipped|dispatched|departed|arrived at|accepted|processed|label created|picked up|we have your|ready for|customs|expected|estimated|arriv(es|ing)|delay(ed)?|order (placed|confirmed|received)|unterwegs|zugestellt)\b/i;
const NOT = /\b(sign up|subscribe|learn more|informed delivery|faq|how (do|to|long)|what (is|does|if)|delivery (options|solutions|services|instructions|fees?)|change|manage|find|get|track (another|a|your)|cookies?)\b|\?$/i;

// How far along that is. No carrier says, only which of its stages a thing is at.
const STAGES: [RegExp, number][] = [
  [DONE, 1],
  [/\b(label created|order (placed|confirmed|received)|preparing|accepted|we have your|picking up)\b/i, 0.08],
  [/\b(out for delivery|nearby|arriving (today|now|in|soon)|arrives? in|\d+\s?min(ute)?s?)\b/i, 0.85],
  [/^(?!.*zugestellt)/i, 0.45], // which can be said before and after
];
export const stageOf = (text: string) => STAGES.find(([words]) => words.test(text))?.[1];

/** The page's own largest words about where the thing is. */
export function headline(): { text: string; size: number } | null {
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let best: { text: string; size: number } | null = null;
  const seen = new Set<Element>();
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const text = (node as Text).data.replace(/\s+/g, " ").trim();
    const el = node.parentElement;
    if (!el || text.length < 4 || text.length > 110 || seen.has(el) || NOT.test(text) || !(DONE.test(text) || CLOSE.test(text) || MOVING.test(text))) continue;
    seen.add(el);
    if (/^(SCRIPT|STYLE|OPTION|NOSCRIPT)$/.test(el.tagName) || el.closest("nav, footer, header, a, label") || !shown(el)) continue;
    const size = parseFloat(getComputedStyle(el).fontSize) * (Number(getComputedStyle(el).fontWeight) >= 600 ? 1.15 : 1);
    if (!best || size > best.size) best = { text: words(el, 90), size };
  }
  return best;
}
const WHEN = /\b((?:by|at|between|before|from)?\s*\d{1,2}[:.]\d{2}\s*(?:[ap]\.?m\.?)?(?:\s*(?:-|–|to|and)\s*\d{1,2}[:.]\d{2}\s*(?:[ap]\.?m\.?)?)?|(?:mon|tues|wednes|thurs|fri|satur|sun)day(?:,? [a-z]+ \d{1,2})?|today|tomorrow|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2})\b/i;

export const journey: Site = {
  name: "On its way",
  at: url => CARRIERS.some(([, here]) => here(url)),
  every: 20000,
  read(): Report | null {
    const name = CARRIERS.find(([, here]) => here(new URL(location.href)))![0];
    const now = headline();
    if (!now) return null;
    // A carrier's text can hold the day apart from the status, close by it.
    const day = now.text.match(WHEN)?.[0] ?? $$("h1, h2, h3, strong, b, p, span").map(e => (e.children.length ? "" : words(e, 70))).find(t => WHEN.test(t) && /expect|estimat|arriv|deliver(?!ed)|by /i.test(t))?.match(WHEN)?.[0];
    const done = DONE.test(now.text), close = !done && CLOSE.test(now.text);
    // A ride brings nothing to the door.
    const at = /^(Uber|Lyft)$/.test(name) ? undefined : stageOf(now.text);
    return {
      site: name,
      tag: done ? "here" : undefined,
      lines: [["Now", cut(now.text, 60)], ...(day && !done && !now.text.includes(day) ? ([["Expected", day.trim()]] as [string, string][]) : [])],
      ...(at === undefined ? {} : { model: { on: "parcel" as const, at } }),
      ...(close ? { live: { title: name, sub: cut(now.text, 60) } } : {}),
      ...(done ? { state: "wants" as const, follow: false } : { follow: true }),
    };
  },
};

// A flight, from the data its page is drawn with: every time as it was
// planned, as it is expected and as it was, in seconds.
type Times = { scheduled?: number | null; estimated?: number | null; actual?: number | null };
type Airport = { iata?: string | null; friendlyLocation?: string | null; gate?: string | null; terminal?: string | null; TZ?: string | null };
type Flight = { iataIdent?: string | null; displayIdent?: string; cancelled?: boolean; diverted?: boolean; origin?: Airport; destination?: Airport; gateDepartureTimes: Times; takeoffTimes: Times; landingTimes: Times; gateArrivalTimes: Times };
export function flightIn(text: string): Flight | null {
  const data = text.match(/trackpollBootstrap\s*=\s*(\{[\s\S]*?\});?\s*(?:<\/script>|$)/)?.[1];
  return data ? ((Object.values(JSON.parse(data).flights ?? {})[0] as Flight) ?? null) : null;
}
export function flightReport(flight: Flight, now = Date.now()): Report | null {
  const { origin, destination, gateDepartureTimes: out, takeoffTimes: up, landingTimes: down, gateArrivalTimes: home } = flight;
  const name = flight.iataIdent ?? flight.displayIdent;
  const leaves = out.actual ?? out.estimated ?? out.scheduled, arrives = home.actual ?? home.estimated ?? home.scheduled;
  if (!origin || !destination || !name || !leaves || !arrives) return null;
  // Each time is told by the clocks of its own place, with the day where that is not today here.
  const there = (seconds: number, { TZ }: Airport) => {
    const timeZone = TZ?.replace(/^:/, "") || undefined, at = new Date(seconds * 1000);
    const today = at.toLocaleDateString("en", { timeZone }) === new Date(now).toLocaleDateString("en");
    return at.toLocaleString([], { ...(today ? {} : { weekday: "short" as const }), hour: "numeric", minute: "2-digit", timeZone });
  };
  const flown = !!up.actual, landed = !!(down.actual || home.actual);
  const behind = (times: Times) => (times.scheduled ? Math.round(((times.actual ?? times.estimated ?? times.scheduled) - times.scheduled) / 60) : 0);
  const late = behind(flown ? home : out);
  const state = flight.cancelled ? "Cancelled" : flight.diverted ? "Diverted" : landed ? "Landed" : flown ? "In the air" : out.actual ? "Left the gate" : "";
  const said = late >= 5 ? lasting(late) + " late" : late <= -5 && flown ? lasting(-late) + " early" : "on time";
  // A few minutes more or less are not worth calling anyone for. A quarter of an hour is, and so is another gate.
  const quarters = late >= 12 ? Math.round(late / 15) * 15 : 0;
  const gate = (landed ? destination : origin).gate;
  const news = [state, !flight.cancelled && !landed && quarters ? "about " + lasting(quarters) + " late" : state ? "" : "on time", gate && (landed || !flown) && !flight.cancelled ? "gate " + gate : ""].filter(Boolean).join(", ");
  const over = !!flight.cancelled || landed;
  const lines: [string, string][] = [["Now", over || flight.diverted ? state : [state, said].filter(Boolean).join(", ").replace(/^./, first => first.toUpperCase())]];
  lines.push([out.actual ? "Left" : "Leaves", there(leaves, origin) + (origin.gate ? ", gate " + origin.gate : "")]);
  if (!flight.cancelled) lines.push([home.actual ? "Arrived" : "Arrives", there(arrives, destination) + (destination.gate ? ", gate " + destination.gate : destination.terminal ? ", terminal " + destination.terminal : "")]);
  const city = destination.friendlyLocation?.split(",")[0] || destination.iata;
  const title = name + (city ? " to " + city : "");
  const [from, to] = [(up.actual ?? leaves) * 1000, arrives * 1000];
  const along = Math.min(1, Math.max(0, (now - from) / (to - from)));
  let live: Live | undefined;
  if (over || (!flown && Math.abs(from - now) > 3 * 3600000)) live = undefined;
  else if (flown) live = { title, at: along, ...(to > now ? { sub: state + ",", until: to } : { sub: "Landing" }) };
  else if (out.actual || from <= now) live = { title, sub: state || "Leaving" };
  else live = { title, sub: (origin.gate ? "Gate " + origin.gate : "On the ground") + ",", until: from };
  return {
    site: "Flight",
    tag: flight.cancelled ? "cancelled" : landed ? "landed" : flown ? there(arrives, destination) : there(leaves, origin),
    lines,
    // Until it is down it is short of its end, however late it is.
    ...(flight.cancelled || flight.diverted ? {} : { model: { on: "flight" as const, at: landed ? 1 : flown ? Math.min(0.97, along) : 0 } }),
    ...(over ? { state: "wants" as const, follow: false } : { follow: news.replace(/^./, first => first.toUpperCase()) }),
    live,
  };
}
// The page came with it. Later it is asked for again, as the page's own copy grows old.
const again = kept(300000, async () => {
  const now = flightIn((await ask(location.href)).text);
  if (!now) throw new Error("No flight in that answer");
  return now;
});
export const flight: Site = {
  name: "Flight",
  at: url => at("flightaware.com")(url) && /^\/live\/flight\/\w/.test(url.pathname),
  every: 60000,
  async read(): Promise<Report | null> {
    const inPage = () => flightIn($$("script").find(s => /trackpollBootstrap\s*=/.test(s.textContent ?? ""))?.textContent ?? "");
    const now = performance.now() < 300000 ? inPage() : ((await again(location.pathname)) ?? inPage());
    return now && flightReport(now);
  },
};

// A waiting room: how many are ahead, and the bar if there is one.
export const queue: Site = {
  name: "Queue",
  at: url => at("queue-it.net")(url) || /^(queue|waitingroom|wr)\./.test(url.hostname) || /\/(queue|waiting-?room)\b/i.test(url.pathname),
  every: 5000,
  read(): Report | null {
    const ahead = words($("#MainPart_lbUsersInLineAheadOfYou, #MainPart_lbQueueNumber")) || (document.body.innerText.match(/(\d[\d,.]*\+?)\s+(?:people|users|fans|others)?\s*(?:are\s+)?(?:ahead of you|in line ahead|in front of you)/i)?.[1] ?? "");
    const place = words($("#MainPart_lbWhichIsIn, #MainPart_lbExpectedServiceTime"), 60);
    const bar = $('.progress [style*="width"], [role="progressbar"]');
    const at = bar ? (Number(bar.getAttribute("aria-valuenow")) || parseFloat((bar as HTMLElement).style.width)) / 100 : undefined;
    if (!ahead && !place && !/you are (now )?in (the )?(line|queue)|waiting room/i.test(document.body.innerText.slice(0, 4000))) return null;
    const sub = ahead ? ahead + " ahead of you" : place || "in the queue";
    // It ends by the page moving on, which out of sight is worth the ring.
    return { site: "Queue", state: "busy", lines: [["In the queue", ahead ? ahead + " ahead" : place]], live: { title: cut(meta("og:site_name") || document.title || location.hostname, 60), sub, ...(at && at <= 1 ? { at } : {}) } };
  },
};

// A game: the score, and a place at the foot of the sidebar while it is on.
export const espn: Site = {
  name: "ESPN",
  at: url => at("espn.com")(url) && /\/(game|match|matchstats|boxscore|playbyplay|recap|commentary)\/_\/gameId\/\d+/.test(url.pathname),
  every: 15000,
  read(): Report | null {
    // The title carries it all: "49ers 31-21 Chargers (Dec 17, 2026) Final Score - ESPN".
    const strip = $('[class*="Gamestrip__Container"], [class*="Gamestrip"]');
    const sides = $$('[class*="Gamestrip__Team "], [class*="Gamestrip__Team--"], [class*="Gamestrip__TeamContainer"]', strip ?? document);
    const team = (side: Element | undefined) => side && { name: words($('[class*="ScoreCell__TeamName--displayName"], [class*="ScoreCell__TeamName"], h2', side), 40), short: words($('[class*="ScoreCell__TeamName--abbrev"], [class*="abbrev"]', side), 6), score: words($('[class*="Gamestrip__Score"]', side), 12).match(/\d+/)?.[0] ?? "" };
    const [a, b] = [team(sides[0]), team(sides[1])];
    const titled = document.title.match(/^(.+?) (\d+)-(\d+) (.+?) \(/);
    const [one, two] = [a?.name || titled?.[1] || "", b?.name || titled?.[4] || ""];
    if (!one || !two) return null;
    const [x, y] = [a?.score || titled?.[2] || "", b?.score || titled?.[3] || ""];
    const status = words($('[class*="Gamestrip__Time"], [class*="ScoreCell__Time"], [class*="Gamestrip__Overview"]', strip ?? document), 40);
    const over = /final|full.?time|\bFT\b/i.test(status + " " + document.title);
    const on = !over && !!x && !!y && /\d+(st|nd|rd|th)|\d+'|half|quarter|period|inning|top|bot|:\d\d|\bOT\b|live/i.test(status);
    const score = x && y ? x + "–" + y : "";
    return {
      site: "ESPN",
      ...(score ? { tag: score } : {}),
      lines: [[one, x || "–"], [two, y || "–"], ["", over ? "Final" : status]].filter(l => l[1]) as [string, string][],
      ...(on ? { live: { title: `${a?.short || one} ${score} ${b?.short || two}`, sub: status } } : {}),
    };
  },
};

// The day's games, those being played first. Each leads to its own page.
export const scoreboard: Site = {
  name: "Scores",
  at: url => at("espn.com")(url) && /\/scoreboard(\/|$)/.test(url.pathname),
  every: 30000,
  read(): Report | null {
    const games = $$("section.Scoreboard[id]").flatMap(game => {
      const sides = $$(".ScoreboardScoreCell__Item", game).map(side => ({ name: words($(".ScoreCell__TeamName--shortDisplayName, .ScoreCell__TeamName", side), 24), score: words($(".ScoreCell__Score", side), 6) }));
      const url = $$<HTMLAnchorElement>('a[href*="/gameId/"]', game)[0]?.href;
      const when = words($(".ScoreCell__Time", game), 24);
      if (sides.length !== 2 || !sides[0].name || !sides[1].name || !url) return [];
      const over = /final|^ft\b|full.?time|postponed|canceled|cancelled/i.test(when);
      const on = !over && !!sides[0].score;
      return [{ order: on ? 0 : over ? 2 : 1, on, item: { id: game.id, url, title: sides[0].score ? sides.map(s => s.name + " " + s.score).join(", ") : sides.map(s => s.name).join(" – "), sub: when } }];
    });
    if (!games.length) return null;
    const live = games.filter(g => g.on).length;
    return { site: "Scores", ...(live ? { tag: live + " on now" } : {}), items: games.sort((a, b) => a.order - b.order).slice(0, 9).map(g => g.item) };
  },
};
