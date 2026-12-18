"use client";

import type { CSSProperties, ReactNode } from "react";
import { GenIcon, type IconType } from "react-icons";
import {
  LuArrowUp,
  LuChevronDown,
  LuChevronRight,
  LuChevronsUpDown,
  LuCircle,
  LuCircleAlert,
  LuCircleArrowUp,
  LuCircleCheck,
  LuCircleDashed,
  LuEllipsis,
  LuGitBranch,
  LuGitPullRequestArrow,
  LuListChecks,
  LuLoaderCircle,
  LuMaximize2,
  LuMerge,
  LuMessageSquare,
  LuMousePointer2,
  LuPlus,
  LuRotateCcw,
  LuSettings,
  LuSquare,
  LuSquarePen,
  LuTimer,
  LuUsers,
  LuX,
} from "react-icons/lu";

/*
 * The app's window, drawn in HTML as Void draws it (apps/desktop: its dark tokens, its sidebar, a board's and a task's
 * bars, a board's groups and rows, the input boxes), for the walkthroughs of it (spec-demo.tsx, tasks-demo.tsx). Styled
 * in app-window.css.
 */

/** The team the walkthroughs are in, and who's in it: you, and a teammate your tasks are shared with. */
export const TEAM = "Acme, Inc.";
export const ME = "Alex";
export const MORGAN = "Morgan";

/** The window's buttons, over the sidebar. */
function Lights() {
  return (
    <div className="aw-lights" aria-hidden="true">
      <i />
      <i />
      <i />
    </div>
  );
}

/**
 * The sidebar, as the app's: the team picked, New task, then Projects (its + shown while it's pointed at) over a row per
 * project, the one whose board shows picked out (none in a task: its title bar says which); Settings at its foot.
 */
export function Sidebar({ projects, board }: { projects: string[]; board: string | null }) {
  return (
    <aside className="aw-sidebar">
      <Lights />
      <div className="aw-row aw-team">
        <span className="aw-team-mark">{TEAM[0]}</span>
        <span className="aw-row-label">{TEAM}</span>
        <LuChevronsUpDown className="aw-dim" />
      </div>
      <div className="aw-row">
        <LuSquarePen className="aw-row-icon" />
        <span className="aw-row-label">New task</span>
      </div>
      <div className="aw-section">
        <span>Projects</span>
        <LuPlus />
      </div>
      {projects.map((name) => (
        <div key={name} className={`aw-row${name === board ? " selected" : ""}`}>
          <span className="aw-row-label">{name}</span>
        </div>
      ))}
      <div className="aw-grow" />
      <div className="aw-row">
        <LuSettings className="aw-row-icon" />
        <span className="aw-row-label">Settings</span>
      </div>
    </aside>
  );
}

/** A page's title bar: a board's, its project's name; a task's, its project › its title. */
export function TitleBar({ project, title }: { project: string; title?: string }) {
  return (
    <div className="aw-title">
      <span>{project}</span>
      {title && (
        <span className="aw-crumb">
          <LuChevronRight className="aw-crumb-sep" />
          <span className="aw-title-text">{title}</span>
        </span>
      )}
    </div>
  );
}

/** A person: their initial on a circle, in black and white (you, black; your teammate, gray), so no face is louder than its row. */
export function Avatar({ name }: { name: string }) {
  return (
    <span className={`aw-avatar${name === ME ? " me" : ""}`} aria-hidden="true">
      <span>{name.charAt(0).toUpperCase()}</span>
    </span>
  );
}

/**
 * A tab's ×, as the app's (docs/design.md, Tabs): shown only while its tab's pointed at, its room kept. It closes nothing here,
 * and its click goes no further, so it doesn't pick the tab it's on either.
 */
