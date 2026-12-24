import type { FileUIPart, UIMessage } from "ai";
import type { OwnSettings } from "./chatSettings";
import type { WorkState } from "./kanban";
import type { LabelsState } from "./labels";
import type { Review, ReviewRun } from "./reviewRuns";
import type { CloudState, MessagePermission, RemoteTask, TeammateRequest, TeammateSource } from "./teams";
import type { WorkItem } from "./work";
import type { EnvRequest, KeyScope } from "./keys";
export { canShareKey, type EnvRequest, type KeyScope, type TeamKeyInfo } from "./keys";
import type { MergeProposal, QuestionRequest, SessionProposal } from "./questions";
export { answersTaken, isActionQuestion, type MergeProposal, type Question, type QuestionRequest, type SessionProposal } from "./questions";
import type { TurnEdits } from "./turnEdits";
import type { ChatMessages, ThreadInfo } from "./threadInfo";

/** The calls the page makes, the events it hears, the bridge between, and what a page holds and is sent (shared/api.ts). */
export type { Api, Bridge, Events, Holding, PageCall, StateDelta } from "./api";
/** A chat as the app lists it, and a chat's messages as a page holds them (shared/threadInfo.ts). */
export type { ChatMessages, ThreadInfo } from "./threadInfo";
/** A PR reviewer's review of a commit, and its verdict (shared/reviewRuns.ts). */
export type { Review, ReviewRun } from "./reviewRuns";
/** A chat's background agents and commands, and what one did (shared/work.ts). */
export type { WorkItem, WorkLog } from "./work";
/** The account's teams, their members, and the one picked (shared/teams.ts). */
export type { CloudState, MemoryScope, MessagePermission, OutgoingMessage, ProjectMemory, RemoteChat, RemoteTask, Team, TeamMember, TeammateMessages, TeammateRequest } from "./teams";

export interface Worktree {
  path: string;
  /** Branch name, or the folder name for a detached HEAD. */
  label: string;
  /** null for a detached HEAD (or a worktree git no longer knows). */
  branch: string | null;
  /** The repository's own checkout, which the app doesn't show: it shows only the worktrees. */
  isMain: boolean;
  /**
   * Made by the app off another of the project's worktrees (a tab's branch, an agent's: main's `layout.branches`): that one's
   * path, what its work's compared with. Never whose session a chat working in it is: each chat says that (shared/sessions.ts).
   */
  from?: string;
  /** Made by Void: in a folder it makes worktrees in. Only these can be archived; other apps' are theirs to put away. */
  own?: boolean;
  /**
   * The branches it was on before this one, oldest first: a task written to again after its pull request merged goes on
   * on a branch of its own off the default branch (main/taskLife.ts), its earlier pull requests those branches'.
   */
  past?: string[];
}

/** A worktree's merge state and pull requests (shared/pullRequests.ts). */
export type { DiffSide, MergeState, PendingComment, PullRequestComment, PullRequestDetails, PullRequestState, PullRequestSummary, ReviewComment, WorktreeStatus } from "./pullRequests";

/**
 * A file sent with a message, or to be (the AI SDK's), and where it came from, under its name on its card (docs/design.md,
 * Attachments): a file dropped, its folder (the home folder as ~); another agent's chat, "Claude Code chat".
 * None for a file that wasn't on disk (dragged from a page, say), or one sent before this was kept: its card says Local file.
 */
export type Attachment = FileUIPart & { from?: string };

/** Directories and large files contribute a location or a signed link, without sending contents over IPC. */
export type PickedAttachment = { kind: "unreadable" }
  | { kind: "folder"; path: string }
  | { kind: "link"; path: string; url: string }
  | { kind: "file"; path: string; bytes: Uint8Array; mediaType: string };

/**
 * A project's skill as written (docs/design.md, Skills): how to do something in it (review its UI, say). Its name (made a
 * skill's: lowercase letters, digits, hyphens), when to use it, and what it says.
 */
export interface SkillDraft {
  name: string;
  description: string;
  content: string;
}

/** One of a team project's skills, as its server keeps them, every member's to read and change: who changed it last, when. */
export interface ProjectSkill extends SkillDraft {
  id: string;
  version: number;
  updatedBy: string;
  updatedAt: number;
}

/** A file a reply mentions. */
export interface FoundFile {
  /** Absolute. */
  path: string;
  /** In the worktree; absolute for a file outside it. */
  relative: string;
}

/** A file as its tab shows it: its text, unless it's binary or too big. */
export type FileContents = { kind: "text"; text: string } | { kind: "binary" } | { kind: "too-big"; size: number };

/** A file in a worktree that sets up a CI pipeline. */
export interface CiConfig {
  /** Which CI it's for, e.g. "GitHub Actions". */
  provider: string;
  /** The pipeline's name as its file gives it, else the file's name. */
  name: string;
  /** Relative to the worktree. */
  path: string;
  /** Where its runs are, when the repository's remote tells. */
  url?: string;
}

