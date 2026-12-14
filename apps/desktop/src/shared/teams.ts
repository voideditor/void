/** A team (a team, to the database): everyone starts as the owner of their own, and an invite link joins someone else's. */
export type Team = { id: string; name: string; role: "owner" | "member" };

/** Someone in a team, as Settings › Team lists them. */
export interface TeamMember {
  userId: string;
  name: string;
  githubLogin: string | null;
  role: "owner" | "member";
}

/** The account's teams and the one picked: whose shared tasks the Kanban shows, and where tasks shared from now on go. */
export interface CloudState {
  /** Signed in to an account that can share (not the checks' stand-in), its teams read. */
  available: boolean;
  me: { id: string; name: string } | null;
  teams: Team[];
  currentTeam: string | null;
}
