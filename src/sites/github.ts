// A pull request: how its checks and its review stand, and whether it can go in.
import type { Report, Site } from "./types";
import { $, $$, ask, at, button, kept, press, words } from "./kit";

export type Pull = { id: string; repo: string; number: number; title: string; url: string; author: string; draft: boolean; updated: number; checks?: "passed" | "failed" | "running"; review?: "approved" | "changes" | "waiting"; note?: string; mine: boolean };

const JSON_PLEASE = { Accept: "application/json", "X-Requested-With": "XMLHttpRequest" };
const json = async (path: string) => {
  const got = await ask(path, JSON_PLEASE);
  if (got.status !== 200) throw new Error(path + ": " + got.status);
  return JSON.parse(got.text);
};
const pullOf = (path: string) => path.match(/^\/([^/]+\/[^/]+)\/pull\/(\d+)/);

/** Sums up a list of checks, however the answer that holds them is laid out. */
export function checksOf(answer: unknown): Pull["checks"] {
  const states: string[] = [];
  const walk = (value: any, depth: number) => {
    if (!value || typeof value !== "object" || depth > 6) return;
    if (Array.isArray(value)) return value.forEach(v => walk(v, depth + 1));
    if (typeof value.state === "string" && ("displayName" in value || "targetUrl" in value || "count" in value)) states.push(value.state.toUpperCase());
    for (const inner of Object.values(value)) walk(inner, depth + 1);
  };
  walk(answer, 0);
  if (!states.length) return undefined;
  if (states.some(s => /FAIL|ERROR|TIMED_OUT|ACTION_REQUIRED|STARTUP/.test(s))) return "failed";
  if (states.some(s => /PENDING|QUEUED|IN_PROGRESS|WAITING|REQUESTED|EXPECTED/.test(s))) return "running";
  return "passed";
}

const header = kept(20000, () => json(location.pathname.match(/^\/[^/]+\/[^/]+\/pull\/\d+/)![0] + "/page_data/header"));
const CHECKS: Record<string, string> = { passed: "passed", failed: "failed", running: "running" };

export const github: Site = {
  name: "GitHub",
  at: url => at("github.com")(url) && !!pullOf(url.pathname),
  every: 30000,
  async read(): Promise<Report | null> {
    const [path] = pullOf(location.pathname)!;
    const pull = (await header(path))?.pullRequest;
    // The box at the foot of the conversation says how things stand, in GitHub's own words.
    const part = (name: string) => words($(`section[aria-label="${name}"] h3`), 60);
    const checks = part("Checks"), reviews = part("Reviews"), conflicts = part("Conflicts");
    const state = String(pull?.state ?? words($("[data-status]"), 20)).toUpperCase();
    if (!state) return null;
    const over = /MERGED|CLOSED/.test(state);
    const running = !over && /haven.t completed|in progress|expected|pending|queued/i.test(checks);
    const failed = !over && /not successful|failed|failing/i.test(checks);
    const asked = !over && /changes requested/i.test(reviews);
    const merge = over ? null : button(/^(squash and merge|merge pull request|rebase and merge|merge when ready|enable auto-merge.*)$/i);
    const lines: [string, string][] = [];
    if (over || /DRAFT/.test(state)) lines.push(["State", state.charAt(0) + state.slice(1).toLowerCase()]);
    if (checks && !over) lines.push(["Checks", failed ? "failed" : running ? "running" : /passed/i.test(checks) ? "passed" : checks]);
    if (reviews && !over) lines.push(["Review", asked ? "changes asked for" : /approved/i.test(reviews) ? "approved" : /required/i.test(reviews) ? "waiting for one" : reviews.toLowerCase()]);
    if (/must be resolved|has conflicts/i.test(conflicts) && !over) lines.push(["Conflicts", "with " + (pull?.baseBranch ?? "its base")]);
    if (!lines.length && pull) lines.push(["State", "Open"], ["Into", String(pull.baseBranch)]);
    return {
      site: "GitHub",
      ...(running ? { state: "busy" as const } : failed || asked ? { state: "wants" as const } : {}),
      lines,
      acts: [...(merge && !(merge as HTMLButtonElement).disabled && !failed ? [{ id: "merge", name: /auto|ready/i.test(words(merge)) ? "Merge when ready" : "Merge", go: true }] : []), ...(failed || asked ? [{ id: "agent", name: "Give it to an agent" }] : [])],
    };
  },
  acts: {
    // The first press opens GitHub's own question; the person confirms it there.
    merge: () => press(button(/^(squash and merge|merge pull request|rebase and merge|merge when ready|enable auto-merge.*)$/i)),
  },
};

