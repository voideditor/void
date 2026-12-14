import { useChat } from "@ai-sdk/react";
import { getToolName, isToolUIPart, type FileUIPart, type UIMessage } from "ai";
import { Bot, FoldVertical, LoaderCircle, Play, Search, SquareTerminal } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStickToBottom } from "use-stick-to-bottom";
import { linkedChat } from "../shared/chatLinks";
import { compactionShown } from "../shared/compacting";
import { reportedAs } from "../shared/reports";
import { callText, sentText, userCall } from "../shared/spec";
import { interrupted, open as workLeft, savedLog, specOf, toldText } from "../shared/specState";
import type { ChatMode, RequestAnswer, Thread, UserRequest } from "../shared/types";
import { api, errorMessage } from "./api";
import { useFileDrop } from "./attachments";
import { chatFor, retryReply } from "./chat";
import { Composer, FileChip } from "./Composer";
import { ModeSwitch } from "./ModeSwitch";
import { GitHubWanted, TRY_AGAIN } from "./GitHubWanted";
import { FileLinks } from "./fileLinks";
import { ChatOf, Markdown } from "./Markdown";
import { ModelPicker } from "./ModelPicker";
import { PermissionPicker } from "./PermissionPicker";
import { useAppState, useStableCallbacks } from "./queries";
import { RightClickMenus } from "./RightClickMenu";
import { scrollQuietly } from "./scroll";
import { tabNameOf } from "./shell";
import { SpecView, subagentsRunning, Working } from "./SpecView";
import { Fold, inputOf, isRecord, isTodo, RequestCard, running, TodoList, ToolGroup, type OnAnswer, type Part, type Reply } from "./ToolCall";
import { useErrorPopup } from "./ui/ErrorPopups";
import { Widget } from "./Widget";

type Send = (text: string, files: FileUIPart[]) => Promise<void>;

interface ThreadViewProps {
  thread: Thread;
  mode: ChatMode;
  requests: UserRequest[];
  /** Saves the user's message and its files; the reply is asked for after. */
  onSend: Send;
  /** A spec's message, or a chat's while its reply goes: the agent takes it in between its steps. */
  onSendSpec: Send;
  onAnswer: OnAnswer;
  /** A reply's command run in the terminal: what it printed goes to `chat` as it ends. */
  onRun: ((command: string, chat?: string) => void) | undefined;
  onOpenFile: (file: string, line: number | null) => void;
  onModelChange: (model: string) => void;
  onOpenSettings: () => void;
  /** ⌘← with nothing in its box: back, as the page's Back. */
  onBack: () => void;
  suggestion: ReactNode;
  agentsRunning: number;
  since: number | undefined;
  /** Its input box takes the focus as it's drawn: not a side chat's, which takes it once it's picked (SideChats.tsx). */
  autoFocus?: boolean;
  /** Its mode switched, from the pill under its input box (ModeSwitch); none, no pill (a side chat's). */
  onModeChange?: ((mode: ChatMode) => void) | undefined;
}

