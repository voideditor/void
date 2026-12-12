import { hashKey, queryOptions, replaceEqualDeep, skipToken, useMutation, useQuery, useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { AgentThread, AiSettings, AppState, AppUpdate, BrowserState, ChatMode, Effort, PendingComment, Suggestion, WorktreeStatus } from "../shared/types";
import { api, on } from "./api";
import { showError } from "./ui/ErrorPopups";

export const stateKey = ["state"] as const;
const aiSettingsQuery = queryOptions({ queryKey: ["ai-settings"], queryFn: api.getAiSettings });
export const aiSettingsKey = aiSettingsQuery.queryKey;

// Draws as the data changes, with whatever else changed in the same click or answer: the query's own notice comes a task
// later, so a frame could show the rest without it (a dropped row back in its old place, a renamed row's old name).
function useDrawnWithChanges(queryKey: QueryKey) {
  const client = useQueryClient();
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const hash = hashKey(queryKey);
  useLayoutEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        if (event.type === "updated" && event.action.type === "success" && event.query.queryHash === hash) draw();
      }),
    [client, hash],
  );
}

export function useAppState(): AppState | undefined {
  useDrawnWithChanges(stateKey);
  return useQuery({ queryKey: stateKey, queryFn: () => api.getState(), structuralSharing: shareState }).data;
}

const isState = (data: unknown): data is AppState => typeof data === "object" && data !== null && "threads" in data;

// Threads compared by reference (api.ts keeps an unchanged thread the same object), not through all their messages.
function shareState(old: unknown, next: unknown): unknown {
  if (!isState(old) || !isState(next)) return next;
  const { threads: oldThreads, ...oldRest } = old;
  const { threads, ...rest } = next;
  const sharedRest = replaceEqualDeep(oldRest, rest);
  const sharedThreads = threads.length === oldThreads.length && threads.every((t, i) => t === oldThreads[i]) ? oldThreads : threads;
  return sharedRest === oldRest && sharedThreads === oldThreads ? old : { ...sharedRest, threads: sharedThreads };
}

export function useAiSettings(): AiSettings | undefined {
  useDrawnWithChanges(aiSettingsKey);
  return useQuery(aiSettingsQuery).data;
}

function useSetAiSetting<A extends unknown[]>(save: (...args: A) => Promise<AiSettings>, change: (settings: AiSettings, ...args: A) => AiSettings) {
  const client = useQueryClient();
  return useCallback(
    (...args: A) => {
      // A read already on its way has the settings from before this change.
      void client.cancelQueries({ queryKey: aiSettingsKey }, { revert: false });
      client.setQueryData(aiSettingsKey, (settings) => settings && change(settings, ...args));
      save(...args).then(
        (next) => client.setQueryData(aiSettingsKey, next),
        () => void client.invalidateQueries({ queryKey: aiSettingsKey }),
      );
    },
    [client, save, change],
  );
}

const withModel = (s: AiSettings, model: string) => ({ ...s, model });
const withEffort = (s: AiSettings, model: string, effort: Effort) => ({ ...s, efforts: { ...s.efforts, [model]: effort } });
const withFast = (s: AiSettings, model: string, on: boolean) => ({ ...s, fast: { ...s.fast, [model]: on } });
const withMode = (s: AiSettings, mode: ChatMode) => ({ ...s, mode });
const withAutoApprove = (s: AiSettings, autoApprove: boolean) => ({ ...s, autoApprove });
export const useSetDefaultModel = () => useSetAiSetting(api.setModel, withModel);
export const useSetEffort = () => useSetAiSetting(api.setEffort, withEffort);
export const useSetFast = () => useSetAiSetting(api.setFast, withFast);
export const useSetChatMode = () => useSetAiSetting(api.setChatMode, withMode);
export const useSetAutoApprove = () => useSetAiSetting(api.setAutoApprove, withAutoApprove);

export function refreshWorktree(client: QueryClient, worktree: string): void {
  const has = (data: unknown) => typeof data === "object" && data !== null && worktree in data;
  void client.invalidateQueries({ queryKey: ["status"], predicate: (query) => has(query.state.data) });
  for (const kind of ["diff", "commits", "files", "tests"]) void client.invalidateQueries({ queryKey: [kind, worktree] });
  void client.invalidateQueries({ queryKey: ["file"], predicate: (query) => String(query.queryKey[1]).startsWith(`${worktree}/`) });
}

export const fileQuery = (file: string) => queryOptions({ queryKey: ["file", file], queryFn: () => api.fileContents(file) });

// Shown once the file and its language are read, drawn at once (CodeMirror makes its view in an effect, which a sync render
// runs before the frame): no blank frame, no plain text turning colored.
export function openWhenRead(client: QueryClient, file: string, open: () => void): void {
  const language = import("./CodeEditor").then((editor) => editor.loadLanguage(file));
  void Promise.allSettled([client.prefetchQuery(fileQuery(file)), language]).finally(() => flushSync(open));
}

