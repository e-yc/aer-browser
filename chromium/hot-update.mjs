// Gives the code as it is now to the Aer on this machine that was packaged with
// `npm run package:fork`, without packaging it anew: `npm run hot-update:fork`,
// or `npm run watch:fork` to do so again after every change.
//
// If only the interface or the sites' cards are different, an Aer that is
// running takes the build at once, and tabs, terminals and agents stay as they
// are. If the host is, Aer offers a restart. One that is not running has the
// build at its next start. See src/host/builds.ts and src/host/update.ts.
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { payloadFiles, readBuild } from "./payload.mjs";

// Where Aer keeps its updates, as src/host/update.ts has it.
const { AER_DATA, LOCALAPPDATA, XDG_DATA_HOME } = process.env;
const data =
  AER_DATA ??
  (process.platform === "win32"
    ? join(LOCALAPPDATA ?? homedir(), "Aer")
    : process.platform === "darwin"
      ? join(homedir(), "Library", "Application Support", "Aer")
      : join(XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "aer"));
const updates = join(data, "updates");
const read = name => {
  try {
    return JSON.parse(readFileSync(join(updates, name), "utf8"));
  } catch {
    return null;
  }
};
const pause = ms => new Promise(done => setTimeout(done, ms));

const build = () => new Promise(done => spawn(process.execPath, ["build.mjs"], { stdio: ["ignore", "ignore", "inherit"] }).on("exit", code => done(code === 0)));

/** Lays the build in dist/ out as Aer does with one it has fetched: aside first, so that it never sees half of it. */
function layOut() {
  const made = readBuild();
  const dir = join(updates, "b" + made.number);
  rmSync(dir + ".partial", { recursive: true, force: true });
  for (const [name, file] of payloadFiles()) {
    const to = join(dir + ".partial", name);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(file, to);
  }
  rmSync(dir, { recursive: true, force: true });
  renameSync(dir + ".partial", dir);
  writeFileSync(join(updates, "current.json.partial"), JSON.stringify({ ...made, hot: true }));
  renameSync(join(updates, "current.json.partial"), join(updates, "current.json"));
  return made;
}

/** What has come of it. */
async function outcome({ stamp, number, generation }) {
  const aer = read("running.json");
  try {
    process.kill(aer.pid, 0);
  } catch {
    return stamp + " is there for the next start of Aer; none is running.";
  }
  if (aer.generation !== undefined && aer.generation !== generation) return stamp + " needs a package of generation " + generation + ", and the Aer that is running is of generation " + aer.generation + ": npm run package:fork.";
  for (const late = Date.now() + 25_000; Date.now() < late; await pause(50)) {
    const taken = read("taken.json");
    if (taken?.number !== number) continue;
    if (taken.trouble) return stamp + " did not come up, and the one before it is back: " + taken.trouble;
    if (taken.restart) return stamp + " is there. It has more in it than the interface and the cards, so it takes a restart: the button is at the foot of the sidebar.";
    return stamp + " is in the Aer that is running.";
  }
  return stamp + " is there for the next start of Aer. The one that is running has not taken it, and may be from before it could.";
}

async function once() {
  const began = Date.now();
  // What is wrong with the code has been said.
  if (!(await build())) return false;
  const said = await outcome(layOut());
  console.log(said + " (" + ((Date.now() - began) / 1000).toFixed(1) + " s)");
  return true;
}

const fine = await once();
if (!process.argv.includes("--watch")) process.exit(fine ? 0 : 1);
console.log("Watching src for changes.");
let due;
let busy = false;
let more = false;
async function changed() {
  if (busy) return void (more = true);
  busy = true;
  do {
    more = false;
    await once();
  } while (more);
  busy = false;
}
watch("src", { recursive: true }, (_kind, name) => {
  // Editors put other files beside the one that is being written.
  if (!/\.(tsx?|[cm]?js|css|html|svg|woff2)$/.test(name ?? "")) return;
  clearTimeout(due);
  due = setTimeout(changed, 80);
});
