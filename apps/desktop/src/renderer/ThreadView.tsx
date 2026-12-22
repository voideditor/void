import { useChat } from "@ai-sdk/react";
import { getToolName, isToolUIPart, type FileUIPart, type UIMessage } from "ai";
import { Archive } from "lucide-react";
import { Fragment, memo, startTransition, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { compactionShown, discardedText } from "../shared/compacting";
import { answeredAs, chatAsk, logOf, questionResult, savedLog, textPrompt, unasked, userCall, waitingFor, weave, withAnswers, withStopped, type Fields } from "../shared/messages";
import type { SettingsChange } from "../shared/chatSettings";
import { localInput, unansweredPrompt } from "../shared/newChat";
import type { TurnEdits } from "../shared/turnEdits";
import type { Thread, UserRequest, WorkItem } from "../shared/types";
import { api } from "./api";
import { agentMessage, Compacted, SentToAgent, TerminalRan } from "./AppLines";
import { Asks, requestAsk, waitingAsk, type Ask } from "./Asks";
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
import { useSteers, waiting, withActivity, withSent } from "./Steers";
import { activityWords, EndsWithActivity, runOf, type Activity } from "./ActivityLine";
import { ChatPlan, latestPlan, placePlan, planOf, planState, type ShownPlan } from "./ChatPlan";
import { inputOf, isRecord, PendingRequests, running, showsToolCall, ToolGroup, WorkLinks, type GroupItem, type OnAnswer, type Part } from "./ToolCall";
import { TurnEditsBlock, TurnEditsOf, useTurnEditsActions } from "./TurnEdits";
import { useErrorPopup } from "./ui/ErrorPopups";
import { EditingContext, UserBubble } from "./UserBubble";
import { Remote, Widget } from "./Widget";

type Send = (text: string, files: FileUIPart[], messageId?: string, appendTo?: string) => Promise<void>;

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
  requests: UserRequest[];
  pendingMessages?: ReactNode;
  /** Saves the user's message and its files; the reply is asked for after. */
  onSend: Send;
  /** A message sent during an active reply. */
  onSteer: Send;
  onAnswer: OnAnswer;
  /** A reply's command run in the terminal: what it printed goes to `chat` as it ends. */
  onRun: ((command: string, chat?: string) => void) | undefined;
  onOpenFile: (file: string, line: number | null) => void;
  /** Changes beside it, on a turn's diff, optionally scrolled to a file. */
  onOpenEdits?: ((to: string, file?: string) => void) | undefined;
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
  /** Its input box takes the focus as it's drawn: not a side chat's, which takes it once it's picked (SideChats.tsx). */
  autoFocus?: boolean;
  /** Archived (restoreOf): only to read, a bar in its input box's place, Archived and this (Restore, Reopen). */
  restore?: { label: string; run: () => void } | null;
}

