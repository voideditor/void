"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  LuAppWindow,
  LuArrowLeft,
  LuArrowRight,
  LuCheck,
  LuChevronDown,
  LuChevronRight,
  LuGlobe,
  LuInfo,
  LuPanelRight,
  LuPause,
  LuPlus,
  LuRocket,
  LuRotateCcw,
  LuRotateCw,
} from "react-icons/lu";
import { Composer, Pointer, Replay, Sidebar, Spinner, TabClose, TitleBar, movePointer, pressPointer } from "./app-window";
import { runSim, type SimKind } from "./previews-sims";
import { Script, ending, rise, useWalkthrough, within } from "./walkthrough";
import "./previews-demo.css";
import "./worlds.css";

/** What's asked: one spec item, which the Swarm Manager hands to three agents. */
const ITEM = "Generate a few physics simulations to showcase the physics engine";

/**
 * Each agent's simulation (Agent 1, 2, 3): its page's title, what it is (the page's line under it), the simulation it runs
 * (previews-sims.ts), and the port its server got (a free one, picked by the app).
 */
const DESIGNS: { title: string; line: string; sim: SimKind; port: number }[] = [
  { title: "Slingshot", line: "A probe taking a planet's speed", sim: "slingshot", port: 53121 },
  { title: "Fluid Simulation", line: "Dye in a fluid, stirred by three jets", sim: "ink", port: 53104 },
  { title: "Orbits", line: "A star, four planets, a moon and a comet", sim: "orbits", port: 53187 },
];

/** The order the agents finish in: Agent 2's (Fluid Simulation), then 3's (Orbits), then 1's (Slingshot). A note under the item each, in that order. */
const FINISHED = [1, 2, 0];

/** Where the pointer goes: a note's link, by its place among the notes. */
type Target = { note: number };

/** The window at a moment of the walkthrough. */
interface Frame {
  /** What's in the input box, to be sent; and the send button, pressed. */
  typed: string;
  pressed: boolean;
  /** The item: not sent yet, being worked on, or done. */
  item: "none" | "working" | "done";
  /** The agents the Swarm Manager has started, a tab each. */
  agents: number;
  /** How many have finished (FINISHED's order): the Swarm Manager's note under the item for each, a link to its preview. */
  notes: number;
  /** The preview shown beside the spec, in the Swarm Manager's column, by its design; none while it's closed. */
  preview: number | null;
  /** The previews opened there, each in a tab of its own, by their designs. */
  tabs: number[];
  /** The note whose link the pointer's on (its line in the text's color, as a link's is pointed at). */
  over: number | null;
  /** The preview's page, loading while its server starts: its tab blank, its reload a spinner. */
  loading: boolean;
  /** The user's pointer: going to a note's link, pressing it; going away; gone. */
  pointer: { to: Target; press: boolean } | "out" | null;
}

const START: Frame = { typed: "", pressed: false, item: "none", agents: 0, notes: 0, preview: null, tabs: [], over: null, loading: false, pointer: null };

const copy = (frame: Frame): Frame => ({ ...frame, tabs: [...frame.tabs], pointer: frame.pointer && (frame.pointer === "out" ? "out" : { ...frame.pointer }) });

/**
 * The walkthrough, in milliseconds from its start (about 24s). The item's in the input box at once, whole, and is sent; the
 * Swarm Manager starts three agents (a tab each), and the first is done almost at once. They finish out of order (2, 3, then 1), each with a preview of its
 * simulation running, and as each does, the Swarm Manager's note comes in under the item: a link to its preview, named by its
 * agent's tab. The user clicks each in turn, as it comes: its page opens beside the spec at once, in the Swarm Manager's column,
 * loading a moment as its server starts, then there, its simulation running; the user stays on the spec, where the others come
 * in and the item's done. Agent 1's page, the last, stays.
 */
