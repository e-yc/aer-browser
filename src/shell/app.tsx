import { h, render } from "preact";
import type * as preact from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ICONS } from "./icons";
import { AGENT_MARKS } from "./agent-marks";
import { AgentPanel, goOnWith, talkNow, type Talk } from "./agent";
import { addressOf, AGAIN, begunWatch, sameLength, type Begun } from "./begun";
import { listed, siteOf, sitesFor, withSite } from "./protected";
import { brief, drafts, hasPanel, hostOf, Icon, isNews, isWriting, Live, Panel, pullReport, samePage, span, standOf, useSites, type Media, type MediaAction } from "./cards";
import { keepPhoto, keepPicture, keptPhoto, keptPicture, NewTab, sitesOf, smallPicture, type Shown, type Top } from "./newtab";
import type { Pull } from "../sites/github";
import type { Act, Choice, Report } from "../sites/types";

// "fav" tabs are shared by every space; "pin" and "tab" belong to one space.
type Kind = "fav" | "pin" | "tab";
type Tab = {
  loading?: boolean;
  audible?: boolean;
  muted?: boolean;
  name?: string; // a name the user gave it, shown instead of the page's title
  home?: string; // for a pinned tab or favourite: the address it was pinned at
  folder?: string; // for a pinned tab: the folder it is kept in
  cwd?: string; // for a terminal: the folder its shell opens in
  agent?: string; // for a terminal started with a coding agent: the agent's name
  base?: string; // for a review: the commit the changes are measured from
  task?: { repo: string; path: string; branch: string; base: string }; // for an agent given a working copy of its own
  busy?: boolean; // a terminal with something working in it, as the engine judges
  wants?: boolean; // a terminal that rang for attention, or finished a long run, while out of sight
  seen?: number; // when it was last looked at, for putting idle tabs away
  byAgent?: boolean; // opened by an agent rather than by the person
  protected?: boolean; // its page is drawn by the computer's own web engine, which plays protected video
  id: string;
  kind: Kind;
  spaceId: string;
  url: string;
  title: string;
  favicon?: string;
  mark?: string; // its site's mark at its best, for a favourite's tile, where it is shown larger than on a tab
  markOf?: string; // the site that mark is of
  markAt?: number; // and when it was fetched
  loaded?: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
};
// A space's colour is one of the ready-made tints, or a hue and a strength of its own choosing.
type Space = { id: string; name: string; tint: number; icon?: string; custom?: { h: number; c: number }; profile?: boolean; folder?: string };
type Entry = { url: string; title: string };
type Hover = { id: string; entries: Entry[]; index: number } | null;
// The command bar steers the tab in front ("edit"), or looks through where the person has been, or through the windows of other programs.
type Bar = { mode: "edit" | "history" | "windows"; text: string; pick: number } | null;
// What is written in the field of the page a new tab opens on, which of what it offers is picked, and whether that is shown with nothing written.
type Seek = { text: string; pick: number; open: boolean };
const NOTHING: Seek = { text: "", pick: 0, open: false };
type Action = { id: string; title: string; badge: string; enabled: boolean; icon: string };
type MenuItem = { id?: string; label?: string; separator?: boolean };
// Where a dragged tab would land: in which group, and before which tab (null for the end).
type Drop = { kind: Kind; beforeId: string | null; folder?: string };
type LoginOffer = { offer: string; host: string; user: string; update: boolean };
type Folder = { id: string; name: string; spaceId: string; open: boolean; parent?: string };
type Archived = { url: string; title: string; at: number };
// An ordinary tab left alone this long is put away in the archive, where the command bar can still find it.
// The layout: tabs in a sidebar or across the top, the sidebar on either
// side, and the address in a bar of its own or at the head of the sidebar.
type Settings = {
  search: "google" | "duckduckgo" | "bing" | "kagi"; archiveHours: number; pip: boolean; corner: boolean; glance: boolean; block: boolean; little: boolean; sidebarWidth: number; tabs: "side" | "top"; side: "left" | "right"; address: "top" | "sidebar";
  cards: boolean; // what sites say of themselves, in the sidebar
  quietSites: string[]; // except these
  pulls: boolean;
  pullsOpen: boolean;
  pullsSpace?: string; // the one space they show in, if not in all
  calendars: string[]; // private addresses of calendars, in the iCal format
  greet?: string; // the name a new tab greets by; without one, the name the computer knows the person by
  behind: "photo" | "place" | "own"; // what lies behind a new tab: the photograph of the day, a painted place that goes with the space, or a picture of the person's own
  sharp: boolean; // a picture there as it is, not out of focus
  unfinished: boolean; // what was begun and left before its end is kept, and offered there
  hiddenSites: string[]; // sites that are not shown among those gone to most
  protect: boolean; // sites that send protected video open in protected tabs
  protectMore: string[]; // sites the person added to those
  protectLess: string[]; // known ones the person took off
};
const DEFAULTS: Settings = { search: "google", archiveHours: 12, pip: true, corner: true, glance: true, block: true, little: true, sidebarWidth: 248, tabs: "side", side: "left", address: "top", cards: true, quietSites: [], pulls: true, pullsOpen: true, calendars: [], behind: "photo", sharp: false, unfinished: true, hiddenSites: [], protect: true, protectMore: [], protectLess: [] };
// What is being carried: the tab, whether it is shown as a favourite's tile or as a row, what its tile is tinted
// with, where it is, and where it would land.
type Drag = { id: string; tab: Tab; label: string; tile: boolean; tint?: Tint; x: number; y: number; width: number; height: number; drop: Drop | null };
// What was under the pointer when the page was right-clicked.
type PageMenu = { id: string; x: number; y: number; link: string; image: string; selection: string; editable: boolean; canCopy: boolean; canPaste: boolean; scroll: "aer" | "site" | "detected"; host: string; boosted: boolean };
type Session = { tabs: Tab[]; activeId: string | null; spaces?: Space[]; spaceId?: string; theme?: Theme; split?: [string, string] | null; folders?: Folder[]; archived?: Archived[]; settings?: Partial<Settings>; pullsSeen?: Record<string, string>; floating?: Floating[] };
// Where a site's floating window was last put. What else it says is the browser's own affair.
type Floating = { site: string; kind: string } & Record<string, unknown>;

type Glance = { id: string; url: string; parentId: string };
// What one shell leaves the next when a newer build takes its place while Aer
// runs: the tabs as they stand, and what is open.
type Left = {
  session: Session;
  sidebar: boolean;
  agentOpen: boolean;
  settingsOpen: boolean;
  bar: Bar;
  newTab?: { text: string; from: string | null }; // with a new tab's page in front: what was written there, and the tab Escape goes back to
  glance: Glance | null;
  downloads: Download[];
  closed: Tab[];
  talk?: Talk | null;
  drafts?: [string, string][];
  typing?: boolean; // whether the keyboard was the shell's
};

declare const __AER_BUILD__: string;
declare const __AER_MADE__: number;
/** The program that says what plays in a page the computer's own web engine draws, as text (src/sites/protected.ts). */
declare const __AER_PROTECTED__: string;

declare const aer: {
  /** `link` says the page was come to by a link, not asked for by name: such a visit does not count towards the sites gone to most. */
  /** `protect` says which engine draws the page, where the browser has two: left out, the tab's site decides. */
  loadTab(id: string, url: string | null, link?: boolean, protect?: boolean): Promise<void>;
  activateTab(id: string | null): Promise<void>;
  closeTab(id: string, keepHistory?: boolean): Promise<void>;
  navigate(id: string, input: string): Promise<void>;
  command(id: string, command: "back" | "forward" | "reload" | "copy" | "cut" | "paste" | "select-all" | "copy-image" | "inspect" | "toggle-scroll" | "toggle-mute" | "zap"): Promise<void>;
  history(id: string): Promise<{ entries: Entry[]; index: number }>;
  goToIndex(id: string, index: number): Promise<void>;
  freezePage(): Promise<string | null>;
  /** The same for the page beside it in a split view. */
  freezeBeside(): Promise<string | null>;
  thawPage(): Promise<void>;
  hidePage(): Promise<void>;
  popupMenu(items: MenuItem[]): Promise<string | null>;
  copyText(text: string): void;
  setPageBounds(bounds: { x: number; y: number; width: number; height: number }): void;
  platform: string;
  windowControl(action: "minimise" | "maximise" | "fullscreen" | "close" | "flash"): void;
  loadSession(): Promise<Session | null>;
  saveSession(data: unknown): void;
  onTabUpdate(handler: (update: Partial<Tab> & { id: string }) => void): () => void;
  onTabOpened(handler: (opened: { url: string; parentId: string; background: boolean }) => void): () => void;
  onShortcut(handler: (name: string) => void): () => void;
  onShotHover(handler: (id: string) => void): () => void;
  setSidebarMode(mode: "shown" | "compact" | "peek"): void;
  /** How round the page's corners are, and whether a Mac's three buttons are to be seen. It answers how round the window itself is, or nothing where it cannot do this. */
  frameWindow(frame: { radius: number; buttons: boolean }): Promise<Frame | null>;
  /** Floats a drawn note over the page, there in the window, or puts it away. */
  floatNote(note: ({ picture: string } & Box) | null): void;
  /** Where the pointer is, also over what moves the window, of which the shell hears nothing by itself. */
  pointer(): Promise<{ x: number; y: number } | null>;
  /** `protected` names the sites whose pages the computer's own engine is to draw. Tabs that are open follow it at once. */
  setSettings(settings: { search: string; pip: boolean; glance: boolean; block: boolean; little: boolean; side: "left" | "right"; protected: string[] }): void;
  /** What this engine can do that not every one can. "protected": it can hand a tab's page to the computer's own web engine. */
  can(): Promise<string[]>;
  /** The program that goes into every page that engine draws: it says what plays there, and works it. */
  setProtectedProgram(script: string): void;
  /** One tab to that engine, or back to Chromium, whatever the list of sites says. */
  protectTab(id: string, on: boolean, url?: string): Promise<boolean>;
  /** A tab's page was refused the protected playback it asked for, the person having just pressed something there, and plays nothing. */
  onRefused(handler: (refused: { id: string; url: string }) => void): () => void;
  setGlance(glance: { id: string; bounds: { x: number; y: number; width: number; height: number } } | null): void;
  onGlance(handler: (link: { url: string; parentId: string }) => void): () => void;
  setPinned(ids: string[]): void;
  setProfile(id: string, partition: string): void;
  onLoginOffer(handler: (offer: LoginOffer) => void): () => void;
  answerLogin(offer: string, ok: boolean): void;
  listLogins(): Promise<{ id: string; host: string; user: string }[]>;
  removeLogin(id: string): Promise<{ id: string; host: string; user: string }[]>;
  fetchFavicon(url: string): Promise<string>;
  fetchLargeMark(url: string, target?: string): Promise<string>;
  connectClaude(): Promise<string>;
  listWindows(): Promise<{ hwnd: string; title: string }[]>;
  onCramped(handler: (need: { id: string; width: number; height: number } | null) => void): () => void;
  attachWindow(hwnd: string): Promise<boolean>;
  setTerminal(id: string, options: { cwd?: string; run?: string; base?: string }): void;
  createTask(repo: string, name: string): Promise<{ repo: string; path: string; branch: string; base: string; error?: string }>;
  removeTask(repo: string, dir: string): Promise<{ error?: string }>;
  listAgents(): Promise<{ command: string; name: string }[]>;
  pickFolder(): Promise<string | null>;
  onTabWorking(handler: (change: { id: string; working: boolean; ranFor: number }) => void): () => void;
  onTabAttention(handler: (id: string) => void): () => void;
  getBoost(host: string): Promise<string>;
  setBoost(host: string, css: string): void;
  ownActions: boolean;
  onActions(handler: (actions: Action[]) => void): () => void;
  askActions(): void;
  runAction(id: string, bounds: { x: number; y: number; width: number; height: number }): void;
  listExtensions(): Promise<{ id: string; name: string; version: string }[]>;
  removeExtension(id: string): Promise<{ id: string; name: string; version: string }[]>;
  onTabAdopted(handler: (tab: { id: string; url: string; active: boolean; name?: string; agent?: boolean }) => void): () => void;
  onTabSelect(handler: (id: string) => void): () => void;
  onTabRemove(handler: (id: string) => void): () => void;
  onTabAgent(handler: (id: string) => void): () => void;
  recentHistory(): Promise<(Entry & { last: number })[]>;
  /** The sites gone to most, the first the most. Nothing from an engine that keeps no count. */
  topSites(): Promise<Top[] | null>;
  /** The name the computer knows its person by. */
  userName(): Promise<string | null>;
  /** The photograph that lies behind a new tab: the day's, or another one if asked. It comes without its picture if that is the one the shell has; false means there is none to be had, and nothing that the host program is not there yet. */
  photo(have?: string, another?: boolean): Promise<{ id: string; by: string; page: string; image?: string } | false | null>;
  /** What was begun and left before its end, the last played first; nothing while the host program is not there yet. */
  begun(): Promise<Begun[] | null>;
  keepBegun(one: Begun): void;
  /** One of them less: all of them, with no address. */
  dropBegun(url: string | null): void;
  /** The page at this address puts what it plays back where it was left, and starts it. Whether it did. */
  goOn(url: string, at: number, length: number): Promise<boolean | null>;
  onMedia(handler: (update: { id: string; media: Media | null }) => void): () => void;
  mediaAct(id: string, action: MediaAction, seconds?: number): void;
  clearHistory(): void;
  arcAvailable(): Promise<boolean>;
  readArc(): Promise<{ spaces: string[]; folders: { name: string; space: number; parent: number }[]; tabs: { kind: Kind; space: number; folder: number; url: string; title: string }[] } | null>;
  setTheme(theme: Theme): void;
  onEdgeTouched(handler: () => void): () => void;
  onPageEntered(handler: () => void): () => void;
  onPageMenu(handler: (at: PageMenu) => void): () => void;
  find(id: string, text: string, forward: boolean, fresh: boolean): void;
  stopFind(id: string): void;
  onFindResult(handler: (result: { id: string; matches: number; active: number }) => void): () => void;
  onPermissionAsk(handler: (ask: { ask: string; host: string; what: string }) => void): () => void;
  answerPermission(ask: string, ok: boolean): void;
  onDownload(handler: (download: Download) => void): () => void;
  downloadAct(id: string, file: string, action: "open" | "show" | "cancel"): void;
  searchHistory(query: string): Promise<Entry[]>;
  onNote(handler: (text: string) => void): () => void;
  setCompanion(companion: { id: string; bounds: { x: number; y: number; width: number; height: number } } | null): void;
  onSplitFocus(handler: (id: string) => void): () => void;
  setSites(settings: { cards: boolean; quietSites: string[]; pulls: boolean; calendars: string[] }): void;
  siteAct(id: string, act: string, value?: string): Promise<{ trouble?: string; open?: string } | null>;
  refreshList(name: "pulls" | "mail" | "calendar"): void;
  watchSeen(url: string, stop?: boolean): void;
  setFloating(places: Floating[]): void;
  onFloating(handler: (place: Floating) => void): () => void;
  setPaper(paper: { ground: string; dark: boolean; corner: boolean }): void;
  dropCard(site: string): void;
  onUpdateReady(handler: (update: { stamp: string; restart: boolean }) => void): () => void;
  takeUpdate(): void;
  onLeave(handler: (take: (left: Left | null) => void) => void): () => void;
  leftBehind(): Promise<Left | null>;
  /** What is typed goes to the shell, or to the page in front. A box of the shell's that is given the focus does not have it before that. */
  keyboard(shells: boolean): void;
};

// The host answers at once, unless the whole computer is busy. What the person
// was writing is worth a wait then, and is asked for again in case an answer
// went missing. The host itself gives up on a shell after ten seconds.
const whatWasLeft = () =>
  new Promise<Left | null>(done => {
    const end = (left: Left | null) => {
      clearInterval(again);
      clearTimeout(late);
      done(left);
    };
    const ask = () => void aer.leftBehind().then(end);
    const again = setInterval(ask, 1000);
    const late = setTimeout(end, 8000, null);
    ask();
  });

// How wide the margin around the page is with the sidebar put away.
const RIM = 6;
const HOVER_DELAY_MS = 450;
const MAX_HISTORY_ROWS = 8;
const MAX_BAR_ROWS = 6;
const ON_MAC = aer.platform === "darwin";
const MOD = ON_MAC ? "⌘" : "Ctrl+";
// Each space tints the sky behind the window.
const TINTS = ["#c3d9e6", "#cfe0d2", "#ecd6d4", "#e9dfc6", "#d9d5ea", "#c6d2f0", "#f0d8c2", "#cde6e0", "#e8d2e2", "#d9dcdf"];
const TINT_NAMES = ["Sky", "Sage", "Rose", "Sand", "Lilac", "Periwinkle", "Peach", "Mint", "Mauve", "Mist"];
type Theme = "light" | "dark" | "black" | "auto";
type Download = { id: string; name: string; file: string; received: number; total: number; state: "going" | "done" | "failed" };
// How each thing a site may ask for is put to the user.
const WANTS: Record<string, string> = {
  audio: "use your microphone",
  video: "use your camera",
  "audio+video": "use your camera and microphone",
  geolocation: "know your location",
  notifications: "send you notifications",
  midi: "use your MIDI devices",
  midiSysex: "use your MIDI devices",
  "clipboard-read": "read your clipboard",
};
const MAX_CHROMA = 0.1;
// Every space colour is a pale sky of the same lightness; dark mode makes its own deep shade of it.
const skyOf = (space: Space) => (space.custom ? `oklch(0.87 ${space.custom.c} ${space.custom.h})` : TINTS[space.tint % TINTS.length]);
const newId = () => Math.random().toString(36).slice(2, 10);

// A terminal or an agent, as against a web page: work that runs, not a place that is visited.
// Work that ran at least this long is worth a mark when it ends out of sight.
const LONG_RUN_MS = 6000;
const isWork = (tab: Tab) => tab.url.startsWith("aer://terminal") || tab.url.startsWith("aer://window");
const labelOf = (tab: Tab) => tab.name || tab.title || hostOf(tab.url) || "New tab";
/** Where on its site a page is, to be read: without a search or a mark, and with letters as letters. */
function pathOf(url: string) {
  if (!/^https?:/.test(url)) return "";
  const path = new URL(url).pathname.replace(/\/$/, "");
  try {
    const plain = decodeURI(path);
    // What cannot be seen, or turns the line around, stays as it is written.
    return /[\p{C}\p{Z}]/u.test(plain) ? path : plain;
  } catch {
    return path;
  }
}
// A pinned tab that has wandered off the address it was pinned at.
const strayed = (tab: Tab) => tab.kind !== "tab" && !!tab.home && !!tab.url && tab.url.split("#")[0] !== tab.home.split("#")[0];

// One of the icons a space can wear, drawn in the shell's ink at the shell's weight.
function Glyph({ name, size = 17 }: { name: string; size?: number }) {
  const body = ICONS[name];
  if (!body) return null;
  return <svg class="glyph" aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={size > 15 ? 1.5 : 1.7} stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML={{ __html: body }} />;
}

// A terminal wears the mark of the agent it was started with, or else a terminal's own.
function WorkMark({ tab }: { tab: Tab }) {
  const agent = tab.agent ? AGENT_MARKS[tab.agent] : undefined;
  if (agent) return <svg class="mark agent-mark" aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" dangerouslySetInnerHTML={{ __html: agent }} />;
  // A window with a prompt in it, drawn to the mark's own 15 pixels so its lines stay crisp.
  return (
    <svg class="mark work-mark" aria-hidden="true" viewBox="0 0 15 15" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">
      <rect x="1.1" y="2.1" width="12.8" height="10.8" rx="2.6" />
      <path d="M4.3 5.9 6.3 7.5 4.3 9.1M7.7 9.3h2.9" />
    </svg>
  );
}

// A site with no icon of its own gets its initial on a plain tile, the same for every site.
function LetterMark({ tab }: { tab: Tab }) {
  return (
    <span class="mark letter">
      <span>{(hostOf(tab.url) || labelOf(tab)).slice(0, 1).toUpperCase()}</span>
    </span>
  );
}

// Pick a colour the site actually uses. Group similar pixels and give colour
// more weight than a white background or a black outline.
function favouriteColour(image: HTMLImageElement) {
  const pen = new OffscreenCanvas(16, 16).getContext("2d", { willReadFrequently: true });
  if (!pen) return;
  pen.drawImage(image, 0, 0, 16, 16);
  const { data } = pen.getImageData(0, 0, 16, 16);
  const weights = new Uint32Array(8 * 8 * 8);
  let best = 0;
  let pick = -1;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
    if (a < 128) continue;
    // Eight levels per channel keep slight changes along an edge together.
    const group = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    weights[group] += a * (12 + Math.max(r, g, b) - Math.min(r, g, b));
    if (weights[group] > best) {
      best = weights[group];
      pick = i;
    }
  }
  if (pick < 0) return;
  const [r, g, b] = data.subarray(pick, pick + 3);
  const tone = Math.max(r, g, b) < 80 ? "dark" : Math.min(r, g, b) > 205 ? "light" : undefined;
  return { colour: `rgb(${r} ${g} ${b})`, tone };
}

