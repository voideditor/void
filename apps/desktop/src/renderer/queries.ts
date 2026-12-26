import { hashKey, notifyManager, QueryClient, queryOptions, replaceEqualDeep, skipToken, useMutation, useQuery, type QueryKey } from "@tanstack/react-query";
import { useCallback, useInsertionEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { changedSettings, firstModel, onAnotherAccount, withSettings, type SettingsChange } from "../shared/chatSettings";
import { sendingAtOnce } from "../shared/newChat";
import { withChange } from "../shared/bots";
import { shareNext } from "../shared/shareNext";
import type { AgentThread, AiSettings, AppState, AppUpdate, BotChange, BrowserState, Effort, PendingComment, ProjectDestination, ProjectSetup, RequestAnswer, Suggestion, TeamProjectLink, ThreadInfo, WorktreeStatus } from "../shared/types";
import { api, errorMessage } from "./api";
import type * as CodeEditor from "./CodeEditor";
import { readKnown } from "./diff/read";
import { heldMessages, useMaking, withMaking } from "./making";
import { report, showError } from "./ui/ErrorPopups";

// Data only changes through the app's own calls, which update the cache; git status polls. Kept, not dropped once unseen
// for a while: shown again, it's there at once, not read again from nothing.
// Every change to what's shown drawn in the frame it's made (a Stop's, a reset's, a send's), not a timer's tick later.
notifyManager.setScheduler(queueMicrotask);
export const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: false, refetchOnWindowFocus: false } } });

export const stateKey = ["state"] as const;
/** AI settings shown since the window opened: each change as it's made, and each answer (showAiSettings). */
let aiShown = 0;
/**
 * A read begun before the AI settings shown last has them from before: landing after, it would undo them till the next read
 * (a provider just removed back in the model menu, its model picked). It answers with those shown instead.
 */
export const aiSettingsQuery = queryOptions({
  queryKey: ["ai-settings"],
  queryFn: async (): Promise<AiSettings> => {
    const asked = aiShown;
    const read = await api.getAiSettings();
    return asked === aiShown ? read : (queryClient.getQueryData(aiSettingsKey) ?? read);
  },
});
export const aiSettingsKey = aiSettingsQuery.queryKey;

// Draws as the data changes, with whatever else changed in the same click or answer: the query's own notice comes a task
// later, so a frame could show the rest without it (a dropped row back in its old place, a renamed row's old name), or a
// click as if it did nothing (a setting's switch as it was).
export function useDrawnWithChanges(queryKey: QueryKey) {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const hash = hashKey(queryKey);
  useLayoutEffect(
    () =>
      queryClient.getQueryCache().subscribe((event) => {
        if (event.type === "updated" && event.action.type === "success" && event.query.queryHash === hash) draw();
      }),
    [hash],
  );
}

/** The team shown's chats alone (each's the team it was made in): every board, the sidebar and a task's page show those. */
const ofTeam = (state: AppState): AppState => ({ ...state, threads: state.threads.filter((t) => (t.teamId ?? null) === state.cloud.currentTeam) });

/** The state, the chats being made in it as they'll be saved, and without the worktrees being deleted (making.ts). */
export function useAppState(): AppState | undefined {
  useDrawnWithChanges(stateKey);
  const making = useMaking();
  const { data: state, isLoadingError, error } = useQuery({ queryKey: stateKey, queryFn: () => api.getState().then(withPending), structuralSharing: shareState, select: ofTeam });
  // Only a failed read with nothing usable to show belongs at the app boundary. Keep the last board on a failed refresh.
  if (isLoadingError) throw error;
  return useMemo(() => state && withMaking(state, making), [state, making]);
}

const isState = (data: unknown): data is AppState => typeof data === "object" && data !== null && "threads" in data;

/** The same record, by reference, entry by entry: the messages held, each the same object while it's unchanged (api.ts). */
const sameEntries = <T>(a: Readonly<Record<string, T>> | undefined, b: Readonly<Record<string, T>> | undefined) =>
  a === b || (!!a && !!b && Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([id, value]) => b[id] === value));

