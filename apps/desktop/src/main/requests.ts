import { PUT_AWAY_BY_A_MESSAGE } from "../shared/newChat";
import { answersTaken, type Approval, type EnvRequest, type KeyScope, type MessagePermission, type PluginRequest, type Proposal, type QuestionRequest, type RequestAnswer, type UserRequest } from "../shared/types";
import { isClosing } from "./replies";

/**
 * What waits on the user: each request, what answers it, and the chat whose reply asked (`of`: a background agent's is shown in its
 * parent's, its `threadId`). `kept`: one a quit left, asked again as the app started (keptAsks.ts), no call waiting on it.
 */
const pending = new Map<string, { request: UserRequest; resolve: (answer: RequestAnswer) => void; of?: string; kept?: true }>();

/** Tool calls waiting for permission, an answer or a secret. */
export const pendingRequests = (): UserRequest[] => [...pending.values()].map((p) => p.request);

/** What a chat's reply waits on the user for now (its draft keeps it: replyDrafts.ts), not what a quit left it (Thread.asking). */
export const askedBy = (of: string): UserRequest[] => [...pending.values()].flatMap((p) => (p.of === of && !p.kept ? [p.request] : []));

/** The chats still asking the user what a quit left them asking, with no reply going (keptAsks.ts). */
export const keptBy = (): string[] => [...new Set([...pending.values()].flatMap((p) => (p.kept && p.of !== undefined ? [p.of] : [])))];

/** Whether what a quit left `of` asking has something a message doesn't put away (a call to allow, a key): what's sent waits in its queue (threads.ts). */
export const keptPastMessages = (of: string): boolean => [...pending.values()].some((p) => p.of === of && p.kept && !PUT_AWAY_BY_A_MESSAGE.has(p.request.kind));

/** Whether a call waits on the user: as the app quits, it's left as it is (agent/index.ts stoppable), its ask kept. */
export const waitsOnUser = (id: string): boolean => pending.has(id);

const ALLOW: Record<string, string> = {
  bash: "Allow a command",
  run_in_terminal: "Allow a command",
  start_preview: "Allow a command",
  read_file: "Allow reading a file",
  grep: "Allow a search",
  glob: "Allow a search",
  write_file: "Allow a file change",
  edit_file: "Allow a file change",
  str_replace_based_edit_tool: "Allow a file change",
  browser_upload: "Allow an upload",
  browser_open: "Allow opening a file",
  browser_navigate: "Allow opening a file",
};

/** What a proposal asks, by name (its card's question: ProposalStep). */
function proposed(request: Proposal): string {
  switch (request.kind) {
    case "session":
      return request.into === null ? `Start new session “${request.title}”?` : `Start new session “${request.title}” under “${request.into}”?`;
    case "merge":
      return request.into === null ? `Make “${request.title}” its own session?` : `Move “${request.title}” under “${request.into}”?`;
    case "trigger":
      return request.remove ? `Remove a schedule from “${request.session}”?` : `Add a schedule to “${request.session}”?`;
    case "archive":
      return `Archive “${request.title}”?`;
    case "pr-bot":
      return request.bot === null ? `Add the PR bot “${request.name}”?` : `Change the PR bot “${request.bot}”?`;
  }
}

/** A request in a few words, as its notification says it: one question, what it asks, whichever tool asked it. */
export function requestLabel(request: { kind: "approval"; tool: string } | MessagePermission | PluginRequest | QuestionRequest | Proposal | { kind: "env"; name: string }): string {
  if (request.kind === "approval") return ALLOW[request.tool] ?? "Allow a tool";
  if (request.kind === "env") return `Enter ${request.name}`;
  if (request.kind === "message") return `${request.replaces === undefined ? "Send a message" : "Replace the waiting message"} to ${request.by ? `${request.by}’s agent` : request.title}`;
  if (request.kind === "plugin") return `Connect ${request.server.title}?`;
  if (request.kind === "questions") return request.questions.length === 1 ? (request.questions[0]?.question ?? "Answer a question") : "Answer questions";
  return proposed(request);
}

/**
 * Waits for the user's answer to what `of`'s reply asks; `onChange` runs as it's asked and as it's answered. The reply stopped,
 * it's skipped (null); cut off as the app quits, it's left waiting, kept with its chat for the next start (keptAsks.ts).
 */
