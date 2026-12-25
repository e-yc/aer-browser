// The page a new tab opens on, and what the window shows whenever no tab is in
// front: the time and the day at its head, a greeting in the middle with the
// field to say where to go, and the sites gone to most as a row of tiles
// below. The shell draws it in the page's place, so nothing is loaded for it.
//
// Behind it lies a picture out of focus: of a place that goes with the space's
// colour (backdrop.ts), or one of the person's own. On either the page is
// written in white, in the thin letters of the computer's own typeface.
import type * as preact from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { hostOf } from "./cards";
import { coloursOf, paintBackdrop, toneOf, written, type Place } from "./backdrop";

/** A site the person goes to often: where it is, and its mark as data, if the engine has one. */
export type Top = { url: string; title: string; icon?: string };

/** A site by its name alone: without the ending that says what kind of place it is. */
export function siteName(url: string) {
  const parts = hostOf(url).replace(/^m\./, "").split(".");
  if (parts.length > 1) parts.pop();
  // "bbc.co.uk" has two such endings.
  if (parts.length > 1 && /^(com?|org|net|gov|edu|ac)$/.test(parts[parts.length - 1])) parts.pop();
  return parts.join(".");
}

/** The sites gone to most, from the pages gone to of late: one for each site, at its front door, the one seen most often first. */
export function sitesOf(pages: { url: string }[]): Top[] {
  const sites = new Map<string, Top & { seen: number }>();
  for (const page of pages) {
    const host = hostOf(page.url);
    if (!host || !/^https?:/.test(page.url)) continue;
    const site = sites.get(host) ?? { url: new URL(page.url).origin + "/", title: host, seen: 0 };
    site.seen++;
    sites.set(host, site);
  }
  return [...sites.values()].sort((a, b) => b.seen - a.seen).map(({ url, title }) => ({ url, title }));
}

/** The time as the person's own country writes it, without the half of the day: the greeting says which it is. */
function timeOf(now: Date) {
  const parts = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).formatToParts(now);
  const at = parts.findIndex(part => part.type === "hour");
  return (parts[at]?.value ?? "") + (parts[at + 1]?.value.trim() || ":") + (parts.find(part => part.type === "minute")?.value ?? "");
}
const dayOf = (now: Date) => new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" }).format(now);
const greetingOf = (hour: number) => (hour >= 5 && hour < 12 ? "Good morning" : hour >= 12 && hour < 18 ? "Good afternoon" : "Good evening");

/** The time now, told again as each minute begins, and when the window is looked at again after a while. */
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer = 0;
    const tell = () => {
      clearTimeout(timer);
      setNow(new Date());
      timer = window.setTimeout(tell, 60000 - (Date.now() % 60000) + 25);
    };
    tell();
    addEventListener("focus", tell);
    document.addEventListener("visibilitychange", tell);
    return () => {
      clearTimeout(timer);
      removeEventListener("focus", tell);
      document.removeEventListener("visibilitychange", tell);
    };
  }, []);
  return now;
}

/** Whom the page greets. The name is theirs to change where it stands, or to take away. */
function Greeting({ hour, name, onName }: { hour: number; name: string; onName: (name: string) => void }) {
  // What is being written, while it is.
  const [draft, setDraft] = useState<string | null>(null);
  const dropped = useRef(false);
  const words = greetingOf(hour);
  if (!name && draft === null)
    return (
      <button class="newtab-greeting" title="Add your name" onClick={() => setDraft("")}>
        {words}
      </button>
    );
  return (
    <p class="newtab-greeting">
      {words},{" "}
      <input
        class="newtab-name"
        aria-label="Your name"
        title="Your name, as the page greets you"
        value={draft ?? name}
        placeholder="your name"
        spellcheck={false}
        maxLength={40}
        ref={el => {
          if (el && draft === "" && !name && document.activeElement !== el) el.focus();
        }}
        onFocus={() => setDraft(now => now ?? name)}
        onInput={e => setDraft((e.target as HTMLInputElement).value)}
        onBlur={() => {
          if (draft !== null && !dropped.current) onName(draft.trim());
          dropped.current = false;
          setDraft(null);
        }}
        onKeyDown={e => {
          // The page's own keys are not meant while a name is written.
          e.stopPropagation();
          if (e.key === "Escape") dropped.current = true;
          if (e.key === "Enter" || e.key === "Escape") (e.target as HTMLInputElement).blur();
        }}
      />
    </p>
  );
}

