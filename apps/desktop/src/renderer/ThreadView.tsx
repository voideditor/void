import { useChat } from "@ai-sdk/react";
import { getToolName, isToolUIPart, type FileUIPart, type UIMessage } from "ai";
import { Archive } from "lucide-react";
import { Fragment, memo, useCallback, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { compactionShown, discardedText } from "../shared/compacting";
import { answeredAs, chatAsk, logOf, questionResult, savedLog, textPrompt, unasked, weave, withAnswers, withStopped, type Fields } from "../shared/messages";
import type { SettingsChange } from "../shared/chatSettings";
import { localInput, PUT_AWAY_BY_A_MESSAGE } from "../shared/newChat";
import { isMove } from "../shared/reports";
import type { TurnEdits } from "../shared/turnEdits";
import type { Steer, Thread, UserRequest, WorkItem } from "../shared/types";
import { api, platform } from "./api";
import { Answered } from "./Answered";
import { Compacted, SentToAgent } from "./AppLines";
import { Asks, requestAsk, waitingAsk, type Ask } from "./Asks";
import { groupReports } from "./backgroundReports";
import { chatFor, drawChat, isReplying, retryReply } from "./chat";
import { useDraft } from "./chatDraft";
import { useChatScroll } from "./chatScroll";
import { openChatProject, stopOrReset, useChatReset } from "./chatEditing";
import { OutgoingMessage } from "./ChatMessage";
import { ChatBranch, ChatPickers } from "./ChatPickers";
import { Composer } from "./Composer";
import { GitHubWanted, TRY_AGAIN } from "./GitHubWanted";
import { useFarReplies } from "./farReplies";
import { Markdown } from "./Markdown";
import { useStableCallbacks } from "./queries";
import { Interruption, Paused, useResume, useStoppedShown } from "./Resume";
import type { MenuEntry } from "./RightClickMenu";
import { Running, useWorkLinks } from "./Running";
import { useSteers, waiting, withActivity, withSent } from "./Steers";
import { activityWords, EndsWithActivity, runOf, type Activity } from "./ActivityLine";
import { ChatPlan, latestPlan, placePlan, planOf, planState, type ShownPlan } from "./ChatPlan";
import type { ChatRepo } from "./target";
import { inputOf, PendingRequests, running, showsToolCall, ToolGroup, WorkLinks, type GroupItem, type OnAnswer, type Part } from "./ToolCall";
import { ReplyTurn, TurnEditsBlock, TurnEditsOf, useTurnEditsActions } from "./TurnEdits";
import { useErrorPopup } from "./ui/ErrorPopups";
import { Notice } from "./ui/Notice";
import { ResettingContext, UndoReset } from "./UserBubble";
import { SentMessage } from "./SentMessage";
import { SentTimes } from "./sentTimes";
import { ChatPane } from "./ChatPane";
import { UserMessage } from "./UserMessage";
import { Widget } from "./Widget";
import { newAbove, newLineAt, useNewLine, useNewMark, type NewMark } from "./newMark";

/**
 * How a steer's sent: `queue`, the queue it waits in (Steer.queue), a message of its own, never joined to another; `sending`,
 * going at once, shown sent (Steer.sending).
 */
export type SteerHow = Pick<Steer, "queue" | "sending">;
type Send = (text: string, files: FileUIPart[], messageId?: string, how?: SteerHow) => Promise<void>;

/**
 * The input box's words (the user's calls, Dec 22: "instead of steer or reply just say in both cases Send a message, cmd enter
 * adds to queue", "if agent isn't running doesn't make sense to say add to queue thing"; Mathew's, Dec 31, after a few hours of
 * "sends when done": "cmdenter adds to queue is ok to say"): Send a message; while a reply goes, that ⌘↩ (Ctrl+Enter off a Mac)
 * queues it for the turn's end, where Enter's goes into the reply 10 s after the last.
 */
const SEND = "Send a message";
const QUEUEING = `${SEND}, ${platform === "darwin" ? "⌘↩" : "Ctrl+Enter"} adds to queue`;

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
  /** Its reply's stopped and not ended yet (AppState.stopping): shown as the stop leaves it meanwhile. */
  stopping?: boolean;
  /** Its reply's agent takes the user's messages as it goes (AppState.steering): one sent goes into it, never stopping it. */
  steering?: boolean;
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
  onOpenEdits?: ((to: string | null, file?: string) => void) | undefined;
  /** Its own settings changed by its pickers (ChatPickers). */
  onSettingsChange: (change: SettingsChange) => void;
  onOpenSettings: () => void;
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
  /** Archived (restoreOf): only to read, with Restore in place of the input. */
  restore?: { detail: string; run: () => void } | null;
  /** In a repository's worktree (chatRepo): its branch named under its input box, at its left (ChatBranch). */
  repo?: ChatRepo | null;
  /** What its box's + adds besides files (a trigger). */
  adds?: MenuEntry[] | undefined;
}

