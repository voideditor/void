import { ArrowUpRight, ChevronRight, LoaderCircle, MessagesSquare, Sparkles, type LucideIcon } from "lucide-react";
import { Collapsible } from "radix-ui";
import { useContext, useId, useState, type ReactNode } from "react";
import { linkedChat } from "../shared/chatLinks";
import { CUT, ENDED, FORKED, MOVED, reportBody, reportedAs, SAYS, THIS_CHAT } from "../shared/reports";
import { fieldsOf } from "../shared/messages";
import { ChatButton, ChatOf, Markdown } from "./Markdown";
import { MenuOn } from "./RightClickMenu";
import { Caret } from "./ui/Caret";
import { useAppState } from "./queries";
import { agentLabel, CallState, commandPreview, inputOf, isRecord, menuOf, running, WorkLinks, type Part } from "./ToolCall";

export const chevron = <ChevronRight size={12} className="tool-call-chevron" />;

/**
 * A line that opens to what's under it: a checklist's steps, what a compacted chat was, an agent's report. Its words first, no
 * icon before them; `end`, how it ended, after them, its caret last.
 */
export function Fold({ className, title, end, open = false, body, children }: { className: string; title: string; end?: string | undefined; open?: boolean; body?: string; children: ReactNode }) {
  return (
    <Collapsible.Root className={className} defaultOpen={open}>
      <Collapsible.Trigger className="tool-call-head">
        <span className="tool-call-title">{title}</span>
        {end && <span className="tool-call-end">{end}</span>}
        {chevron}
      </Collapsible.Trigger>
      <Collapsible.Content className={body}>{children}</Collapsible.Content>
    </Collapsible.Root>
  );
}

/** A report's name as shown: "Review bots" for an earlier version's "Reviewers" too (the user's call, Dec 17: never "Reviewer"). */
const shownName = (name: string) => (name === "Reviewers" ? "Review bots" : name);

/**
 * An agent's, a command's or the review bots' report, the app's, not the user's. Only its header carries routing data: a
 * link in the answer is never the sender.
 */
export function AgentReport({ line, body }: { line: string; body: string }) {
  const { name, ended } = reportedAs(line);
  const address = /^- (?:Chat: .*?\]\(([^)\s]+)\)|Id: (\S+))$/m.exec(body);
  const command = /^Background command "(.+)" (.+)$/.exec(line);
  if (address?.index === 0 && !command && !REVIEWS.test(name)) {
    const id = address[2] ?? linkedChat(address[1] ?? "");
    if (id) return <AgentLine id={id} name={name} ended={ended} text={reportBody(body)} />;
  }
  const { title, end } = reportWords(line, name, ended);
  return (
    <Fold className="agent-report" title={title} end={end} body="agent-report-body">
      {command && <pre className="tool-call-output">{command[1]}</pre>}
      <Markdown text={body} />
    </Fold>
  );
}

interface AgentLineProps {
  id: string;
  name: string;
  text: string;
  ended?: string;
  open?: boolean;
  part?: Part;
  icon?: LucideIcon;
}

function AgentName({ id, name }: Pick<AgentLineProps, "id" | "name">) {
  const state = useAppState();
  const chat = useContext(ChatOf);
  const links = useContext(WorkLinks);
  const local = state?.threads.find((t) => t.id === id);
  // A chat here by its name as it is now (a tab's, its session's: never its place).
  if (local) return <ChatButton chat={id} cut>{local.title}</ChatButton>;
  const work = chat ? state?.work[chat]?.find((w) => w.kind === "agent" && w.id === id) : undefined;
  if (work && links) {
    return (
      <button type="button" className="chat-link link cut" onClick={() => links.open(id)}>
        <span className="label">{work.title}</span>
        <ArrowUpRight size={12} className="away" aria-hidden />
      </button>
    );
  }
  return <bdi className="label">{agentLabel(name)}</bdi>;
}

