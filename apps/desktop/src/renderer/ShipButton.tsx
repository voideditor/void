import { ArrowUp, GitMerge, GitPullRequestArrow } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type AnimationEvent } from "react";
import { runs as actsAlone, SHIP, SHIP_ASKS, type ShipMode, type ShipState } from "../shared/ship";
import type { AppState, Worktree } from "../shared/types";
import { api } from "./api";
import { WHY } from "./ConnectGitHub";
import { updateState, useAppState, useProjectStatus } from "./queries";
import type { Ask, ShellActions } from "./shellActions";
import { beginsFor, clickable, viewOf, workKey, workOf, type ShipAction } from "./shipView";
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
    "--cx"?: string;
    "--cy"?: string;
    "--gs"?: string;
    "--t"?: string;
    "--tail"?: string;
    "--rot"?: string;
    "--tx"?: string;
    "--ty"?: string;
    "--time"?: string;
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

/** Whether this computer asks for less motion: then nothing moves (onto the input box or off it at once, no shooting star). */
const still = window.matchMedia("(prefers-reduced-motion: reduce)");

/** Its shooting star: none, or the one picked last (`run`, a new one each pick) while it's still falling. */
interface Starfall {
  run: number;
  on: boolean;
}

/**
 * How it moves as its mode changes (not as it's first shown): between a mode you click and one that goes by itself, it drops
 * onto the input box as its tab, or pulls off it (`morph`, till its own animation ends: not its flares', its ::before and
 * ::after, nor its sky's); Auto-push or Auto-merge picked, its shooting star. The mode last seen kept while rendering,
 * React's way to follow a prop's change: no effect, no timer.
 */
function useShipMotion(mode: ShipMode) {
  const [seen, setSeen] = useState(mode);
  const [morph, setMorph] = useState<"attach" | "detach" | null>(null);
  const [fall, setFall] = useState<Starfall>({ run: 0, on: false });
  if (seen !== mode) {
    setSeen(mode);
    if (!still.matches && SHIP[seen].auto !== SHIP[mode].auto) setMorph(SHIP[mode].auto ? "attach" : "detach");
    if (!still.matches && SKY.has(mode)) setFall((f) => ({ run: f.run + 1, on: true }));
  }
  const ended = (e: AnimationEvent) => {
    if (e.target === e.currentTarget && !e.pseudoElement) setMorph(null);
  };
  const look = {
    ...(SKY.has(mode) && { "data-look": "sky" }),
    "data-attached": SHIP[mode].auto || undefined,
    "data-morph": morph ?? undefined,
    "data-starfall": fall.on || undefined,
  };
  return { look, fall, ended, landed: () => setFall((f) => ({ ...f, on: false })) };
}

/** The sky behind its words (design 289): its stars, and 291's hairline; just picked, its shooting star. */
function ShipSky({ fall, landed }: { fall: Starfall; landed: () => void }) {
  return (
    <span className="ship-sky" aria-hidden>
      {/* 291's hairline: to lose it, this line and its rule (.ship-hairline). */}
      <span className="ship-hairline" />
      {fall.on && <ShootingStar key={fall.run} landed={landed} />}
    </span>
  );
}

/** The shooting star's path: from 6 off its left, 5 down, 7° down, across it all at an even pace in 0.9s, 0.1s after the pick. */
const METEOR = { x: -6, y: 5, deg: 7, tail: 46, time: 0.9, delay: 0.1 };
const px = (n: number) => `${Number(n.toFixed(2))}px`;

/**
 * Its shooting star: it crosses the sky and each star lights as it passes (the brighter ones with a glow), drawn one by one
 * from the sky's own images at its own place, so as it ends they're the sky's, pixel for pixel. Once all of it has ended,
 * gone (`landed`), the sky's images back as they were: nothing left running.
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

/** The shooting star and the sky's stars, for a button `width` wide: each star lit as the shooting star reaches it. */
function Stars({ width }: { width: number }) {
  const path = width - METEOR.x + 50;
  const a = (METEOR.deg * Math.PI) / 180;
  const lit = (x: number) => `${(METEOR.delay + 0.04 + ((x - METEOR.x) / path) * METEOR.time).toFixed(2)}s`;
  const stars = (layer: "w" | "c", list: readonly SkyStar[], [tx, ty]: readonly [number, number]) =>
    list
      .filter((s) => s[2] < width)
      .flatMap(([x, y, left, top, w, h, r], i) => {
        const star = (
          <i key={`${layer}${i}`} className="ship-star" data-layer={layer} style={{ left: px(left), top: px(top), width: px(w), height: px(h), "--mx": px(tx - left), "--my": px(ty - top), "--ox": px(x - left), "--oy": px(y - top), "--bx": px(-left), "--bw": px(width), "--dl": lit(x) }} />
        );
        if (r < 1.2) return [star];
        return [star, <i key={`${layer}${i}-glow`} className="ship-star-glow" data-layer={layer} style={{ "--cx": px(x), "--cy": px(y), "--gs": px(5 + r * 4), "--t": `${Math.round((x / width) * 100)}%`, "--dl": lit(x) }} />];
      });
  return (
    <>
      <i className="ship-meteor" style={{ left: px(METEOR.x - METEOR.tail), top: px(METEOR.y), "--tail": px(METEOR.tail), "--rot": `${METEOR.deg}deg`, "--tx": px(Math.cos(a) * path), "--ty": px(Math.sin(a) * path), "--dl": `${METEOR.delay}s`, "--time": `${METEOR.time}s` }} />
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
  const statuses = useProjectStatus(projectId);
  const motion = useShipMotion(ship.mode);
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
    <span className="ship-button" data-mode={ship.mode} {...motion.look} onAnimationEnd={motion.ended}>
      {SKY.has(ship.mode) && <ShipSky fall={motion.fall} landed={motion.landed} />}
      {view.tip ? <Tip label={view.tip}>{main}</Tip> : main}
      <ShipMenu ship={ship} />
    </span>
  );
}
