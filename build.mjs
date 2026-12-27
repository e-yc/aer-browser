import { build } from "esbuild";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { numberAfter } from "./build-number.mjs";

// Every build has a number, shown in the sidebar so it is plain which build is
// running, and by which an update is known to be newer.
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
let last = 0;
try {
  last = Number(readFileSync("build-number.txt", "utf8")) || 0;
} catch {}
const number = numberAfter(last);
writeFileSync("build-number.txt", String(number));
const stamp = `${version}b${number}`;
console.log("Aer " + stamp);
// A hot update carries only Aer's own code, so it fits an installed app only
// if both were built against the same modules: the lockfile stands for those.
const base = createHash("sha256").update(readFileSync("package-lock.json")).digest("hex").slice(0, 16);

// node-pty's prebuilt spawn-helper ships without its execute bit, and its own
// install script may not run, so every terminal fails with "posix_spawnp failed".
if (process.platform !== "win32") {
  for (const arch of ["darwin-arm64", "darwin-x64"]) {
    const helper = join("node_modules", "node-pty", "prebuilds", arch, "spawn-helper");
    if (existsSync(helper)) chmodSync(helper, 0o755);
  }
}

const common = { bundle: true, sourcemap: true, logLevel: "warning", define: { __AER_BUILD__: JSON.stringify(stamp), __AER_MADE__: String(Date.now()) } };

// The extension libraries find their own preload scripts beside themselves at
// run time, so the engine loads them from node_modules instead of bundling them.
await build({ ...common, entryPoints: ["src/main/main.ts"], outdir: "dist", platform: "node", format: "cjs", external: ["electron", "electron-chrome-extensions", "electron-chrome-web-store", "@ghostery/adblocker-electron", "node-pty", "koffi"] });
await build({ ...common, entryPoints: ["src/main/boot.ts"], outdir: "dist", platform: "node", format: "cjs", external: ["electron"] });
// The Chromium build's updates fit a generation of package: the browser and runtime they were made to run on.
const generation = Number(readFileSync("chromium/GENERATION", "utf8"));
await build({ ...common, entryPoints: ["src/main/preload.ts", "src/main/page.ts"], outdir: "dist", platform: "node", format: "cjs", external: ["electron"] });
// The program for the pages the computer's own web engine draws. The shell carries it as text and hands it to the
// browser, so it is renewed with the shell; a page of the shell's may not fetch a file of its own to pass on.
const inPages = (await build({ ...common, entryPoints: ["src/sites/protected.ts"], write: false, platform: "browser", format: "iife", minify: true, sourcemap: false })).outputFiles[0].text;
await build({ ...common, define: { ...common.define, __AER_PROTECTED__: JSON.stringify(inPages) }, entryPoints: ["src/shell/app.tsx"], outfile: "dist/shell/app.js", platform: "browser", format: "iife", jsx: "automatic", jsxImportSource: "preact" });

mkdirSync("dist/shell", { recursive: true });
cpSync("src/shell/index.html", "dist/shell/index.html");
cpSync("src/shell/little.html", "dist/shell/little.html");
cpSync("src/shell/note.html", "dist/shell/note.html");
await build({ ...common, entryPoints: ["src/shell/terminal.ts"], outfile: "dist/shell/terminal.js", platform: "browser", format: "iife" });
cpSync("src/shell/terminal.html", "dist/shell/terminal.html");
cpSync("src/shell/diff.html", "dist/shell/diff.html");
cpSync("src/main/aer-cli.cjs", "dist/aer-cli.cjs");
cpSync("src/main/aer-mcp.cjs", "dist/aer-mcp.cjs");
cpSync("node_modules/@xterm/xterm/css/xterm.css", "dist/shell/xterm.css");
cpSync("src/shell/shell.css", "dist/shell/shell.css");
cpSync("node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2", "dist/shell/instrument-sans.woff2");

// The same shell for the Chromium build: the bridge is preload.ts compiled
// against a stand-in for Electron's modules, loaded ahead of the shell.
const shim = resolve("src/chromium/electron-shim.ts");
cpSync("dist/shell", "dist/chromium", { recursive: true });
await build({ ...common, entryPoints: ["src/main/preload.ts"], outfile: "dist/chromium/bridge.js", platform: "browser", format: "iife", alias: { electron: shim, "electron-chrome-extensions/browser-action": shim } });
await build({ ...common, entryPoints: ["src/host/host.ts"], outfile: "dist/host.cjs", platform: "node", format: "cjs", external: ["node-pty"] });
await build({ ...common, entryPoints: ["src/host/boot.ts"], outfile: "dist/aer-boot.cjs", platform: "node", format: "cjs", sourcemap: false });
// The sites' own frontends, which the host puts into every page: small, and in one piece.
await build({ ...common, entryPoints: ["src/sites/run.ts"], outfile: "dist/sites.js", platform: "browser", format: "iife", minify: true, sourcemap: false });
cpSync("src/chromium/page-bridge.js", "dist/chromium/page-bridge.js");
writeFileSync("dist/chromium/terminal.html", readFileSync("src/shell/terminal.html", "utf8").replace('<script src="terminal.js">', '<script src="page-bridge.js"></script><script src="terminal.js">'));
writeFileSync("dist/chromium/diff.html", readFileSync("src/shell/diff.html", "utf8").replace("<script>", '<script src="page-bridge.js"></script><script>'));
writeFileSync("dist/chromium/index.html", readFileSync("src/shell/index.html", "utf8").replace("img-src 'self' data: https: http:", "img-src 'self' data:").replace('<script src="app.js">', '<script src="bridge.js"></script><script src="app.js">'));

// The last to be written: an Aer that runs from here takes the build up when this says so.
writeFileSync("dist/build.json", JSON.stringify({ stamp, number, base, generation }));
