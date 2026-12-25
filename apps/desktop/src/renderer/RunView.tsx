import { useQuery } from "@tanstack/react-query";
import { CircleCheck, CircleX, LoaderCircle } from "lucide-react";
import { isToolUIPart, type UIMessage } from "ai";
import type { ReactNode } from "react";
import type { WorkItem } from "../shared/types";
import { api } from "./api";
import { InitialChatTop, useChatScroll } from "./chatScroll";
import { CommandTerminal } from "./CommandTerminal";
import { useShown } from "./kept";
import { ActivityDot, IconIn, InterruptedIcon } from "./stateIcons";
import { elapsed, Stopwatch } from "./Stopwatch";
import { ChatPane, MessageList } from "./ThreadView";
import { Tip } from "./Tip";

type OpenFile = (file: string, line: number | null) => void;
const AT_TOP = { top: 0 };

/**
 * A run's page in the side column's Background tab (docs/design.md, A run): a background agent's or a review's, only to read, as a
 * chat with no input box: its line (how it stands, how long), then what it did, kept at its bottom as it grows (a
 * review's, `fromTop`, at its top: read from its start); quiet (Page loading) till it's read. A background command's is its
 * terminal instead (WorkView).
 */
export function RunView({ head, cwd, onOpenFile, loading, fromTop = false, children }: { head?: ReactNode; cwd: string | null; onOpenFile: OpenFile; loading: boolean; fromTop?: boolean; children: ReactNode }) {
  const scroll = useChatScroll(!loading, fromTop);
  return (
    <div className="thread run-view">
      <ChatPane scroll={scroll} worktree={cwd} onOpenFile={onOpenFile}>
        {head !== undefined && <div className="run-head">{head}</div>}
        <InitialChatTop.Provider value={fromTop ? AT_TOP : undefined}>{children}</InitialChatTop.Provider>
      </ChatPane>
      {loading && (
        <div className="page-loading" role="status" aria-label="Reading it">
          <LoaderCircle size={14} className="spin" />
        </div>
      )}
    </div>
  );
}

/** How it stands, in words: at it; or, ended, done, stopped, failed, or (a command) the code it exited with. */
function standing(item: WorkItem): string {
  if (item.endedAt === null) return item.kind === "agent" ? "Working" : "Running";
  if (item.interrupted) return "Interrupted";
  if (item.stopped) return "Stopped";
  if (item.exitCode === 0) return "Done";
  return item.kind === "agent" ? "Failed" : `Exited with ${item.exitCode ?? "?"}`;
}

/**
 * A background run's state in its row and on its page, changing in place (IconIn). Keep the words (including a command's
 * exit code) in the tooltip. At it, the at-work dot a session's row has (the user's call, Dec 22: "can we use the same
 * pulsing loader for in-progress items that we use in the left sidebar"), gone at once as it ends.
 */
export function StateIcon({ item }: { item: WorkItem }) {
  const label = standing(item);
  return (
    <Tip label={label}>
      <IconIn className="state-icon" role="img" aria-label={label} {...runState(item)} />
    </Tip>
  );
}

/** A run's state's icon, and what it shows (IconIn's `shows`): at it, interrupted, done, or failed or stopped. */
function runState(item: WorkItem): { shows: string; icon: ReactNode } {
  if (item.endedAt === null) return { shows: "running", icon: <ActivityDot activity="running" /> };
  if (item.interrupted) return { shows: "interrupted", icon: <InterruptedIcon /> };
  if (item.exitCode === 0 && !item.stopped) return { shows: "done", icon: <CircleCheck size={14} className="run-state" data-ok="true" aria-hidden /> };
  return { shows: "failed", icon: <CircleX size={14} className="run-state" data-ok="false" aria-hidden /> };
}

/** Under the crumb: how long, then its state, rightmost as every status is (Stop is on its row, in the Background tab's list). */
function WorkHead({ item }: { item: WorkItem }) {
  const going = item.endedAt === null;
  return (
    <>
      {going ? <Stopwatch since={item.startedAt} className="list-time" /> : <span className="list-time">{elapsed((item.endedAt ?? item.startedAt) - item.startedAt)}</span>}
      <StateIcon item={item} />
    </>
  );
}

/** A background agent's reply once it's ended: a call it was still making then, ended too (stopped, or cut off by its failing), so nothing in it turns. */
function settled(log: UIMessage, item: WorkItem): UIMessage {
  if (item.endedAt === null) return log;
  const errorText = item.stopped ? standing(item) + "." : "It didn't finish.";
  const parts = log.parts.map((part): UIMessage["parts"][number] => (isToolUIPart(part) && (part.state === "input-streaming" || part.state === "input-available") ? { ...part, state: "output-error", input: part.input, errorText } : part));
  return { ...log, parts };
}

/**
 * A background agent's or command's page: its chat (what it was asked, its turns, the one going as it's written), read each
 * second while it goes; or its terminal (read four times a second).
 */
export function WorkView({ chat, id, cwd, onOpenFile }: { chat: string; id: string; cwd: string | null; onOpenFile: OpenFile }) {
  const { data } = useQuery({
    queryKey: ["task-log", chat, id],
    queryFn: () => api.taskLog(chat, id),
    // Not while it's kept out of sight (its tab's), till it's shown again.
    enabled: useShown(),
    refetchInterval: (query) => {
      const item = query.state.data?.item;
      return item?.endedAt === null && (item.kind === "command" ? 250 : 1000);
    },
  });
  // Its task's gone (a link from before the app restarted): nothing to show.
  if (data === null) return null;
  if (data?.item.kind === "command") {
    return (
      <div className="run-view command-run">
        <div className="run-head">
          <WorkHead item={data.item} />
        </div>
        {/* The whole command after its prompt, as a terminal echoes it (the user's call, Dec 22: "even when i expand its just
            showing the first 2 letters which i am pretty certain is just wrong"); its row and crumb keep its program. */}
        <CommandTerminal command={data.item.title} output={data.output} />
      </div>
    );
  }
  // Its chat (agent/agents.ts), its last reply settled once it's ended; or, from before agents were chats, its one reply.
  const turns = data?.chat?.map((m, i, all) => (i === all.length - 1 && m.role === "assistant" ? settled(m, data.item) : m));
  return (
    <RunView head={data && <WorkHead item={data.item} />} cwd={cwd} onOpenFile={onOpenFile} loading={data === undefined}>
      {turns ? <MessageList messages={turns} /> : data?.log && <MessageList messages={[settled(data.log, data.item)]} />}
    </RunView>
  );
}
