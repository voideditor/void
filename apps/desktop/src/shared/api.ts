import type { FileUIPart, UIMessageChunk } from "ai";
import type { NewTrigger, PrRule } from "./triggers";
import type { SettingsChange } from "./chatSettings";
import type { DictationUpdate } from "./dictation";
import type { AgentKind, AgentThread, AiSettings, AppCommand, AppState, AppUpdate, BotLearning, BrowserState, ChangesScope, ChatMessages, CiConfig, CodeKind, CommitSummary, ConnectMethod, CreateThreadInput, Editor, Effort, FileContents, FolderSetting, FoundFile, GitHubAccount, ImportableServer, MemoryScope, Message, NewProjectKind, NotificationSetting, Pane, PendingComment, PluginInfo, Priority, ProviderChoice, PullRequestDetails, PullRequestSummary, RegistryPage, RemoteChat, RequestAnswer, ReviewedPr, SearchEngine, SetupState, SignInWay, ProjectSkill, SkillDraft, SortableKind, Suggestion, TeamMember, Theme, Thread, ThreadInfo, ToolPermission, Visibility, WorkLog, WorktreeStatus, WorktreesFolder } from "./types";
import type { LinkedPreview } from "./chatLinks";
import type { ChatHit } from "./chatSearch";
import type { ComposerDraft } from "./composerDrafts";
import type { Found } from "./find";
import type { PageFreeze } from "./freezes";
import type { WorkState } from "./kanban";
import type { Label } from "./labels";
import type { BillingTeam, MessageDirection, MessageReceipt, TeamLimit } from "./teams";
import type { WorktreeMode } from "./worktreeMode";
import type { MovePlan } from "./moves";
import type { OutgoingMessage, PickedAttachment, ProjectDestination, SeenUpTo, ProjectSetup, Steer, TeamKeyInfo, TeamProjectLink, TeamProjectScope, TeammateMessages } from "./types";

/**
 * The ID of the message the page is already showing, and whether the chat's branch was merged. `queue`, a steer's (Steer.queue):
 * "now" (Enter), sent 10 s after the newest of its queue, into the reply going; "later" (⌘↩), once the turn's ended.
 */
type SendOptions = { id?: string | undefined; pastMerge?: boolean; appendTo?: string | undefined; queue?: "now" | "later" | undefined };

/**
 * What the page can ask of the main process, as `window.api` (renderer/api.ts). Main implements each in a handler of the same
 * name (main/ipc.ts). A call that answers with the state gets only the threads the page doesn't have yet (`StateDelta`).
 */
