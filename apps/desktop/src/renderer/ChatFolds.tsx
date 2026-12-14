import clsx from "clsx";
import { ChevronRight, FoldVertical, LoaderCircle, SquareTerminal, type LucideIcon } from "lucide-react";
import { Collapsible } from "radix-ui";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { linkedChat } from "../shared/chatLinks";
import { compactionShown } from "../shared/compacting";
import { reportedAs } from "../shared/reports";
import { Markdown } from "./Markdown";
import { useAppState } from "./queries";
import { tabNameOf } from "./shell";
import { BotIcon as Bot } from "./stateIcons";
import { isRecord } from "./ToolCall";

// What folds in a chat: a line that opens to the rest (an agent's report, a command's output, a compaction, a checklist), and a
// message past ten lines.

const chevron = <ChevronRight size={12} className="tool-call-chevron" />;

/** A line that opens to what's under it: a checklist's steps (the one pinned under the chat open at first), what a compacted chat was. */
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

/**
 * Its words in their bubble; past ten lines, folded there as Claude's are, fading out into the bubble, See more under them
 * opening it all, See less folding it again. Measured before it's drawn, so it never shows unfolded first.
 */
export function MessageText({ title, text }: { title: string | null; text: string }) {
  const words = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = words.current;
    if (!el || open) return;
    const long = () => el.scrollHeight > el.clientHeight + 1;
    setLong(long());
    // Shown later (a kept chat shown again) or resized: measured again before that frame's drawn, never a frame after.
    const observer = new ResizeObserver(() => flushSync(() => setLong(long())));
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, title, open]);
  return (
    <div className={clsx("message", long && "long", open && "open")}>
      <div ref={words} className="message-text">
        {title && <strong className="message-title">{title}</strong>}
        {text}
      </div>
      {long && (
        <button type="button" className="button ghost small message-more" onClick={() => setOpen(!open)}>
          {open ? "See less" : "See more"}
        </button>
      )}
    </div>
  );
}

/**
 * An agent's report (main/agent/reports.ts: a branch's agent's to its Swarm Manager, a background agent's or command's to its
 * chat), the app's, not the user's: a line, a branch's agent named as its tab is (Agent 1…) and how its turn ended, which opens
 * to the rest.
 */
export function AgentReport({ text }: { text: string }) {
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
export function TerminalRan({ text }: { text: string }) {
  const [line = "", ...rest] = text.split("\n");
  return <Fold className="terminal-ran" icon={SquareTerminal} title={line.replace(/ \(exit code 0\)$/, "")} body="terminal-ran-body"><Markdown text={rest.join("\n").trim()} /></Fold>;
}

/**
 * Where the chat was compacted (docs/design.md, Compacted): while its summary's written, Compacting, a line as a running
 * tool's is (its reply `going`: stopped, nothing); then Compacted, which opens to the summary (an agent's that said none is
 * the line alone); dropped, or begun ahead and not yet gone on from, nothing.
 */
export function Compacted({ data, going }: { data: unknown; going: boolean }) {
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
