// What the frontends have in common: finding things in a page the way a person
// would describe them, and doing things the way a person would do them.
import type { Report } from "./types";

export const $ = <E extends Element = HTMLElement>(selector: string, root: ParentNode = document) => root.querySelector<E>(selector);
export const $$ = <E extends Element = HTMLElement>(selector: string, root: ParentNode = document) => [...root.querySelectorAll<E>(selector)];

/** The words of an element, on one line, cut at a word if they run long. */
export function words(el: Element | null | undefined, most = 200): string {
  return cut((el?.textContent ?? "").replace(/\s+/g, " ").trim(), most);
}
export function cut(text: string, most: number): string {
  if (text.length <= most) return text;
  const at = text.lastIndexOf(" ", most);
  return text.slice(0, at > most * 0.6 ? at : most).replace(/[\s,;:.]+$/, "") + "…";
}

/** What an element says to a reader: its text with a space between blocks, without its buttons. Asks nothing of the layout. */
export function prose(el: Element | null | undefined): string {
  if (!el) return "";
  const out: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) return void out.push((node as Text).data);
    if (!(node instanceof Element) || /^(BUTTON|SCRIPT|STYLE|SVG|TEXTAREA|SELECT|TEMPLATE)$/i.test(node.tagName) || node.getAttribute("aria-hidden") === "true" || node.getAttribute("role") === "button") return;
    const block = /^(P|DIV|LI|UL|OL|H[1-6]|PRE|BLOCKQUOTE|TABLE|TR|TD|TH|BR|HR|SECTION|ARTICLE)$/.test(node.tagName);
    if (block) out.push(" ");
    for (const inner of node.childNodes) walk(inner);
    if (block) out.push(" ");
  };
  walk(el);
  return out.join("").replace(/\s+/g, " ").trim();
}

const SIGNS: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—", hellip: "…", deg: "°", frac12: "½", frac14: "¼", frac34: "¾" };
/** What a page's data says, without the marks of a page that some of it is full of all the same. */
export const plain = (value: unknown): string =>
  String(value ?? "")
    .replace(/<\/?[a-z][^<>]*>/gi, " ")
    .replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|(\w+));/gi, (all, ten, sixteen, name) => (name ? (SIGNS[name.toLowerCase()] ?? all) : String.fromCodePoint(ten ? Number(ten) : parseInt(sixteen, 16))))
    .replace(/\s+/g, " ")
    .trim();

/** Whether a person could see it, or could if they scrolled. */
export const shown = (el: Element | null): el is HTMLElement => !!el && (el as HTMLElement).checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getClientRects().length > 0;

/** What a button is called, by its label or else its words. */
export const nameOf = (el: Element) => (el.getAttribute("aria-label") ?? el.getAttribute("title") ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
export const button = (name: RegExp, root: ParentNode = document) => $$('button, [role="button"], input[type="submit"]', root).find(b => name.test(nameOf(b)) && shown(b)) ?? null;

export function press(el: Element | null) {
  if (!el) throw new Error("The button is not there");
  (el as HTMLElement).click();
}

/** What stands written in a page's box, without the words that only show while it is empty. */
export function writtenIn(box: HTMLElement | null): string {
  if (box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement) return box.value.trim();
  const copy = box?.cloneNode(true) as HTMLElement | undefined;
  for (const hint of copy?.querySelectorAll('[contenteditable="false"], [aria-hidden="true"], [data-slate-placeholder]') ?? []) hint.remove();
  return (copy?.textContent ?? "").replace(/[\s\u200b\ufeff]+/g, " ").trim();
}

/** Writes into a page's box as typing does, whether it is a field or a rich editor. */
export async function write(box: HTMLElement | null, text: string) {
  if (!box) throw new Error("There is nowhere to write");
  box.focus();
  if (box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement) {
    const proto = box instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(box, text);
    box.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    box.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    const range = document.createRange();
    range.selectNodeContents(box);
    const chosen = getSelection()!;
    chosen.removeAllRanges();
    chosen.addRange(range);
    document.execCommand("insertText", false, text);
  }
}

export const wait = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
/** Asks until there is an answer, or gives up. */
export async function until<T>(ask: () => T | null | undefined | false, ms = 3000): Promise<T | null> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(60)) {
    const got = ask();
    if (got) return got;
  }
  return null;
}

