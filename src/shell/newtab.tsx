// The page a new tab opens on, and what the window shows whenever no tab is in
// front: the time and the day at its head, a greeting in the middle with the
// field to say where to go, and the sites gone to most as a row of tiles
// below. The shell draws it in the page's place, so nothing is loaded for it.
//
// Behind it lies a picture out of focus: the photograph of the day, which the
// host program fetches (photo.ts); or a painted place that goes with the
// space's colour (backdrop.ts), which is also what there is until a photograph
// has come; or a picture of the person's own. On each the page is written in
// white, in the thin letters of the computer's own typeface.
//
// Under the field stands what the person began to watch or listen to and left
// before its end (begun.ts), a few of them: one press goes on with it.
import type * as preact from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { leftOf, type Begun } from "./begun";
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

/** How many of the things left unfinished the page offers at once. */
export const OFFERED = 3;

/** What was left unfinished: a picture of each with a line for how far it got, what it is, and how much of it is left. */
function Unfinished({ list, onGoOn, onMenu }: { list: Begun[]; onGoOn: (one: Begun, behind: boolean) => void; onMenu: (one: Begun) => void }) {
  return (
    <nav class="newtab-begun" aria-label="Pick up where you left off">
      {list.map(one => (
        <button
          key={one.url}
          class={"newtab-going" + (one.video ? " wide" : "")}
          title={"Go on with " + one.title + ([one.by, one.site].filter(Boolean).length ? " (" + [one.by, one.site].filter(Boolean).join(", ") + ")" : "")}
          onClick={e => onGoOn(one, e.metaKey || e.ctrlKey)}
          onAuxClick={e => e.button === 1 && onGoOn(one, true)}
          onContextMenu={() => onMenu(one)}
        >
          <span class="newtab-still">
            {one.picture && <img src={one.picture} alt="" draggable={false} />}
            <svg class="newtab-play" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">
              <path d="M8.5 5.6v12.8a.7.7 0 0 0 1.07.6l10.1-6.4a.7.7 0 0 0 0-1.2L9.57 5a.7.7 0 0 0-1.07.6Z" fill="currentColor" />
            </svg>
            <span class="newtab-far" role="progressbar" aria-label="How far you got" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((100 * one.at) / one.length)} style={{ "--far": Math.max(0.03, Math.min(1, one.at / one.length)) }} />
          </span>
          <span class="newtab-going-words">
            <span class="newtab-going-name">{one.title}</span>
            <span class="newtab-going-left">{leftOf(one)}</span>
          </span>
        </button>
      ))}
    </nav>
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
  /** A picture to lie behind it all, the day's photograph or one of the person's own: what to know it by, whether it is a dark one, and whether it is shown as it is or out of focus. */
  picture: { key: string; url: string; dark: boolean; sharp: boolean } | null;
  /** A picture is still being looked for: until it is known whether there is one, no place is painted that it would only take the place of. */
  waiting: boolean;
  /** Whose photograph it is, and the way to where it stands. */
  credit: { by: string; onShow: () => void } | null;
  /** A picture was dropped on the page. */
  onPicture: (file: File) => void;
  /** What was left unfinished, the last played first: goes on with one, behind the page if asked to; and what can be done about one. */
  begun: Begun[];
  onGoOn: (one: Begun, behind: boolean) => void;
  onBegunMenu: (one: Begun) => void;
  /** Where to go next: the field, with what it offers. */
  children: preact.ComponentChildren;
};

// A picture is made ready to be shown once, and stays so from one new tab to the next. It is as large
// as a screen: read anew each time, there would be nothing there for that moment.
type Made = { image: HTMLImageElement; ready: Promise<boolean>; is: boolean };
const made = new Map<string, Made>();
function madeOf(key: string, url: string): Made {
  const held = made.get(key);
  if (held) return held;
  const image = new Image();
  Object.assign(image, { alt: "", draggable: false, className: "newtab-picture", src: url });
  const one: Made = { image, is: false, ready: image.decode().then(() => (one.is = true), () => false) };
  made.set(key, one);
  // This one and the one before it, and no more.
  for (const old of [...made.keys()].slice(0, -2)) made.delete(old);
  return one;
}

