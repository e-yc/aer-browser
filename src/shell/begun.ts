// What the person began to watch or listen to and left before its end. The
// engine says what each tab plays; this looks on, tab by tab, and says what is
// worth going on with later: something of some length, a good way in and not
// yet over, under the address it plays at. The page a new tab opens on offers
// those, and one that is opened is put back where it was left.
import type { Begun } from "../main/begun";
import type { Media } from "./cards";

export type { Begun };

/** How long a thing is at the least for there to be a middle to come back to, and how far in the person has to be: in seconds. */
export const WORTH = 300;
export const IN = 30;
/** How long the same thing has to have played at the same address before the two are taken to belong together. A site changes one before the other as it moves on to the next. */
const SURE = 5000;
/** A thing that plays is told of again this often. */
export const AGAIN = 15000;
/** How far ahead of where it plays now the place it was left at has to be, to be worth going to: in seconds. */
const AHEAD = 30;
/** For how long the offer to go there is put before the person, where otherwise nothing would be. */
const FRESH = 25000;

// Sites that write the place into the address itself: the same thing at another place is still that thing.
const PLACES: [RegExp, string[]][] = [
  [/(^|\.)youtube\.com$|^youtu\.be$/, ["t", "start", "time_continue"]],
  [/(^|\.)twitch\.tv$/, ["t"]],
  [/(^|\.)dailymotion\.com$/, ["start"]],
  [/(^|\.)bilibili\.com$/, ["t"]],
];
/** The address a thing is kept under. */
export function addressOf(url: string): string {
  try {
    const at = new URL(url);
    if (/^#t=/.test(at.hash)) at.hash = "";
    for (const [site, names] of PLACES) if (site.test(at.hostname)) for (const name of names) at.searchParams.delete(name);
    return at.href;
  } catch {
    return url;
  }
}

/** Whether what is left of it is its end: the credits of something long, or the last half minute. */
export const over = (at: number, length: number) => length - at < Math.max(30, length * 0.03);
/** Whether two lengths are one thing's: a site may say its length to the second, and the engine to the frame. */
export const sameLength = (a: number, b: number) => Math.abs(a - b) <= Math.max(2, Math.min(a, b) * 0.02);
/** So many seconds, as how much is left of something: "1 h 12 min left". */
export function timeLeft(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return (minutes >= 60 ? Math.floor(minutes / 60) + " h " + (minutes % 60 ? (minutes % 60) + " min" : "") : minutes + " min").trim() + " left";
}
export const leftOf = ({ at, length }: { at: number; length: number }) => timeLeft(length - at);

type Sitting = {
  url: string;
  title: string;
  by?: string;
  site: string;
  video: boolean;
  artwork: string;
  length: number;
  /** Since when this has played here, and whether anything of it was told. */
  since: number;
  told?: number;
  /** As the engine last said: the place then, when that was, and how fast it goes on from there. */
  position: number;
  heard: number;
  rate: number;
  /** Where it was left the time before, while that is still a good way ahead; and since when that is on offer. */
  was?: number;
  wasSince?: number;
};
type Wanted = { at: number; length: number; until: number };

export type Around = {
  /** A tab's address as it stands. */
  urlOf: (id: string) => string | undefined;
  keep: (one: Begun) => void;
  drop: (url: string) => void;
  /** Puts what plays in a tab at a place. */
  seek: (id: string, seconds: number) => void;
  /** A picture made small enough to keep, in a moment or two. */
  small: (artwork: string, video: boolean) => Promise<string | undefined>;
  /** What is kept under an address, if anything is. */
  known?: (url: string) => Begun | undefined;
};

const siteOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

export function begunWatch({ urlOf, keep, drop, seek, small, known }: Around) {
  const sittings = new Map<string, Sitting>();
  const wanted = new Map<string, Wanted>();
  // The small picture of each artwork, made once.
  const pictures = new Map<string, string | undefined>();

  const spotOf = (s: Sitting, now: number) => Math.max(0, Math.min(s.length, s.position + (s.rate * (now - s.heard)) / 1000));

  function say(s: Sitting, now: number) {
    // Not before the address and what plays have stayed together a while.
    if (now - s.since < SURE) return;
    const at = spotOf(s, now);
    if (over(at, s.length)) {
      if (s.told !== -1) drop(s.url);
      s.told = -1;
      return;
    }
    if (at < IN || (s.told !== undefined && Math.abs(s.told - at) < 1)) return;
    s.told = at;
    keep({ url: s.url, title: s.title, by: s.by, site: s.site, picture: pictures.get(s.artwork), video: s.video || undefined, at: Math.round(at * 10) / 10, length: s.length, when: now });
  }
  function picture(s: Sitting) {
    if (!s.artwork || pictures.has(s.artwork)) return;
    pictures.set(s.artwork, undefined);
    // No more than a few are held: the last ones played.
    for (const old of [...pictures.keys()].slice(0, -8)) pictures.delete(old);
    void small(s.artwork, s.video).then(
      made => {
        if (!made || !pictures.has(s.artwork)) return;
        pictures.set(s.artwork, made);
        // Told again with its picture, if it is still what plays there.
        for (const each of sittings.values()) if (each.artwork === s.artwork && each.told !== undefined && each.told >= 0) each.told = undefined;
        for (const each of sittings.values()) if (each.artwork === s.artwork) say(each, Date.now());
      },
      () => {},
    );
  }

  return {
    /** What the engine says a tab plays now: nothing, when it has stopped being there. */
    heard(id: string, media: Media | null, now = Date.now()) {
      const before = sittings.get(id);
      const url = urlOf(id);
      const fit = !!media && !!url && /^https?:/.test(url) && media.controllable === true && !media.live && !!media.title && typeof media.duration === "number" && typeof media.position === "number";
      const address = fit ? addressOf(url!) : "";
      // Something short has no middle to come back to, but one may still be put back at its place.
      const worth = fit && media!.duration! >= WORTH;
      if (fit) {
        const want = wanted.get(id);
        const at = media!.position!;
        if (want && now > want.until) wanted.delete(id);
        else if (want && sameLength(media!.duration!, want.length)) {
          wanted.delete(id);
          // Where the site did not take it up by itself: a little before the place, to find the thread again.
          if (at < want.at - 10 && media!.can?.includes("seek-to")) seek(id, Math.max(0, want.at - 3));
        }
      }
      if (!worth) {
        if (before) say(before, now);
        sittings.delete(id);
        return;
      }
      const m = media!;
      const same = before && before.url === address && before.title === m.title && sameLength(before.length, m.duration!);
      if (before && !same) {
        say(before, now);
        // What was told of this address while something else still played at it was not this.
        if (before.url === address && before.told !== undefined && before.told >= 0 && now - before.since < 4 * SURE) drop(address);
      }
      const s: Sitting = {
        ...(same ? before : { since: now }),
        url: address,
        title: m.title!,
        by: m.artist || m.album || undefined,
        site: m.site || siteOf(address),
        video: m.video === true,
        artwork: m.artwork ?? "",
        length: m.duration!,
        position: m.position!,
        heard: now,
        rate: m.playing ? (m.rate ?? 1) : 0,
      } as Sitting;
      // Come to by another way than the page a new tab opens on, it may have been left further on the time before:
      // the card of what plays offers to go on from there, until the person has got that far anyway.
      if (!same) {
        const kept = known?.(address);
        if (kept && sameLength(kept.length, s.length) && kept.at > s.position + AHEAD) [s.was, s.wasSince] = [kept.at, now];
      } else if (s.was !== undefined && s.position > s.was - AHEAD) s.was = undefined;
      sittings.set(id, s);
      picture(s);
      say(s, now);
    },
    /** Now and then, for what goes on playing with nothing new said of it. */
    tick(now = Date.now()) {
      for (const s of sittings.values()) if (s.rate) say(s, now);
      for (const [id, want] of wanted) if (now > want.until) wanted.delete(id);
    },
    /** A tab is to go on where something was left, once it plays that thing. */
    want(id: string, one: { at: number; length: number }, now = Date.now()) {
      wanted.set(id, { at: one.at, length: one.length, until: now + 180000 });
    },
    /** Where a tab plays from now, as far as it is known. */
    spot(id: string, now = Date.now()): number | undefined {
      const s = sittings.get(id);
      return s && spotOf(s, now);
    },
    /** Where what a tab plays was left the time before, if that is still a good way ahead of where it is now; and whether that has only just come up. */
    leftAt(id: string, now = Date.now()): { at: number; fresh: boolean } | undefined {
      const s = sittings.get(id);
      return s?.was !== undefined && s.was > spotOf(s, now) + AHEAD ? { at: s.was, fresh: now - (s.wasSince ?? 0) < FRESH } : undefined;
    },
    /** Goes on from there. */
    goOn(id: string) {
      const s = sittings.get(id);
      if (s?.was === undefined) return;
      seek(id, Math.max(0, s.was - 3));
      s.was = undefined;
    },
    /** Whether something plays in a tab, and goes on by itself. */
    playing: (id: string) => !!sittings.get(id)?.rate,
    addressIn: (id: string) => sittings.get(id)?.url,
  };
}