export function ThreadView({ thread, mode, requests, onSend, onSendSpec, onAnswer, onRun, onOpenFile, onModelChange, onOpenSettings, onBack, suggestion, agentsRunning, since, autoFocus = true, onModeChange }: ThreadViewProps) {
  const spec = mode === "spec";
  // Once shown, the chat and its spec each stay drawn, hidden under the other: back on one, it shows at once, as it was.
  const [drawn, setDrawn] = useState<ReadonlySet<ChatMode>>(() => new Set([mode]));
  if (!drawn.has(mode)) setDrawn(new Set([...drawn, mode]));
  const { messages, status, error: replyError, sendMessage, setMessages, stop } = useChat({ chat: chatFor(thread), throttle: 50 });
  const draft = useDraft();
  const chatScroll = useChatScroll(true, spec);
  const specScroll = useChatScroll(true, !spec);
  const replying = status === "submitted" || status === "streaming";
  const resumable = useMemo(() => spec && !replying && interrupted(thread.messages) && specOf(savedLog(thread.messages), false).some(workLeft), [spec, replying, thread.messages]);
  const { waiting, answer, reply } = useWaiting(requests, onAnswer, onSendSpec);
  const pinned = useMemo(() => pinnedTodo(messages), [messages]);
  const last = messages.at(-1);
  const answering = last?.role === "assistant" ? last : undefined;
  const queued = useQueued(answering, thread.messages);
  useErrorPopup(replyError, "Couldn’t finish the reply", () => retryReply(thread));
  const submit = async (typed: string) => {
    const scroll = spec ? specScroll : chatScroll;
    if (!spec && typed.trim() === "/compact" && draft.files.length === 0) {
      await draft.sending(async () => {
        const made = await api.compactChat(thread.id);
        setMessages([...messages, { id: made.id, role: made.role, parts: made.parts ?? [] }]);
      });
      return void scroll.scrollToBottom();
    }
    const steer = spec || replying;
    // Numbered here as the main process numbers it, to show as it's saved until the reply's in.
    const sent = steer ? typed : sentText(typed, thread.messages);
    await draft.sending(() => (steer ? onSendSpec : onSend)(sent, draft.files));
    void scroll.scrollToBottom();
    // Not files dropped while it was sending.
    draft.setFiles((current) => current.filter((f) => !draft.files.includes(f)));
    if (steer) return;
    // As saved: after what was sent while the reply went (stopped before it took those in).
    if (queued.length > 0) setMessages(savedLog(thread.messages));
    void sendMessage({ text: sent, files: draft.files });
  };
  const keepGoing = () => void draft.sending(() => onSendSpec(callText({ name: "keep going" }), [])).catch(() => {});
  const resume = <button type="button" className="pr-suggestion" data-kind="resume" disabled={draft.busy} onClick={keepGoing}><Play size={13} /><span className="label">Resume</span></button>;
  const onGitHub = () => void submit(TRY_AGAIN).catch(() => {});
  // Run from this chat's replies: what it printed comes back to it.
  const run = useMemo(() => onRun && ((command: string) => onRun(command, thread.id)), [onRun, thread.id]);
  const log = { thread, messages, requests, onAnswer, onRun: run, agentsRunning, waiting, answer, reply, pinned, thinking: replying && isThinking(answering), going: replying, onGitHub };
  return (
    <div className="thread" data-chat={thread.id} {...draft.dropProps}>
      {drawn.has("legacy") && <ChatPane scroll={chatScroll} chat={thread.id} worktree={thread.worktreePath} onOpenFile={onOpenFile} hidden={spec}><ChatLog {...log} /></ChatPane>}
      {drawn.has("spec") && (
        <ChatPane scroll={specScroll} chat={thread.id} worktree={thread.worktreePath} onOpenFile={onOpenFile} hidden={!spec}>
          <SpecView thread={thread} messages={messages} replying={replying} requests={requests} onAnswer={onAnswer} onSend={reply} />
          <Working replying={replying} reply={replying ? answering : undefined} since={since} requests={requests} agents={agentsRunning} />
        </ChatPane>
      )}
      <PinnedPlan part={pinned} hidden={spec} />
      {queued.length > 0 && (
        <div className="queued" hidden={spec}>
          <div className="queued-inner">{queued.map((m) => <MessageItem key={m.id} message={m} waiting={noWaiting} onAnswer={noAnswer} pinned={null} />)}</div>
        </div>
      )}
      <div className="thread-composer">
        <Composer
          {...draft.composer}
          placeholder={spec ? "Add to the spec" : "Reply"}
          onStop={replying ? () => void stop() : undefined}
          onBack={onBack}
          autoFocus={autoFocus}
          suggestion={resumable ? resume : suggestion}
          onSubmit={submit}
          trailing={<><ModelPicker value={thread.model ?? ""} onChange={onModelChange} onOpenSettings={onOpenSettings} /><PermissionPicker /></>}
        >
          <ModeSwitch spec={spec} onChange={onModeChange} />
        </Composer>
      </div>
    </div>
  );
}

