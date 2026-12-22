import { ChevronRight, FoldVertical, LoaderCircle, MessagesSquare, Search, Sparkles, SquareTerminal, type LucideIcon } from "lucide-react";
import { Collapsible } from "radix-ui";
import { useContext, useId, useState, type ReactNode } from "react";
import { linkedChat } from "../shared/chatLinks";
import { compactionShown } from "../shared/compacting";
import { reportBody, reportedAs } from "../shared/reports";
import { fieldsOf } from "../shared/messages";
import { ChatButton, ChatOf, Markdown } from "./Markdown";
import { MenuOn } from "./RightClickMenu";
import { Caret } from "./ui/Caret";
import { useAppState } from "./queries";
import { tabNameOf } from "./shell";
import { agentLabel, CallIcon, commandPreview, inputOf, isRecord, menuOf, running, WorkLinks, type Part } from "./ToolCall";

export const chevron = <ChevronRight size={12} className="tool-call-chevron" />;

/** A line that opens to what's under it: a checklist's steps, what a compacted chat was, an agent's report. */
export function Fold({ className, icon: Icon, title, open = false, body, children }: { className: string; icon: LucideIcon; title: string; open?: boolean; body?: string; children: ReactNode }) {
  return (
    <Collapsible.Root className={className} defaultOpen={open}>
      <Collapsible.Trigger className="tool-call-head">
        <Icon size={13} />
        <span className="tool-call-title">{title}</span>
        {chevron}
      </Collapsible.Trigger>
      <Collapsible.Content className={body}>{children}</Collapsible.Content>
    </Collapsible.Root>
  );
}

/** Commands and reviews have their own icons. Agent reports use sparkles. */
function iconOf(line: string): LucideIcon {
  if (line.startsWith("Background command")) return SquareTerminal;
  return /^Review(?:ers| bots) finished$/.test(line) ? Search : Sparkles;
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
  const icon = iconOf(line);
  if (address?.index === 0 && icon === Sparkles) {
    const id = address[2] ?? linkedChat(address[1] ?? "");
    if (id) return <AgentLine id={id} name={name} ended={ended} text={reportBody(body)} icon={icon} />;
  }
  const command = /^Background command "(.+)" (.+)$/.exec(line);
  const title = command?.[1] ? `${commandPreview(command[1])} ${command[2]}` : `${shownName(name)} ${ended}`.trim();
  return (
    <Fold className="agent-report" icon={icon} title={title} body="agent-report-body">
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
  if (local && state) return <ChatButton chat={id} cut>{tabNameOf(state, id) ?? agentLabel(name || local.title)}</ChatButton>;
  const work = chat ? state?.work[chat]?.find((w) => w.kind === "agent" && w.id === id) : undefined;
  if (work && links) return <button type="button" className="chat-link link label" onClick={() => links.open(id)}>{work.title}</button>;
  return <bdi className="label">{agentLabel(name)}</bdi>;
}

function delivery(part: Part | undefined, ended: string) {
  if (!part) return { busy: false, failed: false, action: ended };
  if (running(part)) return { busy: true, failed: false, action: "Messaging" };
  const failed = part.state !== "output-available";
  return { busy: false, failed, action: failed ? "Couldn’t message" : "Messaged" };
}

/** One disclosure in both directions. The name alone opens the other chat or its Background card. */
export function AgentLine({ id, name, text, ended = "says", open = false, part, icon = Sparkles }: AgentLineProps) {
  const [expanded, setExpanded] = useState(open);
  const label = useId();
  const { busy, failed, action } = delivery(part, ended);
  const toggle = text ? <button type="button" className="chat-message-toggle label" aria-labelledby={label} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{action}</button> : <span>{action}</span>;
  const link = <AgentName id={id} name={name} />;
  const row = (
    <div className={part ? "tool-call agent-message" : "agent-report"}>
      <div className="tool-call-head chat-message-head">
        <CallIcon icon={icon} failed={failed} busy={busy && icon !== Sparkles} />
        <span className="tool-call-title chat-message-route" id={label}>{part ? <>{toggle} {link}</> : <>{link} {toggle}</>}</span>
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
    <Fold className="terminal-ran" icon={SquareTerminal} title={command ? title.replace(command, () => commandPreview(command)) : title} body="terminal-ran-body">
      {command && <pre className="tool-call-output">{command}</pre>}
      <Markdown text={rest.join("\n").trim()} />
    </Fold>
  );
}

/**
 * Where the chat was compacted (docs/design.md, Compacted): while its summary's written, Compacting, a line as a running
 * tool's is (its reply `going`: stopped, nothing); then Compacted, which opens to the summary (an agent's that said none is
 * the line alone); dropped, or begun ahead and not yet gone on from, nothing.
 */
export function Compacted({ data, going }: { data: unknown; going: boolean }) {
  const shown = compactionShown(data);
  if (shown === null || (shown === "compacting" && !going)) return null;
  const { summary } = fieldsOf(data);
  if (shown === "compacting" || typeof summary !== "string") {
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
