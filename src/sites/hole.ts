// The hole a video leaves in its page when it is lifted out of it, and the
// corner it is lifted by.
//
// A page is a sheet that lies on Aer. Where something has been taken out of it
// the ground beneath shows, and the edge of the sheet throws a shadow in. The
// place for that is inside the video element, where Chromium would write
// "Playing in picture-in-picture" on black. No script can look in there, not
// the page's and not this one: the host gets hold of it and hands it over, and
// the page is none the wiser.
export type Paper = {
  /** The colour the page lies on, and whether it is a dark one. */
  ground: string;
  dark: boolean;
  /** Whether a video offers its corner to be lifted by. */
  corner: boolean;
};
type Wanted = HTMLVideoElement | HTMLIFrameElement;
declare global {
  var aerHole:
    | {
        /** The next thing the host is to see to, as soon as there is one: a video whose inside is wanted, or a frame to listen to as well. */
        wanted: () => Promise<Wanted>;
        /** The inside of a video, as the host found it. */
        take: (inside: ShadowRoot) => void;
        /** The video that is out of this frame's page, if one is. */
        out: () => HTMLVideoElement | null;
        /** The person goes to another tab, and what plays here goes along; or they are back. */
        leave: () => void;
        home: () => Promise<void>;
        paper: (now: Paper) => void;
      }
    | undefined;
}

// The colours are the shell's own, by day and by night.
const drawn = ({ ground, dark }: Paper) => `
.aer-place { background: none !important; opacity: 1 !important; transition: none !important }
.aer-place.aer-mended { opacity: 0 !important; transition: opacity .14s ease-out !important }
.aer-place > :not(.aer-hole) { display: none !important }
.aer-hole {
  all: initial; position: absolute; box-sizing: border-box; overflow: hidden;
  display: grid; place-content: center; justify-items: center; gap: 10px;
  font: 400 13px/1.3 system-ui, sans-serif; user-select: none; cursor: default;
  color: ${dark ? "#a4a7ab" : "#4a5257"}; background: ${ground};
  /* A hair more than its shape, or the black that players lie on would show along a round corner and an uneven side. */
  box-shadow: 0 0 0 1px ${ground};
}
.aer-hole::after {
  content: ""; position: absolute; inset: 0; border-radius: inherit; pointer-events: none;
  box-shadow: ${
    dark
      ? "inset 1px 1px 0 rgba(0,0,0,.3), inset 2px 4px 9px rgba(0,0,0,.34), inset 8px 14px 30px -4px rgba(0,0,0,.4), inset -1px -1px 0 rgba(255,255,255,.07)"
      : "inset 1px 1px 0 rgba(22,25,27,.07), inset 2px 4px 8px rgba(22,25,27,.1), inset 8px 14px 28px -4px rgba(22,25,27,.14), inset -1px -1px 0 rgba(22,25,27,.03)"
  };
}
.aer-hole button {
  all: unset; box-sizing: border-box; height: 28px; padding: 0 13px; border-radius: 9px; font-weight: 500; line-height: 26px; white-space: nowrap;
  color: ${dark ? "#e9eaec" : "#16191b"}; border: 1px solid ${dark ? "rgba(233,234,236,.16)" : "rgba(22,25,27,.2)"};
}
.aer-hole > :is(span, button) { transform: translateY(var(--place, 0px)); transition: transform .18s ease-out }
.aer-hole button:is(.aer-on, :hover) { border-color: ${dark ? "rgba(233,234,236,.58)" : "#16191b"} }
.aer-hole button:focus-visible { outline: 2px solid ${dark ? "#e9eaec" : "#16191b"}; outline-offset: 2px }
.aer-hole.aer-small span, .aer-hole.aer-tiny > * { display: none }
.aer-bare { display: flex !important; pointer-events: none !important; background: none !important }
.aer-bare > :not(.aer-corner) { display: none !important }
.aer-corner {
  all: initial; position: absolute; width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center;
  color: #16191b; background: rgba(255,255,255,.86); box-shadow: 0 0 0 1px rgba(22,25,27,.12); opacity: 0; transition: opacity .15s ease; pointer-events: none;
}
.aer-corner.aer-shown { opacity: 1 }
.aer-corner.aer-on { background: #fff }
@media (prefers-reduced-motion: reduce) { .aer-place.aer-mended, .aer-corner, .aer-hole > :is(span, button) { transition: none !important } }
`;
const OUT = "M20.5 10.5V6.5A1.5 1.5 0 0 0 19 5H5a1.5 1.5 0 0 0-1.5 1.5v9A1.5 1.5 0 0 0 5 17h5M13 12.5h7.5v6H13z";
const CORNER = 30;
const EDGE = 10;
// Where the hole's words go, down from the middle by so much of its height.
const PLACES = [0, 0.22, -0.22, 0.34, -0.34];
const PRESSED = 'button, a[href], input, select, [role="button"], [role="link"], [role="slider"], [role="menuitem"]';