export interface Api {
  startDictation: (id: string) => Promise<void>;
  stopDictation: (id: string, cancel: boolean) => Promise<void>;
  /** Gets the speech model ready ahead, the microphone off, once microphone access is granted. */
  prepareDictation: () => Promise<void>;
  getState: () => Promise<AppState>;
  /**
   * A chat's messages, for the page to hold (renderer/chatMessages.ts): sent with each state from then on as they change, while
   * it holds them; null for a chat that isn't there.
   */
  readChat: (threadId: string) => Promise<ChatMessages | null>;
  suggestProjects: () => Promise<Suggestion[]>;
  /** A folder the user picks (the system's picker); null, none (canceled). */
  pickFolder: (purpose?: "folder" | "clone-to") => Promise<string | null>;
  /** Adds the repo at `path`, or asks for a folder with none; `error` says why the folder can't be a project. */
  addProject: (path?: string, confirmed?: ProjectDestination) => Promise<{ state: AppState; projectId: string | null; error?: string }>;
  /** The team's shared and device-only projects, without switching the active board. */
  teamProjects: (teamId: string) => Promise<TeamProjectLink[]>;
  /** Deletes the confirmed team's project. The checkout stays on disk. */
  removeProject: (projectId: string, teamId: string | null, scope?: TeamProjectScope) => Promise<AppState>;
  /** A new project: with a private repository on the user's GitHub, or local. `error`: made, but its first push failed. */
  createProject: (name: string, how: NewProjectKind) => Promise<{ state: AppState; projectId: string; error?: string }>;
  renameProject: (projectId: string, name: string) => Promise<AppState>;
  /** Starting branches for a new session, with the repository default first. */
  intoBranches: (projectId: string) => Promise<{ branches: string[]; repoDefault: string | null }>;
  /** Live branch names from origin, independent of the local picker list. */
  originBranches: (projectId: string) => Promise<string[]>;
  /**
   * Set up a team project or reconnect a local project. `path` is the existing checkout or the chosen parent for a clone.
   * `projectId`: the project here (null on cancellation or a wrong checkout).
   */
  setUpProject: (projectId: string, how: ProjectSetup, path?: string, confirmed?: ProjectDestination) => Promise<{ state: AppState; projectId: string | null; error?: string }>;
  /** The project's folder: the repository `path` is in, a folder asked for with none, or (null) none. */
  setProjectFolder: (projectId: string, path?: string | null) => Promise<{ state: AppState; error?: string }>;
  /**
   * Deletes the worktree's folder and branch, then, once the folder's gone (`deleted`), its chats, each with what goes with it,
   * and the folders the app made that they worked in and no chat left works in (main/sessionLife.ts).
   */
  deleteWorktree: (projectId: string, worktreePath: string) => Promise<{ state: AppState; deleted: boolean }>;
  /** What deleting the worktree would delete, to ask about first. */
  worktreeDeletion: (projectId: string, worktreePath: string) => Promise<{ label: string; detail: string }>;
  /** What deleting a session (by its own chat) would delete, to ask about first: in words, and the folders that'd go. */
  sessionDeletion: (threadId: string) => Promise<{ detail: string; paths: string[] }>;
  /** A session deleted (its row's Delete…): its chats, each with what goes with it, then every folder of theirs no other chat works in. */
  deleteSession: (threadId: string) => Promise<AppState>;
  createThread: (input: CreateThreadInput) => Promise<{ state: AppState; threadId: string }>;
  /** Who a chat made now is made by, and on which computer (main/origin.ts): the page shows one being made as it'll be saved. */
  chatOrigin: () => Promise<Pick<Thread, "creator" | "deviceId">>;
  /** Starts a previously unstarted task saved by an older version. */
  startThread: (threadId: string) => Promise<AppState>;
  setThreadVisibility: (threadId: string, visibility: Visibility) => Promise<AppState>;
  setPriority: (threadId: string, priority: Priority | null) => Promise<AppState>;
  /** The labels, all of them, as they now are: made, renamed, given another look or deleted (its sessions then under none). */
  setLabels: (labels: Label[]) => Promise<AppState>;
  /** Puts these sessions under a label (null: none). */
  setThreadLabel: (threadIds: string[], labelId: string | null) => Promise<AppState>;
  /** Sets the task's status. Moving an unstarted task to In progress also starts it. */
  setStatus: (threadId: string, status: WorkState) => Promise<AppState>;
  /**
   * A chat shown: its task's agents finishing before now aren't new to you (its row's blue dot gone). With `upTo`, it's read
   * that far (Thread.seenUpTo), as it's left.
   */
  setSeen: (threadId: string, upTo?: SeenUpTo) => Promise<AppState>;
  /** Mark as unread: a task's chats (`threadIds`, all of them) as if never shown, its agents' last finish new to you again. */
  setUnseen: (threadIds: string[]) => Promise<AppState>;
  /** Where tasks are on their boards, as they were dragged (by a chat's id, or a shared task's): theirs here, and the team's in the cloud. */
  setTaskRanks: (ranks: { id: string; rank: string }[]) => Promise<AppState>;
  /** A session's triggers, all of them, as they now are (docs/design.md, Triggers): when each next runs is worked out from its schedule. */
  setTriggers: (threadId: string, triggers: (NewTrigger & { id: string })[]) => Promise<AppState>;
  /** One of its schedules run now, as if it were due: the checks' alone, no button does. */
  runTrigger: (threadId: string, triggerId: string) => Promise<AppState>;
  /** A new agent under `under` (its tab bar's +): a plain chat reporting to it; `id`, the page's for it, which shows it at once. */
  createAgent: (under: string, id?: string) => Promise<{ state: AppState; threadId: string }>;
  /** A side chat beside the chat `beside` (docs/design.md, A side chat): a plain chat in its worktree; `id`, the page's, which shows it at once. */
  createSideChat: (beside: string, id?: string) => Promise<{ state: AppState; threadId: string }>;
  refreshTeams: () => Promise<void>;
  switchTeam: (teamId: string) => Promise<void>;
  /** Makes a team, its maker its owner, and shows it: its id. Nothing's shared with it till someone's invited (asked first). */
  createTeam: (name: string) => Promise<string>;
  /**
   * Shared with from now on (ShareTeamDialog asked first): its sessions, memories and skills upload. Its owners' switch turned
   * on, for everyone in it (main/sharing.ts); from a server without it, this Mac's own yes.
   */
  shareTeam: (teamId: string) => Promise<void>;
  /** Its owners' switch turned off (Settings › Team): local only, everyone's sessions taken down, Analytics off once. */
  stopSharingTeam: (teamId: string) => Promise<void>;
  /** Not now, to sharing with a team joined elsewhere: not asked about again. */
  laterTeam: (teamId: string) => Promise<void>;
  /** The team's invite link, made if there's none. */
  inviteLink: (teamId: string) => Promise<string>;
  /** A new invite link: the old one stops working. */
  resetInvite: (teamId: string) => Promise<string>;
  /** What sharing with the team sends from this computer (its sessions, memories and skills), made into one folder: its path. */
  sharedFiles: (teamId: string) => Promise<string>;
  /** Whether the team's invite link is locked: then nobody new joins with it. */
  inviteLocked: (teamId: string) => Promise<boolean>;
  /** Locks or unlocks the team's invite link (its owners'): whether it's locked now. */
  lockInvite: (teamId: string, locked: boolean) => Promise<boolean>;
  teamMembers: (teamId: string) => Promise<TeamMember[]>;
  billingTeams: () => Promise<BillingTeam[]>;
  openTeamBilling: (teamId: string, action: "checkout" | "portal" | "handoff") => Promise<void>;
  reviewTeamRequest: (teamId: string, action: "approve" | "decline", userId: string, seats: number) => Promise<void>;
  removeMember: (teamId: string, userId: string) => Promise<void>;
  leaveTeam: (teamId: string) => Promise<void>;
  /** Its owners': the team gone for everyone, with its members, link, projects and shared tasks; not the account's only one. */
  deleteTeam: (teamId: string) => Promise<void>;
  renameTeam: (teamId: string, name: string) => Promise<void>;
  /** A shared task's chats as they are now. */
  remoteTask: (taskId: string, scope?: { teamId: string; userId: string }) => Promise<RemoteChat[]>;
  sharedChat: (id: string, scope: { teamId: string; userId: string }) => Promise<{ taskId: string; title: string; local: boolean } | null>;
  sendTeammateMessage: (chatId: string, text: string, requestId: string) => Promise<string>;
  /** Finds out what became of a message its call in the chat has as unconfirmed (main/sentFate.ts). */
  followSent: (threadId: string, toolCallId: string) => Promise<void>;
  messageReceipts: (userId: string, ids: string[]) => Promise<MessageReceipt[]>;
  revokeTeammateMessage: (id: string) => Promise<void>;
  declinedMessages: (chatId: string, conversation: string) => Promise<OutgoingMessage[]>;
  /** `place`: the request it was at first (placeOf), to say so if it was edited meanwhile. */
  respondTeammateMessage: (id: string, accept: boolean, place?: string) => Promise<void>;
  getTeammateMessages: (direction?: MessageDirection) => Promise<TeammateMessages>;
  setTeammateMessages: (value: TeammateMessages, direction?: MessageDirection) => Promise<TeammateMessages>;
  /** Follows the shared task shown (null: none), its changes sent as "cloud:task-changed". */
  watchRemoteTask: (taskId: string | null, chatIds: string[]) => Promise<void>;
  /** Open the project's memory folder in Finder. */
  viewMemories: (scope: MemoryScope) => Promise<void>;
  /** A team project's skills (Project settings › Skills), read again from its server, by name. */
  projectSkills: (scope: MemoryScope) => Promise<ProjectSkill[]>;
  /**
   * One saved: made (`id` null) or changed, from the `version` read (a teammate's change since is never overwritten unseen):
   * the project's skills then.
   */
  saveProjectSkill: (scope: MemoryScope, skill: SkillDraft, id: string | null, version: number | null) => Promise<ProjectSkill[]>;
  /** One deleted: the project's skills then. */
  deleteProjectSkill: (scope: MemoryScope, id: string) => Promise<ProjectSkill[]>;
  /** Their synced folder (each a SKILL.md, as Claude Code keeps them) shown in Finder. */
  viewSkills: (scope: MemoryScope) => Promise<void>;
  /** With files (as data URLs), the text can be empty. After a merge, start a new branch only if the send is allowed. */
  sendMessage: (threadId: string, text: string, files?: FileUIPart[], options?: SendOptions) => Promise<AppState>;
  renameThread: (threadId: string, title: string) => Promise<AppState>;
  archiveThread: (threadId: string, archived: boolean) => Promise<AppState>;
  /** A chat with agents under it archived (its tab's ×, its row's Archive), `next`, one of them, in its place, over the others. */
  archiveLeader: (threadId: string, next: string) => Promise<AppState>;
  /**
   * A chat dragged (docs/design.md, Moving sessions): under another (`into`), or out, a session of its own (null), the agents
   * under it with it; what it'd do, its dialog's (`planMove`), then done, as Move on move_session's card does it, each told by a line.
   */
  planMove: (chat: string, into: string | null) => Promise<MovePlan>;
  moveChat: (chat: string, into: string | null) => Promise<AppState>;
  /** The other thing a drop can do (MovePlan's `switch`): `next`, right under `chat`, takes its place, `chat` and the others right under it under that one. */
  switchChats: (chat: string, next: string) => Promise<AppState>;
  /** The agents under a chat (`over`), but its own tab (always first), dragged into this order along its tab bar. */
  orderTabs: (over: string, tabs: string[]) => Promise<AppState>;
  /**
   * ⌘K's search, of `chats` (the window's: those on the team shown's boards): those with every word in what the user typed or
   * the AI said, each by its message that has them.
   */
  searchChats: (query: string, chats: string[]) => Promise<ChatHit[]>;
  /** A PR bot (its board's PR bots' +), named, what it checks written or not yet: on any of the project's pull requests till its trigger's changed. */
  addRepoReviewer: (reviewer: { projectId: string; name: string; instructions: string; model?: string; effort?: Effort; fast?: boolean }) => Promise<{ state: AppState; id: string }>;
  /** What it checks, its page's Instructions (a document, markdown), changed as it's written. */
  setRepoReviewerInstructions: (id: string, instructions: string) => Promise<AppState>;
  /** One still called New bot, its instructions left: named by the model from them, once there's enough. */
  nameRepoReviewer: (id: string) => Promise<void>;
  /** With its runs and what it learned; its comments stay on their pull requests. */
  deleteRepoReviewer: (id: string) => Promise<AppState>;
  /** Its name, as its row's Rename on the board leaves it (trimmed; empty, as it was). */
  renameRepoReviewer: (id: string, name: string) => Promise<AppState>;
  /** The model its reviews reply with, and that model's effort and fast mode (none given, the model's own): its page's picker. */
  setRepoReviewerSettings: (id: string, settings: { model: string; effort?: Effort | undefined; fast?: boolean | undefined }) => Promise<AppState>;
  /** Which pull requests it reviews, and when. */
  setRepoReviewerRule: (id: string, rule: PrRule) => Promise<AppState>;
  /** A project's open pull requests, newest first: those a PR bot can be run on by hand. */
  openPullRequests: (projectId: string) => Promise<ReviewedPr[]>;
  /** A PR bot run now on an open pull request, one it's reviewed already too. */
  runPrBot: (id: string, pullRequest: number) => Promise<void>;
  /** A review going here stopped, by its run (its row's Stop): canceled, nothing said on the pull request, and that commit not reviewed again by itself. */
  stopReview: (runId: string) => Promise<void>;
  /** What a PR bot has learned, oldest first; and one of them deleted, those left. */
  botLearnings: (id: string) => Promise<BotLearning[]>;
  deleteBotLearning: (id: string, learning: string) => Promise<BotLearning[]>;
  /** A PR reviewer's review's chat, by its run, only to read (its run's page). */
  reviewChat: (runId: string) => Promise<Message[]>;
  /** Whether a PR bot's review is canceled once its pull request has a newer commit than the one it reviews (Settings › Toggles): on at first. */
  getCancelStaleReviews: () => Promise<boolean>;
  setCancelStaleReviews: (on: boolean) => Promise<boolean>;