// Threads and messages compared by reference (api.ts keeps an unchanged one the same object), never through all their messages.
function shareState(old: unknown, next: unknown): unknown {
  if (!isState(old) || !isState(next)) return next;
  const { threads: oldThreads, messages: oldMessages, ...oldRest } = old;
  const { threads, messages, ...rest } = next;
  const sharedRest = replaceEqualDeep(oldRest, rest);
  const sharedThreads = threads.length === oldThreads.length && threads.every((t, i) => t === oldThreads[i]) ? oldThreads : threads;
  const sharedMessages = sameEntries(messages, oldMessages) ? oldMessages : messages;
  if (sharedRest === oldRest && sharedThreads === oldThreads && sharedMessages === oldMessages) return old;
  return { ...sharedRest, threads: sharedThreads, ...(sharedMessages && { messages: sharedMessages }) };
}

export function useAiSettings(): AiSettings | undefined {
  useDrawnWithChanges(aiSettingsKey);
  return useQuery(aiSettingsQuery).data;
}

/** AI settings shown: as an answer has them (a provider connected), or changed (a function of those shown). */
export function showAiSettings(next: AiSettings | ((settings: AiSettings) => AiSettings)): void {
  aiShown++;
  queryClient.setQueryData(aiSettingsKey, (settings) => (typeof next === "function" ? settings && next(settings) : next));
}

/** AI settings changes made so far: an earlier one's answer, coming once a later one's shown, would undo the later one a moment. */
let aiChanges = 0;

/**
 * An AI setting changed: shown at once (useAiSettings draws it with the click), then saved, and the answer shown, unless a
 * later change has been shown since (its answer, after, has this one in it too: saves go one at a time). Failed, it says
 * so, and the settings are read again.
 */
const aiSetting =
  <A extends unknown[]>(save: (...args: A) => Promise<AiSettings>, change: (settings: AiSettings, ...args: A) => AiSettings) =>
  (...args: A) => {
    const made = ++aiChanges;
    showAiSettings((settings) => change(settings, ...args));
    save(...args).then(
      (next) => {
        if (made === aiChanges) showAiSettings(next);
      },
      (err: unknown) => {
        showError("Couldn’t save the change", err);
        void queryClient.invalidateQueries({ queryKey: aiSettingsKey });
      },
    );
  };

export const setDefaultModel = aiSetting(api.setModel, (s, model: string) => ({ ...s, model }));
export const setEffort = aiSetting(api.setEffort, (s, model: string, effort: Effort) => ({ ...s, efforts: { ...s.efforts, [model]: effort } }));
export const setFast = aiSetting(api.setFast, (s, model: string, on: boolean) => ({ ...s, fast: { ...s.fast, [model]: on } }));
export const setAutoApprove = aiSetting(api.setAutoApprove, (s, autoApprove: boolean) => ({ ...s, autoApprove }));
/**
 * A provider removed (Settings › Providers): gone at once, and its models, the defaults as the answer will have them
 * (main/ai.ts): one that was among them, new tasks' (and the chats' from before each had its own) the first model left, a
 * side chat's new tasks'.
 */
export const removeProvider = aiSetting(api.disconnectProvider, (s, id: string) => {
  const models = s.models.filter((m) => m.provider !== id);
  const offered = (model: string | null) => (models.find((m) => m.id === model) ?? onAnotherAccount(models, model))?.id ?? null;
  const first = firstModel(models)?.id ?? null;
  const model = offered(s.model) ?? first;
  return { ...s, providers: s.providers.filter((p) => p.id !== id), models, model, side: { ...s.side, model: offered(s.side.model) ?? model }, before: { ...s.before, model: offered(s.before.model) ?? first } };
});

/**
 * A project's status read again, an agent's tools having changed a worktree of it: once more after the read under way, not in
 * its place. Agents at work change one every couple of seconds, and each dropping the read before it, few were ever shown.
 */
const statusAgain = shareNext((projectId: unknown) => queryClient.invalidateQueries({ queryKey: ["status", projectId] }));

export function refreshWorktree(client: QueryClient, worktree: string): void {
  const has = (data: unknown) => typeof data === "object" && data !== null && worktree in data;
  for (const query of client.getQueryCache().findAll({ queryKey: ["status"], predicate: (query) => has(query.state.data) })) void statusAgain(query.queryKey[1]);
  for (const kind of ["diff", "commits", "files", "tests"]) void client.invalidateQueries({ queryKey: [kind, worktree] });
  void client.invalidateQueries({ queryKey: ["file"], predicate: (query) => String(query.queryKey[1]).startsWith(`${worktree}/`) });
}

