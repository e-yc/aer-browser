// Paper ledges: what a card is about stands on a small ledge that comes out of
// the sidebar as the card opens.
//
// The sidebar is the wall (z = 0, and one unit is one CSS pixel). The eye is far
// off and almost level with the ledge, so what lies flat on the wall is drawn as
// it is, and the ledge is hardly more than a line. Everything is a sheet of the
// sidebar's own paper in one soft light, traced ray by ray: it shows by its
// shadow. It draws while something moves, gathers light for a moment once all is
// still, and then stops.
//
// Models are given as x, height above the ledge, and distance from the wall. As
// the card opens they lie flat on the wall, each in its place, and then their
// distances grow, and the shadows with them.

import type { Sky } from "../sites/types";

/** What stands there, and what is to be told of it. */
export type Subject =
  | { on: "song"; picture: string; playing: boolean }
  | { on: "film"; picture: string }
  /** How far along, from 0 to 1. */
  | { on: "flight" | "parcel"; at: number }
  /** The hour of the day, when the sun comes up and goes down, and what the sky is like. */
  | { on: "weather"; at: number; sun: [number, number]; sky: Sky };

type V3 = [number, number, number];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const by = (a: V3, n: number): V3 => [a[0] * n, a[1] * n, a[2] * n];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const within = (n: number, least = 0, most = 1) => Math.min(most, Math.max(least, n));
/** From 0 to 1 between two values, slow at both ends. */
const ease = (from: number, to: number, n: number) => (t => t * t * (3 - 2 * t))(within((n - from) / (to - from)));

// ---- the models

/** What a sheet is cut into, or printed with. */
const [FULL, TRIANGLE, DISC, ARCH, CLOUD, GABLE, MOON, ART, RECORD, EDGE, SCREEN, PARCEL, RAIN] = Array(13).keys();
/** A sheet: a corner, two sides, its cut, how pale its paper is, and two numbers for the cut. */
type Sheet = { p: V3; u: V3; v: V3; kind: number; pale: number; one: number; two: number };
const sheet = (p: V3, u: V3, v: V3, kind = FULL, pale = 0, one = 0, two = 0): Sheet => ({ p, u, v, kind, pale, one, two });
type Scene = {
  sheets: Sheet[];
  /** A picture that gives light: its corner and its sides. */
  film?: { p: V3; u: V3; v: V3 };
  /** Where the light comes from, if not from over the left shoulder. */
  key?: V3;
  /** How far the sky is covered, from 0 to 1: the light then comes from all over it. */
  dull?: number;
};
type State = Record<string, number>;
type Model<S> = {
  /** Room for it over the ledge. */
  above: number;
  /** How things stand as it comes out, given how far along it was when last seen. */
  from: (subject: S, last: number) => State;
  /** And where they go, so many seconds later. */
  to: (subject: S, age: number, now: State) => State;
  /** How quickly each gets there: stiffness and damping, and how much of it moves things by a tenth of a pixel. */
  pace?: Record<string, [number, number, number?]>;
  /** Between the ends of the ledge. */
  build: (ends: Ends, now: State, subject: S, aspect: number) => Scene;
};

const BELOW = 21; // room under the ledge for its shadow
const DEPTH = 24;
const EYE = [190, 1100]; // how high, and how far off
type Ends = [number, number];
/** The ledge. Its edge can be a line that is drawn as far as something has come. */
const ledge = ([from, to]: Ends, drawn = from) => [sheet([from, 0, 0], [to - from, 0, 0], [0, 0, DEPTH]), sheet([from, -1.3, DEPTH], [to - from, 0, 0], [0, 1.3, 0], EDGE, 0, drawn - from)];
/** One for a picture is no wider than suits a picture. */
const short = ([from, to]: Ends): Ends => (out => [from + out, to - out] as Ends)(Math.max(0, (to - from - 216) / 2));

/** Where the sun or the moon is on its way over, from 0 as it comes up to 1 as it goes down. */
export function course(hour: number, [rise, set]: [number, number]): { day: boolean; part: number } {
  const h = ((hour % 24) + 24) % 24;
  const day = h >= rise && h < set;
  return { day, part: day ? (h - rise) / (set - rise) : ((h - set + 24) % 24) / (24 - set + rise) };
}
const inSky = (sky: Sky): State => ({ cloud: sky === "clear" ? 0 : sky === "some" ? 1 : 2, rain: sky === "rain" ? 1 : 0, snow: sky === "snow" ? 1 : 0 });

