import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import Module from "node:module";
import * as path from "node:path";
import { type Build, MAX_TRIES, payloadDir, readJson, triesOf, updateFile, updatesDir, waiting } from "./update";

// The first code an installed Aer runs (the Chromium build). It starts the
// newest update that fits this package, or else the code the package came
// with. It cannot be updated itself, so it stays small.
//
// A package is laid out as:
//   aer-package.json   its generation, and where its browser and launcher are
//   runtime/           Node and this file
//   browser/           Chromium
//   modules/           the native modules Aer's code is not bundled with
//   blocker/           the blocker of ads and trackers
//   app/               Aer's own code, as built when the package was made

const root = path.resolve(__dirname, "..");
const pkg = readJson<{ generation: number; chrome: string; launcher: string }>(path.join(root, "aer-package.json"));
const installed = readJson<Build>(path.join(root, "app", "build.json"));
if (!pkg || !installed) {
  console.error("This is not a whole Aer: aer-package.json or app/build.json is missing.");
  process.exit(1);
}

process.env.AER_PACKAGED = "1";
process.env.AER_CHROME ??= path.join(root, pkg.chrome);
process.env.AER_BLOCKER ??= path.join(root, "blocker");
process.env.AER_LAUNCHER ??= path.join(root, pkg.launcher);
// An update sits outside the package, so the modules it does not carry
// (node-pty) are found here.
process.env.NODE_PATH = path.join(root, "modules", "node_modules");
(Module as unknown as { _initPaths(): void })._initPaths();

// Chromium's sandboxed processes on Windows may only read the browser's files
// if app containers are allowed to. An installer would grant that; a folder
// unpacked from a zip has to be given it once, and again if it is moved.
if (process.platform === "win32") {
  const mark = path.join(root, "browser", "aer-access");
  if (readJson<string>(mark) !== root) {
    const granted = spawnSync("icacls", [path.join(root, "browser"), "/grant", "*S-1-15-2-1:(OI)(CI)(RX)", "/grant", "*S-1-15-2-2:(OI)(CI)(RX)", "/T", "/Q"], { windowsHide: true });
    if (granted.status === 0) fs.writeFileSync(mark, JSON.stringify(root));
    else console.error("The browser's files could not be opened to its sandbox:", String(granted.stderr || granted.stdout));
  }
}

fs.mkdirSync(updatesDir(), { recursive: true });
const update = waiting(installed);
// Only one Aer runs at a time, so every other update on disk is finished with.
const keep = update ? path.basename(payloadDir(update)) : "";
for (const name of fs.readdirSync(updatesDir())) {
  if (/^b\d+(\.partial)?$/.test(name) && name !== keep) fs.rmSync(updateFile(name), { recursive: true, force: true });
}

if (update) {
  fs.writeFileSync(updateFile("starting.json"), JSON.stringify({ number: update.number, tries: triesOf(update) + 1 }));
  try {
    require(path.join(payloadDir(update), "host.cjs"));
  } catch (error) {
    console.error("The update did not start:", error);
    // Half-started code cannot be unwound, so start again on the installed build.
    fs.writeFileSync(updateFile("starting.json"), JSON.stringify({ number: update.number, tries: MAX_TRIES }));
    spawn(process.env.AER_LAUNCHER!, [], { detached: true, stdio: "ignore" }).unref();
    process.exit(1);
  }
} else {
  // A computed path, so the bundler leaves host.cjs as a file of its own.
  require(path.join(root, "app", "host.cjs"));
}
