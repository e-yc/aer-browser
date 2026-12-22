// What the C++ side of the media bridge would say of a page, worked out by a
// script in the page itself. Only for the stand-in engine: the fork learns all
// of this from Chromium's own media sessions, which see more than a page can.
export const MODEL = `(() => {
  if (window !== window.top || window.__aerMedia) return;
  const session = navigator.mediaSession;
  if (!session) return;
  const NAMES = { nexttrack: "next-track", previoustrack: "previous-track", togglemicrophone: "toggle-microphone", togglecamera: "toggle-camera", hangup: "hang-up", skipad: "skip-ad" };
  const handlers = {}, tracks = new Set(), stopped = new WeakSet();
  let microphone, camera, art = "", from = "", last = null, at = 0;
  const after = (on, name, then) => {
    const own = on?.[name]?.bind(on);
    if (own) on[name] = (...given) => { then(...given); return own(...given); };
  };
  after(session, "setActionHandler", (name, handler) => (handler ? (handlers[name] = handler) : delete handlers[name]));
  after(session, "setMicrophoneActive", on => (microphone = on));
  after(session, "setCameraActive", on => (camera = on));
  const film = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
  if (film) navigator.mediaDevices.getUserMedia = async want => {
    const stream = await film(want);
    for (const track of stream.getTracks()) tracks.add(track);
    return stream;
  };
  const player = () => [...document.querySelectorAll("audio, video")].filter(e => (e.srcObject || e.currentSrc) && !e.muted && (e.played.length || !e.paused) && !(stopped.has(e) && e.paused)).sort((a, b) => a.paused - b.paused)[0];
  // The last picture stays up until this one is in, as in the fork.
  const picture = src => {
    if (src === from) return;
    from = src;
    if (!src) return void (art = "");
    const arrived = data => src === from && (art = data);
    fetch(src).then(got => got.blob()).then(blob => createImageBitmap(blob)).then(image => {
      const canvas = document.createElement("canvas");
      const k = Math.min(1, 512 / Math.max(image.width, image.height));
      canvas.width = image.width * k;
      canvas.height = image.height * k;
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      arrived(canvas.toDataURL("image/jpeg", 0.88));
    }).catch(() => arrived(""));
  };
  const facts = () => {
    const live = [...tracks].filter(t => t.readyState === "live").map(t => t.kind);
    const capturing = [...(live.includes("audio") ? ["microphone"] : []), ...(live.includes("video") ? ["camera"] : [])];
    const e = player();
    if (e && !e.paused) stopped.delete(e);
    if (!e) return capturing.length ? { capturing } : null;
    const controllable = !e.srcObject, m = session.metadata;
    if (controllable && e.duration < 5) return capturing.length ? { capturing } : null;
    picture(m?.artwork?.at(-1)?.src ?? "");
    const live_ = e.duration === Infinity;
    const can = [...(controllable ? ["play", "pause", "stop"] : []), ...(controllable && !live_ ? ["seek-backward", "seek-forward", "seek-to", "scrub-to"] : []), ...(e.videoWidth ? ["enter-picture-in-picture"] : []), ...Object.keys(handlers).filter(n => NAMES[n]).map(n => NAMES[n])];
    return { playing: !e.paused, controllable, title: m?.title || document.title, artist: m?.artist ?? "", album: m?.album ?? "", site: location.host, artwork: art, video: !!e.videoWidth, floating: !!document.pictureInPictureElement, can, ...(microphone === undefined ? {} : { microphone }), ...(camera === undefined ? {} : { camera }), capturing, ...(controllable ? { live: live_, ...(live_ ? {} : { duration: e.duration, position: e.currentTime }), rate: e.paused ? 0 : e.playbackRate } : {}) };
  };
  // Time passing is not a change; a jump is.
  const same = now => {
    const { position: a, ...x } = now ?? {}, { position: b, ...y } = last ?? {};
    const moved = a === undefined || b === undefined ? 0 : a - (b + ((performance.now() - at) / 1000) * (last.rate ?? 0));
    return JSON.stringify(x) === JSON.stringify(y) && Math.abs(moved) < 0.7;
  };
  window.__aerMedia = {
    changed(known) {
      const now = facts();
      if (known && same(now)) return undefined;
      last = now;
      at = performance.now();
      return now;
    },
    act(action, seconds) {
      const e = player();
      if (!facts()?.can?.includes(action)) return;
      if (action === "play") e.play();
      if (action === "pause") e.pause();
      if (action === "stop") (e.pause(), stopped.add(e));
      if ((action === "seek-to" || action === "scrub-to") && seconds !== null) e.currentTime = Math.max(0, seconds);
      if (action === "seek-forward" || action === "seek-backward") e.currentTime += (action === "seek-forward" ? 1 : -1) * (seconds ?? 10);
      if (action === "enter-picture-in-picture") e.requestPictureInPicture?.();
      handlers[Object.keys(NAMES).find(n => NAMES[n] === action)]?.({ action });
    },
  };
})()`;