/** The review bots' report's name, an earlier version's too. */
const REVIEWS = /^Review(?:ers| bots)$/;

/**
 * How an agent's turn ended other than by finishing, at its line's end, a word or two (the user's calls, Dec 22: a line starts
 * with what happened, "Received a message from Agent 1"; how it ended at the row's end: "failed", "stopped").
 */
const ENDS: Partial<Record<string, string>> = {
  [ENDED.failed]: "failed", [ENDED.waiting]: "waiting on you", [ENDED.working]: "working",
  [CUT.user]: "stopped", [CUT.archived]: "archived", [CUT.deleted]: "deleted", [CUT.quit]: "cut off",
};

/**
 * A report with no chat to link, what happened first (the user's call, Dec 22: "dont start with a link or number or icon;
 * instead start with an action word"): a command's, "Ran npm test in the background", how it ended after it ("stopped", "exit
 * code 1"); the review bots', "Received reviews from the review bots"; an agent's, "Received the result from Fix the tests" and
 * how its turn ended.
 */
function reportWords(line: string, name: string, ended: string): { title: string; end?: string | undefined } {
  const [, command, how = ""] = /^Background command "([\s\S]+)" (.+)$/.exec(line) ?? [];
  if (command) {
    const end = how.replace(/^finished(?: \(exit code 0\))?$/, "").replace(/^was /, "").replace(/^finished \((exit code \d+)\)$/, "$1").replace(/^failed \((exit code \d+)\)$/, "failed, $1");
    return { title: `Ran ${commandPreview(command)} in the background`, end: end || undefined };
  }
  if (REVIEWS.test(name)) return { title: "Received reviews from the review bots" };
  // CI an agent waited on (main/agent/checks.ts), its line whole: "Checks on #12 finished: 17 passed, 1 failed".
  // A move of this chat's own (main/sessionMoves.ts), its line whole too: "This chat joined “Fix totals”".
  if (line.startsWith("Checks on ") || line.startsWith(THIS_CHAT)) return { title: line };
  const did = ended === SAYS ? "Received a message from" : "Received the result from";
  return { title: `${did} ${shownName(name).replace(/^Background agent /, "")}`, end: ENDS[ended] };
}

/** A chat that came under this one, or left it: its name, then that, a sentence ("Fix the login page joined"), never a result received. */
const moved = (ended: string) => ended === MOVED.joined || ended === MOVED.left;

/**
 * What happened, first: a message received ("says"), or the result of an agent's turn; sent, as it went. A new tab's first line,
 * where its files came from (main/agent/agentTools.ts forkLine; the user's call, Dec 25: "Forked worktree from main agent").
 */
function delivery(part: Part | undefined, ended: string): { busy: boolean; failed: boolean; action: string; end?: string | undefined; whoFirst?: boolean } {
  if (!part && moved(ended)) return { busy: false, failed: false, action: ended, whoFirst: true };
  if (!part && ended === FORKED) return { busy: false, failed: false, action: "Forked worktree from" };
  if (!part) return { busy: false, failed: false, action: ended === SAYS ? "Received a message from" : "Received the result from", end: ENDS[ended] };
  if (running(part)) return { busy: true, failed: false, action: "Messaging" };
  const failed = part.state !== "output-available";
  return { busy: false, failed, action: failed ? "Couldn’t message" : "Messaged" };
}

/** An agent's line's words: what happened, then who; a move, who, then what (`whoFirst`: "Fix the login page joined"). */
const Route = ({ id, did, who, whoFirst }: { id: string; did: ReactNode; who: ReactNode; whoFirst: boolean | undefined }) => (
  <span className="tool-call-title chat-message-route" id={id}>{whoFirst ? <>{who} {did}</> : <>{did} {who}</>}</span>
);

