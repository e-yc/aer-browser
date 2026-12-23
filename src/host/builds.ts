import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { type Files, filesIn } from "./shell-copy";
import { type Build, confirmStarted, fetchUpdate, giveUpOn, payloadDir, readJson, startWith, updateFile, updatesDir, waiting } from "./update";

// Newer builds, while Aer runs. Most changes are to what the shell draws or to
// the sites' cards. A build with nothing else new in it is put in the place of
// the one that runs: the shell's page is loaded anew, and tabs, terminals and
// agents stay as they are. One with another host needs a restart.
//
// A build that was published waits until the person says so. One laid out on this
// machine by hand (chromium/hot-update.mjs) is there to be looked at, and is put
// in place at once. A restart ends whatever runs in the terminals, so that is
// left to the person either way.

type Around = {
  cdp: (method: string, params?: object, session?: string) => Promise<any>;
  listeners: Set<(method: string, params: any, session?: string) => void>;
  /** The session with the shell's page, while there is one. */
  shell: () => string | undefined;
  /** Runs something in it. */
  ask: (expression: string) => Promise<any>;
  tell: (channel: string, payload: unknown) => void;
  /** Keeps back what it is to be told only once, and then tells it. */
  hold: (on: boolean) => void;
  /** Where the shell is read from, and a way to put other files there, if they can be. */
  files: { dir: string; put: ((files: Files) => void) | null };
  /** Has the pages go on with another program (src/sites). */
  use: (program: string) => Promise<void>;
  restart: () => void;
  /** Whether the updates laid out on this machine are for this Aer, and whether it asks for those that are published. */
  watches: boolean;
  fetches: boolean;
};

const LATE = 10_000;
const pause = (ms: number) => new Promise<void>(done => setTimeout(done, ms));

// What cannot be exchanged under a running host: itself, and the small programs
// that others have been told the way to.
function fixedPart(dir: string) {
  const sum = crypto.createHash("sha256");
  try {
    for (const name of ["host.cjs", "aer-cli.cjs", "aer-mcp.cjs"]) sum.update(name).update(fs.readFileSync(path.join(dir, name)));
  } catch {
    return "";
  }
  return sum.digest("hex");
}