export function NewTab({ sky, dark, black, name, onName, sites, onOpen, onSiteMenu, onMenu, onBack, picture, waiting, credit, onPicture, begun, onGoOn, onBegunMenu, children }: Props) {
  const now = useNow();
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layers = useRef<HTMLDivElement>(null);
  // Marks that would not load, and whether the place could be painted at all.
  const [broken, setBroken] = useState<string[]>([]);
  const [flat, setFlat] = useState(false);
  const [over, setOver] = useState(false);

  const place: Place = { tint: toneOf(sky), dark, black, day: Math.floor((now.getTime() - now.getTimezoneOffset() * 60000) / 86400000) };

  // The place is painted as large as the page is, and again when the page, the day or the colour changes.
  const paint = useRef(() => {});
  paint.current = () => {
    const page = root.current, sheet = canvas.current;
    if (!page || !sheet || picture || waiting) return;
    const box = page.getBoundingClientRect();
    if (!box.width || !box.height) return;
    // Out of focus, it needs no more than a point for each point of the page.
    const wide = Math.round(box.width), tall = Math.round(box.height);
    if (sheet.width !== wide || sheet.height !== tall) Object.assign(sheet, { width: wide, height: tall });
    setFlat(!paintBackdrop(sheet, place));
  };
  useLayoutEffect(() => paint.current(), [sky, dark, black, place.day, !picture, waiting]);

  // The picture lies over the place. One that is ready as the page comes up is there at once. One that
  // comes later, or has to be read first, comes in over what was there: the place, or the picture before it.
  const late = useRef(false);
  useLayoutEffect(() => {
    const box = layers.current, came = late.current;
    late.current = true;
    if (!box) return;
    if (!picture) return void box.replaceChildren();
    const { image, ready, is } = madeOf(picture.key, picture.url);
    if (box.lastElementChild === image) return;
    let wanted = true;
    const put = (slowly: boolean) => {
      if (!wanted) return;
      const under = [...box.children].filter(old => old !== image);
      image.classList.toggle("coming", slowly);
      box.append(image);
      // What lay there goes once this one is all there.
      if (slowly) setTimeout(() => under.forEach(old => old.remove()), 700);
      else under.forEach(old => old.remove());
    };
    if (is) put(came);
    else void ready.then(read => read && put(true));
    return () => void (wanted = false);
  }, [picture?.key]);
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
  }, []);

  const tones = coloursOf(place);
  return (
    <div
      ref={root}
      class={"newtab" + (dark ? " night" : "") + (picture ? " pictured" + (picture.dark ? "" : " pale") + (picture.sharp ? " sharp" : "") : "") + (over ? " over" : "")}
      style={!picture && flat ? { background: `linear-gradient(160deg, ${written(tones.body)}, ${written(tones.deep)} 55%, ${written(tones.other)})` } : undefined}
      onKeyDown={e => e.key === "Escape" && !e.defaultPrevented && onBack()}
      // A press on the page itself takes the keyboard from nothing: what is typed next still goes into the field.
      onMouseDown={e => (e.target as Element).closest("input, button") || e.preventDefault()}
      onContextMenu={e => (e.target as Element).closest("input, .newtab-site, .newtab-going") || onMenu()}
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
      <canvas ref={canvas} class="newtab-backdrop" aria-hidden="true" />
      <div ref={layers} class="newtab-pictures" aria-hidden="true" />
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
          {begun.length > 0 && <Unfinished list={begun.slice(0, OFFERED)} onGoOn={onGoOn} onMenu={onBegunMenu} />}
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
      {credit && (
        <button class="newtab-credit" title="See this photograph on Unsplash" onClick={credit.onShow}>
          Photograph by {credit.by}
        </button>
      )}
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

// ---- the picture behind it: the photograph of the day, or one of the person's own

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

/** A picture of what plays, made small enough to keep with what was left unfinished: as wide as a film for a video, and square for a record. */
export async function smallPicture(artwork: string, video: boolean): Promise<string | undefined> {
  const image = new Image();
  image.src = artwork;
  await image.decode();
  const [wide, tall] = video ? [192, 108] : [108, 108];
  const sheet = document.createElement("canvas");
  Object.assign(sheet, { width: wide, height: tall });
  // As much of it as fills the shape, from its middle.
  const scale = Math.max(wide / image.naturalWidth, tall / image.naturalHeight);
  const [w, h] = [wide / scale, tall / scale];
  sheet.getContext("2d")!.drawImage(image, (image.naturalWidth - w) / 2, (image.naturalHeight - h) / 2, w, h, 0, 0, wide, tall);
  return sheet.toDataURL("image/jpeg", 0.82);
}

/** Whether a picture is dark where the words stand: in the middle of it. */
function darkOf(picture: CanvasImageSource) {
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

/** A photograph of the day as it is shown: with whose it is, where it stands, and whether it is a dark one. */
export type Shown = { id: string; by: string; page: string; url: string; dark: boolean };

/** Keeps the photograph that came, to have it there at once the next time, with or without a way out to the network. */
export async function keepPhoto(photo: { id: string; by: string; page: string; image: string }): Promise<Shown | null> {
  const { image, ready } = madeOf("photo:" + photo.id, photo.image);
  if (!(await ready)) return null;
  const shown: Shown = { id: photo.id, by: photo.by, page: photo.page, url: photo.image, dark: darkOf(image) };
  await inStore(true, kept => kept.put(shown, "photo")).catch(() => {});
  return shown;
}

/** The photograph of last time, if there was one. */
export const keptPhoto = () => inStore<Shown | undefined>(false, kept => kept.get("photo")).then(
  found => found ?? null,
  () => null,
);