export function TabClose() {
  return (
    <span className="aw-tab-close" onClick={(e) => e.stopPropagation()}>
      <LuX />
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <LuLoaderCircle className={`aw-spin${className ? ` ${className}` : ""}`} />;
}

/** A task's status, its row's icon: Working, Needs you, Ready (In PR and Done the same check), Backlog (not started). */
export type Status = "working" | "needs_you" | "ready" | "backlog";

/** A board's groups, in its order: In progress, every started task; Backlog, those not started yet; then Bots, its PR reviewers. */
export type Group = "in_progress" | "backlog";

/** A bot's color, as the app gives a project's PR reviewers theirs by their place among them: its first three's. */
export type BotColor = "blue" | "purple" | "teal";

/**
 * A bot's robot, as the app draws every bot (its own, not lucide's: stateIcons.tsx BotIcon); in its color with `aw-bot` and
 * `data-color` (app-window.css).
 */
export const BotRobot: IconType = GenIcon({
  tag: "svg",
  attr: { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round" },
  child: [
    { tag: "rect", attr: { x: "3.5", y: "8", width: "17", height: "12", rx: "5" }, child: [] },
    { tag: "path", attr: { d: "M12 8V5.25" }, child: [] },
    { tag: "circle", attr: { cx: "12", cy: "3.75", r: "1.5", fill: "currentColor", stroke: "none" }, child: [] },
    { tag: "path", attr: { d: "M9.25 13.25v1.5M14.75 13.25v1.5" }, child: [] },
  ],
});

/**
 * Each status's icon, and each group's, in its color (app-window.css): what's working a timer, gray and still; what needs you
 * an alert; Ready a check; Backlog a dashed ring; In progress a ring with a dot.
 */
const ICON: Record<Status | Group, IconType> = { working: LuTimer, needs_you: LuCircleAlert, ready: LuCircleCheck, backlog: LuCircleDashed, in_progress: LuCircle };

export function StatusIcon({ status, className }: { status: Status | Group; className?: string }) {
  const Icon = ICON[status];
  return <Icon className={`aw-status ${status}${className ? ` ${className}` : ""}`} />;
}

/** A group's heading: its caret (open), its icon, its name and how many are in it. */
export function GroupHeading({ group, label, count }: { group: Group; label: string; count: number }) {
  return (
    <div className="aw-heading">
      <LuChevronDown className="aw-caret" />
      <StatusIcon status={group} />
      <span>{label}</span>
      <span className="aw-count">{count}</span>
    </div>
  );
}

/** Lines added and removed, in their colors, each only if there are any. */
export function Counts({ counts: [added, removed] }: { counts: [number, number] }) {
  return (
    <span className="aw-counts">
      {added > 0 && <span className="aw-added">+{added}</span>}
      {removed > 0 && <span className="aw-removed">−{removed}</span>}
    </span>
  );
}

/** What a done task (its work committed) is ready for: a pull request, or a merge (its agents' branches into it). */
export type Ready = "pr" | "merge";

/** Its sign, only to say so: Ready to PR, a pull request's arrow, green; Ready to Merge, purple. */
function ReadySign({ ready }: { ready: Ready }) {
  return ready === "pr" ? (
    <span className="aw-ready pr">
      <LuGitPullRequestArrow />
    </span>
  ) : (
    <span className="aw-ready merge">
      <LuMerge />
    </span>
  );
}

/**
 * A task on its board, as the app has it: its status's icon (`pop`: changed as it plays), its title; then its next step's
 * column, what's in it at its right end: a backlog task's Send, shown while it's pointed at (`.hover`, with its ⋯); a started
 * one's uncommitted lines (`counts`, +N −M), or with none, what it's ready for once it's done; its priority's column (none
 * set); who sees it (the team), who made it, when it last changed.
 */
export function TaskRow({ title, person, time, status, pop, counts, ready, className, ...rest }: { title: string; person: string; time: string; status: Status; pop?: boolean; counts?: [number, number]; ready?: Ready; className?: string; style?: CSSProperties; "data-key"?: string }) {
  return (
    <div className={`aw-task${className ? ` ${className}` : ""}`} {...rest}>
      <span className="aw-task-title">
        <StatusIcon key={status} status={status} className={pop ? "pop" : undefined} />
        <span className="aw-task-label">{title}</span>
      </span>
      <span className="aw-task-step">
        {status === "backlog" ? (
          <span className="aw-row-button">
            <LuCircleArrowUp />
          </span>
        ) : (
          (counts && <Counts counts={counts} />) || (ready && <ReadySign ready={ready} />)
        )}
      </span>
      <span className="aw-task-priority" />
      <LuUsers className="aw-dim" />
      <Avatar name={person} />
      <span className="aw-time">{time}</span>
      <span className="aw-row-button">
        <LuEllipsis />
      </span>
    </div>
  );
}

/** The send button: faint while there's nothing to send, bright once there is; pressed, a little smaller. */
function Send({ ready, pressed }: { ready: boolean; pressed: boolean }) {
  return (
    <span className={`aw-send${ready ? " ready" : ""}${pressed ? " pressed" : ""}`}>
      <LuArrowUp />
    </span>
  );
}

/** What's in an input box: what's typed, whole, or its placeholder. */
function Typed({ typed, placeholder, typedRef }: { typed: string; placeholder: string; typedRef?: React.Ref<HTMLSpanElement> }) {
  return (
    <span ref={typedRef} className="aw-typed">
      {typed ? (
        <span key={typed} className="aw-said">
          {typed}
        </span>
      ) : (
        <span key={placeholder} className="aw-placeholder">
          {placeholder}
        </span>
      )}
    </span>
  );
}

/**
 * The box at the foot of a board that makes a task (↩ starts it and opens it; ⌘↩ adds it to the board's Backlog); under it,
 * its arrows (more of it), its worktree, the model and permissions.
 */
export function TaskBox({ typed, typedRef }: { typed: string; typedRef?: React.Ref<HTMLSpanElement> }) {
  return (
    <div className="aw-taskbox">
      <div className="aw-input">
        <Typed typed={typed} placeholder="Start a new Chat" typedRef={typedRef} />
        <Send ready={!!typed} pressed={false} />
      </div>
      <div className="aw-pills">
        <LuMaximize2 className="aw-dim" />
        <span>
          <LuGitBranch /> New worktree
        </span>
        <span className="aw-grow" />
        <span>Claude Opus 5.5</span>
        <span>Full</span>
      </div>
    </div>
  );
}

/** A task's input box and model controls, shared by the spec and chat walkthroughs. */
export function Composer({ typed, pressed, typedRef, suggestion, chat }: {
  typed: string;
  pressed: boolean;
  typedRef?: React.Ref<HTMLSpanElement>;
  suggestion?: ReactNode;
  chat?: "idle" | "working";
}) {
  return (
    <div className="aw-composer">
      {suggestion && <div className="aw-suggestion">{suggestion}</div>}
      <div className="aw-input">
        <Typed typed={typed} placeholder={chat ? "Reply" : "Add to the spec"} typedRef={typedRef} />
        {chat === "working" ? <LuSquare className="pv-stop" fill="currentColor" strokeWidth={0} /> : <Send ready={!!typed} pressed={pressed} />}
      </div>
      <div className="aw-pills">
        {chat ? <span><LuMessageSquare /> Chat view</span> : <span><LuListChecks /> Spec view</span>}
        <span className="aw-grow" />
        <span>Claude Opus 5.5</span>
        <span>Full</span>
      </div>
    </div>
  );
}

/** The user's pointer: its tip where it points (the transform the walkthrough gives it puts its corner there). */
export function Pointer({ pointerRef }: { pointerRef: React.Ref<HTMLSpanElement> }) {
  return (
    <span ref={pointerRef} className="aw-pointer" aria-hidden="true">
      <LuMousePointer2 />
    </span>
  );
}

/** Under a walkthrough once it's played to its end: Replay, which plays it again. Its room's kept till then. */
export function Replay({ shown, onClick }: { shown: boolean; onClick: () => void }) {
  return (
    <div className="replay-row">
      <button type="button" className="replay" data-shown={shown || undefined} tabIndex={shown ? 0 : -1} aria-hidden={!shown} onClick={onClick}>
        <LuRotateCcw /> Replay
      </button>
    </div>
  );
}

/**
 * Where the pointer goes, in the window's own pixels: from `from` to `to` (each a point), in `ms`, then (`press`) a click,
 * shrinking toward its tip a moment.
 */
export function movePointer(pointer: HTMLElement, from: { x: number; y: number }, to: { x: number; y: number }, ms: number, opacity: [number, number] = [1, 1]) {
  const at = ({ x, y }: { x: number; y: number }, press = 1) => `translate(${x}px, ${y}px) scale(${press})`;
  return pointer.animate([{ transform: at(from), opacity: opacity[0] }, { transform: at(to), opacity: opacity[1] }], { duration: ms, easing: "cubic-bezier(0.5, 0, 0.2, 1)", fill: "forwards" });
}

export function pressPointer(pointer: HTMLElement, where: { x: number; y: number }, held = false) {
  const at = (press: number) => ({ transform: `translate(${where.x}px, ${where.y}px) scale(${press})`, opacity: 1 });
  return pointer.animate(held ? [at(1), at(0.86)] : [at(1), at(0.82), at(1)], { duration: held ? 140 : 260, fill: "forwards" });
}
