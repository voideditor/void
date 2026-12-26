import type { NewTrigger, PrRule } from "./triggers";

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

/** A trigger an agent proposes for its own session (propose_trigger): added only as the user adds it. */
export interface TriggerProposal {
  kind: "trigger";
  trigger: NewTrigger;
  reason: string;
}

/** A change an agent proposes to one of its project's PR bots (propose_pr_bot_edit), or a new one (`bot` null): made only as the user saves it. */
export interface PrBotProposal {
  kind: "pr-bot";
  bot: string | null;
  name: string;
  instructions?: string;
  rule?: PrRule;
  /** It's the team's, so it's changed for everyone. */
  shared?: true;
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
