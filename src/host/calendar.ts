// Reads the iCalendar format (RFC 5545), which Google, Outlook, Apple and the
// rest all give out at a private address of the person's own. Only what the
// sidebar needs is made of it: which meetings fall within a stretch of time,
// where they are, and the way in to a call.
import type { Meeting } from "../sites/types";
import { MEETING_LINK } from "../sites/calls";

const DAY = 86_400_000;
type Line = { name: string; with: Record<string, string>; value: string };
type Block = { name: string; lines: Line[]; blocks: Block[] };

function blockOf(text: string): Block {
  const top: Block = { name: "", lines: [], blocks: [] };
  const open = [top];
  // A long line is broken, and goes on after a space at the start of the next.
  for (const written of text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    const said = written.match(/^([A-Za-z0-9-]+)((?:;[^=:;]+=(?:"[^"]*"|[^;:]*))*):(.*)$/);
    if (!said) continue;
    const name = said[1].toUpperCase();
    const here = open[open.length - 1];
    if (name === "BEGIN") {
      const inner: Block = { name: said[3].toUpperCase(), lines: [], blocks: [] };
      here.blocks.push(inner);
      open.push(inner);
    } else if (name === "END") {
      if (open.length > 1) open.pop();
    } else {
      const given: Record<string, string> = {};
      for (const [, key, value] of said[2].matchAll(/;([^=]+)=("[^"]*"|[^;]*)/g)) given[key.toUpperCase()] = value.replace(/^"|"$/g, "");
      here.lines.push({ name, with: given, value: said[3] });
    }
  }
  return top;
}
const find = (block: Block, name: string) => block.lines.find(l => l.name === name);
const plain = (value = "") => value.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();

// ---- time. A clock on the wall is kept as if it stood in Greenwich, which
// makes counting in days and months plain, and is turned into a moment last.

/** From a wall clock's time to the moment it shows. */
type Zone = (wall: number) => number;
const here: Zone = wall => {
  const d = new Date(wall);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()).getTime();
};
const known = new Map<string, Zone | null>();
function named(zone: string): Zone | null {
  if (!known.has(zone)) {
    try {
      const format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
      const ahead = (moment: number) => {
        const part = Object.fromEntries(format.formatToParts(moment).map(p => [p.type, Number(p.value)]));
        return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second) - Math.floor(moment / 1000) * 1000;
      };
      known.set(zone, wall => wall - ahead(wall - ahead(wall)));
    } catch {
      known.set(zone, null);
    }
  }
  return known.get(zone)!;
}
// A calendar says itself when each of its zones turns its clocks. That is
// taken before this machine's own knowledge, which is as old as the program.
function described(block: Block): Zone | null {
  const parts = block.blocks
    .filter(part => part.name === "STANDARD" || part.name === "DAYLIGHT")
    .map(part => {
      const [, sign, hours, minutes] = find(part, "TZOFFSETTO")?.value.match(/^([+-])(\d\d)(\d\d)/) ?? ["", "+", "0", "0"];
      const rule = ruleOf(find(part, "RRULE")?.value);
      return { start: wallOf(find(part, "DTSTART")?.value ?? "19700101T000000").wall, rule, until: rule?.until ? wallOf(rule.until).wall : Infinity, ahead: (sign === "-" ? -1 : 1) * (Number(hours) * 60 + Number(minutes)) * 60_000 };
    });
  if (!parts.length) return null;
  const years = new Map<number, { at: number; ahead: number }[]>();
  const turnsOf = (year: number) => {
    if (!years.has(year)) {
      const [from, to] = [Date.UTC(year - 1, 0, 1), Date.UTC(year + 1, 0, 1)];
      const turns = parts.flatMap(part => (part.rule ? [...repeats(part.start, part.rule, from, to)].filter(at => at <= part.until) : [part.start]).map(at => ({ at, ahead: part.ahead })));
      years.set(year, turns.sort((a, b) => a.at - b.at));
    }
    return years.get(year)!;
  };
  return wall => wall - (turnsOf(new Date(wall).getUTCFullYear()).findLast(turn => turn.at <= wall) ?? parts[0]).ahead;
}
/** "20261222T143000", with a Z when it is Greenwich's own; or a day alone. */
function wallOf(value: string): { wall: number; utc: boolean; whole: boolean } {
  const p = value.match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?/);
  if (!p) return { wall: NaN, utc: false, whole: false };
  return { wall: Date.UTC(Number(p[1]), Number(p[2]) - 1, Number(p[3]), Number(p[4] ?? 0), Number(p[5] ?? 0), Number(p[6] ?? 0)), utc: !!p[7], whole: !p[4] };
}
function lengthOf(value: string): number {
  const p = value.match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?/);
  return p ? (Number(p[2] ?? 0) * 7 + Number(p[3] ?? 0)) * DAY + Number(p[4] ?? 0) * 3_600_000 + Number(p[5] ?? 0) * 60_000 + Number(p[6] ?? 0) * 1000 : 0;
}

// ---- what repeats

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
type Rule = { every: string; step: number; count?: number; until?: string; days: { nth: number; day: number }[]; dates: number[]; months: number[]; places: number[]; from: number };
function ruleOf(value?: string): Rule | null {
  if (!value) return null;
  const part = Object.fromEntries(value.toUpperCase().split(";").map(p => p.split("=")));
  const numbers = (text?: string) => (text ? text.split(",").map(Number) : []);
  return {
    every: part.FREQ,
    step: Math.max(1, Number(part.INTERVAL) || 1),
    count: Number(part.COUNT) || undefined,
    until: part.UNTIL,
    days: (part.BYDAY ? String(part.BYDAY).split(",") : []).map(d => ({ nth: parseInt(d) || 0, day: DAYS.indexOf(d.slice(-2)) })),
    dates: numbers(part.BYMONTHDAY),
    months: numbers(part.BYMONTH),
    places: numbers(part.BYSETPOS),
    from: Math.max(0, DAYS.indexOf(part.WKST ?? "MO")),
  };
}

/** The days of a month a rule means, in order. */
function inMonth(year: number, month: number, rule: Rule, date: number): number[] {
  const first = new Date(Date.UTC(year, month, 1));
  const long = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  let found: number[];
  if (rule.days.length) {
    found = rule.days.flatMap(({ nth, day }) => {
      const all: number[] = [];
      for (let d = 1 + ((day - first.getUTCDay() + 7) % 7); d <= long; d += 7) all.push(d);
      return nth > 0 ? all.slice(nth - 1, nth) : nth < 0 ? all.slice(all.length + nth, all.length + nth + 1) : all;
    });
    if (rule.dates.length) found = found.filter(d => rule.dates.includes(d) || rule.dates.includes(d - long - 1));
  } else found = (rule.dates.length ? rule.dates : [date]).map(d => (d < 0 ? long + d + 1 : d)).filter(d => d >= 1 && d <= long);
  found = [...new Set(found)].sort((a, b) => a - b);
  return rule.places.length ? rule.places.map(p => found[p > 0 ? p - 1 : found.length + p]).filter(d => d !== undefined).sort((a, b) => a - b) : found;
}

/** Every time a rule gives between two others, by the wall clock. The first is the event itself. */
function* repeats(start: number, rule: Rule, from: number, to: number): Generator<number> {
  const begun = new Date(start);
  const time = start % DAY < 0 ? (start % DAY) + DAY : start % DAY;
  const midnight = start - time;
  const [year, month, date, weekday] = [begun.getUTCFullYear(), begun.getUTCMonth(), begun.getUTCDate(), begun.getUTCDay()];
  const allowed = (day: number) => !rule.months.length || rule.months.includes(new Date(day).getUTCMonth() + 1);
  const period = (n: number): number[] => {
    if (rule.every === "DAILY") {
      const day = midnight + n * rule.step * DAY;
      const d = new Date(day);
      return allowed(day) && (!rule.days.length || rule.days.some(w => w.day === d.getUTCDay())) && (!rule.dates.length || rule.dates.includes(d.getUTCDate())) ? [day] : [];
    }
    if (rule.every === "WEEKLY") {
      const week = midnight - ((weekday - rule.from + 7) % 7) * DAY + n * rule.step * 7 * DAY;
      const days = rule.days.length ? rule.days.map(w => w.day) : [weekday];
      return days.map(d => week + ((d - rule.from + 7) % 7) * DAY).filter(allowed).sort((a, b) => a - b);
    }
    if (rule.every === "MONTHLY") {
      const at = new Date(Date.UTC(year, month + n * rule.step, 1));
      return allowed(at.getTime()) ? inMonth(at.getUTCFullYear(), at.getUTCMonth(), rule, date).map(d => Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), d)) : [];
    }
    if (rule.every === "YEARLY") {
      const y = year + n * rule.step;
      return (rule.months.length ? rule.months.map(m => m - 1) : [month]).sort((a, b) => a - b).flatMap(m => inMonth(y, m, rule, date).map(d => Date.UTC(y, m, d)));
    }
    return n === 0 ? [midnight] : [];
  };
  const span = { DAILY: 1, WEEKLY: 7, MONTHLY: 28, YEARLY: 365 }[rule.every];
  if (!span) return void (start >= from && start <= to && (yield start));
  // A rule with a count has to be counted from its beginning; any other can be joined late.
  let n = rule.count ? 0 : Math.max(0, Math.floor((from - start) / (span * 1.12 * rule.step * DAY)) - 2);
  let given = 0;
  for (let turns = 0; turns < 20_000; turns++, n++) {
    for (const day of period(n)) {
      const at = day + time;
      if (at < start) continue;
      if (rule.count && ++given > rule.count) return;
      if (at > to) return;
      if (at >= from) yield at;
    }
  }
}