// What a favourite's tile shows: its site's mark at its best, for as long as it stands on that site, and the
// tab's own icon else.
const tileMark = (tab: Tab) => (tab.mark && tab.markOf === hostOf(tab.url) ? tab.mark : tab.favicon);
// A mark a site handed over, as a tile keeps it: nothing if it is no larger than a tab's icon, a drawing as it
// is, and a picture made no larger than a tile can use, so that what is saved with the tabs stays small.
async function markForTile(picture: string | undefined): Promise<string> {
  if (!picture?.startsWith("data:image/")) return "";
  if (picture.startsWith("data:image/svg+xml")) return picture.length < 140_000 ? picture : "";
  const image = new Image();
  image.src = picture;
  await image.decode();
  const [wide, tall] = [image.naturalWidth, image.naturalHeight];
  if (Math.max(wide, tall) < 64) return "";
  if (Math.max(wide, tall) <= 160 && picture.length < 60_000) return picture;
  const sheet = document.createElement("canvas");
  const scale = 128 / Math.max(wide, tall);
  Object.assign(sheet, { width: Math.round(wide * scale), height: Math.round(tall * scale) });
  const pen = sheet.getContext("2d")!;
  pen.imageSmoothingQuality = "high";
  pen.drawImage(image, 0, 0, sheet.width, sheet.height);
  return sheet.toDataURL("image/png");
}
type Tint = ReturnType<typeof favouriteColour>;
// first: the tint its tile had where it lay, for one that is being carried, so that it is itself from the first moment.
function FavouriteIcon({ tab, onError, first }: { tab: Tab; onError: () => void; first?: Tint }) {
  const [accent, setAccent] = useState<Tint>(first);
  const shown = tileMark(tab);
  const wash = useRef<HTMLCanvasElement>(null);
  function loaded(image: HTMLImageElement) {
    // Electron can supply a remote URL. Draw it into one pixel without
    // reading cross-origin pixels or requesting the image again.
    if (wash.current) {
      const pen = wash.current.getContext("2d");
      if (!pen) return;
      pen.imageSmoothingQuality = "high";
      pen.drawImage(image, 0, 0, 1, 1);
    } else {
      setAccent(favouriteColour(image));
    }
  }
  return (
    <span class="fav-icon" data-tone={accent?.tone} style={{ "--accent": accent?.colour }}>
      {shown && !shown.startsWith("data:") && <canvas ref={wash} width="1" height="1" aria-hidden="true" />}
      {shown ? <img src={shown} alt="" draggable={false} onError={onError} onLoad={e => loaded(e.currentTarget)} /> : <LetterMark tab={tab} />}
    </span>
  );
}

/** How round the window is, and whether the engine can float a note over the page. */
type Frame = { corner: number; floats?: boolean };
type Box = { x: number; y: number; width: number; height: number };

/** A few words on a slip of the window's own paper, for the engine to float over the page: at the top of it, in the middle. */
async function slipOf(text: string, over: DOMRect): Promise<{ picture: string } & Box> {
  const font = '13px "Instrument Sans"', edge = 18, tall = 32, inset = 15;
  await document.fonts.load(font);
  const { color, backgroundColor } = getComputedStyle(document.querySelector(".window")!);
  const canvas = document.createElement("canvas"), pen = canvas.getContext("2d")!, scale = devicePixelRatio;
  pen.font = font;
  const wide = Math.ceil(Math.min(over.width - 2 * edge, pen.measureText(text).width + 2 * inset));
  const width = wide + 2 * edge, height = tall + 2 * edge;
  Object.assign(canvas, { width: width * scale, height: height * scale });
  pen.scale(scale, scale);
  const slip = new Path2D();
  slip.roundRect(edge, edge, wide, tall, 11);
  // Raised as a favourite is, and lit from the same side.
  pen.fillStyle = backgroundColor;
  for (const [x, y, blur, dark] of [[1, 1.5, 2, 0.16], [4, 6, 14, 0.24]]) {
    Object.assign(pen, { shadowColor: `rgb(12 15 17 / ${dark})`, shadowOffsetX: x * scale, shadowOffsetY: y * scale, shadowBlur: blur * scale });
    pen.fill(slip);
  }
  pen.shadowColor = "transparent";
  Object.assign(pen, { font, strokeStyle: color, globalAlpha: 0.14, lineWidth: 1 });
  pen.stroke(slip);
  pen.globalAlpha = 1;
  pen.fill(slip);
  Object.assign(pen, { fillStyle: color, textAlign: "center", textBaseline: "middle" });
  pen.fillText(text, width / 2, height / 2 + 0.5, wide - 2 * inset);
  return { picture: canvas.toDataURL(), x: Math.round(over.x + (over.width - width) / 2), y: Math.round(over.y + 14 - edge), width, height };
}

// Whether the window fills the screen. A Mac puts its three buttons away there by itself.
function useWholeScreen() {
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    const media = matchMedia("(display-mode: fullscreen)");
    const tell = () => setWhole(media.matches);
    tell();
    media.addEventListener("change", tell);
    return () => media.removeEventListener("change", tell);
  }, []);
  return whole;
}

