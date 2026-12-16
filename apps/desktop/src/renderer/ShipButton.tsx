import { ArrowUp, GitMerge, GitPullRequestArrow, Search } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type AnimationEvent } from "react";
import { runs as actsAlone, SHIP, SHIP_ASKS, type ShipMode, type ShipState } from "../shared/ship";
import type { AppState, Worktree, WorktreeStatus } from "../shared/types";
import { api } from "./api";
import { WHY } from "./ConnectGitHub";
import { copiedStatus, updateState, useAppState, useProjectStatus } from "./queries";
import type { Ask, ShellActions } from "./shellActions";
import { beginsFor, clickable, viewOf, workKey, workOf, type ShipAction, type ShipView } from "./shipView";
import { ShipMenu } from "./ShipMenu";
import { Tip } from "./Tip";

// The shooting stars' places and times, each one's own (ui.css, .ship-meteor).
declare module "react" {
  interface CSSProperties {
    "--dl"?: string;
    "--tail"?: string;
    "--rot"?: string;
    "--tx"?: string;
    "--ty"?: string;
    "--h"?: string;
    "--x"?: string;
    "--s"?: string;
    "--p"?: string;
    "--o"?: number;
  }
}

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

const ICONS = { push: ArrowUp, pr: GitPullRequestArrow, merge: GitMerge, review: Search };

type Actions = Pick<ShellActions, "askWithSkill">;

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

