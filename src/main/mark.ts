// A site's mark at its best, for a favourite's tile, where it is shown larger than on a tab.
//
// A tab's icon is the sixteen points the browser keeps for it, twice as dense at most. A tile shows a mark of
// twenty points, forty dots on a screen of the denser kind, so the site itself is asked what else it has. A page
// names its marks in its head. Out of those comes, in this order: one drawn to any size; a picture of the mark of
// sixty-four dots or more, the nearest to 128; and the picture it keeps for a telephone's home screen. Where it
// has nothing larger than a tab shows already the answer is nothing, and the tile keeps the tab's icon.
//
// There are two ways of asking. A page that is open says what it names once its scripts have run, and the
// browser fetches the picture as itself: that is the engine's part, and it takes what is told here from there on.
// A site with no page open is asked for its front page, which is the way written here. Then nothing is said of
// who asks: no cookie goes with it, and not the address of the page the favourite stands on.

/** How the engine at hand asks the network: the host's own way, or Electron's. */
export type Get = (address: string, how?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>;
/** What a page says of one of its marks: the words of its link. */
export type Link = { rel: string; href: string; sizes?: string; type?: string };
/** A mark a page names for itself: where it is, and how much it is worth having. */
export type Named = { address: string; worth: number };

const ENOUGH = 64; // dots: below this a picture is no better than what a tab shows
const AMPLE = 128; // dots: a tile never needs more than this
const HOME = 180; // dots: what a telephone's home screen is given, where the page does not say
const HEAVY = 400_000; // bytes: a picture heavier than this is left where it is
const MOST = 4; // so many are tried: a site that names a dozen and has none of them is not asked a dozen times

/** The marks among a page's links, the best first. from is the page's own address, which theirs are read against. */
export function rankMarks(links: Link[], from: string): Named[] {
  const named: Named[] = [];
  let home = false;
  for (const link of links) {
    const rel = link.rel.toLowerCase();
    const touch = /(^|\s)apple-touch-icon(-precomposed)?(\s|$)/.test(rel);
    // "icon", "shortcut icon" and "alternate icon", but not the one-colour mask a pinned tab once had.
    if (!touch && !/(^|\s)icon(\s|$)/.test(rel)) continue;
    // One written out in the link itself is the small one, and an .ico is what a tab shows already.
    if (!link.href || /^data:/i.test(link.href) || /\.ico([?#]|$)/i.test(link.href)) continue;
    const drawn = !touch && (/svg/i.test(link.type ?? "") || /\.svg([?#]|$)/i.test(link.href));
    const dots = Math.max(0, ...(link.sizes ?? "").split(/\s+/).map(size => parseInt(size, 10) || 0));
    const worth = drawn ? 4000 : !touch && dots >= ENOUGH ? 3000 - Math.abs(dots - AMPLE) : touch ? 2000 - Math.abs((dots || HOME) - HOME) : 0;
    if (!worth) continue;
    home ||= touch;
    try {
      const address = new URL(link.href, from).toString();
      if (/^https?:/.test(address)) named.push({ address, worth });
    } catch {
      // Not an address at all.
    }
  }
  // Many sites keep the picture for a home screen at its usual place and never name it.
  if (!home && /^https?:/.test(from)) named.push({ address: new URL("/apple-touch-icon.png", from).toString(), worth: 1500 });
  return named.sort((a, b) => b.worth - a.worth).slice(0, MOST);
}

/** The links in a page as it is written, for a page that is not open. */
export function linksIn(page: string): Link[] {
  // What a tag says for one of its words, whichever way it is quoted. "data-base-href" is not "href".
  const said = (tag: string, word: string) => {
    const found = tag.match(new RegExp(`[\\s"']${word}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
    return (found?.[1] ?? found?.[2] ?? found?.[3] ?? "").replace(/&amp;/g, "&").trim();
  };
  return (page.match(/<link\b[^>]*>/gi) ?? []).map(tag => ({ rel: said(tag, "rel"), href: said(tag, "href"), sizes: said(tag, "sizes"), type: said(tag, "type") }));
}

/** What kind of picture some bytes are, by how they begin: only kinds a tile can show. */
function kindOf(bytes: Buffer): string {
  const begins = bytes.toString("latin1", 0, 16);
  if (begins.startsWith("\x89PNG")) return "image/png";
  if (begins.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (begins.startsWith("GIF8")) return "image/gif";
  if (begins.startsWith("RIFF") && begins.slice(8, 12) === "WEBP") return "image/webp";
  if (begins.slice(4, 12) === "ftypavif") return "image/avif";
  return /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype svg[^>]*>\s*)?<svg[\s>]/i.test(bytes.toString("utf8", 0, 2000)) ? "image/svg+xml" : "";
}

/** A fetched mark as an address that holds the whole of it, or nothing if it is not a picture a tile is better off with. */
export function asMark(bytes: Buffer): string {
  const kind = kindOf(bytes);
  if (!kind || bytes.length > HEAVY) return "";
  // A page may promise more dots than its picture has. A PNG says how wide it is in its first bytes.
  if (kind === "image/png" && bytes.length > 24 && bytes.readUInt32BE(16) < ENOUGH) return "";
  return "data:" + kind + ";base64," + bytes.toString("base64");
}

/** A site's mark at its best by way of its front page, or nothing where it has none better than a tab's. */
export async function largeMark(url: string, get: Get = fetch): Promise<string> {
  try {
    const origin = new URL(url).origin;
    if (!/^https?:/.test(origin)) return "";
    const page = await get(origin + "/", { signal: AbortSignal.timeout(6000), headers: { accept: "text/html" } });
    if (!page.ok) return "";
    const head = (await page.text()).slice(0, 300_000);
    for (const { address } of rankMarks(linksIn(head), page.url || origin + "/")) {
      const picture = await get(address, { signal: AbortSignal.timeout(6000) }).catch(() => null);
      const mark = picture?.ok ? asMark(Buffer.from(await picture.arrayBuffer())) : "";
      if (mark) return mark;
    }
    return "";
  } catch {
    return "";
  }
}
