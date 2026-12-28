import { ChartNoAxesColumn, Clock, ClockPlus, GitPullRequest, GitPullRequestCreate, Hash, Trash2, Webhook, type LucideIcon } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";
import { nextRun } from "../shared/schedule";
import { anyPullRequest, ruleText, type NewTrigger, type TriggerKind } from "../shared/triggers";
import { useNow } from "./clock";
import { PrRuleFields, ruleAbout } from "./PrRule";
import { PanelItem } from "./RightClickMenu";
import { newSchedule, ScheduleFields } from "./Schedule";
import { nextWhole, nextWords, scheduleText } from "./scheduleWords";
import { Tip } from "./Tip";
import { Caret } from "./ui/Caret";

/**
 * A session's triggers, all of them in one menu (docs/design.md, Triggers; Andrew's call, Dec 28: "much more information dense ...
 * replacing text with icons"): a row each, saying when it runs and when next, which unfolds its fields right under it; then what
 * adds one, in a line.
 */

/** One listed: as it's asked for, by its id; a schedule's, when it's next due, where that's known (ms; 0, not yet). */
export type Listed = NewTrigger & { id: string; nextAt?: number };

const KINDS: Record<TriggerKind, LucideIcon> = { schedule: Clock, pull_request: GitPullRequest };

/** What else will set one off: named where it'll be added, nothing to pick yet (the user's calls, Dec 24: "leave placeholders for webhooks and slack"; Dec 26, Datadog too). */
const COMING: [string, string, LucideIcon][] = [["Slack", "Slack is coming soon", Hash], ["Datadog", "Datadog is coming soon", ChartNoAxesColumn], ["Webhook", "Webhooks are coming soon", Webhook]];

/** When, in a few words: "Every day at 9:00 AM", "PRs into main". */
export const triggerText = (trigger: NewTrigger): string => (trigger.kind === "schedule" ? scheduleText(trigger.schedule) : ruleText(trigger.rule));

/** The fields that say when one runs, each change made at once. */
function fieldsOf(trigger: NewTrigger, onChange: (trigger: NewTrigger) => void) {
  if (trigger.kind === "schedule") return <ScheduleFields schedule={trigger.schedule} onChange={(schedule) => onChange({ ...trigger, schedule })} />;
  return <PrRuleFields rule={trigger.rule} onChange={(rule) => onChange({ ...trigger, rule })} />;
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

/** What's at a row's right, faint, and that whole (its tooltip's, a screen reader's): a schedule's next run; what a pull request rule narrows. */
function aboutOf(trigger: Listed, now: number): { words: string; whole?: string } {
  if (trigger.kind === "pull_request") return { words: ruleAbout(trigger.rule) };
  const at = nextOf(trigger, now);
  return { words: nextWords(trigger.schedule.every, at, now), whole: nextWhole(at) };
}

function About({ words, whole }: { words: string; whole?: string | undefined }) {
  if (!whole) return words ? <span className="trigger-about">{words}</span> : null;
  return (
    <Tip label={whole}>
      <span className="trigger-about next">{words}</span>
    </Tip>
  );
}

interface RowProps {
  trigger: Listed;
  open: boolean;
  onToggle: () => void;
  onChange: (trigger: NewTrigger) => void;
  onRemove: () => void;
}

/**
 * One trigger: its row (its kind's icon, when it runs, its caret, then when next), a menu's entry that folds its fields, under it;
 * at the row's end its Remove, there while the row's pointed at, the keys are in it, or it's open. Delete on the row removes it too.
 */
function TriggerRow({ trigger, open, onToggle, onChange, onRemove }: RowProps) {
  const fields = useId();
  const now = useNow();
  const Icon = KINDS[trigger.kind];
  const about = aboutOf(trigger, now);
  /** Gone, the keys are its menu's: on from there to the next entry, not left on nothing. */
  const remove = (from: HTMLElement) => {
    from.closest<HTMLElement>('[role="menu"]')?.focus();
    onRemove();
  };
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Delete" && e.key !== "Backspace") return;
    e.preventDefault();
    remove(e.currentTarget);
  };
  return (
    <div className="trigger" data-open={open || undefined} onKeyDownCapture={tabRound}>
      <div className="trigger-head">
        <PanelItem className="trigger-row" aria-label={triggerText(trigger)} aria-description={about.whole ?? (about.words || undefined)} aria-expanded={open} aria-controls={open ? fields : undefined} aria-keyshortcuts="Delete" onPick={onToggle} onKeyDown={keys}>
          <Icon size={14} />
          <span className="trigger-words">
            <span className="trigger-name">
              <span className="label">{triggerText(trigger)}</span>
              <Caret open={open} />
            </span>
            <About {...about} />
          </span>
        </PanelItem>
        <button type="button" className="icon-button small trigger-remove" aria-label="Remove" onClick={(e) => remove(e.currentTarget)} onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}>
          <Trash2 size={14} />
        </button>
      </div>
      {open && (
        <div id={fields} className="trigger-fields">
          {fieldsOf(trigger, onChange)}
        </div>
      )}
    </div>
  );
}

/** What adds one, in a line: a schedule, or its project's pull requests; at its end, those coming, their icons alone, off. */
function AddRow({ onAdd }: { onAdd: (asked: NewTrigger) => void }) {
  return (
    <div className="trigger-add" role="group" aria-label="Add trigger">
      <PanelItem onPick={() => onAdd({ kind: "schedule", schedule: newSchedule() })}>
        <ClockPlus size={14} />
        <span className="label">Schedule</span>
      </PanelItem>
      <PanelItem onPick={() => onAdd({ kind: "pull_request", rule: anyPullRequest() })}>
        <GitPullRequestCreate size={14} />
        <span className="label">PR changes</span>
      </PanelItem>
      <span className="trigger-coming">
        {COMING.map(([name, tip, Icon]) => (
          <PanelItem key={name} disabled aria-label={`${name}, coming soon`}>
            <Icon size={14} />
            <Tip label={tip}><span className="menu-item-tip" aria-hidden /></Tip>
          </PanelItem>
        ))}
      </span>
    </div>
  );
}

interface ListProps {
  triggers: readonly Listed[];
  /** How many there can be: no more are offered at that many. */
  most: number;
  /** The id a new one's given. */
  newId: () => string;
  onAdd: (id: string, asked: NewTrigger) => void;
  onChange: (id: string, next: NewTrigger) => void;
  onRemove: (id: string) => void;
}

/**
 * The triggers there are, and what adds one. One alone opens unfolded, its fields right there; several, folded, a row each to
 * read down; one added is unfolded. As wide whatever's in it, so nothing moves as they're added, unfolded or changed.
 */
export function TriggerList({ triggers, most, newId, onAdd, onChange, onRemove }: ListProps) {
  const [only] = triggers;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(only && triggers.length === 1 ? [only.id] : []));
  const toggle = (id: string) => setOpen((was) => new Set(was.has(id) ? [...was].filter((o) => o !== id) : [...was, id]));
  const add = (asked: NewTrigger) => {
    const id = newId();
    setOpen((was) => new Set([...was, id]));
    onAdd(id, asked);
  };
  return (
    <div className="trigger-list">
      {triggers.map((trigger) => (
        <TriggerRow key={trigger.id} trigger={trigger} open={open.has(trigger.id)} onToggle={() => toggle(trigger.id)} onChange={(next) => onChange(trigger.id, next)} onRemove={() => onRemove(trigger.id)} />
      ))}
      {triggers.length > 0 && triggers.length < most && <div role="separator" className="menu-separator" />}
      {triggers.length < most && <AddRow onAdd={add} />}
    </div>
  );
}
