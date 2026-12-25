// The photograph behind a new tab. Each day has one, out of a list of places.
// It is fetched once, as large as a large screen shows, and kept on the disk:
// so the day's is there at once, and the last one stays where there is no way
// out to the network.
//
// For now they come from Lorem Picsum, which hands out photographs published
// on Unsplash to anyone who asks. What is asked for names the photograph and
// its size, and says nothing of who asks.
import fs from "node:fs";
import path from "node:path";

/** A photograph as the shell is given it: whose it is, where it stands on Unsplash, and the picture itself as an address that holds the whole of it. One the shell says it has comes without the picture. */
export type Photo = { id: string; by: string; page: string; image?: string };

// Each by its number at Lorem Picsum, with who took it and where it stands on Unsplash.
const PHOTOS: [number, string, string][] = [
  [28, "Jerry Adney", "_WiFMBRT7Aw"],
  [29, "Go Wild", "V0yAek6BgGk"],
  [44, "Christopher Sardegna", "R1E6x8U83Ho"],
  [46, "Jeffrey Kam", "Nzw3HHsNHYU"],
  [54, "Nicholas Swanson", "d19by2PLaPc"],
  [66, "Nicholas Swanson", "agnhLQWqr1Q"],
  [74, "Isaak Dury", "YhZbnxqtooM"],
  [83, "Julie Geiger", "dYshDcTI1Js"],
  [92, "Rafael Souza", "QxkBP3A9XmU"],
  [98, "Laurice Solomon", "ThJIf6Q0b2s"],
  [107, "Lukas Schweizer", "9VWOr22LhVI"],
  [109, "Zwaddi", "YvYBOSiBJE8"],
  [110, "Kenneth Thewissen", "D76DklsG-5U"],
  [112, "Zugr", "kmF_Aq8gkp0"],
  [114, "Brian Gonzalez", "llYg8Ni43fc"],
  [116, "Anton Sulsky", "YcfCXxo7rpc"],
  [120, "Guillaume", "_DA3D5P71qs"],
  [124, "Anton Sulsky", "fj0tFloTPGQ"],
  [128, "Matteo Minelli", "hlnucYOsL-c"],
  [135, "Yuriy Khimanin", "o4H20aIIAt8"],
  [154, "Christopher Sardegna", "x_jTtMOOMd4"],
  [184, "Tim de Groot", "yNGQ830uFB4"],
  [185, "Tim de Groot", "M_eB1UjE0do"],
  [187, "Andre Koch", "oSf8ePoG9NU"],
  [191, "Alex Talmon", "6iat9p85VnQ"],
  [198, "Sylwia Bartyzel", "FC9mIjVT-Yw"],
  [199, "Beto Galetto", "RL0l7Zk5PxU"],
  [206, "Philipp Reiner", "qPJ6eRAMmCM"],
  [213, "Kelly Sikkema", "X7dy114KWs4"],
  [218, "Monika Majkowska", "Nq8LdWC7HnM"],
  [228, "Michal Kubicek", "0AbVUUorULU"],
  [231, "Aleksandra Boguslawska", "XeCvtUX-AE0"],
  [235, "Paul E. Harrer", "TI-B-TNYJMU"],
  [247, "Georgia Dixon", "wuHPFRWtDLI"],
  [251, "Tiago Gerken", "b7g3wVqr1gU"],
  [264, "Jon Phillips", "XsPM2CBTTpI"],
  [266, "John Maravelakis", "Vosp2wlY3Bs"],
  [267, "Robin Benad", "uLLUnacamlo"],
  [271, "Fré Sonneveld", "Bpb6yvtkpEY"],
  [277, "Taylor Leopold", "pElM4yerF5Q"],
  [279, "Taylor Leopold", "OHS0yA7OkrQ"],
  [282, "Taylor Leopold", "9dw0xLlxw1s"],
  [287, "Aleksandra Boguslawska", "c54ZhWDLEDo"],
  [293, "Paul E. Harrer", "AJqHzUbc1io"],
  [295, "Olivia Henry", "-_rYK0egLWE"],
  [296, "Greg Shield", "Du30R57aCyM"],
  [313, "Sonja Langford", "4xYgBTYC2-Q"],
  [314, "Fré Sonneveld", "1rZcfdsjoR4"],
];

/** Where one is fetched from: its number and its size are written into the places marked for them. */
const FROM = "https://picsum.photos/id/{id}/{width}/{height}.jpg";
const WIDE = 2560, TALL = 1600;
/** As many stay on the disk as a week has days. */
const KEPT = 7;
/** After one could not be fetched, the next try waits this long, unless the person asks for one. */
const PATIENCE = 60_000;

