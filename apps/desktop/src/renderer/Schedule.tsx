import { Tabs, ToggleGroup } from "radix-ui";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { COUNTS, countOf, nextRun, scheduleAt } from "../shared/schedule";
import type { Every, Schedule } from "../shared/types";
import { Dropdown, MenuButton } from "./RightClickMenu";
import { Keys } from "./ui/Keys";

/**
 * When a recurring task's asked again (docs/design.md, Schedule), as a calendar's repeat is: down its left, tabs (Never, for
 * a task that may not repeat; Minutes, Hourly, Daily, Weekly, Monthly); at their right, the one picked's fields: Every N of
 * them, then when in them (a minute past the hour; a week's days; a month's day; a time of day). Each field's kept as
 * another tab's picked and back: hourly to daily keeps the minute, daily to weekly the time, weekly to daily and back the days.
 */
const PERIODS: [Every, string][] = [
  ["minute", "Minutes"],
  ["hour", "Hourly"],
  ["day", "Daily"],
  ["week", "Weekly"],
  ["month", "Monthly"],
];
const NEVER = "never";
const UNITS: Record<Every, [string, string]> = { minute: ["minute", "minutes"], hour: ["hour", "hours"], day: ["day", "days"], week: ["week", "weeks"], month: ["month", "months"] };
const unitOf = (every: Every, n: number) => UNITS[every][n === 1 ? 0 : 1];

/** This computer's week, its first day first (Sunday in the US, Monday in much of the world). */
const WEEK = (() => {
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number } };
  const first = (locale.getWeekInfo?.().firstDay ?? 7) % 7;
  return Array.from({ length: 7 }, (_, i) => (first + i) % 7);
})();

/** A weekday's name (0 Sunday), as long as asked: 7 January 2024 was a Sunday. */
const dayName = (day: number, weekday: "narrow" | "short" | "long") => new Intl.DateTimeFormat(undefined, { weekday }).format(new Date(2024, 0, 7 + day));
const timeOf = (hour: number, minute: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(2024, 0, 1, hour, minute));
const two = (n: number) => String(n).padStart(2, "0");
const DATE = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/** A month's day in words: 1st, 2nd, 3rd, 22nd. */
const ORDINALS = new Intl.PluralRules("en-US", { type: "ordinal" });
const SUFFIXES: Partial<Record<Intl.LDMLPluralRule, string>> = { one: "st", two: "nd", few: "rd" };
const nth = (n: number) => `${n}${SUFFIXES[ORDINALS.select(n)] ?? "th"}`;

/** Its days, in a few words: "every day", "weekdays", "weekends", "Monday" (one), "Mon, Wed". */
function daysWords(days: number[]): string {
  const on = new Set(days);
  if (on.size === 7) return "every day";
  if (on.size === 5 && [1, 2, 3, 4, 5].every((d) => on.has(d))) return "weekdays";
  if (on.size === 2 && on.has(0) && on.has(6)) return "weekends";
  const [only] = days;
  if (on.size === 1 && only !== undefined) return dayName(only, "long");
  return WEEK.filter((d) => on.has(d)).map((d) => dayName(d, "short")).join(", ");
}