/** A name for a group of chats, with a folder or none: a project's chats work in its folder's worktrees, or in no folder. */
/** No project's ID: a project as any other (main/projects.ts ensureNoProject), the chats saved in none its. */
export const NO_PROJECT = "no-project";

export interface Project {
  id: string;
  name: string;
  /** Its folder: a repository's own checkout, or a plain folder. null: none, and its chats have no folder. */
  path: string | null;
  /** Its folder is a git repository, where each new chat gets a worktree; a plain folder's chats work in it. */
  git: boolean;
  /** Current base for comparisons. Null if no base is available. */
  defaultBranch: string | null;
  /** A local merge target saved by earlier versions. */
  mergeInto?: string;
  /** The linked project on the team shown. A local checkout can belong to several teams. */
  teamScope?: TeamProjectScope;
  /** Its checkout's label: branch or folder name; null with no folder or its folder gone. */
  branch: string | null;
  /** The actual Git branch, never a folder name. Null on detached HEAD or without a repository. */
  checkoutBranch: string | null;
  /**
   * Its repository on GitHub (github.com/owner/name, as its folder's origin says): only a project with one has its tasks
   * sent to its team (cloud.ts). null: none, so its tasks are never shared.
   */
  repo: string | null;
  /** New sessions need a checkout or folder first. Existing sessions and project settings remain available. */
  needsSetup: boolean;
  /** Its folder's other worktrees: the repository's own checkout isn't one of them. */
  worktrees: Worktree[];
  /** Worktrees archived out of the sidebar, their folders moved out of the way (into .archived, beside where they were) until restored. */
  archived: Worktree[];
  /**
   * On the team's list but not on this computer (main/teamProjects.ts): no folder, its repository the list's. Its board has
   * teammates' tasks on it, and Set up where its box would be.
   */
  remote?: true;
}

/** The account, team and cloud project shown at the time of an edit. */
export type TeamProjectScope = { projectId: string; teamId: string; userId: string };

/** A link in Settings for any of the signed-in account's teams, even one whose board isn't open. */
export type TeamProjectLink = Pick<Project, "id" | "name" | "repo" | "teamScope">;

/** The account and team shown when confirming a suggested folder. Both are null when signed out. */
export type ProjectDestination = { userId: string | null; teamId: string | null };

/**
 * A chat's message: the user's words, app output, or an assistant reply.
 */
export interface Message {
  id: string;
  role: "user" | "assistant";
  /** A fork's local context. Its parent owns the shared transcript and the original send. */
  inheritedFromFork?: true;
  /** The person who sent this message, captured at send time. Absent when signed out, automated or unknown. */
  sender?: { id: string; name: string };
  /** Sender within this task. The first message also tells the model its assignment context. */
  fromAgent?: { id: string; name: string; background?: true; assignment?: string };
  /**
   * Sent by another chat's agent (message_chat). Only local delivery keeps the source title, and marks an answer: sent to the
   * chat whose message it answers, which can't answer it in turn (shared/messages.ts answerable).
   */
  viaChat?: TeammateSource | { id: string; title: string; answer?: true };
  /** A message delivered by this inbox entry. Its text and sender stay together. */
  inboxId?: string;
  /** Its text, without a reply's tool calls or the files sent with it. */
  text: string;
  /** A task's first message: the name typed for the task with it, shown atop it and sent to the agent with it. */
  title?: string;
  /** In order, as the AI SDK has them: a reply's text and tool calls, or the files sent and the text. Just `text` when missing. */
  parts?: UIMessage["parts"];
  /** In another agent's chat: its summary of the chat before, which this record goes on from. Not shown. */
  summary?: boolean;
  /** A reply's (its last piece's): the tokens its last call took, input and output, how big the chat was as the model saw it. */
  usage?: number;
  /** A reply's (its last piece's): it ended as the agent ended it, not stopped, failed or out of steps. */
  finished?: true;
  /** A reply's (its last piece's): it ran out of steps before its agent ended it, and Resume goes on with it (docs/design.md, Working). */
  ranOut?: true;
  /** The user's: its worktree's files as its reply started, a checkpoint's commit (main/checkpoints.ts), where that turn's edits count from. */
  checkpoint?: string;
  /** The user's, made by editing one (main/edits.ts): the chat it replaced, that message on, which Undo edit brings back. */
  edit?: { previous: Message[] };
  /** A reply's (its last piece's): the files its turn changed in its chat's worktree, shown under it (main/turnEdits.ts). */
  edits?: TurnEdits;
  /** The user's, sent while its chat's reply went: a steer, taken in, or sent as the reply ended (Steer). */
  steered?: true;
  /** Sent by the app (what a review round found, a recurring task's words again), not typed by the user. */
  app?: true;
  createdAt: number;
}

/**
 * Input waiting for the current reply (docs/design.md, Steering a reply). Agents take messages in order when they can
 * accept them. Any left at the end go together into a follow-up. Only messages from people get an immediate preview.
 */