function script() {
  const s = new Script<Frame>();
  s.at(0, (f) => void (f.typed = ITEM));
  s.after(800, (f) => void (f.pressed = true));
  const sent = s.after(120, (f) => {
    f.typed = "";
    f.pressed = false;
    f.item = "working";
  });
  const at = (ms: number, apply: (f: Frame) => void) => s.at(sent + ms, apply);
  for (const n of [1, 2, 3]) at(1000 + (n - 1) * 400, (f) => void (f.agents = n));
  for (const ms of [2000, 6200, 10400]) at(ms, (f) => void f.notes++);
  at(11000, (f) => void (f.item = "done"));
  /**
   * A note's link: the pointer to it (pointing at it once there), pressed, `ms` on; its preview opens beside the spec at once,
   * in the Swarm Manager's column, loading while its server starts, then there.
   */
  const preview = (note: number, ms: number) => {
    at(ms, (f) => void (f.pointer = { to: { note }, press: false }));
    at(ms + 1100, (f) => void (f.over = note));
    at(ms + 1200, (f) => void (f.pointer = { to: { note }, press: true }));
    at(ms + 1350, (f) => {
      f.over = null;
      f.preview = FINISHED[note] ?? 0;
      if (!f.tabs.includes(f.preview)) f.tabs = [...f.tabs, f.preview];
      f.loading = true;
    });
    at(ms + 1350 + 1200, (f) => void (f.loading = false));
  };
  preview(0, 3000);
  preview(1, 8000);
  preview(2, 13400);
  at(17000, (f) => void (f.pointer = "out"));
  at(17900, (f) => void (f.pointer = null));
  // A while on the spec and Agent 1's page (Slingshot) beside it before it ends.
  at(23300, () => {});
  return s.sorted();
}

const END = ending(START, script(), copy);

/** Where a target is: a note's link. */
function find(win: HTMLElement, to: Target): Element | null {
  return win.querySelectorAll(".pv-note")[to.note]?.querySelector(".pv-crumb") ?? null;
}

/**
 * Previews, as the app has them: a task's spec item, its Swarm Manager's agents (a tab each) each making a simulation and
 * starting a preview of it, finishing out of order; the Swarm Manager's note under the item for each, a link to its preview,
 * named by its agent's tab (Agent 2 › Fluid Simulation); clicked, its page opens beside the spec, in the Swarm Manager's own
 * column, running at its own address, the user staying where they are. The visitor can click the links too, to switch
 * between the pages: their pick shows at once, its server running already, till the walkthrough's pointer clicks another.
 */