export const fileQuery = (file: string) => queryOptions({ queryKey: ["file", file], queryFn: () => api.fileContents(file) });

/** A worktree's files, as the Files tab's tree lists them. */
export const filesQuery = (cwd: string) => queryOptions({ queryKey: ["files", cwd], queryFn: () => api.listFiles(cwd) });

/**
 * The project's newest pull requests (none without a project): the PR tab lists some, read before it's drawn (Panes.tsx); a
 * teammate's task's row finds its own in them (useTeammatePrs).
 */
export const prsQuery = (projectId: string | null) => queryOptions({ queryKey: ["prs", projectId], queryFn: () => (projectId === null ? [] : api.listPullRequests(projectId)) });

/** A pull request and its diff's files, read in the worker. */
export async function readWithFiles(ref: string, projectId: string | null) {
  const pr = await api.getPullRequest(ref, projectId);
  await readKnown(pr.diff);
  return pr;
}

/** A pull request's page, as its tab shows it: its files read with it, so it's drawn whole. */
export const prQuery = (url: string, projectId: string | null) =>
  queryOptions({
    queryKey: ["pr", url],
    queryFn: () => readWithFiles(url, projectId),
    staleTime: 30_000,
  });
/** A pull request read as what opens it is reached (pointed at, or by the keyboard). */
export const readPr = (url: string, projectId: string | null) => queryClient.ensureQueryData({ ...prQuery(url, projectId), revalidateIfStale: true });

/**
 * Keep the choice in place until we can draw the whole result. A slow read marks only the item picked. Picking
 * something else or dismissing its menu leaves the read in the cache without opening it later.
 */
export function useReadChoice() {
  const [loading, setLoading] = useState<string | null>(null);
  const current = useRef<number | null>(null);
  const cancel = useCallback(() => {
    if (current.current === null) return;
    window.clearTimeout(current.current);
    current.current = null;
    setLoading(null);
  }, []);
  useLayoutEffect(() => () => {
    if (current.current !== null) window.clearTimeout(current.current);
    current.current = null;
  }, []);
  const pick = (key: string, reading: Promise<unknown>, open: () => void) => {
    cancel();
    const timer = window.setTimeout(() => setLoading(key), 400);
    current.current = timer;
    void reading.then(
      () => {
        if (current.current !== timer) return;
        flushSync(() => {
          cancel();
          open();
        });
      },
      (err: unknown) => {
        if (current.current !== timer) return;
        cancel();
        report(err);
      },
    );
  };
  return { loading, pick, cancel };
}

/** A menu closes in the same frame as the chosen page appears. */
export function useReadMenu() {
  const [open, setOpen] = useState(false);
  const choice = useReadChoice();
  const onOpenChange = (next: boolean) => {
    choice.cancel();
    setOpen(next);
  };
  const entry = (key: string, read: () => Promise<unknown>, show: () => void) => ({
    keep: true,
    read: () => void read().catch(() => {}),
    run: () => choice.pick(key, read(), () => {
      setOpen(false);
      show();
    }),
  });
  return { menu: { open, onOpenChange }, entry, loading: choice.loading };
}

/**
 * The editor's module (CodeMirror, its languages), once it's loaded kept here: what's read already is then there at once, in
 * the click that opens a file (an import's answer, even of a module loaded, comes a task or two after: a frame late).
 */
let editorModule: typeof CodeEditor | null = null;
const codeEditor = async () => (editorModule ??= await import("./CodeEditor"));

/**
 * What a file opened shows: the file, its language, and the files of the worktree whose Files tab it opens in (`cwd`, its tree
 * beside it). Read as what opens it is reached (pointed at, or by the keyboard), it opens in the frame it's clicked in.
 */
export function readFile(client: QueryClient, file: string, cwd: string | null = null): Promise<unknown> {
  const language = codeEditor().then((editor) => editor.loadLanguage(file));
  const tree = cwd === null ? [] : [client.prefetchQuery(filesQuery(cwd))];
  return Promise.allSettled([client.prefetchQuery(fileQuery(file)), language, ...tree]);
}

