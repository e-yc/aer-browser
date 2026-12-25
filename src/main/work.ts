// The parts of Aer's engine that need nothing of Electron: reading Arc's
// sidebar, Git tasks, the review of what changed, site icons. The Chromium
// build's host program uses them as they are.
import { execFile, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// Moving in from Arc: read its sidebar file and hand the shell its spaces,
// favourites, pinned tabs (with their folders) and open tabs. Nothing of
// Arc's is changed.
export type ArcImport = { spaces: string[]; folders: { name: string; space: number; parent: number }[]; tabs: { kind: "fav" | "pin" | "tab"; space: number; folder: number; url: string; title: string }[] };
export function arcSidebarFile(): string | null {
  const candidates: string[] = [];
  const packages = path.join(process.env.LOCALAPPDATA ?? "", "Packages");
  try {
    for (const name of fs.readdirSync(packages)) if (name.startsWith("TheBrowserCompany.Arc")) candidates.push(path.join(packages, name, "LocalCache", "Local", "Arc", "StorableSidebar.json"));
  } catch {
    // Not Windows, or no Store apps.
  }
  candidates.push(path.join(os.homedir(), "Library", "Application Support", "Arc", "StorableSidebar.json"));
  return candidates.find(file => fs.existsSync(file)) ?? null;
}
export function readArc(): ArcImport | null {
  const file = arcSidebarFile();
  if (!file) return null;
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const container = (data.sidebar?.containers ?? []).find((c: { items?: unknown }) => c.items);
  if (!container) return null;
  type Item = { id: string; title?: string | null; childrenIds?: string[]; data?: { tab?: { savedURL?: string; savedTitle?: string }; list?: unknown } };
  const items = new Map<string, Item>();
  for (const item of container.items as (Item | string)[]) if (typeof item === "object") items.set(item.id, item);
  const result: ArcImport = { spaces: [], folders: [], tabs: [] };
  const walk = (id: string, kind: "fav" | "pin" | "tab", space: number, folder: number, trail: string) => {
    for (const childId of items.get(id)?.childrenIds ?? []) {
      const child = items.get(childId);
      if (!child) continue;
      if (child.data?.tab?.savedURL) {
        result.tabs.push({ kind, space, folder: kind === "pin" ? folder : -1, url: child.data.tab.savedURL, title: child.title || child.data.tab.savedTitle || "" });
      } else if (child.childrenIds?.length) {
        // A folder; one inside another is flattened, keeping both names.
        const name = (trail ? trail + " / " : "") + (child.title || "Folder");
        let index = folder;
        if (kind === "pin") index = result.folders.push({ name: child.title || "Folder", space, parent: folder }) - 1;
        walk(childId, kind, space, index, name);
      }
    }
  };
  const tops = (container.topAppsContainerIDs ?? []).filter((x: unknown) => typeof x === "string");
  for (const id of tops) walk(id, "fav", 0, -1, "");
  for (const space of (container.spaces as ({ title?: string; containerIDs?: string[] } | string)[]).filter(s => typeof s === "object") as { title?: string; containerIDs?: string[] }[]) {
    const index = result.spaces.push(space.title || (result.spaces.length ? "Arc " + (result.spaces.length + 1) : "Arc")) - 1;
    const ids = space.containerIDs ?? [];
    const of = (name: string) => ids[ids.indexOf(name) + 1];
    if (ids.includes("pinned")) walk(of("pinned"), "pin", index, -1, "");
    if (ids.includes("unpinned")) walk(of("unpinned"), "tab", index, -1, "");
  }
  return result;
}

export const git = (cwd: string, args: string[]) =>
  new Promise<{ ok: boolean; out: string }>(done =>
    execFile("git", args, { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => done({ ok: !error, out: error ? String(stderr || error.message) : String(stdout) })),
  );

// A task: a branch and a working copy of its own beside the project, so that
// several agents can work on the same project without touching each other's files.
export async function createTask(repo: string, name: string) {
  const top = await git(repo, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) return { error: "The project folder is not a Git repository" };
  const root = path.normalize(top.out.trim());
  const base = (await git(root, ["rev-parse", "HEAD"])).out.trim();
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "task";
  const home = path.join(path.dirname(root), path.basename(root) + "-tasks");
  let dir = path.join(home, slug);
  let branch = "aer/" + slug;
  for (let n = 2; fs.existsSync(dir) || (await git(root, ["rev-parse", "--verify", "--quiet", branch])).ok; n++) {
    dir = path.join(home, slug + "-" + n);
    branch = "aer/" + slug + "-" + n;
  }
  const made = await git(root, ["worktree", "add", "-b", branch, dir]);
  return made.ok ? { repo: root, path: dir, branch, base } : { error: made.out.trim().split("\n").pop() };
}

export async function removeTask(repo: string, dir: string) {
  const gone = await git(repo, ["worktree", "remove", dir]);
  return gone.ok ? {} : { error: gone.out.trim().split("\n").pop() };
}

// What changed in a folder since a commit, with new files shown whole.
export async function diffOf(cwd: string | undefined, base: string | undefined) {
  if (!cwd || !fs.existsSync(cwd)) return { error: "The folder for this review is gone" };
  const diff = await git(cwd, ["diff", "--no-color", base || "HEAD"]);
  if (!diff.ok) return { error: diff.out.trim().split("\n")[0] };
  const status = await git(cwd, ["status", "--porcelain", "--untracked-files=all"]);
  const untracked: { file: string; text: string }[] = [];
  for (const line of status.out.split("\n").filter(l => l.startsWith("?? ")).slice(0, 40)) {
    const file = line.slice(3).trim().replace(/^"|"$/g, "");
    try {
      const bytes = fs.readFileSync(path.join(cwd, file));
      if (bytes.length < 200000 && !bytes.subarray(0, 4000).includes(0)) untracked.push({ file, text: bytes.toString("utf8").replace(/\n$/, "") });
      else untracked.push({ file, text: "(not shown: large or not text)" });
    } catch {
      // Gone again already.
    }
  }
  const branch = (await git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).out.trim();
  return { name: path.basename(cwd), branch, diff: diff.out.slice(0, 3000000), untracked };
}

// A site's icon as data, for a tab that has not been loaded yet.
export async function fetchFavicon(url: string): Promise<string> {
  const image = async (address: string) => {
    const res = await fetch(address, { signal: AbortSignal.timeout(6000) });
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
    if (!res.ok || !type.startsWith("image/")) return "";
    const bytes = Buffer.from(await res.arrayBuffer());
    return bytes.length && bytes.length < 80000 ? "data:" + type + ";base64," + bytes.toString("base64") : "";
  };
  try {
    const origin = new URL(url).origin;
    if (!/^https?:/.test(origin)) return "";
    const plain = await image(origin + "/favicon.ico").catch(() => "");
    if (plain) return plain;
    const page = await fetch(origin + "/", { signal: AbortSignal.timeout(6000) });
    const head = (await page.text()).slice(0, 150000);
    const links = head.match(/<link[^>]*>/gi) ?? [];
    const named = links.find(tag => /rel=["']?[^"'>]*icon/i.test(tag) && !/mask-icon/i.test(tag));
    const href = named?.match(/href=["']?([^"' >]+)/i)?.[1];
    return href ? await image(new URL(href.replace(/&amp;/g, "&"), page.url || origin).toString()) : "";
  } catch {
    return "";
  }
}

// The name to greet the person by: the first of the names the computer has for
// whoever is signed in. Only the computer is asked. A sign-in name is no name to
// greet by, so where the full name is not to be had there is none.
export async function userName(): Promise<string> {
  // Whoever starts Aer can say it themselves.
  if (process.env.AER_NAME !== undefined) return process.env.AER_NAME;
  const ask = (program: string, args: string[]) => new Promise<string>(done => execFile(program, args, { timeout: 5000, windowsHide: true }, (_error, out) => done(String(out ?? "").trim())));
  const full =
    process.platform === "darwin"
      ? await ask("id", ["-F"])
      : WINDOWS
        ? await ask("powershell", ["-NoProfile", "-Command", '([adsi]"WinNT://$env:USERDOMAIN/$env:USERNAME,user").FullName'])
        : ((await ask("getent", ["passwd", os.userInfo().username])).split(":")[4] ?? "").split(",")[0];
  const first = /^[\p{L}\p{M}'’-]+/u.exec(full)?.[0] ?? "";
  // All in small letters, it was written in haste.
  return first === first.toLowerCase() ? first.slice(0, 1).toUpperCase() + first.slice(1) : first;
}

// A one-line launcher for one of Aer's small programs: a .cmd file on Windows,
// a shell script elsewhere. "program" is run as Node on "script".
const WINDOWS = process.platform === "win32";
export const launcherName = (base: string) => (WINDOWS ? base + ".cmd" : base);
export function writeLauncher(dir: string, base: string, program: string, script: string, fixed: string[] = [], asNode = true) {
  const file = path.join(dir, launcherName(base));
  const words = [program, script, ...fixed].map(word => '"' + word + '"').join(" ");
  if (WINDOWS) fs.writeFileSync(file, "@echo off\r\n" + (asNode ? "set ELECTRON_RUN_AS_NODE=1\r\n" : "") + words + " %*\r\n");
  else {
    fs.writeFileSync(file, "#!/bin/sh\n" + (asNode ? "export ELECTRON_RUN_AS_NODE=1\n" : "") + "exec " + words + ' "$@"\n');
    fs.chmodSync(file, 0o755);
  }
  return file;
}
// Started from the Finder or the Dock a program is not given what a terminal
// gives: the PATH the person's own tools (git, gh, claude) are found by, and the
// language, without which a shell takes its letters one byte at a time. Their
// own shell knows the first, and may be long in saying so on a busy computer.
export async function asFromTerminal() {
  const ask = (program: string, args: string[]) =>
    new Promise<string>(done => {
      let said = "";
      // An interactive shell pays no heed to the milder signal.
      const asked = spawn(program, args, { timeout: 30_000, killSignal: "SIGKILL", stdio: ["ignore", "pipe", "ignore"] });
      asked.stdout.on("data", chunk => (said += chunk));
      asked.on("error", () => done(""));
      asked.on("close", () => done(said));
    });
  await Promise.all([
    ask(process.env.SHELL || "/bin/zsh", ["-ilc", 'printf "\\n%s" "$PATH"']).then(said => (process.env.PATH = said.split("\n").pop() || process.env.PATH)),
    ask("defaults", ["read", "-g", "AppleLocale"]).then(said => {
      const language = said.trim().split("@")[0] + ".UTF-8";
      process.env.LANG ??= fs.existsSync("/usr/share/locale/" + language) ? language : "en_US.UTF-8";
    }),
  ]);
}

// The surroundings of a terminal or an agent. How this Aer is put together is
// left out: whoever works on Aer in one of its own terminals would else start
// the installed one's parts.
const OWN = ["AER_PACKAGED", "AER_CHROME", "AER_BLOCKER", "AER_LAUNCHER"];
export const forOthers = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !OWN.includes(name)));

// How another program should start a launcher.
export const launcherCommand = (launcher: string) => (WINDOWS ? ["cmd", "/c", launcher] : [launcher]);

// Tell Claude Code about Aer's MCP server, for every project of this user.
export const connectClaude = (launcher: string) =>
  new Promise<string>(done =>
    execFile("claude", ["mcp", "add", "aer", "--scope", "user", "--", ...launcherCommand(launcher).map(word => '"' + word + '"')], { shell: true, windowsHide: true }, (error, stdout, stderr) => {
      const said = String(stdout + stderr).trim();
      done(/already exists/i.test(said) ? "Claude Code is already connected to Aer" : error ? "Could not connect: " + (said.split("\n")[0] || "is Claude Code installed?") : "Claude Code is connected; start a new session to use it");
    }),
  );

// The shortest selector that picks out the element under a point, and little else.
// Leaving a tab with a video playing sends the video to float over the
// screen; coming back brings it home.
export const PIP_OUT = `(() => { const v = [...document.querySelectorAll("video")].find(v => !v.paused && !v.ended && v.readyState > 2 && !v.disablePictureInPicture && v.videoWidth > 0); if (v && !document.pictureInPictureElement) v.requestPictureInPicture().catch(() => {}); })()`;
export const PIP_BACK = `document.pictureInPictureElement && document.exitPictureInPicture().catch(() => {})`;

export const ZAP_JS = (x: number, y: number) => `(() => {
  const el = document.elementFromPoint(${x}, ${y});
  if (!el || el === document.body || el === document.documentElement) return "";
  const part = e => e.id ? "#" + CSS.escape(e.id) : e.tagName.toLowerCase() + [...e.classList].slice(0, 3).map(c => "." + CSS.escape(c)).join("");
  let selector = part(el);
  let up = el.parentElement;
  for (let depth = 0; !el.id && up && up !== document.body && depth < 3 && document.querySelectorAll(selector).length > 1; depth++) {
    selector = part(up) + " > " + selector;
    if (up.id) break;
    up = up.parentElement;
  }
  return selector;
})()`;
