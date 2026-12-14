"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { LuAppWindow, LuArrowLeft, LuArrowRight, LuBot, LuCheck, LuChevronDown, LuChevronRight, LuGlobe, LuInfo, LuMinus, LuPanelRight, LuPlus, LuRotateCw } from "react-icons/lu";
import { Composer, Pointer, Replay, Sidebar, Spinner, TitleBar, movePointer, pressPointer } from "./app-window";
import { Script, ending, rise, useWalkthrough, within } from "./walkthrough";
import "./previews-demo.css";

/** What's asked: one spec item, which the Swarm Manager hands to three agents. */
const ITEM = "Try three designs for the pricing page";

/**
 * Each agent's design (Agent 1, 2, 3): its chat's title (its preview's too), what the Swarm Manager asked of it, what it
 * said once it was done, and the port its preview's server got (a free one, picked by the app).
 */
const DESIGNS = [
  {
    title: "Tiered cards",
    brief: "Redesign the pricing page as tiered cards, Pro's picked out. When it's done, start a preview of the site running.",
    done: "Done: three cards, Pro's marked Popular.",
    port: 53187,
  },
  {
    title: "Comparison table",
    brief: "Redesign the pricing page as a comparison table, Pro's column picked out. When it's done, start a preview of the site running.",
    done: "Done: one comparison table, a column a plan.",
    port: 53104,
  },
  {
    title: "Yearly toggle",
    brief: "Redesign the pricing page as one plan, billed monthly or yearly. When it's done, start a preview of the site running.",
    done: "Done: one plan, billed monthly or yearly.",
    port: 53121,
  },
];

/** The order the agents finish in: Agent 2's, then 3's, then 1's. A note under the item each, in that order. */
const FINISHED = [1, 2, 0];

/** Where the pointer goes: a note's link (by its place among the notes), or the Swarm Manager's tab. */
type Target = { note: number } | "manager";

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
  /** The tab shown: the Swarm Manager's (its spec), or an agent's (its chat, its page beside it), by its design. */
  view: "manager" | number;
  /** The spec's been left and come back to: what changed meanwhile is just there. */
  back: boolean;
  /** The note whose link the pointer's on (its line in the text's color, as a link's is pointed at). */
  over: number | null;
  /** The agent's page, loading while its preview's server starts: its tab blank, its reload a spinner. */
  loading: boolean;
  /** The user's pointer: going to a note's link or the Swarm Manager's tab, pressing it; going away; gone. */
  pointer: { to: Target; press: boolean } | "out" | null;
}

const START: Frame = { typed: "", pressed: false, item: "none", agents: 0, notes: 0, view: "manager", back: false, over: null, loading: false, pointer: null };

const copy = (frame: Frame): Frame => ({ ...frame, pointer: frame.pointer && (frame.pointer === "out" ? "out" : { ...frame.pointer }) });

/**
 * The walkthrough, in milliseconds from its start (about 26s). The item comes into the input box whole and is sent; the
 * Swarm Manager starts three agents (a tab each). They finish out of order (2, 3, then 1), each with a preview of its design
 * running, and as each does, the Swarm Manager's note comes in under the item: a link to its agent and its preview. The user
 * clicks the first: Agent 2's tab at once, its chat, and beside it its page, loading a moment as its server starts, then
 * there. They go back to the Swarm Manager's tab (its column closed: it opened none), where the others came in meanwhile and
 * the item's done, and click the last: Agent 1's, the same way.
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
  /** The pointer to `to` (on a link, pointing at it once there), pressed, `ms` on: what it opens shows at once. */
  const click = (to: Target, ms: number, open: (f: Frame) => void) => {
    at(ms, (f) => void (f.pointer = { to, press: false }));
    if (to !== "manager") at(ms + 1100, (f) => void (f.over = to.note));
    at(ms + 1200, (f) => void (f.pointer = { to, press: true }));
    at(ms + 1350, (f) => {
      f.over = null;
      open(f);
    });
  };
  /** A note's link, clicked: its agent's tab, at once; its page loading beside it while its server starts, then there. */
  const agent = (note: number, ms: number) => {
    click({ note }, ms, (f) => {
      f.view = FINISHED[note] ?? 0;
      f.loading = true;
    });
    at(ms + 1350 + 1200, (f) => void (f.loading = false));
  };
  agent(0, 7300);
  click("manager", 13300, (f) => {
    f.view = "manager";
    f.back = true;
  });
  agent(2, 16200);
  at(19400, (f) => void (f.pointer = "out"));
  at(20300, (f) => void (f.pointer = null));
  // A while on Agent 1's chat and page before it ends.
  at(23500, () => {});
  return s.sorted();
}

