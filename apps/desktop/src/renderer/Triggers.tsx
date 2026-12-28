import { ChartNoAxesColumn, Clock, GitPullRequest, Hash, Plus, Trash2, Webhook, X, type LucideIcon } from "lucide-react";
import { anyPullRequest, ruleText, type NewTrigger, type Trigger, type TriggerKind } from "../shared/triggers";
import { ownsSession, type ThreadInfo } from "../shared/types";
import type { Align } from "./popups";
import { PrRuleFields, PrRulePill } from "./PrRule";
import { setTriggers } from "./queries";
import { Dropdown, type MenuEntry } from "./RightClickMenu";
import { newSchedule, ScheduleFields, SchedulePill, scheduleText } from "./Schedule";
import { TriggerIcon } from "./stateIcons";
import { Tip } from "./Tip";
import { TriggerButton, TriggerSign } from "./ui/TriggerButton";

/* What sends a session messages (docs/design.md, Triggers): a schedule, or its project's pull requests. Any session's, an agent's alike. */

const KINDS: Record<TriggerKind, LucideIcon> = { schedule: Clock, pull_request: GitPullRequest };

/** What else will: named where it'll be added, nothing to pick yet (the user's calls, Dec 24: "leave placeholders for webhooks and slack"; Dec 26, Datadog too). */
const COMING: [string, LucideIcon][] = [["Slack", Hash], ["Datadog", ChartNoAxesColumn], ["Webhook", Webhook]];

/** What can be a trigger, each `pick`ed as a new one: every day at now's time, or every pull request but drafts. Picked, the menu stays, the new one in it. */
const newTriggerEntries = (pick: (trigger: NewTrigger) => void): MenuEntry[] => [
  { label: "Schedule", icon: <Clock size={14} />, keep: true, run: () => pick({ kind: "schedule", schedule: newSchedule() }) },
  { label: "PR changes", icon: <GitPullRequest size={14} />, keep: true, run: () => pick({ kind: "pull_request", rule: anyPullRequest() }) },
  ...COMING.map(([label, Icon]): MenuEntry => ({ label, icon: <Icon size={14} />, detail: "Coming soon", disabled: true, run: () => {} })),
];

/** When, in a few words: "Every day at 9:00 AM", "PRs into main". */
export const triggerText = (trigger: NewTrigger): string => (trigger.kind === "schedule" ? scheduleText(trigger.schedule) : ruleText(trigger.rule));

/** The same within a sentence: "every day at 9:00 AM", "on PRs into main". */
export const triggerPhrase = (trigger: NewTrigger): string => {
  const said = triggerText(trigger).replace(/^(?:Every|Weekdays|Weekends|All)\b/, (word) => word.toLowerCase());
  return trigger.kind === "schedule" ? said : `on ${said}`;
};

/** What changes when the task box's runs: its schedule's picker, or its pull requests'. */
function TriggerPill<T extends NewTrigger>({ trigger, onChange }: { trigger: T; onChange: (trigger: T) => void }) {
  if (trigger.kind === "schedule") return <SchedulePill schedule={trigger.schedule} onChange={(schedule) => onChange({ ...trigger, schedule })} />;
  return <PrRulePill rule={trigger.rule} onChange={(rule) => onChange({ ...trigger, rule })} />;
}

/** Triggers ›, in a row's menu and a box's +: `entries`, its session's, or the new one's. */
export const triggersEntry = (entries: MenuEntry[]): MenuEntry => ({ label: "Triggers", icon: <TriggerIcon size={14} />, submenu: entries });

/** The fields that say when one runs, each change made at once. */
function fieldsOf<T extends NewTrigger>(trigger: T, onChange: (trigger: T) => void) {
  if (trigger.kind === "schedule") return <ScheduleFields schedule={trigger.schedule} onChange={(schedule) => onChange({ ...trigger, schedule })} />;
  return <PrRuleFields rule={trigger.rule} onChange={(rule) => onChange({ ...trigger, rule })} />;
}

