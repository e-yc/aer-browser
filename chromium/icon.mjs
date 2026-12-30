// Draws Aer.app's icon and makes chromium/aer.icns from it.
//
//   node chromium/icon.mjs                  writes chromium/aer-icon.svg, the drawing at its full size
//   node chromium/icon.mjs <a browser>      also draws every size with that Chromium or Chrome, and makes the icns
//
// The icon is the line of air at the edge of the world, seen by day and from inside the air: a sky that pales
// toward the edge, the edge the brightest thing in it, and above it the faint second line that lies over the first.
// Nothing in it is black. A small icon is not the large one made smaller: its line is drawn bolder, or at sixteen
// points there would be no line at all.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

// The drawing is made on a square of 512, and the tile in it is where Apple's own grid has it.
const TILE = `x="50" y="50" width="412" height="412" rx="92.7"`;
// A soft edge is worked out over the whole square, so that no glow is cut off in a box around what throws it.
const WHOLE = `x="-100" y="-100" width="712" height="712"`;
const soft = (id, by) => `<filter id="${id}" filterUnits="userSpaceOnUse" ${WHOLE}><feGaussianBlur stdDeviation="${by}"/></filter>`;
const stops = list => list.map(([at, colour, alpha]) => `<stop offset="${at}" stop-color="${colour}"${alpha === undefined ? "" : ` stop-opacity="${alpha}"`}/>`).join("");

// The world lies low, so that there is more sky than ground: its edge is two thirds of the way down the tile.
const WORLD = { x: 256, y: 772, r: 424 };
// The colours of the air from the edge outwards, and of what lies under the edge from the edge downwards.
const SKY = [[0, "#f6fbff"], [16, "#d9ecfd"], [56, "#a9d0f7"], [130, "#72acec"], [240, "#4487de"], [340, "#2f72d2"]];
const GROUND = [[0, "#eaf4fe"], [12, "#cbe2f9"], [50, "#a3caf2"], [120, "#84b3ea"]];

/** The icon as an SVG on a square of 512. weight says how many times bolder the line is, for an icon shown small. */
function drawing(weight = 1) {
  const { x, y, r } = WORLD;
  // How far it is from the edge to the corner of the tile that is farthest above it.
  const far = Math.hypot(Math.max(x - 50, 462 - x), y - 50) - r + 4;
  const up = SKY.map(([out, colour]) => [Math.min(1, (r + out) / (r + far)).toFixed(5), colour]);
  const down = [...GROUND].reverse().map(([depth, colour]) => [((r - depth) / r).toFixed(5), colour]);
  // The glow widens with the line, but less than the line does.
  const wide = 1 + (weight - 1) * 0.3;
  const ring = (out, width, colour, strength, more = "") => `<circle cx="${x}" cy="${y}" r="${r + out}" fill="none" stroke="${colour}" stroke-width="${width}" opacity="${strength}" ${more}/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 512 512">
  <defs>
    <clipPath id="tile"><rect ${TILE}/></clipPath>
    <radialGradient id="sky" gradientUnits="userSpaceOnUse" cx="${x}" cy="${y}" r="${r + far}">${stops(up)}</radialGradient>
    <radialGradient id="ground" gradientUnits="userSpaceOnUse" cx="${x}" cy="${y}" r="${r}">${stops(down)}</radialGradient>
    <!-- The edge is brightest in the middle and less so toward the sides. -->
    <radialGradient id="fall" gradientUnits="userSpaceOnUse" cx="${x}" cy="${y - r}" r="300">${stops([[0, "#fff"], [0.4, "#c4c4c4"], [1, "#808080"]])}</radialGradient>
    <mask id="lit" maskUnits="userSpaceOnUse" ${WHOLE}><rect ${WHOLE} fill="url(#fall)"/></mask>
    ${soft("far", 28 * wide)}${soft("near", 8 * wide)}${soft("cast", 5.5)}
    <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="11"/><feColorMatrix type="saturate" values="0"/></filter>
    <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">${stops([[0, "#fff", 0.85], [0.3, "#fff", 0.15], [0.7, "#0b2a55", 0.02], [1, "#0b2a55", 0.2]])}</linearGradient>
  </defs>
  <!-- The shadow the tile throws on whatever it lies on. -->
  <rect ${TILE} fill="#0c1518" opacity="0.28" filter="url(#cast)" transform="translate(0 5)"/>
  <g style="isolation:isolate">
    <g clip-path="url(#tile)">
      <rect x="50" y="50" width="412" height="412" fill="url(#sky)"/>
      <circle cx="${x}" cy="${y}" r="${r}" fill="url(#ground)"/>
      ${ring(8 * wide, 64 * wide, "#fff", 0.6, `filter="url(#far)" mask="url(#lit)"`)}
      ${ring(2 * wide, 18 * wide, "#fff", 0.95, `filter="url(#near)" mask="url(#lit)"`)}
      ${ring(48 * wide, 1.6 * Math.sqrt(weight), "#fff", 0.45, `mask="url(#lit)"`)}
      ${ring(0, 3.2 * weight, "#fff", 1)}
    </g>
    <!-- A little grain, light along the top of the tile, and a hairline all round, which a pale tile needs on a pale desktop. -->
    <rect ${TILE} filter="url(#grain)" opacity="0.07" style="mix-blend-mode:overlay" clip-path="url(#tile)"/>
    <rect x="50.5" y="50.5" width="411" height="411" rx="92.2" fill="none" stroke="#123a6a" stroke-opacity="0.1"/>
    <rect x="51.4" y="51.4" width="409.2" height="409.2" rx="91.3" fill="none" stroke="url(#rim)" stroke-width="2"/>
  </g>
</svg>
`;
}

