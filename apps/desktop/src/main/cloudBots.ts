import { BOT_COLORS, type PrBot } from "../shared/types";
import { ok } from "./account";
import { cloudSession } from "./cloud";
import { gitHubProjects, type Session } from "./cloudSync";
import { existingProjectRow, projectRow } from "./projectRows";
import { emit, type Handlers } from "./ipc";

// A team project's PR review bots in the team's cloud (the cloud's runner is off for now: repoReviewers.ts makes each one that
// runs here), and the windows told when they change.

let botsTimer: ReturnType<typeof setTimeout> | null = null;

function need(): Session {
  const s = cloudSession();
  if (!s) throw new Error("Sign in to share with your team.");
  return s;
}

/** The project's in the team picked, made there if need be (`make`); else, not made by looking (a project the team hasn't got has nothing shared and no bots), null. */
async function cloudProjectOf(projectId: string, make: boolean): Promise<{ s: Session; team: string; id: string } | null> {
  const s = cloudSession();
  const found = (await gitHubProjects()).find(({ project }) => project.id === projectId);
  if (!s?.current || !found) return null;
  const team = s.current;
  const id = make ? await projectRow(s, team, found.repo, found.project.name) : await existingProjectRow(s, team, found.repo);
  return id ? { s, team, id } : null;
}

export async function botsOf(projectId: string): Promise<PrBot[]> {
  const project = await cloudProjectOf(projectId, false);
  if (!project) return [];
  const rows = ok(await project.s.client.from("pr_bots").select("id, name, color, system_prompt, enabled").eq("project_id", project.id).order("created_at"));
  return rows.map((r) => ({ id: r.id, name: r.name, color: r.color, systemPrompt: r.system_prompt, enabled: r.enabled }));
}

/** A PR reviewer's bot in the team's cloud: none's made while that's off (repoReviewers.ts makes each one that runs here). */
export async function newBot(projectId: string, name: string, instructions: string): Promise<string> {
  const taken = new Set((await botsOf(projectId)).map((b) => b.color));
  const color = BOT_COLORS.find((c) => !taken.has(c)) ?? BOT_COLORS[0];
  if (!cloudSession()?.current) throw new Error("Can’t reach Void’s servers right now, so the bot can’t be saved.");
  const project = await cloudProjectOf(projectId, true);
  if (!project) throw new Error("Review bots review pull requests on GitHub, and this project’s folder has no GitHub remote.");
  const bot = { name: name.trim().slice(0, 60) || `${color} bot`, color, system_prompt: instructions.trim() || "Review the pull request.", enabled: true };
  const saved = await project.s.client.from("pr_bots").insert({ ...bot, project_id: project.id, org_id: project.team }).select("id").single();
  if (saved.error?.code === "23505") throw new Error(`Another of this project’s bots is ${color}: pick another color.`);
  botsChanged();
  return ok(saved).id;
}

/** What a bot checks, changed on its page (A bot). */
export async function setBotInstructions(botId: string, instructions: string): Promise<void> {
  ok(await need().client.from("pr_bots").update({ system_prompt: instructions.trim() || "Review the pull request." }).eq("id", botId));
  botsChanged();
}

export async function deleteBot(botId: string): Promise<void> {
  ok(await need().client.from("pr_bots").delete().eq("id", botId));
  botsChanged();
}

/** The windows read the bots again, once for a burst of changes. */
export function botsChanged(): void {
  botsTimer ??= setTimeout(() => {
    botsTimer = null;
    emit("cloud:bots-changed");
  }, 500);
}

/** The project's PR reviews in the team's cloud, listed and deleted from the page (main.ts). */
export const cloudBotHandlers = { bots: botsOf, deleteBot } satisfies Partial<Handlers>;
