import { CornerDownRight, Folder, GitBranch, Maximize2, Minimize2, Plus, User, X } from "lucide-react";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import type { WorkState } from "../shared/kanban";
import { NO_PROJECT, PRIORITIES, type AgentThread, type Priority, type Project, type Schedule, type Visibility } from "../shared/types";
import { AgentIcon } from "./AgentIcon";
import { api, errorMessage } from "./api";
import { STATUS_OPTIONS } from "./boardStatus";
import { useBranchPicker } from "./branchPicker";
import { agentKey } from "./ChatTabs";
import { Composer } from "./Composer";
import { setIncognito, useIncognito } from "./incognito";
import { ModelPicker } from "./ModelPicker";
import { draftKey, moveDraft, setDraft, useDraft } from "./newChatDrafts";
import { useEasing } from "./newChatEasing";
import { useNewProjectMenu, type NewProjectAsk } from "./newProject";
import { BotIcon, RepeatsIcon, SessionIcon, StateIcon } from "./stateIcons";
import { PermissionPicker } from "./PermissionPicker";
import { Picker, SearchPicker } from "./Picker";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { setDefaultModel, useAgentThreads, useSuggestions } from "./queries";
import { PillMenu, type MenuEntry } from "./RightClickMenu";
import { newSchedule, SchedulePill } from "./Schedule";
import type { Box, Shell } from "./shell";
import type { ShellActions } from "./shellActions";
import { boardTarget, projectTarget, rememberBoardTarget, type Target } from "./target";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";

const NEW_WORKTREE = "__new_worktree__";

/** What the box makes: a Session, a Review bot or Repeats (a session on a schedule), those three alone (the user's calls, Dec 17: no Backlog; every row a session; "rename recurring to repeats everywhere"). */
export type Kind = "run" | "reviewer" | "recurring";
// No tooltip on any in Makes' menu (the user's call, Dec 20: "get rid of tooltips for the session/reviewbot/recurring picker menu").
const KIND: Record<Kind, { label: string; icon: ReactNode }> = {
  run: { label: "Session", icon: <SessionIcon size={14} /> },
  reviewer: { label: "Review bot", icon: <BotIcon size={14} /> },
  recurring: { label: "Repeats", icon: <RepeatsIcon size={14} /> },
};
const isKind = (value: string): value is Kind => Object.hasOwn(KIND, value);

/** New ›'s entries (docs/design.md, The board): what the box makes, in Makes' order, each with Makes' icon; one picked, `pick` told which. */
export const newEntries = (pick: (kind: Kind) => void): MenuEntry[] => Object.keys(KIND).filter(isKind).map((kind) => ({ label: KIND[kind].label, icon: KIND[kind].icon, run: () => pick(kind) }));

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

/**
 * The box's placeholder, a question for what's picked (the user's words, Dec 20). Nothing of its keys: ⌘↩ (Ctrl+Enter off a
 * Mac) sends it and stays on the board, never said here ("dont mention this in the chatbar").
 */
const HINT: Record<Kind, string> = {
  run: "What should we work on?",
  reviewer: "Check each pull request for…",
  recurring: "What should I repeat?",
};
/** Linear's keys: 0 none, 1 urgent to 4 low. */
const PRIORITY_OPTIONS = [
  { value: "none", label: "No priority", icon: <PriorityIcon priority={undefined} />, keys: "0" },
  ...PRIORITIES.map((p, i) => ({ value: p, label: PRIORITY_LABEL[p], icon: <PriorityIcon priority={p} />, keys: String(i + 1) })),
];

/** What the box sends: what it makes, its name (blank, the model names it), priority, where it starts (its Status) and who sees it. */
export type NewTask = { title: string; priority?: Priority; status?: WorkState; visibility: Visibility } & ({ kind: "run" | "reviewer" } | { kind: "recurring"; schedule: Schedule });

type Fields = { title: string; priority: Priority | undefined; status: WorkState; kind: Kind };
const NO_FIELDS: Fields = { title: "", priority: undefined, status: "in_progress", kind: "run" };

export const firstLine = (text: string) => text.replace(/\n[\s\S]*/, "").trim().slice(0, 80);

/** The board keeps its draft by project and worktree. Showing the optional fields is independent of the draft. */
function useEditor(target: Target, onMoved: () => void) {
  const key = draftKey(target);
  // What's in it is its board's draft as it is, so one put back with its board still shown (a ⌘↩ that failed) shows.
  const text = useDraft(key);
  const [typedFor, setTypedFor] = useState(key);
  const [fields, setFields] = useState<Fields>(() => (waiting ? { ...NO_FIELDS, kind: waiting.kind } : NO_FIELDS));
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  if (key !== typedFor) {
    setTypedFor(key);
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
    void api.trackComposerExpanded();
  };
  /** Folded by the user: eased shut, as opening it eases it out. */
  const fold = () => {
    if (open) setClosing(true);
    setOpen(false);
  };
  /** What's in it: its board's draft. */
  const write = (typed: string) => setDraft(key, typed);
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
    move: (to: Target) => moveDraft(key, draftKey(to)),
    toggle: () => {
      if (open) fold();
      else openOut();
      focus();
    },
    /** Typed in: a line more (⇧↩, or pasted) is a line more, nothing else; it opens out by its arrows alone (the user's call, Dec 17: Andrew's way). */
    type: write,
  };
}