// A run of a project's checks, which people leave open to see how it ends.
export const actions: Site = {
  name: "GitHub Actions",
  at: url => at("github.com")(url) && /^\/[^/]+\/[^/]+\/actions\/runs\/\d+/.test(url.pathname),
  every: 15000,
  read(): Report | null {
    const box = $('[aria-label="Workflow run summary"], .actions-workflow-stats');
    const said = words(box, 400);
    const status = said.match(/Status\s+(Success|Failure|Cancelled|Skipped|In progress|Queued|Waiting|Timed out|Action required|Startup failure)/i)?.[1] ?? "";
    if (!status) return null;
    const running = /progress|queued|waiting/i.test(status), failed = /fail|timed|required/i.test(status);
    const lines: [string, string][] = [["Run", status.toLowerCase()]];
    const took = said.match(/Total duration\s+([\dhms ]+?)(?=\s+[A-Z]|$)/)?.[1];
    if (took) lines.push(["Took", took.trim()]);
    return { site: "GitHub Actions", ...(running ? { state: "busy" as const } : failed ? { state: "wants" as const } : {}), lines, acts: failed ? [{ id: "agent", name: "Give it to an agent" }] : [] };
  },
};

/** Everyone's open pull requests that concern whoever is signed in: written by them, or waiting for their review. */
export async function pulls(): Promise<{ signedOut?: true; pulls: Pull[] }> {
  const list = async (who: string): Promise<any[] | null> => {
    const got = await ask("https://github.com/pulls?q=" + encodeURIComponent("is:open is:pr archived:false sort:updated-desc " + who), { Accept: "application/json" });
    // Signed out, GitHub says there is no such page.
    if (got.status === 404 || /\/login/.test(got.url)) return null;
    if (got.status !== 200) throw new Error("GitHub answered " + got.status);
    return JSON.parse(got.text).payload.pullsDashboardSurfaceContentRoute.results;
  };
  const mine = await list("author:@me");
  if (!mine) return { signedOut: true, pulls: [] };
  const others = (await list("user-review-requested:@me")) ?? [];
  const shape = (raw: any, own: boolean): Pull => ({
    id: raw.repoNameWithOwner + "#" + raw.number,
    repo: raw.repoNameWithOwner,
    number: raw.number,
    title: raw.title ?? "",
    url: raw.permalink,
    author: String(raw.author?.displayLogin ?? "").replace(/\[bot\]$/, ""),
    draft: !!raw.isDraft,
    updated: Date.parse(raw.updatedAt) || 0,
    mine: own,
  });
  const all = [...mine.slice(0, 12).map(p => shape(p, true)), ...others.slice(0, 8).map(p => shape(p, false))];
  const once = [...new Map(all.map(p => [p.id, p])).values()];
  // How each stands is asked of its own page. One that will not say is still listed.
  await Promise.all(
    once.map(async pull => {
      const path = new URL(pull.url).pathname;
      const [status, box] = await Promise.all([json(path + "/page_data/status_checks").catch(() => null), json(path + "/page_data/merge_box").catch(() => null)]);
      pull.checks = checksOf(status);
      const text = JSON.stringify(box ?? "");
      if (/"CHANGES_REQUESTED"/.test(text)) pull.review = "changes";
      else if (/"APPROVED"/.test(text)) pull.review = "approved";
      else if (/"REVIEW_REQUIRED"/.test(text)) pull.review = "waiting";
    }),
  );
  return { pulls: once };
}