/** The task box's, for the session it makes, in its + as a session's are in its own: none, what can be one; one, its fields. One a box. */
export function boxTriggerEntries(trigger: NewTrigger | null, onChange: (trigger: NewTrigger | null) => void): MenuEntry[] {
  if (!trigger) return newTriggerEntries(onChange);
  return [{ id: "box", panel: fieldsOf(trigger, onChange) }, "separator", { label: "Remove", icon: <Trash2 size={14} />, run: () => onChange(null) }];
}

/** The task box's trigger, once one's picked in its + (boxTriggerEntries): its pill, and a × that takes it off. */
export function BoxTrigger({ trigger, onChange }: { trigger: NewTrigger; onChange: (trigger: NewTrigger | null) => void }) {
  return (
    <span className="box-trigger">
      <TriggerIcon size={14} aria-hidden />
      <TriggerPill trigger={trigger} onChange={onChange} />
      <Tip label="Remove trigger">
        <button type="button" className="icon-button small" aria-label="Remove trigger" onClick={() => onChange(null)}>
          <X size={12} />
        </button>
      </Tip>
    </span>
  );
}

/** One more for a session. When it's next due is the main process's to say (main/triggers.ts). */
function addTrigger(chat: Triggered, asked: NewTrigger): void {
  const id = crypto.randomUUID();
  setTriggers(chat.id, [...(chat.triggers ?? []), asked.kind === "schedule" ? { id, kind: asked.kind, schedule: asked.schedule, nextAt: 0 } : { id, kind: asked.kind, rule: asked.rule, since: 0 }]);
}

type Triggered = Pick<ThreadInfo, "id" | "triggers">;

/** One of a session's triggers in a menu: the fields that say when it runs, each change saved as it's made, then `more` and Remove. */
function fieldEntries(chat: Triggered, trigger: Trigger, more: MenuEntry[] = []): MenuEntry[] {
  const all = chat.triggers ?? [];
  const change = (next: Trigger) => setTriggers(chat.id, all.map((t) => (t.id === trigger.id ? next : t)));
  return [{ id: trigger.id, panel: fieldsOf(trigger, change) }, "separator", ...more, { label: "Remove", icon: <Trash2 size={14} />, run: () => setTriggers(chat.id, all.filter((t) => t.id !== trigger.id)) }];
}

/**
 * A session's triggers as a menu, its mark's, its row's menu's Triggers › and its chat's +'s alike (the user's call, Dec 27: "make triggers for sessions a
 * dropdown instead"): none, what can be one; one, its fields right there; several, a row each saying when, its fields beside it.
 */
export function triggerEntries(chat: Triggered): MenuEntry[] {
  const { triggers = [] } = chat;
  const kinds = newTriggerEntries((asked) => addTrigger(chat, asked));
  const [first, ...others] = triggers;
  if (!first) return kinds;
  const add: MenuEntry = { label: "Add trigger", icon: <Plus size={14} />, submenu: kinds };
  if (others.length === 0) return fieldEntries(chat, first, [add]);
  const rows = triggers.map((trigger): MenuEntry => {
    const Icon = KINDS[trigger.kind];
    return { id: trigger.id, label: triggerText(trigger), icon: <Icon size={14} />, submenu: fieldEntries(chat, trigger) };
  });
  return [...rows, "separator", add];
}

/**
 * A session's triggers' mark, wherever it's named (its board row, its title bar): named Triggers (when each runs, for a screen reader);
 * clicked, a menu of them, if they're yours to change (`canChange`). None with none.
 */
export function TriggerMark({ chat, canChange, align = "start" }: { chat: ThreadInfo; canChange: boolean; align?: Align }) {
  if (!chat.triggers?.length) return null;
  const words = chat.triggers.map(triggerText).join(", ");
  if (!canChange) return <TriggerSign words={words} />;
  return <Dropdown align={align} entries={() => triggerEntries(chat)} trigger={<TriggerButton words={words} />} />;
}

/** Whether a session's triggers are the user's to change: its own or an agent's, not a side chat's. */
export const canTrigger = (chat: Pick<ThreadInfo, "creator" | "role">, accountId: string | undefined): boolean => ownsSession(chat, accountId) && chat.role === undefined;