const MODELS: { [K in Subject["on"]]: Model<Extract<Subject, { on: K }>> } = {
  // The sleeve leans on the wall. The record is out of it while it plays.
  song: {
    above: 74,
    from: () => ({ out: 0 }),
    to: ({ playing }, age) => ({ out: playing && age > 0.24 ? 1 : 0 }),
    build(ends, { out }) {
      const S = 58, R = 54, lean = 0.12, D = 14, x = (ends[0] + ends[1] - S) / 2 - 11 * out;
      const up: V3 = [0, Math.cos(lean), -Math.sin(lean)];
      return {
        sheets: [
          ...ledge(short(ends)),
          sheet([x, 0, D], [S, 0, 0], by(up, S), ART),
          sheet(add([x + 2 + 23 * out, 0, D - 1.4], by(up, 2)), [R, 0, 0], by(up, R), RECORD),
        ],
      };
    },
  },
  // The picture stands there and gives a little light.
  film: {
    above: 74,
    from: () => ({}),
    to: () => ({}),
    build(ends, _now, _subject, aspect) {
      const w = Math.min(116, 60 * aspect), h = w / aspect, lean = 0.06;
      const film = { p: [(ends[0] + ends[1] - w) / 2, 0.6, 13] as V3, u: [w, 0, 0] as V3, v: [0, h * Math.cos(lean), -h * Math.sin(lean)] as V3 };
      return { sheets: [...ledge(short(ends)), sheet(film.p, film.u, film.v, SCREEN)], film };
    },
  },
  // The route is an arch, and the plane is as far along it as the flight is. It is a folded dart, seen a
  // little from behind, and stands on the ledge before it leaves and once it has landed.
  flight: {
    above: 55,
    from: ({ at }, last) => ({ at: last <= at ? last : 0 }),
    to: ({ at }, age, now) => ({ at: age > 0.3 ? at : now.at }),
    pace: { at: [34, 12, 0.0005] },
    build(ends, { at: t }) {
      const x = ends[0] + 7, w = ends[1] - 7 - x, h = Math.min(33, 17 + w * 0.08), D = 4;
      // The plane keeps to the ledge at both ends of its way, and off the ground it keeps to the route.
      const along = (12 + (w - 18) * t) / w, air = ease(0, 0.1, t) * (1 - ease(0.97, 1, t));
      const climb = air * (Math.atan((4 * h * (1 - 2 * along)) / w) - 0.08), turn = 0.74, roll = 0.42;
      const c: V3 = [x + w * along, 6.6 + (h * 4 * along * (1 - along) - 4.9) * air, 13 + 3 * air];
      const onward: V3 = [Math.cos(climb), Math.sin(climb), 0], over: V3 = [-Math.sin(climb), Math.cos(climb), 0], out: V3 = [0, 0, 1];
      const ahead = sub(by(onward, Math.cos(turn)), by(out, Math.sin(turn))), aside = add(by(out, Math.cos(turn)), by(onward, Math.sin(turn)));
      const up = add(by(over, Math.cos(roll)), by(aside, Math.sin(roll))), side = sub(by(aside, Math.cos(roll)), by(over, Math.sin(roll)));
      const at = (f: number, u: number, s: number) => add(c, add(by(ahead, f), add(by(up, u), by(side, s))));
      const nose = at(17, 0, 0), keel = at(-13.5, -7.2, 0);
      const fold = (a: V3, b: V3, pale: number) => sheet(nose, sub(a, nose), sub(b, nose), TRIANGLE, pale);
      return {
        sheets: [
          ...ledge(ends),
          // It is drawn as far as the plane, which is before the end of it.
          sheet([x, 0, D], [w, 0, 0], [0, h + 1.1, 0], ARCH, 0, Math.min(t, along + 0.02), 1.1),
          fold(at(-15.5, 0, 1), at(-15.5, 2.5, 12.3), 1),
          fold(at(-15.5, 0, -1), at(-15.5, 2.5, -12.3), 0.92),
          fold(at(-15.5, 0, 1), keel, 0.45),
          fold(at(-15.5, 0, -1), keel, 0.45),
        ],
      };
    },
  },
  // The box is as far along the ledge as the parcel, and opens once it is there.
  parcel: {
    above: 40,
    from: ({ at }, last) => ({ at: last <= at ? last : 0, open: 0 }),
    to: ({ at }, age, now) => ({ at: age > 0.3 ? at : now.at, open: now.at > 0.985 ? 1 : 0 }),
    pace: { at: [34, 12, 0.0005] },
    build(ends, { at, open }) {
      const hw = 20, tall = 27, wall = 16, hx = ends[1] - 7 - hw;
      const bw = 17, bh = 12, bd = 13, z = 8, x = ends[0] + 7, bx = x + (hx - 8 - bw - x) * at;
      const flap = (from: number, way: number, turn: number) => sheet([bx, bh, from], [bw, 0, 0], [0, (bd / 2) * Math.sin(turn), (way * bd * Math.cos(turn)) / 2], PARCEL, 1);
      return {
        sheets: [
          ...ledge(ends, bx + bw / 2),
          sheet([hx, 0, 6], [hw, 0, 0], [0, tall, 0], GABLE, 0.16, wall / tall),
          sheet([bx, 0, z + bd], [bw, 0, 0], [0, bh, 0], PARCEL, 0.8),
          sheet([bx, 0, z], [0, 0, bd], [0, bh, 0], FULL, 0.8),
          sheet([bx + bw, 0, z], [0, 0, bd], [0, bh, 0], FULL, 0.8),
          sheet([bx, 0, z], [bw, 0, 0], [0, bh, 0], FULL, 0.8),
          flap(z, 1, open * 1.75),
          flap(z + bd, -1, open * 2.7),
        ],
      };
    },
  },
  // The ledge is the horizon. The sun stands over it where it is at that hour, and the light with it; at night it is the moon.
  weather: {
    above: 54,
    from: ({ at, sky }) => ({ hour: at, ...inSky(sky) }),
    to: ({ at, sky }) => ({ hour: at, ...inSky(sky) }),
    pace: { hour: [60, 15] },
    build(ends, { hour, cloud, rain, snow }, { sun }) {
      const { day, part } = course(hour, sun), covered = within(cloud - 1), w = ends[1] - ends[0], mid = (ends[0] + ends[1]) / 2;
      const a = Math.PI * (1 - part), high = Math.sin(a);
      // In a covered sky there is none.
      const r = 9 * (1 - covered), sx = mid + Math.cos(a) * (w / 2 - 20), sy = 1 + 34 * high ** 0.75;
      // One cloud keeps out of the sun's way, and of two there is one on either side.
      const clouds = [
        { x: mid + (17 - 52 * ease(0.52, 0.74, part)) * (1 - covered) - 56 * covered, y: 25 + 4 * covered, z: 19, w: 54, h: 12, there: within(cloud) },
        { x: mid + 14, y: 21, z: 14, w: 43, h: 10, there: covered },
      ].filter(({ there }) => there > 0.02);
      return {
        key: [(sx - mid) / 110, 0.3 + high * 0.42, 1],
        dull: covered,
        sheets: [
          ...ledge(ends),
          ...(r > 0.3 ? [sheet([sx - r, sy - r, 10], [2 * r, 0, 0], [0, 2 * r, 0], day ? DISC : MOON, 1, (r - sy) / (2 * r))] : []),
          // They are let down from above, and what falls hangs from them.
          ...clouds.flatMap(({ x, y, z, w, h, there }) => [
            sheet([x, y + 40 * (1 - there), z], [w, 0, 0], [0, h, 0], CLOUD, 0.22),
            ...[0, 1, 2, 3].flatMap(n => {
              const at: V3 = [x + w * (0.26 + 0.18 * n), y - (n % 2 ? 5 : 2), z];
              return [
                ...(rain > 0.02 ? [sheet(at, [0.9, 0, 0], [-1.6 * rain, -7 * rain, 0], RAIN)] : []),
                ...(snow > 0.02 ? [sheet(add(at, [-1.2 * snow, -4, 0]), [2.4 * snow, 0, 0], [0, 2.4 * snow, 0], DISC, 1)] : []),
              ];
            }),
          ]),
        ],
      };
    },
  },
};
const modelOf = (subject: Subject) => MODELS[subject.on] as unknown as Model<Subject>;
/** How much a card grows by it. */
export const tallOf = (subject: Subject) => modelOf(subject).above + BELOW;
const TALLEST = BELOW + Math.max(...Object.values(MODELS).map(model => model.above));

