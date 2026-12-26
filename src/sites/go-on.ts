// Something left unfinished is gone on with: the page is asked for what was
// playing here, by its length, and puts it back where it was left. The host
// asks, now and then, from when the page opens until it is found: a player may
// take a moment to come, and may show something else first.
declare global {
  var aerGoOn: ((at: number, length: number) => boolean) | undefined;
}

if (!globalThis.aerGoOn) {
  // Those the page shows, and those inside its own components, a few deep.
  const players = (root: Document | ShadowRoot, deep = 0): HTMLMediaElement[] => {
    const found = [...root.querySelectorAll<HTMLMediaElement>("video, audio")];
    if (deep < 3) for (const el of root.querySelectorAll("*")) if (el.shadowRoot) found.push(...players(el.shadowRoot, deep + 1));
    return found;
  };
  let looked = 0;
  globalThis.aerGoOn = (at, length) => {
    // A large page is not searched through its components more than now and then.
    const all = looked++ % 4 ? [...document.querySelectorAll<HTMLMediaElement>("video, audio")] : players(document);
    const fits = all.filter(each => Number.isFinite(each.duration) && Math.abs(each.duration - length) <= Math.max(2, length * 0.02));
    const one = fits.find(each => !each.paused) ?? fits.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
    if (!one) return false;
    // A site that remembers by itself is already there, or further on: that is left as it is.
    if (one.currentTime < at - 10) one.currentTime = Math.max(0, at - 3);
    void one.play().catch(() => {});
    return true;
  };
}
export {};
