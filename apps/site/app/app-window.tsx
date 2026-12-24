"use client";

import type { CSSProperties, ReactNode } from "react";
import { GenIcon, type IconType } from "react-icons";
import {
  LuArrowUp,
  LuChevronDown,
  LuChevronRight,
  LuChevronsUpDown,
  LuCircleCheck,
  LuEllipsis,
  LuGitBranch,
  LuGitMerge,
  LuGitPullRequest,
  LuListChecks,
  LuLoaderCircle,
  LuMessageSquare,
  LuMousePointer2,
  LuPlus,
  LuRotateCcw,
  LuSettings,
  LuSquare,
  LuX,
} from "react-icons/lu";

/*
 * The app's window, drawn in HTML as Void draws it (apps/desktop: its dark tokens, its sidebar, a board's and a task's
 * bars, a board's sections, rows and cards, the input boxes), for the walkthroughs of it (spec-demo.tsx, board-demo.tsx).
 * Styled in app-window.css.
 */

/** The team the walkthroughs are in, and who's in it: you, and a teammate your tasks are shared with. */
export const TEAM = "Acme, Inc.";
export const ME = "Andrew";
export const TEAMMATE = "Mathew";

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
 * The sidebar, as the app's: the team picked, New, then Projects (its + shown while it's pointed at) over a row per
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
        <LuPlus className="aw-row-icon" />
        <span className="aw-row-label">New</span>
      </div>
      <div className="aw-section">
        <span>Projects</span>
        <LuPlus />
      </div>
      {projects.map((name) => (
        <div key={name} className={`aw-row aw-project${name === board ? " selected" : ""}`}>
          <span>{name}</span>
          <LuChevronRight />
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

/** A page's title bar: a board's, its project's name, and its ⋯; a task's, its project › its title. */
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
      {!title && <LuEllipsis className="aw-title-more" />}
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

/** A PR reviewer's color, as the app gave each its own: the first three's. */
export type ReviewerColor = "blue" | "purple" | "teal";

/** A PR reviewer as an earlier app drew it, a robot in its color (`aw-reviewer` and `data-color`, app-window.css): in a blog post's walkthrough, and on the stars' ships. */
export const ReviewerRobot: IconType = GenIcon({
  tag: "svg",
  attr: { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round" },
  child: [
    { tag: "rect", attr: { x: "3.5", y: "8", width: "17", height: "12", rx: "5" }, child: [] },
    { tag: "path", attr: { d: "M12 8V5.25" }, child: [] },
    { tag: "circle", attr: { cx: "12", cy: "3.75", r: "1.5", fill: "currentColor", stroke: "none" }, child: [] },
    { tag: "path", attr: { d: "M9.25 13.25v1.5M14.75 13.25v1.5" }, child: [] },
  ],
});

/** A bot's robot, the app's own (stateIcons.tsx BotIcon). */
const BotRobot: IconType = GenIcon({
  tag: "svg",
  attr: { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.75", strokeLinecap: "round", strokeLinejoin: "round" },
  child: [
    { tag: "path", attr: { d: "M20.5 12.5C20.5 17.5 18.8 18.75 12 18.75C5.2 18.75 3.5 17.5 3.5 12.5C3.5 7.5 5.2 6.25 12 6.25C18.8 6.25 20.5 7.5 20.5 12.5Z" }, child: [] },
    { tag: "path", attr: { d: "M12 6.25V3.95" }, child: [] },
    { tag: "circle", attr: { cx: "12", cy: "2.1", r: "1.85", fill: "currentColor", stroke: "none" }, child: [] },
    { tag: "path", attr: { d: "M9.25 11.75v1.5M14.75 11.75v1.5" }, child: [] },
  ],
});

/** A board's section: its heading (its caret, open, its name, how many are in it), over what's in it. */
export function Section({ name, count, children }: { name: string; count: number; children: ReactNode }) {
  return (
    <section className="aw-group">
      <div className="aw-heading">
        <LuChevronDown className="aw-caret" />
        <span>{name}</span>
        <span className="aw-count">{count}</span>
      </div>
      {children}
    </section>
  );
}

/** What a session's doing, by its dot: at work (gray, breathing), asking someone (orange), or done and not looked at yet (blue). */
export type Doing = "running" | "asking" | "new";

/** Lines added and removed, in their colors, each only if there are any. */
export function Counts({ counts: [added, removed] }: { counts: [number, number] }) {
  return (
    <span className="aw-counts">
      {added > 0 && <span className="aw-added">+{added}</span>}
      {removed > 0 && <span className="aw-removed">−{removed}</span>}
    </span>
  );
}

/** A PR reviewer's row: its name, then its latest review at the right: at it, or passed, and which pull request. */
export function ReviewerRow({ name, review: { title, number, passed }, time }: { name: string; review: { title: string; number: number; passed: boolean }; time: string }) {
  return (
    <div className="aw-reviewer-row">
      <LuGitPullRequest className="aw-dim" />
      <span>{name}</span>
      <span key={number} className="aw-review">
        {passed ? <LuCircleCheck className="aw-passed" /> : <i className="aw-doing running" />}
        <span className="aw-cut">{title}</span>
        <span>#{number}</span>
      </span>
      <span className="aw-time">{time}</span>
    </div>
  );
}

/** One of a card's sessions, a line of it: a live one bright with its dot, the rest quiet with when it last changed; its pull request before that. */
export interface SessionLine {
  key: string;
  title: string;
  doing?: Doing;
  pr?: "open" | "merged";
  time: string;
}

/** How many of its latest sessions a card shows. */
export const LINES = 3;

/**
 * Someone on the board, as the app draws them (BoardCards.tsx): a person, by their initial, or a bot, by its robot, in a color
 * (`hue`); how many sessions they have, or what triggers it; then their latest three. The one just pushed off its end fades out
 * under them. `lit`: a session that just came in.
 */
export function Card({ name, about, hue, bot, extra, sessions, lit }: { name: string; about: string; hue: number; bot?: boolean; extra?: boolean; sessions: SessionLine[]; lit?: string | null }) {
  return (
    <div className={`aw-card${extra ? " extra" : ""}`}>
      <div className="aw-card-head">
        <span className={`aw-face${bot ? " bot" : ""}`} style={{ "--hue": hue } as CSSProperties}>
          {bot ? <BotRobot /> : <span>{name.charAt(0)}</span>}
        </span>
        <span className="aw-card-who">
          <span className="aw-cut">{name}</span>
          <span className="aw-cut">{about}</span>
        </span>
      </div>
      {sessions.slice(0, LINES + 1).map(({ key, title, doing, pr, time }, i) => (
        <div key={key} className={`aw-session${key === lit ? " lit" : ""}`} data-key={key} data-live={doing ? "" : undefined} data-out={i === LINES || undefined}>
          <span className="aw-session-title aw-cut">{title}</span>
          {pr && <span key={pr} className={`aw-pr ${pr}`}>{pr === "open" ? <LuGitPullRequest /> : <LuGitMerge />}</span>}
          <span className="aw-session-end">{doing ? <i key={doing} className={`aw-doing ${doing}`} /> : <span className="aw-time">{time}</span>}</span>
        </div>
      ))}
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

/** The board's box: sent, it starts a session at once. */
export function BoardBox({ typed, pressed, typedRef }: { typed: string; pressed: boolean; typedRef?: React.Ref<HTMLSpanElement> }) {
  return (
    <div className="aw-boardbox">
      <div className="aw-input">
        <LuPlus className="aw-attach" />
        <Typed typed={typed} placeholder="What should we work on?" typedRef={typedRef} />
        <Send ready={!!typed} pressed={pressed} />
      </div>
      <div className="aw-pills">
        <span>
          <LuGitBranch /> main
        </span>
        <span className="aw-grow" />
        <span>Claude Opus 5.5</span>
        <span>Full access</span>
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
        {chat ? <span><LuMessageSquare /> Chat mode</span> : <span><LuListChecks /> Spec mode</span>}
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
