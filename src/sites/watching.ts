// What is being watched. The browser itself says what plays and works its
// buttons; these add what only the page knows: chapters, what comes next, and
// the button that skips what nobody came for.
import type { Act, Report, Site } from "./types";
import { $, $$, at, button, meta, press, shown, words } from "./kit";

const SKIP = /^(skip( (intro|recap|credits|opening|ads?|trailer|songs?))?|next episode|play next( episode)?|continue watching|yes, continue|i'm still watching)$/i;
const skips = (): Act[] => {
  const found = $<HTMLElement>('.ytp-skip-ad-button, .ytp-ad-skip-button-modern, [data-uia="player-skip-intro"], [data-uia="player-skip-recap"], [data-uia="next-episode-seamless-button"], [data-testid="skipButton"]') ?? button(SKIP);
  return found && shown(found) ? [{ id: "skip", name: words(found, 24) || "Skip", card: true }] : [];
};
const skip = () => press($$('.ytp-skip-ad-button, .ytp-ad-skip-button-modern, [data-uia="player-skip-intro"], [data-uia="player-skip-recap"], [data-uia="next-episode-seamless-button"], [data-testid="skipButton"]').find(shown) ?? button(SKIP));

const seconds = (text: string) => text.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

export const youtube: Site = {
  name: "YouTube",
  at: url => at("youtube.com")(url) && url.pathname === "/watch",
  read(): Report | null {
    const video = $<HTMLVideoElement>("video.html5-main-video");
    if (!video) return null;
    const chapters = new Map<number, string>();
    for (const row of $$("ytd-macro-markers-list-item-renderer")) {
      const time = words($("#time", row), 12), title = words($("h3, h4", row), 80);
      if (/^\d+(:\d\d)+$/.test(time) && title) chapters.set(seconds(time), title);
    }
    const acts = skips();
    if (chapters.size > 1) {
      const starts = [...chapters.keys()].sort((a, b) => a - b);
      const now = starts.findLastIndex(s => s <= video.currentTime + 0.5);
      const from = Math.max(0, Math.min(now - 3, starts.length - 9));
      return { site: "YouTube", acts, items: starts.slice(from, from + 9).map((s, i) => ({ id: String(s), title: chapters.get(s)!, sub: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`, ...(from + i === now ? { on: true } : {}) })) };
    }
    const next = $$<HTMLAnchorElement>('#related h3 a[href*="/watch?"], #related a[href*="/watch?"]:has(#video-title)');
    const items = next.map(a => ({ id: a.href, title: words($("#video-title", a) ?? a, 90), url: a.href.replace(/&pp=[^&]*/, "") })).filter(v => /\/watch\?/.test(v.url) && v.title).slice(0, 4);
    return items.length || acts.length ? { site: "YouTube", light: true, acts, items } : null;
  },
  acts: {
    skip,
    open: start => {
      const video = $<HTMLVideoElement>("video.html5-main-video");
      if (video) video.currentTime = Number(start);
    },
  },
  every: 10000,
};

export const twitch: Site = {
  name: "Twitch",
  at: url => at("twitch.tv")(url) && /^\/[a-zA-Z0-9_]{3,}\/?$/.test(url.pathname) && !/^\/(directory|downloads|jobs|settings|turbo|videos|search)\b/.test(url.pathname),
  every: 30000,
  read() {
    const live = $('[data-a-target="animated-channel-viewers-count"], [data-a-target="channel-viewers-count"]');
    const title = words($('[data-a-target="stream-title"]'), 120);
    const channel = words($("h1.tw-title, h1"), 40);
    if (!channel) return null;
    return live ? { site: "Twitch", tag: "live", said: title, lines: [["Playing", words($('[data-a-target="stream-game-link"]'), 40)], ["Watching", words(live, 12)]].filter(l => l[1]) as [string, string][], acts: skips() } : { site: "Twitch", lines: [["Now", "not live"]] };
  },
  acts: { skip },
};

export const streaming: Site = {
  name: "Streaming",
  at: at("netflix.com", "disneyplus.com", "hulu.com", "max.com", "hbomax.com", "peacocktv.com", "paramountplus.com", "primevideo.com", "crunchyroll.com", "tv.apple.com", "tubitv.com", "pluto.tv", "plex.tv"),
  read() {
    const acts = skips();
    return acts.length ? { site: "Streaming", light: true, acts } : null;
  },
  acts: { skip },
};
