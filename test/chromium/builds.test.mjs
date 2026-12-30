// A newer build while Aer runs. One that brings nothing but another interface
// or other cards takes the place of the one that runs, and what is open stays
// open; one with another host waits for a restart. Newer builds are made here
// from the one that runs, and laid out as chromium/hot-update.mjs does.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { payloadFiles } from "../../chromium/payload.mjs";
import { Hosted, STAND_IN, closeAll, sleep, until } from "./harness.mjs";
import { page, startWeb } from "./web.mjs";
import { startClaude } from "./claude.mjs";

const skip = STAND_IN && "ordinary Chrome does not hand a shell the tabs of the one before";
const WINDOWS = process.platform === "win32";
let web;
let slow; // a file that comes in two halves
let rest;
let claude; // the model behind Aer's own agent, which says what a test has it say
let script;
let aer;
let home; // where the host that runs is from
let number;

const FILM = `<canvas id="c" width="320" height="180"></canvas><video id="v" muted autoplay playsinline></video><script>
  const pen = c.getContext("2d");
  setInterval(() => ((pen.fillStyle = "hsl(" + (Date.now() / 20) % 360 + " 60% 50%)"), pen.fillRect(0, 0, c.width, c.height)), 100);
  v.srcObject = c.captureStream(10);
</script>`;

before(async () => {
  if (skip) return;
  web = await startWeb();
  web.site("notes.example", url => page("Notes " + url.pathname.slice(1), `<h1>Notes</h1><input id="note">`));
  web.site("film.example", () => page("A film", FILM));
  slow = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/octet-stream", "content-length": 200_000, "content-disposition": 'attachment; filename="aer-test-slow.bin"' });
    response.write(Buffer.alloc(100_000));
    rest = () => response.end(Buffer.alloc(100_000));
  });
  await new Promise(ready => slow.listen(0, "127.0.0.1", ready));
  claude = await startClaude(shared => script(shared));
  aer = new Hosted();
  // What a restart would start: here it only leaves a word.
  const launcher = join(aer.profile, "start-again");
  writeFileSync(launcher, `#!/bin/sh\necho started > "${join(aer.profile, "started")}"\n`);
  chmodSync(launcher, 0o755);
  // What is typed into a terminal here stays out of the person's own history, and their shell's settings out of the test.
  writeFileSync(join(aer.profile, ".zshrc"), "");
  await aer.start([], web.flags, { AER_GH: "aer-test-has-no-gh", AER_LAUNCHER: launcher, AER_AGENT_URL: claude.url, AER_AGENT_KEY: "test-key", ZDOTDIR: aer.profile, HISTFILE: join(aer.profile, "history") });
  await aer.newTab();
  // Its small programs are started from beside it. The host says where a moment after its shell is up.
  const beside = join(aer.profile, "aer-host", WINDOWS ? "aer-mcp.cmd" : "aer-mcp");
  await until("the host to say where its programs are", () => existsSync(beside));
  const told = readFileSync(beside, "utf8");
  home = dirname(resolve(told.match(/[^"\n]*aer-mcp\.cjs/)[0]));
  number = JSON.parse(readFileSync(join(home, "build.json"), "utf8")).number;
});
after(() => closeAll(aer, web, claude, slow && { close: () => slow.closeAllConnections() ?? slow.close() }));

const updates = name => join(aer.profile, "updates", name);
const said = name => {
  try {
    return JSON.parse(readFileSync(updates(name), "utf8"));
  } catch {
    return null;
  }
};
/** Lays out a newer build: the one that runs with other text at the end of some of its files, by name. Gives its stamp. */
function layOut(more, hot = true) {
  const build = { ...JSON.parse(readFileSync(join(home, "build.json"), "utf8")), number: ++number, stamp: "0.0.0b" + number };
  const dir = updates("b" + number);
  for (const [name, file] of payloadFiles(home)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), name === "build.json" ? JSON.stringify(build) : Buffer.concat([readFileSync(file), Buffer.from(more[name] ?? "")]));
  }
  writeFileSync(updates("current.json.partial"), JSON.stringify({ ...build, ...(hot && { hot }) }));
  renameSync(updates("current.json.partial"), updates("current.json"));
  return build.stamp;
}
const mark = name => ({ "chromium/app.js": `\n;document.documentElement.dataset.made = ${JSON.stringify(name)};` });
// It is there once it has its tabs: one of them is in front, or a new tab's page is.
const shellIs = name => until("the shell of the build " + name, () => aer.shell.eval(`document.documentElement.dataset.made === ${JSON.stringify(name)} && !!document.querySelector(".tab.current, .new-tab.current")`).catch(() => false));
const outcome = () => until("word of what has come of it", () => said("taken.json")?.number === number && said("taken.json"));
const tabs = () => aer.shell.eval(`[...document.querySelectorAll(".tab[data-id]")].map(t => [t.dataset.id, t.querySelector(".tab-name").textContent, t.className, t.querySelector(".tab-state")?.className ?? "", t.querySelector(".tab-tag")?.textContent ?? ""].join(" | "))`);
/** What the button at the foot of the sidebar says, if there is one. */
const button = () => aer.shell.eval(`document.querySelector(".build.update")?.innerText.trim() ?? null`);
const shortcut = name => aer.shell.eval(`aerBridge.emit("shortcut", ${JSON.stringify(name)})`);