// Shown once it's read (readFile), drawn at once (CodeMirror makes its view in an effect, which a sync render runs before the
// frame): no blank frame, no plain text turning colored, no tree coming in after. Not read in 150 ms, it shows saying it's reading.
export function openWhenRead(client: QueryClient, file: string, open: () => void, cwd: string | null = null): void {
  void Promise.race([readFile(client, file, cwd), new Promise((wait) => setTimeout(wait, 150))]).finally(() => flushSync(open));
}

export const accountQuery = queryOptions({ queryKey: ["github-account"], queryFn: () => api.gitHubAccount() });
/** The GitHub account linked to the Void account (PR reviewers go by it): its login, or null. */
export const linkedQuery = queryOptions({ queryKey: ["github-linked"], queryFn: () => api.gitHubLinked() });
/** Who a chat made now is made by (main/origin.ts): read as the window opens, so a chat sent shows as it'll be saved. */
export const chatOriginQuery = queryOptions({ queryKey: ["chat-origin"], queryFn: () => api.chatOrigin(), staleTime: 0 });
/**
 * How often a project's git status is read again while it's shown (its board, a task's page), a git command or more for each
 * of its worktrees. Read since, it's fresh: shown again meanwhile (another of a task's tabs, its board again), it isn't read again.
 */
export const STATUS_EVERY = 5000;
export const statusQuery = (projectId: string) => queryOptions({ queryKey: ["status", projectId], queryFn: () => api.getStatus(projectId, statusFocus.get(projectId)), staleTime: STATUS_EVERY });

/**
 * The worktrees a task's page shows (its own, its agents' branches'), by project: read afresh each time its project's status
 * is; the project's others as read in the last 30 s, unless a commit's moved (main/status.ts). Its board reads them all.
 */
const statusFocus = new Map<string, string[]>();

export function useStatusFocus(projectId: string | null, worktrees: readonly (string | null)[]): void {
  const key = worktrees.filter((w): w is string => !!w).join("\0");
  useLayoutEffect(() => {
    if (!projectId || !key) return;
    statusFocus.set(projectId, key.split("\0"));
    return () => {
      if (statusFocus.get(projectId)?.join("\0") === key) statusFocus.delete(projectId);
    };
  }, [projectId, key]);
}
export const agentThreadQuery = (thread: Pick<AgentThread, "agent" | "id">) =>
  queryOptions({
    queryKey: ["agent-thread", thread.agent, thread.id],
    queryFn: async () => ({ readAt: Date.now(), messages: await api.readAgentThread(thread.agent, thread.id) }),
    staleTime: Infinity,
  });

export function useProjectStatus(projectId: string | null): Record<string, WorktreeStatus> | undefined {
  return useQuery({ ...statusQuery(projectId ?? ""), enabled: projectId !== null, refetchInterval: STATUS_EVERY, refetchOnWindowFocus: true }).data;
}

export function useAppUpdate(): AppUpdate | null {
  return useQuery({ queryKey: ["update"], queryFn: () => api.appUpdate() }).data ?? null;
}

/** Where a newer version is, in words: downloading (how much of it), being prepared (a Mac), or ready. */
export function updateStatus({ version, downloaded, progress, preparing }: AppUpdate): string {
  if (downloaded) return `${version} is ready`;
  if (preparing) return `Preparing ${version}…`;
  return `Downloading ${version}…${progress === undefined ? "" : ` ${progress}%`}`;
}

const none: never[] = [];

export const agentThreadsQuery = (projectId: string) => queryOptions({ queryKey: ["agent-threads", projectId], queryFn: () => api.getAgentThreads(projectId) });

export function useAgentThreads(projectId: string | null): AgentThread[] {
  return useQuery({ ...agentThreadsQuery(projectId ?? ""), enabled: projectId !== null, refetchInterval: 10_000, refetchOnWindowFocus: true }).data ?? none;
}

export function useBrowserState(id: string | null): BrowserState | undefined {
  return useQuery({ queryKey: ["browser", id], queryFn: id === null ? skipToken : () => api.browserState(id), staleTime: Infinity, retry: false }).data;
}

