import type { FileUIPart } from "ai";
import { CornerDownRight, Folder, GitBranch, Plus, User, X } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { NewTrigger } from "../shared/triggers";
import { NO_PROJECT, type AgentThread, type Project, type Visibility } from "../shared/types";
import { AgentIcon } from "./AgentIcon";
import { errorMessage } from "./api";
import { useBranchPicker } from "./branchPicker";
import { agentKey } from "./ChatTabs";
import { Composer } from "./Composer";
import { draftKey, moveDraft, setDraft, useDraftOf } from "./composerDrafts";
import { setIncognito, useIncognito } from "./incognito";
import { HarnessPicker } from "./HarnessPicker";
import { WORDS } from "./MessageField";
import { ModelPicker } from "./ModelPicker";
import { useNewProjectMenu, type NewProjectAsk } from "./newProject";
import { PermissionPicker } from "./PermissionPicker";
import { SearchPicker } from "./Picker";
import { setDefaultModel, useAgentThreads, useSuggestions } from "./queries";
import { PillMenu, type MenuEntry } from "./RightClickMenu";
import type { Box, Shell } from "./shell";
import type { FilesAt, ShellActions } from "./shellActions";
import { boardTarget, projectTarget, rememberBoardTarget, type Target } from "./target";
import { boxScheduleEntries, BoxTrigger } from "./Triggers";
import { light } from "./ui/light";

const NEW_WORKTREE = "__new_worktree__";

/** The board's box shown, to ask (`useAsked`), and its project; and whether the one about to be drawn is asked (askBox). */
let asking: { projectId: string | null; ask: (lit: boolean) => void } | null = null;
let waiting = false;

/**
 * New › Session on a board (no project given: the box shown), + New, a project's row's New session (`projectId`): its box, its
 * description focused, what's typed in it kept, folded or out as it was, never opened out (the user's call, Dec 17: "it should not
 * open expanded mode but instead just focus the chat and choose the correct setting"). The box shown, if it's that project's (its
 * board's, or All projects' with it picked); else the one drawn next, as its board shows, takes it as it's drawn (none drawn then,
 * it's forgotten). Asked for from its own board (New › Session, Sessions' +), it's lit too, as what a link goes to is (the user's call, Dec
 * 27: "make the + in Sessions highlght the input box thing").
 */
export function askBox(projectId?: string): void {
  if (asking && (projectId === undefined || asking.projectId === projectId)) return asking.ask(projectId === undefined);
  waiting = true;
  window.setTimeout(() => {
    waiting = false;
  });
}

/** How the box shown is asked (askBox): `asked` told, while it's shown, and whether to light it; its project, which it's asked for. */
function useAsked(projectId: string | null, asked: (lit: boolean) => void) {
  const latest = useEffectEvent(asked);
  useEffect(() => {
    const mine = { projectId, ask: latest };
    asking = mine;
    if (waiting) latest(false);
    return () => {
      if (asking === mine) asking = null;
    };
  }, [projectId]);
}

/**
 * The box's placeholder, what to do in it, coding or chatting (Mathew's call, Dec 31: the empty board's heading asks "What should
 * we work on?" now, so the box doesn't too: "maybe say Build or chat ... you decide"). Nothing of its keys: ⌘↩ (Ctrl+Enter off a
 * Mac) sends it and stays on the board, never said here ("dont mention this in the chatbar").
 */
const HINT = "Ask or build anything";

/** What the box sends: its name (blank, the model names it), who sees it, and what sends it messages from then on. */
export type NewTask = { title: string; visibility: Visibility; trigger?: NewTrigger | undefined };

export const firstLine = (text: string) => text.replace(/\n[\s\S]*/, "").trim().slice(0, 80);

/** The trigger picked in each board's box and not sent, by its draft's key: there as its words are when the board's come back to, till the app quits. */
const triggers = new Map<string, NewTrigger>();
function keepTrigger(key: string, trigger: NewTrigger | null): void {
  if (trigger) triggers.set(key, trigger);
  else triggers.delete(key);
}

/** The board keeps its draft, its words and files, by project and worktree (composerDrafts.ts). */
function useEditor(target: Target, onMoved: () => void) {
  const key = draftKey(target);
  const { text, files } = useDraftOf(key);
  const [typedFor, setTypedFor] = useState(key);
  // What'll send it messages (docs/design.md, Triggers): set here, it's the session's as it's made.
  const [trigger, showTrigger] = useState(() => triggers.get(key) ?? null);
  const setTrigger = (picked: NewTrigger | null) => {
    keepTrigger(key, picked);
    showTrigger(picked);
  };
  if (key !== typedFor) {
    setTypedFor(key);
    showTrigger(triggers.get(key) ?? null);
    onMoved();
  }
  const area = useRef<HTMLDivElement>(null);
  /** What's in it, its board's draft: its words, and its files (as they were, if not given). */
  const write = (typed: string, attached?: FileUIPart[]) => setDraft(key, { text: typed, ...(attached && { files: attached }) });
  // New returns focus to it after its menu closes, keeping the draft.
  const focus = () => void window.setTimeout(() => area.current?.querySelector<HTMLElement>(WORDS)?.focus());
  useAsked(target.projectId, (lit) => {
    focus();
    const drawn = area.current?.querySelector<HTMLElement>(".composer-box");
    if (lit && drawn) light(drawn);
  });
  return {
    area, text, files, trigger, setTrigger, write, focus,
    /** Another place picked for it: what's typed, attached and picked goes with it (a trigger, not to no project: it has none to have). */
    move: (to: Target) => {
      moveDraft(key, draftKey(to));
      if (!trigger) return;
      keepTrigger(key, null);
      if (to.projectId !== null) keepTrigger(draftKey(to), trigger);
    },
    type: (typed: string) => write(typed),
  };
}