export function buildLayer({ cdp, listeners, shell, ask, tell, hold, files, use, restart, watches, fetches }: Around) {
  // What runs: the build this host is from, or one that has been put in its place since.
  let running = readJson<Build>(path.join(__dirname, "build.json"));
  const fixed = fixedPart(__dirname);
  let offered: { build: Build; inPlace: boolean } | null = null;
  const offer = () => offered && tell("update:ready", { stamp: offered.build.stamp, restart: !offered.inPlace });

  // ---- one shell after another

  // A page of the shell's has begun, and is not up yet.
  let begun = true;
  // What the last one kept nowhere else, for the next.
  let left: unknown = null;
  let arrived: (() => void) | null = null;

  /** Loads the shell's page anew, and is done when the shell is up. */
  const reload = () =>
    new Promise<void>((done, fail) => {
      const end = (error?: Error) => {
        clearTimeout(timer);
        listeners.delete(hear);
        arrived = null;
        if (error) fail(error);
        else done();
      };
      let timer = setTimeout(end, LATE, new Error("it was not up after " + LATE / 1000 + " seconds"));
      let flawed = false;
      // What goes wrong as it starts is most likely why, should it not come up.
      const hear = (method: string, params: any, session?: string) => {
        if (session !== shell()) return;
        if (method !== "Runtime.exceptionThrown" || flawed) return;
        flawed = true;
        const { exception, text } = params.exceptionDetails;
        clearTimeout(timer);
        timer = setTimeout(end, 1500, new Error(String(exception?.description ?? exception?.value ?? text).split("\n")[0]));
      };
      listeners.add(hear);
      arrived = end;
      cdp("Page.reload", { ignoreCache: true }, shell()).catch(end);
    });
  async function put(next: Files) {
    for (let tries = 1; ; tries++) {
      try {
        return files.put!(next);
      } catch (error) {
        // On Windows a file cannot be replaced in the moment it is being read.
        if (tries === 5) throw error;
        await pause(60);
      }
    }
  }

  // ---- one build after another

  async function fits(build: Build) {
    if (!files.put || !fixed || fixedPart(payloadDir(build)) !== fixed) return false;
    // A browser from before this was thought of would lose the tabs.
    const can = await ask("window.aerBridge?.can?.()").catch(() => null);
    return Array.isArray(can) && can.includes("reload");
  }

  /** Puts a build in the place of the one that runs. Should its shell not come up, that one comes back, and why is said. */
  async function take(build: Build): Promise<string> {
    const program = fs.readFileSync(path.join(payloadDir(build), "sites.js"), "utf8");
    const next = filesIn(path.join(payloadDir(build), "chromium"));
    const before = filesIn(files.dir);
    offered = null;
    hold(true);
    left = await ask("window.aerBridge?.leave?.()").catch(() => null);
    try {
      await put(next);
      await reload();
    } catch (error) {
      // If the window was closed meanwhile, the next one has it.
      if (shell()) {
        const why = error instanceof Error ? error.message : String(error);
        console.error("aer host:", build.stamp, "did not come up:", why);
        giveUpOn(build);
        // The one that runs is the one to start with, and not that from the package.
        if (running && fs.existsSync(payloadDir(running))) startWith(running);
        await put(before);
        await reload().catch(error => console.error("aer host: nor did the one before:", error));
        return why;
      }
    } finally {
      hold(false);
    }
    running = build;
    void use(program).catch(error => console.error("aer host: the sites' cards:", error));
    // Those before it are finished with, but for the one this host is from.
    for (const name of fs.readdirSync(updatesDir())) {
      if (/^b\d+$/.test(name) && Number(name.slice(1)) < build.number && name !== path.basename(__dirname)) fs.rmSync(updateFile(name), { recursive: true, force: true });
    }
    return "";
  }

  let busy = false;
  let again = false;
  async function one(work: () => Promise<void>) {
    if (busy) return void (again = true);
    busy = true;
    await work().catch(error => console.error("aer host: a newer build:", error));
    busy = false;
    if (!again) return;
    again = false;
    void one(look);
  }
  async function look() {
    const next = running && shell() ? waiting(running) : null;
    if (!next || next.number === offered?.build.number) return;
    const inPlace = await fits(next);
    // Whoever laid it out is waiting to hear what has come of it.
    const answer = (what: object) => next.hot && fs.writeFileSync(updateFile("taken.json"), JSON.stringify({ number: next.number, ...what }));
    if (next.hot && inPlace) {
      const why = await take(next);
      if (why) tell("note", "Build " + next.stamp + " did not come up");
      return void answer(why ? { trouble: why } : { inPlace });
    }
    offered = { build: next, inPlace };
    offer();
    answer({ restart: true });
  }

  let watching = false;
  function begin() {
    if (watching || !running || !watches) return;
    watching = true;
    fs.mkdirSync(updatesDir(), { recursive: true });
    let due: NodeJS.Timeout | undefined;
    fs.watch(updatesDir(), () => {
      clearTimeout(due);
      due = setTimeout(() => void one(look), 40);
    }).on("error", error => console.error("aer host: the updates are not watched:", error));
    if (!fetches) return;
    const check = () =>
      fetchUpdate(running!)
        .then(() => one(look))
        .catch(error => console.error("Looking for an update:", error instanceof Error ? error.message : error));
    setTimeout(check, 4000);
    setInterval(check, Number(process.env.AER_UPDATE_EVERY) || 120_000);
  }

  return {
    /** A shell has begun, and asks what the one before has left for it. */
    begun() {
      begun = true;
      return left;
    },
    /** The shell is up. Says whether it has only just come up, and has yet to be told what it cannot know. */
    up() {
      if (!begun) return false;
      begun = false;
      left = null;
      // What runs is no longer on trial, unless it is another that was hoped for.
      if (arrived) arrived();
      else if (running) confirmStarted(running);
      offer();
      begin();
      void one(look);
      return true;
    },
    /** The person has said so. */
    take: () =>
      one(async () => {
        if (!offered) return;
        const { build, inPlace } = offered;
        if (!inPlace) return restart();
        if (await take(build)) tell("note", "Build " + build.stamp + " did not come up");
      }),
  };
}