export function ThreadView({ thread: saved, requests, pendingMessages, onSend, onSteer, onAnswer, onRun, onOpenFile, onOpenEdits, onSettingsChange, onOpenSettings, runningBots, work, onOpenWork, onOpenRunning, going, stopping, steering, autoFocus = true, restore, repo, adds }: ThreadViewProps) {
  const { messages: received, status, error: replyError, sendMessage, setMessages } = useChat({ chat: chatFor(saved), throttle: 50 });
  // Its Chat kept while it's drawn (chat.ts), let go once it isn't and no reply's going in it.
  useLayoutEffect(() => drawChat(saved.id), [saved.id]);
  const draft = useDraft(saved, received);
  const { thread, messages } = draft.shown;
  const chatScroll = useChatScroll(true);
  const newMark = useNewMark(saved);
  const scroll = () => void chatScroll.scrollToBottom("instant");
  // Stopped, shown as the stop leaves it from the frame it's pressed, not once its agent's ended its turn (useStoppedShown).
  const active = isReplying(status, going) && !stopping;
  const replying = active || draft.sendingMessage;
  const { asking, midTurn, plan, past } = useTurn(thread, messages, replying, !!stopping);
  const { reply } = useInlineReply(thread, onSteer);
  const steers = useSteers(thread, messages, draft.restoreInput);
  useErrorPopup(replyError, "Couldn’t finish the reply", () => retryReply(saved));
  /**
   * What's typed, with the box's files; or `given`, the app's words for the user (ChatBranch's), what's typed left in the box.
   * While a reply's going (or the main process has it going, stopped), a message of its own in `queue`: "now" (Enter) or
   * "later" (⌘↩), never joined to the prompt. Enter's goes at once, shown sent, as the agent waits on the user's answer (it
   * puts that question away) or as a stopped reply ends (its turn's next): main/threads.ts send.
   */
  const send = async (typed: string, given = false, queue: Steer["queue"] = "now") => {
    const files = given ? [] : draft.files;
    const kind = midTurn || going || draft.composer.saving ? "steer" : "chat";
    const now = queue === "now" && (!!stopping || (!past && requests.some((r) => r.threadId === thread.id && PUT_AWAY_BY_A_MESSAGE.has(r.kind))));
    const how: SteerHow = { queue, ...(now && { sending: true as const }) };
    openChatProject(thread);
    scroll();
    await (given ? draft.say : draft.submit)(typed, kind, async (id, sent) => {
      if (kind === "steer") return onSteer(sent, files, id, how);
      await onSend(sent, files, id);
      void sendMessage({ id, role: "user", parts: [...files, { type: "text", text: sent }] });
    }, kind === "steer" ? how : undefined);
  };
  const submit = async (typed: string) => {
    if (typed.trim() === "/compact" && draft.files.length === 0) {
      await draft.sending(async () => {
        const made = await api.compactChat(thread.id);
        setMessages([...messages, { id: made.id, role: made.role, parts: made.parts ?? [] }]);
        draft.setText("");
      });
      return void chatScroll.scrollToBottom();
    }
    await send(typed);
  };
  const asks = useChatAsks({ thread, messages, replying, requests, onAnswer, onSay: (text) => void send(text, true).catch(() => {}) });
  const resume = useResume(useStoppedShown(thread, !!stopping), { replying, draft, reply, scroll });
  // Still asking what a quit left it asking, all of it answered here: at work from this frame, as a reply going on with it is.
  const working = midTurn && !asks.waiting;
  // Run from this chat's replies: what it printed comes back to it.
  const run = useMemo(() => onRun && ((command: string) => onRun(command, thread.id)), [onRun, thread.id]);
  const links = useWorkLinks(work, onOpenWork);
  const { resetting, undoReset } = useChatReset(thread, !!restore, draft, { shown: messages.length, toEnd: chatScroll.toEnd });
  return (
    <WorkLinks.Provider value={links}>
      <ResettingContext.Provider value={resetting}>
        <div className="thread" data-chat={thread.id} data-replying={replying || undefined}>
          <ChatPane scroll={chatScroll} chat={thread.id} worktree={thread.worktreePath} onOpenFile={onOpenFile}>
            <ChatLog thread={thread} messages={messages} onRun={run} onOpenEdits={onOpenEdits} requests={requests} plan={plan} going={replying} working={working} stopping={!!stopping} steering={!!steering} given={asks.given} end={steers} mark={newMark} onGitHub={() => void submit(TRY_AGAIN).catch(() => {})}>
              {/* All that waits on the user in one box, one at a time (Asks). */}
              {asks.questions.length + asks.actions.length > 0 && <Asks asks={[...asks.questions, ...asks.actions]} />}
              {pendingMessages}
              {undoReset && <UndoReset onUndo={undoReset} />}
            </ChatLog>
            <Running bots={runningBots} work={work} onOpen={onOpenRunning} />
            <Interruption thread={thread} replying={replying} stopping={!!stopping} />
          </ChatPane>
          <div className="thread-composer">
            <InputOrArchived restore={restore}>
              <Composer
                draftId={thread.id} projectId={thread.projectId} adds={adds}
                {...draft.composer}
                placeholder={midTurn ? QUEUEING : SEND}
                onStop={active || asking ? () => stopOrReset(thread, messages, resetting) : undefined}
                onResume={resume}
                autoFocus={autoFocus}
                onSubmit={submit}
                onSubmitAlt={midTurn ? (typed) => send(typed, false, "later") : undefined}
                trailing={<ChatPickers thread={thread} onChange={onSettingsChange} onOpenSettings={onOpenSettings} />}
              >
                <ChatBranch repo={repo} onSwitch={(branch) => void send(`Switch to the ${branch} branch`, true).catch(() => {})} />
              </Composer>
            </InputOrArchived>
          </div>
        </div>
      </ResettingContext.Provider>
    </WorkLinks.Provider>
  );
}

