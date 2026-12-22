// Aer's own code for the Chromium build, as it goes into a package and into
// every live update: the host, what it puts into the sites' pages, the shell,
// and the two small command files.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** [name inside the payload, file on disk] for every file of the build in dist/. */
export function payloadFiles(dist = "dist") {
  const files = ["host.cjs", "sites.js", "build.json", "aer-cli.cjs", "aer-mcp.cjs"].map(name => [name, join(dist, name)]);
  const walk = dir => {
    for (const name of readdirSync(join(dist, dir))) {
      const rel = dir + "/" + name;
      if (statSync(join(dist, rel)).isDirectory()) walk(rel);
      else if (!name.endsWith(".map")) files.push([rel, join(dist, rel)]);
    }
  };
  walk("chromium");
  return files;
}

export const readBuild = (dist = "dist") => JSON.parse(readFileSync(join(dist, "build.json"), "utf8"));