type Props = {
  /** The colour of the space, as CSS writes it. */
  sky: string;
  dark: boolean;
  black: boolean;
  /** Whom to greet: nobody, if empty. */
  name: string;
  onName: (name: string) => void;
  sites: Top[];
  /** Goes to a site, or opens it behind the page if asked to. */
  onOpen: (site: Top, behind: boolean) => void;
  onSiteMenu: (site: Top) => void;
  /** What can be changed about the page: asked for by a right click on it, or by its cog, which says where it stands. */
  onMenu: (at?: { x: number; y: number }) => void;
  /** Leaves the page for where the person was before. */
  onBack: () => void;
  /** A picture of the person's own to lie behind it all: whether it is a pale one, and whether it is shown as it is or out of focus. */
  picture: { url: string; dark: boolean; sharp: boolean } | null;
  /** A picture was dropped on the page. */
  onPicture: (file: File) => void;
  /** Where to go next: the field, with what it offers. */
  children: preact.ComponentChildren;
};

export function NewTab({ sky, dark, black, name, onName, sites, onOpen, onSiteMenu, onMenu, onBack, picture, onPicture, children }: Props) {
  const now = useNow();
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  // Marks that would not load, and whether the place could be painted at all.
  const [broken, setBroken] = useState<string[]>([]);
  const [flat, setFlat] = useState(false);
  const [over, setOver] = useState(false);

  const place: Place = { tint: toneOf(sky), dark, black, day: Math.floor((now.getTime() - now.getTimezoneOffset() * 60000) / 86400000) };

  // The place is painted as large as the page is, and again when the page, the day or the colour changes.
  const paint = useRef(() => {});
  paint.current = () => {
    const page = root.current, sheet = canvas.current;
    if (!page || !sheet || picture) return;
    const box = page.getBoundingClientRect();
    if (!box.width || !box.height) return;
    // Out of focus, it needs no more than a point for each point of the page.
    const wide = Math.round(box.width), tall = Math.round(box.height);
    if (sheet.width !== wide || sheet.height !== tall) Object.assign(sheet, { width: wide, height: tall });
    setFlat(!paintBackdrop(sheet, place));
  };
  useLayoutEffect(() => paint.current(), [sky, dark, black, place.day, !picture]);
  useEffect(() => {
    const watcher = new ResizeObserver(() => paint.current());
    watcher.observe(root.current!);
    // A graphics chip that was reset has lost the picture.
    const again = () => paint.current();
    canvas.current?.addEventListener("webglcontextrestored", again);
    const lost = (event: Event) => event.preventDefault();
    canvas.current?.addEventListener("webglcontextlost", lost);
    return () => {
      watcher.disconnect();
      canvas.current?.removeEventListener("webglcontextrestored", again);
      canvas.current?.removeEventListener("webglcontextlost", lost);
    };
  }, [!picture]);

  const tones = coloursOf(place);
  return (
    <div
      ref={root}
      class={"newtab" + (picture ? " pictured" + (picture.dark ? "" : " pale") + (picture.sharp ? " sharp" : "") : "") + (over ? " over" : "")}
      style={!picture && flat ? { background: `linear-gradient(160deg, ${written(tones.body)}, ${written(tones.deep)} 55%, ${written(tones.other)})` } : undefined}
      onKeyDown={e => e.key === "Escape" && !e.defaultPrevented && onBack()}
      // A press on the page itself takes the keyboard from nothing: what is typed next still goes into the field.
      onMouseDown={e => (e.target as Element).closest("input, button") || e.preventDefault()}
      onContextMenu={e => (e.target as Element).closest("input, .newtab-site") || onMenu()}
      onDragOver={e => {
        if (![...(e.dataTransfer?.items ?? [])].some(item => item.kind === "file" && item.type.startsWith("image/"))) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={e => {
        const file = [...(e.dataTransfer?.files ?? [])].find(f => f.type.startsWith("image/"));
        setOver(false);
        if (!file) return;
        e.preventDefault();
        onPicture(file);
      }}
    >
      {picture ? <img class="newtab-picture" src={picture.url} alt="" draggable={false} /> : <canvas ref={canvas} class="newtab-backdrop" aria-hidden="true" />}
      <div class="newtab-words">
        <header class="newtab-head">
          <div class="newtab-time" role="timer">
            {timeOf(now)}
          </div>
          <time class="newtab-day" dateTime={now.toISOString().slice(0, 10)}>
            {dayOf(now)}
          </time>
        </header>
        <div class="newtab-middle">
          <Greeting hour={now.getHours()} name={name} onName={onName} />
          {children}
        </div>
        <nav class="newtab-sites" aria-label="The sites you go to most">
          {sites.map(site => {
            const host = hostOf(site.url);
            const mark = site.icon && !broken.includes(site.icon) ? site.icon : "";
            return (
              <button key={site.url} class="newtab-site" title={host} aria-label={host} onClick={e => onOpen(site, e.metaKey || e.ctrlKey)} onAuxClick={e => e.button === 1 && onOpen(site, true)} onContextMenu={() => onSiteMenu(site)}>
                <span class="newtab-tile">{mark ? <img src={mark} alt="" draggable={false} onError={() => setBroken(list => [...list, mark])} /> : <span class="newtab-letter">{siteName(site.url).slice(0, 1).toUpperCase()}</span>}</span>
                <span class="newtab-site-name">{siteName(site.url)}</span>
              </button>
            );
          })}
          {sites.length === 0 && <p class="newtab-none">The sites you go to most will gather here.</p>}
        </nav>
      </div>
      <button
        class="newtab-cog"
        title="Change this page"
        aria-label="Change this page"
        onClick={e => {
          const at = (e.currentTarget as HTMLElement).getBoundingClientRect();
          onMenu({ x: at.left, y: at.top });
        }}
      >
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">
          <path d="M10.08 4.75L10.50 2.52L13.50 2.52L13.92 4.75L15.77 5.51L17.64 4.23L19.77 6.36L18.49 8.23L19.25 10.08L21.48 10.50L21.48 13.50L19.25 13.92L18.49 15.77L19.77 17.64L17.64 19.77L15.77 18.49L13.92 19.25L13.50 21.48L10.50 21.48L10.08 19.25L8.23 18.49L6.36 19.77L4.23 17.64L5.51 15.77L4.75 13.92L2.52 13.50L2.52 10.50L4.75 10.08L5.51 8.23L4.23 6.36L6.36 4.23L8.23 5.51Z" />
          <circle cx="12" cy="12" r="3.1" />
        </svg>
      </button>
    </div>
  );
}

// ---- a picture of the person's own

// The shell keeps it for itself, in the browser's own store for pages: it is too large for the file the tabs are kept in.
const store = () =>
  new Promise<IDBDatabase>((done, fail) => {
    const asked = indexedDB.open("aer", 1);
    asked.onupgradeneeded = () => asked.result.createObjectStore("kept");
    asked.onsuccess = () => done(asked.result);
    asked.onerror = () => fail(asked.error);
  });
const inStore = async <T,>(write: boolean, act: (kept: IDBObjectStore) => IDBRequest<T>) => {
  const all = await store();
  return new Promise<T>((done, fail) => {
    const asked = act(all.transaction("kept", write ? "readwrite" : "readonly").objectStore("kept"));
    asked.onsuccess = () => done(asked.result);
    asked.onerror = () => fail(asked.error);
  }).finally(() => all.close());
};

/** A picture as an address that holds the whole of it: the shell's page may show no other kind that is not its own file. */
const asData = (picture: Blob) =>
  new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(picture);
  });

