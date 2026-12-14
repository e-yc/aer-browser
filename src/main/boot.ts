import { app } from "electron";
import * as fs from "node:fs";
import Module from "node:module";
import * as path from "node:path";
import { type Build, hotDir, hotFile, MAX_TRIES, payloadDir, readJson, thisBuild, triesOf } from "./hot-update";

// The first code the installed app runs. It starts the newest hot update that
// fits this app, or else the build the app was installed with. It cannot be
// hot updated itself, so it stays small.

function hotUpdate(): { file: string; number: number } | null {
  const installed = thisBuild();
  // A second launch only hands its link to the first and quits, and a shot run
  // works in a profile of its own: neither may touch the bookkeeping.
  if (!app.isPackaged || !installed || process.argv.includes("--aer-shot") || !app.requestSingleInstanceLock()) return null;
  fs.mkdirSync(hotDir(), { recursive: true });
  // `npm run hot-update` reads this to see which app it is updating.
  fs.writeFileSync(hotFile("installed.json"), JSON.stringify(installed));

  const next = readJson<Build>(hotFile("current.json"));
  const file = next ? path.join(payloadDir(next), "main.js") : "";
  const tries = next ? triesOf(next) : 0;
  const update = next && next.base === installed.base && next.number > installed.number && tries < MAX_TRIES && fs.existsSync(file) ? next : null;

  // Only one app runs at a time, so every other update on disk is finished with.
  const keep = update ? path.basename(payloadDir(update)) : "";
  for (const name of fs.readdirSync(hotDir())) {
    if (/^b\d+$/.test(name) && name !== keep) fs.rmSync(hotFile(name), { recursive: true, force: true });
  }
  if (!update) return null;
  fs.writeFileSync(hotFile("starting.json"), JSON.stringify({ number: update.number, tries: tries + 1 }));
  return { file, number: update.number };
}

const update = hotUpdate();
if (update) {
  try {
    // The update sits outside the app, so the modules it does not carry
    // (node-pty and the like) are found through this file's own search paths.
    const main = new Module(update.file, module);
    main.filename = update.file;
    main.paths = module.paths;
    (main as unknown as { _compile(code: string, file: string): void })._compile(fs.readFileSync(update.file, "utf8"), update.file);
  } catch (error) {
    console.error("The hot update did not start:", error);
    // Half-started code cannot be unwound, so start again on the installed build.
    fs.writeFileSync(hotFile("starting.json"), JSON.stringify({ number: update.number, tries: MAX_TRIES }));
    app.relaunch();
    app.exit(1);
  }
} else {
  // A computed path, so the bundler leaves main.js as a file of its own.
  require(path.join(__dirname, "main.js"));
}