async function terminal() {
  await shortcut("new-terminal");
  const target = await until("a terminal", () => aer.target(t => t.url.startsWith("chrome://aer/terminal")));
  const { id } = await until("its tab", async () => (await aer.tabs()).find(t => t.current));
  const text = async () => (await target.eval(`document.querySelector(".xterm-rows")?.innerText ?? ""`)).replaceAll("\u00a0", " ");
  await until("its prompt", async () => (await text()).trim(), 20000);
  await sleep(500);
  return {
    id,
    text,
    async enter(line) {
      await target.send("Input.insertText", { text: line });
      for (const type of ["keyDown", "keyUp"]) await target.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" && { text: "\r" }) });
    },
  };
}

test("a newer interface is there at once, and pages, terminals and what is open stay as they are", { skip }, async () => {
  const pinned = await aer.openTab("https://notes.example/pinned");
  await aer.page("notes.example/pinned");
  await shortcut("toggle-pin");
  const asleep = await aer.openTab("https://notes.example/asleep");
  await aer.page("notes.example/asleep");
  const shell = await terminal();
  await shell.enter(WINDOWS ? "$kept = 'still-here'" : "kept=still-here");
  const last = await aer.openTab("https://notes.example/begun");
  const begun = await aer.page("notes.example/begun");
  await until("the page", () => begun.eval(`!!document.querySelector("#note")`));
  await shortcut("agent");
  await until("the agent's panel", () => aer.shell.eval(`!!document.querySelector(".agent") && document.hasFocus()`));
  // Back to the page, which has the keyboard with that.
  await aer.pressTab(last);
  await until("the page to have the keyboard", () => begun.eval("document.hasFocus()"));
  await begun.eval(`window.kept = "the same page", note.value = "half a sentence", note.focus()`);
  await sleep(600);
  const had = await tabs();
  assert.equal(had.length, 4);
  assert.ok(had[0].startsWith(pinned), "the pinned one is first");

  const stamp = layOut(mark("two"));
  await shellIs("two");
  assert.deepEqual(await outcome(), { number, inPlace: true });
  assert.deepEqual(await tabs(), had, "the tabs are what they were");
  assert.equal(await aer.shell.eval(`!!document.querySelector(".agent")`), true, "the agent's panel is open");
  assert.equal(await begun.eval("[window.kept, note.value, document.activeElement.id].join()"), "the same page,half a sentence,note", "nothing was loaded anew, and what was begun can be gone on with");
  assert.deepEqual([await begun.eval("document.hasFocus()"), await aer.shell.eval("document.hasFocus()")], [true, false], "the page still has the keyboard");
  // Longer than anything takes that comes late.
  await sleep(1500);
  assert.deepEqual(await tabs(), had, "and so they stay");
  const pages = (await aer.targets()).filter(t => t.type === "page" && /notes\.example|terminal/.test(t.url));
  assert.equal(pages.length, 4, "each has the one page: " + pages.map(t => t.url));
  // One that is out of sight does not hear what is pressed.
  await aer.pressTab(shell.id);
  await sleep(500);
  await shell.enter(WINDOWS ? `"$kept-$(6*7)"` : "echo $kept-$((6*7))");
  await until("the terminal's answer", async () => (await shell.text()).includes("still-here-42"));
  assert.equal(await aer.shell.eval(`Promise.race([aer.agentState().then(() => "answered"), new Promise(r => setTimeout(r, 4000, "no answer"))])`), "answered", "the host hears the new shell");
  // The next start has it as well.
  assert.deepEqual([said("current.json").stamp, said("starting.json")], [stamp, null]);
  await shortcut("agent");
  await aer.pressTab(asleep);
  await until("another tab in front", async () => (await aer.tabs()).find(t => t.id === asleep).current);
});

