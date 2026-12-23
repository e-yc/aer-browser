// Publishes the build in dist/ as a hot update for the Aer installed on this
// machine: `npm run hot-update`. The running app offers a restart; nothing is
// reinstalled. See src/main/hot-update.ts and src/main/boot.ts.
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const read = file => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const stop = message => {
  console.error(message);
  process.exit(1);
};

// Electron names an app's data folder after productName, or else name, in package.json.
const pkg = read("package.json");
const name = pkg.productName ?? pkg.name;
const userData =
  process.env.AER_USER_DATA ??
  (process.platform === "darwin"
    ? join(homedir(), "Library", "Application Support", name)
    : process.platform === "win32"
      ? join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), name)
      : join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), name));
const hot = join(userData, "hot");

const build = read(join("dist", "build.json"));
const installed = read(join(hot, "installed.json"));
if (!installed) stop("The installed Aer cannot take hot updates yet. Install a full build once (npm run installer:mac, or npm run installer on Windows), start it, then run this again.");
// A hot update carries only Aer's own code; Electron and the native modules stay as installed.
if (installed.base !== build.base) stop("The dependencies have changed since the installed build (" + installed.stamp + "), so this needs a full installer rather than a hot update.");
if (build.number <= installed.number) stop("This build (" + build.stamp + ") is not newer than the installed one (" + installed.stamp + "). Builds are numbered by the time they are made, so one of the two was made with the clock wrong.");

const skipped = read(join(hot, "starting.json"));
if (skipped && skipped.tries >= 2) console.log("Note: the update b" + skipped.number + " did not start, and Aer went back to an earlier build.");

// Copied aside and renamed, so the app never sees half an update.
const dir = join(hot, "b" + build.number);
const partial = dir + ".partial";
rmSync(partial, { recursive: true, force: true });
mkdirSync(hot, { recursive: true });
// The Chromium-fork files and the source maps are not used by the installed app.
cpSync("dist", partial, { recursive: true, filter: from => !/^dist[\\/](chromium|host\.cjs|sites\.js)/.test(from) && !from.endsWith(".map") });
rmSync(dir, { recursive: true, force: true });
renameSync(partial, dir);
writeFileSync(join(hot, "current.json.partial"), JSON.stringify(build));
renameSync(join(hot, "current.json.partial"), join(hot, "current.json"));

console.log("Published " + build.stamp + " to " + dir + ". Restart Aer (or use the button beside the build number) to run it.");