/**
 * Whether its turn's under way (`midTurn`): its reply's going, or it's still asking what a quit left it asking (`asking`:
 * main/keptAsks.ts), which waits on the user as it did before the quit, its Stop, its queue and its plan as they were, though no
 * reply's going. The turn's plan only while its turn runs, its reply working or waiting on the user's answer: over for any reason
 * (its agent ended it, Stop from the frame it's pressed, a quit cut it off, it failed, it ran out of steps), none, its calls in its
 * reply as their lines (the user's calls, Dec 31: "also when stopped the plan shouldnt show up"; Dec 23: "stop should make the
 * plan disappear").
 */
function useTurn(thread: Thread, messages: UIMessage[], replying: boolean, stopping: boolean) {
  // Answered, till its reply takes over (main/keptAsks.ts goOnWith): never Send between the two.
  const asking = !stopping && !thread.stopped && !thread.failed && !!thread.asking?.length;
  const midTurn = replying || asking;
  // Going on (after a quit, or Resumed) though its stop's not cleared yet (main/ai.ts threadForReply): its plan's as it'll be.
  const stopped = !!thread.stopped && !replying;
  const plan = useMemo(() => (midTurn && !stopping && !stopped ? latestPlan(messages) : null), [messages, midTurn, stopping, stopped]);
  // Asking more than what a message puts away (a call to allow, a key): what's sent waits in its queue for it (main/threads.ts queued).
  const past = asking && !!thread.asking?.some((a) => !a.answered && !PUT_AWAY_BY_A_MESSAGE.has(a.request.kind));
  return { asking, midTurn, plan, past };
}