export function ask(request: UserRequest, signal: AbortSignal, onChange: () => void, of?: string): Promise<RequestAnswer> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(null);
    const settle = (answer: RequestAnswer) => {
      if (pending.get(request.id)?.resolve !== settle) return;
      pending.delete(request.id);
      resolve(answer);
      onChange();
    };
    pending.set(request.id, { request, resolve: settle, ...(of !== undefined && { of }) });
    signal.addEventListener("abort", () => !isClosing() && settle(null), { once: true });
    onChange();
  });
}

/** Whether the user allows the tool call; or, offered (`always`), "always": the tool from now on. */
export async function requestApproval(approval: Omit<Approval, "kind">, signal: AbortSignal, onChange: () => void, of?: string): Promise<boolean | "always"> {
  const answer = await ask({ kind: "approval", ...approval }, signal, onChange, of);
  return answer === "always" ? "always" : answer === true;
}

/** What a quit left `of` asking, asked again as the app starts: answered (as any is, `taken`), it's `answered`'s (keptAsks.ts). */
export function keep(request: UserRequest, of: string, answered: (answer: RequestAnswer) => void): void {
  const settle = (answer: RequestAnswer) => {
    if (pending.get(request.id)?.resolve !== settle) return;
    pending.delete(request.id);
    answered(answer);
  };
  pending.set(request.id, { request, resolve: settle, of, kept: true });
}

/** What a quit left `of` asking, asked no more (its Stop, a reset or an edit, the chat archived or deleted): by ID. */
export function forgetKept(of: string): string[] {
  const kept = [...pending].filter(([, p]) => p.of === of && p.kept).map(([id]) => id);
  for (const id of kept) pending.delete(id);
  return kept;
}

/** Only the user's explicit choice counts. Sharing also requires a team named on the original request. */
export function envAnswer(request: EnvRequest, answer: RequestAnswer): { value: string; scope: KeyScope } | null {
  if (typeof answer !== "object" || answer === null || !("value" in answer)) return null;
  const { value, scope } = answer;
  if (typeof value !== "string" || !value) return null;
  if (scope === "local" || (scope === "shared" && request.team?.trim())) return { value, scope };
  return null;
}

/** The answer, as the request takes it: "always" only where it was offered; a secret or answers with nothing in them skip it. */
function taken(request: UserRequest, answer: RequestAnswer): RequestAnswer {
  switch (request.kind) {
    case "approval":
      return answer === true || (answer === "always" && request.always === true) ? answer : false;
    case "env":
      return envAnswer(request, answer);
    case "plugin":
    case "message":
      return answer === true;
    // Skip's null, as a question's, apart from a message written in the chat instead (questionsAtSend's false).
    case "session":
    case "merge":
    case "trigger":
    case "archive":
    case "pr-bot":
      return answer === true || null;
    case "questions":
      return answersTaken(request.questions, answer);
  }
}

export function answerRequest(id: string, answer: RequestAnswer): void {
  const waiting = pending.get(id);
  waiting?.resolve(taken(waiting.request, answer));
}

/**
 * Capture questions, message drafts and proposals (a plugin, a session, a move, a trigger, a PR bot's change) waiting when the user sent a chat message
 * (`asked`, whether any were). Release them once that message is saved (`skip`): skipped, but with false (Skip's is null), so
 * an agent that asked is told they wrote instead (a message to allow, the other way round: false is its Reject).
 */
export function questionsAtSend(threadId: string): { asked: boolean; skip: () => void } {
  const questions = [...pending.values()].filter(({ request }) => request.threadId === threadId && PUT_AWAY_BY_A_MESSAGE.has(request.kind));
  return {
    asked: questions.length > 0,
    skip: () => {
      // A message waiting to be allowed has a no of its own (Reject), which this isn't.
      for (const { request, resolve } of questions) resolve(request.kind === "message" ? null : false);
    },
  };
}

/** The user turned asking off in a chat: every tool call waiting there to be allowed is (a review's too, shown in its task). */
export function allowWaiting(threadId: string): void {
  for (const { request, resolve } of pending.values()) {
    if (request.threadId === threadId && request.kind === "approval") resolve(true);
  }
}
