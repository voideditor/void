import { ok } from "./account";
import type { Session } from "./cloudSync";
import type { TeamProject } from "./teamProjects";

// Each team's project for a repository, in the cloud: what the tasks sent there are under (cloudSync.ts).

const rows = new Map<string, { id: Promise<string>; cutoff?: number }>();
const keyOf = (team: string | null, repo: string) => `${team}\n${repo}`;

/** Read again: another account's, perhaps. */
export const forgetProjectRows = (): void => rows.clear();

/** When the team's project for it was deleted, if it was: nothing from before then goes up. */
export const projectCutoff = (team: string | null, repo: string): number | undefined => rows.get(keyOf(team, repo))?.cutoff;

/** Deleting a project replaces its id. Never upload its old chats into the replacement, even after an explicit re-add. */
export function replaceProjectRow(row: TeamProject): void {
  const cutoff = row.removed_at ? Infinity : Date.parse(row.deleted_before ?? "");
  rows.set(keyOf(row.org_id, row.repo), { id: Promise.resolve(row.id), cutoff });
}

/** The team's project for the repository, made if it hasn't got one. */
export function projectRow({ client }: Session, team: string, repo: string, name: string): Promise<string> {
  const key = keyOf(team, repo);
  const known = rows.get(key);
  if (known) return known.id;
  const find = () => client.from("projects").select("id").eq("org_id", team).eq("repo", repo);
  const made = (async () => {
    const existing = ok(await find().maybeSingle());
    if (existing) return existing.id;
    const added = await client.from("projects").insert({ org_id: team, repo, name }).select("id").single();
    // Someone in the team added it meanwhile: theirs (members can add projects, not change them).
    return (added.error?.code === "23505" ? ok(await find().single()) : ok(added)).id;
  })();
  made.catch(() => { if (rows.get(key)?.id === made) rows.delete(key); });
  rows.set(key, { id: made });
  return made;
}

/** The team's project for the repository, if it has one: not made by looking (a PR review's cloud bots: cloudBots.ts). */
export async function existingProjectRow({ client }: Session, team: string, repo: string): Promise<string | undefined> {
  const known = rows.get(keyOf(team, repo));
  if (known) return known.cutoff === Infinity ? undefined : known.id;
  return ok(await client.from("projects").select("id").eq("org_id", team).eq("repo", repo).maybeSingle())?.id;
}
