// How builds are numbered, how one is laid out for the Aer on this computer,
// and which of them the starter runs. No browser is needed: where the host
// would be there is a small program that says which build it is from. What a
// running Aer does with a newer build is in chromium/builds.test.mjs. Run with:
//   node build.mjs && node --test test/updates.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { numberAfter } from "../build-number.mjs";
import { payloadFiles } from "../chromium/payload.mjs";

let home; // a package, and beside it the folder Aer has its things in
let data;
const updates = name => join(data, "updates", name);
const write = (file, what) => writeFileSync(file, typeof what === "string" ? what : JSON.stringify(what));
const read = file => JSON.parse(readFileSync(file, "utf8"));

before(() => {
  home = mkdtempSync(join(tmpdir(), "aer-updates-"));
  data = join(home, "data");
  for (const dir of ["runtime", "app", "modules/node_modules", "data/updates"]) mkdirSync(join(home, dir), { recursive: true });
  cpSync("dist/aer-boot.cjs", join(home, "runtime", "boot.cjs"));
  write(join(home, "aer-package.json"), { generation: 1, chrome: "browser", launcher: "launcher" });
  write(join(home, "app", "build.json"), { stamp: "0.0.1b10", number: 10, base: "", generation: 1 });
  write(join(home, "app", "host.cjs"), `console.log("the package's own")`);
});
after(() => rmSync(home, { recursive: true, force: true }));

function run(file, env = {}, heard = () => {}) {
  return new Promise(done => {
    const child = spawn(process.execPath, [file], { env: { ...process.env, AER_DATA: data, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => ((out += chunk), heard(out)));
    child.on("exit", code => done({ code, out: out.trim() }));
  });
}
const start = () => run(join(home, "runtime", "boot.cjs"));
function lay(number, host = `console.log("update ${number}")`, more = {}) {
  mkdirSync(updates("b" + number), { recursive: true });
  write(updates("b" + number + "/host.cjs"), host);
  write(updates("current.json"), { stamp: "0.0.1b" + number, number, base: "", generation: 1, ...more });
}

test("of two builds the one made later has the higher number, whichever computer it was made on", () => {
  const noon = Date.UTC(2026, 11, 23, 12);
  assert.equal(numberAfter(0, noon + 5000) - numberAfter(0, noon), 5);
  assert.ok(numberAfter(0, noon) > 1000, "and higher than any that were counted one by one");
  assert.equal(numberAfter(numberAfter(0, noon), noon), numberAfter(0, noon) + 1, "no two made here have the same, however fast");
  assert.equal(numberAfter(numberAfter(0, noon), noon - 86_400_000), numberAfter(0, noon) + 1, "nor if the clock has been put back");
});

test("the starter runs the newest build that fits, and goes back from one that does not come up", async () => {
  assert.equal((await start()).out, "the package's own");
  lay(9);
  assert.equal((await start()).out, "the package's own", "one that is older is of no use");
  lay(30, undefined, { generation: 2 });
  assert.equal((await start()).out, "the package's own", "nor one for another package");
  lay(20);
  assert.equal((await start()).out, "update 20");
  assert.deepEqual(readdirSync(updates("")).filter(name => name.startsWith("b")), ["b20"], "the others are finished with");
  // Nothing has said that it came up.
  assert.equal((await start()).out, "update 20", "it is given another try");
  assert.equal((await start()).out, "the package's own", "and then no more");
  lay(21, `throw new Error("not a good one")`);
  assert.match((await start()).out, /The update did not start: Error: not a good one/);
  assert.equal((await start()).out, "the package's own", "one that fails at once is not tried again");
  lay(22);
  assert.equal((await start()).out, "update 22", "the next that comes is");
});

test("a hot update is laid out whole, and what comes of it is said", async () => {
  const alone = await run("chromium/hot-update.mjs");
  assert.match(alone.out, /^0\.0\.1b\d+ is there for the next start of Aer; none is running\./);
  const made = read(updates("current.json"));
  assert.deepEqual([made.hot, made.stamp, made.number], [true, read("dist/build.json").stamp, read("dist/build.json").number]);
  for (const [name, file] of payloadFiles()) assert.ok(readFileSync(updates("b" + made.number + "/" + name)).equals(readFileSync(file)), name);
  // An Aer that runs, played by this test, answers as soon as a newer build is there.
  write(updates("running.json"), { pid: process.pid, generation: made.generation });
  const answered = async answer => {
    let last = read(updates("current.json")).number;
    const looking = setInterval(() => {
      const { number } = existsSync(updates("current.json")) ? read(updates("current.json")) : { number: last };
      if (number > last) write(updates("taken.json"), { number: (last = number), ...answer });
    }, 10);
    const { out } = await run("chromium/hot-update.mjs");
    clearInterval(looking);
    return out;
  };
  assert.match(await answered({ inPlace: true }), /is in the Aer that is running\. \([\d.]+ s\)$/);
  assert.match(await answered({ restart: true }), /it takes a restart/);
  assert.match(await answered({ trouble: "TypeError: x is not a function" }), /did not come up, and the one before it is back: TypeError: x is not a function/);
  write(updates("running.json"), { pid: process.pid, generation: 0 });
  assert.ok((await run("chromium/hot-update.mjs")).out.includes(`needs a package of generation ${made.generation}, and the Aer that is running is of generation 0`));
});
