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
  /** Set by the app when the first option authorizes a command. A typed answer is always feedback. */
  confirm?: true | "create_pr" | "merge_pr";
}

/** Only one question with two distinct choices can authorize a command. */
export function isConfirmation({ confirm, questions }: QuestionRequest): boolean {
  const [q] = questions;
  return !!confirm && questions.length === 1 && !!q && !q.multiSelect && q.options.length === 2 && q.options[0]?.label !== q.options[1]?.label;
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
