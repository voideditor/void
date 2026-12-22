"use client";

import { useLayoutEffect, useRef } from "react";
import { GroupHeading, ME, TEAMMATE, Pointer, Replay, Sidebar, TaskBox, TaskRow, TitleBar, movePointer, pressPointer, type Ready, type Status } from "./app-window";
import { Script, ending, rise, useWalkthrough, within } from "./walkthrough";

/** The board's tasks: yours, sent from its box as it plays; your teammate's, coming in as they start them. */
const TASKS: Record<string, { title: string; person: string }> = {
  pay: { title: "Add Apple Pay to checkout", person: ME },
  webhooks: { title: "Stripe webhooks retry on 5xx", person: ME },
  dark: { title: "Dark mode for settings", person: ME },
  search: { title: "Rate-limit the search API", person: ME },
  node: { title: "Upgrade to Node 22", person: TEAMMATE },
  alt: { title: "Alt text for product images", person: TEAMMATE },
};

/** The window at a moment of the walkthrough. Tasks stay in start order, newest first. */
interface Frame {
  typed: string;
  tasks: string[];
  status: Record<string, Status>;
  counts: Record<string, [number, number]>;
  ready: Record<string, Ready>;
  /** Your teammate's task that just came in, lit a moment. */
  fresh: string | null;
  pointer: "in" | "press" | "still" | "out" | null;
}

const START: Frame = { typed: "", tasks: [], status: {}, counts: {}, ready: {}, fresh: null, pointer: null };

const copy = (frame: Frame): Frame => ({
  ...frame,
  tasks: [...frame.tasks],
  status: { ...frame.status },
  counts: { ...frame.counts },
  ready: { ...frame.ready },
});

