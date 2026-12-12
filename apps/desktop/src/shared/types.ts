import type { FileUIPart, UIMessage, UIMessageChunk } from "ai";
import type { TaskStatus } from "./kanban";

export interface Worktree {
  path: string;
  /** Branch name, or the folder name for a detached HEAD. */
  label: string;
  /** null for a detached HEAD (or a worktree git no longer knows). */
  branch: string | null;
  /** The repository's own checkout, which the app doesn't show: it shows only the worktrees. */
  isMain: boolean;
  /** A branch a task started: the task's worktree path. A task (any other worktree) has none. */
  task?: string;
  /** Made by Void: in a folder it makes worktrees in. Only these can be archived; other apps' are theirs to put away. */
  own?: boolean;
}

/**
 * - unmerged: the branch has commits no other branch has
 * - pr-open: a pull request for the branch is open
 * - merged: its commits are in another branch, or its pull request was merged
 * - none: the default branch, a detached HEAD, or a branch with no commits of its own
 */
export type MergeState = "none" | "unmerged" | "pr-open" | "merged";

export interface WorktreeStatus {
  /** Uncommitted lines (staged, unstaged and untracked) added and removed. */
  added: number;
  removed: number;
  merge: MergeState;
  pr?: { number: number; url: string };
  /** Pull requests from its branch since the worktree was made, newest first. */
  prs: PullRequestSummary[];
  /** When it last saw work, in ms: its latest commit, or when it was made if that's later. */
  activeAt: number;
}

export type PullRequestState = "OPEN" | "CLOSED" | "MERGED";

/** A pull request on GitHub, as listed. */
export interface PullRequestSummary {
  number: number;
  title: string;
  url: string;
  state: PullRequestState;
  isDraft: boolean;
  /** Its author's login. */
  author: string;
  headRefName: string;
  createdAt: number;
}

/** A pull request as its page on GitHub shows it. */
export interface PullRequestDetails extends PullRequestSummary {
  body: string;
  baseRefName: string;
  additions: number;
  deletions: number;
  /** Its comments and reviews, oldest first. */
  conversation: PullRequestComment[];
  /** Comments on lines of its changes, oldest first. */
  reviewComments: ReviewComment[];
  /** Its changes, as a unified diff; empty when `diffError` says why there's none. */
  diff: string;
  diffError?: string;
}

export interface PullRequestComment {
  id: string;
  author: string;
  body: string;
  createdAt: number;
  /** For a review: what it said of the changes. */
  review?: "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "DISMISSED";
}

/** Which version of a line a comment is on: the old one (a removed line) or the new one. */
export type DiffSide = "LEFT" | "RIGHT";

export interface ReviewComment {
  id: number;
  path: string;
  /** The line it's on; null once the code under it has changed (outdated). */
  line: number | null;
  side: DiffSide;
  author: string;
  body: string;
  createdAt: number;
  /** The comment its thread starts with, for a reply. */
  inReplyTo?: number;
}

/** A comment on a line of a pull request, kept on this computer until the review is submitted. */
export interface PendingComment {
  id: string;
  path: string;
  line: number;
  side: DiffSide;
  body: string;
}

/** One of the app's skills: what it has an agent do for one of its buttons. */
export type SkillId = "create-pr" | "merge-pr" | "merge-worktrees";

