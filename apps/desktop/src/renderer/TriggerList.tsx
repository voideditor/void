import { Clock, GitPullRequest, Plus, Trash2, type LucideIcon } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";
import { nextRun } from "../shared/schedule";
import { anyPullRequest, ruleText, type NewTrigger, type TriggerKind } from "../shared/triggers";
import { useNow } from "./clock";
import { PrRuleFields, ruleAbout } from "./PrRule";
import { PanelItem } from "./RightClickMenu";
import { newSchedule, ScheduleFields } from "./Schedule";
import { nextWords, scheduleText } from "./scheduleWords";
import { Caret } from "./ui/Caret";

/**
 * A session's triggers, all of them in one menu (docs/design.md, Triggers; Andrew's calls, Dec 28: one menu, no submenu each; then "too
 * info dense need to be more user friendly"): a row each, saying when it runs in a sentence and, under it, when next or on what; the one
 * clicked open, its fields under it, a line each by name; then what adds one, buttons, and what's coming, in words.
 */

/** One listed: as it's asked for, by its id; a schedule's, when it's next due, where it has one (ms; the task box's has none: it hasn't started). */
export type Listed = NewTrigger & { id: string; nextAt?: number };

const KINDS: Record<TriggerKind, LucideIcon> = { schedule: Clock, pull_request: GitPullRequest };

/** What else will set one off, said where one's added: nothing to pick yet (the user's calls, Dec 24: "leave placeholders for webhooks and slack"; Dec 26, Datadog too). */
const COMING = "Slack, Datadog and webhooks are coming soon.";
/** What a trigger is, said while there are none. */
const WHAT = "A trigger runs a session again by itself: at set times, or when a pull request changes.";

/** When, in a few words: "Every day at 9:00 AM", "PRs into main". */
export const triggerText = (trigger: NewTrigger): string => (trigger.kind === "schedule" ? scheduleText(trigger.schedule) : ruleText(trigger.rule));

/** The fields that say when one runs, each change made at once. */
function fieldsOf(trigger: NewTrigger, projectId: string | null | undefined, onChange: (trigger: NewTrigger) => void) {
  if (trigger.kind === "schedule") return <ScheduleFields schedule={trigger.schedule} onChange={(schedule) => onChange({ ...trigger, schedule })} />;
  return <PrRuleFields rule={trigger.rule} projectId={projectId} onChange={(rule) => onChange({ ...trigger, rule })} />;
}

/**
 * What Tab stops at in a trigger: its row, its Remove, and each of its fields, a group the arrows go round (its kinds, a week's days,
 * what happens to a pull request) one stop, as it is on a page.
 */
function stops(trigger: HTMLElement): HTMLElement[] {
  const all = [...trigger.querySelectorAll<HTMLElement>("[role=menuitem], button, input, [tabindex]")].filter((el) => el.matches("[role=menuitem]") || (el.tabIndex >= 0 && !el.matches(":disabled")));
  return all.filter((el) => !all.some((other) => other !== el && other.contains(el)));
}

/**
 * Tab in a trigger goes on through it, and round: its row, its Remove, each of its fields, its row again (its menu has no Tab
 * of its own, and past its last field there'd be the page under it). The rest of its fields' keys are theirs (ownKeys).
 */
