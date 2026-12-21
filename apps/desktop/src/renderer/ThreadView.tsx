import { useChat } from "@ai-sdk/react";
import { getToolName, isToolUIPart, type FileUIPart, type UIMessage } from "ai";
import { Archive } from "lucide-react";
import { memo, startTransition, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { compactionShown } from "../shared/compacting";
import { callText, userCall } from "../shared/spec";
import { logOf, savedLog, senderLabel, specOf, toldText } from "../shared/specState";
import type { SettingsChange } from "../shared/chatSettings";
import { isSpecTask } from "../shared/newChat";
import type { Thread, TurnEdits, UserRequest, WorkItem } from "../shared/types";
import { api } from "./api";
import { AgentReport, Compacted, TerminalRan } from "./AppLines";
import { Asks, AsksDock, requestAsk, specAsks, waitingAsk, type Ask } from "./Asks";
import { chatFor, isReplying, retryReply } from "./chat";
import { useDraft } from "./chatDraft";
import { useChatScroll } from "./chatScroll";
import { useChatEditing } from "./chatEditing";
import { FileCards } from "./FileCards";
import { ChatPickers } from "./ChatPickers";
import { Composer } from "./Composer";
import { GitHubWanted, TRY_AGAIN } from "./GitHubWanted";
import { FileLinks } from "./fileLinks";
import { ChatOf, Markdown } from "./Markdown";
import { useStableCallbacks } from "./queries";
import { RanOut, useResume } from "./Resume";
import { RightClickMenus } from "./RightClickMenu";
import { Running, useWorkLinks } from "./Running";
import { SpecView } from "./SpecView";
import { useSteers, withSent } from "./Steers";
import { inputOf, isRecord, isTodo, PendingRequests, running, showsToolCall, TodoList, ToolGroup, WorkLinks, type OnAnswer, type Part, type Reply } from "./ToolCall";
import { TurnEditsBlock, TurnEditsOf, useTurnEditsActions } from "./TurnEdits";
import { useErrorPopup } from "./ui/ErrorPopups";
import { VoidBraille } from "./ui/VoidBraille";
import { EditingContext, UserBubble } from "./UserBubble";
import { Remote, Widget } from "./Widget";

type Send = (text: string, files: FileUIPart[], messageId?: string) => Promise<void>;

interface ThreadViewProps {
  thread: Thread;
  /** Whether a Spec task is showing its hidden transcript. Undefined until first opened. */
  transcript?: boolean | undefined;
  requests: UserRequest[];
  pendingMessages?: ReactNode;
  /** Saves the user's message and its files; the reply is asked for after. */
  onSend: Send;
  /** A spec's message, or a chat's while its reply goes: a steer, which the agent takes in as its next tool call ends. */
  onSendSpec: Send;
  onAnswer: OnAnswer;
  /** A reply's command run in the terminal: what it printed goes to `chat` as it ends. */
  onRun: ((command: string, chat?: string) => void) | undefined;
  onOpenFile: (file: string, line: number | null) => void;
  /** Changes beside it, on a turn's diff (`to`: its edits' second checkpoint), gone to `file` (A turn's edits). */
  onOpenEdits?: ((to: string, file: string) => void) | undefined;
  /** Its own settings changed by its pickers (ChatPickers). */
  onSettingsChange: (change: SettingsChange) => void;
  onOpenSettings: () => void;
  /** What it has running beside its replies (docs/design.md, Running): its background agents and commands. */
  work: WorkItem[];
  /** A background agent's or command's page in the side column's Background tab (A run). */
  onOpenWork: (id: string) => void;
  /** The side column's Background tab, on its list. */
  onOpenRunning: () => void;
  /** A reply's going in it, as the app has it (AppState.replying): asked for, or begun and not saved and over yet. */
  going: boolean;
  /** The agents it set working that are at work, named as they show (taskTabs.ts agentsAtWork): what it handed them is theirs. */
  working: ReadonlyMap<string, string>;
  /** Its input box takes the focus as it's drawn: not a side chat's, which takes it once it's picked (SideChats.tsx). */
  autoFocus?: boolean;
  /** Archived (restoreOf): only to read, a bar in its input box's place, Archived and this (Restore, Reopen). */
  restore?: { label: string; run: () => void } | null;
}

/** Resume, a turn's next step: over the bottom of its messages, above all that's over its input box. */
function Suggestion({ resume }: { resume: ReactNode }) {
  return resume ? (
    <div className="thread-suggestion">
      <div className="composer-suggestion">{resume}</div>
    </div>
  ) : null;
}

export function ThreadView({ thread: saved, transcript, requests, pendingMessages, onSend, onSendSpec, onAnswer, onRun, onOpenFile, onOpenEdits, onSettingsChange, onOpenSettings, work, onOpenWork, onOpenRunning, going, working, autoFocus = true, restore }: ThreadViewProps) {
  const specTask = isSpecTask(saved);
  const spec = specTask && !transcript;
  const showChat = !specTask || transcript !== undefined;
  const { messages: received, status, error: replyError, sendMessage, setMessages, stop } = useChat({ chat: chatFor(saved), throttle: 50 });
  const draft = useDraft(saved, received);
  const { thread, messages } = draft.shown;
  const chatScroll = useChatScroll(true, spec);
  const specScroll = useChatScroll(true, !spec);
  const active = isReplying(status, going);
  const replying = active || draft.sendingSpec;
  const { reply } = useStableCallbacks({ reply: (said: string) => onSendSpec(said, []) });
  const plan = useMemo(() => latestPlan(messages), [messages]);
  const steers = useSteers(thread, messages, draft, draft.savingSteer);
  useErrorPopup(replyError, "Couldn’t finish the reply", () => retryReply(saved));
  const submit = async (typed: string) => {
    if (!specTask && typed.trim() === "/compact" && draft.files.length === 0) {
      await draft.sending(async () => {
        const made = await api.compactChat(thread.id);
        setMessages([...messages, { id: made.id, role: made.role, parts: made.parts ?? [] }]);
        draft.setText("");
      });
      return void chatScroll.scrollToBottom();
    }
    const kind = active ? "steer" : "chat";
    await draft.submit(typed, specTask ? "spec" : kind, async (id, sent) => {
      void (spec ? specScroll : chatScroll).scrollToBottom("instant");
      if (specTask || active) return onSendSpec(sent, draft.files, id);
      await onSend(sent, draft.files, id);
      void sendMessage({ id, role: "user", parts: [...draft.files, { type: "text", text: sent }] });
    });
  };
  const { questions, actions, waiting } = useChatAsks({ thread, messages, replying, requests, onAnswer, reply });
  const keepGoing = () => void draft.sending(() => onSendSpec(callText({ name: "keep going" }), [])).catch(() => {});
  const resume = useResume(thread, { spec: specTask, replying, busy: draft.busy, keepGoing });
  // Run from this chat's replies: what it printed comes back to it.
  const run = useMemo(() => onRun && ((command: string) => onRun(command, thread.id)), [onRun, thread.id]);
  const links = useWorkLinks(work, onOpenWork);
  const editing = useChatEditing(saved, !!restore);
  return (
    <WorkLinks.Provider value={links}>
      <EditingContext.Provider value={editing}>
        <div className="thread" data-chat={thread.id}>
          {showChat && (
            <ChatPane scroll={chatScroll} chat={thread.id} worktree={thread.worktreePath} onOpenFile={onOpenFile} hidden={spec}>
              <ChatLog thread={thread} messages={messages} onRun={run} onOpenEdits={onOpenEdits} requests={requests} plan={plan} going={replying} onGitHub={() => void submit(TRY_AGAIN).catch(() => {})} />
              {replying && isThinking(messages, active, spec || waiting) && <div className="reply-pending" role="status" aria-label="Thinking"><VoidBraille small /></div>}
              {steers}
              {questions.length > 0 && <Asks asks={questions} />}
              {!spec && pendingMessages}
              <ChatPlan part={plan} waiting={waiting} />
            </ChatPane>
          )}
          {specTask && (
            <ChatPane scroll={specScroll} chat={thread.id} worktree={thread.worktreePath} onOpenFile={onOpenFile} hidden={!spec}>
              <SpecView thread={thread} messages={messages} replying={replying} requests={requests} waiting={waiting} onAnswer={onAnswer} onSend={reply} working={working} />
              {spec && pendingMessages}
            </ChatPane>
          )}
          <Suggestion resume={resume} />
          <Running work={work} onOpen={onOpenRunning} />
          <AsksDock asks={actions} hidden={spec} />
          <div className="thread-composer">
            <InputOrArchived restore={restore}>
              <Composer
                draftId={thread.id}
                {...draft.composer}
                placeholder={spec ? "Add to spec" : "Reply"}
                // Its stream here stopped stops it there too (chat.ts); with none here (closing, or going there alone), there.
                onStop={active ? () => void (status === "ready" || status === "error" ? api.stopReply(thread.id) : stop()) : undefined}
                autoFocus={autoFocus}
                onSubmit={submit}
                trailing={<ChatPickers thread={thread} onChange={onSettingsChange} onOpenSettings={onOpenSettings} />}
              />
            </InputOrArchived>
          </div>
        </div>
      </EditingContext.Provider>
    </WorkLinks.Provider>
  );
}


/** Its input box; archived (restoreOf), a bar in its place: its icon, Archived, and Restore (or Reopen). */
function InputOrArchived({ restore, children }: { restore: ThreadViewProps["restore"]; children: ReactNode }) {
  if (!restore) return children;
  return (
    <div className="archived-bar">
      <Archive size={14} className="archived-bar-icon" />
      <span className="label">Archived</span>
      <button type="button" className="button" onClick={restore.run}>
        {restore.label}
      </button>
    </div>
  );
}

interface ChatAsksOptions {
  thread: Thread;
  messages: UIMessage[];
  replying: boolean;
  requests: UserRequest[];
  onAnswer: OnAnswer;
  /** A spec's message about an item ("[text n] …"). */
  reply: Reply;
}

/** Chat questions scroll with the conversation. Approvals, secrets and proposals stay at the input box. */
function useChatAsks({ thread, messages, replying, requests, onAnswer, reply }: ChatAsksOptions) {
  const last = messages.at(-1);
  const live = last?.role === "assistant" ? last : null;
  const log = useMemo(() => logOf(thread, live), [thread, live]);
  const spec = isSpecTask(thread);
  const items = useMemo(() => spec ? specOf(log, replying) : [], [spec, log, replying]);
  const calls = useMemo(() => new Map(log.flatMap((m) => m.parts.filter(isToolUIPart)).map((part) => [part.toolCallId, part])), [log]);
  return useMemo(() => {
    const questions = items.flatMap((item) => specAsks(item, (text) => reply(callText(item.id !== null ? { name: "text", id: item.id, text } : { name: "reply", text })), item.text));
    const actions: Ask[] = [];
    for (const request of requests) {
      const ask = requestAsk(request, calls.get(request.id), onAnswer);
      if (ask.kind === "questions") questions.push(ask);
      else actions.push(ask);
    }
    questions.push(...waitingAsk(log, replying, items));
    return { questions, actions, waiting: questions.length > 0 || actions.length > 0 };
  }, [items, requests, calls, onAnswer, reply, log, replying]);
}

/** Replying, it's thinking: not while text streams in, or a tool or its compaction (Compacting) shows its own. */
function isThinking(messages: UIMessage[], active: boolean, hidden: boolean): boolean {
  if (hidden) return false;
  const reply = messages.at(-1);
  const last = active && reply?.role === "assistant" ? reply.parts.at(-1) : undefined;
  if (last?.type === "data-compaction" && compactionShown(last.data) === "compacting") return false;
  return !(last?.type === "text" && last.text) && !(last && isToolUIPart(last) && running(last) && showsToolCall(last));
}

interface ChatLogProps extends Pick<ThreadViewProps, "thread" | "onRun" | "onOpenEdits" | "requests"> {
  messages: UIMessage[];
  plan: Part | null;
  /** A reply's going: its last message, which alone may show Compacting. */
  going: boolean;
  /** GitHub connected from the chat (its last reply's push failed without it): the agent's told to try again. */
  onGitHub: () => void;
}

function ChatLog({ thread, messages, onRun, onOpenEdits, requests, plan, going, onGitHub }: ChatLogProps) {
  const shown = useMemo(() => withSent(messages, thread.messages), [messages, thread.messages]);
  // Steering chunks contain the model's copy. Display the original words and authenticated name held by this chat.
  const incoming = useMemo(() => new Map(savedLog(thread.messages.filter((m) => m.inboxId)).map((m) => [m.id, m])), [thread.messages]);
  const edits = useMemo(() => new Map(thread.messages.flatMap((m) => (m.edits ? [[m.id, m.edits] as const] : []))), [thread.messages]);
  const edited = useTurnEditsActions(thread.id, thread.worktreePath, going, onOpenEdits);
  return (
    <PendingRequests.Provider value={requests}>
      <TurnEditsOf.Provider value={edited}>
        <MessageList spec={isSpecTask(thread)} messages={shown} incoming={incoming} edits={edits} onRun={onRun} planId={plan?.toolCallId ?? null} going={going} />
      </TurnEditsOf.Provider>
      {!going && thread.messages.at(-1)?.ranOut && <RanOut />}
      <GitHubWanted messages={messages} onConnected={onGitHub} />
    </PendingRequests.Provider>
  );
}

/** A chat's messages (`children`), scrolled by `scroll`; the files they mention, in `worktree`, linked to open; the chat (`chat`) they're in. */
export function ChatPane({ scroll, chat = null, worktree, onOpenFile, hidden, children }: { scroll: ReturnType<typeof useChatScroll>; chat?: string | null; worktree: string | null; onOpenFile: ThreadViewProps["onOpenFile"]; hidden?: boolean; children: ReactNode }) {
  return (
    <div className="messages" ref={scroll.scrollRef} hidden={hidden}>
      <RightClickMenus>
        <div className="messages-inner" ref={scroll.contentRef}>
          <ChatOf.Provider value={chat}>
            <FileLinks worktree={worktree} onOpen={onOpenFile}>{children}</FileLinks>
          </ChatOf.Provider>
        </div>
      </RightClickMenus>
    </div>
  );
}

const withTodos = new WeakMap<UIMessage, boolean>();
/** Read once a message: a chat's messages stay the same objects as it grows. */
function hasTodo(m: UIMessage): boolean {
  const has = withTodos.get(m) ?? (m.role === "assistant" && m.parts.some((part) => isToolUIPart(part) && isTodo(part)));
  withTodos.set(m, has);
  return has;
}

/** Show the latest exchange's checklist at the end of the conversation. */
export function latestPlan(messages: UIMessage[]): Part | null {
  for (const m of [...messages].reverse()) {
    if (m.role === "user") return null;
    for (const part of [...m.parts].reverse()) {
      if (part.type === "steering-message") return null;
      if (isToolUIPart(part) && isTodo(part)) return part;
    }
  }
  return null;
}

export function ChatPlan({ part, waiting = false }: { part: Part | null; waiting?: boolean }) {
  return part && <div className="chat-plan"><TodoList part={part} open waiting={waiting} /></div>;
}

interface ItemProps {
  spec?: boolean;
  message: UIMessage;
  onRun?: ((command: string) => void) | undefined;
  /** The checklist at the end of the chat (its call's ID), omitted from the reply that wrote it. */
  planId: string | null;
  /** Its runs of tool calls opened at first, a line each (a run's tab: docs/design.md, A run). */
  openCalls?: boolean | undefined;
  /** Its reply still going: only then does a compaction being written show (Compacting); stopped, it's nothing. */
  going?: boolean | undefined;
  /** A reply drawn a moment later (useDrawnFrom): till then, its box alone. */
  later?: boolean | undefined;
  /** What its turn changed, if it's the reply they're kept on (Message.edits): after all it shows (A turn's edits). */
  edits?: TurnEdits | undefined;
}

/**
 * How many of a chat's last messages are drawn whole as it's first put on the page: more than its view and all that's laid out
 * round it take, however short they are (styles.css, .messages-inner's content-visibility).
 */
const FIRST_DRAWN = 60;

/**
 * Where a chat's replies drawn whole so far start: as it's first put on the page (once it has any), at its last FIRST_DRAWN
 * messages, so a long chat shows at once; those before, far up out of sight, their boxes alone, drawn just after in the
 * background (a transition: between frames, giving way to what the user does). Each stays drawn from then on.
 */
function useDrawnFrom(count: number): number {
  const [from, setFrom] = useState<number | null>(null);
  if (from === null && count > 0) setFrom(Math.max(0, count - FIRST_DRAWN));
  useEffect(() => {
    if (from) startTransition(() => setFrom(0));
  }, [from]);
  return from ?? 0;
}

/** `edits`: what each turn changed (Message.edits), by the ID of the reply they're kept on, shown after it once it's ended. */
export function MessageList({ messages, incoming, edits, planId = null, going = false, ...props }: Omit<Partial<ItemProps>, "message" | "edits"> & { messages: UIMessage[]; incoming?: ReadonlyMap<string, UIMessage>; edits?: ReadonlyMap<string, TurnEdits> }) {
  const shown = messages.flatMap((m) => steered(m, incoming));
  const from = useDrawnFrom(shown.length);
  // Only messages with a checklist need the current plan ID. Only the last needs to know if the reply is still going.
  return shown.map((m, i) => <MessageItem key={m.id} message={m} planId={hasTodo(m) ? planId : null} going={going && i === shown.length - 1} later={i < from} edits={edits?.get(m.id)} {...props} />);
}

/** A reply as the turns it was: messages the user added while it ran (spec mode's) where it took them in, between its steps. */
function steered(m: UIMessage, incoming?: ReadonlyMap<string, UIMessage>): UIMessage[] {
  if (m.role !== "assistant" || !m.parts.some((part) => part.type === "steering-message")) return [m];
  const out: UIMessage[] = [];
  for (const part of m.parts) {
    const last = out.at(-1);
    if (part.type === "steering-message") out.push(incoming?.get(part.id) ?? { id: part.id, role: "user", parts: part.parts });
    else if (last?.role === "assistant") last.parts.push(part);
    // Each piece by the ID it's saved by (ai.ts saveReply): the first the reply's own, so it's drawn as it was before.
    else out.push({ ...m, id: out.length === 0 ? m.id : `${m.id}-${out.length}`, parts: [part] });
  }
  return out;
}

/** As typed: its number (what the agent goes by) not shown, a task's name atop its first; files alone, with no words, no bubble. */
function UserMessage({ message: m, spec }: { message: UIMessage; spec: boolean }) {
  const sender = senderLabel(m, useContext(Remote));
  const files = m.parts.filter((part) => part.type === "file");
  const said = m.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
  const call = isRecord(m.metadata) && m.metadata.inboxId ? null : userCall(said);
  if (call?.name === "report") return <AgentReport text={call.text} />;
  if (call?.name === "terminal") return <TerminalRan text={call.text} />;
  const text = spec ? said.replace(/^\[(?:text )?\d+\] ?/, "") : said;
  // The name typed for a task with its first message (savedLog's metadata).
  const title = isRecord(m.metadata) && typeof m.metadata.title === "string" ? m.metadata.title : null;
  return (
    <>
      {title || text || sender ? <UserBubble id={m.id} sender={sender} title={title} text={text} files={files} /> : <FileCards className="message-files" files={files} />}
    </>
  );
}

/** A tool call that's a line of its group (see partShown). */
const IN_GROUP = Symbol("in group");

/**
 * What a reply's part shows as on its own: text, what the agent told the user, a visual, a checklist (where the chat was
 * compacted, MessageItem's); IN_GROUP for another tool call, shown in its group of the calls in a row; nothing for steps and reasoning.
 */
function partShown(part: UIMessage["parts"][number], i: number, planId: string | null, onRun: ItemProps["onRun"]): ReactNode | typeof IN_GROUP {
  if (!isToolUIPart(part)) {
    return part.type === "text" && part.text && <Markdown key={`text-${i}`} text={part.text} onRun={onRun} />;
  }
  const told = toldText(part);
  if (told) return <Markdown key={`told-${i}`} text={told} onRun={onRun} />;
  if (!showsToolCall(part) || part.toolCallId === planId) return null;
  const { html } = inputOf(part);
  // A visual the agent drew, once it's all there (while it's written, its call's line).
  if (getToolName(part) === "show_widget" && typeof html === "string" && part.state !== "input-streaming" && part.state !== "output-error") return <Widget key={part.toolCallId} html={html} />;
  return isTodo(part) ? <TodoList key={part.toolCallId} part={part} /> : IN_GROUP;
}

const MessageItem = memo(function MessageItem({ message: m, spec = false, onRun, planId, openCalls, going = false, later = false, edits }: ItemProps) {
  if (m.role === "user") return <UserMessage message={m} spec={spec} />;
  const shown: ReactNode[] = [];
  let calls: Part[] = [];
  const show = (node?: ReactNode) => {
    const first = calls.at(0);
    if (first) shown.push(<ToolGroup key={first.toolCallId} calls={calls} opened={openCalls} />);
    calls = [];
    if (node) shown.push(node);
  };
  for (const [i, part] of m.parts.entries()) {
    const node = part.type === "data-compaction" ? <Compacted key={`compaction-${i}`} data={part.data} going={going} /> : partShown(part, i, planId, onRun);
    if (node === IN_GROUP && isToolUIPart(part)) calls.push(part);
    else if (node !== IN_GROUP && node) show(node);
  }
  show(edits && <TurnEditsBlock key="edits" id={m.id} edits={edits} />);
  // Nothing to show yet (a reply just begun): no box, whose gap would move what's under it. One drawn later, its box alone,
  // as tall as it'll be out of sight (styles.css), so nothing moves as it's drawn.
  return shown.length > 0 ? <div className="reply">{later ? null : shown}</div> : null;
});