export const accountQuery = queryOptions({ queryKey: ["github-account"], queryFn: () => api.gitHubAccount() });
export const statusQuery = (projectId: string) => queryOptions({ queryKey: ["status", projectId], queryFn: () => api.getStatus(projectId) });
export const specFileQuery = (threadId: string) => queryOptions({ queryKey: ["spec-file", threadId], queryFn: () => api.specFile(threadId) });
export const agentThreadQuery = (thread: Pick<AgentThread, "agent" | "id">) =>
  queryOptions({
    queryKey: ["agent-thread", thread.agent, thread.id],
    queryFn: async () => ({ readAt: Date.now(), messages: await api.readAgentThread(thread.agent, thread.id) }),
    staleTime: Infinity,
  });

export function useProjectStatus(projectId: string | null): Record<string, WorktreeStatus> | undefined {
  return useQuery({ ...statusQuery(projectId ?? ""), enabled: projectId !== null, staleTime: 0, refetchInterval: 5000, refetchOnWindowFocus: true }).data;
}

export function useAppUpdate(): AppUpdate | null {
  const client = useQueryClient();
  useEffect(() => on("update:changed", (update) => client.setQueryData(["update"], update)), [client]);
  return useQuery({ queryKey: ["update"], queryFn: () => api.appUpdate() }).data ?? null;
}

const none: never[] = [];

export function useAgentThreads(projectId: string | null): AgentThread[] {
  return (
    useQuery({
      queryKey: ["agent-threads", projectId ?? ""],
      queryFn: () => api.getAgentThreads(projectId ?? ""),
      enabled: projectId !== null,
      refetchInterval: 10_000,
      refetchOnWindowFocus: true,
    }).data ?? none
  );
}

export function useBrowserState(id: string | null): BrowserState | undefined {
  return useQuery({ queryKey: ["browser", id], queryFn: id === null ? skipToken : () => api.browserState(id), staleTime: Infinity, retry: false }).data;
}

export function usePendingComments(url: string | null): PendingComment[] {
  return useQuery({ queryKey: ["pending", url], queryFn: url === null ? skipToken : () => api.pendingComments(url) }).data ?? none;
}

export function useSubmitReview(url: string | null) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => (url === null ? none : api.submitReview(url)),
    onSuccess: (left) => {
      client.setQueryData(["pending", url], left);
      void client.invalidateQueries({ queryKey: ["pr", url] });
    },
  });
}

export function useSuggestions(): Suggestion[] {
  return useQuery({ queryKey: ["suggestions"], queryFn: api.suggestProjects }).data ?? none;
}

/**
 * Makes a project of the folder at `path`, or of one the system's folder picker asks for: its ID, or null if none was made
 * (why, in an error popup; none picked, nothing). Made, it's no longer suggested.
 */
export function useAddProject(): (path?: string) => Promise<string | null> {
  const client = useQueryClient();
  return useCallback(
    (path?: string) =>
      api.addProject(path).then(
        ({ state, projectId, error }) => {
          if (error) {
            showError("Couldn’t add that folder", error);
            return null;
          }
          client.setQueryData(stateKey, state);
          const projects = new Set(state.projects.map((p) => p.path));
          client.setQueryData<Suggestion[]>(["suggestions"], (current) => current?.filter((s) => !projects.has(s.path)));
          return projectId;
        },
        (err: unknown) => {
          showError("Couldn’t add that folder", err);
          return null;
        },
      ),
    [client],
  );
}

/**
 * Shows `optimistic` at once, then the state the main process answers with, the optimistic changes still on their way laid
 * over it: an answer to an earlier change can come after a later one was shown, and mustn't undo it for a frame. Failed, the
 * state's read again.
 */
export function useUpdateState() {
  const client = useQueryClient();
  const pending = useRef(new Map<number, (state: AppState) => AppState>());
  const count = useRef(0);
  return useCallback(
    async (request: () => Promise<AppState>, optimistic?: (state: AppState) => AppState) => {
      const id = ++count.current;
      // A read already on its way has the state from before this change.
      void client.cancelQueries({ queryKey: stateKey }, { revert: false });
      if (optimistic) {
        pending.current.set(id, optimistic);
        client.setQueryData<AppState>(stateKey, (state) => state && optimistic(state));
      }
      try {
        const next = await request();
        pending.current.delete(id);
        client.setQueryData(stateKey, [...pending.current.values()].reduce((state, change) => change(state), next));
      } catch (err) {
        pending.current.delete(id);
        void client.invalidateQueries({ queryKey: stateKey });
        throw err;
      }
    },
    [client],
  );
}

const isFunction = (value: unknown): value is (...args: unknown[]) => unknown => typeof value === "function";

/** Callbacks that keep their identity, each running its latest version: memoized rows don't draw again for new closures. */
export function useStableCallbacks<T extends object>(callbacks: T): T {
  const latest = useRef(callbacks);
  latest.current = callbacks;
  const [stable] = useState(() => {
    const out = { ...callbacks };
    for (const key of Object.keys(out)) {
      Reflect.set(out, key, (...args: unknown[]) => {
        const fn: unknown = Reflect.get(latest.current, key);
        return isFunction(fn) ? fn(...args) : undefined;
      });
    }
    return out;
  });
  return stable;
}
