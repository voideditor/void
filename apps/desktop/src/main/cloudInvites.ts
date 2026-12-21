import { ok } from "./account";
import type { Session } from "./cloudSync";
import { APP_WEBSITE } from "./identity";
import type { Handlers } from "./ipc";

const JOIN = `${APP_WEBSITE}/join/`;

/**
 * A team's invite link (Settings › Team): made, reset and locked; and what sharing with it sends, asked first as anyone's
 * invited (ShareTeamDialog). `need`: the session signed in (cloud.ts).
 */
export const inviteHandlers = (need: () => Session) => ({
  sharedFiles: async (team) => {
    const s = need();
    if (!s.teams.some((t) => t.id === team)) throw new Error("You’re not in that team.");
    return (await import("./sharedFiles.js")).sharedFiles(s, team);
  },
  // Only for a team shared with: inviting someone asks first (ShareTeamDialog.tsx).
  inviteLink: async (team) => {
    const s = need();
    if (!s.shared?.includes(team)) throw new Error("Share with the team before inviting anyone.");
    return JOIN + ok(await s.client.rpc("invite_link", { org: team }));
  },
  resetInvite: async (team) => JOIN + ok(await need().client.rpc("reset_invite", { org: team })),
  // Unlocked till read otherwise, as before supabase/migrations' lock_invite_links (no column to read then).
  inviteLocked: async (team) => !!(await need().client.from("orgs").select("invite_locked").eq("id", team).maybeSingle()).data?.invite_locked,
  lockInvite: async (team, locked) => ok(await need().client.rpc("lock_invite", { org: team, locked })),
}) satisfies Partial<Handlers>;