/** The input box's text and files (dropped anywhere on the chat), and sending them: busy meanwhile, then why it failed, if it did. */
function useDraft() {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<FileUIPart[]>([]);
  const { dropProps, dragging } = useFileDrop((added) => setFiles((current) => [...current, ...added]), setError);
  const sending = async (send: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await send();
    } catch (err) {
      setError(errorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  };
  const remove = (file: FileUIPart) => setFiles((current) => current.filter((f) => f !== file));
  const composer = { text, onTextChange: setText, busy, error, onClearError: () => setError(null), files, onRemoveFile: remove, dropping: dragging };
  return { composer, busy, files, setFiles, dropProps, sending };
}

/** What waits on the user. A question or a secret answered still asks until its call has the answer, which comes apart from the request's going. */
function useWaiting(requests: UserRequest[], onAnswer: OnAnswer, onSendSpec: Send) {
  const [answered, setAnswered] = useState<ReadonlyMap<string, UserRequest>>(() => new Map());
  const waiting = useMemo(() => new Map([...answered, ...requests.map((r) => [r.id, r] as const)]), [requests, answered]);
  const { answer, reply } = useStableCallbacks({
    answer: (id: string, value: RequestAnswer) => {
      const request = waiting.get(id);
      if (request && request.kind !== "approval") setAnswered((all) => new Map(all).set(id, request));
      onAnswer(id, value);
    },
    reply: (said: string) => onSendSpec(said, []),
  });
  return { waiting, answer, reply };
}

/** Sent while the reply went and not taken in yet (it does between its steps): over the input box, until it is, or the reply ends. */
function useQueued(reply: UIMessage | undefined, saved: Thread["messages"]): UIMessage[] {
  return useMemo(() => {
    const meta = reply?.metadata;
    if (!isRecord(meta) || typeof meta.from !== "number") return [];
    const taken = new Set(reply?.parts.flatMap((part) => (part.type === "steering-message" ? [part.id] : [])));
    return savedLog(saved).slice(meta.from).filter((m) => m.role === "user" && !taken.has(m.id));
  }, [reply, saved]);
}

/** Replying, it's thinking: not while text streams in, or a tool or its compaction (Compacting) shows its own. */
function isThinking(reply: UIMessage | undefined): boolean {
  const last = reply?.parts.at(-1);
  if (last?.type === "data-compaction" && compactionShown(last.data) === "compacting") return false;
  return !(last?.type === "text" && last.text) && !(last && isToolUIPart(last) && running(last));
}

interface ChatLogProps extends Pick<ThreadViewProps, "thread" | "requests" | "onAnswer" | "onRun" | "agentsRunning"> {
  messages: UIMessage[];
  waiting: ReadonlyMap<string, UserRequest>;
  answer: OnAnswer;
  reply: Reply;
  pinned: Part | null;
  thinking: boolean;
  /** A reply's going: its last message, which alone may show Compacting. */
  going: boolean;
  /** GitHub connected from the chat (its last reply's push failed without it): the agent's told to try again. */
  onGitHub: () => void;
}

/** The chat: its messages, the requests none of them shows, and what's still going. */
function ChatLog({ thread, messages, requests, onAnswer, onRun, agentsRunning, waiting, answer, reply, pinned, thinking, going, onGitHub }: ChatLogProps) {
  const shown = (r: UserRequest) => messages.some((m) => m.parts.some((p) => isToolUIPart(p) && p.toolCallId === r.id));
  return (
    <>
      {thread.role === "reviewer" && <p className="reviewer-hint"><Search size={14} /> Reviewer agents run after other agents finish</p>}
      <MessageList messages={messages} waiting={waiting} onAnswer={answer} onReply={reply} onRun={onRun} pinned={pinned?.toolCallId ?? null} going={going} />
      {requests.filter((r) => !shown(r)).map((r) => <RequestCard key={r.id} request={r} onAnswer={onAnswer} />)}
      <GitHubWanted messages={messages} onConnected={onGitHub} />
      {thinking && <LoaderCircle size={16} className="spin reply-pending" />}
      {agentsRunning > 0 && <p className="agents-running"><LoaderCircle size={12} className="spin" />{subagentsRunning(agentsRunning)}</p>}
    </>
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

/**
 * A chat's scrolling: at its bottom as it grows, unless the user scrolls up; there before it's first drawn, once `ready`. The
 * library's first scroll, and its keeping up as the chat grows, come a frame late and wait while a mouse button is down (as it
 * is while a tab is pressed): this keeps up in the frame the chat changes, before the library's observer (made after this one)
 * looks. What the user opens or closes stays where it is: the chat keeps to its bottom only if it was there. While `hidden`,
 * neither looks: shown again, it's where it was, or at its bottom.
 */
export function useChatScroll(ready: boolean, hidden = false) {
  const { scrollRef, contentRef: stickTo, state, stopScroll, scrollToBottom } = useStickToBottom({ initial: "instant", resize: "instant" });
  const opened = useRef(false);
  /** The user opened or closed something in the chat, this frame or the last. */
  const toggled = useRef(false);
  const follow = useRef<ResizeObserver | null>(null);
  useEffect(() => {
    const scroll = scrollRef.current;
    const toggle = (event: MouseEvent) => {
      // What opens and closes in the chat, not a menu's button.
      if (!(event.target instanceof Element) || !event.target.closest("[aria-expanded]:not([aria-haspopup])")) return;
      toggled.current = true;
      requestAnimationFrame(() => requestAnimationFrame(() => (toggled.current = false)));
    };
    scroll?.addEventListener("click", toggle);
    return () => scroll?.removeEventListener("click", toggle);
  }, [scrollRef, hidden]); // `hidden`: a view's box is only there once it's first shown.
  const content = useRef<HTMLElement | null>(null);
  const hiddenNow = useRef(hidden);
  const follows = useCallback(() => {
    follow.current ??= new ResizeObserver(() => {
      const scroll = scrollRef.current;
      if (!scroll || selecting(scroll)) return;
      if (toggled.current && state.targetScrollTop - scroll.scrollTop > 1) return stopScroll();
      if (toggled.current && !state.isAtBottom) void scrollToBottom("instant");
      // At its bottom, or past where the library keeps it (a pixel short of the end), which it would scroll back to.
      if (state.isAtBottom || scroll.scrollTop > state.targetScrollTop) scrollQuietly(scroll, state.calculatedTargetScrollTop);
    });
    const shown = hiddenNow.current ? null : content.current;
    follow.current.disconnect();
    if (shown) follow.current.observe(shown);
    stickTo(shown);
  }, [scrollRef, state, stopScroll, scrollToBottom, stickTo]);
  const contentRef = useCallback(
    (element: HTMLElement | null) => {
      content.current = element;
      follows();
    },
    [follows],
  );
  useLayoutEffect(() => {
    if (hiddenNow.current === hidden) return;
    hiddenNow.current = hidden;
    follows();
  }, [hidden, follows]);
  // Its own box, which the library doesn't follow: made shorter or taller (the window, the input box), at its bottom, it stays there.
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || hidden) return;
    const resized = new ResizeObserver(() => {
      if (state.isAtBottom && !selecting(scroll)) scrollQuietly(scroll, state.calculatedTargetScrollTop);
    });
    resized.observe(scroll);
    return () => resized.disconnect();
  }, [scrollRef, hidden, state]);
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!ready || opened.current || !scroll) return;
    opened.current = true;
    scrollQuietly(scroll, state.calculatedTargetScrollTop);
  }, [ready, scrollRef, state, hidden]);
  return { scrollRef, contentRef, scrollToBottom };
}

