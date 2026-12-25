// What a site's own frontend tells the sidebar. There is one vocabulary for
// every site: the page says what it knows, and the shell draws it, always the
// same way. A site that has nothing to say reports null and is an ordinary tab.

/** Something that can be pressed. The page is told its id. One marked "card" is worth having beside what is playing, too; one marked "go" goes on in the page, which comes in front. */
export type Act = { id: string; name: string; on?: boolean; card?: boolean; go?: boolean };

/** One of a list: a message, a search result, a heading. Pressing it goes to its address, or tells the page to open it. */
export type Choice = { id: string; title: string; sub?: string; url?: string; on?: boolean };

/** Something under way, which keeps a place at the foot of the sidebar wherever the person is. */
export type Live = {
  title: string;
  sub?: string;
  /** Counted down to, beside "sub": milliseconds since 1970. */
  until?: number;
  /** How far along, from 0 to 1. */
  at?: number;
  acts?: Act[];
};

export type Meeting = {
  id: string;
  title: string;
  /** Milliseconds since 1970. */
  start: number;
  end: number;
  where?: string;
  /** Where to press Join, when the event says. */
  join?: string;
  notes?: string;
  /** The page's own event, when only pressing it there finds the way in. */
  act?: string;
};

/** What the sky is like: no clouds, some, covered, or something falling from it. */
export type Sky = "clear" | "some" | "clouds" | "rain" | "snow";

/** What the lines are about, where that can be drawn: the shell shows it beside them. */
export type Model =
  /** A plane on its route, or a box on its way to a door: how far along it is, from 0 to 1. */
  | { on: "flight" | "parcel"; at: number }
  /** The weather. For each line that is a time of day, in the same order, the hour it is and the sky then; and when the sun rises and sets. */
  | { on: "weather"; hours: [number, Sky][]; sun: [number, number] };

export type Report = {
  /** The frontend that made this. */
  site: string;
  /** The ring at the end of the row: at work, or wanting the person. */
  state?: "busy" | "wants";
  /** When the work began, for a clock beside it. */
  since?: number;
  /** A word or a number at the end of the row: a price, a score, how many are unread. */
  tag?: string;
  /** A picture, by its address. The host turns it into data, as the shell may load nothing itself. */
  picture?: string;
  /** Facts, each a name and a value. */
  lines?: [string, string][];
  model?: Model;
  /** A passage to read. */
  said?: string;
  items?: Choice[];
  acts?: Act[];
  /** There is a box to write in; this is what it says while empty. The page is told "reply" and the words. */
  reply?: string;
  live?: Live;
  /** A call the person is in: its name, and what the page's own buttons say of the microphone and camera. */
  call?: { title?: string; microphone?: boolean; camera?: boolean };
  /** What is in the person's calendar, for the shell to put in order with everything else. */
  meetings?: Meeting[];
  /** What this costs, for the host to remember and compare. */
  price?: { of: string; value: number; text: string };
  /** This can change while no one has the page open, and Aer may be asked to look again by itself. What is compared is the first line, or the words given here. False says that it has come to its end. A price can change too, and need not say so. */
  follow?: boolean | string;
  /** An extra on an ordinary page: where the tab has been is still shown under it. */
  light?: boolean;
  /** The items still matter once the tab has moved on to one of them, as with a search. */
  trail?: boolean;
  /** The page has a box waiting for a code that was sent to the person. */
  wantsCode?: boolean;
};

/** A site's frontend: where it works, what it says, and what it can be told to do. */
export type Site = {
  name: string;
  at: (url: URL) => boolean;
  read: () => Report | null | Promise<Report | null>;
  /** Each may answer with an address for the shell to open. */
  acts?: Record<string, (value: string) => unknown>;
  /** Read again this often, in milliseconds, even if nothing in the page changed. */
  every?: number;
};