// ---- the light, by day and by night

type Light = {
  /** The wall, the paper of the ledge and that of the things on it, a line, and a faint one. */
  ground: V3; card: V3; pale: V3; ink: V3; faint: V3;
  /** How much of it comes from all over the sky, how wide the rest is, how bright a picture is in it, and how much light a film gives. */
  sky: number; soft: number; picture: number; film: number;
};
const linear = (c: V3) => c.map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as V3;
/** What there is on a ground of this colour, given as the shell gives its own: so much white over it, or so much ink. */
function lightOn(ground: V3, dark: boolean): Light {
  const over = (what: V3, much: number) => linear(ground.map((v, i) => v + (what[i] - v) * much) as V3);
  const white: V3 = [1, 1, 1], ink: V3 = dark ? [0.93, 0.95, 0.96] : [0.086, 0.098, 0.106];
  return dark
    ? { ground: linear(ground), card: over(white, 0.105), pale: over(white, 0.74), ink: over(ink, 0.88), faint: over(ink, 0.3), sky: 0.5, soft: 0.42, picture: 0.85, film: 1 }
    : { ground: linear(ground), card: over(white, 0.12), pale: over(white, 0.9), ink: over(ink, 0.88), faint: over(ink, 0.22), sky: 0.67, soft: 0.42, picture: 1, film: 0.45 };
}
let light = lightOn([0.918, 0.929, 0.929], false);
/** The colour of the sidebar, which is the wall the ledges come out of, and whether it is a dark one. */
export function lightLedges(ground: string, dark: boolean) {
  const pen = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;
  pen.fillStyle = ground;
  pen.fillRect(0, 0, 1, 1);
  const [r, g, b] = pen.getImageData(0, 0, 1, 1).data;
  light = lightOn([r / 255, g / 255, b / 255], dark);
  for (const stage of stages) stage.afresh();
}

// ---- how it is drawn

