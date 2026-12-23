// Makes an installable Aer out of the Chromium build on this machine:
// `npm run package:fork`. The result is a folder (Windows) or an app (Mac)
// under release/fork, and a zip of it. Laid out as src/host/boot.ts describes.
//
// It takes the browser as it was last built (out/Aer in the Chromium tree),
// the Node that runs this script, and Aer's own code from dist/.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { payloadFiles, readBuild } from "./payload.mjs";

const MAC = process.platform === "darwin";
const tree = resolve(process.env.AER_CHROMIUM_SRC ?? (MAC ? join(process.env.HOME, "aer-chromium", "chromium", "src") : "F:\\aer-chromium\\chromium\\src"));
const out = join(tree, "out", "Aer");
const build = readBuild();
const arch = process.arch;
const work = resolve("release", "fork");
const copy = (from, to) => (mkdirSync(dirname(to), { recursive: true }), cpSync(from, to, { recursive: true, verbatimSymlinks: true }));

// Where the package's contents go, and what a person starts.
const top = join(work, MAC ? "Aer.app" : "Aer");
const root = MAC ? join(top, "Contents", "Resources", "aer") : top;
if (MAC && spawnSync("pgrep", ["-f", top + "/"]).status === 0) throw new Error("Aer is running from " + top + ": close it first");
rmSync(top, { recursive: true, force: true });
mkdirSync(MAC ? work : root, { recursive: true });

// ---- the browser
let chrome;
if (MAC) {
  // An app on a Mac is one process, so Aer.app is the browser itself under Aer's
  // name. It is cloned, which takes no room on the disk, and none of its programs
  // are touched: the Mac knows them by what they are when it comes to the keychain
  // and the camera, and asks anew about one that has changed.
  execFileSync("cp", ["-Rc", join(out, "Chromium.app"), top]);
  mkdirSync(root);
  chrome = "../../MacOS/Chromium";
  const described = (file, change) => {
    const it = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", file], { encoding: "utf8" }));
    change(it);
    execFileSync("plutil", ["-convert", "xml1", "-o", file, "-"], { input: JSON.stringify(it) });
  };
  // What the Mac's own questions say, as in "Once Chromium has access, websites will be able to ask you for access".
  const renamed = it => {
    for (const key of Object.keys(it)) if (key.endsWith("UsageDescription") || key === "Chromium Shortcut") it[key] = it[key].replaceAll("Chromium", "Aer");
  };
  const own = join(top, "Contents");
  described(join(own, "Info.plist"), it => {
    renamed(it);
    Object.assign(it, { CFBundleExecutable: "Aer", CFBundleName: "Aer", CFBundleDisplayName: "Aer", CFBundleIdentifier: "app.aer.browser" });
    // It would win over the icon below, and the other says the name is another in each language.
    delete it.CFBundleIconName;
    delete it.LSHasLocalizedDisplayName;
  });
  for (const name of readdirSync(join(own, "Resources"))) if (name.endsWith(".lproj")) described(join(own, "Resources", name, "InfoPlist.strings"), renamed);
  // The part that shows what a site has to say for as long as it is not answered goes by a name of its own.
  const alerts = join(own, "Frameworks", "Chromium Framework.framework", "Versions", "Current", "Helpers", "Chromium Helper (Alerts).app", "Contents");
  described(join(alerts, "Info.plist"), it => {
    Object.assign(it, { CFBundleName: "Aer (Alerts)", CFBundleDisplayName: "Aer (Alerts)" });
    delete it.CFBundleIconName;
  });
  for (const to of [own, alerts]) cpSync(join("chromium", "aer.icns"), join(to, "Resources", "app.icns"));
} else {
  // Chromium says itself which files the browser needs beside it.
  const gn = `call "${join(tree, "..", "..", "env.cmd")}" && gn desc out\\Aer //chrome:chrome runtime_deps`;
  const listed = execFileSync("cmd", ["/d", "/s", "/c", gn], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsVerbatimArguments: true });
  let count = 0;
  for (let line of listed.split(/\r?\n/)) {
    line = line.trim().replace(/^\.\//, "");
    if (!line || line.endsWith(".pdb") || line.startsWith("..")) continue;
    const from = join(out, line === "initialexe/chrome.exe" ? "chrome.exe" : line);
    if (!existsSync(from)) continue;
    copy(from, join(root, "browser", line === "initialexe/chrome.exe" ? "chrome.exe" : line));
    count++;
  }
  if (!existsSync(join(root, "browser", "chrome.exe"))) throw new Error("the browser was not found in " + out);
  console.log("browser: " + count + " entries");
  chrome = "browser/chrome.exe";
}

// ---- the runtime, the modules Aer's code is not bundled with, and the blocker
copy(process.execPath, join(root, "runtime", MAC ? "node" : "node.exe"));
copy(join("dist", "aer-boot.cjs"), join(root, "runtime", "boot.cjs"));
const pty = join("node_modules", "node-pty");
for (const part of ["package.json", "lib", join("prebuilds", process.platform + "-" + arch)]) copy(join(pty, part), join(root, "modules", "node_modules", "node-pty", part));
if (MAC) chmodSync(join(root, "modules", "node_modules", "node-pty", "prebuilds", "darwin-" + arch, "spawn-helper"), 0o755);
if (existsSync(join("vendor", "blocker", "manifest.json"))) copy(join("vendor", "blocker"), join(root, "blocker"));
else console.log("no blocker in vendor/blocker (node chromium/fetch-blocker.mjs): this package blocks nothing");

// ---- Aer's own code
for (const [name, file] of payloadFiles()) copy(file, join(root, "app", name));

// ---- what a person starts
let launcher;
if (MAC) {
  launcher = "../../..";
  execFileSync("xcrun", ["clang", "-O2", "-arch", arch === "x64" ? "x86_64" : arch, "-mmacosx-version-min=13.0", "-framework", "CoreFoundation", join("chromium", "launcher-mac.c"), "-o", join(top, "Contents", "MacOS", "Aer")], { stdio: "inherit" });
} else {
  launcher = "Aer.exe";
  execFileSync("gcc", ["-municode", "-mwindows", "-O2", "-s", "-static", join("chromium", "launcher.c"), "-o", join(top, "Aer.exe")], { stdio: "inherit" });
}
writeFileSync(join(root, "aer-package.json"), JSON.stringify({ generation: build.generation, built: build.stamp, chrome, launcher }));

// ---- one file to hand over
const name = `Aer-${MAC ? "mac" : "windows"}-${arch}-g${build.generation}.zip`;
rmSync(join(work, name), { force: true });
if (process.argv.includes("--no-zip")) console.log("Made " + top + " (" + build.stamp + ", generation " + build.generation + "), not zipped.");
else {
  if (MAC) execFileSync("ditto", ["-c", "-k", "--keepParent", top, join(work, name)], { stdio: "inherit" });
  else execFileSync(join(process.env.SystemRoot, "System32", "tar.exe"), ["-a", "-c", "-f", name, "Aer"], { cwd: work, stdio: "inherit" });
  console.log("Made " + join(work, name) + " (" + (statSync(join(work, name)).size / 1e6).toFixed(0) + " MB): " + build.stamp + ", generation " + build.generation + ".");
}