/** A mouse button is down over a selection the chat moving would change (as the library sees it). */
let mouseDown = false;
document.addEventListener("mousedown", () => (mouseDown = true));
document.addEventListener("mouseup", () => (mouseDown = false));
document.addEventListener("click", () => (mouseDown = false));
function selecting(scroll: HTMLElement): boolean {
  const selection = mouseDown ? getSelection() : null;
  const within = selection?.rangeCount ? selection.getRangeAt(0).commonAncestorContainer : null;
  return !!within && (within.contains(scroll) || scroll.contains(within));
}

const noAnswer = () => {};
const noWaiting: ReadonlyMap<string, UserRequest> = new Map();

const withTodos = new WeakMap<UIMessage, boolean>();
/** Read once a message: a chat's messages stay the same objects as it grows. */
function hasTodo(m: UIMessage): boolean {
  const has = withTodos.get(m) ?? (m.role === "assistant" && m.parts.some((part) => isToolUIPart(part) && isTodo(part)));
  withTodos.set(m, has);
  return has;
}

/** The latest checklist, while it's the latest exchange's, to pin under the chat. */
export function pinnedTodo(messages: UIMessage[]): Part | null {
  for (const m of [...messages].reverse()) {
    if (m.role === "user") return null;
    for (const part of [...m.parts].reverse()) {
      if (part.type === "steering-message") return null;
      if (isToolUIPart(part) && isTodo(part)) return part;
    }
  }
  return null;
}

