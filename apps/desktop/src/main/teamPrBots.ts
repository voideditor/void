import { ruleFrom } from "../shared/triggers";
import { BOT_COLORS, type RepoReviewer, type Review, type ReviewRun } from "../shared/types";
import { COULD_NOT_RUN, isError } from "../shared/reviewRuns";
import { ok } from "./account";
import { botsChanged } from "./botsChanged";
import { cloudSession, cloudState } from "./cloud";
import type { PrBotRow, PrReviewRow } from "./cloudRows";
import { gitHubProjects, type Session } from "./cloudSync";
import { dataFile } from "./data";
import { sharesWith } from "./sharesWith";
import { rowOf, teamProjects } from "./teamProjects";

/**
 * A team's PR bots (supabase/migrations' local_pr_bots): the projects' on its list, every member's to read and change, each
 * run on the computer of whoever's session opened a pull request. Kept here as last read, so they're there, and run, offline.
 */
interface Kept {
  bots: RepoReviewer[];
  /** The team's latest reviews, but this computer's own, which it has whole (reviewRuns.ts). */
  runs: ReviewRun[];
}
const file = dataFile<Record<string, Kept>>("team-pr-bots.json", () => ({}));
const NONE: Kept = { bots: [], runs: [] };

/** The teams' this account's in: another account's, kept from before, aren't its. */
async function kept(): Promise<[string, Kept][]> {
  const ours = new Set(cloudState().teams.map((t) => t.id));
  return Object.entries(await file.read()).filter(([team]) => ours.has(team));
}
export const bots = async (): Promise<RepoReviewer[]> => (await kept()).flatMap(([, { bots: all }]) => all);
export const runs = async (): Promise<ReviewRun[]> => (await kept()).flatMap(([, { runs: all }]) => all);

/** A database from before PR bots ran on members' computers: they stay this computer's till it's brought up to date. */
const isOlder = (error: { code?: string | undefined } | null) => ["42703", "42P01", "PGRST204", "PGRST205"].includes(error?.code ?? "");

/** The team shown, while this computer shares with it. */
function sharing(): { s: Session; team: string } | null {
  const s = cloudSession();
  return s?.current && sharesWith(s, s.current) ? { s, team: s.current } : null;
}

const EFFORTS = ["none", "low", "medium", "high", "xhigh", "max"] as const;
const BOT = "id, project_id, name, system_prompt, trigger, model, effort, fast, created_at";
const REVIEW = "id, bot_id, project_id, reviewer, pr_number, pr_title, pr_url, head_sha, status, warned, summary, comment_id, comment_url, created_at, finished_at";
/** Asked of a database from before warnings, which has no `warned`: each review then as it was kept, a warning's a pass. */
const REVIEW_BEFORE_WARNINGS = "id, bot_id, project_id, reviewer, pr_number, pr_title, pr_url, head_sha, status, summary, comment_id, comment_url, created_at, finished_at";

/** A database from before warnings: what asks for `warned` is refused, and asked again without it. */
const noWarned = (error: { code?: string | undefined; message?: string | undefined } | null) => !!error && ["42703", "PGRST204"].includes(error.code ?? "") && /warned/.test(error.message ?? "");

/**
 * A verdict as the team's row keeps it: a warning's a pass with `warned` (the user's call, Dec 31), so the apps from before warnings, and
 * the site's comment, which know only passed and failed, have a pass, and blocks nothing.
 */
const rowStatus = (state: Review["state"]): { status: Exclude<Review["state"], "warned">; warned?: true } => (state === "warned" ? { status: "passed", warned: true } : { status: state });
const withoutWarned = <T extends { warned?: true }>({ warned: _, ...rest }: T) => rest;
const RUNS_READ = 200;

/** The team's project rows, each to the project here of its repository. */
async function placesIn(team: string): Promise<Map<string, string>> {
  const rows = teamProjects().filter((r) => r.org_id === team && r.removed_at === null);
  const here = await gitHubProjects();
  return new Map(rows.flatMap((row) => here.filter(({ repo }) => repo === row.repo).slice(0, 1).map(({ project }): [string, string] => [row.id, project.id])));
}

function botFrom(row: Omit<PrBotRow, "org_id" | "color" | "enabled">, team: string, projectId: string): RepoReviewer {
  const effort = EFFORTS.find((e) => e === row.effort);
  return {
    id: row.id, projectId, teamId: team, name: row.name, instructions: row.system_prompt, rule: ruleFrom(row.trigger), since: Date.parse(row.created_at) || 0,
    ...(row.model && { model: row.model, ...(effort && { effort }), ...(row.fast && { fast: true as const }) }),
  };
}

