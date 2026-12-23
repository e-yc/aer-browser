// Works out, from a terminal's traffic alone, whether something in it is
// working. Output by itself says little: typing is echoed back, a resize or a
// change of focus makes a program redraw, and clocks and status lines tick.
// So output counts only when nothing the person did explains it, and only
// once it has kept coming for a while.

// Output this soon after a keystroke, a resize or a change of focus is an echo or a redraw.
const SETTLE_MS = 500;
// Output belongs to one run while its pieces are no further apart than this:
// a spinner or a stream is far denser, a clock ticking each second is not.
const RUN_GAP_MS = 800;
// A run has to last this long before the terminal is said to be working.
const START_MS = 1500;
// Once working, it stays so until it has been quiet for this long.
const QUIET_MS = 3000;

export class TerminalActivity {
  private touched = 0;
  private runStart = 0;
  private last = 0;
  private workStart = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly change: (working: boolean, ranFor: number) => void;

  // ranFor is how long the work that just ended had been going, in ms.
  constructor(change: (working: boolean, ranFor: number) => void) {
    this.change = change;
  }

  get working() {
    return this.workStart > 0;
  }

  // The person typed, or the terminal changed size or focus.
  touch(now = Date.now()) {
    this.touched = now;
  }

  output(now = Date.now()) {
    if (now - this.touched < SETTLE_MS) return;
    if (now - this.last > RUN_GAP_MS) this.runStart = now;
    this.last = now;
    if (this.workStart || now - this.runStart < START_MS) return;
    this.workStart = this.runStart;
    this.change(true, 0);
    this.wait(QUIET_MS);
  }

  // The shell ended or its tab closed.
  end() {
    clearTimeout(this.timer);
    if (!this.workStart) return;
    const ranFor = this.last - this.workStart;
    this.workStart = 0;
    this.change(false, ranFor);
  }

  // One timer for the whole run, moved on when it fires, rather than one reset for every piece of output.
  private wait(ms: number) {
    this.timer = setTimeout(() => {
      const left = QUIET_MS - (Date.now() - this.last);
      if (left > 0) this.wait(left);
      else this.end();
    }, ms);
  }
}
