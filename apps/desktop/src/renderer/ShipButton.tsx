import { ArrowUp, GitMerge, GitPullRequestArrow } from "lucide-react";
import { useEffect, useState } from "react";
import { runs as actsAlone, SHIP, SHIP_ASKS, type ShipMode, type ShipState } from "../shared/ship";
import type { AppState, Worktree, WorktreeStatus } from "../shared/types";
import { api } from "./api";
import { WHY } from "./ConnectGitHub";
import { copiedStatus, updateState, useAppState, useProjectStatus } from "./queries";
import type { Ask, ShellActions } from "./shellActions";
import { viewOf, workOf, type ShipAction } from "./shipView";
import { ShipMenu } from "./ShipMenu";
import { Tip } from "./Tip";

/** A task shown, for its green button: its project, its worktree and its agents' branches, and whether its chats are all done. */
export interface PrPlace {
  projectId: string;
  task: string;
  branches: Worktree[];
  done: boolean;
}

/**
 * The task's tab shown, for its green button: the worktree its agent works in; the worktrees whose work it ships (the Swarm
 * Manager's: the task's and every agent's branch; an agent's, its own); the task's worktree; its agent's name (none for the
 * Swarm Manager); and whether it's idle, neither at work nor waiting on you.
 */
export interface PrTab {
  key: string;
  worktree: string;
  paths: string[];
  task: string;
  agent: string | null;
  idle: boolean;
}

const ICONS = { push: ArrowUp, pr: GitPullRequestArrow, merge: GitMerge };

/** The tasks whose run began as they were shown idle in a mode that goes by itself: each once a run of the app. */
const begun = new Set<string>();

type Actions = Pick<ShellActions, "askWithSkill" | "startShipping">;

/**
 * The statuses its button goes by: a new agent's worktree's as it'll be till it's read (its task's changes, copied: queries.ts
 * copiedStatus). Made, its chat moves there from the task's before its status is read, and its button stays meanwhile, rather
 * than going till then.
 */
function asItllBe(statuses: Record<string, WorktreeStatus> | undefined, { worktree, task }: PrTab): Record<string, WorktreeStatus> | undefined {
  const copy = statuses && worktree !== task && !(worktree in statuses) ? copiedStatus(statuses[task]) : undefined;
  return copy ? { ...statuses, [worktree]: copy } : statuses;
}

/** A click on the Swarm Manager's tab takes the step itself: one that opens the pull request in a mode that goes on by itself waits for it, then goes on; any other ends its run. */
function after(ship: ShipState, projectId: string, tab: PrTab, action: ShipAction): (() => Promise<AppState>) | null {
  if (action.do === "open" && actsAlone(ship.mode)) return () => api.startShipping(projectId, tab.worktree, true);
  return ship.runs[tab.worktree] ? () => api.stopShipping(tab.worktree) : null;
}

/** What a click does: its step asked of the tab's agent (its skill attached), or the task's run begun. */
function act(ship: ShipState, { projectId, tab, actions, base }: { projectId: string; tab: PrTab; actions: Actions; base: string | null }, action: ShipAction) {
  if (action.do === "wait" || action.do === "none") return;
  if (action.do === "start") return actions.startShipping(projectId, tab.worktree, SHIP[ship.mode].kind === "pr");
  const own = tab.agent === null;
  const agents = own && tab.paths.length > 1;
  const asks: Record<typeof action.do, Ask> = {
    push: { text: SHIP_ASKS.push(agents), skills: ["push"] },
    open: { why: WHY.createPr, text: SHIP_ASKS.open(agents, base), skills: ["create-pr"] },
    merge: { why: WHY.mergePr, text: SHIP_ASKS.merge(action.do === "merge" ? action.number : 0), skills: ["merge-pr"] },
  };
  const then = own ? after(ship, projectId, tab, action) : null;
  actions.askWithSkill(projectId, tab.worktree, { ...asks[action.do], ...(then && { first: () => void updateState(then) }) });
}

/** Auto-push and Auto-merge, the modes that go by themselves to their end: design 289's look (docs/design.md, Ship button). */
const SKY = new Set<ShipMode>(["auto-push", "auto-merge"]);

/**
 * Auto-push or Auto-merge picked (from another mode, not as it's first shown): its flourish, once, till it ends (`end`). The
 * mode last seen kept while rendering, React's way to follow a prop's change: no effect, nothing left running.
 */
function useFlourish(mode: ShipMode) {
  const [seen, setSeen] = useState(mode);
  const [on, setOn] = useState(false);
  if (seen !== mode) {
    setSeen(mode);
    setOn(SKY.has(mode));
  }
  return { on, end: () => setOn(false) };
}

/** Its look: Auto-push's and Auto-merge's sky (else the green), flourishing once it's picked. */
const lookOf = (mode: ShipMode, flourishing: boolean) => (SKY.has(mode) ? { "data-look": "sky", "data-flourish": flourishing || undefined } : {});

/** The sky behind its words (design 289): its stars, and 291's hairline; picked, a sheen crossing it once. */
function ShipSky({ gleam, onEnd }: { gleam: boolean; onEnd: () => void }) {
  return (
    <span className="ship-sky" aria-hidden>
      {/* 291's hairline: to lose it, this line and its rule (.ship-hairline). */}
      <span className="ship-hairline" />
      {gleam && <span className="ship-gleam" onAnimationEnd={onEnd} />}
    </span>
  );
}

/**
 * Over the task's input box, centered (docs/design.md, Ship button): the round green button for the mode picked, its agent's
 * name after its words on an agent's tab ("Push (Agent 1)"), then its arrow, the modes' menu. None with nothing to ship. On the
 * Swarm Manager's tab, a mode that goes by itself begins its run once it's shown idle with none (picked since its work was
 * done, say), once.
 */
export function ShipButton({ projectId, tab, ship, actions }: { projectId: string; tab: PrTab; ship: ShipState; actions: Actions }) {
  const statuses = asItllBe(useProjectStatus(projectId), tab);
  const flourish = useFlourish(ship.mode);
  // Where its pull request goes: its project's Merge into.
  const base = useAppState()?.projects.find((p) => p.id === projectId)?.defaultBranch ?? null;
  const own = tab.agent === null;
  const view = viewOf(ship.mode, own ? ship.runs[tab.worktree] : undefined, workOf(statuses, tab.worktree, tab.paths), own);
  const begin = own && tab.idle && view?.action.do === "start";
  useEffect(() => {
    if (!begin || begun.has(tab.worktree)) return;
    begun.add(tab.worktree);
    void updateState(() => api.startShipping(projectId, tab.worktree, false));
  }, [begin, projectId, tab.worktree]);
  if (!view) return null;
  const Icon = ICONS[view.icon];
  const words = (label: string) => (tab.agent ? `${label} (${tab.agent})` : label);
  const off = view.action.do === "wait" || view.action.do === "none";
  const main = (
    <button type="button" className="ship-button-main" aria-disabled={off || undefined} data-none={view.action.do === "none" || undefined} onClick={() => act(ship, { projectId, tab, actions, base }, view.action)}>
      <span className="ship-button-face">
        <Icon size={14} />
        <span className="label">{words(view.label)}</span>
      </span>
    </button>
  );
  return (
    <span className="ship-button" data-mode={ship.mode} {...lookOf(ship.mode, flourish.on)}>
      {SKY.has(ship.mode) && <ShipSky gleam={flourish.on} onEnd={flourish.end} />}
      {view.tip ? <Tip label={view.tip}>{main}</Tip> : main}
      <ShipMenu ship={ship} />
    </span>
  );
}