// ---- the meetings

/** What happens between two moments, in order. Whole days, what was declined and what was called off are left out. */
export function eventsOf(text: string, from: number, to: number): Meeting[] {
  const calendar = blockOf(text).blocks.find(b => b.name === "VCALENDAR");
  if (!calendar) return [];
  const zones = new Map(calendar.blocks.filter(b => b.name === "VTIMEZONE").map(b => [find(b, "TZID")?.value ?? "", b]));
  const made = new Map<string, Zone>();
  const zoneOf = (line: Line, utc: boolean): Zone => {
    if (utc) return wall => wall;
    const name = line.with.TZID;
    if (!name) return here;
    if (!made.has(name)) made.set(name, (zones.has(name) ? described(zones.get(name)!) : null) ?? named(name) ?? here);
    return made.get(name)!;
  };
  const moment = (line: Line) => {
    const { wall, utc } = wallOf(line.value);
    return zoneOf(line, utc)(wall);
  };
  const me = find(calendar, "X-WR-CALNAME")?.value.trim().toLowerCase() ?? "";
  const events = calendar.blocks.filter(b => b.name === "VEVENT");
  // One time of a repeating event may have been moved or called off by itself.
  const moved = new Map<string, Set<number>>();
  for (const event of events) {
    const which = find(event, "RECURRENCE-ID");
    if (!which) continue;
    const uid = find(event, "UID")?.value ?? "";
    if (!moved.has(uid)) moved.set(uid, new Set());
    moved.get(uid)!.add(moment(which));
  }

  const found: Meeting[] = [];
  for (const event of events) {
    const begins = find(event, "DTSTART");
    if (!begins) continue;
    const { wall, utc, whole } = wallOf(begins.value);
    if (whole || Number.isNaN(wall)) continue;
    const zone = zoneOf(begins, utc);
    const rule = find(event, "RECURRENCE-ID") ? null : ruleOf(find(event, "RRULE")?.value);
    // Most of a long-kept calendar is past, and is passed over before anything is worked out.
    if (!rule && (wall < from - 9 * DAY || wall > to + DAY) && !find(event, "RDATE")) continue;
    if (/^cancelled$/i.test(find(event, "STATUS")?.value ?? "")) continue;
    const ends = find(event, "DTEND");
    const start = zone(wall);
    const long = ends ? moment(ends) - start : lengthOf(find(event, "DURATION")?.value ?? "PT0S");
    if (long >= DAY) continue;
    const declined = event.lines.some(l => l.name === "ATTENDEE" && /declined/i.test(l.with.PARTSTAT ?? "") && me.includes("@") && l.value.toLowerCase().includes(me));
    if (declined) continue;

    const uid = find(event, "UID")?.value ?? "";
    const skipped = new Set(event.lines.filter(l => l.name === "EXDATE").flatMap(l => l.value.split(",").map(value => moment({ ...l, value }))));
    let times = [start];
    if (rule) {
      times = [...repeats(wall, rule, from - DAY - long, to + DAY)].map(zone);
      if (rule.until) {
        const last = wallOf(rule.until);
        const until = last.utc ? last.wall : zone(last.whole ? last.wall + DAY - 1000 : last.wall);
        times = times.filter(t => t <= until);
      }
      for (const taken of moved.get(uid) ?? []) skipped.add(taken);
    }
    times.push(...event.lines.filter(l => l.name === "RDATE").flatMap(l => l.value.split(",").map(value => moment({ ...l, value }))));
    const near = times.filter(t => t + long > from && t < to && !skipped.has(t));
    if (!near.length) continue;

    const said = (name: string) => plain(find(event, name)?.value);
    const notes = said("DESCRIPTION").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
    const places = [said("X-GOOGLE-CONFERENCE"), said("X-MICROSOFT-SKYPETEAMSMEETINGURL"), said("CONFERENCE"), said("LOCATION"), said("URL"), said("DESCRIPTION")];
    const join = places.map(p => p.match(MEETING_LINK)?.[0]).find(Boolean);
    const where = said("LOCATION");
    const short = notes.split("\n").map(l => l.trim()).filter(l => l && !MEETING_LINK.test(l) && !/^[-─_=*~:. ]+$|^(join|meeting id|passcode|one tap|dial|find your local)/i.test(l)).slice(0, 2).join(" ").slice(0, 200);
    for (const at of near) found.push({ id: uid + at, title: said("SUMMARY") || "Busy", start: at, end: at + long, ...(where && !MEETING_LINK.test(where) ? { where } : {}), ...(join ? { join } : {}), ...(short ? { notes: short } : {}) });
  }
  return found.sort((a, b) => a.start - b.start);
}
