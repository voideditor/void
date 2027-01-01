import type { TaskStatus } from "./kanban";
import type { Message } from "./types";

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
  /** The last known board is on screen while the live session connects. */
  cached?: boolean;
  /** Signed in to an account that can share (not the checks' stand-in), its teams read. */
  available: boolean;
  me: { id: string; name: string } | null;
  teams: Team[];
  currentTeam: string | null;
  /**
   * The teams this computer shares with (main/sharing.ts, docs/design.md, Sharing): what's made in any other (its sessions,
   * memories and skills) stays on this computer till it's shared with, as someone's invited to it or it's been joined.
   */
  shared?: string[];
  /** A team joined elsewhere (someone else in it) not shared with yet, to ask about now (not put off with Not now). */
  ask?: Team | null;
  /**
   * The teams whose owners keep them local (their switch in Settings › Team off: main/sharing.ts), from a server with that
   * switch; without it (none known), each computer says yes for itself, and there's no switch to show.
   */
  unshared?: string[];
}

/**
 * A project as the user opened it: its team's (on the team's list, signed in), or this Mac's alone (`teamId` and `userId`
 * null: memories and skills kept here). A team or account switch must never redirect a pending write.
 */
export type MemoryScope = { projectId: string; teamId: string; userId: string } | { projectId: string; teamId: null; userId: null };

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

export type MessageDirection = "outgoing" | "incoming";
export type TeammateMessages = "ask" | "immediate";

/**
 * The destination and literal text verified by Void for a single outgoing send: to a teammate's chat (`by`, its owner), or
 * one of the user's own on this device that a chat can't message unasked (main/agent/messageChat.ts senderFor). `replaces`: the
 * words of the one still waiting there that it goes instead of, which is revoked.
 */
export type MessagePermission = { kind: "message"; chatId: string; title: string; by?: string; text: string; replaces?: string };

/** Older or private sources are anonymous. A shared ID needs a fresh access check before showing its title. */
export type TeammateSource = true | { sharedId: string };

/** The owner sees these before they enter the chat or reach any model. */
export interface TeammateRequest {
  id: string;
  chatId: string;
  chatTitle: string;
  teamId: string;
  senderName: string;
  text: string;
  viaChat?: TeammateSource;
  /** Changed as it waited: when, and the request it was at first, whose place it has (placeOf). */
  edited?: { at: number; original: string };
}

/** One request through its edits, each a request of its own: the one it was at first. */
export const placeOf = (request: Pick<TeammateRequest | OutgoingMessage, "id" | "edited">): string => request.edited?.original ?? request.id;

export type OutgoingMessage = {
  id: string;
  text: string;
  senderName?: string;
  viaChat?: TeammateSource;
  /** As TeammateRequest's. */
  edited?: { at: number; original: string };
  status: "pending" | "accepted" | "declined" | "delivered";
};

/** The sender's copy of a decision, by the inbox row send_chat_message returned, or, its answer lost, by the request's own ID. */
export type MessageReceipt = { id: string; request_id: string; chat_id: string; status: OutgoingMessage["status"] | "revoked" };

/** A task shared with the team picked by someone else (or by this account on another computer). */
export interface RemoteTask {
  id: string;
  teamId: string;
  canMessage?: boolean;
  /** The project here with its repository, whose Kanban shows it; null with none. */
  projectId: string | null;
  repo: string;
  title: string;
  status: TaskStatus;
  creatorId: string;
  creatorName: string;
  /** The current account, working on another computer. */
  own?: boolean;
  prNumber: number | null;
  prUrl: string | null;
  /** When it was made (its place on the board, not dragged yet), and when it last changed (what its row says). */
  createdAt: number;
  updatedAt: number;
  /** Where it is on its board, as the team dragged it (Thread's rank); null, not dragged yet. */
  rank: string | null;
}

/** One of a shared task's chats, as the team's cloud has it now. */
export interface RemoteChat {
  id: string;
  /** The host has shared an unfinished reply in this particular chat. */
  streaming: boolean;
  outbox?: OutgoingMessage[];
  kind: "manager" | "agent";
  ordinal: number;
  title: string;
  messages: Message[];
}
