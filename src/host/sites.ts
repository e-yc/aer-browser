// The sites' own frontends, from the host's side. Each page gets the same small
// program (src/sites), in a world of its own; this asks it what there is to say,
// passes that to the shell, and passes back what the person presses. It also
// keeps the lists that need no tab open: pull requests, mail, the calendar.
//
// Nothing read here leaves the machine. A site is asked for a list only once
// the person has used that site in Aer, and only for what the site would show
// them itself.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { Script } from "node:vm";
import type { Meeting, Report, Sky } from "../sites/types";
import type { Pull } from "../sites/github";
import type { Post } from "../sites/mail";
import { accountOf, bare, cut, day, gist } from "../sites/kit";
import { eventsOf } from "./calendar";

/** `drawn` is the shell's name for the tab, when its page is drawn by the computer's own web engine and not by Chromium. */
type Page = { target: string; session: string; url: string; title: string; drawn?: string };
/** Since when a page has said by itself what it says, whether what it says now is that, and when it came to its address. */
type Weight = { since: number; own: boolean; came: number };
type Said = { turn: number; report: Report | null; trouble?: string } & Weight;
/** Something Aer looks at again by itself, because the person asked it to. */
type Watched = {
  of: string;
  url: string;
  site: string;
  title: string;
  /** How it stands, as of when, and when to look again. */
  now: string;
  value?: number;
  at: number;
  next: number;
  every: number;
  /** What the person last saw of it, once Aer has looked. For a size chosen in the tab, the first look has yet to say. */
  saw?: { now: string; value?: number };
  unsure?: boolean;
  news?: string;
  over?: boolean;
  /** Whether a look has ever found it, since when looks have failed, and what the person was then told. */
  looked?: boolean;
  failing?: number;
  unread?: string;
};
export type Settings = { cards?: boolean; quietSites?: string[]; pulls?: boolean; calendars?: string[] };
type Around = {
  cdp: (method: string, params?: object, session?: string) => Promise<any>;
  listeners: Set<(method: string, params: any, session?: string) => void>;
  pages: Map<string, Page>;
  /** Which page is in front, by target, and which one shares the window with it. */
  front: () => string | null;
  beside: () => string | null;
  /** Has a page out of sight go on as if it were not, for as long as `who` has use for it. */
  attend: (page: Page, who: string, on: boolean) => Promise<void>;
  tell: (channel: string, payload: unknown) => void;
  /** Done once the person's own tools can be found. */
  surroundings: Promise<void>;
  /** Where Aer keeps its things. */
  data: string;
  /** The program for the pages, built from src/sites. */
  program: string;
  /** Runs something in a page the computer's own web engine draws, by the tab's name: only the shell can reach in there. */
  inDrawn: (tab: string, expression: string) => Promise<unknown>;
};

const WORLD = "aer";
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};
// A picture is fetched for a page, so neither the page nor whatever answers may
// send Aer to this machine or one beside it: it goes by https, or stays with
// the host it came from. As in any browser, https does not go back to http.
const fetchable = (address: string, from: string) => (from.startsWith("https:") ? address.replace(/^http:/, "https:") : address.startsWith("https:") || hostOf(address) === hostOf(from) ? address : "");
// What money a price is in. One in other money is neither higher nor lower.
const coin = (price: string) => price.replace(/[\d.,\s]/g, "");
const pause = (ms: number) => new Promise<void>(done => setTimeout(done, Math.max(0, ms)));
const under = (host: string, site: string) => host === site || host.endsWith("." + site);
const readJson = <T>(file: string, otherwise: T): T => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return otherwise;
  }
};