  /** Credit Void on agent commits and the initial commit in new projects. On by default. */
  getCommitCredit: () => Promise<boolean>;
  setCommitCredit: (on: boolean) => Promise<boolean>;
  /** Whether Cursor's told to trust the projects it works in, which it won't start in otherwise (Settings › Toggles, main/projectTrust.ts): on at first. */
  getProjectTrust: () => Promise<boolean>;
  setProjectTrust: (on: boolean) => Promise<boolean>;
  /** Whether the computer's kept awake while an agent's at work (Settings › Toggles, main/caffeinate.ts): on at first. */
  getCaffeinate: () => Promise<boolean>;
  setCaffeinate: (on: boolean) => Promise<boolean>;
  /** Settings › Notifications (main/notify.ts): a popup as the AI needs the user, one as its turn ends (off at first), and their sound. */
  getNotification: (kind: NotificationSetting) => Promise<boolean>;
  setNotification: (kind: NotificationSetting, on: boolean) => Promise<boolean>;
  /** The chats in sight in the window (the one shown, and a side chat beside it): while it's in front, no popup comes for them. */
  setInSight: (chats: string[]) => Promise<void>;
  /**
   * A chat's own settings changed (its model, effort, fast mode, Full access): for it alone, and they're its kind's latest,
   * which a new chat of its kind starts with (shared/chatSettings.ts).
   */
  setChatSettings: (threadId: string, change: SettingsChange) => Promise<AppState>;
  deleteThread: (threadId: string) => Promise<AppState>;
  /** Git state of each of a project's worktrees, by path. */
  /** With `focus` (the worktrees a task's page shows), the others' as read in the last 30 s, unless a commit's moved since. */
  getStatus: (projectId: string, focus?: string[]) => Promise<Record<string, WorktreeStatus>>;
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
  teamKeys: (teamId: string, userId: string) => Promise<TeamKeyInfo[]>;
  /** null publishes a local key. A specific revision moves that shared key back to this computer. */
  changeKeyScope: (id: string, scope: TeamProjectScope, name: string, version: string | null) => Promise<void>;
  removeTeamKey: (scope: TeamProjectScope, name: string, version: string) => Promise<void>;
  /** Connects a provider with an API key, kept encrypted in the main process. */
  saveApiKey: (provider: string, key: string) => Promise<AiSettings>;
  providerChoices: () => Promise<ProviderChoice[]>;
  connectProvider: (id: string, method: ConnectMethod, values: Record<string, string>) => Promise<AiSettings>;
  /**
   * Connects a coding agent: at once if it's signed in on this computer already, else once its own sign-in's done, run by the
   * app (in the browser, or in a terminal Settings shows: "provider:sign-in" says which). `another`: another account of its,
   * beside those connected. One at a time for each agent. Rejects, cancelled (SIGN_IN_STOPPED).
   */
  signInProvider: (id: string, another?: boolean) => Promise<AiSettings>;
  cancelProviderSignIn: (id: string) => Promise<void>;
  /** Keys typed in the sign-in's terminal, and its size. */
  providerSignInInput: (data: string) => Promise<void>;
  providerSignInResize: (cols: number, rows: number) => Promise<void>;
  disconnectProvider: (id: string) => Promise<AiSettings>;
  /** How much of each account's plan is used, read again behind the page if it was a while ago: "ai:changed" once it's known. */
  readUsage: () => Promise<void>;
  setModel: (modelId: string) => Promise<AiSettings>;
  /** Starts a reply as saved. A response to chat:reply requires a still outstanding request. */
  reply: (threadId: string, requested?: boolean) => Promise<void>;
  stopReply: (threadId: string) => Promise<void>;
  /** A chat's background agent's steps or background command's output so far, for its tab (docs/design.md, A run); null once it's gone (the app restarted since). */
  taskLog: (threadId: string, id: string) => Promise<WorkLog | null>;
  /** Stops a chat's background agent or background command, as stop_background does: the user's Stop, which its agent isn't told of. */
  stopTask: (threadId: string, id: string) => Promise<void>;
  /** The user's /compact: the chat's summary saved as a message, which later replies go on from. */
  compactChat: (threadId: string) => Promise<Message>;
  /**
   * The chat rewound to before the user's message, and it sent again as `edited`: its words, and its files where given (data URLs
   * only), else those it was sent with; its reply's asked for. The worktree's files stay as they are.
   */
  editMessage: (threadId: string, messageId: string, edited: { text: string; files?: FileUIPart[] }) => Promise<AppState>;
  /** The chat the edit made from the message replaced, back as it was (the worktree's files as they are). */
  undoEdit: (threadId: string, messageId: string) => Promise<AppState>;
  /** Stop and return the latest prompt to the composer only if its reply is still untouched. */
  recallMessage: (threadId: string, messageId: string) => Promise<AppState | null>;
  /**
   * The chat reset to before the user's message (docs/design.md, Resetting to a message): it and all after it taken out, a reply
   * going stopped first; its words and files, and the user's own still queued, for the input box. The worktree's files stay as they are.
   */
  /** `undoable`: its Undo reset there, as Reset's is; Stop's has none (the user's call, Dec 23). */
  resetChat: (threadId: string, messageId: string, undoable?: boolean) => Promise<{ state: AppState; text: string; files: FileUIPart[] }>;
  /** The chat's last reset undone: what it took out back, if nothing's been added since. */
  undoReset: (threadId: string) => Promise<AppState>;
  /** Turning it on allows the tool calls waiting. */
  setAutoApprove: (on: boolean) => Promise<AiSettings>;
  setEffort: (model: string, effort: Effort) => Promise<AiSettings>;
  /** Turns a model's fast mode on or off (`ModelOption.fast`). */
  setFast: (model: string, on: boolean) => Promise<AiSettings>;
  /** Queue a steer for a running reply or start a reply if it ended in the meantime. */
  sendSteer: (threadId: string, text: string, files: FileUIPart[], options?: SendOptions) => Promise<AppState>;
  /** Takes the user's own queued messages (`ids`, in that order) out of a chat's queues, as they were typed, for its input box (Edit). */
  unqueue: (threadId: string, ids: string[]) => Promise<Steer[]>;
  /** Sends the user's own queued messages (`ids`) now: what the reply going is doing is cut for them, answered next (Send now, Stop). */
  sendQueued: (threadId: string, ids: string[]) => Promise<void>;
  /** Begins a chat's send-now queue's 10 s wait again, if it has one waiting (the queue first pointed at). */
  waitAgain: (threadId: string) => Promise<void>;
  /** Answers a tool call waiting (`AppState.requests`); null skips it. */
  answerRequest: (id: string, answer: RequestAnswer) => Promise<void>;
  /** The names (never the values) of the environment variables given to a project's agents. */
  envVarNames: (projectId: string) => Promise<string[]>;
  removeEnvVar: (projectId: string, name: string) => Promise<string[]>;
  /** The project's repository's pull requests, the newest 200, newest first (its forks' aside). */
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
  /** The app's own part of every system prompt (Settings › Internal prompts). */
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
  /**
   * In the browser, GitHub's account picker first (the GitHub CLI's suggested): its login once it's back, the one linked before
   * unlinked; null once cancelled (cancelGitHub).
   */
  connectGitHub: () => Promise<string | null>;
  cancelGitHub: () => Promise<void>;
  /** While a sign-in waits in the browser (GitHub's, Google's), its page opened again. */
  reopenSignIn: () => Promise<void>;
  /** The Void account's GitHub unlinked, and the GitHub CLI signed out if Void signed it in (one signed in before Void stays). */
  disconnectGitHub: () => Promise<void>;
  signOut: () => Promise<SetupState>;
  finishConnections: () => Promise<SetupState>;
  finishSetup: () => Promise<SetupState>;
  /** Which of the paths a reply mentions are files, by each path as written. */
  findFiles: (worktreePath: string, paths: string[]) => Promise<Record<string, FoundFile>>;
  fileContents: (file: string) => Promise<FileContents>;
  editors: () => Promise<Editor[]>;
  /** Opens a file in an editor, or ("system") in the app the system opens it with. */
  openInEditor: (editor: string, file: string) => Promise<void>;
  /** A worktree's files, relative to it, but those git ignores. */
  listFiles: (worktreePath: string) => Promise<string[]>;
  saveFile: (file: string, text: string) => Promise<void>;
  /** The user's selection, empty on cancel. With no kind, files and folders on macOS, files elsewhere. */
  pickAttachments: (kind?: "file" | "folder") => Promise<PickedAttachment[]>;
  /** Save the image in a chat's data URL to a location chosen in the system dialog. */
  saveImage: (filename: string, url: string) => Promise<void>;
  /** What's in each input box and not sent, by its box (renderer/composerDrafts.ts): as it was left, a restart before too. */
  composerDrafts: () => Promise<Record<string, ComposerDraft>>;
  /** A box's draft changed: what's given of it (the rest as it was); emptied, it's gone. Written soon after, and as the app quits. */
  saveComposerDraft: (key: string, change: Partial<ComposerDraft>) => Promise<void>;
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
  /** The app is listening for billing links, once loading and sign-in have finished. */
  settingsReady: (ready: boolean) => Promise<void>;
  /** Starts the worktree's shell if need be: what it shows so far, up to output chunk `seq`. */
  terminalOpen: (cwd: string) => Promise<{ screen: string; seq: number }>;
  terminalInput: (cwd: string, data: string) => Promise<void>;
  terminalResize: (cwd: string, cols: number, rows: number) => Promise<void>;
  /**
   * Types a command into the worktree's terminal and presses Return; rejects while one's running there. From a chat's reply
   * (`chat`), what it printed goes to that chat once it ends, if its shell marks commands (main/shellMarks.ts).
   */
  terminalRun: (cwd: string, command: string, chat?: string) => Promise<void>;
  /** A new, empty browser tab beside the chat whose tab's key is `owner`: its id. */
  browserOpen: (owner: string | null) => Promise<string>;
  browserClose: (id: string) => Promise<void>;
  /** Where a browser tab shows its page, in window coordinates (one still loading, once it's painted); null hides it. One shows at a time. */
  browserBounds: (id: string, rect: { x: number; y: number; width: number; height: number } | null) => Promise<void>;
  /** A still of the page for the window to draw under a dialog. */
  browserFrame: (id: string) => Promise<string | null>;
  browserState: (id: string) => Promise<BrowserState>;
  browserNavigate: (id: string, url: string) => Promise<void>;
  browserBack: (id: string) => Promise<void>;
  browserForward: (id: string) => Promise<void>;
  browserReload: (id: string) => Promise<void>;
  /** Finds `text` in a browser tab's page (Chromium's find): anew, or on to the next match or back; what's found comes as "browser:found". */
  browserFind: (id: string, text: string, step: "new" | "next" | "previous") => Promise<void>;
  /** Ends a browser tab's find, its lights gone. */
  browserStopFind: (id: string) => Promise<void>;
  /**
   * A preview's page (main/previews.ts), its server started again first if it stopped, in front in the column of `chat`, the
   * chat its link's in, where the user is (none, or gone: the chat whose agent made it): that chat, and the page's address.
   * In `tab`, if it was picked in an empty browser tab there (linkedPreviews).
   */
  previewOpen: (id: string, chat: string | null, tab?: string) => Promise<{ chat: string; url: string }>;
  /** The previews `chat`'s replies link that still open, the last linked first: what an empty browser tab beside it offers. */
  linkedPreviews: (chat: string) => Promise<LinkedPreview[]>;
  getTheme: () => Promise<Theme>;
  setTheme: (theme: Theme) => Promise<Theme>;
  getSearchEngine: () => Promise<SearchEngine>;
  setSearchEngine: (engine: SearchEngine) => Promise<SearchEngine>;
  /** Sharing's off: the app sends no usage data at all. */
  getPrivacyMode: () => Promise<boolean>;
  setPrivacyMode: (on: boolean) => Promise<boolean>;
  /** The page was held long enough to feel: noted on this computer (main/freezes.ts). */
  noteFreeze: (freeze: PageFreeze) => Promise<void>;
  trackPane: (pane: Pane) => Promise<void>;
  trackComposerExpanded: () => Promise<void>;
  trackInviteCopied: () => Promise<void>;
  trackComposerStatus: (from: WorkState, to: WorkState) => Promise<void>;
  getWorktreesFolder: () => Promise<WorktreesFolder>;
  /** Asks for a folder with no path; null goes back to the default. */
  setWorktreesFolder: (path?: string | null) => Promise<WorktreesFolder>;
  getWorktreeMode: () => Promise<WorktreeMode>;
  setWorktreeMode: (mode: WorktreeMode) => Promise<WorktreeMode>;
  getProjectsFolder: () => Promise<FolderSetting>;
  /** Asks for a folder with no path; null goes back to the default. */
  setProjectsFolder: (path?: string | null) => Promise<FolderSetting>;
  gitHubAccount: () => Promise<GitHubAccount>;
  /** Through the browser, its code sent as "github:code": the account once it's approved. */
  signInToGitHub: () => Promise<GitHubAccount>;
  /** signInToGitHub rejects with an AbortError. */
  cancelGitHubSignIn: () => Promise<void>;
  /** The curated plugins matching `search`, then the MCP registry's, a page at a time (`cursor`). */
  pluginRegistry: (search: string, cursor: string | null) => Promise<RegistryPage>;
  /** An icon (an https address) as a data: URL; null if it can't be read. */
  pluginIcon: (url: string) => Promise<string | null>;
  /** The plugins added, each with how it is (connecting to list their tools). */
  plugins: () => Promise<PluginInfo[]>;
  /** Adds a registry entry with what it asked for (`values`, by input id), connected or not. */
  addPlugin: (name: string, values: Record<string, string>, listing?: string) => Promise<PluginInfo>;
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
  "dictation:update": [id: string, update: DictationUpdate];
  /** The state changed (a reply started or ended, say): fetch it again. */
  "state:changed": [];
  /** Signed out of Void, by the user or the server: getting started shows in place of the app. */
  "account:signed-out": [];
  /** null once the reply's ended and been saved. */
  "ai:chunk": [threadId: string, chunk: UIMessageChunk | null];
  /** A chat's agent changed files in a worktree. */
  "worktree:changed": [worktreePath: string];
  /** A notification about a chat was clicked. */
  "chat:open": [threadId: string, teamId: string | null];
  "chat:review": [requestId: string];
  /** A chat was saved with a message to reply to: reply in it. */
  "chat:reply": [threadId: string];
  /** A chat was saved with a message of the app's that starts no reply (a command's output): show it. */
  "chat:saved": [threadId: string];
  "update:changed": [update: AppUpdate | null];
  /** Output from a worktree's shell, numbered per shell. */
  "terminal:data": [cwd: string, data: string, seq: number];
  "terminal:exit": [cwd: string];
  "browser:state": [id: string, state: BrowserState];
  /** What a browser tab's find found (browserFind). */
  "browser:found": [id: string, found: Found];
  /** A page to show in a browser tab beside a chat: its agent's, or one the user clicked for (a preview's link). */
  "browser:opened": [threadId: string, id: string, by: "user" | "agent"];
  /** A chat's agent closed a browser tab. */
  "browser:closed": [id: string];
  /** A chat's agent is using the terminal. */
  "panel:show": [panel: "terminal", threadId: string];
  /** Settings… from the menu (⌘,). */
  "settings:open": [];
  "settings:billing": [];
  /** A keyboard shortcut; `inBrowser` if the browser pane's page had focus. */
  "app:command": [command: AppCommand, inBrowser: boolean];
  /** The one-time code to enter on GitHub's page, while signing in. */
  "github:code": [code: string, url: string];
  /** How a coding agent's sign-in goes on (signInProvider): in the browser, or in a terminal shown in Settings. */
  "provider:sign-in": [id: string, way: SignInWay];
  /** What the sign-in's terminal shows. */
  "provider:sign-in-data": [data: string];
  "plugins:changed": [];
  "saved-keys:changed": [];
  /** The coding agents here changed (one signed in or out, a model's levels learned): the AI settings, read again. */
  "ai:changed": [];
  "cloud:task-changed": [taskId: string];
  /** A decision on an outgoing message. Null refreshes pending rows after reconnect. */
  "cloud:receipt-changed": [userId: string, inboxId: string | null];
  "cloud:team-limit": [limit: TeamLimit];
  /** A PR reviewer's run started or ended, or a bot changed. */
  /** The window's drag area was pressed (a bar's empty room: the press drags the window and never reaches the page). */
  "window:drag-pressed": [];
  /** Undo (`back`) or Redo picked from a menu, for the field typed in (renderer/textUndo.ts). */
  "text:undo": [back: boolean];
  /** Select All picked in a terminal, which picks its own text out (renderer/textMenu.ts). */
  "text:select-all": [];
  /** The window got the focus, or lost it (to another app's): its browser pane's page having it, it has it still. */
  "window:focus": [focused: boolean];
  /** The window went full screen, or came back from it: a Mac's has no buttons of its own there. */
  "window:full-screen": [full: boolean];
}

