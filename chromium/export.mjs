// Copies Aer's changes to Chromium out of the Chromium checkout and into this
// folder, so they are kept with the rest of Aer:
//
//   BASE        the Chromium commit the changes sit on
//   aer.patch   the changes to Chromium's own files
//   src/        the files Aer adds, at their paths in the Chromium tree
//   args.gn     the build settings
//
// Run with: node chromium/export.mjs [path to chromium/src]
//
// To put them into a fresh checkout of the commit in BASE: copy src/ over the
// tree, then `git apply aer.patch` in it, and put args.gn in out/Aer.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const tree = resolve(process.argv[2] ?? process.env.AER_CHROMIUM_SRC ?? "F:\\aer-chromium\\chromium\\src");
const here = dirname(fileURLToPath(import.meta.url));
const git = (...args) => execFileSync("git", args, { cwd: tree, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

writeFileSync(join(here, "BASE"), git("rev-parse", "HEAD"));
writeFileSync(join(here, "aer.patch"), git("diff", "HEAD"));

const added = git("ls-files", "--others", "--exclude-standard").split("\n").filter(Boolean);
rmSync(join(here, "src"), { recursive: true, force: true });
for (const file of added) {
  const to = join(here, "src", file);
  mkdirSync(dirname(to), { recursive: true });
  cpSync(join(tree, file), to);
}
const settings = join(tree, "out", "Aer", "args.gn");
if (existsSync(settings)) cpSync(settings, join(here, "args.gn"));
console.log(`Chromium at ${git("rev-parse", "--short", "HEAD").trim()}: ${added.length} added files, patch of ${git("diff", "HEAD", "--stat").trim().split("\n").pop().trim()}`);