/** Whether a picture is dark where the words stand: in the middle of it. */
function darkOf(picture: ImageBitmap) {
  const sheet = document.createElement("canvas");
  Object.assign(sheet, { width: 24, height: 16 });
  const pen = sheet.getContext("2d", { willReadFrequently: true })!;
  pen.drawImage(picture, 0, 0, 24, 16);
  const { data } = pen.getImageData(4, 2, 16, 10);
  let light = 0;
  for (let at = 0; at < data.length; at += 4) light += 0.2126 * data[at] + 0.7152 * data[at + 1] + 0.0722 * data[at + 2];
  return light / (data.length / 4) < 150;
}

/** Keeps a picture to lie behind the page: no larger than a large screen shows, so it is quick to bring back. */
export async function keepPicture(file: Blob): Promise<{ url: string; dark: boolean }> {
  const read = await createImageBitmap(file);
  const scale = Math.min(1, 3200 / read.width, 2000 / read.height);
  const sheet = new OffscreenCanvas(Math.round(read.width * scale), Math.round(read.height * scale));
  sheet.getContext("2d")!.drawImage(read, 0, 0, sheet.width, sheet.height);
  const small = await sheet.convertToBlob({ type: "image/jpeg", quality: 0.88 });
  const dark = darkOf(read);
  read.close();
  await inStore(true, kept => kept.put({ picture: small, dark }, "picture"));
  return { url: await asData(small), dark };
}

/** The picture that was kept, if there is one. */
export async function keptPicture(): Promise<{ url: string; dark: boolean } | null> {
  const found = await inStore<{ picture: Blob; dark: boolean } | undefined>(false, kept => kept.get("picture")).catch(() => undefined);
  return found ? { url: await asData(found.picture), dark: found.dark } : null;
}
