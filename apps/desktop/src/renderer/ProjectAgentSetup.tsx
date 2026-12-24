import { useCallback, useEffect, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import type { ProjectAgent, ProjectAgentKind } from "../shared/projectAgents";
import { api } from "./api";
import { useShown } from "./kept";
import { ModelPicker } from "./ModelPicker";
import { useOwnEscape } from "./NameInput";
import { newSettings } from "../shared/chatSettings";
import type { Effort } from "../shared/types";
import { changeBot, changeReviewer, updateState, useAiSettings } from "./queries";
import { report, showError } from "./ui/ErrorPopups";

/** How long typing rests before what's typed in its instructions is saved (as it is when the box is left). */
const SAVE_AFTER = 500;

/** What changes one, shown at once: a bot, or a PR reviewer. */
const change = { bot: changeBot, reviewer: changeReviewer };

interface SetupProps {
  kind: ProjectAgentKind;
  agent: ProjectAgent;
  /** What its instructions say with none. */
  placeholder: string;
  /** Under its instructions, as they're typed. */
  children: (instructions: string) => ReactNode;
  /** Its model, and what else its foot has. */
  pickers: ReactNode;
}

/** What it does, typed on the page itself (no box), as tall as it is; `type` and `leave`, useInstructions'. */
export function InstructionsField({ type, leave, ...field }: Pick<ComponentProps<"textarea">, "ref" | "placeholder" | "autoFocus" | "onFocus"> & ReturnType<typeof useInstructions>) {
  return <textarea {...field} className="agent-instructions" aria-label="Instructions" spellCheck={false} onChange={(e) => type(e.target.value)} onBlur={leave} />;
}

/**
 * What a PR reviewer does (docs/design.md, PR reviewers, Setup), as Linear's issue page is (the user's call, Dec 19: "redo
 * the instructions page in a minimalistic descriptions and ui way"): its name as the page's title, its instructions right
 * under it, typed in at once and saved as they're typed; then what triggers it; at the very bottom its model.
 */
export function ProjectAgentSetup({ kind, agent, placeholder, children, pickers }: SetupProps) {
  const box = useRef<HTMLTextAreaElement>(null);
  const field = useInstructions(kind, agent, box);
  // Pressed on the page's empty room: typing in its instructions, at their end, as a page's editor does (Linear's, Notes).
  const typeAtEnd = (e: MouseEvent<HTMLDivElement>) => {
    const field = box.current;
    if (!field || e.target !== e.currentTarget) return;
    e.preventDefault();
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  };
  return (
    <div className="agent-setup" onMouseDown={typeAtEnd}>
      <Name kind={kind} agent={agent} />
      <InstructionsField ref={box} {...field} placeholder={placeholder} autoFocus={!agent.instructions} />
      {children(field.value)}
      <div className="agent-setup-foot">{pickers}</div>
    </div>
  );
}

/** Its model (with that model's effort and fast mode), as every box has it: its own. */
export function ProjectAgentModel({ kind, agent, onOpenSettings }: { kind: ProjectAgentKind; agent: ProjectAgent; onOpenSettings: () => void }) {
  const ai = useAiSettings();
  const own = agent.model ? agent : ai && newSettings(ai, "main");
  const model = own?.model;
  const tune = (tuning: { effort?: Effort | undefined; fast?: boolean | undefined }) => model && change[kind](agent.id, { model, ...(tuning.effort && { effort: tuning.effort }), ...(tuning.fast && { fast: true }) });
  const chat = { effort: own?.effort, fast: own?.fast === true, onEffort: (effort: Effort) => tune({ effort, fast: own?.fast }), onFast: (fast: boolean) => tune({ effort: own?.effort, fast }) };
  return <ModelPicker value={model} chat={chat} onChange={(picked) => change[kind](agent.id, { model: picked })} onOpenSettings={onOpenSettings} />;
}

/**
 * Its instructions as they're typed: what's typed shown as typed (what's saved is trimmed: a line just begun would go as it
 * saves), saved once typing rests, the box is left, or the page is; left, its own again, so a change made elsewhere shows. Its
 * tab or page left, one still called New bot (or New PR reviewer) is named by them (main/projectAgentHandlers.ts).
 */
export function useInstructions(kind: ProjectAgentKind, { id, instructions: saved }: ProjectAgent, box: { current: HTMLTextAreaElement | null }) {
  const [typed, setTyped] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const save = useCallback(async () => {
    window.clearTimeout(timer.current);
    const instructions = pending.current;
    pending.current = null;
    if (instructions === null) return;
    await updateState(() => (kind === "bot" ? api.changeBot(id, { instructions }) : api.changePrReviewer(id, { instructions }))).then(
      () => pending.current === null && document.activeElement !== box.current && setTyped(null),
      (err: unknown) => showError("Couldn’t save the instructions", err),
    );
  }, [kind, id, box]);
  const shown = useShown();
  useEffect(() => {
    if (!shown) return;
    return () => void save().then(() => (kind === "bot" ? api.nameBot(id) : api.namePrReviewer(id))).catch(report);
  }, [shown, save, kind, id]);
  return {
    value: typed ?? saved,
    type: (text: string) => {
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
function Name({ kind, agent }: { kind: ProjectAgentKind; agent: ProjectAgent }) {
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<string | null>(null);
  // Escape's: left, nothing saved.
  const kept = useRef(false);
  useOwnEscape(field);
  const leave = (raw: string) => {
    setTyped(null);
    const name = raw.replace(/\s+/g, " ").trim();
    if (!kept.current && name && name !== agent.name) change[kind](agent.id, { name });
    kept.current = false;
  };
  return (
    <input
      ref={field}
      className="agent-name"
      aria-label="Name"
      placeholder="Name"
      spellCheck={false}
      value={typed ?? agent.name}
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
