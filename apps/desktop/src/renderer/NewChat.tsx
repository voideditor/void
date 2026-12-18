import { CornerDownRight, Folder, GitBranch, Maximize2, Minimize2, Play, Plus, RotateCw, User, X } from "lucide-react";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import type { WorkState } from "../shared/kanban";
import { NO_PROJECT, PRIORITIES, type AgentThread, type Priority, type Project, type Schedule, type Visibility } from "../shared/types";
import { AgentIcon } from "./AgentIcon";
import { errorMessage, platform } from "./api";
import { STATUS_OPTIONS } from "./boardStatus";
import { agentKey } from "./ChatTabs";
import { Composer } from "./Composer";
import { setIncognito, useIncognito } from "./incognito";
import { ModelPicker } from "./ModelPicker";
import { draftKey, draftOf, moveDraft, setDraft } from "./newChatDrafts";
import { useEasing } from "./newChatEasing";
import { useNewProjectMenu, type NewProjectAsk } from "./newProject";
import { BotIcon, StateIcon } from "./stateIcons";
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

const NEW_WORKTREE = "__new_worktree__";

/** What the box makes: a Session, a Review bot or Repeats (a session on a schedule), those three alone (the user's calls, Dec 17: no Backlog; every row a session; "rename recurring to repeats everywhere"). */
export type Kind = "run" | "reviewer" | "recurring";
// Each its tooltip in Makes' menu: what it makes.
const KIND: Record<Kind, { label: string; icon: ReactNode; tip: string }> = {
  run: { label: "Session", icon: <Play size={14} />, tip: "Adds to In progress" },
  reviewer: { label: "Review bot", icon: <BotIcon size={14} />, tip: "Reviews new PRs" },
  recurring: { label: "Repeats", icon: <RotateCw size={14} />, tip: "Runs on a schedule" },
};
const isKind = (value: string): value is Kind => Object.hasOwn(KIND, value);
/** What the board's right-click menu's New › calls each: what it makes. */
const NEW: Record<Kind, string> = { run: "Session", reviewer: "Review bot", recurring: "Repeats" };

/** New ›'s entries (docs/design.md, The board): what the box makes, in Makes' order, each with Makes' icon; one picked, `pick` told which. */
export const newEntries = (pick: (kind: Kind) => void): MenuEntry[] => Object.keys(KIND).filter(isKind).map((kind) => ({ label: NEW[kind], icon: KIND[kind].icon, run: () => pick(kind) }));

/** What a box is asked (askBox): what it makes. */
type Ask = { kind: Kind };
/** The board's box shown, to ask (`useAsked`), and its project; and what's asked of the one about to be drawn (askBox). */
let asking: { projectId: string | null; ask: (asked: Ask) => void } | null = null;
let waiting: Ask | null = null;

/**
 * New › picked on a board (no project given: the box shown), + New, a project's row's New session or New review bot
 * (`projectId`): its box making `kind`, its description focused, what's typed in it kept, folded or out as it was, never
 * opened out (the user's call, Dec 17: "it should not open expanded mode but instead just focus the chat and choose the
 * correct setting"). The box shown, if it's that project's (its board's, or All projects' with it picked); else the one
 * drawn next, as its board shows, takes it as it's drawn (none drawn then, it's forgotten).
 */
export function askBox(kind: Kind, projectId?: string): void {
  if (asking && (projectId === undefined || asking.projectId === projectId)) return asking.ask({ kind });
  waiting = { kind };
  window.setTimeout(() => {
    waiting = null;
  });
}

/** How the box shown is asked (askBox): `asked` told what's asked of it, while it's shown; its project, which it's asked for. */
function useAsked(projectId: string | null, asked: (asked: Ask) => void) {
  const latest = useEffectEvent(asked);
  useEffect(() => {
    const mine = { projectId, ask: (ask: Ask) => latest(ask) };
    asking = mine;
    return () => {
      if (asking === mine) asking = null;
    };
  }, [projectId]);
}

/** What ⌘↩ does, whatever's picked, at the end of the box's placeholder (Ctrl+Enter off a Mac): a Review bot made of what's typed (the user's call, Dec 17). */
const TO_BOT = `${platform === "darwin" ? "⌘↩" : "Ctrl+Enter"} creates a review bot`;
/** The box's placeholder, as what's picked has ↩ do: a Session, ↩ runs it (Enter off a Mac); a Review bot, what to ask of it. */
const HINT: Record<Kind, string> = {
  run: `${platform === "darwin" ? "↩" : "Enter"} to run, ${TO_BOT}`,
  reviewer: "Check each PR for…",
  recurring: TO_BOT,
};
/** Linear's keys: 0 none, 1 urgent to 4 low. */
const PRIORITY_OPTIONS = [
  { value: "none", label: "No priority", icon: <PriorityIcon priority={undefined} />, keys: "0" },
  ...PRIORITIES.map((p, i) => ({ value: p, label: PRIORITY_LABEL[p], icon: <PriorityIcon priority={p} />, keys: String(i + 1) })),
];

