"use client";

import { useLayoutEffect, useRef } from "react";
import { LuCheck, LuFlaskConical, LuX } from "react-icons/lu";
import { GroupHeading, ME, MORGAN, Pointer, Replay, Sidebar, Spinner, TaskBox, TaskRow, TitleBar, movePointer, pressPointer, type Group } from "./app-window";
import { Script, ending, useWalkthrough, within } from "./walkthrough";

/** The board's tasks: yours, sent from its box as it plays, then your teammate's, added as it goes. */
const TASKS: Record<string, { title: string; person: string; time: string }> = {
  pay: { title: "Add Apple Pay to checkout", person: ME, time: "now" },
  webhooks: { title: "Stripe webhooks retry on 5xx", person: ME, time: "now" },
  dark: { title: "Dark mode for settings", person: ME, time: "now" },
  node: { title: "Upgrade to Node 22", person: MORGAN, time: "now" },
  alt: { title: "Alt text for product images", person: MORGAN, time: "now" },
};

/** A task's test agent: running its tests (how many it's run of how many), done (passed, or how many failed), or fixing what failed. */
type Test = { state: "testing"; done: number; total: number } | { state: "passed"; total: number } | { state: "failed"; failed: number } | { state: "fixing"; failed: number };

/** The board's groups, in its order (In PR and Done left out). */
type Shown = Extract<Group, "needs_you" | "working" | "ready" | "backlog">;

/** The window at a moment of the walkthrough. */
interface Frame {
  /** What's in the board's box, to be sent; and the send button, pressed. */
  typed: string;
  pressed: boolean;
  /** Each group's tasks, in the board's order. */
  groups: Record<Shown, string[]>;
  /** Tasks that just came in, lit a moment. */
  fresh: string[];
  /** Each task's test agent, on its row. */
  tests: Record<string, Test>;
  /** The user's pointer: on its way to a backlog task's Start, over it (its row pointed at), pressing it; off; gone. */
  pointer: { kind: "start"; key: string; phase: "in" | "over" | "press" } | { kind: "out" } | null;
}

/** Empty: no tasks yet. */
const START: Frame = { typed: "", pressed: false, groups: { needs_you: [], working: [], ready: [], backlog: [] }, fresh: [], tests: {}, pointer: null };

const copy = (frame: Frame): Frame => ({
  ...frame,
  groups: { needs_you: [...frame.groups.needs_you], working: [...frame.groups.working], ready: [...frame.groups.ready], backlog: [...frame.groups.backlog] },
  fresh: [...frame.fresh],
  tests: Object.fromEntries(Object.entries(frame.tests).map(([key, test]) => [key, { ...test }])),
  pointer: frame.pointer && { ...frame.pointer },
});

/** The board's tasks, group by group, in order: what changes as one moves to another group. */
const layout = (frame: Frame) => Object.values(frame.groups).map((keys) => keys.join()).join("|");

/**
 * The walkthrough, in milliseconds from its start. The board starts empty. You send three tasks from its box, one after
 * another: the first queued (to Backlog), the others at work at once, each at the top of Working. Your teammate adds one.
 * You start the queued one (its Start, pointed at and pressed): it's at the top of Working. Then they move by themselves,
 * out of the order they started in: one's done, down to Ready, its tests running there and passing; the one you queued
 * needs you, up to Needs you at the top; your teammate adds another; the rest are done as the first was, till what's left
 * is the one that needs you and the one just added.
 */