test("a new tab is open again, with what was typed, and the page is there once it is left", { skip }, async () => {
  const id = await aer.openTab("https://notes.example/under");
  const under = await aer.page("notes.example/under");
  await shortcut("new-tab");
  await aer.newTab();
  await aer.shell.type("half a thought");
  await sleep(400);
  const typed = () => until("the new tab's field", () => aer.shell.eval(`document.activeElement?.closest?.(".newtab-field") && document.activeElement.value`));
  layOut(mark("three"));
  await shellIs("three");
  assert.equal(await typed(), "half a thought");
  await sleep(500);
  // On a busy computer the host may be long in saying what was left. Here its first two answers never come.
  const late = {
    "chromium/bridge.js": `
      {
        const { aerHost, aerBridge } = window, { reply } = aerBridge, lost = new Set();
        let asked = 0;
        window.aerHost = message => {
          const { id, channel } = JSON.parse(message);
          if (channel === "update:left" && ++asked < 3) lost.add(id);
          aerHost(message);
        };
        aerBridge.reply = (id, value) => lost.delete(id) || reply(id, value);
      }`,
  };
  layOut({ ...mark("late"), ...late });
  await shellIs("late");
  assert.equal(await typed(), "half a thought");
  assert.deepEqual(await outcome(), { number, inPlace: true });
  await sleep(500);
  await aer.leaveNewTab();
  await until("the page in sight", () => under.eval(`document.visibilityState === "visible"`));
  assert.equal((await aer.tabs()).find(t => t.current).id, id);
  // What is opened or pressed before the tabs are there waits for them.
  const had = await tabs();
  layOut({ ...mark("early"), ...late });
  await until("the next shell to begin", () => aer.shell.eval(`document.documentElement.dataset.made === "early"`).catch(() => false));
  await under.send("Runtime.evaluate", { expression: `void window.open("/opened", "_blank", "noopener")`, userGesture: true });
  const opened = await aer.page("notes.example/opened");
  await shortcut("new-tab");
  await shellIs("early");
  await aer.newTab();
  await until("the page out of sight", () => opened.eval(`document.visibilityState === "hidden"`));
  await until("its tab", async () => (await tabs()).some(t => t.includes("Notes opened")));
  assert.equal((await tabs()).length, had.length + 1);
  await sleep(500);
  await aer.leaveNewTab();
  await until("the page in sight", () => opened.eval(`document.visibilityState === "visible"`));
});

