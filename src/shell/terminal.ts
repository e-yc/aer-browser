import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";

// A terminal in a tab. The shell process itself lives in Aer's engine; this
// page only draws it and passes keystrokes along, through a bridge that exists
// on Aer's own pages and nowhere else.
declare const aerTerm: {
  start(cols: number, rows: number): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  onData(handler: (data: string) => void): void;
  onExit(handler: () => void): void;
  bell(): void;
};

const dark = matchMedia("(prefers-color-scheme: dark)");
const theme = () =>
  dark.matches
    ? { background: "#18191b", foreground: "#e3e5e8", cursor: "#e3e5e8", cursorAccent: "#18191b", selectionBackground: "rgba(233, 234, 236, 0.22)", black: "#2a2c2f", brightBlack: "#70757c", white: "#d6d9dd", brightWhite: "#ffffff", blue: "#8fb4e8", brightBlue: "#a9c7f0", cyan: "#7fc8c8", green: "#8ecf9a", yellow: "#dcc27a", red: "#e88f8f", magenta: "#c7a2e0" }
    : { background: "#fbfcfc", foreground: "#1b2933", cursor: "#1b2933", cursorAccent: "#fbfcfc", selectionBackground: "rgba(27, 41, 51, 0.16)", black: "#1b2933", brightBlack: "#6b7781", white: "#8a96a0", brightWhite: "#46545f", blue: "#2f62b3", brightBlue: "#3d78d6", cyan: "#1f7f86", green: "#2c7a45", yellow: "#946a0a", red: "#b5383a", magenta: "#7f4aa8" };

const terminal = new Terminal({
  fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
  fontSize: 13.5,
  lineHeight: 1.25,
  cursorBlink: true,
  cursorStyle: "bar",
  scrollback: 8000,
  allowProposedApi: true,
  theme: theme(),
});
const fit = new FitAddon();
terminal.loadAddon(fit);
terminal.open(document.getElementById("terminal")!);
fit.fit();
dark.addEventListener("change", () => (terminal.options.theme = theme()));

aerTerm.onData(data => terminal.write(data));
aerTerm.onExit(() => terminal.write("\r\n\x1b[2m[ the shell has ended; close this tab, or press Enter for a new one ]\x1b[0m\r\n"));
let ended = false;
aerTerm.onExit(() => (ended = true));
terminal.onData(data => {
  if (ended && data === "\r") {
    ended = false;
    terminal.reset();
    aerTerm.start(terminal.cols, terminal.rows);
  } else if (!ended) aerTerm.write(data);
});
// A program ringing the bell is asking for attention; Aer marks the tab.
terminal.onBell(() => aerTerm.bell());
terminal.onResize(size => aerTerm.resize(size.cols, size.rows));
terminal.onTitleChange(title => (document.title = title.replace(/^.*[\\/]/, "") || "Terminal"));
new ResizeObserver(() => fit.fit()).observe(document.getElementById("terminal")!);
// Ctrl+C copies when there is a selection, as Windows Terminal does; Ctrl+V pastes.
terminal.attachCustomKeyEventHandler(event => {
  if (event.type !== "keydown" || !event.ctrlKey || event.altKey) return true;
  if (event.key === "c" && terminal.hasSelection()) {
    navigator.clipboard.writeText(terminal.getSelection());
    terminal.clearSelection();
    return false;
  }
  if (event.key === "v") {
    navigator.clipboard.readText().then(text => text && aerTerm.write(text));
    return false;
  }
  return true;
});
aerTerm.start(terminal.cols, terminal.rows);
terminal.focus();
addEventListener("focus", () => terminal.focus());
