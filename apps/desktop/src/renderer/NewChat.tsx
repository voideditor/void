import { CircleDashed, CornerDownRight, Folder, GitBranch, Maximize2, Minimize2, Play, Plus, RotateCw, User, X } from "lucide-react";
import { useEffect, useEffectEvent, useState, type KeyboardEvent, type ReactNode } from "react";
import { NO_PROJECT, PRIORITIES, type AgentThread, type Priority, type Project, type Schedule, type Visibility } from "../shared/types";
import { AgentIcon } from "./AgentIcon";
import { errorMessage, platform } from "./api";
import { agentKey } from "./ChatTabs";
import { Composer } from "./Composer";
import { setIncognito, useIncognito } from "./incognito";
import { ModelPicker } from "./ModelPicker";
import { draftKey, draftOf, moveDraft, setDraft } from "./newChatDrafts";
import { useEasing } from "./newChatEasing";
import { useNewProjectMenu, type NewProjectAsk } from "./newProject";
import { BotIcon } from "./stateIcons";
import { PermissionPicker } from "./PermissionPicker";
import { Picker } from "./Picker";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { addProject, setDefaultModel, useAgentThreads, useSuggestions } from "./queries";
import { PillMenu, type MenuEntry } from "./RightClickMenu";
import { newSchedule, SchedulePill } from "./Schedule";
import type { Box, Shell } from "./shell";
import type { ShellActions } from "./shellActions";
import { projectTarget, type Target } from "./target";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";
import { Keys } from "./ui/Keys";

const NEW_WORKTREE = "__new_worktree__";

type Kind = "run" | "backlog" | "reviewer" | "recurring";
// Each its tooltip in Makes' menu: what it makes.
const KIND: Record<Kind, { label: string; icon: ReactNode; tip: string }> = {
  run: { label: "Swarm", icon: <Play size={14} />, tip: "Adds to In progress" },
  backlog: { label: "Backlog", icon: <CircleDashed size={14} />, tip: "Queues for later" },
  reviewer: { label: "Review bot", icon: <BotIcon size={14} />, tip: "Reviews new PRs" },
  recurring: { label: "Recurring", icon: <RotateCw size={14} />, tip: "Runs on a schedule" },
};
const isKind = (value: string): value is Kind => Object.hasOwn(KIND, value);
/** What the board's right-click menu's New › calls each: what it makes. */
const NEW: Record<Kind, string> = { run: "Swarm", backlog: "Backlog item", reviewer: "Review bot", recurring: "Recurring" };

/** New ›'s entries (docs/design.md, The board): what the box makes, in Makes' order, each with Makes' icon; one picked, `pick` told which. */
export const newEntries = (pick: (kind: Kind) => void): MenuEntry[] => Object.keys(KIND).filter(isKind).map((kind) => ({ label: NEW[kind], icon: KIND[kind].icon, run: () => pick(kind) }));

/** What ⌘↩ does, at the end of the box's placeholder (Ctrl+Enter off a Mac). */
const TO_BACKLOG = `${platform === "darwin" ? "⌘↩" : "Ctrl+Enter"} adds to backlog`;
/** The box's placeholder, as what's picked has ↩ do: a Swarm, ↩ runs it (Enter off a Mac); a Review bot, what to ask of it. */
const HINT: Record<Kind, string> = {
  run: `${platform === "darwin" ? "↩" : "Enter"} to run, ${TO_BACKLOG}`,
  backlog: TO_BACKLOG,
  reviewer: "Check each PR for…",
  recurring: TO_BACKLOG,
};
/** Linear's keys: 0 none, 1 urgent to 4 low. */
const PRIORITY_OPTIONS = [
  { value: "none", label: "No priority", icon: <PriorityIcon priority={undefined} />, keys: "0" },
  ...PRIORITIES.map((p, i) => ({ value: p, label: PRIORITY_LABEL[p], icon: <PriorityIcon priority={p} />, keys: String(i + 1) })),
];

/** What the box sends: what it makes, its name (blank, the model names it), priority and who sees it. */
export type NewTask = { title: string; priority?: Priority; visibility: Visibility } & ({ kind: "run" | "backlog" | "reviewer" } | { kind: "recurring"; schedule: Schedule });

