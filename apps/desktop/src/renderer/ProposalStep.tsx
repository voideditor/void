import { Merge } from "lucide-react";
import type { AskOf } from "./Asks";
import { Shell } from "./AskShell";
import { SessionIcon } from "./stateIcons";

/**
 * A new session an agent proposes (propose_session: a new tab here), or another of the user's it proposes moving under its own
 * (propose_session_merge), as a plugin's proposal is (docs/design.md, Asks): its icon and question, a line of what it'd be
 * (`--text-sm`, `--muted`; a move's only if the other session has tabs), the agent's reason, and a new session's first
 * message as it'll be sent (Code). Start or Move first, then Skip; no default submit: only a click on it starts or moves one.
 */
export function ProposalStep({ ask, count, onDone }: { ask: AskOf<"session"> | AskOf<"merge">; count: string | null; onDone: () => void }) {
  const answer = (yes: boolean) => {
    ask.answer(yes || null);
    onDone();
  };
  const session = ask.kind === "session";
  const buttons = (
    <>
      <button type="button" className="button primary" onClick={() => answer(true)}>{session ? "Start" : "Move"}</button>
      <button type="button" className="button" onClick={() => answer(false)}>Skip</button>
    </>
  );
  const title = (
    <span className="asks-plugin-title">
      {session ? <SessionIcon size={16} className="asks-proposal-icon" /> : <Merge size={16} className="asks-proposal-icon" />}
      <span>{session ? `Start “${ask.title}”?` : `Move “${ask.title}” under this session?`}</span>
    </span>
  );
  // The user's words (Dec 23), said only when there's more than its own chat to move.
  let what: string | null = "A new tab here";
  if (!session) what = ask.chats > 1 ? "We'll move the session and its children to all be nested under this one." : null;
  return (
    <Shell about={ask.about} title={title} count={count} buttons={buttons}>
      <div className="asks-plugin">
        {what && <span className="asks-plugin-source">{what}</span>}
        <span>{ask.reason}</span>
        {session && <pre className="code asks-input">{ask.prompt}</pre>}
      </div>
    </Shell>
  );
}
