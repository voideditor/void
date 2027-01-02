import { useEffect, useRef } from "react";
import { botError } from "../shared/reviewRuns";
import type { ShellActions } from "./shellActions";
import type { Shell } from "./shell";
import { showErrorTill } from "./ui/ErrorPopups";

/**
 * A popup as a PR bot stops being able to review (docs/design.md, PR bots; Andrew's call, Jan 1: "how can we show that there was an
 * error here instead of silently failing"): why, and what fixes it. Once, as it breaks: not again at each pull request, nor as the app
 * opens on one that had (its rows' ⚠ says so, BotState); gone as one of its reviews works.
 */
export function useBotErrors(shell: Shell, actions: ShellActions) {
  const { reviewRuns, repoReviewers } = shell.state;
  const acts = useRef({ shell, actions });
  useEffect(() => {
    acts.current = { shell, actions };
  });
  /** Those that can't, each with what closes its popup; null, the app's just opened. */
  const broken = useRef<Map<string, () => void> | null>(null);
  useEffect(() => {
    const was = broken.current;
    const now = new Map<string, () => void>();
    for (const bot of repoReviewers) {
      const error = botError(reviewRuns, bot.id);
      if (!error) continue;
      const open = () => acts.current.actions.openReview(bot);
      // Its reply's: its model's to fix, which its page picks, or that model's provider's.
      const fixes = error.error === "reply" ? [{ label: "Change model", run: open }, { label: "Open Settings", run: () => acts.current.shell.settingsAt({ to: "add-provider" }) }] : [{ label: "Open PR bot", run: open }];
      now.set(bot.id, was?.get(bot.id) ?? (was ? showErrorTill(`${bot.name} can’t review pull requests`, error.why, fixes) : () => {}));
    }
    for (const [id, close] of was ?? []) if (!now.has(id)) close();
    broken.current = now;
  }, [reviewRuns, repoReviewers]);
}
