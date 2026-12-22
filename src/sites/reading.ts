// Pages that are read: what is in them, and where one is. And a search, whose
// results can be stepped through without going back to it each time.
import type { Choice, Report, Site } from "./types";
import { $, $$, at, lasting, meta, minutesIn, plain, shown, things, words } from "./kit";

const ENGINES: { name: string; at: (url: URL) => boolean; links: string }[] = [
  { name: "Google", at: url => /(^|\.)google\.[a-z.]{2,6}$/.test(url.hostname) && url.pathname === "/search", links: "#search a:has(h3), #rso a:has(h3)" },
  { name: "Bing", at: url => at("bing.com")(url) && url.pathname === "/search", links: "li.b_algo h2 a" },
  { name: "DuckDuckGo", at: url => at("duckduckgo.com")(url) && url.searchParams.has("q"), links: '[data-testid="result-title-a"]' },
  { name: "Brave", at: url => url.hostname === "search.brave.com" && url.pathname === "/search", links: '.snippet[data-type="web"] a:has(.title), .snippet[data-type="web"] a:has(cite)' },
  { name: "Kagi", at: url => at("kagi.com")(url) && url.pathname === "/search", links: ".__sri_title_link, ._0_TITLE a" },
  { name: "Ecosia", at: url => at("ecosia.org")(url) && url.pathname === "/search", links: '[data-test-id="result-link"], .result__link' },
  { name: "Yahoo", at: url => url.hostname.endsWith("search.yahoo.com"), links: "#web .compTitle a, .algo .compTitle a" },
  { name: "Startpage", at: url => at("startpage.com")(url) && /\/search|\/do\//.test(url.pathname), links: "a.result-title, .result a.result-link" },
];
// Where a search engine's own link leads, past its counting.
const real = (href: string) => {
  const url = new URL(href);
  if (/(^|\.)(google|bing|duckduckgo|yahoo)\./.test(url.hostname)) {
    const to = url.searchParams.get("q") ?? url.searchParams.get("url") ?? url.searchParams.get("uddg") ?? url.pathname.match(/\/RU=([^/]+)/)?.[1];
    if (to) try {
      const out = decodeURIComponent(to);
      if (/^https?:/.test(out)) return out;
    } catch {}
    // Bing writes the address in letters of its own.
    const coded = url.searchParams.get("u")?.replace(/^a1/, "").replace(/-/g, "+").replace(/_/g, "/");
    if (coded) try {
      const out = atob(coded);
      if (/^https?:/.test(out)) return out;
    } catch {}
  }
  return href;
};

export const search: Site = {
  name: "Search",
  at: url => ENGINES.some(e => e.at(url)),
  read(): Report | null {
    const here = new URL(location.href);
    const engine = ENGINES.find(e => e.at(here))!;
    const seen = new Set<string>();
    const items: Choice[] = [];
    for (const link of $$<HTMLAnchorElement>(engine.links)) {
      const url = real(link.href);
      const title = words($("h3, h2, .title, .snippet-title", link) ?? link, 90);
      // Some engines hide where a link leads and write the address above it instead.
      const written = words($("cite, .snippet-url, .url", link), 200).match(/^(?:https?:\/\/)?((?:[\w-]+\.)+[a-z]{2,})/i)?.[1];
      // Adverts lead through the engine's own address.
      if (!/^https?:/.test(url) || !title || seen.has(url) || engine.at(new URL(url)) || /duckduckgo\.com\/y\.js|\/aclk\?/.test(url)) continue;
      seen.add(url);
      items.push({ id: url, title, sub: (written ?? new URL(url).hostname).replace(/^www\./, ""), url });
      if (items.length >= 8) break;
    }
    return items.length ? { site: engine.name, items, trail: true } : null;
  },
};

// The parts of a long page, with the one being read marked.
export type Part = { el: HTMLElement; title: string };
let parts: Part[] = [];
function headings(): Part[] {
  const root = $("main article, article, main, #mw-content-text, #content, [role='main']") ?? document.body;
  const all = $$("h2", root).filter(h => !h.closest("nav, aside, footer, header, dialog, [role='navigation'], .navbox, #toc, .toc"));
  const found: Part[] = [];
  for (const el of all) {
    const title = words(el, 80).replace(/\s*(\[\s*edit\s*\]|¶|#|§|🔗)\s*$/i, "").replace(/^#\s*/, "");
    if (title.length > 1 && shown(el) && !/^(contents|see also|references|external links|notes|further reading|citations|related|comments?|share|newsletter|more (from|in|on)|recommended|sources|bibliography)\b/i.test(title)) found.push({ el, title });
  }
  return found;
}
const goTo = (el: HTMLElement) => el.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
export const listOf = (all: Part[], site: string): Report => {
  parts = all;
  // The part being read is the last whose heading has gone past the top of the window.
  const now = all.findLastIndex(p => p.el.getBoundingClientRect().top < innerHeight * 0.3);
  const from = Math.max(0, Math.min(now - 3, all.length - 9));
  return { site, light: true, items: all.slice(from, from + 9).map((p, i) => ({ id: String(from + i), title: p.title, ...(from + i === now ? { on: true } : {}) })) };
};
export const open = (id: string) => {
  const part = parts[Number(id)];
  if (!part?.el.isConnected) throw new Error("The page has changed");
  goTo(part.el);
};

export const answers: Site = {
  name: "Answers",
  at: url => /(^|\.)(stackoverflow|serverfault|superuser|askubuntu|stackexchange|mathoverflow)\.(com|net)$/.test(url.hostname) && /^\/questions\/\d+/.test(url.pathname),
  read() {
    const all = $$(".answer").slice(0, 8).map(el => ({ el, votes: el.dataset.score ?? "0", taken: el.classList.contains("accepted-answer"), by: words($(".user-details[itemprop='author'] a, .post-signature:last-child .user-details a", el), 30), text: words($(".js-post-body", el), 70) }));
    if (!all.length) return null;
    parts = all.map(a => ({ el: a.el, title: a.text }));
    return { site: "Answers", light: true, items: all.map((a, i) => ({ id: String(i), title: a.text, sub: a.votes + (a.taken ? " · accepted" : "") + (a.by ? " · " + a.by : "") })) };
  },
  acts: { open },
};

export const thread: Site = {
  name: "Comments",
  at: url => (at("news.ycombinator.com")(url) && url.pathname === "/item") || (at("reddit.com")(url) && /\/comments\//.test(url.pathname)),
  read() {
    const hn = location.hostname === "news.ycombinator.com";
    const all = hn
      ? $$('.athing.comtr:has(.ind[indent="0"])').map(el => ({ el, title: words($(".commtext", el), 70), by: words($('.comhead a[href^="user?id="]', el), 30) }))
      : $$('shreddit-comment[depth="0"]').map(el => ({ el, title: words($('[slot="comment"]', el), 70), by: el.getAttribute("author") ?? "" }));
    const top = all.filter(c => c.title);
    if (!top.length) return null;
    const report = listOf(top, "Comments");
    return { ...report, items: report.items!.map(item => ({ ...item, sub: top[Number(item.id)].by })) };
  },
  acts: { open },
};

// The steps of a recipe, which some put in groups, and some write as one text.
const stepsOf = (value: any): string[] => (typeof value === "string" ? value.split(/\n+|<\/?(?:p|li|br)\b[^>]*>/i).map(plain) : Array.isArray(value) ? value.flatMap(stepsOf) : value?.itemListElement ? stepsOf(value.itemListElement) : value ? [plain(value.text ?? value.name)] : []).filter(Boolean);
const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
let cooked: { of: unknown; steps: Part[] } = { of: null, steps: [] };

/** What goes in, how long it takes, and the steps, with the one being read marked. */
export const recipe: Site = {
  name: "Recipe",
  at: () => true,
  read() {
    const made = things("Recipe")[0];
    if (!made) return null;
    const minutes = minutesIn(made.totalTime) || minutesIn(made.prepTime) + minutesIn(made.cookTime);
    const makes = [made.recipeYield ?? []].flat().map(plain).sort((a, b) => b.length - a.length)[0];
    const lines: [string, string][] = [];
    if (minutes) lines.push(["Takes", lasting(minutes)]);
    if (makes) lines.push([/^\d+$/.test(makes) ? "Serves" : "Makes", makes]);
    const wanted = stepsOf(made.recipeInstructions);
    // They are looked for again only while some are missing.
    if (cooked.of !== made || cooked.steps.length < wanted.length || cooked.steps.some(step => !step.el.isConnected)) {
      // The page and its data may differ in dashes and the like, so only the letters are compared.
      const written = $$("li, p").map(el => ({ el, says: letters(el.textContent ?? "") }));
      const steps = wanted.flatMap(title => {
        const start = letters(title).slice(0, 40);
        // Some tell the whole of it in the story first. The recipe itself comes last.
        const el = start.length > 5 && written.findLast(w => w.says.includes(start) && shown(w.el))?.el;
        return el ? [{ el, title }] : [];
      });
      cooked = { of: made, steps };
    }
    const { steps } = cooked;
    const goesIn = [made.recipeIngredient ?? made.ingredients ?? []].flat().map(plain).filter(Boolean).join(" · ");
    if (!steps.length && !goesIn) return null;
    return { ...(steps.length ? listOf(steps, "Recipe") : { site: "Recipe", light: true }), ...(minutes ? { tag: lasting(minutes) } : {}), lines, ...(goesIn ? { said: goesIn } : {}) };
  },
  acts: { open },
};

/** Any page long enough to get lost in. */
export const article: Site = {
  name: "Contents",
  at: () => true,
  read() {
    if (document.documentElement.scrollHeight < innerHeight * 3) return null;
    const all = headings();
    const wanted = at("wikipedia.org", "developer.mozilla.org")(new URL(location.href)) || !!$("article") || meta("og:type") === "article";
    return wanted && all.length >= 3 ? listOf(all, "Contents") : null;
  },
  acts: { open },
};