export interface Steer {
  id: string;
  /** Capture the sender when queued, even if another account is active when the agent takes it in. */
  sender?: NonNullable<Message["sender"]>;
  viaChat?: NonNullable<Message["viaChat"]>;
  fromAgent?: NonNullable<Message["fromAgent"]>;
  inboxId?: string;
  text: string;
  files?: FileUIPart[];
  /** The app's words (Message.app), steered in as the user's are: its message is the app's too. */
  app?: true;
  /**
   * Which of the user's queues it waits in (the user's call, Dec 23): "now", sent 10 s after the newest of them came (never shown),
   * the reply going interrupted for them; "later" (⌘↩), once the reply's turn has ended. None: another's (a teammate's, an
   * agent's, the app's), taken in at the reply's next step.
   */
  queue?: "now" | "later";
  /**
   * Being sent (main/queues.ts flushNow): its queue's wait over, its send pressed, or written as the agent waited on the user's
   * answer. Shown sent, the reply stopping for it, nothing to take back.
   */
  sending?: true;
  createdAt: number;
}

/** A newer version of the app, found among its GitHub releases. */
export interface AppUpdate {
  version: string;
  /** Ready: downloaded and, on a Mac, unpacked with its signature checked. It goes in as the app quits, or at once from Update. */
  downloaded: boolean;
  /** Till then: how much of it has downloaded, 0–99. */
  progress?: number;
  /** Downloaded, being unpacked and checked (a Mac). */
  preparing?: true;
}

/** A registry plugin the user can add from the chat. Only its outcome, never the values they give it, answers the call. */
export type PluginRequest = { kind: "plugin"; server: RegistryServer; reason: string };

/** A use of a file outside the chat's worktree, which the user allows each time: what's done ("Read"), and its full path. */
export type OutsideUse = { verb: string; path: string };

/**
 * A tool call waiting for the user to approve it, answer questions, add a plugin, provide a secret for project commands, or
 * start a new session or move another under its own.
 */
export type UserRequest = { id: string; threadId: string; reviewer?: string } &
  ({ kind: "approval"; tool: string; summary: string; always?: boolean; action?: string; input?: string; outside?: OutsideUse } | MessagePermission | QuestionRequest | EnvRequest | PluginRequest | SessionProposal | MergeProposal);

/** A tool call waiting for the user to allow it. `id` is the tool call's. */
export type Approval = Extract<UserRequest, { kind: "approval" }>;

/**
 * What the user said to a request: whether they allow it (or, a plugin's tool, "always": from then on, without asking), their
 * answer to each question (by question), their reply in their own words (a string), or the secret. null: skipped.
 * false, to a question: they wrote in the chat instead (main/requests.ts questionsAtSend).
 */
export type RequestAnswer = boolean | string | Record<string, string> | { value: string; scope?: KeyScope } | null;