test("the agent's conversation goes on: its question waits, what was being written stays, and no word is lost", { skip }, async () => {
  const words = Array.from({ length: 70 }, (_, i) => "word" + i + " ");
  script = () => [
    [[{ type: "tool_use", id: "toolu_1", name: "confirm_with_user", input: { action: "Send a note" } }], "tool_use"],
    [[{ type: "text", pieces: words, every: 20 }], "end_turn"],
  ];
  await aer.openTab("https://notes.example/agent");
  const under = await aer.page("notes.example/agent");
  await shortcut("agent");
  const box = `document.querySelector(".agent-form textarea")`;
  await until("the agent's panel", () => aer.shell.eval(`document.activeElement === ${box} && document.hasFocus()`));
  await aer.shell.type("Send a note");
  await aer.shell.key("Enter", "Enter", 13);
  const asks = () => aer.shell.eval(`document.querySelectorAll(".agent-ask:not(.answered)").length`);
  await until("its question", asks);
  await aer.shell.type("And then");
  layOut(mark("agent asks"));
  await shellIs("agent asks");
  await until("the agent's panel", () => aer.shell.eval(`!!${box}`));
  assert.equal(await asks(), 1, "it still wants to know");
  assert.deepEqual(await aer.shell.eval(`[${box}.value, document.activeElement === ${box}, document.hasFocus()]`), ["And then", true, true]);
  assert.equal(await under.eval("document.hasFocus()"), false, "what is typed on does not go to the page");
  await aer.shell.eval(`[...document.querySelectorAll(".agent-ask button")].find(b => b.innerText === "Allow").click()`);
  await until("it to speak", () => aer.shell.eval(`document.querySelector(".agent-said")?.innerText.includes("word3 ")`));
  layOut(mark("agent speaks"));
  await shellIs("agent speaks");
  await until("it to be done", () => aer.shell.eval(`document.querySelector(".agent-go")?.innerText.trim() === "Send"`));
  assert.equal(await aer.shell.eval(`document.querySelector(".agent-said").innerText.trim()`), words.join("").trim());
  assert.equal(claude.seen.requests, 2);
  await shortcut("agent");
});

test("a peek over a pinned tab stays open over it, and is no tab of its own", { skip }, async () => {
  const pinned = (await aer.tabNamed("Notes pinned")).id;
  await aer.pressTab(pinned);
  await until("the pinned tab in front", async () => (await aer.tabs()).find(t => t.id === pinned).current);
  await aer.shell.eval(`aerBridge.emit("glance:open", { url: "https://notes.example/peek", parentId: ${JSON.stringify(pinned)} })`);
  const peek = await aer.page("notes.example/peek");
  await until("the peek", () => peek.eval(`!!document.querySelector("#note") && document.visibilityState === "visible"`));
  await peek.eval(`window.kept = "the same page", 0`);
  await sleep(400);
  const had = await tabs();
  layOut(mark("peek"));
  await shellIs("peek");
  await sleep(1200);
  assert.deepEqual(await tabs(), had);
  assert.deepEqual(await peek.eval("[window.kept, document.visibilityState]"), ["the same page", "visible"]);
  await aer.shell.eval(`document.querySelector(".glance-veil").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))`);
  await until("the peek to be gone", async () => !(await aer.targets()).some(t => t.url.includes("notes.example/peek")));
  assert.deepEqual((await aer.tabs()).map(t => t.id), had.map(line => line.split(" | ")[0]), "the tab under it is still there");
});

test("a video in front plays on where it is, and the shell knows of it", { skip }, async () => {
  const id = await aer.openTab("https://film.example/");
  const film = await aer.page("film.example");
  await until("the film", () => film.eval("v.videoWidth > 0 && !v.paused"));
  await film.eval(`window.went = [], v.addEventListener("enterpictureinpicture", () => went.push("out")), v.addEventListener("pause", () => went.push("paused"))`);
  await sleep(500);
  layOut(mark("four"));
  await shellIs("four");
  await aer.listen();
  await sleep(1200);
  assert.deepEqual(await film.eval("went"), [], "it neither went out of its page nor stopped");
  // Going to another tab still takes it along.
  await aer.pressTab((await aer.tabs()).find(t => t.text.includes("Notes under")).id);
  await until("the film to go out", () => film.eval("!!document.pictureInPictureElement"));
  await aer.pressTab(id);
  await until("the film to come home", () => film.eval("!document.pictureInPictureElement"));
});

