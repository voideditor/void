import { CircleDashed, Cloud, CornerDownRight, Folder, GitBranch, Laptop, Maximize2, Minimize2, Play, Plus, Repeat, Search, User, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { PRIORITIES, type AgentThread, type Every, type Priority, type Project, type Visibility } from "../shared/types";
import { AgentIcon } from "./AgentIcon";
import { errorMessage } from "./api";
import { useFileDrop } from "./attachments";
import { agentKey } from "./ChatTabs";
import { Composer } from "./Composer";
import { setIncognito, useIncognito } from "./incognito";
import { ModelPicker } from "./ModelPicker";
import { draftKey, draftOf, moveDraft, setDraft } from "./newChatDrafts";
import { useNewProjectMenu, type NewProjectAsk } from "./newProject";
import { PermissionPicker } from "./PermissionPicker";
import { Picker } from "./Picker";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { addProject, setDefaultModel, useAgentThreads, useSuggestions } from "./queries";
import { PillMenu, type MenuEntry } from "./RightClickMenu";
import type { Box, Shell } from "./shell";
import type { ShellActions } from "./shellActions";
import type { Target } from "./target";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";
import { Keys } from "./ui/Keys";
import { Segmented } from "./ui/Segmented";

const NEW_WORKTREE = "__new_worktree__";
/** How long the box takes to open out (styles.css: its title and choices growing in as long). */
const EASE: KeyframeAnimationOptions = { duration: 200, easing: "ease" };

type Kind = "run" | "backlog" | "reviewer" | "recurring";
const KIND: Record<Kind, { label: string; icon: ReactNode }> = {
  run: { label: "Run mode", icon: <Play size={14} /> },
  backlog: { label: "Backlog", icon: <CircleDashed size={14} /> },
  reviewer: { label: "PR reviewer", icon: <Search size={14} /> },
  recurring: { label: "Recurring", icon: <Repeat size={14} /> },
};
const isKind = (value: string): value is Kind => Object.hasOwn(KIND, value);
/** Where a PR reviewer or a recurring task runs: on this computer, or in the cloud (off for now). */
export type Where = "local" | "cloud";
const WHERE = [
  { value: "local", label: "Local", icon: <Laptop size={14} /> },
  { value: "cloud", label: "Cloud coming soon", icon: <Cloud size={14} />, disabled: true },
] satisfies { value: Where; label: string; icon: ReactNode; disabled?: boolean }[];
const runsSomewhere = (kind: Kind) => kind === "reviewer" || kind === "recurring";
export const EVERY: Record<Every, string> = { hour: "Every hour", day: "Every day", week: "Every week" };
const isEvery = (value: string): value is Every => Object.hasOwn(EVERY, value);
/** Linear's keys: 0 none, 1 urgent to 4 low. */
const PRIORITY_OPTIONS = [
  { value: "none", label: "No priority", icon: <PriorityIcon priority={undefined} />, keys: "0" },
  ...PRIORITIES.map((p, i) => ({ value: p, label: PRIORITY_LABEL[p], icon: <PriorityIcon priority={p} />, keys: String(i + 1) })),
];

/** What the box sends: what it makes, its name (blank, the model names it), priority and who sees it. */
export type NewTask = { title: string; priority?: Priority; visibility: Visibility } & ({ kind: "run" | "backlog" } | { kind: "reviewer"; where: Where } | { kind: "recurring"; every: Every; where: Where });

type Fields = { title: string; priority: Priority | undefined; kind: Kind; where: Where };
const NO_FIELDS: Fields = { title: "", priority: undefined, kind: "run", where: "local" };

/** The boards' box asked for from elsewhere (a board's Bots' +): opened out, making `kind`, its description focused. */
const asked = new Set<(kind: Kind) => void>();
export const openBoxAs = (kind: Kind) => {
  for (const open of asked) open(kind);
};

export const firstLine = (text: string) => text.replace(/\n[\s\S]*/, "").trim().slice(0, 80);

const heights = (from: number, to: number): Keyframe[] => [{ height: `${from}px`, minHeight: `${from}px` }, { height: `${to}px`, minHeight: `${to}px` }];

/** Its height folded, measured as it'll be (not opened out); it stays there (fill) till its title and choices are gone. */
function easeShut(textarea: HTMLTextAreaElement, grown: Iterable<HTMLElement>, from: number, onShut: () => void) {
  const composer = textarea.closest(".composer-box");
  composer?.classList.remove("opened");
  const to = textarea.getBoundingClientRect().height;
  composer?.classList.add("opened");
  const shut: KeyframeAnimationOptions = { ...EASE, fill: "forwards" };
  textarea.animate(heights(from, to), shut).finished.then(onShut, () => {});
  for (const el of grown) el.animate([{ height: `${el.offsetHeight}px`, opacity: 1 }, { height: "0px", opacity: 0 }], shut);
}

/**
 * Opened by the user (its arrows, or a second line typed: `byUser`): its title and choices grow in from nothing and its
 * description eases from the height it had; folded by the user, the same backwards. Anything else (another board's draft
 * shown, coming back to one) is as it'll be at once. On .new-chat-box (`area`): react-dropzone's ref on .new-chat would win
 * over this one.
 */
function useEasing(open: boolean, closing: boolean, onShut: () => void) {
  const area = useRef<HTMLDivElement>(null);
  const was = useRef({ open, closing, height: 0 });
  const opening = useRef(false);
  useLayoutEffect(() => {
    const textarea = area.current?.querySelector("textarea");
    if (!area.current || !textarea) return;
    const height = textarea.getBoundingClientRect().height;
    const grown = area.current.querySelectorAll<HTMLElement>(".composer-head, .composer-props");
    if (open && !was.current.open && opening.current) {
      textarea.animate(heights(was.current.height, height), EASE);
      for (const el of grown) el.animate([{ height: "0px", opacity: 0 }, { height: `${el.offsetHeight}px`, opacity: 1 }], EASE);
    } else if (closing && !was.current.closing) easeShut(textarea, grown, height, onShut);
    else if (!closing && was.current.closing) for (const animation of textarea.getAnimations()) animation.cancel();
    was.current = { open, closing, height };
    opening.current = false;
  });
  return { area, byUser: () => void (opening.current = true) };
}

/**
 * The box at its place (its project and worktree): what's typed, kept for it till it's sent, there again when it shows again
 * (not a message the page sends as it opens: that one wasn't typed); its fields; opened out by the user (its arrows, ⇧↩, a
 * second line typed), and out till folded (its arrows, unless what's typed is more than a line; ⌫ in it emptied; sent);
 * folded by the user, its title and choices still there, shrinking away, till it's eased shut. At another place, all as
 * it'll be at once (`onMoved`).
 */
function useEditor(target: Target, send: string | null, onMoved: () => void) {
  const key = send === null ? draftKey(target) : null;
  const [text, setText] = useState(() => send ?? (key ? draftOf(key) : ""));
  const [typedFor, setTypedFor] = useState(key);
  const [fields, setFields] = useState(NO_FIELDS);
  const [openedOut, setOpenedOut] = useState(false);
  const [closing, setClosing] = useState(false);
  if (key !== typedFor) {
    setTypedFor(key);
    setText(key ? draftOf(key) : "");
    setFields(NO_FIELDS);
    setOpenedOut(false);
    setClosing(false);
    onMoved();
  }
  // Opened out, everything shown (its title, description and every choice): by its arrows, or while what's typed is more
  // than a line, held open then (its arrows off); shown so too while it's eased shut.
  const held = text.includes("\n");
  const open = openedOut || held;
  const { area, byUser } = useEasing(open, closing, () => setClosing(false));
  const focus = () => area.current?.querySelector("textarea")?.focus();
  useEffect(() => {
    const openAs = (kind: Kind) => {
      setFields((was) => ({ ...was, kind }));
      byUser();
      setOpenedOut(true);
      requestAnimationFrame(() => area.current?.querySelector("textarea")?.focus());
    };
    asked.add(openAs);
    return () => void asked.delete(openAs);
  }, [area, byUser]);
  const openOut = () => {
    byUser();
    setOpenedOut(true);
  };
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
     * anywhere); opened out, ⌫ folds it. */
    keyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      if (text || fields.title || !(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement)) return;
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
 * (generated if left blank), the description, a priority, who's making it and what it makes. While Just me's on (only the
 * board's ⋯ turns it on), it says so, its × turning it off.
 */
export function NewChat({ shell: { state, view, ahead, goForward, justMeFor }, box: { target, send, files }, actions, suggestion }: { shell: Shell; box: Box; actions: ShellActions; suggestion: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { dropProps, dragging } = useFileDrop((added) => actions.changeFiles((all) => [...all, ...added]), setError);
  const project = state.projects.find((p) => p.id === target.projectId);
  const justMe = useJustMe(justMeFor);
  const [every, setEvery] = useState<Every>("day");
  const box = useEditor(target, send?.text ?? null, () => setError(null));
  const making: Kind = box.shown ? box.fields.kind : "run";
  /** Another place picked for it (a worktree, or a project on every project's board): what's typed goes with it. */
  const move = (moved: Target) => {
    box.move(moved);
    actions.moveBox(moved);
  };
  /** Makes it as `how` says, then the box is as it was. Just me is for the one task: sent, it's off again. */
  const submit = (how: Kind) => async (typed: string) => {
    setBusy(true);
    setError(null);
    // Sent: it clears and eases shut at once (what was typed put back if it fails).
    box.fold();
    box.write("");
    const { title, priority } = box.fields;
    const task = { title: title.trim(), visibility: justMe.on ? "private" : "shared", ...(priority && { priority }) } as const;
    const { where } = box.fields;
    const made = (kind: Kind, t: typeof task): NewTask => {
      if (kind === "recurring") return { ...t, kind, every, where };
      return kind === "reviewer" ? { ...t, kind, where } : { ...t, kind };
    };
    try {
      // GitHub not connected for a PR reviewer: nothing's made, and what was typed is back.
      if (!(await actions.makeTask({ target, send, files }, target, typed, made(how, task)))) return box.write(typed);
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
    <div className="new-chat" {...dropProps}>
      <div className="new-chat-box" ref={box.area} onKeyDownCapture={box.keyDown}>
        <Composer
          placeholder={making === "reviewer" ? "What it checks on each pull request" : "Describe a task"}
          // ⌘→ with nothing in it: the page Back left, again.
          onForward={ahead ? goForward : undefined}
          busy={busy}
          error={error}
          onClearError={() => setError(null)}
          text={box.text}
          onTextChange={box.type}
          autoSubmit={send !== null}
          files={files}
          onRemoveFile={(file) => actions.changeFiles((all) => all.filter((f) => f !== file))}
          dropping={dragging}
          suggestion={suggestion}
          head={box.shown && <input className="composer-title" aria-label="Title" value={box.fields.title} placeholder="Task name, generated if blank" onChange={(e) => box.change({ title: e.target.value })} />}
          props={box.shown && <Choices fields={box.fields} onChange={box.change} every={every} onEvery={setEvery} me={state.cloud.me?.name} justMe={justMe.pill} />}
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
          {/* On every project's board, the project it goes in, right of its worktree. */}
          {view.kind === "all" && <ProjectPicker projects={state.projects} target={target} onPick={move} onAsk={actions.askNewProject} />}
        </Composer>
      </div>
      <div className="new-chat-under">
        <AgentChats target={target} onContinue={actions.attachAgentChat} />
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

function Choices({ fields, onChange, every, onEvery, me, justMe }: { fields: Fields; onChange: (fields: Partial<Fields>) => void; every: Every; onEvery: (every: Every) => void; me: string | undefined; justMe: ReactNode }) {
  // Its keys by each: ↩ makes what's picked; ⌘↩ adds it to Backlog, whatever's picked.
  const keysOf = (kind: string) => {
    if (kind === fields.kind) return "↩";
    return kind === "backlog" ? "⌘↩" : undefined;
  };
  return (
    <>
      <Picker
        label="Priority"
        icon={fields.priority && <PriorityIcon priority={fields.priority} />}
        // None picked, it says Priority, no icon.
        value={fields.priority ?? ""}
        placeholder="Priority"
        options={PRIORITY_OPTIONS}
        onChange={(value) => onChange({ priority: PRIORITIES.find((p) => p === value) })}
      />
      <span className="pill static" aria-label="Made by you">
        <Avatar name={me ?? "You"} />
        <span className="pill-label">You</span>
      </span>
      {/* What it makes, right by Send (How often, a recurring task's, before it; Just me, while it's on, before them). */}
      <span className="composer-makes">
        {justMe}
        {fields.kind === "recurring" && <Picker label="How often" value={every} options={Object.entries(EVERY).map(([value, label]) => ({ value, label }))} onChange={(value) => isEvery(value) && onEvery(value)} />}
        <Picker
          label="Makes"
          icon={KIND[fields.kind].icon}
          value={fields.kind}
          options={Object.entries(KIND).map(([value, kind]) => ({ value, ...kind, keys: keysOf(value) }))}
          onChange={(value) => isKind(value) && onChange({ kind: value })}
        />
        {runsSomewhere(fields.kind) && <Segmented label="Runs" value={fields.where} segments={WHERE} onChange={(where) => onChange({ where })} />}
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
        ...worktrees
          .filter((w) => !w.task)
          .flatMap((w) => [
            { value: w.path, label: w.label, icon: <GitBranch size={14} /> },
            ...worktrees.filter((b) => b.task === w.path).map((b) => ({ value: b.path, label: b.label, icon: <CornerDownRight size={14} /> })),
          ]),
        { value: NEW_WORKTREE, label: "New worktree", icon: <Plus size={14} /> },
      ]}
      onChange={(value) => onPick({ projectId: target.projectId, worktreePath: value === NEW_WORKTREE ? null : value })}
    />
  );
}

/**
 * On every project's board, right of the worktree's, where what's sent goes: a project (No project's one), or New project, whose
 * menu (the sidebar's +'s) opens beside it, what's chosen there done as from the sidebar; then, under Suggested, the
 * repositories other agents were used in (Existing GitHub Repo's), one picked a project at once and picked, what's typed
 * going with it. At first, the project a message was last sent in.
 */
function ProjectPicker({ projects, target, onPick, onAsk }: { projects: Project[]; target: Target; onPick: (target: Target) => void; onAsk: (what: NewProjectAsk) => void }) {
  // After this menu has closed and let the focus go, so a name's field the sidebar shows keeps it.
  const newProject = useNewProjectMenu((what) => void window.setTimeout(() => onAsk(what)));
  const suggestions = useSuggestions();
  const picked = projects.find((p) => p.id === target.projectId) ?? null;
  const pick = (projectId: string | null) => () => onPick({ projectId, worktreePath: null });
  const add = (path: string) => () =>
    void addProject(path).then((projectId) => {
      if (projectId) onPick({ projectId, worktreePath: null });
    });
  const suggested: MenuEntry[] =
    suggestions.length === 0 ? [] : ["separator", { heading: "Suggested" }, ...suggestions.map((s): MenuEntry => ({ label: s.label, icon: <Folder size={14} />, run: add(s.path) }))];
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

/** Just me, on: what it says pointed at; its × turns it off (no tooltip of its own). */
function JustMe({ onOff }: { onOff: () => void }) {
  return (
    <Tip label="Not shared with team">
      <span className="pill static just-me">
        <User size={14} />
        <span className="pill-label">Just me</span>
        <button type="button" className="pill-remove" aria-label="Turn off Just me" onClick={onOff}>
          <X size={12} />
        </button>
      </span>
    </Tip>
  );
}

function AgentChats({ target, onContinue }: { target: Target; onContinue: (thread: AgentThread) => void }) {
  const chats = useAgentThreads(target.worktreePath ? target.projectId : null).filter((t) => t.worktreePath === target.worktreePath);
  if (chats.length === 0) return null;
  return (
    <div className="new-chat-agents">
      <p className="section-label new-chat-agents-head">Or, continue these in Void</p>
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
