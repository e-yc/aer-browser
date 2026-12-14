import { app } from "electron";
import * as fs from "node:fs";
import * as path from "node:path";

// A hot update replaces Aer's own code (everything build.mjs writes to dist)
// without reinstalling the app. `npm run hot-update` puts a build in the folder
// below; boot.ts starts the newest one that fits the installed app.

// A build's number on the machine that built it, and a fingerprint of the
// modules it was built against: an update only fits an app with the same ones.
export type Build = { stamp: string; number: number; base: string };

export const hotDir = () => path.join(app.getPath("userData"), "hot");
export const hotFile = (name: string) => path.join(hotDir(), name);
export const payloadDir = (build: Build) => hotFile("b" + build.number);

export function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

// build.mjs writes this beside every main.js, so it describes the code that asks.
export const thisBuild = () => readJson<Build>(path.join(__dirname, "build.json"));

// An update that has started this many times without confirming is given up on,
// so a broken one cannot keep the app from opening.
export const MAX_TRIES = 2;
export function triesOf(build: Build) {
  const tried = readJson<{ number: number; tries: number }>(hotFile("starting.json"));
  return tried?.number === build.number ? tried.tries : 0;
}
// Only the running build's own mark is cleared: the installed build starting
// after a broken update must leave that update marked as given up on.
export function confirmStarted() {
  const running = thisBuild();
  if (running && triesOf(running)) fs.rm(hotFile("starting.json"), { force: true }, () => {});
}

// Tells the shell when a newer build has been published while this one runs.
// Nothing restarts by itself: terminals and agents in tabs would be lost.
export function watchForUpdate(ready: (stamp: string) => void) {
  const running = thisBuild();
  if (!app.isPackaged || !running) return;
  let told = 0;
  const check = () => {
    const next = readJson<Build>(hotFile("current.json"));
    if (!next || next.base !== running.base || next.number <= running.number || next.number === told || triesOf(next) >= MAX_TRIES) return;
    told = next.number;
    ready(next.stamp);
  };
  try {
    fs.watch(hotDir(), check);
  } catch {
    // No hot folder: this app was not started by boot.ts.
  }
}