/** What the box sends: what it makes, its name (blank, the model names it), priority, where it starts (its Status) and who sees it. */
export type NewTask = { title: string; priority?: Priority; status?: WorkState; visibility: Visibility } & (
  | { kind: "run" | "backlog" | "reviewer" }
  | { kind: "recurring"; schedule: Schedule }
);

type Fields = { title: string; priority: Priority | undefined; status: WorkState; kind: Kind };
const NO_FIELDS: Fields = { title: "", priority: undefined, status: "in_progress", kind: "run" };

export const firstLine = (text: string) => text.replace(/\n[\s\S]*/, "").trim().slice(0, 80);

/** The board keeps its draft by project and worktree. Showing the optional fields is independent of the draft. */
function useEditor(target: Target, send: string | null, onMoved: () => void) {
  const key = send === null ? draftKey(target) : null;
  const [text, setText] = useState(() => send ?? (key ? draftOf(key) : ""));
  const [typedFor, setTypedFor] = useState(key);
  // Drawn as New review bot shows its board: making what was asked (askBox), folded.
  const [fields, setFields] = useState<Fields>(() => (waiting ? { ...NO_FIELDS, kind: waiting.kind } : NO_FIELDS));
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  if (key !== typedFor) {
    setTypedFor(key);
    setText(key ? draftOf(key) : "");
    // Moved to the board New review bot showed: making what was asked (askBox), folded.
    setFields(waiting ? { ...NO_FIELDS, kind: waiting.kind } : NO_FIELDS);
    setOpen(false);
    setClosing(false);
    onMoved();
  }
  const area = useEasing(open, closing, () => setClosing(false));
  const focus = () => area.current?.querySelector("textarea")?.focus();
  /** Opened out by the user (its arrows, and only they: Andrew's way, the user's call, Dec 17): eased. */
  const openOut = () => {
    setClosing(false);
    setOpen(true);
  };
  /** Folded by the user: eased shut, as opening it eases it out. */
  const fold = () => {
    if (open) setClosing(true);
    setOpen(false);
  };
  /** What's in it, and its board's draft. */
  const write = (typed: string) => {
    setText(typed);
    if (key) setDraft(key, typed);
  };
  // New picks what the box makes and returns focus to it after its menu closes, keeping the draft, folded or out as it was.
  useAsked(target.projectId, ({ kind }) => {
    setFields((was) => ({ ...was, kind }));
    window.setTimeout(() => area.current?.querySelector("textarea")?.focus());
  });
  return {
    area, text, fields, open, shown: open || closing, fold, write,
    change: (next: Partial<Fields>) => setFields((was) => ({ ...was, ...next })),
    clear: () => setFields(NO_FIELDS),
    /** Another place picked for it: what's typed goes with it. */
    move: (to: Target) => key && moveDraft(key, draftKey(to)),
    toggle: () => {
      if (open) fold();
      else openOut();
      focus();
    },
    /** Typed in: a line more (⇧↩, or pasted) is a line more, nothing else; it opens out by its arrows alone (the user's call, Dec 17: Andrew's way). */
    type: write,
  };
}

