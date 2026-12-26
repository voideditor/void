import { Zap } from "lucide-react";
import { ruleText } from "../shared/triggers";
import type { AskOf } from "./Asks";
import { Shell } from "./AskShell";
import { BotIcon } from "./stateIcons";
import { triggerText } from "./Triggers";

/**
 * A trigger an agent proposes for its session (propose_trigger), or a change to one of its project's PR bots, or a new one
 * (propose_pr_bot_edit), as a session's proposal is (ProposalStep; docs/design.md, Asks): its icon and question, what it'd be, the agent's reason, and the
 * words it'd have. Skip, then Add or Save, the main one last; no default submit: only a click on it changes anything.
 */
export function ChangeStep({ ask, onDone }: { ask: AskOf<"trigger"> | AskOf<"pr-bot">; onDone: () => void }) {
  const answer = (yes: boolean) => {
    ask.answer(yes || null);
    onDone();
  };
  const isNew = ask.kind === "trigger" || ask.bot === null;
  const buttons = (
    <>
      <button type="button" className="button" onClick={() => answer(false)}>Skip</button>
      <button type="button" className="button primary" onClick={() => answer(true)}>{isNew ? "Add" : "Save"}</button>
    </>
  );
  const { title, what, words } = ask.kind === "trigger" ? triggerSaid(ask) : botSaid(ask);
  return (
    <Shell
      what="Permission"
      about={ask.about}
      title={
        <span className="asks-plugin-title">
          {ask.kind === "trigger" ? <Zap size={16} className="asks-proposal-icon" /> : <BotIcon size={16} className="asks-proposal-icon" />}
          <span>{title}</span>
        </span>
      }
      buttons={buttons}
    >
      <div className="asks-plugin">
        <span className="asks-plugin-source">{what}</span>
        <span>{ask.reason}</span>
        {words && <pre className="code asks-input">{words}</pre>}
      </div>
    </Shell>
  );
}

const triggerSaid = ({ trigger }: AskOf<"trigger">) => ({
  title: "Add a trigger to this session?",
  what: `${triggerText(trigger)}${trigger.kind === "pull_request" ? ", opened from your sessions on this computer" : ""}`,
  words: trigger.text,
});

function botSaid({ bot, name, instructions, rule, shared }: AskOf<"pr-bot">) {
  const renamed = bot !== null && name !== bot ? [`Renamed “${name}”`] : [];
  const what = [...renamed, ...(rule || bot === null ? [`Reviews ${rule ? ruleText(rule).replace(/^All/, "all") : "all PRs"}`] : []), ...(shared ? ["Shared with your team"] : [])].join(" · ");
  return { title: bot === null ? `Add the PR bot “${name}”?` : `Change the PR bot “${bot}”?`, what, words: instructions };
}