function InputOrArchived({ restore, children }: { restore: ThreadViewProps["restore"]; children: ReactNode }) {
  if (!restore) return children;
  return (
    <Notice icon={<Archive />} title="Archived" detail={restore.detail}>
      <button type="button" className="button primary" onClick={restore.run}>Restore</button>
    </Notice>
  );
}

interface ChatAsksOptions {
  thread: Thread;
  messages: UIMessage[];
  replying: boolean;
  requests: UserRequest[];
  onAnswer: OnAnswer;
  /** An earlier version's question answered: said as a message. */
  onSay: (text: string) => void;
}

/**
 * Questions and actions scroll with the conversation. Keep their answers independent when both are waiting. Each question
 * answered here (`given`, by its call): what its call will return (answeredAs), the chat shown with it (withAnswers) from the
 * frame its step goes.
 */
function useChatAsks({ thread, messages, replying, requests, onAnswer, onSay }: ChatAsksOptions) {
  const { say } = useStableCallbacks({ say: onSay });
  const last = messages.at(-1);
  const live = last?.role === "assistant" ? last : null;
  const log = useMemo(() => logOf(thread, live), [thread, live]);
  const calls = useMemo(() => new Map(log.flatMap((m) => m.parts.filter(isToolUIPart)).map((part) => [part.toolCallId, part])), [log]);
  const [given, setGiven] = useState<ReadonlyMap<string, Fields>>(() => new Map());
  // Answered: waited on no more from the frame it's answered, as its box hides it then (Asks), not once the app has the answer.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());
  const answer = useCallback<OnAnswer>((id, value) => {
    const request = requests.find((r) => r.id === id);
    const output = request && answeredAs(request, value);
    if (output) setGiven((was) => new Map(was).set(id, output));
    setAnswered((was) => new Set(was).add(id));
    onAnswer(id, value);
  }, [requests, onAnswer]);
  const asks = useMemo(() => {
    const questions: Ask[] = [];
    const actions: Ask[] = [];
    for (const request of requests) {
      const ask = requestAsk(request, calls.get(request.id), answer);
      // Choice and text questions together (docs/design.md, Asks); approvals, plugin proposals, secrets and messages after them.
      if (ask.kind === "questions") questions.push(ask);
      else actions.push(ask);
    }
    questions.push(...waitingAsk(log, replying, say));
    return { questions, actions, waiting: [...questions, ...actions].some((ask) => !answered.has(ask.key)) };
  }, [requests, calls, answer, log, replying, say, answered]);
  return { ...asks, given };
}

interface ChatLogProps extends Pick<ThreadViewProps, "thread" | "onRun" | "onOpenEdits" | "requests" | "steering"> {
  messages: UIMessage[];
  /** Its reply stopped, not ended yet: shown as it'll be saved, its calls going ended Stopped. */
  stopping: boolean;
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
  /** Its New line (useNewMark). */
  mark: NewMark;
  children: ReactNode;
}

