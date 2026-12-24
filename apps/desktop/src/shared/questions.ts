/** A question a reply asks the user, with options to pick from; they can also type their own answer. */
export interface Question {
  question: string;
  /** A short label for it, e.g. "Auth method". */
  header: string;
  options: { label: string; description?: string | undefined }[];
  /** More than one option can be picked. */
  multiSelect?: boolean | undefined;
}

export interface QuestionRequest {
  kind: "questions";
  questions: Question[];
  /** Display one simple decision as two actions and a separate reply. This does not grant permission. */
  layout?: "actions" | undefined;
}

/**
 * A new session an agent proposes (propose_session; docs/design.md, Asks): its name, its own session's (`into`), what it's to be
 * asked, and why. Made, a new tab of the agent's session, only as the user starts it.
 */
export interface SessionProposal {
  kind: "session";
  title: string;
  into: string;
  prompt: string;
  reason: string;
}

/**
 * Another of the user's sessions an agent proposes moving under its own (propose_session_move): its name, its own's (`into`), how
 * many of its chats become tabs here, and why. Moved only as the user moves it.
 */
export interface MergeProposal {
  kind: "merge";
  title: string;
  into: string;
  chats: number;
  reason: string;
}

/** Their answers to `questions`, as they're taken: each one given, trimmed and cut to 4,000 characters, by its question; none, null. */
export function answersTaken(questions: Pick<Question, "question">[], answer: unknown): Record<string, string> | null {
  if (typeof answer !== "object" || answer === null) return null;
  const given: Partial<Record<string, unknown>> = { ...answer };
  const answers = Object.fromEntries(
    questions.flatMap(({ question }) => {
      const value = given[question];
      const text = typeof value === "string" && value.trim();
      return text ? [[question, text.slice(0, 4000)]] : [];
    }),
  );
  return Object.keys(answers).length > 0 ? answers : null;
}

/** The first option is primary. Use the same test on new calls and questions restored from a saved chat. */
export function isActionQuestion({ layout, questions }: Pick<QuestionRequest, "layout" | "questions">): boolean {
  const [q] = questions;
  if (layout !== "actions" || questions.length !== 1 || typeof q?.question !== "string" || !q.question.trim() || q.multiSelect) return false;
  if (!Array.isArray(q.options) || q.options.length !== 2) return false;
  const labels = new Set<string>();
  for (const option of q.options) {
    if (typeof option.label !== "string" || !option.label.trim() || /[\r\n\u2028\u2029]/u.test(option.label) || option.description !== undefined) return false;
    labels.add(option.label.trim().toLowerCase());
  }
  return labels.size === 2;
}
