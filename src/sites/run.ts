// Runs in every page, in a world of its own that the page's scripts cannot see
// or reach. It finds the frontend made for the site, asks it what there is to
// say whenever the page changes, and keeps the answer until the host asks.
import "./hole";
import "./go-on";
import "./refused";
import type { Report, Site } from "./types";
import { PRIVATE, SITES } from "./index";
import { pulls } from "./github";
import { gmail, letters } from "./mail";
import * as kit from "./kit";

type Said = {
  turn: number;
  report: Report | null;
  trouble?: string;
  /** Since when the page has said so by itself. One left open goes on saying what was so when it was loaded. */
  since: number;
  /** Whether what it says now is that, and not what came of a choice made in it, as of a size. */
  own: boolean;
  /** When it came to this address. */
  came: number;
};
type Done = { trouble?: string; open?: string };
declare global {
  var aerCards:
    | {
        /** The next report after the one numbered "turn", as soon as there is one. */
        next: (turn: number, readMail?: boolean) => Promise<Said>;
        act: (id: string, value: string) => Promise<Done>;
        /** Told before an agent does something here: what comes of that is not the page's own doing. */
        touch: () => void;
        /** Something the host wants from a site as a whole, or from one account there, with whoever is signed in. */
        list: (name: string, of: string) => Promise<unknown>;
        /** A frontend made for this person, by the site it is for; null when it is gone. These come before the ones Aer brings. */
        add: (site: string, made: Site | null) => void;
        /** The same from a newer build is about to take the place of all this. */
        end: () => void;
        kit: typeof kit;
      }
    | undefined;
}

const LISTS: Record<string, (of: string) => Promise<unknown>> = { pulls, letters };

// A box that waits for a code sent to the person.
const CODE = 'input[autocomplete~="one-time-code"], input[name*="otp" i], input[id*="otp" i], input[name*="verificationCode" i], input[id*="verification-code" i], input[name="totpPin"], input[name="app_otp"]';
const codeBox = () => kit.$$<HTMLInputElement>(CODE).find(field => !field.disabled && !field.readOnly && field.type !== "hidden" && kit.shown(field)) ?? null;
function enterCode(code: string) {
  const field = codeBox() ?? kit.$$<HTMLInputElement>("input").find(f => kit.shown(f) && /(^|[^a-z])(code|pin|token)([^a-z]|$)/i.test([f.name, f.id, f.placeholder, f.getAttribute("aria-label")].join(" ")) && !/zip|post|promo|coupon|country|area|gift/i.test([f.name, f.id, f.placeholder].join(" ")));
  if (!field) throw new Error("This page has no box for a code");
  // Some pages give each digit a box of its own.
  const boxes = kit.$$<HTMLInputElement>("input").filter(f => f.maxLength === 1 && kit.shown(f));
  if (field.maxLength === 1 && boxes.length >= code.length) for (const [i, digit] of [...code].entries()) void kit.write(boxes[i], digit);
  else void kit.write(field, code);
}

