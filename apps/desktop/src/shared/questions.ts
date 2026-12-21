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

/** What a chat's reply waits on the user to say in their own words (ask_user_text): its few words, answered on a line of its card. */
export interface TextRequest {
  kind: "text";
  what: string;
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
