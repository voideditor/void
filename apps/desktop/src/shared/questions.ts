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
 * A session an agent would start for the user (start_session; docs/design.md, Asks): its name, where it goes (`into`, another session's
 * name; none, null: one of its own), its first message, what sends it messages from then on, and why. Made only as the user starts it.
 */
export interface SessionProposal {
  kind: "session";
  title: string;
  into: string | null;
  prompt: string;
  trigger?: NewTrigger;
  reason: string;
}

/**
 * A session an agent would move (move_session): its name, where to (`into`; none, null: out, a session of its own), how many chats go,
 * and why. Moved only as the user moves it.
 */
export interface MergeProposal {
  kind: "merge";
  title: string;
  into: string | null;
  chats: number;
  reason: string;
}

/** A trigger an agent would add to another session (add_trigger), or take off it (`remove`: remove_trigger), only as the user says so. */
export interface TriggerProposal {
  kind: "trigger";
  /** The session's name. */
  session: string;
  trigger: NewTrigger;
  remove?: true;
  reason: string;
}

/** Another session an agent would archive (archive_agent), with those under it (how many: `under`), only as the user does. */
export interface ArchiveProposal {
  kind: "archive";
  title: string;
  under: number;
  reason: string;
}

/** A change an agent would make to one of its project's PR bots (edit_pr_bot), or a new one (`bot` null: create_pr_bot): made only as the user saves it. */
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

/** What an agent asks the user before doing, on a card each: outside its own session and those under it (agent/reach.ts), and to a PR bot. */
export type Proposal = SessionProposal | MergeProposal | TriggerProposal | ArchiveProposal | PrBotProposal;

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
