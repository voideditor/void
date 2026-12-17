import { ArrowUp, GitMerge, GitPullRequestArrow, Search } from "lucide-react";
import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type AnimationEvent } from "react";
import { SHIP_ASKS, workOf, type ShipMode, type ShipState, type ShipWork, type TakenStep } from "../shared/ship";
import type { AppState, Worktree, WorktreeStatus } from "../shared/types";
import { api } from "./api";
import { WHY } from "./ConnectGitHub";
import { copiedStatus, updateState, useAppState, useProjectStatus } from "./queries";
import type { Ask, ShellActions } from "./shellActions";
import { beginsFor, clickable, reviewing, ShipHeld, skipping, tagOf, viewOf, withMarks, workKey, type ShipAction, type ShipView } from "./shipView";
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

/**
 * What a click does: Review, a round of the task's reviewers (main/ship.ts), its tag drawn at once; another step asked of
 * the tab's agent, in its chat, as you'd ask it (its skill attached; GitHub connected first for a pull request's), on the
 * Swarm Manager's tab kept as the step last asked, its turn going.
 */
function act({ projectId, tab, actions, base }: { projectId: string; tab: PrTab; actions: Actions; base: string | null }, action: ShipAction, work: ShipWork) {
  if (action.do !== "step") return;
  const { step } = action;
  if (step === "review") return void updateState(() => api.shipAsked(tab.worktree, "review"), (s) => withMarks(s, tab.worktree, (m) => reviewing(m, work)));
  const open = work.open?.number ?? 0;
  const own = tab.agent === null;
  const agents = own && tab.paths.length > 1;
  const asks: Record<Exclude<TakenStep, "review">, Ask> = {
    push: { text: SHIP_ASKS.push(agents), skills: ["push"] },
    pr: { why: WHY.createPr, text: SHIP_ASKS.open(agents, base), skills: ["create-pr"] },
    merge: { why: WHY.mergePr, text: SHIP_ASKS.merge(open), skills: ["merge-pr"] },
  };
  actions.askWithSkill(projectId, tab.worktree, { ...asks[step], ...(own && { first: () => void updateState(() => api.shipAsked(tab.worktree, step)) }) });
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
 * Where it sits: while its agents work, or with nothing next, on the input box as its quiet tag, in the box's own color; its
 * agents done and its next step yours to click, popped up, the green button over it.
 */
const placed = (mode: ShipMode, view: ShipView) => ({ attached: !view.popped, starry: !view.popped && STARRY.has(mode) });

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

/** Someone for Review to ask: its project's reviewers that review here, or the task's own reviewer agents. */
function reviewersFor(state: AppState | undefined, projectId: string, worktree: string, pr: boolean): boolean {
  if (!state) return false;
  const bots = state.repoReviewers.some((r) => r.projectId === projectId && !r.when && r.runs.kind === "local");
  return bots || state.threads.some((t) => t.role === "reviewer" && !t.cloudBot && !t.archivedAt && t.worktreePath === worktree && (pr || t.reviewWhen !== "pr"));
}

/**
 * Over the task's input box, centered (docs/design.md, Ship button): for the mode picked, while its agents work (or with
 * nothing next: nothing to ship too) its quiet tag on the box; its agents done and its next step yours, the round green
 * button, its words the step's (an agent's name after them on an agent's tab, "Push (Agent 1)"), Skip beside Review; then its
 * arrow, the modes' menu. Never gone. On the Swarm Manager's tab, a step that's its own is asked by itself as its turn's over,
 * or as it's shown idle with it (just picked, or as the app opens), once for that work. Resume over it (ShipHeld), its turn's
 * not over: on the box.
 */
export function ShipButton({ projectId, tab, ship, actions }: { projectId: string; tab: PrTab; ship: ShipState; actions: Actions }) {
  const statuses = asItllBe(useProjectStatus(projectId), tab);
  const state = useAppState();
  const held = useContext(ShipHeld);
  // Where its pull request goes: its project's Merge into.
  const base = state?.projects.find((p) => p.id === projectId)?.defaultBranch ?? null;
  const reviewers = reviewersFor(state, projectId, tab.worktree, statuses?.[tab.worktree]?.merge === "pr-open");
  const own = tab.agent === null;
  const idle = tab.idle && !held;
  const shipWork = workOf(statuses, tab.worktree, tab.paths, reviewers);
  const view = viewOf({ mode: ship.mode, settings: ship.settings[ship.mode], marks: own ? ship.marks[tab.worktree] : undefined, work: shipWork, own, idle });
  const begin = own && idle && view.action.do === "start";
  // Its work as it is, in the mode and settings picked: any of them changed (a mode picked anywhere, Push anyway turned on), asked again.
  const work = `${ship.mode} ${JSON.stringify(ship.settings[ship.mode])} ${workKey(statuses, tab.paths)}`;
  useEffect(() => {
    if (!begin || !beginsFor(tab.worktree, work)) return;
    void updateState(() => api.shipIdle(projectId, tab.worktree));
  }, [begin, projectId, tab.worktree, work]);
  const skip = () => void updateState(() => api.skipReview(tab.worktree), (s) => withMarks(s, tab.worktree, (m) => skipping(m, shipWork)));
  // Its work read (as it's first shown, its tag till then): drawn as it is, not moved to (the tag never springs off as the app opens).
  return <ShipFace key={statuses ? "read" : "reading"} ship={ship} view={view} agent={tab.agent} onAct={() => act({ projectId, tab, actions, base }, view.action, shipWork)} onSkip={skip} />;
}

/**
 * The mode's tag alone, on the input box of a task's tab with no work of its own to ship: a reviewer's, an agent's whose
 * worktree isn't made yet, a task not started (Backlog's). Its menu there all the same.
 */
export const ShipTag = ({ ship }: { ship: ShipState }) => <ShipFace ship={ship} view={tagOf(ship.mode)} />;

/**
 * As it's drawn: its icon and words (a step's with its tab's agent after them; its tag's, the mode's name alone, as on
 * every tab), its tooltip, Skip beside Review, its arrow; moving between button and tag, its shooting stars as an Auto
 * mode's picked.
 */
function ShipFace({ ship, view, agent = null, onAct, onSkip }: { ship: ShipState; view: ShipView; agent?: string | null; onAct?: () => void; onSkip?: () => void }) {
  const motion = useShipMotion(ship.mode, placed(ship.mode, view));
  const Icon = ICONS[view.icon];
  const main = (
    <button type="button" className="ship-button-main" aria-disabled={!clickable(view.action) || undefined} onClick={onAct}>
      <span className="ship-button-face">
        <Icon size={14} />
        <span className="label">{agent && view.popped ? `${view.label} (${agent})` : view.label}</span>
      </span>
    </button>
  );
  return (
    <span className="ship-button" data-mode={ship.mode} {...motion.look} onAnimationEnd={motion.ended}>
      {motion.fall.on && <ShootingStars key={motion.fall.run} landed={motion.landed} />}
      {view.tip ? <Tip label={view.tip}>{main}</Tip> : main}
      {view.skip && (
        <button type="button" className="ship-button-skip" onClick={onSkip}>
          Skip
        </button>
      )}
      <ShipMenu ship={ship} />
    </span>
  );
}
