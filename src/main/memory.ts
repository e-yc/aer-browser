// What the agent keeps between conversations: a folder of small markdown
// notes on this computer. The person can open, edit or delete any of them;
// the agent is shown them at the start of each request.
import * as fs from "node:fs";
import * as path from "node:path";

const LIMIT = 12000; // characters of memory shown to the agent
const NOTE_LIMIT = 4000; // characters in one note

const fileOf = (dir: string, name: string) => {
  const plain = name
    .toLowerCase()
    .replace(/\.md$/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  if (!plain) throw new Error("give the note a short name in plain words");
  return path.join(dir, plain + ".md");
};

// Writes a note, or removes it when the text is empty.
export function remember(dir: string, name: string, text: string): string {
  const file = fileOf(dir, name);
  const body = text.trim();
  if (!body) {
    fs.rmSync(file, { force: true });
    return "Forgotten.";
  }
  if (body.length > NOTE_LIMIT) throw new Error("that is too long for one note; keep it under " + NOTE_LIMIT + " characters");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, body + "\n");
  return "Remembered as " + path.basename(file, ".md") + ".";
}

// Every note, as the agent is shown them.
export function recall(dir: string): string {
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter(name => name.endsWith(".md")).sort();
  } catch {
    return "";
  }
  let shown = "";
  for (const name of names) {
    let body: string;
    try {
      body = fs.readFileSync(path.join(dir, name), "utf8").trim();
    } catch {
      continue;
    }
    if (!body) continue;
    const note = "## " + name.replace(/\.md$/, "") + "\n" + body.slice(0, NOTE_LIMIT) + "\n\n";
    if (shown.length + note.length > LIMIT) {
      shown += "(more notes exist than fit here)\n";
      break;
    }
    shown += note;
  }
  return shown.trim();
}