export function usePendingComments(url: string | null): PendingComment[] {
  return useQuery({ queryKey: ["pending", url], queryFn: url === null ? skipToken : () => api.pendingComments(url) }).data ?? none;
}

export function useSubmitReview(url: string | null) {
  return useMutation({
    mutationFn: async () => (url === null ? none : api.submitReview(url)),
    onSuccess: (left) => {
      queryClient.setQueryData(["pending", url], left);
      void queryClient.invalidateQueries({ queryKey: ["pr", url] });
    },
  });
}

export function useSuggestions(): Suggestion[] {
  return useQuery({ queryKey: ["suggestions"], queryFn: api.suggestProjects }).data ?? none;
}

const pending = new Map<number, (state: AppState) => AppState>();
let asked = 0;

/**
 * A state the main process sent, the changes shown before it has them still laid over it (updateState): a read as one's on
 * its way (a reset waiting for its agent to end its turn, say) mustn't undo it for a while.
 */
export const withPending = (state: AppState): AppState => [...pending.values()].reduce((next, change) => change(next), state);
/** A state the main process answered with, shown: the changes still on their way laid over it (withPending), never lost to it. */
export const putState = (next: AppState): void => void queryClient.setQueryData(stateKey, withPending(next));

/**
 * Makes a project of the folder at `path`, or of one the system's folder picker asks for: its ID, or null if none was made
 * (why, in an error popup; none picked, nothing). Made, it's no longer suggested.
 */
export const addProject = (path?: string, confirmed?: ProjectDestination): Promise<string | null> =>
  api.addProject(path, confirmed).then(
    ({ state, projectId, error }) => {
      if (error) {
        showError("Couldn’t add that folder", error);
        return null;
      }
      putState(state);
      const projects = new Set(state.projects.map((p) => p.path));
      queryClient.setQueryData<Suggestion[]>(["suggestions"], (current) => current?.filter((s) => !projects.has(s.path)));
      return projectId;
    },
    (err: unknown) => {
      showError("Couldn’t add that folder", err);
      return null;
    },
  );

/**
 * Shows `optimistic` at once, then the state the main process answers with, the optimistic changes still on their way laid
 * over it: an answer to an earlier change can come after a later one was shown, and mustn't undo it for a frame. Failed, the
 * state's read again.
 */
export async function updateState(request: () => Promise<AppState>, optimistic?: (state: AppState) => AppState): Promise<void> {
  const id = ++asked;
  // A read already on its way has the state from before this change.
  void queryClient.cancelQueries({ queryKey: stateKey }, { revert: false });
  if (optimistic) {
    pending.set(id, optimistic);
    queryClient.setQueryData<AppState>(stateKey, (state) => state && optimistic(state));
  }
  try {
    const next = await request();
    pending.delete(id);
    putState(next);
  } catch (err) {
    pending.delete(id);
    void queryClient.invalidateQueries({ queryKey: stateKey });
    throw err;
  }
}

export const useUpdateState = () => updateState;

/** A change shown at once (`optimistic`), then saved; failed, it says so. */
export const save = (request: () => Promise<AppState>, optimistic?: (state: AppState) => AppState) => void updateState(request, optimistic).catch(report);

/**
 * Stop, just asked of the main process for the chat `id`: shown stopping at once (AppState.stopping), then as a read after
 * it has it (calls are answered in turn), not one begun before.
 */
export const showStopping = (id: string) => save(() => api.getState(), (s) => (s.stopping.includes(id) ? s : { ...s, stopping: [...s.stopping, id] }));

/** A message sent as the chat `id`'s stopped reply ends: its turn's next, shown going on at once (main/threads.ts send). */
export const goingOn = (id: string) => (s: AppState): AppState => (s.stopping.includes(id) ? { ...s, stopping: s.stopping.filter((x) => x !== id) } : s);

/**
 * The user's queued messages `ids` in the chat `id` sent now, into the reply going (main/queues.ts); or as it's stopped (`stop`,
 * the user's Stop: chatEditing.ts stopOrReset), taking none of them in, they're the next turn. Shown so from the frame it's
 * asked, not once the main process has them.
 */
