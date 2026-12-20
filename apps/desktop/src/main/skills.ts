import { shell } from "electron";
import path from "node:path";
import { skillName } from "../shared/skillName";
import type { MemoryScope, ProjectSkill, SkillDraft } from "../shared/types";
import { ok } from "./account";
import { cloudSession } from "./cloud";
import type { SkillRow } from "./cloudRows";
import type { Session } from "./cloudSync";
import { store } from "./data";
import { asFileName, syncFolder, unique } from "./folderSync";
import type { Handlers } from "./ipc";
import { oneAtATime } from "./layout";
import { rowOf } from "./teamProjects";

/**
 * A team project's skills (docs/design.md, Skills): how to do something in it (review its UI, say), which every agent of the
 * project gets (the user's call, Dec 19: "skills canonically are a list of files that every agent gets by default that
 * instruct it on how to do things like ui review"), kept on the team's server as its memories are ("we need skills to be
 * cloud based like memories"), but every member's to read and change. A copy's kept here, synced, a folder for each with
 * its SKILL.md, as Claude Code keeps them.
 */
export interface SkillProject {
  session: Session;
  team: string;
  id: string;
}

const SCOPE_CHANGED = "Connect to the team that owns this project to use its skills.";
const NOT_KEPT = "Your team’s server doesn’t keep skills yet: it needs supabase/migrations’ project_skills applied.";
const CONFLICT = "Someone changed or deleted this skill meanwhile. It’s shown as it is now.";
/** How long a read's good for: a teammate's change shows in at most this, and at once in Settings, read as it's shown. */
const MAX_AGE = 30_000;

function check({ session, team }: SkillProject): void {
  if (session !== cloudSession() || session.current !== team || !session.teams.some((t) => t.id === team)) throw new Error(SCOPE_CHANGED);
}

/** The shared project for a checkout or its sidebar entry on the team (never made by a read). */
export async function skillProject({ projectId, userId, teamId }: MemoryScope): Promise<SkillProject> {
  const session = cloudSession();
  if (!session || session.me.id !== userId || session.current !== teamId) throw new Error(SCOPE_CHANGED);
  const { row } = await rowOf(teamId, projectId);
  if (!row) throw new Error("Skills are kept for projects on your team’s list with a GitHub repository.");
  const project = { session, team: teamId, id: row.id };
  check(project);
  return project;
}

/** A Supabase answer's data: the table not there yet, or a name taken, said so. */
function got<T>(result: Parameters<typeof ok<T>>[0]): T {
  const code = result.error?.code;
  if (code === "PGRST205" || code === "42P01") throw new Error(NOT_KEPT);
  if (code === "23505") throw new Error("This project has a skill with that name already.");
  return ok(result);
}

async function namesOf({ session, team }: SkillProject, rows: SkillRow[]): Promise<Map<string, string>> {
  const people = new Map([[session.me.id, session.me.name]]);
  if (rows.every((row) => !row.updated_by || people.has(row.updated_by))) return people;
  for (const member of ok(await session.client.rpc("org_members_of", { org: team }))) people.set(member.user_id, member.display_name || member.github_login || "Teammate");
  return people;
}

async function load(project: SkillProject): Promise<ProjectSkill[]> {
  const { session, team, id } = project;
  const rows = got(await session.client.from("skills").select("*").eq("project_id", id).eq("org_id", team).order("name"));
  const people = await namesOf(project, rows);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    content: row.content,
    version: row.version,
    updatedBy: (row.updated_by && people.get(row.updated_by)) || "Former member",
    updatedAt: Date.parse(row.updated_at),
  }));
}

/** Only resolved account, org and project ids form its path. */
function folderOf({ session, team, id }: SkillProject): string {
  const parts = [session.me.id, team, id];
  if (parts.some((key) => !/^[a-zA-Z0-9-]+$/.test(key))) throw new Error("Invalid skills folder.");
  return path.join(store.dir, "skills", ...parts);
}

const README = "Project skills · Synced by Void. A folder for each, its SKILL.md as Claude Code keeps them: change them in Project settings › Skills. Local edits are overwritten.\n";

function filesOf(skills: ProjectSkill[]): Map<string, string> {
  const files = new Map([["README.md", README]]);
  const taken = new Set(["readme.md"]);
  for (const { name, description, content } of skills) {
    files.set(path.join(unique(asFileName(name, "skill"), taken), "SKILL.md"), `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${content}\n`);
  }
  return files;
}

const cache = new Map<string, { at: number; reading: Promise<ProjectSkill[]> }>();
const disk = oneAtATime();
const keyOf = ({ session, team, id }: SkillProject) => [session.me.id, team, id].join("/");

/** Its skills, read again once a read's older than MAX_AGE (or `fresh`), its folder synced with each read. */
export async function cachedSkills(project: SkillProject, fresh = false): Promise<ProjectSkill[]> {
  check(project);
  const key = keyOf(project);
  const entry = cache.get(key);
  if (!fresh && entry && Date.now() - entry.at < MAX_AGE) return entry.reading;
  const reading = load(project).then(async (skills) => {
    await disk(() => syncFolder(folderOf(project), filesOf(skills)));
    return skills;
  });
  cache.set(key, { at: Date.now(), reading });
  reading.catch(() => cache.get(key)?.reading === reading && cache.delete(key));
  const skills = await reading;
  check(project);
  return skills;
}

/** One saved: made (`id` null), or changed from `version` (none saved if a teammate's changed it since). */
async function saveSkill(project: SkillProject, draft: SkillDraft, id: string | null, version: number | null): Promise<ProjectSkill[]> {
  check(project);
  const name = skillName(draft.name);
  if (!name) throw new Error("A skill’s name needs a letter or a digit.");
  const fields = { name, description: draft.description.replace(/\s+/g, " ").trim().slice(0, 1024), content: draft.content.trim().slice(0, 20000) };
  const { session, team, id: projectId } = project;
  const table = session.client.from("skills");
  const write = id === null ? table.insert({ ...fields, org_id: team, project_id: projectId }) : table.update(fields).eq("id", id).eq("project_id", projectId).eq("org_id", team).eq("version", version ?? -1);
  const saved = got(await write.select("id"));
  cache.delete(keyOf(project));
  if (saved.length !== 1) throw new Error(CONFLICT);
  return cachedSkills(project, true);
}

async function deleteSkill(project: SkillProject, id: string): Promise<ProjectSkill[]> {
  check(project);
  got(await project.session.client.from("skills").delete().eq("id", id).eq("project_id", project.id).eq("org_id", project.team));
  cache.delete(keyOf(project));
  return cachedSkills(project, true);
}

export const skillHandlers = {
  projectSkills: async (scope) => cachedSkills(await skillProject(scope), true),
  saveProjectSkill: async (scope, draft, id, version) => saveSkill(await skillProject(scope), draft, id, version),
  deleteProjectSkill: async (scope, id) => deleteSkill(await skillProject(scope), id),
  viewSkills: async (scope) => {
    const project = await skillProject(scope);
    await cachedSkills(project, true);
    const error = await shell.openPath(folderOf(project));
    if (error) throw new Error(error);
  },
} satisfies Partial<Handlers>;