export function ThreadView({ thread: saved, requests, pendingMessages, onSend, onSteer, onAnswer, onRun, onOpenFile, onOpenEdits, onSettingsChange, onOpenSettings, runningAgents, runningBots, work, onOpenWork, onOpenRunning, going, autoFocus = true, restore }: ThreadViewProps) {
  const { messages: received, status, error: replyError, sendMessage, setMessages, stop } = useChat({ chat: chatFor(saved), throttle: 50 });
  // Its Chat kept while it's drawn (chat.ts), let go once it isn't and no reply's going in it.
  useLayoutEffect(() => drawChat(saved.id), [saved.id]);
  const draft = useDraft(saved, received);
  const { thread, messages } = draft.shown;
  const chatScroll = useChatScroll(true);
  const scroll = () => void chatScroll.scrollToBottom("instant");
  const active = isReplying(status, going);
  const replying = active || draft.sendingMessage;
  const prompt = replying && !requests.length ? unansweredPrompt(thread, messages.at(-1)) : undefined;
  const { reply } = useInlineReply(thread, onSteer);
  const plan = useMemo(() => latestPlan(messages), [messages]);
  const steers = useSteers(thread, messages);
  useErrorPopup(replyError, "Couldn’t finish the reply", () => retryReply(saved));
  const submit = async (typed: string) => {
    if (typed.trim() === "/compact" && draft.files.length === 0) {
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
    await draft.submit(typed, kind, async (id, sent) => {
      if (kind === "steer") return onSteer(sent, draft.files, id, prompt?.id);
      await onSend(sent, draft.files, id);
      void sendMessage({ id, role: "user", parts: [...draft.files, { type: "text", text: sent }] });
    }, prompt?.id);
  };
  const asks = useChatAsks({ thread, messages, replying, requests, onAnswer });
  const resume = useResume(thread, { replying, draft, reply, scroll });
  const working = replying && !asks.waiting;
  // Run from this chat's replies: what it printed comes back to it.
  const run = useMemo(() => onRun && ((command: string) => onRun(command, thread.id)), [onRun, thread.id]);
  const links = useWorkLinks(work, onOpenWork);
  const editing = useChatEditing(thread, !!restore, draft, prompt);
  return (
    <WorkLinks.Provider value={links}>
      <EditingContext.Provider value={editing}>
        <div className="thread" data-chat={thread.id} data-replying={replying || undefined}>
          <ChatPane scroll={chatScroll} chat={thread.id} worktree={thread.worktreePath} onOpenFile={onOpenFile}>
            <ChatLog thread={thread} messages={messages} onRun={run} onOpenEdits={onOpenEdits} requests={requests} plan={plan} going={replying} working={working} given={asks.given} end={steers} onGitHub={() => void submit(TRY_AGAIN).catch(() => {})}>
              {asks.questions.length > 0 && <Asks asks={asks.questions} />}
              {asks.actions.length > 0 && <Asks asks={asks.actions} />}
              {pendingMessages}
            </ChatLog>
            <Running agents={runningAgents} bots={runningBots} work={work} onOpen={onOpenRunning} />
            <Interruption thread={thread} replying={replying} />
          </ChatPane>
          <div className="thread-composer">
            <InputOrArchived restore={restore}>
              <Composer
                draftId={thread.id}
                {...draft.composer}
                placeholder={replying ? "Interrupt" : "Reply"}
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
}

/**
 * Questions and actions scroll with the conversation. Keep their answers independent when both are waiting. Each question
 * answered here (`given`, by its call): what its call will return (answeredAs), the chat shown with it (withAnswers) from the
 * frame its step goes.
 */
function useChatAsks({ thread, messages, replying, requests, onAnswer }: ChatAsksOptions) {
  const last = messages.at(-1);
  const live = last?.role === "assistant" ? last : null;
  const log = useMemo(() => logOf(thread, live), [thread, live]);
  const calls = useMemo(() => new Map(log.flatMap((m) => m.parts.filter(isToolUIPart)).map((part) => [part.toolCallId, part])), [log]);
  const [given, setGiven] = useState<ReadonlyMap<string, Fields>>(() => new Map());
  const answer = useCallback<OnAnswer>((id, value) => {
    const request = requests.find((r) => r.id === id);
    const output = request && answeredAs(request, value);
    if (output) setGiven((was) => new Map(was).set(id, output));
    onAnswer(id, value);
  }, [requests, onAnswer]);
  const asks = useMemo(() => {
    const questions: Ask[] = [];
    const actions: Ask[] = [];
    for (const request of requests) {
      const ask = requestAsk(request, calls.get(request.id), answer);
      // Choice and text questions together (docs/design.md, Asks); approvals, plugin proposals, secrets and messages after them.
      if (ask.kind === "questions" || ask.kind === "text") questions.push(ask);
      else actions.push(ask);
    }
    questions.push(...waitingAsk(log, replying));
    return { questions, actions, waiting: questions.length > 0 || actions.length > 0 };
  }, [requests, calls, answer, log, replying]);
  return { ...asks, given };
}

interface ChatLogProps extends Pick<ThreadViewProps, "thread" | "onRun" | "onOpenEdits" | "requests"> {
  messages: UIMessage[];
  /** Its reply's going and not waiting on the user: the chat ends with its activity line (MessageList). */
  working: boolean;
  plan: Part | null;
  /** A reply's going: its last message, which alone may show Compacting. */
  going: boolean;
  /** The questions answered here, by their calls, as they'll return (useChatAsks): answered from the frame they go. */
  given: ReadonlyMap<string, Fields>;
  /** The messages waiting to be taken in (useSteers), after all the rest, and before only the activity line. */
  end: ReactNode;
  /** GitHub connected from the chat (its last reply's push failed without it): the agent's told to try again. */
  onGitHub: () => void;
  children: ReactNode;
}

function ChatLog({ thread, messages, onRun, onOpenEdits, requests, plan, going, working, given, end, onGitHub, children }: ChatLogProps) {
  // The user's own message waiting, sent since the reply's prompt, is one the reply stops for (main/threads.ts interruptFor): it's
  // shown stopped already. One sent before (kept by an edit for the reply it asks for: edits.ts) that reply takes in as it goes.
  const interrupting = useMemo(() => {
    const since = thread.messages[thread.messages.map((m) => m.role).lastIndexOf("user")]?.createdAt ?? 0;
    return waiting(thread.steers, messages).some((s) => localInput(s) && s.createdAt >= since);
  }, [thread.messages, thread.steers, messages]);
  const live = useMemo(() => {
    const last = messages.at(-1);
    return interrupting && last?.role === "assistant" ? [...messages.slice(0, -1), withStopped(last)] : messages;
  }, [messages, interrupting]);
  const shown = useMemo(() => withAnswers(withSent(live, thread.messages, going), given), [live, thread.messages, going, given]);
  // A steering chunk carries the model’s copy, and can arrive while the local state still shows the queued steer.
  // Keep the original words and attribution on screen throughout.
  const incoming = useMemo(() => {
    const queued = thread.steers?.filter((s) => s.viaChat || s.fromAgent).map((s) => ({ ...s, role: "user" as const })) ?? [];
    const saved = thread.messages.filter((m) => m.inboxId || m.sender || m.fromAgent || m.viaChat || m.steered);
    return new Map(savedLog([...queued, ...saved]).map((m) => [m.id, m]));
  }, [thread.messages, thread.steers]);
  const edits = useMemo(() => new Map(thread.messages.flatMap((m) => (m.edits ? [[m.id, m.edits] as const] : []))), [thread.messages]);
  const edited = useTurnEditsActions(thread.id, thread.worktreePath, going, onOpenEdits);
  return (
    <PendingRequests.Provider value={requests}>
      <TurnEditsOf.Provider value={edited}>
        <MessageList plan={plan && { part: plan, state: planState(working, going) }} messages={shown} incoming={incoming} edits={edits} onRun={onRun} planId={plan?.toolCallId ?? null} going={going} working={working} interrupting={interrupting} end={end} saved={thread.messages}>
          {!going && thread.stopped?.by !== "quit" && thread.messages.at(-1)?.ranOut && <Paused label="Ran out of steps" />}
          <GitHubWanted messages={messages} onConnected={onGitHub} />
          {children}
        </MessageList>
      </TurnEditsOf.Provider>
    </PendingRequests.Provider>
  );
}

/** A chat's messages (`children`), scrolled by `scroll`; the files they mention, in `worktree`, linked to open; the chat (`chat`) they're in. */
export function ChatPane({ scroll, chat = null, worktree, onOpenFile, children }: { scroll: ReturnType<typeof useChatScroll>; chat?: string | null; worktree: string | null; onOpenFile: ThreadViewProps["onOpenFile"]; children: ReactNode }) {
  return (
    <div className="messages" ref={scroll.scrollRef}>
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

interface ItemProps {
  workingPlan?: Part | null;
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
  /**
   * The working reply, last in a chat that ends with its activity line (MessageList): the run of calls it ends with, and a
   * compaction being written, are on that line instead (activityLine).
   */
  live?: boolean | undefined;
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

interface ListProps extends Omit<Partial<ItemProps>, "message" | "edits" | "live" | "workingPlan"> {
  messages: UIMessage[];
  /** Last in the chat, till a message follows the reply that wrote it (placePlan). */
  plan?: ShownPlan | null;
  incoming?: ReadonlyMap<string, UIMessage>;
  edits?: ReadonlyMap<string, TurnEdits>;
  saved?: Thread["messages"];
  /**
   * A chat's, which ends with its reply's activity line (ActivityLine) while it works: given, whether it does. Left out (a
   * run's page, an agent's), it has none, and a run going in it has the cube itself.
   */
  working?: boolean | undefined;
  /** Its reply stopping for the user's message (ChatLog): no longer live, and its line says Thinking, into the next. */
  interrupting?: boolean;
  /** After all its messages, before the activity line: the messages waiting to be taken in (useSteers). */
  end?: ReactNode;
  children?: ReactNode;
}

/** `edits`: what each turn changed (Message.edits), by the ID of the reply they're kept on, shown after it once it's ended. */
export function MessageList({ messages, incoming, edits, saved, working, interrupting = false, end, children, planId = null, plan = null, going = false, ...props }: ListProps) {
  const edited = useMemo(() => new Set(edits?.keys()), [edits]);
  const { shown, previous, editsOf } = useMemo(() => groupReports(messages.flatMap((m) => steered(m, incoming)), edited), [messages, incoming, edited]);
  const from = useDrawnFrom(shown.length);
  const lastAt = shown.length - 1;
  const { inReply, card, after } = placePlan(shown, plan);
  // Only messages with a checklist need the current plan ID. Only the last needs to know if the reply is still going.
  const rows = shown.map((m, i) => (
    <MessageItem key={m.id} message={m} previous={previous.get(m)} workingPlan={i === lastAt ? inReply : null}
      planId={planOf(m) ? planId : null} going={going && i === lastAt} live={!!working && !interrupting && i === lastAt} later={i < from} edits={edits?.get(editsOf.get(m.id) ?? m.id)} editsOf={editsOf.get(m.id)} {...props} />
  ));
  const ending = <Fragment key="activity">{!after && card}{children}</Fragment>;
  const listed = saved ? withActivity(rows, { shown, messages, saved }, ending) : [...rows, ending];
  if (card && after) listed.splice(listed.findIndex((row) => row.key === after) + 1, 0, card);
  if (working === undefined) return listed;
  return <EndsWithActivity end={end} activity={lineOf({ working, interrupting }, shown.at(-1), planId, going)}>{listed}</EndsWithActivity>;
}

/** The activity line: none once its reply's over or waits on the user; while the reply stops for their message, Thinking. */
function lineOf(reply: { working: boolean; interrupting: boolean }, last: UIMessage | undefined, planId: string | null, going: boolean): Activity | null {
  if (!reply.working) return null;
  if (reply.interrupting) return { id: undefined, calls: [], words: "Thinking" };
  return activityOf(last, planId, going);
}

/**
 * The working reply's activity line: the run of calls it ends with, as MessageItem lays it out (collect), till something
 * follows it (prose, a message sent, an answer, a visual) or its reply ends, then in its reply; and what it's doing.
 */
function activityOf(last: UIMessage | undefined, planId: string | null, going: boolean): Activity {
  const reply = last?.role === "assistant" ? last : null;
  const props = reply && { message: reply, planId: planOf(reply) ? planId : null, going, live: true };
  let calls: GroupItem[] = [];
  if (props) for (const [i, part] of props.message.parts.entries()) if (collect(calls, part, i, props)) calls = [];
  const run = props ? runOf(calls, props.planId) : [];
  // Its run's ID is its first call's, a plan's too, as its reply keys it: opened here, it's open there.
  return { id: run.length ? calls[0]?.toolCallId : undefined, calls: run, words: activityWords(reply, run) };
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

/** As typed; files alone, with no words, have no bubble. */
function UserMessage({ message: m, previous }: Pick<ItemProps, "message" | "previous">) {
  const { sender, viaChat } = messageAuthor(m, useContext(Remote));
  const text = m.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
  const agent = agentMessage(m.metadata, text);
  if (agent) return agent;
  if (viaChat) return <IncomingMessage viaChat={viaChat} sender={sender} text={text} />;
  const files = m.parts.filter((part) => part.type === "file");
  const call = isRecord(m.metadata) && (m.metadata.inboxId || m.metadata.sender) ? null : userCall(text);
  if (call?.name === "terminal") return <TerminalRan text={call.text} />;
  const title = messageTitle(m, previous);
  return (
    <>
      {title || text || sender ? <UserBubble id={m.id} sender={sender} title={title} text={text} files={files} /> : <FileCards className="message-files" files={files} />}
    </>
  );
}

/** A tool call that's a line of its group (see toolShown). */
const IN_GROUP = Symbol("in group");

/** A sent message splits the tools around it from its first frame, even while its input streams. */
function sentMessage(name: string, part: Part) {
  if (name === "message_chat") return <OutgoingMessage key={part.toolCallId} part={part} />;
  const parent = name === "message_parent" || name === "message_manager";
  if (parent || name === "message_agent" || name === "message_branch") return <SentToAgent key={part.toolCallId} part={part} parent={parent} />;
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

/** Messages, answers and visuals stand on their own. Plans and reports join the calls around them. */
function toolShown(part: Part): ReactNode | typeof IN_GROUP {
  const name = getToolName(part);
  const sent = sentMessage(name, part);
  if (sent) return sent;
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

/**
 * Add to the open run or return a line that breaks it. An unused compaction placeholder does neither, nor does one being
 * written in a live reply: its activity line says Compacting.
 */
function collect(calls: GroupItem[], part: UIMessage["parts"][number], i: number, { onRun, going, live }: ItemProps): ReactNode {
  if (part.type === "data-compaction") {
    const state = compactionShown(part.data);
    const toolCallId = `compaction-${part.id ?? i}`;
    if (state === "compacted") calls.push({ type: "compacted", toolCallId, data: part.data });
    return going && !live && state === "compacting" && <Compacted key={toolCallId} compacting />;
  }
  if (!isToolUIPart(part)) return part.type === "text" && part.text && <Markdown key={`text-${i}`} text={part.text} onRun={onRun} />;
  const node = toolShown(part);
  if (node !== IN_GROUP) return node;
  calls.push(part);
  return null;
}

const runningCall = (part: UIMessage["parts"][number]) => isToolUIPart(part) && running(part);

const MessageItem = memo(function MessageItem(props: ItemProps) {
  const { message: m, previous, workingPlan, planId, openCalls, going, live, later, edits, editsOf } = props;
  if (m.role === "user") return <UserMessage message={m} previous={previous} />;
  const shown: ReactNode[] = [];
  const afterPlan: ReactNode[] = [];
  let calls: GroupItem[] = [];
  const flush = (last = false) => {
    // Key before hiding the current plan: a leading checklist rejoining the group shouldn't close it.
    const first = calls.at(0);
    const visible = planId === null ? calls : calls.filter((part) => part.toolCallId !== planId);
    // The run a working reply ends with is on its activity line (MessageList's activityLine), till something follows it.
    const onLine = last && live && runOf(calls, planId).length > 0;
    const target = going && (last || visible.some(running)) ? afterPlan : shown;
    if (first && visible.length && !onLine) target.push(<ToolGroup key={first.toolCallId} id={first.toolCallId} calls={visible} opened={openCalls} />);
    calls = [];
  };
  for (const [i, part] of m.parts.entries()) {
    const node = collect(calls, part, i, props);
    if (!node) continue;
    flush();
    const target = going && runningCall(part) ? afterPlan : shown;
    target.push(node);
  }
  flush(true);
  if (workingPlan) shown.push(<ChatPlan key="plan" part={workingPlan} state="working" />);
  shown.push(...afterPlan);
  if (edits) shown.push(<TurnEditsBlock key="edits" id={editsOf ?? m.id} edits={edits} />);
  // Nothing to show yet (a reply just begun): no box, whose gap would move what's under it. One drawn later, its box alone,
  // as tall as it'll be out of sight (styles.css), so nothing moves as it's drawn.
  return shown.length > 0 ? <div className="reply" data-message={m.id}>{later ? null : shown}</div> : null;
});
