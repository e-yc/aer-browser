// What is for sale: its price on the tab, so several can be compared from the
// sidebar, and for an auction the time that is left. Most shops describe their
// goods for search engines in one common way, and that is read first.
import type { Report, Site } from "./types";
import { $, $$, amount, at, bare, consult, figure, meta, money, runner, things, tools, use, wait, words } from "./kit";

type Goods = { name: string; value: number; text: string; picture?: string; stock?: string; rating?: string; from?: boolean };

const IN_STOCK: Record<string, string> = { InStock: "in stock", OutOfStock: "sold out", SoldOut: "sold out", PreOrder: "to pre-order", BackOrder: "on back order", LimitedAvailability: "few left", Discontinued: "discontinued", OnlineOnly: "online only" };
const url = (value: any): string => (typeof value === "string" ? value : Array.isArray(value) ? url(value[0]) : value?.url ? url(value.url) : value?.contentUrl ?? "");

function described(): Goods | null {
  const all = things("Product", "ProductGroup", "IndividualProduct", "ProductModel", "Vehicle", "Car");
  // A page that lists many things is not about any one of them, so the goods
  // must go by the page's own name, or be the only ones there.
  const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const titles = [words($("h1")), meta("og:title"), document.title].map(plain).filter(t => t.length > 3);
  const named = all.filter(p => {
    const name = plain(String(p.name ?? "")).slice(0, 60);
    return name.length > 3 && titles.some(t => t.includes(name) || name.includes(t));
  });
  const goods = named.find(p => p["@type"] === "ProductGroup") ?? named[0] ?? (new Set(all.map(p => p.name)).size === 1 ? all[0] : null);
  if (!goods) return null;
  const offers = [goods.offers ?? [goods.hasVariant ?? []].flat().map((v: any) => v?.offers)].flat(3).filter(Boolean);
  const here = offers.find((o: any) => url(o.url) && location.href.startsWith(url(o.url))) ?? null;
  const inFull = (o: any) => [o.priceSpecification].flat()[0];
  const currencyOf = (o: any): string | undefined => o.priceCurrency ?? inFull(o)?.priceCurrency;
  const priced = offers.map((o: any) => ({ o, value: figure(o.price ?? o.lowPrice ?? inFull(o)?.price, currencyOf(o)) })).filter((p: any) => p.value > 0);
  const best = priced.find((p: any) => p.o === here) ?? priced.sort((a: any, b: any) => a.value - b.value)[0];
  if (!best) return null;
  const currency = currencyOf(best.o);
  const several = !here && (new Set(priced.map((p: any) => p.value)).size > 1 || (best.o.highPrice && Number(best.o.highPrice) > best.value));
  return { name: String(goods.name), value: best.value, text: money(best.value, currency), from: !!several, picture: url(goods.image) || meta("og:image"), stock: IN_STOCK[String(best.o.availability ?? "").split("/").pop()!], rating: goods.aggregateRating?.ratingValue ? String(goods.aggregateRating.ratingValue).slice(0, 4) : undefined };
}