/** A skill as the app uses it: as built in, or as the user changed it in Settings. */
export interface Skill {
  id: SkillId;
  name: string;
  /** When the app uses it. */
  description: string;
  /** Markdown, sent with the message that asks for it. */
  content: string;
  /** The user's, not the built-in one. */
  custom: boolean;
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
export interface Project {
  id: string;
  name: string;
  /** Its folder: a repository's own checkout, or a plain folder. null: none, and its chats have no folder. */
  path: string | null;
  /** Its folder is a git repository, where each new chat gets a worktree; a plain folder's chats work in it. */
  git: boolean;
  /** The branch its pull requests go into; null without a folder, or when there's none to tell. */
  defaultBranch: string | null;
  /**
   * Its repository on GitHub (github.com/owner/name, as its folder's origin says): only a project with one has its tasks
   * sent to its team (cloud.ts). null: none, so its tasks are never shared.
   */
  repo: string | null;
  /** Its folder's other worktrees: the repository's own checkout isn't one of them. */
  worktrees: Worktree[];
  /** Worktrees archived out of the sidebar, their folders moved out of the way (into .archived, beside where they were) until restored. */
  archived: Worktree[];
}

/**
 * A chat's message. A user's is their call to the agent (a `UserCall`, see shared/spec.ts), the
 * other way round from a tool call, the agent's to the app; an assistant's is the reply to it.
 */
export interface Message {
  id: string;
  role: "user" | "assistant";
  /** Its text, without a reply's tool calls or the files sent with it. */
  text: string;
  /** In order, as the AI SDK has them: a reply's text and tool calls, or the files sent and the text. Just `text` when missing. */
  parts?: UIMessage["parts"];
  /** In another agent's chat: its summary of the chat before, which this record goes on from. Not shown. */
  summary?: boolean;
  /** A reply's (its last piece's): the tokens its last call took, input and output, how big the chat was as the model saw it. */
  usage?: number;
  /** A reply's (its last piece's): it ended as the agent ended it, not stopped, failed or out of steps. */
  finished?: true;
  createdAt: number;
}

/**
 * How chats show: legacy, as a conversation; spec, as the user's numbered items (each message
 * "[text 3] …", and more text, "[revoke 3]" or "[done 3]" on one), each with what the agent showed
 * them about it. The same chat, either way.
 */
export type ChatMode = "legacy" | "spec";

/** A newer version of the app, found among its GitHub releases. */
export interface AppUpdate {
  version: string;
  /** It's downloaded: it goes in as the app quits, or now, from Update. */
  downloaded: boolean;
}

/** A question a reply asks the user, with options to pick from; they can also type their own answer. */
export interface Question {
  question: string;
  /** A short label for it, e.g. "Auth method". */
  header: string;
  options: { label: string; description?: string | undefined }[];
  /** More than one option can be picked. */
  multiSelect?: boolean | undefined;
}

/**
 * A tool call waiting for the user: to allow it, to answer questions, or to type in a secret
 * (an environment variable) the agent's commands will have but the agent never sees.
 */
export type UserRequest = { id: string; threadId: string } & (
  | { kind: "approval"; tool: string; summary: string; always?: boolean }
  | { kind: "questions"; questions: Question[] }
  | { kind: "env"; name: string; reason: string }
);

/** A tool call waiting for the user to allow it. `id` is the tool call's. */
export type Approval = Extract<UserRequest, { kind: "approval" }>;

/**
 * What the user said to a request: whether they allow it (or, a plugin's tool, "always": from then on, without asking), their
 * answer to each question (by question), or the secret. null: skipped.
 */
export type RequestAnswer = boolean | "always" | Record<string, string> | { value: string } | null;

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

/** A pane opened, as usage data names it: a side tab chosen from the New tab, or the Tests tab. */
export type Pane = "changes" | "files" | "terminal" | "browser" | "pull_request" | "ci" | "tests";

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
export interface Editor {
  id: string;
  name: string;
}

/** What a keyboard shortcut asks the app to do. */
export type AppCommand = "next-chat" | "previous-chat" | "toggle-terminal" | "toggle-side" | "close-pane" | "close-tab" | "new-task" | "new-agent";

export interface Thread {
  id: string;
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
  /** The model its replies come from: the default when unset, or when that model's key is gone. */
  model?: string;
  /** How it shows and works: a conversation (Chat) or a spec, its own; unset (from before chats had their own), the app's. */
  mode?: ChatMode;
  /** Added to its project's Kanban with ⌘Enter, not started: no worktree and no reply yet, until it's started (Unassigned). */
  unassigned?: true;
  /**
   * Where it is on its board, as it was dragged there: a fractional index (fractional-indexing's), compared as text; unset,
   * not dragged yet (it shows over those that have been, newest first). A shared task's is its team's, in the cloud too.
   */
  rank?: string;
  /** Shared with the team (the eye open) or kept on this Mac (crossed); unset, from before tasks could be shared: kept here. */
  visibility?: Visibility;
  /** Who made it, as its Kanban row names them: their Void account, and the name shown for it. Never changes. */
  creator?: { id: string; name: string };
  /** The computer it's on: the app's install id there (`devices.install_id`). */
  deviceId?: string;
  /** The team it was first shared with, which it stays shared with (cloud.ts). */
  teamId?: string;
  /** Its conversation in the coding agent its replies last came from (Claude Code, Codex, an ACP agent), which the next goes on with. */
  agentSession?: { agent: string; id: string };
  /** What it is in its task (unset: the task's own chat, its swarm manager, or a chat of its own). */
  role?: Role;
  /** A reviewer's last verdict: reviewing, passed or failed (what it found, in a line; for a fail, in full), or none given. */
  review?: Review;
  /** A reviewer that runs on every pull request (in the cloud), not here: its bot there (cloud.ts). */
  cloudBot?: string;
  /** A reviewer saved to its project's repo, as one of every swarm's there: that one (RepoReviewer). */
  repoReviewer?: string;
  /** A task's first chat: a review going, the work it was given last (a hash), and its rounds since the user last wrote. */
  reviewing?: boolean;
  reviewedWork?: string;
  reviewRound?: number;
  messages: Message[];
}

/** How often a recurring task is made again. */
export type Every = "hour" | "day" | "week";

/** A task made again and again in its project: each time, a new task from its words, started at once. */
export interface Recurring {
  id: string;
  projectId: string;
  title: string;
  text: string;
  visibility: Visibility;
  every: Every;
  /** When it's next made (ms since the epoch). */
  nextAt: number;
}

/**
 * A chat's part in its task (Thread.role): an agent (a plain chat, in the task's worktree, no spec); a subtask (an agent made
 * from a backlog task, shown on the board under its task); a reviewer (it only reads, and reviews the task's work from its
 * instructions once its other chats finish: main/reviewers.ts).
 */
export type Role = "agent" | "subtask" | "reviewer";

/** Whether a chat works from a spec of its own: its task's (its swarm manager's), or a reviewer's instructions; an agent's doesn't. */
export const hasSpec = (thread: Pick<Thread, "role">): boolean => thread.role === undefined || thread.role === "reviewer";

/**
 * A reviewer saved to a project's repo: a reviewer agent in every swarm of the project's, as a tab, running there once the
 * swarm's other agents finish (local), or on every pull request (pr: its bot, in the team's cloud, as Andrew's run).
 */
export interface RepoReviewer {
  id: string;
  projectId: string;
  name: string;
  instructions: string;
  runs: { kind: "local" } | { kind: "pr"; bot: string };
}

/** A reviewer's verdict (Thread.review). */
export type Review = { state: "running" | "none" } | { state: "passed"; summary: string } | { state: "failed"; summary: string; critique?: string };

/** A team (a team, to the database): everyone starts as the owner of their own, and an invite link joins someone else's. */
export interface Team {
  id: string;
  name: string;
  role: "owner" | "member";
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

/** A task shared with the team picked by someone else (or by this account on another computer): only to read. */
export interface RemoteTask {
  id: string;
  /** The project here with its repository, whose Kanban shows it; null with none. */
  projectId: string | null;
  repo: string;
  title: string;
  status: TaskStatus;
  creatorName: string;
  prNumber: number | null;
  prUrl: string | null;
  updatedAt: number;
  /** Where it is on its board, as the team dragged it (Thread's rank); null, not dragged yet. */
  rank: string | null;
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

/** One of a shared task's chats, as the team's cloud has it now. */
export interface RemoteChat {
  id: string;
  kind: "manager" | "agent";
  ordinal: number;
  title: string;
  messages: Message[];
}

/** A task shared with the team, or kept on this Mac. */
/** Where a task's new agent works: on a branch of its own, in a new worktree; or in the task's worktree, beside its chat. */
/** How a new project's made: its folder and a private repository on the user's GitHub; or its folder only (local). */
export type NewProjectKind = "github" | "local";

export type Visibility = "shared" | "private";

export interface AppState {
  /** In sidebar order, as are each project's worktrees. */
  projects: Project[];
  /** Oldest first. */
  threads: Thread[];
  /**
   * Other agents' chats, by "agent:id", opened (true) or closed (false) as tabs. The rest are
   * tabs while they're among their worktree's few most recent.
   */
  agentTabs: Record<string, boolean>;
  /** Chats with a reply in progress. */
  replying: string[];
  /** When each of those replies began (ms since the epoch), by chat. */
  replyingSince: Record<string, number>;
  /** Subagents working in the background (the agent tool's run_in_background), by chat. */
  subagents: Record<string, number>;
  /** Tool calls waiting for the user, oldest first. */
  requests: UserRequest[];
  /** The account's teams, and the one picked. */
  cloud: CloudState;
  /** Tasks shared with the team picked from elsewhere, to show (read only) on their projects' Kanbans. */
  remoteTasks: RemoteTask[];
  /** The projects' recurring tasks. */
  recurring: Recurring[];
  /** The projects' reviewers saved to their repos. */
  repoReviewers: RepoReviewer[];
}

/** The state as sent to a page: the threads it has, unchanged since, by their ids; the rest whole (main/ipc.ts). */
export interface StateDelta extends Omit<AppState, "threads"> {
  threads: (Thread | string)[];
  delta: true;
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

/** A repo the user has used with another coding agent, offered as a project. */
export interface Suggestion {
  /** The repo's main worktree. */
  path: string;
  label: string;
}

export interface CreateThreadInput {
  /** null: not in a project, and no folder. */
  projectId: string | null;
  /** In a project with a folder, `null` creates a new worktree for the thread; otherwise always `null`. */
  worktreePath: string | null;
  text: string;
  /** What a new worktree's branch is named after; the message if not given. */
  worktreeName?: string;
  /** The model for its replies; the default if not given. */
  model?: string;
  /** Files sent with the message, as data URLs; with one, the text can be empty. */
  files?: FileUIPart[];
  /** The message is the first item of a spec, which the agent then works on (spec mode). */
  spec?: boolean;
  /** false: added to the Kanban's Unassigned, its worktree and first reply waiting until it's started (startThread). */
  start?: boolean;
  /** Shared with the team, or kept on this Mac: the eye by the input box, as it was when it was sent. */
  visibility?: Visibility;
  /** Its name; else its message's first line. */
  title?: string;
}

/**
 * How the user signs in to a provider:
 * - key: an API key (and whatever its address needs, like an account ID)
 * - aws-profile: Amazon Bedrock, through a profile in ~/.aws (SSO or a named profile)
 * - aws-keys: Amazon Bedrock, with AWS access keys
 * - gcloud: Google Vertex AI, with Google Cloud credentials (gcloud auth, or the environment)
 * - azure-cli: Azure, with Microsoft Entra ID through the Azure CLI
 * - custom: any OpenAI-compatible API, at an address of the user's
 */
/** How a provider signs in; "cli", a coding agent run as its own program, signed in to in it (Claude Code, Codex, an ACP agent). */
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
  /** What to do first, outside the app (an agent's: sign in to it in a terminal). */
  note?: string;
}

/** A provider that can be connected: models.dev's catalog (as OpenCode uses it), and any OpenAI-compatible API. */
export interface ProviderChoice {
  id: string;
  name: string;
  /** Listed first. */
  popular?: boolean;
  /** A coding agent run as its own program, on the user's own plan (Claude Code, Codex, an ACP agent): listed with those. */
  agent?: true;
  methods: [ConnectOption, ...ConnectOption[]];
}

/** A provider replies can come from now. */
export interface ProviderStatus {
  id: string;
  name: string;
  /** How it's signed in: "API key ••••1234", "AWS profile work · us-west-2", "$OPENROUTER_API_KEY", "Running on this computer". */
  how: string;
}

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

/** What the page may know about the AI settings: never the keys themselves. */
export interface AiSettings {
  /** Where replies can come from: providers connected in Settings, found in the environment, or running on this computer. */
  providers: ProviderStatus[];
  /** Their models, in their order; the first is the default. */
  models: ModelOption[];
  /** The model replies come from, or null with no provider. */
  model: string | null;
  /** Commands and file changes run without asking first. */
  autoApprove: boolean;
  /** The effort picked for each model, by its ID; one not picked uses its default. */
  efforts: Partial<Record<string, Effort>>;
  /** The models whose fast mode is on, by their IDs. */
  fast: Partial<Record<string, boolean>>;
  /** How chats work. */
  mode: ChatMode;
}

/**
 * What the page can ask of the main process, as `window.api` (renderer/api.ts). Main implements each in a handler of the same
 * name (main/ipc.ts). A call that answers with the state gets only the threads the page doesn't have yet (`StateDelta`).
 */
export interface Api {
  getState: () => Promise<AppState>;
  suggestProjects: () => Promise<Suggestion[]>;
  /** Adds the repo at `path`, or asks for a folder with none; `error` says why the folder can't be a project. */
  addProject: (path?: string) => Promise<{ state: AppState; projectId: string | null; error?: string }>;
  /** Takes the project out of the app; adding it again brings its chats back. */
  removeProject: (projectId: string) => Promise<AppState>;
  /** A new project: with a private repository on the user's GitHub, or local. `error`: made, but its first push failed. */
  createProject: (name: string, how: NewProjectKind) => Promise<{ state: AppState; projectId: string; error?: string }>;
  renameProject: (projectId: string, name: string) => Promise<AppState>;
  /** The project's folder: the repository `path` is in, a folder asked for with none, or (null) none. */
  setProjectFolder: (projectId: string, path?: string | null) => Promise<{ state: AppState; error?: string }>;
  /** Deletes the worktree's folder and branch, then its chats once the folder's gone (`deleted`). */
  deleteWorktree: (projectId: string, worktreePath: string) => Promise<{ state: AppState; deleted: boolean }>;
  /** What deleting the worktree would delete, to ask about first. */
  worktreeDeletion: (projectId: string, worktreePath: string) => Promise<{ label: string; detail: string }>;
  createThread: (input: CreateThreadInput) => Promise<{ state: AppState; threadId: string }>;
  /** Starts a backlog task: into the swarm it belongs to, else its own worktree. */
  startThread: (threadId: string) => Promise<AppState>;
  setThreadVisibility: (threadId: string, visibility: Visibility) => Promise<AppState>;
  /** Where tasks are on their boards, as they were dragged (by a chat's id, or a shared task's): theirs here, and the team's in the cloud. */
  setTaskRanks: (ranks: { id: string; rank: string }[]) => Promise<AppState>;
  /** Made now, then again every hour, day or week while the app's open. */
  addRecurring: (recurring: Omit<Recurring, "id" | "nextAt">) => Promise<AppState>;
  deleteRecurring: (id: string) => Promise<AppState>;
  /** A new agent for the task at `task` (its worktree): a plain chat there. */
  createAgent: (task: string) => Promise<{ state: AppState; threadId: string }>;
  switchTeam: (teamId: string) => Promise<void>;
  /** Makes a team, its maker its owner, and shows it: its id. */
  createTeam: (name: string) => Promise<string>;
  /** The team's invite link, made if there's none. */
  inviteLink: (teamId: string) => Promise<string>;
  /** A new invite link: the old one stops working. */
  resetInvite: (teamId: string) => Promise<string>;
  teamMembers: (teamId: string) => Promise<TeamMember[]>;
  removeMember: (teamId: string, userId: string) => Promise<void>;
  leaveTeam: (teamId: string) => Promise<void>;
  renameTeam: (teamId: string, name: string) => Promise<void>;
  /** A shared task's chats as they are now. */
  remoteTask: (taskId: string) => Promise<RemoteChat[]>;
  /** Follows the shared task shown (null: none), its changes sent as "cloud:task-changed". */
  watchRemoteTask: (taskId: string | null) => Promise<void>;
  /** The project's PR reviewers, the team's: none outside a GitHub repository, or signed out. */
  bots: (projectId: string) => Promise<PrBot[]>;
  deleteBot: (botId: string) => Promise<void>;
  /** With files (as data URLs), the text can be empty. */
  sendMessage: (threadId: string, text: string, files?: FileUIPart[]) => Promise<AppState>;
  renameThread: (threadId: string, title: string) => Promise<AppState>;
  archiveThread: (threadId: string, archived: boolean) => Promise<AppState>;
  /** An agent made the task's reviewer (on), or an agent again. */
  setReviewer: (threadId: string, on: boolean) => Promise<AppState>;
  /** A reviewer saved to its project's repo, running in every swarm there (local) or on every pull request (pr). */
  saveReviewer: (threadId: string, runs: "local" | "pr") => Promise<AppState>;
  /** A repo reviewer from words alone (the board's task box). */
  addRepoReviewer: (reviewer: { projectId: string; name: string; instructions: string; runs: "local" | "pr" }) => Promise<AppState>;
  /** Its swarms' copies that never ran go; the others stay theirs. */
  deleteRepoReviewer: (id: string) => Promise<AppState>;
  setThreadModel: (threadId: string, model: string) => Promise<AppState>;
  /** The chat's own mode from now on; new chats start in the one picked last (setChatMode). */
  setThreadMode: (threadId: string, mode: ChatMode) => Promise<AppState>;
  deleteThread: (threadId: string) => Promise<AppState>;
  /** Git state of each of a project's worktrees, by path. */
  getStatus: (projectId: string) => Promise<Record<string, WorktreeStatus>>;
  /** A worktree's changes as a unified diff: uncommitted ones, unless `scope` says otherwise. */
  getDiff: (worktreePath: string, scope?: ChangesScope) => Promise<string>;
  /** Commits on a worktree's branch since it left its base, newest first. */
  branchCommits: (worktreePath: string) => Promise<CommitSummary[]>;
  /** Other coding agents' chats in a project's worktrees, newest first. */
  getAgentThreads: (projectId: string) => Promise<AgentThread[]>;
  readAgentThread: (agent: AgentKind, id: string) => Promise<Message[]>;
  /** Takes a worktree out of the sidebar, its folder moved into .archived, or puts it back. */
  archiveWorktree: (projectId: string, worktreePath: string, archived: boolean) => Promise<AppState>;
  /** Opens or closes an agent chat's tab (`AppState.agentTabs`). */
  setAgentTab: (agent: AgentKind, id: string, open: boolean) => Promise<AppState>;
  /** A new order for all projects (parent null), or a project's worktrees. */
  reorder: (kind: SortableKind, parent: string | null, ids: string[]) => Promise<AppState>;
  getAiSettings: () => Promise<AiSettings>;
  /** Connects a provider with an API key, kept encrypted in the main process. */
  saveApiKey: (provider: string, key: string) => Promise<AiSettings>;
  providerChoices: () => Promise<ProviderChoice[]>;
  connectProvider: (id: string, method: ConnectMethod, values: Record<string, string>) => Promise<AiSettings>;
  disconnectProvider: (id: string) => Promise<AiSettings>;
  setModel: (modelId: string) => Promise<AiSettings>;
  /** Starts a reply to the thread as saved, streamed as "ai:chunk". */
  reply: (threadId: string) => Promise<void>;
  stopReply: (threadId: string) => Promise<void>;
  /** The user's /compact: the chat's summary saved as a message, which later replies go on from. */
  compactChat: (threadId: string) => Promise<Message>;
  /** Turning it on allows the tool calls waiting. */
  setAutoApprove: (on: boolean) => Promise<AiSettings>;
  setEffort: (model: string, effort: Effort) => Promise<AiSettings>;
  /** Turns a model's fast mode on or off (`ModelOption.fast`). */
  setFast: (model: string, on: boolean) => Promise<AiSettings>;
  setChatMode: (mode: ChatMode) => Promise<AiSettings>;
  /** Spec mode: an item, more text on one, or an action ("[text 3] …", "[revoke 3]", "[done 3]"); the agent gets it as soon as it can. */
  sendSpec: (threadId: string, text: string, files: FileUIPart[]) => Promise<AppState>;
  /** Answers a tool call waiting (`AppState.requests`); null skips it. */
  answerRequest: (id: string, answer: RequestAnswer) => Promise<void>;
  /** The names (never the values) of the environment variables given to a project's agents. */
  envVarNames: (projectId: string) => Promise<string[]>;
  removeEnvVar: (projectId: string, name: string) => Promise<string[]>;
  listPullRequests: (projectId: string) => Promise<PullRequestSummary[]>;
  /** A pull request by its URL, or by its number in the project's repository. */
  getPullRequest: (ref: string, projectId: string | null) => Promise<PullRequestDetails>;
  /** A pull request's line comments not submitted yet, by its URL. */
  pendingComments: (url: string) => Promise<PendingComment[]>;
  addPendingComment: (url: string, comment: Omit<PendingComment, "id">) => Promise<PendingComment[]>;
  removePendingComment: (url: string, id: string) => Promise<PendingComment[]>;
  /** Posts the pending comments as one review; resolves to what's left pending (none). */
  submitReview: (url: string) => Promise<PendingComment[]>;
  ciConfigs: (worktreePath: string) => Promise<CiConfig[]>;
  /** Chat mode: the chat's spec file (made if need be), and what it says. */
  specFile: (threadId: string) => Promise<{ path: string; text: string }>;
  /** Chat mode: saves the spec note to its file; the agent's told what changed. */
  saveSpecFile: (threadId: string, text: string) => Promise<void>;
  /** The app's own part of every system prompt (Settings › Skills). */
  ownSystemPrompt: () => Promise<string>;
  setup: () => Promise<SetupState>;
  /** `confirm`: the email isn't confirmed yet, and a code's been sent (verifyCode, "signup"). */
  signIn: (email: string, password: string) => Promise<{ confirm: boolean; state: SetupState }>;
  signUp: (email: string, password: string) => Promise<void>;
  verifyCode: (email: string, code: string, kind: CodeKind) => Promise<SetupState>;
  resendCode: (email: string, kind: CodeKind) => Promise<void>;
  forgotPassword: (email: string) => Promise<void>;
  newPassword: (password: string) => Promise<SetupState>;
  /** In the browser: resolves once signed in; null once cancelled (cancelGoogle). */
  signInWithGoogle: () => Promise<SetupState | null>;
  cancelGoogle: () => Promise<void>;
  /** The GitHub login linked to the Void account, which PR reviewers go by. */
  gitHubLinked: () => Promise<string | null>;
  /** In the browser: its login once it's back; null once cancelled (cancelGitHub). */
  connectGitHub: () => Promise<string | null>;
  cancelGitHub: () => Promise<void>;
  signOut: () => Promise<SetupState>;
  finishConnections: () => Promise<SetupState>;
  finishSetup: () => Promise<SetupState>;
  skills: () => Promise<Skill[]>;
  saveSkill: (id: SkillId, content: string) => Promise<Skill[]>;
  resetSkill: (id: SkillId) => Promise<Skill[]>;
  /** Which of the paths a reply mentions are files, by each path as written. */
  findFiles: (worktreePath: string, paths: string[]) => Promise<Record<string, FoundFile>>;
  fileContents: (file: string) => Promise<FileContents>;
  editors: () => Promise<Editor[]>;
  /** Opens a file in an editor, or ("system") in the app the system opens it with. */
  openInEditor: (editor: string, file: string) => Promise<void>;
  /** A worktree's files, relative to it, but those git ignores. */
  listFiles: (worktreePath: string) => Promise<string[]>;
  saveFile: (file: string, text: string) => Promise<void>;
  /** Opens a web page in the system's browser. */
  openExternal: (url: string) => Promise<void>;
  /** A newer release found (updates.ts); null with none, or run from source. */
  appUpdate: () => Promise<AppUpdate | null>;
  /** Puts the downloaded update in: the app quits and opens again. */
  installUpdate: () => Promise<void>;
  /** Looks for a newer release now; rejects if it couldn't look. */
  checkForUpdate: () => Promise<AppUpdate | null>;
  appVersion: () => Promise<string>;
  /** The window has drawn what it first shows (main.tsx): show it. */
  windowDrawn: () => Promise<void>;
  /** Starts the worktree's shell if need be: what it shows so far, up to output chunk `seq`. */
  terminalOpen: (cwd: string) => Promise<{ screen: string; seq: number }>;
  terminalInput: (cwd: string, data: string) => Promise<void>;
  terminalResize: (cwd: string, cols: number, rows: number) => Promise<void>;
  /** Types a command into the worktree's terminal and presses Return. */
  terminalRun: (cwd: string, command: string) => Promise<void>;
  /** A new, empty browser tab beside the chat whose tab's key is `owner`: its id. */
  browserOpen: (owner: string | null) => Promise<string>;
  browserClose: (id: string) => Promise<void>;
  /** Where a browser tab shows its page, in window coordinates; null hides it. One shows at a time. */
  browserBounds: (id: string, rect: { x: number; y: number; width: number; height: number } | null) => Promise<void>;
  browserState: (id: string) => Promise<BrowserState>;
  browserNavigate: (id: string, url: string) => Promise<void>;
  browserBack: (id: string) => Promise<void>;
  browserForward: (id: string) => Promise<void>;
  browserReload: (id: string) => Promise<void>;
  getTheme: () => Promise<Theme>;
  setTheme: (theme: Theme) => Promise<Theme>;
  getSearchEngine: () => Promise<SearchEngine>;
  setSearchEngine: (engine: SearchEngine) => Promise<SearchEngine>;
  /** Sharing's off: the app sends no usage data at all. */
  getPrivacyMode: () => Promise<boolean>;
  setPrivacyMode: (on: boolean) => Promise<boolean>;
  trackPane: (pane: Pane) => Promise<void>;
  getWorktreesFolder: () => Promise<WorktreesFolder>;
  /** Asks for a folder with no path; null goes back to the default. */
  setWorktreesFolder: (path?: string | null) => Promise<WorktreesFolder>;
  getProjectsFolder: () => Promise<FolderSetting>;
  /** Asks for a folder with no path; null goes back to the default. */
  setProjectsFolder: (path?: string | null) => Promise<FolderSetting>;
  gitHubAccount: () => Promise<GitHubAccount>;
  /** Through the browser, its code sent as "github:code": the account once it's approved. */
  signInToGitHub: () => Promise<GitHubAccount>;
  /** signInToGitHub rejects with an AbortError. */
  cancelGitHubSignIn: () => Promise<void>;
  signOutOfGitHub: () => Promise<GitHubAccount>;
  /** The curated plugins matching `search`, then the MCP registry's, a page at a time (`cursor`). */
  pluginRegistry: (search: string, cursor: string | null) => Promise<RegistryPage>;
  /** An icon (an https address) as a data: URL; null if it can't be read. */
  pluginIcon: (url: string) => Promise<string | null>;
  /** The plugins added, each with how it is (connecting to list their tools). */
  plugins: () => Promise<PluginInfo[]>;
  /** Adds a registry entry with what it asked for (`values`, by input id), connected or not. */
  addPlugin: (name: string, values: Record<string, string>) => Promise<PluginInfo>;
  /** Signs in to the plugin's server in the browser; resolves once it's connected. */
  signInPlugin: (id: string) => Promise<PluginInfo>;
  /** signInPlugin rejects with an AbortError. */
  cancelPluginSignIn: (id: string) => Promise<void>;
  setPluginKeys: (id: string, values: Record<string, string>) => Promise<PluginInfo>;
  reconnectPlugin: (id: string) => Promise<PluginInfo>;
  /** Its sign-in and keys are forgotten. */
  removePlugin: (id: string) => Promise<void>;
  setToolPermission: (id: string, tool: string, permission: ToolPermission) => Promise<PluginInfo>;
  /** MCP servers set up in other apps on this computer (Claude Code, Codex, Cursor, …). */
  importableServers: () => Promise<ImportableServer[]>;
  /** Brings those servers over (by key): resolves once each is connected (or not), unless `wait` is false. */
  importServers: (keys: string[], wait?: boolean) => Promise<PluginInfo[]>;
}

/** What the main process tells the page unasked, by channel: each event's arguments. */
export interface Events {
  /** The state changed (a reply started or ended, say): fetch it again. */
  "state:changed": [];
  /** null once the reply's ended and been saved. */
  "ai:chunk": [threadId: string, chunk: UIMessageChunk | null];
  /** A chat's agent changed files in a worktree. */
  "worktree:changed": [worktreePath: string];
  /** A notification about a chat was clicked. */
  "chat:open": [threadId: string];
  /** A chat was saved with a message to reply to: reply in it. */
  "chat:reply": [threadId: string];
  "update:changed": [update: AppUpdate | null];
  /** Output from a worktree's shell, numbered per shell. */
  "terminal:data": [cwd: string, data: string, seq: number];
  "terminal:exit": [cwd: string];
  "browser:state": [id: string, state: BrowserState];
  /** A chat's agent opened a page in a new browser tab. */
  "browser:opened": [threadId: string, id: string];
  /** A chat's agent closed a browser tab. */
  "browser:closed": [id: string];
  /** A chat's agent is using the terminal. */
  "panel:show": [panel: "terminal", threadId: string];
  /** Settings… from the menu (⌘,). */
  "settings:open": [];
  /** A keyboard shortcut; `inBrowser` if the browser pane's page had focus. */
  "app:command": [command: AppCommand, inBrowser: boolean];
  /** The one-time code to enter on GitHub's page, while signing in. */
  "github:code": [code: string, url: string];
  "plugins:changed": [];
  "cloud:task-changed": [taskId: string];
  /** A PR reviewer's run started or ended, or a bot changed. */
  "cloud:bots-changed": [];
}

/** What the preload script gives the page (`window.bridge`): calls by name (from which page), and events. */
export interface Bridge {
  platform: string;
  invoke: (method: string, args: unknown[], page: string) => Promise<unknown>;
  on: <E extends keyof Events>(event: E, listener: (...args: Events[E]) => void) => () => void;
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

/** An MCP server the registry lists that can be added: connected to on the web, or installed (a package run here, by `command`). */
export type RegistryServer = {
  /** Its name in the registry, e.g. "io.github.upstash/context7": what it's added by. */
  name: string;
  /** What it's called: its title, else its name's last part. */
  title: string;
  description: string;
  /** Its icon's address, if it has one (see pluginIcon). */
  icon: string | null;
  /** What it needs given before it's added. */
  inputs: PluginInput[];
} & ({ add: "remote" } | { add: "package"; command: string });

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
  | { state: "connecting" }
  | { state: "connected"; tools: PluginTool[] }
  | { state: "sign-in" }
  | { state: "signing-in" }
  | { state: "keys"; inputs: PluginInput[]; error?: string }
  | { state: "failed"; error: string };

/** A plugin: an MCP server whose tools the agent uses. */
export interface PluginInfo {
  id: string;
  /** Its server's name in the registry; or, brought over from another app, its key there (ImportableServer's). */
  name: string;
  title: string;
  description: string;
  icon: string | null;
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
