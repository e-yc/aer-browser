// Puts Aer's changes to Chromium into a Chromium checkout, from this folder:
// the other way round from export.mjs, for when they were made on another
// machine. Only what this repository has changed since the two last agreed is
// written. What was changed in the checkout stays, and if the same file was
// changed on both sides, or the patch does not fit, nothing is touched.
//
// Run with: node chromium/import.mjs [path to chromium/src]
// and then, in the checkout: autoninja -C out/Aer chrome
import { rmSync } from "node:fs";
import { base, git, inCommit, isOwn, look, note, ours, patched, place, settings, stop, stopAtBoth, theirs, those, told, tree, write } from "./known.mjs";

if (base !== "same")
  stop(`The checkout in ${tree} is at ${theirs.get("BASE").trim()}, and Aer's changes are for ${ours.get("BASE")?.trim()}.`, "Nothing was touched. " + (base === "behind" ? "If the checkout has gone on to a newer Chromium: node chromium/export.mjs" : "Check that commit out there first."));
stopAtBoth();
const lost = those("gone"), wanted = [...those("ahead"), ...lost];
const misfits = wanted.filter(name => isOwn(name) && ours.has(name) && patched(name, ours.get(name)).trouble);
if (misfits.length) stop("aer.patch does not fit these of Chromium's own files as they are in this checkout:", told(misfits), "Nothing was touched.", misfits.map(name => patched(name, ours.get(name)).trouble));

// Only what differs is written, so that only that is compiled again.
const put = [], left = [];
const compiled = theirs.has("args.gn");
for (const name of wanted) {
  const text = ours.get(name);
  // What was taken away here goes there too, unless that was the last there is of it.
  if (text === undefined && !isOwn(name) && !inCommit(name, theirs.get(name))) {
    left.push(name);
    continue;
  }
  put.push(name);
  if (isOwn(name) && text === undefined) git(tree, ["checkout", "HEAD", "--", name.slice(4)]);
  else if (text === undefined || (isOwn(name) && patched(name, text).text === null)) rmSync(place(name));
  else write(place(name), isOwn(name) ? patched(name, text).text : name === "args.gn" ? settings(text, theirs.get(name)) : text);
}
if (put.length) look(put);
note();

const own = put.filter(isOwn).length, files = put.filter(name => name.startsWith("src/")).length;
console.log(put.length ? `Put into the checkout: ${files} of the files Aer adds, changes to ${own} of Chromium's own${put.includes("args.gn") ? ", and the build settings" : ""}.` : "The checkout has everything that is new here.");
if (compiled && put.includes("args.gn")) console.log("With other build settings, all of Chromium is compiled again.");
const say = (what, names) => names.length && console.log([what, ...told(names)].join("\n"));
say("These were gone from the checkout, and are back. What is to go has to go here:", lost);
say("These were taken away here. No commit holds them, so they are still in the checkout:", left);
say("The checkout has work of its own here, which stays. node chromium/export.mjs brings it:", those("behind"));
if (put.length) console.log(`Now, in ${tree}: autoninja -C out/Aer chrome`);