if (window === window.top && /^https?:$/.test(location.protocol) && !globalThis.aerCards) {
  let made: Site[] = [];
  let site: Site | null = null;
  // A page starts before the host asks for a report. Do not start polling the inbox
  // until it says so, even on a reload or a change of account within the same page.
  let readMail = false;
  let said: Said = { turn: 0, report: null, since: 0, own: false, came: 0 };
  let last: string | null = null;
  let waiting: ((said: Said) => void)[] = [];
  let timer = 0;
  let again = 0;
  let cost = 0;
  let readAt = -1e9;
  let reading = false;
  let missed = false;

  // How the page stands, in the words that are compared. They are its own
  // unless they came within moments of someone touching the page: then they
  // may come of a choice, as of a size. The first words are always its own.
  let stands = { of: "", came: 0, since: 0, now: "", own: "", before: "" };
  let [address, came, touched] = [location.href, performance.timeOrigin, -Infinity];
  const touch = () => void (touched = Date.now());
  for (const kind of ["pointerdown", "keydown", "input"]) addEventListener(kind, event => event.isTrusted && touch(), { capture: true, passive: true });
  function weigh(report: Report | null) {
    const now = Date.now();
    if (location.href !== address) {
      [address, came] = [location.href, now];
      setTimeout(look, 4200);
    }
    const words = report?.price ? String(report.price.value) : report ? kit.gist(report) : "";
    if (!words) return { since: 0, own: false, came };
    const of = report!.price?.of ?? kit.bare(address);
    if (of !== stands.of) stands = { of, came, since: 0, now: "", own: "", before: stands.came === came ? "" : stands.now };
    // Where a site goes on without loading a page, the words of the one before may be standing there still.
    if (!stands.own && words === stands.before && now - came < 4000) return { since: 0, own: false, came };
    if (words !== stands.now) {
      if (!stands.own || now - touched > 10_000) Object.assign(stands, { since: stands.own ? now : came, own: words });
      stands.now = words;
    }
    return { since: stands.since, own: words === stands.own, came };
  }

  const say = (report: Report | null, trouble?: string) => {
    const weight = weigh(report);
    const text = JSON.stringify([report, weight.own]) + (trouble ?? "");
    if (text === last) return;
    last = text;
    said = { turn: said.turn + 1, report, trouble, ...weight };
    const told = waiting;
    waiting = [];
    for (const tell of told) tell(said);
  };

  let over = false;
  async function look() {
    if (over) return;
    clearTimeout(timer);
    clearTimeout(again);
    timer = 0;
    // What changes while a slow answer is awaited is read when it has come.
    if (reading) return void (missed = true);
    reading = true;
    missed = false;
    const began = performance.now();
    let report: Report | null = null;
    let trouble: string | undefined;
    const of = site;
    try {
      report = of ? await of.read() : null;
    } catch (error) {
      trouble = of!.name + ": " + (error instanceof Error ? error.message : String(error));
    }
    if (codeBox()) report = { light: true, ...(report ?? { site: "Code" }), wantsCode: true };
    readAt = performance.now();
    // Time spent waiting for the site to answer is not time taken from the page.
    cost = Math.min(readAt - began, 40);
    reading = false;
    if (of !== site) return void look();
    say(report, trouble);
    if (missed) stir();
    if (site?.every) again = window.setTimeout(look, site.every);
  }

  // A busy page changes many times a second. It is read at most four times a
  // second, and less often the longer a reading takes. The clock is looked at
  // here because timers of pages out of sight run late, and changes do not.
  function stir() {
    const rest = Math.max(site ? 250 : 1500, cost * 25) - (performance.now() - readAt);
    if (rest <= 0) void look();
    else if (!timer) timer = window.setTimeout(look, Math.max(60, rest));
  }
  const watcher = new MutationObserver(stir);

  // A site that changes page without loading one is looked at afresh.
  function settle() {
    const url = new URL(location.href);
    site = PRIVATE(url) ? null : ([...made, ...SITES].find(s => s.at(url)) ?? null);
    if (site === gmail && !readMail) site = null;
    void look();
  }

  globalThis.aerCards = {
    next(turn, mail = false) {
      if (mail !== readMail) {
        readMail = mail;
        // Choosing the reader anew clears its timer and discards a read still in flight.
        if (begun && gmail.at(new URL(location.href))) settle();
      }
      return said.turn > turn ? Promise.resolve(said) : new Promise(done => waiting.push(done));
    },
    async act(id, value) {
      const act = id === "aer:code" ? enterCode : site?.acts?.[id];
      if (!act) return { trouble: "This page does not do that any more" };
      touch();
      kit.runner.pressed++;
      try {
        const open = await act(value);
        stir();
        return typeof open === "string" && /^https?:/.test(open) ? { open } : {};
      } catch (error) {
        return { trouble: error instanceof Error ? error.message : String(error) };
      } finally {
        kit.runner.pressed--;
      }
    },
    touch,
    list: (name, of) => LISTS[name]?.(of) ?? Promise.resolve(null),
    add(name, frontend) {
      // The one for a part of a site comes before the one for all of it.
      made = [...made.filter(s => s.name !== name), ...(frontend ? [frontend] : [])].sort((a, b) => b.name.length - a.name.length);
      if (begun) settle();
    },
    end() {
      over = true;
      watcher.disconnect();
      clearTimeout(timer);
      clearTimeout(again);
    },
    kit,
  };

  // As soon as the page has been read in, or a moment later if something in it
  // is slow to come: its scripts can hold back every event for many seconds.
  let begun = false;
  const start = () => {
    if (begun || !document.body) return;
    begun = true;
    watcher.observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["aria-label", "aria-pressed", "aria-busy", "aria-checked", "data-is-streaming", "data-is-muted", "data-value", "value", "disabled"] });
    settle();
    (window as any).navigation?.addEventListener("navigatesuccess", settle);
    addEventListener("popstate", settle);
    addEventListener("load", stir);
    // The mark of the part being read moves as the page does.
    addEventListener("scrollend", stir);
    // A page offers its tools when its own scripts get to it.
    kit.offers()?.addEventListener("toolchange", stir);
    kit.runner.again = stir;
  };
  if (document.readyState === "loading") {
    document.addEventListener("readystatechange", start);
    setTimeout(start, 1500);
  } else start();
}