// What a page says is only as good as the page, so it is cut to size before
// the shell sees it, and only addresses of the web are passed on as addresses.
const text = (value: unknown, most: number) => (typeof value === "string" || typeof value === "number" ? String(value).slice(0, most) : undefined);
const address = (value: unknown) => (typeof value === "string" && /^https?:\/\//.test(value) ? value.slice(0, 4000) : undefined);
const list = (value: unknown, most: number): any[] => (Array.isArray(value) ? value.slice(0, most).filter(v => v && typeof v === "object") : []);
const acts = (value: unknown) => list(value, 4).map(a => ({ id: text(a.id, 300) ?? "", name: text(a.name, 40) ?? "", ...(a.on === undefined ? {} : { on: !!a.on }), ...(a.card ? { card: true } : {}), ...(a.go ? { go: true } : {}) }));
/** A model is drawn from its numbers, so it is taken only if every one of them can be. */
function model(raw: any): Report["model"] {
  const from = (n: unknown, least: number, most: number) => typeof n === "number" && n >= least && n <= most;
  if (raw?.on === "flight" || raw?.on === "parcel") return from(raw.at, 0, 1) ? { on: raw.on, at: raw.at } : undefined;
  if (raw?.on !== "weather" || !Array.isArray(raw.hours) || !Array.isArray(raw.sun)) return undefined;
  const hours = raw.hours.slice(0, 8), [rise, set] = raw.sun;
  const right = hours.length && hours.every((h: any) => Array.isArray(h) && from(h[0], 0, 24) && SKIES.includes(h[1])) && from(rise, 0, 24) && from(set, 0, 24) && rise < set;
  return right ? { on: "weather", hours: hours.map(([hour, sky]: [number, Sky]) => [hour, sky]), sun: [rise, set] } : undefined;
}
const SKIES: Sky[] = ["clear", "some", "clouds", "rain", "snow"];
export function tidy(raw: any): Report | null {
  if (!raw || typeof raw !== "object") return null;
  const kept: Report = {
    site: text(raw.site, 40) ?? "",
    state: raw.state === "busy" || raw.state === "wants" ? raw.state : undefined,
    since: Number(raw.since) || undefined,
    tag: text(raw.tag, 14),
    picture: address(raw.picture),
    lines: raw.lines && list(raw.lines, 8).map(l => [text(l[0], 60) ?? "", text(l[1], 120) ?? ""] as [string, string]),
    model: model(raw.model),
    said: text(raw.said, 600),
    items: raw.items && list(raw.items, 12).map(i => ({ id: text(i.id, 4000) ?? "", title: text(i.title, 160) ?? "", sub: text(i.sub, 120), url: address(i.url), ...(i.on ? { on: true } : {}) })),
    acts: raw.acts && acts(raw.acts),
    reply: text(raw.reply, 40),
    live: raw.live && { title: text(raw.live.title, 120) ?? "", sub: text(raw.live.sub, 120), until: Number(raw.live.until) || undefined, at: raw.live.at >= 0 && raw.live.at <= 1 ? Number(raw.live.at) : undefined, acts: raw.live.acts && acts(raw.live.acts) },
    call: raw.call && { title: text(raw.call.title, 120), microphone: raw.call.microphone, camera: raw.call.camera },
    meetings: raw.meetings && list(raw.meetings, 12).map(m => ({ id: text(m.id, 400) ?? "", title: text(m.title, 160) ?? "", start: Number(m.start) || 0, end: Number(m.end) || 0, where: text(m.where, 160), join: address(m.join), notes: text(m.notes, 400), act: text(m.act, 400) })),
    price: raw.price && { of: text(raw.price.of, 500) ?? "", value: Number(raw.price.value) || 0, text: text(raw.price.text, 30) ?? "" },
    follow: typeof raw.follow === "string" ? text(raw.follow, 120) || undefined : raw.follow == null ? undefined : !!raw.follow,
    light: raw.light ? true : undefined,
    trail: raw.trail ? true : undefined,
    wantsCode: raw.wantsCode ? true : undefined,
  };
  return JSON.parse(JSON.stringify(kept)) as Report;
}

// A card is kept to its own site: elsewhere its code is not even begun. It is
// told apart by that site's name, whatever it calls itself.
const asSite = (site: string, code: string) => `(() => {
  const here = location.hostname.replace(/^www\\./, "");
  if (here !== ${JSON.stringify(site)} && !here.endsWith(${JSON.stringify("." + site)})) return null;
  const { $, $$, words, cut, prose, shown, nameOf, button, press, write, wait, until, things, meta, ask, kept, clock, day, money, amount, tools, consult, use } = aerCards.kit;
  return { at: () => true, ...(${code}\n), name: ${JSON.stringify(site)} };
})()`;
/**
 * What keeps a card's code from being run, or nothing. It is pasted into the
 * frame above, and one that closed the frame's brackets would get out of it,
 * and onto every site. Code that stands by itself between brackets of either
 * kind closes none that it did not open.
 */
export function flawIn(site: string, code: string): string {
  try {
    for (const whole of ["(" + code + "\n)", "[" + code + "\n]", '"use strict";' + asSite(site, code)]) new Script(whole);
    return "";
  } catch (error) {
    return "the code is not one JavaScript object by itself: " + (error instanceof Error ? error.message : String(error));
  }
}

export function siteLayer({ cdp, listeners, pages: chromiums, front, beside, attend, tell, surroundings, data, program, inDrawn }: Around) {
  // A protected tab is a tab of Chromium's with an empty page, in whose place the computer's own engine shows the
  // site. Here it is a page like any other, under the same name, that stands at the site's address and is read
  // through the shell. Everything below takes it for the tab's page while it lasts.
  const drawn = new Map<string, Page>();
  const pages = {
    get: (target: string) => drawn.get(target) ?? chromiums.get(target),
    has: (target: string) => chromiums.has(target),
    values: () => [...chromiums.values()].map(page => drawn.get(page.target) ?? page),
  };
  // A restored tab can arrive before the shell has sent the person's settings.
  let settings: Settings = { cards: false };
  const reports = new Map<string, Report>(); // by target
  const turns = new Map<string, number>(); // the document each page is at, counted
  const frames = new Map<string, string>(); // each page's main frame
  const weight = new Map<string, Weight>(); // and what its word is worth

  // ---- frontends written for this person, kept as one file for each site

  const madeDir = path.join(data, "cards");
  const made = () => {
    const found: { site: string; code: string }[] = [];
    for (const file of fs.existsSync(madeDir) ? fs.readdirSync(madeDir) : []) {
      if (!file.endsWith(".js")) continue;
      const card = { site: file.slice(0, -3), code: fs.readFileSync(path.join(madeDir, file), "utf8") };
      // One that has been changed by hand since, say, must not take the others with it.
      const flaw = flawIn(card.site, card.code);
      if (flaw) console.error("aer card:", card.site, flaw);
      else found.push(card);
    }
    return found;
  };
  // A page that asks the browser for protected playback does so on its own side, where Aer's program is not.
  // These lines stand there and knock when an ask is granted or refused, under a word made for this run, which
  // Aer's program is told and no page knows. The key anyone may make is no protection, and is not counted.
  const word = "aer" + randomBytes(8).toString("hex");
  const KNOCKS = `(() => {
  const real = Navigator.prototype.requestMediaKeySystemAccess;
  if (!real) return;
  const knock = how => document.dispatchEvent(new Event(${JSON.stringify(word)} + how));
  Navigator.prototype.requestMediaKeySystemAccess = new Proxy(real, {
    apply(target, self, args) {
      const asked = Reflect.apply(target, self, args);
      if (!/clearkey/i.test(String(args[0]))) asked.then(() => knock("g"), () => knock("r"));
      return asked;
    },
  });
})()`;
  // Only where a tab can be handed to the computer's own engine is there anything to offer. Elsewhere no page is
  // touched for it.
  let knocking = false;
  const knock = (page: Page) => void cdp("Page.addScriptToEvaluateOnNewDocument", { source: KNOCKS, runImmediately: true }, page.session).catch(() => {});
  // The pages of the computer's own engine get the same program, handed to the browser by the shell.
  const programForDrawn = () => tell("site:program", whole());
  const whole = () => `globalThis.aerWord = ${JSON.stringify(word)};\n` + program + "\n;" + made().map(({ site, code }) => `try { globalThis.aerCards && ((card) => card && aerCards.add(${JSON.stringify(site)}, card))(${asSite(site, code)}); } catch (error) { console.debug("Aer card:", String(error)); }`).join("\n");

  // ---- one page after another

  const inWorld = async (page: Page, expression: string, more: object = {}) => {
    if (page.drawn) return inDrawn(page.drawn, expression);
    const frameId = frames.get(page.target);
    if (!frameId) throw new Error("the page is not ready");
    const { executionContextId } = await cdp("Page.createIsolatedWorld", { frameId, worldName: WORLD }, page.session);
    const done = await cdp("Runtime.evaluate", { expression, contextId: executionContextId, awaitPromise: true, returnByValue: true, ...more }, page.session);
    if (done.exceptionDetails) throw new Error(done.exceptionDetails.exception?.description?.split("\n")[0] ?? done.exceptionDetails.text);
    return done.result.value;
  };

  const scripts = new Map<string, string>(); // by session
  async function begin(page: Page) {
    try {
      // Both at once: the page goes on as soon as they are asked for.
      const [{ identifier }, { frameTree }] = await Promise.all([
        cdp("Page.addScriptToEvaluateOnNewDocument", { source: whole(), worldName: WORLD, runImmediately: true }, page.session),
        cdp("Page.getFrameTree", {}, page.session),
      ]);
      if (knocking) knock(page);
      scripts.set(page.session, identifier);
      // It has gone on meanwhile and said so, and is being followed from there.
      if (frames.has(page.target)) return;
      frames.set(page.target, frameTree.frame.id);
      // It may have been at its site since before Aer was listening.
      page.url = frameTree.frame.url;
      seen(page.url);
      // The browser's own pages have nothing to say, but the tab may go on from there.
      if (!/^(chrome|devtools)/.test(page.url)) void follow(page);
    } catch {
      // It closed while being asked.
    }
  }

  async function follow(page: Page) {
    const mine = (turns.get(page.target) ?? 0) + 1;
    turns.set(page.target, mine);
    const still = () => turns.get(page.target) === mine && pages.get(page.target) === page;
    // A change of settings starts a new follow, including for tabs that are already open.
    const readMail = hostOf(page.url) === "mail.google.com" && !quiet("mail.google.com");
    // What the last page said holds until this one has spoken, but not for long.
    const late = setTimeout(() => still() && put(page, null), 2500);
    // Should it be refused protected playback it asked for, the shell is told, and may offer the other engine.
    if (knocking && !page.drawn && /^https?:/.test(page.url))
      void inWorld(page, "globalThis.aerRefused?.()").then(
        refused => refused === true && still() && tell("site:refused", { target: page.target, url: page.url }),
        () => {},
      );
    try {
      for (let turn = 0, missed = 0; still(); ) {
        const said = (await inWorld(page, `globalThis.aerCards?.next(${turn}, ${readMail})`)) as Said | undefined;
        if (!still()) break;
        if (!said) {
          // Asked in the moment before the program had run in it, or a page it does not run in.
          if (++missed > 4) return put(page, null);
          await pause(250);
          continue;
        }
        clearTimeout(late);
        turn = said.turn;
        if (said.trouble) console.error("aer card:", said.trouble);
        weight.set(page.target, said);
        put(page, tidy(said.report));
      }
    } catch {
      // The page went, or moved on: the next one is followed afresh.
    } finally {
      if (!still()) clearTimeout(late);
    }
  }

  listeners.add((method, params, session) => {
    if (method === "Page.frameNavigated" && !params.frame.parentId) {
      const page = [...chromiums.values()].find(p => p.session === session);
      if (!page) return;
      // Of a protected tab this is Chromium's empty page moving: the page that is read is not that one.
      if (drawn.has(page.target)) return void frames.set(page.target, params.frame.id);
      frames.set(page.target, params.frame.id);
      page.url = params.frame.url;
      seen(page.url);
      void follow(page);
    }
    if (method === "Page.navigatedWithinDocument") {
      const page = [...chromiums.values()].find(p => p.session === session);
      if (page && !drawn.has(page.target) && frames.get(page.target) === params.frameId) seen(params.url);
    }
    if (method === "Page.screencastFrame" && watched && session === watched.session) {
      tell("card:picture", { target: watched.target, image: "data:image/jpeg;base64," + params.data });
      setTimeout(() => void cdp("Page.screencastFrameAck", { sessionId: params.sessionId }, session).catch(() => {}), 90);
    }
  });

  const quiet = (host: string) => settings.cards === false || (settings.quietSites ?? []).some(site => under(host, site));
  function put(page: Page, report: Report | null) {
    const next = quiet(hostOf(page.url)) ? null : report;
    const before = reports.get(page.target) ?? null;
    if (!next && !before) return;
    if (next?.picture) next.picture = fetchable(next.picture, page.url);
    const worth = weight.get(page.target);
    if (next?.price && worth?.own) compare(next, worth.came);
    if (next) reports.set(page.target, next);
    else reports.delete(page.target);
    if (next) offerWatch(page, next);
    say(page.target, next);
    if (next?.site === "GitHub" && before?.site === "GitHub" && JSON.stringify(next.lines) !== JSON.stringify(before.lines)) soon("pulls", 2000);
    if (next?.wantsCode && !before?.wantsCode) soon("mail", 0);
  }
  function say(target: string, report: Report | null) {
    const address = report?.picture;
    const data = address ? pictures.get(address) : undefined;
    tell("site:update", { target, report: report && { ...report, picture: data } });
    // The picture follows when it has been fetched.
    if (address && data === undefined) void picture(address).then(found => found && reports.get(target)?.picture === address && tell("site:update", { target, report: { ...reports.get(target), picture: found } }));
  }

  // The shell may load nothing itself, so its pictures come as data.
  const pictures = new Map<string, string>();
  async function picture(from: string): Promise<string> {
    pictures.set(from, "");
    try {
      const ask = (at: string) => fetch(at, { redirect: "manual", signal: AbortSignal.timeout(8000) });
      let got = await ask(from);
      for (let at = from, turns = 0; got.status >= 300 && got.status < 400 && turns < 5; turns++) {
        at = fetchable(new URL(got.headers.get("location") ?? "", at).href, at);
        got = await ask(at);
      }
      const type = (got.headers.get("content-type") ?? "").split(";")[0].trim();
      const bytes = got.ok && type.startsWith("image/") ? Buffer.from(await got.arrayBuffer()) : Buffer.alloc(0);
      if (bytes.length && bytes.length < 900_000) pictures.set(from, `data:${type};base64,${bytes.toString("base64")}`);
    } catch {
      // The card does without.
    }
    if (pictures.size > 60) pictures.delete(pictures.keys().next().value!);
    return pictures.get(from) ?? "";
  }

  // ---- prices, remembered so that a fall can be told

  const priceFile = path.join(data, "prices.json");
  type Seen = { first: number; text: string; at: number; last: number };
  const prices = readJson<Record<string, Seen>>(priceFile, {});
  let saving: NodeJS.Timeout | undefined;
  function compare(report: Report, came: number) {
    const { of, value, text } = report.price!;
    const now = Date.now();
    const before = prices[of];
    // What the same page said while it was still coming up is no earlier price, nor is one in other money.
    const known = before && coin(before.text) === coin(text) && !(before.at >= came && now - came < 60_000) ? before : undefined;
    if (known && known.first !== value) {
      const fell = value < known.first;
      report.lines = [...(report.lines ?? []), [day(known.at, now).replace(/^./, c => c.toUpperCase()), known.text]];
      if (fell) report.tag = "↓ " + text;
    }
    prices[of] = known ? { ...known, last: now } : { first: value, text, at: now, last: now };
    clearTimeout(saving);
    saving = setTimeout(() => {
      // Half a year without a look, and it is forgotten.
      const kept = Object.entries(prices).filter(([, p]) => now - p.last < 180 * 86400000).sort((a, b) => b[1].last - a[1].last).slice(0, 600);
      fs.writeFile(priceFile, JSON.stringify(Object.fromEntries(kept)), () => {});
    }, 1500);
  }

  // ---- a picture of a page out of sight, for as long as someone is looking at its card

  let watched: Page | null = null;
  function look(target: string | null) {
    if (watched && watched.target !== target) {
      void cdp("Page.stopScreencast", {}, watched.session).catch(() => {});
      void attend(watched, "card", false).catch(() => {});
      watched = null;
    }
    const page = target && target !== front() ? pages.get(target) : undefined;
    // Chromium can film its own pages only.
    if (!page || page.drawn || watched) return;
    watched = page;
    void attend(page, "card", true)
      .then(() => watched === page && cdp("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 520, maxHeight: 320 }, page.session))
      .catch(() => (watched = null));
  }

  // ---- lists that need no tab open

  const usedFile = path.join(data, "sites-used.json");
  // Of Gmail also which accounts, by the number each has in its addresses.
  const used = readJson<{ github?: boolean; gmail?: string[] }>(usedFile, {});
  function seen(url: string) {
    const noted = (list: Name) => {
      fs.writeFile(usedFile, JSON.stringify(used), () => {});
      soon(list, 4000);
    };
    if (hostOf(url) === "github.com" && !used.github) {
      used.github = true;
      noted("pulls");
    }
    const account = accountOf(url), accounts = used.gmail ?? [];
    if (account && !accounts.includes(account) && accounts.length < 6) {
      used.gmail = [...accounts, account];
      noted("mail");
    }
    const pull = url.match(/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/)?.[0];
    if (pull && !lists.pulls?.pulls.some(p => p.url === pull)) soon("pulls", 2500);
  }

  // Opens a page that no one sees, for as long as it takes to use it.
  async function unseen<T>(url: string, source: string, use: (page: Page) => Promise<T>, plain = false): Promise<T> {
    const { targetId } = await cdp("Target.createTarget", { url: "about:blank", hidden: true, background: true });
    try {
      const { sessionId } = await cdp("Target.attachToTarget", { targetId, flatten: true });
      const page: Page = { target: targetId, session: sessionId, url, title: "" };
      await cdp("Page.enable", {}, sessionId);
      // Nobody is at this page, and it is told so if it asks.
      await cdp("Emulation.setAutomationOverride", { enabled: true }, sessionId).catch(() => {});
      // A plain page forbids itself to ask for anything; this is Aer asking.
      if (plain) await cdp("Page.setBypassCSP", { enabled: true }, sessionId);
      await cdp("Page.addScriptToEvaluateOnNewDocument", { source, worldName: WORLD }, sessionId);
      const { frameId, errorText } = await cdp("Page.navigate", { url }, sessionId);
      if (errorText) throw new Error(errorText);
      frames.set(targetId, frameId);
      for (let i = 0; i < 60; i++) {
        if (await inWorld(page, `!!globalThis.aerCards && document.readyState !== "loading"`).catch(() => false)) break;
        await pause(200);
      }
      return await use(page);
    } finally {
      frames.delete(targetId);
      void cdp("Target.closeTarget", { targetId }).catch(() => {});
    }
  }
  // Asks a site for a list. The site's plainest page will do to ask from.
  const listIn = async <T>(page: Page, name: string, of = "") => (await inWorld(page, `aerCards.list(${JSON.stringify(name)}, ${JSON.stringify(of)})`)) as T;
  const hidden = <T>(origin: string, use: (page: Page) => Promise<T>) => unseen(origin + "/robots.txt", program, use, true);

  // ---- a price or a parcel the person asked Aer to keep an eye on

  const watchFile = path.join(data, "watching.json");
  const watching = readJson<Watched[]>(watchFile, []);
  const [HOUR, MINUTE] = [3600_000, 60_000];
  const sumOf = (report: Report) => ({ now: gist(report), value: report.price?.value });
  const everyOf = (report: Report) => (report.price ? 6 * HOUR : report.live ? 10 * MINUTE : 40 * MINUTE);
  const placeOf = (url: string, report: Report) => report.price?.of ?? bare(url);
  /** Whether a report says how a watched thing stands. The page may not have come that far, or have gone on to something else. */
  const tells = (w: Watched, report: Report) => (w.value === undefined ? report.site === w.site && (report.follow !== undefined || !!report.lines?.length) : report.price?.of === w.of);
  const watchedList = () => ({ things: watching.map(w => ({ of: w.of, url: w.url, site: w.site, title: w.title, now: w.now, ...(w.news ? { news: w.news } : {}), ...(w.unread ? { unread: w.unread } : {}) })) });
  function watchChanged() {
    fs.writeFile(watchFile, JSON.stringify(watching), () => {});
    tell("list:watching", watchedList());
  }
  // In every tab of the thing the button says the other thing now.
  function redraw(of: string) {
    for (const page of pages.values()) {
      const report = reports.get(page.target);
      if (report && placeOf(page.url, report) === of) void follow(page);
    }
  }
  function unwatch(w: Watched) {
    if (!watching.includes(w)) return;
    watching.splice(watching.indexOf(w), 1);
    redraw(w.of);
  }
  const hurry = Number(process.env.AER_WATCH_MS) || 0; // for the tests
  /** Notes how a watched thing stands now, and what about that is new to the person. What was new may be so no longer. */
  function compareWatched(w: Watched, report: Report) {
    const next = sumOf(report), every = everyOf(report);
    let saw = w.saw ?? { now: w.now, value: w.value };
    if (w.unsure || (next.value !== undefined && coin(next.now) !== coin(saw.now))) saw = next;
    // One that has ended without another word leaves what was new before. That no look can read it is still so.
    const news = next.value === undefined ? next.now !== saw.now && next.now : next.value < saw.value! && "Now " + next.now + ", was " + saw.now;
    if (next.now) Object.assign(w, next, { saw, news: news || (w.unread && w.news === w.unread ? w.news : undefined) });
    Object.assign(w, { at: Date.now(), next: Date.now() + (hurry || every), every, unsure: undefined, over: report.follow === false });
    if (w.over && !w.news) unwatch(w);
  }
  /** The person has seen what was new. One that has ended needs no more looking after. */
  function seenWatched(w: Watched) {
    delete w.news;
    delete w.saw;
    if (w.over) unwatch(w);
  }
  /** What is new is seen where the page before the person says it too, and not where that has stood open since before. */
  function seenThere(w: Watched): boolean {
    const said = [front(), beside()].some(target => {
      const [page, report] = [pages.get(target ?? ""), reports.get(target ?? "")];
      return !!page && !!report && placeOf(page.url, report) === w.of && gist(report) === w.now;
    });
    if (!said || !w.news || w.news === w.unread) return false;
    seenWatched(w);
    return true;
  }
  function offerWatch(page: Page, report: Report) {
    const of = placeOf(page.url, report);
    const known = watching.find(w => w.of === of);
    if (known && tells(known, report)) {
      const had = JSON.stringify(known);
      const { since, own } = weight.get(page.target)!;
      // News of the thing is only what the page has come to say by itself since the last look.
      if (own && since > known.at) compareWatched(known, report);
      seenThere(known);
      if (JSON.stringify(known) !== had) watchChanged();
    }
    if (report.price || report.follow) report.acts = [...(report.acts ?? []), { id: "aer:watch", name: known && watching.includes(known) ? "Stop watching" : "Watch" }];
  }
  async function turnWatch(page: Page) {
    const report = reports.get(page.target);
    if (!report) throw new Error("There is nothing here to watch");
    // The host hears of a title late or not at all, so the page is asked. What is unread there is no part of its name.
    const title = String((await inWorld(page, "document.title").catch(() => "")) || page.title).replace(/^\(\d+\+?\)\s*/, "");
    const of = placeOf(page.url, report);
    const known = watching.find(w => w.of === of);
    if (known) unwatch(known);
    else {
      if (watching.length >= 40) throw new Error("Aer watches 40 things at most. Stop watching one first");
      // The first look comes at once, as the tab may have stood open for hours. The price of a size
      // chosen in it is not one that looks will find, so there the first look says what to go by.
      const unsure = !!report.price && !weight.get(page.target)?.own;
      watching.push({ of, url: page.url, site: report.site, title: cut(title, 80), ...sumOf(report), at: Date.now(), next: 0, every: everyOf(report), ...(unsure ? { unsure } : {}) });
      redraw(of);
    }
    watchChanged();
  }
  async function lookAgain(w: Watched) {
    const began = Date.now();
    let trouble = "";
    const report = await unseen(w.url, whole(), async page => {
      const opened = Date.now();
      let last: Report | null = null, end = opened + (hurry ? 1_200 : 30_000);
      for (let turn = 0; Date.now() < end; ) {
        let said: Said | undefined;
        try {
          said = (await Promise.race([inWorld(page, `aerCards.next(${turn})`), pause(end - Date.now())])) as Said | undefined;
        } catch {
          // It went on to another address while it was being asked.
          turn = 0;
          await pause(300);
          continue;
        }
        if (!said) break;
        turn = said.turn;
        const report = tidy(said.report);
        if (!report || !tells(w, report)) continue;
        last = report;
        // A shop may put its price right a while after the page has opened, so what would be news has to stand for longer.
        end = Math.min(opened + 45_000, Date.now() + (gist(report) === w.now ? 3_000 : 12_000) / (hurry ? 4 : 1));
      }
      return last;
    }).catch(error => ((trouble = String(error)), null));
    if (!watching.includes(w)) return;
    if (report) {
      if (w.news === w.unread) delete w.news;
      Object.assign(w, { looked: true, failing: undefined, unread: undefined });
      // If a tab has spoken of it since this look set out, that is the newer word.
      if (w.at < began) compareWatched(w, report);
      seenThere(w);
    } else {
      // A site may be down for an hour, and this computer without a connection for days. Only what lasts
      // is worth telling, and then once. A page never found this way may be one that keeps others out.
      const offline = /net::ERR_(INTERNET|NETWORK|PROXY|TUNNEL)/.test(trouble), cutOff = /net::ERR_(NAME|ADDRESS|CONNECTION|TIMED_OUT|CERT|SSL)/.test(trouble);
      const long = hurry ? (cutOff ? Infinity : 4 * hurry) : cutOff ? 96 * HOUR : w.looked ? 20 * HOUR : 25 * MINUTE;
      if (!offline && !w.unread && began - (w.failing ??= began) > long) {
        w.unread = w.looked ? "Cannot be read for now" : "Can only be read in its tab";
        w.news ??= w.unread;
      }
      w.next = Date.now() + (hurry || (w.unread ? 24 * HOUR : Math.min(w.every, w.looked ? HOUR : 10 * MINUTE)));
    }
    watchChanged();
  }
  let lookingAgain = false;
  setInterval(async () => {
    const due = lookingAgain ? [] : watching.filter(w => !w.over && !quiet(hostOf(w.url)) && !(w.next > Date.now()));
    if (!due.length) return;
    lookingAgain = true;
    await lookAgain(due.sort((a, b) => a.next - b.next)[0]).finally(() => (lookingAgain = false));
  }, hurry || MINUTE).unref();
  // The sign-in may be in a space with logins of its own, which only a tab there has.
  const pullsInTabs = async (): Promise<{ pulls: Pull[]; signedOut?: true } | null> => {
    for (const page of pages.values()) {
      if (hostOf(page.url) !== "github.com" || !frames.has(page.target)) continue;
      const got = await listIn<{ pulls: Pull[]; signedOut?: true }>(page, "pulls").catch(() => null);
      if (got && !got.signedOut) return got;
    }
    return null;
  };

  // GitHub's own command, where the person has it and is signed in to it, is
  // the documented way to ask, and knows their pull requests whatever the
  // browser is signed in to.
  const QUESTION = `query { mine: search(query: "is:open is:pr archived:false author:@me sort:updated-desc", type: ISSUE, first: 12) { nodes { ...pull } } others: search(query: "is:open is:pr archived:false review-requested:@me sort:updated-desc", type: ISSUE, first: 8) { nodes { ...pull } } }
fragment pull on PullRequest { number title url isDraft updatedAt reviewDecision mergeable repository { nameWithOwner } author { login } commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } }`;
  const fromCommand = () =>
    new Promise<Pull[] | null>(done => {
      execFile(process.env.AER_GH || "gh", ["api", "graphql", "-f", "query=" + QUESTION], { timeout: 15000, windowsHide: true, maxBuffer: 4_000_000 }, (error, out) => {
        if (error) return done(null);
        try {
          const { data: answer } = JSON.parse(out);
          const CHECKS: Record<string, Pull["checks"]> = { SUCCESS: "passed", FAILURE: "failed", ERROR: "failed", PENDING: "running", EXPECTED: "running" };
          const REVIEW: Record<string, Pull["review"]> = { APPROVED: "approved", CHANGES_REQUESTED: "changes", REVIEW_REQUIRED: "waiting" };
          const shape = (p: any, mine: boolean): Pull => ({ id: p.repository.nameWithOwner + "#" + p.number, repo: p.repository.nameWithOwner, number: p.number, title: p.title, url: p.url, author: p.author?.login ?? "", draft: p.isDraft, updated: Date.parse(p.updatedAt) || 0, checks: CHECKS[p.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state], review: REVIEW[p.reviewDecision], ...(p.mergeable === "CONFLICTING" ? { note: "Conflicts with its base" } : {}), mine });
          const nodes = (part: any) => (part?.nodes ?? []).filter((p: any) => p?.number);
          const all = [...nodes(answer.mine).map((p: any) => shape(p, true)), ...nodes(answer.others).map((p: any) => shape(p, false))];
          done([...new Map(all.map((p: Pull) => [p.id, p])).values()]);
        } catch {
          done(null);
        }
      });
    });

  // Mail by account, as far as no awake tab of that account tells it.
  const lists: { pulls?: { pulls: Pull[]; signedOut?: true }; mail?: { accounts: Record<string, Report> }; calendar?: { meetings: Meeting[]; trouble?: string } } = {};
  const had = new Map<string, Meeting[]>(); // what each calendar last said, by its address
  // Asked again after this long, or sooner when something says there is news.
  const EVERY = { pulls: 180_000, mail: 120_000, calendar: 300_000 };
  type Name = keyof typeof EVERY;
  const refresh: Record<Name, () => Promise<void>> = {
    async pulls() {
      if (settings.pulls === false || settings.cards === false) return void (lists.pulls = { pulls: [] });
      if (!used.github) return;
      await surroundings;
      const told = await fromCommand();
      let got: { pulls: Pull[]; signedOut?: true } | null = told && { pulls: told };
      got ??= await hidden("https://github.com", page => listIn<{ pulls: Pull[]; signedOut?: true }>(page, "pulls"));
      if (got.signedOut) got = (await pullsInTabs()) ?? got;
      // What an agent was seen to make is shown even if GitHub will not say.
      const known = new Set(got.pulls.map(p => p.url));
      lists.pulls = { ...got, pulls: [...got.pulls, ...(got.signedOut ? mentioned.filter(p => !known.has(p.url)) : [])] };
    },
    async mail() {
      // A Gmail tab that is awake says it all itself.
      const awake = [...pages.values()].filter(p => reports.get(p.target)?.site === "Gmail").map(p => accountOf(p.url));
      const wanted = quiet("mail.google.com") ? [] : (used.gmail ?? []).filter(account => !awake.includes(account));
      const accounts: Record<string, Report> = {};
      if (wanted.length)
        await hidden("https://mail.google.com", async page => {
          for (const account of wanted) {
            // The site may have been silenced while the page or another account was loading.
            if (quiet("mail.google.com")) break;
            // One that does not answer this once still has what it had.
            const got = await listIn<Post>(page, "letters", account).catch(() => null);
            const report = got ? tidy(got.report) : lists.mail?.accounts[account];
            if (report) accounts[account] = report;
          }
        });
      // It may have been silenced while it was being asked.
      lists.mail = { accounts: quiet("mail.google.com") ? {} : accounts };
    },
    async calendar() {
      const from = settings.cards === false ? [] : (settings.calendars ?? []);
      const meetings: Meeting[] = [];
      let trouble = "";
      for (const url of had.keys()) if (!from.includes(url)) had.delete(url);
      for (const url of from) {
        try {
          const got = await fetch(url.trim().replace(/^webcal:/i, "https:"), { signal: AbortSignal.timeout(20000) });
          if (!got.ok) throw new Error("answered " + got.status);
          const written = await got.text();
          if (!/BEGIN:VCALENDAR/.test(written)) throw new Error("is not a calendar");
          had.set(url, eventsOf(written, Date.now() - 3600_000, Date.now() + 2 * 86400_000));
        } catch (error) {
          trouble = hostOf(url) + " " + (error instanceof Error ? error.message : String(error));
        }
        // One that does not answer this once still holds what it held.
        meetings.push(...(had.get(url) ?? []).filter(m => m.end > Date.now() - 3600_000));
      }
      lists.calendar = { meetings: meetings.sort((a, b) => a.start - b.start).slice(0, 12), ...(trouble ? { trouble } : {}) };
    },
  };
  const timers = new Map<Name, NodeJS.Timeout>();
  const running = new Set<Name>();
  function soon(name: Name, ms: number) {
    clearTimeout(timers.get(name));
    timers.set(
      name,
      setTimeout(() => {
        timers.delete(name);
        void ask(name);
      }, ms),
    );
  }
  async function ask(name: Name) {
    // What is being fetched was asked for before this wish, so it is fetched once more afterwards.
    if (running.has(name)) return soon(name, 300);
    running.add(name);
    try {
      const before = JSON.stringify(lists[name]);
      await refresh[name]();
      if (JSON.stringify(lists[name]) !== before) tell("list:" + name, lists[name] ?? null);
    } catch (error) {
      // A list that could not be fetched this time keeps what it had.
      console.error("aer list:", name, error instanceof Error ? error.message : error);
    } finally {
      running.delete(name);
      // While a page waits for a code the post is looked at every few seconds.
      const waiting = name === "mail" && !!reports.get(front() ?? "")?.wantsCode;
      if (!timers.has(name)) soon(name, waiting ? 5000 : EVERY[name]);
    }
  }

  // Pull requests seen in a terminal: an agent, or the person, just made one.
  const mentioned: Pull[] = [];
  function mention(output: string) {
    for (const [url, repo, number] of output.matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g)) {
      if (mentioned.some(p => p.url === url)) continue;
      mentioned.push({ id: repo + "#" + number, repo, number: Number(number), title: repo.split("/")[1] + " #" + number, url, author: "", draft: false, updated: Date.now(), mine: true });
      if (mentioned.length > 20) mentioned.shift();
      used.github = true;
      soon("pulls", 1200);
    }
  }

  // ---- what the shell asks

  async function act(target: string, id: string, value: string): Promise<{ trouble?: string; open?: string }> {
    const page = pages.get(target);
    if (!page) return { trouble: "That tab is not open" };
    try {
      if (id === "aer:watch") return await turnWatch(page), {};
      return (await inWorld(page, `aerCards.act(${JSON.stringify(id)}, ${JSON.stringify(value)})`, { userGesture: true })) ?? {};
    } catch (error) {
      const trouble = error instanceof Error ? error.message : String(error);
      // A press that leads to another page takes with it whoever would have answered.
      return /context was destroyed|navigated or closed|promise was collected/i.test(trouble) && pages.has(target) ? {} : { trouble };
    }
  }

  // ---- cards an agent writes, which the person keeps or does not

  const offers = new Map<string, { site: string; code: string; done: (kept: boolean | null) => void }>();
  const offerList = () => ({ offers: [...offers].map(([id, { site, code }]) => ({ id, site, code })) });
  const cardsList = () => ({ sites: made().map(m => m.site), ...offerList() });
  const cardsChanged = () => tell("list:cards", cardsList());

  // Puts a site's card into a page that is open: the one given, or the one that was kept, if any.
  const putCard = (page: Page, site: string, code = made().find(m => m.site === site)?.code) => inWorld(page, `aerCards.add(${JSON.stringify(site)}, ${code ? asSite(site, code) : "null"})`).catch(() => {});
  // What has changed is put into the pages that are open as well.
  const renew = (put: (page: Page) => unknown) =>
    Promise.all(
      [...pages.values()].map(async page => {
        // To a page of the other engine the shell gives the program, and it is run there at once.
        if (page.drawn) return void (await put(page));
        const old = scripts.get(page.session);
        if (!old) return;
        await cdp("Page.removeScriptToEvaluateOnNewDocument", { identifier: old }, page.session).catch(() => {});
        const added = await cdp("Page.addScriptToEvaluateOnNewDocument", { source: whole(), worldName: WORLD }, page.session).catch(() => null);
        if (added) scripts.set(page.session, added.identifier);
        await put(page);
      }),
    );
  const renewCard = (site: string) => (programForDrawn(), renew(page => under(hostOf(page.url), site) && putCard(page, site)));
  // A card on trial works in the one page it is tried on, until the person has
  // answered, or no more is heard of it for a while.
  const trials = new Map<string, { site: string; timer: NodeJS.Timeout }>(); // by target
  function endTrial(target: string) {
    const trial = trials.get(target);
    if (!trial) return;
    clearTimeout(trial.timer);
    trials.delete(target);
    const page = pages.get(target);
    if (page && under(hostOf(page.url), trial.site)) void putCard(page, trial.site);
  }

  return {
    begin,
    /** The browser can hand a tab to the computer's own engine: from now on a page that is refused protected playback is noticed. */
    noticing() {
      if (knocking) return;
      knocking = true;
      for (const page of chromiums.values()) {
        if (/^(chrome|devtools)/.test(page.url)) continue;
        knock(page);
        if (frames.has(page.target)) void follow(page);
      }
    },
    /** A tab's page is drawn by the computer's own engine now, at this address; or, with no address, by Chromium again. Told again when the page there has come. */
    drawnAt(target: string, tab: string, url: string | null) {
      const behind = chromiums.get(target);
      const was = drawn.get(target);
      if (!behind || (!url && !was)) return;
      if (!url) {
        drawn.delete(target);
        turns.set(target, (turns.get(target) ?? 0) + 1);
        if (reports.delete(target)) tell("site:update", { target, report: null });
        // Chromium's own page is the tab's again, and is read from where it stands.
        if (frames.has(target)) void follow(behind);
        return;
      }
      const page: Page = was ?? { ...behind, drawn: tab };
      Object.assign(page, { url, drawn: tab });
      drawn.set(target, page);
      seen(url);
      void follow(page);
    },
    /** The shell's name for the tab whose page the computer's own engine draws, or null where Chromium draws it. */
    drawnTab: (target: string) => drawn.get(target)?.drawn ?? null,
    /** And where that page is at. */
    drawnUrl: (target: string) => drawn.get(target)?.url ?? null,
    gone(target: string) {
      drawn.delete(target);
      turns.delete(target);
      frames.delete(target);
      weight.delete(target);
      clearTimeout(trials.get(target)?.timer);
      trials.delete(target);
      if (watched?.target === target) watched = null;
      // From now on its account is for the list to tell of.
      if (reports.get(target)?.site === "Gmail") soon("mail", 300);
      if (reports.delete(target)) tell("site:update", { target, report: null });
    },
    /** Everything known, for a shell that has just come up. */
    all() {
      programForDrawn();
      for (const [target, report] of reports) say(target, report);
      for (const name of Object.keys(lists) as Name[]) if (lists[name]) tell("list:" + name, lists[name]);
      tell("list:watching", watchedList());
      cardsChanged();
    },
    act,
    reportOf: (target: string) => reports.get(target) ?? null,
    look,
    /** A page that comes in front draws itself, and needs no picture on a card. What is new is seen if the page says it, and not where it has stood open since before. */
    fronted(target: string | null) {
      if (target === watched?.target) look(null);
      const [page, report] = [pages.get(target ?? ""), reports.get(target ?? "")];
      const known = page && report && watching.find(w => w.of === placeOf(page.url, report));
      if (known && seenThere(known)) watchChanged();
    },
    /** An agent is about to do something in a page, and what comes of it is not the page's own word. */
    async touched(target: string) {
      const page = pages.get(target);
      if (page) await inWorld(page, "globalThis.aerCards?.touch()").catch(() => {});
    },
    mention,
    refresh: (name: string) => name in EVERY && soon(name as Name, 0),
    set(next: Settings) {
      const before = JSON.stringify([settings.cards, settings.quietSites, settings.pulls, settings.calendars]);
      settings = next;
      if (JSON.stringify([next.cards, next.quietSites, next.pulls, next.calendars]) === before) return;
      for (const page of pages.values()) void follow(page);
      soon("calendar", 0);
      soon("pulls", 0);
      soon("mail", 500);
    },
    forget() {
      for (const key of Object.keys(prices)) delete prices[key];
      fs.rm(priceFile, { force: true }, () => {});
    },
    /** The person has seen what is new, or has had enough of it. */
    watched(url: string, stop: boolean) {
      const w = watching.find(w => w.url === url);
      if (!w) return;
      if (stop) unwatch(w);
      else seenWatched(w);
      watchChanged();
    },
    /** Runs a card that is being written, once, and says what it made of the page. The tab shows it too. */
    async tryOut(target: string, code: string): Promise<{ report: Report | null; acts?: string[]; trouble?: string; offers?: string[] }> {
      const page = pages.get(target);
      if (!page) throw new Error("that page is not open");
      const site = hostOf(page.url);
      const flaw = flawIn(site, code);
      if (flaw) return { report: null, trouble: flaw };
      const said = await inWorld(page, `(async () => { const card = ${asSite(site, code)}; const { tools, cut } = aerCards.kit; const all = await tools().catch(() => []); const also = all.length ? { offers: all.slice(0, 30).map(t => t.name + (t.reads ? " (only reads): " : ": ") + cut(t.description.replace(/\\s+/g, " "), 160)) } : {}; if (typeof card?.read !== "function") return { report: null, trouble: "there is no read()", ...also }; try { return { report: (await card.read()) ?? null, acts: Object.keys(card.acts ?? {}), ...also }; } catch (error) { return { report: null, trouble: String((error && error.stack) || error).split("\\n").slice(0, 3).join(" "), ...also }; } })()`);
      if (!said.trouble) {
        clearTimeout(trials.get(target)?.timer);
        trials.set(target, { site, timer: setTimeout(endTrial, 3 * MINUTE, target) });
        await putCard(page, site, code);
      }
      return { ...said, report: tidy(said.report) };
    },
    codeOf: (site: string) => made().find(m => m.site === site)?.code ?? null,
    /** Asks the person, in the sidebar, whether to keep a card tried on a page. Null if they never said. */
    offer(target: string, site: string, code: string): Promise<boolean | null> {
      return new Promise(done => {
        const id = "o" + Math.random().toString(36).slice(2, 10);
        const settle = (kept: boolean | null) => {
          if (!offers.delete(id)) return;
          clearTimeout(timer);
          cardsChanged();
          endTrial(target);
          done(kept);
        };
        // The tab goes on showing it for as long as the person is asked.
        clearTimeout(trials.get(target)?.timer);
        // Not longer than the request an agent waits with.
        const timer = setTimeout(settle, 4.5 * MINUTE, null);
        // A second try at the same site takes the place of the first.
        for (const old of [...offers.values()]) if (old.site === site) old.done(null);
        offers.set(id, { site, code, done: settle });
        cardsChanged();
      });
    },
    async answer(id: string, kept: boolean) {
      const offer = offers.get(id);
      if (!offer) return;
      if (kept) {
        fs.mkdirSync(madeDir, { recursive: true });
        fs.writeFileSync(path.join(madeDir, offer.site.replace(/[^\w.-]/g, "") + ".js"), offer.code);
        await renewCard(offer.site);
      }
      offer.done(kept);
    },
    async drop(site: string) {
      const file = path.join(madeDir, site.replace(/[^\w.-]/g, "") + ".js");
      if (!fs.existsSync(file)) return false;
      fs.unlinkSync(file);
      await renewCard(site);
      cardsChanged();
      return true;
    },
    /** Another program, from a newer build. The pages that are open go on with it where they stand. */
    async use(next: string) {
      if (next === program) return;
      program = next;
      await renew(async page => {
        // A card on trial is seen to its end first.
        if (trials.has(page.target) || !/^https?:/.test(page.url)) return;
        // In a page of the other engine the old one is ended here. The new one comes with the program the shell hands on.
        if (page.drawn) return void (await inWorld(page, "(globalThis.aerCards?.end?.(), delete globalThis.aerCards, 0)").catch(() => {}));
        await inWorld(page, `globalThis.aerCards?.end?.(); delete globalThis.aerCards; ${whole()}\n;0`).catch(() => {});
        void follow(page);
      });
      programForDrawn();
      for (const page of drawn.values()) void follow(page);
    },
  };
}
