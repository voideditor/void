import type { FileUIPart } from "ai";
import { CircleDashed, CornerDownRight, Folder, GitBranch, Maximize2, Minimize2, Play, Plus, Repeat, Search, User, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { AgentThread, AppState, Every, Project, Visibility } from "../shared/types";
import { AgentIcon } from "./AgentIcon";
import { errorMessage } from "./api";
import { useFileDrop } from "./attachments";
import { agentKey } from "./ChatTabs";
import { Composer } from "./Composer";
import { setIncognito, useIncognito } from "./incognito";
import { ModelPicker } from "./ModelPicker";
import { draftKey, draftOf, moveDraft, setDraft } from "./newChatDrafts";
import { askNewProject, useNewProjectMenu } from "./newProject";
import { PermissionPicker } from "./PermissionPicker";
import { Picker } from "./Picker";
import { useAddProject, useAgentThreads, useSetDefaultModel, useSuggestions } from "./queries";
import { PillMenu, type MenuEntry } from "./RightClickMenu";
import type { Target } from "./target";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";

const NEW_WORKTREE = "__new_worktree__";
/** How long the box opened out takes to fold back (styles.css, .composer-box.closing). */
const FOLD_MS = 200;

type Kind = "run" | "backlog" | "reviewer" | "recurring";
const KIND: Record<Kind, { label: string; icon: ReactNode }> = {
  run: { label: "Run mode", icon: <Play size={14} /> },
  backlog: { label: "Backlog", icon: <CircleDashed size={14} /> },
  reviewer: { label: "PR reviewer", icon: <Search size={14} /> },
  recurring: { label: "Recurring", icon: <Repeat size={14} /> },
};
const isKind = (value: string): value is Kind => Object.hasOwn(KIND, value);
const EVERY: Record<Every, string> = { hour: "Every hour", day: "Every day", week: "Every week" };
const isEvery = (value: string): value is Every => Object.hasOwn(EVERY, value);
/** What the box sends: what it makes and who sees it. Its name's the model's, a moment after it's made (main.ts nameByModel). */
export type NewTask = { visibility: Visibility } & ({ kind: "run" | "backlog" | "reviewer" } | { kind: "recurring"; every: Every });

export const firstLine = (text: string) => text.replace(/\n[\s\S]*/, "").trim().slice(0, 80);

interface NewChatProps {
  state: AppState;
  /** Where it's typed: a project's board (or a worktree picked under it), or one of no project. */
  target: Target;
  /** A message sent as the box opens (so not a draft kept for the place); null, none. */
  send: string | null;
  files: FileUIPart[];
  onAddFiles: (files: FileUIPart[]) => void;
  onRemoveFile: (file: FileUIPart) => void;
  onContinue: (thread: AgentThread) => void;
  onTargetChange: (target: Target) => void;
  /** On every project's board, its project picker, right of the worktree's: the target's project, or no project. */
  projectPicker?: boolean;
  onSubmit: (target: Target, text: string, task: NewTask) => Promise<void>;
  onOpenSettings: () => void;
  suggestion: ReactNode;
}

/**
 * The box at the bottom of every board, the same on each, that makes a task: one line at first (↩ runs it, ⌘↩ adds it to
 * Backlog); ⇧↩ (a second line) or the arrows at its bottom left open it out to a few lines, what it makes and who's making
 * it. No name's asked for: the model names each task a moment after it's made, its name typing itself in. While Just me's on (only the board's ⋯ turns it on), it says
 * so, its × turning it off.
 */
export function NewChat({ state, target, send, files, onAddFiles, onRemoveFile, onContinue, onTargetChange, projectPicker = false, onSubmit, onOpenSettings, suggestion }: NewChatProps) {
  const setDefaultModel = useSetDefaultModel();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { dropProps, dragging } = useFileDrop(onAddFiles, setError);
  const project = state.projects.find((p) => p.id === target.projectId);
  const justMe = useIncognito(project?.repo ? project.id : undefined) ? project : undefined;
  const [open, setOpen] = useState(false);
  // Folding back: opened out still, till it's shrunk away.
  const [closing, setClosing] = useState(false);
  const fold = () => {
    setOpen(false);
    setClosing(true);
    window.setTimeout(() => setClosing(false), FOLD_MS);
  };
  const [kind, setKind] = useState<Kind>("run");
  const [every, setEvery] = useState<Every>("day");

  const key = send === null ? draftKey(target) : null;
  const [text, setText] = useState(() => send ?? (key ? draftOf(key) : ""));
  const [typedFor, setTypedFor] = useState(key);
  if (key !== typedFor) {
    setTypedFor(key);
    setText(key ? draftOf(key) : "");
    setError(null);
    setKind("run");
    setOpen(false);
  }
  const opened = open || closing;
  // Its description grows and shrinks eased, never at once, whatever moves it (opened out, folded back, a line typed): one
  // animation, from the height it shows to the one it's now laid out at (its own taken off to see that). A render mid-way
  // that moves nothing picks the one going up where it was. On .new-chat-box: react-dropzone's ref on
  // .new-chat would win over this one.
  const area = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  const growing = useRef<Keyframe[]>([]);
  useLayoutEffect(() => {
    const textarea = area.current?.querySelector("textarea");
    if (!textarea) return;
    // As it shows: mid-way through its animation, or (none going) as it was last laid out.
    const [going] = textarea.getAnimations();
    const shown = going ? textarea.getBoundingClientRect().height : height.current;
    const at = going?.currentTime ?? null;
    going?.cancel();
    const to = textarea.getBoundingClientRect().height;
    if (height.current && to !== height.current) {
      growing.current = [{ height: `${shown}px`, minHeight: `${shown}px` }, { height: `${to}px`, minHeight: `${to}px` }];
      textarea.animate(growing.current, { duration: FOLD_MS, easing: "ease" });
    } else if (going && at !== null) {
      textarea.animate(growing.current, { duration: FOLD_MS, easing: "ease" }).currentTime = at;
    }
    height.current = to;
  });
  const making: Kind = opened ? kind : "run";
  /** Another place picked for it (a worktree, or a project on every project's board): what's typed goes with it. */
  const move = (moved: Target) => {
    if (key) moveDraft(key, draftKey(moved));
    onTargetChange(moved);
  };
  const type = (typed: string) => {
    if (typed.includes("\n") && !text.includes("\n")) setOpen(true);
    setText(typed);
    if (key) setDraft(key, typed);
  };

  /** Makes it as `how` says, then the box is as it was. Just me is for the one task: sent, it's off again. */
  const submit = (how: Kind) => async (typed: string) => {
    setBusy(true);
    setError(null);
    const task = { visibility: justMe ? "private" : "shared" } as const;
    try {
      await onSubmit(target, typed, how === "recurring" ? { ...task, kind: how, every } : { ...task, kind: how });
      if (justMe) setIncognito(justMe.id, false);
      setKind("run");
      fold();
    } catch (err) {
      setError(errorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const worktrees = project?.worktrees ?? [];
  return (
    <div className="new-chat" {...dropProps}>
      <div className="new-chat-box" ref={area}>
        <Composer
          placeholder={making === "reviewer" ? "What it checks on each pull request" : "Describe a task"}
          busy={busy}
          error={error}
          onClearError={() => setError(null)}
          text={text}
          onTextChange={type}
          autoSubmit={send !== null}
          files={files}
          onRemoveFile={onRemoveFile}
          dropping={dragging}
          suggestion={suggestion}
          closing={closing && !open}
          opened={opened}
          props={
            opened && (
              <>
                <Picker
                  label="Makes"
                  picked="shade"
                  icon={KIND[making].icon}
                  value={making}
                  // Its keys by each: ↩ makes what's picked; ⌘↩ adds it to Backlog, whatever's picked.
                  options={Object.entries(KIND).map(([value, k]) => ({ value, ...k, ...(value === making ? { keys: "↩" } : value === "backlog" ? { keys: "⌘↩" } : {}) }))}
                  onChange={(value) => isKind(value) && setKind(value)}
                />
                {making === "recurring" && (
                  <Picker label="How often" picked="shade" value={every} options={Object.entries(EVERY).map(([value, label]) => ({ value, label }))} onChange={(value) => isEvery(value) && setEvery(value)} />
                )}
                <span className="pill static" aria-label="Made by you">
                  <Avatar name={state.cloud.me?.name ?? "You"} />
                  <span className="pill-label">You</span>
                </span>
              </>
            )
          }
          beside={justMe && <JustMe onOff={() => setIncognito(justMe.id, false)} />}
          // Picking one here makes it the default, as in Settings.
          trailing={
            <>
              <ModelPicker onChange={setDefaultModel} onOpenSettings={onOpenSettings} />
              <PermissionPicker />
            </>
          }
          onSubmit={submit(making)}
          onSubmitAlt={submit("backlog")}
        >
          <Tip label={open ? "Fewer details" : "More details  ⇧↩"}>
            <button type="button" className="icon-button composer-more" aria-label={open ? "Fewer details" : "More details"} aria-expanded={open} onClick={() => (open ? fold() : setOpen(true))}>
              {open ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          </Tip>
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
            onChange={(value) => move({ projectId: target.projectId, worktreePath: value === NEW_WORKTREE ? null : value })}
          />
          {projectPicker && <ProjectPicker projects={state.projects} target={target} onPick={move} />}
        </Composer>
      </div>
      <div className="new-chat-under">
        <AgentChats target={target} onContinue={onContinue} />
      </div>
    </div>
  );
}

/**
 * On every project's board, right of the worktree's, where what's sent goes: a project, No project, or New project, whose
 * menu (the sidebar's +'s) opens beside it, what's chosen there done as from the sidebar; then, under Suggested, the
 * repositories other agents were used in (Existing GitHub Repo's), one picked a project at once and picked, what's typed
 * going with it. At first, the project a message was last sent in.
 */
function ProjectPicker({ projects, target, onPick }: { projects: Project[]; target: Target; onPick: (target: Target) => void }) {
  const newProject = useNewProjectMenu(askNewProject);
  const suggestions = useSuggestions();
  const addProject = useAddProject();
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
      icon={picked ? <Folder size={14} /> : <X size={14} />}
      text={picked?.name ?? "No project"}
      onOpenChange={newProject.onOpenChange}
      entries={[
        ...projects.map((p): MenuEntry => ({ label: p.name, icon: <Folder size={14} />, checked: p === picked, run: pick(p.id) })),
        { label: "No project", icon: <X size={14} />, checked: picked === null, run: pick(null) },
        { label: "New project", icon: <Plus size={14} />, submenu: newProject.entries },
        ...suggested,
      ]}
    />
  );
}

function JustMe({ onOff }: { onOff: () => void }) {
  return (
    <span className="pill static just-me">
      <User size={14} />
      <span className="pill-label">Just me</span>
      <Tip label="Share it with your team">
        <button type="button" className="pill-remove" aria-label="Share it with your team" onClick={onOff}>
          <X size={12} />
        </button>
      </Tip>
    </span>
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
