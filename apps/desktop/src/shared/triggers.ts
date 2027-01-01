import type { Schedule } from "./types";

/**
 * What can set off a pull request trigger, by GitHub Actions' names for them (`on: pull_request: types:`): opened, a commit
 * pushed to it, opened again after it was closed, or a draft marked ready.
 */
export const PR_EVENTS = ["opened", "synchronize", "ready_for_review", "reopened"] as const;
export type PrEvent = (typeof PR_EVENTS)[number];

/**
 * What a new PR bot's rule is on for unless it's told otherwise (Mathew's call, Dec 31: "whatever the average company would want ...
 * would they be frustrated by any of these? If so, disable it"; every event till then): opened, and each new commit (looping on its
 * review is the point); a draft marked ready, as drafts are left out, or a pull request opened as one would never be looked at; not
 * reopened, which mostly brings back a commit looked at already. A new bot's alone (ruleFrom): a rule that lists none is on for all four.
 */
export const DEFAULT_PR_EVENTS: readonly PrEvent[] = ["opened", "synchronize", "ready_for_review"];

/**
 * Which pull requests set off a trigger, as a GitHub Actions workflow's `on: pull_request` says it: on which events (`types`), into
 * which branches (`branches`, globs; none, any), and with a change to which files (`paths`, or all but `pathsIgnore`: one or the
 * other, as there; neither, any). Drafts only where `drafts` says.
 */
export interface PrRule {
  types: PrEvent[];
  branches: string[];
  paths?: string[];
  pathsIgnore?: string[];
  drafts?: true;
}

/**
 * What sends a session a message (docs/design.md, Triggers): a schedule, next due at `nextAt` (ms since the epoch). `text`, what it says;
 * none, the app's words for it. A pull request one is what a session could have till Dec 31, kept as it was but never run: only PR bots
 * run on pull requests now (Mathew's call: "triggers for running after PR shouldn't exist in sessions").
 */
export type Trigger = { id: string; text?: string } & ({ kind: "schedule"; schedule: Schedule; nextAt: number } | { kind: "pull_request"; rule: PrRule; since: number });
export type TriggerKind = Trigger["kind"];

/** A trigger as it's asked for: when it's next due, or counted from, is the main process's to say. */
export type NewTrigger = { text?: string | undefined } & ({ kind: "schedule"; schedule: Schedule } | { kind: "pull_request"; rule: PrRule });

/** What a schedule says with no words of its own. */
export const NEXT_RUN = "It’s time for your next run.";

/** A pull request as a rule sees it. */
export interface PrFacts {
  base: string;
  draft: boolean;
}

/** One glob a path or a branch is matched with: `*` within a folder, `**` across them, `?` one character. */
function globbed(glob: string): RegExp {
  const parts = glob.replace(/^\.?\//, "").split(/(\*\*\/|\*\*|\*|\?)/);
  const pattern = parts.map((part) => {
    if (part === "**/") return "(?:.*/)?";
    if (part === "**") return ".*";
    if (part === "*") return "[^/]*";
    if (part === "?") return "[^/]";
    return part.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
  });
  return new RegExp(`^${pattern.join("")}$`);
}

/** Whether any of `globs` matches; a folder's name (`docs/`), all that's in it, as GitHub's `docs/**`. */
export const matchesAny = (globs: readonly string[], value: string): boolean => globs.some((glob) => globbed(glob.endsWith("/") ? `${glob}**` : glob).test(value));

/** Whether a rule's events, branch and drafts take a pull request: all but its files, which take a look at its diff. */
export function takesPr({ types, branches, drafts }: PrRule, events: readonly PrEvent[], pr: PrFacts): boolean {
  if (pr.draft && !drafts) return false;
  return events.some((event) => types.includes(event)) && (branches.length === 0 || matchesAny(branches, pr.base));
}

/** Whether a rule needs to know which files a pull request changes. */
export const asksFiles = ({ paths, pathsIgnore }: PrRule): boolean => !!paths?.length || !!pathsIgnore?.length;

/** Whether the files a pull request changes are ones it's for: one of `paths`, or (`pathsIgnore`) one past those. */
export function takesFiles({ paths, pathsIgnore }: PrRule, files: readonly string[]): boolean {
  if (paths?.length) return files.some((file) => matchesAny(paths, file));
  return !pathsIgnore?.length || files.some((file) => !matchesAny(pathsIgnore, file));
}

const MOST_GLOBS = 50;
const globsOf = (value: unknown): string[] =>
  Array.isArray(value) ? [...new Set(value.flatMap((v) => (typeof v === "string" && v.trim() ? [v.trim().slice(0, 300)] : [])))].slice(0, MOST_GLOBS) : [];

/**
 * A rule from what was saved or sent (a teammate's app, an agent), whole: anything it can't be left out. No events listed (a bot's from
 * before PR rules, a team's row, an agent's change that leaves them out), `none`: all four, as Void 0.2.83 reads one, so a teammate on
 * it and this build agree on what such a bot reviews (Mathew's call, Dec 31); a new bot's, DEFAULT_PR_EVENTS.
 */
export function ruleFrom(value: unknown, none: readonly PrEvent[] = PR_EVENTS): PrRule {
  const given: Partial<Record<keyof PrRule, unknown>> = typeof value === "object" && value !== null ? value : {};
  const asked: unknown[] = Array.isArray(given.types) ? given.types : [];
  const types = PR_EVENTS.filter((event) => asked.includes(event));
  const [paths, ignored] = [globsOf(given.paths), globsOf(given.pathsIgnore)];
  return {
    types: types.length ? types : [...none],
    branches: globsOf(given.branches),
    ...(paths.length > 0 && { paths }),
    // One or the other, as GitHub has it.
    ...(paths.length === 0 && ignored.length > 0 && { pathsIgnore: ignored }),
    ...(given.drafts === true && { drafts: true as const }),
  };
}

/** Its branches in a few words: "PRs into main", "PRs into main or release/**"; any, "All PRs". */
export function ruleText({ branches }: PrRule): string {
  if (branches.length === 0) return "All PRs";
  if (branches.length > 2) return `PRs into ${branches.length} branches`;
  return `PRs into ${branches.join(" or ")}`;
}
