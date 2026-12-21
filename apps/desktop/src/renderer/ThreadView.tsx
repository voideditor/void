import { useChat } from "@ai-sdk/react";
import { getToolName, isToolUIPart, type FileUIPart, type UIMessage } from "ai";
import { Archive } from "lucide-react";
import { Fragment, memo, startTransition, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { callText, userCall, weave } from "../shared/spec";
import { discardedText } from "../shared/compacting";
import { answeredAs, chatAsk, logOf, questionResult, savedLog, specOf, textPrompt, toldText, unasked, waitingFor, withAnswers, type Fields } from "../shared/specState";
import type { SettingsChange } from "../shared/chatSettings";
import { isSpecTask } from "../shared/newChat";
import type { TurnEdits } from "../shared/turnEdits";
import type { Thread, UserRequest, WorkItem } from "../shared/types";
import { api } from "./api";
import { agentMessage, Compacted, SentToAgent, TerminalRan } from "./AppLines";
import { Asks, requestAsk, specAsks, waitingAsk, type Ask } from "./Asks";
import { groupReports } from "./backgroundReports";
import { chatFor, drawChat, isReplying, retryReply } from "./chat";
import { useDraft } from "./chatDraft";
import { useChatScroll } from "./chatScroll";
import { openChatProject, useChatEditing } from "./chatEditing";
import { FileCards } from "./FileCards";
import { IncomingMessage, messageAuthor, OutgoingMessage } from "./ChatMessage";
import { ChatPickers } from "./ChatPickers";
import { Composer } from "./Composer";
import { GitHubWanted, TRY_AGAIN } from "./GitHubWanted";
import { FileLinks } from "./fileLinks";
import { ChatOf, Markdown } from "./Markdown";
import { useStableCallbacks } from "./queries";
import { Interruption, Paused, useResume } from "./Resume";
import { RightClickMenus } from "./RightClickMenu";
import { Running, useWorkLinks } from "./Running";
import { SpecView } from "./SpecView";
import { useSteers, withActivity, withSent } from "./Steers";
import { inputOf, isRecord, isTodo, PendingRequests, planDone, showsToolCall, TodoList, ToolGroup, WorkLinks, type OnAnswer, type Part, type Reply } from "./ToolCall";
import { TurnEditsBlock, TurnEditsOf, useTurnEditsActions } from "./TurnEdits";
import { useErrorPopup } from "./ui/ErrorPopups";
import { VoidBraille } from "./ui/VoidBraille";
import { EditingContext, UserBubble } from "./UserBubble";
import { Remote, Widget } from "./Widget";

type Send = (text: string, files: FileUIPart[], messageId?: string) => Promise<void>;

function useInlineReply(thread: Thread, send: Send) {
  return useStableCallbacks({
    reply: (said: string) => {
      openChatProject(thread);
      return send(said, []);
    },
  });
}

interface ThreadViewProps {
  thread: Thread;
  /** Whether a Spec task is showing its hidden transcript. Undefined until first opened. */
  transcript?: boolean | undefined;
  requests: UserRequest[];
  pendingMessages?: ReactNode;
  /** Saves the user's message and its files; the reply is asked for after. */
  onSend: Send;
  /** A Spec item or a message interrupting the active reply. */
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
  /** On the Main chat only, the number of its task's agents replying in their own tabs. */
  runningAgents?: number;
  /** On the Main chat only, the number of its task's bots reviewing (its Background tab's Bots going). */
  runningBots?: number;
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

export function ThreadView({ thread: saved, transcript, requests, pendingMessages, onSend, onSendSpec, onAnswer, onRun, onOpenFile, onOpenEdits, onSettingsChange, onOpenSettings, runningAgents, runningBots, work, onOpenWork, onOpenRunning, going, working, autoFocus = true, restore }: ThreadViewProps) {
  const specTask = isSpecTask(saved);
  const spec = specTask && !transcript;
  const { messages: received, status, error: replyError, sendMessage, setMessages, stop } = useChat({ chat: chatFor(saved), throttle: 50 });
  // Its Chat kept while it's drawn (chat.ts), let go once it isn't and no reply's going in it.
  useLayoutEffect(() => drawChat(saved.id), [saved.id]);
  const draft = useDraft(saved, received);
  const { thread, messages } = draft.shown;
  const chatScroll = useChatScroll(true, spec);
  const specScroll = useChatScroll(true, !spec);
  const scroll = () => void (spec ? specScroll : chatScroll).scrollToBottom("instant");
  const active = isReplying(status, going);
  const replying = active || draft.sendingMessage;
  const { reply } = useInlineReply(thread, onSendSpec);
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
    const kind = replying || draft.composer.saving ? "steer" : "chat";
    openChatProject(thread);
    scroll();
    await draft.submit(typed, specTask ? "spec" : kind, async (id, sent) => {
      if (specTask || kind === "steer") return onSendSpec(sent, draft.files, id);
      await onSend(sent, draft.files, id);
      void sendMessage({ id, role: "user", parts: [...draft.files, { type: "text", text: sent }] });
    });
  };
  const asks = useChatAsks({ thread, messages, replying, requests, onAnswer, reply });
  const resume = useResume(thread, { spec: specTask, replying, draft, reply, scroll });
  const activity = <><Running agents={runningAgents} bots={runningBots} work={work} onOpen={onOpenRunning} /><Interruption thread={thread} replying={replying} /></>;
  // Run from this chat's replies: what it printed comes back to it.
  const run = useMemo(() => onRun && ((command: string) => onRun(command, thread.id)), [onRun, thread.id]);
  const links = useWorkLinks(work, onOpenWork);
  const editing = useChatEditing(saved, !!restore);
  return (
    <WorkLinks.Provider value={links}>
      <EditingContext.Provider value={editing}>
        <div className="thread" data-chat={thread.id}>
          {(!specTask || transcript !== undefined) && (
            <ChatPane scroll={chatScroll} chat={thread.id} worktree={thread.worktreePath} onOpenFile={onOpenFile} hidden={spec}>
              <ChatLog thread={thread} messages={messages} onRun={run} onOpenEdits={onOpenEdits} requests={requests} plan={plan} going={replying} given={asks.given} onGitHub={() => void submit(TRY_AGAIN).catch(() => {})}>
                <ChatStatus asks={asks} plan={plan} pending={!spec && pendingMessages} />
              </ChatLog>
              {steers}
              {!spec && <>{replying && !asks.waiting && <ReplyPending />}{activity}</>}
            </ChatPane>
          )}
          {specTask && (
            <ChatPane scroll={specScroll} chat={thread.id} worktree={thread.worktreePath} onOpenFile={onOpenFile} hidden={!spec}>
              <SpecView thread={thread} messages={messages} replying={replying} requests={requests} plan={plan} waiting={asks.waiting} onAnswer={onAnswer} onSend={reply} working={working} />
              {spec && <>{pendingMessages}{activity}</>}
            </ChatPane>
          )}
          <div className="thread-composer">
            <InputOrArchived restore={restore}>
              <Composer
                draftId={thread.id}
                {...draft.composer}
                placeholder={boxWord(spec, replying)}
                // Its stream here stopped stops it there too (chat.ts); with none here (closing, or going there alone), there.
                onStop={active ? () => void (status === "ready" || status === "error" ? api.stopReply(thread.id) : stop()) : undefined}
                onResume={resume}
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

/** What its input box says it sends: an item, in a spec; else, while a reply goes, a steer (Steering a reply); else a reply. */
function boxWord(spec: boolean, replying: boolean): string {
  if (spec) return "Add to spec";
  return replying ? "Steer" : "Reply";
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

/**
 * Questions and actions scroll with the conversation. Keep their answers independent when both are waiting. Each question
 * answered here (`given`, by its call): what its call will return (answeredAs), the chat shown with it (withAnswers) from the
 * frame its step goes.
 */
function useChatAsks({ thread, messages, replying, requests, onAnswer, reply }: ChatAsksOptions) {
  const last = messages.at(-1);
  const live = last?.role === "assistant" ? last : null;
  const log = useMemo(() => logOf(thread, live), [thread, live]);
  const spec = isSpecTask(thread);
  const items = useMemo(() => spec ? specOf(log, replying) : [], [spec, log, replying]);
  const calls = useMemo(() => new Map(log.flatMap((m) => m.parts.filter(isToolUIPart)).map((part) => [part.toolCallId, part])), [log]);
  const [given, setGiven] = useState<ReadonlyMap<string, Fields>>(() => new Map());
  const answer = useCallback<OnAnswer>((id, value) => {
    const request = requests.find((r) => r.id === id);
    const output = request && answeredAs(request, value);
    if (output) setGiven((was) => new Map(was).set(id, output));
    onAnswer(id, value);
  }, [requests, onAnswer]);
  const asks = useMemo(() => {
    const questions = items.flatMap((item) => specAsks(item, (text) => reply(callText(item.id !== null ? { name: "text", id: item.id, text } : { name: "reply", text })), item.text));
    const actions: Ask[] = [];
    for (const request of requests) {
      const ask = requestAsk(request, calls.get(request.id), answer);
      // Choice and text questions together (docs/design.md, Asks); approvals, secrets and messages to send after them.
      if (ask.kind === "questions" || ask.kind === "text") questions.push(ask);
      else actions.push(ask);
    }
    questions.push(...waitingAsk(log, replying, items));
    return { questions, actions, waiting: questions.length > 0 || actions.length > 0 };
  }, [items, requests, calls, answer, reply, log, replying]);
  return { ...asks, given };
}

export function ReplyPending() {
  return <div className="reply-pending" role="status" aria-label="Thinking"><VoidBraille small /></div>;
}

function ChatStatus({ asks, plan, pending }: { asks: ReturnType<typeof useChatAsks>; plan: Part | null; pending: ReactNode }) {
  return (
    <>
      {asks.questions.length > 0 && <Asks asks={asks.questions} />}
      {asks.actions.length > 0 && <Asks asks={asks.actions} />}
      {pending}
      <ChatPlan part={plan} waiting={asks.waiting} />
    </>
  );
}

interface ChatLogProps extends Pick<ThreadViewProps, "thread" | "onRun" | "onOpenEdits" | "requests"> {
  messages: UIMessage[];
  plan: Part | null;
  /** A reply's going: its last message, which alone may show Compacting. */
  going: boolean;
  /** The questions answered here, by their calls, as they'll return (useChatAsks): answered from the frame they go. */
  given: ReadonlyMap<string, Fields>;
  /** GitHub connected from the chat (its last reply's push failed without it): the agent's told to try again. */
  onGitHub: () => void;
  children: ReactNode;
}

function ChatLog({ thread, messages, onRun, onOpenEdits, requests, plan, going, given, onGitHub, children }: ChatLogProps) {
  const shown = useMemo(() => withAnswers(withSent(messages, thread.messages, going), given), [messages, thread.messages, going, given]);
  // A steering chunk carries the model’s copy, and can arrive while the local state still shows the queued steer.
  // Keep the original words and attribution on screen throughout.
  const incoming = useMemo(() => {
    const queued = thread.steers?.filter((s) => s.viaChat || s.fromAgent).map((s) => ({ ...s, role: "user" as const })) ?? [];
    const saved = thread.messages.filter((m) => m.inboxId || m.viaChat || m.steered);
    return new Map(savedLog([...queued, ...saved]).map((m) => [m.id, m]));
  }, [thread.messages, thread.steers]);
  const edits = useMemo(() => new Map(thread.messages.flatMap((m) => (m.edits ? [[m.id, m.edits] as const] : []))), [thread.messages]);
  const edited = useTurnEditsActions(thread.id, thread.worktreePath, going, onOpenEdits);
  return (
    <PendingRequests.Provider value={requests}>
      <TurnEditsOf.Provider value={edited}>
        <MessageList spec={isSpecTask(thread)} messages={shown} incoming={incoming} edits={edits} onRun={onRun} planId={plan?.toolCallId ?? null} going={going} saved={thread.messages}>
          {!going && thread.stopped?.by !== "quit" && thread.messages.at(-1)?.ranOut && <Paused label="Ran out of steps" />}
          <GitHubWanted messages={messages} onConnected={onGitHub} />
          {children}
        </MessageList>
      </TurnEditsOf.Provider>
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

const plans = new WeakMap<UIMessage, Part | null>();
/** Read once a message: a chat's messages stay the same objects as it grows. */
function planOf(m: UIMessage): Part | null {
  if (m.role !== "assistant") return null;
  const cached = plans.get(m);
  if (cached !== undefined) return cached;
  let plan: Part | null = null;
  for (const part of m.parts) if (isToolUIPart(part) && isTodo(part) && showsToolCall(part)) plan = part;
  plans.set(m, plan);
  return plan;
}

/** The latest successful checklist stays across turns. Finishing it clears the plan, never revives an older one. */
export function latestPlan(messages: UIMessage[]): Part | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    const plan = m && planOf(m);
    if (plan) return planDone(plan) ? null : plan;
  }
  return null;
}

export function ChatPlan({ part, waiting = false }: { part: Part | null; waiting?: boolean }) {
  return part && <div className="chat-plan"><TodoList part={part} open waiting={waiting} /></div>;
}

interface ItemProps {
  spec?: boolean;
  message: UIMessage;
  /** A plain chat reply may answer the preceding text prompt. */
  previous?: UIMessage | undefined;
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
  /** The reply they're kept on, which Undo goes by: its own ID, or (a reply joined with reports) its piece's (groupReports). */
  editsOf?: string | undefined;
}

/** Draw more messages than can fit in the viewport on first paint. */
const FIRST_DRAWN = 60;

/** Start with the latest messages, then fill in older replies in the background. */
function useDrawnFrom(count: number): number {
  const [from, setFrom] = useState<number | null>(null);
  if (from === null && count > 0) setFrom(Math.max(0, count - FIRST_DRAWN));
  useEffect(() => {
    if (from) startTransition(() => setFrom(0));
  }, [from]);
  return from ?? 0;
}

/** `edits`: what each turn changed (Message.edits), by the ID of the reply they're kept on, shown after it once it's ended. */
export function MessageList({ messages, incoming, edits, saved, children, planId = null, going = false, ...props }: Omit<Partial<ItemProps>, "message" | "edits"> & { messages: UIMessage[]; incoming?: ReadonlyMap<string, UIMessage>; edits?: ReadonlyMap<string, TurnEdits>; saved?: Thread["messages"]; children?: ReactNode }) {
  const edited = useMemo(() => new Set(edits?.keys()), [edits]);
  const { shown, previous, editsOf } = useMemo(() => groupReports(messages.flatMap((m) => steered(m, incoming)), edited), [messages, incoming, edited]);
  const from = useDrawnFrom(shown.length);
  // Only messages with a checklist need the current plan ID. Only the last needs to know if the reply is still going.
  const rows = shown.map((m, i) => (
    <MessageItem key={m.id} message={m} previous={previous.get(m)}
      planId={planOf(m) ? planId : null} going={going && i === shown.length - 1} later={i < from} edits={edits?.get(editsOf.get(m.id) ?? m.id)} editsOf={editsOf.get(m.id)} {...props} />
  ));
  return saved ? withActivity(rows, { shown, messages, saved }, <Fragment key="activity">{children}</Fragment>) : rows;
}

/** Split the live reply exactly as it will be saved, even when a steering chunk beats its saved message here. */
function steered(m: UIMessage, incoming?: ReadonlyMap<string, UIMessage>): UIMessage[] {
  if (m.role !== "assistant" || !m.parts.some((part) => part.type === "steering-message" || discardedText(part))) return [m];
  const arrived = m.parts.flatMap<UIMessage>((part) => part.type === "steering-message"
    ? [incoming?.get(part.id) ?? { id: part.id, role: "user", parts: part.parts, metadata: { steered: true } }]
    : []);
  return weave(arrived, m.parts).map((piece, i) => "user" in piece
    ? piece.user
    : { ...m, id: i === 0 ? m.id : `${m.id}-${i}`, parts: piece.parts });
}

/**
 * A task's title on its first message, or what the agent was waiting for above the user's reply. A steer was sent while the
 * reply went, before it ended waiting on them: it answers nothing the reply asked, however close behind it it went in.
 */
function messageTitle(message: UIMessage, previous?: UIMessage): string | null {
  if (isRecord(message.metadata)) {
    if (typeof message.metadata.title === "string") return message.metadata.title;
    if (message.metadata.inboxId || message.metadata.steered) return null;
  }
  return previous ? waitingFor([previous])?.what ?? null : null;
}

/** As typed: its number (what the agent goes by) not shown, files alone, with no words, no bubble. */
function UserMessage({ message: m, spec, previous }: Pick<ItemProps, "message" | "spec" | "previous">) {
  const { sender, viaChat } = messageAuthor(m, useContext(Remote));
  const said = m.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
  const text = spec ? said.replace(/^\[(?:text )?\d+\] ?/, "") : said;
  const agent = agentMessage(m.metadata, said);
  if (agent) return agent;
  if (viaChat) return <IncomingMessage viaChat={viaChat} sender={sender} text={text} />;
  const files = m.parts.filter((part) => part.type === "file");
  const call = isRecord(m.metadata) && m.metadata.inboxId ? null : userCall(said);
  if (call?.name === "terminal") return <TerminalRan text={call.text} />;
  const title = messageTitle(m, spec ? undefined : previous);
  return (
    <>
      {title || text || sender ? <UserBubble id={m.id} sender={sender} title={title} text={text} files={files} /> : <FileCards className="message-files" files={files} />}
    </>
  );
}

/** A tool call that's a line of its group (see partShown). */
const IN_GROUP = Symbol("in group");

/** A sent message splits the tools around it from its first frame, even while its input streams. */
function sentMessage(name: string, part: Part) {
  if (name === "message_chat") return <OutgoingMessage key={part.toolCallId} part={part} />;
  const parent = name === "message_parent" || name === "message_manager";
  if (parent || name === "message_agent" || name === "message_branch" || name === "message_background_agent") return <SentToAgent key={part.toolCallId} part={part} parent={parent} />;
  return null;
}

/**
 * A question's answers, each in a bubble under its question (a chat's text question's, under its few words); one skipped, or a
 * chat's text question still waiting (on its card), nothing; else a line among the calls around it.
 */
function answersShown(part: Part): ReactNode | typeof IN_GROUP {
  const answers = questionResult(part);
  if (answers === "skipped" || (!answers && chatAsk(part) && part.state !== "output-error")) return null;
  if (!answers) return IN_GROUP;
  return Object.entries(answers).map(([question, answer], n) =>
    typeof answer === "string" && <UserBubble key={`${part.toolCallId}-${n}`} title={question} text={answer} />,
  );
}

/** Text, messages, answers and visuals stand on their own. Plans and reports join the calls around them. */
function partShown(part: UIMessage["parts"][number], i: number, onRun: ItemProps["onRun"]): ReactNode | typeof IN_GROUP {
  if (!isToolUIPart(part)) {
    return part.type === "text" && part.text && <Markdown key={`text-${i}`} text={part.text} onRun={onRun} />;
  }
  const name = getToolName(part);
  const sent = sentMessage(name, part);
  if (sent) return sent;
  const told = toldText(part);
  if (told) return <Markdown key={`told-${i}`} text={told} onRun={onRun} />;
  // A text prompt above the reply to it (an earlier version's), or never put to the user: no line of its own.
  if (!showsToolCall(part) || textPrompt(part) || unasked(part)) return null;
  const answered = answersShown(part);
  if (answered !== IN_GROUP) return answered;
  if (name === "show_widget") {
    const { html } = inputOf(part);
    if (typeof html === "string" && !["input-streaming", "output-error"].includes(part.state)) return <Widget key={part.toolCallId} html={html} />;
  }
  return IN_GROUP;
}

const MessageItem = memo(function MessageItem({ message: m, previous, spec = false, onRun, planId, openCalls, going = false, later = false, edits, editsOf }: ItemProps) {
  if (m.role === "user") return <UserMessage message={m} spec={spec} previous={previous} />;
  const shown: ReactNode[] = [];
  let calls: Part[] = [];
  const show = (node?: ReactNode) => {
    // Key the group before hiding the active plan so it stays open when a leading plan rejoins it.
    const first = calls.at(0);
    const visible = planId === null ? calls : calls.filter((part) => part.toolCallId !== planId);
    // The reply's last run, while it's going, is live: between its calls, its line still names the last (ToolGroup).
    if (first && visible.length) shown.push(<ToolGroup key={first.toolCallId} calls={visible} opened={openCalls} live={going && !node} />);
    calls = [];
    if (node) shown.push(node);
  };
  for (const [i, part] of m.parts.entries()) {
    const node = part.type === "data-compaction" ? <Compacted key={`compaction-${i}`} data={part.data} going={going} /> : partShown(part, i, onRun);
    if (node === IN_GROUP && isToolUIPart(part)) calls.push(part);
    else if (node !== IN_GROUP && node) show(node);
  }
  show(edits && <TurnEditsBlock key="edits" id={editsOf ?? m.id} edits={edits} />);
  // Nothing to show yet (a reply just begun): no box, whose gap would move what's under it. One drawn later, its box alone,
  // as tall as it'll be out of sight (styles.css), so nothing moves as it's drawn.
  return shown.length > 0 ? <div className="reply" data-message={m.id}>{later ? null : shown}</div> : null;
});
