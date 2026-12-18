/** A team (a team, to the database): everyone starts as the owner of their own, and an invite link joins someone else's. */
export type Team = { id: string; name: string; role: "owner" | "member" };

/** Sync paused on this team, even if another one is selected while the prompt is open. */
export type TeamLimit = { seats: number; team: Team };

/** The total monthly price in dollars. The roster includes the team's first, free member. */
export const monthlyTeamPrice = (seats: number) => `$${(Math.max(0, seats - 1) * 20).toLocaleString("en-US")}`;

/** Owner-visible plan details. The website counts current members and rechecks them before charging for another seat. */
export interface BillingTeam {
  id: string;
  name: string;
  seats: number;
  status: "free" | "checkout" | "active" | "attention" | "manual";
  trialEndsAt?: string | null | undefined;
  freeMessagesLeft?: number | null | undefined;
  requests: { userId: string; name: string }[];
}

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

/** A project as the user opened it. A team or account switch must never redirect a pending write. */
export interface MemoryScope {
  projectId: string;
  teamId: string;
  userId: string;
}

/** Shared project knowledge. The database assigns the author, timestamps and revision. */
export interface ProjectMemory {
  id: string;
  name: string;
  content: string;
  author: string;
  createdBy: string;
  mine: boolean;
  version: number;
  createdAt: number;
  updatedAt: number;
  origin: "manual" | "automatic";
  sourceTaskId: string | null;
}
