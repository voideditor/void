import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { newSettings } from "../shared/chatSettings";
import type { Bot, Effort } from "../shared/types";
import { api } from "./api";
import { ModelPicker } from "./ModelPicker";
import { changeBot, updateState, useAiSettings } from "./queries";
import { report, showError } from "./ui/ErrorPopups";

/** How long typing rests before what's typed in its first message is saved (as it is when the box is left). */
const SAVE_AFTER = 500;

/**
 * What a bot does, its session's first message, written in its settings till that starts (docs/design.md, A bot). What's typed is
 * shown as typed (what's saved is trimmed: a line just begun would go as it saves), and told (`onType`); saved once typing rests,
 * the box is left, or its settings close; left, the bot's own again, so a change made elsewhere shows. Closed, or its session
 * started, one still called New bot is named by it (main/botHandlers.ts).
 */
export function FirstMessage({ bot: { id, instructions: saved }, onType, ref }: { bot: Bot; onType: (text: string) => void; ref: Ref<HTMLTextAreaElement | null> }) {
  const box = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle<HTMLTextAreaElement | null, HTMLTextAreaElement | null>(ref, () => box.current);
  const [typed, setTyped] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const save = useCallback(async () => {
    window.clearTimeout(timer.current);
    const instructions = pending.current;
    pending.current = null;
    if (instructions === null) return;
    await updateState(() => api.changeBot(id, { instructions })).then(
      () => pending.current === null && document.activeElement !== box.current && setTyped(null),
      (err: unknown) => showError("Couldn’t save the instructions", err),
    );
  }, [id]);
  useEffect(() => () => void save().then(() => api.nameBot(id)).catch(report), [save, id]);
  const type = (text: string) => {
    pending.current = text;
    setTyped(text);
    onType(text);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), SAVE_AFTER);
  };
  const leave = () => (pending.current === null ? setTyped(null) : void save());
  return (
    <section aria-label="First message">
      <h3 className="bot-settings-head">First message</h3>
      <textarea ref={box} className="input first-message" aria-label="First message" placeholder="What should it do?" value={typed ?? saved} spellCheck={false} onChange={(e) => type(e.target.value)} onBlur={leave} />
    </section>
  );
}

/** Its model (with that model's effort and fast mode), as every box has it: its own. */
export function BotModel({ bot, onOpenSettings }: { bot: Bot; onOpenSettings: () => void }) {
  const ai = useAiSettings();
  const own = bot.model ? bot : ai && newSettings(ai, "main");
  const model = own?.model;
  const tune = (tuning: { effort?: Effort | undefined; fast?: boolean | undefined }) => model && changeBot(bot.id, { model, ...(tuning.effort && { effort: tuning.effort }), ...(tuning.fast && { fast: true }) });
  const chat = { effort: own?.effort, fast: own?.fast === true, onEffort: (effort: Effort) => tune({ effort, fast: own?.fast }), onFast: (fast: boolean) => tune({ effort: own?.effort, fast }) };
  return <ModelPicker value={model} chat={chat} onChange={(picked) => changeBot(bot.id, { model: picked })} onOpenSettings={onOpenSettings} />;
}