export const sendQueued = (id: string, ids: readonly string[], stop = false) => {
  const sent = new Set(ids);
  const shown = (s: AppState): AppState => {
    const held = heldMessages(s, id);
    if (!held?.steers?.some((x) => sent.has(x.id) && !x.sending)) return s;
    return { ...s, ...(stop && { steering: s.steering.filter((x) => x !== id) }), messages: { ...s.messages, [id]: { ...held, steers: sendingAtOnce(held.steers, sent) } } };
  };
  return updateState(() => api.sendQueued(id, [...ids], stop).then(() => api.getState()), shown);
};

export const editThread = (id: string, request: () => Promise<AppState>, change: (thread: ThreadInfo) => ThreadInfo) =>
  save(request, (s) => ({ ...s, threads: s.threads.map((t) => (t.id === id ? change(t) : t)) }));

/**
 * A chat's own settings changed by its pickers: shown at once, as the main process makes them (shared/chatSettings.ts), then
 * saved; the latest new chats start with read again after, as the change made them its kind's.
 */
export function changeSettings(id: string, change: SettingsChange): void {
  const ai = queryClient.getQueryData(aiSettingsKey);
  const shown = (t: ThreadInfo): ThreadInfo => {
    try {
      return ai ? withSettings(t, changedSettings(t, ai, change)) : t;
    } catch {
      return t;
    }
  };
  const request = () => api.setChatSettings(id, change).finally(() => void queryClient.invalidateQueries({ queryKey: aiSettingsKey }));
  editThread(id, request, shown);
}

const unseen = ({ seenAt: _, ...thread }: ThreadInfo): ThreadInfo => thread;

/** Mark as unread: chats (`ids`) as if never shown, their tabs' blue dots back at once, so their rows', then saved. */
export const markUnread = (ids: readonly string[]) => save(() => api.setUnseen([...ids]), (s) => ({ ...s, threads: s.threads.map((t) => (ids.includes(t.id) ? unseen(t) : t)) }));

/** Chats seen now, one after another: the state as the last left it. */
const seeAll = (ids: readonly string[]) => ids.reduce<Promise<AppState | null>>((before, id) => before.then(() => api.setSeen(id)), Promise.resolve(null)).then((state) => state ?? api.getState());

/** Mark as read: chats (`ids`) seen now, their blue dots gone at once, then saved. */
export const markRead = (ids: readonly string[]) => save(() => seeAll(ids), (s) => ({ ...s, threads: s.threads.map((t) => (ids.includes(t.id) ? { ...t, seenAt: Date.now() } : t)) }));

export const renameThread = (threadId: string, title: string | null) => {
  if (title) editThread(threadId, () => api.renameThread(threadId, title), (t) => ({ ...t, title }));
};

/** A review bot's model, and that model's effort and fast mode, picked on its page: saved, shown as they're picked. */
export const setReviewerSettings = (id: string, settings: { model: string; effort?: Effort | undefined; fast?: boolean | undefined }) =>
  save(
    () => api.setRepoReviewerSettings(id, settings),
    (s) => ({
      ...s,
      repoReviewers: s.repoReviewers.map((r) => {
        if (r.id !== id) return r;
        const { model: _model, effort: _effort, fast: _fast, ...rest } = r;
        return { ...rest, model: settings.model, ...(settings.effort && { effort: settings.effort }), ...(settings.fast && { fast: true as const }) };
      }),
    }),
  );

/** Show the selected target immediately. Null follows the project's default branch. */
export const setReviewerMergeInto = (id: string, branch: string | null) =>
  save(
    () => api.setRepoReviewerMergeInto(id, branch),
    (s) => ({
      ...s,
      repoReviewers: s.repoReviewers.map((r) => {
        if (r.id !== id) return r;
        const { mergeInto: _, ...rest } = r;
        return branch ? { ...rest, mergeInto: branch } : rest;
      }),
    }),
  );

export const renameProject = (projectId: string, name: string) =>
  save(() => api.renameProject(projectId, name), (s) => ({ ...s, projects: s.projects.map((p) => (p.id === projectId ? { ...p, name } : p)) }));

export const reorderProjects = (ids: string[]) =>
  save(() => api.reorder("project", null, ids), (s) => ({ ...s, projects: [...s.projects].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)) }));

/** A recurring task taken out (its row's Repeats › Never): gone at once, then saved. */
export const removeRecurring = (id: string) => save(() => api.deleteRecurring(id), (s) => ({ ...s, recurring: s.recurring.filter((r) => r.id !== id) }));