/** What a page says of itself in the web's common tongue (schema.org), by kind. */
type Thing = Record<string, any>;
let read = { from: "", things: [] as Thing[] };
export function things(...kinds: string[]): Thing[] {
  const scripts = $$('script[type="application/ld+json"]');
  const from = scripts.map(s => s.textContent).join("\n") + location.href;
  if (from !== read.from) {
    const found: Thing[] = [];
    const walk = (value: unknown, depth: number) => {
      if (!value || typeof value !== "object" || depth > 5) return;
      if (Array.isArray(value)) return value.forEach(v => walk(v, depth));
      const thing = value as Thing;
      if (thing["@type"]) found.push(thing);
      for (const key of ["@graph", "mainEntity", "hasVariant", "itemReviewed", "about"]) walk(thing[key], depth + 1);
    };
    for (const script of scripts) {
      try {
        walk(JSON.parse(script.textContent ?? ""), 0);
      } catch {
        // Some pages write it badly.
      }
    }
    read = { from, things: found };
  }
  return read.things.filter(t => [t["@type"]].flat().some(kind => kinds.includes(String(kind).replace(/^https?:\/\/schema\.org\//, ""))));
}
export const meta = (name: string) => $<HTMLMetaElement>(`meta[property="${name}"], meta[name="${name}"], meta[itemprop="${name}"]`)?.content.trim() ?? "";

// What an address carries only to say how someone came to it, or who they are.
const HOW = /^(utm_\w+|mc_[ce]id|_ga|_gl|gclid|gbraid|wbraid|dclid|fbclid|msclkid|ttclid|twclid|yclid|igsh|igshid|srsltid|ref|ref_\w*|referrer|usp|si|pp|feature|authuser|pli)$/i;
/** What an address names: two that name the same page or thing come out the same. */
export function bare(address: string): string {
  const url = new URL(address);
  for (const name of [...url.searchParams.keys()]) if (HOW.test(name)) url.searchParams.delete(name);
  url.searchParams.sort();
  // A mark within a page is no other page, but some sites keep all of the page there.
  const mark = url.hash.replace(/:~:.*$/, "");
  // A meeting's name is all in its path.
  return url.host.replace(/^www\./, "") + url.pathname.replace(/\/$/, "") + (url.hostname === "meet.google.com" ? "" : url.search) + (/[/=]/.test(mark) ? mark : "");
}
/** Which of the person's accounts a Gmail address is for, by its number. */
export const accountOf = (address: string) => (/^https:\/\/mail\.google\.com\//.test(address) ? (address.match(/\/mail\/u\/(\d+)/)?.[1] ?? "0") : null);

/** Whether an address is at one of these hosts, or under one. */
export const at = (...hosts: string[]) => (url: URL) => hosts.some(host => url.hostname === host || url.hostname.endsWith("." + host));

/** Asks the site itself for something, as its own page would, with whoever is signed in. */
export async function ask(path: string, headers: Record<string, string> = {}): Promise<{ status: number; text: string; url: string }> {
  const res = await fetch(path, { headers, credentials: "same-origin", signal: AbortSignal.timeout(12000) });
  return { status: res.status, text: await res.text(), url: res.url };
}

/** The runner's side of things: whether a button is being answered, and how to have the page read again. */
export const runner = { pressed: 0, again: () => {} };

/**
 * What a site offers programs by itself (WebMCP), where it does. It says what
 * its pages show in words made for the purpose, and outlasts any redesign.
 */
export type Tool = { name: string; description: string; input?: unknown; reads: boolean };
type Offered = { name: string; description: string; inputSchema?: unknown; annotations?: { readOnlyHint?: boolean } | null };
type Offers = EventTarget & { getTools(): Promise<Offered[]>; executeTool(tool: Offered, input: object): Promise<unknown> };
export const offers = () => (document as Document & { modelContext?: Offers }).modelContext;
const offered = async (name: string) => (await offers()?.getTools())?.find(t => t.name === name);
export const tools = async (): Promise<Tool[]> => ((await offers()?.getTools()) ?? []).map(t => ({ name: t.name, description: t.description, input: t.inputSchema, reads: !!t.annotations?.readOnlyHint }));

async function answer(tool: Offered, input: object): Promise<any> {
  let said: any = await offers()!.executeTool(tool, input);
  try {
    if (typeof said === "string") said = JSON.parse(said);
  } catch {
    // Plain words.
  }
  // Many answer the way a server for agents does, with the words in a wrapper.
  const text = Array.isArray(said?.content) ? said.content.map((c: any) => c?.text ?? "").join("\n") : "";
  if (said?.isError) throw new Error(cut(text || "The site could not do that", 160));
  return said?.structuredContent ?? (text || said);
}
/** Asks one of them that only reads. Null if the site does not offer it. */
export async function consult(name: string, input: object = {}): Promise<any> {
  const tool = await offered(name);
  if (!tool) return null;
  if (!tool.annotations?.readOnlyHint) throw new Error(name + " may do more than read: leave it to a button");
  return answer(tool, input);
}
/** Has one of them do something. Only for what the person pressed. */
export async function use(name: string, input: object = {}): Promise<any> {
  if (!runner.pressed) throw new Error("use() is for acts. read() may only consult()");
  const tool = await offered(name);
  if (!tool) throw new Error("The site does not offer that any more");
  return answer(tool, input);
}

/** An answer worth keeping for a while rather than asking again each time the page stirs. */
export function kept<T>(ms: number, get: () => Promise<T>) {
  let key = "";
  let at = 0;
  let value: T | null = null;
  let going: Promise<void> | null = null;
  return async (now: string): Promise<T | null> => {
    if (now !== key) {
      key = now;
      at = 0;
      value = null;
      going = null;
    }
    if (Date.now() - at > ms && !going) {
      going = get()
        .then(got => {
          if (now === key) value = got;
        })
        .catch(() => {})
        .finally(() => {
          at = Date.now();
          going = null;
        });
    }
    if (value === null && going) await going;
    return value;
  };
}

/** A date or a time as a person would say it of something near. */
export const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export function day(ms: number, now = Date.now()): string {
  const days = Math.round((new Date(ms).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return new Date(ms).toLocaleDateString([], days > 0 && days < 7 ? { weekday: "long" } : { month: "short", day: "numeric" });
}

/** A length of time as it is said: "45 min", "1 h 20 min". */
export const lasting = (minutes: number): string => [minutes >= 60 && Math.floor(minutes / 60) + " h", (minutes < 60 || minutes % 60) && (minutes % 60) + " min"].filter(Boolean).join(" ");
/** The minutes in a length of time written for programs: "PT1H15M", "P0Y0M0DT1H5M0.000S". */
export function minutesIn(length: unknown): number {
  const [, days = 0, hours = 0, minutes = 0, seconds = 0] = String(length ?? "").match(/^P(?:\d+Y)?(?:\d+M)?(?:([\d.]+)D)?(?:T(?:([\d.]+)H)?(?:([\d.]+)M)?(?:([\d.]+)S)?)?$/) ?? [];
  return Math.round(Number(days) * 1440 + Number(hours) * 60 + Number(minutes) + Number(seconds) / 60);
}

/** How a page stands in a few words, to tell whether that has changed. */
export const gist = (report: Report): string => report.price?.text ?? (typeof report.follow === "string" ? report.follow : undefined) ?? report.lines?.[0]?.[1] ?? report.tag ?? "";

/** Money as this person's own system writes it. */
export function money(value: number, currency?: string): string {
  try {
    if (currency) return new Intl.NumberFormat(undefined, { style: "currency", currency, minimumFractionDigits: value % 1 ? 2 : 0 }).format(value);
  } catch {
    // Not a currency anyone knows.
  }
  return String(value);
}
/** The number in a written price: "1.299,00 €" and "$1,299.00" are the same. Three digits after the last mark are taken for thousands. */
export function amount(text: string): number {
  const digits = (text.match(/\d[\d.,\s']*/)?.[0] ?? "").replace(/[\s']/g, "").replace(/[.,]+$/, "");
  const last = Math.max(digits.lastIndexOf("."), digits.lastIndexOf(","));
  const cents = last >= 0 && digits.length - last - 1 !== 3;
  return Number(cents ? digits.slice(0, last).replace(/[.,]/g, "") + "." + digits.slice(last + 1) : digits.replace(/[.,]/g, "")) || 0;
}
// Money no one gives change of, so a point in it is there for the thousands.
const WHOLE = /^(CLP|COP|CRC|HUF|IDR|IQD|ISK|JPY|KRW|PYG|UGX|VND|XAF|XOF)$/;
/** A number written for programs: with a point before the decimals, however many there are. Some shops write theirs for people all the same. */
export function figure(value: unknown, currency = ""): number {
  const text = String(value ?? "").trim();
  return /^\d+(\.\d+)?$/.test(text) && !(/\.\d{3}$/.test(text) && WHOLE.test(currency)) ? Number(text) : amount(text);
}