export default function PreviewsDemo() {
  const windowRef = useRef<HTMLDivElement>(null);
  const typedRef = useRef<HTMLSpanElement>(null);
  /** Where what was in the input box was, as it was sent: the item moves up from there. */
  const from = useRef<DOMRect | null>(null);
  const pointerRef = useRef<HTMLSpanElement>(null);
  /** Where the pointer points (none while it's off the window). */
  const aim = useRef<{ x: number; y: number } | null>(null);
  const { frame, live, ended, replay } = useWalkthrough(windowRef, {
    start: START,
    end: END,
    steps: script,
    copy,
    keepHeight: true,
    before: (next, shown) => {
      if (next.item !== "none" && shown.item === "none") from.current = typedRef.current?.querySelector(".aw-said")?.getBoundingClientRect() ?? null;
    },
  });

  // The item, sent: from where it was in the input box, up into its place; its number, state and chevron show as it gets there.
  const sent = frame.item !== "none";
  useLayoutEffect(() => {
    const win = windowRef.current;
    const start = from.current;
    from.current = null;
    const item = win?.querySelector<HTMLElement>(".aw-spec .aw-item");
    const text = item?.querySelector<HTMLElement>(".aw-text");
    if (!win || !start || !item || !text) return;
    rise(win, start, text, item.querySelectorAll(".aw-id, .aw-state, .aw-chevron"));
  }, [sent]);

  // The pointer: in from the window's foot to the first note's link, a click; to each next note's link, a click; then off.
  const pointer = frame.pointer;
  const pointing = pointer === null ? "" : pointer === "out" ? "out" : `${JSON.stringify(pointer.to)}:${pointer.press}`;
  useLayoutEffect(() => {
    const win = windowRef.current;
    const el = pointerRef.current;
    if (!win || !el) return;
    if (!pointer) {
      aim.current = null;
      return;
    }
    const at = aim.current;
    if (pointer === "out") {
      if (at) movePointer(el, at, { x: at.x + 120, y: at.y + 150 }, 800, [1, 0]);
      return;
    }
    if (pointer.press) {
      if (at) pressPointer(el, at);
      return;
    }
    const target = find(win, pointer.to);
    if (!target) return;
    const rect = within(win, target.getBoundingClientRect());
    const to = { x: rect.x + Math.min(36, rect.width / 2), y: rect.y + rect.height / 2 };
    movePointer(el, at ?? { x: win.offsetWidth * 0.45, y: win.offsetHeight + 12 }, to, 1100);
    aim.current = to;
    // Each move once, as what it points at (`pointing`, which names it) changes.
  }, [pointing]);

  // The visitor's pick (a note's link, or a tab), while the walkthrough's preview is the one it was picked over, or has come
  // to it (not loaded again); its pointer's next click on another wins. What the visitor opens gets a tab too; the tabs in
  // the notes' order, whoever opened them.
  const [pick, setPick] = useState<{ design: number; over: number | null } | null>(null);
  const [visited, setVisited] = useState<number[]>([]);
  const picked = pick && (pick.over === frame.preview || pick.design === frame.preview) ? pick.design : null;
  const shown = picked ?? frame.preview;
  const loading = picked === null && frame.loading;
  const tabs = FINISHED.filter((design) => frame.tabs.includes(design) || visited.includes(design));
  const choose = (design: number) => {
    setPick({ design, over: frame.preview });
    setVisited((was) => (was.includes(design) ? was : [...was, design]));
  };
  return (
    <>
      <div
        ref={windowRef}
        className={`aw pv${live ? " live" : ""}${shown === null ? "" : " open"}`}
        role="img"
        aria-label="Void: a task's Swarm Manager hands a few physics simulations, to show off a physics engine, to three agents, which finish out of order, each with a preview running; under the item, a link to each preview, named by its agent's tab, which the user opens in turn beside the spec, its simulation running"
      >
        <Sidebar projects={["sim"]} board={null} />
        <TitleBar project="sim" title="Showcase" />

        <main className="aw-main">
          <div className="aw-tabs">
            <LuArrowLeft className="aw-back" />
            <span className="aw-tab selected">Swarm Manager</span>
            {Array.from({ length: frame.agents }, (_, i) => (
              <span key={i} className="aw-tab aw-tab-new">
                Agent {i + 1}
              </span>
            ))}
            <LuPlus className="aw-tab-add" />
            <span className="aw-grow" />
            <LuPanelRight className="aw-dim aw-bar-icon" />
          </div>
          <Spec frame={frame} sent={sent} onPick={choose} />
          <Composer typed={frame.typed} pressed={frame.pressed} typedRef={typedRef} placeholder="Add to the spec" />
        </main>

        <aside className="aw-side">{shown !== null && <Browser tabs={tabs} shown={shown} loading={loading} play={live} onPick={choose} />}</aside>

        <Pointer pointerRef={pointerRef} />
      </div>
      <Replay
        shown={ended}
        onClick={() => {
          setPick(null);
          setVisited([]);
          replay();
        }}
      />
    </>
  );
}