// Shops that keep to words of their own.
const OWN: { at: (url: URL) => boolean; path: RegExp; name: string; price: string; picture: string; stock?: string; rating?: string }[] = [
  { at: url => /(^|\.)amazon\.[a-z.]{2,6}$/.test(url.hostname), path: /\/(dp|gp\/product|gp\/aw\/d)\//, name: "#productTitle, #title", price: "#corePrice_feature_div .a-offscreen, #corePriceDisplay_desktop_feature_div .a-offscreen, #apex_desktop .a-price .a-offscreen, #price", picture: "#landingImage, #imgBlkFront", stock: "#availability span", rating: "#acrPopover .a-icon-alt" },
  { at: at("bestbuy.com"), path: /\.p$|\/product\/|\/site\//, name: "h1", price: '[data-testid="price-block-customer-price"], [data-testid="customer-price"], .priceView-customer-price span', picture: '[data-testid="hero-image"] img, .primary-image' },
  { at: at("target.com"), path: /\/p\//, name: '[data-test="product-title"], h1', price: '[data-test="product-price"]', picture: '[data-test="image-gallery-item-0"] img' },
  { at: at("walmart.com"), path: /\/ip\//, name: "h1", price: '[itemprop="price"], [data-testid="price-wrap"]', picture: '[data-testid="hero-image-container"] img' },
  { at: at("store.steampowered.com"), path: /^\/app\//, name: "#appHubAppName", price: ".game_area_purchase_game .discount_final_price, .game_area_purchase_game .game_purchase_price", picture: ".game_header_image_full" },
  { at: at("zillow.com"), path: /\/homedetails\//, name: 'h1, [data-testid="bdp-building-address"]', price: '[data-testid="price"]', picture: '[data-testid="hollywood-gallery-images-tile-list"] img, picture img' },
  { at: at("etsy.com"), path: /\/listing\//, name: "h1", price: '[data-selector="price-only"], [data-buy-box-region="price"] p', picture: "[data-carousel-first-image], .image-carousel-container img" },
  { at: at("aliexpress.com", "aliexpress.us"), path: /\/item\//, name: "h1", price: '[class*="price-default--current"], .product-price-value', picture: '[class*="magnifier--image"]' },
];
function ownWords(): Goods | null {
  const here = new URL(location.href);
  const shop = OWN.find(s => s.at(here) && s.path.test(here.pathname));
  const price = shop && $$(shop.price).map(e => words(e, 40).match(/(?:[A-Z]{0,3}\s?[$€£¥₹]\s?\d[\d.,]*|\d[\d.,\s]*\s?(?:€|zł|kr|USD|EUR))/)?.[0] ?? "").find(text => amount(text) > 0);
  if (!shop || !price) return null;
  const image = $<HTMLImageElement>(shop.picture);
  return { name: words($(shop.name)), value: amount(price), text: price.trim(), picture: image?.src || meta("og:image"), stock: shop.stock ? words($(shop.stock), 40).toLowerCase().replace(/\.$/, "") || undefined : undefined, rating: shop.rating ? words($(shop.rating)).match(/[\d.,]+/)?.[0] : undefined };
}

/** The same goods by the same name, however the person came to them. */
export function place(address: string, canonical = ""): string {
  const here = new URL(address);
  const host = here.hostname.replace(/^www\./, "");
  const asin = here.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/)?.[1];
  if (asin) return host + "/dp/" + asin;
  if (/(^|\.)ebay\./.test(host) || OWN.some(s => s.at(here) && s.path.test(here.pathname))) {
    // The number counts, and the words beside it change with the seller's mind. So does the size or colour, where the address says which.
    const number = here.pathname.match(/\/(listing|itm|item|ip|app)\/(?:[^/]*\D[^/]*\/)?(\d+)/);
    const choice = [...here.searchParams].filter(([name, value]) => value && /^(var|variation\d|sku_?id|preselect)$/i.test(name)).map(pair => pair.join("="));
    return host + (number ? "/" + number[1] + "/" + number[2] : here.pathname) + (choice.length ? "?" + choice.sort().join("&") : "");
  }
  // Some shops name the goods in the path, and what follows it is noise; for
  // others it is all in what follows. The address a page gives as its own
  // tells which of that counts. Where the page is at another one, all does.
  const own = canonical && new URL(canonical, here);
  if (own && own.pathname.replace(/\/$/, "") === here.pathname.replace(/\/$/, "")) for (const name of [...here.searchParams.keys()]) if (name !== "variant" && !own.searchParams.has(name)) here.searchParams.delete(name);
  return bare(here.href);
}
const placeHere = () => place(location.href, $<HTMLLinkElement>('link[rel="canonical"]')?.href);

// What is in the cart, where the shop itself offers to say. The many shops
// that Shopify runs all do it alike. It is asked for when the page opens, and
// again a moment after the person has pressed something there.
type Cart = { item_count?: number; total_price?: { display?: string } | null; line_items?: { quantity?: number; line_price?: { display?: string } | null; item?: { title?: string; variant_title?: string; url?: string } }[] };
let cart: Cart | null = null;
let askedAt = 0;
let pressedAt = 0;
async function inCart(): Promise<Cart | null> {
  if (/checkout/i.test(location.pathname) || !(await tools()).some(t => t.name === "get_cart" && t.reads)) return null;
  const first = !askedAt;
  if (first) addEventListener("click", () => (pressedAt = Date.now()), true);
  if (first || pressedAt > askedAt) {
    askedAt = Date.now();
    const asking = wait(first ? 0 : 1200)
      .then(() => consult("get_cart"))
      .then(got => {
        cart = got;
        if (!first) runner.again();
      })
      .catch(() => {});
    if (first) await asking;
  }
  return cart?.item_count ? cart : null;
}

export const shop: Site = {
  name: "Shop",
  // Any page may be a shop's. One that is not says nothing, once, and is not watched.
  at: () => true,
  async read(): Promise<Report | null> {
    const goods = ownWords() ?? described();
    const cart = await inCart();
    const held = cart && [cart.item_count + (cart.item_count === 1 ? " thing" : " things"), cart.total_price?.display].filter(Boolean).join(", ");
    const checkout = cart ? { acts: [{ id: "checkout", name: "Check out", go: true }] } : {};
    if (goods?.name) {
      const lines: [string, string][] = [["Price", (goods.from ? "from " : "") + goods.text]];
      if (goods.stock) lines.push(["Stock", goods.stock]);
      if (goods.rating) lines.push(["Rating", goods.rating]);
      if (held) lines.push(["Cart", held]);
      return { site: "Shop", light: true, tag: goods.text, picture: goods.picture, lines, price: { of: placeHere(), value: goods.value, text: goods.text }, ...checkout };
    }
    if (!cart || !held) return null;
    // Away from the goods themselves, the cart is what there is to go back for.
    return {
      site: "Shop",
      light: true,
      tag: cart.item_count + " in cart",
      lines: [["Cart", held]],
      items: (cart.line_items ?? []).slice(0, 5).map((line, i) => ({
        id: String(i),
        title: line.item?.title ?? "",
        sub: [(line.quantity ?? 1) > 1 ? line.quantity + " of them" : "", line.item?.variant_title?.replace(/^Default Title$/, ""), line.line_price?.display].filter(Boolean).join(", "),
        url: line.item?.url,
      })),
      ...checkout,
    };
  },
  acts: { checkout: () => use("proceed_to_checkout").then(() => {}) },
};

const UNIT: Record<string, number> = { d: 86400000, h: 3600000, m: 60000, s: 1000 };
const left = (text: string) => [...text.matchAll(/(\d+)\s*(d|h|m|s)/gi)].reduce((sum, [, n, unit]) => sum + Number(n) * UNIT[unit.toLowerCase()], 0);

export const ebay: Site = {
  name: "eBay",
  at: url => /(^|\.)ebay\.[a-z.]{2,6}$/.test(url.hostname) && /\/itm\//.test(url.pathname),
  every: 30000,
  read() {
    const name = words($(".x-item-title__mainTitle, h1"), 90);
    const price = words($('.x-price-primary, [data-testid="x-price-primary"]'), 40).match(/[^\d]{0,6}\d[\d.,]*/)?.[0].replace(/^\s*US\s*(?=\$)/, "").trim() ?? "";
    if (!name || !price) return shop.read();
    const bids = words($('[data-testid="x-bid-count"], .x-bid-count'), 30);
    const timer = $('[data-testid="x-end-time"], .ux-timer');
    const ms = timer && bids ? left(words(timer, 60)) : 0;
    const until = ms ? Math.round((Date.now() + ms) / 60000) * 60000 : 0;
    const picture = $<HTMLImageElement>(".ux-image-carousel-item.active img, .ux-image-carousel-item img")?.src || meta("og:image");
    return {
      site: "eBay",
      light: true,
      tag: price,
      picture,
      lines: [[bids ? "Bid" : "Price", price], ...(bids ? ([["Bids", bids.replace(/\s*bids?/i, "")]] as [string, string][]) : []), ...(until ? ([["Ends", new Date(until).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })]] as [string, string][]) : [])],
      // An auction is worth a place at the foot of the sidebar in its last hour.
      ...(until && ms < 3600000 ? { live: { title: name, until, sub: price } } : bids ? {} : { price: { of: placeHere(), value: amount(price), text: price } }),
    };
  },
};