type Fields = { title: string; priority: Priority | undefined; kind: Kind };
const NO_FIELDS: Fields = { title: "", priority: undefined, kind: "run" };

export const firstLine = (text: string) => text.replace(/\n[\s\S]*/, "").trim().slice(0, 80);

/** The board's box shown, to ask (askBox), and its project; and what's asked of the one about to be drawn. */
let asking: { projectId: string | null; ask: (kind: Kind) => void } | null = null;
let waiting: Kind | null = null;

/**
 * A board's New › (no project given: the box shown), or a project's row's New review bot (Sidebar): its board's box opened out
 * as ⇧↩ opens it (unless it's out), making `kind`, its description focused, what's typed in it kept. The box shown, if it's
 * that project's (its board's, or All projects' with it picked); and the one drawn next, as its board shows, out at once
 * (none drawn then, it's forgotten).
 */
export function askBox(kind: Kind, projectId?: string): void {
  waiting = kind;
  window.setTimeout(() => {
    waiting = null;
  });
  if (asking && (projectId === undefined || asking.projectId === projectId)) asking.ask(kind);
}

/** How the box shown is asked (askBox): `asked` told what's asked of it, while it's shown. */
function useAsked(projectId: string | null, asked: (kind: Kind) => void) {
  const latest = useEffectEvent(asked);
  useEffect(() => {
    const mine = { projectId, ask: (kind: Kind) => latest(kind) };
    asking = mine;
    return () => {
      if (asking === mine) asking = null;
    };
  }, [projectId]);
}

/** The box's own fields, its description and title: not a picker's search, whose keys come up through the box (a portal). */
const ownField = (target: EventTarget) => target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.matches(".composer-title"));

/**
 * The box at its place (its project and worktree): what's typed, kept for it till it's sent, there again when it shows again
 * (not a message the page sends as it opens: that one wasn't typed); its fields; opened out by the user (its arrows, ⇧↩, a
 * second line typed, New › on its board), and out till folded (its arrows, unless what's typed is more than a line; ⌫ in it
 * emptied; sent); folded by the user, its title and choices still there, shrinking away, till it's eased shut. At another
 * place, all as it'll be at once (`onMoved`); drawn as a narrow board's New › shows its board, out at once, making what was
 * picked (askBox).
 */
function useEditor(target: Target, send: string | null, onMoved: () => void) {
  const key = send === null ? draftKey(target) : null;
  const [text, setText] = useState(() => send ?? (key ? draftOf(key) : ""));
  const [typedFor, setTypedFor] = useState(key);
  // Drawn as New review bot shows its board: out at once, making what was asked (askBox).
  const [fields, setFields] = useState<Fields>(() => (waiting ? { ...NO_FIELDS, kind: waiting } : NO_FIELDS));
  const [openedOut, setOpenedOut] = useState(() => waiting !== null);
  const [closing, setClosing] = useState(false);
  if (key !== typedFor) {
    setTypedFor(key);
    setText(key ? draftOf(key) : "");
    setFields(waiting ? { ...NO_FIELDS, kind: waiting } : NO_FIELDS);
    setOpenedOut(waiting !== null);
    setClosing(false);
    onMoved();
  }
  // Opened out, everything shown (its title, description and every choice): by its arrows, or while what's typed is more
  // than a line, held open then (its arrows off); shown so too while it's eased shut.
  const held = text.includes("\n");
  const open = openedOut || held;
  const { area, byUser } = useEasing(open, closing, () => setClosing(false));
  const focus = () => area.current?.querySelector("textarea")?.focus();
  const openOut = () => {
    byUser();
    setOpenedOut(true);
  };
  // New › on its board, or New review bot on its project's row: out as ⇧↩ opens it (eased), making what was asked; focused
  // once the menu's let the focus go.
  useAsked(target.projectId, (kind) => {
    if (!open) openOut();
    setFields((was) => ({ ...was, kind }));
    window.setTimeout(focus);
  });
  /** Folded by the user: eased shut, as opening it eases it out. */
  const fold = () => {
    if (open) setClosing(true);
    setOpenedOut(false);
  };
  /** What's in it, and its board's draft. */
  const write = (typed: string) => {
    setText(typed);
    if (key) setDraft(key, typed);
  };
  return {
    area, text, fields, held, open, shown: open || closing, fold, write,
    change: (next: Partial<Fields>) => setFields((was) => ({ ...was, ...next })),
    clear: () => setFields(NO_FIELDS),
    /** Another place picked for it: what's typed goes with it. */
    move: (to: Target) => key && moveDraft(key, draftKey(to)),
    toggle: () => {
      if (open) fold();
      else openOut();
      focus();
    },
    /** Typed in: a second line opens it out (eased); out, it stays out as it's typed in (a line taken back too): only ⌫ in
     * it emptied, or its arrows, fold it. */
    type: (typed: string) => {
      if (!open && typed.includes("\n")) byUser();
      // Emptied (the box cleared once sent, too), it's left as it is: what's typed in it keeps it out, not its clearing.
      if (typed !== "" && (open || typed.includes("\n"))) setOpenedOut(true);
      write(typed);
    },
    /** With nothing typed, no name either: folded, ⇧↩ opens it out, putting no blank line in (opened out, it's a new line, as
     * anywhere); opened out, ⌫ in its description or title folds it. */
    keyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      if (text || fields.title || !ownField(e.target)) return;
      if (!open && e.key === "Enter" && e.shiftKey) {
        e.preventDefault();
        openOut();
      } else if (open && e.key === "Backspace") {
        e.preventDefault();
        fold();
        focus();
      }
    },
  };
}

