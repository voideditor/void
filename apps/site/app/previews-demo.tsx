"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { FaGithub } from "react-icons/fa";
import { FiDownload } from "react-icons/fi";
import { LuAppWindow, LuArrowLeft, LuArrowRight, LuCheck, LuChevronDown, LuChevronRight, LuGlobe, LuInfo, LuPanelRight, LuPlus, LuRotateCw } from "react-icons/lu";
import { Composer, Pointer, Replay, Sidebar, Spinner, TitleBar, movePointer, pressPointer } from "./app-window";
import { Script, ending, rise, useWalkthrough, within } from "./walkthrough";
import "./previews-demo.css";

/** What's asked: one spec item, which the Swarm Manager hands to three agents. */
const ITEM = "Try three animations for the hero's cube";

/**
 * Each agent's take on the site's cube (Agent 1, 2, 3): its preview's title, the brand's animation it plays (its loop and first
 * frame in public/previews, rendered from brand/void-logo/3d by its tools/frames.mjs), and the port its server got (a free one,
 * picked by the app).
 */
const DESIGNS = [
  { title: "Stardust", film: "stardust", port: 53187 },
  { title: "Assembly", film: "assembly", port: 53104 },
  { title: "Hypercube", film: "hypercube", port: 53121 },
];

/** The order the agents finish in: Agent 2's, then 3's, then 1's. A note under the item each, in that order. */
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
  /** The preview open beside the spec, in the Swarm Manager's column, by its design; none while it's closed. */
  preview: number | null;
  /** The note whose link the pointer's on (its line in the text's color, as a link's is pointed at). */
  over: number | null;
  /** The preview's page, loading while its server starts: its tab blank, its reload a spinner. */
  loading: boolean;
  /** The user's pointer: going to a note's link, pressing it; going away; gone. */
  pointer: { to: Target; press: boolean } | "out" | null;
}

const START: Frame = { typed: "", pressed: false, item: "none", agents: 0, notes: 0, preview: null, over: null, loading: false, pointer: null };

const copy = (frame: Frame): Frame => ({ ...frame, pointer: frame.pointer && (frame.pointer === "out" ? "out" : { ...frame.pointer }) });

/**
 * The walkthrough, in milliseconds from its start (about 22s). The item's in the input box at once, whole, and is sent; the
 * Swarm Manager starts three agents (a tab each). They finish out of order (2, 3, then 1), each with a preview of the site
 * running, its cube their take on it, and as each does, the Swarm Manager's note comes in under the item: a link to its
 * preview, named by its agent's tab. The user clicks the first: its page opens beside the spec at once, in the Swarm
 * Manager's column, loading a moment as its server starts, then there, its cube playing; the user stays on the spec, where
 * the others come in and the item's done. Then the last: Agent 1's page, the same way, in its place.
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
  for (const ms of [6000, 10000, 13000]) at(ms, (f) => void f.notes++);
  at(13600, (f) => void (f.item = "done"));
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
      f.loading = true;
    });
    at(ms + 1350 + 1200, (f) => void (f.loading = false));
  };
  preview(0, 7300);
  preview(2, 14600);
  at(17800, (f) => void (f.pointer = "out"));
  at(18700, (f) => void (f.pointer = null));
  // A while on the spec and Agent 1's page beside it before it ends.
  at(21500, () => {});
  return s.sorted();
}

const END = ending(START, script(), copy);

/** Where a target is: a note's link. */
function find(win: HTMLElement, to: Target): Element | null {
  return win.querySelectorAll(".pv-note")[to.note]?.querySelector(".pv-crumb") ?? null;
}