const END = ending(START, script(), copy);

/** Where a target is: a note's link, or the Swarm Manager's tab. */
function find(win: HTMLElement, to: Target): Element | null {
  if (to === "manager") return win.querySelector(".aw-main .aw-tabs .aw-tab");
  return win.querySelectorAll(".pv-note")[to.note]?.querySelector(".pv-crumb") ?? null;
}

/**
 * Previews, as the app has them: a task's spec item, its Swarm Manager's agents (a tab each) each making a design and
 * starting a preview of it, finishing out of order; the Swarm Manager's note under the item for each, a link to its agent's
 * preview; clicked, that agent's tab, its chat, and beside it its page, running at its own address. Each tab has its own
 * column: the Swarm Manager's is closed, as it opened none.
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

  // The pointer: in from the window's foot to the first note's link, a click; to the Swarm Manager's tab; to the last note's
  // link; then off.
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

  const agent = frame.view === "manager" ? null : frame.view;
  return (
    <>
      <div
        ref={windowRef}
        className={`aw pv${live ? " live" : ""}${agent === null ? "" : " open"}${agent !== null || frame.back ? " switched" : ""}`}
        role="img"
        aria-label="Void: a task's Swarm Manager hands three designs for a pricing page to three agents, which finish out of order, each with a preview running; under the item, a link to each agent's preview, which opens its tab, its chat and its page running beside it"
      >
        <Sidebar projects={["desktop", "site", "api"]} board={null} />
        <TitleBar project="site" title="Pricing page" />

        <main className="aw-main">
          <div className="aw-tabs">
            <LuArrowLeft className="aw-back" />
            <span className={`aw-tab${agent === null ? " selected" : ""}`}>Swarm Manager</span>
            {Array.from({ length: frame.agents }, (_, i) => (
              <span key={i} className={`aw-tab aw-tab-new${agent === i ? " selected" : ""}`}>
                Agent {i + 1}
              </span>
            ))}
            <LuPlus className="aw-tab-add" />
            <span className="aw-grow" />
            <LuPanelRight className="aw-dim aw-bar-icon" />
          </div>
          {agent === null ? <Spec frame={frame} sent={sent} /> : <AgentChat design={agent} />}
          <Composer typed={frame.typed} pressed={frame.pressed} typedRef={typedRef} placeholder={agent === null ? "Add to the spec" : "Reply"} />
        </main>

        <aside className="aw-side">{agent !== null && <Browser design={agent} loading={frame.loading} />}</aside>

        <Pointer pointerRef={pointerRef} />
      </div>
      <Replay shown={ended} onClick={replay} />
    </>
  );
}

/** The Swarm Manager's tab: the spec, its one item, and under it a note for each agent that's finished. */
function Spec({ frame, sent }: { frame: Frame; sent: boolean }) {
  return (
    <div className={`aw-spec${frame.back ? " pv-back" : ""}`}>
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
 * The Swarm Manager's link to an agent's preview, as the app draws one: the agent's chat, then its preview, a › between, one
 * link (one line under all of it, in the text's color while it's pointed at: `over`).
 */
function Crumb({ design, over }: { design: number; over: boolean }) {
  return (
    <span className={`pv-crumb${over ? " over" : ""}`}>
      <LuBot />
      {DESIGNS[design]?.title}
      <LuChevronRight className="pv-crumb-sep" />
      <LuAppWindow />
      Preview
    </span>
  );
}

/** An agent's tab: its chat, a conversation: what the Swarm Manager asked of it, then its reply, its preview's line and link. */
function AgentChat({ design }: { design: number }) {
  const shown = DESIGNS[design];
  if (!shown) return null;
  const { title, brief, done } = shown;
  return (
    <div className="pv-chat">
      <div className="pv-message">{brief}</div>
      <div className="pv-reply">
        <div className="pv-tool">
          <LuAppWindow />
          Preview: {title}
        </div>
        <p>
          {done}{" "}
          <span className="pv-crumb">
            <LuAppWindow />
            Preview
          </span>
        </p>
      </div>
    </div>
  );
}

/**
 * An agent's column: the browser tab its preview opened in, at its address, its page; `loading` (its server starting), the tab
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