/** Every task goes straight to work. Your tasks rise from the box and your teammate's fade in. */
function script() {
  const s = new Script<Frame>();
  const start = (f: Frame, key: string) => {
    f.tasks.unshift(key);
    f.status[key] = "working";
  };
  const send = (key: string, at: number, click = false) => {
    s.at(at, (f) => void (f.typed = TASKS[key]?.title ?? ""));
    if (click) s.at(at + 900, (f) => void (f.pointer = "press"));
    s.at(at + (click ? 1160 : 900), (f) => {
      f.typed = "";
      if (click) f.pointer = "still";
      start(f, key);
    });
  };
  const arrive = (key: string) => (f: Frame) => {
    start(f, key);
    f.fresh = key;
  };

  send("pay", 0);
  s.at(1500, (f) => void (f.pointer = "in"));
  send("webhooks", 1500, true);
  send("dark", 3400, true);
  s.at(4800, (f) => void (f.pointer = "out"));
  s.at(5700, (f) => void (f.pointer = null));
  s.at(6000, arrive("node"));

  // Their uncommitted lines as they go, the board looking again every few seconds.
  const lines = (key: string, at: number, counts: [number, number]) => s.at(at, (f) => void (f.counts[key] = counts));
  lines("pay", 3900, [8, 1]);
  lines("pay", 8600, [21, 3]);
  lines("pay", 11200, [31, 4]);
  lines("pay", 14000, [64, 9]);
  lines("pay", 17200, [97, 12]);
  lines("webhooks", 7400, [5, 2]);
  lines("webhooks", 12300, [18, 3]);
  lines("dark", 9700, [12, 3]);
  lines("dark", 14600, [46, 11]);
  lines("dark", 17800, [118, 29]);
  lines("dark", 22000, [164, 37]);
  s.at(12800, arrive("alt"));
  // Stripe's agent asks you something: its icon orange, in its place; what it's changed so far still there.
  s.at(13900, (f) => void (f.status.webhooks = "needs_you"));
  // Your teammate's first is done: its check (nothing more on a teammate's row), in its place.
  s.at(16000, (f) => void (f.status.node = "ready"));
  send("search", 18100);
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

/** The board keeps each task in place while its status, changes and next action update. */
export default function TasksDemo() {
  const windowRef = useRef<HTMLDivElement>(null);
  const typedRef = useRef<HTMLSpanElement>(null);
  const pointerRef = useRef<HTMLSpanElement>(null);
  /** Where the pointer is, in the window's pixels. */
  const aim = useRef({ x: 0, y: 0 });
  /** Capture row positions and the typed title before inserting a task. */
  const was = useRef<{ tops: Map<HTMLElement, number>; sent: { key: string; rect: DOMRect } | null } | null>(null);
  const rows = (win: HTMLElement) => [...win.querySelectorAll<HTMLElement>(".aw-task[data-key]")];
  const { frame, live, ended, replay } = useWalkthrough(windowRef, {
    start: START,
    end: END,
    steps: script,
    copy,
    firstPlayFrom: (frame) => frame.tasks.length > 0,
    before: (next, shown) => {
      const win = windowRef.current;
      if (!win || next.tasks.length === shown.tasks.length) return;
      const first = next.tasks[0];
      const said = typedRef.current?.querySelector(".aw-said");
      was.current = {
        tops: new Map(rows(win).map((row) => [row, within(win, row.getBoundingClientRect()).y])),
        sent: first && TASKS[first]?.person === ME && said ? { key: first, rect: said.getBoundingClientRect() } : null,
      };
    },
  });

  // New tasks enter at the top. Older rows slide down to make room.
  useLayoutEffect(() => {
    const win = windowRef.current;
    const change = was.current;
    was.current = null;
    if (!win || !change) return;
    for (const row of rows(win)) {
      const label = row.querySelector<HTMLElement>(".aw-task-label");
      if (change.sent && row.dataset.key === change.sent.key && label) {
        // Its row carries its title up, over the rows it passes, on the page's color once it's out of the box; its icon, who
        // and when showing as it gets there.
        row.classList.add("rising");
        const done = () => row.classList.remove("rising");
        rise(win, change.sent.rect, label, row.querySelectorAll(".aw-status, :scope > :not(.aw-task-title)"), row).finished.then(done, done);
        row.animate([{ backgroundColor: "transparent" }, { backgroundColor: "var(--a-bg)", offset: 0.15 }, { backgroundColor: "var(--a-bg)" }], { duration: 650 });
        continue;
      }
      const top = change.tops.get(row);
      const to = within(win, row.getBoundingClientRect()).y;
      if (top === undefined || Math.abs(top - to) < 1) continue;
      row.animate([{ transform: `translateY(${top - to}px)` }, { transform: "none" }], { duration: 420, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
    }
  }, [frame.tasks.length]);

  // Point at Send in the composer, click for the next two tasks, then leave the window.
  useLayoutEffect(() => {
    const win = windowRef.current;
    const pointer = pointerRef.current;
    if (!win || !pointer) return;
    if (frame.pointer === "in") {
      const send = win.querySelector(".aw-taskbox .aw-send");
      if (!send) return;
      const r = within(win, send.getBoundingClientRect());
      aim.current = { x: r.x + r.width / 2 + 3, y: r.y + r.height / 2 + 3 };
      movePointer(pointer, { x: win.offsetWidth * 0.7, y: win.offsetHeight + 12 }, aim.current, 800);
    } else if (frame.pointer === "press") {
      pressPointer(pointer, aim.current);
    } else if (frame.pointer === "out") {
      movePointer(pointer, aim.current, { x: aim.current.x + 110, y: aim.current.y + 140 }, 800, [1, 0]);
    }
  }, [frame.pointer]);

  return (
    <>
      <div
        ref={windowRef}
        className={`aw board${live ? " live" : ""}`}
        role="img"
        aria-label="The Sessions section shows your work alongside your teammates’ sessions. Rows show code changes, a request for input, and when work is ready for a pull request or merge."
      >
        <Sidebar projects={["web"]} board="web" />
        <TitleBar project="web" />
        <div className="aw-main">
          <div className="aw-groups">
            {frame.tasks.length === 0 ? (
              <p className="aw-empty">Send a task to get started</p>
            ) : (
              <section className="aw-group" data-group="in_progress">
                <GroupHeading count={frame.tasks.length} />
                <div className="aw-rows">
                  {/* CSS order keeps each row's animations running as new tasks arrive. */}
                  {Object.keys(TASKS).map((key) => {
                    const task = TASKS[key];
                    const status = frame.status[key];
                    if (!task || !status) return null;
                    return (
                      <TaskRow
                        key={key}
                        data-key={key}
                        style={{ order: frame.tasks.indexOf(key) }}
                        title={task.title}
                        person={task.person}
                        time="now"
                        status={status}
                        pop={status !== "working"}
                        counts={frame.counts[key]}
                        ready={frame.ready[key]}
                        className={frame.fresh === key ? "fresh" : undefined}
                      />
                    );
                  })}
                </div>
              </section>
            )}
          </div>
          <TaskBox typed={frame.typed} pressed={frame.pointer === "press"} typedRef={typedRef} />
        </div>
        <Pointer pointerRef={pointerRef} />
      </div>
      <Replay shown={ended} onClick={replay} />
    </>
  );
}
