// A call the person is in. The browser itself says whether the microphone and
// camera are in use; the page's own buttons say whether the person is muted,
// and pressing them is the one way to change it that every service honours.
import type { Report, Site } from "./types";
import { $$, at, button, nameOf, press, shown, words } from "./kit";

const HOSTS = ["meet.google.com", "zoom.us", "zoom.com", "teams.microsoft.com", "teams.cloud.microsoft", "teams.live.com", "discord.com", "app.slack.com", "whereby.com", "meet.jit.si", "8x8.vc", "webex.com", "web.whatsapp.com", "messenger.com", "facetime.apple.com", "gather.town", "around.co"];

// Pressing one of these turns the thing off, so it is on; and the other way round.
const MIC_ON = /^(turn off (the )?mic(rophone)?|mute( (my|your))?( (microphone|mic|audio|self))?|mute mic.*)\b(?! (all|everyone|notif|conv|chat|chan|tab))/i;
const MIC_OFF = /^(turn on (the )?mic(rophone)?|unmute\b.*)/i;
const CAMERA_ON = /^(turn off (the )?(camera|video)|turn (camera|video) off|stop( (my|your))? (camera|video)|disable camera)/i;
const CAMERA_OFF = /^(turn on (the )?(camera|video)|turn (camera|video) on|start( (my|your))? (camera|video)|enable camera)/i;
const LEAVE = /^(leave( (the )?(call|meeting|huddle|room|conference))?|hang ?up|end( the)? call|disconnect|end)$/i;

// Zoom keeps its call in a frame of its own site.
const roots = () => [document, ...$$<HTMLIFrameElement>("iframe").map(f => f.contentDocument).filter(d => !!d)] as Document[];
const find = (name: RegExp) => roots().flatMap(root => $$('button, [role="button"]', root)).find(b => name.test(nameOf(b).replace(/\s*\(.*\)$/, "")) && shown(b)) ?? null;

export const calls: Site = {
  name: "Call",
  at: at(...HOSTS),
  read(): Report | null {
    const leave = find(LEAVE);
    const on = find(MIC_ON), off = on ? null : find(MIC_OFF);
    // A button to leave is what tells being in a call from being about to join one.
    if (!leave || !(on || off)) return null;
    const camera = find(CAMERA_ON) ? true : find(CAMERA_OFF) ? false : undefined;
    const named = words($$("[data-meeting-title], [data-tid='call-title'], .meeting-topic").find(shown), 80);
    const title = named || document.title.replace(/^\(\d+\)\s*/, "").replace(/\s*[|·–-]\s*(Microsoft Teams|Zoom|Google Meet|Discord|Slack|Jitsi Meet|Webex).*$/i, "").replace(/^(Meet|Zoom Meeting)\s*[|·–-]\s*/i, "").trim();
    return { site: "Call", call: { title, microphone: !!on, ...(camera === undefined ? {} : { camera }) } };
  },
  acts: {
    microphone: () => press(find(MIC_ON) ?? find(MIC_OFF)),
    camera: () => press(find(CAMERA_ON) ?? find(CAMERA_OFF)),
    leave: () => press(find(LEAVE)),
  },
};

/** Whether this is where a call is held, for the way in from a calendar. */
export const MEETING_LINK = /https:\/\/(?:meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}|(?:[\w-]+\.)?zoom\.(?:us|com)\/(?:j|my|w|s|wc\/join)\/[^\s"'<>\\)]+|teams\.(?:microsoft|live)\.com\/(?:l\/meetup-join|meet)\/[^\s"'<>\\)]+|[\w-]+\.webex\.com\/[^\s"'<>\\)]+|(?:app\.)?(?:whereby\.com|gather\.town|around\.co)\/[^\s"'<>\\)]+|meet\.jit\.si\/[^\s"'<>\\)]+|app\.slack\.com\/huddle\/[^\s"'<>\\)]+|discord\.(?:gg|com\/channels)\/[^\s"'<>\\)]+)/i;
