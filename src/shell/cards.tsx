// What is under way, kept in sight: what plays, the call the person is in, the
// meeting about to begin, an answer still being written. The engine says what
// each tab plays, and the site's own frontend (src/sites) says the rest. This
// keeps what they said and draws it, always in the same way: a card at the
// foot of the sidebar for what is under way, a panel under a tab's row for
// what its page has to say, and a word at the row's end. A card under the hand
// opens, and has then what its row has no room for: the whole of what plays
// and the rest of its buttons, a picture of the call, what a page says.
import type * as preact from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Pull } from "../sites/github";
import { accountOf, bare, clock, gist } from "../sites/kit";
import { timeLeft } from "./begun";
import type { Act, Choice, Live as Thing, Meeting, Model, Report, Sky } from "../sites/types";

// What a tab's page may let the shell do. `seconds` goes with the seeking ones:
// the place to go to for seek-to and scrub-to, and how far for the other two.
export type MediaAction =
  | "play" | "pause" | "stop" | "previous-track" | "next-track"
  | "seek-backward" | "seek-forward" | "seek-to" | "scrub-to" | "skip-ad"
  | "enter-picture-in-picture" | "exit-picture-in-picture"
  | "toggle-microphone" | "toggle-camera" | "hang-up" | "previous-slide" | "next-slide";
// What a tab is playing, or the call it is in.
export type Media = {
  capturing: ("microphone" | "camera" | "screen")[]; // what the page has open, whatever it says
  // The rest is missing for a page that only listens or films.
  playing?: boolean;
  controllable?: boolean; // whether it can be paused: a call cannot, nor a sound of a few seconds
  title?: string;
  artist?: string;
  album?: string;
  site?: string;
  artwork?: string; // as data, or empty
  video?: boolean;
  floating?: boolean; // in a window of its own
  can?: MediaAction[]; // what mediaAct would do now
  microphone?: boolean; // on or off, for a page that says
  camera?: boolean;
  // Where it is, in seconds as of when it was told; the shell moves it along by
  // itself at `rate` until told otherwise. There is no duration when live.
  live?: boolean;
  position?: number;
  duration?: number;
  rate?: number;
};

type Tab = { id: string; url: string; title: string; name?: string; favicon?: string; loaded?: boolean; muted?: boolean };
type MenuItem = { id?: string; label?: string; separator?: boolean };
type Lists = {
  pulls?: { pulls: Pull[]; signedOut?: true } | null;
  /** For each Gmail account that no awake tab speaks for. */
  mail?: { accounts: Record<string, Report> } | null;
  calendar?: { meetings: Meeting[]; trouble?: string } | null;
  /** What Aer looks at again by itself, with what is new about each. */
  watching?: { things: Watched[] } | null;
  /** The sites with a card an agent wrote, and those offered now. */
  cards?: { sites: string[]; offers: Offer[] } | null;
};
/** Something Aer looks at again now and then: what is new about it, and what to say if it cannot be read any more. */
type Watched = { of: string; url: string; site: string; title: string; now: string; news?: string; unread?: string };
type Offer = { id: string; site: string; code: string };
type Heard = Media & { at: number; paused?: number }; // when it was told, and since when it has been paused
/** How long a card of something playing is kept as it was when its tab has nothing to work any more. Between two songs a site puts its player away and has the next one in it a moment later, about half a second with YouTube Music; one that is over stays this long and then goes. */
const BETWEEN = 2500;

declare const aer: {
  onMedia(handler: (update: { id: string; media: Media | null }) => void): () => void;
  askMedia(): void;
  mediaAct(id: string, action: MediaAction, seconds?: number): void;
  onSite(handler: (update: { id: string; report: Report | null }) => void): () => void;
  askSites(): void;
  siteAct(id: string, act: string, value?: string): Promise<{ trouble?: string; open?: string } | null>;
  onPulls(handler: (list: Lists["pulls"]) => void): () => void;
  onMail(handler: (list: Lists["mail"]) => void): () => void;
  onCalendar(handler: (list: Lists["calendar"]) => void): () => void;
  onWatching(handler: (list: Lists["watching"]) => void): () => void;
  watchSeen(url: string, stop?: boolean): void;
  onCards(handler: (list: Lists["cards"]) => void): () => void;
  answerCard(id: string, keep: boolean): void;
  refreshList(name: "pulls" | "mail" | "calendar"): void;
  lookAt(id: string | null): void;
  onCardPicture(handler: (picture: { id: string; image: string }) => void): () => void;
  command(id: string, command: "toggle-mute" | "reload"): Promise<void>;
  copyText(text: string): void;
};

export function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}
export const samePage = (a: string, b: string) => {
  try {
    return bare(a) === bare(b);
  } catch {
    return false;
  }
};

export function Icon({ d, box = 12 }: { d: string; box?: number }) {
  return (
    <svg aria-hidden="true" width={box} height={box} viewBox={`0 0 ${box} ${box}`} fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">
      <path d={d} />
    </svg>
  );
}

// ---- what a tab's title gives away

// Sites put a number before their name when something is unread. A film may be
// called "(500) Days of Summer", so a number counts as one only once the same
// title has been seen without it, or with another.
const COUNT = /^\s*[([](\d[\d.,]*\+?)[)\]]\s*(.+)$/;
// "45% · Exporting". Prices are also off by a percentage, so only one that
// keeps growing is taken for progress.
const PERCENT = /(?:^|[^\d.,])(\d{1,3})(?:[.,]\d+)?\s?%/;

// ---- everything that has been said, by tab

/** What of a tag fits where there is little room: about four characters. Of a price that fell, only that it did. */
export const brief = (tag = "") => {
  const text = tag.replace(/\s/g, "");
  return text.startsWith("↓") ? "↓" : text.length <= 4 ? text : "";
};

