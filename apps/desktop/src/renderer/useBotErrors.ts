import { useEffect, useRef } from "react";
import { botError } from "../shared/reviewRuns";
import type { ShellActions } from "./shellActions";
import { followLink, settingsWordsIn } from "./settingsLinks";
import { botPage, type Shell } from "./shell";
import { showErrorTill } from "./ui/ErrorPopups";
import { lightOnceThere } from "./ui/light";

/** What's known of a bot: why it can't review, null where it can; and what closes its popup, if it has one. */
interface Known { why: string | null; close?: () => void }

/**
 * A popup as a PR bot stops being able to review (docs/design.md, PR bots; Andrew's call, Jan 1: "how can we show that there was an
 * error here instead of silently failing"): why, and what fixes it. Once, as it breaks: not again at each pull request, nor as it's
 * first seen broken (the app opened, its team shown: its rows' ⚠ says so, BotState), only if it breaks another way (what was tried
 * didn't fix it). Gone as one of its reviews works. A bot of a team not shown now keeps what's known of it.
 */
export function useBotErrors(shell: Shell, actions: ShellActions) {
  const { reviewRuns, repoReviewers } = shell.state;
  const acts = useRef({ shell, actions });
  useEffect(() => {
    acts.current = { shell, actions };
  });
  const known = useRef(new Map<string, Known>());
  useEffect(() => {
    for (const bot of repoReviewers) {
      const was = known.current.get(bot.id);
      const error = botError(reviewRuns, bot.id);
      const why = error?.why ?? null;
      if (was?.why === why) continue;
      if (!error) was?.close?.();
      if (!error || !was) {
        known.current.set(bot.id, { why });
        continue;
      }
      // A reply's: its model's to fix, picked on its page, or that model's provider's, where its words send the user if they do. Else
      // what its reviews say.
      const model = () => {
        acts.current.actions.openReview(bot);
        lightOnceThere('.bot-page button[aria-label="Model"]');
      };
      const settings = () => followLink(settingsWordsIn(error.why)?.link ?? { to: "add-provider" });
      const fixes = error.error === "reply" ? [{ label: "Open Settings", run: settings }, { label: "Change model", run: model }] : [{ label: "See runs", run: () => acts.current.shell.setView(botPage(bot, "runs")) }];
      known.current.set(bot.id, { why, close: showErrorTill(`${bot.name} can’t review pull requests`, error.why, { id: `bot:${bot.id}`, actions: fixes }) });
    }
  }, [reviewRuns, repoReviewers]);
}