export function PinnedPlan({ part, hidden }: { part: Part | null; hidden?: boolean }) {
  return part && <div className="pinned-plan" hidden={hidden}><TodoList part={part} pinned /></div>;
}

interface ItemProps {
  message: UIMessage;
  waiting: ReadonlyMap<string, UserRequest>;
  onAnswer: OnAnswer;
  onReply?: Reply | undefined;
  onRun?: ((command: string) => void) | undefined;
  /** The checklist pinned under the chat (its call's ID): not drawn where it was written too. */
  pinned: string | null;
  /** Its reply still going: only then does a compaction being written show (Compacting); stopped, it's nothing. */
  going?: boolean | undefined;
}

export function MessageList({ messages, waiting = noWaiting, onAnswer = noAnswer, pinned = null, going = false, ...props }: Omit<Partial<ItemProps>, "message"> & { messages: UIMessage[] }) {
  const shown = messages.flatMap(steered);
  // Only messages with a checklist are told which is pinned, and only the last whether it's going: the others aren't drawn again when they change.
  return shown.map((m, i) => <MessageItem key={m.id} message={m} waiting={waiting} onAnswer={onAnswer} pinned={hasTodo(m) ? pinned : null} going={going && i === shown.length - 1} {...props} />);
}

/** A reply as the turns it was: messages the user added while it ran (spec mode's) where it took them in, between its steps. */
function steered(m: UIMessage): UIMessage[] {
  if (m.role !== "assistant" || !m.parts.some((part) => part.type === "steering-message")) return [m];
  const out: UIMessage[] = [];
  for (const part of m.parts) {
    const last = out.at(-1);
    if (part.type === "steering-message") out.push({ id: part.id, role: "user", parts: part.parts });
    else if (last?.role === "assistant") last.parts.push(part);
    else out.push({ ...m, id: `${m.id}-${out.length}`, parts: [part] });
  }
  return out;
}

/** As typed: its number (what the agent goes by) not shown, a task's name atop its first; files alone, with no words, no bubble. */
function UserMessage({ message: m }: { message: UIMessage }) {
  const files = m.parts.filter((part) => part.type === "file");
  const said = m.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
  const call = userCall(said);
  if (call.name === "report") return <AgentReport text={call.text} />;
  if (call.name === "terminal") return <TerminalRan text={call.text} />;
  const text = said.replace(/^\[(?:text )?\d+\] ?/, "");
  // The name typed for a task with its first message (savedLog's metadata).
  const title = isRecord(m.metadata) && typeof m.metadata.title === "string" ? m.metadata.title : null;
  return (
    <>
      {files.length > 0 && <div className="message-files">{files.map((file, i) => <FileChip key={i} file={file} />)}</div>}
      {(title || text) && <div className="message">{title && <strong className="message-title">{title}</strong>}{text}</div>}
    </>
  );
}

/**
 * An agent's report (main/agent/reports.ts: a branch's agent's to its Swarm Manager, a background agent's or command's to its
 * chat), the app's, not the user's: a line, a branch's agent named as its tab is (Agent 1…) and how its turn ended, which opens
 * to the rest.
 */
function AgentReport({ text }: { text: string }) {
  const state = useAppState();
  const [line = "", ...rest] = text.split("\n");
  const body = rest.join("\n").trim();
  // The agent, by its chat's link in the report ("- Chat: [Add the page](void-desktop://chat/…)").
  const agent = linkedChat(/\]\(([^)\s]+)\)/.exec(body)?.[1] ?? "");
  const { name, ended } = reportedAs(line);
  const tab = state && agent ? tabNameOf(state, agent) : null;
  return (
    <Fold className="agent-report" icon={Bot} title={`${tab ?? name} ${ended}`.trim()} body="agent-report-body">
      <Markdown text={body} />
    </Fold>
  );
}

