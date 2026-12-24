import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { GitPullRequest } from "lucide-react";
import type { Bot } from "../shared/types";
import { api } from "./api";
import { useShown } from "./kept";
import { useOwnEscape } from "./NameInput";
import { changeBot, updateState } from "./queries";
import { REVIEWER_STARTERS } from "./reviewerStarters";
import { Triggers } from "./Triggers";
import { report, showError } from "./ui/ErrorPopups";

/** How long typing rests before what's typed in its instructions is saved (as it is when the box is left). */
const SAVE_AFTER = 500;

/**
 * What a bot does (docs/design.md, A bot), as Linear's issue page is (the user's call, Dec 19, of the review bots' page: "redo
 * the instructions page in a minimalistic descriptions and ui way"): its name as the page's title, its instructions right
 * under it, typed in at once and saved as they're typed; then what triggers it; at the very bottom its model and Permissions.
 */
export function BotSetup({ bot, pickers }: { bot: Bot; pickers: ReactNode }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const { value, change, leave } = useInstructions(bot, box);
  // Pressed on the page's empty room: typing in its instructions, at their end, as a page's editor does (Linear's, Notes).
  const typeAtEnd = (e: MouseEvent<HTMLDivElement>) => {
    const field = box.current;
    if (!field || e.target !== e.currentTarget) return;
    e.preventDefault();
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  };
  return (
    <div className="bot-setup" onMouseDown={typeAtEnd}>
      <BotTitle bot={bot} />
      <textarea ref={box} className="bot-instructions" aria-label="Instructions" placeholder={bot.reviewer ? "What should it check in every pull request?" : "What should it do each time it’s triggered?"} value={value} spellCheck={false} autoFocus={!bot.instructions} onChange={(e) => change(e.target.value)} onBlur={leave} />
      {bot.reviewer && value.trim() === "" && <Starters onPick={(starter) => changeBot(bot.id, starter)} />}
      {bot.reviewer ? <EveryPullRequest /> : <Triggers bot={bot} />}
      <div className="bot-setup-foot">{pickers}</div>
    </div>
  );
}

/** What triggers a PR reviewer, as a bot's triggers are listed: every pull request, nothing to add or change. Nothing runs one yet. */
const EveryPullRequest = () => (
  <section className="triggers" aria-label="Triggers">
    <h2 className="triggers-head">Triggers</h2>
    <div className="trigger" data-trigger="pull-request">
      <GitPullRequest size={14} />
      <span className="label">Every pull request, as it’s opened or pushed to</span>
      <span className="list-detail">Not connected yet</span>
    </div>
  </section>
);

/** With nothing written: instructions to start from, each its name; one picked is the reviewer's, yours to change. */
function Starters({ onPick }: { onPick: (starter: { name: string; instructions: string }) => void }) {
  return (
    <div className="starters">
      <p className="list-detail">Start from</p>
      {REVIEWER_STARTERS.map((starter) => (
        <button key={starter.name} type="button" className="button small" onClick={() => onPick(starter)}>
          {starter.name}
        </button>
      ))}
    </div>
  );
}

/**
 * Its instructions as they're typed: what's typed shown as typed (what's saved is trimmed: a line just begun would go as it
 * saves), saved once typing rests, the box is left, or the page is; left, the bot's own again, so a change made elsewhere
 * shows. Its tab or page left, one still called New bot is named by them (main/threads.ts nameBot).
 */
function useInstructions(bot: Bot, box: { current: HTMLTextAreaElement | null }) {
  const [typed, setTyped] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const save = useCallback(async () => {
    window.clearTimeout(timer.current);
    const instructions = pending.current;
    pending.current = null;
    if (instructions === null) return;
    await updateState(() => api.changeBot(bot.id, { instructions })).then(
      () => pending.current === null && document.activeElement !== box.current && setTyped(null),
      (err: unknown) => showError("Couldn’t save the instructions", err),
    );
  }, [bot.id, box]);
  const shown = useShown();
  useEffect(() => {
    if (!shown) return;
    return () => void save().then(() => api.nameBot(bot.id)).catch(report);
  }, [shown, save, bot.id]);
  return {
    value: typed ?? bot.instructions,
    change: (text: string) => {
      pending.current = text;
      setTyped(text);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void save(), SAVE_AFTER);
    },
    leave: () => (pending.current === null ? setTyped(null) : void save()),
  };
}

/**
 * Its name, its page's title, typed in place as Linear's issue title is (the user's call, Dec 19: "you can't edit the title of
 * the bot? fix"): always a field, looking as the title does; Enter or leaving it saves, Escape puts its name back, emptied its
 * name stays. Its name changed elsewhere (the model naming it, its card's Rename) shows while it isn't being typed in.
 */
function BotTitle({ bot }: { bot: Bot }) {
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<string | null>(null);
  // Escape's: left, nothing saved.
  const kept = useRef(false);
  useOwnEscape(field);
  const leave = (raw: string) => {
    setTyped(null);
    const name = raw.replace(/\s+/g, " ").trim();
    if (!kept.current && name && name !== bot.name) changeBot(bot.id, { name });
    kept.current = false;
  };
  return (
    <input
      ref={field}
      className="bot-title"
      aria-label="Name"
      placeholder="Name"
      spellCheck={false}
      value={typed ?? bot.name}
      onChange={(e) => setTyped(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== "Escape") return;
        kept.current = e.key === "Escape";
        e.currentTarget.blur();
      }}
      onBlur={(e) => leave(e.currentTarget.value)}
    />
  );
}
