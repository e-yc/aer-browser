// What this repository and a Chromium checkout each hold of Aer's part of
// Chromium, and which of the two has moved on since they last agreed. For
// import.mjs and export.mjs, which carry it from one to the other.
//
// It is looked at piece by piece, so that work on one file does not stand in
// the way of work on another. A piece is a file Aer adds ("src/…"), what Aer
// changes in one of Chromium's own files ("own/…"), the build settings
// ("args.gn") or the Chromium commit it is all for ("BASE").
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const here = dirname(fileURLToPath(import.meta.url));
export const tree = resolve(process.argv.slice(2).find(a => !a.startsWith("--")) ?? process.env.AER_CHROMIUM_SRC ?? "F:\\aer-chromium\\chromium\\src");
export const stop = (...lines) => {
  console.error(lines.flat().join("\n"));
  process.exit(1);
};
if (!existsSync(join(tree, ".git"))) stop(`There is no Chromium checkout in ${tree}.`, "Say where it is: node chromium/import.mjs <path to chromium/src>");

// Every text is held byte for byte, one letter to a byte.
export const git = (cwd, args, input, env) => execFileSync("git", args, { cwd, input: input === undefined ? undefined : Buffer.from(input, "latin1"), env: { ...process.env, ...env }, encoding: "latin1", maxBuffer: 1024 ** 3, stdio: ["pipe", "pipe", "pipe"] });
/** With the line endings Chromium uses, whatever this machine's git made of them. */
const plain = text => (text.includes("\0") ? text : text.replaceAll("\r\n", "\n"));
const read = file => (existsSync(file) ? plain(readFileSync(file, "latin1")) : undefined);
export function write(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, "latin1");
}

// ---- the pieces of either side

export const isOwn = name => name.startsWith("own/");
/** Where a piece is in the checkout. */
export const place = name => (name === "args.gn" ? join(tree, "out", "Aer", name) : join(tree, name.slice(4)));

