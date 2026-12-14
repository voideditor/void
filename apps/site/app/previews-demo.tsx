"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { LuAppWindow, LuArrowLeft, LuArrowRight, LuCheck, LuChevronDown, LuChevronRight, LuGlobe, LuInfo, LuMinus, LuPanelRight, LuPlus, LuRotateCw } from "react-icons/lu";
import { Composer, Pointer, Replay, Sidebar, Spinner, TitleBar, movePointer, pressPointer } from "./app-window";
import { Script, ending, rise, useWalkthrough, within } from "./walkthrough";
import "./previews-demo.css";

/** What's asked: one spec item, which the Swarm Manager hands to three agents. */
const ITEM = "Try three designs for the pricing page";

/** Each agent's design (Agent 1, 2, 3): its preview's title, and the port its server got (a free one, picked by the app). */
const DESIGNS = [
  { title: "Tiered cards", port: 53187 },
  { title: "Comparison table", port: 53104 },
  { title: "Yearly toggle", port: 53121 },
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
 * The walkthrough, in milliseconds from its start (about 22s). The item comes into the input box whole and is sent; the
 * Swarm Manager starts three agents (a tab each). They finish out of order (2, 3, then 1), each with a preview of its design
 * running, and as each does, the Swarm Manager's note comes in under the item: a link to its preview, named by its agent's
 * tab. The user clicks the first: its page opens beside the spec at once, in the Swarm Manager's column, loading a moment as
 * its server starts, then there; the user stays on the spec, where the others come in and the item's done. Then the last:
 * Agent 1's page, the same way, in its place.
 */
function script() {
  const s = new Script<Frame>();
  s.time = 1000;
  s.after(600, (f) => void (f.typed = ITEM));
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
 * Previews, as the app has them: a task's spec item, its Swarm Manager's agents (a tab each) each making a design and
 * starting a preview of it, finishing out of order; the Swarm Manager's note under the item for each, a link to its preview,
 * named by its agent's tab (Agent 2 › Comparison table); clicked, its page opens beside the spec, in the Swarm Manager's own
 * column, running at its own address, the user staying where they are.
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
        aria-label="Void: a task's Swarm Manager hands three designs for a pricing page to three agents, which finish out of order, each with a preview running; under the item, a link to each preview, named by its agent's tab, which opens the page running beside the spec"
      >
        <Sidebar projects={["desktop", "site", "api"]} board={null} />
        <TitleBar project="site" title="Pricing page" />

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

        <aside className="aw-side">{shown !== null && <Browser design={shown} loading={frame.loading} />}</aside>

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
 * named by its host as it has no title yet, its reload a spinner, its page blank.
 */
function Browser({ design, loading }: { design: number; loading: boolean }) {
  const port = DESIGNS[design]?.port;
  return (
    <div className="pv-panel">
      <div className="aw-tabs pv-tabs">
        <span className="aw-tab selected">
          <LuGlobe /> {loading ? `localhost:${port}` : "Pricing"}
        </span>
        <LuPlus className="aw-tab-add" />
      </div>
      <div className="pv-bar">
        <LuArrowLeft className="pv-off" />
        <LuArrowRight className="pv-off" />
        {loading ? <Spinner /> : <LuRotateCw />}
        <span className="pv-address">http://localhost:{port}/pricing</span>
      </div>
      <div className="pv-viewport">{!loading && <Page design={design} />}</div>
    </div>
  );
}

/** The plans every design shows: its name, its price a month, what's in it. */
const PLANS = [
  { name: "Starter", price: 0, features: ["3 projects", "1 member"], cta: "Start free" },
  { name: "Pro", price: 12, features: ["Unlimited projects", "5 members"], cta: "Upgrade" },
  { name: "Team", price: 29, features: ["Everything in Pro", "SSO"], cta: "Contact us" },
];

/** A design's page, as it runs: a pricing page of the site the task is in, light, as a site is; its questions under it, the site's own. */
function Page({ design }: { design: number }) {
  return (
    <div className="pv-page">
      <div className="pv-nav">
        <span className="pv-logo">
          <i />
          Acme
        </span>
        <span>Docs</span>
        <span>Pricing</span>
        <span className="pv-nav-cta">Sign in</span>
      </div>
      {[<Cards key="cards" />, <Table key="table" />, <Toggle key="toggle" />][design]}
      <div className="pv-faq">
        <h5>Frequently asked questions</h5>
        {["Can I change plans later?", "Is there a free trial?", "What counts as a project?"].map((question) => (
          <div key={question}>
            {question}
            <LuPlus />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Agent 1's: three tiers, side by side, the middle one picked out. */
function Cards() {
  return (
    <>
      <Heading title="Pricing that grows with you" line="Start free, and upgrade when your team does." />
      <div className="pv-cards">
        {PLANS.map((plan) => (
          <div key={plan.name} className={`pv-card${plan.name === "Pro" ? " picked" : ""}`}>
            {plan.name === "Pro" && <span className="pv-badge">Popular</span>}
            <span className="pv-plan">{plan.name}</span>
            <span className="pv-price">
              ${plan.price}
              <small>/mo</small>
            </span>
            <ul>
              {plan.features.map((feature) => (
                <li key={feature}>
                  <LuCheck />
                  {feature}
                </li>
              ))}
            </ul>
            <span className="pv-button">{plan.cta}</span>
          </div>
        ))}
      </div>
    </>
  );
}

/** What each plan has, row by row, for Agent 2's table: a value, or whether it's in it. */
const ROWS: [string, (string | boolean)[]][] = [
  ["Projects", ["3", "Unlimited", "Unlimited"]],
  ["Members", ["1", "5", "Unlimited"]],
  ["Custom domains", [false, true, true]],
  ["Analytics", [false, true, true]],
  ["SSO", [false, false, true]],
  ["Priority support", [false, false, true]],
];

/** Agent 2's: the plans as columns of a table, what each has row by row, Pro's column picked out. */
function Table() {
  return (
    <>
      <Heading title="Compare plans" line="Everything you get, side by side." />
      <div className="pv-table">
        <span className="pv-th" />
        {PLANS.map((plan) => (
          <span key={plan.name} className={`pv-th${plan.name === "Pro" ? " picked" : ""}`}>
            <span className="pv-plan">{plan.name}</span>
            <span className="pv-price">
              ${plan.price}
              <small>/mo</small>
            </span>
          </span>
        ))}
        {ROWS.map(([label, values]) => (
          <Row key={label} label={label} values={values} />
        ))}
        <span className="pv-td pv-foot" />
        {PLANS.map((plan) => (
          <span key={plan.name} className={`pv-td pv-foot${plan.name === "Pro" ? " picked" : ""}`}>
            <span className="pv-button">{plan.cta}</span>
          </span>
        ))}
      </div>
    </>
  );
}

function Row({ label, values }: { label: string; values: (string | boolean)[] }) {
  return (
    <>
      <span className="pv-td pv-label">{label}</span>
      {values.map((value, i) => (
        <span key={i} className={`pv-td${i === 1 ? " picked" : ""}`}>
          {value === true ? <LuCheck className="pv-yes" /> : value === false ? <LuMinus className="pv-no" /> : value}
        </span>
      ))}
    </>
  );
}

/** Agent 3's: one plan, billed monthly or yearly (yearly picked, its saving said), what's in it, and its trial. */
function Toggle() {
  return (
    <>
      <Heading title="One plan. Everything in it." line="Try it free for 14 days." />
      <div className="pv-toggle">
        <span>Monthly</span>
        <span className="on">
          Yearly <b>−20%</b>
        </span>
      </div>
      <div className="pv-card pv-solo picked">
        <span className="pv-plan">Pro</span>
        <span className="pv-price">
          $10<small>/mo</small>
          <s>$12</s>
        </span>
        <span className="pv-billed">$120 billed yearly</span>
        <ul>
          {["Unlimited projects", "Custom domains", "Analytics", "Priority support"].map((feature) => (
            <li key={feature}>
              <LuCheck />
              {feature}
            </li>
          ))}
        </ul>
        <span className="pv-button">Start free trial</span>
      </div>
    </>
  );
}

function Heading({ title, line }: { title: string; line: ReactNode }) {
  return (
    <div className="pv-heading">
      <h4>{title}</h4>
      <p>{line}</p>
    </div>
  );
}