test("a question a site has asked is asked again, and a file on its way goes on", { skip }, async () => {
  await aer.openTab("https://notes.example/asking");
  const asking = await aer.page("notes.example/asking");
  await until("the page", () => asking.eval(`!!document.querySelector("#note")`));
  await aer.listen();
  await asking.send("Runtime.evaluate", { expression: "void Notification.requestPermission().then(answer => (window.answer = answer))", userGesture: true });
  const shown = () => aer.shell.eval(`document.body.innerText.includes("notes.example") && [...document.querySelectorAll("button")].filter(b => b.innerText.trim() === "Allow").length`);
  await until("the question", shown);
  await asking.eval(`location.href = "http://127.0.0.1:${slow.address().port}/"`);
  await until("the file to begin", () => aer.shell.eval(`Object.values(__t.downloads).some(d => d.name.includes("aer-test-slow") && d.state === "going")`));
  layOut(mark("five"));
  await shellIs("five");
  await aer.listen();
  assert.equal(await until("the question once more", shown), 1, "it is asked once");
  await aer.shell.eval(`[...document.querySelectorAll("button")].find(b => b.innerText.trim() === "Allow").click()`);
  await until("the site to have its answer", () => asking.eval(`window.answer === "granted"`));
  rest();
  await until("the file to be there", () => aer.shell.eval(`Object.values(__t.downloads).some(d => d.name.includes("aer-test-slow") && d.state === "done")`));
});

test("a site's card from a newer build is on the page that is open, without loading it", { skip }, async () => {
  const id = await aer.openTab("https://notes.example/card");
  const card = await aer.page("notes.example/card");
  await until("the page", () => card.eval(`!!document.querySelector("#note")`));
  await card.eval(`window.kept = "the same page", 0`);
  await aer.listen();
  layOut({ ...mark("six"), "sites.js": `\n;globalThis.aerCards?.add("notes.example", { name: "notes.example", at: url => url.hostname === "notes.example", read: () => ({ site: "Notes", tag: "newer", lines: [["Note", document.querySelector("#note").value]] }) });` });
  await shellIs("six");
  const tag = () => aer.shell.eval(`document.querySelector('.tab[data-id="${id}"] .tab-tag')?.textContent`);
  assert.equal(await until("its card", tag), "newer");
  // It goes on looking, as one that was there from the start does.
  await aer.listen();
  const report = () => aer.shell.eval(`__t.sites[${JSON.stringify(id)}]`);
  await card.eval(`document.querySelector("#note").value = "a line", document.querySelector("h1").append("!")`);
  await until("what is new in the page", async () => (await report())?.lines?.[0]?.[1] === "a line");
  assert.equal(await card.eval("window.kept"), "the same page");
  await aer.openTab("https://notes.example/later");
  const later = (await aer.tabNamed("Notes later")).id;
  assert.equal((await until("the card of a page that came after", () => aer.shell.eval(`__t.sites[${JSON.stringify(later)}]`))).tag, "newer");
  await until("every page of the site to have one", async () => (await tabs()).filter(line => line.includes(" | Notes ")).every(line => line.endsWith(" | newer")));
});

test("an interface that does not come up makes way for the one before it", { skip }, async () => {
  const had = await tabs();
  const running = said("current.json").number;
  layOut({ "chromium/bridge.js": `\n;throw new Error("broken on purpose");`, "chromium/index.html": "<!-- " });
  writeFileSync(updates("b" + number + "/chromium/app.js"), `throw new Error("broken on purpose")`);
  const came = await outcome();
  assert.match(came.trouble, /broken on purpose/);
  await shellIs("six");
  assert.deepEqual(await tabs(), had);
  assert.equal(said("current.json").number, running, "the next start has the one that runs");
  assert.deepEqual(said("starting.json"), { number, tries: 2 }, "and the other is not tried again");
});

