"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  LuAppWindow,
  LuArrowLeft,
  LuArrowRight,
  LuChevronRight,
  LuCopy,
  LuGitBranch,
  LuGlobe,
  LuPanelRight,
  LuPause,
  LuPencil,
  LuPlus,
  LuRocket,
  LuRotateCcw,
  LuRotateCw,
  LuWrench,
} from "react-icons/lu";
import { Composer, Pointer, Replay, Sidebar, Spinner, TabClose, TitleBar, movePointer, pressPointer } from "./app-window";
import { runSim, type SimKind } from "./previews-sims";
import { Script, ending, rise, useWalkthrough, within } from "./walkthrough";
import "./previews-demo.css";
import "./worlds.css";

const PROMPT = "Generate a few physics simulations to showcase the physics engine";

/** Each agent's preview and the Swarm Manager's description of what to try in it. */
const DESIGNS: { title: string; line: string; sim: SimKind; port: number; reply: string }[] = [
  {
    title: "Near-orbit",
    line: "A probe taking a planet's speed",
    sim: "slingshot",
    port: 53121,
    reply: "Watch a probe gain speed as it flies past a planet.",
  },
  {
    title: "Rings",
    line: "A moon torn into a ring by its planet",
    sim: "rings",
    port: 53104,
    reply: "Move the moon closer to see it form a ring.",
  },
  {
    title: "Orbits",
    line: "A star, four planets, a moon and a comet",
    sim: "orbits",
    port: 53187,
    reply: "Follow the comet as it crosses the planets’ orbits.",
  },
];

/** The order the agents finish in: Agent 2's (Rings), then 3's (Orbits), then 1's (Near-orbit). */
const FINISHED = [1, 2, 0];

/** Where the pointer goes: a note's link, by its place among the notes. */
type Target = { note: number };

/** The window at a moment of the walkthrough. */
interface Frame {
  /** What's in the input box, to be sent; and the send button, pressed. */
  typed: string;
  pressed: boolean;
  /** The conversation starts when the prompt is sent. */
  message: "none" | "working" | "done";
  /** The agents the Swarm Manager has started, a tab each. */
  agents: number;
  /** How many have finished (FINISHED's order): one preview link per reply. */
  notes: number;
  /** The preview shown beside the chat, in the Swarm Manager's column, by its design; none while it's closed. */
  preview: number | null;
  /** The previews opened there, each in a tab of its own, by their designs. */
  tabs: number[];
  /** The note whose link the pointer's on (its line in the text's color, as a link's is pointed at). */
  over: number | null;
  /** The user's pointer: going to a note's link, pressing it; going away; gone. */
  pointer: { to: Target; press: boolean } | "out" | null;
}

const START: Frame = { typed: "", pressed: false, message: "none", agents: 0, notes: 0, preview: null, tabs: [], over: null, pointer: null };

const copy = (frame: Frame): Frame => ({ ...frame, tabs: [...frame.tabs], pointer: frame.pointer && (frame.pointer === "out" ? "out" : { ...frame.pointer }) });

/**
 * The manager delegates the prompt to three agents. Each time one finishes, its
 * preview link arrives in chat. Open the previews in the order they arrive.
 */
function script() {
  const s = new Script<Frame>();
  s.at(0, (f) => void (f.typed = PROMPT));
  s.after(800, (f) => void (f.pressed = true));
  const sent = s.after(120, (f) => {
    f.typed = "";
    f.pressed = false;
    f.message = "working";
  });
  const at = (ms: number, apply: (f: Frame) => void) => s.at(sent + ms, apply);
  for (const n of [1, 2, 3]) at(1000 + (n - 1) * 400, (f) => void (f.agents = n));
  for (const ms of [2400, 6200, 10400]) at(ms, (f) => void f.notes++);
  at(11000, (f) => void (f.message = "done"));
  /**
   * A note's link: the pointer to it (pointing at it once there), pressed, `ms` on; its preview opens beside the chat at once,
   * in the Swarm Manager's column, its simulation there and running.
   */
  const preview = (note: number, ms: number) => {
    at(ms, (f) => void (f.pointer = { to: { note }, press: false }));
    at(ms + 1100, (f) => void (f.over = note));
    at(ms + 1200, (f) => void (f.pointer = { to: { note }, press: true }));
    at(ms + 1350, (f) => {
      f.over = null;
      f.preview = FINISHED[note] ?? 0;
      if (!f.tabs.includes(f.preview)) f.tabs = [...f.tabs, f.preview];
    });
  };
  preview(0, 3000);
  preview(1, 8000);
  preview(2, 13400);
  at(17000, (f) => void (f.pointer = "out"));
  at(17900, (f) => void (f.pointer = null));
  // A while on the chat and Agent 1's page (Near-orbit) beside it before it ends.
  at(23300, () => {});
  return s.sorted();
}

const END = ending(START, script(), copy);

/** Where a target is: a note's link. */
function find(win: HTMLElement, to: Target): Element | null {
  return win.querySelectorAll(".pv-note")[to.note]?.querySelector(".pv-crumb") ?? null;
}

