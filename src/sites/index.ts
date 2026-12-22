// Every frontend Aer comes with, the particular before the general: the first
// that is at home on a page speaks for it.
import type { Report, Site } from "./types";
import { googleCalendar, outlookCalendar } from "./calendar";
import { calls } from "./calls";
import { chats } from "./chats";
import { canvas, quote, weather } from "./figures";
import { actions, github } from "./github";
import { espn, flight, journey, queue, scoreboard } from "./journeys";
import { gmail, outlook, yahooMail } from "./mail";
import { status, updates } from "./news";
import { answers, article, recipe, search, thread } from "./reading";
import { ebay, shop } from "./shops";
import { streaming, twitch, youtube } from "./watching";

/** Pages that are nobody's business: money, health, and the way in to everything else. Nothing is read there. */
export const PRIVATE = (url: URL) =>
  /(^|\.)(chase|bankofamerica|wellsfargo|citi|citibank|capitalone|usbank|pnc|truist|schwab|fidelity|vanguard|ally|discover|americanexpress|navyfederal|usaa|sofi|robinhood|coinbase|paypal|venmo|wise|revolut|monzo|hsbc|barclays|lloydsbank|natwest|santander|intuit|turbotax|irs|ssa|healthcare|mychart|mycharts|kp|onemedical|zocdoc|cvs|walgreens|1password|lastpass|bitwarden|dashlane|okta|duosecurity|login|signin|id|auth0)\.(com|gov|org|co\.uk|net|me)$/i.test(url.hostname) ||
  /(^|[.-])(login|signin|sign-in|sso|auth|idp|accounts?|identity|bank|banking|mychart|patient|portal)([.-])/i.test(url.hostname) ||
  /(^|\.)[\w-]*(bank|creditunion|health|medical|clinic|hospital)[\w-]*\.[a-z.]+$/i.test(url.hostname);

// On an ordinary page: what it sells, if it sells something, or else what is in it.
const page: Site = { name: "Page", at: () => true, read: async (): Promise<Report | null> => (await shop.read()) ?? (await recipe.read()) ?? (await updates.read()) ?? (await article.read()), acts: { ...shop.acts, ...article.acts } };

// A site may only be called like one that says how a service is doing.
const standing: Site = { ...status, read: async () => (await status.read()) ?? page.read(), acts: page.acts };

export const SITES: Site[] = [...chats, github, actions, gmail, outlook, yahooMail, googleCalendar, outlookCalendar, calls, youtube, twitch, streaming, ebay, journey, flight, queue, espn, scoreboard, search, answers, thread, quote, weather, standing, canvas, page];