/** The task type stays available beside the model. More options shows the optional title and priority. */
export function NewChat({ shell: { state, view, justMeFor }, box: { target, send, files }, actions }: { shell: Shell; box: Box; actions: ShellActions }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const project = state.projects.find((p) => p.id === target.projectId);
  const onNoProject = view.kind === "new" && target.projectId === NO_PROJECT;
  const justMe = useJustMe(justMeFor);
  // A recurring task's schedule, once it's changed: till then every day at now's time (as one made now would be asked again).
  const [picked, setSchedule] = useState<Schedule | null>(null);
  const schedule = picked ?? newSchedule();
  const box = useEditor(target, send?.text ?? null, () => setError(null));
  const making = box.fields.kind;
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
    // Sent: a session's page shows at once, so the box clears and eases shut at once (what was typed put back if it fails); a
    // review bot's or a recurring one's shows once it's made, so till then it keeps what's typed (no frame between of the board
    // with its box emptied).
    const shut = () => {
      box.fold();
      box.write("");
    };
    if (how === "run") shut();
    const { title, priority, status } = box.fields;
    const task = { title: title.trim(), visibility: justMe.on ? "private" : "shared", ...(priority && { priority }), ...(status !== "in_progress" && { status }) } as const;
    const made = (kind: Kind, t: typeof task): NewTask => (kind === "recurring" ? { ...t, kind, schedule } : { ...t, kind });
    try {
      await actions.makeTask({ target, send, files }, target, typed, made(how, task));
      if (how !== "run") shut();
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
      <div className="new-chat-box" ref={box.area}>
        <Composer
          placeholder={HINT[making]}
          // ⌘→ with nothing in it: the page Back left, again.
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
          head={box.shown && <input className="composer-title" aria-label="Name" value={box.fields.title} placeholder="Name" onChange={(e) => box.change({ title: e.target.value })} />}
          props={box.shown && <TaskOptions fields={box.fields} onChange={box.change} me={state.cloud.me?.name} justMe={justMe.pill} />}
          beside={!box.shown && justMe.pill}
          trailing={
            <div className="composer-settings">
              {making === "recurring" && <SchedulePill schedule={schedule} onChange={setSchedule} />}
              <KindPicker kind={making} status={box.fields.status} onChange={(kind) => box.change({ kind })} />
              <ModelPicker onChange={setDefaultModel} onOpenSettings={actions.openApiKeys} />
              <PermissionPicker />
            </div>
          }
          onSubmit={submit(making)}
          onSubmitAlt={submit("reviewer")}
        >
          <Expander open={box.open} onToggle={box.toggle} />
          <WorktreePicker target={target} project={project} onPick={move} />
          {/* On every project's board and No project's, the project it goes in, right of its worktree. */}
          {(view.kind === "all" || onNoProject) && <ProjectPicker projects={state.projects.filter((p) => !p.remote)} target={target} onPick={move} onAdd={add} onAsk={(what) => actions.askNewProject(what, here)} />}
        </Composer>
      </div>
    </div>
  );
}

/**
 * Its arrows, at its bottom left under it (`Maximize2`, turned in once it's out: `Minimize2`): open it out or fold it, eased;
 * the cursor stays in the description. The only way it opens out or folds (lines typed or pasted don't: Andrew's way, the
 * user's call, Dec 17); never off.
 */
function Expander({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <Tip label={open ? "Collapse" : "Expand"}>
      <button type="button" className="icon-button composer-more" aria-label={open ? "Collapse" : "Expand"} aria-expanded={open} onMouseDown={(e) => e.preventDefault()} onClick={onToggle}>
        {open ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
      </button>
    </Tip>
  );
}

/**
 * Opened out, along its bottom: its Status (where it starts on its board, Linear's; In progress at first: running moves it
 * nowhere, the user's call, Dec 18), its Priority, who's making it (you: only to read), and Just me while it's on.
 */
function TaskOptions({ fields, onChange, me, justMe }: { fields: Fields; onChange: (next: Partial<Fields>) => void; me: string | undefined; justMe: ReactNode }) {
  const { status, priority } = fields;
  return (
    <>
      <Picker
        label="Status"
        icon={<StateIcon state={status} />}
        value={status}
        options={STATUS_OPTIONS}
        onChange={(value) => onChange({ status: STATUS_OPTIONS.find((o) => o.value === value)?.value ?? "in_progress" })}
      />
      <Picker
        label="Priority"
        icon={<PriorityIcon priority={priority} />}
        value={priority ?? "none"}
        options={PRIORITY_OPTIONS}
        onChange={(value) => onChange({ priority: PRIORITIES.find((p) => p === value) })}
      />
      <span className="pill static" aria-label="Made by you">
        <Avatar name={me ?? "You"} />
        <span className="pill-label">You</span>
      </span>
      {justMe}
    </>
  );
}

/** What the box makes, each its tooltip; a Session's says where it adds to, its Status (opened out; In progress at first). */
function KindPicker({ kind, status, onChange }: { kind: Kind; status: WorkState; onChange: (kind: Kind) => void }) {
  const keysOf = (value: string) => {
    if (value === kind) return "↩";
    return value === "reviewer" ? "⌘↩" : undefined;
  };
  const tipOf = (value: string, tip: string) => (value === "run" ? `Adds to ${STATUS_OPTIONS.find((o) => o.value === status)?.label ?? "In progress"}` : tip);
  return (
    <Picker
      label="Makes"
      align="end"
      icon={KIND[kind].icon}
      value={kind}
      options={Object.entries(KIND).map(([value, option]) => ({ value, ...option, tip: tipOf(value, option.tip), keys: keysOf(value) }))}
      onChange={(value) => isKind(value) && onChange(value)}
    />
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