function App() {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [spaces, setSpaces] = useState<Space[]>([{ id: "home", name: "", tint: 0 }]);
  const [spaceId, setSpaceId] = useState("home");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [hover, setHover] = useState<Hover>(null);
  const shownHistories = useRef(new Map<string, NonNullable<Hover>>());
  const lastFav = useRef("");
  const favFrom = useRef(0); // how tall the panel was before it was this one's
  const [bar, setBar] = useState<Bar>(null);
  // With no tab in front, the page in its place is the one a new tab opens on. It has a field to say where to go.
  const blank = ready && !activeId;
  const [seek, setSeek] = useState<Seek>(NOTHING);
  const seekRef = useRef<HTMLInputElement>(null);
  const [still, setStill] = useState<string | null>(null);
  const [stillBeside, setStillBeside] = useState<string | null>(null);
  const [sidebar, setSidebar] = useState(true);
  // With the sidebar hidden, touching the left edge slides it out over the page.
  const [peek, setPeek] = useState(false);
  const peekFrozen = useRef(false); // the page is a still picture because of the peek
  const menuHeld = useRef(false); // a menu opened from the sidebar keeps the peek open
  const asideRef = useRef<HTMLElement>(null);

  // The page is a native layer above everything the shell draws, so the
  // sidebar can only lie over it while the page is swapped for a still picture.
  async function startPeek() {
    if (state.current.sidebar || peekFrozen.current || glanceRef.current) return;
    peekFrozen.current = true;
    await freeze(!state.current.bar);
    setPeek(true);
  }

  // Swap the live page for a picture of it: take the picture, wait until it is
  // decoded and painted, and only then move the live page out of the way. If it
  // is wanted back by then, it stays.
  const stillTurn = useRef(0);
  async function freeze(replace: boolean) {
    const turn = ++stillTurn.current;
    // With no tab in front there is no page to take a picture of: what is there is the shell's own drawing.
    if (!state.current.activeId) {
      setStill(null);
      setStillBeside(null);
      return;
    }
    const images = await Promise.all([aer.freezePage(), state.current.split ? aer.freezeBeside() : null]);
    for (const image of images) {
      if (!image) continue;
      const probe = new Image();
      probe.src = image;
      await probe.decode().catch(() => {});
    }
    if (stillTurn.current !== turn) return;
    if (images[0] || replace) {
      setStill(images[0]);
      setStillBeside(images[1]);
    }
    // Two frames, so the picture is on screen; but never wait long on a window that is not painting.
    await Promise.race([new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))), new Promise(done => setTimeout(done, 120))]);
    if (stillTurn.current === turn) await aer.hidePage();
  }

  // Coming back, the picture stays up for a moment after the live page returns.
  function thaw() {
    const turn = ++stillTurn.current;
    // Nor is there one to bring back. The browser has a blank page of its own then, which is not to be seen.
    if (state.current.activeId) aer.thawPage();
    setTimeout(() => {
      if (stillTurn.current !== turn) return;
      setStill(null);
      setStillBeside(null);
    }, 120);
  }

  function endPeek() {
    if (!menuHeld.current) setPeek(false);
  }
  // The agent's panel may stand between the page and the side the sidebar comes from.
  const agentThere = useRef(false);
  // The head of a sidebar over the page moves the window, and a Mac's three buttons lie there. Both are
  // the window's own affair, so the pointer is said to have left when it has only come to them. For as
  // long as nothing more is heard of it, the engine is asked where it is.
  const unheard = useRef(0);
  function leaveSidebar(x: number, y: number) {
    const over = (x: number, y: number) => {
      const r = asideRef.current!.getBoundingClientRect();
      return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
    };
    clearInterval(unheard.current);
    if (!over(x, y)) return endPeek();
    unheard.current = window.setInterval(async () => {
      const at = await aer.pointer();
      if (at && !over(at.x, at.y)) endPeek();
    }, 200);
  }
  useEffect(() => () => clearInterval(unheard.current), [peek]);

  // The right-click menu is Aer's own, drawn in the sidebar where it was asked for.
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[]; pick: number; anywhere?: boolean; done: (id: string | null) => void } | null>(null);
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const pointer = useRef({ x: 0, y: 0 });

  function closeMenu(id: string | null) {
    menuRef.current?.done(id);
    setMenu(null);
  }

  // The page is a native layer the menu cannot be drawn over, so it is kept within the sidebar.
  function placeMenu(el: HTMLDivElement | null) {
    const open = menuRef.current;
    if (!el || !open) return;
    // A menu for the page lies over a still picture of it, so it may go anywhere.
    const right = open.anywhere ? window.innerWidth - 4 : asideRef.current!.getBoundingClientRect().right;
    el.style.left = Math.max(6, Math.min(open.x, right - el.offsetWidth - 4)) + "px";
    el.style.top = Math.max(6, Math.min(open.y, window.innerHeight - el.offsetHeight - 8)) + "px";
    if (!el.contains(document.activeElement)) el.focus();
  }

  function menuKey(event: KeyboardEvent) {
    const open = menuRef.current;
    if (!open) return;
    const choices = open.items.map((item, index) => (item.separator ? -1 : index)).filter(index => index >= 0);
    if (event.key === "Escape") closeMenu(null);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const at = choices.indexOf(open.pick);
      const next = event.key === "ArrowDown" ? (at + 1) % choices.length : (at <= 0 ? choices.length : at) - 1;
      setMenu({ ...open, pick: choices[next] });
    }
    if (event.key === "Enter" && open.pick >= 0) closeMenu(open.items[open.pick].id ?? null);
  }

  // Clicking the page, or another window, puts the menu away.
  useEffect(() => {
    if (!menu) return;
    const away = () => closeMenu(null);
    window.addEventListener("blur", away);
    window.addEventListener("resize", away);
    return () => {
      window.removeEventListener("blur", away);
      window.removeEventListener("resize", away);
    };
  }, [!!menu]);

  // Right-clicking the page: the page becomes a still picture for as long as the menu is up.
  async function pageMenu(at: PageMenu) {
    const tab = state.current.tabs.find(t => t.id === at.id);
    if (!tab || at.id !== state.current.activeId || state.current.bar || peekFrozen.current || menuRef.current) return;
    const short = at.selection.length > 18 ? at.selection.slice(0, 17) + "…" : at.selection;
    const rule = { separator: true };
    const items: MenuItem[] = [
      ...(at.link ? [{ id: "open-link", label: "Open link in new tab" }, { id: "split-link", label: "Open link in split view" }, { id: "copy-link", label: "Copy link address" }, rule] : []),
      ...(at.image ? [{ id: "open-image", label: "Open image in new tab" }, { id: "copy-image", label: "Copy image" }, { id: "copy-image-link", label: "Copy image address" }, rule] : []),
      ...(at.editable ? [...(at.canCopy ? [{ id: "cut", label: "Cut" }, { id: "copy", label: "Copy" }] : []), ...(at.canPaste ? [{ id: "paste", label: "Paste" }] : []), { id: "select-all", label: "Select all" }, rule] : []),
      ...(!at.editable && at.selection ? [{ id: "copy", label: "Copy" }, { id: "search", label: "Search for “" + short + "”" }, { id: "ask", label: "Ask the agent about it" }, rule] : []),
      ...(tab.canGoBack ? [{ id: "back", label: "Back" }] : []),
      ...(tab.canGoForward ? [{ id: "forward", label: "Forward" }] : []),
      { id: "reload", label: "Reload" },
      { id: "copy-page", label: "Copy page link" },
      rule,
      { id: "zap", label: "Hide this element" },
      { id: "boost", label: at.boosted ? "Edit this site’s boost" : "Boost this site" },
      // A site found to have its own scrollbar keeps it without being asked.
      ...(at.scroll === "aer" ? [{ id: "toggle-scroll", label: "Use this site’s scrollbar" }] : at.scroll === "site" ? [{ id: "toggle-scroll", label: "Use Aer’s scrollbar" }] : []),
      { id: "inspect", label: "Inspect" },
    ];
    const r = pageRef.current!.getBoundingClientRect();
    await freeze(true);
    pointer.current = { x: r.x + at.x, y: r.y + at.y };
    const choice = await heldMenu(items, true);
    thaw();
    if (choice === "open-link") addTab(at.link, { afterId: tab.id, background: true, link: true });
    if (choice === "split-link") {
      const made = addTab(at.link, { afterId: tab.id, background: true, link: true });
      setSplit([tab.id, made]);
    }
    if (choice === "copy-link") aer.copyText(at.link);
    if (choice === "open-image") addTab(at.image, { afterId: tab.id, background: true, link: true });
    if (choice === "copy-image-link") aer.copyText(at.image);
    if (choice === "search") addTab("", { input: at.selection });
    if (choice === "ask") askAgent("About this, from the page: “" + at.selection.slice(0, 4000) + "” ", false);
    if (choice === "copy-page") aer.copyText(tab.url);
    if (choice === "zap") aer.command(tab.id, "zap");
    if (choice === "boost") openBoost(at.host);
    if (choice === "back" || choice === "forward" || choice === "reload" || choice === "copy" || choice === "cut" || choice === "paste" || choice === "select-all" || choice === "copy-image" || choice === "inspect" || choice === "toggle-scroll") aer.command(tab.id, choice);
  }

  async function heldMenu(items: MenuItem[], anywhere = false) {
    menuHeld.current = true;
    menuRef.current?.done(null);
    let choice: string | null = null;
    try {
      choice = await new Promise<string | null>(done => setMenu({ ...pointer.current, items, pick: -1, anywhere, done }));
      return choice;
    } finally {
      // Choosing "Change icon" opens the icon picker in the same place, so the sidebar stays as it is.
      menuHeld.current = choice === "icon";
      if (choice !== "icon" && peekFrozen.current && !asideRef.current?.matches(":hover")) setPeek(false);
    }
  }

  // The icon picker: a pane of icons over the foot of the sidebar, for the space named.
  const [picking, setPicking] = useState<string | null>(null);
  const picked = spaces.find(s => s.id === picking);
  function changeSpace(change: Partial<Space>) {
    const id = picking;
    setSpaces(list => list.map(s => (s.id === id ? { ...s, ...change } : s)));
  }

  // Light or dark, or whichever the system is in. Pages are told the same, so
  // a site with a dark design of its own shows it.
  const [theme, setTheme] = useState<Theme>("auto");
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const dark = theme === "dark" || theme === "black" || (theme === "auto" && systemDark);

  // The colour pad: hue runs across it, strength runs up it.
  function padMove(event: PointerEvent) {
    const r = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - r.left) / r.width));
    const y = Math.min(1, Math.max(0, (event.clientY - r.top) / r.height));
    changeSpace({ custom: { h: Math.round(x * 360), c: Math.round((1 - y) * MAX_CHROMA * 1000) / 1000 } });
  }
  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const changed = () => setSystemDark(query.matches);
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
  }, []);
  useEffect(() => {
    if (ready) aer.setTheme(theme);
  }, [theme, ready]);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.classList.toggle("black", theme === "black");
  }, [dark, theme]);

  function closePicker() {
    setPicking(null);
    menuHeld.current = false;
    if (peekFrozen.current && !asideRef.current?.matches(":hover")) setPeek(false);
  }
  function placePicker(el: HTMLDivElement | null) {
    if (!el) return;
    const side = asideRef.current!.getBoundingClientRect();
    if (strip) {
      // Hung under the row of tabs: settings at its far end, where their button is.
      el.style.width = "236px";
      el.style.left = (el.classList.contains("settings") ? side.right - 242 : side.left + 6) + "px";
      el.style.top = side.bottom + 2 + "px";
      el.style.bottom = "auto";
      el.style.maxHeight = window.innerHeight - side.bottom - 14 + "px";
      el.style.overflowY = "auto";
      el.style.transformOrigin = "20px 0";
    } else {
      el.style.left = Math.max(6, Math.min(side.left + 6, window.innerWidth - 242)) + "px";
      el.style.width = Math.min(side.width - 12, 236) + "px";
      el.style.top = "auto";
      el.style.bottom = window.innerHeight - side.bottom + 34 + "px";
      // Settings have grown past a short window's height: the pane scrolls rather than run off the top.
      el.style.maxHeight = side.bottom - 42 + "px";
      el.style.overflowY = "auto";
      el.style.transformOrigin = "";
    }
    if (!el.contains(document.activeElement)) el.focus();
  }
  useEffect(() => {
    if (!picking) return;
    const away = () => closePicker();
    window.addEventListener("blur", away);
    window.addEventListener("resize", away);
    return () => {
      window.removeEventListener("blur", away);
      window.removeEventListener("resize", away);
    };
  }, [picking]);
  const [renaming, setRenaming] = useState(false);

  // The middle of the top bar is the address, and also where Aer speaks:
  // a site asking for something, find in page, or a passing note such as the zoom.
  const [find, setFind] = useState<{ text: string; matches: number; active: number } | null>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const [asks, setAsks] = useState<{ ask: string; host: string; what: string }[]>([]);
  const [note, setNote] = useState<string | null>(null);
  // A newer build that waits for the person, and whether it takes a restart.
  const [update, setUpdate] = useState<{ stamp: string; restart: boolean } | null>(null);
  const [downloads, setDownloads] = useState<Download[]>([]);
  const [suggest, setSuggest] = useState<Entry[]>([]);
  function closeFind() {
    setFind(null);
    if (state.current.activeId) aer.stopFind(state.current.activeId);
  }
  function answer(ok: boolean) {
    aer.answerPermission(asks[0].ask, ok);
    setAsks(list => list.slice(1));
  }
  async function downloadMenu(item: Download) {
    const choice = await heldMenu([
      ...(item.state === "done" ? [{ id: "open", label: "Open" }, { id: "show", label: "Show in folder" }] : []),
      ...(item.state === "going" ? [{ id: "cancel", label: "Cancel" }] : []),
      ...(item.state !== "going" ? [{ id: "clear", label: "Clear" }, { id: "clear-all", label: "Clear all" }] : []),
    ]);
    if (choice === "open" || choice === "show" || choice === "cancel") aer.downloadAct(item.id, item.file, choice);
    if (choice === "clear") setDownloads(list => list.filter(d => d.id !== item.id));
    if (choice === "clear-all") setDownloads(list => list.filter(d => d.state === "going"));
  }
  useEffect(() => {
    let noteTimer = 0;
    const off = [
      aer.onFindResult(result => setFind(now => now && { ...now, matches: result.matches, active: result.active })),
      aer.onPermissionAsk(ask => setAsks(list => [...list, ask])),
      aer.onDownload(item => setDownloads(list => (list.some(d => d.id === item.id) ? list.map(d => (d.id === item.id ? item : d)) : [item, ...list]))),
      aer.onNote(text => {
        setNote(text);
        clearTimeout(noteTimer);
        // Long enough to be read.
        noteTimer = window.setTimeout(() => setNote(null), Math.max(1100, text.length * 70));
      }),
      aer.onUpdateReady(setUpdate),
    ];
    return () => off.forEach(stop => stop());
  }, []);
  // Find belongs to the tab it was opened on.
  useEffect(() => setFind(null), [activeId]);
  // What the command bar, or a new tab's field, can offer from the pages visited before.
  const sought = (bar ? bar.text : blank ? seek.text : "").trim();
  useEffect(() => {
    let current = true;
    if (sought) aer.searchHistory(sought).then(found => current && setSuggest(found));
    else setSuggest([]);
    return () => {
      current = false;
    };
  }, [sought]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragging = useRef(false);

  // Dragging a tab. It moves within its group, between pinned and unpinned, and
  // in and out of the favourites; a short press without travel is still a click.
  function dropAt(x: number, y: number, id: string): Drop | null {
    const aside = asideRef.current!;
    const box = aside.getBoundingClientRect();
    const others = (selector: string) =>
      [...aside.querySelectorAll<HTMLElement>(selector)].filter(el => el.dataset.id !== id).map(el => ({ id: el.dataset.id!, r: el.getBoundingClientRect() }));
    if (strip) {
      // Across the top the groups follow one another along the row, so only x tells them apart.
      if (y < box.top - 30 || y > box.bottom + 30 || x < box.left || x > box.right) return null;
      const before = (selector: string) => others(selector).find(({ r }) => x < r.left + r.width / 2)?.id ?? null;
      const favEnd = aside.querySelector(".favs")?.getBoundingClientRect().right;
      if (favEnd !== undefined && x < favEnd + 3) return { kind: "fav", beforeId: before(".fav") };
      for (const head of aside.querySelectorAll<HTMLElement>(".folder-row")) {
        const r = head.getBoundingClientRect();
        if (x >= r.left && x <= r.right) return { kind: "pin", beforeId: null, folder: head.dataset.folder };
      }
      const pinEnd = aside.querySelector(".pinned")?.getBoundingClientRect().right;
      const along: Kind = pinEnd !== undefined && x < pinEnd + 4 ? "pin" : "tab";
      return { kind: along, beforeId: before(along === "pin" ? ".pinned .tab" : ".today .tab") };
    }
    if (x < box.left - 40 || x > box.right + 40 || y < box.top || y > box.bottom) return null;
    const favZone = aside.querySelector(".favs")?.getBoundingClientRect();
    if (favZone && y < favZone.bottom + 3) {
      const hit = others(".fav").find(({ r }) => y < r.top || (y < r.bottom && x < r.left + r.width / 2));
      return { kind: "fav", beforeId: hit?.id ?? null };
    }
    // Onto a folder's name: into that folder.
    for (const head of aside.querySelectorAll<HTMLElement>(".folder-row")) {
      const r = head.getBoundingClientRect();
      if (y >= r.top && y <= r.bottom) return { kind: "pin", beforeId: null, folder: head.dataset.folder };
    }
    const pinZone = aside.querySelector(".pinned")?.getBoundingClientRect();
    const kind: Kind = pinZone && y < pinZone.bottom + 4 ? "pin" : "tab";
    const hit = others(kind === "pin" ? ".pinned .tab" : ".today .tab").find(({ r }) => y < r.top + r.height / 2);
    return { kind, beforeId: hit?.id ?? null };
  }

  function moveTab(id: string, drop: Drop) {
    setTabs(list => {
      const tab = list.find(t => t.id === id);
      if (!tab) return list;
      const sid = state.current.spaceId;
      const rest = list.filter(t => t.id !== id);
      let at = drop.beforeId ? rest.findIndex(t => t.id === drop.beforeId) : -1;
      if (at < 0) {
        // The end of a group is just after its last tab, so the order kept is the order seen.
        const last = rest.map(t => t.kind === drop.kind && (drop.kind === "fav" || t.spaceId === sid)).lastIndexOf(true);
        at = last < 0 ? rest.length : last + 1;
      }
      // Dropped among a folder's tabs, it joins that folder.
      const folder = drop.kind === "pin" ? (drop.folder ?? rest.find(t => t.id === drop.beforeId)?.folder) : undefined;
      return [...rest.slice(0, at), { ...tab, kind: drop.kind, spaceId: sid, folder, home: drop.kind === "tab" ? undefined : (tab.home ?? tab.url) }, ...rest.slice(at)];
    });
  }

  // What is carried is the thing itself: a favourite's tile for as long as it would land among the favourites,
  // a row for as long as it would land among the tabs. It leaves from where it lay.
  const dragFrozen = useRef(false); // the page is a still picture because something carried lies over it
  // Where what was carried was let go, and where everything else in the sidebar lay just then.
  const landing = useRef<{ id: string; x: number; y: number; lay: Map<string, DOMRect> } | null>(null);
  function grab(event: PointerEvent, tab: Tab) {
    if (event.button !== 0 || (event.target as Element).closest(".tab-close, .tab-act, .history, input")) return;
    const el = event.currentTarget as HTMLElement;
    const from = el.getBoundingClientRect();
    const x0 = event.clientX;
    const y0 = event.clientY;
    const wasTile = tab.kind === "fav";
    const icon = el.querySelector<HTMLElement>(".fav-icon");
    const tint = icon?.style.getPropertyValue("--accent") ? ({ colour: icon.style.getPropertyValue("--accent"), tone: icon.dataset.tone } as Tint) : undefined;
    let moving = false;
    let carried: Drag | null = null;
    const move = (e: PointerEvent) => {
      if (!moving && Math.hypot(e.clientX - x0, e.clientY - y0) < 5) return;
      if (!moving) {
        moving = true;
        dragging.current = true;
        clearTimeout(hoverTimer.current);
        setHover(null);
        el.setPointerCapture(e.pointerId);
      }
      const aside = asideRef.current!;
      const drop = dropAt(e.clientX, e.clientY, tab.id);
      const tile = (drop?.kind ?? tab.kind) === "fav";
      let place: { x: number; y: number; width: number; height: number };
      if (tile === wasTile) {
        // As it lay: a tile exactly, a row by its own left end or by the hand, whichever is nearer.
        place = wasTile
          ? { x: from.left + e.clientX - x0, y: from.top + e.clientY - y0, width: from.width, height: from.height }
          : { x: Math.min(from.left, x0 - 24) + e.clientX - x0, y: from.top + e.clientY - y0, width: Math.max(from.width, 170), height: from.height };
      } else if (tile) {
        // A row that would become a favourite is as large as the favourites are, under the hand.
        const one = aside.querySelector<HTMLElement>(".fav:not(.lifted)");
        const width = one?.offsetWidth ?? 72;
        const height = one?.offsetHeight ?? 30;
        place = { x: e.clientX - width / 2, y: e.clientY - height / 2, width, height };
      } else {
        // A favourite that would become a tab is a row, held near its left end.
        const width = strip ? 170 : Math.max(170, aside.querySelector<HTMLElement>(".tabs")?.clientWidth ?? 0);
        place = { x: e.clientX - 24, y: e.clientY - 17, width, height: 34 };
      }
      // The page is a native layer above everything the shell draws, so what is carried out over it is seen
      // only over a still picture of it. Within the sidebar the page stays live.
      const stage = document.querySelector(".stage")?.getBoundingClientRect();
      const out = !!stage && place.x < stage.right && place.x + place.width > stage.left && place.y < stage.bottom && place.y + place.height > stage.top;
      if (out && !dragFrozen.current && !state.current.bar && !peekFrozen.current && !stripFrozen.current && !glanceRef.current && !menuRef.current) {
        dragFrozen.current = true;
        void freeze(true);
      }
      carried = { id: tab.id, tab, label: labelOf(tab), tile, tint, ...place, drop };
      setDrag(carried);
    };
    const end = (e: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (!moving) return;
      const drop = e.type === "pointerup" ? dropAt(e.clientX, e.clientY, tab.id) : null;
      // It comes to rest from where it was let go: in its new place, or back in the one it left.
      landing.current = carried && { id: tab.id, x: carried.x, y: carried.y, lay: new Map([...asideRef.current!.querySelectorAll<HTMLElement>("[data-id]")].map(row => [row.dataset.id!, row.getBoundingClientRect()])) };
      setDrag(null);
      if (drop) moveTab(tab.id, drop);
      // The release is followed by a click, which must not also open the tab.
      setTimeout(() => {
        dragging.current = false;
        if (peekFrozen.current && !asideRef.current?.matches(":hover")) setPeek(false);
      }, 0);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }
  // Once the list is drawn again without what was carried, the tab glides from where it was let go to where it
  // lies now, whatever made room for it glides to where it lies now, and only then does the live page come back.
  useLayoutEffect(() => {
    const from = landing.current;
    if (!from || drag) return;
    landing.current = null;
    const back = () => {
      if (!dragFrozen.current) return;
      dragFrozen.current = false;
      if (!state.current.bar && !peekFrozen.current && !stripFrozen.current) thaw();
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return back();
    const glides: Promise<unknown>[] = [];
    for (const row of asideRef.current?.querySelectorAll<HTMLElement>("[data-id]") ?? []) {
      const to = row.getBoundingClientRect();
      const was = row.dataset.id === from.id ? from : from.lay.get(row.dataset.id!);
      if (!was || !to.width) continue;
      const [dx, dy] = [was.x - to.x, was.y - to.y];
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      // The one that was carried passes over what lies between.
      if (row.dataset.id === from.id) row.classList.add("settling");
      const glide = row.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 200, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
      glides.push(glide.finished.catch(() => {}).then(() => row.classList.remove("settling")));
    }
    // A window that is not painting never finishes a glide: it is not waited for longer than it would take.
    void Promise.race([Promise.all(glides), new Promise(done => setTimeout(done, 320))]).then(back);
  });
  const pageRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLInputElement>(null);
  const hoverTimer = useRef<number | undefined>(undefined);
  const closed = useRef<Tab[]>([]);
  const lastActive = useRef<Record<string, string>>({});
  // Split view: two tabs side by side, left and right. It shows whenever either of them is the active tab.
  const [split, setSplit] = useState<[string, string] | null>(null);
  const [ratio, setRatio] = useState(0.5);
  const otherRef = useRef<HTMLDivElement>(null);
  const state = useRef({ tabs, activeId, spaceId, spaces, bar, sidebar, split, folders: [] as Folder[] });
  state.current = { ...state.current, tabs, activeId, spaceId, spaces, bar, sidebar, split };
  const showing = split && activeId && split.includes(activeId) ? split : null;

  // Tell the engine where each page sits.
  function sendLayout() {
    const r = pageRef.current!.getBoundingClientRect();
    aer.setPageBounds({ x: r.x, y: r.y, width: r.width, height: r.height });
    const { split: pair, activeId: id } = state.current;
    const other = pair && id && pair.includes(id) ? pair.find(x => x !== id) : null;
    const o = otherRef.current?.getBoundingClientRect();
    aer.setCompanion(other && o ? { id: other, bounds: { x: o.x, y: o.y, width: o.width, height: o.height } } : null);
  }
  useEffect(sendLayout, [activeId, split, ratio]);
  useEffect(() => {
    if (split && !split.every(id => tabs.some(t => t.id === id))) setSplit(null);
  }, [tabs, split]);
  useEffect(
    () =>
      aer.onSplitFocus(id => {
        if (state.current.split?.includes(id)) activate(id);
      }),
    [],
  );

  function splitWith(id: string) {
    const current = state.current.activeId;
    const tab = state.current.tabs.find(t => t.id === id);
    if (!current || !tab || current === id) return;
    if (!tab.loaded && tab.url) {
      loadTab(tab.id, tab.url);
      patch(tab.id, { loaded: true });
    }
    setSplit([current, id]);
  }

  function dragDivider(event: PointerEvent) {
    const handle = event.currentTarget as HTMLElement;
    const box = handle.parentElement!.getBoundingClientRect();
    handle.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent) => setRatio(Math.min(0.75, Math.max(0.25, (e.clientX - box.left) / box.width)));
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  }

  const active = tabs.find(t => t.id === activeId) ?? null;
  const space = spaces.find(s => s.id === spaceId) ?? spaces[0];
  // Unnamed spaces still need distinct destinations in menus and for screen readers.
  const spaceLabel = (s: Space) => s.name || "Space " + (spaces.indexOf(s) + 1);
  const favs = tabs.filter(t => t.kind === "fav");
  // A favourite carried over its own place would land where it lies already: there is nothing to show then.
  const stays = !!drag && drag.tab.kind === "fav" && drag.drop?.kind === "fav" && (favs[favs.findIndex(t => t.id === drag.id) + 1]?.id ?? null) === drag.drop.beforeId;
  const pins = tabs.filter(t => t.kind === "pin" && t.spaceId === spaceId);
  const today = tabs.filter(t => t.kind === "tab" && t.spaceId === spaceId);

  // Every request that may create a tab's page first says which profile it belongs to:
  // a space that keeps its own logins has one to itself, and favourites always use the common one.
  const tellProfile = (id: string) => {
    const tab = state.current.tabs.find(t => t.id === id) ?? { kind: "tab" as Kind, spaceId: state.current.spaceId };
    const home = state.current.spaces.find(s => s.id === tab.spaceId);
    aer.setProfile(id, tab.kind !== "fav" && home?.profile ? "persist:space-" + home.id : "");
    // A terminal that is coming back opens in the folder it had.
    if ("url" in tab && /^aer:\/\/(terminal|diff)/.test(tab.url)) aer.setTerminal(id, { cwd: tab.cwd, base: tab.base });
  };
  const loadTab = (id: string, url: string | null, link = false) => (tellProfile(id), aer.loadTab(id, url, link));
  const navigate = (id: string, input: string) => (tellProfile(id), aer.navigate(id, input));
  const goToIndex = (id: string, index: number) => (tellProfile(id), aer.goToIndex(id, index));

  // Several tabs can be picked at once, with Ctrl or Shift, and acted on together.
  const [selected, setSelected] = useState<string[]>([]);
  function pick(event: MouseEvent, tab: Tab) {
    if (dragging.current) return;
    const current = state.current.activeId;
    if (event.ctrlKey || event.metaKey) {
      setSelected(list => (list.includes(tab.id) ? list.filter(id => id !== tab.id) : [...new Set([...(list.length || !current ? list : [current]), tab.id])]));
      return;
    }
    if (event.shiftKey && current) {
      const order = reachable().map(t => t.id);
      const a = order.indexOf(current);
      const b = order.indexOf(tab.id);
      if (a >= 0 && b >= 0) return setSelected(order.slice(Math.min(a, b), Math.max(a, b) + 1));
    }
    setSelected([]);
    activate(tab.id);
  }
  function moveToSpace(ids: string[], sid: string) {
    setTabs(list => list.map(t => (ids.includes(t.id) && t.kind !== "fav" ? { ...t, spaceId: sid, folder: undefined } : t)));
    // Their pages belong to the space they left, so they are put to sleep and wake in the new one.
    ids.forEach(id => aer.closeTab(id, true));
    setTabs(list => list.map(t => (ids.includes(t.id) ? { ...t, loaded: false } : t)));
    if (state.current.activeId && ids.includes(state.current.activeId)) activate(null);
  }
  async function groupMenu() {
    const picked = state.current.tabs.filter(t => selected.includes(t.id));
    const loose = picked.every(t => t.kind === "tab");
    const choice = await heldMenu([
      { id: "close", label: "Close " + picked.length + " tabs" },
      loose ? { id: "pin", label: "Pin " + picked.length + " tabs" } : { id: "unpin", label: "Unpin " + picked.length + " tabs" },
      ...(state.current.spaces.length > 1 ? [{ separator: true }, ...state.current.spaces.filter(s => s.id !== state.current.spaceId).map(s => ({ id: "space:" + s.id, label: "Move to " + spaceLabel(s) }))] : []),
    ]);
    if (!choice) return;
    if (choice === "close") picked.forEach(t => closeTab(t.id));
    if (choice === "pin") picked.forEach(t => setKind(t.id, "pin"));
    if (choice === "unpin") picked.forEach(t => t.kind === "pin" && setKind(t.id, "tab"));
    if (choice.startsWith("space:")) moveToSpace(picked.map(t => t.id), choice.slice(6));
    setSelected([]);
  }
  const [recent, setRecent] = useState<(Entry & { last: number })[]>([]);
  const swipe = useRef({ sum: 0, at: 0 });
  function swipeSpaces(event: WheelEvent) {
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    const now = Date.now();
    if (now - swipe.current.at < 450) return;
    swipe.current.sum += event.deltaX;
    if (Math.abs(swipe.current.sum) < 70) return;
    const list = state.current.spaces;
    const next = list[list.findIndex(s => s.id === state.current.spaceId) + (swipe.current.sum > 0 ? 1 : -1)];
    swipe.current = { sum: 0, at: now };
    if (next) switchSpace(next.id);
  }

  // A mouse's wheel turns only one way; across the top that way is along the row of tabs.
  function scrollStrip(event: WheelEvent) {
    const row = asideRef.current?.querySelector(".today");
    if (row && Math.abs(event.deltaY) > Math.abs(event.deltaX)) row.scrollLeft += event.deltaY;
  }

  const patch = (id: string, change: Partial<Tab>) => setTabs(list => list.map(t => (t.id === id ? { ...t, ...change } : t)));

  // The tabs you can reach in the current space, in sidebar order.
  const reachable = () => {
    const { tabs: list, spaceId: sid } = state.current;
    return [...list.filter(t => t.kind === "fav"), ...list.filter(t => t.kind === "pin" && t.spaceId === sid), ...list.filter(t => t.kind === "tab" && t.spaceId === sid)];
  };

  // A tab that comes to the front is seen at once, so what lies over the page
  // goes. Behind the page it would still count as open, and nobody could get at it.
  function clearTheWay() {
    if (glanceRef.current) closeGlance(false);
    if (menuRef.current) closeMenu(null);
    if (state.current.bar) closeBar();
    closePicker();
    closeSettings();
    if (peekFrozen.current) setPeek(false);
  }

  // Which tab is in front is known at once, also to what asks before the window is drawn again: two
  // things may happen in one moment, a page opening a tab and the person asking for a new one.
  function bring(id: string | null) {
    state.current.activeId = id;
    setActiveId(id);
  }

  function activate(id: string | null) {
    const tab = id ? state.current.tabs.find(t => t.id === id) : null;
    if (tab) clearTheWay();
    else if (peekFrozen.current) setPeek(false);
    if (tab && !tab.loaded && tab.url) {
      loadTab(tab.id, tab.url);
      patch(tab.id, { loaded: true });
    }
    if (tab) patch(tab.id, { seen: Date.now(), wants: false });
    if (tab) lastActive.current[state.current.spaceId] = tab.id;
    bring(tab ? tab.id : null);
    aer.activateTab(tab ? tab.id : null);
  }

  function addTab(url: string, opts: { afterId?: string; background?: boolean; input?: string; term?: { cwd?: string; run?: string; base?: string }; name?: string; task?: Tab["task"]; agent?: string; link?: boolean } = {}) {
    const tab: Tab = { id: newId(), kind: "tab", spaceId: state.current.spaceId, url, title: opts.input ?? "", loaded: true, seen: Date.now(), cwd: opts.term?.cwd, base: opts.term?.base, name: opts.name, task: opts.task, agent: opts.agent };
    if (opts.term) aer.setTerminal(tab.id, opts.term);
    setTabs(list => {
      const at = opts.afterId ? list.findIndex(t => t.id === opts.afterId) + 1 : list.length;
      return [...list.slice(0, at), tab, ...list.slice(at)];
    });
    if (opts.input) navigate(tab.id, opts.input);
    else loadTab(tab.id, url, opts.link);
    if (!opts.background) {
      clearTheWay();
      lastActive.current[tab.spaceId] = tab.id;
      bring(tab.id);
      aer.activateTab(tab.id);
    }
    return tab.id;
  }

  function closeTab(id: string) {
    const tab = state.current.tabs.find(t => t.id === id);
    if (!tab) return;
    setHover(null);
    const order = reachable();
    const at = order.findIndex(t => t.id === id);
    if (tab.kind === "tab") {
      closed.current.push(tab);
      aer.closeTab(id);
      setTabs(list => list.filter(t => t.id !== id));
    } else {
      // Pinned tabs and favourites stay in the sidebar; closing only puts them to sleep.
      aer.closeTab(id, true);
      patch(id, { loaded: false });
    }
    if (state.current.activeId === id) {
      const rest = order.filter(t => t.id !== id && (t.kind === "tab" || t.loaded));
      const next = rest[Math.min(at, rest.length - 1)];
      activate(next ? next.id : null);
    }
  }

  function setKind(id: string, kind: Kind) {
    const tab = state.current.tabs.find(t => t.id === id);
    // Pinning remembers the address pinned, so the tab can always be brought back to it.
    patch(id, { kind, spaceId: state.current.spaceId, folder: kind === "pin" ? tab?.folder : undefined, home: kind === "tab" ? undefined : (tab?.home ?? tab?.url) });
  }
  const [renamingTab, setRenamingTab] = useState<string | null>(null);

  // Folders gather pinned tabs under a name that opens and closes.
  const [folders, setFolders] = useState<Folder[]>([]);
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  function toFolder(tabId: string, folder: string | undefined) {
    patch(tabId, { folder });
  }
  function newFolder(tabId: string | null, parent?: string) {
    const made: Folder = { id: newId(), name: "New folder", spaceId: state.current.spaceId, open: true, parent };
    setFolders(list => [...list.map(f => (f.id === parent ? { ...f, open: true } : f)), made]);
    if (tabId) toFolder(tabId, made.id);
    setRenamingFolder(made.id);
  }
  // A folder's name with the folders it sits in, for menus.
  const folderPath = (folder: Folder): string => {
    const up = state.current.folders.find(f => f.id === folder.parent);
    return (up ? folderPath(up) + " / " : "") + folder.name;
  };

  // A boost: CSS of the user's own for one site, edited in a pane in the sidebar.
  const [boost, setBoostState] = useState<{ host: string; css: string } | null>(null);
  const boostTimer = useRef(0);
  async function openBoost(host: string) {
    setSidebar(true);
    const css = await aer.getBoost(host);
    menuHeld.current = true;
    setBoostState({ host, css });
  }
  function editBoost(css: string) {
    if (!boost) return;
    setBoostState({ ...boost, css });
    clearTimeout(boostTimer.current);
    boostTimer.current = window.setTimeout(() => aer.setBoost(boost.host, css), 250);
  }
  function closeBoost() {
    if (boost) aer.setBoost(boost.host, boost.css);
    clearTimeout(boostTimer.current);
    setBoostState(null);
    menuHeld.current = false;
  }
  async function folderMenu(folder: Folder) {
    const choice = await heldMenu([{ id: "rename", label: "Rename" }, { id: "inside", label: "New folder inside" }, { separator: true }, { id: "delete", label: "Delete folder" }]);
    if (choice === "inside") newFolder(null, folder.id);
    if (choice === "rename") setRenamingFolder(folder.id);
    if (choice === "delete") {
      // Its tabs stay pinned; only the folder goes.
      // What it held moves up into whatever it sat in.
      setTabs(list => list.map(t => (t.folder === folder.id ? { ...t, folder: folder.parent } : t)));
      setFolders(list => list.filter(f => f.id !== folder.id).map(f => (f.parent === folder.id ? { ...f, parent: folder.parent } : f)));
    }
  }

  // Settings: the few things about Aer that are a matter of taste.
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  // Something handed to the agent from elsewhere: sent at once, or left in its box to finish.
  const [agentHand, setAgentHand] = useState<{ text: string; send: boolean; n: number } | null>(null);
  const askAgent = (text: string, send: boolean) => {
    setAgentOpen(true);
    setAgentHand({ text, send, n: Date.now() });
  };
  const set = (change: Partial<Settings>) => setSettings(now => ({ ...now, ...change }));
  // Put away, the sidebar is the same in every layout: a list that comes out from the side. The bar
  // stays on top, unless the address lives in the sidebar: then it is gone as well.
  const strip = settings.tabs === "top" && sidebar;
  const sideRight = settings.side === "right" && !strip;
  agentThere.current = sideRight && agentOpen;
  const peeking = peek && !sidebar;
  const inSidebar = settings.address === "sidebar" && settings.tabs !== "top";
  // Once the engine has said how the window is made. One that never does cannot
  // put a Mac's three buttons away either, and those need the bar.
  const [frame, setFrame] = useState<Frame | null>(null);
  const bare = inSidebar && !sidebar && !!frame;
  const barSide = inSidebar && (sidebar || bare);
  // The page's corners turn about the same points as the window's, so the margin is as wide there as along the sides.
  const whole = useWholeScreen();
  const round = sidebar ? 12 : Math.max(3, (whole ? 0 : (frame?.corner ?? 0)) - RIM);
  // The three stand at the top left. The way there from a sidebar that comes in on the right leads
  // over the page, which sends it away, so that one has three of its own.
  const buttons = !bare || (peeking && !sideRight) || whole;
  useEffect(() => void aer.frameWindow({ radius: round, buttons }).then(said => said && setFrame(was => (was?.corner === said.corner ? was : said))), [round, buttons]);
  const tellSettings = (now: Settings) => aer.setSettings({ search: now.search, pip: now.pip, glance: now.glance, block: now.block, little: now.little, side: now.side, protected: sitesFor(now) });
  useEffect(() => {
    if (ready) tellSettings(settings);
  }, [settings.search, settings.pip, settings.glance, settings.block, settings.little, settings.side, settings.protect, settings.protectMore, settings.protectLess, ready]);
  // Whether this browser can hand a tab's page to the computer's own web engine. Where it cannot, nothing is said of it.
  const [canProtect, setCanProtect] = useState(false);
  useEffect(() => void aer.can().then(can => setCanProtect(can.includes("protected"))), []);
  // The program for the pages that engine draws comes with the shell, and is handed over by every shell anew.
  useEffect(() => {
    if (canProtect) aer.setProtectedProgram(__AER_PROTECTED__);
  }, [canProtect]);
  // A site that is not on the list tried to play something protected and could not: the person is asked, once
  // for each site while Aer runs, whether to open it in a protected tab.
  const [refusal, setRefusal] = useState<{ id: string; url: string } | null>(null);
  const refusalAsked = useRef(new Set<string>());
  useEffect(() => {
    if (!canProtect) return;
    return aer.onRefused(refused => {
      const now = settingsRef.current;
      const site = siteOf(refused.url);
      const tab = state.current.tabs.find(t => t.id === refused.id);
      if (!now.protect || !site || !tab || tab.protected || listed(refused.url, sitesFor(now)) || refusalAsked.current.has(site)) return;
      refusalAsked.current.add(site);
      setRefusal(refused);
    });
  }, [canProtect]);
  // It is a question about the page in front, and goes when the tab does or moves on to another site.
  const refusedHere = refusal && refusal.id === activeId && siteOf(tabs.find(t => t.id === refusal.id)?.url ?? "") === siteOf(refusal.url) ? refusal : null;
  const answerRefusal = (over: boolean) => {
    if (over && refusal) set(withSite(settingsRef.current, refusal.url, true));
    setRefusal(null);
  };
  // The ground the pages lie on, which shows where a video has been lifted out
  // of one. The window's own may still be on its way from one colour to another.
  const sky = skyOf(space);
  useEffect(() => {
    if (!ready) return;
    const ground = document.createElement("div");
    ground.className = "window";
    ground.style.cssText = "display: none; transition: none";
    ground.style.setProperty("--sky", sky);
    document.body.append(ground);
    const colour = getComputedStyle(ground).backgroundColor;
    ground.remove();
    aer.setPaper({ ground: colour, dark, corner: settings.corner });
  }, [sky, dark, theme, settings.corner, ready]);
  useEffect(() => {
    if (ready) aer.setSites({ cards: settings.cards, quietSites: settings.quietSites, pulls: settings.pulls, calendars: settings.calendars });
  }, [settings.cards, settings.quietSites, settings.pulls, settings.calendars, ready]);
  // Settings are a card over the middle of the window, and across the top a
  // menu or a picker has no sidebar to stay within, so the page is a still
  // picture for as long as one is open.
  const stripOverlay = settingsOpen || (strip && ((!!menu && !menu.anywhere) || picking !== null));
  const stripFrozen = useRef(false);
  useEffect(() => {
    if (stripOverlay && !stripFrozen.current && !state.current.bar && !peekFrozen.current && !glanceRef.current) {
      stripFrozen.current = true;
      void freeze(true);
    } else if (!stripOverlay && stripFrozen.current) {
      stripFrozen.current = false;
      if (!state.current.bar && !peekFrozen.current) thaw();
    }
  }, [stripOverlay]);
  // The tab in front is kept in view as the row of tabs scrolls.
  useEffect(() => {
    if (strip && activeId) asideRef.current?.querySelector(`.today .tab[data-id="${activeId}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [strip, activeId]);

  // A glance: a link followed out of a pinned tab opens in a page floating
  // over a still picture of that tab, to be kept as a tab of its own or put away.
  const [glance, setGlanceState] = useState<Glance | null>(null);
  // Which one it is, from the moment it is asked for: it is drawn only once the page under it is a picture.
  const glanceRef = useRef<Glance | null>(null);
  const glanceSlot = useRef<HTMLDivElement>(null);
  async function showGlance(made: Glance) {
    glanceRef.current = made;
    await freeze(true);
    if (glanceRef.current === made) setGlanceState(made);
  }
  useEffect(() => aer.setPinned(tabs.filter(t => t.kind !== "tab").map(t => t.id)), [tabs]);
  useEffect(
    () =>
      aer.onGlance(link => {
        if (glanceRef.current || state.current.bar || peekFrozen.current) return void aer.navigate(link.parentId, link.url);
        void showGlance({ id: newId(), url: link.url, parentId: link.parentId });
      }),
    [],
  );
  const placeGlance = () => {
    const now = glanceRef.current;
    const r = glanceSlot.current?.getBoundingClientRect();
    if (now && r) aer.setGlance({ id: now.id, bounds: { x: r.x, y: r.y, width: r.width, height: r.height } });
  };
  useEffect(() => {
    if (!glance) return;
    // It belongs to the same profile as the tab it came from.
    const parent = state.current.tabs.find(t => t.id === glance.parentId);
    const home = state.current.spaces.find(s => s.id === parent?.spaceId);
    aer.setProfile(glance.id, parent && parent.kind !== "fav" && home?.profile ? "persist:space-" + home.id : "");
    // A peek is Chromium's to draw, whatever its site: the frame it floats in holds no other engine's page.
    aer.loadTab(glance.id, glance.url, true, false).then(placeGlance);
    window.addEventListener("resize", placeGlance);
    return () => window.removeEventListener("resize", placeGlance);
  }, [glance]);
  function closeGlance(keep: boolean) {
    const now = glanceRef.current;
    if (!now) return;
    glanceRef.current = null;
    setGlanceState(null);
    aer.setGlance(null);
    thaw();
    if (!keep) return void aer.closeTab(now.id);
    const list = state.current.tabs;
    const at = list.findIndex(t => t.id === now.parentId) + 1;
    const tab: Tab = { id: now.id, kind: "tab", spaceId: state.current.spaceId, url: now.url, title: "", loaded: true, seen: Date.now() };
    const next = [...list.slice(0, at), tab, ...list.slice(at)];
    state.current.tabs = next;
    setTabs(next);
    activate(now.id);
  }
  // Moving in from Arc. Its spaces arrive as new spaces here (or join one of
  // the same name), with their pinned tabs, folders and open tabs; nothing is
  // loaded until it is opened, and anything already here is not duplicated.
  const [arcHere, setArcHere] = useState(false);
  useEffect(() => void aer.arcAvailable().then(setArcHere), []);
  async function importArc() {
    const arc = await aer.readArc();
    closeSettings();
    if (!arc) return say("Nothing to import from Arc");
    const now = state.current;
    const madeSpaces: Space[] = [];
    const spaceIds = arc.spaces.map((name, index) => {
      const same = now.spaces.find(s => s.name === name);
      if (same) return same.id;
      const made: Space = { id: newId(), name, tint: (now.spaces.length + index) % TINTS.length };
      madeSpaces.push(made);
      return made.id;
    });
    const madeFolders: Folder[] = arc.folders.map(f => ({ id: newId(), name: f.name, spaceId: spaceIds[f.space], open: false }));
    arc.folders.forEach((f, index) => (madeFolders[index].parent = f.parent >= 0 ? madeFolders[f.parent]?.id : undefined));
    const have = new Set(now.tabs.map(t => (t.kind === "fav" ? "fav" : t.spaceId) + "|" + t.url));
    const madeTabs: Tab[] = [];
    for (const t of arc.tabs) {
      const sid = spaceIds[t.space] ?? now.spaceId;
      const key = (t.kind === "fav" ? "fav" : sid) + "|" + t.url;
      if (have.has(key)) continue;
      have.add(key);
      madeTabs.push({ id: newId(), kind: t.kind, spaceId: sid, url: t.url, title: t.title, loaded: false, seen: Date.now(), home: t.kind === "tab" ? undefined : t.url, folder: t.folder >= 0 ? madeFolders[t.folder]?.id : undefined });
    }
    setSpaces(list => [...list, ...madeSpaces]);
    // Only folders that received something, and the folders those sit in.
    const wanted = new Set<string>();
    for (const t of madeTabs) for (let f = madeFolders.find(x => x.id === t.folder); f && !wanted.has(f.id); f = madeFolders.find(x => x.id === f!.parent)) wanted.add(f.id);
    setFolders(list => [...list, ...madeFolders.filter(f => wanted.has(f.id))]);
    setTabs(list => [...list, ...madeTabs]);
    say(madeTabs.length ? "Imported " + madeTabs.length + (madeTabs.length === 1 ? " tab" : " tabs") + " from Arc" : "Everything in Arc is already here");
  }
  const sayTimer = useRef(0);
  function say(text: string) {
    setNote(text);
    clearTimeout(sayTimer.current);
    sayTimer.current = window.setTimeout(() => setNote(null), 2600);
  }

  // An attached program that will not shrink to the page area. If putting the
  // sidebar away would make the room, Aer does that for as long as the tab is
  // in front and brings it back after; otherwise the program is cut off at
  // the edge and Aer says how much room it wants. It only steps in once per
  // visit to the tab, so that bringing the sidebar back by hand is respected.
  const madeRoom = useRef<string | null>(null);
  const roomTried = useRef<string | null>(null);
  useEffect(
    () =>
      aer.onCramped(need => {
        if (!need || need.id !== state.current.activeId) return;
        const page = pageRef.current!.getBoundingClientRect();
        const side = asideRef.current?.getBoundingClientRect().width ?? 0;
        const tab = state.current.tabs.find(t => t.id === need.id);
        if (state.current.sidebar && roomTried.current !== need.id && need.width > page.width && page.width + side + 8 >= need.width && need.height <= page.height + 2) {
          roomTried.current = need.id;
          madeRoom.current = need.id;
          setSidebar(false);
          return;
        }
        roomTried.current = need.id;
        const wide = need.width > page.width + 2;
        say((tab?.name ?? "This program") + " needs at least " + Math.round(wide ? need.width : need.height) + " px " + (wide ? "across" : "down") + "; part of it is cut off");
      }),
    [],
  );
  useEffect(() => {
    if (madeRoom.current && madeRoom.current !== activeId) {
      madeRoom.current = null;
      setSidebar(true);
    }
    if (roomTried.current !== activeId) roomTried.current = null;
  }, [activeId]);

  // The agents installed here, and what the terminals are up to. The engine
  // says when one is working; one that rings, or finishes a long run, while
  // out of sight wants attention until it is looked at.
  const [agents, setAgents] = useState<{ command: string; name: string }[]>([]);
  useEffect(() => void aer.listAgents().then(setAgents), []);
  // Either half of a split is in sight, not only the one with the focus.
  const inSight = (id: string) => state.current.activeId === id || (!!state.current.split?.includes(id) && !!state.current.activeId && state.current.split.includes(state.current.activeId));
  // A mark in the sidebar is not seen from another program, so there the window
  // itself asks for the person. While it is in front, nothing comes of that.
  function callFor(id: string) {
    if (!inSight(id)) patch(id, { wants: true });
    aer.windowControl("flash");
  }
  useEffect(() => {
    const off = [
      aer.onTabWorking(({ id, working, ranFor }) => {
        if (!state.current.tabs.some(t => t.id === id)) return;
        patch(id, { busy: working });
        if (!working && ranFor > LONG_RUN_MS) callFor(id);
      }),
      aer.onTabAttention(callFor),
    ];
    return () => off.forEach(stop => stop());
  }, []);

  // What the pages themselves have to say, each through its site's own frontend.
  const sites = useSites(tabs, glance?.id, tab => (tab as Tab).kind !== "fav" && !!spaces.find(s => s.id === (tab as Tab).spaceId)?.profile, callFor, id => patch(id, { wants: false }));
  const nameOf = (tab: Tab) => tab.name || (tab.title && sites.titleOf(tab)) || labelOf(tab);
  // Puts a tab in front that is being sent somewhere, so where it was is not loaded first.
  function bringForward(id: string) {
    clearTheWay();
    patch(id, { loaded: true, seen: Date.now(), wants: false });
    lastActive.current[state.current.spaceId] = id;
    bring(id);
    aer.activateTab(id);
  }
  function goTo(id: string) {
    const tab = state.current.tabs.find(t => t.id === id);
    if (!tab) return;
    if (tab.kind !== "fav" && tab.spaceId !== state.current.spaceId) switchSpace(tab.spaceId);
    activate(id);
  }
  function openOnce(url: string) {
    const there = state.current.tabs.find(t => samePage(t.url, url));
    if (there) goTo(there.id);
    else addTab(url);
  }
  /** Answers whether it was done. */
  async function pressAct(id: string, act: Act, value = ""): Promise<boolean> {
    if (act.id === "agent") {
      handOver(state.current.tabs.find(t => t.id === id)?.url ?? "");
      return true;
    }
    if (act.go) goTo(id);
    const done = await aer.siteAct(id, act.id, value);
    if (done?.trouble) say(done.trouble);
    if (done?.open) openOnce(done.open);
    return !!done && !done.trouble;
  }
  function visit(tab: Tab, choice: Choice) {
    if (choice.url) navigate(tab.id, choice.url);
    else void pressAct(tab.id, { id: "open", name: choice.title }, choice.id);
    bringForward(tab.id);
  }
  // A pull request or a run that is stuck goes to the coding agent installed
  // here, in the space's project folder, or else to Aer's own. Only the link
  // is passed on: what the page says was written by others.
  function handOver(url: string) {
    const link = url.match(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull\/\d+|actions\/runs\/\d+)/)?.[0];
    if (!link) return;
    const task = "Look at " + link + " and find out what stands in its way: failed checks, changes asked for, or conflicts. Fix it on its own branch, and ask me before you push.";
    const folder = state.current.spaces.find(s => s.id === state.current.spaceId)?.folder;
    const coder = agents.find(a => a.command === "claude" || a.command === "codex");
    if (folder && coder) addTab("aer://terminal/#" + newId(), { term: { cwd: folder, run: coder.command + ' "' + task + '"' }, agent: coder.name, name: link.split("/").slice(4, 5) + " #" + link.split("/").pop() });
    else askAgent(task, false);
  }

  // Pull requests come and go by themselves, each as a row whether or not a
  // tab is open on it. How each stood when it was last looked at is kept, so
  // that only news is pointed out.
  const [pullsSeen, setPullsSeen] = useState<Record<string, string>>({});
  // The most lately used last, and no more of them than anyone has sites for.
  const [floating, setFloating] = useState<Floating[]>([]);
  useEffect(() => aer.onFloating(place => setFloating(list => [...list.filter(p => p.site !== place.site || p.kind !== place.kind), place].slice(-200))), []);
  const pullsHere = settings.cards && settings.pulls && !strip && (!settings.pullsSpace || settings.pullsSpace === spaceId || !spaces.some(s => s.id === settings.pullsSpace));
  const pulls = (pullsHere && sites.lists.pulls?.pulls) || [];
  const isAt = (tab: Tab, pull: Pull) => tab.url.startsWith(pull.url) && !/^\d/.test(tab.url.slice(pull.url.length));
  const tabOfPull = (pull: Pull) => tabs.find(t => t.kind === "tab" && t.spaceId === spaceId && isAt(t, pull));
  const isPull = (tab: Tab) => tab.kind === "tab" && pulls.some(pull => tabOfPull(pull) === tab);
  useEffect(() => {
    const list = sites.lists.pulls?.pulls;
    if (!list || !ready) return;
    setPullsSeen(seen => {
      const next = Object.fromEntries(
        list.map(pull => {
          const tab = tabOfPull(pull);
          return [pull.id, isNews(pull, seen[pull.id]) && !(tab && inSight(tab.id)) ? (seen[pull.id] ?? "") : standOf(pull)];
        }),
      );
      return JSON.stringify(next) === JSON.stringify(seen) ? seen : next;
    });
  }, [sites.lists.pulls, activeId, ready]);
  function openPull(pull: Pull) {
    setPullsSeen(seen => ({ ...seen, [pull.id]: standOf(pull) }));
    addTab(pull.url);
  }
  async function pullsMenu() {
    const choice = await heldMenu([
      { id: "refresh", label: "Look again now" },
      ...(state.current.spaces.length > 1 ? [settings.pullsSpace ? { id: "all", label: "Show in every space" } : { id: "here", label: "Show only in this space" }] : []),
      { separator: true },
      { id: "off", label: "Turn off" },
    ]);
    if (choice === "refresh") aer.refreshList("pulls");
    if (choice === "all") set({ pullsSpace: undefined });
    if (choice === "here") set({ pullsSpace: state.current.spaceId });
    if (choice === "off") {
      set({ pulls: false });
      say("Pull requests can be turned on again in settings");
    }
  }

  // A favourite's tile shows its site's mark larger than a tab does, so each favourite's site is asked for the
  // best it has: once while its tab sleeps, through its page when that is open, and again when a month has gone
  // by. Until it answers, and where it has nothing better, the tile shows the tab's own icon. A page that had
  // nothing to say may not have been there yet: it is asked twice more, a while apart, as the tab goes on.
  const markAsked = useRef(new Map<string, { times: number; at: number }>());
  useEffect(() => {
    if (!ready) return;
    for (const tab of tabs) {
      const host = tab.kind === "fav" && /^https?:/.test(tab.url) ? hostOf(tab.url) : "";
      // Through its page only once the browser has said that it has come to rest: a tab that is only just back
      // from the last time has no page yet, though it is counted as open.
      const open = !!tab.loaded && tab.loading === false && !tab.protected;
      const asked = host + (open ? " through its page" : "");
      const before = markAsked.current.get(asked);
      if (!host || (before && (!open || before.times >= 3 || Date.now() - before.at < 15_000)) || (tab.markOf === host && Date.now() - (tab.markAt ?? 0) < 30 * 24 * 3600 * 1000)) continue;
      markAsked.current.set(asked, { times: (before?.times ?? 0) + 1, at: Date.now() });
      void (async () => {
        const mark = await markForTile(await aer.fetchLargeMark(tab.url, open ? tab.id : undefined));
        if (mark) setTabs(list => list.map(t => (t.kind === "fav" && hostOf(t.url) === host ? { ...t, mark, markOf: host, markAt: Date.now() } : t)));
      })().catch(() => {});
    }
  }, [tabs, ready]);

  // A tab that has never been opened here (an imported one) has no icon yet.
  // Each such site is asked for its icon once, one site at a time.
  const iconAsked = useRef(new Map<string, Promise<string>>());
  const iconQueue = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    if (!ready) return;
    for (const tab of tabs) {
      if (tab.favicon || (tab.loaded && !tab.protected) || !/^https?:/.test(tab.url)) continue;
      const host = hostOf(tab.url);
      if (!iconAsked.current.has(host)) {
        const asked = iconQueue.current.then(() => aer.fetchFavicon(tab.url)).catch(() => "");
        iconQueue.current = asked;
        iconAsked.current.set(host, asked);
      }
      iconAsked.current.get(host)!.then(icon => {
        if (icon && !state.current.tabs.find(t => t.id === tab.id)?.favicon) patch(tab.id, { favicon: icon });
      });
    }
  }, [tabs, ready]);

  // Saved sign-ins: the offer to keep one, and the list of those kept.
  const [loginOffers, setLoginOffers] = useState<LoginOffer[]>([]);
  const [savedLogins, setSavedLogins] = useState<{ id: string; host: string; user: string }[]>([]);
  useEffect(() => aer.onLoginOffer(offer => setLoginOffers(list => [...list.filter(o => o.host !== offer.host), offer])), []);
  useEffect(() => {
    if (settingsOpen) aer.listLogins().then(setSavedLogins);
  }, [settingsOpen]);
  function answerLogin(ok: boolean) {
    aer.answerLogin(loginOffers[0].offer, ok);
    setLoginOffers(list => list.slice(1));
  }

  // Extensions: what is installed, and the tabs an extension opens, selects or closes.
  const [installed, setInstalled] = useState<{ id: string; name: string; version: string }[]>([]);
  // The buttons extensions put in the top bar, where the engine leaves drawing them to the shell.
  const [actions, setActions] = useState<Action[]>([]);
  useEffect(() => {
    if (!aer.ownActions) return;
    const off = aer.onActions(setActions);
    aer.askActions();
    return off;
  }, []);
  useEffect(() => {
    if (settingsOpen) aer.listExtensions().then(setInstalled);
  }, [settingsOpen]);
  useEffect(() => {
    const off = [
      aer.onTabAdopted(made => {
        // A page outlives the shell's process. One that comes after it has its tab already, and it is awake.
        if (state.current.tabs.some(t => t.id === made.id)) return patch(made.id, { url: made.url, loaded: true });
        if (made.id === glanceRef.current?.id) return;
        const tab: Tab = { id: made.id, kind: "tab", spaceId: state.current.spaceId, url: made.url, title: "", loaded: true, seen: Date.now(), name: made.name, byAgent: made.agent || undefined };
        const next = [...state.current.tabs, tab];
        state.current.tabs = next;
        setTabs(next);
        if (made.active) activate(made.id);
      }),
      aer.onTabSelect(id => (id === glanceRef.current?.id ? closeGlance(true) : goTo(id))),
      aer.onTabRemove(id => closeTab(id)),
      aer.onTabAgent(id => patch(id, { byAgent: true })),
    ];
    return () => off.forEach(stop => stop());
  }, []);

  function openSettings() {
    menuHeld.current = true;
    setSettingsOpen(true);
  }
  function closeSettings() {
    setSettingsOpen(false);
    menuHeld.current = false;
    if (peekFrozen.current && !asideRef.current?.matches(":hover")) setPeek(false);
  }
  function dragSidebar(event: PointerEvent) {
    const grip = event.currentTarget as HTMLElement;
    const { left, right } = asideRef.current!.getBoundingClientRect();
    grip.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent) => set({ sidebarWidth: Math.round(Math.min(420, Math.max(200, sideRight ? right - e.clientX : e.clientX - left))) });
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
  }

  // The archive: ordinary tabs left alone for a while are closed and kept here.
  const [archived, setArchived] = useState<Archived[]>([]);
  useEffect(() => {
    const sweep = () => {
      const { tabs: list, activeId: current, split: pair } = state.current;
      const now = Date.now();
      const idle = list.filter(t => t.kind === "tab" && t.id !== current && !pair?.includes(t.id) && !t.audible && !sites.busy(t.id) && t.seen && settingsRef.current.archiveHours > 0 && now - t.seen > settingsRef.current.archiveHours * 3600000);
      if (!idle.length) return;
      idle.forEach(t => aer.closeTab(t.id));
      setArchived(old => [...idle.filter(t => t.url).map(t => ({ url: t.url, title: labelOf(t), at: now })), ...old].slice(0, 200));
      setTabs(all => all.filter(t => !idle.some(i => i.id === t.id)));
    };
    const timer = setInterval(sweep, 60000);
    return () => clearInterval(timer);
  }, []);

  function step(delta: number) {
    const order = reachable();
    if (!order.length) return;
    const at = order.findIndex(t => t.id === state.current.activeId);
    activate(order[(at + delta + order.length) % order.length].id);
  }

  function switchSpace(id: string) {
    if (id === state.current.spaceId) return;
    // A swipe leaves the field focused. Save its draft while it still belongs to this space.
    asideRef.current?.querySelector<HTMLInputElement>("input.space-name")?.blur();
    state.current.spaceId = id;
    setSpaceId(id);
    setHover(null);
    const remembered = lastActive.current[id];
    const current = state.current.tabs.find(t => t.id === state.current.activeId);
    // A favourite stays on screen across spaces; anything else belongs to the space you left.
    if (current?.kind === "fav" && !remembered) return;
    activate(remembered && state.current.tabs.some(t => t.id === remembered) ? remembered : null);
  }

  function addSpace() {
    const made: Space = { id: newId(), name: "", tint: state.current.spaces.length % TINTS.length };
    setSpaces(list => [...list, made]);
    switchSpace(made.id);
    setRenaming(true);
  }

  async function spaceMenu(target: Space) {
    const choice = await heldMenu([
      { id: "rename", label: "Rename" },
      { id: "icon", label: "Appearance" },
      { id: "profile", label: target.profile ? "Share logins with other spaces" : "Keep logins separate here" },
      { id: "folder", label: target.folder ? "Change project folder" : "Set project folder" },
      ...(target.folder ? [{ id: "no-folder", label: "Clear project folder" }] : []),
      ...(state.current.spaces.length > 1 ? [{ separator: true }, { id: "delete", label: "Delete space" }] : []),
    ]);
    if (choice === "rename") {
      switchSpace(target.id);
      setRenaming(true);
    }
    if (choice === "icon") setPicking(target.id);
    if (choice === "folder") {
      const folder = await aer.pickFolder();
      if (folder) {
        setSpaces(list => list.map(s => (s.id === target.id ? { ...s, folder } : s)));
        say("Terminals in " + spaceLabel(target) + " open in " + folder.split(/[\\/]/).pop());
      }
    }
    if (choice === "no-folder") setSpaces(list => list.map(s => (s.id === target.id ? { ...s, folder: undefined } : s)));
    if (choice === "profile") {
      // Its pages are closed and reopened, so that they come back in the right profile.
      const own = state.current.tabs.filter(t => t.spaceId === target.id && t.kind !== "fav" && t.loaded);
      own.forEach(t => aer.closeTab(t.id, true));
      setTabs(list => list.map(t => (own.some(o => o.id === t.id) ? { ...t, loaded: false } : t)));
      setSpaces(list => list.map(s => (s.id === target.id ? { ...s, profile: !s.profile } : s)));
      const current = state.current.activeId;
      if (current && own.some(o => o.id === current)) setTimeout(() => activate(current), 80);
      say(spaceLabel(target) + (target.profile ? " now shares logins" : " now keeps its own logins"));
    }
    if (choice === "delete") {
      const rest = state.current.spaces.filter(s => s.id !== target.id);
      state.current.tabs.filter(t => t.spaceId === target.id && t.kind !== "fav").forEach(t => aer.closeTab(t.id));
      setTabs(list => list.filter(t => t.spaceId !== target.id || t.kind === "fav"));
      setSpaces(rest);
      if (state.current.spaceId === target.id) switchSpace(rest[0].id);
    }
  }

  async function startTask(repo: string, name: string) {
    const made = await aer.createTask(repo, name);
    if (made.error) return say(made.error);
    addTab("aer://terminal/#" + newId(), { term: { cwd: made.path, run: agents[0]?.command }, name, task: made, agent: agents[0]?.name });
    say("Task started on " + made.branch);
  }

  async function tabMenu(tab: Tab) {
    if (selected.length > 1 && selected.includes(tab.id)) return groupMenu();
    const choice = await heldMenu([
      tab.kind === "fav" ? { id: "unfav", label: "Remove from favourites" } : { id: "fav", label: "Add to favourites" },
      ...(tab.kind === "pin" ? [{ id: "unpin", label: "Unpin" }] : tab.kind === "tab" ? [{ id: "pin", label: "Pin" }] : []),
      ...(tab.kind === "pin"
        ? [
            { separator: true },
            ...state.current.folders.filter(f => f.spaceId === tab.spaceId && f.id !== tab.folder).map(f => ({ id: "folder:" + f.id, label: "Move to " + folderPath(f) })),
            { id: "new-folder", label: "New folder" },
            ...(tab.folder ? [{ id: "no-folder", label: "Remove from folder" }] : []),
          ]
        : []),
      { separator: true },
      ...(tab.cwd && tab.url.startsWith("aer://terminal") ? [{ id: "review", label: "Review changes" }] : []),
      ...(tab.task ? [{ id: "finish", label: "Finish task and remove its copy" }] : []),
      { id: "rename", label: "Rename" },
      ...(tab.loaded ? [{ id: "mute", label: tab.muted ? "Unmute" : "Mute" }] : []),
      ...(sites.kept.reports.has(tab.id) ? [{ id: "hush", label: "Keep " + hostOf(tab.url) + " quiet" }] : []),
      ...(aer.ownActions && settings.cards && /^https?:/.test(tab.url) ? [{ id: "card", label: "Make a card for this site…" }] : []),
      // Which engine draws the tab, and with it its site from now on: the settings name the sites. Two pages side by side
      // are both Chromium's: the view that holds the second can hold no other.
      ...(canProtect && settings.protect && siteOf(tab.url) ? [{ id: "protect", label: tab.protected || listed(tab.url, sitesFor(settings)) ? "Open in an ordinary tab" : "Open in a protected tab" }] : []),
      ...(state.current.split?.includes(tab.id)
        ? [{ id: "unsplit", label: "Close split view" }]
        : state.current.activeId && state.current.activeId !== tab.id && !tab.protected && !state.current.tabs.find(t => t.id === state.current.activeId)?.protected
          ? [{ id: "split", label: "Open in split view" }]
          : []),
      ...(strayed(tab) ? [{ id: "home", label: "Back to pinned page" }, { id: "rehome", label: "Pin this page instead" }] : []),
      { id: "duplicate", label: "Duplicate" },
      { id: "copy", label: "Copy link" },
      ...(tab.kind !== "fav" ? state.current.spaces.filter(s => s.id !== tab.spaceId).map(s => ({ id: "space:" + s.id, label: "Move to " + spaceLabel(s) })) : []),
      { separator: true },
      { id: "close", label: tab.kind === "tab" ? "Close" : "Put to sleep" },
    ]);
    if (choice?.startsWith("space:")) moveToSpace([tab.id], choice.slice(6));
    if (choice === "new-folder") newFolder(tab.id);
    if (choice === "no-folder") toFolder(tab.id, undefined);
    if (choice?.startsWith("folder:")) toFolder(tab.id, choice.slice(7));
    if (choice === "split") splitWith(tab.id);
    if (choice === "unsplit") setSplit(null);
    if (choice === "protect") {
      const onList = listed(tab.url, sitesFor(settingsRef.current));
      const over = !(tab.protected || onList);
      set(withSite(settingsRef.current, tab.url, over));
      // The tabs follow the list by themselves. One that was handed over without its site being on it is taken back by name.
      if (!over && !onList) void aer.protectTab(tab.id, false);
    }
    if (choice === "review") addTab("aer://diff/#" + newId(), { afterId: tab.id, term: { cwd: tab.cwd, base: tab.task?.base }, name: "Changes · " + (tab.name || tab.cwd!.split(/[\\/]/).pop()) });
    if (choice === "finish" && tab.task) {
      // The branch is kept; only the working copy goes, and only if nothing in it is unsaved.
      aer.closeTab(tab.id, true);
      const gone = await aer.removeTask(tab.task.repo, tab.task.path);
      if (gone.error) {
        patch(tab.id, { loaded: false });
        say("Not removed: it has changes that are not committed");
      } else {
        closeTab(tab.id);
        say("Task finished; branch " + tab.task.branch + " is kept");
      }
    }
    if (choice === "rename") setRenamingTab(tab.id);
    if (choice === "mute") aer.command(tab.id, "toggle-mute");
    if (choice === "hush") hush(hostOf(tab.url));
    if (choice === "card") {
      // The page in front is the one the agent is shown.
      goTo(tab.id);
      askAgent("Make a sidebar card for " + hostOf(tab.url) + " that shows ", false);
    }
    if (choice === "home" && tab.home) navigate(tab.id, tab.home);
    if (choice === "rehome") patch(tab.id, { home: tab.url });
    if (choice === "fav") setKind(tab.id, "fav");
    if (choice === "pin") setKind(tab.id, "pin");
    if (choice === "unfav" || choice === "unpin") setKind(tab.id, "tab");
    if (choice === "duplicate" && tab.url) addTab(tab.url, { afterId: tab.kind === "tab" ? tab.id : undefined });
    if (choice === "copy") aer.copyText(tab.url);
    if (choice === "close") closeTab(tab.id);
  }

  // A site that is to say nothing in the sidebar.
  function hush(host: string) {
    set({ quietSites: [...new Set([...settingsRef.current.quietSites, host])] });
    say(host + " is kept quiet. Settings can undo it");
  }

  // Command bar

  const [openWindows, setOpenWindows] = useState<{ hwnd: string; title: string }[]>([]);
  async function openBar(mode: "edit" | "history" | "windows") {
    const current = state.current.tabs.find(t => t.id === state.current.activeId);
    // With no tab in front there is none to steer: where to go is asked on the page that is there.
    if (mode === "edit" && !current) return newTab();
    if (mode === "windows") aer.listWindows().then(setOpenWindows);
    if (glanceRef.current) closeGlance(false);
    if (mode === "history") aer.recentHistory().then(setRecent);
    if (state.current.bar) return;
    const next: Bar = { mode, text: mode === "edit" && current ? current.url : "", pick: 0 };
    state.current.bar = next;
    setBar(next);
    await freeze(!peekFrozen.current);
  }

  // A new tab. No tab is in front then, and the page in its place has the
  // time, a word for the person, the sites they go to most, and a field to say
  // where to go. Nothing joins the list of tabs until that is said, so a new
  // tab that was not wanted after all leaves nothing behind.
  const cameFrom = useRef<string | null>(null); // the tab that was in front before, which Escape goes back to
  function newTab(text = "") {
    clearTheWay();
    if (state.current.activeId) {
      cameFrom.current = state.current.activeId;
      activate(null);
    }
    setSeek({ ...NOTHING, text });
    // The page that had the keyboard is out of sight, and the first letters are typed right after the shortcut.
    aer.keyboard(true);
    seekRef.current?.focus();
    requestAnimationFrame(() => {
      seekRef.current?.focus();
      seekRef.current?.setSelectionRange(text.length, text.length);
    });
  }
  function leaveNewTab() {
    const before = state.current.tabs.find(t => t.id === cameFrom.current);
    if (before && !state.current.activeId) goTo(before.id);
  }
  // What is asked of the agent from there is asked beside the page the person came from, which the agent is shown.
  function askFromNewTab(text: string) {
    leaveNewTab();
    askAgent(text, true);
  }
  useEffect(() => {
    // What was begun there is not kept for the next time.
    if (!blank) return setSeek(NOTHING);
    // It comes up by itself as well, when the last tab closes. Whoever is writing elsewhere in the window goes on writing there.
    if (document.activeElement?.matches("input, textarea")) return;
    aer.keyboard(true);
    seekRef.current?.focus();
  }, [blank]);
  // What opens over that page takes the keyboard, and gives it back to the field when it goes.
  useEffect(() => {
    if (!blank || menu || bar || settingsOpen || picking || boost) return;
    if (!document.activeElement || document.activeElement === document.body) seekRef.current?.focus();
  }, [blank, !!menu, !!bar, settingsOpen, picking, !!boost]);
  function seekKey(event: KeyboardEvent) {
    const offered = seek.open || seek.text.trim() ? barRows(seek.text, "new") : [];
    if (event.key === "Escape" && (seek.text || seek.open)) {
      // What was begun goes first, and the page itself at the next.
      event.preventDefault();
      setSeek(NOTHING);
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      // With nothing written, the arrows bring out what the field can do without a word.
      if (!offered.length) return setSeek({ ...seek, open: true, pick: 0 });
      setSeek({ ...seek, pick: (seek.pick + (event.key === "ArrowDown" ? 1 : -1) + offered.length) % offered.length });
    }
    if (event.key !== "Enter") return;
    event.preventDefault();
    const text = seek.text.trim();
    if ((event.ctrlKey || event.metaKey) && text) {
      setSeek(NOTHING);
      return askFromNewTab(text);
    }
    const row = offered[seek.pick];
    if (!row) return;
    setSeek(NOTHING);
    row.run();
  }

  // The sites gone to most, for that page. They are asked for each time it comes up.
  const [tops, setTops] = useState<Top[]>([]);
  useEffect(() => {
    if (!blank) return;
    let wanted = true;
    // A browser from before it kept count is asked where it has been of late.
    void aer.topSites().then(async sites => wanted && setTops(sites ?? sitesOf(await aer.recentHistory())));
    return () => void (wanted = false);
  }, [blank]);
  async function siteMenu(site: Top) {
    const host = hostOf(site.url);
    const choice = await heldMenu([{ id: "open", label: "Open in a new tab" }, { id: "behind", label: "Open behind this page" }, { id: "copy", label: "Copy link address" }, { separator: true }, { id: "hide", label: "Leave " + host + " out" }], true);
    if (choice === "open") addTab(site.url);
    if (choice === "behind") addTab(site.url, { background: true });
    if (choice === "copy") aer.copyText(site.url);
    if (choice === "hide") {
      set({ hiddenSites: [...new Set([...settingsRef.current.hiddenSites, host])] });
      say(host + " is left out. The cog in the page's corner brings it back");
    }
  }

  // Whom the page greets: by the name they gave, or else by the one the computer knows them by.
  const [known, setKnown] = useState("");
  useEffect(() => {
    // The host program is the one that knows, and it may be a moment in coming: until it is there, nothing is answered.
    let asked = 0, timer = 0;
    const ask = () =>
      void aer.userName().then(name => {
        if (name === null && ++asked < 30) timer = window.setTimeout(ask, 400);
        else setKnown(name ?? "");
      });
    ask();
    return () => clearTimeout(timer);
  }, []);

  // Behind it lies the photograph of the day. The one of last time is there at once, and the host
  // program is asked whether the day has another: as Aer starts, and as the page comes up.
  const [photo, setPhoto] = useState<Shown | null>(null);
  const photoRef = useRef(photo);
  photoRef.current = photo;
  // Until the one of last time has been looked for, nothing is put there in its place.
  const [looked, setLooked] = useState(false);
  const asking = useRef<Promise<boolean> | null>(null);
  /** Asks for the photograph of the day, or for another one. Whether one was to be had. */
  function askPhoto(another = false): Promise<boolean> {
    const ask = async () => {
      // The host program may be a moment in coming: until it is there, nothing is answered.
      for (let asked = 0; asked < 30; asked++) {
        const got = await aer.photo(photoRef.current?.id, another).catch(() => false as const);
        if (got === null) {
          await new Promise(soon => setTimeout(soon, 400));
          continue;
        }
        if (!got) return false;
        if (!got.image) return true;
        const shown = await keepPhoto({ ...got, image: got.image });
        if (shown) setPhoto(shown);
        return !!shown;
      }
      return false;
    };
    // One at a time: whoever asks while an answer is on its way gets the same one, unless they want another.
    const before = asking.current;
    const mine: Promise<boolean> = (before && !another ? before : (before ?? Promise.resolve(false)).then(ask)).finally(() => asking.current === mine && (asking.current = null));
    return (asking.current = mine);
  }
  useEffect(() => {
    // Not before it is known what the person would have there: nothing is fetched for one who would have something else.
    if (!ready || settings.behind !== "photo") return;
    let wanted = true;
    void keptPhoto().then(kept => {
      if (!wanted) return;
      if (kept) setPhoto(now => now ?? kept);
      setLooked(true);
      void askPhoto();
    });
    return () => void (wanted = false);
  }, [ready, settings.behind]);
  useEffect(() => {
    if (blank && looked && settingsRef.current.behind === "photo") void askPhoto();
  }, [blank]);

  // On it stands what the person began to watch or listen to and left before its end. The engine says
  // what plays in each tab; what is worth going on with is kept by the host program, for every window.
  const [unfinished, setUnfinished] = useState<Begun[]>([]);
  const unfinishedRef = useRef(unfinished);
  unfinishedRef.current = unfinished;
  // Drawn again once an offer to go on has been taken up: the engine may be a while in saying where it plays from now.
  const [, setBegunTurn] = useState(0);
  const begunRef = useRef<ReturnType<typeof begunWatch> | null>(null);
  const begunWatcher = (begunRef.current ??= begunWatch({
    urlOf: id => state.current.tabs.find(t => t.id === id)?.url,
    keep: one => {
      if (!settingsRef.current.unfinished) return;
      aer.keepBegun(one);
      // A telling without its picture does not lose the one that is there.
      setUnfinished(list => [{ ...one, picture: one.picture ?? (before => (before?.title === one.title ? before.picture : undefined))(list.find(each => each.url === one.url)) }, ...list.filter(each => each.url !== one.url)].slice(0, 12));
    },
    drop: url => {
      aer.dropBegun(url);
      setUnfinished(list => list.filter(each => each.url !== url));
    },
    seek: (id, seconds) => aer.mediaAct(id, "seek-to", seconds),
    small: smallPicture,
    known: url => (settingsRef.current.unfinished ? unfinishedRef.current.find(each => each.url === url) : undefined),
  }));
  useEffect(() => {
    const off = aer.onMedia(({ id, media }) => begunWatcher.heard(id, media));
    const timer = setInterval(() => begunWatcher.tick(), AGAIN);
    return () => {
      off();
      clearInterval(timer);
    };
  }, []);
  // Asked for as Aer starts, and as the page comes up: another window may have added to it since.
  const askedBegun = useRef(0);
  useEffect(() => {
    if (!ready || !settings.unfinished || (!blank && askedBegun.current)) return;
    const mine = ++askedBegun.current;
    void (async () => {
      // The host program may be a moment in coming: until it is there, nothing is answered.
      for (let asked = 0; asked < 30 && mine === askedBegun.current; asked++) {
        const got = await aer.begun().catch(() => [] as Begun[]);
        if (got) return void (mine === askedBegun.current && setUnfinished(got));
        await new Promise(soon => setTimeout(soon, 400));
      }
    })();
  }, [ready, blank, settings.unfinished]);
  // One who would have none of it kept has what was kept forgotten.
  useEffect(() => {
    if (!ready || settings.unfinished) return;
    aer.dropBegun(null);
    setUnfinished([]);
  }, [ready, settings.unfinished]);
  /** Goes on with one of them: in the tab that still has it, or in a new one, which is put where it was left. */
  function takeUp(one: Begun, behind = false) {
    const there = state.current.tabs.find(t => t.url && addressOf(t.url) === one.url);
    const id = there?.id ?? addTab(one.url, { background: behind });
    if (there && !behind) goTo(there.id);
    const plays = there?.loaded ? sites.kept.media.get(there.id) : undefined;
    // Still there, at the place it was left: it only has to be started.
    if (plays?.duration && sameLength(plays.duration, one.length)) return void (plays.playing || behind || aer.mediaAct(id, "play"));
    begunWatcher.want(id, one);
    if (!behind) void aer.goOn(one.url, one.at, one.length).catch(() => {});
  }
  async function begunMenu(one: Begun) {
    const choice = await heldMenu([{ id: "go", label: "Go on from " + span(one.at) }, { id: "behind", label: "Open behind this page" }, { id: "copy", label: "Copy link address" }, { separator: true }, { id: "forget", label: "Forget this one" }, { id: "all", label: "Forget all of them" }], true);
    if (choice === "go") takeUp(one);
    if (choice === "behind") takeUp(one, true);
    if (choice === "copy") aer.copyText(one.url);
    if (choice === "forget") {
      aer.dropBegun(one.url);
      setUnfinished(list => list.filter(each => each.url !== one.url));
    }
    if (choice === "all") {
      aer.dropBegun(null);
      setUnfinished([]);
    }
  }
  // What plays this minute is in its card, and is not offered a second time.
  const playingNow = new Set(tabs.filter(t => begunWatcher.playing(t.id)).map(t => begunWatcher.addressIn(t.id)));
  const offered = settings.unfinished ? unfinished.filter(one => !playingNow.has(one.url)) : [];

  // Or a picture of the person's own, or a painted place that goes with the space.
  const [backdrop, setBackdrop] = useState<{ key: string; url: string; dark: boolean } | null>(null);
  const [lookedOwn, setLookedOwn] = useState(false);
  const pictureRef = useRef<HTMLInputElement>(null);
  const own = (kept: { url: string; dark: boolean } | null) => kept && { ...kept, key: "own:" + kept.url.length + ":" + kept.url.slice(-24) };
  useEffect(() => {
    let wanted = true;
    if (ready && settings.behind === "own")
      void keptPicture().then(kept => {
        if (!wanted) return;
        setBackdrop(now => now ?? own(kept));
        setLookedOwn(true);
      });
    return () => void (wanted = false);
  }, [ready, settings.behind]);
  async function takePicture(file: Blob) {
    try {
      setBackdrop(own(await keepPicture(file)));
      setLookedOwn(true);
      set({ behind: "own" });
    } catch {
      say("That picture could not be read");
    }
  }
  /** The one that was kept comes back; with none, the person is asked for one. */
  async function wantPicture(another = false) {
    if (!another && (await keptPicture())) return set({ behind: "own" });
    const field = pictureRef.current;
    if (!field) return;
    // A browser from before this page has no window to choose a file in, and says no at once. A person is never that quick.
    const asked = performance.now();
    field.addEventListener("cancel", () => performance.now() - asked < 400 && say("Drop a picture on the page to have it there"), { once: true });
    field.click();
  }
  /** What can be changed about the page: by a right click on it, where the click was, or by its cog, where that is. */
  async function blankMenu(at?: { x: number; y: number }) {
    const { hiddenSites: hidden, behind, sharp } = settingsRef.current;
    const pictured = behind === "own" || (behind === "photo" && !!photoRef.current);
    const items = [
      ...(behind === "photo" && photoRef.current ? [{ id: "another", label: "Another photograph" }] : []),
      ...(pictured ? [{ id: "focus", label: sharp ? "Show it out of focus" : "Show it sharp" }] : []),
      { id: "picture", label: behind === "own" ? "Choose another picture" : "Use a picture of your own" },
      ...(behind === "photo" ? [] : [{ id: "photo", label: "Back to the photograph of the day" }]),
      ...(hidden.length ? [{ separator: true }, { id: "sites", label: hidden.length === 1 ? "Show " + hidden[0] + " again" : "Show all " + hidden.length + " sites left out" }] : []),
    ];
    // The cog stands in a corner, and its menu opens up and inwards from it.
    if (at) pointer.current = { x: at.x - 190, y: at.y - 10 - 30 * items.length };
    const choice = await heldMenu(items, true);
    if (choice === "another") void askPhoto(true).then(came => came || say("No other photograph could be fetched just now"));
    if (choice === "picture") void wantPicture(behind === "own");
    if (choice === "focus") set({ sharp: !sharp });
    // The person's own is kept, to be had again without choosing it anew.
    if (choice === "photo") set({ behind: "photo" });
    if (choice === "sites") set({ hiddenSites: [] });
  }
  // It has the keyboard as soon as it is there, as the first letters are typed right after the shortcut.
  useLayoutEffect(() => {
    barRef.current?.focus();
    barRef.current?.select();
  }, [!bar]);

  function closeBar() {
    state.current.bar = null;
    setBar(null);
    if (peekFrozen.current) return; // the sidebar is still out over the page
    thaw();
  }

  function barRows(text: string, mode: "new" | "edit" | "history" | "windows") {
    const query = text.trim().toLowerCase();
    const rows: { label: string; hint: string; run: () => void }[] = [];
    if (mode === "windows") {
      const wanted = text.trim().toLowerCase();
      for (const open of openWindows.filter(w => !wanted || w.title.toLowerCase().includes(wanted)).slice(0, 30)) {
        rows.push({ label: open.title, hint: "Attach", run: () => void aer.attachWindow(open.hwnd).then(ok => !ok && say("That window could not be attached")) });
      }
      return rows;
    }
    if (mode === "history") {
      const ago = (at: number) => {
        const minutes = Math.round((Date.now() - at) / 60000);
        return minutes < 1 ? "just now" : minutes < 60 ? minutes + " min ago" : minutes < 1440 ? Math.round(minutes / 60) + " h ago" : Math.round(minutes / 1440) + " d ago";
      };
      for (const visit of recent.filter(v => !query || v.title.toLowerCase().includes(query) || v.url.toLowerCase().includes(query)).slice(0, 40)) {
        rows.push({ label: visit.title, hint: hostOf(visit.url) + " · " + ago(visit.last), run: () => void addTab(visit.url) });
      }
      if (!query && recent.length) {
        rows.push({
          label: "Clear browsing history",
          hint: "",
          run: () => {
            aer.clearHistory();
            setRecent([]);
            setTops([]);
            // These tell where the person has been as well.
            setFloating([]);
            aer.setFloating([]);
            setUnfinished([]);
            aer.dropBegun(null);
            say("History cleared");
          },
        });
      }
      return rows;
    }
    if (query) {
      rows.push({
        label: text.trim(),
        hint: "Search or open",
        run: () => {
          const id = state.current.activeId;
          if (mode === "edit" && id) {
            patch(id, { loaded: true });
            navigate(id, text);
          } else addTab("", { input: text.trim() });
        },
      });
    }
    // Several words read as a request as much as a search.
    if (mode !== "edit" && query.includes(" ")) rows.push({ label: "Ask the agent", hint: MOD + "Enter", run: () => askFromNewTab(text.trim()) });
    if (mode === "new" && (!query || "new note".includes(query))) {
      rows.push({ label: "New note", hint: "Write something down", run: () => void addTab("aer://note/#" + newId()) });
    }
    if (mode === "new" && (!query || "new terminal".includes(query) || "shell".includes(query))) {
      const here = state.current.spaces.find(s => s.id === state.current.spaceId)?.folder;
      const where = here ? "In " + here.split(/[\\/]/).pop() : "A shell in a tab";
      rows.push({ label: "New terminal", hint: where, run: () => void addTab("aer://terminal/#" + newId(), { term: { cwd: here } }) });
      if (aer.platform === "win32" && !aer.ownActions && (!query || "attach a window".includes(query) || "app".includes(query))) {
        rows.push({ label: "Attach a window", hint: "Another program, in a tab", run: () => setTimeout(() => openBar("windows"), 60) });
      }
      // A task: its own branch and working copy of the project, with an agent started in it.
      if (here && (!query || query.startsWith("task"))) {
        const name = text.trim().replace(/^task\s*/i, "");
        rows.push(
          name
            ? { label: "Start task: " + name, hint: "Its own branch, with " + (agents[0]?.name ?? "a terminal"), run: () => void startTask(here, name) }
            : { label: "New task", hint: "Type task, then what it is", run: () => setTimeout(() => newTab("task "), 60) },
        );
      }
      // One row for each coding agent installed on this machine.
      for (const agent of agents) {
        if (query && !("new " + agent.name).toLowerCase().includes(query) && !agent.command.includes(query)) continue;
        rows.push({ label: "New " + agent.name, hint: here ? "In " + here.split(/[\\/]/).pop() : "An agent in a tab", run: () => void addTab("aer://terminal/#" + newId(), { term: { cwd: here, run: agent.command }, agent: agent.name }) });
      }
    }
    const matches = state.current.tabs.filter(t => t.id !== state.current.activeId && (!query || labelOf(t).toLowerCase().includes(query) || t.url.toLowerCase().includes(query)));
    for (const tab of matches.slice(0, MAX_BAR_ROWS - rows.length)) {
      rows.push({
        label: labelOf(tab),
        hint: "Switch to tab",
        run: () => {
          if (tab.kind !== "fav" && tab.spaceId !== state.current.spaceId) {
            state.current.spaceId = tab.spaceId;
            setSpaceId(tab.spaceId);
          }
          activate(tab.id);
        },
      });
    }
    // Tabs that were put away in the archive.
    if (query) {
      for (const old of archived.filter(a => a.title.toLowerCase().includes(query) || a.url.toLowerCase().includes(query)).slice(0, 2)) {
        if (rows.length >= MAX_BAR_ROWS) break;
        rows.push({
          label: old.title,
          hint: "Archived",
          run: () => {
            setArchived(list => list.filter(a => a !== old));
            addTab(old.url);
          },
        });
      }
    }
    // Then pages visited before, unless one is already offered as an open tab.
    for (const visit of suggest) {
      if (rows.length >= MAX_BAR_ROWS) break;
      if (matches.some(t => t.url === visit.url)) continue;
      rows.push({
        label: visit.title,
        hint: hostOf(visit.url),
        run: () => {
          const id = state.current.activeId;
          if (mode === "edit" && id) {
            patch(id, { loaded: true });
            navigate(id, visit.url);
          } else addTab(visit.url);
        },
      });
    }
    return rows;
  }

  function barKey(event: KeyboardEvent) {
    if (!bar) return;
    const rows = barRows(bar.text, bar.mode);
    if (event.key === "Escape") closeBar();
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const count = Math.max(rows.length, 1);
      setBar({ ...bar, pick: (bar.pick + (event.key === "ArrowDown" ? 1 : -1) + count) % count });
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && bar.mode !== "windows" && bar.mode !== "history" && bar.text.trim()) {
      event.preventDefault();
      closeBar();
      askAgent(bar.text.trim(), true);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const row = rows[bar.pick];
      closeBar();
      row?.run();
    }
  }

  // What the pointer rests on opens: a row's history or its panel, a card at the
  // foot. One at a time, and it answers to the hand and not to the list: as one
  // folds away the others slide, and what comes to lie under a hand that has
  // hardly moved was not asked for.

  const hovering = useRef(hover);
  hovering.current = hover;
  // Along the top nothing unfolds, as it would open under the page.
  const rested = strip ? undefined : hover?.id;
  const meant = useRef<string | null>(null); // what the pointer is on, which opens in a moment
  const hand = useRef({ x: 0, y: 0 });
  const slid = useRef<{ x: number; y: number; since: number } | null>(null); // where the hand was when the list slid, and when

  async function showHistory(id: string) {
    const tab = state.current.tabs.find(t => t.id === id);
    // Only a tab has been anywhere. The row of a pull request and a card at the foot have not.
    const { entries, index } = tab ? await aer.history(id) : { entries: [], index: 0 };
    // The pointer may have gone on by now. Whether there is anything to show is seen when the row is
    // drawn, as a page can begin to speak while the pointer rests on its tab.
    if (meant.current !== id) return;
    slid.current = hovering.current ? { ...hand.current, since: performance.now() } : null;
    setHover({ id, entries, index });
  }
  function mean(id: string | null, wait: number) {
    if (id === meant.current) return;
    meant.current = id;
    clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => {
      if (!id) panelHeld.current || setHover(null);
      else if (id !== hovering.current?.id) void showHistory(id);
    }, wait);
  }

  function restOn(event: MouseEvent) {
    const { x, y } = (hand.current = { x: event.clientX, y: event.clientY });
    const open = hovering.current?.id ?? null;
    // Whoever is writing keeps the panel they write in, wherever the pointer strays.
    if (dragging.current || isWriting()) {
      clearTimeout(hoverTimer.current);
      meant.current = open;
      return;
    }
    const el = (event.target as Element).closest<HTMLElement>("[data-rest]");
    const id = el?.dataset.rest ?? null;
    if (slid.current) {
      const near = Math.hypot(x - slid.current.x, y - slid.current.y) < 10;
      // It has come to rest and is still under the hand, or the hand has found it again.
      if (id === open && (!near || performance.now() - slid.current.since > 400)) slid.current = null;
      else if (near) return;
    }
    // Bare paper closes it, unless it was the one that went away from the hand.
    mean(id ?? (slid.current && open), !id ? 220 : el!.matches(".live-card") ? 260 : HOVER_DELAY_MS);
  }
  function leaveRows() {
    slid.current = null;
    mean(null, 220);
  }

  // An answer being written in a panel holds it open.
  const panelHeld = useRef(false);
  function holdPanel(held: boolean) {
    panelHeld.current = held;
    menuHeld.current = held;
    if (held || asideRef.current?.querySelector(".tab.open:hover, .fav-panel:hover")) return;
    meant.current = hovering.current?.id ?? null;
    leaveRows();
  }

  function goToEntry(id: string, index: number) {
    setHover(null);
    goToIndex(id, index);
    bringForward(id);
  }

  // Start-up: go on from the shell whose place this one takes, or restore the last session. With no tab to bring to the front, the window opens on a new tab's page.
  useEffect(() => {
    const start = async () => {
      const left = aer.ownActions ? await whatWasLeft() : null;
      // The browser says which tabs are awake right after this, so nothing below may wait.
      const kept = await aer.loadSession();
      const session = left?.session ?? kept;
      const restoredSpaces = session?.spaces?.length ? session.spaces : state.current.spaces;
      const sid = session?.spaceId && restoredSpaces.some(s => s.id === session.spaceId) ? session.spaceId : restoredSpaces[0].id;
      const restored = (session?.tabs ?? [])
        .filter(t => t.url)
        .map(t => ({ ...t, seen: t.seen ?? Date.now(), kind: t.kind ?? "tab", spaceId: t.spaceId && restoredSpaces.some(s => s.id === t.spaceId) ? t.spaceId : sid, loaded: !!left && !!t.loaded }) as Tab);
      state.current = { ...state.current, tabs: restored, spaces: restoredSpaces, spaceId: sid };
      setSpaces(restoredSpaces);
      if (session?.theme) setTheme(session.theme);
      if (session?.folders) setFolders(session.folders);
      // Before there were photographs, a picture of the person's own was either there or not.
      if (session?.settings) setSettings({ ...DEFAULTS, ...session.settings, ...(!session.settings.behind && (session.settings as { picture?: boolean }).picture ? { behind: "own" as const } : {}) });
      // Before a tab is brought back, the browser has to know which sites the computer's own engine draws.
      tellSettings({ ...DEFAULTS, ...(session?.settings ?? {}) });
      if (session?.archived) setArchived(session.archived);
      if (session?.pullsSeen) setPullsSeen(session.pullsSeen);
      if (session?.floating?.length) {
        setFloating(session.floating);
        aer.setFloating(session.floating);
      }
      if (session?.split?.every(id => restored.some(t => t.id === id))) {
        // Both halves have to be awake for the split to show.
        for (const t of restored) {
          if (!session.split.includes(t.id) || t.loaded) continue;
          loadTab(t.id, t.url);
          t.loaded = true;
        }
        setSplit(session.split);
      }
      setSpaceId(sid);
      setTabs(restored);
      const wanted = restored.find(t => t.id === session?.activeId && (t.kind === "fav" || t.spaceId === sid));
      // What was being written for a new tab goes on being written. A shell from before there was such a page had it in its command bar.
      const begun = left?.newTab ?? ((left?.bar?.mode as string) === "new" ? { text: left!.bar!.text, from: wanted?.id ?? null } : undefined);
      if (wanted && !begun) activate(wanted.id);
      else if (begun) {
        cameFrom.current = restored.some(t => t.id === begun.from) ? begun.from : null;
        activate(null);
        setSeek({ ...NOTHING, text: begun.text });
      }
      if (left) {
        setSidebar(left.sidebar);
        goOnWith(left.talk ?? null);
        setAgentOpen(left.agentOpen);
        for (const [id, words] of left.drafts ?? []) drafts.set(id, words);
        // The page in front has just been given it, and what is typed on would go there.
        if (left.typing) aer.keyboard(true);
        if (left.settingsOpen) openSettings();
        setDownloads(list => [...list, ...left.downloads.filter(d => !list.some(l => l.id === d.id))]);
        closed.current = left.closed;
        if (left.glance) void showGlance(left.glance);
        if (left.bar && (left.bar.mode as string) !== "new") {
          void openBar(left.bar.mode).then(() => barRef.current?.focus());
          setBar(left.bar);
        }
      }
      setReady(true);
    };
    void start();
    const off = [
      aer.onTabUpdate(update =>
        setTabs(list =>
          list.map(t => {
            if (t.id !== update.id) return t;
            // The computer's own engine has no site icons to give. On another site the old one is let go, and one is asked for.
            const moved = update.protected && siteOf(update.url ?? "") !== siteOf(t.url);
            return { ...t, ...update, title: update.title || t.title, favicon: update.favicon || (moved ? undefined : t.favicon), url: update.url || t.url };
          }),
        ),
      ),
      aer.onTabOpened(opened => addTab(opened.url, { afterId: opened.parentId, background: opened.background, link: true })),
      aer.onShotHover(id => showHistory(id)),
      aer.onShortcut(name => {
        const id = state.current.activeId;
        const current = state.current.tabs.find(t => t.id === id);
        if (name === "new-tab") newTab();
        if (name === "history") openBar("history");
        if (name === "agent") setAgentOpen(open => !open);
        if (name === "settings") openSettings();
        if (name === "new-terminal") addTab("aer://terminal/#" + newId(), { term: { cwd: state.current.spaces.find(s => s.id === state.current.spaceId)?.folder } });
        if ((name === "find-next" || name === "find-previous") && id && findRef.current?.value) aer.find(id, findRef.current.value, name === "find-next", false);
        else if (name.startsWith("find") && id) {
          setFind(now => now ?? { text: "", matches: 0, active: 0 });
          requestAnimationFrame(() => {
            findRef.current?.focus();
            findRef.current?.select();
            aer.keyboard(true);
          });
        }
        if (name === "focus-address") openBar("edit");
        // A new tab that was not wanted is closed by going back to where the person was.
        if (name === "close-tab") id ? closeTab(id) : leaveNewTab();
        if (name === "next-tab") step(1);
        if (name === "previous-tab") step(-1);
        if (name === "toggle-sidebar") setSidebar(shown => !shown);
        if (name === "copy-link" && current) aer.copyText(current.url);
        if (name === "toggle-pin" && current && current.kind !== "fav") setKind(current.id, current.kind === "pin" ? "tab" : "pin");
        if (name === "reopen-tab") {
          const tab = closed.current.pop();
          if (tab?.url) addTab(tab.url);
        }
        if (name.startsWith("tab-")) {
          const target = reachable()[Number(name.slice(4)) - 1];
          if (target) activate(target.id);
        }
        if (id && (name === "reload" || name === "back" || name === "forward")) aer.command(id, name);
      }),
    ];
    return () => off.forEach(stop => stop());
  }, []);

  // Keep the engine told of the sidebar's state, and of where the page now sits.
  useEffect(() => {
    if (sidebar && peek) setPeek(false);
    if (!peeking && peekFrozen.current) {
      peekFrozen.current = false;
      if (!state.current.bar) thaw();
    }
    aer.setSidebarMode(sidebar ? "shown" : peeking ? "peek" : "compact");
    const r = pageRef.current!.getBoundingClientRect();
    aer.setPageBounds({ x: r.x, y: r.y, width: r.width, height: r.height });
  }, [sidebar, peek]);
  useEffect(() => {
    const off = [aer.onPageEntered(() => setPeek(false)), aer.onEdgeTouched(() => !agentThere.current && startPeek()), aer.onPageMenu(at => pageMenu(at))];
    return () => off.forEach(stop => stop());
  }, []);

  // Tell the engine where the page sits whenever the layout changes.
  useEffect(() => {
    const sendBounds = () => sendLayout();
    const observer = new ResizeObserver(sendBounds);
    observer.observe(pageRef.current!.parentElement!);
    window.addEventListener("resize", sendBounds);
    sendBounds();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", sendBounds);
    };
  }, []);

  const session: Session = { tabs, activeId, spaces, spaceId, theme, split, folders, archived, settings, pullsSeen, floating };
  const leaving = useRef<Left | null>(null);
  leaving.current = ready ? { session, sidebar, agentOpen, settingsOpen, bar, newTab: blank ? { text: seek.text, from: cameFrom.current } : undefined, glance, downloads, closed: closed.current } : null;
  useEffect(
    () =>
      aer.onLeave(take => {
        if (findRef.current) closeFind();
        const typing = document.hasFocus() && !!document.activeElement?.matches("input, textarea");
        take(leaving.current && { ...leaving.current, talk: talkNow(), drafts: [...drafts], typing });
      }),
    [],
  );
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      const kept = tabs.filter(t => !t.url.startsWith("aer://window")).map(({ id, kind, spaceId: sid, url, title, favicon, mark, markOf, markAt, name, home, folder, seen, cwd, base, task, agent }) => ({ id, kind, spaceId: sid, url, title, favicon, mark, markOf, markAt, name, home, folder, seen, cwd, base, task, agent }));
      aer.saveSession({ ...session, tabs: kept });
    }, 400);
    return () => clearTimeout(timer);
  }, [tabs, activeId, spaces, spaceId, theme, split, folders, archived, settings, pullsSeen, floating, ready]);

  // A history that has been shown stays in the document, folded to nothing,
  // after the pointer leaves. That is what lets it close as smoothly as it opens.
  if (hover) shownHistories.current.set(hover.id, hover);
  // The digit that opens each row with Ctrl, in the order the shortcut counts them.
  const digits = new Map(reachable().slice(0, 9).map((t, i) => [t.id, i + 1]));
  const panelOf = (tab: Tab, report: Report | undefined, open: boolean) => (
    <Panel
      key={tab.id}
      of={tab.id}
      report={report}
      trail={sites.trailOf(tab)}
      open={open}
      meetings={report?.meetings && sites.meetings()}
      onVisit={choice => visit(tab, choice)}
      onAct={act => void pressAct(tab.id, act)}
      onReply={text => pressAct(tab.id, { id: "reply", name: "Reply" }, text)}
      onJoin={meeting => (meeting.join ? openOnce(meeting.join) : meeting.act && void pressAct(meeting.tab ?? tab.id, { id: "join", name: "Join" }, meeting.act))}
      onHold={holdPanel}
    />
  );
  const stateOf = (tab: Tab, news = false) => (tab.wants || (news && !inSight(tab.id)) ? <span class="tab-state wants" title="Wants your attention" /> : tab.busy || sites.busy(tab.id) ? <span class="tab-state busy" title="Working" /> : null);
  const row = (tab: Tab, pull?: Pull) => {
    const history = shownHistories.current.get(tab.id);
    const first = history ? Math.max(0, history.entries.length - MAX_HISTORY_ROWS) : 0;
    const report = sites.reportOf(tab) ?? (pull && pullReport(pull));
    const trail = sites.trailOf(tab);
    const panel = !!history && hasPanel(report, trail);
    // A page with much to say, or a search to step through, takes the place of where the tab has been.
    const past = !!history && history.entries.length > 1 && !trail && (!panel || !!report?.light);
    const open = rested === tab.id && (panel || past);
    // Along the top a tab is hardly wider than a favourite.
    const tag = strip ? brief(sites.tagOf(tab, report)) : sites.tagOf(tab, report);
    return (
      <div key={tab.id} data-id={tab.id} class={"tab" + (isWork(tab) ? " work" : "") + (tab.loaded ? "" : " asleep") + (tab.id === activeId ? " current" : showing?.includes(tab.id) ? " beside" : "") + (selected.includes(tab.id) ? " selected" : "") + (open ? " open" : "") + (drag?.id === tab.id ? " lifted" : "")} data-rest={tab.id} onPointerDown={e => grab(e, tab)} onContextMenu={() => tabMenu(tab)}>
        <div class="tab-row">
          {renamingTab === tab.id ? (
            <input
              class="tab-rename"
              aria-label="Tab name"
              defaultValue={labelOf(tab)}
              ref={el => {
                if (el && document.activeElement !== el) {
                  el.focus();
                  el.select();
                }
              }}
              onBlur={e => {
                const name = (e.target as HTMLInputElement).value.trim();
                patch(tab.id, { name: name && name !== tab.title ? name : undefined });
                setRenamingTab(null);
              }}
              onKeyDown={e => (e.key === "Enter" || e.key === "Escape") && (e.target as HTMLInputElement).blur()}
            />
          ) : (
            <button class="tab-title" role="tab" title={tab.title} aria-selected={tab.id === activeId} onClick={e => pick(e, tab)} onDblClick={() => setRenamingTab(tab.id)}>
              {/* The site's own mark, or its initial in a small outlined tile. */}
              {isWork(tab) ? <WorkMark tab={tab} /> : pull ? <span class="mark number">{pull.number}</span> : tab.favicon ? <img class="mark" src={tab.favicon} alt="" draggable={false} onError={() => patch(tab.id, { favicon: "" })} /> : <LetterMark tab={tab} />}
              {isWork(tab) ? (
                <span class="tab-name">
                  <span class="work-name">{tab.name || tab.agent || labelOf(tab)}</span>
                  {/* Where it is working, first, as the row is short. What it is doing is the ring at its end. */}
                  <span class="work-sub">{[tab.task?.branch ?? (tab.cwd ? tab.cwd.split(/[\\/]/).pop() : null), tab.name && tab.agent, tab.url.startsWith("aer://window") ? "attached program" : !tab.loaded ? "asleep" : null].filter(Boolean).join(" · ")}</span>
                </span>
              ) : (
                <span class="tab-name">{(!tab.name && pull?.title) || nameOf(tab)}</span>
              )}
              {tag && <span class="tab-tag">{tag}</span>}
              {stateOf(tab, pull && isNews(pull, pullsSeen[pull.id]))}
            </button>
          )}
          {strayed(tab) && (
            <button class="tab-act" title="Back to pinned page" aria-label="Back to pinned page" onClick={() => tab.home && navigate(tab.id, tab.home)}>
              <Icon d="M4.5 3 2.5 5l2 2M2.5 5h5a2 2 0 0 1 0 4H6" />
            </button>
          )}
          {(tab.audible || tab.muted) && tab.loaded && (
            <button class="tab-act" title={tab.muted ? "Unmute" : "Mute"} aria-label={tab.muted ? "Unmute tab" : "Mute tab"} onClick={() => aer.command(tab.id, "toggle-mute")}>
              <Icon d={tab.muted ? "M2 4.5h2l2.5-2v7L4 7.5H2zM8.3 4.6l2.2 2.8M10.5 4.6 8.3 7.4" : "M2 4.5h2l2.5-2v7L4 7.5H2zM8.4 4.4a2.4 2.4 0 0 1 0 3.2"} />
            </button>
          )}
          {digits.has(tab.id) && <span class="tab-digit" aria-hidden="true">{digits.get(tab.id)}</span>}
          <button class="tab-close" aria-label={tab.kind === "tab" ? "Close tab" : "Put tab to sleep"} onClick={() => closeTab(tab.id)}>
            <Icon d="M3 3l6 6M9 3l-6 6" />
          </button>
        </div>
        {panel && panelOf(tab, report, open)}
        {past && (
          <div class="history" inert={!open}>
            {history!.entries
              .map((entry, index) => ({ entry, index }))
              .slice(first)
              .reverse()
              .map(({ entry, index }) => (
                <button key={index} class="history-item" aria-current={index === history!.index ? "page" : undefined} title={entry.url} onClick={() => goToEntry(tab.id, index)}>
                  {entry.title}
                </button>
              ))}
          </div>
        )}
      </div>
    );
  };

  // A pull request: the tab open on it, or a row that opens one.
  const pullRow = (pull: Pull) => {
    const tab = tabOfPull(pull);
    if (tab) return row(tab, pull);
    const id = "pull:" + pull.id;
    const open = rested === id;
    const report = pullReport(pull);
    return (
      <div key={id} data-rest={id} class={"tab pull" + (open ? " open" : "")} onContextMenu={pullsMenu}>
        <div class="tab-row">
          <button class="tab-title" title={pull.repo + " #" + pull.number + "\n" + pull.title} onClick={() => openPull(pull)}>
            <span class="mark number">{pull.number}</span>
            <span class="tab-name">{pull.title}</span>
            {isNews(pull, pullsSeen[pull.id]) ? <span class="tab-state wants" title="Wants your attention" /> : report.state === "busy" ? <span class="tab-state busy" title="Checks are running" /> : null}
          </button>
        </div>
        {(open || shownHistories.current.has(id)) && <Panel of={id} report={report} open={open} onVisit={() => {}} onAct={() => handOver(pull.url)} onReply={async () => false} onJoin={() => {}} onHold={() => {}} />}
      </div>
    );
  };
  // Closed, the folder still lets out what is news, and the one being looked at.
  const pullsShown = settings.pullsOpen ? pulls : pulls.filter(pull => isNews(pull, pullsSeen[pull.id]) || tabOfPull(pull)?.id === activeId);

  // A favourite has no row to unfold; what it has to say opens under them all.
  const favHeard = favs.find(t => t.id === rested && hasPanel(sites.reportOf(t), sites.trailOf(t)));
  const favOpen = favHeard ?? favs.find(t => t.id === lastFav.current);
  if (favHeard && favHeard.id !== lastFav.current) {
    // From one to the next, the panel goes from the one's height to the other's.
    favFrom.current = asideRef.current?.querySelector<HTMLElement>(".fav-panel .panel")?.offsetHeight ?? 0;
    lastFav.current = favHeard.id;
  }

  // A group of rows, with a line where a dragged tab would land among them.
  const group = (list: Tab[], kind: Kind, end = false) => {
    const drop = drag?.drop?.kind === kind ? drag.drop : null;
    const line = <div key="drop-line" class="drop-line" />;
    return [...list.flatMap(tab => (drop?.beforeId === tab.id ? [line, row(tab)] : [row(tab)])), ...(end && drop && !drop.beforeId && !drop.folder ? [line] : [])];
  };

  state.current.folders = folders;
  const spaceFolders = folders.filter(f => f.spaceId === spaceId);
  const loose = pins.filter(t => !t.folder || !spaceFolders.some(f => f.id === t.folder));
  const rows = bar ? barRows(bar.text, bar.mode) : [];
  // What a new tab's field offers: once something is written, or when the arrows ask for it.
  const offers = blank && (seek.open || seek.text.trim()) ? barRows(seek.text, "new") : [];
  const seekEl = (
    <div class={"newtab-field" + (offers.length ? " offering" : "")} role="search">
      <input
        ref={seekRef}
        value={seek.text}
        spellcheck={false}
        aria-label="Search, address or tab"
        placeholder="Search or enter address"
        onInput={e => setSeek({ text: (e.target as HTMLInputElement).value, pick: 0, open: false })}
        onKeyDown={seekKey}
      />
      {offers.length > 0 && (
        <div class="newtab-rows">
          <div class="bar-rows">
            {offers.map((item, index) => (
              <button
                key={index}
                class={"bar-row" + (index === seek.pick ? " picked" : "")}
                onMouseEnter={() => seek.pick !== index && setSeek({ ...seek, pick: index })}
                onClick={() => {
                  setSeek(NOTHING);
                  item.run();
                }}
              >
                <span class="bar-label">{item.label}</span>
                <span class="bar-hint">{item.hint}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  // One slim bar across the top of the window: page controls on the left, the
  // address in the middle, window buttons on the right.
  const navEl = (
    <div class="nav">
      <button title={sidebar ? "Hide sidebar" : "Show sidebar"} aria-label={sidebar ? "Hide sidebar" : "Show sidebar"} onClick={() => setSidebar(shown => !shown)}>
        <Icon d="M2.5 2.5h7v7h-7zM5 2.5v7" />
      </button>
      <button title="Back" aria-label="Back" disabled={!active?.canGoBack} onClick={() => active && aer.command(active.id, "back")}>
        <Icon d="M7.5 2.5 4 6l3.5 3.5" />
      </button>
      <button title="Forward" aria-label="Forward" disabled={!active?.canGoForward} onClick={() => active && aer.command(active.id, "forward")}>
        <Icon d="M4.5 2.5 8 6 4.5 9.5" />
      </button>
      <button title="Reload" aria-label="Reload" disabled={!active} onClick={() => active && aer.command(active.id, "reload")}>
        <Icon d="M9.5 6a3.5 3.5 0 1 1-1.1-2.5M9.5 2.5v2h-2" />
      </button>
    </div>
  );
  // What Aer has to say, in the address's place: a question, find in page, or a note.
  const wordEl = glance && !asks.length ? (
      <div class="ask" role="group" aria-label="Peek">
        <span class="ask-text">Peek · {hostOf(glance.url)}</span>
        <button onClick={() => closeGlance(true)}>Open as tab</button>
        <button onClick={() => closeGlance(false)}>Close</button>
      </div>
    ) : loginOffers.length > 0 && !asks.length ? (
      <div class="ask" role="alertdialog" aria-label="Save password">
        <span class="ask-text">
          {loginOffers[0].update ? "Update" : "Save"} password{loginOffers[0].user ? " for " + loginOffers[0].user : ""} on {loginOffers[0].host.replace(/^www\./, "")}?
        </span>
        <button onClick={() => answerLogin(true)}>{loginOffers[0].update ? "Update" : "Save"}</button>
        <button onClick={() => answerLogin(false)}>Not now</button>
      </div>
    ) : asks.length > 0 ? (
      <div class="ask" role="alertdialog" aria-label="Permission request">
        <span class="ask-text">
          {asks[0].host} wants to {WANTS[asks[0].what] ?? "use " + asks[0].what}
        </span>
        <button onClick={() => answer(true)}>Allow</button>
        <button onClick={() => answer(false)}>Block</button>
      </div>
    ) : refusedHere ? (
      <div class="ask" role="alertdialog" aria-label="Protected video">
        <span class="ask-text">This video needs a protected tab</span>
        <button onClick={() => answerRefusal(true)}>Open it there</button>
        <button onClick={() => answerRefusal(false)}>Not now</button>
      </div>
    ) : find ? (
      <div class="find" role="search">
        <input
          ref={findRef}
          value={find.text}
          spellcheck={false}
          aria-label="Find in page"
          placeholder="Find in page"
          onInput={e => {
            const text = (e.target as HTMLInputElement).value;
            setFind({ text, matches: 0, active: 0 });
            if (active) aer.find(active.id, text, true, true);
          }}
          onKeyDown={e => {
            if (e.key === "Escape") closeFind();
            if (e.key === "Enter" && active && find.text) aer.find(active.id, find.text, !e.shiftKey, false);
          }}
        />
        <span class="find-count">{find.text ? find.active + " of " + find.matches : ""}</span>
        <button title="Previous" aria-label="Previous match" disabled={!find.matches} onClick={() => active && aer.find(active.id, find.text, false, false)}>
          <Icon d="M2.5 7.5 6 4l3.5 3.5" />
        </button>
        <button title="Next" aria-label="Next match" disabled={!find.matches} onClick={() => active && aer.find(active.id, find.text, true, false)}>
          <Icon d="M2.5 4.5 6 8l3.5-3.5" />
        </button>
        <button title="Close" aria-label="Close find" onClick={closeFind}>
          <Icon d="M3 3l6 6M9 3l-6 6" />
        </button>
      </div>
    ) : null;
  const noteEl = note && <div class="address note">{note}</div>;
  // A new tab's page has no address. It has a name, and the field to write one in is on the page itself.
  const host = settingsOpen ? "Settings" : active?.url ? hostOf(active.url) || active.url : blank ? "New tab" : "";
  const addressEl = (
    <button class={"address" + (active?.loading ? " loading" : "") + (host ? "" : " empty")} title={active?.url || undefined} onClick={() => openBar("edit")}>
      {/* Keyed by what it says, so a new address fades in instead of snapping. */}
      <span key={host} class="address-text">
        {/* Where a name is too long it loses its beginning: whose site it is stands at its end. */}
        {active?.protected && !settingsOpen && (
          <span class="address-mark" role="img" aria-label="Protected tab" title="A protected tab. The Mac's own engine draws this page, so its protected video plays. What you sign in to here is kept apart from your other tabs.">
            <Icon d="M6 1.6 2.6 3v2.9c0 2.1 1.4 3.6 3.4 4.5 2-.9 3.4-2.4 3.4-4.5V3z" />
          </span>
        )}
        <span class="address-site">
          <bdi dir="ltr">{host || "Search or enter address"}</bdi>
        </span>
        {/* The sidebar has room for the rest of the address as well, said more quietly. */}
        {barSide && active && !settingsOpen && <span class="address-rest">{pathOf(active.url)}</span>}
      </span>
    </button>
  );
  const captionEl = (
    <div class="caption">
      {aer.ownActions ? (
        <div class="actions">
          {actions.map(action => (
            <button
              key={action.id}
              class={"action" + (action.enabled ? "" : " off")}
              title={action.title}
              aria-label={action.title}
              onClick={event => {
                const r = event.currentTarget.getBoundingClientRect();
                aer.runAction(action.id, { x: r.x, y: r.y, width: r.width, height: r.height });
              }}
            >
              {action.icon ? <img src={action.icon} alt="" /> : <span class="action-letter">{action.title.slice(0, 1)}</span>}
              {action.badge && <span class="action-badge">{action.badge}</span>}
            </button>
          ))}
        </div>
      ) : (
        h("browser-action-list", { class: "actions", alignment: "bottom right" })
      )}
      <button class={agentOpen ? "on" : ""} title={"Agent (" + MOD + "E)"} aria-label="Agent" aria-pressed={agentOpen} onClick={() => setAgentOpen(open => !open)}>
        <Glyph name="spark" size={14} />
      </button>
      {/* A Mac window keeps its own three buttons, at the other end. */}
      {!ON_MAC && (
        <>
          <button title="Minimise" aria-label="Minimise window" onClick={() => aer.windowControl("minimise")}>
            <Icon d="M2.5 6h7" />
          </button>
          <button title="Maximise" aria-label="Maximise window" onClick={() => aer.windowControl("maximise")}>
            <Icon d="M3 3h6v6H3z" />
          </button>
          <button class="close" title="Close" aria-label="Close window" onClick={() => aer.windowControl("close")}>
            <Icon d="M3 3l6 6M9 3l-6 6" />
          </button>
        </>
      )}
    </div>
  );
  // Without a bar, one comes in for as long as there is something to answer, and the page makes room
  // for it. It cannot while it is a still picture under the sidebar, so until that has gone the bar
  // stays as it was, and what is new is said in the sidebar.
  const spoke = useRef(false);
  if (!peeking) spoke.current = bare && !!(wordEl || (!frame.floats && noteEl));
  const speaks = bare && spoke.current;
  // A note is gone in a moment, and the page does not move for it.
  const aloft = bare && frame.floats && !peeking && !wordEl ? note : null;
  useEffect(() => {
    if (!aloft) return aer.floatNote(null);
    let wanted = true;
    void slipOf(aloft, document.querySelector(".stage")!.getBoundingClientRect()).then(slip => wanted && aer.floatNote(slip));
    return () => void (wanted = false);
  }, [aloft]);
  // A change of layout can move the page without resizing it, which nothing else would report.
  useEffect(() => sendLayout(), [strip, sideRight, barSide, bare, speaks]);
  // One slim bar across the top of the window. With the address in the
  // sidebar only the window's own buttons are left in it, and a Mac, which
  // keeps those elsewhere, has no bar at all.
  const top = !barSide ? (
    <header class="top">
      {navEl}
      {(wordEl ?? noteEl) || addressEl}
      {captionEl}
    </header>
  ) : bare ? (
    speaks && <header class="top">{wordEl ?? noteEl}</header>
  ) : ON_MAC ? null : (
    <header class="top">{captionEl}</header>
  );

  return (
    <div
      class={"window" + (sidebar ? "" : peek ? " compact peek" : " compact") + (blank ? " blank" : "") + (agentOpen ? " with-agent" : "") + (ON_MAC ? " mac" : "") + (strip ? " tabs-top" : "") + (sideRight ? " side-right" : "") + (barSide ? " bar-side" : "") + (bare ? " bare" : "") + (speaks ? " speaks" : "")}
      onContextMenuCapture={(e: MouseEvent) => {
        e.preventDefault();
        pointer.current = { x: e.clientX, y: e.clientY };
      }}
      style={{ "--sky": skyOf(space), "--sidebar": settings.sidebarWidth + "px", "--rim": RIM + "px", "--radius-page": round + "px" }}>
      {/* The stage comes first in the document and is placed second by CSS. What
          moves the window is worked out in the document's order, and the sidebar
          may lie over the page: were the page later, it would have the last word
          on the sidebar's head. The pointer over it means it has left a sidebar
          that lies there, however it did. */}
      <main class="stage" onMouseMove={peeking ? () => !dragging.current && endPeek() : undefined}>
        {(showing ?? [activeId]).map((id, index) => {
          const main = id === activeId;
          const picture = main ? still : stillBeside;
          return [
            index === 1 && <div key="divider" class="divider" role="separator" aria-label="Resize split view" onPointerDown={dragDivider} />,
            <div
              key={showing ? "pane-" + index : "pane"}
              class={"page" + (showing ? (main ? " focus" : " other") : "")}
              ref={main ? pageRef : otherRef}
              style={{ ...(picture ? { backgroundImage: `url(${picture})` } : {}), ...(showing ? { flex: (index === 0 ? ratio : 1 - ratio) + " 1 0" } : {}) }}
            >
              {main && blank ? (
                <NewTab
                  sky={skyOf(space)}
                  dark={dark}
                  black={theme === "black"}
                  name={settings.greet ?? known}
                  onName={name => set({ greet: name })}
                  sites={tops
                    .filter(site => !settings.hiddenSites.includes(hostOf(site.url)))
                    .slice(0, 10)
                    // A site with no mark in the browser's keeping may have one on a tab that is open on it.
                    .map(site => (site.icon ? site : { ...site, icon: tabs.find(t => t.favicon && hostOf(t.url) === hostOf(site.url))?.favicon }))}
                  onOpen={(site, behind) => (behind ? addTab(site.url, { background: true }) : openOnce(site.url))}
                  onSiteMenu={site => void siteMenu(site)}
                  onMenu={at => void blankMenu(at)}
                  onBack={leaveNewTab}
                  picture={settings.behind === "own" && backdrop ? { ...backdrop, sharp: settings.sharp } : settings.behind === "photo" && photo ? { key: "photo:" + photo.id, url: photo.url, dark: photo.dark, sharp: settings.sharp } : null}
                  waiting={settings.behind === "photo" ? !looked : settings.behind === "own" && !lookedOwn}
                  credit={settings.behind === "photo" && photo ? { by: photo.by, onShow: () => openOnce(photo.page) } : null}
                  onPicture={file => void takePicture(file)}
                  begun={offered}
                  onGoOn={takeUp}
                  onBegunMenu={one => void begunMenu(one)}
                >
                  {seekEl}
                </NewTab>
              ) : (
                main && !still && !bar && !active?.url && <span class="page-mark">Aer</span>
              )}
              {main && glance && (
                <div class="glance-veil" onMouseDown={() => closeGlance(false)}>
                  <div class="glance-slot" ref={glanceSlot} onMouseDown={e => e.stopPropagation()} />
                </div>
              )}
            </div>,
          ];
        })}
        {settingsOpen && (
          // The settings take the page's place, as the page a new tab opens on does: a sheet of the shell's own,
          // with what can be changed gathered by what it is about.
          <div class="settings-layer">
            <div class="settings" role="dialog" aria-label="Settings" tabIndex={-1} ref={el => { if (el && !el.contains(document.activeElement)) el.focus(); }} onKeyDown={e => e.key === "Escape" && closeSettings()}>
              <header class="settings-head">
                <h2 class="settings-title">Settings</h2>
                <button class="settings-done" title="Close the settings" aria-label="Close the settings" onClick={closeSettings}>
                  <Icon d="M3 3l6 6M9 3l-6 6" />
                </button>
              </header>
              {(
                [
                  [
                    "Look",
                    [
                      ["Appearance", "theme", [["light", "Light"], ["dark", "Dark"], ["black", "Black"], ["auto", "Auto"]]],
                      ["Tabs", "tabs", [["side", "In a sidebar"], ["top", "Across the top"]]],
                      ["Sidebar on the", "side", [["left", "Left"], ["right", "Right"]]],
                      ["Address", "address", [["top", "In a bar on top"], ["sidebar", "In the sidebar"]]],
                    ],
                    null,
                  ],
                  [
                    "A new tab",
                    [
                      ["Behind a new tab", "behind", [["photo", "A photograph"], ["place", "A painted place"], ["own", "A picture of yours"]]],
                      ["What you left unfinished", "unfinished", [[true, "Offered"], [false, "Not kept"]]],
                    ],
                    null,
                  ],
                  [
                    "Watching and listening",
                    [
                      ["Video follows you out of its tab", "pip", [[true, "On"], [false, "Off"]]],
                      ...(aer.ownActions ? [["Lift a video out by its corner", "corner", [[true, "On"], [false, "Off"]]]] : []),
                      ...(canProtect ? [["Protected video, as on Netflix", "protect", [[true, "Played"], [false, "Not played"]]]] : []),
                    ],
                    canProtect && settings.protect ? (
                      <div class="setting" role="group" aria-label="Sites in protected tabs">
                        <span class="setting-label">Sites that open in protected tabs</span>
                        <div class="setting-list">
                          {sitesFor(settings).map(site => (
                            <div key={site} class="extension">
                              <span>{site}</span>
                              <button title="Open it in ordinary tabs" aria-label={"Open " + site + " in ordinary tabs"} onClick={() => set(withSite(settings, "https://" + site + "/", false))}>
                                <Icon d="M3 3l6 6M9 3l-6 6" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null,
                  ],
                  [
                    "Browsing",
                    [
                      ["Search with", "search", [["google", "Google"], ["duckduckgo", "DuckDuckGo"], ["bing", "Bing"], ["kagi", "Kagi"]]],
                      ["Block ads and trackers", "block", [[true, "On"], [false, "Off"]]],
                      ["Archive idle tabs after", "archiveHours", [[12, "12 hours"], [24, "A day"], [168, "A week"], [0, "Never"]]],
                      ["Links out of pinned tabs open as a peek", "glance", [[true, "On"], [false, "Off"]]],
                      // The fork opens them as tabs; it has no small window yet.
                      ...(aer.ownActions ? [] : [["Links from other apps open in", "little", [[true, "A small window"], [false, "A tab"]]]]),
                    ],
                    null,
                  ],
                  [
                    "In the sidebar",
                    aer.ownActions
                      ? [
                          ["What sites have to say, in the sidebar", "cards", [[true, "On"], [false, "Off"]]],
                          ...(settings.cards ? [["Your pull requests, by themselves", "pulls", [[true, "On"], [false, "Off"]]]] : []),
                        ]
                      : [],
                    <>
                      {aer.ownActions && settings.cards && (
                        <div class="setting" role="group" aria-label="Calendars">
                          <span class="setting-label">Calendars, by their private iCal address</span>
                          <div class="setting-list">
                            {settings.calendars.map(url => (
                              <div key={url} class="extension">
                                {/* Whoever has the address can read the calendar, so it is not shown in full. */}
                                <span>{hostOf(url) + " · …" + url.replace(/\/basic\.ics$/, "").slice(-4)}</span>
                                <button title="Remove" aria-label={"Remove the calendar at " + hostOf(url)} onClick={() => set({ calendars: settings.calendars.filter(u => u !== url) })}>
                                  <Icon d="M3 3l6 6M9 3l-6 6" />
                                </button>
                              </div>
                            ))}
                            {sites.lists.calendar?.trouble && <span class="setting-note">{sites.lists.calendar.trouble}</span>}
                            <input
                              class="setting-field"
                              type="password"
                              aria-label="Address of a calendar"
                              placeholder="Paste it, then Enter"
                              onKeyDown={e => {
                                const field = e.currentTarget as HTMLInputElement;
                                const url = field.value.trim().replace(/^webcal:/i, "https:");
                                if (e.key !== "Enter" || !url) return;
                                e.stopPropagation();
                                if (!/^https:\/\/\S+$/.test(url)) return say("The address of a calendar begins with https://");
                                field.value = "";
                                set({ calendars: [...new Set([...settings.calendars, url])] });
                              }}
                            />
                          </div>
                        </div>
                      )}
                      {aer.ownActions &&
                        (
                          [
                            ["Watched for you", (sites.lists.watching?.things ?? []).map(w => [w.url, [w.title, w.unread ?? w.now].filter(Boolean).join(" · ")]), (url: string) => aer.watchSeen(url, true), "Stop watching"],
                            ["Cards written by an agent", (sites.lists.cards?.sites ?? []).map(site => [site, site]), (site: string) => aer.dropCard(site), "Remove"],
                          ] as [string, [string, string][], (key: string) => void, string][]
                        ).map(
                          ([label, things, drop, word]) =>
                            things.length > 0 && (
                              <div key={label} class="setting" role="group" aria-label={label}>
                                <span class="setting-label">{label}</span>
                                <div class="setting-list">
                                  {things.map(([key, name]) => (
                                    <div key={key} class="extension">
                                      <span title={name}>{name}</span>
                                      <button title={word} aria-label={word + ": " + name} onClick={() => drop(key)}>
                                        <Icon d="M3 3l6 6M9 3l-6 6" />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            ),
                        )}
                      {settings.quietSites.length > 0 && (
                        <div class="setting" role="group" aria-label="Quiet sites">
                          <span class="setting-label">Sites kept quiet</span>
                          <div class="setting-list">
                            {settings.quietSites.map(host => (
                              <div key={host} class="extension">
                                <span>{host}</span>
                                <button title="Let it speak" aria-label={"Let " + host + " speak again"} onClick={() => set({ quietSites: settings.quietSites.filter(h => h !== host) })}>
                                  <Icon d="M3 3l6 6M9 3l-6 6" />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>,
                  ],
                  [
                    "Kept in Aer",
                    [],
                    <>
                      {savedLogins.length > 0 && (
                        <div class="setting" role="group" aria-label="Saved passwords">
                          <span class="setting-label">Saved passwords</span>
                          <div class="setting-list">
                          {savedLogins.map(login => (
                            <div key={login.id} class="extension">
                              <span title={login.host + (login.user ? " · " + login.user : "")}>
                                {login.host.replace(/^www\./, "")}
                                {login.user ? " · " + login.user : ""}
                              </span>
                              <button title="Forget" aria-label={"Forget the password for " + login.host} onClick={() => aer.removeLogin(login.id).then(setSavedLogins)}>
                                <Icon d="M3 3l6 6M9 3l-6 6" />
                              </button>
                            </div>
                          ))}
                          </div>
                        </div>
                      )}
                      <div class="setting" role="group" aria-label="Extensions">
                        <span class="setting-label">Extensions</span>
                        <div class="setting-list">
                        {installed.map(extension => (
                          <div key={extension.id} class="extension">
                            <span title={extension.name + " " + extension.version}>{extension.name}</span>
                            <button title="Remove" aria-label={"Remove " + extension.name} onClick={() => aer.removeExtension(extension.id).then(setInstalled)}>
                              <Icon d="M3 3l6 6M9 3l-6 6" />
                            </button>
                          </div>
                        ))}
                        <button
                          class="theme arc-import"
                          onClick={() => {
                            closeSettings();
                            addTab("https://chromewebstore.google.com/");
                          }}
                        >
                          Get more from the Chrome Web Store
                        </button>
                        </div>
                      </div>
                    </>,
                  ],
                  [
                    "Agents",
                    [],
                    agents.some(a => a.command === "claude") ? (
                      <div class="setting" role="group" aria-label="Agents">
                        <span class="setting-label">Agents can drive Aer's pages, terminals and attached programs</span>
                        <div class="setting-list">
                        <button
                          class="theme arc-import"
                          onClick={async () => {
                            closeSettings();
                            say(await aer.connectClaude());
                          }}
                        >
                          Connect Claude Code
                        </button>
                        </div>
                      </div>
                    ) : null,
                  ],
                  [
                    "Coming from Arc",
                    [],
                    arcHere ? (
                      <div class="setting" role="group" aria-label="Arc">
                        <span class="setting-label">Your spaces, folders and tabs there</span>
                        <div class="setting-list">
                          <button class="theme arc-import" onClick={importArc}>
                            Bring them over
                          </button>
                        </div>
                      </div>
                    ) : null,
                  ],
                ] as [string, [string, string, [string | number | boolean, string][]][], preact.ComponentChildren][]
              ).map(
                ([about, choices, more]) =>
                  (choices.length > 0 || more) && (
                    <section key={about} class="settings-group" aria-label={about}>
                      <h3 class="settings-about">{about}</h3>
                      <div class="settings-rows">
                        {choices.map(([label, key, options]) => (
                          <div key={key} class="setting" role="group" aria-label={label}>
                            <span class="setting-label">{label}</span>
                            <div class="themes">
                              {options.map(([value, name]) => {
                                const on = key === "theme" ? theme === value : (settings as Record<string, unknown>)[key] === value;
                                return (
                                  <button key={String(value)} class={"theme" + (on ? " current" : "")} aria-pressed={on} onClick={() => (key === "theme" ? setTheme(value as Theme) : key === "behind" && value === "own" ? void wantPicture() : set({ [key]: value } as Partial<Settings>))}>
                                    {name}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                        {more}
                      </div>
                    </section>
                  ),
              )}
            </div>
          </div>
        )}
      </main>

      {top}
      {agentOpen && <AgentPanel activeId={activeId} hand={agentHand} onClose={() => setAgentOpen(false)} />}
      {!sidebar && !peek && <button class="edge" title="Show sidebar" aria-label="Show sidebar" onMouseEnter={() => startPeek()} onClick={() => setSidebar(true)} />}
      <aside
        class="sidebar"
        ref={asideRef}
        onMouseMove={e => {
          clearInterval(unheard.current);
          restOn(e);
        }}
        onMouseLeave={e => {
          leaveRows();
          if (peek && !dragging.current) leaveSidebar(e.clientX, e.clientY);
        }}
        onWheel={strip ? scrollStrip : swipeSpaces}
      >
        {barSide && (
          <div class="side-bar">
            <div class="side-bar-row">
              {bare && sideRight && ON_MAC && !whole && (
                <div class="lights">
                  <button class="close" title="Close" aria-label="Close window" onClick={() => aer.windowControl("close")}>
                    <Icon d="M3.5 3.5l5 5M8.5 3.5l-5 5" />
                  </button>
                  <button class="minimise" title="Minimise" aria-label="Minimise window" onClick={() => aer.windowControl("minimise")}>
                    <Icon d="M3 6h6" />
                  </button>
                  <button class="fill" title="Full screen" aria-label="Full screen" onClick={() => aer.windowControl("fullscreen")}>
                    <Icon d="M6 3v6M3 6h6" />
                  </button>
                </div>
              )}
              {navEl}
              {(ON_MAC || bare) && captionEl}
            </div>
            {(!speaks && (wordEl ?? noteEl)) || addressEl}
          </div>
        )}
        {renaming ? (
          <input
            class="space-name"
            aria-label="Space name"
            defaultValue={space.name}
            ref={el => {
              if (el && document.activeElement !== el) {
                el.focus();
                el.select();
              }
            }}
            onBlur={e => {
              const name = e.currentTarget.value.trim();
              setSpaces(list => list.map(s => (s.id === space.id ? { ...s, name } : s)));
              setRenaming(false);
            }}
            onKeyDown={e => {
              if (e.key === "Escape") e.currentTarget.value = space.name;
              if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
            }}
          />
        ) : space.name && (
          <button class="space-name" onDblClick={() => setRenaming(true)} onContextMenu={() => spaceMenu(space)}>
            {space.icon && <Glyph name={space.icon} />}
            <span>{space.name}</span>
          </button>
        )}
        {(favs.length > 0 || drag) && (
          <div class={"favs" + (drag?.drop?.kind === "fav" ? " target" + (drag.drop.beforeId || stays ? "" : " at-end") : "")}>
            {favs.map(tab => (
              <button
                key={tab.id}
                data-id={tab.id}
                class={"fav" + (tab.id === activeId ? " current" : "") + (drag?.id === tab.id ? " lifted" : "") + (drag?.drop?.kind === "fav" && drag.drop.beforeId === tab.id && !stays ? " drop-before" : "")}
                title={labelOf(tab)}
                aria-label={labelOf(tab)}
                data-rest={tab.id}
                onPointerDown={e => grab(e, tab)}
                onClick={() => !dragging.current && activate(tab.id)}
                onContextMenu={() => tabMenu(tab)}
              >
                <FavouriteIcon key={tileMark(tab)} tab={tab} onError={() => patch(tab.id, tileMark(tab) === tab.mark ? { mark: undefined, markOf: undefined } : { favicon: "" })} />
                {brief(sites.tagOf(tab, sites.reportOf(tab))) && <span class="fav-tag">{brief(sites.tagOf(tab, sites.reportOf(tab)))}</span>}
                {stateOf(tab)}
              </button>
            ))}
            {favs.length === 0 && <span class="slot">Favourites</span>}
          </div>
        )}
        {favOpen && hasPanel(sites.reportOf(favOpen), sites.trailOf(favOpen)) && (
          <div data-rest={favOpen.id} class={"fav-panel tab" + (favHeard ? " open" : "")} style={{ "--from": favFrom.current + "px" }}>
            {panelOf(favOpen, sites.reportOf(favOpen), !!favHeard)}
          </div>
        )}

        <div class="tabs" role="tablist" aria-orientation="vertical">
          {(pins.length > 0 || drag) && (
            <div class={"pinned" + (drag?.drop?.kind === "pin" ? " target" : "")}>
              {spaceFolders.filter(f => !f.parent || !spaceFolders.some(p => p.id === f.parent)).map(function draw(folder: Folder): preact.JSX.Element {
                return (
                <div key={folder.id} class={"folder" + (folder.open ? " open" : "")}>
                  {renamingFolder === folder.id ? (
                    <input
                      class="folder-row"
                      aria-label="Folder name"
                      defaultValue={folder.name}
                      ref={el => {
                        if (el && document.activeElement !== el) {
                          el.focus();
                          el.select();
                        }
                      }}
                      onBlur={e => {
                        const name = (e.target as HTMLInputElement).value.trim() || folder.name;
                        setFolders(list => list.map(f => (f.id === folder.id ? { ...f, name } : f)));
                        setRenamingFolder(null);
                      }}
                      onKeyDown={e => (e.key === "Enter" || e.key === "Escape") && (e.target as HTMLInputElement).blur()}
                    />
                  ) : (
                    <button
                      class={"folder-row" + (drag?.drop?.folder === folder.id ? " target" : "")}
                      data-folder={folder.id}
                      aria-expanded={folder.open}
                      onClick={() => setFolders(list => list.map(f => (f.id === folder.id ? { ...f, open: !f.open } : f)))}
                      onDblClick={() => setRenamingFolder(folder.id)}
                      onContextMenu={() => folderMenu(folder)}
                    >
                      <Icon d={folder.open ? "M3 4.5 6 7.5l3-3" : "M4.5 3 7.5 6l-3 3"} />
                      <span>{folder.name}</span>
                    </button>
                  )}
                  {folder.open && (
                    <div class="folder-tabs">
                      {spaceFolders.filter(f => f.parent === folder.id).map(draw)}
                      {group(pins.filter(t => t.folder === folder.id), "pin")}
                    </div>
                  )}
                </div>
                );
              })}
              {group(loose, "pin", true)}
              {pins.length === 0 && <span class="slot">Pinned</span>}
            </div>
          )}
          {(pins.length > 0 || drag) && <div class="rule" role="separator" />}
          <div class="today">
            {pulls.length > 0 && (
              <div class={"folder pulls" + (settings.pullsOpen ? " open" : "")}>
                <button class="folder-row" aria-expanded={settings.pullsOpen} onClick={() => set({ pullsOpen: !settings.pullsOpen })} onContextMenu={pullsMenu}>
                  <Icon d={settings.pullsOpen ? "M3 4.5 6 7.5l3-3" : "M4.5 3 7.5 6l-3 3"} />
                  <span>Pull requests</span>
                </button>
                {pullsShown.length > 0 && <div class="folder-tabs">{pullsShown.map(pullRow)}</div>}
              </div>
            )}
            {/* Agents and terminals keep to a group of their own, above the pages. */}
            {today.some(isWork) && <div class="work-group">{group(today.filter(isWork), "tab")}</div>}
            {/* So are the tabs an agent opened: plainly its own, apart from the person's. */}
            {today.some(t => t.byAgent && !isWork(t) && !isPull(t)) && (
              <div class="work-group agent-tabs">
                <span class="group-name">Agent tabs</span>
                {group(today.filter(t => t.byAgent && !isWork(t) && !isPull(t)), "tab")}
              </div>
            )}
            {group(today.filter(t => !isWork(t) && !t.byAgent && !isPull(t)), "tab", true)}
          </div>
          {/* While a new tab's page is in front, this is its row. */}
          <button class={"new-tab" + (blank ? " current" : "")} aria-current={blank ? "page" : undefined} onClick={() => newTab()}>
            <Icon d="M6 2.5v7M2.5 6h7" />
            New tab
          </button>
        </div>

        {settings.cards && <Live tabs={tabs} front={showing ?? (activeId ? [activeId] : [])} strip={strip} rested={rested} sites={sites} quietSites={settings.quietSites} go={goTo} open={openOnce} close={closeTab} press={(id, act, value) => void pressAct(id, act, value)} nameOf={tab => nameOf(tab as Tab)} say={say} menu={items => heldMenu(items)} hush={hush} leftAt={id => begunWatcher.leftAt(id)} goOn={id => (begunWatcher.goOn(id), setBegunTurn(n => n + 1))} />}

        {downloads.length > 0 && (
          <div class="downloads" aria-label="Downloads">
            {downloads.slice(0, 3).map(item => (
              <button key={item.id} class={"download " + item.state} title={item.name} onClick={() => item.state === "done" && aer.downloadAct(item.id, item.file, "open")} onContextMenu={() => downloadMenu(item)}>
                <span class="download-name">{item.name}</span>
                <span class="download-state">{item.state === "failed" ? "Failed" : item.state === "going" ? (item.total ? Math.round((item.received / item.total) * 100) + "%" : "…") : ""}</span>
                {item.state === "going" && <span class="download-bar" style={{ width: (item.total ? (item.received / item.total) * 100 : 8) + "%" }} />}
              </button>
            ))}
          </div>
        )}

        <div class="spaces">
          {spaces.map(s => (
            <button key={s.id} class={"space-dot" + (s.id === spaceId ? " current" : "")} title={spaceLabel(s)} aria-label={s.name ? "Space: " + s.name : spaceLabel(s)} onClick={() => switchSpace(s.id)} onContextMenu={() => spaceMenu(s)}>
              {s.icon && ICONS[s.icon] ? <Glyph name={s.icon} /> : <span style={{ background: skyOf(s) }} />}
            </button>
          ))}
          <button class="space-add" aria-label="New space" onClick={addSpace}>
            <Icon d="M6 2.5v7M2.5 6h7" />
          </button>
          {update ? (
            <button class="build update" title={"Build " + update.stamp + " is ready. " + (update.restart ? "Restarting closes terminals and agents that are running." : "Tabs, terminals and agents stay as they are.")} onClick={() => aer.takeUpdate()}>
              {update.restart ? "Restart to update" : "Update"}
            </button>
          ) : (
            <span class="build" title={"The build of Aer that is running, made " + new Date(__AER_MADE__).toLocaleString([], { dateStyle: "long", timeStyle: "short" })}>
              {__AER_BUILD__}
            </span>
          )}
          <button class="space-add" title="Settings" aria-label="Settings" onClick={openSettings}>
            <Icon d="M2.5 4h3M8 4h1.5M2.5 8H4M6.5 8h3M5.5 2.8v2.4M4 6.8v2.4" />
          </button>
          <div class="sidebar-grip" role="separator" aria-label="Resize sidebar" onPointerDown={dragSidebar} />
        </div>
      </aside>

      <input
        ref={pictureRef}
        type="file"
        accept="image/*"
        hidden
        onChange={e => {
          const field = e.target as HTMLInputElement;
          if (field.files?.[0]) void takePicture(field.files[0]);
          field.value = "";
        }}
      />
      {drag && (
        <div class={"drag-ghost" + (drag.tile ? " tile" : "")} style={{ left: drag.x + "px", top: drag.y + "px", width: drag.width + "px", height: drag.height + "px" }}>
          {drag.tile ? <FavouriteIcon key={tileMark(drag.tab)} tab={drag.tab} first={drag.tint} onError={() => {}} /> : drag.tab.favicon && <img class="mark" src={drag.tab.favicon} alt="" draggable={false} />}
          {!drag.tile && <span>{drag.label}</span>}
        </div>
      )}

      {menu && (
        <div class="menu-layer" onMouseDown={e => e.target === e.currentTarget && closeMenu(null)}>
          <div class="menu" role="menu" tabIndex={-1} ref={placeMenu} onKeyDown={menuKey}>
            {menu.items.map((item, index) =>
              item.separator ? (
                <div key={index} class="menu-rule" role="separator" />
              ) : (
                <button key={index} role="menuitem" class={"menu-item" + (index === menu.pick ? " picked" : "")} onMouseEnter={() => setMenu({ ...menu, pick: index })} onClick={() => closeMenu(item.id ?? null)}>
                  {item.label}
                </button>
              ),
            )}
          </div>
        </div>
      )}

      {boost && (
        <div class="menu-layer" onMouseDown={e => e.target === e.currentTarget && closeBoost()}>
          <div class="picker boost" role="dialog" aria-label="Boost" ref={placePicker} tabIndex={-1} onKeyDown={e => e.key === "Escape" && closeBoost()}>
            <span class="setting-label">Boost · {boost.host.replace(/^www\./, "")}</span>
            <textarea spellcheck={false} aria-label="Custom CSS for this site" placeholder={"CSS for this site, applied as you type.\n\nbody { font-family: Georgia; }"} value={boost.css} onInput={e => editBoost((e.target as HTMLTextAreaElement).value)} />
            <div class="themes">
              <button class="theme" onClick={() => editBoost("")}>
                Clear
              </button>
              <button class="theme current" onClick={closeBoost}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {picking && (
        <div class="menu-layer" onMouseDown={e => e.target === e.currentTarget && closePicker()}>
          <div class="picker" role="dialog" aria-label="Appearance" tabIndex={-1} ref={placePicker} onKeyDown={e => e.key === "Escape" && closePicker()}>
            <div class="swatches" role="group" aria-label="Space colour">
              {TINTS.map((colour, index) => (
                <button key={colour} class={"swatch" + (picked && !picked.custom && picked.tint === index ? " current" : "")} title={TINT_NAMES[index]} aria-label={TINT_NAMES[index]} onClick={() => changeSpace({ tint: index, custom: undefined })}>
                  <span style={{ background: colour }} />
                </button>
              ))}
            </div>
            <div
              class="pad"
              role="group"
              aria-label="Custom colour"
              title="Any colour: across for hue, up for strength"
              onPointerDown={e => {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                padMove(e);
              }}
              onPointerMove={e => e.buttons & 1 && padMove(e)}
            >
              {picked?.custom && <span class="pad-mark" style={{ left: (picked.custom.h / 360) * 100 + "%", top: (1 - picked.custom.c / MAX_CHROMA) * 100 + "%", background: skyOf(picked) }} />}
            </div>
            <div class="menu-rule" role="separator" />
            <div class="picker-grid" role="group" aria-label="Space icon">
              <button class={"picker-item" + (picked?.icon ? "" : " current")} title="No icon" aria-label="No icon" onClick={() => changeSpace({ icon: undefined })}>
                <span class="picker-none" />
              </button>
              {Object.keys(ICONS).map(name => (
                <button key={name} class={"picker-item" + (picked?.icon === name ? " current" : "")} title={name.replace(/-/g, " ")} aria-label={name.replace(/-/g, " ")} onClick={() => changeSpace({ icon: name })}>
                  <Glyph name={name} size={17} />
                </button>
              ))}
            </div>
            <div class="menu-rule" role="separator" />
            <div class="themes" role="group" aria-label="Light or dark">
              {(["light", "dark", "black", "auto"] as const).map(option => (
                <button key={option} class={"theme" + (theme === option ? " current" : "")} aria-pressed={theme === option} onClick={() => setTheme(option)}>
                  {option === "light" ? "Light" : option === "dark" ? "Dark" : option === "black" ? "Black" : "Auto"}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {bar && (
        <div class="bar-layer" onMouseDown={e => e.target === e.currentTarget && closeBar()}>
          <div class="bar" role="dialog" aria-label="Command bar">
            <input
              ref={barRef}
              value={bar.text}
              spellcheck={false}
              aria-label="Search, address or tab"
              placeholder={bar.mode === "history" ? "Search your history" : bar.mode === "windows" ? "Choose a window to attach" : "Search, enter an address, or find a tab"}
              onInput={e => setBar({ ...bar, text: (e.target as HTMLInputElement).value, pick: 0 })}
              onKeyDown={barKey}
            />
            {rows.length > 0 && (
              <div class="bar-rows">
                {rows.map((item, index) => (
                  <button
                    key={index}
                    class={"bar-row" + (index === bar.pick ? " picked" : "")}
                    onMouseEnter={() => setBar({ ...bar, pick: index })}
                    onClick={() => {
                      closeBar();
                      item.run();
                    }}
                  >
                    <span class="bar-label">{item.label}</span>
                    <span class="bar-hint">{item.hint}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

render(<App />, document.getElementById("root")!);
