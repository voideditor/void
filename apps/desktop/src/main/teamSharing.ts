import { ok } from "./account";
import { stopAnalytics } from "./analytics";
import type { Session } from "./cloudSync";
import type { Handlers } from "./ipc";
import type { Sorted } from "./sharing";

// A team's switch (sharing.ts, docs/design.md, Sharing): its owners turn it on or off for everyone in it (the user's call,
// Dec 21: "Who decides ... yes this sounds good"). Off, it's local only: this computer's sessions on it are taken down
// (cloudSync.ts takeDown), its members' sessions aren't shown (cloud.ts remoteTasks), and Analytics goes off.

/** Its owners' switch (supabase/migrations' team_sharing) turned on or off: whether it's on now. */
export const setTeamSharing = async ({ client }: Session, team: string, on: boolean): Promise<boolean> =>
  ok(await client.rpc("set_team_sharing", { org: team, sharing: on }));

/**
 * Analytics goes off as a team stops sharing (the user's call, Dec 21: "turning 1 setting makes it fully private for a
 * company"), once: each person can turn theirs on again in Settings, and turning a team's sharing on turns nobody's on. Read
 * against what was last read from a server with the switch (this run's, or cloud.json's from the last), so nothing's taken
 * for a team that stopped as the app first reads a server with it.
 */
export function noteSharing(before: { shared?: string[] | undefined; unshared?: string[] | undefined } | null, after: Sorted): void {
  if (!before?.unshared || !after.unshared) return;
  const was = new Set(before.shared);
  if (after.unshared.some((id) => was.has(id))) void stopAnalytics().catch((err: unknown) => console.error("couldn't turn analytics off:", err));
}

/** Settings › Team's switch, turned off by one of its owners (turned on, it's the Share dialog's shareTeam). */
export const sharingHandlers = (need: () => Session, resort: (s: Session) => Promise<void>) => ({
  stopSharingTeam: async (team) => {
    const s = need();
    if (!s.teams.some((t) => t.id === team && t.role === "owner")) throw new Error("Only the team’s owners can turn team sharing off.");
    await setTeamSharing(s, team, false);
    await resort(s);
  },
}) satisfies Partial<Handlers>;
