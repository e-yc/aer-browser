// The next meeting, read from an open calendar. Google and Outlook both write
// each event out in full for people who listen to the page, and that is what
// is read here: the times, the name, the place, and the day.
import type { Meeting, Report, Site } from "./types";
import { $, $$, clock, day, press, shown, until } from "./kit";
import { MEETING_LINK } from "./calls";

const MONTHS = "January February March April May June July August September October November December".split(" ");
const hourOf = (text: string, half?: string): [number, number] | null => {
  const found = text.trim().match(/^(\d{1,2})(?:[:.](\d{2}))?\s*([ap])?\.?m?\.?$/i);
  if (!found) return null;
  const letter = (found[3] ?? half ?? "").toLowerCase();
  const hour = Number(found[1]), minute = Number(found[2] ?? 0);
  return hour > 24 || minute > 59 ? null : [letter ? (hour % 12) + (letter === "p" ? 12 : 0) : hour, minute];
};

/** "10:30am to 11am, Weekly sync, Ann Lee, Accepted, Location: Room 2, December 22, 2026" */
export function eventOf(text: string, id: string, now = Date.now()): Meeting | null {
  const said = text.replace(/\s+/g, " ").trim();
  if (/(^|, ?)all[ -]day( event)?(,|$)/i.test(said)) return null;
  // "22 – 24" may be days, or a part of the name, and "30:28 to 31:29" a result.
  // Hours are told by their minutes or by the half of the day, and by being hours.
  const time = [...said.matchAll(/(?:from )?(\d{1,2}(?:[:.]\d{2})?\s*(?:[ap]\.?m\.?)?)\s*(?:to|–|-|until)\s*(\d{1,2}(?:[:.]\d{2})?\s*(?:[ap]\.?m\.?)?)(?=[,\s]|$)/gi)]
    .filter(range => /[:.]\d\d|\d\s*[ap]\.?m/i.test(range[0]))
    .map(range => ({ said: range[0], from: hourOf(range[1], /[ap]/i.test(range[1]) ? undefined : range[2].match(/([ap])\.?m/i)?.[1]), to: hourOf(range[2]) }))
    .find(range => range.from && range.to);
  if (!time) return null;
  const date = said.match(new RegExp(`(?:(${MONTHS.join("|")}) (\\d{1,2})|(\\d{1,2}) (${MONTHS.join("|")})),? (\\d{4})`, "i"));
  const day = date ? new Date(Number(date[5]), MONTHS.findIndex(m => m.toLowerCase() === (date[1] ?? date[4]).toLowerCase()), Number(date[2] ?? date[3])) : new Date(new Date(now).setHours(0, 0, 0, 0));
  const start = new Date(day).setHours(...time.from!), end = new Date(day).setHours(...time.to!);
  const rest = said.replace(time.said, "").replace(date?.[0] ?? "\0", "").split(/,\s+/).map(part => part.trim().replace(/^,|,$/g, "")).filter(Boolean);
  const place = rest.find(part => /^location:/i.test(part))?.replace(/^location:\s*/i, "");
  if (rest.some(part => /^declined$/i.test(part))) return null;
  const title = rest.find(part => !/^(accepted|tentative|needs? rsvp|no location|location:|calendar:|all day|busy|free|organizer|recurring|monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i.test(part)) ?? "";
  if (!title) return null;
  return { id, title, start, end: end > start ? end : end + 86400000, ...(place ? { where: place } : {}), ...(MEETING_LINK.test(said) ? { join: said.match(MEETING_LINK)![0] } : { act: id }) };
}

const soon = (meetings: (Meeting | null)[]) => {
  const now = Date.now();
  const once = new Map(meetings.filter(m => !!m && m.end > now && m.start < now + 2 * 86400000).map(m => [m!.title + m!.start, m!]));
  return [...once.values()].sort((a, b) => a.start - b.start).slice(0, 12);
};
const report = (site: string, meetings: Meeting[]): Report | null =>
  meetings.length ? { site, meetings, items: meetings.slice(0, 5).map(m => ({ id: m.act ?? m.id, title: m.title, sub: day(m.start) === "today" ? clock(m.start) : day(m.start) + ", " + clock(m.start), url: m.join })) } : { site, lines: [["Next two days", "nothing"]] };

// Presses the event, takes the way in from what opens, and closes it again.
async function join(chip: HTMLElement | null, bubble: string): Promise<string> {
  press(chip);
  const link = await until(() => $$<HTMLAnchorElement>(bubble).map(a => (MEETING_LINK.test(a.href) ? a.href : decodeURIComponent(a.href.match(/[?&]q=([^&]+)/)?.[1] ?? ""))).find(href => MEETING_LINK.test(href)), 4000);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true } as KeyboardEventInit));
  if (!link) throw new Error("This event has no link to a call");
  return link;
}

export const googleCalendar: Site = {
  name: "Google Calendar",
  at: url => url.hostname === "calendar.google.com",
  every: 60000,
  read() {
    const chips = $$("[data-eventid]");
    if (!chips.length && !$('[role="main"]')) return null;
    return report("Google Calendar", soon(chips.map(chip => eventOf(chip.textContent ?? "", chip.dataset.eventid!) ?? eventOf(chip.getAttribute("aria-label") ?? "", chip.dataset.eventid!))));
  },
  acts: { open: id => press($(`[data-eventid="${CSS.escape(id)}"]`)), join: id => join($(`[data-eventid="${CSS.escape(id)}"]`), '[role="dialog"] a[href]') },
};

export const outlookCalendar: Site = {
  name: "Outlook Calendar",
  at: url => /^outlook\.(live|office|office365)\.com$|^outlook\.cloud\.microsoft$/.test(url.hostname) && url.pathname.startsWith("/calendar"),
  every: 60000,
  read() {
    const chips = $$('[role="button"][aria-label*=" to "]').filter(shown);
    if (!chips.length && !$('[role="main"]')) return null;
    // Outlook names the event first and then its hours.
    return report("Outlook Calendar", soon(chips.map(chip => eventOf(chip.getAttribute("aria-label")!, chip.getAttribute("aria-label")!))));
  },
  acts: { open: id => press($(`[aria-label="${CSS.escape(id)}"]`)), join: id => join($(`[aria-label="${CSS.escape(id)}"]`), '[role="dialog"] a[href], [data-app-section="CalendarItemPeek"] a[href]') },
};
