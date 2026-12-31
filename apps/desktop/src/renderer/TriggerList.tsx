import { Clock, GitPullRequest, Trash2, type LucideIcon } from "lucide-react";
import { Fragment, useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { nextRun } from "../shared/schedule";
import { anyPullRequest, ruleText, type NewTrigger, type TriggerKind } from "../shared/triggers";
import { useNow } from "./clock";
import { PrRuleFields, ruleAbout } from "./PrRule";
import { PanelItem } from "./RightClickMenu";
import { newSchedule, ScheduleFields } from "./Schedule";
import { nextWords, scheduleText } from "./scheduleWords";
import { Caret } from "./ui/Caret";
import { Keys } from "./ui/Keys";

/**
 * A session's triggers, all of them in one menu (docs/design.md, Triggers; Andrew's calls, Dec 28: one menu, no submenu each), as simple
 * as it can be (Mathew's calls, Dec 31: "no one's gonna read this text", "the schedule button didn't even disappear, you can just do two of
 * them", "much simpler ... better layout, easier to follow"): a schedule's place, then its pull requests', each its trigger's row, which
 * opens its fields under it, or while it has none, an entry that adds one, there in that click, open, where the entry was.
 */

/** One listed: as it's asked for, by its id; a schedule's, when it's next due, where it has one (ms; the task box's has none: it hasn't started). */
export type Listed = NewTrigger & { id: string; nextAt?: number };

/**
 * Each kind: its icon (where it's added, and its trigger's row after, in the same place), what adds one and its key, and one as it's
 * added (every day at 9:00 AM; every pull request but drafts, on the default events).
 */
const KINDS: Record<TriggerKind, { icon: LucideIcon; add: string; key: string; made: () => NewTrigger }> = {
  schedule: { icon: Clock, add: "Schedule", key: "s", made: () => ({ kind: "schedule", schedule: newSchedule() }) },
  pull_request: { icon: GitPullRequest, add: "Pull requests", key: "p", made: () => ({ kind: "pull_request", rule: anyPullRequest() }) },
};
/** Their order in the menu, which never changes as one's added or removed. */
const ORDER: TriggerKind[] = ["schedule", "pull_request"];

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
  const all = [...trigger.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemcheckbox], button, input, [tabindex]")].filter((el) => el.matches("[role=menuitem], [role=menuitemcheckbox]") || (el.tabIndex >= 0 && !el.matches(":disabled")));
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
 * yet, "Starts when sent, then tomorrow at 9:00 AM"); what starts a pull request rule's runs.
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
 * One trigger: its row, a menu's entry of two lines (its kind's icon; when it runs, its caret after; under that, a schedule's next run,
 * or what a rule takes while its fields are shut), which opens its fields under it; at the row's end its Remove, there while the row's
 * pointed at, the keys are in it, or it's open, the row lit all the while it's pointed at (a button in a row). Delete on the row removes it too.
 */
function TriggerRow({ trigger, projectId, open, onToggle, onChange, onRemove }: RowProps) {
  const fields = useId();
  const now = useNow();
  const Icon = KINDS[trigger.kind].icon;
  const about = aboutOf(trigger, now);
  /**
   * Gone, the keys aren't left on nothing: by the keys, they're on the row after it (else the one before, else what adds one); by the
   * pointer, on its menu, nothing lit that isn't pointed at.
   */
  const remove = (from: HTMLElement, byKeys: boolean) => {
    const own = from.closest(".trigger");
    const list = own?.closest(".trigger-list");
    const rows = [...(list?.querySelectorAll<HTMLElement>(".trigger-row, .trigger-add") ?? [])].filter((el) => !own?.contains(el));
    const after = rows.find((el) => own && own.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) ?? rows.at(-1);
    const menu = from.closest<HTMLElement>('[role="menu"]');
    (byKeys ? after ?? menu : menu)?.focus();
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
            {/* What a rule takes, said while its fields, which say it, are shut; a schedule's next run, which they don't, always. */}
            {(trigger.kind === "schedule" || !open) && <span className="trigger-about">{about}</span>}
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

/** What adds one of a kind while there's none: an entry, its kind's icon and name and its key, there in its kind's place. */
function AddRow({ kind, onAdd }: { kind: TriggerKind; onAdd: (asked: NewTrigger) => void }) {
  const { icon: Icon, add, key } = KINDS[kind];
  return (
    <PanelItem className="trigger-add" data-key={key} aria-keyshortcuts={key.toUpperCase()} onPick={() => onAdd(KINDS[kind].made())}>
      <Icon size={14} />
      <span className="label">{add}</span>
      <Keys keys={key.toUpperCase()} className="menu-key" hidden />
    </PanelItem>
  );
}

interface ListProps {
  triggers: readonly Listed[];
  /** The project of the session they're for: its main branch is offered to a pull request rule. */
  projectId?: string | null | undefined;
  /** How many there can be: none are offered at that many (the task box's: one). */
  most: number;
  /** The id a new one's given. */
  newId: () => string;
  onAdd: (id: string, asked: NewTrigger) => void;
  onChange: (id: string, next: NewTrigger) => void;
  onRemove: (id: string) => void;
}

/**
 * The triggers there are, by kind, a schedule's first, and what adds one of a kind there's none of (one of each from here; an agent can
 * add more, each its row). One open at a time: one alone opens open, its fields right there; several, shut, a row each to read down; one
 * added is the one open. A line between the kinds where one has a trigger. As wide whatever's in it.
 */
export function TriggerList({ triggers, projectId, most, newId, onAdd, onChange, onRemove }: ListProps) {
  const [only] = triggers;
  const [open, setOpen] = useState<string | null>(() => (only && triggers.length === 1 ? only.id : null));
  const add = (asked: NewTrigger) => {
    const id = newId();
    setOpen(id);
    onAdd(id, asked);
  };
  const room = triggers.length < most;
  const places = ORDER.map((kind) => {
    const of = triggers.filter((t) => t.kind === kind);
    const rows: ReactNode[] = of.map((trigger) => (
      <TriggerRow key={trigger.id} trigger={trigger} projectId={projectId} open={open === trigger.id} onToggle={() => setOpen(open === trigger.id ? null : trigger.id)} onChange={(next) => onChange(trigger.id, next)} onRemove={() => onRemove(trigger.id)} />
    ));
    return { kind, set: of.length > 0, rows: of.length === 0 && room ? [<AddRow key="add" kind={kind} onAdd={add} />] : rows };
  }).filter((place) => place.rows.length > 0);
  return (
    <div className="trigger-list">
      {places.map((place, i) => (
        <Fragment key={place.kind}>
          {i > 0 && (place.set || places[i - 1]?.set) && <div role="separator" className="menu-separator" />}
          {place.rows}
        </Fragment>
      ))}
    </div>
  );
}