test("a published build waits for the person, and is taken without a restart if it can be", { skip }, async () => {
  const had = (await aer.tabs()).map(t => [t.id, t.current]);
  const made = () => aer.shell.eval("document.documentElement.dataset.made");
  const before = await made();
  layOut(mark("seven"), false);
  assert.equal(await until("the button", button), "Update");
  assert.equal(await made(), before, "nothing has happened by itself");
  await aer.shell.eval(`document.querySelector(".build.update").click()`);
  await shellIs("seven");
  assert.equal(await button(), null);
  assert.deepEqual((await aer.tabs()).map(t => [t.id, t.current]), had);
  // Of those on disk, only what is needed is left.
  await until("the others to be gone", () => String(readdirSync(updates("")).filter(name => /^b\d+$/.test(name))) === "b" + number);
});

test("Update can be pressed in a sidebar that floats over the page, which is live again afterwards", { skip }, async () => {
  const id = await aer.openTab("https://notes.example/covered");
  const covered = await aer.page("notes.example/covered");
  const measure = () => covered.eval(`[document.visibilityState, innerWidth, innerHeight].join(" ")`);
  const beside = await until("the page in sight", async () => (it => it.startsWith("visible") && it)(await measure()));
  await shortcut("toggle-sidebar");
  const had = await until("the page to have the sidebar's room", async () => (it => it !== beside && it)(await measure()));
  assert.match(had, /^visible/);
  await aer.shell.eval(`document.querySelector(".edge").dispatchEvent(new MouseEvent("mouseenter"))`);
  // The page is a picture of itself for as long as the sidebar lies over it.
  await until("the page to be out of the way", async () => (await measure()).startsWith("hidden"));
  layOut(mark("covered"), false);
  await until("the button", async () => (await button()) === "Update");
  await aer.shell.eval(`document.querySelector(".build.update").click()`);
  await until("the shell of that build", () => aer.shell.eval(`document.documentElement.dataset.made === "covered" && !!document.querySelector(".edge")`).catch(() => false));
  await until("the page to be as it was", async () => (await measure()) === had);
  await sleep(500);
  assert.equal(await measure(), had, "and it stays so");
  await shortcut("toggle-sidebar");
  await until("the sidebar again", async () => (await aer.tabs()).find(t => t.id === id)?.current);
});

test("two tabs side by side stay so", { skip }, async () => {
  const [left, right] = [await aer.openTab("https://notes.example/left"), await aer.openTab("https://notes.example/right")];
  const pages = [await aer.page("notes.example/left"), await aer.page("notes.example/right")];
  await aer.shell.eval(`document.querySelector('.tab[data-id="${left}"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 60, clientY: 200 }))`);
  await until("its menu", () => aer.shell.eval(`(it => it && (it.click(), true))([...document.querySelectorAll(".menu button")].find(b => b.innerText === "Open in split view"))`));
  const measure = () => Promise.all(pages.map(each => each.eval(`[document.visibilityState, innerWidth, innerHeight].join(" ")`)));
  await until("both to be there", async () => (await measure()).every(each => each.startsWith("visible")));
  await sleep(600);
  const had = await measure();
  layOut(mark("beside"));
  await shellIs("beside");
  await sleep(1000);
  assert.deepEqual(await measure(), had);
  await aer.shell.eval(`aer.closeTab(${JSON.stringify(left)})`);
  assert.ok((await aer.tabs()).some(t => t.id === right));
});

test("a build with another host is offered with a restart, which starts Aer again", { skip: skip || (WINDOWS && "what stands in for Aer here is a shell script") }, async () => {
  layOut({ "host.cjs": "\n// Another host.\n" });
  assert.deepEqual(await outcome(), { number, restart: true });
  assert.equal(await until("the button", () => aer.shell.eval(`document.querySelector(".build.update")?.innerText.trim()`)), "Restart to update");
  assert.equal(aer.fatal(), null);
  await aer.shell.eval(`document.querySelector(".build.update").click(), 0`).catch(() => {});
  await until("Aer to be started again", () => existsSync(join(aer.profile, "started")), 15000);
  await aer.exited;
  assert.deepEqual(readdirSync(join(aer.profile, "aer-host")).filter(name => name.startsWith("shell-")), [], "its copy of the shell is gone with it");
});