/** How a teammate's review came out, as its row keeps it: a pass that warned is a warning (the user's call, Dec 31). */
function reviewOf({ status, warned, summary }: Pick<PrReviewRow, "status" | "warned" | "summary">): Review {
  if (status === "passed" && warned) return { state: "warned", summary: summary ?? "" };
  if (status === "passed" || status === "failed") return { state: status, summary: summary ?? "" };
  // Why is on the computer it ran on alone; here, that it couldn't.
  if (status === "none" && summary === COULD_NOT_RUN) return { state: "none", error: "reply" };
  return { state: status };
}

function runFrom(row: Omit<PrReviewRow, "org_id" | "comment">, at: { projectId: string; bot: string; by: string }): ReviewRun {
  const review = reviewOf(row);
  return {
    id: row.id, reviewerId: row.bot_id, reviewer: at.bot, projectId: at.projectId, task: null, by: at.by, chat: "",
    pr: { number: row.pr_number, title: row.pr_title, url: row.pr_url }, commit: { sha: row.head_sha, subject: "" }, review, at: Date.parse(row.created_at) || 0,
    ...(row.finished_at && { ended: Date.parse(row.finished_at) || 0 }),
    ...(row.comment_id && row.comment_url && { comment: { id: row.comment_id, url: row.comment_url, as: "app" as const } }),
  };
}

/** The team shown's, read again. Whether any of it changed. */
export async function refresh(): Promise<boolean> {
  const at = sharing();
  if (!at) return false;
  const { s, team } = at;
  const places = await placesIn(team);
  const got = await s.client.from("pr_bots").select(BOT).eq("org_id", team).not("trigger", "is", null).order("created_at");
  if (isOlder(got.error)) return false;
  const found = ok(got).flatMap((row) => {
    const projectId = places.get(row.project_id);
    return projectId ? [botFrom(row, team, projectId)] : [];
  });
  const ask = <Columns extends typeof REVIEW | typeof REVIEW_BEFORE_WARNINGS>(columns: Columns) =>
    s.client.from("pr_bot_reviews").select(columns).eq("org_id", team).neq("reviewer", s.me.id).order("created_at", { ascending: false }).limit(RUNS_READ);
  const [asked, members] = await Promise.all([ask(REVIEW), s.client.rpc("org_members_of", { org: team })]);
  const reviews = noWarned(asked.error) ? await ask(REVIEW_BEFORE_WARNINGS) : asked;
  const names = new Map(ok(members).map((m) => [m.user_id, m.display_name || m.github_login || "Teammate"]));
  const seen = ok(reviews).flatMap((row) => {
    const bot = found.find((b) => b.id === row.bot_id);
    return bot ? [runFrom(row, { projectId: bot.projectId, bot: bot.name, by: names.get(row.reviewer) ?? "Teammate" })] : [];
  });
  const next: Kept = { bots: found, runs: seen.reverse() };
  if (s !== cloudSession() || s.current !== team) return false;
  if (JSON.stringify((await file.read())[team] ?? NONE) === JSON.stringify(next)) return false;
  await file.change((all) => ({ ...all, [team]: next }));
  return true;
}

const fieldsOf = ({ name, instructions, rule, model, effort, fast }: RepoReviewer) => ({
  name: name.trim().slice(0, 60) || "PR bot",
  system_prompt: instructions.slice(0, 20_000),
  trigger: rule,
  model: model ?? null, effort: effort ?? null, fast: fast ?? null,
});

/** Whether a bot made in a project now would be the team's. */
export async function isTeams(projectId: string): Promise<boolean> {
  const at = sharing();
  return !!at && !!(await rowOf(at.team, projectId)).row;
}

/** One put on the team shown's list, by its own id, where its project's on it; else (false) it's this computer's. */
export async function add(bot: RepoReviewer): Promise<boolean> {
  const at = sharing();
  const { row } = at ? await rowOf(at.team, bot.projectId) : { row: undefined };
  if (!at || !row) return false;
  const color = BOT_COLORS[(await bots()).filter((b) => b.projectId === bot.projectId).length % BOT_COLORS.length] ?? BOT_COLORS[0];
  const saved = await at.s.client.from("pr_bots").insert({ id: bot.id, project_id: row.id, org_id: at.team, color, enabled: true, ...fieldsOf(bot) });
  if (isOlder(saved.error)) return false;
  // Sent before, its answer lost.
  if (saved.error?.code !== "23505") ok(saved);
  await file.change((all) => {
    const { bots: had, runs: seen } = all[at.team] ?? NONE;
    return { ...all, [at.team]: { bots: [...had.filter((b) => b.id !== bot.id), { ...bot, teamId: at.team }], runs: seen } };
  });
  botsChanged();
  return true;
}

const NOT_REACHED = "Can’t reach Void’s servers right now, so the team’s PR bots can’t be changed.";
const NOT_SHARING = "Team sharing is off, so the team’s PR bots can’t be changed.";
/** A team's bot, and the session to change it by; none, it's not a team's. */
async function teamBot(id: string): Promise<{ bot: RepoReviewer; team: string; s: Session } | null> {
  const bot = (await bots()).find((b) => b.id === id);
  if (!bot?.teamId) return null;
  const at = sharing();
  if (at?.team !== bot.teamId) throw new Error(cloudSession()?.current === bot.teamId ? NOT_SHARING : NOT_REACHED);
  return { bot, team: bot.teamId, s: at.s };
}

