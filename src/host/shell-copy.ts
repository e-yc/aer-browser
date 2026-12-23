import * as fs from "node:fs";
import * as path from "node:path";

// The shell's files. The browser reads them whenever the shell's page is loaded,
// and always from the folder it was started with. That folder is a copy made for
// this run alone: a newer build's files can take their place while Aer runs, and
// neither a build in the making nor an Aer started a second time gets at them.

/** What is in a folder, by name. */
export type Files = Map<string, Buffer>;

const namesIn = (dir: string) => (fs.readdirSync(dir, { recursive: true }) as string[]).filter(name => fs.statSync(path.join(dir, name)).isFile());
export const filesIn = (dir: string): Files => new Map(namesIn(dir).map(name => [name, fs.readFileSync(path.join(dir, name))]));

const runs = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    // Somebody else's is not to be asked, but it is there.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Copies the shell for this run, in the folder Aer keeps its things in. */
export function ownCopy(data: string, from: string) {
  const dir = path.join(data, "shell-" + process.pid);
  function put(files: Files) {
    for (const [name, body] of files) {
      const to = path.join(dir, name);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      // The browser may be about to read the one that is there.
      fs.writeFileSync(to + ".new", body);
      fs.renameSync(to + ".new", to);
    }
    for (const name of namesIn(dir)) if (!files.has(name)) fs.rmSync(path.join(dir, name), { force: true });
  }
  const gone = () => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // The next start sees to it.
    }
  };
  try {
    for (const name of fs.readdirSync(data)) {
      const pid = Number(name.match(/^shell-(\d+)$/)?.[1]);
      if (pid && !runs(pid)) fs.rmSync(path.join(data, name), { recursive: true, force: true });
    }
    put(filesIn(from));
    return { dir, put, gone };
  } catch (error) {
    // With no room for a copy, say. The one it was to be made from does as well, until there is a newer one.
    console.error("aer host: the shell could not be copied:", error);
    return { dir: from, put: null, gone };
  }
}
