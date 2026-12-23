import { answersTaken, replyTaken, type Approval, type EnvRequest, type KeyScope, type MergeProposal, type MessagePermission, type PluginRequest, type QuestionRequest, type RequestAnswer, type SessionProposal, type TextRequest, type UserRequest } from "../shared/types";

const pending = new Map<string, { request: UserRequest; resolve: (answer: RequestAnswer) => void }>();

/** Tool calls waiting for permission, an answer or a secret. */
export const pendingRequests = (): UserRequest[] => [...pending.values()].map((p) => p.request);

const ALLOW: Record<string, string> = {
  bash: "Allow a command",
  run_in_terminal: "Allow a command",
  start_preview: "Allow a command",
  write_file: "Allow a file change",
  edit_file: "Allow a file change",
  str_replace_based_edit_tool: "Allow a file change",
  browser_upload: "Allow an upload",
};

/** A request in a few words, as its notification says it: a text question, what it waits for. */
export function requestLabel(request: { kind: "approval"; tool: string } | MessagePermission | PluginRequest | QuestionRequest | TextRequest | SessionProposal | MergeProposal | { kind: "env"; name: string }): string {
  switch (request.kind) {
    case "text":
      return request.what;
    case "approval":
      return ALLOW[request.tool] ?? "Allow a tool";
    case "env":
      return `Enter ${request.name}`;
    case "message":
      return `Send a message to ${request.by}’s agent`;
    case "plugin":
      return `Connect ${request.server.title}?`;
    case "questions":
      return request.questions.length === 1 ? "Answer a question" : "Answer questions";
    case "session":
      return `Start “${request.title}” under this session?`;
    case "merge":
      return `Move “${request.title}” under this session?`;
  }
}

/** Waits for the user's answer; `onChange` runs as it's asked and as it's answered. The reply stopped, it's skipped (null). */
export function ask(request: UserRequest, signal: AbortSignal, onChange: () => void): Promise<RequestAnswer> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(null);
    const settle = (answer: RequestAnswer) => {
      if (pending.get(request.id)?.resolve !== settle) return;
      pending.delete(request.id);
      resolve(answer);
      onChange();
    };
    pending.set(request.id, { request, resolve: settle });
    signal.addEventListener("abort", () => settle(null), { once: true });
    onChange();
  });
}

/** Whether the user allows the tool call; or, offered (`always`), "always": the tool from now on. */
export async function requestApproval(approval: Omit<Approval, "kind">, signal: AbortSignal, onChange: () => void): Promise<boolean | "always"> {
  const answer = await ask({ kind: "approval", ...approval }, signal, onChange);
  return answer === "always" ? "always" : answer === true;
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
      return answer === true || null;
    case "text":
      return replyTaken(answer);
    case "questions":
      return answersTaken(request.questions, answer);
  }
}

export function answerRequest(id: string, answer: RequestAnswer): void {
  const waiting = pending.get(id);
  waiting?.resolve(taken(waiting.request, answer));
}

/** What a message the user sends in a chat skips there: its questions, message drafts and proposals (a plugin, a session, a merge). */
const SKIPPED_BY_SENDING: ReadonlySet<UserRequest["kind"]> = new Set(["questions", "text", "message", "plugin", "session", "merge"]);

/**
 * Capture questions, message drafts and proposals waiting when the user sent a chat message. Release them once that
 * message is saved: skipped, but with false (Skip's is null), so an agent that asked is told they wrote instead.
 */
export function questionsAtSend(threadId: string): () => void {
  const questions = [...pending.values()].filter(({ request }) => request.threadId === threadId && SKIPPED_BY_SENDING.has(request.kind));
  return () => {
    for (const question of questions) question.resolve(false);
  };
}

/** The user turned asking off in a chat: every tool call waiting there to be allowed is (a review's too, shown in its task). */
export function allowWaiting(threadId: string): void {
  for (const { request, resolve } of pending.values()) {
    if (request.threadId === threadId && request.kind === "approval") resolve(true);
  }
}
