import { useEffect, useRef } from "react";
import { botError } from "../shared/reviewRuns";
import type { RepoReviewer } from "../shared/types";
import type { ShellActions } from "./shellActions";
import { followLink, settingsWordsIn } from "./settingsLinks";
import { botPage, type Shell } from "./shell";
import { showErrorTill, type PopupAction } from "./ui/ErrorPopups";
import { notOnboarded } from "./ReviewOnboard";
import { lightOnceThere } from "./ui/light";

/**
 * What's known of a bot: how it can't review, null where it can; when one of its popup's fixes was pressed, which only
 * a review begun since has tried; and what closes its popup, if it has one.
 */
interface Known { error: "reply" | "start" | null; tried?: number; close?: () => void }

/**
 * A popup as a PR bot stops being able to review (docs/design.md, PR bots; Andrew's call, Jan 1: "how can we show that there was an
 * error here instead of silently failing"): why, and what fixes it. Once, as it breaks: not again at each pull request (by how it
 * fails, never its words, which can name one), nor as it's first seen broken (the app opened, its team shown: its rows' ⚠ says so,
 * BotState), only if it breaks the other way, or a fix pressed there didn't fix it. Gone as one of its reviews works, or the bot's
 * deleted or its team's no longer shown, which keeps what's known of it.
 */
export function useBotErrors(shell: Shell, actions: ShellActions) {
  const { reviewRuns, repoReviewers } = shell.state;
  const acts = useRef({ shell, actions });
  useEffect(() => {
    acts.current = { shell, actions };
  });
  const known = useRef(new Map<string, Known>());
  useEffect(() => {
    closeGone(known.current, repoReviewers);
    for (const bot of repoReviewers) {
      const was = known.current.get(bot.id);
      const error = botError(reviewRuns, bot.id);
      const kind = error?.error ?? null;
      if (was?.error === kind && (!was.tried || (error?.at ?? 0) <= was.tried)) continue;
      if (!error) was?.close?.();
      const now: Known = { error: kind };
      known.current.set(bot.id, now);
      if (error && was) now.close = showErrorTill(`${bot.name} can’t review pull requests`, error.why, { id: `bot:${bot.id}`, actions: fixesOf(bot, error, () => acts.current, () => (now.tried = Date.now())) });
    }
  }, [reviewRuns, repoReviewers]);
  // Signed out: the page its buttons go to is gone.
  useEffect(() => {
    const all = known.current;
    return () => closeGone(all, []);
  }, []);
}

/** The popups of bots no longer there, closed. */
function closeGone(known: Map<string, Known>, bots: readonly RepoReviewer[]) {
  for (const [id, was] of known) {
    if (!was.close || bots.some((bot) => bot.id === id)) continue;
    was.close();
    delete was.close;
  }
}

/**
 * What fixes it, the likeliest last. A reply's: its model, picked on its page, or that model's provider, first where its words send the
 * user there (signed out, or none connected). Else what its reviews say. A page shown closes Settings, which would be over it.
 */
function fixesOf(bot: RepoReviewer, { why, error }: { why: string; error: "reply" | "start" }, acts: () => { shell: Shell; actions: ShellActions }, onTry: () => void): PopupAction[] {
  const uncovered = () => {
    const { shell } = acts();
    shell.setSettingsOpen(false);
    shell.setProjectSettingsFor(null);
  };
  const sent = settingsWordsIn(why)?.link;
  // A coding agent that only works in folders it trusts (trustWanted, shared/settingsWords.ts).
  const toToggles = why.includes("Settings › Toggles");
  const settings = {
    label: "Open Settings",
    run: () => {
      onTry();
      const { shell } = acts();
      shell.setProjectSettingsFor(null);
      if (!toToggles) return followLink(sent ?? { to: "add-provider" });
      shell.setSettingsSection("configurations");
      shell.setSettingsOpen(true);
    },
  };
  const model = {
    label: "Change model",
    run: () => {
      onTry();
      uncovered();
      notOnboarded(bot);
      acts().actions.openReview(bot);
      lightOnceThere('.bot-page button[aria-label="Model"]');
    },
  };
  const runs = { label: "See runs", run: () => (uncovered(), acts().shell.setView(botPage(bot, "runs"))) };
  if (error === "start") return [runs];
  // No provider: no models to pick from.
  if (sent?.to === "add-provider") return [settings];
  return sent || toToggles ? [model, settings] : [settings, model];
}
