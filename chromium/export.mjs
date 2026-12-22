// Brings Aer's changes to Chromium out of the Chromium checkout and into this
// folder, so they are kept with the rest of Aer:
//
//   BASE        the Chromium commit the changes sit on
//   aer.patch   the changes to Chromium's own files
//   src/        the files Aer adds, at their paths in the Chromium tree
//   args.gn     the build settings
//
// Only what was changed in the checkout since the two last agreed is brought.
// What this repository has changed since, on another machine say, stays; and if
// the same file was changed on both sides, nothing is touched.
//
// Run with: node chromium/export.mjs [path to chromium/src]
// With --branch, everything the checkout has goes on a branch of its own, for
// git to merge where both sides have changed the same.
//
// The other way, into a checkout of the commit in BASE: node chromium/import.mjs
import { rmSync } from "node:fs";
import { join } from "node:path";
import { base, branch, here, inCommit, isOwn, note, ours, patchOf, settings, stop, stopAtBoth, theirs, those, told, write } from "./known.mjs";

if (process.argv.includes("--branch")) {
  const from = branch("from-checkout");
  console.log([`What the checkout has is on the branch from-checkout now, which starts at "${from}".`, "Commit what is here, then: git merge from-checkout, and node chromium/import.mjs"].join("\n"));
  process.exit(0);
}
if (base === "ahead") stop(`This repository has gone on to Chromium ${ours.get("BASE").trim()}, and the checkout is still at ${theirs.get("BASE").trim()}.`, "Nothing was touched. Check that commit out there, then: node chromium/import.mjs");
stopAtBoth();

const brought = [], left = [];
for (const name of those("behind", "gone")) {
  const text = theirs.get(name);
  // What was taken away there goes here too, unless that was the last there is of it.
  if (text === undefined && !inCommit(name, ours.get(name))) {
    left.push(name);
    continue;
  }
  brought.push(name);
  if (text === undefined) ours.delete(name);
  else ours.set(name, name === "args.gn" ? settings(text, ours.get(name)) : text);
  if (isOwn(name)) continue;
  if (text === undefined) rmSync(join(here, name));
  else write(join(here, name), ours.get(name));
}
if (brought.some(isOwn)) write(join(here, "aer.patch"), patchOf(ours));
note();

const say = (what, names) => names.length && console.log([what, ...told(names)].join("\n"));
if (!brought.length) console.log("Nothing was changed in the checkout since the two last agreed.");
say("Brought from the checkout:", brought.filter(name => theirs.has(name)));
say("Taken away, as they are in the checkout:", brought.filter(name => !theirs.has(name)));
say("Gone from the checkout. No commit holds them, so they are still here:", left);
say("This repository is ahead of the checkout here, which stays. node chromium/import.mjs puts it there:", those("ahead"));