function script() {
  const s = new Script<Frame>();
  s.time = 1000;
  // Sent from the box: what's typed there whole, the button pressed, then the task on the board, `to` its group's top.
  const send = (key: string, to: Shown) => {
    s.after(500, (f) => void (f.typed = TASKS[key]?.title ?? ""));
    s.after(800, (f) => void (f.pressed = true));
    s.after(120, (f) => {
      f.typed = "";
      f.pressed = false;
      f.groups[to].unshift(key);
      f.fresh = [key];
    });
  };
  send("pay", "backlog");
  send("webhooks", "working");
  send("dark", "working");
  // Your teammate adds one: at the top of Working.
  s.after(1300, (f) => {
    f.groups.working.unshift("node");
    f.fresh = ["node"];
  });
  // You start the queued one: to its Start, over it (its row pointed at, Start shown), pressed; it's at work, and Backlog's gone.
  s.after(900, (f) => void (f.pointer = { kind: "start", key: "pay", phase: "in" }));
  s.after(1100, (f) => void (f.pointer = { kind: "start", key: "pay", phase: "over" }));
  s.after(500, (f) => void (f.pointer = { kind: "start", key: "pay", phase: "press" }));
  s.after(300, (f) => {
    f.groups.backlog = f.groups.backlog.filter((k) => k !== "pay");
    f.groups.working.unshift("pay");
    f.fresh = [];
    f.pointer = { kind: "out" };
  });
  s.after(900, (f) => void (f.pointer = null));
  // A task done: it moves down to the top of Ready, and its tests run by themselves there, `tick` apart, then pass.
  const done = (key: string, at: number, total: number, tick: number) => {
    s.at(at, (f) => {
      f.groups.working = f.groups.working.filter((k) => k !== key);
      f.groups.ready.unshift(key);
    });
    for (let k = 0; k <= 8; k++) s.at(at + 700 + k * tick, (f) => void (f.tests[key] = { state: "testing", done: Math.round((total * k) / 8), total }));
    s.at(at + 700 + 8 * tick + 250, (f) => void (f.tests[key] = { state: "passed", total }));
    return at + 700 + 8 * tick + 250;
  };
  // Out of the order they started in: the last you sent is done first; the queued one needs you; your teammate adds another;
  // then the rest at work are done, one after the other.
  const first = s.time + 900;
  done("dark", first, 46, 350);
  s.at(first + 1600, (f) => {
    f.groups.working = f.groups.working.filter((k) => k !== "pay");
    f.groups.needs_you.unshift("pay");
  });
  s.at(first + 2900, (f) => {
    f.groups.working.unshift("alt");
    f.fresh = ["alt"];
  });
  done("webhooks", first + 3800, 31, 350);
  const last = done("node", first + 5600, 22, 300);
  s.at(last + 1800, () => {});
  return s.sorted();
}

const END = ending(START, script(), copy);

const GROUP_LABEL: Record<Shown, string> = { needs_you: "Needs you", working: "Working", ready: "Ready", backlog: "Backlog" };

/**
 * A task's test agent, after its title: running (a flask, how many of its tests it's run), passed, failed, or fixing what
 * failed. `pop`: it came in as the walkthrough played (not there from its start), so it pops in.
 */
function TestTag({ test, pop }: { test: Test; pop: boolean }) {
  const [icon, words] = {
    testing: [<LuFlaskConical key="i" className="aw-test-icon" />, test.state === "testing" ? `Testing ${test.done}/${test.total}` : ""],
    passed: [<LuCheck key="i" />, test.state === "passed" ? `${test.total} passed` : ""],
    failed: [<LuX key="i" />, test.state === "failed" ? `${test.failed} failed` : ""],
    fixing: [<Spinner key="i" />, test.state === "fixing" ? `Fixing ${test.failed} failed` : ""],
  }[test.state];
  return (
    <span className={`aw-tag aw-test ${test.state}${pop ? " pop" : ""}`}>
      {icon}
      {words}
    </span>
  );
}

/**
 * Task-based: a project's board, as the app has it, from empty. Tasks sent from its box are there at once (queued in
 * Backlog till they're started, or at work), shared with your team, whose new tasks come in as they make them; then they
 * move by themselves: the one that needs you up to the top, those done down to Ready, where their tests run by
 * themselves, what they find landing on each task's row.
 */
