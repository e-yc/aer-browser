// Pages kept open to see what comes next: news told as it happens, and
// whether a service is working again.
import type { Report, Site } from "./types";
import { $, $$, ask, at, clock, cut, day, kept, plain, shown, things, words } from "./kit";
import { listOf, open } from "./reading";

const when = (ms: number) => (day(ms) === "today" ? clock(ms) : day(ms));

/** News told as it happens, in the words that search engines ask for. A new entry in a page out of sight is counted by the page itself, in its title. */
export const updates: Site = {
  name: "Live updates",
  at: () => true,
  read(): Report | null {
    const told = things("LiveBlogPosting")[0];
    const entries = [told?.liveBlogUpdate ?? []].flat().slice(0, 100) as Record<string, unknown>[];
    if (entries.length < 3) return null;
    const own = plain(told!.headline);
    const headings = new Map($$("h2, h3, h4").map(h => [words(h, 300), h]));
    // Some date every entry by the page, and only the page itself has the hour of each.
    const dated = new Set(entries.map(e => e.datePublished)).size > 1;
    const found = entries.flatMap(entry => {
      const headline = plain(entry.headline);
      const heading = headings.get(headline);
      const el = document.getElementById("block-" + entry["@id"]) ?? heading?.closest<HTMLElement>("article, li") ?? heading;
      const title = headline && headline !== own ? headline : plain(entry.articleBody);
      // The older ones may be folded away.
      if (!el || !title || !shown(el)) return [];
      return [{ el, title: cut(title, 90), time: Date.parse($("time[datetime]", el)?.getAttribute("datetime") ?? (dated ? String(entry.datePublished) : "")) || 0 }];
    });
    if (found.length < 3) return null;
    found.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const newest = found.reduce((a, b) => (b.time > a.time ? b : a));
    const report = listOf(found, "Live updates");
    return {
      ...report,
      items: report.items!.map(item => ({ ...item, sub: found[Number(item.id)].time ? when(found[Number(item.id)].time) : undefined })),
      // One that no one has added to since yesterday is over.
      follow: Date.now() - newest.time < 12 * 3600000 && newest.title,
    };
  },
  acts: { open },
};

// Whether a service is up. Nearly every status page answers the same question
// in the same way, whoever runs it.
type Standing = { page: { name: string }; status: { indicator: string; description: string } };
type Whole = { incidents?: { id: string; name: string; status: string; shortlink?: string }[]; components?: { name: string; status: string; group_id?: string | null }[] };
let answers = false, silent = false;
const standing = kept(55000, async () => {
  const got = await ask("/api/v2/status.json", { Accept: "application/json" });
  const answer = /^\s*\{/.test(got.text) ? (JSON.parse(got.text) as Standing) : null;
  answers ||= !!answer?.status;
  // One that has answered before may well stumble while the service is down, and what it last said holds.
  if (answers && !answer?.status) throw new Error("No answer");
  // Another is only called so, and not to be asked twice.
  silent = !answers;
  return answer;
});
const whole = kept(170000, async () => JSON.parse((await ask("/api/v2/summary.json", { Accept: "application/json" })).text) as Whole);

export const status: Site = {
  name: "Status",
  at: url => /^(www\.)?status\./.test(url.hostname) || /(^|\.)[\w-]+status\.(com|io|dev|net|org|app)$/.test(url.hostname) || at("statuspage.io")(url),
  every: 60000,
  async read(): Promise<Report | null> {
    const now = silent ? null : await standing(location.host);
    if (!now?.status?.description) return null;
    const { indicator, description } = now.status;
    // What is wrong is only asked for when something is.
    const wrong = indicator === "none" ? null : await whole(location.host + description);
    // Where the parts are in groups, a group says how it is as a whole.
    const hurt = (wrong?.components ?? []).filter(part => !part.group_id && part.status !== "operational");
    // Some have a small thing wrong every day. That is on the tab, and no more is made of it.
    const bad = /^(major|critical)$/.test(indicator);
    return {
      site: "Status",
      ...(indicator === "none" ? {} : { tag: indicator }),
      ...(bad ? { state: "busy" as const, live: { title: plain(now.page?.name).replace(/\s+status$/i, "") || location.hostname, sub: description } } : {}),
      lines: [["Now", description], ...hurt.slice(0, 4).map(part => [cut(plain(part.name), 50), part.status.replace(/_performance$|^under_/, "").replace(/_/g, " ")] as [string, string])],
      items: (wrong?.incidents ?? []).slice(0, 5).map(i => ({ id: i.id, title: plain(i.name), sub: i.status, url: i.shortlink })),
      follow: true,
    };
  },
};
