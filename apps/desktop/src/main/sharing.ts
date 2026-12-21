import path from "node:path";
import type { Team } from "../shared/types";
import { ok, type Cloud } from "./account";
import { store } from "./data";
import { jsonFile } from "./store";

// Which of the account's teams this computer shares with (docs/design.md, Sharing). Every account has its own team from
// sign-up (the server's org_for_user, "<first name>’s team"), shown as every team is (the user's call, Dec 20: "User should
// not have to create a team they should still start out with a team eg Mathews Team"); but what's made in a team (its
// sessions, memories and skills) stays on this computer till it's shared with: "when they want to share with others or
// accept invite it should make them click that modal thing that allows us to securely store their data (sessions, memories,
// skill files) across team, private and never trained on". So a team is shared with once that's said yes to here (as they
// invite someone to it, or as they've joined it: asked the first time the app sees it with someone else in it), or once a
// session of theirs is on it already (shared before this, or from another computer).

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

/** The account's teams (my_orgs'), sorted: those said yes to here first of all (no reads for them). */
export async function sortTeams(client: Cloud, me: string, teams: Team[]): Promise<Sorted> {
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
