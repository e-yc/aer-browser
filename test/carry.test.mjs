// The two scripts that carry Aer's C++ between this repository and a Chromium
// checkout, tried on small made-up ones: each carries only what was changed on
// its own side, and neither ever undoes what was done on the other.
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { Worker } from "node:worker_threads";

const folders = [];
after(() => folders.forEach(folder => rmSync(folder, { recursive: true, force: true })));
const me = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const PLAIN = ["-c", "core.autocrlf=false", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null"];
const put = (file, text) => (mkdirSync(dirname(file), { recursive: true }), writeFileSync(file, text));
const get = file => (existsSync(file) ? readFileSync(file, "utf8") : null);
const lines = (...changes) => Array.from({ length: 30 }, (_, i) => changes.find(([n]) => n === i + 1)?.[1] ?? `line ${i + 1}`).join("\n") + "\n";

// Chromium has two files that Aer changes; Aer adds two of its own.
function world() {
  const folder = mkdtempSync(join(tmpdir(), "aer-carry-"));
  folders.push(folder);
  const [tree, repo] = [join(folder, "tree"), join(folder, "repo")];
  const git = (cwd, ...args) => execFileSync("git", [...PLAIN, ...args], { cwd, encoding: "utf8", env: { ...process.env, ...me }, stdio: ["ignore", "pipe", "pipe"] });
  put(join(tree, "chrome/one.cc"), lines());
  put(join(tree, "chrome/two.cc"), lines());
  put(join(tree, ".gitignore"), "out/\n");
  // Chromium has git name the function a change is in, as this repository does not.
  put(join(tree, ".gitattributes"), "*.cc diff=cpp\n");
  git(tree, "init", "-q");
  git(tree, "add", "-A");
  git(tree, "commit", "-qm", "base");
  const w = {
    tree,
    repo,
    there: name => get(join(tree, name)),
    here: name => get(join(repo, "chromium", name)),
    change: (name, text) => put(join(tree, name), text),
    write: (name, text) => put(join(repo, "chromium", name), text),
    gitThere: (...args) => git(tree, ...args),
    git: (...args) => git(repo, ...args),
    commit: what => (git(repo, "add", "-A"), git(repo, "commit", "-qm", what)),
    // In a thread of its own, which starts sooner than a program.
    run: async (script, ...args) => {
      const worker = new Worker(join(repo, "chromium", script + ".mjs"), { argv: [tree, ...args], env: { ...process.env, ...me }, stdout: true, stderr: true });
      let fell = "";
      worker.on("error", error => (fell = "FELL OVER: " + error.stack));
      const [out, trouble, [code]] = await Promise.all([text(worker.stdout), text(worker.stderr), once(worker, "exit")]);
      return { ok: code === 0, says: out + trouble + fell };
    },
    // Changes this repository's patch, as someone does who has no checkout.
    patch: (changed, ...how) => {
      const copy = join(folder, "patching");
      rmSync(copy, { recursive: true, force: true });
      cpSync(join(tree, ".git"), join(copy, ".git"), { recursive: true });
      rmSync(join(copy, ".git", "index"), { force: true });
      git(copy, "reset", "-q", "--hard");
      rmSync(join(copy, ".gitattributes"));
      for (const [name, text] of Object.entries(changed)) put(join(copy, name), text);
      put(join(repo, "chromium/aer.patch"), git(copy, "diff", ...how, "HEAD", "--", "chrome"));
    },
  };
  for (const file of ["known", "import", "export"]) cpSync(resolve("chromium", file + ".mjs"), join(repo, "chromium", file + ".mjs"), { recursive: true });
  w.write("BASE", w.gitThere("rev-parse", "HEAD"));
  w.write("args.gn", `# Aer\nis_debug = false\ntarget_cpu = "x64"\n\ncodecs = true\n`);
  w.write("src/chrome/aer/a.cc", "a first\n");
  w.write("src/chrome/aer/b.cc", "b first\n");
  w.patch({ "chrome/one.cc": lines([5, "five, by Aer"]) });
  git(repo, "init", "-q");
  w.commit("first");
  return w;
}
const [A, B] = ["src/chrome/aer/a.cc", "src/chrome/aer/b.cc"];
const clean = w => w.git("status", "--short", "--", "chromium").trim();

describe("carrying", { concurrency: true }, () => {
  test("a clean checkout gets everything, and nothing is written twice", async () => {
    const w = world();
    assert.match((await w.run("export")).says, /Nothing was changed in the checkout[^]*This repository is ahead[^]*chrome\/aer\/a\.cc/);
    assert.equal(clean(w), "", "export took something away");
    const first = await w.run("import");
    assert.ok(first.ok, first.says);
    assert.match(first.says, /2 of the files Aer adds, changes to 1 of Chromium's own, and the build settings[^]*autoninja/);
    assert.deepEqual([w.there("chrome/aer/a.cc"), w.there("chrome/one.cc"), w.there("out/Aer/args.gn")], ["a first\n", lines([5, "five, by Aer"]), w.here("args.gn")]);
    const written = ["chrome/aer/a.cc", "chrome/one.cc", "out/Aer/args.gn"].map(name => statSync(join(w.tree, name)).mtimeMs);
    assert.match((await w.run("import")).says, /^The checkout has everything that is new here\.\n$/);
    assert.deepEqual(["chrome/aer/a.cc", "chrome/one.cc", "out/Aer/args.gn"].map(name => statSync(join(w.tree, name)).mtimeMs), written);
    assert.match((await w.run("export")).says, /^Nothing was changed in the checkout since the two last agreed\.\n$/);
    assert.equal(clean(w), "");
  });

  for (const noted of [true, false])
    test("each script carries what was changed on its own side, and leaves the other's, " + (noted ? "from its note" : "from the commits alone"), async () => {
      const w = world();
      await w.run("import");
      // Work here, on another machine say, and work in the checkout.
      w.write(A, "a second\n");
      w.write("src/chrome/aer/new-here.cc", "new here\n");
      w.patch({ "chrome/one.cc": lines([5, "five, by Aer"]), "chrome/two.cc": lines([20, "twenty, from here"]) });
      w.commit("second");
      w.change("chrome/aer/b.cc", "b from there\n");
      w.change("chrome/aer/new-there.cc", "new there\n");
      w.change("chrome/one.cc", lines([5, "five, by Aer"], [25, "twenty-five, from there"]));
      w.change("out/Aer/args.gn", w.there("out/Aer/args.gn") + "widevine = true\n");
      if (!noted) rmSync(join(w.tree, "out/Aer/aer-laid.json"));
      const steps = {
        async import() {
          const { ok, says } = await w.run("import");
          assert.ok(ok, says);
          if (noted) assert.match(says, /work of its own here, which stays[^]*aer\/b\.cc[^]*new-there\.cc/);
          assert.deepEqual(["a.cc", "b.cc", "new-here.cc", "new-there.cc"].map(name => w.there("chrome/aer/" + name)), ["a second\n", "b from there\n", "new here\n", "new there\n"]);
          assert.deepEqual([w.there("chrome/one.cc"), w.there("chrome/two.cc")], [lines([5, "five, by Aer"], [25, "twenty-five, from there"]), lines([20, "twenty, from here"])]);
          assert.match(w.there("out/Aer/args.gn"), /widevine/);
        },
        async export() {
          const { ok, says } = await w.run("export");
          assert.ok(ok, says);
          assert.deepEqual([w.here(A), w.here(B), w.here("src/chrome/aer/new-here.cc"), w.here("src/chrome/aer/new-there.cc")], ["a second\n", "b from there\n", "new here\n", "new there\n"]);
          assert.match(w.here("aer.patch"), /\+twenty-five, from there[^]*\+twenty, from here/);
          assert.match(w.here("args.gn"), /widevine/);
        },
      };
      for (const step of noted ? ["import", "export"] : ["export", "import"]) await steps[step]();
      // And then the two agree.
      w.commit("third");
      assert.match((await w.run("import")).says, /^The checkout has everything/);
      assert.match((await w.run("export")).says, /^Nothing was changed/);
      assert.equal(clean(w), "");
    });

  test("what was changed on both sides stops both, and a branch brings the two together", async () => {
    const w = world();
    await w.run("import");
    w.write(A, "from the other machine\na first\n");
    w.write("args.gn", w.here("args.gn").replace("codecs = true", "codecs = true\nwidevine = true"));
    w.commit("second");
    w.change("chrome/aer/a.cc", "a first\nfrom this checkout\n");
    const before = [w.there("chrome/aer/a.cc"), w.there("out/Aer/args.gn")];
    for (const script of ["import", "export"]) {
      const { ok, says } = await w.run(script);
      assert.ok(!ok);
      assert.match(says, /Changed both here and in the checkout[^]*chrome\/aer\/a\.cc\nNothing was touched/);
      assert.ok(!says.includes("args.gn"), says);
    }
    assert.deepEqual([[w.there("chrome/aer/a.cc"), w.there("out/Aer/args.gn")], clean(w)], [before, ""]);
    // Work in progress here does not come into it.
    w.write(B, "b in progress\n");
    const made = await w.run("export", "--branch");
    assert.ok(made.ok, made.says);
    assert.match(made.says, /starts at "\w+ first"/);
    assert.equal(clean(w), "M " + "chromium/" + B, "only what was in progress");
    assert.equal(w.git("diff", "--name-only", "from-checkout~1", "from-checkout").trim(), "chromium/" + A);
    // Until it is merged, the checkout's work is not here, and is not to be written over.
    assert.ok(!(await w.run("import")).ok);
    assert.match((await w.run("export", "--branch")).says, /a branch from-checkout already/);
    w.commit("third");
    w.git("merge", "-q", "--no-edit", "from-checkout");
    const { ok, says } = await w.run("import");
    assert.ok(ok, says);
    assert.deepEqual([w.there("chrome/aer/a.cc"), w.there("chrome/aer/b.cc")], ["from the other machine\na first\nfrom this checkout\n", "b in progress\n"]);
    assert.match(w.there("out/Aer/args.gn"), /widevine/);
    assert.match((await w.run("export")).says, /^Nothing was changed/);
  });

  test("a file that both have added is the same only if it says the same", async () => {
    const w = world();
    await w.run("import");
    w.write("src/chrome/aer/new.cc", "new\n");
    w.change("chrome/aer/new.cc", "new\n");
    assert.match((await w.run("import")).says, /has everything/);
    w.write("src/chrome/aer/other.cc", "from here\n");
    w.change("chrome/aer/other.cc", "from there\n");
    for (const script of ["import", "export"]) assert.match((await w.run(script)).says, /Changed both[^]*other\.cc\nNothing was touched/);
    // Nor is it settled who is right about one that is taken away here, and worked on there.
    w.write("src/chrome/aer/other.cc", "from there\n");
    rmSync(join(w.repo, "chromium", B));
    w.change("chrome/aer/b.cc", "b from there\n");
    for (const script of ["import", "export"]) assert.match((await w.run(script)).says, /Changed both[^]*aer\/b\.cc\nNothing was touched/);
  });

  test("work in progress goes over again and again, but not over what was then changed there", async () => {
    const w = world();
    await w.run("import");
    for (const n of [1, 2]) {
      w.write(B, `try ${n}\n`);
      w.patch({ "chrome/one.cc": lines([5, "five, try " + n]) });
      assert.ok((await w.run("import")).ok);
      assert.deepEqual([w.there("chrome/aer/b.cc"), w.there("chrome/one.cc")], [`try ${n}\n`, lines([5, "five, try " + n])]);
    }
    w.change("chrome/aer/b.cc", "mended there\n");
    w.write(B, "try 3\n");
    assert.ok(!(await w.run("import")).ok);
    assert.ok(!(await w.run("export")).ok);
    assert.deepEqual([w.there("chrome/aer/b.cc"), w.here(B)], ["mended there\n", "try 3\n"]);
  });

  test("what is taken away on one side goes on the other, as long as a commit has it", async () => {
    const w = world();
    w.write("src/chrome/aer/c.cc", "c\n");
    w.commit("second");
    w.write("src/chrome/aer/d.cc", "never committed\n");
    await w.run("import");
    // Taken away here, and its change to Chromium's own file with it.
    rmSync(join(w.repo, "chromium", B));
    rmSync(join(w.repo, "chromium/src/chrome/aer/d.cc"));
    w.patch({});
    const { says } = await w.run("import");
    assert.deepEqual([w.there("chrome/aer/b.cc"), w.there("chrome/aer/d.cc"), w.there("chrome/one.cc")], [null, "never committed\n", lines()]);
    assert.match(says, /No commit holds them, so they are still in the checkout:\n {2}chrome\/aer\/d\.cc/);
    assert.match((await w.run("export")).says, /Nothing was changed/);
    assert.equal(w.here("src/chrome/aer/d.cc"), null, "it is not brought back");
    // Gone there. The other way round it is put back, as it may have been an accident.
    w.commit("third");
    rmSync(join(w.tree, "chrome/aer/c.cc"));
    assert.match((await w.run("import")).says, /were gone from the checkout, and are back[^]*c\.cc/);
    assert.equal(w.there("chrome/aer/c.cc"), "c\n");
    rmSync(join(w.tree, "chrome/aer/c.cc"));
    assert.match((await w.run("export")).says, /Taken away, as they are in the checkout:\n {2}chrome\/aer\/c\.cc/);
    assert.deepEqual([w.here("src/chrome/aer/c.cc"), w.here(A)], [null, "a first\n"]);
    w.write("src/chrome/aer/f.cc", "never committed\n");
    await w.run("import");
    rmSync(join(w.tree, "chrome/aer/f.cc"));
    assert.match((await w.run("export")).says, /No commit holds them, so they are still here:\n {2}chrome\/aer\/f\.cc/);
    assert.equal(w.here("src/chrome/aer/f.cc"), "never committed\n");
    // One that neither has any more is forgotten: a file of that name may come again, and be another.
    rmSync(join(w.repo, "chromium/src/chrome/aer/f.cc"));
    await w.run("import");
    w.change("chrome/aer/f.cc", "another one\n");
    assert.match((await w.run("export")).says, /Brought from the checkout:\n {2}chrome\/aer\/f\.cc/);
  });

  test("a checkout that was cleaned gets everything again, and takes nothing away here", async () => {
    const w = world();
    await w.run("import");
    w.gitThere("checkout", "-q", "--", ".");
    w.gitThere("clean", "-fdq");
    assert.equal(w.there("chrome/aer/a.cc"), null);
    assert.match((await w.run("export")).says, /This repository is ahead/);
    assert.equal(clean(w), "");
    assert.match((await w.run("export", "--branch")).says, /nothing of its own/);
    assert.ok((await w.run("import")).ok);
    assert.deepEqual([w.there("chrome/aer/a.cc"), w.there("chrome/one.cc")], ["a first\n", lines([5, "five, by Aer"])]);
    // Cleaned of the files Aer adds, but with work of its own in another: the branch has that, and all the rest.
    w.gitThere("clean", "-fdq");
    w.change("chrome/two.cc", lines([9, "nine, from there"]));
    const made = await w.run("export", "--branch");
    assert.ok(made.ok, made.says);
    assert.equal(w.git("diff", "--name-only", "HEAD", "from-checkout").trim(), "chromium/aer.patch");
  });

  test("a patch that does not fit, or is for another commit, touches nothing", async () => {
    const w = world();
    await w.run("import");
    w.write(A, "a second\n");
    w.write("aer.patch", w.here("aer.patch").replace(" line 4\n", " line four\n"));
    const { ok, says } = await w.run("import");
    assert.ok(!ok);
    assert.match(says, /does not fit these[^]*chrome\/one\.cc[^]*Nothing was touched/);
    assert.equal(w.there("chrome/aer/a.cc"), "a first\n");
    w.git("checkout", "-q", "--", "chromium");
    // This repository has gone on to another Chromium.
    const base = w.here("BASE");
    w.write("BASE", "1234567890123456789012345678901234567890\n");
    for (const script of ["import", "export"]) {
      const got = await w.run(script);
      assert.ok(!got.ok);
      assert.match(got.says, /Nothing was touched\. Check that commit out there/);
    }
    w.write("BASE", base);
    // The checkout has: Aer's change is the same, a line further down.
    w.gitThere("stash", "-q");
    w.change("chrome/one.cc", "a new first line\n" + lines());
    w.gitThere("commit", "-qam", "newer");
    w.change("chrome/one.cc", "a new first line\n" + lines([5, "five, by Aer"]));
    assert.match((await w.run("import")).says, /Nothing was touched\. If the checkout has gone on[^]*export/);
    const patch = w.here("aer.patch");
    w.write("aer.patch", patch.replace("+five, by Aer", "+five, by Aer once more"));
    assert.match((await w.run("export")).says, /Changed both[^]*chrome\/one\.cc \(Chromium's own\)\nNothing was touched/);
    w.write("aer.patch", patch);
    assert.ok((await w.run("export")).ok);
    assert.equal(w.here("BASE"), w.gitThere("rev-parse", "HEAD"));
    assert.match(w.here("aer.patch"), /@@ -3,7 \+3,7 @@/);
    w.commit("newer");
    assert.match((await w.run("import")).says, /has everything/);
  });

  test("each machine goes on building for its own processor, in one piece or in many, and with Chromium's checks or without", async () => {
    const w = world();
    const all = (debug, pieces, cpu, codecs, checks = "") => `# Aer\nis_debug = ${debug}\nis_component_build = ${pieces}\ntarget_cpu = "${cpu}"\n\ncodecs = ${codecs}\n${checks}`;
    const NONE = "dcheck_always_on = false\n";
    w.write("args.gn", all(false, true, "x64", true));
    await w.run("import");
    w.change("out/Aer/args.gn", all(false, false, "arm64", true, NONE));
    assert.match((await w.run("import")).says, /has everything/);
    assert.match((await w.run("export")).says, /Nothing was changed/);
    w.write("args.gn", all(false, true, "x64", false));
    assert.match((await w.run("import")).says, /all of Chromium is compiled again/);
    assert.equal(w.there("out/Aer/args.gn"), all(false, false, "arm64", false, NONE));
    w.change("out/Aer/args.gn", all(true, false, "arm64", false, NONE));
    assert.ok((await w.run("export")).ok);
    assert.equal(w.here("args.gn"), all(true, true, "x64", false));
  });

  test("line endings, git's own ways of writing a patch, and files already added there make no difference", async () => {
    const w = world();
    await w.run("import");
    // As a Windows machine checks this repository out.
    for (const name of [A, B, "aer.patch", "args.gn", "BASE"]) w.write(name, w.here(name).replaceAll("\n", "\r\n"));
    assert.match((await w.run("import")).says, /has everything/);
    w.write(B, "b second\r\nand more\r\n");
    assert.ok((await w.run("import")).ok);
    assert.equal(w.there("chrome/aer/b.cc"), "b second\nand more\n");
    w.git("checkout", "-q", "--", "chromium");
    assert.ok((await w.run("import")).ok);
    // The same change, with less around it.
    w.patch({ "chrome/one.cc": lines([5, "five, by Aer"]) }, "-U1");
    assert.match((await w.run("import")).says, /^The checkout has everything that is new here\.\n$/);
    assert.match((await w.run("export")).says, /^Nothing was changed/);
    w.git("checkout", "-q", "--", "chromium");
    for (const [name, value] of [["diff.noprefix", "true"], ["diff.algorithm", "histogram"], ["diff.context", "7"], ["color.ui", "always"], ["diff.mnemonicPrefix", "true"]]) w.gitThere("config", name, value);
    w.change("chrome/aer/e.cc", "e\n");
    w.change("chrome/two.cc", lines([9, "nine, from there"]));
    w.gitThere("add", "-A");
    assert.ok((await w.run("export")).ok);
    assert.equal(w.here("src/chrome/aer/e.cc"), "e\n");
    assert.deepEqual([...w.here("aer.patch").matchAll(/^diff --git (.+)$/gm)].map(m => m[1]), ["a/chrome/one.cc b/chrome/one.cc", "a/chrome/two.cc b/chrome/two.cc"]);
    w.commit("second");
    assert.match((await w.run("import")).says, /has everything/);
  });
});
