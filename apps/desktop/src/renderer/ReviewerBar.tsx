import { Cloud, GitPullRequestArrow, Laptop, Users } from "lucide-react";
import { Switch } from "radix-ui";
import type { ReactNode } from "react";
import type { ReviewWhen, Thread } from "../shared/types";
import { api } from "./api";
import { updateState } from "./queries";
import { PillMenu, type MenuEntry } from "./RightClickMenu";
import { showError } from "./ui/ErrorPopups";
import { Segmented, type Segment } from "./ui/Segmented";

/** When a reviewer reviews, as its pill and the project's settings say it. */
export const WHEN: Record<ReviewWhen, { label: string; icon: ReactNode }> = {
  done: { label: "When agents finish", icon: <Users size={14} /> },
  pr: { label: "When a PR opens", icon: <GitPullRequestArrow size={14} /> },
};

/** Where reviews run: this computer, which must be on for them (its tooltip says so); the cloud's off for now. */
const WHERE: Segment<"local" | "cloud">[] = [
  { value: "local", label: "This computer", tip: "Runs only while your computer is on", icon: <Laptop size={14} /> },
  { value: "cloud", label: "Cloud", tip: "Cloud coming soon", icon: <Cloud size={14} />, disabled: true },
];

const withWhen = (t: Thread, when: ReviewWhen): Thread => {
  const { reviewWhen: _, ...rest } = t;
  return when === "pr" ? { ...rest, reviewWhen: "pr" } : rest;
};

/**
 * Over a task's reviewer's chat (docs/design.md, A task): when it reviews, a pill (once the other agents finish, or once the
 * task's pull request is open, and on each new commit to it); where it runs (Segmented: this computer, its tooltip saying it
 * must be on; the cloud, off for now); then, at the right, Save to project's switch: on, it's every task's in the project
 * (each one going on, and each new one, gets it), and its when is theirs; off, taken off the project again.
 */
export function ReviewerBar({ thread }: { thread: Thread }) {
  const when: ReviewWhen = thread.reviewWhen ?? "done";
  const pick = (next: ReviewWhen) => () =>
    void updateState(() => api.setReviewerWhen(thread.id, next), (s) => ({ ...s, threads: s.threads.map((t) => (t.id === thread.id ? withWhen(t, next) : t)) })).catch((err: unknown) =>
      showError("Couldn’t change when reviews run", err),
    );
  const save = (on: boolean) => void updateState(() => api.saveReviewer(thread.id, on)).catch((err: unknown) => showError(on ? "Couldn’t save the reviewer to the project" : "Couldn’t remove the reviewer from the project", err));
  // Its two, each its key (1, 2) as well as a click.
  const entries: MenuEntry[] = (["done", "pr"] as const).map((w, i) => ({ label: WHEN[w].label, icon: WHEN[w].icon, key: String(i + 1), checked: w === when, run: pick(w) }));
  return (
    <div className="reviewer-bar">
      <PillMenu label="When reviews run" icon={WHEN[when].icon} text={WHEN[when].label} entries={entries} />
      <Segmented label="Where reviews run" value="local" segments={WHERE} onChange={() => {}} />
      <label className="reviewer-save">
        <span className="label">Save to project</span>
        <Switch.Root className="switch" checked={!!thread.repoReviewer} onCheckedChange={save}>
          <Switch.Thumb className="switch-thumb" />
        </Switch.Root>
      </label>
    </div>
  );
}
