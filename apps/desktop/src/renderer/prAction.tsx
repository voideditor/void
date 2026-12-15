import clsx from "clsx";
import { GitMerge, GitPullRequestArrow } from "lucide-react";
import { useEffect } from "react";
import type { Worktree } from "../shared/types";
import { WHY } from "./ConnectGitHub";
import { PR_MODES, prAsk, setPrMode, usePrMode, type PrMode } from "./prMode";
import { copiedStatus, useProjectStatus } from "./queries";
import type { ShellActions } from "./shellActions";
import { SplitButton, type SplitChoice } from "./ui/SplitButton";
import { VoidStatic } from "./ui/VoidStatic";

/** A task shown, for its pull request: its project, its worktree and its agents' branches, and whether its chats are all done. */
export interface PrPlace {
  projectId: string;
  task: string;
  branches: Worktree[];
  done: boolean;
}

const WAYS: SplitChoice<PrMode>[] = (["pr", "fix", "merge"] as const).map((value) => ({ value, label: PR_MODES[value].label, option: PR_MODES[value].option, description: PR_MODES[value].description }));

/**
 * The task's tab shown, for its Create PR: the worktree its agent works in; the worktrees whose changes it makes a pull
 * request of (the Swarm Manager's: the task's and every agent's branch; an agent's, its own); its agent's name (none for the
 * Swarm Manager); and whether it's idle, neither at work nor waiting on you.
 */
export interface PrTab {
  key: string;
  worktree: string;
  paths: string[];
  agent: string | null;
  idle: boolean;
  /** An agent's: its task's worktree, its branch a copy of it; and whether it's being made (its branch as it'll be till read). */
  copyOf?: string;
  making?: boolean;
  /** The branch its pull request goes into, its task's (Thread.mergeInto); null, the default one. */
  into: string | null;
}

/** Its agent asked to make its pull request the way picked: the Swarm Manager merging every agent's branch into its own first. */
function createPrIn(actions: Pick<ShellActions, "askWithSkill">, projectId: string, tab: PrTab, mode: PrMode) {
  const { skills } = PR_MODES[mode];
  const text = prAsk(mode, tab.into);
  const ask = tab.agent ? text : `Merge all the changes from the agents' branches into this branch, then ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
  actions.askWithSkill(projectId, tab.worktree, { why: WHY.createPr, text: ask, skills });
}

/** The tabs Auto-merge has asked already, this run: each once. */
const autoAsked = new Set<string>();

/**
 * In a task's header, at its right: while the tab shown has changes (lines not committed, or commits not in a pull request)
 * and no pull request of its own, a green split button, Create PR with its icon, its agent's name after it on an agent's tab
 * ("Create PR (Agent 1)"), that asks that tab's agent to make it the way picked; its arrow, the ways (Create, Create & fix,
 * Auto-merge; keys 1 to 3), the one picked kept for the next. On Auto-merge it's not clicked: its agent's asked unasked once
 * it's idle, and the button's the other way round from the page, its icon and words on the Void logo's grain, still. Once its pull request's open, Merge PR in
 * its place, which asks its agent to merge it.
 */
export function PrButton({ projectId, tab, actions }: { projectId: string; tab: PrTab; actions: Pick<ShellActions, "askWithSkill"> }) {
  const statuses = useProjectStatus(projectId);
  const mode = usePrMode();
  // An agent's branch being made, or made and not read yet: as it'll be (copiedStatus).
  const statusOf = (path: string) => (tab.making ? undefined : statuses?.[path]) ?? (tab.copyOf === undefined ? undefined : copiedStatus(statuses?.[tab.copyOf]));
  const changed = tab.paths.some((path) => {
    const status = statusOf(path);
    return !!status && (status.added + status.removed > 0 || status.merge === "unmerged");
  });
  const own = statusOf(tab.worktree);
  const shown = changed && own?.merge !== "pr-open" && own?.merge !== "merged";
  const auto = mode === "merge";
  useEffect(() => {
    if (!shown || !auto || !tab.idle || autoAsked.has(tab.key)) return;
    // After the frame that shows it picked: a click's effects run before it's drawn, and asking redraws the chat.
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        if (autoAsked.has(tab.key)) return;
        autoAsked.add(tab.key);
        createPrIn(actions, projectId, tab, "merge");
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [shown, auto, tab, projectId, actions]);
  const agent = tab.agent ? ` (${tab.agent})` : "";
  const open = own?.merge === "pr-open" ? own.pr : undefined;
  if (open) {
    return (
      <button type="button" className="button pr-merge" onClick={() => actions.askWithSkill(projectId, tab.worktree, { why: WHY.mergePr, text: `Merge PR #${open.number}`, skills: ["merge-pr"] })}>
        <GitMerge size={14} />
        {`Merge PR${agent}`}
      </button>
    );
  }
  if (!shown) return null;
  return (
    <SplitButton
      className={clsx("pr-button", auto && "pr-auto")}
      value={mode}
      label={`${PR_MODES[mode].label}${agent}`}
      icon={<GitPullRequestArrow size={14} />}
      // Auto-merge: on the Void logo's grain.
      {...(auto && { backdrop: <VoidStatic /> })}
      disabled={auto}
      choices={WAYS}
      menuLabel="Ways to make it"
      heading="Pull request"
      onChange={setPrMode}
      onClick={() => createPrIn(actions, projectId, tab, mode)}
    />
  );
}