/**
 * The state as sent to a page: the threads it has, unchanged since, by their ids; the rest whole (main/ipc.ts). And the messages
 * of the chats it has open that changed since the version it has (`messages`), or that it hasn't read yet.
 */
export interface StateDelta extends Omit<AppState, "threads" | "messages"> {
  threads: (ThreadInfo | string)[];
  messages: Record<string, ChatMessages>;
  delta: true;
}

/** What a page has open, sent with each of its calls (main/ipc.ts): the version of each chat's messages it has (0: none yet). */
export type Holding = Record<string, number>;

/** What a page sends with each call: its id (made as it loads, so a reload starts afresh), and the chats it holds open. */
export type PageCall = { id: string; holding: Holding };

/** What the preload script gives the page (`window.bridge`): calls by name (from which page), and events. */
export interface Bridge {
  platform: string;
  dictation: boolean;
  /** The checks' (--mock-ai, VOID_PROJECT_TAB): the tab a project's page opens on, Sessions for the checks that look at its board. */
  projectTab: "sessions" | null;
  /** The home folder, shown as ~ in a path. */
  home: string;
  /** Where a file given to the page (dropped, say) is on disk; "" for one that isn't (made in the page, dragged from a page). */
  pathOf: (file: File) => string;
  /** A signed data URL for a file on disk. Only the preload can supply the path to main. */
  linkFile: (file: File) => Promise<string>;
  invoke: (method: string, args: unknown[], page: PageCall) => Promise<unknown>;
  /** A chat's messages at once (a call that waits for its answer): only for one shown in the frame it's asked for in, not read ahead. */
  readChatNow: (threadId: string) => ChatMessages | null;
  on: <E extends keyof Events>(event: E, listener: (...args: Events[E]) => void) => () => void;
}
