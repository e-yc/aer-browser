// Protected tabs, on the shell's side. Some services send their video under a protection that Chromium has no
// part in, and the computer's own web engine has (Apple's FairPlay, on a Mac). A tab on such a site is handed
// to that engine by the browser: to the person it stays a tab like any other. The browser does the handing
// over. The shell says which sites, and this is how it knows.

/** The services known to send their video so. Each is a site, and stands for everything under it as well. */
export const KNOWN = [
  "netflix.com",
  "disneyplus.com",
  "primevideo.com",
  "max.com",
  "hbomax.com",
  "hulu.com",
  "tv.apple.com",
  "peacocktv.com",
  "paramountplus.com",
  "crunchyroll.com",
  "dazn.com",
  "open.spotify.com",
  "tv.youtube.com",
];

/** What the person has settled: whether such sites are handed over at all, the sites they added, and the known ones they took off. */
export type Choice = { protect: boolean; protectMore: string[]; protectLess: string[] };

/** The sites that open in protected tabs, as the person has it. None when they want none. */
export const sitesFor = (choice: Choice): string[] => (choice.protect ? [...new Set([...KNOWN, ...choice.protectMore])].filter(site => !choice.protectLess.includes(site)).sort() : []);

/** The name a site goes by in that list: where it is at, without the "www." in front. Nothing for what is no site. */
export function siteOf(url: string): string {
  try {
    const at = new URL(url);
    return /^https?:$/.test(at.protocol) ? at.hostname.toLowerCase().replace(/^www\./, "") : "";
  } catch {
    return "";
  }
}

/** Which site of a list an address is on, if it is on one. */
export function listed(url: string, sites: string[]): string | null {
  const host = siteOf(url);
  return (host && sites.find(site => host === site || host.endsWith("." + site))) || null;
}

/** What is settled once the person has asked for the site of an address to open in protected tabs, or in ordinary ones again. */
export function withSite(choice: Choice, url: string, on: boolean): Choice {
  const site = siteOf(url);
  if (!site) return choice;
  const now = listed(url, sitesFor({ ...choice, protect: true }));
  if (on) {
    if (now) return choice;
    // A known one that had been taken off is known again: it, or the one this address lies under.
    const known = KNOWN.find(each => site === each || site.endsWith("." + each));
    if (known) return { ...choice, protectLess: choice.protectLess.filter(each => each !== known) };
    return { ...choice, protectMore: [...choice.protectMore.filter(each => each !== site), site] };
  }
  if (!now) return choice;
  return { ...choice, protectMore: choice.protectMore.filter(each => each !== now), protectLess: KNOWN.includes(now) && !choice.protectLess.includes(now) ? [...choice.protectLess, now] : choice.protectLess };
}
