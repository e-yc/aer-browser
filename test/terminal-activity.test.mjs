// What counts as a terminal working, and what does not. Run with
// `npm run test:terminal-activity` (Node reads the TypeScript directly).
import assert from "node:assert/strict";
import { test } from "node:test";
import { TerminalActivity } from "../src/main/terminal-activity.ts";

// Plays a list of [ms, "out" | "touch"] against a fresh tracker on a mocked clock.
function play(t, events, until) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100000 });
  const changes = [];
  const activity = new TerminalActivity((working, ranFor) => changes.push({ at: Date.now() - 100000, working, ranFor }));
  let now = 0;
  // In small steps, so that a timer firing on the way sees the time it was due at.
  const advance = to => {
    for (; now < to; now += Math.min(10, to - now)) t.mock.timers.tick(Math.min(10, to - now));
  };
  for (const [at, what] of [...events].sort((a, b) => a[0] - b[0])) {
    advance(at);
    if (what === "out") activity.output();
    else activity.touch();
  }
  advance(until);
  return changes;
}
const every = (ms, from, to, what = "out") => Array.from({ length: Math.floor((to - from) / ms) + 1 }, (_, i) => [from + i * ms, what]);

test("a spinner or a stream of output is work, and ends after a quiet spell", t => {
  const changes = play(t, every(100, 0, 10000), 20000);
  assert.deepEqual(changes.map(c => c.working), [true, false]);
  assert.equal(changes[0].at, 1500);
  assert.equal(changes[1].at, 13000);
  assert.equal(changes[1].ranFor, 10000);
});

test("typing is not work: its echo follows each keystroke", t => {
  const keys = every(180, 0, 20000, "touch");
  const echoes = keys.map(([at]) => [at + 15, "out"]);
  assert.deepEqual(play(t, [...keys, ...echoes], 30000), []);
});

test("a redraw after a resize or a change of focus is not work", t => {
  const redraw = [[1000, "touch"], ...every(40, 1010, 1400)];
  assert.deepEqual(play(t, redraw, 10000), []);
});

test("a short command's output is not work", t => {
  assert.deepEqual(play(t, [[0, "touch"], ...every(50, 600, 1400)], 10000), []);
});

test("a clock or a status line ticking each second is not work", t => {
  assert.deepEqual(play(t, every(1000, 0, 60000), 70000), []);
});

test("work goes on through the gaps between a build's lines", t => {
  const changes = play(t, [...every(100, 0, 3000), [5000, "out"], [7500, "out"], ...every(100, 9000, 12000)], 30000);
  assert.deepEqual(changes.map(c => c.working), [true, false]);
  assert.equal(changes[1].ranFor, 12000);
});

test("a command run with Enter counts once its output keeps coming", t => {
  const changes = play(t, [[0, "touch"], ...every(100, 50, 8000)], 20000);
  assert.deepEqual(changes.map(c => c.working), [true, false]);
});

test("the shell ending stops the work at once", t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100000 });
  const changes = [];
  const activity = new TerminalActivity((working, ranFor) => changes.push({ working, ranFor }));
  for (let i = 0; i <= 40; i++) {
    activity.output();
    t.mock.timers.tick(100);
  }
  activity.end();
  assert.deepEqual(changes, [{ working: true, ranFor: 0 }, { working: false, ranFor: 4000 }]);
  t.mock.timers.tick(10000);
  assert.equal(changes.length, 2);
});