/** Visitors can also switch previews from the chat or the browser tabs. */
export default function PreviewsDemo() {
  const windowRef = useRef<HTMLDivElement>(null);
  const typedRef = useRef<HTMLSpanElement>(null);
  /** Where what was in the input box was, as it was sent: the message rises from there. */
  const from = useRef<DOMRect | null>(null);
  const pointerRef = useRef<HTMLSpanElement>(null);
  /** Where the pointer points (none while it's off the window). */
  const aim = useRef<{ x: number; y: number } | null>(null);
  const { frame, live, ended, replay } = useWalkthrough(windowRef, {
    start: START,
    end: END,
    steps: script,
    copy,
    firstPlayFrom: (frame) => frame.message !== "none",
    keepHeight: true,
    before: (next, shown) => {
      if (next.message !== "none" && shown.message === "none") from.current = typedRef.current?.querySelector(".aw-said")?.getBoundingClientRect() ?? null;
    },
  });

  // Move the entire outgoing bubble from the composer to its place in the conversation.
  const sent = frame.message !== "none";
  useLayoutEffect(() => {
    const win = windowRef.current;
    const start = from.current;
    from.current = null;
    const bubble = win?.querySelector<HTMLElement>(".pv-message");
    const text = bubble?.querySelector<HTMLElement>(".pv-prompt");
    if (win && start && bubble && text) rise(win, start, text, [], bubble);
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
        role="group"
        aria-label="Void Chat mode. The Swarm Manager asks three agents for physics simulations and shares each interactive preview in the conversation."
      >
        <Sidebar projects={["sim"]} board={null} />
        <TitleBar project="sim" title="Showcase" />

        <div className="aw-main">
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
          <Chat frame={frame} onPick={choose} />
          <Composer typed={frame.typed} pressed={frame.pressed} typedRef={typedRef} chat={frame.message === "working" ? "working" : "idle"} />
        </div>

        <aside className="aw-side">{shown !== null && <Browser tabs={tabs} shown={shown} play={live} onPick={choose} />}</aside>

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

function Chat({ frame, onPick }: { frame: Frame; onPick: (design: number) => void }) {
  const starting = frame.agents < DESIGNS.length;
  return (
    <div className="pv-chat">
      {frame.message !== "none" && (
        <div className="pv-outgoing">
          <div className="pv-message"><div className="pv-prompt">{PROMPT}</div></div>
          <div className="pv-actions" aria-hidden="true"><LuCopy /><LuPencil /></div>
        </div>
      )}
      {frame.agents > 0 && (
        <div className="pv-reply">
          <div>I’ll have three agents build the simulations in parallel.</div>
          <details className="pv-tools">
            <summary>
              {starting ? <Spinner /> : <LuWrench />}
              {starting ? "Running tools" : "Ran tools"}
              <LuChevronRight />
            </summary>
            <div>
              {DESIGNS.slice(0, frame.agents).map(({ title }) => (
                <div key={title}><LuGitBranch /> Agent: {title}</div>
              ))}
            </div>
          </details>
          {FINISHED.slice(0, frame.notes).map((design, i) => {
            const page = DESIGNS[design];
            if (!page) return null;
            return (
              <div key={design} className="pv-note">
                <button
                  type="button"
                  className={frame.over === i ? "pv-crumb over" : "pv-crumb"}
                  aria-label={`Agent ${design + 1}, open ${page.title} preview`}
                  onClick={() => onPick(design)}
                >
                  Agent {design + 1}
                  <LuChevronRight className="pv-crumb-sep" />
                  <LuAppWindow />
                  {page.title}
                </button>
                <div>{page.reply}</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * The Swarm Manager's column: a browser, each preview opened in a tab of its own (`tabs`), the one `shown` at its address, its
 * page. Every preview's page is made as soon as the browser is, out of sight, its simulation run on a few seconds already, so
 * a page is never blank: there, going, the moment it's opened or its tab's clicked (`onPick`). The others' pages are kept as
 * they are, their simulations stopped, till theirs is shown again. Each tab's × shows as the app's does, and closes nothing.
 * The simulations run while the walkthrough does (`play`).
 */
function Browser({ tabs, shown, play, onPick }: { tabs: number[]; shown: number; play: boolean; onPick: (design: number) => void }) {
  const page = DESIGNS[shown] ?? DESIGNS[0];
  return (
    <div className="pv-panel">
      <div className="aw-tabs pv-tabs">
        {tabs.map((design) => {
          const tab = DESIGNS[design] ?? DESIGNS[0];
          return (
            <span key={design} className={`aw-tab aw-tab-new${design === shown ? " selected" : ""}`} onClick={() => onPick(design)}>
              <LuGlobe />
              <span className="pv-tab-label">{tab.title}</span>
              <TabClose />
            </span>
          );
        })}
        <LuPlus className="aw-tab-add" />
      </div>
      <div className="pv-bar">
        <LuArrowLeft className="pv-off" />
        <LuArrowRight className="pv-off" />
        <LuRotateCw />
        <span className="pv-address">http://localhost:{page.port}/</span>
      </div>
      <div className="pv-viewport">
        {FINISHED.map((design) => (
          <div key={design} className="pv-tab-page" hidden={design !== shown}>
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
 * Initialize each simulation only when its tab is shown and the canvas approaches the viewport.
 * This skips the three hidden simulations when the walkthrough resets during hydration.
 */
function Canvas({ sim, play, stat }: { sim: SimKind; play: boolean; stat: RefObject<HTMLSpanElement | null> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const bodies = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const layer = bodies.current;
    if (!canvas || !layer) return;
    let stop: (() => void) | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      const still = !play || matchMedia("(prefers-reduced-motion: reduce)").matches;
      stop = runSim(canvas, layer, sim, still, (text) => {
        if (stat.current) stat.current.textContent = text;
      });
    }, { rootMargin: "200px" });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      stop?.();
    };
  }, [sim, play, stat]);
  return (
    <>
      <canvas ref={ref} className="pv-sim-canvas" />
      <div ref={bodies} className="pv-sim-bodies" aria-hidden="true" />
    </>
  );
}

/** Each page's controls, as its agent made them: Orbits' Pause and Reset, Rings' two sliders, Near-orbit's Launch. */
function Controls({ sim }: { sim: SimKind }) {
  if (sim === "rings")
    return (
      <>
        <Slider label="Moon size" at={0.35} />
        <Slider label="Distance" at={0.6} />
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