export type Sites = ReturnType<typeof useSites>;
/** `peek` is a page that is open and not yet a tab; `apart` says whether a tab has logins of its own, which the host's lists are not made with. */
export function useSites(tabs: Tab[], peek: string | undefined, apart: (tab: Tab) => boolean, callFor: (id: string) => void, callOff: (id: string) => void) {
  const kept = useRef({
    reports: new Map<string, Report>(),
    media: new Map<string, Heard>(),
    // The song a muted tab was playing: Chromium stops telling of it.
    before: new Map<string, Heard>(),
    trails: new Map<string, Report>(),
    lists: {} as Lists,
    calls: new Map<string, number>(), // when each call was first seen
    titles: new Map<string, { rest: string; count: string; sure: boolean }>(),
    progress: new Map<string, { percent: number; rises: number }>(),
  }).current;
  const [, draw] = useState(0);
  const changed = () => draw(n => n + 1);
  const latest = useRef({ tabs, callFor, callOff });
  latest.current = { tabs, callFor, callOff };
  // The tabs whose card is kept as it was for a moment: what each was last told, and the end of the wait.
  const between = useRef(new Map<string, { told: Media | null; timer: ReturnType<typeof setTimeout> }>()).current;

  // Work that ends while no one is looking wants a look, as a terminal's does.
  const ended = (id: string) => latest.current.tabs.some(t => t.id === id && t.loaded) && latest.current.callFor(id);

  useEffect(() => {
    const off = [
      aer.onSite(({ id, report }) => {
        const before = kept.reports.get(id);
        if (report) kept.reports.set(id, report);
        else kept.reports.delete(id);
        if (report?.trail) kept.trails.set(id, report);
        if ((before?.state === "busy" && report?.state !== "busy") || (report?.state === "wants" && before?.state !== "wants")) ended(id);
        // Asked something new, it no longer wants a look for what it said before.
        if (report?.state === "busy" && before?.state !== "busy") latest.current.callOff(id);
        changed();
      }),
      aer.onMedia(({ id, media }) => {
        const hear = (media: Media | null) => {
          const before = kept.media.get(id);
          if (media) {
            const now = Date.now();
            kept.media.set(id, { ...media, at: now, paused: media.playing ? undefined : (before?.paused ?? now) });
            kept.before.delete(id);
          } else {
            kept.media.delete(id);
            if (before?.controllable && before.playing) kept.before.set(id, before);
          }
          changed();
        };
        // A card stands for something that can be worked. Told that there is no such thing in the tab any more, it
        // does not go at once: the next song may be a moment away, and a card that left and came back with every
        // song would flicker. What is told meanwhile is kept, and holds if nothing to work has come by the end.
        const waiting = between.get(id);
        const works = !!media?.controllable || !!media?.capturing.length;
        if (works || !waiting) {
          clearTimeout(waiting?.timer);
          between.delete(id);
          const shown = kept.media.get(id);
          if (works || !shown?.controllable || shown.capturing.length) return hear(media);
          const timer = setTimeout(() => {
            const last = between.get(id);
            between.delete(id);
            if (last) hear(last.told);
          }, BETWEEN);
          return void between.set(id, { told: media, timer });
        }
        waiting.told = media;
      }),
      ...(["pulls", "mail", "calendar", "watching", "cards"] as const).map(name =>
        ({ pulls: aer.onPulls, mail: aer.onMail, calendar: aer.onCalendar, watching: aer.onWatching, cards: aer.onCards })[name]((list: any) => {
          kept.lists[name] = list;
          changed();
        }),
      ),
    ];
    aer.askMedia();
    aer.askSites();
    return () => {
      off.forEach(stop => stop());
      for (const { timer } of between.values()) clearTimeout(timer);
      between.clear();
    };
  }, []);

  // What the titles say, and tidying up after tabs that have closed.
  useEffect(() => {
    let news = false;
    for (const tab of tabs) {
      const [, count = "", rest = tab.title.trim()] = tab.title.match(COUNT) ?? [];
      const known = kept.titles.get(tab.id);
      if (!known || known.rest !== rest || known.count !== count) {
        const sure = !!known && known.rest === rest;
        kept.titles.set(tab.id, { rest, count, sure });
        news ||= sure;
      }
      const percent = Number(tab.title.match(PERCENT)?.[1] ?? NaN);
      const going = kept.progress.get(tab.id);
      if (percent >= 0 && percent < 100) {
        if (!going || percent < going.percent) kept.progress.set(tab.id, { percent, rises: 0 });
        else if (percent > going.percent) {
          kept.progress.set(tab.id, { percent, rises: going.rises + 1 });
          news = true;
        }
      } else if (going) {
        kept.progress.delete(tab.id);
        if (going.rises > 1) {
          ended(tab.id);
          news = true;
        }
      }
    }
    const open = new Set([...tabs.map(t => t.id), peek]);
    for (const map of [kept.reports, kept.media, kept.before, kept.trails, kept.titles, kept.progress, drafts] as Map<string, unknown>[]) for (const id of map.keys()) if (!open.has(id)) map.delete(id);
    // A tab that has closed is waited for no longer.
    for (const [id, { timer }] of between) if (!open.has(id)) (clearTimeout(timer), between.delete(id));
    if (news) changed();
  }, [tabs, peek]);

  return {
    kept,
    lists: kept.lists,
    /** What a tab's page says, or for a sleeping Gmail tab what the host has heard of its account. */
    reportOf(tab: Tab): Report | undefined {
      const report = kept.reports.get(tab.id);
      if (!apart(tab)) return report ?? kept.lists.mail?.accounts[accountOf(tab.url) ?? ""];
      // Aer looks at things with the logins the other spaces share, so here there is nothing to press Watch for.
      return report?.acts?.some(a => a.id === "aer:watch") ? { ...report, acts: report.acts.filter(a => a.id !== "aer:watch") } : report;
    },
    /** The search a tab came through, while it is still at one of its results. */
    trailOf(tab: Tab): Report | undefined {
      const trail = kept.trails.get(tab.id);
      if (!trail || kept.reports.get(tab.id)?.trail) return undefined;
      const items = trail.items ?? [];
      const find = (same: (url: string) => boolean) => items.findIndex(i => i.url && same(i.url));
      // The result itself, or where it led on to.
      const near = [find(url => samePage(url, tab.url)), find(url => samePage(url.replace(/[?#].*/, ""), tab.url.replace(/[?#].*/, ""))), find(url => hostOf(url) === hostOf(tab.url))].find(n => n >= 0);
      return near === undefined ? undefined : { ...trail, items: items.map((item, n) => ({ ...item, on: n === near })) };
    },
    /** A tab's title without the count in front of it. */
    titleOf(tab: Tab): string {
      const known = kept.titles.get(tab.id);
      return known?.sure && tab.title.trim().endsWith(known.rest) ? known.rest : tab.title;
    },
    /** The word at the end of a tab's row. */
    tagOf(tab: Tab, report = kept.reports.get(tab.id)): string {
      if (report?.tag) return report.tag;
      const progress = kept.progress.get(tab.id);
      if (progress && progress.rises > 1) return progress.percent + "%";
      const known = kept.titles.get(tab.id);
      return known?.sure && tab.title.trim().endsWith(known.rest) ? known.count : "";
    },
    busy: (id: string) => kept.reports.get(id)?.state === "busy" || (kept.progress.get(id)?.rises ?? 0) > 1,
    /** Everything in the person's calendars that is still to come today and tomorrow, in order. */
    meetings(now = Date.now()): (Meeting & { tab?: string })[] {
      const all: (Meeting & { tab?: string })[] = [...(kept.lists.calendar?.meetings ?? [])];
      for (const [tab, report] of kept.reports) for (const meeting of report.meetings ?? []) all.push({ ...meeting, tab });
      const once = new Map<string, Meeting & { tab?: string }>();
      for (const meeting of all) {
        const key = meeting.start + meeting.title.toLowerCase().trim();
        const known = once.get(key);
        // The same meeting from two places: the way in may be known to only one of them.
        once.set(key, known ? { ...meeting, ...known, join: known.join ?? meeting.join, notes: known.notes ?? meeting.notes, tab: known.tab ?? meeting.tab, act: known.act ?? meeting.act } : meeting);
      }
      return [...once.values()].filter(m => m.end > now).sort((a, b) => a.start - b.start);
    },
    changed,
  };
}

// ---- small things the cards are made of

const G: Record<string, string> = {
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
  pause: '<path d="M9 6v12M15 6v12"/>',
  previous: '<path d="M18 6.5v11L9.5 12zM6.5 6.5v11"/>',
  next: '<path d="M6 6.5v11l8.5-5.5zM17.5 6.5v11"/>',
  back: '<path d="M4 5v4.500h4.500M4.400 9.500A8 8 0 1 1 4 13.500"/>',
  ahead: '<path d="M20 5v4.500h-4.500M19.600 9.500A8 8 0 1 0 20 13.500"/>',
  out: '<path d="M20.500 10.500V6.500A1.500 1.500 0 0 0 19 5H5a1.500 1.500 0 0 0-1.500 1.500v9A1.500 1.500 0 0 0 5 17h5M13 12.500h7.500v6H13z"/>',
  in: '<path d="M20.500 13.500V6.500A1.500 1.500 0 0 0 19 5H5a1.500 1.500 0 0 0-1.500 1.500v9A1.500 1.500 0 0 0 5 17h8M20 19l-4-4M16 18.500V15h3.500"/>',
  leave: '<path d="M3 14.300c0-1.100.400-2.100 1.300-2.800C6.300 10 9 9.200 12 9.200s5.700.800 7.700 2.300c.900.700 1.300 1.700 1.300 2.800v1.100c0 .700-.600 1.200-1.300 1l-2.900-.600c-.500-.100-.900-.500-.900-1v-1.500c-1.200-.400-2.500-.600-3.900-.600s-2.700.200-3.900.600v1.500c0 .500-.400.900-.900 1l-2.900.600c-.700.200-1.300-.300-1.300-1z"/>',
  microphone: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v1c0 3.900 3.100 7 7 7s7-3.100 7-7v-1M12 18v4M9 22h6"/>',
  camera: '<path d="M4.500 6h9A1.500 1.500 0 0 1 15 7.500v9a1.500 1.500 0 0 1-1.500 1.500h-9A1.500 1.500 0 0 1 3 16.500v-9A1.500 1.500 0 0 1 4.500 6zM15 10.500l6-3.200v9.400l-6-3.200"/>',
  sound: '<path d="M4 9.500h3.500L12 5.500v13L7.500 14.500H4zM15.500 9a4.200 4.200 0 0 1 0 6"/>',
  cross: '<path d="M6.500 6.500l11 11M17.500 6.500l-11 11"/>',
  key: '<path d="M10.700 13.300a4.200 4.200 0 1 1-6-0.100 4.200 4.200 0 0 1 6 0.100zM10.600 13.300L19.500 4.500M16 8l3 3"/>',
  // The sky at an hour: clear by day and by night, with some cloud, covered, raining, snowing.
  clear: '<circle cx="12" cy="12" r="4.200"/><path d="M12 2.500v2.200M12 19.300v2.200M2.500 12h2.200M19.300 12h2.200M5.300 5.300l1.500 1.500M17.200 17.200l1.500 1.500M18.700 5.300l-1.500 1.500M6.800 17.200l-1.500 1.500"/>',
  moon: '<path d="M20 14.300A8.300 8.300 0 0 1 9.700 4a8.300 8.300 0 1 0 10.300 10.300z"/>',
  some: '<path d="M9.500 19.500h8a3.600 3.600 0 0 0 .500-7.160 5.200 5.200 0 0 0-9.900-1.240A4.200 4.200 0 0 0 9.500 19.500zM5.900 9.800a3.600 3.600 0 0 1 6-3.100M7.600 2.500v1.600M2.300 7.800h1.600M3.800 4l1.200 1.200"/>',
  clouds: '<path d="M7.500 18.500h10a4 4 0 0 0 .600-7.960 5.800 5.800 0 0 0-11.050-1.340A4.700 4.700 0 0 0 7.500 18.500z"/>',
  rain: '<path d="M7.500 14.500h10a3.800 3.800 0 0 0 .500-7.570 5.500 5.500 0 0 0-10.500-1.230A4.400 4.400 0 0 0 7.500 14.500zM9 17.500l-1 3M13 17.500l-1 3M17 17.500l-1 3"/>',
  snow: '<path d="M7.500 14.500h10a3.800 3.800 0 0 0 .500-7.570 5.500 5.500 0 0 0-10.500-1.230A4.400 4.400 0 0 0 7.500 14.500zM8.500 18h.010M12.500 18h.010M16.500 18h.010M10.500 21h.010M14.500 21h.010"/>',
};
const SLASH = '<path d="M4 3.500l16.500 17"/>';
const Glyph = ({ name, off = false }: { name: string; off?: boolean }) => <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={name === "pause" ? 2.1 : 1.6} stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML={{ __html: G[name] + (off ? SLASH : "") }} />;
const Button = ({ glyph, label, off, quiet, onClick }: { glyph: string; label: string; off?: boolean; quiet?: boolean; onClick: () => void }) => (
  <button class={"live-act" + (off ? " off" : "") + (quiet ? " quiet" : "")} title={label} aria-label={label} onClick={onClick}>
    <Glyph name={glyph} off={off} />
  </button>
);
const Word = ({ children, onClick, title }: { children: string; onClick: () => void; title?: string }) => (
  <button class="live-word" title={title} aria-label={title} onClick={onClick}>
    {children}
  </button>
);

/** The time now, told again this often, or once if there is no need. */
function useNow(every: number): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!every) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return every ? now : Date.now();
}
export const span = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  const [hours, minutes] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
  return (hours ? hours + ":" + String(minutes).padStart(2, "0") : String(minutes)) + ":" + String(s % 60).padStart(2, "0");
};
const left = (seconds: number) => (Math.round(seconds / 60) < 1 ? "nearly over" : timeLeft(seconds));
const placeOf = (media: Heard, now: number) => Math.min(media.duration ?? Infinity, Math.max(0, (media.position ?? 0) + (media.playing ? ((now - media.at) / 1000) * (media.rate ?? 1) : 0)));

/** A site's picture, or its icon on a tile, or its initial. A code that came by post has a key. */
function Art({ picture, tab, code }: { picture?: string; tab?: Tab; code?: boolean }) {
  if (picture) return <img class="live-art" src={picture} alt="" draggable={false} />;
  return <span class="live-art">{code ? <Glyph name="key" /> : tab?.favicon ? <img src={tab.favicon} alt="" width="17" height="17" draggable={false} /> : <span class="live-initial">{(tab ? hostOf(tab.url) : "").slice(0, 1).toUpperCase()}</span>}</span>;
}

const SKIES: Record<Sky, string> = { clear: "clear", some: "some cloud", clouds: "cloudy", rain: "rain", snow: "snow" };
/** The mark for the sky at an hour, the sun being up from one hour to another: by night a clear sky has the moon in it, and no sun is seen through a few clouds. */
export const skyAt = (hour: number, sky: Sky, [rise, set]: [number, number]): string => ((hour < rise || hour >= set) && (sky === "clear" || sky === "some") ? (sky === "clear" ? "moon" : "clouds") : sky);

/** What a page says, each fact a name and what it is. Beside an hour of the day stands the sky as it will be then, and something on its way has a line that shows how far along it is. */
function Facts({ lines, model }: { lines: [string, string][]; model?: Model }) {
  const hours = model?.on === "weather" ? model.hours : [];
  return (
    <>
      {model && model.on !== "weather" && <div class="panel-way" role="progressbar" aria-label="How far along" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(model.at * 100)} style={{ "--at": model.at }} />}
      {lines.map(([name, value], n) => {
        const sky = model?.on === "weather" && hours[n] && skyAt(...hours[n], model.sun);
        return (
          <div key={n} class="panel-line" data-sky={sky || undefined}>
            <span title={sky ? name + ", " + SKIES[hours[n][1]] : name}>
              {sky && <Glyph name={sky} />}
              {name}
            </span>
            <span title={value}>{value}</span>
          </div>
        );
      })}
    </>
  );
}

type CardProps = {
  /** What it goes by, and whether the pointer rests on it. */
  of: string;
  open: boolean;
  art: preact.ComponentChildren;
  title: string;
  sub?: string;
  /** What a press on it does, if that is not going to its tab. */
  hint?: string;
  /** How far along, from 0 to 1, and what shows it if that is not just a line. */
  at?: number;
  line?: preact.ComponentChildren;
  /** What stands behind the second line, and is never cut short. */
  time?: string;
  /** What the row says in place of its two lines while the card is open and they stand above it. */
  brief?: string;
  /** With its own page in front a card has nothing to add. */
  gone?: boolean;
  due?: boolean;
  fold?: preact.ComponentChildren;
  children?: preact.ComponentChildren;
  onGo: () => void;
  onMenu: () => void;
};
function Card({ of, open, art, title, sub, time, brief, hint = "Go to " + title, at, line = <span class="live-line" />, gone, due, fold, children, onGo, onMenu }: CardProps) {
  const showing = open && !gone && !!fold;
  return (
    <div data-rest={of} class={"live-card" + (showing ? " open" : "") + (gone ? " gone" : "") + (due ? " due" : "")} inert={gone} style={{ "--at": at ?? 0 }} onContextMenu={onMenu}>
      {fold && (
        <div class="live-fold" inert={!showing}>
          {fold}
        </div>
      )}
      <div class="live-row">
        <button class="live-go" title={title} aria-label={hint} onClick={onGo}>
          {art}
          {showing && brief !== undefined ? (
            <span class="live-text live-brief">{brief}</span>
          ) : (
            <span class="live-text">
              <span class="live-title">{title}</span>
              {(sub || time) && (
                <span class="live-sub">
                  {sub && <span>{sub}</span>}
                  {time && <span class="live-time">{time}</span>}
                </span>
              )}
            </span>
          )}
        </button>
        {children}
      </div>
      {at !== undefined && line}
    </div>
  );
}

// ---- each kind of card

type Common = Pick<CardProps, "of" | "open" | "onGo" | "onMenu"> & { gone: boolean };

function MediaCard({ tab, media, acts, press, title, was, onGoOn, ...common }: Common & { tab: Tab; media: Heard; acts: Act[]; press: (act: Act) => void; title: string; was?: number; onGoOn?: () => void }) {
  const now = useNow(media.playing && media.duration ? 1000 : 0);
  // Where the person is dragging it to, until they let go.
  const [held, setHeld] = useState<number | null>(null);
  const can = (action: MediaAction) => !!media.can?.includes(action);
  const act = (action: MediaAction, seconds?: number) => aer.mediaAct(tab.id, action, seconds);
  const length = media.live ? 0 : (media.duration ?? 0);
  const place = held ?? placeOf(media, now);
  const muted = !!tab.muted;
  const before = can("previous-track") ? <Button quiet glyph="previous" label="Previous" onClick={() => act("previous-track")} /> : can("seek-backward") ? <Button quiet glyph="back" label="Back 10 seconds" onClick={() => act("seek-backward", 10)} /> : null;
  const after = can("next-track") ? <Button quiet glyph="next" label="Next" onClick={() => act("next-track")} /> : can("seek-forward") ? <Button quiet glyph="ahead" label="Ahead 10 seconds" onClick={() => act("seek-forward", 10)} /> : null;
  const float = can("exit-picture-in-picture") ? { glyph: "in", label: "Put the video back", action: "exit-picture-in-picture" as const } : can("enter-picture-in-picture") ? { glyph: "out", label: "Pop the video out", action: "enter-picture-in-picture" as const } : null;
  const name = media.title || title;
  const where = media.site || hostOf(tab.url);
  const by = [media.artist, media.album].filter(Boolean).join(" — ");
  // Opened, the card says in full what plays and where, with its picture at a size to know it by, and
  // has the buttons the row has no room for. They come in over the row's own, so the row stays under
  // the hand. All of it but the buttons is the way to the page, as the row is.
  // Ten seconds either way, where the row's own two places went to the song before and the one after.
  const back = can("previous-track") && can("seek-backward"), ahead = can("next-track") && can("seek-forward");
  const again = was !== undefined && !!onGoOn && can("seek-to") && !acts.length;
  const fold = (
    <div class="live-more" onClick={common.onGo}>
      {media.artwork && <img class={"live-cover" + (media.video ? " wide" : "")} src={media.artwork} alt="" draggable={false} />}
      <div class="live-about">
        <span class="live-name">{name}</span>
        {by && <span class="live-by">{by}</span>}
        <div class="live-where">
          <span class="live-by">
            {tab.favicon && <img src={tab.favicon} alt="" width="12" height="12" draggable={false} />}
            {where}
          </span>
          <div class="live-extra" onClick={e => e.stopPropagation()}>
            {back && <Button quiet glyph="back" label="Back 10 seconds" onClick={() => act("seek-backward", 10)} />}
            {ahead && <Button quiet glyph="ahead" label="Ahead 10 seconds" onClick={() => act("seek-forward", 10)} />}
            {float && <Button quiet glyph={float.glyph} label={float.label} onClick={() => act(float.action)} />}
            {!muted && <Button quiet glyph="sound" label="Mute" onClick={() => void aer.command(tab.id, "toggle-mute")} />}
          </div>
        </div>
      </div>
    </div>
  );
  const line = (
    <input
      class="live-line"
      type="range"
      aria-label="Position"
      aria-valuetext={span(place) + " of " + span(length)}
      min={0}
      max={length}
      step={1}
      value={place}
      disabled={!can("seek-to")}
      onInput={e => setHeld(Number((e.target as HTMLInputElement).value))}
      onChange={e => {
        act("seek-to", Number((e.target as HTMLInputElement).value));
        // Until the page has said where it is now.
        setTimeout(() => setHeld(null), 400);
      }}
    />
  );
  const clock = length > 0 ? span(place) + " / " + span(length) : undefined;
  return (
    <Card
      {...common}
      art={<Art picture={media.artwork} tab={tab} />}
      title={name}
      sub={
        muted ? "Muted"
        : media.live ? ["Live", media.artist].filter(Boolean).join(" · ")
        : held !== null ? undefined
        : media.video && length ? left((length - place) / (media.rate || 1))
        : media.artist || media.album || where
      }
      time={held !== null ? clock : undefined}
      // With the name over it, the row says how far along it is.
      brief={muted ? "Muted" : media.live ? "Live" : (clock ?? (media.playing ? "Playing" : "Paused"))}
      at={length ? place / length : undefined}
      line={line}
      fold={fold}
    >
      {acts.map(a => (
        <Word key={a.id} onClick={() => press(a)}>
          {a.name}
        </Word>
      ))}
      {/* Left further on the time before: one press goes on from there. It has the place of the two beside the middle button. */}
      {again && (
        <Word title={"Go on from " + span(was!) + ", where you left it"} onClick={onGoOn!}>
          {"From " + span(was!)}
        </Word>
      )}
      {!acts.length && !again && before}
      {muted ? <Button glyph="sound" label="Unmute" off onClick={() => void aer.command(tab.id, "toggle-mute")} /> : media.playing ? can("pause") && <Button glyph="pause" label="Pause" onClick={() => act("pause")} /> : can("play") && <Button glyph="play" label="Play" onClick={() => act("play")} />}
      {!acts.length && !again && after}
    </Card>
  );
}

const USES = { microphone: "your microphone", camera: "your camera", screen: "a picture of your screen" };
function CallCard({ tab, media, report, since, press, title, ...common }: Common & { tab: Tab; media?: Heard; report?: Report; since: number; press: (act: Act) => void; title: string }) {
  const now = useNow(1000);
  const [picture, setPicture] = useState("");
  const open = common.open && !common.gone;
  useEffect(() => {
    if (!open) return;
    const off = aer.onCardPicture(got => got.id === tab.id && setPicture(got.image));
    aer.lookAt(tab.id);
    return () => {
      off();
      aer.lookAt(null);
    };
  }, [open, tab.id]);
  const can = (action: MediaAction) => !!media?.can?.includes(action);
  const call = report?.call;
  const inCall = !!call || can("hang-up") || can("toggle-microphone");
  // The page's own buttons are what every service honours; the browser's stand in where the page has not been read.
  const flip = (what: "microphone" | "camera") => (call ? press({ id: what, name: what }) : aer.mediaAct(tab.id, what === "camera" ? "toggle-camera" : "toggle-microphone"));
  const microphone = call?.microphone ?? (can("toggle-microphone") ? media?.microphone : undefined);
  const camera = call?.camera ?? (can("toggle-camera") ? media?.camera : undefined);
  const uses = media?.capturing.map(what => USES[what]) ?? [];
  const list = uses.length > 1 ? uses.slice(0, -1).join(", ") + " and " + uses.at(-1) : uses[0];
  return (
    <Card
      {...common}
      art={<Art picture={open ? undefined : media?.artwork} tab={tab} />}
      title={call?.title || (inCall && media?.title) || title}
      sub={inCall ? span((now - since) / 1000) + (media?.capturing.includes("screen") ? " · sharing your screen" : "") : "Using " + list}
      fold={
        <div class="live-picture call">
          {picture && <img src={picture} alt="" draggable={false} />}
        </div>
      }
    >
      {microphone !== undefined && <Button glyph="microphone" label={microphone ? "Mute" : "Unmute"} off={!microphone} onClick={() => flip("microphone")} />}
      {camera !== undefined && <Button glyph="camera" label={camera ? "Stop camera" : "Start camera"} off={!camera} onClick={() => flip("camera")} />}
      {(call || can("hang-up")) && <Button glyph="leave" label="Leave the call" onClick={() => (can("hang-up") && !call ? aer.mediaAct(tab.id, "hang-up") : press({ id: "leave", name: "Leave" }))} />}
    </Card>
  );
}

const WAYS: [RegExp, string][] = [[/meet\.google/, "Meet"], [/zoom\./, "Zoom"], [/teams\./, "Teams"], [/webex/, "Webex"], [/slack/, "Slack"], [/discord/, "Discord"], [/whereby/, "Whereby"], [/jit\.si/, "Jitsi"]];
const wayIn = (join?: string) => (join && WAYS.find(([host]) => host.test(join))?.[1]) || "";
function MeetingCard({ meeting, join, ...common }: Common & { meeting: Meeting; join?: () => void }) {
  const now = useNow(10_000);
  const minutes = Math.ceil((meeting.start - now) / 60_000);
  const where = wayIn(meeting.join) || meeting.where;
  return (
    <Card
      {...common}
      art={<span class="live-art hour">{clock(meeting.start).replace(/\s?[ap]\.?m\.?/i, "")}</span>}
      title={meeting.title}
      sub={minutes > 1 ? "in " + minutes + " min" : minutes >= 0 ? "now" : "began " + -minutes + " min ago"}
      due={minutes <= 1}
      fold={
        <div class="live-notes">
          <strong>
            {clock(meeting.start)} to {clock(meeting.end)}
            {where ? (wayIn(meeting.join) ? ", on " : ", ") + where : ""}
          </strong>
          {meeting.notes}
        </div>
      }
    >
      {join && <Word onClick={join}>Join</Word>}
    </Card>
  );
}

/** What is said, without the mark it ends on or the size of its letters: to tell whether two things say the same. */
const saidAs = (text: string) => text.replace(/[\s,.:;]+$/, "").toLowerCase();

function ThingCard({ tab, thing, report, acts, press, title, ...common }: Common & { tab?: Tab; thing: Thing; report?: Report; acts: Act[]; press: (act: Act) => void; title: string }) {
  const now = useNow(thing.until ? 1000 : 0);
  const rest = thing.until ? Math.max(0, (thing.until - now) / 1000) : 0;
  // What the page says of it, less what the row says already. The hours of the weather stay as they are: each has its sky by its place among them.
  const sky = report?.model?.on === "weather" ? report.model : undefined;
  const facts = (report?.lines ?? []).filter(([, value]) => sky || ![thing.title, thing.sub].some(shown => shown && saidAs(shown) === saidAs(value))).slice(0, 5);
  return (
    <Card
      {...common}
      art={<Art tab={tab} code={!!codeOf(thing)} />}
      title={thing.title || title}
      sub={[thing.sub, thing.until ? (rest > 3600 ? left(rest) : span(rest)) : ""].filter(Boolean).join(" ")}
      at={thing.at}
      due={!!thing.until && rest < 60}
      // Opened, it has that. How far along it is, the line at its foot shows already.
      fold={
        facts.length > 0 && (
          <div class="live-facts">
            <Facts lines={facts} model={sky} />
          </div>
        )
      }
    >
      {acts.slice(0, 2).map(a => (
        <Word key={a.id} onClick={() => press(a)}>
          {a.name}
        </Word>
      ))}
    </Card>
  );
}

// All of a card's code, as a page of its own, for reading before it is kept.
const written = ({ site, code }: Offer) =>
  "data:text/html;charset=utf-8," +
  encodeURIComponent(`<!doctype html><title>Card for ${site}</title><style>:root { color-scheme: light dark } pre { margin: 32px; font: 13px/1.55 ui-monospace, "SF Mono", Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere }</style><pre>${code.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>`);

/** A program that is to stay is the person's to accept, so they can read it here first. */
function OfferCard({ offer, ...common }: Common & { offer: Offer }) {
  return (
    <Card
      {...common}
      art={<Art tab={{ id: "", url: "https://" + offer.site, title: "" }} />}
      title={offer.site}
      sub="Card by an agent"
      hint={"Read the code of the card for " + offer.site}
      due
      fold={
        <div class="live-notes">
          <strong>It would run on every page of {offer.site}</strong>
          <pre class="live-code">{offer.code}</pre>
        </div>
      }
    >
      <Word onClick={() => aer.answerCard(offer.id, true)}>Keep</Word>
      <Button glyph="cross" label="Do not keep it" onClick={() => aer.answerCard(offer.id, false)} />
    </Card>
  );
}

// ---- which cards there are, and in what order

export type CardKind = "call" | "meeting" | "thing" | "media" | "offer" | "news";
export type Entry = { key: string; kind: CardKind; tab?: Tab; media?: Heard; report?: Report; meeting?: Meeting & { tab?: string }; thing?: Thing; since?: number; offer?: Offer; news?: Watched };
const EARLY = 20 * 60_000; // a meeting is shown from this long before it begins
const LATE = 15 * 60_000; // and until this long after
const FORGOTTEN = 30 * 60_000; // something paused is put away after this long

/** The code a card offers, if that is what it is for. One that has been used stays used, wherever it is told of. */
const codeOf = (thing: Thing) => thing.acts?.[0]?.id.match(/^code:(.+)/)?.[1];
/** Calls first, then what will not wait, then everything playing, and last the one thing most lately paused. */
export function entriesOf({ tabs, sites, quiet, hidden, now }: { tabs: Tab[]; sites: Pick<Sites, "kept" | "meetings">; quiet: (url: string) => boolean; hidden: Set<string>; now: number }): Entry[] {
  const { reports, media, before, calls, lists } = sites.kept;
  const inCall: Entry[] = [], things: Entry[] = [], playing: Entry[] = [], paused: Entry[] = [];
  for (const tab of tabs) {
    if (quiet(tab.url)) continue;
    const report = reports.get(tab.id);
    const heard = media.get(tab.id) ?? (tab.muted ? before.get(tab.id) : undefined);
    if (report?.call || heard?.capturing.length) {
      if (!calls.has(tab.id)) calls.set(tab.id, now);
      inCall.push({ key: "call:" + tab.id, kind: "call", tab, media: heard, report, since: calls.get(tab.id) });
      continue;
    }
    calls.delete(tab.id);
    if (report?.live) things.push({ key: codeOf(report.live) ? "code:" + report.live.title : "thing:" + tab.id, kind: "thing", tab, report, thing: report.live });
    if (heard?.controllable) {
      const entry: Entry = { key: "media:" + tab.id, kind: "media", tab, media: heard, report };
      if (heard.playing) playing.push(entry);
      else if (now - (heard.paused ?? now) < FORGOTTEN) paused.push(entry);
    }
  }
  // A code in the post, when no mail tab is awake to tell of it.
  for (const [account, report] of Object.entries(lists.mail?.accounts ?? {})) {
    const code = report.live;
    if (code && !things.some(t => t.key === "code:" + code.title)) things.push({ key: "code:" + code.title, kind: "thing", tab: tabs.find(t => accountOf(t.url) === account), report, thing: code });
  }
  const meetings = sites
    .meetings(now)
    .filter(m => m.start - now < EARLY && now - m.start < LATE && m.end > now)
    // Already in it.
    .filter(m => !inCall.some(c => m.join && samePage(c.tab!.url, m.join)))
    .slice(0, 2)
    .map((meeting): Entry => ({ key: "meeting:" + meeting.id, kind: "meeting", meeting, tab: tabs.find(t => t.id === meeting.tab) }));
  const offers = (lists.cards?.offers ?? []).map((offer): Entry => ({ key: "offer:" + offer.id, kind: "offer", offer }));
  const news = (lists.watching?.things ?? []).filter(w => w.news && !quiet(w.url)).map((w): Entry => ({ key: "news:" + w.url + w.news, kind: "news", news: w, tab: tabs.find(t => reports.get(t.id)?.price?.of === w.of || samePage(t.url, w.url)) }));
  // What is told as news is not told a second time by the page's own card.
  const besides = things.filter(({ tab, thing }) => !tab || !news.some(n => n.tab === tab && n.news!.news === thing!.sub));
  paused.sort((a, b) => (b.media!.paused ?? 0) - (a.media!.paused ?? 0));
  return [...inCall, ...meetings, ...offers.slice(0, 2), ...besides.slice(0, 3), ...news.slice(0, 3), ...playing.slice(0, 3), ...paused.slice(0, 1)].filter(e => !hidden.has(e.key));
}

type LiveProps = {
  tabs: Tab[];
  /** The tabs in sight: the one in front, and the one beside it. */
  front: string[];
  /** In a row with the tabs, across the top. */
  strip: boolean;
  /** The one the pointer rests on. */
  rested?: string;
  sites: Sites;
  quietSites: string[];
  go: (id: string) => void;
  open: (url: string) => void;
  close: (id: string) => void;
  press: (id: string, act: Act, value?: string) => void;
  nameOf: (tab: Tab) => string;
  say: (text: string) => void;
  menu: (items: MenuItem[]) => Promise<string | null>;
  hush: (host: string) => void;
  /** Where what a tab plays was left the time before, if that is a good way ahead of where it is now, and whether that has only just come up; and going on from there. */
  leftAt?: (id: string) => { at: number; fresh: boolean } | undefined;
  goOn?: (id: string) => void;
};
export function Live({ tabs, front, strip, rested, sites, quietSites, go, open, close, press, nameOf, say, menu, hush, leftAt, goOn }: LiveProps) {
  // A meeting's hour comes and a paused song's goes without anything being said.
  const now = useNow(15_000);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const quiet = (url: string) => quietSites.some(site => hostOf(url) === site || hostOf(url).endsWith("." + site));
  // Where there is little room the tabs come before the last of them.
  const room = strip ? 3 : Math.max(2, Math.floor((innerHeight - 350) / 52));
  const entries = entriesOf({ tabs, sites, quiet, hidden, now }).slice(0, room);

  // One that has ended folds away before it goes.
  const drawn = useRef<Entry[]>([]);
  const leaving = useRef(new Map<string, Entry>());
  const [, again] = useState(0);
  for (const old of drawn.current) if (!entries.some(e => e.key === old.key) && !leaving.current.has(old.key)) leaving.current.set(old.key, old);
  for (const entry of entries) leaving.current.delete(entry.key);
  drawn.current = entries;
  const going = [...leaving.current.keys()].join("\n");
  useEffect(() => {
    if (!going) return;
    const timer = setTimeout(() => {
      for (const key of going.split("\n")) leaving.current.delete(key);
      again(n => n + 1);
    }, 340);
    return () => clearTimeout(timer);
  }, [going]);

  // What was hidden comes back with the next thing its tab does.
  useEffect(() => {
    const kept = [...hidden].filter(key => !key.startsWith("media:") || sites.kept.media.has(key.slice(6)));
    if (kept.length !== hidden.size) setHidden(new Set(kept));
  });

  async function cardMenu({ key, tab, news, offer }: Entry) {
    if (offer) return;
    const host = hostOf(tab?.url ?? news?.url ?? "");
    const choice = await menu([
      ...(tab ? [{ id: "go", label: "Go to tab" }, { id: "close", label: "Close tab" }, { separator: true }] : []),
      { id: "hide", label: "Hide this card" },
      ...(news ? [{ id: "stop", label: "Stop watching" }] : []),
      ...(host ? [{ id: "hush", label: "No cards from " + host }] : []),
    ]);
    if (choice === "go") go(tab!.id);
    if (choice === "close") close(tab!.id);
    if (choice === "stop") aer.watchSeen(news!.url, true);
    if (choice === "hide" && news) aer.watchSeen(news.url);
    else if (choice === "hide") setHidden(old => new Set([...old, key]));
    if (choice === "hush") hush(host);
  }

  // A code goes into the page in front, if that page is waiting for one.
  async function useCode(entry: Entry, code: string) {
    const waiting = front.find(id => sites.kept.reports.get(id)?.wantsCode);
    const done = waiting ? await aer.siteAct(waiting, "aer:code", code) : null;
    if (!done || done.trouble) {
      aer.copyText(code);
      say("Copied " + code);
    }
    setHidden(old => new Set([...old, entry.key]));
  }

  const draw = (entry: Entry, over: boolean) => {
    const { key, kind, tab, media, report, meeting, thing, offer, news } = entry;
    const it = { of: key, open: rested === key };
    if (kind === "offer") return <OfferCard key={key} {...it} gone={over} offer={offer!} onGo={() => open(written(offer!))} onMenu={() => {}} />;
    if (kind === "news") {
      // Its icon may be known from another tab at the same site.
      const like = tab ?? { ...(tabs.find(t => t.favicon && hostOf(t.url) === hostOf(news!.url)) ?? { title: "" }), id: "", url: news!.url };
      const see = () => {
        aer.watchSeen(news!.url);
        if (!tab) return open(news!.url);
        go(tab.id);
        // The host has seen the news. A tab that has stood open since before has not.
        const said = sites.kept.reports.get(tab.id);
        if (said && gist(said) !== news!.now) void aer.command(tab.id, "reload");
      };
      // The page in front shows it by itself, unless it has stood open since before.
      const shown = !!tab && news!.news !== news!.unread && front.includes(tab.id) && gist(sites.kept.reports.get(tab.id) ?? { site: "" }) === news!.now;
      return <Card key={key} {...it} gone={over || shown} art={<Art tab={like} />} title={news!.title} sub={news!.news} due onGo={see} onMenu={() => void cardMenu(entry)} />;
    }
    // What is in front needs no card: but for a moment it has one, when there is somewhere further on to go on from.
    const left = kind === "media" && tab ? leftAt?.(tab.id) : undefined;
    const common = { ...it, gone: over || (!!tab && kind !== "meeting" && front.includes(tab.id) && !left?.fresh), onMenu: () => void cardMenu(entry), onGo: () => (tab ? go(tab.id) : meeting?.join ? open(meeting.join) : report?.items?.[0]?.url && open(report.items[0].url)) };
    const title = tab ? nameOf(tab) : "";
    if (kind === "call") return <CallCard key={key} {...common} tab={tab!} media={media} report={report} since={entry.since!} press={a => press(tab!.id, a)} title={title} />;
    if (kind === "media") return <MediaCard key={key} {...common} tab={tab!} media={media!} acts={(report?.acts ?? []).filter(a => a.card)} press={a => press(tab!.id, a)} title={title} was={left?.at} onGoOn={goOn && (() => goOn(tab!.id))} />;
    if (kind === "meeting") {
      const { join, act, tab: from } = meeting!;
      // Only the calendar's own page knows the way in to some.
      const enter = join ? () => open(join) : act && from ? () => press(from, { id: "join", name: "Join" }, act) : undefined;
      return <MeetingCard key={key} {...common} meeting={meeting!} join={enter} />;
    }
    const code = codeOf(thing!);
    const waiting = !!code && front.some(id => sites.kept.reports.get(id)?.wantsCode);
    const acts = code ? [{ id: "code", name: waiting ? "Fill in" : "Copy" }] : (thing!.acts ?? []);
    return <ThingCard key={key} {...common} tab={tab} thing={thing!} report={code ? undefined : report} acts={acts} press={a => (code ? void useCode(entry, code) : tab && press(tab.id, a))} title={title} />;
  };
  if (!entries.length && !leaving.current.size) return null;
  return (
    <div class="live" role="group" aria-label="Under way">
      {[...entries.map(e => draw(e, false)), ...[...leaving.current.values()].map(e => draw(e, true))]}
    </div>
  );
}

// ---- a tab's own panel, unfolded under its row

// What is being written to a page and has not been sent, by tab. The page may
// lose its box for a moment, and the panel be folded away: the words are kept.
export const drafts = new Map<string, string>();
export const isWriting = () => !!(document.activeElement as HTMLInputElement | null)?.matches?.(".panel-field") && !!(document.activeElement as HTMLInputElement).value.trim();

type PanelProps = {
  /** The tab it belongs to. */
  of: string;
  report?: Report;
  /** The search it came through. */
  trail?: Report;
  open: boolean;
  meetings?: (Meeting & { tab?: string })[];
  onVisit: (choice: Choice, of: Report) => void;
  onAct: (act: Act) => void;
  /** Answers whether it was sent. */
  onReply: (text: string) => Promise<boolean>;
  onJoin: (meeting: Meeting & { tab?: string }) => void;
  /** Something being written holds it open. */
  onHold: (held: boolean) => void;
};
export const hasPanel = (report?: Report, trail?: Report) => !!(trail || (report && (report.lines?.length || report.said || report.items?.length || report.acts?.some(a => !a.card) || report.reply || report.meetings?.length || (report.state === "busy" && report.since))));
export function Panel({ of, report, trail, open, meetings, onVisit, onAct, onReply, onJoin, onHold }: PanelProps) {
  const working = report?.state === "busy" && !!report.since;
  const now = useNow(open && working ? 1000 : 0);
  // A search is stepped through from the pages it leads to; its list takes the place of the page's own.
  const list = trail ?? report;
  // About as many letters as a row of an ordinary sidebar has room for. With more, what goes with a title goes under it.
  const tall = !!list?.items?.some(item => item.sub && item.title.length + item.sub.length > 34);
  const acts = report?.acts?.filter(a => !a.card) ?? [];
  const reply = report?.reply ?? (drafts.get(of)?.trim() ? "Reply" : "");
  return (
    <div class="panel" inert={!open}>
      {working && (
        <div class="panel-line">
          <span>Working</span>
          <span>{span((now - report!.since!) / 1000)}</span>
        </div>
      )}
      {!!report?.lines?.length && <Facts lines={report.lines} model={report.model} />}
      {report?.said && <p class="panel-said">{report.said}</p>}
      {(meetings ?? []).slice(0, 5).map(meeting => (
        <button key={meeting.id} class="panel-item" title={meeting.notes || meeting.title} onClick={() => onJoin(meeting)}>
          <span class="panel-when">{clock(meeting.start)}</span>
          <span class="panel-name">{meeting.title}</span>
          {(meeting.join || meeting.act) && <span class="panel-more">{wayIn(meeting.join) || "Join"}</span>}
        </button>
      ))}
      {list?.items?.map(item => (
        <button key={item.id} class={"panel-item" + (tall ? " tall" : "")} aria-current={item.on ? "true" : undefined} title={item.sub ? item.title + "\n" + item.sub : item.title} onClick={() => onVisit(item, list)}>
          <span class="panel-name">{item.title}</span>
          {item.sub && <span class="panel-more">{item.sub}</span>}
        </button>
      ))}
      {acts.length > 0 && (
        <div class="panel-acts">
          {acts.map(a => (
            <Word key={a.id} onClick={() => onAct(a)}>
              {a.name}
            </Word>
          ))}
        </div>
      )}
      {reply && (
        <input
          class="panel-field"
          aria-label={reply}
          placeholder={reply}
          defaultValue={drafts.get(of) ?? ""}
          onInput={e => void drafts.set(of, (e.currentTarget as HTMLInputElement).value)}
          onFocus={() => onHold(true)}
          onBlur={() => onHold(false)}
          onKeyDown={async e => {
            const field = e.currentTarget as HTMLInputElement;
            if (e.key === "Escape") field.blur();
            if (e.key !== "Enter" || e.isComposing || field.readOnly || !field.value.trim()) return;
            // It may be long, so it stays until it has been sent.
            field.readOnly = true;
            const sent = await onReply(field.value.trim());
            field.readOnly = false;
            if (!sent) return;
            drafts.delete(of);
            field.value = "";
            field.blur();
          }}
        />
      )}
    </div>
  );
}

// ---- pull requests, as rows of their own

/** What a pull request says of itself while no tab is open on it. */
export function pullReport(pull: Pull): Report {
  const CHECKS = { passed: "passed", failed: "failed", running: "running" };
  const REVIEW = { approved: "approved", changes: "changes asked for", waiting: "waiting for one" };
  const lines: [string, string][] = [["In", pull.repo]];
  if (!pull.mine && pull.author) lines.push(["By", pull.author]);
  if (pull.checks && pull.checks in CHECKS) lines.push(["Checks", CHECKS[pull.checks as keyof typeof CHECKS]]);
  if (pull.review) lines.push(["Review", pull.mine ? REVIEW[pull.review] : "waiting for yours"]);
  if (pull.draft) lines.push(["State", "draft"]);
  if (pull.note) lines.push(["Note", pull.note]);
  const stuck = pull.checks === "failed" || pull.review === "changes" || !!pull.note;
  return { site: "GitHub", ...(pull.checks === "running" ? { state: "busy" as const } : {}), lines, ...(stuck && pull.mine ? { acts: [{ id: "agent", name: "Give it to an agent" }] } : {}) };
}
/** How it stands, in a word that changes when there is news. */
export const standOf = (pull: Pull) => [pull.checks ?? "", pull.review ?? "", pull.note ?? ""].join("|");
/** Whether how it stands is worth pointing out to someone who has not seen it. */
export const isNews = (pull: Pull, seen: string | undefined) => {
  if (seen === standOf(pull)) return false;
  if (!pull.mine) return !seen;
  return pull.checks === "failed" || pull.review === "changes" || pull.review === "approved" || !!pull.note || (pull.checks === "passed" && !!seen?.startsWith("running"));
};
