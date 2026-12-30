// Runs in every frame of a page that the computer's own web engine draws for Aer (a protected tab), out of
// sight of the page's own programs. That engine tells the browser nothing of what plays, as Chromium does, so
// this says it: in the same words, so that the sidebar's card is the same for both. It does what the card's
// buttons ask, and it finds the site's mark, which that engine does not hand out either.
declare const webkit: { messageHandlers: { aer: { postMessage(text: string): void } } };
declare global {
  // Gives true when it did the thing, false when it could not, and a few words of program when only the
  // page's own side can: the browser runs those there.
  var aerAct: ((action: string, seconds?: number) => boolean | string) | undefined;
}

if (!globalThis.aerAct) {
  const top = window === window.top;
  const say = (what: unknown) => {
    try {
      webkit.messageHandlers.aer.postMessage(JSON.stringify(what));
    } catch {}
  };

  // Those the page shows, and those inside its own components, a few deep.
  const players = (root: Document | ShadowRoot, deep = 0): HTMLMediaElement[] => {
    const found = [...root.querySelectorAll<HTMLMediaElement>("video, audio")];
    if (deep < 3) for (const el of root.querySelectorAll("*")) if (el.shadowRoot) found.push(...players(el.shadowRoot, deep + 1));
    return found;
  };
  let looked = 0;
  // A large page is not searched through its components more than now and then.
  const loaded = () => (looked++ % 4 ? [...document.querySelectorAll<HTMLMediaElement>("video, audio")] : players(document)).filter(each => each.currentSrc || each.src || each.srcObject || each.readyState > 0);
  // The one that matters: what plays before what waits, a picture before a sound, the larger and the longer first.
  const weight = (each: HTMLMediaElement) => (each.paused || each.ended ? 0 : 1e12) + (each instanceof HTMLVideoElement ? each.videoWidth * each.videoHeight : 0) + (Number.isFinite(each.duration) ? each.duration : 0);
  const chief = () => loaded().sort((a, b) => weight(b) - weight(a))[0] as HTMLMediaElement | undefined;

  // Netflix's player gives up with an error when its video is moved from outside. It has to be asked itself,
  // and it lives on the page's own side.
  const netflix = /(^|\.)netflix\.com$/.test(location.hostname);
  const askNetflix = (seconds: number) =>
    `(() => { const all = netflix.appContext.state.playerApp.getAPI().videoPlayer; const ids = all.getAllPlayerSessionIds(); all.getVideoPlayerBySessionId(ids.find(each => String(each).startsWith("watch")) ?? ids[0]).seek(${Math.round(Math.max(0, seconds) * 1000)}); })()`;
  type Floats = HTMLVideoElement & { webkitSupportsPresentationMode?: (mode: string) => boolean; webkitSetPresentationMode?: (mode: string) => void; webkitPresentationMode?: string };
  const out = (video: Floats) => video.webkitPresentationMode === "picture-in-picture";

  // A video that plays with its sound on follows the person out of its tab, into the system's small window, and
  // comes home when they are back. One they lifted out themselves stays out, and one they put back or closed while
  // away stays in until they have been back.
  let followed: Floats | null = null;
  let kept = false;
  // The system takes a window back when it is asked for while the one before is still on its way home.
  let cameHome = -Infinity;
  const SETTLES = 2200;
  addEventListener(
    "webkitpresentationmodechanged",
    event => {
      const video = event.target as Floats;
      if (!(video instanceof HTMLVideoElement) || out(video)) return;
      cameHome = performance.now();
      if (video === followed) {
        followed = null;
        kept = true;
      }
    },
    true,
  );
  let away = false;
  const leave = () => {
    away = true;
    if (kept || (followed && out(followed))) return false;
    followed = null;
    if (performance.now() - cameHome < SETTLES) return false;
    const video = loaded()
      .filter((each): each is Floats => each instanceof HTMLVideoElement && !each.paused && !each.ended && each.readyState > 2 && each.videoWidth > 0 && !each.muted && each.volume > 0)
      .sort((a, b) => weight(b) - weight(a))[0];
    if (!video || out(video) || video.webkitSupportsPresentationMode?.("picture-in-picture") !== true) return false;
    followed = video;
    video.webkitSetPresentationMode?.("picture-in-picture");
    return true;
  };
  const home = () => {
    const video = followed;
    followed = null;
    kept = false;
    away = false;
    if (!video) return false;
    if (out(video)) video.webkitSetPresentationMode?.("inline");
    // Sent out an instant before the person was back, it may only now get there.
    else setTimeout(() => !away && !followed && out(video) && video.webkitSetPresentationMode?.("inline"), 500);
    return true;
  };

  globalThis.aerAct = (action, seconds) => {
    // These two are about the tab, whatever plays in it or does not.
    if (action === "leave") return leave();
    if (action === "home") return home();
    const one = chief();
    if (!one) return false;
    const to = (place: number) => {
      const there = Math.max(0, Number.isFinite(one.duration) ? Math.min(place, one.duration) : place);
      if (netflix) return askNetflix(there);
      one.currentTime = there;
      return true;
    };
    if (action === "play") {
      void one.play().catch(() => {});
      return true;
    }
    if (action === "pause") {
      one.pause();
      return true;
    }
    if (action === "seek-backward") return to(one.currentTime - Math.abs(seconds ?? 10));
    if (action === "seek-forward") return to(one.currentTime + Math.abs(seconds ?? 10));
    if ((action === "seek-to" || action === "scrub-to") && seconds !== undefined) return to(seconds);
    if (action === "enter-picture-in-picture" || action === "exit-picture-in-picture") {
      (one as Floats).webkitSetPresentationMode?.(action.startsWith("enter") ? "picture-in-picture" : "inline");
      return true;
    }
    return false;
  };

  // A picture the page names for what plays, as data, so the shell may show it. Asked for once each.
  const pictures = new Map<string, string>();
  async function pictureOf(src: string): Promise<string> {
    if (pictures.has(src)) return pictures.get(src)!;
    pictures.set(src, "");
    try {
      const answer = await fetch(src, { credentials: "omit" });
      const blob = await answer.blob();
      if (!answer.ok || blob.size > 400000 || !blob.type.startsWith("image/")) return "";
      const data = await new Promise<string>((done, fail) => {
        const reader = new FileReader();
        reader.onload = () => done(String(reader.result));
        reader.onerror = () => fail(reader.error);
        reader.readAsDataURL(blob);
      });
      pictures.set(src, data);
      void tell(true);
      return data;
    } catch {
      return "";
    }
  }

  // What was said last without the place it was at, and the place as of when it was said: nothing is said
  // again while it only moves on as it was said to.
  let last = "";
  let saidAt = 0;
  let saidPlace = 0;
  let saidRate = 0;
  async function tell(anyway = false) {
    const one = chief();
    if (!one) {
      // Only a frame that had something has it no more.
      if (last && last !== "nothing") say({ media: null });
      if (last) last = "nothing";
      return;
    }
    const about = navigator.mediaSession?.metadata ?? null;
    // The largest picture it names that is not huge.
    const named = [...(about?.artwork ?? [])].map(each => ({ src: each.src, size: parseInt(each.sizes || "") || 96 })).sort((a, b) => (a.size > 512 ? 1 : 0) - (b.size > 512 ? 1 : 0) || b.size - a.size)[0];
    const length = one.duration;
    const live = length === Infinity;
    const moving = !one.paused && !one.ended;
    const film = one instanceof HTMLVideoElement && one.videoWidth > 0;
    const floats = film && (one as Floats).webkitSupportsPresentationMode?.("picture-in-picture") === true;
    const floating = film && (one as Floats).webkitPresentationMode === "picture-in-picture";
    const facts = {
      capturing: [] as string[],
      playing: moving,
      // A sound of a few seconds is no more to be worked than Chromium thinks it is.
      controllable: live || (Number.isFinite(length) && length > 5),
      title: about?.title || document.title,
      artist: about?.artist || "",
      album: about?.album || "",
      site: top ? location.hostname.replace(/^www\./, "") : "",
      artwork: named ? (pictures.get(named.src) ?? (void pictureOf(named.src), "")) : "",
      video: film,
      floating,
      can: [moving ? "pause" : "play", ...(live ? [] : ["seek-backward", "seek-forward", "seek-to"]), ...(floats ? [floating ? "exit-picture-in-picture" : "enter-picture-in-picture"] : [])],
      live,
      ...(Number.isFinite(length) ? { duration: length } : {}),
      // It stands still while it waits for more to come, too.
      rate: moving && one.readyState > 2 ? one.playbackRate : 0,
    };
    const key = JSON.stringify(facts);
    const now = performance.now() / 1000;
    if (!anyway && key === last && Math.abs(one.currentTime - (saidPlace + (now - saidAt) * saidRate)) < 1.5) return;
    last = key;
    saidAt = now;
    saidPlace = one.currentTime;
    saidRate = facts.rate;
    say({ media: { ...facts, position: one.currentTime } });
  }
  for (const type of ["play", "playing", "pause", "ended", "seeked", "ratechange", "durationchange", "loadedmetadata", "emptied", "waiting", "canplay", "webkitpresentationmodechanged"]) addEventListener(type, () => void tell(type === "seeked"), true);
  setInterval(() => void tell(), 2000);
  // A page that has just come has nothing playing, whatever the one before it had.
  if (top) say({ media: null });
  void tell();

  // The site's mark: the largest the page names, or the one every site may keep at its root, drawn small.
  async function mark() {
    const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]')].filter(each => each.href);
    const sizeOf = (each: HTMLLinkElement) => Math.max(0, ...(each.getAttribute("sizes") || "").split(/\s+/).map(size => parseInt(size) || 0)) || (/apple/.test(each.rel) ? 180 : 16);
    const from = links.sort((a, b) => sizeOf(b) - sizeOf(a))[0]?.href || location.origin + "/favicon.ico";
    try {
      const answer = await fetch(from, { credentials: "omit" });
      const blob = await answer.blob();
      if (!answer.ok || !blob.size || blob.size > 600000) throw new Error("no mark");
      const drawn = await createImageBitmap(blob).catch(async () => {
        // A drawing in lines is no bitmap to this engine; as a picture it is one.
        const picture = new Image();
        picture.src = URL.createObjectURL(blob);
        await picture.decode();
        return picture;
      });
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 64;
      const pen = canvas.getContext("2d")!;
      pen.imageSmoothingQuality = "high";
      pen.drawImage(drawn, 0, 0, 64, 64);
      say({ icon: canvas.toDataURL("image/png"), from });
    } catch {
      say({ icon: "" });
    }
  }
  if (top && /^https?:$/.test(location.protocol)) void mark();
}
export {};
