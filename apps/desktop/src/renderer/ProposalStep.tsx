import { Archive } from "lucide-react";
import type { ReactNode } from "react";
import { ruleText } from "../shared/triggers";
import type { Proposal } from "../shared/types";
import type { AskOf } from "./Asks";
import { Shell } from "./AskShell";
import { movedUnder } from "./MovePreview";
import { BotIcon, ScheduleIcon, SessionIcon } from "./stateIcons";
import { triggerPhrase, triggerText } from "./Triggers";

/** A proposal as its card says it: its icon and question, what it'd be in a line or two, the words it'd have, and its button. */
interface Said {
  icon: ReactNode;
  title: string;
  what?: string | undefined;
  /** When it'd run by itself. */
  runs?: string | undefined;
  words?: string | undefined;
  yes: string;
}

const ICON = { size: 16, className: "asks-proposal-icon" };
const q = (name: string) => `“${name}”`;

type Of<K extends Proposal["kind"]> = Extract<Proposal, { kind: K }>;

function started({ title, into, trigger, prompt }: Of<"session">): Said {
  const icon = <SessionIcon {...ICON} />;
  const runs = trigger && `Starts now, then ${triggerPhrase(trigger)}`;
  if (into === null) return { icon, title: `Start new session ${q(title)}?`, runs, words: prompt, yes: "Start" };
  return { icon, title: `Start new session ${q(title)} under ${q(into)}?`, runs, words: prompt, yes: "Start" };
}

function moved(ask: Of<"merge">): Said {
  const under = ask.chats - 1;
  const icon = <SessionIcon {...ICON} />;
  if (ask.into !== null) return { icon, title: `Move ${q(ask.title)} under ${q(ask.into)}?`, what: under ? movedUnder(ask, under, { title: ask.into }) : undefined, yes: "Move" };
  return { icon, title: `Make ${q(ask.title)} its own session?`, what: under ? `With ${under === 1 ? "its child" : "its children"} nested under it.` : undefined, yes: "Move" };
}

/** A session's schedule, an agent's to add or take off (add_trigger, remove_trigger); an earlier one on pull requests, a trigger. */
function triggered({ remove, session, trigger }: Of<"trigger">): Said {
  const one = trigger.kind === "pull_request" ? "a trigger" : "a schedule";
  return { icon: <ScheduleIcon {...ICON} />, title: remove ? `Remove ${one} from ${q(session)}?` : `Add ${one} to ${q(session)}?`, what: whenOf(trigger), words: trigger.text, yes: remove ? "Remove" : "Add" };
}

function changedBot(ask: Of<"pr-bot">): Said {
  const isNew = ask.bot === null;
  return { icon: <BotIcon {...ICON} />, title: isNew ? `Add the PR bot ${q(ask.name)}?` : `Change the PR bot ${q(ask.bot ?? "")}?`, what: botSaid(ask), words: ask.instructions, yes: isNew ? "Add" : "Save" };
}

/** What each would do (docs/design.md, Asks). */
function saidOf(ask: Proposal): Said {
  switch (ask.kind) {
    case "session":
      return started(ask);
    case "merge":
      return moved(ask);
    case "trigger":
      return triggered(ask);
    case "archive":
      return { icon: <Archive {...ICON} />, title: `Archive ${q(ask.title)}?`, what: archived(ask.under), yes: "Archive" };
    case "pr-bot":
      return changedBot(ask);
  }
}

const whenOf = (trigger: Of<"trigger">["trigger"]) => `${triggerText(trigger)}${trigger.kind === "pull_request" ? ", opened from your sessions on this computer" : ""}`;

const archived = (under: number) => (under === 0 ? "You can restore it from Settings." : `With the ${under === 1 ? "session" : `${under} sessions`} under it. You can restore them from Settings.`);

function botSaid({ bot, name, rule, shared }: Of<"pr-bot">): string {
  const renamed = bot !== null && name !== bot ? [`Renamed ${q(name)}`] : [];
  const reviews = rule || bot === null ? [`Reviews ${rule ? ruleText(rule).replace(/^All/, "all") : "all PRs"}`] : [];
  return [...renamed, ...reviews, ...(shared ? ["Shared with your team"] : [])].join(" · ");
}

/**
 * What an agent would do outside its own session, or to a PR bot (docs/design.md, Asks), as a plugin's is asked: its icon and question,
 * what it'd be (`--text-sm`, `--muted`), the agent's reason, and the words it'd have (Code). Skip, then what does it, the main one last; no
 * default submit: only a click on it does anything.
 */
export function ProposalStep({ ask, onDone }: { ask: AskOf<Proposal["kind"]>; onDone: () => void }) {
  const answer = (yes: boolean) => {
    ask.answer(yes || null);
    onDone();
  };
  const { icon, title, what, runs, words, yes } = saidOf(ask);
  const buttons = (
    <>
      <button type="button" className="button" onClick={() => answer(false)}>Skip</button>
      <button type="button" className="button primary" onClick={() => answer(true)}>{yes}</button>
    </>
  );
  return (
    <Shell what="Needs your permission" about={ask.about} title={<span className="asks-plugin-title">{icon}<span>{title}</span></span>} buttons={buttons}>
      <div className="asks-plugin">
        {what && <span className="asks-plugin-source">{what}</span>}
        {runs && <span className="asks-plugin-source asks-runs"><ScheduleIcon size={14} aria-hidden />{runs}</span>}
        <span>{ask.reason}</span>
        {words && <pre className="code asks-input">{words}</pre>}
      </div>
    </Shell>
  );
}
