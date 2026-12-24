// Tests of the parts of Aer that the host program adds to the Chromium build:
// terminals, tasks, the review of changes, and the agent's panel. Each starts
// the host, which starts the browser with a throwaway profile, lets the host
// walk itself through the feature, and checks what it reports. Run with:
//   node build.mjs && node --test test/chromium/
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ALWAYS, Hosted, crashesIn, sleep, startSite, until } from "./harness.mjs";
import { startClaude } from "./claude.mjs";

// Runs the host with a walk switched on and gives back what it printed, by label.
function walk(env, seconds = 150, prepare = () => {}) {
  const profile = mkdtempSync(join(tmpdir(), "aer-host-test-"));
  prepare(profile);
  // What is typed into a terminal here stays out of the person's own history,
  // and their shell's settings out of the test.
  writeFileSync(join(profile, ".zshrc"), "");
  const own = { ZDOTDIR: profile, HISTFILE: join(profile, "history"), AER_DATA: profile };
  return new Promise((done, fail) => {
    const host = spawn(process.execPath, [resolve("dist/host.cjs"), "--user-data-dir", profile, ...["--disable-features=CalculateNativeWinOcclusion", "--window-position=60,60", ...ALWAYS].map(a => "--pass=" + a)], { env: { ...process.env, ...own, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    host.stdout.on("data", chunk => (out += chunk));
    host.stderr.on("data", chunk => (out += chunk));
    const timer = setTimeout(() => host.kill(), seconds * 1000);
    host.on("error", fail);
    host.on("close", () => {
      clearTimeout(timer);
      const crashes = crashesIn(profile).length;
      setTimeout(() => rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }), 500);
      const said = {};
      for (const line of out.split("\n")) {
        const found = line.match(/^AER_HOST_(?:TERM|TEST) ([a-z]+) (.*)$/);
        if (found) said[found[1]] = found[2].trim();
      }
      said.fatal = out.split("\n").find(line => line.includes(":FATAL:")) ?? (crashes ? "a process of the browser died" : null);
      done(said);
    });
  });
}

test("terminals, tasks, the review of changes, and the smaller hosted pieces", async () => {
  const said = await walk({ AER_HOST_TEST_TERM: "1" });
  assert.equal(said.fatal, null);
  assert.ok(Array.isArray(JSON.parse(said.agents)), "the installed coding agents are listed");
  assert.match(said.read, /host-says-42/, "a command typed by a tool ran, and its output can be read back");
  assert.match(said.drawn, /host-says-42/, "the terminal page drew it");
  assert.match(said.tab, /work/, "the terminal is shown as a work tab");
  const task = JSON.parse(said.task);
  assert.deepEqual(task, { branch: "aer/try-it", made: true });
  const diff = JSON.parse(said.diff);
  assert.equal(diff.branch, "aer/try-it");
  assert.equal(diff.changed, true, "an edit shows in the review");
  assert.deepEqual(diff.untracked, ["new.txt"]);
  assert.match(said.remove, /modified or untracked/, "a working copy with changes is not thrown away");
  assert.match(said.arc, /^(true|false) icon data:image\//, "Arc is looked for, and a site's icon is fetched as data");
  assert.match(said.reviewpage, /Changes/, "the review page is answered by the host");
});

test("the agent's panel: reads the shared page, opens a tab of its own, asks before acting, answers", async () => {
  const site = await startSite();
  const claude = await startClaude(shared => [
    [[{ type: "text", text: "Reading it." }, { type: "tool_use", id: "toolu_1", name: "read_page", input: { tab: shared } }], "tool_use"],
    [[{ type: "tool_use", id: "toolu_2", name: "open_tab", input: { url: site.origin + "/two" } }], "tool_use"],
    [[{ type: "tool_use", id: "toolu_3", name: "confirm_with_user", input: { action: "Send a note saying the page was read" } }], "tool_use"],
    [[{ type: "tool_use", id: "toolu_4", name: "remember", input: { name: "Coffee order", text: "Flat white, no sugar." } }], "tool_use"],
    [[{ type: "text", text: "Done: the page is the first test page." }], "end_turn"],
  ]);
  try {
    const said = await walk({ AER_HOST_TEST: "What is this page? Then tell its owner.", AER_HOST_TEST_PAGE: site.origin + "/one", AER_AGENT_URL: claude.url, AER_AGENT_KEY: "test-key" }, 150, profile => {
      // A note kept by an earlier conversation.
      mkdirSync(join(profile, "aer-host", "memory"), { recursive: true });
      writeFileSync(join(profile, "aer-host", "memory", "name.md"), "Call them Sam.");
    });
    assert.equal(said.fatal, null);
    assert.match(said.engine, /"engine":"key"/);
    assert.ok(JSON.parse(said.offered).includes("Ask the agent | " + (process.platform === "darwin" ? "⌘Enter" : "Ctrl+Enter")), "several words in the command bar can go to the agent: " + said.offered);
    const done = JSON.parse(JSON.parse(JSON.stringify(said.done)));
    assert.deepEqual(done.said, ["Reading it.", "Done: the page is the first test page."]);
    assert.deepEqual(done.steps, ["done: Reading the page", "done: Opening 127.0.0.1:" + new URL(site.origin).port, "done: Remembering Coffee order"]);
    assert.deepEqual(done.notes, []);
    assert.equal(done.agentTabs.length, 1, "the tab it opened is in the agent's group");
    assert.match(done.agentTabs[0], /Aer test two/, "the tabs were: " + said.tabs);
    assert.equal(said.scrollbar, "0", "the page's scrollbar floats over it and takes no room");
    assert.deepEqual(JSON.parse(said.pip), { out: true, back: true }, "a playing video floats while its tab is away, and comes home with it");
    assert.deepEqual(JSON.parse(said.glass), { dark: true, on: true }, "with the sidebar tucked away the glass around the page takes the page's colour");
    const boost = JSON.parse(said.boost);
    assert.equal(boost.styled, "rgb(1, 2, 3)", "a site's own extra style is put into its page");
    assert.equal(boost.zapped, "none", "the element under a right-click can be hidden");
    assert.match(boost.kept, /h1/, "and hiding it is remembered as part of the site's style");
    assert.equal(claude.seen.model, "claude-opus-5-5");
    assert.ok(claude.seen.tools.includes("confirm_with_user"));
    assert.match(claude.seen.results[0], /needle/, "the shared page's text reached the model");
    assert.match(claude.seen.results[1], /Aer test two/);
    assert.match(claude.seen.results[2], /^Approved/, "the person's yes reached the model");
    assert.match(claude.seen.system, /## name\sCall them Sam\./, "notes kept earlier are shown to the model");
    assert.equal(claude.seen.results[3], "Remembered as coffee-order.");
    assert.match(JSON.parse(said.memory), /## coffee-order\sFlat white, no sugar\./, "a note it keeps is a markdown file the next conversation gets");
  } finally {
    await claude.close();
    await site.close();
  }
});

test("the agent's panel asks for no key while Aer is still looking for what the person has", { skip: process.platform === "win32" && "what is slow here is a script" }, async () => {
  const aer = new Hosted();
  const dir = join(aer.profile, "slow");
  mkdirSync(dir);
  // On a busy computer the person's shell is long in saying where their programs are, and so is the search for one there.
  for (const [name, text] of [
    ["shell", `sleep 6; printf '\\n%s' "$PATH"`],
    ["which", `sleep 5; [ "$1" = claude ]`],
  ]) {
    writeFileSync(join(dir, name), "#!/bin/sh\n" + text + "\n");
    chmodSync(join(dir, name), 0o755);
  }
  try {
    await aer.start([], [], { AER_GH: "aer-test-has-no-gh", ANTHROPIC_API_KEY: "", SHELL: join(dir, "shell"), PATH: dir + ":" + process.env.PATH });
    await aer.closeBar();
    await aer.shell.eval(`aerBridge.emit("shortcut", "agent")`);
    let asked = false;
    await until("the panel to say that it runs on Claude Code", async () => {
      asked ||= await aer.shell.eval(`!!document.querySelector(".agent-key")`);
      return aer.shell.eval(`document.querySelector(".agent-engine")?.innerText.includes("Claude Code")`);
    }, 20000);
    assert.ok(!asked);
  } finally {
    await aer.dispose();
  }
});

test("what goes wrong in one place does not end the host, and the browser with it", async () => {
  const aer = new Hosted();
  try {
    await aer.start([], [], { AER_GH: "aer-test-has-no-gh" });
    await aer.shell.eval(`aerHost("no call at all"), 1`);
    await sleep(800);
    assert.ok(aer.alive(), "it is still there");
    assert.equal(await aer.shell.eval(`Promise.race([aer.agentState().then(() => "answered"), new Promise(r => setTimeout(r, 4000, "no answer"))])`), "answered");
  } finally {
    await aer.dispose();
  }
});
