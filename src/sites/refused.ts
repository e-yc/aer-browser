// A page whose own programs ask the browser for protected playback, and are refused, has something it cannot
// play here. On a Mac the computer's own engine could: Aer offers to open the site in a protected tab. This is
// the page's half of noticing it.
//
// The asking happens on the page's own side, where this program cannot look. The host puts a few lines there
// that knock when an ask is granted or refused: an event on the document, under a word made for this run, which
// no page knows to listen for.
//
// Being refused is not enough to go by. Many pages ask when they open, only to learn what the browser can do,
// and then play something unprotected: of the sites looked at when this was written, Vimeo and Pluto TV did,
// and YouTube and Twitch did not ask at all. So it counts only where the person meant to watch: they had just
// pressed something, or the address is one of a page to watch on. And only if, some seconds on, no player in
// the page has taken anything in.
declare global {
  var aerWord: string | undefined;
  /** Settles, with true, once this page was refused the protection it asked for and has nothing to play. If that never happens it never settles. */
  var aerRefused: (() => Promise<boolean>) | undefined;
}

/** How long after a press an ask still counts as the person wanting to play, and how long the page has to play something after all. */
const PRESSED = 10000;
const PATIENCE = 6000;

/** Whether an address reads like one of a page to watch something on, by the words sites use for that. */
export const watchedAt = (path: string) => /(^|[/._-])(watch|play|player|video|videos|live|movie|movies|film|films|episode|episodes|stream|title)([/._-]|$)/i.test(path);

if (typeof window === "object" && window === window.top && globalThis.aerWord && !globalThis.aerRefused) {
  const word = globalThis.aerWord;
  let pressed = -Infinity;
  for (const kind of ["pointerdown", "keydown"]) addEventListener(kind, event => event.isTrusted && (pressed = performance.now()), { capture: true, passive: true });
  // Those the page shows, and those inside its own components, a few deep.
  const players = (root: Document | ShadowRoot, deep = 0): HTMLMediaElement[] => {
    const found = [...root.querySelectorAll<HTMLMediaElement>("video, audio")];
    if (deep < 3) for (const el of root.querySelectorAll("*")) if (el.shadowRoot) found.push(...players(el.shadowRoot, deep + 1));
    return found;
  };
  // One that has taken something in, or is going, has found a way without the protection.
  const plays = () => players(document).some(each => !each.error && (each.readyState > 0 || (!each.paused && each.currentTime > 0)));
  let granted = false;
  let waiting = 0;
  let tell: (refused: boolean) => void = () => {};
  const refused = new Promise<boolean>(done => (tell = done));
  document.addEventListener(word + "g", () => (granted = true));
  document.addEventListener(word + "r", () => {
    if (granted || !(performance.now() - pressed < PRESSED || watchedAt(location.pathname))) return;
    // Counted from the last refusal: a page tries one protection after another.
    clearTimeout(waiting);
    waiting = window.setTimeout(() => !granted && !plays() && tell(true), PATIENCE);
  });
  globalThis.aerRefused = () => refused;
}