/** What a click does: its step asked of the tab's agent (its skill attached); a mode that goes by itself, nothing. */
function act(ship: ShipState, { projectId, tab, actions, base }: { projectId: string; tab: PrTab; actions: Actions; base: string | null }, action: ShipAction) {
  // Manual push's Review: a run begun, what isn't committed committed and its commit reviewed, then Push.
  if (action.do === "review") return void updateState(() => api.startShipping(projectId, tab.worktree, false));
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

/** Auto-push and Auto-merge, the modes that go by themselves to their end: picked, three shooting stars (docs/design.md, Ship button). */
const STARRY = new Set<ShipMode>(["auto-push", "auto-merge"]);

/** Whether this computer asks for less motion: then nothing moves (onto the input box or off it at once, no shooting stars). */
const still = window.matchMedia("(prefers-reduced-motion: reduce)");

/** Its shooting stars: none, or the ones picked last (`run`, new ones each pick) while they're still falling. */
interface Starfall {
  run: number;
  on: boolean;
}

/**
 * Where it sits: a mode that goes by itself, while nothing waits on your click, on the input box as its quiet tag, in the box's
 * own color; a step by hand (a mode you click, Auto-PR's Merge PR, a stopped run's step), the green button over it.
 */
const placed = (mode: ShipMode, view: ShipView | null) => {
  // A mode that goes by itself, while nothing waits on your click; one you click, while its run's at it (Manual push's Review).
  const attached = !!view && (SHIP[mode].auto ? !clickable(view.action) : view.action.do === "wait");
  return { attached, starry: attached && STARRY.has(mode) };
};

/**
 * How it moves as that changes (not as it's first shown): it drops onto the input box as its tag, or pulls off it (`morph`,
 * till its own animation ends: not its flares', its ::before and ::after, nor its shooting stars'); Auto-push or Auto-merge
 * picked, on the box, its shooting stars (gone if it leaves it). What was last seen kept while rendering, React's way to follow
 * a prop's change: no effect, no timer.
 */
function useShipMotion(mode: ShipMode, { attached, starry }: { attached: boolean; starry: boolean }) {
  const [seen, setSeen] = useState({ mode, attached });
  const [morph, setMorph] = useState<"attach" | "detach" | null>(null);
  const [fall, setFall] = useState<Starfall>({ run: 0, on: false });
  if (seen.mode !== mode || seen.attached !== attached) {
    setSeen({ mode, attached });
    if (!still.matches && seen.attached !== attached) setMorph(attached ? "attach" : "detach");
    if (!still.matches && seen.mode !== mode && starry) setFall((f) => ({ run: f.run + 1, on: true }));
  }
  if (fall.on && !starry) setFall((f) => ({ ...f, on: false }));
  const ended = (e: AnimationEvent) => {
    if (e.target === e.currentTarget && !e.pseudoElement) setMorph(null);
  };
  const look = { "data-attached": attached || undefined, "data-morph": morph ?? undefined };
  return { look, fall, ended, landed: () => setFall((f) => ({ ...f, on: false })) };
}

/**
 * Its three shooting stars, a third of a second apart, each from 4 off its left across it all, quickening as a real one does
 * (0.8s), at its own height and slant, each its own size: [how far down, its slant in degrees, when it sets off, its tail's
 * length, how wide its head is (its tail half that)].
 */
const METEORS = [
  [2, 12, 0.1, 34, 2],
  [9, 7, 0.42, 40, 1.5],
  [0, 16, 0.74, 30, 1.75],
] as const;
const px = (n: number) => `${Number(n.toFixed(2))}px`;

/**
 * Its still stars, as the shooting stars cross: small round points, no two alike, each fading in and out once at its own
 * moment, clear of its words' middle: [how far along, in %; how far down; how wide; when it starts; how long it lasts; how
 * bright it gets].
 */
const TWINKLES = [
  [7, 5, 1.5, 0.05, 0.9, 0.7],
  [20, 15, 1, 0.3, 0.8, 0.5],
  [34, 4, 2.25, 0.15, 1, 0.8],
  [52, 16, 1.25, 0.45, 0.8, 0.6],
  [66, 4, 1, 0.25, 0.9, 0.55],
  [81, 15, 1.75, 0.55, 0.9, 0.7],
  [93, 5, 1.25, 0.4, 0.8, 0.6],
] as const;

/**
 * Its shooting stars, just picked: three cross its tag behind its words as still stars fade in and out (ui.css,
 * .ship-starfall). Once all have ended, gone (`landed`): nothing left running.
 */
function ShootingStars({ landed }: { landed: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(0);
  const done = useEffectEvent(landed);
  useLayoutEffect(() => setWidth(ref.current?.offsetWidth ?? 0), []);
  useEffect(() => {
    const fall = ref.current;
    if (!fall || !width) return;
    let gone = false;
    void Promise.allSettled(fall.getAnimations({ subtree: true }).map((a) => a.finished)).then(() => {
      if (!gone) done();
    });
    return () => {
      gone = true;
    };
  }, [width]);
  const path = width + 40;
  return (
    <span ref={ref} className="ship-starfall" aria-hidden>
      {width > 0 &&
        METEORS.map(([y, deg, delay, tail, head]) => {
          const a = (deg * Math.PI) / 180;
          return <i key={delay} className="ship-meteor" style={{ left: px(-4 - tail), top: px(y), "--tail": px(tail), "--h": px(head), "--rot": `${deg}deg`, "--tx": px(Math.cos(a) * path), "--ty": px(Math.sin(a) * path), "--dl": `${delay}s` }} />;
        })}
      {width > 0 && TWINKLES.map(([x, y, size, delay, time, bright]) => <i key={x} className="ship-twinkle" style={{ "--x": `${x}%`, "--y": px(y), "--s": px(size), "--dl": `${delay}s`, "--p": `${time}s`, "--o": bright }} />)}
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
  const statuses = asItllBe(useProjectStatus(projectId), tab);
  const state = useAppState();
  // Where its pull request goes: its project's Merge into.
  const base = state?.projects.find((p) => p.id === projectId)?.defaultBranch ?? null;
  // Its project's reviewers that review every commit here, for Manual push's Review.
  const reviewers = !!state?.repoReviewers.some((r) => r.projectId === projectId && !r.when);
  const own = tab.agent === null;
  const view = viewOf(ship.mode, own ? ship.runs[tab.worktree] : undefined, workOf(statuses, tab.worktree, tab.paths, reviewers), own);
  const begin = own && tab.idle && view?.action.do === "start";
  const work = workKey(statuses, tab.paths);
  const motion = useShipMotion(ship.mode, placed(ship.mode, view));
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
    <span className="ship-button" data-mode={ship.mode} {...motion.look} onAnimationEnd={motion.ended}>
      {motion.fall.on && <ShootingStars key={motion.fall.run} landed={motion.landed} />}
      {view.tip ? <Tip label={view.tip}>{main}</Tip> : main}
      <ShipMenu ship={ship} />
    </span>
  );
}
