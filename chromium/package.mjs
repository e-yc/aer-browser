// Makes an installable Aer out of the Chromium build on this machine:
// `npm run package:fork`. The result is a folder (Windows) or an app (Mac)
// under release/fork, and a zip of it. Laid out as src/host/boot.ts describes.
//
// It takes the browser as it was last built (out/Aer in the Chromium tree),
// the Node that runs this script, and Aer's own code from dist/.
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
const root = MAC ? join(top, "Contents", "Resources") : top;
rmSync(top, { recursive: true, force: true });
mkdirSync(root, { recursive: true });

// ---- the browser
let chrome;
if (MAC) {
  copy(join(out, "Chromium.app"), join(root, "browser", "Chromium.app"));
  chrome = "browser/Chromium.app/Contents/MacOS/Chromium";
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
  launcher = "../MacOS/Aer";
  const start = join(top, "Contents", "MacOS", "Aer");
  mkdirSync(dirname(start), { recursive: true });
  writeFileSync(start, '#!/bin/sh\nhere="$(cd "$(dirname "$0")/../Resources" && pwd)"\nexec "$here/runtime/node" "$here/runtime/boot.cjs" "$@"\n');
  chmodSync(start, 0o755);
  writeFileSync(
    join(top, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n<key>CFBundleName</key><string>Aer</string>\n<key>CFBundleIdentifier</key><string>app.aer.browser.starter</string>\n<key>CFBundleExecutable</key><string>Aer</string>\n<key>CFBundlePackageType</key><string>APPL</string>\n<key>CFBundleShortVersionString</key><string>${build.stamp}</string>\n<key>LSUIElement</key><true/>\n</dict></plist>\n`,
  );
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