// The sizes an icns holds, in pixels, and how bold the line is at each.
const SIZES = [[16, 5], [32, 3], [64, 1.6], [128, 1], [256, 1], [512, 1], [1024, 1]];
// The names an iconset gives them: a size in points, once as it is and once for a screen of twice the dots.
const NAMED = [["16x16", 16], ["16x16@2x", 32], ["32x32", 32], ["32x32@2x", 64], ["128x128", 128], ["128x128@2x", 256], ["256x256", 256], ["256x256@2x", 512], ["512x512", 512], ["512x512@2x", 1024]];

writeFileSync(join(here, "aer-icon.svg"), `<!-- Aer.app's icon: the line of air at the edge of the world, by day. chromium/icon.mjs draws it, and makes chromium/aer.icns from it. -->\n` + drawing());
console.log("chromium/aer-icon.svg is drawn.");

const browser = process.argv[2];
if (browser) {
  const work = mkdtempSync(join(tmpdir(), "aer-icon-"));
  try {
    // A page draws each size onto a canvas of exactly that many dots and writes the pictures into itself,
    // and the browser is asked for the page as it then stands.
    const page = join(work, "sizes.html");
    writeFileSync(page, `<!doctype html><meta charset="utf-8"><pre id="made"></pre><script>
const sizes = ${JSON.stringify(SIZES.map(([size, weight]) => [size, Buffer.from(drawing(weight)).toString("base64")]))};
Promise.all(sizes.map(([size, svg]) => new Promise((done, failed) => {
  const picture = new Image();
  picture.onload = () => { const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size }); canvas.getContext("2d").drawImage(picture, 0, 0, size, size); done([size, canvas.toDataURL("image/png")]); };
  picture.onerror = () => failed(new Error("The drawing of " + size + " could not be read."));
  picture.src = "data:image/svg+xml;base64," + svg;
}))).then(all => { document.getElementById("made").textContent = JSON.stringify(all); }, why => { document.getElementById("made").textContent = JSON.stringify({ failed: String(why) }); });
</script>`);
    const dom = execFileSync(browser, ["--headless=new", `--user-data-dir=${join(work, "profile")}`, "--force-device-scale-factor=1", "--virtual-time-budget=20000", "--dump-dom", pathToFileURL(page).href], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
    const made = JSON.parse((/<pre id="made">([^<]*)<\/pre>/.exec(dom)?.[1] ?? "null").replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
    if (!Array.isArray(made)) throw new Error(made?.failed ?? "The browser drew nothing.");
    const pictures = new Map(made.map(([size, url]) => [size, Buffer.from(url.slice(url.indexOf(",") + 1), "base64")]));
    const set = join(work, "aer.iconset");
    mkdirSync(set);
    for (const [name, size] of NAMED) writeFileSync(join(set, `icon_${name}.png`), pictures.get(size));
    if (process.platform === "darwin") {
      execFileSync("iconutil", ["-c", "icns", "-o", join(here, "aer.icns"), set]);
      console.log("chromium/aer.icns is made, of " + NAMED.length + " pictures.");
    } else console.log("An icns is made on a Mac only.");
    // Kept beside the script's caller when asked for, to be looked at: AER_ICON_PICTURES names a folder.
    if (process.env.AER_ICON_PICTURES) { mkdirSync(process.env.AER_ICON_PICTURES, { recursive: true }); for (const [size, bytes] of pictures) writeFileSync(join(process.env.AER_ICON_PICTURES, size + ".png"), bytes); }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
