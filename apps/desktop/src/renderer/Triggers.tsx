import { X } from "lucide-react";
import { nextRun } from "../shared/schedule";
import type { NewTrigger, Trigger } from "../shared/triggers";
import { ownsSession, type ThreadInfo } from "../shared/types";
import type { Align } from "./popups";
import { PrRulePill } from "./PrRule";
import { setTriggers, useAppState } from "./queries";
import { Dropdown, type MenuEntry } from "./RightClickMenu";
import { SchedulePill } from "./Schedule";
import { TriggerIcon } from "./stateIcons";
import { Tip } from "./Tip";
import { TriggerList, triggerText } from "./TriggerList";
import { TRIGGERS_TIP, TriggerButton, TriggerSign } from "./ui/TriggerButton";

export { triggerText } from "./TriggerList";

/* What sends a session messages (docs/design.md, Triggers): a schedule, or its project's pull requests. Any session's, an agent's alike. */

/** As many as a session can have (main/triggers.ts). */
const MOST = 20;

/** The same within a sentence: "every day at 9:00 AM", "on PRs into main". */
export const triggerPhrase = (trigger: NewTrigger): string => {
  const said = triggerText(trigger).replace(/^(?:Every|Weekdays|Weekends|All)\b/, (word) => word.toLowerCase());
  return trigger.kind === "schedule" ? said : `on ${said}`;
};

/** What changes when the task box's runs: its schedule's picker, or its pull requests'. */
function TriggerPill<T extends NewTrigger>({ trigger, projectId, onChange }: { trigger: T; projectId: string | null; onChange: (trigger: T) => void }) {
  if (trigger.kind === "schedule") return <SchedulePill schedule={trigger.schedule} onChange={(schedule) => onChange({ ...trigger, schedule })} />;
  return <PrRulePill rule={trigger.rule} projectId={projectId} onChange={(rule) => onChange({ ...trigger, rule })} />;
}

/** Triggers ›, in a row's menu and a box's +: `entries`, its session's, or the new one's. */
export const triggersEntry = (entries: MenuEntry[]): MenuEntry => ({ label: "Triggers", icon: <TriggerIcon size={14} />, submenu: entries });

/** The task box's, for the session it makes, in its + as a session's are in its own: none, what can be one; one, its row and fields. One a box. */
export function boxTriggerEntries(trigger: NewTrigger | null, projectId: string | null, onChange: (trigger: NewTrigger | null) => void): MenuEntry[] {
  const list = <TriggerList triggers={trigger ? [{ ...trigger, id: "box" }] : []} projectId={projectId} most={1} newId={() => "box"} onAdd={(_, asked) => onChange(asked)} onChange={(_, next) => onChange(next)} onRemove={() => onChange(null)} />;
  return [{ id: "triggers", panel: list }];
}

/** The task box's trigger, once one's picked in its + (boxTriggerEntries): its pill, and a × that takes it off. */
export function BoxTrigger({ trigger, projectId, onChange }: { trigger: NewTrigger; projectId: string | null; onChange: (trigger: NewTrigger | null) => void }) {
  return (
    <span className="box-trigger">
      <TriggerIcon size={14} aria-hidden />
      <TriggerPill trigger={trigger} projectId={projectId} onChange={onChange} />
      <Tip label="Remove trigger">
        <button type="button" className="icon-button small" aria-label="Remove trigger" onClick={() => onChange(null)}>
          <X size={12} />
        </button>
      </Tip>
    </span>
  );
}

/**
 * A trigger as it'll be saved, `asked` at `now` (main/triggers.ts keptTrigger, which has the last word): a schedule set or changed
 * counts from now, next due by that; one as it was is as it was. So what's shown at once is what comes back.
 */
function kept(id: string, asked: NewTrigger, was: Trigger | undefined, now: number): Trigger {
  const own = { id, ...(asked.text && { text: asked.text }) };
  if (asked.kind === "pull_request") return { ...own, kind: asked.kind, rule: asked.rule, since: was?.kind === "pull_request" ? was.since : now };
  const { from: _, ...schedule } = asked.schedule;
  if (was?.kind === "schedule") {
    const { from: __, ...before } = was.schedule;
    if (JSON.stringify(before) === JSON.stringify(schedule)) return was;
  }
  const set = { ...schedule, from: now };
  return { ...own, kind: asked.kind, schedule: set, nextAt: nextRun(set, now) };
}

/** A session's triggers, read as they are now (its menu may have been made before they changed), each change saved as it's made. */
function SessionTriggers({ chatId }: { chatId: string }) {
  const chat = useAppState()?.threads.find((t) => t.id === chatId);
  const all = chat?.triggers ?? [];
  return (
    <TriggerList
      triggers={all}
      projectId={chat?.projectId}
      most={MOST}
      newId={() => crypto.randomUUID()}
      onAdd={(id, asked) => setTriggers(chatId, [...all, kept(id, asked, undefined, Date.now())])}
      onChange={(id, next) => setTriggers(chatId, all.map((t) => (t.id === id ? kept(id, next, t, Date.now()) : t)))}
      onRemove={(id) => setTriggers(chatId, all.filter((t) => t.id !== id))}
    />
  );
}

/**
 * A session's triggers as a menu, its mark's, its row's menu's Triggers › and its chat's +'s alike (the user's call, Dec 27: "make triggers
 * for sessions a dropdown instead"): all of them in it, a row each, and what adds one (TriggerList; Andrew's call, Dec 28).
 */
export const triggerEntries = (chat: Pick<ThreadInfo, "id">): MenuEntry[] => [{ id: "triggers", panel: <SessionTriggers chatId={chat.id} /> }];

/**
 * A session's triggers' mark, wherever it's named (its board row, its title bar): its bolt, its tooltip Triggers (when each runs, for a
 * screen reader); clicked, a menu of them, if they're yours to change (`canChange`). None with none.
 */
export function TriggerMark({ chat, canChange, align = "start" }: { chat: ThreadInfo; canChange: boolean; align?: Align }) {
  if (!chat.triggers?.length) return null;
  const words = chat.triggers.map(triggerText).join(", ");
  if (!canChange) return <TriggerSign words={words} />;
  return <Dropdown align={align} tip={TRIGGERS_TIP} entries={() => triggerEntries(chat)} trigger={<TriggerButton words={words} />} />;
}

/** Whether a session's triggers are the user's to change: its own or an agent's, not a side chat's. */
export const canTrigger = (chat: Pick<ThreadInfo, "creator" | "role">, accountId: string | undefined): boolean => ownsSession(chat, accountId) && chat.role === undefined;
