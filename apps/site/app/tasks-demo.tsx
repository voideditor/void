"use client";

import { useLayoutEffect, useRef } from "react";
import { GroupHeading, ME, MORGAN, Pointer, Replay, Sidebar, TaskBox, TaskRow, TitleBar, movePointer, pressPointer, type Ready, type Status } from "./app-window";
import { Script, ending, rise, useWalkthrough, within } from "./walkthrough";

/** The board's tasks: yours, sent from its box as it plays; your teammate's, coming in as they start them. */
const TASKS: Record<string, { title: string; person: string }> = {
  pay: { title: "Add Apple Pay to checkout", person: ME },
  webhooks: { title: "Stripe webhooks retry on 5xx", person: ME },
  dark: { title: "Dark mode for settings", person: ME },
  search: { title: "Rate-limit the search API", person: ME },
  node: { title: "Upgrade to Node 22", person: MORGAN },
  alt: { title: "Alt text for product images", person: MORGAN },
};

/** The board's two groups of tasks: In progress, every started task; Backlog, those not started yet. (Bots, after them.) */
type Shown = "in_progress" | "backlog";

/** The window at a moment of the walkthrough. */
interface Frame {
  /** What's in the board's box, to be sent. */
  typed: string;
  /** Each group's tasks, in the board's order: newest first by when each was started (or queued), each kept there. */
  groups: Record<Shown, string[]>;
  /** Each task's status; its uncommitted lines (+N −M) while it has any; once it's done, what it's ready for. */
  status: Record<string, Status>;
  counts: Record<string, [number, number]>;
  ready: Record<string, Ready>;
  /** The status each task came onto the board with: its icon pops only as it changes from it. */
  from: Record<string, Status>;
  /** Your teammate's task that just came in, lit a moment. */
  fresh: string | null;
  /**
   * The user's pointer: on its way to a backlog task's Send; still there, as the next one slides under it; over it (its row
   * pointed at); pressing it. Off; gone.
   */
  pointer: { key: string; phase: "in" | "still" | "over" | "press" } | "out" | null;
}

/** Empty: no tasks yet. */
const START: Frame = { typed: "", groups: { in_progress: [], backlog: [] }, status: {}, counts: {}, ready: {}, from: {}, fresh: null, pointer: null };

const copy = (frame: Frame): Frame => ({
  ...frame,
  groups: { in_progress: [...frame.groups.in_progress], backlog: [...frame.groups.backlog] },
  status: { ...frame.status },
  counts: { ...frame.counts },
  ready: { ...frame.ready },
  from: { ...frame.from },
  pointer: frame.pointer && (frame.pointer === "out" ? "out" : { ...frame.pointer }),
});

/** The board's tasks, group by group, in order: what changes as one comes in, is started, or moves up. */
const layout = (frame: Frame) => `${frame.groups.in_progress.join()}|${frame.groups.backlog.join()}`;

/** A task at the top of In progress, as one just started is (the newest first); it keeps that place as it changes. */
const toTop = (frame: Frame, key: string) => {
  frame.groups.backlog = frame.groups.backlog.filter((k) => k !== key);
  frame.groups.in_progress = [key, ...frame.groups.in_progress.filter((k) => k !== key)];
};

/**
 * The walkthrough, in milliseconds from its start (about 27s). The board starts empty. You send a task from its box (↩) at
 * once, as it comes into view: whole in the box, then up into In progress, started, so In progress is there first. You
 * queue two more (⌘↩), one after another, each whole in the box, then up into the top of Backlog. Your teammate's first
 * comes in, at work, at the top of In progress, among yours. You start your queued ones, the first queued first: the pointer
 * to its Send, pressed; each, started, moves up to the top of In progress, and the next slides under the pointer. Then they
 * go by themselves, all at once, the lines each has changed and not committed (+N −M) growing: your teammate's second comes
 * in; Stripe's agent asks you something (its icon orange); your teammate's first is done (its check); you queue another as
 * they work; Apple Pay is done, its work committed, Ready to PR; dark mode is done, Ready to Merge (its agents' branches
 * into it). Each keeps its place as it changes, the board's newest first by when each was started: only its icon, and
 * what's after its title, tell.
 */
