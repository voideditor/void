import { Bot, FoldVertical, LoaderCircle, Search, Sparkles, SquareTerminal, type LucideIcon } from "lucide-react";
import { linkedChat } from "../shared/chatLinks";
import { compactionShown } from "../shared/compacting";
import { reportedAs } from "../shared/reports";
import { Markdown } from "./Markdown";
import { useAppState } from "./queries";
import { tabNameOf } from "./shell";
import { Fold, isRecord } from "./ToolCall";

/* The app's own lines in a chat (not the user's, nor its agent's): an agent's report, what a command run from a reply printed, and where the chat was compacted. */

/** A report's icon, by whose it is: a background command's, a background agent's (lucide's plain `Bot`), the review bots' (Reviewers' before Dec 17), or a branch's agent's. */
function iconOf(line: string): LucideIcon {
  if (line.startsWith("Background command")) return SquareTerminal;
  if (line.startsWith("Background agent")) return Bot;
  return /^Review(?:ers| bots) finished$/.test(line) ? Search : Sparkles;
}

/** A report's name as shown: "Review bots" for an earlier version's "Reviewers" too (the user's call, Dec 17: never "Reviewer"). */
const shownName = (name: string) => (name === "Reviewers" ? "Review bots" : name);

/**
 * An agent's report (main/agent/reports.ts: a branch's agent's to its Main agent, a background agent's or command's to its
 * chat), the app's, not the user's: a line, its icon (a background agent's, lucide's plain Bot; a branch's agent's, Sparkles; a command's, its terminal; its reviewers' verdicts,
 * their magnifier: reviewAsks.ts), a branch's agent named as its tab is (Agent 1…) and how its turn ended, which opens to the rest.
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
    <Fold className="agent-report" icon={iconOf(line)} title={`${tab ?? shownName(name)} ${ended}`.trim()} body="agent-report-body">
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
