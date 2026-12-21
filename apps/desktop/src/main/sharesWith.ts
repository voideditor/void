/**
 * Whether a session's computer shares with the team (sharing.ts): its sessions, memories and skills go up to it. A module of
 * its own, with nothing it needs, so the checks can stand in for the session alone.
 */
export const sharesWith = (session: { shared?: string[] | undefined } | null | undefined, team: string | null | undefined): boolean =>
  !!team && !!session?.shared?.includes(team);