// From one day to the next the list is gone along by a step that has no part in common with its
// length: so neighbours in it are days apart, and none comes round again before all have been.
const common = (a: number, b: number): number => (b ? common(b, a % b) : a);
const STEP = (() => {
  let step = 29;
  while (common(step, PHOTOS.length) !== 1) step++;
  return step;
})();

/** The number of a day, as the person's own clock counts them. */
export const dayOf = (now: Date) => Math.floor((now.getTime() - now.getTimezoneOffset() * 60000) / 86400000);
/** The number of the photograph a day has, and of the ones after it for whoever asks for another. */
export const photoFor = (day: number, turn = 0) => PHOTOS[((((day + turn) * STEP) % PHOTOS.length) + PHOTOS.length) % PHOTOS.length][0];
export const HOW_MANY = PHOTOS.length;

/**
 * The photographs kept in a folder. "from" says where they are fetched from, or
 * "off" that none are: whoever starts Aer can say so by AER_PHOTOS.
 */
export function photographs(dir: string, from = process.env.AER_PHOTOS || FROM) {
  const fileOf = (id: number) => path.join(dir, id + ".jpg");
  const turnFile = path.join(dir, "turn.json");
  // How many times another was asked for: each takes the days after it one further along.
  let turn = 0;
  try {
    turn = Math.max(0, Math.floor(Number(JSON.parse(fs.readFileSync(turnFile, "utf8")).turn))) || 0;
  } catch {
    // None has been asked for yet.
  }
  const under = new Map<number, Promise<boolean>>();
  let failed = 0;

  const kept = () => {
    try {
      return fs
        .readdirSync(dir)
        .flatMap(name => (/^\d+\.jpg$/.test(name) && PHOTOS.some(([id]) => id === parseInt(name)) ? [{ id: parseInt(name), at: fs.statSync(path.join(dir, name)).mtimeMs }] : []))
        .sort((a, b) => b.at - a.at);
    } catch {
      return [];
    }
  };

  async function fetched(id: number): Promise<boolean> {
    try {
      const answer = await fetch(from.replace("{id}", String(id)).replace("{width}", String(WIDE)).replace("{height}", String(TALL)), { signal: AbortSignal.timeout(20000) });
      if (!answer.ok) return false;
      const bytes = Buffer.from(await answer.arrayBuffer());
      // A photograph begins as every JPEG does. Anything else is a page that says what went wrong.
      if (bytes.length < 4 || bytes.length > 12_000_000 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return false;
      fs.mkdirSync(dir, { recursive: true });
      // Whole or not at all: one that broke off half way is never taken for a photograph.
      fs.writeFileSync(fileOf(id) + ".part", bytes);
      fs.renameSync(fileOf(id) + ".part", fileOf(id));
      for (const old of kept().slice(KEPT)) if (old.id !== id) fs.rmSync(fileOf(old.id), { force: true });
      return true;
    } catch {
      return false;
    }
  }

  /** Whether one is on the disk, fetching it if it is not. Two who ask for the same one wait for the same fetch. */
  function there(id: number, eager: boolean): Promise<boolean> {
    if (fs.existsSync(fileOf(id))) return Promise.resolve(true);
    if (!eager && Date.now() - failed < PATIENCE) return Promise.resolve(false);
    let asked = under.get(id);
    if (!asked) {
      asked = fetched(id).then(got => {
        under.delete(id);
        failed = got ? 0 : Date.now();
        return got;
      });
      under.set(id, asked);
    }
    return asked;
  }

  const given = (id: number, have?: string): Photo => {
    const [, by, name] = PHOTOS.find(([its]) => its === id)!;
    return { id: String(id), by, page: "https://unsplash.com/photos/" + name, ...(String(id) === have ? {} : { image: "data:image/jpeg;base64," + fs.readFileSync(fileOf(id)).toString("base64") }) };
  };

  return {
    /**
     * The photograph of the day; or the one after it, for whoever asks for
     * another, and from then on each day has the one a step further along.
     * "have" is the one the shell shows already, which is not sent again.
     * False where there is none to be had: with no way out, the day keeps the
     * last one that came, and another is not to be had at all.
     */
    async of({ have, another = false, now = new Date() }: { have?: string; another?: boolean; now?: Date } = {}): Promise<Photo | false> {
      if (from === "off") return false;
      try {
        const id = photoFor(dayOf(now), turn + (another ? 1 : 0));
        if (await there(id, another)) {
          if (another) {
            turn++;
            fs.writeFileSync(turnFile, JSON.stringify({ turn }));
          }
          return given(id, have);
        }
        const last = another ? undefined : kept()[0];
        return last ? given(last.id, have) : false;
      } catch {
        return false;
      }
    },
  };
}