function ChatLog({ thread, messages, onRun, onOpenEdits, requests, plan, going, working, stopping, steering = false, given, end, onGitHub, mark, children }: ChatLogProps) {
  // The user's own messages being sent (Steer.sending), sent since the reply's prompt, for which what the agent's doing is cut
  // (main/queues.ts): those sent now (Steer.atOnce: Send now, or Stop with them queued), and any sent as the agent waited on the
  // user, where it has no way in as it goes. It's shown stopped from the frame they're shown sent, till the reply has them. The
  // rest go in as it goes (the user's call, Dec 23: "it should operate like a stanard cjhat"), as they do in one still asking what
  // a quit left it asking, taken in by the reply that goes on (main/queues.ts sendNowAtOnce). Not as they wait in a queue, the
  // reply going on meanwhile (Enter's wait 10 s, ⌘↩'s the turn's end). One kept by an edit for the reply it asks for (edits.ts),
  // sent before, that reply takes in.
  const interrupting = useMemo(() => {
    const since = thread.messages[thread.messages.map((m) => m.role).lastIndexOf("user")]?.createdAt ?? 0;
    const takesIn = steering || !!thread.asking?.length;
    return waiting(thread.steers, messages).some((s) => localInput(s) && s.sending && (s.atOnce || !takesIn) && s.createdAt >= since);
  }, [thread.messages, thread.steers, thread.asking, messages, steering]);
  // Stopping, or stopped with no reply going (its saved copy, its calls ended Stopped, on its way): no call shown going.
  const stopped = stopping || (!!thread.stopped && !going);
  // Going on after a quit (main/resumeAfterQuit.ts), or Resumed, its reply not begun: what the quit cut off as it was left, Thinking
  // after it, as once it's begun.
  const goingOn = going && thread.stopped?.by === "quit";
  const live = useMemo(() => {
    const last = messages.at(-1);
    return (interrupting || stopped) && last?.role === "assistant" ? [...messages.slice(0, -1), withStopped(last)] : messages;
  }, [messages, interrupting, stopped]);
  const shown = useMemo(() => withAnswers(withSent(live, thread.messages, going), given), [live, thread.messages, going, given]);
  // A steering chunk carries the model’s copy, and can arrive while the local state still shows the queued steer.
  // Keep the original words and attribution on screen throughout.
  const incoming = useMemo(() => {
    const queued = thread.steers?.filter((s) => s.viaChat || s.fromAgent).map((s) => ({ ...s, role: "user" as const })) ?? [];
    const saved = thread.messages.filter((m) => m.inboxId || m.sender || m.fromAgent || m.viaChat || m.steered);
    return new Map(savedLog([...queued, ...saved]).map((m) => [m.id, m]));
  }, [thread.messages, thread.steers]);
  const edits = useMemo(() => new Map(thread.messages.flatMap((m) => (m.edits ? [[m.id, m.edits] as const] : []))), [thread.messages]);
  const edited = useTurnEditsActions(thread.worktreePath, onOpenEdits);
  // What a quit left it asking, answered, its call to end as its reply goes on (allowed, a key): waiting for the rest, not running.
  // Not a message, whose line says it's being sent from the press, as a live reply's does (ChatMessage.tsx OutgoingMessage).
  const waitingOn = useMemo(() => [...requests, ...(thread.asking ?? []).flatMap((a) => (a.answered && a.request.kind !== "message" ? [a.request] : []))], [requests, thread.asking]);
  return (
    <PendingRequests.Provider value={waitingOn}>
      <TurnEditsOf.Provider value={edited}>
        <SentTimes messages={thread.messages}>
          <MessageList plan={plan && { part: plan, state: planState(working) }} messages={shown} incoming={incoming} edits={edits} onRun={onRun} planId={plan?.toolCallId ?? null} going={going} working={working} interrupting={interrupting || goingOn} stopping={stopping} end={end} saved={thread.messages} mark={mark}>
            {!going && thread.stopped?.by !== "quit" && thread.messages.at(-1)?.ranOut && <Paused label="Ran out of steps" />}
            <GitHubWanted messages={messages} onConnected={onGitHub} />
            {children}
          </MessageList>
        </SentTimes>
      </TurnEditsOf.Provider>
    </PendingRequests.Provider>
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
  /** Its reply still going: only then does a compaction being written show (Compacting); stopped, it's nothing. */
  going?: boolean | undefined;
  /**
   * The working reply, last in a chat that ends with its activity line (MessageList): the run of calls it ends with, and a
   * compaction being written, are on that line instead (activityLine).
   */
  live?: boolean | undefined;
  /** Not near where the chat's read as it's first shown, so drawn a moment after (useFarReplies): `later`, its box alone. */
  far?: "far" | "later" | null;
  /** What its turn changed, if it's the reply they're kept on (Message.edits): after all it shows (A turn's edits). */
  edits?: TurnEdits | undefined;
  /** The New line goes over this part of it (0: over it all): what's come since the chat was left (useNewMark). */
  newFrom?: number | undefined;
}

interface ListProps extends Omit<Partial<ItemProps>, "message" | "edits" | "live" | "newFrom" | "workingPlan"> {
  messages: UIMessage[];
  /** The turn's plan while its turn runs: last in the chat, under all that's been said, the activity line under it (placePlan). */
  plan?: ShownPlan | null;
  incoming?: ReadonlyMap<string, UIMessage>;
  edits?: ReadonlyMap<string, TurnEdits>;
  saved?: Thread["messages"];
  /** Its New line (useNewMark). */
  mark?: NewMark;
  /**
   * A chat's, which ends with its reply's activity line (ActivityLine) while it works: given, whether it does. Left out (a
   * run's page, an agent's), it has none, and a run going in it has the cube itself.
   */
  working?: boolean | undefined;
  /** Its reply stopping for the user's message (ChatLog): no longer live, and its line says Thinking, into the next. */
  interrupting?: boolean;
  /** Its reply stopped, not ended yet: its activity line gone at once, not faded out (EndsWithActivity). */
  stopping?: boolean;
  /** After all its messages, before the activity line: the messages waiting to be taken in (useSteers). */
  end?: ReactNode;
  children?: ReactNode;
}

/** `edits`: what each turn changed (Message.edits), by the ID of the reply they're kept on, shown after it once it's ended. */
export function MessageList({ messages, incoming, edits, saved, working, interrupting = false, stopping = false, end, mark, children, planId = null, plan = null, going = false, ...props }: ListProps) {
  const edited = useMemo(() => new Set(edits?.keys()), [edits]);
  const { shown, previous, editsOf } = useMemo(() => groupReports(messages.flatMap((m) => steered(m, incoming)), edited), [messages, incoming, edited]);
  const farOf = useFarReplies(shown);
  const line = useNewLine(shown, mark, going);
  const lastAt = shown.length - 1;
  const { inReply, card } = placePlan(shown, plan);
  // Only messages with a checklist need the current plan ID. Only the last needs to know if the reply is still going.
  const rows = shown.map((m, i) => (
    <MessageItem key={m.id} message={m} previous={previous.get(m)} workingPlan={i === lastAt ? inReply : null}
      planId={planOf(m) ? planId : null} going={going && i === lastAt} live={!!working && !interrupting && i === lastAt} far={farOf(m.id)} edits={edits?.get(editsOf.get(m.id) ?? m.id)} newFrom={line?.at === i ? line.part : undefined} {...props} />
  ));
  const ending = <Fragment key="activity">{card}{children}</Fragment>;
  const listed = saved ? withActivity(rows, { shown, messages, saved }, ending) : [...rows, ending];
  if (working === undefined) return listed;
  const newFrom = line?.at === lastAt ? line.part : undefined;
  return <EndsWithActivity end={end} activity={lineOf({ working, interrupting, newFrom }, shown.at(-1), planId, going)} stopped={stopping}>{listed}</EndsWithActivity>;
}

/**
 * The activity line: none once its reply's over or waits on the user; while the reply stops for their message, Thinking. Its
 * run starts at the New line, should that split it (`newFrom`: activityOf).
 */
function lineOf(reply: { working: boolean; interrupting: boolean; newFrom: number | undefined }, last: UIMessage | undefined, planId: string | null, going: boolean): Activity | null {
  if (!reply.working) return null;
  if (reply.interrupting) return { id: undefined, calls: [], words: "Thinking", atOnce: true };
  return activityOf(last, planId, going, reply.newFrom);
}

/**
 * The working reply's activity line: the run of calls it ends with, as MessageItem lays it out (collect, split by the New line
 * `newFrom`), till something follows it (prose, a message sent, an answer, a visual) or its reply ends, then in its reply; and
 * what it's doing.
 */
function activityOf(last: UIMessage | undefined, planId: string | null, going: boolean, newFrom: number | undefined): Activity {
  const reply = last?.role === "assistant" ? last : null;
  const props = reply && { message: reply, planId: planOf(reply) ? planId : null, going, live: true };
  let calls: GroupItem[] = [];
  if (props) for (const [i, part] of props.message.parts.entries()) {
    // The New line partway through the run splits it here as in its reply (MessageItem): the calls over it are the reply's.
    if (newFrom && i === newFrom) calls = [];
    if (collect(calls, part, i, props)) calls = [];
  }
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

/** A tool call that's a line of its group (see toolShown). */
const IN_GROUP = Symbol("in group");

/** A sent message splits the tools around it from its first frame, even while its input streams. */
function sentMessage(name: string, part: Part) {
  if (name === "send_message") return <SentMessage key={part.toolCallId} part={part} />;
  // An earlier version's, a tool for each.
  if (name === "message_chat") return <OutgoingMessage key={part.toolCallId} part={part} />;
  const parent = name === "message_parent" || name === "message_manager";
  if (parent || name === "message_agent" || name === "message_branch") return <SentToAgent key={part.toolCallId} part={part} parent={parent} />;
  return null;
}

/**
 * A question's answers, in their own box (Answered), each under its question, never the user's bubble: they went back to the
 * agent as its question's answer, not as a message of theirs. One skipped, or a chat's text question still waiting (on its
 * card), nothing; else a line among the calls around it.
 */
function answersShown(part: Part): ReactNode | typeof IN_GROUP {
  const answers = questionResult(part);
  if (answers === "skipped" || (!answers && chatAsk(part) && part.state !== "output-error")) return null;
  if (!answers) return IN_GROUP;
  const given = Object.entries(answers).filter((entry): entry is [string, string] => typeof entry[1] === "string");
  return given.length > 0 && <Answered key={part.toolCallId} answers={given} />;
}

/** Messages, answers, visuals and a move's line stand on their own. Plans and other reports join the calls around them. */
function toolShown(part: Part): ReactNode | typeof IN_GROUP {
  const name = getToolName(part);
  const sent = sentMessage(name, part);
  if (sent) return sent;
  if (name === "agent_report" && isMove(String(inputOf(part).title))) return <ToolGroup key={part.toolCallId} id={part.toolCallId} calls={[part]} />;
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
  const { message: m, previous, workingPlan, planId, going, live, far, edits, newFrom } = props;
  if (m.role === "user") return newAbove(newFrom, <UserMessage message={m} previous={previous} />);
  const shown: ReactNode[] = [];
  const afterPlan: ReactNode[] = [];
  let calls: GroupItem[] = [];
  const { split, put, end } = newLineAt(newFrom);
  const flush = (last = false) => {
    // Key before hiding the current plan: a leading checklist rejoining the group shouldn't close it.
    const first = calls.at(0);
    const visible = planId === null ? calls : calls.filter((part) => part.toolCallId !== planId);
    // The run a working reply ends with is on its activity line (MessageList's activityLine), till something follows it.
    const onLine = last && live && runOf(calls, planId).length > 0;
    const target = going && (last || visible.some(running)) ? afterPlan : shown;
    if (first && visible.length && !onLine) put(target, <ToolGroup key={first.toolCallId} id={first.toolCallId} calls={visible} />);
    calls = [];
  };
  for (const [i, part] of m.parts.entries()) {
    split(i, flush);
    const node = collect(calls, part, i, props);
    if (!node) continue;
    flush();
    put(going && runningCall(part) ? afterPlan : shown, node);
  }
  flush(true);
  end(shown);
  if (workingPlan) shown.push(<ChatPlan key="plan" part={workingPlan} state="working" />);
  shown.push(...afterPlan);
  if (edits) shown.push(<TurnEditsBlock key="edits" edits={edits} />);
  // Nothing to show yet (a reply just begun): no box, whose gap would move what's under it. One drawn later, its box alone,
  // as tall as it'll be out of sight (styles.css), so nothing moves as it's drawn.
  // Its turn, for its calls' lines that changed a file to open it in (TurnEdits.tsx useOpenChange).
  const reply = shown.length > 0 ? <div className="reply" data-message={m.id} data-far={far && ""}>{far === "later" ? null : <ReplyTurn.Provider value={edits?.to ?? null}>{shown}</ReplyTurn.Provider>}</div> : null;
  return newAbove(newFrom, reply);
});