// A patch, file by file.
const split = patch => patch.split(/^(?=diff --git )/m).filter(piece => piece.startsWith("diff ")).map(piece => ["own/" + piece.match(/^diff --git a\/(.+) b\//)[1], piece]);
// The pieces in the files of a folder like this one.
const piecesIn = files => new Map(files.filter(([, text]) => text !== undefined).flatMap(([file, text]) => (file === "aer.patch" ? split(text) : [[file, text]])));

const WHAT = ["src", "aer.patch", "args.gn", "BASE"];
const added = existsSync(join(here, "src")) ? readdirSync(join(here, "src"), { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => join(e.parentPath, e.name).slice(here.length + 1).replaceAll("\\", "/")) : [];
/** What this repository has, committed or not. */
export const ours = piecesIn([...added, ...WHAT.slice(1)].map(file => [file, read(join(here, file))]));

// Whatever this person has set for their own git, a patch reads the same.
const DIFF = ["-c", "core.quotepath=off", "diff", "HEAD", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--ignore-submodules=all", "--src-prefix=a/", "--dst-prefix=b/", "-U3", "--inter-hunk-context=0", "--diff-algorithm=myers", "--indent-heuristic"];
const listed = args => git(tree, args).split("\0").filter(Boolean);
/** What the checkout has. */
export const theirs = new Map();
export function look(names) {
  const own = names?.filter(isOwn).map(name => name.slice(4));
  // A file someone has told git to add is as much Aer's as one they have not.
  const more = names ?? [...listed(["ls-files", "--others", "--exclude-standard", "-z"]), ...listed([...DIFF, "--diff-filter=A", "--name-only", "-z"])].map(file => "src/" + file).concat([...ours.keys(), "args.gn"]);
  const patch = own && !own.length ? "" : git(tree, [...DIFF, "--diff-filter=a", "--", ...(own ?? [])]);
  for (const name of names ?? []) theirs.delete(name);
  for (const [name, piece] of split(patch)) theirs.set(name, plain(piece));
  for (const name of more) if (/^src\/|^args\.gn$/.test(name) && existsSync(place(name))) theirs.set(name, read(place(name)));
  theirs.set("BASE", git(tree, ["rev-parse", "HEAD"]));
}
look();

// Each machine has its own processor, and a Mac builds the browser in one piece
// and without the checks Chromium has for its own developers.
const MACHINES = ["target_cpu", "is_component_build", "dcheck_always_on"].map(name => new RegExp(`^[ \\t]*${name}\\s*=.*(\\n|$)`, "m"));
/** The build settings for a side that has some, which goes on building the way that suits its machine. */
export function settings(text, other) {
  if (other === undefined) return text;
  for (const its of MACHINES) {
    const line = its.test(other) ? other.match(its)[0].trim() + "\n" : "";
    text = its.test(text) ? text.replace(its, () => line) : line ? text.replace(/\n*$/, "\n") + line : text;
  }
  return text;
}
// The part of a piece that counts. How git shortens the fingerprints of files,
// and which function it names beside a place, is its own affair.
const bare = (name, text) => (isOwn(name) ? text.replace(/^index .*\n/gm, "").replace(/^(@@ -[\d,]+ \+[\d,]+ @@).*$/gm, "$1") : name === "args.gn" ? MACHINES.reduce((rest, its) => rest.replace(its, ""), text).trim() : name === "BASE" ? text.trim() : text);
const mark = (name, text) => (text === undefined ? undefined : createHash("sha256").update(bare(name, text), "latin1").digest("hex"));

/** What a piece of the patch makes of Chromium's own file, tried on a copy: its text, null for no file at all, or why it does not fit. */
const tried = new Map();
export function patched(name, piece) {
  const key = name + mark(name, piece);
  if (tried.has(key)) return tried.get(key);
  const trial = mkdtempSync(join(tmpdir(), "aer-patch-"));
  let made;
  try {
    write(join(trial, name), git(tree, ["show", "HEAD:" + name.slice(4)]));
    git(join(trial, "own"), ["apply", "--whitespace=nowarn", "-"], piece);
    made = { text: read(join(trial, name)) ?? null };
  } catch (error) {
    made = { trouble: String(error.stderr || error.message).trim() };
  }
  rmSync(trial, { recursive: true, force: true });
  tried.set(key, made);
  return made;
}
// Two patches can be written differently and do the same.
const gives = (name, piece) => patched(name, piece).text === (read(place(name)) ?? null);

// ---- what each side has had before

/** Every state of it that this branch's commits hold, the newest first. */
const states = (() => {
  let commits = [];
  try {
    commits = git(here, ["log", "--full-history", "--format=%H", "HEAD", "--", ...WHAT]).split("\n").filter(Boolean);
  } catch {
    // Nothing is committed yet.
  }
  const lists = commits.map(commit => [...git(here, ["ls-tree", "-r", "-z", commit, "--", ...WHAT]).matchAll(/\d+ blob (\w+)\t([^\0]+)\0/g)].map(([, id, file]) => [file, id]));
  const texts = new Map(), ids = new Set(lists.flat().map(([, id]) => id));
  const all = ids.size ? git(here, ["cat-file", "--batch"], [...ids].join("\n") + "\n") : "";
  for (let at = 0; at < all.length; ) {
    const from = all.indexOf("\n", at) + 1, [id, , size] = all.slice(at, from).split(" ");
    texts.set(id, plain(all.slice(from, from + Number(size))));
    at = from + Number(size) + 1;
  }
  return commits.map((commit, n) => ({ commit, pieces: piecesIn(lists[n].map(([file, id]) => [file, texts.get(id)])) }));
})();
/** Whether one of them has this very piece, so that nothing is lost with it. */
export const inCommit = (name, text) => states.some(state => mark(name, state.pieces.get(name)) === mark(name, text));
const wasOurs = name => inCommit(name, theirs.get(name)) || (isOwn(name) && [...new Set(states.map(state => state.pieces.get(name)))].some(piece => piece !== undefined && gives(name, piece)));
// The state with the most pieces for which this holds.
const nearest = holds => states.map(state => [state, [...state.pieces].filter(([name, text]) => holds(name, mark(name, text))).length]).reduce((best, next) => (next[1] > best[1] ? next : best), [undefined, 0])[0];

// What the two last agreed on, as a mark of each piece here and there. It is
// kept in the checkout. Where neither script has run yet, the commit that the
// checkout is most like is what it was made from.
const notes = join(tree, "out", "Aer", "aer-laid.json");
let agreed = {};
try {
  agreed = JSON.parse(readFileSync(notes, "utf8"));
} catch {
  const from = nearest((name, its) => its === mark(name, theirs.get(name)));
  for (const [name, text] of from?.pieces ?? []) agreed[name] = [mark(name, text), mark(name, text)];
}
const isSame = name => ours.has(name) && theirs.has(name) && (mark(name, ours.get(name)) === mark(name, theirs.get(name)) || (isOwn(name) && gives(name, ours.get(name))));
/** Writes down where the two agree now. Where they do not, what they last agreed on stands. */
export function note() {
  for (const name of new Set([...ours.keys(), ...theirs.keys(), ...Object.keys(agreed)])) {
    if (isSame(name)) agreed[name] = [mark(name, ours.get(name)), mark(name, theirs.get(name))];
    else if (!ours.has(name) && !theirs.has(name)) delete agreed[name];
  }
  write(notes, JSON.stringify(agreed, null, 1));
}

/**
 * How a piece stands:
 * "same";
 * "ahead", when only this repository has moved on, or the checkout has nothing there to lose;
 * "behind", when only the checkout has moved on;
 * "gone", when the checkout has taken away what is here as it was;
 * "both", when each has moved on, or it cannot be told.
 */
function standing(name) {
  const [mine, its] = [mark(name, ours.get(name)), mark(name, theirs.get(name))], [was, lay] = agreed[name] ?? [];
  if (isSame(name)) return "same";
  if (!its) return mine === was && kinds.has(kind(name)) ? "gone" : "ahead";
  if (its === lay) return "ahead";
  if (mine && mine === was) return "behind";
  if (wasOurs(name)) return "ahead";
  return mine || was ? "both" : "behind";
}
// A checkout with nothing of a kind has been cleaned, or is new. Nobody took all of it away on purpose.
const kind = name => name.slice(0, 4);
const kinds = new Set([...theirs.keys()].map(kind));
const stand = new Map([...new Set([...ours.keys(), ...theirs.keys()])].sort().map(name => [name, standing(name)]));
// A patch is for one commit of Chromium. If the checkout is at another, all of the patch has to come from there,
// also what does the same but has moved to other lines.
if (stand.get("BASE") !== "same")
  for (const [name, how] of stand) {
    if (!isOwn(name)) continue;
    if (how === "ahead") stand.set(name, "both");
    if (how === "same" && mark(name, ours.get(name)) !== mark(name, theirs.get(name))) stand.set(name, "behind");
  }
export const base = stand.get("BASE");
export const those = (...hows) => [...stand].filter(([, how]) => hows.includes(how)).map(([name]) => name);

/** Pieces by the names people know them by. */
export const told = names => names.map(name => "  " + (name === "BASE" ? "the Chromium commit it is all for" : isOwn(name) ? name.slice(4) + " (Chromium's own)" : name.replace(/^src\//, "")));
/** Stops where both sides have moved on, before anything is touched. */
export function stopAtBoth() {
  const both = those("both");
  if (!both.length) return;
  stop("Changed both here and in the checkout since the two last agreed:", told(both), "Nothing was touched. To bring them together:", "  node chromium/export.mjs --branch    puts what the checkout has on a branch, from-checkout", "  git merge from-checkout              once what is here is committed", "  node chromium/import.mjs             puts the result into the checkout");
}

/** Makes a branch of what the checkout has, starting at the commit the two last agreed on. Nothing else is touched. */
export function branch(to) {
  if (!those("both", "behind", "gone").length) stop("The checkout has nothing of its own. This repository is only ahead of it: node chromium/import.mjs");
  const from = nearest((name, its) => its === agreed[name]?.[0]);
  if (!from) stop("No commit here is anything like what the checkout has, so there is no telling where it began.");
  const has = ref => {
    try {
      return git(here, ["rev-parse", "--verify", "--quiet", ref]).trim();
    } catch {
      return "";
    }
  };
  if (has("refs/heads/" + to) && git(here, ["rev-list", "-1", to, "--not", "HEAD"])) stop(`There is a branch ${to} already, and it is not merged yet. Merge it, or take it away: git branch -D ${to}`);
  if (has("HEAD") === has("refs/heads/" + to) && git(here, ["rev-parse", "--abbrev-ref", "HEAD"]).trim() === to) stop(`This is the branch ${to}. Go back to your own first.`);
  const all = new Map([...[...from.pieces].filter(([name]) => !kinds.has(kind(name))), ...theirs]);
  if (all.has("args.gn")) all.set("args.gn", settings(all.get("args.gn"), from.pieces.get("args.gn")));
  const files = [...[...all].filter(([name]) => !isOwn(name)), ["aer.patch", patchOf(all)]];
  const prefix = git(here, ["rev-parse", "--show-prefix"]).trim(), folder = mkdtempSync(join(tmpdir(), "aer-branch-")), env = { GIT_INDEX_FILE: join(folder, "index") };
  git(here, ["read-tree", from.commit], undefined, env);
  const gone = git(here, ["ls-files", "-z", "--", ...WHAT], undefined, env).split("\0").filter(Boolean).map(file => `0 ${"0".repeat(40)}\t${prefix}${file}\n`);
  const now = files.map(([file, text]) => `100644 ${git(here, ["hash-object", "-w", "--stdin"], text).trim()}\t${prefix}${file}\n`);
  git(here, ["update-index", "--index-info"], gone.join("") + now.join(""), env);
  const root = git(here, ["write-tree"], undefined, env).trim();
  rmSync(folder, { recursive: true, force: true });
  const commit = git(here, ["commit-tree", root, "-p", from.commit, "-m", "What was done in the Chromium checkout"]).trim();
  git(here, ["branch", "--no-track", "-f", to, commit]);
  return git(here, ["log", "-1", "--format=%h %s", from.commit]).trim();
}
/** The patch these pieces make, in git's own order. */
export const patchOf = pieces => [...pieces].filter(([name]) => isOwn(name)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, piece]) => piece).join("");
