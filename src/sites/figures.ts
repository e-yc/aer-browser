// Pages kept open for one number: a share, the weather. The number goes on the tab.
import type { Report, Site } from "./types";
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

export const weather: Site = {
  name: "Weather",
  at: at("weather.com"),
  every: 300000,
  read(): Report | null {
    // Each hour is a link that says itself in full: "Now, 40°", "4 am, 39°".
    // The large number above them is animated, and passes through wrong ones.
    const hours = $$('a[href*="hourbyhour"][aria-label]').flatMap(a => {
      const said = a.getAttribute("aria-label")!.match(/^(now|\d{1,2}(?::\d\d)?\s*(?:[ap]m)?),\s*(-?\d+°)/i);
      return said ? [[said[1], said[2]] as [string, string]] : [];
    });
    const now = hours.findIndex(([when]) => /^now$/i.test(when));
    if (now < 0) return null;
    const degrees = hours[now][1];
    const lines: [string, string][] = [["Now", degrees]];
    for (const later of [2, 5, 8]) if (hours[now + later]) lines.push(hours[now + later]);
    const today = words($('[data-testid="current-conditions"]'), 300);
    const [high, low, rain] = [/High\s*(-?\d+°)/i, /Low\s*(-?\d+°)/i, /Chance of Rain\s*(\d+%)/i].map(part => today.match(part)?.[1]);
    if (high && low) lines.push(["High and low", high + " " + low]);
    if (rain && rain !== "0%") lines.push(["Rain", rain]);
    return { site: "Weather", tag: degrees, lines };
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
