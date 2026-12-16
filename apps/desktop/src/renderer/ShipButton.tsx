import { ArrowUp, GitMerge, GitPullRequestArrow } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type AnimationEvent } from "react";
import { runs as actsAlone, SHIP, SHIP_ASKS, type ShipMode, type ShipState } from "../shared/ship";
import type { AppState, Worktree, WorktreeStatus } from "../shared/types";
import { api } from "./api";
import { WHY } from "./ConnectGitHub";
import { copiedStatus, updateState, useAppState, useProjectStatus } from "./queries";
import type { Ask, ShellActions } from "./shellActions";
import { beginsFor, clickable, viewOf, workKey, workOf, type ShipAction, type ShipView } from "./shipView";
import { ShipMenu } from "./ShipMenu";
import { COLOR_STARS, SKY_TILES, WHITE_STARS, type SkyStar } from "./shipStars";
import { Tip } from "./Tip";

// The shooting star's places and times, each element's own (ui.css, .ship-starfall).
declare module "react" {
  interface CSSProperties {
    "--dl"?: string;
    "--mx"?: string;
    "--my"?: string;
    "--ox"?: string;
    "--oy"?: string;
    "--bx"?: string;
    "--bw"?: string;
    "--p"?: string;
    "--ps"?: string;
    "--tail"?: string;
    "--rot"?: string;
    "--tx"?: string;
    "--ty"?: string;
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

const ICONS = { push: ArrowUp, pr: GitPullRequestArrow, merge: GitMerge };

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

/** Whether this computer asks for less motion: then nothing moves (onto the input box or off it at once, no shooting stars). */
const still = window.matchMedia("(prefers-reduced-motion: reduce)");

/** Its shooting stars: none, or the ones picked last (`run`, new ones each pick) while they're still falling. */
interface Starfall {
  run: number;
  on: boolean;
}

/**
 * Where it sits: a mode that goes by itself, while nothing waits on your click, on the input box as its quiet tag (Auto-push's
 * and Auto-merge's in their sky); a step by hand (a mode you click, Auto-PR's Merge PR, a stopped run's step), the green
 * button over it.
 */
const placed = (mode: ShipMode, view: ShipView | null) => {
  const attached = SHIP[mode].auto && !!view && !clickable(view.action);
  return { attached, sky: attached && SKY.has(mode) };
};

/**
 * How it moves as that changes (not as it's first shown): it drops onto the input box as its tag, or pulls off it (`morph`,
 * till its own animation ends: not its flares', its ::before and ::after, nor its sky's); Auto-push or Auto-merge picked, its
 * sky shown, its shooting stars (gone with its sky). What was last seen kept while rendering, React's way to follow a prop's
 * change: no effect, no timer.
 */
function useShipMotion(mode: ShipMode, { attached, sky }: { attached: boolean; sky: boolean }) {
  const [seen, setSeen] = useState({ mode, attached });
  const [morph, setMorph] = useState<"attach" | "detach" | null>(null);
  const [fall, setFall] = useState<Starfall>({ run: 0, on: false });
  if (seen.mode !== mode || seen.attached !== attached) {
    setSeen({ mode, attached });
    if (!still.matches && seen.attached !== attached) setMorph(attached ? "attach" : "detach");
    if (!still.matches && seen.mode !== mode && sky) setFall((f) => ({ run: f.run + 1, on: true }));
  }
  if (fall.on && !sky) setFall((f) => ({ ...f, on: false }));
  const ended = (e: AnimationEvent) => {
    if (e.target === e.currentTarget && !e.pseudoElement) setMorph(null);
  };
  const look = {
    ...(sky && { "data-look": "sky" }),
    "data-attached": attached || undefined,
    "data-morph": morph ?? undefined,
    "data-starfall": fall.on || undefined,
  };
  return { look, sky, fall, ended, landed: () => setFall((f) => ({ ...f, on: false })) };
}

/** The sky behind its words (design 289): its stars; just picked, its shooting stars. */
function ShipSky({ fall, landed }: { fall: Starfall; landed: () => void }) {
  return (
    <span className="ship-sky" aria-hidden>
      {fall.on && <ShootingStar key={fall.run} landed={landed} />}
    </span>
  );
}

/**
 * Its three shooting stars, a third of a second apart, each from 4 off its left across it all, quickening as a real one does
 * (0.8s), at its own height and slant: [how far down, its slant in degrees, when it sets off, its tail's length].
 */
const METEORS = [
  [2, 12, 0.1, 34],
  [9, 7, 0.42, 40],
  [0, 16, 0.74, 30],
] as const;
const px = (n: number) => `${Number(n.toFixed(2))}px`;
const sec = (n: number) => `${Number(n.toFixed(2))}s`;
/** A steady 0 to 1 for a star's `k`th choice (its pace, its size): the same every time, its own. */
const own = (star: number, k: number) => {
  const x = Math.sin(star * 12.9898 + k * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * Its shooting stars: three cross the sky as its stars come up and each twinkles once at its own pace, drawn one by one from
 * the sky's own images at their own places, so as it ends they're the sky's, pixel for pixel. Once all of it has ended, gone
 * (`landed`), the sky's images back as they were: nothing left running.
 */
function ShootingStar({ landed }: { landed: () => void }) {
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
  return (
    <span ref={ref} className="ship-starfall">
      {width > 0 && <Stars width={width} />}
    </span>
  );
}

/** The three shooting stars and the sky's stars, for a button `width` wide. */
function Stars({ width }: { width: number }) {
  const path = width + 40;
  const stars = (layer: "w" | "c", list: readonly SkyStar[], [tx, ty]: readonly [number, number]) =>
    list
      .filter((s) => s[2] < width)
      .map(([x, y, left, top, w, h], i) => {
        const n = layer === "w" ? i : i + 100;
        return (
          <i key={`${layer}${i}`} className="ship-star" data-layer={layer} style={{ left: px(left), top: px(top), width: px(w), height: px(h), "--mx": px(tx - left), "--my": px(ty - top), "--ox": px(x - left), "--oy": px(y - top), "--bx": px(-left), "--bw": px(width), "--p": sec(0.5 + own(n, 1) * 0.3), "--dl": sec(0.4 + own(n, 2) * 0.6), "--ps": (1.35 + own(n, 3) * 0.3).toFixed(2) }} />
        );
      });
  return (
    <>
      {METEORS.map(([y, deg, delay, tail]) => {
        const a = (deg * Math.PI) / 180;
        return <i key={delay} className="ship-meteor" style={{ left: px(-4 - tail), top: px(y), "--tail": px(tail), "--rot": `${deg}deg`, "--tx": px(Math.cos(a) * path), "--ty": px(Math.sin(a) * path), "--dl": sec(delay) }} />;
      })}
      {stars("w", WHITE_STARS, SKY_TILES.white)}
      {stars("c", COLOR_STARS, SKY_TILES.color)}
    </>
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
  // Where its pull request goes: its project's Merge into.
  const base = useAppState()?.projects.find((p) => p.id === projectId)?.defaultBranch ?? null;
  const own = tab.agent === null;
  const view = viewOf(ship.mode, own ? ship.runs[tab.worktree] : undefined, workOf(statuses, tab.worktree, tab.paths), own);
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
      {motion.sky && <ShipSky fall={motion.fall} landed={motion.landed} />}
      {view.tip ? <Tip label={view.tip}>{main}</Tip> : main}
      <ShipMenu ship={ship} />
    </span>
  );
}