/** The Swarm Manager's tab: the spec, its one item, and under it a note for each agent that's finished, its link clickable. */
function Spec({ frame, sent, onPick }: { frame: Frame; sent: boolean; onPick: (design: number) => void }) {
  return (
    <div className="aw-spec">
      {sent && (
        <div className={`aw-item ${frame.item === "done" ? "done" : "working"}`}>
          <div className="aw-line">
            <span className="aw-id">1</span>
            <span key={frame.item} className="aw-state">
              {frame.item === "done" ? <LuCheck /> : <Spinner />}
            </span>
            <span className="aw-text">{ITEM}</span>
            <LuChevronDown className="aw-chevron" />
          </div>
          {FINISHED.map((design, i) => (
            <div key={design} className={`aw-more${i < frame.notes ? "" : " shut"}`}>
              <div>
                <div className="aw-told pv-note">
                  <LuInfo />
                  <span>
                    <Crumb design={design} over={frame.over === i} onClick={() => onPick(design)} />
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The Swarm Manager's link to an agent's preview, as the app draws one: the agent, named as its tab is, then its preview, a ›
 * between, one link (one line under all of it, in the text's color while it's pointed at: `over`). Clicked, its preview shows.
 */
function Crumb({ design, over, onClick }: { design: number; over: boolean; onClick: () => void }) {
  return (
    <span className={`pv-crumb${over ? " over" : ""}`} onClick={onClick}>
      Agent {design + 1}
      <LuChevronRight className="pv-crumb-sep" />
      <LuAppWindow />
      {DESIGNS[design]?.title}
    </span>
  );
}

/**
 * The Swarm Manager's column: a browser, each preview opened in a tab of its own (`tabs`), the one `shown` at its address, its
 * page; `loading` (its server starting), its tab named by its host as it has no title yet, its reload a spinner, its page
 * blank (its simulation running out of sight, so it's there, going, the moment it shows). A tab clicked shows its page (`onPick`); the others' pages are kept as they are, their simulations stopped, till
 * theirs is shown again. Each tab's × shows as the app's does, and closes nothing. The simulations run while the walkthrough
 * does (`play`).
 */
function Browser({ tabs, shown, loading, play, onPick }: { tabs: number[]; shown: number; loading: boolean; play: boolean; onPick: (design: number) => void }) {
  const page = DESIGNS[shown] ?? DESIGNS[0];
  return (
    <div className="pv-panel">
      <div className="aw-tabs pv-tabs">
        {tabs.map((design) => {
          const tab = DESIGNS[design] ?? DESIGNS[0];
          return (
            <span key={design} className={`aw-tab aw-tab-new${design === shown ? " selected" : ""}`} onClick={() => onPick(design)}>
              <LuGlobe />
              <span className="pv-tab-label">{design === shown && loading ? `localhost:${tab.port}` : tab.title}</span>
              <TabClose />
            </span>
          );
        })}
        <LuPlus className="aw-tab-add" />
      </div>
      <div className="pv-bar">
        <LuArrowLeft className="pv-off" />
        <LuArrowRight className="pv-off" />
        {loading ? <Spinner /> : <LuRotateCw />}
        <span className="pv-address">http://localhost:{page.port}/</span>
      </div>
      <div className="pv-viewport">
        {tabs.map((design) => (
          <div key={design} className={`pv-tab-page${design === shown && loading ? " loading" : ""}`} hidden={design !== shown}>
            <Page design={design} play={play} />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * An agent's page, as it runs: its simulation across the whole of it, live, its name and what it is at its top left, its
 * controls along its foot and its readout at the right of them, as the simulation keeps it.
 */
function Page({ design, play }: { design: number; play: boolean }) {
  const page = DESIGNS[design] ?? DESIGNS[0];
  const stat = useRef<HTMLSpanElement>(null);
  return (
    <div className="pv-sim">
      <Canvas sim={page.sim} play={play} stat={stat} />
      <div className="pv-sim-head">
        <b>{page.title}</b>
        <span>{page.line}</span>
      </div>
      <div className="pv-sim-foot">
        <Controls sim={page.sim} />
        <span ref={stat} className="pv-sim-stat" />
      </div>
    </div>
  );
}

/**
 * The simulation, drawn into its canvas, its star and planets in CSS over it (worlds.css), before the page is first shown (a
 * few seconds of it run already, so it's never blank): running once the walkthrough plays; with reduced motion, or before it
 * plays (as the page is first drawn, at its end), one frame of it, still.
 */
function Canvas({ sim, play, stat }: { sim: SimKind; play: boolean; stat: RefObject<HTMLSpanElement | null> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const bodies = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current;
    const layer = bodies.current;
    const still = !play || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!canvas || !layer) return;
    return runSim(canvas, layer, sim, still, (text) => {
      if (stat.current) stat.current.textContent = text;
    });
  }, [sim, play, stat]);
  return (
    <>
      <canvas ref={ref} className="pv-sim-canvas" />
      <div ref={bodies} className="pv-sim-bodies" aria-hidden="true" />
    </>
  );
}

/** Each page's controls, as its agent made them: Orbits' Pause and Reset, Fluid Simulation's two sliders, Slingshot's Launch. */
function Controls({ sim }: { sim: SimKind }) {
  if (sim === "ink")
    return (
      <>
        <Slider label="Viscosity" at={0.25} />
        <Slider label="Swirl" at={0.7} />
      </>
    );
  if (sim === "slingshot")
    return (
      <span className="pv-sim-button">
        <LuRocket />
        Launch
      </span>
    );
  return (
    <>
      <span className="pv-sim-button">
        <LuPause />
        Pause
      </span>
      <span className="pv-sim-button">
        <LuRotateCcw />
        Reset
      </span>
    </>
  );
}

/** A slider: its name over its track, filled to its knob, `at` (0 to 1) along it. */
function Slider({ label, at }: { label: string; at: number }) {
  return (
    <span className="pv-sim-slider">
      {label}
      <span className="pv-sim-track">
        <span style={{ width: `${at * 100}%` }} />
      </span>
    </span>
  );
}