// In a page that the computer's own engine draws (a protected tab) this program runs too, for the cards. A video
// there is sent out by the system's own means, and no host could see to a hole: that engine tells of itself by
// the way it gives this program to speak.
const elsewhere = typeof (globalThis as { webkit?: { messageHandlers?: { aer?: unknown } } }).webkit?.messageHandlers?.aer === "object";

if (!globalThis.aerHole && !elsewhere) {
  let paper: Paper = { ground: "#eceeed", dark: false, corner: true };
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(drawn(paper));
  // While it is out the picture is not drawn in the page as well: from under the
  // hole it would show in a hair along a round corner.
  const away = new CSSStyleSheet();
  away.replaceSync(":host { object-position: -99999px 0 !important }");

  // ---- what the host is asked for, one thing at a time

  const insides = new WeakMap<HTMLVideoElement, ShadowRoot>();
  const asked = new WeakMap<Wanted, number>();
  const due = new Set<Wanted>();
  let waiting: ((wanted: Wanted) => void)[] = [];
  function want(wanted: Wanted) {
    // Asked again after a while, as whoever was to answer may have gone.
    if (performance.now() - (asked.get(wanted) ?? -Infinity) < 1500) return;
    asked.set(wanted, performance.now());
    if (!waiting.length) return void due.add(wanted);
    const told = waiting;
    waiting = [];
    for (const tell of told) tell(wanted);
  }

  // ---- how a video lies in its page

  type Box = { x: number; y: number; w: number; h: number };
  const px = (value: string) => parseFloat(value) || 0;
  const area = (el: Element) => (r => r.width * r.height)(el.getBoundingClientRect());
  const holds = ({ x, y, w, h }: Box, at: { x: number; y: number }) => at.x >= x && at.x < x + w && at.y >= y && at.y < y + h;
  const rectOf = (el: Element): Box => (({ x, y, width: w, height: h }) => ({ x, y, w, h }))(el.getBoundingClientRect());
  /** What an element is in, as the page is drawn: through slots, and out of components. */
  const around = (el: Element): Element | null => el.assignedSlot ?? el.parentElement ?? ((el.getRootNode() as ShadowRoot).host || null);

  /** Where in a video element its picture is, from where the element's own padding ends. */
  function pictureOf(video: HTMLVideoElement): Box {
    away.disabled = true;
    const { paddingLeft, paddingRight, paddingTop, paddingBottom, objectFit, objectPosition } = getComputedStyle(video);
    away.disabled = false;
    const room = [video.clientWidth - px(paddingLeft) - px(paddingRight), video.clientHeight - px(paddingTop) - px(paddingBottom)];
    const own = [video.videoWidth, video.videoHeight];
    if (!own[0] || !own[1] || objectFit === "fill") return { x: 0, y: 0, w: room[0], h: room[1] };
    const [least, most] = [Math.min(room[0] / own[0], room[1] / own[1]), Math.max(room[0] / own[0], room[1] / own[1])];
    const scale = objectFit === "cover" ? most : objectFit === "none" ? 1 : objectFit === "scale-down" ? Math.min(1, least) : least;
    const [across, down] = [0, 1].map(i => {
      const size = own[i] * scale;
      const at = objectPosition.split(" ")[i] ?? "50%";
      const start = at.endsWith("%") ? (parseFloat(at) / 100) * (room[i] - size) : px(at);
      // Whole pixels, and a little over rather than under, or a hair of the page would show.
      const from = Math.max(0, Math.floor(start + 0.01));
      return [from, Math.min(room[i], Math.ceil(start + size - 0.01)) - from];
    });
    return { x: across[0], y: down[0], w: across[1], h: down[1] };
  }
  /** Where that is in the window, and how much larger things are there than in the element. */
  function boxOf(video: HTMLVideoElement): Box & { k: number } {
    const [r, style, { x, y, w, h }] = [video.getBoundingClientRect(), getComputedStyle(video), pictureOf(video)];
    const k = r.width / video.offsetWidth || 1;
    return { x: r.x + k * (video.clientLeft + px(style.paddingLeft) + x), y: r.y + k * (video.clientTop + px(style.paddingTop) + y), w: k * w, h: k * h, k };
  }
  // Many players are round at the corners. What cuts them so is often not the
  // video but something around it, and on a card that may be the upper two alone.
  const cornersOf = ({ x, y, w, h }: Box) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  function roundness(video: HTMLVideoElement): string {
    const own = cornersOf(boxOf(video));
    const round = ["", "", "", ""];
    for (let el: Element | null = video; el; el = around(el)) {
      const style = getComputedStyle(el);
      if (el !== video && style.overflowX === "visible") continue;
      const theirs = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius];
      cornersOf(rectOf(el)).forEach(([x, y], i) => Math.hypot(x - own[i][0], y - own[i][1]) < 2 && px(theirs[i]) && (round[i] ||= theirs[i].split(" ")[0]));
    }
    return round.map(corner => corner || "0").join(" ");
  }
  /** What the picture lies on and covers wholly, which is black more often than not. */
  function under(video: HTMLVideoElement): Element[] {
    const own = cornersOf(boxOf(video));
    const found: Element[] = [];
    for (let el: Element | null = video; el && el !== document.body; el = around(el))
      if (cornersOf(rectOf(el)).every(([x, y], i) => Math.hypot(x - own[i][0], y - own[i][1]) < 2)) found.push(el);
    return found;
  }
  /** Shown the other way round, as people see themselves in a call. */
  function mirrored(video: HTMLVideoElement): boolean {
    let turned = false;
    for (let el: Element | null = video; el; el = around(el)) if (new DOMMatrixReadOnly(getComputedStyle(el).transform).a < 0) turned = !turned;
    return turned;
  }

  /** Whether nothing of what is under it can be seen. */
  function solid(el: Element): boolean {
    const { backgroundColor, backgroundImage } = getComputedStyle(el);
    const through = /^rgba|\//.test(backgroundColor) ? parseFloat(backgroundColor.split(/[,/]/).at(-1)!) || 0 : 1;
    return through > 0.5 || backgroundImage.includes("url(") || /^(img|svg|canvas|video|iframe)$/i.test(el.tagName);
  }
  /**
   * Whether a press there would be meant for the video: nothing lies over it
   * but what the site has put there for it, as its own controls. A heading that
   * it has scrolled under is not that, and nor is a dialog. With `clear`, none
   * of the site's own things may be in the way there either.
   */
  function reaches(video: HTMLVideoElement, x: number, y: number, clear = false): boolean {
    const [own, height] = [area(video), video.getBoundingClientRect().height];
    const line = new Set<Element>();
    for (let el: Element | null = video; el; el = around(el)) line.add(el);
    // Inside a component there is an order of its own.
    for (const root of new Set([...line].map(el => el.getRootNode() as Document | ShadowRoot))) {
      const found = root.elementsFromPoint(x, y);
      const depth = found.findIndex(el => line.has(el));
      if (depth < 0) return false;
      for (const el of found.slice(0, depth)) {
        if (el.getRootNode() !== root) continue;
        let both: Element | null = el;
        let button = false;
        let shown = 1;
        for (; both && !line.has(both); both = around(both)) {
          button ||= both.matches(PRESSED) && area(both) < own / 4;
          shown *= Number(getComputedStyle(both).opacity);
        }
        // What the two are parts of is a player if it is about as large, and else the page. Around a tall video it can be wide, but is no taller.
        if (!both || (both.getBoundingClientRect().height > 1.6 * height && area(both) > 3 * own)) return false;
        if (!clear) continue;
        // A small thing may only be out of sight until the pointer comes. A large one is in the way if it is seen.
        const words = [...el.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim());
        if (button || (area(el) < own / 4 ? words || solid(el) : shown > 0.3 && solid(el))) return false;
      }
    }
    return true;
  }

  // ---- the hole

  let lifted: HTMLVideoElement | null = null;
  // Chromium has a place like it for a film shown on a television, so this one is known by its words.
  const placeOf = (video: HTMLVideoElement) => insides.get(video)?.querySelector('[pseudo="-internal-picture-in-picture-interstitial-message"]')?.parentElement ?? null;
  const holeOf = (video: HTMLVideoElement) => placeOf(video)?.querySelector<HTMLElement>(".aer-hole") ?? null;
  const backOf = (video: HTMLVideoElement | null) => (video && holeOf(video)?.querySelector("button")) ?? null;
  const sizes = new ResizeObserver(entries => entries.forEach(entry => fit(entry.target as HTMLVideoElement)));

  function cut(video: HTMLVideoElement) {
    const place = placeOf(video);
    if (!place) return;
    withdraw();
    lifted = video;
    delete holeOf(video)?.dataset.place;
    if (!holeOf(video)) {
      const hole = document.createElement("div");
      const words = document.createElement("span");
      const back = document.createElement("button");
      hole.className = "aer-hole";
      words.textContent = "Playing outside its page";
      back.type = "button";
      back.textContent = "Put it back";
      // Presses are seen to below, before the page hears of them. This is for what presses it by its name, as a screen reader does.
      back.addEventListener("click", () => putBack());
      hole.append(words, back);
      place.append(hole);
    }
    place.classList.add("aer-place");
    place.classList.remove("aer-mended");
    fit(video);
    sizes.observe(video);
  }
  function mend(video: HTMLVideoElement) {
    if (lifted === video) lifted = sent = null;
    sizes.unobserve(video);
    placeOf(video)?.classList.add("aer-mended");
    draw(video, true);
  }
  function draw(video: HTMLVideoElement, on: boolean) {
    const inside = insides.get(video)!;
    inside.adoptedStyleSheets = [...inside.adoptedStyleSheets.filter(each => each !== away), ...(on ? [] : [away])];
    for (const each of bared.splice(0)) each.cancel();
  }
  // Nor is what it lies on drawn then, for the same reason. An animation leaves nothing behind in the page's own styles.
  const bared: Animation[] = [];
  const putBack = () => document.exitPictureInPicture().catch(() => {});

  // It has the shape of what was taken out. Black bars beside a picture stay in the page.
  function fit(video: HTMLVideoElement) {
    const hole = holeOf(video);
    if (!hole) return;
    const { x, y, w, h } = pictureOf(video);
    hole.classList.toggle("aer-small", w < 260 || h < 110);
    hole.classList.toggle("aer-tiny", w < 120 || h < 48);
    const round = roundness(video);
    draw(video, false);
    if (/[1-9]/.test(round)) for (const el of under(video)) bared.push(el.animate({ background: "none" }, { duration: 0, fill: "forwards" }));
    hole.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px;border-radius:${round}${mirrored(video) ? ";transform:scaleX(-1)" : ""}`;
    settle(video);
  }
  // Many a site has a button of its own in the middle, if only while the
  // pointer is there. The words then lie where there is nothing of the site's.
  function settle(video: HTMLVideoElement) {
    const hole = holeOf(video);
    if (!hole) return;
    const [r, now] = [rectOf(hole), Number(hole.dataset.place ?? 0)];
    const [k, high] = [r.w / hole.offsetWidth || 1, hole.offsetHeight];
    const parts = [...hole.children].filter(part => part instanceof HTMLElement && part.offsetWidth > 0) as HTMLElement[];
    const free = (place: number) =>
      parts.every(part => [0, 0.5, 1].every(across => [0, 0.5, 1].every(down => reaches(video, r.x + k * (part.offsetLeft + across * part.offsetWidth), r.y + k * (part.offsetTop + place * high + down * part.offsetHeight), true))));
    const place = [now, ...PLACES].find(free) ?? now;
    hole.dataset.place = String(place);
    hole.style.setProperty("--place", Math.round(place * high) + "px");
  }

  // ---- the corner

  let offered: { video: HTMLVideoElement; corner: HTMLElement; spot: number } | null = null;
  let resting = 0;
  let looking = 0;
  let settling = 0;
  let at = { x: -1, y: -1, path: [] as EventTarget[] };

  /** Not the moving pictures a page is decorated with, nor the person's own face, nor one the site will not let go of. */
  const worth = (video: HTMLVideoElement) =>
    video.videoWidth > 0 && !video.disablePictureInPicture && !(video.loop && video.muted && !video.controls) && !(video.duration < 8) && !video.matches(":picture-in-picture") && video.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !mirrored(video);

  function look() {
    looking = 0;
    if (lifted && holds(rectOf(lifted), at)) {
      settle(lifted);
      // The site's controls may take a moment to come, and the pointer be at rest by then.
      clearTimeout(settling);
      settling = window.setTimeout(() => lifted && settle(lifted), 400);
    }
    if (!paper.corner || !document.pictureInPictureEnabled || document.fullscreenElement) return withdraw();
    const roots = [document, ...at.path.filter(node => node instanceof ShadowRoot)];
    const here = roots.flatMap(root => [...(root instanceof Document ? root.getElementsByTagName("video") : root.querySelectorAll("video"))]).filter(video => holds(rectOf(video), at) && worth(video));
    const video = here.find(each => !each.paused) ?? here[0];
    if (!video || offered?.video !== video) withdraw();
    if (!video) return;
    const box = boxOf(video);
    // One that leads to another page is a picture of what is there, and no player.
    const link = at.path.find(node => node instanceof HTMLAnchorElement && node.href) as Element | undefined;
    if (box.w < 220 || box.h < 120 || !holds(box, at) || (link && (link.contains(video) || area(link) > area(video) / 2)) || !reaches(video, at.x, at.y)) return withdraw();
    if (insides.has(video)) offer(video, box);
    else want(video);
  }

  function offer(video: HTMLVideoElement, box: Box & { k: number }) {
    // The place where Chromium's own controls go. If the site shows none of those, all but the corner stays hidden.
    const controls = insides.get(video)!.querySelector<HTMLElement>('[pseudo="-webkit-media-controls"]');
    if (!controls) return;
    let corner = controls.querySelector<HTMLElement>(".aer-corner");
    if (!corner) {
      corner = document.createElement("div");
      corner.className = "aer-corner";
      const picture = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
      for (const [name, value] of Object.entries({ width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round" })) picture.setAttribute(name, String(value));
      line.setAttribute("d", OUT);
      picture.append(line);
      corner.append(picture);
      controls.append(corner);
    }
    // Under the pointer it stays where it is, whatever the site then puts there; and elsewhere if it can.
    let spot = offered?.spot ?? 0;
    if (!corner.classList.contains("aer-on")) {
      const { x, y, w, h } = pictureOf(video);
      const spots = [[w - CORNER - EDGE, EDGE], [EDGE, EDGE], [w - CORNER - EDGE, (h - CORNER) / 2], [EDGE, (h - CORNER) / 2]];
      const free = ([left, top]: number[]) => [[2, 2], [CORNER - 2, 2], [CORNER / 2, CORNER / 2], [2, CORNER - 2], [CORNER - 2, CORNER - 2]].every(([dx, dy]) => reaches(video, box.x + box.k * (left + dx), box.y + box.k * (top + dy), true));
      spot = [spot, 0, 1, 2, 3].find(each => free(spots[each])) ?? -1;
      if (spot < 0) return withdraw();
      corner.style.cssText = `left:${x + spots[spot][0]}px;top:${y + spots[spot][1]}px`;
    }
    controls.classList.toggle("aer-bare", controls.style.display === "none");
    if (!corner.classList.contains("aer-shown")) {
      // Begun from nothing, or it would not fade in.
      void corner.offsetWidth;
      corner.classList.add("aer-shown");
    }
    offered = { video, corner, spot };
    corner.classList.toggle("aer-on", holds(rectOf(corner), at));
    clearTimeout(resting);
    resting = window.setTimeout(() => !offered?.corner.classList.contains("aer-on") && withdraw(), 2200);
  }
  function withdraw() {
    clearTimeout(resting);
    const corner = offered?.corner;
    offered = null;
    if (!corner) return;
    corner.classList.remove("aer-shown", "aer-on");
    setTimeout(() => corner.classList.contains("aer-shown") || corner.parentElement?.classList.remove("aer-bare"), 180);
  }

  // ---- the pointer

  // A site's own controls lie over its video and would get every press. So what
  // is Aer's is found by where it is, and the page does not hear of the press.
  function ours(point: { x: number; y: number }): HTMLElement | null {
    if (offered && holds(rectOf(offered.corner), point)) return offered.corner;
    const back = backOf(lifted);
    return back && holds(rectOf(back), point) && reaches(lifted!, point.x, point.y, true) ? back : null;
  }
  const focused = () => !!lifted && !!backOf(lifted) && backOf(lifted) === insides.get(lifted)?.activeElement;
  let held: HTMLElement | null = null;
  let pressed = { when: -Infinity, x: 0, y: 0 };
  for (const kind of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"] as const)
    addEventListener(
      kind,
      event => {
        if (!event.isTrusted || event.button !== 0) return;
        // One made with the keyboard has no place to go by.
        if (kind === "click" && (event as PointerEvent).pointerType === "") {
          if (!focused()) return;
          event.stopImmediatePropagation();
          return void putBack();
        }
        const under = kind === "pointerdown" || held ? ours(event) : null;
        // What follows a press belongs to it, and so does the second of a double click.
        if (kind === "pointerdown") held = under ?? (event.timeStamp - pressed.when < 400 && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < 6 ? held : null);
        if (!held) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (kind !== "click" || under !== held) return;
        pressed = { when: event.timeStamp, x: event.clientX, y: event.clientY };
        if (held === offered?.corner) void offered.video.requestPictureInPicture().catch(() => {});
        else void putBack();
      },
      { capture: true },
    );
  for (const kind of ["touchstart", "touchend"] as const) addEventListener(kind, event => held && event.stopImmediatePropagation(), { capture: true, passive: true });
  // The page need not hear, either, of the keys that press the button, which it may have for its own.
  for (const kind of ["keydown", "keypress", "keyup"] as const)
    addEventListener(kind, event => (event.key === "Enter" || event.key === " ") && focused() && event.stopImmediatePropagation(), { capture: true });
  addEventListener(
    "pointermove",
    event => {
      if (event.pointerType === "touch") return;
      at = { x: event.clientX, y: event.clientY, path: event.composedPath() };
      if (offered || lifted) {
        const under = ours(at);
        offered?.corner.classList.toggle("aer-on", under === offered.corner);
        const back = backOf(lifted);
        back?.classList.toggle("aer-on", under === back);
      }
      if (!looking) looking = window.setTimeout(look, 60);
    },
    { capture: true, passive: true },
  );
  addEventListener("pointerout", event => !event.relatedTarget && withdraw(), { capture: true, passive: true });
  // A player from another site is in a frame, which this program is not in unless the host brings it.
  addEventListener(
    "pointerover",
    event => {
      const [frame] = event.composedPath();
      if (frame instanceof HTMLIFrameElement && (frame.allowFullscreen || /picture-in-picture|fullscreen/.test(frame.allow)) && frame.clientWidth >= 220 && frame.clientHeight >= 120) want(frame);
    },
    { capture: true, passive: true },
  );

  // A video inside a component of the site's own is not heard of here. The host looks for those with out().
  document.addEventListener("enterpictureinpicture", event => event.target instanceof HTMLVideoElement && !insides.has(event.target) && want(event.target), true);

  // ---- the person goes, and comes back

  // What plays is sent out as they go to another tab, and comes home with them.
  // What they took out themselves stays out until it is put back.
  let sent: Promise<unknown> | null = null;

  globalThis.aerHole = {
    wanted() {
      for (const first of due) return due.delete(first), Promise.resolve(first);
      return new Promise(done => waiting.push(done));
    },
    take(inside) {
      const video = inside.host as HTMLVideoElement;
      if (!insides.has(video)) {
        insides.set(video, inside);
        inside.adoptedStyleSheets = [...inside.adoptedStyleSheets, sheet];
        video.addEventListener("enterpictureinpicture", () => cut(video));
        video.addEventListener("leavepictureinpicture", () => mend(video));
        // The next video in it can have another shape.
        video.addEventListener("resize", () => video === lifted && fit(video));
      }
      if (video.matches(":picture-in-picture")) cut(video);
      else look();
    },
    out() {
      for (let root: Document | ShadowRoot | null | undefined = document; root; ) {
        const el: Element | null = root.pictureInPictureElement;
        if (el instanceof HTMLVideoElement) return el;
        root = el?.shadowRoot;
      }
      return null;
    },
    leave() {
      const video = [...document.querySelectorAll("video")].find(each => !each.paused && !each.ended && each.readyState > 2 && !each.disablePictureInPicture && each.videoWidth > 0);
      if (video && !document.pictureInPictureElement) sent = video.requestPictureInPicture().catch(() => {});
    },
    async home() {
      // It may still be on its way out, and the person gone again by the time it is.
      const going = sent;
      await going;
      if (!going || sent !== going) return;
      sent = null;
      if (document.pictureInPictureElement) await putBack();
    },
    paper(now) {
      paper = now;
      sheet.replaceSync(drawn(now));
      if (!now.corner) withdraw();
    },
  };
}
