// What lies behind the page a new tab opens on: a picture of a place, far out of
// focus. Water and shore, a wood in the haze, dunes, heather, snow. There is one
// kind of place for each colour a space can have, so the picture belongs to the
// space it is seen in, and every day shows another spot of it.
//
// No photograph is kept or fetched for it. The graphics chip paints it once, as
// large as the page, and again when the page, the day or the colour changes.
// Nothing in it moves. It is dark enough everywhere for white writing.

/** A colour by its lightness, its strength and its hue, as CSS's oklch() has them. */
export type Tone = [number, number, number];
export type Place = {
  /** The colour of the space. */
  tint: Tone;
  dark: boolean;
  /** Dark with the colour taken out. */
  black: boolean;
  /** Which day it is: one number for each. */
  day: number;
};

/** The colour of a space, read from the way CSS writes it: #rrggbb, or oklch(l c h). */
export function toneOf(colour: string): Tone {
  const written = /oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(colour);
  if (written) return [Number(written[1]), Number(written[2]), Number(written[3])];
  const [r, g, b] = [1, 3, 5].map(at => parseInt(colour.slice(at, at + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const b2 = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(a, b2), ((Math.atan2(b2, a) * 180) / Math.PI + 360) % 360];
}

// A kind of place: the hue of the spaces it suits, and its colours from the
// deepest to the palest, then the colour of what else is there (sand by the
// water, sun on the leaves), and of what catches the light.
type Kind = { hue: number; deep: Tone; body: Tone; pale: Tone; other: Tone; light: Tone };
const KINDS: Kind[] = [
  // A shore from above.
  { hue: 235, deep: [0.33, 0.065, 222], body: [0.5, 0.085, 208], pale: [0.69, 0.075, 196], other: [0.56, 0.085, 62], light: [0.9, 0.02, 200] },
  // A wood in the haze.
  { hue: 150, deep: [0.29, 0.055, 165], body: [0.44, 0.075, 152], pale: [0.62, 0.075, 138], other: [0.64, 0.09, 98], light: [0.86, 0.04, 120] },
  // Blossom.
  { hue: 20, deep: [0.36, 0.07, 352], body: [0.54, 0.09, 8], pale: [0.73, 0.07, 22], other: [0.7, 0.085, 62], light: [0.92, 0.025, 30] },
  // Dunes.
  { hue: 90, deep: [0.37, 0.055, 48], body: [0.55, 0.075, 68], pale: [0.73, 0.075, 82], other: [0.48, 0.06, 252], light: [0.91, 0.035, 86] },
  // Heather at dusk.
  { hue: 295, deep: [0.32, 0.06, 292], body: [0.48, 0.075, 300], pale: [0.68, 0.065, 312], other: [0.68, 0.07, 32], light: [0.9, 0.03, 305] },
  // The sea after sunset.
  { hue: 265, deep: [0.29, 0.065, 266], body: [0.45, 0.08, 272], pale: [0.64, 0.075, 312], other: [0.72, 0.085, 54], light: [0.9, 0.04, 60] },
  // A canyon.
  { hue: 65, deep: [0.35, 0.065, 32], body: [0.53, 0.085, 46], pale: [0.71, 0.08, 66], other: [0.5, 0.06, 242], light: [0.92, 0.032, 72] },
  // A lagoon.
  { hue: 180, deep: [0.32, 0.065, 196], body: [0.5, 0.085, 184], pale: [0.72, 0.075, 172], other: [0.68, 0.08, 96], light: [0.92, 0.025, 172] },
  // A moor.
  { hue: 335, deep: [0.33, 0.055, 328], body: [0.49, 0.07, 338], pale: [0.69, 0.06, 350], other: [0.56, 0.06, 272], light: [0.9, 0.028, 342] },
];
// Snow and rock, for a space with hardly any colour.
const PLAIN: Kind = { hue: 0, deep: [0.32, 0.015, 252], body: [0.48, 0.02, 244], pale: [0.68, 0.018, 236], other: [0.58, 0.03, 72], light: [0.92, 0.008, 240] };

/** The colours of the place a space's colour stands for, as dark as the window is. */
export function coloursOf({ tint: [, strength, hue], dark, black }: Place) {
  const between = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
  const kind = strength < 0.012 ? PLAIN : KINDS.reduce((best, each) => (between(each.hue, hue) < between(best.hue, hue) ? each : best));
  // At night the same place, with less light on it. In black, with no colour either.
  const seen = ([l, c, h]: Tone): Tone => [l * (black ? 0.55 : dark ? 0.74 : 1), black ? 0 : c * (dark ? 0.9 : 1), h];
  return { deep: seen(kind.deep), body: seen(kind.body), pale: seen(kind.pale), other: seen(kind.other), light: seen(kind.light) };
}

/** A colour as CSS writes it. */
export const written = ([l, c, h]: Tone) => `oklch(${l.toFixed(3)} ${c.toFixed(3)} ${h.toFixed(1)})`;

const lab = ([l, c, h]: Tone) => [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)];

const DRAWN = `
precision highp float;
uniform vec2 size;
uniform vec3 deep, body, pale, other, light;
uniform float day;

float chance(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float cloud(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(chance(i), chance(i + vec2(1.0, 0.0)), f.x), mix(chance(i + vec2(0.0, 1.0)), chance(i + vec2(1.0, 1.0)), f.x), f.y);
}
// Out of focus: there is nothing small in it.
float clouds(vec2 p) {
  float sum = 0.0, part = 0.5;
  for (int i = 0; i < 3; i++) {
    sum += part * cloud(p);
    p = mat2(0.8, 0.6, -0.6, 0.8) * p * 1.9 + 11.0;
    part *= 0.5;
  }
  return sum / 0.875;
}
// From the colour as the eye measures it to what the screen is given.
vec3 shown(vec3 c) {
  float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  l = l * l * l; m = m * m * m; s = s * s * s;
  vec3 lit = clamp(vec3(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s), 0.0, 1.0);
  return mix(12.92 * lit, 1.055 * pow(lit, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, lit));
}

void main() {
  // The same shapes whatever the shape of the window: measured by its height, from its middle.
  vec2 at = (gl_FragCoord.xy - 0.5 * size) / size.y;
  // Each day another spot, seen from another side.
  float turn = day * 2.399;
  vec2 p = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * at + vec2(day * 3.17, day * 1.93);

  // The lie of the land: slow shapes, bent by slower ones, as a shore or a ridge is.
  vec2 bend = vec2(clouds(p * 0.85 + 3.1), clouds(p * 0.85 + vec2(7.7, 1.3)));
  vec2 more = vec2(clouds(p * 1.05 + 2.2 * bend + vec2(1.7, 9.2)), clouds(p * 1.05 + 2.2 * bend + vec2(8.3, 2.8)));
  float lie = clouds(p * 0.95 + 1.9 * more);
  // And one side of the picture is the other thing: the land by the water.
  vec2 side = vec2(cos(turn * 1.7 + 1.0), sin(turn * 1.7 + 1.0));
  float land = dot(at, side) * 0.62 + 0.5 + (lie - 0.5) * 0.75;

  vec3 c = mix(deep, body, smoothstep(0.24, 0.52, lie));
  c = mix(c, pale, smoothstep(0.5, 0.78, lie) * 0.9);
  c = mix(c, other, smoothstep(0.74, 0.98, land) * 0.92);
  // What catches the light lies where the two meet, and in streaks out from there.
  float edge = 1.0 - smoothstep(0.0, 0.11, abs(land - 0.78));
  float streak = smoothstep(0.52, 0.86, clouds(p * 1.5 + 2.6 * bend + 5.0)) * smoothstep(0.35, 0.8, land);
  c = mix(c, light, clamp(edge * 0.42 + streak * 0.34, 0.0, 0.6));
  // Darker towards the corners, as a lens leaves them, and never so pale that white would not show.
  c.x *= 1.0 - 0.16 * smoothstep(0.35, 1.05, length(at * vec2(0.8, 1.0)));
  c.x = min(c.x, 0.8);

  vec3 rgb = shown(c);
  // A little grain, which also keeps so slow a change of colour from showing in steps.
  rgb += (chance(gl_FragCoord.xy + 0.37) + chance(gl_FragCoord.xy * 1.7 + 11.0) - 1.0) * 0.012;
  gl_FragColor = vec4(rgb, 1.0);
}`;

type Kept = { gl: WebGLRenderingContext; places: Record<string, WebGLUniformLocation | null> };
const kept = new WeakMap<HTMLCanvasElement, Kept | null>();
const NAMES = ["deep", "body", "pale", "other", "light"] as const;

function prepare(canvas: HTMLCanvasElement): Kept | null {
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: "low-power" });
  if (!gl) return null;
  const part = (kind: number, text: string) => {
    const made = gl.createShader(kind)!;
    gl.shaderSource(made, text);
    gl.compileShader(made);
    return made;
  };
  const program = gl.createProgram()!;
  gl.attachShader(program, part(gl.VERTEX_SHADER, "attribute vec2 corner; void main() { gl_Position = vec4(corner, 0.0, 1.0); }"));
  gl.attachShader(program, part(gl.FRAGMENT_SHADER, DRAWN));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  // One triangle that covers the picture.
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "corner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  const places: Kept["places"] = {};
  for (const name of ["size", "day", ...NAMES]) places[name] = gl.getUniformLocation(program, name);
  return { gl, places };
}

/** Paints the place into a canvas of the size the canvas has. It says whether it could: without a graphics chip there is no picture. */
export function paintBackdrop(canvas: HTMLCanvasElement, place: Place): boolean {
  let made = kept.get(canvas);
  // A chip that was reset gives the canvas a new start.
  if (made === undefined || made?.gl.isContextLost()) {
    made = prepare(canvas);
    kept.set(canvas, made);
  }
  if (!made) return false;
  const { gl, places } = made;
  const colours = coloursOf(place);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.uniform2f(places.size, canvas.width, canvas.height);
  for (const name of NAMES) gl.uniform3fv(places[name], lab(colours[name]));
  // Small enough to keep its fractions on a chip that counts in few digits.
  gl.uniform1f(places.day, (place.day % 613) * 0.37);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  return !gl.isContextLost();
}
