import { shell } from "electron";
import path from "node:path";
import { skillName } from "../shared/skillName";
import { NO_PROJECT, type MemoryScope, type ProjectSkill, type SkillDraft } from "../shared/types";
import { ok } from "./account";
import { cloudSession } from "./cloud";
import type { SkillRow } from "./cloudRows";
import type { Session } from "./cloudSync";
import { store } from "./data";
import { asFileName, syncFolder, unique } from "./folderSync";
import type { Handlers } from "./ipc";
import { oneAtATime } from "./layout";
import { deleteLocalSkill, dropLocalSkills, localSkills, projectsWithSkills, saveLocalSkill } from "./localSkills";
import { sharesWith } from "./sharesWith";
import { rowOf } from "./teamProjects";

/**
 * A project's skills (docs/design.md, Skills): how to do something in it (review its UI, say), which every agent of the
 * project gets (the user's call, Dec 19: "skills canonically are a list of files that every agent gets by default that
 * instruct it on how to do things like ui review"). A team project's are kept on the team's server as its memories are ("we
 * need skills to be cloud based like memories"), every member's to read and change; a project on no team's list has its own,
 * kept on this Mac (localSkills.ts), till it's on one (Dec 20: "everything (memories, skills, chats) should be local until
 * the user joins/creates a team"). A copy's kept here, synced, a folder for each with its SKILL.md, as Claude Code keeps them.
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
  if (session !== cloudSession() || session.current !== team || !sharesWith(session, team)) throw new Error(SCOPE_CHANGED);
}

/** The shared project for a checkout or its sidebar entry on the team (never made by a read). */
export async function skillProject({ projectId, userId, teamId }: MemoryScope & { teamId: string }): Promise<SkillProject> {
  const session = cloudSession();
  if (!session || session.me.id !== userId || session.current !== teamId) throw new Error(SCOPE_CHANGED);
  const { row } = await rowOf(teamId, projectId);
  if (!row) throw new Error("Skills are kept for projects on your team’s list with a GitHub repository.");
  const project = { session, team: teamId, id: row.id };
  check(project);
  return project;
}

/** A project here (not No project, which has none): its skills this Mac's. Its id. */
async function localProject(projectId: string): Promise<string> {
  const project = (await store.projects()).find((p) => p.id === projectId && !p.removedAt);
  if (!project || project.id === NO_PROJECT) throw new Error("This project has no skills.");
  return project.id;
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

/** Only resolved account, org and project ids form its path; a project of this Mac's, its id here. */
function folderOf(where: SkillProject | string): string {
  const parts = typeof where === "string" ? ["local", where] : [where.session.me.id, where.team, where.id];
  if (parts.some((key) => !/^[a-zA-Z0-9-]+$/.test(key))) throw new Error("Invalid skills folder.");
  return path.join(store.dir, "skills", ...parts);
}

const README = "Project skills · Synced by Void. A folder for each, its SKILL.md as Claude Code keeps them: change them in Project settings › Skills. Local edits are overwritten.\n";
const README_HERE = "Project skills · Kept on this computer by Void. A folder for each, its SKILL.md as Claude Code keeps them: change them in Project settings › Skills. Local edits are overwritten.\n";

function filesOf(skills: ProjectSkill[], readme: string): Map<string, string> {
  const files = new Map([["README.md", readme]]);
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
    await disk(() => syncFolder(folderOf(project), filesOf(skills, README)));
    return skills;
  });
  cache.set(key, { at: Date.now(), reading });
  reading.catch(() => cache.get(key)?.reading === reading && cache.delete(key));
  const skills = await reading;
  check(project);
  return skills;
}

/** A project's skills as its agents get them: its team's, or (no team) this Mac's. */
export async function skillsFor(scope: MemoryScope): Promise<ProjectSkill[]> {
  return scope.teamId === null ? localSkills(await localProject(scope.projectId)) : cachedSkills(await skillProject(scope));
}

/** What a draft saves: its name as a skill's, its description one line. */
function fieldsOf(draft: SkillDraft) {
  const name = skillName(draft.name);
  if (!name) throw new Error("A skill’s name needs a letter or a digit.");
  return { name, description: draft.description.replace(/\s+/g, " ").trim().slice(0, 1024), content: draft.content.trim().slice(0, 20000) };
}

/** One saved: made (`id` null), or changed from `version` (none saved if a teammate's changed it since). */
async function saveSkill(project: SkillProject, draft: SkillDraft, id: string | null, version: number | null): Promise<ProjectSkill[]> {
  check(project);
  const fields = fieldsOf(draft);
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

/** A local skill up on the team's project: under its own name, else its name and a number (the team has one so named). */
async function insertSkill(project: SkillProject, skill: ProjectSkill, taken: Set<string>): Promise<boolean> {
  for (let n = 1; n <= 9; n++) {
    const name = n === 1 ? skill.name : skillName(`${skill.name}-${n}`);
    if (taken.has(name)) continue;
    const result = await project.session.client.from("skills").insert({ name, description: skill.description, content: skill.content, org_id: project.team, project_id: project.id }).select("id");
    if (result.error?.code === "23505") continue;
    got(result);
    taken.add(name);
    return true;
  }
  return false;
}

/**
 * Each project's skills made on this Mac while it was on no team's list, up to the team shown's once it's on its list (the
 * team's to read and change then), each gone from here once it's there; one the team has already, word for word, just gone.
 */
export async function moveSkillsUp(s: Session): Promise<void> {
  const team = s.current;
  if (!team || !sharesWith(s, team)) return;
  for (const here of await projectsWithSkills()) {
    const { row } = await rowOf(team, here);
    if (!row || s !== cloudSession() || s.current !== team) continue;
    const project = { session: s, team, id: row.id };
    const theirs = await cachedSkills(project, true);
    const taken = new Set(theirs.map((t) => t.name));
    const up = new Set<string>();
    for (const skill of await localSkills(here)) {
      check(project);
      const same = theirs.some((t) => t.name === skill.name && t.description === skill.description && t.content === skill.content);
      if (same || (await insertSkill(project, skill, taken))) up.add(skill.id);
    }
    await dropLocalSkills(here, up);
    if (up.size) await cachedSkills(project, true);
  }
}

export const skillHandlers = {
  projectSkills: async (scope) => (scope.teamId === null ? localSkills(await localProject(scope.projectId)) : cachedSkills(await skillProject(scope), true)),
  saveProjectSkill: async (scope, draft, id, version) =>
    scope.teamId === null ? saveLocalSkill(await localProject(scope.projectId), fieldsOf(draft), id, version) : saveSkill(await skillProject(scope), draft, id, version),
  deleteProjectSkill: async (scope, id) => (scope.teamId === null ? deleteLocalSkill(await localProject(scope.projectId), id) : deleteSkill(await skillProject(scope), id)),
  viewSkills: async (scope) => {
    let folder: string;
    if (scope.teamId === null) {
      const here = await localProject(scope.projectId);
      folder = folderOf(here);
      const skills = await localSkills(here);
      await disk(() => syncFolder(folder, filesOf(skills, README_HERE)));
    } else {
      const project = await skillProject(scope);
      await cachedSkills(project, true);
      folder = folderOf(project);
    }
    const error = await shell.openPath(folder);
    if (error) throw new Error(error);
  },
} satisfies Partial<Handlers>;