/** The task type stays inside the box beside dictation and Send. More options shows the optional title and priority. */
export function NewChat({ shell: { state, view, justMeFor }, box: here, actions }: { shell: Shell; box: Box; actions: ShellActions }) {
  const { target, files } = here;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const project = state.projects.find((p) => p.id === target.projectId);
  const onNoProject = view.kind === "new" && target.projectId === NO_PROJECT;
  // A recurring task's schedule, once it's changed: till then every day at now's time (as one made now would be asked again).
  const [picked, setSchedule] = useState<Schedule | null>(null);
  const schedule = picked ?? newSchedule();
  const box = useEditor(target, () => setError(null));
  const making = isKind(box.fields.kind) ? box.fields.kind : NO_FIELDS.kind;
  const justMe = useJustMe(making === "reviewer" ? null : justMeFor);
  // Picking a project opens its board. Picking a worktree keeps the board. Both take the draft with them.
  const move = (moved: Target, via: "project" | "worktree") => {
    if (via === "worktree" && project) rememberBoardTarget(project, moved);
    box.move(moved);
    actions.moveBox(moved, via);
  };
  /** Just me applies to one task and resets when the task is sent. */
  // ⌘↩ (`stay`): sent, the board stays, its new row on it (the user's call, Dec 20: "cmd+enter to send without going to the
  // chat"; a review bot made of what's typed, whatever's picked, till then).
  const submit = (how: Kind, stay = false) => async (typed: string) => {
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
    const task = { title: title.trim(), visibility: justMe.on ? "private" : "shared", ...(priority && { priority }), ...(how === "run" && status !== "in_progress" && { status }) } as const;
    const made: NewTask = how === "recurring" ? { ...task, kind: how, schedule } : { ...task, kind: how };
    try {
      await actions.makeTask(here, { text: typed, task: made, stay });
      if (how !== "run") shut();
      // The board stays, so the files sent go from its box too (a session that can't be made puts them back: boxTasks.ts).
      if (stay && files.length) actions.changeFiles((all) => all.filter((file) => !files.includes(file)));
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
      <div className="new-chat-box" ref={box.area}>
        <Composer
          draftId={draftKey(target)}
          placeholder={HINT[making]}
          busy={busy}
          error={error}
          onClearError={() => setError(null)}
          text={box.text}
          onTextChange={box.type}
          files={files}
          onRemoveFile={(file) => actions.changeFiles((all) => all.filter((f) => f !== file))}
          onAttach={(added) => actions.changeFiles((all) => [...all, ...added])}
          onError={setError}
          head={box.shown && <input className="composer-title" aria-label="Name" value={box.fields.title} placeholder="Name" onChange={(e) => box.change({ title: e.target.value })} />}
          props={box.shown && <TaskOptions fields={box.fields} onChange={box.change} me={state.cloud.me?.name} />}
          beside={justMe.pill}
          kindPicker={<KindPicker kind={making} onChange={(kind) => box.change({ kind })} />}
          trailing={
            <div className="composer-settings">
              {making === "recurring" && <SchedulePill schedule={schedule} onChange={setSchedule} />}
              <ModelPicker onChange={setDefaultModel} onOpenSettings={actions.openApiKeys} />
              <PermissionPicker />
            </div>
          }
          onSubmit={submit(making)}
          onSubmitAlt={submit(making, true)}
        >
          <Expander open={box.open} onToggle={box.toggle} />
          <WorktreePicker target={target} project={project} session={making === "run"} onPick={(to) => move(to, "worktree")} />
          {(view.kind === "all" || onNoProject) && <ProjectPicker projects={state.projects.filter((p) => !p.remote)} target={target} onPick={(id) => move(boardTarget(state.projects, id), "project")} onAsk={(what) => actions.askNewProject(what, here)} />}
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
 * nowhere, the user's call, Dec 18), its Priority and who's making it (you: only to read). Just me stays by Makes. A review
 * bot's no Status (it's in its board's Bots, in no status's group), nor a repeating one's (its place is its schedule's,
 * Repeats); their Priority they keep, as their rows' (the user's calls, Dec 19: "review bot shouldnt be able to specify
 * priority / status ... oh wait priority yes, but in progress no", "for repeats u shouldnt be able to change its status in
 * the chatbar").
 */
function TaskOptions({ fields, onChange, me }: { fields: Fields; onChange: (next: Partial<Fields>) => void; me: string | undefined }) {
  const { status, priority, kind } = fields;
  return (
    <>
      {kind === "run" && (
        <Picker
          label="Status"
          icon={<StateIcon state={status} />}
          value={status}
          options={STATUS_OPTIONS}
          onChange={(value) => {
            const to = STATUS_OPTIONS.find((o) => o.value === value)?.value;
            if (!to || to === status) return;
            onChange({ status: to });
            void api.trackComposerStatus(status, to);
          }}
        />
      )}
      <Picker
        label="Priority"
        icon={<PriorityIcon priority={priority} />}
        value={priority ?? "none"}
        options={PRIORITY_OPTIONS}
        onChange={(value) => onChange({ priority: PRIORITIES.find((p) => p === value) })}
      />
      {fields.kind !== "reviewer" && (
        <span className="pill static" aria-label="Made by you">
          <Avatar name={me ?? "You"} />
          <span className="pill-label">You</span>
        </span>
      )}
    </>
  );
}

/** What the box makes, ↩ at the picked one's right, no tooltips. */
function KindPicker({ kind, onChange }: { kind: Kind; onChange: (kind: Kind) => void }) {
  const keysOf = (value: string) => (value === kind ? "↩" : undefined);
  return (
    <Picker
      label="Makes"
      align="end"
      icon={KIND[kind].icon}
      value={kind}
      options={Object.entries(KIND).map(([value, option]) => ({ value, ...option, keys: keysOf(value) }))}
      onChange={(value) => isKind(value) && onChange(value)}
    />
  );
}

/** A detached checkout's folder name can itself be the name of a different, selectable branch. */
function checkoutLabel(project: Project | undefined) {
  if (!project?.branch) return "No folder";
  return project.git && project.checkoutBranch === null ? "Detached HEAD" : project.branch;
}

function WorktreePicker({ target, project, session, onPick }: { target: Target; project: Project | undefined; session: boolean; onPick: (target: Target) => void }) {
  const worktrees = project?.worktrees ?? [];
  const repo = session && project?.git && project.branch ? project : undefined;
  const { branches, onOpenChange, onWarm } = useBranchPicker(repo);
  const checkedOut = new Set([project?.checkoutBranch, ...worktrees.map((w) => w.branch)]);
  const bases = new Set(branches.filter((b) => !checkedOut.has(b)));
  // Keep the selected option mounted while the menu is shut or its refs are being read.
  const base = repo && target.baseBranch;
  if (base) bases.add(base);
  const pick = (value: string) => {
    if (!value.startsWith(NEW_WORKTREE)) return onPick({ projectId: target.projectId, worktreePath: value });
    const baseBranch = value.slice(NEW_WORKTREE.length);
    onPick({ ...projectTarget(target.projectId), ...(baseBranch && { baseBranch }) });
  };
  return (
    <SearchPicker
      label="Worktree"
      search="Search branches"
      empty="No branches found"
      icon={<GitBranch size={14} />}
      value={target.worktreePath ?? NEW_WORKTREE + (base ?? "")}
      onOpenChange={onOpenChange}
      onWarm={onWarm}
      options={[
        ...worktrees.flatMap((w) =>
          w.task
            ? []
            : [{ value: w.path, label: w.label, icon: <GitBranch size={14} /> }, ...worktrees.filter((b) => b.task === w.path).map((b) => ({ value: b.path, label: b.label, icon: <CornerDownRight size={14} /> }))],
        ),
        // A new worktree, named by the branch it comes off (its project's own checkout's, the default one as a rule); with no
        // folder to make one in, none.
        { value: NEW_WORKTREE, label: checkoutLabel(project), icon: <GitBranch size={14} /> },
        ...[...bases].map((label) => ({ value: NEW_WORKTREE + label, label, icon: <GitBranch size={14} /> })),
      ]}
      onChange={pick}
    />
  );
}

/**
 * On every project's board (and No project's), right of the worktree's, where what's sent goes: a project (No project's one),
 * or New project, whose menu (the sidebar's +'s) opens beside it, what's chosen there done as from the sidebar; then, under
 * Suggested, the repositories other agents were used in (Existing GitHub Repo's). Each opens its board with the draft.
 */
function ProjectPicker({ projects, target, onPick, onAsk }: { projects: Project[]; target: Target; onPick: (id: string) => void; onAsk: (what: NewProjectAsk) => void }) {
  // After this menu has closed and let the focus go, so a name's field the sidebar shows keeps it.
  const newProject = useNewProjectMenu((what) => void window.setTimeout(() => onAsk(what)));
  const suggestions = useSuggestions();
  const picked = projects.find((p) => p.id === target.projectId) ?? null;
  const suggested: MenuEntry[] =
    suggestions.length === 0 ? [] : ["separator", { heading: "Suggested" }, ...suggestions.map((s): MenuEntry => ({ label: s.label, icon: <Folder size={14} />, run: () => onAsk({ add: s.path }) }))];
  return (
    <PillMenu
      label="Project"
      icon={<Folder size={14} />}
      text={picked?.name ?? "No project"}
      onOpenChange={newProject.onOpenChange}
      entries={[
        ...projects.map((p): MenuEntry => ({ id: p.id, label: p.name, icon: <Folder size={14} />, checked: p === picked, run: () => onPick(p.id) })),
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

/** The board ends with up to three recent chats from other agents in the selected worktree. */
export function AgentChats({ target, onContinue }: { target: Target; onContinue: (thread: AgentThread) => void }) {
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
