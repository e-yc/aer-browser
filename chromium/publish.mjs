// Publishes the build in dist/ as a live update for every installed Aer (the
// Chromium build): `npm run publish:live`. Running copies fetch it within a
// couple of minutes and offer a restart. See src/host/update.ts.
//
//   node chromium/publish.mjs            sign and upload to the "live" release on GitHub
//   node chromium/publish.mjs --to DIR   sign and write the two files to DIR only
import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, sign } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { payloadFiles, readBuild } from "./payload.mjs";

const REPO = "e-yc/aer-browser";
const KEEP = 3;
const keyFile = process.env.AER_UPDATE_KEY ?? join(homedir(), ".aer", "update-key.pem");
if (!existsSync(keyFile)) {
  console.error("The signing key is not on this machine (" + keyFile + "). Updates can only be published from the machine that holds it.");
  process.exit(1);
}

const build = readBuild();
const files = Object.fromEntries(payloadFiles().map(([name, file]) => [name, readFileSync(file).toString("base64")]));
const packed = gzipSync(JSON.stringify({ files }), { level: 9 });
const sha256 = createHash("sha256").update(packed).digest("hex");
const signature = sign(null, Buffer.from([build.number, build.generation, sha256].join("|")), createPrivateKey(readFileSync(keyFile))).toString("base64");
const file = "aer-b" + build.number + ".bin";
const manifest = { ...build, file, sha256, signature };

const at = process.argv.indexOf("--to");
const dir = at > 0 ? process.argv[at + 1] : join("release", "live");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, file), packed);
writeFileSync(join(dir, "aer-update.json"), JSON.stringify(manifest));
const size = (packed.length / 1e6).toFixed(1) + " MB";
if (at > 0) {
  console.log("Wrote " + build.stamp + " (" + size + ") to " + dir + ".");
  process.exit(0);
}

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
try {
  gh("release", "view", "live", "--repo", REPO, "--json", "tagName");
} catch {
  gh("release", "create", "live", "--repo", REPO, "--prerelease", "--title", "Live updates", "--notes", "Aer's own code for the Chromium build, fetched by installed copies. Not a download for people: get Aer from the latest package release.");
}
// The code first, then the description that points at it.
gh("release", "upload", "live", join(dir, file), "--repo", REPO, "--clobber");
gh("release", "upload", "live", join(dir, "aer-update.json"), "--repo", REPO, "--clobber");
// Older updates are of no use once a newer one is described.
const assets = JSON.parse(gh("release", "view", "live", "--repo", REPO, "--json", "assets")).assets.map(a => a.name).filter(name => /^aer-b\d+\.bin$/.test(name));
const old = assets.sort((a, b) => Number(b.match(/\d+/)[0]) - Number(a.match(/\d+/)[0])).slice(KEEP);
for (const name of old) gh("release", "delete-asset", "live", name, "--repo", REPO, "--yes");
console.log("Published " + build.stamp + " (" + size + ", generation " + build.generation + "). Installed copies offer it within two minutes.");