function script() {
  const s = new Script<Frame>();
  // Sent from the box: what's typed there whole, `pause` after it's empty, then sent: started (↩), to the top of In progress,
  // at work; or queued (⌘↩), to the top of Backlog.
  const send = (key: string, pause: number, started: boolean) => {
    s.after(pause, (f) => void (f.typed = TASKS[key]?.title ?? ""));
    s.after(900, (f) => {
      f.typed = "";
      if (started) toTop(f, key);
      else f.groups.backlog.unshift(key);
      f.status[key] = f.from[key] = started ? "working" : "backlog";
    });
  };
  // Your teammate's, started on their computer: at the top of In progress, at work, lit a moment.
  const arrive = (key: string) => (f: Frame) => {
    toTop(f, key);
    f.status[key] = f.from[key] = "working";
    f.fresh = key;
  };
  // A backlog task started by its Send (the pointer over it, `over` after it got there, pressing it): it's at work, at the
  // top of In progress; the pointer stays for the `next`, sliding under it (pointed at once it's there), or goes.
  const start = (key: string, next: string | null, over: number) => {
    s.after(over, (f) => void (f.pointer = { key, phase: "over" }));
    s.after(450, (f) => void (f.pointer = { key, phase: "press" }));
    s.after(300, (f) => {
      toTop(f, key);
      f.status[key] = "working";
      f.pointer = next ? { key: next, phase: "still" } : "out";
    });
  };
  send("pay", 0, true);
  send("webhooks", 500, false);
  send("dark", 500, false);
  s.after(1000, arrive("node"));
  // Once it's in and the rest have made room: the pointer in from the foot to the first queued's Send.
  s.after(800, (f) => void (f.pointer = { key: "webhooks", phase: "in" }));
  start("webhooks", "dark", 1100);
  start("dark", null, 500);
  s.after(900, (f) => void (f.pointer = null));

  // Their uncommitted lines as they go, the board looking again every few seconds.
  const lines = (key: string, at: number, counts: [number, number]) => s.at(at, (f) => void (f.counts[key] = counts));
  lines("pay", 8600, [8, 1]);
  lines("pay", 11200, [31, 4]);
  lines("pay", 14000, [64, 9]);
  lines("pay", 17200, [97, 12]);
  lines("webhooks", 10000, [5, 2]);
  lines("webhooks", 12300, [18, 3]);
  lines("dark", 11600, [12, 3]);
  lines("dark", 14600, [46, 11]);
  lines("dark", 17800, [118, 29]);
  lines("dark", 22000, [164, 37]);
  s.at(12800, arrive("alt"));
  // Stripe's agent asks you something: its icon orange, in its place; what it's changed so far still there.
  s.at(13900, (f) => void (f.status.webhooks = "needs_you"));
  // Your teammate's first is done: its check (nothing more on a teammate's row), in its place.
  s.at(16000, (f) => void (f.status.node = "ready"));
  // You queue another as they work: Backlog's back.
  s.time = 17600;
  send("search", 500, false);
  // Done, its work committed: its check, in its place, and what it's ready for in place of its lines.
  const done = (key: string, at: number, ready: Ready) =>
    s.at(at, (f) => {
      f.status[key] = "ready";
      delete f.counts[key];
      f.ready[key] = ready;
    });
  done("pay", 21200, "pr");
  done("dark", 24800, "merge");
  s.at(27400, () => {});
  return s.sorted();
}

const END = ending(START, script(), copy);

const GROUP_LABEL: Record<Shown, string> = { in_progress: "In progress", backlog: "Backlog" };