/** One disclosure in both directions: what happened, then who. The name alone opens the other chat or its Background card. */
export function AgentLine({ id, name, text, ended = SAYS, open = false, part, icon = Sparkles }: AgentLineProps) {
  const [expanded, setExpanded] = useState(open);
  const label = useId();
  const { busy, failed, action, end, whoFirst } = delivery(part, ended);
  const toggle = text ? <button type="button" className="chat-message-toggle label" aria-labelledby={label} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{action}</button> : <span>{action}</span>;
  const row = (
    <div className={part ? "tool-call agent-message" : "agent-report"}>
      <div className="tool-call-head chat-message-head">
        <Route id={label} did={toggle} who={<AgentName id={id} name={name} />} whoFirst={whoFirst} />
        <CallState failed={failed} busy={busy && icon !== Sparkles} />
        {end && <span className="tool-call-end">{end}</span>}
        {text && <Caret open={expanded} />}
      </div>
      {expanded && text && <div className="chat-message-details agent-message-body"><Markdown text={text} /></div>}
      {part?.state === "output-error" && <p className="tool-call-error">{part.errorText}</p>}
    </div>
  );
  return part ? <MenuOn entries={() => menuOf(part)}>{row}</MenuOn> : row;
}

export function agentMessage(metadata: unknown, text: string) {
  const from = isRecord(metadata) && metadata.fromAgent;
  if (!isRecord(from) || typeof from.name !== "string" || typeof from.id !== "string") return null;
  return <AgentLine id={from.id} name={from.name} text={text} open={!!from.assignment} />;
}

/** Older calls have only the recipient's id in their input. New calls also save a display name. */
export function SentToAgent({ part, parent, background = false }: { part: Part; parent: boolean; background?: boolean }) {
  const state = useAppState();
  const chat = useContext(ChatOf);
  const input = inputOf(part);
  const out = fieldsOf(part.output);
  const target = parent ? state?.threads.find((t) => t.id === chat)?.parentId : input.agent ?? input.branch;
  const key = out.id ?? target;
  const id = typeof key === "string" ? key : "";
  const fallback = agentLabel(id) === "agent" ? "" : id;
  const name = typeof out.name === "string" ? out.name : fallback;
  const text = input.message ?? [input.blocker, input.needed].filter(Boolean).join("\n\n");
  return <AgentLine part={part} icon={background ? Sparkles : MessagesSquare} id={id} name={parent ? "Main" : name} text={typeof text === "string" ? text : ""} />;
}

/**
 * What a command the user ran from a reply printed (main/agent/reports.ts terminalRan), the app's, not the user's: a line,
 * "Ran npm in the terminal" (its exit code too, if not 0), which opens to the command and its output.
 */
export function TerminalRan({ text }: { text: string }) {
  const [line = "", ...rest] = text.split("\n");
  const command = /^Ran (.+) in the terminal/.exec(line)?.[1];
  const title = line.replace(/ \(exit code 0\)$/, "");
  return (
    <Fold className="terminal-ran" title={command ? title.replace(command, () => commandPreview(command)) : title} body="terminal-ran-body">
      {command && <pre className="tool-call-output">{command}</pre>}
      <Markdown text={rest.join("\n").trim()} />
    </Fold>
  );
}

/** Only the live indicator stands alone. A completed compaction can open to its summary inside a tool group. */
export function Compacted({ data, compacting = false }: { data?: unknown; compacting?: boolean }) {
  const { summary } = fieldsOf(data);
  if (compacting || typeof summary !== "string") {
    return (
      <div className={compacting ? "compacted" : "tool-call compacted"}>
        <div className="tool-call-head">
          <span className="tool-call-title">{compacting ? "Compacting" : "Compacted"}</span>
          {compacting && <LoaderCircle size={13} className="spin" />}
        </div>
      </div>
    );
  }
  return (
    <Fold className="tool-call compacted" title="Compacted" body="compacted-summary">
      <Markdown text={summary} />
    </Fold>
  );
}