const MAX = 30;
const VERTEX = `#version 300 es
in vec2 at; void main() { gl_Position = vec4(at, 0., 1.); }`;
const COMMON = `#version 300 es
precision highp float;
precision highp int;
const int MAX = ${MAX};
const float TAU = 6.28318531;
uniform vec4 P[MAX], N[MAX], A[MAX], B[MAX], Q[MAX];
uniform int count, spp, first;
uniform vec2 view;
uniform float crease, dpr, keep;
uniform vec3 eye, key, wall, card, pale, ink, faint;
uniform float soft, skyE, keyE, artE;
uniform vec3 filmP, filmU, filmV;
uniform float filmE;
uniform sampler2D art, past;
out vec4 o;

uint mixed(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }
float part(uint x) { return float(x >> 8) / 16777216.; }
uint pixel; float turn;
vec2 pair(int use, vec2 step) {
  uint s = mixed(pixel + uint(use) * 0x9e3779b9U);
  return fract(vec2(part(s), part(mixed(s + 77U))) + turn * step);
}
vec2 loose(int use) {
  uint s = mixed(pixel + uint(use) * 0x9e3779b9U + uint(turn) * 0x51ed270bU);
  return vec2(part(s), part(mixed(s + 77U)));
}

/* A bar with round ends, from one place to another. */
float bar(vec2 p, float from, float to, float y, float r) { return length(p - vec2(clamp(p.x, from + r, to - r), y)) - r; }

/* Where there is paper: every shape is cut from a sheet. */
bool cut(int k, float a, float b, vec4 q) {
  if (k == ${TRIANGLE}) return a + b <= 1.;
  if ((k == ${DISC} || k == ${MOON}) && b < q.z) return false; /* gone down behind the ledge */
  if (k == ${DISC} || k == ${RECORD}) { vec2 d = vec2(a, b) - .5; return dot(d, d) < .25; }
  if (k == ${MOON}) { vec2 d = vec2(a, b) - .5, e = d - vec2(.2, .12); return dot(d, d) < .25 && dot(e, e) > .17; }
  if (k == ${ARCH}) {
    float top = q.y - q.w, y = b * q.y - q.w * .5, f = 4. * a * (1. - a) * top;
    float slope = 4. * (1. - 2. * a) * top / q.x;
    return abs(y - f) < q.w * .5 * sqrt(1. + slope * slope);
  }
  if (k == ${CLOUD}) {
    /* One bar drawn out to the left and one to the right, run together, as clouds are on a painted screen. */
    vec2 p = vec2(a, b) * q.xy; float r = q.y * .27;
    float low = bar(p, q.x * .22, q.x, r, r), high = bar(p, 0., q.x * .7, q.y - r, r);
    float h = clamp(.5 + .5 * (high - low) / 3., 0., 1.);
    return mix(high, low, h) - 3. * h * (1. - h) < 0.;
  }
  if (k == ${GABLE}) return b < q.z + (1. - q.z) * (1. - abs(a * 2. - 1.)) && !(abs(a - .5) < .17 && b < .40);
  return true;
}

float nearest(vec3 from, vec3 way, out int id, out vec2 ab) {
  float best = 1e9; id = -2; ab = vec2(0.);
  if (way.z < -1e-5) { best = -from.z / way.z; id = -1; if (best < 1e-3) { best = 1e9; id = -2; } }
  for (int i = 0; i < count; i++) {
    float den = dot(way, N[i].xyz);
    if (abs(den) < 1e-7) continue;
    float t = dot(P[i].xyz - from, N[i].xyz) / den;
    if (t < 1e-3 || t >= best) continue;
    vec3 w = from + way * t - P[i].xyz;
    float a = dot(w, A[i].xyz), b = dot(w, B[i].xyz);
    if (a < 0. || b < 0. || a > 1. || b > 1. || !cut(int(P[i].w), a, b, Q[i])) continue;
    best = t; id = i; ab = vec2(a, b);
  }
  return best;
}
bool blocked(vec3 from, vec3 way) {
  for (int i = 0; i < count; i++) {
    float den = dot(way, N[i].xyz);
    if (abs(den) < 1e-7) continue;
    float t = dot(P[i].xyz - from, N[i].xyz) / den;
    if (t < 1e-3) continue;
    vec3 w = from + way * t - P[i].xyz;
    float a = dot(w, A[i].xyz), b = dot(w, B[i].xyz);
    if (a < 0. || b < 0. || a > 1. || b > 1. || !cut(int(P[i].w), a, b, Q[i])) continue;
    return true;
  }
  return false;
}

void basis(vec3 n, out vec3 s, out vec3 t) {
  s = normalize(abs(n.y) < .9 ? cross(vec3(0., 1., 0.), n) : cross(vec3(1., 0., 0.), n));
  t = cross(n, s);
}

/* What a sheet is printed with, how much light goes through it, and how open its print is to the light. */
void skin(int id, vec2 ab, out vec3 rho, out float thin, out float open) {
  int k = int(P[id].w); vec4 q = Q[id];
  rho = mix(card, pale, N[id].w); thin = .1; open = 1.;
  if (k == ${ART}) { rho = textureLod(art, vec2(ab.x, 1. - ab.y), .6).rgb; thin = 0.; open = artE; }
  else if (k == ${RECORD}) {
    vec2 d = (ab - .5) * 2.; float r = length(d); thin = 0.; open = artE;
    rho = vec3(.020);
    if (abs(r - .56) < .007 || abs(r - .74) < .007 || r > .965) rho = vec3(.042);
    if (r < .43) rho = vec3(.013);
    if (r < .36) {
      rho = textureLod(art, vec2(.5, .5), 9.).rgb * 1.1;
      if (abs(d.y) < .022 && d.x > .1 && d.x < .28) rho *= .12;
    }
    if (r < .045) rho = vec3(.5);
  }
  else if (k == ${ARCH} && ab.x < q.z || k == ${EDGE} && ab.x * q.x < q.z) { rho = ink; thin = 0.; open = artE; }
  else if (k == ${ARCH}) rho = mix(card, pale, .45);
  else if (k == ${PARCEL}) { if (abs(ab.x - .5) < .03) rho = mix(rho, faint, .5); }
  else if (k == ${RAIN}) { rho = faint; thin = 0.; }
}

vec3 path(vec3 from, vec3 way, out bool paper) {
  vec3 sum = vec3(0.), rest = vec3(1.); paper = false;
  for (int k = 0; k < 3; k++) {
    int id; vec2 ab;
    float t = nearest(from, way, id, ab);
    if (k == 0) paper = id >= 0;
    if (id == -2) { sum += rest * (k == 1 && !paper ? 2. : 1.) * skyE * (1. + .35 * way.y); break; }
    vec3 p = from + way * t;
    vec3 n = id < 0 ? vec3(0., 0., 1.) : normalize(N[id].xyz);
    if (dot(n, way) > 0.) n = -n;
    vec3 rho = wall; float thin = 0., open = 1.;
    if (id >= 0) skin(id, ab, rho, thin, open);
    if (id >= 0 && int(P[id].w) == ${SCREEN}) break; /* what shines is added after, and exactly */
    rest *= rho;

    vec2 r = k == 0 ? pair(1, vec2(.72573, .652186)) : loose(10 + k);
    vec3 s, c; basis(key, s, c);
    float w = soft * sqrt(r.x);
    vec3 l = normalize(key + w * (cos(TAU * r.y) * s + sin(TAU * r.y) * c));
    float facing = dot(n, l), got = facing > 0. ? facing : -facing * thin;
    if (got > 0. && !blocked(p + n * (facing > 0. ? .05 : -.05), l)) sum += rest * open * keyE * got;

    vec2 b = k == 0 ? pair(2, vec2(.586087, .526691)) : loose(30 + k);
    basis(n, s, c);
    float q = sqrt(b.x);
    way = normalize(s * q * cos(TAU * b.y) + c * q * sin(TAU * b.y) + n * sqrt(1. - b.x));
    from = p + n * .05;
    rest *= open * (k == 0 && id < 0 ? .5 : 1.);
  }
  return sum;
}
`;
// Light is gathered from frame to frame, and beside it how much of each pixel is paper.
const TRACE = COMMON + `
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  pixel = mixed(uint(px.x) + 4099U * uint(px.y));
  vec4 sum = vec4(0.);
  for (int i = 0; i < spp; i++) {
    turn = float(first + i);
    vec2 at = (gl_FragCoord.xy - .5 + pair(0, vec2(.7548777, .5698403))) / dpr;
    bool paper;
    vec3 got = path(eye, normalize(vec3(at.x, at.y - (view.y - crease), 0.) - eye), paper);
    sum += vec4(min(got, vec3(6.)), paper ? 1. : 0.);
  }
  o = (keep > 0. ? texelFetch(past, px, 0) * keep : vec4(0.)) + sum;
}`;
// A picture's own light, cell by cell: exact, so there is nothing to gather. Some
// of it goes through the paper it is on, and reaches the wall behind.
const GLOW = COMMON + `
void main() {
  vec3 sum = vec3(0.), fn = cross(filmU, filmV); float area = length(fn); fn /= area;
  for (int i = 0; i < 4; i++) {
    vec2 j = vec2(i & 1, i >> 1) * .5 + vec2(.25) + (vec2(i >> 1, i & 1) - .5) * .25;
    vec2 at = (gl_FragCoord.xy - .5 + j) / dpr;
    vec3 way = normalize(vec3(at.x, at.y - (view.y - crease), 0.) - eye);
    int id; vec2 ab;
    float t = nearest(eye, way, id, ab);
    if (id >= 0 && int(P[id].w) == ${SCREEN}) { sum += textureLod(art, vec2(ab.x, 1. - ab.y), .4).rgb; continue; }
    vec3 p = eye + way * t, n = id < 0 ? vec3(0., 0., 1.) : normalize(N[id].xyz);
    if (dot(n, way) > 0.) n = -n;
    vec3 got = vec3(0.);
    for (int y = 0; y < 5; y++) for (int x = 0; x < 8; x++) {
      vec2 f = (vec2(x, y) + .5) / vec2(8., 5.);
      vec3 l = filmP + filmU * f.x + filmV * f.y - p;
      float d2 = dot(l, l); l /= sqrt(d2);
      float s = -dot(fn, l);
      got += textureLod(art, vec2(f.x, 1. - f.y), 5.4).rgb * max(0., dot(n, l)) * (s > 0. ? s : -.75 * s) / (d2 + area / 40.);
    }
    sum += (id < 0 ? wall : mix(card, pale, N[id].w)) * got * filmE * area / (40. * 3.14159265);
  }
  o = vec4(sum / 4., 1.);
}`;
// What is seen lies on the sidebar, which may be a pane of glass: paper covers
// it, a shadow darkens it and a film lights it. The bare wall is left as it is,
// and so it is where a shadow is only a breath.
const SHOW = `#version 300 es
precision highp float;
uniform sampler2D sum, film; uniform vec2 view; uniform float dpr, base, count, lit; uniform vec3 ground; out vec4 o;
vec3 shown(vec3 c) { c = clamp(c, 0., 1.); return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); }
float most(vec3 v) { return max(max(v.r, v.g), v.b); }
/* Shade on the wall is smooth, so its grain is evened out among the neighbours that are about as dark. */
vec4 next(ivec2 px) { return texelFetch(sum, clamp(px, ivec2(0), textureSize(sum, 0) - 1), 0) / count; }
vec3 even(ivec2 px, vec3 own) {
  vec4 near = vec4(0.), all = vec4(0.);
  for (int i = 0; i < 9; i++) { vec4 t = next(px + ivec2(i % 3, i / 3) - 1); if (t.a == 0.) near += vec4(t.rgb, 1.); }
  float apart = (.012 + .4 / sqrt(count)) * most(ground);
  for (int i = 0; i < 49; i++) {
    ivec2 to = ivec2(i % 7, i / 7) - 3;
    vec4 t = next(px + to);
    float d = most(abs(t.rgb - near.rgb / near.a)) / apart;
    if (t.a == 0.) all += vec4(t.rgb, 1.) * exp(-d * d - float(to.x * to.x + to.y * to.y) / 9.);
  }
  return all.a > 0. ? all.rgb / all.a : own;
}
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy - vec2(0., base));
  vec4 s = texelFetch(sum, px, 0) / count;
  if (s.a == 0.) s.rgb = even(px, s.rgb);
  vec2 p = vec2(px) / dpr, rim = min(p, view - p);
  float keep = smoothstep(0., 6., rim.x) * smoothstep(0., 6., rim.y), wide = smoothstep(0., 30., rim.x) * smoothstep(0., 12., rim.y);
  vec3 g = shown(ground), c = shown(s.rgb + (lit > 0. ? texelFetch(film, px, 0).rgb : vec3(0.)));
  float shade = 1. - most(c / max(g, 1e-3));
  c = mix(g, c, mix(wide * (shade > 0. ? smoothstep(.012, .085, shade) : 1.), 1., s.a));
  float a = clamp(max(s.a, max(most(1. - c / max(g, 1e-3)), most((c - g) / max(1. - g, 1e-3)))), 0., 1.);
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  o = clamp(vec4(c - g * (1. - a), a) * keep + (n - .5) / 255., 0., 1.);
}`;

