// Fetches the ad and tracker blocker Aer's Chromium build comes with: uBlock
// Origin Lite (GPL-3.0, github.com/uBlockOrigin/uBOL-home), unpacked into
// vendor/blocker. The browser loads it from there (--aer-blocker=<dir>, which
// the host passes when the folder exists) and the "block ads" setting turns
// it on and off.
//
// Run with: node chromium/fetch-blocker.mjs [release tag]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const to = join(root, "vendor", "blocker");
const api = "https://api.github.com/repos/uBlockOrigin/uBOL-home/releases/" + (process.argv[2] ? "tags/" + process.argv[2] : "latest");
const release = await (await fetch(api, { headers: { accept: "application/vnd.github+json", "user-agent": "aer-build" } })).json();
const asset = release.assets?.find(a => a.name.endsWith(".chromium.zip"));
if (!asset) throw new Error("no Chromium build in release " + (release.tag_name ?? api));

const kept = join(to, "RELEASE");
if (existsSync(kept) && readFileSync(kept, "utf8").trim() === release.tag_name) {
  console.log("blocker already at " + release.tag_name);
} else {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  const zip = join(root, "vendor", asset.name);
  writeFileSync(zip, Buffer.from(await (await fetch(asset.browser_download_url)).arrayBuffer()));
  // The tar that comes with Windows and with macOS reads zip files; a GNU tar
  // earlier on the path (Git's, say) does not, so Windows' own is named.
  const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  execFileSync(tar, ["-xf", asset.name, "-C", "blocker"], { cwd: join(root, "vendor") });
  rmSync(zip);
  writeFileSync(kept, release.tag_name + "\n");
  console.log("blocker " + release.tag_name + " in " + to);
}