/**
 * Task-based: a project's board, as the app has it, from empty. Tasks sent from its box move up into In progress, started
 * at once, or into its Backlog, queued, and started from there, into In progress, the only move a task makes; shared with
 * your team, whose tasks come in as they start them. Each task's status is an icon by its title, changing in place as its agent goes (Working, Needs you, its
 * check once it's done); its uncommitted lines while it works; once it's done and its work's committed, what it's ready for
 * (Ready to PR, Ready to Merge). Each keeps its place as it changes, newest first by when it was started. Then Bots, its PR
 * reviewers, folded.
 */
export default function TasksDemo() {
  const windowRef = useRef<HTMLDivElement>(null);
  const typedRef = useRef<HTMLSpanElement>(null);
  const pointerRef = useRef<HTMLSpanElement>(null);
  /** Where the pointer is, in the window's pixels. */
  const aim = useRef({ x: 0, y: 0 });
  /**
   * The board, before it changed: where each task's row and each group's heading was (each moves from there to its new
   * place); the task that moved to the top (started); the one just queued from the box, and where what
   * was typed there was as it was sent (it moves up from there).
   */
  const was = useRef<{ tops: Map<string, number>; moved: string | null; sent: { key: string; rect: DOMRect } | null } | null>(null);
  /** What moves as the board changes: its tasks' rows, and its groups' headings (keyed by their group). */
  const rows = (win: HTMLElement) => [...win.querySelectorAll<HTMLElement>(".aw-task[data-key], .aw-group[data-group] > .aw-heading")];
  const keyOf = (el: HTMLElement) => el.dataset.key ?? `group:${el.parentElement?.dataset.group ?? ""}`;
  const { frame, live, ended, replay } = useWalkthrough(windowRef, {
    start: START,
    end: END,
    steps: script,
    copy,
    before: (next, shown) => {
      const win = windowRef.current;
      if (!win || layout(next) === layout(shown)) return;
      const first = next.groups.in_progress[0];
      // Yours just sent from the box (started, or queued) rises from it; your teammate's comes in lit (`fresh`).
      const sent = [...next.groups.in_progress, ...next.groups.backlog].find((key) => !shown.status[key] && TASKS[key]?.person === ME);
      const said = typedRef.current?.querySelector(".aw-said");
      was.current = {
        tops: new Map(rows(win).map((row) => [keyOf(row), within(win, row.getBoundingClientRect()).y])),
        moved: first && shown.status[first] && shown.groups.in_progress[0] !== first ? first : null,
        sent: sent && said ? { key: sent, rect: said.getBoundingClientRect() } : null,
      };
    },
  });

  const order = layout(frame);
  // The board changed: a task queued moves up from the box into its place; one started moves from where it was to the top,
  // over the rows between; the rest make way first, so it moves into room.
  useLayoutEffect(() => {
    const win = windowRef.current;
    const change = was.current;
    was.current = null;
    if (!win || !change) return;
    for (const row of rows(win)) {
      const key = keyOf(row);
      const label = row.querySelector<HTMLElement>(".aw-task-label");
      if (key === change.sent?.key && label) {
        // Its row carries its title up, over the rows it passes, on the page's color once it's out of the box; its icon, who
        // and when showing as it gets there.
        row.classList.add("rising");
        const done = () => row.classList.remove("rising");
        rise(win, change.sent.rect, label, row.querySelectorAll(".aw-status, :scope > :not(.aw-task-title)"), row).finished.then(done, done);
        row.animate([{ backgroundColor: "transparent" }, { backgroundColor: "var(--a-bg)", offset: 0.15 }, { backgroundColor: "var(--a-bg)" }], { duration: 650 });
        continue;
      }
      const top = change.tops.get(key);
      const to = within(win, row.getBoundingClientRect()).y;
      if (top === undefined || Math.abs(top - to) < 1) continue;
      if (key !== change.moved) {
        row.animate([{ transform: `translateY(${top - to}px)` }, { transform: "none" }], { duration: 420, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
        continue;
      }
      // Over the rows between, on the page's color, till it's there.
      row.classList.add("passing");
      const done = () => row.classList.remove("passing");
      row.animate([{ transform: `translateY(${top - to}px)` }, { transform: "none" }], { duration: 700, easing: "cubic-bezier(0.4, 0, 0.2, 1)" }).finished.then(done, done);
    }
  }, [order]);

  // The pointer: in from the foot to a backlog task's Send, pressing it; still as the next slides under it; off down to the right.
  const p = frame.pointer;
  const pointerKey = p === null || p === "out" ? String(p) : `${p.key}:${p.phase}`;
  useLayoutEffect(() => {
    const win = windowRef.current;
    const pointer = pointerRef.current;
    if (!win || !pointer) return;
    // Gone with its walkthrough: played again, the pointer comes in from the foot again.
    if (!p) return void (aim.current = { x: 0, y: 0 });
    if (p === "out") return void movePointer(pointer, aim.current, { x: aim.current.x + 110, y: aim.current.y + 140 }, 800, [1, 0]);
    if (p.phase === "in") {
      const send = win.querySelector(`.aw-task[data-key="${p.key}"] .aw-task-step .aw-row-button`);
      if (!send) return;
      const r = within(win, send.getBoundingClientRect());
      // Its tip just past the icon's middle, so the icon shows.
      const to = { x: r.x + r.width / 2 + 3, y: r.y + r.height / 2 + 3 };
      movePointer(pointer, { x: win.offsetWidth * 0.7, y: win.offsetHeight + 12 }, to, 1100);
      aim.current = to;
    } else if (p.phase === "press") pressPointer(pointer, aim.current);
  }, [pointerKey]);

  const pointedAt = p && p !== "out" && (p.phase === "over" || p.phase === "press") ? p.key : null;
  const groups = (["in_progress", "backlog"] as const).filter((group) => frame.groups[group].length > 0);
  return (
    <>
      <div
        ref={windowRef}
        className={`aw board${live ? " live" : ""}`}
        role="img"
        aria-label="Void: tasks sent from the box into an empty board, one started at once into In progress, two queued into its Backlog and started there, a teammate's coming in among them, each task's status an icon that changes in place, its uncommitted lines while its agent works, and Ready to PR or Ready to Merge once it's done"
      >
        <Sidebar projects={["web"]} board="web" />
        <TitleBar project="web" />
        <main className="aw-main">
          <div className="aw-groups">
            {groups.length === 0 && <p className="aw-empty">Send a task to get started</p>}
            {groups.map((group) => (
              <section key={group} className="aw-group" data-group={group}>
                <GroupHeading group={group} label={GROUP_LABEL[group]} count={frame.groups[group].length} />
                <div className="aw-rows">
                  {/* Each in its place in the board's order (`order`), its node never moved: moved, its animations would start again. */}
                  {Object.keys(TASKS).map((key) => {
                    const task = TASKS[key];
                    const status = frame.status[key];
                    const place = frame.groups[group].indexOf(key);
                    if (!task || !status || place === -1) return null;
                    const classes = [frame.fresh === key && "fresh", pointedAt === key && "hover"].filter(Boolean).join(" ");
                    // Its icon pops as it changes from the one it came in with (Backlog's, queued; Working's, started).
                    const pop = status !== frame.from[key];
                    return <TaskRow key={key} data-key={key} style={{ order: place }} title={task.title} person={task.person} time="now" status={status} pop={pop} counts={frame.counts[key]} ready={frame.ready[key]} className={classes} />;
                  })}
                </div>
              </section>
            ))}
            {/* Then Bots, its PR reviewers: the three every project starts with, folded. */}
            <section className="aw-group" data-group="bots">
              <GroupHeading group="bots" label="Bots" count={3} folded />
            </section>
          </div>
          <TaskBox typed={frame.typed} typedRef={typedRef} />
        </main>
        <Pointer pointerRef={pointerRef} />
      </div>
      <Replay shown={ended} onClick={replay} />
    </>
  );
}