type Program = { id: WebGLProgram; at: (name: string) => WebGLUniformLocation | null };
type Target = { texture: WebGLTexture; frame: WebGLFramebuffer };
type Shop = {
  canvas: OffscreenCanvas; gl: WebGL2RenderingContext; trace: Program; glow: Program; show: Program; done: () => boolean;
  /** Tells how long the chip took over something, a few frames later. What it has been asked, if anything. */
  timer: { TIME_ELAPSED_EXT: number } | null; asked?: { query: WebGLQuery; samples: number };
};
// One place where all of them are drawn, which every ledge gets its picture
// from: so there is only one of it to make ready, however many cards there are.
let shop: Shop | null | undefined;
let allowed = true;
/** Whether cards may stand on them at all, which is the person's to say. */
export const allowLedges = (on: boolean) => void (allowed = on);

function openShop(): Shop | null {
  const canvas = new OffscreenCanvas(1, 1);
  // Without a graphics chip this would be slow work, and the flat card does as well.
  const gl = canvas.getContext("webgl2", { antialias: false, depth: false, powerPreference: "low-power", failIfMajorPerformanceCaveat: true });
  if (!gl?.getExtension("EXT_color_buffer_float")) return null;
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const programs: WebGLProgram[] = [];
  const make = (text: string): Program => {
    const id = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, text]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(id, shader);
    }
    gl.bindAttribLocation(id, 0, "at");
    gl.linkProgram(id);
    programs.push(id);
    const known = new Map<string, WebGLUniformLocation | null>();
    return { id, at: name => (known.has(name) || known.set(name, gl.getUniformLocation(id, name)), known.get(name)!) };
  };
  const made: Shop = {
    canvas,
    gl,
    timer: gl.getExtension("EXT_disjoint_timer_query_webgl2"),
    trace: make(TRACE),
    glow: make(GLOW),
    show: make(SHOW),
    done() {
      // To ask how it went is to wait for it, so first whether it is over.
      if (parallel && !programs.every(id => gl.getProgramParameter(id, parallel.COMPLETION_STATUS_KHR))) return false;
      if (gl.isContextLost() || !programs.every(id => gl.getProgramParameter(id, gl.LINK_STATUS))) return (shop = null), false;
      made.done = () => true;
      return true;
    },
  };
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  // The graphics chip was reset, or is needed elsewhere. The next card to open finds a new place.
  canvas.addEventListener("webglcontextlost", () => {
    if (shop === made) shop = undefined;
    for (const stage of [...stages]) if (stage.shop === made) stage.close();
  });
  return made;
}
/** Has everything made ready, which takes a moment, and says whether it is. */
export function ledgesReady(): boolean {
  if (!allowed) return false;
  if (shop === undefined) shop = openShop();
  return !!shop?.done();
}

