// Pages kept open for one number: a share, the weather. The number goes on the tab.
import type { Report, Site, Sky } from "./types";
import { $, $$, ask, at, clock, cut, day, kept, words } from "./kit";

const written = (n: number, digits: number) => n.toLocaleString([], { minimumFractionDigits: digits, maximumFractionDigits: digits });
const signed = (n: number, digits = 2) => (n > 0 ? "+" : n < 0 ? "−" : "") + written(Math.abs(n), digits);
type Share = { regularMarketPrice?: number; regularMarketChangePercent?: number; chartPreviousClose?: number; previousClose?: number; /** How finely it is priced. */ priceHint?: number };
/** As they are shown. */
type Figures = { price: string; change?: string; percent?: string };
let shareOf = "";
const shares = kept(15000, async () => JSON.parse((await ask(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(shareOf)}?interval=1d&range=1d`)).text).chart.result[0].meta as Share);

// Yahoo's page draws its figures digit by digit, so they are asked for where
// the page itself gets them.
async function yahoo(symbol: string): Promise<Figures | null> {
  const share = await shares((shareOf = symbol));
  const price = share?.regularMarketPrice;
  if (!price) return null;
  const before = share.chartPreviousClose ?? share.previousClose, digits = share.priceHint ?? (price < 1 ? 4 : 2);
  const percent = share.regularMarketChangePercent ?? (before ? (price / before - 1) * 100 : 0);
  return { price: written(price, digits), change: signed(price - price / (1 + percent / 100), digits), percent: signed(percent) + "%" };
}
// TradingView's page of a share has a block with it all, each figure in an
// element of its own: "161.482", "JPY", "−0.108", "−0.07%". A chart is drawn as
// a picture, and has "USDJPY 161.482 ▼ −0.07%" in its title. They stay as the
// site writes them, which it does in the language and as finely as fits.
function tradingView(): Figures {
  const block = $('[data-qa-id="quote"]');
  if (!block) {
    const [, price = "", percent] = document.title.match(/^\S+\s+([\d.,]+)\s*[▲▼]?\s*([+−-]?[\d.,]+%)?/) ?? [];
    return { price, percent };
  }
  const parts = $$("*", block).filter(e => !e.childElementCount).map(e => words(e, 30));
  return { price: words($('[data-qa-id="symbol-last-value"]', block), 20), change: parts.find(p => /^[+−-][\d.,]+$/.test(p)), percent: parts.find(p => /^[+−-]?[\d.,]+%$/.test(p)) };
}
function google(): Figures {
  const price = Number($("[data-last-price]")?.dataset.lastPrice);
  return { price: price ? written(price, price < 1 ? 4 : 2) : "" };
}

export const quote: Site = {
  name: "Quote",
  at: url => (at("finance.yahoo.com")(url) && /\/quote\/[^/]+/.test(url.pathname)) || (/(^|\.)google\.[a-z.]{2,6}$/.test(url.hostname) && /^\/finance\/(beta\/)?quote\//.test(url.pathname)) || (at("tradingview.com")(url) && /^\/(symbols|chart)\//.test(url.pathname)),
  every: 20000,
  async read(): Promise<Report | null> {
    const { hostname, pathname } = location;
    const got = hostname.includes("yahoo") ? await yahoo(decodeURIComponent(pathname.match(/\/quote\/([^/]+)/)?.[1] ?? "")) : hostname.includes("tradingview") ? tradingView() : google();
    if (!got?.price) return null;
    // One that has not moved is told by its price alone.
    const [change, percent] = [got.change, got.percent].map(moved => (moved && /[1-9]/.test(moved) ? moved : ""));
    const lines: [string, string][] = [["Price", got.price]];
    if (change) lines.push(["Today", change]);
    if (percent) lines.push(["", percent]);
    return { site: "Quote", tag: percent || got.price, lines };
  },
};

/** What an hour's picture is called says what the sky is like: "Mostly Cloudy Night", "Rain". */
export function skyOf(name: string): Sky | undefined {
  if (/snow|sleet|flurr|wintry|\bic[ey]\b|hail|blizzard/i.test(name)) return "snow";
  if (/rain|shower|drizzle|storm/i.test(name)) return "rain";
  if (/mostly cloudy|^cloudy|overcast|fog|haz[ey]|mist|smoke/i.test(name)) return "clouds";
  if (/cloud|mostly (clear|sunny)/i.test(name)) return "some";
  return /clear|sunny|fair|wind/i.test(name) ? "clear" : undefined;
}
/** "4 pm", "7:21 am" or "16:00", in hours since midnight. */
export function hourOf(text: string): number {
  const [, hour, minutes = "0", half] = text.match(/(\d{1,2})(?::(\d\d))?\s*([ap]m)?/i) ?? [];
  return (half ? (Number(hour) % 12) + (/p/i.test(half) ? 12 : 0) : Number(hour)) + Number(minutes) / 60;
}

export const weather: Site = {
  name: "Weather",
  at: at("weather.com"),
  every: 300000,
  read(): Report | null {
    // Each hour is a link that says itself in full: "Now, 40°", "4 am, 39°".
    // The large number above them is animated, and passes through wrong ones.
    const hours = $$('a[href*="hourbyhour"][aria-label]').flatMap(a => {
      const said = a.getAttribute("aria-label")!.match(/^(now|\d{1,2}(?::\d\d)?\s*(?:[ap]m)?),\s*(-?\d+°)/i);
      return said ? [{ when: said[1], degrees: said[2], sky: skyOf(words($("svg title", a), 40)) }] : [];
    });
    const now = hours.findIndex(({ when }) => /^now$/i.test(when));
    if (now < 0) return null;
    const { degrees } = hours[now];
    const told = [0, 2, 5, 8].flatMap(later => hours[now + later] ?? []);
    const lines = told.map(({ when, degrees }, n): [string, string] => [n ? when : "Now", degrees]);
    // One card has both: "Sunrise 7:21 am Sunset 4:54 pm", the words being its pictures' names.
    const sun = $$("svg title").map(t => /^sunrise$/i.test(t.textContent ?? "") && words(t.closest("a"), 120).match(/sunrise\D*(\d+:\d+(?: [ap]m)?)\D*sunset\D*(\d+:\d+(?: [ap]m)?)/i)).find(Boolean);
    // It can be another hour there, but it is as long past it.
    const next = hours[now + 1], hour = next ? (hourOf(next.when) + 23 + new Date().getMinutes() / 60) % 24 : NaN;
    const known = sun && next && told.every(({ sky }) => sky);
    const today = words($('[data-testid="current-conditions"]'), 300);
    const [high, low, rain] = [/High\s*(-?\d+°)/i, /Low\s*(-?\d+°)/i, /Chance of Rain\s*(\d+%)/i].map(part => today.match(part)?.[1]);
    if (high && low) lines.push(["High and low", high + " " + low]);
    if (rain && rain !== "0%") lines.push(["Rain", rain]);
    return {
      site: "Weather",
      tag: degrees,
      lines,
      ...(known ? { model: { on: "weather" as const, hours: told.map(({ when, sky }, n): [number, Sky] => [n ? hourOf(when) : hour, sky!]), sun: [hourOf(sun[1]), hourOf(sun[2])] as [number, number] } } : {}),
    };
  },
};

// Schoolwork, from the list Canvas documents for programs to read.
type Due = { plannable_id: number; plannable_type: string; plannable_date: string; html_url: string; context_name?: string; plannable: { title?: string; name?: string; points_possible?: number }; submissions?: { submitted?: boolean } | false };
const due = kept(120000, async () => {
  const got = await ask("/api/v1/planner/items?per_page=30&start_date=" + new Date().toISOString().slice(0, 10), { Accept: "application/json" });
  if (got.status !== 200) throw new Error("Canvas answered " + got.status);
  return (JSON.parse(got.text.replace(/^while\(1\);/, "")) as Due[]).filter(d => !(d.submissions && d.submissions.submitted) && d.plannable_type !== "announcement" && Date.parse(d.plannable_date) > Date.now());
});
export const canvas: Site = {
  name: "Canvas",
  at: url => at("instructure.com")(url) || !!$("#application.ic-app"),
  every: 120000,
  async read(): Promise<Report | null> {
    const work = await due(location.host);
    if (!work) return null;
    if (!work.length) return { site: "Canvas", lines: [["Due", "nothing"]] };
    const next = work[0], at = Date.parse(next.plannable_date);
    const name = (d: Due) => d.plannable.title ?? d.plannable.name ?? "Untitled";
    return {
      site: "Canvas",
      tag: String(work.length),
      items: work.slice(0, 6).map(d => ({ id: String(d.plannable_id), title: name(d), sub: [day(Date.parse(d.plannable_date)) + ", " + clock(Date.parse(d.plannable_date)), d.context_name].filter(Boolean).join(" · "), url: new URL(d.html_url, location.origin).href })),
      ...(at - Date.now() < 3 * 3600000 ? { live: { title: cut(name(next), 60), until: at } } : {}),
    };
  },
};