function tabRound(e: KeyboardEvent<HTMLElement>): void {
  if (e.key !== "Tab") return;
  const all = stops(e.currentTarget);
  const at = all.findIndex((el) => el.contains(document.activeElement));
  e.preventDefault();
  e.stopPropagation();
  all[(at + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
}

/** A schedule's next run from `now`: the one it's saved with, or with none yet (just set, or the task box's), the one it'll have. */
const nextOf = (trigger: Listed & { kind: "schedule" }, now: number) => (trigger.nextAt !== undefined && trigger.nextAt > now ? trigger.nextAt : nextRun({ ...trigger.schedule, from: trigger.schedule.from ?? now }, now));

/**
 * What's under a row's sentence, in whole words: when a schedule next runs ("Next run tomorrow at 9:00 AM"; the task box's, not started
 * yet, "Starts when sent, then tomorrow at 9:00 AM"); what a pull request rule takes.
 */
function aboutOf(trigger: Listed, now: number): string {
  if (trigger.kind === "pull_request") return ruleAbout(trigger.rule);
  const when = nextWords(nextOf(trigger, now), now);
  return trigger.nextAt === undefined ? `Starts when sent, then ${when}` : `Next run ${when}`;
}

interface RowProps {
  trigger: Listed;
  projectId: string | null | undefined;
  open: boolean;
  onToggle: () => void;
  onChange: (trigger: NewTrigger) => void;
  onRemove: () => void;
}

/**
 * One trigger: its row, a menu's entry of two lines (its kind's icon; when it runs, its caret after; under that, when next or on
 * what), which opens its fields under it; at the row's end its Remove, there while the row's pointed at, the keys are in it, or it's open.
 * Delete on the row removes it too.
 */
function TriggerRow({ trigger, projectId, open, onToggle, onChange, onRemove }: RowProps) {
  const fields = useId();
  const now = useNow();
  const Icon = KINDS[trigger.kind];
  const about = aboutOf(trigger, now);
  /**
   * Gone, the keys aren't left on nothing: by the keys, they're on the row after it (else the one before, else what adds one); by the
   * pointer, on its menu, nothing lit that isn't pointed at.
   */
  const remove = (from: HTMLElement, byKeys: boolean) => {
    const own = from.closest(".trigger");
    const beside = [own?.nextElementSibling, own?.previousElementSibling].find((el) => el?.matches(".trigger")) ?? own?.parentElement?.querySelector(".trigger-add");
    const menu = from.closest<HTMLElement>('[role="menu"]');
    (byKeys ? beside?.querySelector<HTMLElement>("[role=menuitem]") ?? menu : menu)?.focus();
    onRemove();
  };
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Delete" && e.key !== "Backspace") return;
    e.preventDefault();
    remove(e.currentTarget, true);
  };
  return (
    <div className="trigger" data-open={open || undefined} onKeyDownCapture={tabRound}>
      <div className="trigger-head">
        <PanelItem className="trigger-row" aria-label={triggerText(trigger)} aria-description={about} aria-expanded={open} aria-controls={open ? fields : undefined} aria-keyshortcuts="Delete" onPick={onToggle} onKeyDown={keys}>
          <Icon size={14} />
          <span className="trigger-words">
            <span className="trigger-name">
              <span className="label">{triggerText(trigger)}</span>
              <Caret open={open} />
            </span>
            <span className="trigger-about">{about}</span>
          </span>
        </PanelItem>
        <button type="button" className="icon-button small trigger-remove" aria-label="Remove" onClick={(e) => remove(e.currentTarget, e.detail === 0)} onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}>
          <Trash2 size={14} />
        </button>
      </div>
      {open && (
        <div id={fields} className="trigger-fields">
          {fieldsOf(trigger, projectId, onChange)}
        </div>
      )}
    </div>
  );
}

/** What adds one: a button each, a schedule or its project's pull requests (entries of the menu, for its keys); under them, what's coming. */
function Add({ onAdd }: { onAdd: (asked: NewTrigger) => void }) {
  return (
    <>
      <div className="trigger-add" role="group" aria-label="Add trigger">
        <PanelItem onPick={() => onAdd({ kind: "schedule", schedule: newSchedule() })}>
          <Plus size={14} />
          <span className="label">Schedule</span>
        </PanelItem>
        <PanelItem onPick={() => onAdd({ kind: "pull_request", rule: anyPullRequest() })}>
          <Plus size={14} />
          <span className="label">PR changes</span>
        </PanelItem>
      </div>
      <p className="trigger-note">{COMING}</p>
    </>
  );
}

interface ListProps {
  triggers: readonly Listed[];
  /** The project of the session they're for: its main branch is offered to a pull request rule. */
  projectId?: string | null | undefined;
  /** How many there can be: no more are offered at that many. */
  most: number;
  /** The id a new one's given. */
  newId: () => string;
  onAdd: (id: string, asked: NewTrigger) => void;
  onChange: (id: string, next: NewTrigger) => void;
  onRemove: (id: string) => void;
}

/**
 * The triggers there are, and what adds one. One open at a time: one alone opens open, its fields right there; several, shut, a row
 * each to read down; one added is the one open. As wide whatever's in it. With none, what a trigger is, in a line.
 */
export function TriggerList({ triggers, projectId, most, newId, onAdd, onChange, onRemove }: ListProps) {
  const [only] = triggers;
  const [open, setOpen] = useState<string | null>(() => (only && triggers.length === 1 ? only.id : null));
  const add = (asked: NewTrigger) => {
    const id = newId();
    setOpen(id);
    onAdd(id, asked);
  };
  return (
    <div className="trigger-list">
      {triggers.length === 0 && <p className="trigger-what">{WHAT}</p>}
      {triggers.map((trigger) => (
        <TriggerRow key={trigger.id} trigger={trigger} projectId={projectId} open={open === trigger.id} onToggle={() => setOpen(open === trigger.id ? null : trigger.id)} onChange={(next) => onChange(trigger.id, next)} onRemove={() => onRemove(trigger.id)} />
      ))}
      {triggers.length > 0 && triggers.length < most && <div role="separator" className="menu-separator" />}
      {triggers.length < most && <Add onAdd={add} />}
    </div>
  );
}
