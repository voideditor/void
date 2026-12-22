import { readFileSync } from "node:fs";
import path from "node:path";
import type { Team } from "../shared/types";
import type { Shared } from "./remoteBoard";
import type { TeamProject } from "./teamProjects";

/**
 * What the cloud last said (cloud.json): who's signed in, their teams, the team's names and its members' shared tasks. Read
 * as the app starts, before its window, it's what the board first shows, till the cloud's reached and says again: so nothing
 * on it changes as it is (whose a task is, the team switcher, a teammate's tasks), unless the cloud has changed.
 */
export interface Kept {
  account: string;
  me: { id: string; name: string };
  teams: Team[];
  /** Those this computer shares with (sharing.ts); a cache from before there was a choice, every team it had (all were). */
  shared: string[];
  /** Those whose owners keep them local, from a server with their switch (sharing.ts); none kept from one without it. */
  unshared?: string[];
  current: string | null;
  names: [string, string][];
  others: Shared[];
  projects: [string, string][];
  teamProjects: TeamProject[];
}
/** Its file, in the app's data folder (cloud.ts gives it: store's, as cloud.ts has it). */
export const keptFile = (dir: string) => path.join(dir, "cloud.json");

/** As it was kept; null with none (never signed in here, or signed out since), or one not as it's written. */
export function readKept(file: string): Kept | null {
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the app's own file, as keepSoon wrote it (checked just below)
    const read = JSON.parse(readFileSync(file, "utf8")) as Partial<Kept> | null;
    if (!read?.account || !read.me?.id || !Array.isArray(read.teams) || !Array.isArray(read.names) || !Array.isArray(read.others) || !Array.isArray(read.projects)) return null;
    const listed = Array.isArray(read.teamProjects) ? read.teamProjects : [];
    const shared = Array.isArray(read.shared) ? read.shared : read.teams.map((t) => t.id);
    const unshared = Array.isArray(read.unshared) ? { unshared: read.unshared } : {};
    return { account: read.account, me: read.me, teams: read.teams, shared, ...unshared, current: read.current ?? null, names: read.names, others: read.others, projects: read.projects, teamProjects: listed };
  } catch {
    return null;
  }
}