/** The browser panel's page, for its toolbar. */
export interface BrowserState {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

/** A commit on a worktree's branch, as its Changes tab lists it. */
export interface CommitSummary {
  hash: string;
  /** e.g. "ef6704b". */
  short: string;
  /** Its message's first line. */
  subject: string;
  /** When it was made, in ms. */
  at: number;
}

/** What a worktree's Changes tab shows: all its branch's changes since it left its base, those not committed yet, or a commit's (by its hash). */
export type ChangesScope = "all" | "uncommitted" | (string & {});

/** Light, dark, or following the system. */
export type Theme = "system" | "light" | "dark";

/** What the browser's address bar searches with. */
export type SearchEngine = "google" | "duckduckgo" | "bing";

/**
 * A pane opened, as usage data names it: a side tab chosen from the New tab, or (once) the reviewers' tab ("tests") or the
 * board ("board"), kept so their old data reads.
 */
export type Pane = "changes" | "files" | "terminal" | "browser" | "pull_request" | "ci" | "tests" | "side_chat" | "running" | "board";

/** A folder Void makes things in: the one chosen in Settings, or its default one. */
export interface FolderSetting {
  path: string;
  /** Chosen in Settings, not the default one. */
  custom: boolean;
}

/** The folder new worktrees go in, each in <path>/<repository's folder name>/<branch> (the default: ~/.void/worktrees). */
export type WorktreesFolder = FolderSetting;

/** The GitHub account new projects' repositories are made with: the GitHub CLI's, on github.com. */
export interface GitHubAccount {
  /** The GitHub CLI (gh) is installed. */
  gh: boolean;
  signedIn: boolean;
  /** Its login, when it's signed in and the CLI knows it. */
  login: string | null;
}

/** Getting started (welcome/Welcome.tsx), before the app opens: what's left of it. */
export interface SetupState {
  /** The Void account signed in: its email (null if it has none); null, signed out. */
  email: string | null;
  /** Step 3, AI connections, is done on this computer (where the app has it: plugins/ConnectStep.tsx). */
  connectionsDone: boolean;
  /** It shows, rather than the app: signed out, or not gone through on this computer yet. */
  needed: boolean;
  /** The email given on the Welcome screen before there were accounts, to start the sign-in's field with. */
  suggestedEmail: string | null;
}

/** A code emailed to confirm: a new account's email, or to choose a new password. */
export type CodeKind = "signup" | "recovery";

/** An editor installed, which files and folders can open in (Open in). */
export type Editor = { id: string; name: string };

/** What a keyboard shortcut asks the app to do. */
export type AppCommand = "next-chat" | "previous-chat" | "toggle-terminal" | "toggle-side" | "close-pane" | "close-tab" | "new-task" | "new-agent" | "find" | "find-next" | "find-previous" | "search-chats";

/** A chat's own fields, without its messages and steers: what a chat listed (ThreadInfo) and a chat read whole (Thread) share. */
export interface ThreadHead {
  id: string;
  /** One whose Main agent was replaced, in a version that kept the chat's id (none does now). A queued prompt belongs to just one conversation. */
  conversationId?: string;
  /** null: not in a project. */
  projectId: string | null;
  /** null: no folder, outside a project or in one without a folder. Such a chat can't read files or run commands. */
  worktreePath: string | null;
  /** Kept so the thread still shows under a sensible name if its worktree is deleted; empty without a folder. */
  worktreeLabel: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** Set while closed: not a tab, but in its worktree's chat history and in settings. */
  archivedAt?: number;
  /**
   * The model its replies come from, its own (shared/chatSettings.ts): set as it's made, from its kind's latest; unset, or
   * its key gone, its kind's latest's.
   */
  model?: string;
  /** How hard its model thinks, its own; unset, the model's default. */
  effort?: Effort;
  /** Its model's fast mode, on. */
  fast?: true;
  /**
   * Commands and file changes run without asking first (Full access), its own: set as it's made. Unset, a chat from before
   * each had its own, going by the app's settings as they were then (AiSettings.before), till one of its own is picked.
   */
  autoApprove?: boolean;
  /** Saved by an older version before the task was started. No worktree or reply until the user starts it. */
  unassigned?: true;
  /** In the Kanban's Todo, not its Backlog: one not started, or one started and moved back (`shelved`), by its Status. */
  todo?: true;
  /**
   * Started, and put in the Backlog (or Todo, `todo`) by its Status: its worktree, chats and work kept as they are, at work
   * all the same; written to, it stays there: only its Status moves it (the user's call, Dec 18).
   */
  shelved?: true;
  /** When it was marked done (the Kanban's Done): only ever yours to mark (its Status); written to, it stays done. */
  doneAt?: number;
  /** When it was marked canceled (the Kanban's Canceled, Linear's: closed, not done): only ever yours to mark (its Status). */
  canceledAt?: number;
  /**
   * When its agent last finished a reply for you (not one it owed the agent that asked it: main/taskLife.ts finished): newer
   * than `seenAt`, it's new to you, its tab's dot blue, so its session's row's (renderer/sessionState.ts).
   */
  finishedAt?: number;
  /** When it was last shown, on this computer (its tab picked, or it alone): what it finishes after that is new to you. */
  seenAt?: number;
  /** How far it was read as it was last left (the chat put away, or the window): shown again, what's come since has a New line over it. */
  seenUpTo?: SeenUpTo;
  /** Used for board order when an older task was started after it was created. */
  startedAt?: number;
  /** How soon it's wanted; unset, no priority. */
  priority?: Priority;
  /** Its label (Label's id): its color's dot on its rows; unset, or a label since deleted, none. */
  labelId?: string;
  /** A recurring task (its id): asked its words again every hour, day or week; on the board, in Recurring. */
  recurringId?: string;
  /**
   * Where it is on its board, as it was dragged there: a fractional index (fractional-indexing's), compared as text; unset,
   * not dragged yet (it shows over those that have been, newest first). A shared task's is its team's, in the cloud too.
   */
  rank?: string;
  /** Shared with the team (the eye open) or kept on this Mac (crossed); unset, from before tasks could be shared: kept here. */
  visibility?: Visibility;
  /** Who made it, as its Kanban row names them: their Void account, and the name shown for it. Never changes. */
  creator?: { id: string; name: string };
  /** The window's own, shown while it's made (renderer/making.ts): never saved. */
  making?: true;
  /** The computer it's on: the app's install id there (`devices.install_id`). */
  deviceId?: string;
  /** The team it was made in (an agent's, its task's): shown only while that team is, and shared with it (cloud.ts). */
  teamId?: string;
  /** Human sends awaiting the team's usage check. Only IDs leave a private chat. Cleared after acknowledgment. */
  pendingTeamSends?: { id: string; at: number; reserved?: true }[];
  /**
   * A tab's session: its own chat's ID (shared/sessions.ts), wherever each works (the user's call, Dec 22: where they work
   * "should be completely independent and unrelated"). None: a session's own chat, a side chat or a background agent (in the
   * session of the chat it's beside or helping).
   */
  taskId?: string;
  /**
   * The chat that started it (docs/design.md, Agents): the Main agent, for an agent it started (start_agent) or one + made;
   * any chat, for a background agent (start_background_agent). Sending messages doesn't transfer ownership.
   */
  parentId?: string;
  /** A delegated turn still owes its result to the parent (kept so a restart can say it was cut off). */
  owed?: true;
  /**
   * Its tab's place among its session's (byTabOrder), the session's own always first: where the user dragged it (its place in
   * the bar, from 0), or when it joined from elsewhere (main/sessions.ts: after those there then); none, by when it was made.
   */
  tabOrder?: number;
  /** Its last turn was stopped, and none has started since: when, and by whom (you, its parent, or the app quitting). */
  stopped?: { at: number; by: StopBy };
  /** A background agent's: it only reads and searches (start_background_agent's read_only). */
  readOnly?: true;
  /** A background agent's: the call that started it, whose line in its parent's reply opens its page. */
  startCall?: string;
  /** A background agent its parent's turn waited on (wait): a call in its parent's reply, no card on its Background tab's list. */
  waited?: true;
  /** Its conversation in the coding agent its replies last came from (Claude Code, Codex, an ACP agent), which the next goes on with. */
  agentSession?: { agent: string; id: string };
  /**
   * Its last reset (main/edits.ts resetChat): the messages it took out, from the one reset to on (`previous`), how many were left
   * (`at`), and what went with them; Undo reset brings them back while nothing's been added since.
   */
  reset?: { previous: Message[]; at: number; agentSession?: Thread["agentSession"]; stopped?: Thread["stopped"] };
  /** What it is in its task (unset: a session's own chat, its main agent; or, linked to one, a tab a board's box made beside it). */
  role?: Role;
  /** A side chat's (role "side"): the chat it was made beside, whose column it's a tab of and whose worktree it works in. */
  sideOf?: string;
  /** A PR review chat's verdict, as finish_review gives it, till its run has it (main/prReviews.ts). */
  review?: Review;
  /** A PR reviewer's review chat (main/prReviews.ts): its run (ReviewRun's id). Never in the state's threads: its run's page shows it (the Background tab's, a bot's Runs'). */
  reviewRun?: string;
  /** Visible Main agent chat for this review's permission requests. */
  reviewFor?: string;
}

/** A chat whole, as its file has it: its own fields, its messages, and its steers (what the user sent while its reply went). */
export interface Thread extends ThreadHead { messages: Message[]; steers?: Steer[] }

/** A place in a chat as it's shown (MessageList's messages): its message, and how many of that message's parts are before it. */
export type SeenUpTo = { message: string; parts: number };

/** How soon a task's wanted, most first, as Linear has it; a task without one has none. */
export type Priority = "urgent" | "high" | "medium" | "low";
export const PRIORITIES: readonly Priority[] = ["urgent", "high", "medium", "low"];

/** How often a recurring task is asked again: every so many minutes, hours, days, weeks or months (its Schedule says when in them). */
export type Every = "minute" | "hour" | "day" | "week" | "month";

/**
 * When a recurring task's asked again, as a calendar's repeat is (RFC 5545's RRULE: FREQ, INTERVAL, BYMINUTE, BYHOUR, BYDAY,
 * BYMONTHDAY): every `interval` (missing, 1) `every`s, counted from `from` (when it was set; missing, now); an hour's at
 * `minute` past it; a day's, a week's and a month's at `hour`:`minute` too (0 to 23, this computer's clock); a week's on
 * `days` (0 Sunday to 6 Saturday, one at least); a month's on its `date` (1 to 31; a shorter month, its last day; missing,
 * the day it was set). Every field is kept whatever `every` is, so going from hourly to daily keeps its minute, daily to
 * weekly its time, and back again keeps them too.
 */
export interface Schedule {
  every: Every;
  interval?: number;
  minute: number;
  hour: number;
  days: number[];
  date?: number;
  from?: number;
}

/** A task made again and again in its project, on its schedule: each time, its task asked its words again (made, if it's gone). */
export interface Recurring extends Schedule {
  id: string;
  projectId: string;
  title: string;
  text: string;
  priority?: Priority;
  /** Where its task starts on its board, made (the box's Status); In progress (Repeats) if not given. */
  status?: WorkState;
  visibility: Visibility;
  /** When it's next asked (ms since the epoch). */
  nextAt: number;
}

/**
 * A chat's part in its task (Thread.role): an agent (a tab: a plain chat linked to its session, `taskId`, on a branch of its
 * own as a rule); a side chat (a plain chat in
 * the column beside another, `sideOf`, in its worktree: no agent, no tab or row of its own); a background agent (a chat with
 * no tab, its parent's helper: its card in its parent's Background tab, never among the state's chats; closed on its own, in
 * Settings' Archived sidebar items, ClosedBackgroundAgent); a reviewer, a task's reviewer agent from while tasks had those (its
 * project's PR reviewers are its reviewers now), kept as it was but never shown (isHiddenChat).
 */
export type Role = "agent" | "reviewer" | "side" | "background";

/**
 * A background agent closed on its own (its parent's kill_agent), its parent open: Settings' Archived sidebar items lists it with the
 * chats closed, to restore (its card back in its parent's Background tab) or delete. One closed with its parent (its task
 * archived) isn't listed: it comes back with its parent.
 */
export type ClosedBackgroundAgent = Pick<Thread, "id" | "title" | "projectId" | "worktreeLabel"> & { archivedAt: number };

/** Who stopped an agent's turn: you (its Stop, its card's), its parent (interrupt_agent, kill_agent), or the app quitting. */
export type StopBy = "you" | "parent" | "quit";

/** Kept out of the state's chats: a PR review's (its task's Past Reviews shows it), or a reviewer agent's from before (Role). */
export const isHiddenChat = (thread: Pick<Thread, "reviewRun" | "role">): boolean => !!thread.reviewRun || thread.role === "reviewer";

/** Kept aside from its task's chats: a side chat (a tab of another's column), or a background agent's (its parent's helper). */
export const isAside = (thread: Pick<Thread, "role">): boolean => thread.role === "side" || thread.role === "background";

/** Local sessions made before signing in have no creator. Others belong to the account that created them. */
export const ownsSession = (thread: Pick<Thread, "creator">, userId: string | undefined): boolean => !thread.creator || thread.creator.id === userId;

/** A side chat (docs/design.md, A side chat): a tab of its chat's column, not of its task's. */
export const isSideChat = (thread: Pick<Thread, "role">): boolean => thread.role === "side";

/**
 * A project's PR reviewer (docs/design.md, PR reviewers): it reviews each commit in its project's tasks, a pull request or
 * not, here, in a worktree of its own (local); or every pull request in the team's cloud (pr: its bot), which is off for now
 * (none's made, those made before are listed).
 */
export interface RepoReviewer {
  id: string;
  projectId: string;
  name: string;
  instructions: string;
  runs: { kind: "local" } | { kind: "pr"; bot: string };
  /**
   * One saved from a task's reviewer agent (its Save to project, while tasks had those), when that reviewed: kept as it was,
   * but never run (main/repoReviewers.ts localOf) nor shown (state.ts). None: a PR reviewer, reviewing every commit.
   */
  when?: "done" | "pr";
  /** Its priority, as a task's (its row's ⋯, on the board); none, none. */
  priority?: Priority;
  /** The model its reviews reply with (picked on its page, or the box's it was made in); none (made before bots had their own), your default chat model. */
  model?: string;
  /** That model's effort and fast mode for its reviews; none, the model's own. */
  effort?: Effort;
  fast?: true;
  /** The Main agent is asked to run this bot before merging into this branch (unset: the project default). Not an automatic trigger. */
  mergeInto?: string;
}

/** A PR reviewer's color: its robot's, its badges', and its comments' tag ("[red-bot]: …"), one bot to a color in a project. */
export const BOT_COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
export type BotColor = (typeof BOT_COLORS)[number];

/** A project's PR reviewer (the team's, in the cloud): it reviews every pull request its members open in the project's repository. */
export interface PrBot {
  id: string;
  name: string;
  color: BotColor;
  systemPrompt: string;
  enabled: boolean;
}

/** How a new project's made: its folder and a private repository on the user's GitHub; or its folder only (local). */
export type NewProjectKind = "github" | "local";

/** Auto uses the default project location. Otherwise choose an existing checkout or a parent folder to clone into. */
export type ProjectSetup = "clone" | "folder" | "clone-to";

/** A task shared with the team, or kept on this Mac. */
export type Visibility = "shared" | "private";

export interface AppState extends LabelsState {
  /** Identity for local sessions, including when no team is connected. */
  accountId?: string;
  teammateRequests: TeammateRequest[];
  /** In sidebar order, as are each project's worktrees. */
  projects: Project[];
  /** Oldest first, without their messages (ThreadInfo). */
  threads: ThreadInfo[];
  /** The team shown's background agents closed on their own, never among `threads` (Settings' Archived sidebar items lists them). */
  closedBackgroundAgents: ClosedBackgroundAgent[];
  /**
   * The messages of the chats the page has open (shown, kept drawn, read ahead as they're reached), by chat: sent as it asks
   * for them and again as they change (main/ipc.ts, renderer/chatMessages.ts). None in the main process's own state.
   */
  messages?: Readonly<Record<string, ChatMessages>>;
  /**
   * Other agents' chats, by "agent:id", opened (true) or closed (false) as tabs. The rest are
   * tabs while they're among their worktree's few most recent.
   */
  agentTabs: Record<string, boolean>;
  /** Chats with a reply in progress. */
  replying: string[];
  /** Those of them whose reply's been stopped and hasn't ended yet: Stop's a spinner meanwhile. */
  stopping: string[];
  /** When each of those replies began (ms since the epoch), by chat. */
  replyingSince: Record<string, number>;
  /** Subagents working in the background (start_background_agent's run_in_background), by chat. */
  subagents: Record<string, number>;
  /** Each chat's background agents and background commands since the app started, oldest first (main/tasks.ts). */
  work: Record<string, WorkItem[]>;
  /** Tool calls waiting for the user, oldest first. */
  requests: UserRequest[];
  /** The account's teams, and the one picked. */
  cloud: CloudState;
  /** Tasks shared with the team picked from elsewhere, to show (read only) on their projects' Kanbans. */
  remoteTasks: RemoteTask[];
  /** The projects' recurring tasks. */
  recurring: Recurring[];
  /** The projects' PR reviewers that run here. */
  repoReviewers: RepoReviewer[];
  /** The projects' PR reviewers' reviews of their tasks' commits, oldest first. */
  reviewRuns: ReviewRun[];
}

/** A coding agent whose chats the app finds on disk: Claude Code, Codex, OpenCode, Cursor, or Copilot in VS Code. */
export type AgentKind = "claude" | "codex" | "opencode" | "cursor" | "copilot";

/** A chat another coding agent had in a worktree, found in its files; the app only reads it. */
export interface AgentThread {
  /** The agent's own id for it. */
  id: string;
  agent: AgentKind;
  /** The worktree it ran in, or the one its folder is in. */
  worktreePath: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

/** What can be reordered by dragging; each kind only within its parent. */
export type SortableKind = "project" | "worktree";

/** A repo the user has used with another coding agent, offered as a project: its main worktree (`path`), and its name. */
export interface Suggestion { path: string; label: string }

/** Its own settings as the task box shows them; not given, the latest new tasks start with. */
export interface CreateThreadInput extends OwnSettings {
  /** The page's ID for it, which shows it at once, as it's made (renderer/making.ts); else a new one. */
  id?: string;
  /** The page's ID for its message, as it shows it: saved by it, it can be edited from the first (UserBubble); else a new one. */
  messageId?: string;
  /** null: not in a project, and no folder. */
  projectId: string | null;
  /** In a project with a folder, `null` creates a new worktree for the thread; otherwise always `null`. */
  worktreePath: string | null;
  text: string;
  /** What a new worktree's branch is named after; not given, the message, till the model names the task (main/taskLife.ts nameBranch). */
  worktreeName?: string;
  /** For a new worktree only: start its own branch at this branch's tip (local, else origin), instead of the checkout's HEAD. */
  baseBranch?: string;
  /** Files sent with the message, as data URLs; with one, the text can be empty. */
  files?: FileUIPart[];
  /** Shared with the team, or kept on this Mac: the eye by the input box, as it was when it was sent. */
  visibility?: Visibility;
  /** Its name; else its message's first line. */
  title?: string;
  priority?: Priority;
  /** Where it starts on its board (the box's Status, opened out): In progress if not given. */
  status?: WorkState;
  /** The recurring task making it. */
  recurringId?: string;
}

/**
 * How the user signs in to a provider:
 * - key: an API key (and whatever its address needs, like an account ID)
 * - aws-profile: Amazon Bedrock, through a profile in ~/.aws (SSO or a named profile)
 * - aws-keys: Amazon Bedrock, with AWS access keys
 * - gcloud: Google Vertex AI, with Google Cloud credentials (gcloud auth, or the environment)
 * - azure-cli: Azure, with Microsoft Entra ID through the Azure CLI
 * - custom: any OpenAI-compatible API, at an address of the user's
 * - cli: a coding agent run as its own program, signed in to in it (Claude Code, Codex, an ACP agent)
 */
export type ConnectMethod = "key" | "aws-profile" | "aws-keys" | "gcloud" | "azure-cli" | "custom" | "cli";

/** Something to fill in to sign in. */
export interface ConnectField {
  name: string;
  label: string;
  /** Kept encrypted, and typed into a hidden field. */
  secret?: boolean;
  optional?: boolean;
  placeholder?: string;
  /** What it starts as: found in the environment or the provider's own config, say. */
  value?: string | undefined;
  /** To pick from (AWS profiles, say); anything else can be typed too. */
  options?: string[];
}

/** One way to sign in to a provider, with what it takes. */
export interface ConnectOption {
  method: ConnectMethod;
  label: string;
  fields: ConnectField[];
}

/** How a coding agent's own sign-in goes on, run by the app: in the browser (its page opened), or in a terminal Settings shows. */
export type SignInWay = "browser" | "terminal";

/** A provider that can be connected: models.dev's catalog (as OpenCode uses it), and any OpenAI-compatible API. */
export interface ProviderChoice {
  id: string;
  name: string;
  /** Listed first. */
  popular?: boolean;
  /** A coding agent run as its own program, on the user's own plan (Claude Code, Codex, an ACP agent): listed with those. */
  agent?: true;
  /** Recommended (Claude Code, Codex): its tag after its name in the list. */
  recommended?: true;
  methods: [ConnectOption, ...ConnectOption[]];
}

/** A provider replies can come from now, and `how` it's signed in: "API key ••••1234", "AWS profile work · us-west-2", "$OPENROUTER_API_KEY", "Running on this computer". */
export type ProviderStatus = { id: string; name: string; how: string };

/** How hard a model thinks before it answers: not at all ("none", for models that can skip it) up to its most ("max"). */
export type Effort = "none" | "low" | "medium" | "high" | "xhigh" | "max";

export interface ModelOption {
  /** Anthropic's and OpenAI's own models by their IDs, e.g. "claude-fable-5-1"; others' as "<provider>/<model ID>". */
  id: string;
  /** Its provider's ID. */
  provider: string;
  label: string;
  /** The efforts it takes, least first; none, for a model whose effort can't be set. */
  efforts: Effort[];
  /** The effort it uses unless another's picked: its provider's default for it; none where that isn't known (an agent's own). */
  defaultEffort?: Effort;
  /** It has a fast mode: its replies come faster, for more of the user's plan or money. Off unless turned on. */
  fast?: true;
}

/** The latest picked for a kind of chat (shared/chatSettings.ts), which a new one of its kind starts with. */
export interface ChatDefaults {
  /** The model, or null with no provider. */
  model: string | null;
  /** Commands and file changes run without asking first (Full access). */
  autoApprove: boolean;
  /** The effort picked for each model, by its ID; one not picked uses its default. */
  efforts: Partial<Record<string, Effort>>;
  /** The models whose fast mode is on, by their IDs. */
  fast: Partial<Record<string, boolean>>;
}

/**
 * What the page may know about the AI settings: never the keys themselves. Its own ChatDefaults: the latest picked for a
 * task's chats (its Main agent's, its agents'), the task box's and Settings' too, which a new one starts with.
 */
export interface AiSettings extends ChatDefaults {
  /** Where replies can come from: providers connected in Settings, found in the environment, or running on this computer. */
  providers: ProviderStatus[];
  /** Their models, in their order; the first is the default. */
  models: ModelOption[];
  /** The latest picked for a side chat, which a new side chat starts with: at first, a task's, but Low where its model has it. */
  side: ChatDefaults;
  /** The app's as they were before each chat had its own settings: what a chat from then goes by till one's picked for it. */
  before: ChatDefaults;
}

/** Something a plugin's server needs given before it's added: a key, or part of its address or command. */
export interface PluginInput {
  /** What the value's given as: "header:<name>", "env:<name>" or "var:<name>" (a part of an address, a header or a command). */
  id: string;
  /** As the server's maker wrote it, e.g. CONTEXT7_API_KEY. */
  name: string;
  description: string;
  secret: boolean;
  required: boolean;
}

/**
 * A plugin's icon's address, if it has one (see pluginIcon), a curated one's bundled logo ("logo:" and its slug); and its
 * icon for dark's, where its server gives one of its own (an icon of the registry's with the theme dark).
 */
export type PluginIcons = { icon: string | null; iconDark?: string };

/** An MCP server the registry lists that can be added: connected to on the web, or installed (a package run here, by `command`). */
export type RegistryServer = {
  /** Its name in the registry, e.g. "io.github.upstash/context7": what it's added by. */
  name: string;
  /** What it's called: its title, else its name's last part. */
  title: string;
  description: string;
  /** What it needs given before it's added. */
  inputs: PluginInput[];
  /** On a chat proposal, identifies the exact registry listing shown for Add. */
  listing?: string;
} & PluginIcons & ({ add: "remote" } | { add: "package"; command: string });

export interface RegistryPage {
  servers: RegistryServer[];
  /** Where the next page starts; null at the last. */
  next: string | null;
}

/** Whether a plugin's tool runs without asking ("allow"), or asks the user each time. */
export type ToolPermission = "allow" | "ask";

export interface PluginTool {
  name: string;
  /** Its title, else its name. */
  title: string;
  description: string;
  permission: ToolPermission;
}

/**
 * How an added plugin is: being reached; connected, with its tools; needing the user to sign in (or signing in); needing keys
 * its server turned it away without; or failed, and why.
 */
export type PluginStatus =
  | { state: "connecting" } | { state: "connected"; tools: PluginTool[] } | { state: "sign-in" } | { state: "signing-in" }
  | { state: "keys"; inputs: PluginInput[]; error?: string } | { state: "failed"; error: string };

/** A plugin: an MCP server whose tools the agent uses. */
export interface PluginInfo extends PluginIcons {
  id: string;
  /** Its server's name in the registry; or, brought over from another app, its key there (ImportableServer's). */
  name: string;
  title: string;
  description: string;
  /** Reached on the web, or run on this computer. */
  kind: "remote" | "package";
  /** Its address, or the command that runs it. */
  where: string;
  status: PluginStatus;
}

/** An MCP server set up in another app on this computer, which can be brought over as a plugin. */
export interface ImportableServer {
  /** The app's id and the server's name there, e.g. "claude-code:linear". */
  key: string;
  name: string;
  /** The app it's set up in, e.g. "Claude Code"; and the others it's set up in, the same. */
  app: string;
  alsoIn: string[];
  /** Its address, or the command that runs it. */
  where: string;
}