/** A week's: "Weekdays", "Every Monday", "Mon, Wed"; every other week or more, "Every 2 weeks on Mon, Wed". */
function weekWords(days: number[], n: number): string {
  const words = daysWords(days);
  if (n > 1) return `Every ${n} weeks${words === "every day" ? ", every day" : ` on ${words}`}`;
  if (new Set(days).size === 1) return `Every ${words}`;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A minute past the hour in words: "1 minute past", "23 minutes past" (never ":23", which reads as a time with its hour cut off). */
const pastText = (minute: number) => `${minute} ${minute === 1 ? "minute" : "minutes"} past`;

/**
 * It in a few words: "Every 15 minutes", "Every hour at 15 minutes past", "Every 2 hours on the hour", "Every day at 9:15 AM",
 * "Every 3 days at 9:15 AM", "Weekdays at 9:15 AM", "Every 2 weeks on Mon, Wed at 9:15 AM", "Every month on the 1st at 9:15 AM".
 */
export function scheduleText(schedule: Schedule): string {
  const n = countOf(schedule);
  const { every, minute, hour } = schedule;
  const often = n === 1 ? `Every ${UNITS[every][0]}` : `Every ${n} ${UNITS[every][1]}`;
  if (every === "minute") return often;
  if (every === "hour") return `${often} ${minute === 0 ? "on the hour" : `at ${pastText(minute)}`}`;
  const at = `at ${timeOf(hour, minute)}`;
  if (every === "week") return `${weekWords(schedule.days, n)} ${at}`;
  if (every === "month") return `${often} on the ${nth(schedule.date ?? 1)} ${at}`;
  return `${often} ${at}`;
}

/** When it's next asked, from now: "Today at 3:15 PM", "Tomorrow at 9:00 AM", "Wed at 9:00 AM"; a week off or more, "Jan 15 at 9:00 AM". */
function nextText(schedule: Schedule): string {
  const next = new Date(nextRun(schedule, Date.now()));
  const ahead = Math.round((new Date(next).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  const at = timeOf(next.getHours(), next.getMinutes());
  if (ahead < 2) return `${ahead === 1 ? "Tomorrow" : "Today"} at ${at}`;
  return `${ahead < 7 ? dayName(next.getDay(), "short") : DATE.format(next)} at ${at}`;
}

/** Keys typed in it stay in it: the menu it's in would take them (its letters, its arrows, Tab), all but Escape, which closes it. */
const ownKeys = (e: KeyboardEvent) => e.key !== "Escape" && e.stopPropagation();

/** Whether a key's typed into a field (a number's, a time's), not pressed to pick a tab. */
const typing = (e: KeyboardEvent) => e.target instanceof HTMLInputElement;

/**
 * A number in a small field: its digits typed (kept while they're not one yet), or ↑ ↓ one on, held at its ends (`round`:
 * round them instead, as a minute past the hour goes round the hour).
 */
function NumberField({ value, range, label, round = false, onValue }: { value: number; range: [number, number]; label: string; round?: boolean; onValue: (value: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const [least, most] = range;
  const step = (by: number) => {
    const next = value + by;
    if (round && next > most) return onValue(least);
    if (round && next < least) return onValue(most);
    onValue(Math.min(most, Math.max(least, next)));
  };
  return (
    <input
      className="input schedule-number"
      aria-label={label}
      inputMode="numeric"
      value={typed ?? String(value)}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, "").slice(-2);
        setTyped(digits);
        if (digits !== "" && Number(digits) >= least && Number(digits) <= most) onValue(Number(digits));
      }}
      onBlur={() => setTyped(null)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        setTyped(null);
        step(e.key === "ArrowUp" ? 1 : -1);
      }}
    />
  );
}

/** A line of its fields: a word before, the field, words after; the words before in a column of their own, so fields line up. */
function Line({ word, children }: { word: string; children: ReactNode }) {
  return (
    <div className="schedule-line">
      <span className="schedule-word">{word}</span>
      {children}
    </div>
  );
}

/** Its time of day: the system's field (typed, or ↑ ↓ on its hour, minute and AM/PM). */
function TimeField({ schedule, onChange }: { schedule: Schedule; onChange: (schedule: Schedule) => void }) {
  return (
    <input
      type="time"
      className="input schedule-time"
      aria-label="Time"
      value={`${two(schedule.hour)}:${two(schedule.minute)}`}
      onChange={(e) => {
        const [h, m] = e.target.value.split(":").map(Number);
        if (h !== undefined && m !== undefined && !Number.isNaN(h) && !Number.isNaN(m)) onChange({ ...schedule, hour: h, minute: m });
      }}
    />
  );
}

/** A week's days, round, each its letter (its name its label), the week starting where this computer's does; one at least on. */
function DaysField({ schedule, onChange }: { schedule: Schedule; onChange: (schedule: Schedule) => void }) {
  return (
    <ToggleGroup.Root type="multiple" className="schedule-days" aria-label="Days" value={schedule.days.map(String)} onValueChange={(days) => days.length > 0 && onChange({ ...schedule, days: days.map(Number).sort((a, b) => a - b) })}>
      {WEEK.map((day) => (
        <ToggleGroup.Item key={day} value={String(day)} className="schedule-day" aria-label={dayName(day, "long")}>
          {dayName(day, "narrow")}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}

/** The tab picked's fields: Every N of them; then an hour's minute past it, a week's days, a month's day, and a time of day. */
function PeriodFields({ schedule, onChange }: { schedule: Schedule; onChange: (schedule: Schedule) => void }) {
  const { every, minute } = schedule;
  const n = countOf(schedule);
  const set = (part: Partial<Schedule>) => onChange({ ...schedule, ...part });
  return (
    <>
      <Line word="Every">
        <NumberField value={n} range={[1, COUNTS[every].most]} label={`How many ${UNITS[every][1]}`} onValue={(interval) => set({ interval })} />
        <span className="schedule-word">{unitOf(every, n)}</span>
      </Line>
      {every === "hour" && (
        <Line word="At">
          <NumberField value={minute} range={[0, 59]} round label="Minute past the hour" onValue={(m) => set({ minute: m })} />
          <span className="schedule-word">{minute === 1 ? "minute" : "minutes"} past</span>
        </Line>
      )}
      {every === "week" && (
        <Line word="On">
          <DaysField schedule={schedule} onChange={onChange} />
        </Line>
      )}
      {every === "month" && (
        <Line word="On day">
          <NumberField value={schedule.date ?? 1} range={[1, 31]} label="Day of the month" onValue={(date) => set({ date })} />
        </Line>
      )}
      {every !== "minute" && every !== "hour" && (
        <Line word="At">
          <TimeField schedule={schedule} onChange={onChange} />
        </Line>
      )}
    </>
  );
}

/**
 * Its fields (in a menu, Repeats; in the task box, how often a recurring task's asked): `schedule` null, it doesn't repeat
 * (Never picked: `never`, it can be). Each change at once (`onChange`; null, Never). `next`: when it's next asked, under
 * them; `footer`, at their bottom right.
 */
export function ScheduleFields({ schedule, onChange, never = false, next = false, footer }: { schedule: Schedule | null; onChange: (schedule: Schedule | null) => void; never?: boolean; next?: boolean; footer?: ReactNode }) {
  const periods = never ? [[NEVER, "Never"] as const, ...PERIODS] : PERIODS;
  // Each tab's key, as a menu's entries have them: Never 0, then 1 to 5.
  const keyOf = (period: string) => String(period === NEVER ? 0 : PERIODS.findIndex(([p]) => p === period) + 1);
  const value = schedule?.every ?? NEVER;
  const pick = (picked: string) => {
    if (picked === NEVER) return onChange(null);
    const every = PERIODS.find(([p]) => p === picked)?.[0];
    if (!every) return;
    // Its other fields as they were (a task that didn't repeat: now's minute, hour, day and date, as one made now has); its
    // count, the one its kind starts at: every 2 hours isn't every 2 days.
    const was = schedule ?? scheduleAt(every, Date.now());
    onChange({ ...was, every, interval: COUNTS[every].first });
  };
  return (
    <Tabs.Root
      className="schedule"
      orientation="vertical"
      activationMode="manual"
      value={value}
      onValueChange={pick}
      onKeyDown={(e) => {
        // A tab's key, pressed anywhere in it but a field: that tab, as its click.
        const period = typing(e) ? undefined : periods.find(([p]) => keyOf(p) === e.key)?.[0];
        if (period) {
          e.preventDefault();
          pick(period);
        }
        ownKeys(e);
      }}
    >
      <Tabs.List className="schedule-every" aria-label="Repeats">
        {/* Each its key at its right; pressed in the menu it's in (the focus on its entry), it's clicked (data-key). */}
        {periods.map(([period, label]) => (
          <Tabs.Trigger key={period} value={period} className="schedule-option" data-key={keyOf(period)} aria-keyshortcuts={keyOf(period)} onClick={() => pick(period)}>
            <span className="label">{label}</span>
            <Keys keys={keyOf(period)} className="menu-key" hidden />
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      <Tabs.Content key={value} value={value} className="schedule-fields" tabIndex={-1}>
        {schedule && <PeriodFields schedule={schedule} onChange={onChange} />}
        {schedule && next && <span className="schedule-next">Next: {nextText(schedule)}</span>}
        {footer && <div className="schedule-save">{footer}</div>}
      </Tabs.Content>
    </Tabs.Root>
  );
}

const keyOf = (s: Schedule | null) => (s ? `${s.every} ${countOf(s)} ${s.hour}:${s.minute} ${s.days.join()} ${s.date ?? ""}` : "never");

/** A draft's: when it's counted from goes, so its Next is counted from now, as a saved change is. */
function fresh(schedule: Schedule | null): Schedule | null {
  if (!schedule) return null;
  const { from: _, ...rest } = schedule;
  return rest;
}

/**
 * Repeats' fields, as a task's menu has them (docs/design.md, Schedule): what's picked held till Save, which closes the menu
 * and only then changes when it's asked (its row moving, if it does, once the menu's gone); Escape leaves it as it was. A
 * task that doesn't repeat opens on Daily picked (at now's time), as if it had just been clicked: its fields, not an empty
 * panel, and Save.
 */
export function ScheduleDraft({ schedule, onSave }: { schedule: Schedule | null; onSave: (schedule: Schedule | null) => void }) {
  const [draft, setDraft] = useState<Schedule | null>(() => schedule ?? newSchedule());
  // Save, once there's something to save.
  const save = keyOf(draft) !== keyOf(schedule) && <MenuButton label="Save" onSelect={() => onSave(draft)} />;
  return <ScheduleFields never next schedule={draft} onChange={(changed) => setDraft(fresh(changed))} footer={save} />;
}

/** A schedule made now: every `every`, at now's minute, hour, day and date (when one made now would next be asked, as it was). */
export const newSchedule = (every: Every = "day"): Schedule => scheduleAt(every, Date.now());

/** In the task box, a recurring task's: a pill saying when (scheduleText), its menu its fields (lined up with its right). */
export function SchedulePill({ schedule, onChange }: { schedule: Schedule; onChange: (schedule: Schedule) => void }) {
  return (
    <Dropdown
      align="end"
      entries={[{ id: "schedule", panel: <ScheduleFields schedule={schedule} onChange={(next) => next && onChange(next)} /> }]}
      trigger={
        <button type="button" className="pill" aria-label="How often">
          <span className="pill-label">{scheduleText(schedule)}</span>
        </button>
      }
    />
  );
}
