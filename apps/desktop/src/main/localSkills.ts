import { randomUUID } from "node:crypto";
import path from "node:path";
import type { ProjectSkill, SkillDraft } from "../shared/types";
import { store } from "./data";
import { oneAtATime } from "./layout";
import { jsonFile } from "./store";

/**
 * Skills kept on this Mac (docs/design.md, Skills), by their project's id here: a project's while it's on no team this Mac
 * shares with (the user's call, Dec 20: "everything (memories, skills, chats) should be local until the user joins/creates a
 * team"). Once it's on one, they go up to its team (skills.ts moveSkillsUp), each gone from here once it's there.
 */
interface LocalSkill {
  id: string;
  name: string;
  description: string;
  content: string;
  version: number;
  updatedAt: number;
}

type Saved = Record<string, LocalSkill[]>;
let made: ReturnType<typeof jsonFile<Saved>> | null = null;
/** local/skills.json, made as it's first used (not as this loads). */
const file = () => (made ??= jsonFile<Saved>(() => path.join(store.dir, "local", "skills.json"), () => ({})));
const one = oneAtATime();
/** As it was last read or written: only this module writes it, and each team list read asks of it (moveSkillsUp). */
let kept: Promise<Saved> | null = null;
const read = () => (kept ??= file().read());
const rewrite = (edit: (all: Saved) => Saved) => {
  const changed = file().change(edit);
  kept = changed.catch(() => file().read());
  return changed;
};

const shown = (skill: LocalSkill): ProjectSkill => ({ ...skill, updatedBy: "You" });
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

export const localSkills = async (projectId: string): Promise<ProjectSkill[]> => ((await read())[projectId] ?? []).map(shown).sort(byName);

const NAME_TAKEN = "This project has a skill with that name already.";
const CONFLICT = "This skill changed or was deleted meanwhile. It’s shown as it is now.";

/** One saved: made (`id` null), or changed from `version`. Its fields as skills.ts checked them. */
export function saveLocalSkill(projectId: string, fields: Pick<SkillDraft, "name" | "description" | "content">, id: string | null, version: number | null): Promise<ProjectSkill[]> {
  return one(async () => {
    await rewrite((all) => {
      const list = [...(all[projectId] ?? [])];
      if (list.some((s) => s.name === fields.name && s.id !== id)) throw new Error(NAME_TAKEN);
      const at = list.findIndex((s) => s.id === id);
      const before = list[at];
      if (id !== null && (!before || before.version !== version)) throw new Error(CONFLICT);
      const now = Date.now();
      if (before) list[at] = { ...before, ...fields, version: before.version + 1, updatedAt: now };
      else list.push({ id: `local-${randomUUID()}`, ...fields, version: 1, updatedAt: now });
      return { ...all, [projectId]: list };
    });
    return localSkills(projectId);
  });
}

export function deleteLocalSkill(projectId: string, id: string): Promise<ProjectSkill[]> {
  return one(async () => {
    await dropLocalSkills(projectId, new Set([id]));
    return localSkills(projectId);
  });
}

/** Gone from here: deleted, or up on the team's server now. */
export async function dropLocalSkills(projectId: string, ids: ReadonlySet<string>): Promise<void> {
  if (!ids.size) return;
  await rewrite((all) => {
    const kept = (all[projectId] ?? []).filter((s) => !ids.has(s.id));
    const next = { ...all };
    if (kept.length) next[projectId] = kept;
    else delete next[projectId];
    return next;
  });
}

/** The projects here with skills of their own: to move up, once on a team's list. */
export const projectsWithSkills = async (): Promise<string[]> => Object.keys(await read());
