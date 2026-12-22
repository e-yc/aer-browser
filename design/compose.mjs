// Builds each look from its parts, so a look is only a list of choices.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const looks = JSON.parse(fs.readFileSync(path.join(here, "looks.json"), "utf8"));
fs.mkdirSync(path.join(here, "looks"), { recursive: true });
for (const [name, parts] of Object.entries(looks))
  fs.writeFileSync(path.join(here, "looks", name + ".css"), parts.map(p => fs.readFileSync(path.join(here, "parts", p + ".css"), "utf8")).join("\n").replace(/(?<!important)\s*;/g, " !important;"));
console.log(Object.keys(looks).join(", "));
