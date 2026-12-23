import { Merge } from "lucide-react";
import type { AskOf } from "./Asks";
import { Shell } from "./AskShell";
import { movedUnder } from "./MovePreview";
import { SessionIcon } from "./stateIcons";

/**
 * A new session an agent proposes under its own (propose_session), or another of the user's it proposes moving there
 * (propose_session_move), as a plugin's proposal is (docs/design.md, Asks): its icon and question, a line that names both
 * sessions (`--text-sm`, `--muted`; the user's words, Dec 23), the agent's reason, and a new session's first message as it'll
 * be sent (Code). Start or Move first, then Skip; no default submit: only a click on it starts or moves one.
 */
export function ProposalStep({ ask, count, onDone }: { ask: AskOf<"session"> | AskOf<"merge">; count: string | null; onDone: () => void }) {
  const answer = (yes: boolean) => {
    ask.answer(yes || null);
    onDone();
  };
  const session = ask.kind === "session";
  const verb = session ? "Start" : "Move";
  const buttons = (
    <>
      <button type="button" className="button primary" onClick={() => answer(true)}>{verb}</button>
      <button type="button" className="button" onClick={() => answer(false)}>Skip</button>
    </>
  );
  const title = (
    <span className="asks-plugin-title">
      {session ? <SessionIcon size={16} className="asks-proposal-icon" /> : <Merge size={16} className="asks-proposal-icon" />}
      <span>{`${verb} “${ask.title}” under this session?`}</span>
    </span>
  );
  const what = session ? `Start a new session “${ask.title}” under “${ask.into}”?` : movedUnder(ask, ask.chats - 1, { title: ask.into });
  return (
    <Shell about={ask.about} title={title} count={count} buttons={buttons}>
      <div className="asks-plugin">
        <span className="asks-plugin-source">{what}</span>
        <span>{ask.reason}</span>
        {session && <pre className="code asks-input">{ask.prompt}</pre>}
      </div>
    </Shell>
  );
}
