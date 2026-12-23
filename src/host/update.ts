import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as zlib from "node:zlib";

// Live updates for the Chromium build. An installed Aer is three things: the
// browser, a Node runtime with a small fixed starter (boot.ts), and Aer's own
// code (the host and the shell). Only the last changes often, so only it is
// updated: `npm run publish:live` signs it and puts it on GitHub, every
// running Aer fetches it, and the starter runs the newest one that fits. What
// is done with one while Aer runs is in builds.ts.

// A build's number, which says when it was made (build-number.mjs), and the
// generation of package it needs: the browser and runtime it was made to run on.
// `hot` is one laid out on this machine by hand (chromium/hot-update.mjs).
export type Build = { stamp: string; number: number; base: string; generation: number; hot?: boolean };
export type Manifest = Build & { file: string; sha256: string; signature: string };

// Updates are trusted by this signature alone, not by where they came from.
// The other half of the key never leaves the machine that publishes.
export const PUBLIC_KEY = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAWgfdA5ZKmRorg2Jc9X7VfaPHI0NxB/0xPSt+tZ62oxQ=\n-----END PUBLIC KEY-----\n";
export const signedText = (m: { number: number; generation: number; sha256: string }) => [m.number, m.generation, m.sha256].join("|");

const FEED = "https://github.com/e-yc/aer-browser/releases/download/live/";

/** Where this person's Aer keeps what it has: profile, updates and the rest. */
export const dataDir = () =>
  process.env.AER_DATA ??
  (process.platform === "win32"
    ? path.join(process.env.LOCALAPPDATA ?? os.homedir(), "Aer")
    : process.platform === "darwin"
      ? path.join(os.homedir(), "Library", "Application Support", "Aer")
      : path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share"), "aer"));
export const updatesDir = () => path.join(dataDir(), "updates");
export const updateFile = (name: string) => path.join(updatesDir(), name);
export const payloadDir = (build: { number: number }) => updateFile("b" + build.number);

export function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

// One Aer runs at a time. Any other that is started hands over what it was
// given, to open a link say, and goes; it is to leave alone what is in use.
const RUNNING = "running.json";
export function sayRunning() {
  fs.mkdirSync(updatesDir(), { recursive: true });
  fs.writeFileSync(updateFile(RUNNING), JSON.stringify({ pid: process.pid, generation: readJson<Build>(path.join(__dirname, "build.json"))?.generation }));
}
export const sayGone = () => readJson<{ pid: number }>(updateFile(RUNNING))?.pid === process.pid && fs.rmSync(updateFile(RUNNING), { force: true });
export function isRunning() {
  const other = readJson<{ pid: number }>(updateFile(RUNNING));
  try {
    return !!other && process.kill(other.pid, 0);
  } catch {
    return false;
  }
}
/** Starts Aer anew, once this one is gone. */
export function startAgain() {
  const launcher = process.env.AER_LAUNCHER;
  if (!launcher) return;
  const [program, ...given] = launcher.endsWith(".app") ? ["open", "-n", launcher] : [launcher];
  spawn(program, given, { detached: true, stdio: "ignore" }).unref();
}

// An update that has started this many times without confirming is given up
// on, so a broken one cannot keep Aer from opening.
export const MAX_TRIES = 2;
export function triesOf(build: { number: number }) {
  const tried = readJson<{ number: number; tries: number }>(updateFile("starting.json"));
  return tried?.number === build.number ? tried.tries : 0;
}
/** Not to be started again. */
export const giveUpOn = (build: { number: number }) => fs.writeFileSync(updateFile("starting.json"), JSON.stringify({ number: build.number, tries: MAX_TRIES }));
/** The running build came up: it is no longer on trial. */
export function confirmStarted(running: Build) {
  if (triesOf(running)) fs.rm(updateFile("starting.json"), { force: true }, () => {});
}

/** Has the starter run this one of the updates on disk. */
export function startWith(build: Build) {
  fs.writeFileSync(updateFile("current.json.partial"), JSON.stringify(build));
  fs.renameSync(updateFile("current.json.partial"), updateFile("current.json"));
}

/** The newest update on disk that fits and has not been given up on, if it is newer than the given build. */
export function waiting(than: Build): Build | null {
  const next = readJson<Build>(updateFile("current.json"));
  return next && next.generation === than.generation && next.number > than.number && triesOf(next) < MAX_TRIES && fs.existsSync(path.join(payloadDir(next), "host.cjs")) ? next : null;
}

/**
 * Ask whether a newer build has been published, and if so fetch it, check it
 * and lay it out for the starter. Answers the build that is ready, or null.
 */
export async function fetchUpdate(running: Build): Promise<Build | null> {
  const feed = process.env.AER_UPDATE_URL ?? FEED;
  const reply = await fetch(feed + "aer-update.json", { cache: "no-store" });
  if (!reply.ok) return waiting(running);
  const m = (await reply.json()) as Manifest;
  if (!Number.isInteger(m?.number) || !Number.isInteger(m.generation) || typeof m.sha256 !== "string" || typeof m.signature !== "string" || !/^[\w.-]+$/.test(String(m.file))) throw new Error("the update's description is not in order");
  if (m.generation !== running.generation || m.number <= running.number) return waiting(running);
  const have = waiting(running);
  if (have && have.number >= m.number) return have;
  if (triesOf(m) >= MAX_TRIES) return have;
  if (!crypto.verify(null, Buffer.from(signedText(m)), PUBLIC_KEY, Buffer.from(m.signature, "base64"))) throw new Error("the update is not signed by Aer's key");

  const packed = Buffer.from(await (await fetch(feed + m.file, { cache: "no-store" })).arrayBuffer());
  if (crypto.createHash("sha256").update(packed).digest("hex") !== m.sha256) throw new Error("the update is not the file that was signed");
  const { files } = JSON.parse(zlib.gunzipSync(packed).toString("utf8")) as { files: Record<string, string> };

  // Laid out aside and renamed, so the starter never sees half an update.
  const dir = payloadDir(m);
  const partial = dir + ".partial";
  fs.rmSync(partial, { recursive: true, force: true });
  for (const [name, body] of Object.entries(files)) {
    const to = path.resolve(partial, name);
    if (!to.startsWith(path.resolve(partial) + path.sep)) throw new Error("the update names a file outside itself");
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, Buffer.from(body, "base64"));
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(partial, dir);
  const build: Build = { stamp: String(m.stamp), number: m.number, base: String(m.base), generation: m.generation };
  startWith(build);
  return build;
}