/**
 * Its trigger, added with its +, is by its model. No group picker under it: a session's group is picked on its
 * row, in the board's group column (the user's call, Dec 22: "remove the group picker thing under the chatbar it shoundt be
 * there only in columns").
 */
export function NewChat({ shell: { state, view, justMeFor }, box: here, actions }: { shell: Shell; box: Box; actions: ShellActions }) {
  const { target } = here;
  const [error, setError] = useState<string | null>(null);
  const project = state.projects.find((p) => p.id === target.projectId);
  const onNoProject = view.kind === "new" && target.projectId === NO_PROJECT;
  const box = useEditor(target, () => setError(null));
  const justMe = useJustMe(justMeFor);
  // Picking a project opens its board. Picking a worktree keeps the board. Both take the draft with them.
  const move = (moved: Target, via: "project" | "worktree") => {
    if (via === "worktree" && project) rememberBoardTarget(project, moved);
    box.move(moved);
    actions.moveBox(moved, via);
  };
  /** Just me applies to one task and resets when the task is sent. */
  // ⌘↩ (`stay`): sent, the board stays, its new row on it (the user's call, Dec 20: "cmd+enter to send without going to the
  // chat").
  const submit = (stay = false) => (typed: string): Promise<void> => {
    const { files, trigger } = box;
    // Its page shows at once, so the box clears at once (what was typed and attached is put back if it fails: startChat).
    box.write("", []);
    setError(null);
    try {
      actions.makeTask(here, { text: typed, files, task: { title: "", visibility: justMe.on ? "private" : "shared", ...(trigger && { trigger }) }, stay });
      if (justMe.on) setIncognito(justMe.on, false);
      box.setTrigger(null);
      return Promise.resolve();
    } catch (err) {
      box.write(typed, files);
      setError(errorMessage(err));
      return Promise.reject(err instanceof Error ? err : new Error(errorMessage(err)));
    }
  };
  // Its files go to its own draft as it's drawn, the team's shown now, even when they come later (a screenshot taken).
  const filesAt: FilesAt = { shown: view, target, key: draftKey(target) };
  return (
    <div className="new-chat">
      <div className="new-chat-box" ref={box.area}>
        <Composer
          draftId={draftKey(target)}
          projectId={target.projectId}
          placeholder={HINT}
          busy={false}
          error={error}
          onClearError={() => setError(null)}
          text={box.text}
          onTextChange={box.type}
          files={box.files}
          onRemoveFile={(file) => actions.changeFiles((all) => all.filter((f) => f !== file), filesAt)}
          onAttach={(added) => actions.changeFiles((all) => [...all, ...added], filesAt)}
          onError={setError}
          // One a box: it's changed, or taken off, by its pill.
          adds={target.projectId !== null ? boxScheduleEntries(box.trigger, box.setTrigger) : undefined}
          beside={justMe.pill}
          trailing={
            <div className="composer-settings">
              {making === "recurring" && <SchedulePill schedule={schedule} onChange={setSchedule} />}
              <HarnessPicker />
              {box.trigger && <BoxTrigger trigger={box.trigger} onChange={box.setTrigger} />}
              <ModelPicker onChange={setDefaultModel} onOpenSettings={actions.openApiKeys} />
              <PermissionPicker />
            </div>
          }
          onSubmit={submit()}
          onSubmitAlt={submit(true)}
        >
          <WorktreePicker target={target} project={project} onPick={(to) => move(to, "worktree")} />
          {(view.kind === "all" || onNoProject) && <ProjectPicker projects={state.projects.filter((p) => !p.remote)} target={target} onPick={(id) => move(boardTarget(state.projects, id), "project")} onAsk={(what) => actions.askNewProject(what, here)} />}
        </Composer>
      </div>
    </div>
  );
}

/** A detached checkout's folder name can itself be the name of a different, selectable branch. */
function checkoutLabel(project: Project | undefined) {
  if (!project?.branch) return "No folder";
  return project.git && project.checkoutBranch === null ? "Detached HEAD" : project.branch;
}

function WorktreePicker({ target, project, onPick }: { target: Target; project: Project | undefined; onPick: (target: Target) => void }) {
  const worktrees = project?.worktrees ?? [];
  const repo = project?.git && project.branch ? project : undefined;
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
        // Each worktree, those the app made off it (its tabs' branches) under it.
        ...worktrees.flatMap((w) =>
          w.from
            ? []
            : [{ value: w.path, label: w.label, icon: <GitBranch size={14} /> }, ...worktrees.filter((b) => b.from === w.path).map((b) => ({ value: b.path, label: b.label, icon: <CornerDownRight size={14} /> }))],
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