/**
 * What a command the user ran from a reply printed (main/agent/reports.ts terminalRan), the app's, not the user's: a line,
 * "Ran npm test in the terminal" (its exit code too, if not 0), which opens to its output.
 */
function TerminalRan({ text }: { text: string }) {
  const [line = "", ...rest] = text.split("\n");
  return <Fold className="terminal-ran" icon={SquareTerminal} title={line.replace(/ \(exit code 0\)$/, "")} body="terminal-ran-body"><Markdown text={rest.join("\n").trim()} /></Fold>;
}

/**
 * Where the chat was compacted (docs/design.md, Compacted): while its summary's written, Compacting, a line as a running
 * tool's is (its reply `going`: stopped, nothing); then Compacted, which opens to the summary (an agent's that said none is
 * the line alone); dropped, or begun ahead and not yet gone on from, nothing.
 */
function Compacted({ data, going }: { data: unknown; going: boolean }) {
  const shown = compactionShown(data);
  const summary = isRecord(data) && typeof data.summary === "string" ? data.summary : null;
  if (shown === null || (shown === "compacting" && !going)) return null;
  if (shown === "compacting" || summary === null) {
    return (
      <div className="compacted">
        <div className="tool-call-head">
          {shown === "compacting" ? <LoaderCircle size={13} className="spin" /> : <FoldVertical size={13} />}
          <span className="tool-call-title">{shown === "compacting" ? "Compacting" : "Compacted"}</span>
        </div>
      </div>
    );
  }
  return (
    <Fold className="compacted" icon={FoldVertical} title="Compacted" body="compacted-summary">
      <Markdown text={summary} />
    </Fold>
  );
}

/** A tool call that's a line of its group (see partShown). */
const IN_GROUP = Symbol("in group");

/**
 * What a reply's part shows as on its own: text, what the agent told the user, a visual, a checklist (where the chat was
 * compacted, MessageItem's); IN_GROUP for another tool call, shown in its group of the calls in a row; nothing for steps and reasoning.
 */
function partShown(part: UIMessage["parts"][number], i: number, pinned: string | null, onRun: ItemProps["onRun"]): ReactNode | typeof IN_GROUP {
  if (!isToolUIPart(part)) {
    return part.type === "text" && part.text && <Markdown key={`text-${i}`} text={part.text} onRun={onRun} />;
  }
  const name = getToolName(part);
  const told = toldText(part);
  if (name === "tell_user" ? !told : part.toolCallId === pinned) return null;
  if (told) return <Markdown key={`told-${i}`} text={told} onRun={onRun} />;
  const { html } = inputOf(part);
  // A visual the agent drew, once it's all there (while it's written, its call's line).
  if (name === "show_widget" && typeof html === "string" && part.state !== "input-streaming" && part.state !== "output-error") return <Widget key={part.toolCallId} html={html} />;
  return isTodo(part) ? <TodoList key={part.toolCallId} part={part} /> : IN_GROUP;
}

const MessageItem = memo(function MessageItem({ message: m, waiting, onAnswer, onReply, onRun, pinned, going = false }: ItemProps) {
  if (m.role === "user") return <UserMessage message={m} />;
  const shown: ReactNode[] = [];
  let calls: Part[] = [];
  const show = (node?: ReactNode) => {
    const first = calls.at(0);
    if (first) shown.push(<ToolGroup key={first.toolCallId} calls={calls} waiting={waiting} onAnswer={onAnswer} onReply={onReply} />);
    calls = [];
    if (node) shown.push(node);
  };
  for (const [i, part] of m.parts.entries()) {
    const node = part.type === "data-compaction" ? <Compacted key={`compaction-${i}`} data={part.data} going={going} /> : partShown(part, i, pinned, onRun);
    if (node === IN_GROUP && isToolUIPart(part)) calls.push(part);
    else if (node !== IN_GROUP && node) show(node);
  }
  show();
  // Nothing to show yet (a reply just begun): no box, whose gap would move what's under it.
  return shown.length > 0 ? <div className="reply">{shown}</div> : null;
});
