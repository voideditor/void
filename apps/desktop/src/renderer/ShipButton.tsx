import { ArrowUp, GitMerge, GitPullRequestArrow } from "lucide-react";
import { useEffect, useState, type AnimationEvent } from "react";
import { runs as actsAlone, SHIP_ASKS, type ShipMode, type ShipState } from "../shared/ship";
import type { AppState, Worktree } from "../shared/types";
import { api } from "./api";
import { WHY } from "./ConnectGitHub";
import { updateState, useAppState, useProjectStatus } from "./queries";
import type { Ask, ShellActions } from "./shellActions";
import { beginsFor, clickable, viewOf, workKey, workOf, type ShipAction } from "./shipView";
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
 * Manager's: the task's and every agent's branch; an agent's, its own); its agent's name (none for the Swarm Manager); and
 * whether it's idle, neither at work nor waiting on you.
 */
export interface PrTab {
  key: string;
  worktree: string;
  paths: string[];
  agent: string | null;
  idle: boolean;
}

const ICONS = { push: ArrowUp, pr: GitPullRequestArrow, merge: GitMerge };

type Actions = Pick<ShellActions, "askWithSkill">;

/** A click on the Swarm Manager's tab takes the step itself: one that opens the pull request in a mode that goes on by itself waits for it, then goes on; any other ends its run. */
function after(ship: ShipState, projectId: string, tab: PrTab, action: ShipAction): (() => Promise<AppState>) | null {
  if (action.do === "open" && actsAlone(ship.mode)) return () => api.startShipping(projectId, tab.worktree, true);
  return ship.runs[tab.worktree] ? () => api.stopShipping(tab.worktree) : null;
}

/** What a click does: its step asked of the tab's agent (its skill attached); a mode that goes by itself, nothing. */
function act(ship: ShipState, { projectId, tab, actions, base }: { projectId: string; tab: PrTab; actions: Actions; base: string | null }, action: ShipAction) {
  if (action.do !== "push" && action.do !== "open" && action.do !== "merge") return;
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

/** Whether this computer asks for less motion: then no flourish at all. */
const still = window.matchMedia("(prefers-reduced-motion: reduce)");

/**
 * Auto-push or Auto-merge picked (from another mode, not as it's first shown): its flourish, once, till its own swell ends
 * (`end`, on the button: its stars' ends, from inside it, aren't its; another mode picked meanwhile sets it again). The mode last seen kept while
 * rendering, React's way to follow a prop's change: no effect, no timer, nothing left running.
 */
function useFlourish(mode: ShipMode) {
  const [seen, setSeen] = useState(mode);
  const [on, setOn] = useState(false);
  if (seen !== mode) {
    setSeen(mode);
    setOn(SKY.has(mode) && !still.matches);
  }
  const end = (e: AnimationEvent) => {
    if (e.target === e.currentTarget) setOn(false);
  };
  return { on, end };
}

/** Its look: Auto-push's and Auto-merge's sky (else the green), flourishing once it's picked. */
const lookOf = (mode: ShipMode, flourishing: boolean) => (SKY.has(mode) ? { "data-look": "sky", "data-flourish": flourishing || undefined } : {});

/** The sky behind its words (design 289): its stars, and 291's hairline; picked, a stripe crossing it once (`gleam`). */
function ShipSky({ gleam }: { gleam: boolean }) {
  return (
    <span className="ship-sky" aria-hidden>
      {/* 291's hairline: to lose it, this line and its rule (.ship-hairline). */}
      <span className="ship-hairline" />
      {gleam && <span className="ship-gleam" />}
    </span>
  );
}

/**
 * Over the task's input box, centered (docs/design.md, Ship button): the round green button for the mode picked, its agent's
 * name after its words on an agent's tab ("Push (Agent 1)"), then its arrow, the modes' menu. None with nothing to ship. On the
 * Swarm Manager's tab, a mode that goes by itself is never clicked: it begins its run once it's shown idle with none (picked
 * since its work was done, or work made by hand), once for that work.
 */
export function ShipButton({ projectId, tab, ship, actions }: { projectId: string; tab: PrTab; ship: ShipState; actions: Actions }) {
  const statuses = useProjectStatus(projectId);
  const flourish = useFlourish(ship.mode);
  // Where its pull request goes: its project's Merge into.
  const base = useAppState()?.projects.find((p) => p.id === projectId)?.defaultBranch ?? null;
  const own = tab.agent === null;
  const view = viewOf(ship.mode, own ? ship.runs[tab.worktree] : undefined, workOf(statuses, tab.worktree, tab.paths), own);
  const begin = own && tab.idle && view?.action.do === "start";
  const work = workKey(statuses, tab.paths);
  useEffect(() => {
    if (!begin || !beginsFor(tab.worktree, work)) return;
    void updateState(() => api.startShipping(projectId, tab.worktree, false));
  }, [begin, projectId, tab.worktree, work]);
  if (!view) return null;
  const Icon = ICONS[view.icon];
  const words = (label: string) => (tab.agent ? `${label} (${tab.agent})` : label);
  const off = !clickable(view.action);
  const main = (
    <button type="button" className="ship-button-main" aria-disabled={off || undefined} data-none={view.action.do === "none" || undefined} onClick={() => act(ship, { projectId, tab, actions, base }, view.action)}>
      <span className="ship-button-face">
        <Icon size={14} />
        <span className="label">{words(view.label)}</span>
      </span>
    </button>
  );
  return (
    <span className="ship-button" data-mode={ship.mode} {...lookOf(ship.mode, flourish.on)} onAnimationEnd={flourish.end}>
      {SKY.has(ship.mode) && <ShipSky gleam={flourish.on} />}
      {view.tip ? <Tip label={view.tip}>{main}</Tip> : main}
      <ShipMenu ship={ship} />
    </span>
  );
}
