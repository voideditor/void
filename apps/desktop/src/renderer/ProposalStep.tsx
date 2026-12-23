import { Merge } from "lucide-react";
import type { AskOf } from "./Asks";
import { Shell } from "./AskShell";
import { SessionIcon } from "./stateIcons";

/**
 * A new session an agent proposes (propose_session: a new tab here), or another of the user's it proposes merging into its own
 * (propose_session_merge), as a plugin's proposal is (docs/design.md, Asks): its icon and question, a line of what it'd be
 * (`--text-sm`, `--muted`), the agent's reason, and a new session's first message as it'll be sent (Code). Start or Merge first,
 * then Skip; no default submit: only a click on it starts or merges one.
 */
export function ProposalStep({ ask, count, onDone }: { ask: AskOf<"session"> | AskOf<"merge">; count: string | null; onDone: () => void }) {
  const answer = (yes: boolean) => {
    ask.answer(yes || null);
    onDone();
  };
  const session = ask.kind === "session";
  const buttons = (
    <>
      <button type="button" className="button primary" onClick={() => answer(true)}>{session ? "Start" : "Merge"}</button>
      <button type="button" className="button" onClick={() => answer(false)}>Skip</button>
    </>
  );
  const title = (
    <span className="asks-plugin-title">
      {session ? <SessionIcon size={16} className="asks-proposal-icon" /> : <Merge size={16} className="asks-proposal-icon" />}
      <span>{session ? `Start “${ask.title}”?` : `Merge “${ask.title}” into this session?`}</span>
    </span>
  );
  const what = session ? "A new tab here" : `Its ${ask.chats === 1 ? "chat becomes a tab" : `${ask.chats} chats become tabs`} here`;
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