/**
 * Previews, as the app has them: a task's spec item, its Swarm Manager's agents (a tab each) each making its take on the
 * site's cube and starting a preview of the site with it, finishing out of order; the Swarm Manager's note under the item for
 * each, a link to its preview, named by its agent's tab (Agent 2 › Assembly); clicked, its page opens beside the spec, in the
 * Swarm Manager's own column, running at its own address, the user staying where they are.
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

  // The pointer: in from the window's foot to the first note's link, a click; to the last note's link, a click; then off.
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

  const shown = frame.preview;
  return (
    <>
      <div
        ref={windowRef}
        className={`aw pv${live ? " live" : ""}${shown === null ? "" : " open"}`}
        role="img"
        aria-label="Void: a task's Swarm Manager hands three animations for the site's cube to three agents, which finish out of order, each with a preview of the site running; under the item, a link to each preview, named by its agent's tab, which opens the page running beside the spec, its cube playing"
      >
        <Sidebar projects={["desktop", "site", "api"]} board={null} />
        <TitleBar project="site" title="Hero cube" />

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
          <Spec frame={frame} sent={sent} />
          <Composer typed={frame.typed} pressed={frame.pressed} typedRef={typedRef} placeholder="Add to the spec" />
        </main>

        <aside className="aw-side">{shown !== null && <Browser design={shown} loading={frame.loading} play={live} />}</aside>

        <Pointer pointerRef={pointerRef} />
      </div>
      <Replay shown={ended} onClick={replay} />
    </>
  );
}

/** The Swarm Manager's tab: the spec, its one item, and under it a note for each agent that's finished. */
function Spec({ frame, sent }: { frame: Frame; sent: boolean }) {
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
                    <Crumb design={design} over={frame.over === i} />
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
 * between, one link (one line under all of it, in the text's color while it's pointed at: `over`).
 */
function Crumb({ design, over }: { design: number; over: boolean }) {
  return (
    <span className={`pv-crumb${over ? " over" : ""}`}>
      Agent {design + 1}
      <LuChevronRight className="pv-crumb-sep" />
      <LuAppWindow />
      {DESIGNS[design]?.title}
    </span>
  );
}

/**
 * The Swarm Manager's column: the browser tab a preview opened in, at its address, its page; `loading` (its server starting), the tab
 * named by its host as it has no title yet, its reload a spinner, its page blank. Its cube plays while the walkthrough does (`play`).
 */
function Browser({ design, loading, play }: { design: number; loading: boolean; play: boolean }) {
  const port = DESIGNS[design]?.port;
  return (
    <div className="pv-panel">
      <div className="aw-tabs pv-tabs">
        <span className="aw-tab selected">
          <LuGlobe /> {loading ? `localhost:${port}` : "Void"}
        </span>
        <LuPlus className="aw-tab-add" />
      </div>
      <div className="pv-bar">
        <LuArrowLeft className="pv-off" />
        <LuArrowRight className="pv-off" />
        {loading ? <Spinner /> : <LuRotateCw />}
        <span className="pv-address">http://localhost:{port}/</span>
      </div>
      <div className="pv-viewport">{!loading && <Page design={design} play={play} />}</div>
    </div>
  );
}

/**
 * A take's page, as it runs: the site itself (site-header.tsx, page.tsx's hero), dark as it is, its header over its hero, the
 * copy and then the cube, which is the agent's animation.
 */
function Page({ design, play }: { design: number; play: boolean }) {
  const film = DESIGNS[design]?.film ?? "stardust";
  return (
    <div className="pv-site">
      <div className="pv-site-bar">
        <span className="pv-site-lockup">
          <img src="/brand/cube.png" alt="" />
          Void
        </span>
        <span>Enterprise</span>
        <span>Blog</span>
        <span>GitHub</span>
        <span className="pv-site-button primary">Download</span>
      </div>
      <div className="pv-site-hero">
        <div className="pv-site-copy">
          <h4>Get more done with your AI agents.</h4>
          <p>New interfaces for working with specs, swarms, and dispatch agents.</p>
          <div className="pv-site-buttons">
            <span className="pv-site-button primary">
              <FiDownload />
              Download
            </span>
            <span className="pv-site-button">
              <FaGithub />
              GitHub
            </span>
          </div>
        </div>
        <div className="pv-site-cube">
          <Film key={film} name={film} play={play} />
        </div>
      </div>
    </div>
  );
}

/**
 * The agent's cube: its loop, muted, round and round from its start once the page is there, its first frame (its poster) till
 * it plays. Not loaded at all (only its first frame) while the walkthrough isn't playing: as the page is first drawn, at its
 * end, and with reduced motion.
 */
function Film({ name, play }: { name: string; play: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video || !play) return;
    video.muted = true;
    video.play().catch(() => {});
  }, [play]);
  return <video ref={ref} className="pv-film" src={`/previews/${name}.mp4`} poster={`/previews/${name}.webp`} muted loop playsInline preload="none" />;
}