// ---- one ledge

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
class Spring {
  to: number;
  v = 0;
  constructor(
    public x: number,
    private stiff = 110,
    private damp = 19,
    readonly tenth = 0.002,
  ) {
    this.to = x;
  }
  step(dt: number) {
    if (calm()) return void ((this.x = this.to), (this.v = 0));
    for (let n = Math.ceil(dt / 0.004), h = dt / n; n > 0; n--) {
      this.v += (this.stiff * (this.to - this.x) - this.damp * this.v) * h;
      this.x += this.v * h;
    }
    if (Math.abs(this.to - this.x) < this.tenth && Math.abs(this.v) < this.tenth * 10) (this.x = this.to), (this.v = 0);
  }
}

// A picture as it is printed: a sleeve is square, and a film as wide as it is.
const prints = new Map<string, Promise<OffscreenCanvas | null>>();
function printOf(address: string, square: boolean): Promise<OffscreenCanvas | null> {
  const key = (square ? "sleeve " : "film ") + address;
  const known = prints.get(key);
  if (known) return known;
  const print = (async () => {
    const picture = new Image();
    picture.src = address;
    await picture.decode();
    const { naturalWidth: w, naturalHeight: h } = picture;
    const aspect = square ? 1 : hasBars(picture) ? 16 / 9 : within(w / h, 0.5, 2.4);
    const canvas = new OffscreenCanvas(square ? 512 : 384, Math.round(square ? 512 : 384 / aspect));
    const scale = Math.max(canvas.width / w, canvas.height / h);
    const pen = canvas.getContext("2d")!;
    pen.imageSmoothingQuality = "high";
    pen.drawImage(picture, (canvas.width - w * scale) / 2, (canvas.height - h * scale) / 2, w * scale, h * scale);
    return canvas;
  })().catch(() => null);
  prints.set(key, print);
  if (prints.size > 6) prints.delete(prints.keys().next().value!);
  return print;
}
/** Many a site gives a wide film's picture as 4 by 3, with a black bar over it and one under. */
function hasBars(picture: HTMLImageElement) {
  if (Math.abs(picture.naturalWidth / picture.naturalHeight - 4 / 3) > 0.02) return false;
  const pen = new OffscreenCanvas(16, 24).getContext("2d", { willReadFrequently: true })!;
  pen.drawImage(picture, 0, 0, 16, 24);
  return [0, 22].every(y => pen.getImageData(0, y, 16, 2).data.every((value, i) => i % 4 === 3 || value < 24));
}

