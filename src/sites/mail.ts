// The post: what has come in and not been read, and a code that is wanted
// somewhere else at this moment.
import type { Choice, Report, Site } from "./types";
import { $, $$, accountOf, ask, at, cut, kept, words } from "./kit";

export type Letter = { id: string; from: string; subject: string; text: string; at: number };

/** A code sent to prove who someone is, if a letter carries one. */
export function codeIn(letter: Pick<Letter, "subject" | "text">): string | null {
  const text = letter.subject + " \n " + letter.text;
  if (!/\b(code|passcode|one[- ]time|verification|verify|otp|2fa|two[- ]factor|sign[- ]?in|log[- ]?in|security)\b/i.test(text)) return null;
  // Beside the word itself first; otherwise the only number of that length there is.
  const near = text.match(/\b(?:code|passcode|otp|pin)\b[^0-9\n]{0,40}?\b([0-9]{3}[ -]?[0-9]{3,5}|(?=[A-Z-]*[0-9])[A-Z0-9]{3}-[A-Z0-9]{3}|[0-9]{4})\b/i) ?? text.match(/\b([0-9]{3}[ -]?[0-9]{3})\b[^\n]{0,40}\b(?:code|passcode|otp)\b/i);
  const all = [...text.matchAll(/(?<![\d$€£.,#/-])\b([0-9]{6,8})\b(?![\d.,/-])/g)].map(m => m[1]);
  const found = near?.[1] ?? (new Set(all).size === 1 ? all[0] : null);
  // A year is not a code.
  if (!found || /^(19|20)\d\d$/.test(found)) return null;
  // "123-456" is written so to be read, and its box takes the digits. In "4XK-9TQ" the line belongs to it.
  return /^[\d -]+$/.test(found) ? found.replace(/[ -]/g, "") : found;
}

const CODE_LASTS = 10 * 60000;
export const recentCode = (letters: Letter[], now = Date.now()) => {
  for (const letter of letters) {
    const code = now - letter.at < CODE_LASTS && codeIn(letter);
    if (code) return { code, letter };
  }
  return null;
};

const say = (site: string, unread: number, letters: Letter[], open: (letter: Letter) => Partial<Choice>): Report => {
  const found = recentCode(letters);
  return {
    site,
    ...(unread ? { tag: unread > 99 ? "99+" : String(unread) } : {}),
    ...(letters.length ? { items: letters.slice(0, 5).map(l => ({ id: l.id, title: l.from || l.subject, sub: l.from ? l.subject || l.text : l.text, ...open(l) })) } : { lines: [["Inbox", "all read"]] as [string, string][] }),
    ...(found ? { live: { title: found.code, sub: "Code from " + (found.letter.from || site), acts: [{ id: "code:" + found.code, name: "Fill in" }] } } : {}),
  };
};

/** Gmail keeps a feed of what is unread, as it has for twenty years. */
export function feedOf(xml: string): { count: number; letters: Letter[] } | null {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  if (doc.documentElement.localName !== "feed") return null;
  const of = (parent: Element | Document, name: string) => parent.getElementsByTagNameNS("*", name)[0];
  const text = (parent: Element | Document, name: string) => of(parent, name)?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const letters = [...doc.getElementsByTagNameNS("*", "entry")].map(entry => ({
    id: of(entry, "link")?.getAttribute("href")?.match(/[?&]message_id=([^&]+)/)?.[1] ?? text(entry, "id"),
    from: of(entry, "author") ? text(of(entry, "author"), "name") : "",
    subject: text(entry, "title"),
    text: cut(text(entry, "summary"), 300),
    at: Date.parse(text(entry, "issued") || text(entry, "modified")) || 0,
  }));
  return { count: Number(text(doc, "fullcount")) || letters.length, letters: letters.sort((a, b) => b.at - a.at) };
}

const slot = () => accountOf(location.href) ?? "0";
const post = async (account: string) => {
  const got = await ask(`https://mail.google.com/mail/u/${account}/feed/atom`);
  // Asked for an account that is not signed in, it may answer for another.
  if (got.status === 401 || got.status === 403 || (accountOf(got.url) ?? account) !== account) return null;
  if (got.status !== 200) throw new Error("the feed answered " + got.status);
  return feedOf(got.text);
};
const feed = kept(20000, () => post(slot()));
const gmailReport = (got: { count: number; letters: Letter[] }, account: string) => say("Gmail", got.count, got.letters, l => ({ url: `https://mail.google.com/mail/u/${account}/#inbox/${l.id}` }));

export type Post = { signedOut?: true; report?: Report };
/** The same for the host, from any page of the site: what a tab with this account would say if one were awake. */
export async function letters(account: string): Promise<Post> {
  const got = await post(account);
  return got ? { report: gmailReport(got, account) } : { signedOut: true };
}

export const gmail: Site = {
  name: "Gmail",
  at: url => url.hostname === "mail.google.com" && url.pathname.startsWith("/mail"),
  every: 20000,
  async read() {
    // The title changes the moment something arrives, so the feed is asked again then.
    const got = await feed(slot() + document.title.replace(/^[^(]*(\(\d[\d,.]*\))?.*$/s, "$1"));
    return got && gmailReport(got, slot());
  },
  acts: { open: id => void (location.hash = "#inbox/" + id) },
};

const count = (text: string) => Number(text.match(/\d[\d,.]*/)?.[0].replace(/[,.]/g, "")) || 0;

export const outlook: Site = {
  name: "Outlook",
  at: url => /^outlook\.(live|office|office365)\.com$|^outlook\.cloud\.microsoft$/.test(url.hostname) && url.pathname.startsWith("/mail"),
  every: 30000,
  read() {
    const rows = $$('[role="option"][aria-label]').filter(r => /^(unread|flagged unread)/i.test(r.getAttribute("aria-label")!));
    const inbox = $$('[role="treeitem"]').find(t => /^inbox/i.test(t.getAttribute("title") ?? words(t)));
    if (!inbox && !rows.length) return null;
    const letters = rows.slice(0, 5).map((row, i) => {
      const spans = $$("span[title], div[title]", row).map(e => words(e, 120)).filter(Boolean);
      return { id: row.dataset.convid ?? row.id ?? String(i), from: spans[0] ?? "", subject: spans[1] ?? "", text: words(row, 300), at: 0 };
    });
    return say("Outlook", inbox ? count((inbox.getAttribute("title") ?? "") + words(inbox)) : rows.length, letters, () => ({}));
  },
  acts: { open: id => $(`[data-convid="${CSS.escape(id)}"], #${CSS.escape(id)}`)?.click() },
};

export const yahooMail: Site = {
  name: "Yahoo Mail",
  at: url => url.hostname === "mail.yahoo.com" || url.hostname === "mail.aol.com",
  every: 30000,
  read() {
    const inbox = $('[data-test-folder-container="Inbox"], a[data-test-folder-name="Inbox"]');
    if (!inbox) return null;
    const rows = $$('a[data-test-id="message-list-item"][data-test-read="false"], [data-test-id="message-list-item"]:has([data-test-id="icon-btn-read"][aria-label*="unread" i])');
    const letters = rows.slice(0, 5).map((row, i) => ({ id: String(i), from: words($('[data-test-id="message-from"], [data-test-id="senders"]', row), 60), subject: words($('[data-test-id="message-subject"]', row), 120), text: words($('[data-test-id="snippet"]', row), 200), at: 0, href: (row as HTMLAnchorElement).href }));
    return say("Yahoo Mail", count(words($('[data-test-id="displayed-count"]', inbox) ?? inbox)), letters, l => ({ url: (l as any).href }));
  },
};
