// What the person began to watch or listen to and left before its end, and how
// far they had got: so that the page a new tab opens on can offer to go on
// with it. The shell hears what plays in each tab and says what to keep; this
// keeps it, in a file of its own, for the fork's host program and for the
// Electron build alike. Nothing is kept of what is over, of a few minutes'
// song, or of what is live: those have no place to come back to.
import fs from "node:fs";
import path from "node:path";

/** Something begun: the page it played on, what it was, and how far in. */
export type Begun = {
  url: string;
  title: string;
  /** Whose it is: the channel, the artist, the show. */
  by?: string;
  site: string;
  /** A small picture of it, as data. */
  picture?: string;
  video?: boolean;
  /** Where it was left, and how long the whole is, in seconds. */
  at: number;
  length: number;
  /** When it last played. */
  when: number;
};

/** How many are kept, and for how long: after a month it is no longer something one was in the middle of. */
export const KEPT = 12;
export const KEPT_FOR = 30 * 86400000;
/** A picture larger than this was not made by the shell, which makes them small. */
const PICTURE = 120000;

const text = (raw: unknown, most: number) => (typeof raw === "string" ? raw.trim().slice(0, most) : "");
const seconds = (raw: unknown) => (typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 10) / 10 : -1);

/** What was said, as something to keep: or nothing, if it does not say enough. */
export function tidyBegun(raw: any, now = Date.now()): Begun | null {
  const [url, title, at, length] = [text(raw?.url, 2000), text(raw?.title, 300), seconds(raw?.at), seconds(raw?.length)];
  if (!/^https?:\/\//.test(url) || !title || at < 0 || length <= 0 || at > length) return null;
  const picture = typeof raw.picture === "string" && raw.picture.length <= PICTURE && /^data:image\/(jpeg|png|webp);base64,/.test(raw.picture) ? raw.picture : undefined;
  const when = typeof raw.when === "number" && raw.when > 0 && raw.when <= now ? raw.when : now;
  return { url, title, by: text(raw.by, 200) || undefined, site: text(raw.site, 200), picture, video: raw.video === true || undefined, at, length, when };
}

export function begun(dir: string) {
  const file = path.join(dir, "begun.json");
  let list: Begun[] | null = null;
  const read = (): Begun[] => {
    if (list) return list;
    try {
      const kept = JSON.parse(fs.readFileSync(file, "utf8"));
      list = (Array.isArray(kept) ? kept : []).map(each => tidyBegun(each, Infinity)).filter((each): each is Begun => !!each);
    } catch {
      list = [];
    }
    return list;
  };
  const write = () => {
    try {
      fs.mkdirSync(dir, { recursive: true });
      // Whole or not at all: a file half written would lose the others.
      fs.writeFileSync(file + ".part", JSON.stringify(list));
      fs.renameSync(file + ".part", file);
    } catch {
      // Kept for as long as the program runs, then.
    }
  };
  return {
    /** What is kept, the last played first. */
    all(now = Date.now()): Begun[] {
      const still = read().filter(each => now - each.when < KEPT_FOR);
      if (still.length !== read().length) {
        list = still;
        write();
      }
      return still;
    },
    keep(raw: unknown, now = Date.now()) {
      const one = tidyBegun(raw, now);
      if (!one) return;
      const before = read().find(each => each.url === one.url);
      // The same thing at the same place needs no writing again, nor does it lose its picture to a telling without one.
      if (before && before.at === one.at && before.title === one.title && (!one.picture || before.picture === one.picture)) return;
      if (before && !one.picture && before.title === one.title) one.picture = before.picture;
      list = [one, ...read().filter(each => each.url !== one.url)].slice(0, KEPT);
      write();
    },
    /** It was played to its end, or the person wants no more of it. */
    drop(url: unknown) {
      if (!read().some(each => each.url === url)) return;
      list = read().filter(each => each.url !== url);
      write();
    },
    clear() {
      if (!read().length && !fs.existsSync(file)) return;
      list = [];
      write();
    },
  };
}