const FLAT = 0.06; // of its depth, which it keeps when it has gone in
const MOST = 320; // samples for each pixel, after which more would not be seen
const stages = new Set<Stage>();
const lastSeen = new Map<string, number>(); // how far along each thing was
// For each pixel and frame, as many as the chip draws in the time it may spend on them: the page
// beside it, a film say, has to be drawn in the same frame.
const SPEND = 7; // of the 16.7 ms there are
let samplesEach = 8;

/** A ledge in its card, from when it comes out until it has gone in. */
export class Stage {
  shop: Shop;
  private out = new Spring(FLAT, 150, 19, 0.008);
  private look = [new Spring(0, 130, 22, 4), new Spring(0, 130, 22, 4)];
  private springs: Record<string, Spring> = {};
  private open = false;
  private awake = false;
  private age = 0; // seconds since it was told to open, or to close
  private taken = 0; // samples, ever
  private samples = 0; // that the picture is worth
  private stood: number[] = []; // where things were in it
  private W: number;
  private ends: Ends;
  private dpr = Math.min(2, devicePixelRatio || 1);
  private targets: Target[];
  private art: WebGLTexture;
  private printed = "";
  private aspect = 16 / 9;

  constructor(
    private canvas: HTMLCanvasElement,
    private of: string,
    private subject: Subject,
  ) {
    const { gl } = (this.shop = shop!);
    this.W = canvas.parentElement!.clientWidth;
    // As wide as the words under it, which begin and end as far in as it reaches out of their box.
    const { marginLeft, marginRight } = getComputedStyle(canvas.parentElement!);
    const [left, right] = [marginLeft, marginRight].map(margin => -parseFloat(margin) || 24);
    this.ends = [left, this.W - right];
    canvas.style.cssText = `width:${this.W}px;height:${TALLEST}px`;
    const [width, height] = [this.W, tallOf(subject)].map(side => Math.round(side * this.dpr));
    this.targets = Array.from({ length: subject.on === "film" ? 3 : 2 }, () => {
      const texture = gl.createTexture()!, frame = gl.createFramebuffer()!;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, height);
      for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, side, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      return { texture, frame };
    });
    this.art = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.art);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([150, 150, 150, 255]));
    const model = modelOf(subject);
    for (const [name, x] of Object.entries(model.from(subject, lastSeen.get(of) ?? 0))) this.springs[name] = new Spring(x, ...(model.pace?.[name] ?? []));
    stages.add(this);
    this.tell(subject);
    this.turn(true);
  }

  /** What there is to say of it now. */
  tell(subject: Subject) {
    this.subject = subject;
    if ("picture" in subject && subject.picture !== this.printed) {
      this.printed = subject.picture;
      void printOf(subject.picture, subject.on === "song").then(print => {
        if (!print || this.closed || this.printed !== subject.picture) return;
        const { gl } = this.shop;
        gl.bindTexture(gl.TEXTURE_2D, this.art);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, print);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
        this.aspect = print.width / print.height;
        this.afresh();
      });
    }
    this.wake();
  }
  /** Has it come out, or go in. */
  turn(open: boolean) {
    if (this.open !== open) this.age = 0;
    this.open = open;
    this.out.to = open ? 1 : FLAT;
    if (!open) this.look.forEach(spring => (spring.to = 0));
    this.wake();
  }
  /** The eye goes a little with the pointer: from -1 to 1, across and up. */
  facing(x: number, y: number) {
    if (calm() || !this.open) return;
    const to = [within(x, -1) * 150, within(y, -1) * 70];
    if (this.look.every((spring, n) => spring.to === to[n])) return;
    this.look.forEach((spring, n) => (spring.to = to[n]));
    this.wake();
  }
  wake() {
    if (this.closed) return;
    this.awake = true;
    startClock();
  }
  /** Draws it anew, whatever has been drawn of it so far. */
  afresh() {
    this.stood = [];
    this.wake();
  }
  /** Draws the next moment of it. False when there is no more to come until it is woken. */
  step(dt: number): boolean {
    if (!this.awake) return false;
    this.age += dt;
    // The card opens first.
    if (!this.open || this.age > 0.05 || calm()) this.out.step(dt);
    const to = modelOf(this.subject).to(this.subject, calm() ? Infinity : this.age, this.state);
    for (const [name, spring] of Object.entries(this.springs)) spring.to = to[name];
    for (const spring of [...this.look, ...Object.values(this.springs)]) spring.step(dt);
    const more = this.draw();
    if (!this.open && (this.age > 0.5 || calm())) return this.close(), false;
    // What is still to set out does so in its first moments.
    return (this.awake = more || this.age < 0.4);
  }
  close() {
    if (!stages.delete(this)) return;
    if (this.springs.at) {
      lastSeen.delete(this.of);
      lastSeen.set(this.of, this.springs.at.x);
      if (lastSeen.size > 60) lastSeen.delete(lastSeen.keys().next().value!);
    }
    const { gl } = this.shop;
    for (const { texture, frame } of this.targets) gl.deleteTexture(texture), gl.deleteFramebuffer(frame);
    gl.deleteTexture(this.art);
    this.canvas.getContext("bitmaprenderer")!.transferFromImageBitmap(null);
  }
  get closed() {
    return !stages.has(this);
  }
  private get state(): State {
    return Object.fromEntries(Object.entries(this.springs).map(([name, spring]) => [name, spring.x]));
  }

  private draw(): boolean {
    const { W, dpr, subject, state, shop } = this, { gl } = shop, model = modelOf(subject), tall = tallOf(subject);
    const look = this.look.map(spring => spring.x);
    // How far things have gone since the last picture, in tenths of a pixel.
    const springs = [this.out, ...this.look, ...Object.values(this.springs)];
    const gone = Math.max(...springs.map(({ x, tenth }, n) => Math.abs(x - (this.stood[n] ?? Infinity)) / tenth));
    if (!gone && this.samples >= MOST) return false;
    this.stood = springs.map(({ x }) => x);
    // What was gathered before goes on counting, and the less the further they have gone. So shadows are
    // clean while things creep to their places and the pointer moves, for a third of a pixel's smear.
    const kept = gone ? Math.min(this.samples, MOST / 4) * within(1 - gone / 3) : this.samples;

    const { sheets, film, key = [-0.42, 0.62, 1] as V3, dull = 0 } = model.build(this.ends, state, subject, this.aspect);
    const place = ([x, h, d]: V3): V3 => [x, h, d * this.out.x];
    const data = Object.fromEntries(["P", "N", "A", "B", "Q"].map(name => [name, new Float32Array(MAX * 4)]));
    sheets.slice(0, MAX).forEach((each, i) => {
      const u = place(each.u), v = place(each.v), n = cross(u, v), nn = Math.max(1e-9, dot(n, n));
      data.P.set([...place(each.p), each.kind], i * 4);
      data.N.set([...n, each.pale], i * 4);
      data.A.set([...by(cross(v, n), 1 / nn), 0], i * 4);
      data.B.set([...by(cross(n, u), 1 / nn), 0], i * 4);
      data.Q.set([Math.hypot(...each.u), Math.hypot(...each.v), each.one, each.two], i * 4);
    });
    const towards = by(key, 1 / Math.hypot(...key));
    const soft = light.soft + (0.8 - light.soft) * dull, sky = light.sky + (0.68 - light.sky) * dull;
    // What of such a light falls on the bare wall, which is to keep its own colour.
    const falls = (towards[2] * 2 * (Math.sqrt(1 + soft * soft) - 1)) / (soft * soft);
    const run = ({ id, at }: Program, target: Target) => {
      gl.useProgram(id);
      for (const [name, values] of Object.entries(data)) gl.uniform4fv(at(name), values);
      for (const [name, value] of Object.entries({ count: Math.min(MAX, sheets.length), spp: samplesEach, first: this.taken % 4096, art: 0, past: 1 })) gl.uniform1i(at(name), value);
      for (const [name, value] of Object.entries({
        crease: model.above, dpr, soft, keep: this.samples ? kept / this.samples : 0,
        keyE: (1 - sky) / falls, skyE: sky, artE: light.picture, filmE: light.film,
      })) gl.uniform1f(at(name), value);
      for (const [name, value] of Object.entries({
        eye: [W / 2 + look[0], EYE[0] + look[1], EYE[1]], key: towards, wall: light.ground, card: light.card, pale: light.pale, ink: light.ink, faint: light.faint,
        ...(film && { filmP: place(film.p), filmU: place(film.u), filmV: place(film.v) }),
      })) gl.uniform3fv(at(name), value);
      gl.uniform2f(at("view"), W, tall);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.art);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.targets[0].texture);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const [width, height] = [W, tall].map(side => Math.round(side * dpr)), whole = Math.round(TALLEST * dpr);
    gl.viewport(0, 0, width, height);
    if (film && gone) run(shop.glow, this.targets[2]);
    const { timer, asked } = shop;
    if (asked && gl.getQueryParameter(asked.query, gl.QUERY_RESULT_AVAILABLE)) {
      const took = Math.max(0.1, gl.getQueryParameter(asked.query, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(asked.query);
      shop.asked = undefined;
      samplesEach = within(Math.round((samplesEach + (asked.samples * SPEND) / took) / 2), 2, 32);
    }
    const query = timer && !shop.asked && gl.createQuery();
    if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
    run(shop.trace, this.targets[1]);
    if (query) gl.endQuery(timer.TIME_ELAPSED_EXT), (shop.asked = { query, samples: samplesEach });
    [this.targets[0], this.targets[1]] = [this.targets[1], this.targets[0]];
    this.taken += samplesEach;
    this.samples = kept + samplesEach;

    if (shop.canvas.width !== width || shop.canvas.height !== whole) (shop.canvas.width = width), (shop.canvas.height = whole);
    const { id, at } = shop.show;
    gl.useProgram(id);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, whole - height, width, height);
    for (const [name, texture, unit] of [["sum", this.targets[0].texture, 1], ["film", film ? this.targets[2].texture : null, 2]] as const) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(at(name), unit);
    }
    for (const [name, value] of Object.entries({ lit: film ? 1 : 0, dpr, base: whole - height, count: this.samples })) gl.uniform1f(at(name), value);
    gl.uniform2f(at("view"), W, tall);
    gl.uniform3fv(at("ground"), light.ground);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
    // Reset in the middle of it, the chip has no picture to give, and this ledge is about to go.
    if (gl.isContextLost()) return false;
    this.canvas.getContext("bitmaprenderer")!.transferFromImageBitmap(shop.canvas.transferToImageBitmap());
    return true;
  }
}

// One clock for all of them, which stops when nothing is left to draw.
let ticking = 0;
let last = 0; // when it last ticked, or 0 as it is started
function startClock() {
  if (ticking) return;
  last = 0;
  ticking = requestAnimationFrame(tick);
}
function tick(now: number) {
  ticking = 0; // first, as a picture can fail: the chip may be reset in the middle of it
  // The pointer is heard once a frame has begun, and its first tick is in that same frame. Were no
  // time to pass in it nothing would move, and what does not move is at rest.
  const gap = last ? now - last : 16;
  last = now;
  let more = false;
  for (const stage of [...stages]) more = stage.step(Math.min(0.05, gap / 1000)) || more;
  if (more) ticking = requestAnimationFrame(tick);
}