/**
 * The box at the bottom of every board, the same on each, that makes a task: one line at first (↩ runs it, ⌘↩ adds it to
 * Backlog); opened out, by the arrows at its bottom left or while what's typed is more than a line (⇧↩ adds one), a title
 * (none typed, the model names the task), the description, a priority, who's making it and what it makes. While Just me's
 * on (only the board's ⋯ turns it on), it says so, its × turning it off.
 */
export function NewChat({ shell: { state, view, justMeFor }, box: { target, send, files }, actions, suggestion }: { shell: Shell; box: Box; actions: ShellActions; suggestion: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const project = state.projects.find((p) => p.id === target.projectId);
  const onNoProject = view.kind === "new" && target.projectId === NO_PROJECT;
  const justMe = useJustMe(justMeFor);
  // A recurring task's schedule, once it's changed: till then every day at now's time (as one made now would be asked again).
  const [picked, setSchedule] = useState<Schedule | null>(null);
  const schedule = picked ?? newSchedule();
  const box = useEditor(target, send?.text ?? null, () => setError(null));
  const making: Kind = box.shown ? box.fields.kind : "run";
  /**
   * Another place picked for it (a worktree; a project, on every project's board, the board staying; on No project's, that
   * project's board instead): what's typed goes with it.
   */
  const move = (moved: Target) => {
    box.move(moved);
    actions.moveBox(moved);
  };
  // A project made or added from its picker: its page at once, then its board, with what's in the box.
  const here: Box = { target, send: null, files };
  const add = (path: string) => (onNoProject ? actions.askNewProject({ add: path }, here) : void addProject(path).then((id) => id && move(projectTarget(id))));
  /** Makes it as `how` says, then the box is as it was. Just me is for the one task: sent, it's off again. */
  const submit = (how: Kind) => async (typed: string) => {
    setBusy(true);
    setError(null);
    // Sent: it clears and eases shut at once (what was typed put back if it fails).
    box.fold();
    box.write("");
    const { title, priority } = box.fields;
    const task = { title: title.trim(), visibility: justMe.on ? "private" : "shared", ...(priority && { priority }) } as const;
    const made = (kind: Kind, t: typeof task): NewTask => (kind === "recurring" ? { ...t, kind, schedule } : { ...t, kind });
    try {
      await actions.makeTask({ target, send, files }, target, typed, made(how, task));
      if (justMe.on) setIncognito(justMe.on, false);
      box.clear();
    } catch (err) {
      box.write(typed);
      setError(errorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="new-chat">
      <AgentChats target={target} onContinue={actions.attachAgentChat} />
      <div className="new-chat-box" ref={box.area} onKeyDownCapture={box.keyDown}>
        <Composer
          placeholder={HINT[making]}
          busy={busy}
          error={error}
          onClearError={() => setError(null)}
          text={box.text}
          onTextChange={box.type}
          autoSubmit={send !== null}
          files={files}
          onRemoveFile={(file) => actions.changeFiles((all) => all.filter((f) => f !== file))}
          onAttach={(added) => actions.changeFiles((all) => [...all, ...added])}
          onError={setError}
          suggestion={suggestion}
          head={box.shown && <input className="composer-title" aria-label="Title" value={box.fields.title} placeholder="Title" onChange={(e) => box.change({ title: e.target.value })} />}
          props={box.shown && <Choices fields={box.fields} onChange={box.change} schedule={schedule} onSchedule={setSchedule} me={state.cloud.me?.name} justMe={justMe.pill} />}
          // Just me, while it's on: right by Send one line; opened out, left of what it makes.
          beside={!box.shown && justMe.pill}
          // Picking one here makes it the default, as in Settings.
          trailing={
            <>
              <ModelPicker onChange={setDefaultModel} onOpenSettings={actions.openApiKeys} />
              <PermissionPicker />
            </>
          }
          onSubmit={submit(making)}
          onSubmitAlt={submit("backlog")}
        >
          <Expander open={box.open} held={box.held} onToggle={box.toggle} />
          <WorktreePicker target={target} project={project} onPick={move} />
          {/* On every project's board and No project's, the project it goes in, right of its worktree. */}
          {(view.kind === "all" || onNoProject) && <ProjectPicker projects={state.projects.filter((p) => !p.remote)} target={target} onPick={move} onAdd={add} onAsk={(what) => actions.askNewProject(what, here)} />}
        </Composer>
      </div>
    </div>
  );
}

function Expander({ open, held, onToggle }: { open: boolean; held: boolean; onToggle: () => void }) {
  return (
    <Tip label={open ? "Collapse" : <>Expand<Keys keys="⇧↩" className="tip-keys" /></>}>
      <button
        type="button"
        className="icon-button composer-more"
        aria-label={open ? "Collapse" : "Expand"}
        aria-expanded={open}
        disabled={held}
        // The cursor stays in the description.
        onMouseDown={(e) => e.preventDefault()}
        onClick={onToggle}
      >
        {open ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
      </button>
    </Tip>
  );
}

function Choices({ fields, onChange, schedule, onSchedule, me, justMe }: { fields: Fields; onChange: (fields: Partial<Fields>) => void; schedule: Schedule; onSchedule: (schedule: Schedule) => void; me: string | undefined; justMe: ReactNode }) {
  // Its keys by each: ↩ makes what's picked; ⌘↩ adds it to Backlog, whatever's picked.
  const keysOf = (kind: string) => {
    if (kind === fields.kind) return "↩";
    return kind === "backlog" ? "⌘↩" : undefined;
  };
  return (
    <>
      <Picker
        label="Priority"
        // None picked, it says No priority, its icon before it, as every option shows.
        icon={<PriorityIcon priority={fields.priority} />}
        value={fields.priority ?? "none"}
        options={PRIORITY_OPTIONS}
        onChange={(value) => onChange({ priority: PRIORITIES.find((p) => p === value) })}
      />
      <span className="pill static" aria-label="Made by you">
        <Avatar name={me ?? "You"} />
        <span className="pill-label">You</span>
      </span>
      {/* What it makes, right by Send (when a recurring task's asked again, before it; Just me, while it's on, before them). */}
      <span className="composer-makes">
        {justMe}
        {fields.kind === "recurring" && <SchedulePill schedule={schedule} onChange={onSchedule} />}
        <Picker
          label="Makes"
          align="end"
          icon={KIND[fields.kind].icon}
          value={fields.kind}
          options={Object.entries(KIND).map(([value, kind]) => ({ value, ...kind, keys: keysOf(value) }))}
          onChange={(value) => isKind(value) && onChange({ kind: value })}
        />
      </span>
    </>
  );
}

function WorktreePicker({ target, project, onPick }: { target: Target; project: Project | undefined; onPick: (target: Target) => void }) {
  const worktrees = project?.worktrees ?? [];
  return (
    <Picker
      label="Worktree"
      icon={<GitBranch size={14} />}
      value={target.worktreePath ?? NEW_WORKTREE}
      options={[
        ...worktrees.flatMap((w) =>
          w.task
            ? []
            : [{ value: w.path, label: w.label, icon: <GitBranch size={14} /> }, ...worktrees.filter((b) => b.task === w.path).map((b) => ({ value: b.path, label: b.label, icon: <CornerDownRight size={14} /> }))],
        ),
        // A new worktree, named by the branch it comes off (its project's own checkout's, the default one as a rule); with no
        // folder to make one in, none.
        { value: NEW_WORKTREE, label: project?.branch ?? "No folder", icon: <Plus size={14} /> },
      ]}
      onChange={(value) => onPick({ projectId: target.projectId, worktreePath: value === NEW_WORKTREE ? null : value })}
    />
  );
}

/**
 * On every project's board (and No project's), right of the worktree's, where what's sent goes: a project (No project's one),
 * or New project, whose menu (the sidebar's +'s) opens beside it, what's chosen there done as from the sidebar; then, under
 * Suggested, the repositories other agents were used in (Existing GitHub Repo's), one picked a project at once (`onAdd`). What's
 * typed goes with what's picked. At first, the project a message was last sent in.
 */
function ProjectPicker({ projects, target, onPick, onAdd, onAsk }: { projects: Project[]; target: Target; onPick: (target: Target) => void; onAdd: (path: string) => void; onAsk: (what: NewProjectAsk) => void }) {
  // After this menu has closed and let the focus go, so a name's field the sidebar shows keeps it.
  const newProject = useNewProjectMenu((what) => void window.setTimeout(() => onAsk(what)));
  const suggestions = useSuggestions();
  const picked = projects.find((p) => p.id === target.projectId) ?? null;
  const pick = (projectId: string | null) => () => onPick({ projectId, worktreePath: null });
  const suggested: MenuEntry[] =
    suggestions.length === 0 ? [] : ["separator", { heading: "Suggested" }, ...suggestions.map((s): MenuEntry => ({ label: s.label, icon: <Folder size={14} />, run: () => onAdd(s.path) }))];
  return (
    <PillMenu
      label="Project"
      icon={<Folder size={14} />}
      text={picked?.name ?? "No project"}
      onOpenChange={newProject.onOpenChange}
      entries={[
        ...projects.map((p): MenuEntry => ({ label: p.name, icon: <Folder size={14} />, checked: p === picked, run: pick(p.id) })),
        { label: "New project", icon: <Plus size={14} />, submenu: newProject.entries },
        ...suggested,
      ]}
    />
  );
}

/** Just me, where the board has it (`key`, whose it is): while it's on, its pill; sent, the task's only yours, and it's off. */
function useJustMe(key: string | null) {
  const on = useIncognito(key ?? undefined) ? key : null;
  return { on, pill: on && <JustMe onOff={() => setIncognito(on, false)} /> };
}

/** Just me, on: no tooltip (it says what it is); its × turns it off. */
function JustMe({ onOff }: { onOff: () => void }) {
  return (
    <span className="pill static just-me">
      <User size={14} />
      <span className="pill-label">Just me</span>
      <button type="button" className="pill-remove" aria-label="Turn off Just me" onClick={onOff}>
        <X size={12} />
      </button>
    </span>
  );
}

/** Over the box, with a worktree picked: the three newest chats other agents have there, each to go on with here (attached). */
function AgentChats({ target, onContinue }: { target: Target; onContinue: (thread: AgentThread) => void }) {
  const chats = useAgentThreads(target.worktreePath ? target.projectId : null).filter((t) => t.worktreePath === target.worktreePath).slice(0, 3);
  if (chats.length === 0) return null;
  return (
    <div className="new-chat-agents">
      <p className="section-label new-chat-agents-head">Continue in Void</p>
      <div className="new-chat-agents-list">
        {chats.map((thread) => (
          <button key={agentKey(thread)} type="button" className="list-item new-chat-agent" onClick={() => onContinue(thread)}>
            <AgentIcon agent={thread.agent} />
            <span className="label">{thread.title}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