/** A bot changed in its settings or on its row: shown at once, then saved. A schedule's next time is the main process's to say. */
export const changeBot = (id: string, change: BotChange) => save(() => api.changeBot(id, change), (s) => ({ ...s, bots: s.bots.map((b) => (b.id === id ? withChange(b, change) : b)) }));

export const unarchive = (threadId: string) => save(() => api.archiveThread(threadId, false));
export const restoreWorktree = (projectId: string, worktreePath: string) => save(() => api.archiveWorktree(projectId, worktreePath, false));
export const answer = (id: string, value: RequestAnswer) => void api.answerRequest(id, value).catch(report);
/** Resolve the exact project selected in Team settings, even if this checkout belongs to several teams. */
export async function settingsProject(cloud: AppState["cloud"], teamId: string | null, link: TeamProjectLink) {
  const account = cloud.me?.id;
  if (teamId && teamId !== cloud.currentTeam) {
    await api.switchTeam(teamId);
    await queryClient.invalidateQueries({ queryKey: stateKey });
  }
  const state = queryClient.getQueryData<AppState>(stateKey);
  if (!state || state.cloud.currentTeam !== teamId || state.cloud.me?.id !== account) throw new Error("The account or team changed. Try again.");
  const target = link.teamScope;
  const project = state.projects.find((p) => target
    ? p.teamScope?.projectId === target.projectId && p.teamScope.teamId === teamId && p.teamScope.userId === target.userId
    : !p.teamScope && p.id === link.id);
  if (!project) throw new Error("The project changed. Try again.");
  return project;
}

export const switchTeam = (teamId: string) => api.switchTeam(teamId).then(() => queryClient.invalidateQueries({ queryKey: stateKey }), report);

/** A new checkout can have different worktrees and agent histories, even when the project id stays the same. */
function folderChanged(projectId: string) {
  void queryClient.invalidateQueries(statusQuery(projectId));
  void queryClient.invalidateQueries(agentThreadsQuery(projectId));
}

/**
 * Set up or reconnect a project. Returns its local id, or null on cancellation or error.
 */
export const setUpProject = (projectId: string, how: ProjectSetup, folder: string | undefined, confirmed: ProjectDestination): Promise<string | null> =>
  api.setUpProject(projectId, how, folder, confirmed).then(
    ({ state, projectId: here, error }) => {
      putState(state);
      if (here) folderChanged(here);
      if (error) showError("Couldn’t use that folder", error);
      return here;
    },
    (err: unknown) => {
      showError("Couldn’t set up the project", err);
      return null;
    },
  );

/** Its settings' Add folder…, for a team's project not on this computer: set up by the folder chosen; why it can't be, if it can't. */
export const setUpFolder = (projectId: string, path?: string): Promise<string | undefined> =>
  api.setUpProject(projectId, "folder", path).then(({ state, projectId: here, error }) => {
    putState(state);
    if (here) folderChanged(here);
    return error;
  }, errorMessage);

/** A project's folder set, or unset: resolves to why it can't be, if it can't. */
export async function setProjectFolder(projectId: string, path?: string | null): Promise<string | undefined> {
  const { state: next, error } = await api.setProjectFolder(projectId, path);
  putState(next);
  if (!error) folderChanged(projectId);
  return error;
}

const isFunction = (value: unknown): value is (...args: unknown[]) => unknown => typeof value === "function";

function stableCallbacks<T extends object>(callbacks: T) {
  let latest = callbacks;
  const stable = { ...callbacks };
  for (const key of Object.keys(stable)) {
    Reflect.set(stable, key, (...args: unknown[]) => {
      const fn: unknown = Reflect.get(latest, key);
      return isFunction(fn) ? fn(...args) : undefined;
    });
  }
  return { stable, update: (next: T) => void (latest = next) };
}

/** Callbacks that keep their identity, each running its latest version: memoized rows don't draw again for new closures. */
export function useStableCallbacks<T extends object>(callbacks: T): T {
  const [{ stable, update }] = useState(() => stableCallbacks(callbacks));
  // Before any effect runs, so each sees the version drawn with it.
  useInsertionEffect(() => update(callbacks));
  return stable;
}
