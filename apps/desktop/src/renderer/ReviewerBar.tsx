import { Box, Check, GitPullRequestArrow, Laptop, Users } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { ReviewWhen, Thread } from "../shared/types";
import { api } from "./api";
import { updateState } from "./queries";
import { PillMenu, type MenuEntry } from "./RightClickMenu";
import { showError } from "./ui/ErrorPopups";

/** When a reviewer reviews, as its pill and the project's settings say it. */
export const WHEN: Record<ReviewWhen, { label: string; icon: ReactNode }> = {
  done: { label: "After agents finish", icon: <Users size={14} /> },
  pr: { label: "After a PR opens", icon: <GitPullRequestArrow size={14} /> },
};

/** Where it runs: this computer, the one there is; a sandbox, coming. */
const WHERE: MenuEntry[] = [
  { label: "This computer", icon: <Laptop size={14} />, key: "1", checked: true, run: () => {} },
  { label: "Sandbox", icon: <Box size={14} />, detail: "Coming soon", disabled: true, run: () => {} },
];

const withWhen = (t: Thread, when: ReviewWhen): Thread => {
  const { reviewWhen: _, ...rest } = t;
  return when === "pr" ? { ...rest, reviewWhen: "pr" } : rest;
};

/** How long Save to project says Saved after its click, as Copy says Copied. */
const SAID = 1500;

/**
 * Save to project (its bar's action): the reviewer saved to its project, every task's there, or saved again (docs/design.md,
 * A task): its instructions, when it reviews, its model, and what was said to it in its chat (its memories), never the chat
 * itself. Clicked, it says Saved a moment.
 */
function SaveToProject({ thread }: { thread: Thread }) {
  const [said, setSaid] = useState(false);
  useEffect(() => {
    if (!said) return;
    const done = setTimeout(() => setSaid(false), SAID);
    return () => clearTimeout(done);
  }, [said]);
  const save = () =>
    void updateState(() => api.saveReviewer(thread.id)).then(
      () => setSaid(true),
      (err: unknown) => showError("Couldn’t save the reviewer to the project", err),
    );
  return (
    <button type="button" className="button ghost small reviewer-save" onClick={save}>
      {said ? <Check size={14} /> : null}
      {said ? "Saved" : "Save to project"}
    </button>
  );
}

/**
 * Over a task's reviewer's chat (none over another's), under its tabs (docs/design.md, A task), a pane's bar as Changes' is: when it reviews, a
 * pill (After agents finish, or After a PR opens, and on each new commit to it; keys 1 and 2); where it runs, a pill (This
 * computer; a sandbox, coming); its model's in its input box, as every chat's; Save to project at its right.
 */
export function ReviewerBar({ thread }: { thread: Thread }) {
  if (thread.role !== "reviewer") return null;
  const when: ReviewWhen = thread.reviewWhen ?? "done";
  const pick = (next: ReviewWhen) => () =>
    void updateState(() => api.setReviewerWhen(thread.id, next), (s) => ({ ...s, threads: s.threads.map((t) => (t.id === thread.id ? withWhen(t, next) : t)) })).catch((err: unknown) =>
      showError("Couldn’t change when reviews run", err),
    );
  // Its two, each its key (1, 2) as well as a click.
  const entries: MenuEntry[] = (["done", "pr"] as const).map((w, i) => ({ label: WHEN[w].label, icon: WHEN[w].icon, key: String(i + 1), checked: w === when, run: pick(w) }));
  return (
    <div className="review-bar reviewer-bar">
      <PillMenu label="When reviews run" icon={WHEN[when].icon} text={WHEN[when].label} entries={entries} />
      <PillMenu label="Where reviews run" icon={<Laptop size={14} />} text="This computer" entries={WHERE} />
      <SaveToProject thread={thread} />
    </div>
  );
}
