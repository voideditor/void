import path from "node:path";
import type { Team } from "../shared/types";
import { ok, type Cloud } from "./account";
import { store } from "./data";
import { jsonFile } from "./store";

// Which of the account's teams this computer shares with (docs/design.md, Sharing). Every account has its own team from
// sign-up (the server's org_for_user, "<first name>’s team"), shown as every team is (the user's call, Dec 20: "User should
// not have to create a team they should still start out with a team eg Mathews Team"); but what's made in a team (its
// sessions, memories and skills) stays on this computer till it's shared with.
//
// Its owners decide, for the whole team (the user's call, Dec 21: "Who decides ... yes this sounds good"): the team's own
// switch on the server (supabase/migrations' team_sharing), turned on as an owner invites someone (the Share dialog) or in
// Settings › Team; joining a team is the yes, so nobody's asked after joining. A team that doesn't share is local only: nothing
// of it goes up, and its members' sessions aren't shown.
//
// Before that switch (a server without it), each computer said yes for itself, as below: once as they invited someone, or
// as they'd joined (asked the first time the app saw it with someone else in it), or once a session of theirs was on it.

/** Per account: the teams said yes to here (`shared`), and those put off with Not now (`later`: not asked about again). */
interface Choices {
  shared: string[];
  later: string[];
}

let file: ReturnType<typeof jsonFile<Record<string, Choices>>> | null = null;
/** sharing.json, made as it's first used (not as this loads). */
const choices = () => (file ??= jsonFile<Record<string, Choices>>(() => path.join(store.dir, "sharing.json"), () => ({})));
const none = (): Choices => ({ shared: [], later: [] });

/**
 * The account's teams, every one shown, as this computer takes them: `shared`, the ids of those it shares with; `ask`, one
 * with someone else in it that it doesn't (joined elsewhere), to ask about now (not put off with Not now).
 */
export interface Sorted {
  teams: Team[];
  shared: string[];
  ask: Team | null;
  /** Those whose owners keep them local (their switch off): known only from a server with the switch, which then says. */
  unshared?: string[];
}

const change = (me: string, edit: (mine: Choices) => Choices) => choices().change((all) => ({ ...all, [me]: edit(all[me] ?? none()) }));
const without = (list: string[], team: string) => list.filter((id) => id !== team);

/** Said yes to here (the question's Share): not asked about again. */
export const shareWith = (me: string, team: string) => change(me, (mine) => ({ shared: [...without(mine.shared, team), team], later: without(mine.later, team) }));
/** Not now: not asked about again; it's shared with once they invite someone to it (its invite link, Add a member). */
export const putOff = (me: string, team: string) => change(me, (mine) => ({ ...mine, later: [...without(mine.later, team), team] }));
/** Left or deleted: joined again some day, it's asked about again. */
export const forgetTeam = (me: string, team: string) => change(me, (mine) => ({ shared: without(mine.shared, team), later: without(mine.later, team) }));

/** A session of the account's is on it already (shared before this, or from another computer): it's a team they share with. */
async function sharedTo(client: Cloud, me: string, team: string): Promise<boolean> {
  return ok(await client.from("tasks").select("id").eq("org_id", team).eq("creator_id", me).limit(1)).length > 0;
}

/** Someone else is in it: joined (an invite link), it's asked about; theirs alone, it's shared with once they invite someone. */
async function othersIn(client: Cloud, me: string, team: string): Promise<boolean> {
  return ok(await client.rpc("org_members_of", { org: team })).some((m) => m.user_id !== me);
}

/** Each team's switch, as the server has it; null from a server without it (no column to read then: undefined_column). */
async function switches(client: Cloud, teams: Team[]): Promise<Map<string, boolean> | null> {
  if (!teams.length) return new Map();
  const read = await client.from("orgs").select("id, sharing").in("id", teams.map((t) => t.id));
  if (read.error?.code === "42703") return null;
  return new Map(ok(read).map((row) => [row.id, row.sharing === true]));
}

/** The account's teams (my_orgs'), sorted: by their owners' switch; or, from a server without it, this computer's own yes. */
export async function sortTeams(client: Cloud, me: string, teams: Team[]): Promise<Sorted> {
  const on = await switches(client, teams);
  if (on) return { teams, shared: teams.filter((t) => on.get(t.id)).map((t) => t.id), ask: null, unshared: teams.filter((t) => !on.get(t.id)).map((t) => t.id) };
  const mine = (await choices().read())[me] ?? none();
  const sorted: Sorted = { teams, shared: [], ask: null };
  const found: string[] = [];
  for (const team of teams) {
    if (mine.shared.includes(team.id)) sorted.shared.push(team.id);
    else if (await sharedTo(client, me, team.id)) {
      sorted.shared.push(team.id);
      found.push(team.id);
    } else if (!sorted.ask && !mine.later.includes(team.id) && (await othersIn(client, me, team.id))) sorted.ask = team;
  }
  // Known from now on without asking the server again.
  if (found.length) await change(me, (now) => ({ ...now, shared: [...new Set([...now.shared, ...found])] }));
  return sorted;
}