/** What's kept of a team's changed at once, so the page has it before the next read does. */
const keep = (team: string, edit: (all: RepoReviewer[]) => RepoReviewer[]) =>
  file.change((all) => {
    const { bots: had, runs: seen } = all[team] ?? NONE;
    return { ...all, [team]: { bots: edit(had), runs: seen } };
  });

/** Fails where a team's bot can't be changed now: another team shown, sharing off, or its database out of reach. */
export async function reach(id: string): Promise<void> {
  const at = await teamBot(id);
  if (at) ok(await at.s.client.from("pr_bots").select("id").eq("id", id));
}

/** A team's bot changed for everyone; false, it's not a team's. */
export async function change(id: string, edit: (bot: RepoReviewer) => RepoReviewer): Promise<boolean> {
  const at = await teamBot(id);
  if (!at) return false;
  const next = edit(at.bot);
  ok(await at.s.client.from("pr_bots").update(fieldsOf(next)).eq("id", id).eq("org_id", at.team));
  await keep(at.team, (all) => all.map((b) => (b.id === id ? next : b)));
  return true;
}

export async function remove(id: string): Promise<boolean> {
  const at = await teamBot(id);
  if (!at) return false;
  ok(await at.s.client.from("pr_bots").delete().eq("id", id).eq("org_id", at.team));
  await keep(at.team, (all) => all.filter((b) => b.id !== id));
  return true;
}

/** A review's commit taken for this computer: "taken", another's is on it; null, the bot's not a team's (or its database is older), so nothing's to be asked. */
export async function claim(run: ReviewRun): Promise<"ours" | "taken" | null> {
  const at = await teamBot(run.reviewerId).catch(() => null);
  if (!at || !run.pr) return null;
  const { row } = await rowOf(at.team, at.bot.projectId);
  if (!row) return null;
  const saved = await at.s.client.from("pr_bot_reviews").insert({ id: run.id, bot_id: run.reviewerId, project_id: row.id, org_id: at.team, pr_number: run.pr.number, pr_title: run.pr.title, pr_url: run.pr.url, head_sha: run.commit.sha });
  if (saved.error?.code === "23505") {
    // Theirs is among its runs at once, live changes connected or not.
    botsChanged();
    return "taken";
  }
  if (isOlder(saved.error)) return null;
  ok(saved);
  return "ours";
}

/** Run again by hand: this account's earlier review of the commit makes way for it. */
export async function unclaim(botId: string, sha: string): Promise<void> {
  const at = await teamBot(botId).catch(() => null);
  if (at) await at.s.client.from("pr_bot_reviews").delete().eq("bot_id", botId).eq("head_sha", sha).eq("reviewer", at.s.me.id);
}

type Said = Partial<Pick<PrReviewRow, "summary" | "comment" | "finished_at" | "comment_id" | "comment_url"> & { status: Review["state"] }>;
/** How a review came out, or its comment, for the team to see; not a team's, nothing. A warning's on a database from before warnings, as a pass. */
export async function said(botId: string, runId: string, { status, ...rest }: Said): Promise<void> {
  const at = await teamBot(botId).catch(() => null);
  if (!at) return;
  const change = { ...rest, ...(status && rowStatus(status)) };
  const write = (to: typeof change) => at.s.client.from("pr_bot_reviews").update(to).eq("id", runId).eq("reviewer", at.s.me.id);
  const got = await write(change);
  ok(noWarned(got.error) ? await write(withoutWarned(change)) : got);
}

/** How a review of this account's came out, on its team's row, whichever team is shown: whether it's there. */
export async function ended({ id, review, ended: at }: ReviewRun): Promise<boolean> {
  const s = cloudSession();
  if (!s) return false;
  const summary = "summary" in review ? { summary: review.summary.slice(0, 4000).replace(/[\uD800-\uDBFF]$/, "") } : {};
  const change = { ...rowStatus(review.state), ...summary, ...(isError(review) && { summary: COULD_NOT_RUN }), finished_at: new Date(at ?? Date.now()).toISOString() };
  const write = (to: typeof change) => s.client.from("pr_bot_reviews").update(to).eq("id", id).eq("reviewer", s.me.id).select("id");
  const got = await write(change);
  return ok(noWarned(got.error) ? await write(withoutWarned(change)) : got).length > 0;
}

/** The team shown's session, to read and write a bot's learnings with, if it's the bot's. */
export async function learningsAt(botId: string): Promise<{ s: Session; team: string; project: string } | null> {
  const at = await teamBot(botId);
  const row = at && (await rowOf(at.team, at.bot.projectId)).row;
  return at && row ? { s: at.s, team: at.team, project: row.id } : null;
}
