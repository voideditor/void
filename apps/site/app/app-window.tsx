"use client";

import type { ReactNode } from "react";
import {
  LuArrowUp,
  LuChevronDown,
  LuChevronRight,
  LuChevronsUpDown,
  LuCircleAlert,
  LuCircleCheck,
  LuCircleDashed,
  LuGitBranch,
  LuGitMerge,
  LuGitPullRequest,
  LuLoaderCircle,
  LuMaximize2,
  LuMousePointer2,
  LuPlay,
  LuPlus,
  LuRotateCcw,
  LuSettings,
  LuSquarePen,
  LuTimer,
  LuUsers,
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
 * The sidebar: the team picked, New task, then Projects (its +) over a row per project, the one whose board shows picked
 * out (none in a task: its title bar says which); Settings at its foot.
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
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <LuLoaderCircle className={`aw-spin${className ? ` ${className}` : ""}`} />;
}

/** A board's groups, in its order. */
export type Group = "needs_you" | "working" | "ready" | "in_pr" | "backlog" | "done";

/** A group's icon, in its color (app-window.css): Working's a stopwatch, gray and still. */
export function GroupIcon({ group }: { group: Group }) {
  const Icon = { needs_you: LuCircleAlert, working: LuTimer, ready: LuCircleCheck, in_pr: LuGitPullRequest, backlog: LuCircleDashed, done: LuGitMerge }[group];
  return <Icon className={`aw-group-icon ${group}`} />;
}

/** A group's heading: its caret (folded or open), its icon, its name and how many tasks are in it. */
export function GroupHeading({ group, label, count, folded }: { group: Group; label: string; count: number; folded?: boolean }) {
  return (
    <div className="aw-heading">
      <LuChevronDown className={`aw-caret${folded ? " folded" : ""}`} />
      <GroupIcon group={group} />
      <span>{label}</span>
      <span className="aw-count">{count}</span>
    </div>
  );
}

/**
 * A task on its board: its title (and after it, its tags), who sees it (the team), who made it, when it last changed; then
 * its buttons' room, kept while they're hidden: a backlog task's Start (`start`), shown while it's pointed at (`.hover`).
 */
export function TaskRow({ title, person, time, tags, start, className, rowRef, ...rest }: { title: string; person: string; time: string; tags?: ReactNode; start?: boolean; className?: string; rowRef?: (el: HTMLDivElement | null) => void; "data-key"?: string }) {
  return (
    <div ref={rowRef} className={`aw-task${className ? ` ${className}` : ""}`} {...rest}>
      <span className="aw-task-title">
        <span className="aw-task-label">{title}</span>
        {tags}
      </span>
      <LuUsers className="aw-dim" />
      <Avatar name={person} />
      <span className="aw-time">{time}</span>
      <span className="aw-row-button">{start && <LuPlay />}</span>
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

/** The box at the foot of a board that makes a task; under it, its arrows (more of it), its worktree, the model and permissions. */
export function TaskBox({ typed, pressed, typedRef }: { typed: string; pressed: boolean; typedRef?: React.Ref<HTMLSpanElement> }) {
  return (
    <div className="aw-taskbox">
      <div className="aw-input">
        <Typed typed={typed} placeholder="Describe a task" typedRef={typedRef} />
        <Send ready={!!typed} pressed={pressed} />
      </div>
      <div className="aw-pills">
        <LuMaximize2 className="aw-dim" />
        <span>
          <LuGitBranch /> New worktree
        </span>
        <span className="aw-grow" />
        <span>Claude Opus 5.5</span>
        <span>Auto</span>
      </div>
    </div>
  );
}

/** A task's input box, under its spec: what's sent is added to it. Over it, floating, what's next (`suggestion`). */
export function Composer({ typed, pressed, typedRef, suggestion }: { typed: string; pressed: boolean; typedRef?: React.Ref<HTMLSpanElement>; suggestion?: ReactNode }) {
  return (
    <div className="aw-composer">
      {suggestion && <div className="aw-suggestion">{suggestion}</div>}
      <div className="aw-input">
        <Typed typed={typed} placeholder="Add to the spec" typedRef={typedRef} />
        <Send ready={!!typed} pressed={pressed} />
      </div>
      <div className="aw-pills">
        <span className="aw-grow" />
        <span>Claude Opus 5.5</span>
        <span>Auto</span>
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