export default function TasksDemo() {
  const windowRef = useRef<HTMLDivElement>(null);
  const typedRef = useRef<HTMLSpanElement>(null);
  const pointerRef = useRef<HTMLSpanElement>(null);
  /** Where the pointer is, in the window's pixels. */
  const aim = useRef({ x: 0, y: 0 });
  /** Where each task's row was, before the board's order changed (none came or went): each moves from there to its new place. */
  const tops = useRef<Map<string, number> | null>(null);
  /** What moves as the board's order changes: its tasks' rows, and its groups' headings (keyed by their group). */
  const rows = (win: HTMLElement) => [...win.querySelectorAll<HTMLElement>(".aw-task[data-key], .aw-group[data-group] > .aw-heading")];
  const keyOf = (el: HTMLElement) => el.dataset.key ?? `group:${el.parentElement?.dataset.group ?? ""}`;
  const { frame, live, ended, replay } = useWalkthrough(windowRef, {
    start: START,
    end: END,
    steps: script,
    copy,
    before: (next, shown) => {
      const win = windowRef.current;
      const same = Object.values(next.groups).flat().sort().join() === Object.values(shown.groups).flat().sort().join();
      if (win && same && layout(next) !== layout(shown)) tops.current = new Map(rows(win).map((row) => [keyOf(row), within(win, row.getBoundingClientRect()).y]));
    },
  });

  const order = layout(frame);
  // Moved: a task going to another group goes from where it was to its place, the others closing up and opening for it.
  useLayoutEffect(() => {
    const win = windowRef.current;
    const was = tops.current;
    tops.current = null;
    if (!win || !was) return;
    for (const row of rows(win)) {
      const key = keyOf(row);
      const from = was.get(key);
      const to = within(win, row.getBoundingClientRect()).y;
      if (from === undefined || Math.abs(from - to) < 1) continue;
      const animation = row.animate([{ transform: `translateY(${from - to}px)` }, { transform: "none" }], { duration: 700, easing: "cubic-bezier(0.4, 0, 0.2, 1)" });
      // A task going to another group passes over the rows between: over them, on the page's color, till it's there.
      if (Math.abs(from - to) > 40 && row.matches(".aw-task")) {
        row.classList.add("passing");
        animation.finished.then(() => row.classList.remove("passing"), () => row.classList.remove("passing"));
      }
    }
  }, [order]);

  // The pointer: in from the foot to a backlog task's Start, pressing it; off down to the right.
  const pointerKey = frame.pointer ? `${frame.pointer.kind}:${"phase" in frame.pointer ? frame.pointer.phase : ""}:${"key" in frame.pointer ? frame.pointer.key : ""}` : "";
  useLayoutEffect(() => {
    const win = windowRef.current;
    const pointer = pointerRef.current;
    const p = frame.pointer;
    if (!win || !pointer) return;
    // Gone with its walkthrough: played again, the pointer comes in from the foot again.
    if (!p) return void (aim.current = { x: 0, y: 0 });
    if (p.kind === "out") return void movePointer(pointer, aim.current, { x: aim.current.x + 110, y: aim.current.y + 140 }, 800, [1, 0]);
    if (p.phase === "in") {
      const button = win.querySelector(`.aw-task[data-key="${p.key}"] .aw-row-button`);
      if (!button) return;
      const r = within(win, button.getBoundingClientRect());
      // Its tip just past the icon's middle, so the icon shows.
      const to = { x: r.x + r.width / 2 + 3, y: r.y + r.height / 2 + 3 };
      movePointer(pointer, { x: win.offsetWidth * 0.7, y: win.offsetHeight + 12 }, to, 1100);
      aim.current = to;
    } else if (p.phase === "press") pressPointer(pointer, aim.current);
  }, [pointerKey]);

  const pointedAt = frame.pointer?.kind === "start" && frame.pointer.phase !== "in" ? frame.pointer.key : null;
  const groups = (Object.keys(frame.groups) as Shown[]).filter((group) => frame.groups[group].length > 0);
  return (
    <>
      <div
        ref={windowRef}
        className={`aw board${live ? " live" : ""}`}
        role="img"
        aria-label="Void: tasks sent to an empty board, one queued then started, a teammate adding theirs, the one that needs you rising to the top, and a test agent on each task that's done"
      >
        <Sidebar projects={["web", "api", "mobile"]} board="web" />
        <TitleBar project="web" />
        <main className="aw-main">
          <div className="aw-groups">
            {groups.length === 0 && <p className="aw-empty">Send a task to get started</p>}
            {groups.map((group) => (
              <section key={group} className="aw-group" data-group={group}>
                <GroupHeading group={group} label={GROUP_LABEL[group]} count={frame.groups[group].length} />
                {frame.groups[group].map((key) => {
                  const task = TASKS[key];
                  if (!task) return null;
                  const test = frame.tests[key];
                  const classes = [frame.fresh.includes(key) && "fresh", pointedAt === key && "hover"].filter(Boolean).join(" ");
                  const tags = test && <TestTag key={test.state} test={test} pop={!START.tests[key]} />;
                  return <TaskRow key={key} data-key={key} title={task.title} person={task.person} time={task.time} start={group === "backlog"} className={classes} tags={tags} />;
                })}
              </section>
            ))}
          </div>
          <TaskBox typed={frame.typed} pressed={frame.pressed} typedRef={typedRef} />
        </main>
        <Pointer pointerRef={pointerRef} />
      </div>
      <Replay shown={ended} onClick={replay} />
    </>
  );
}
