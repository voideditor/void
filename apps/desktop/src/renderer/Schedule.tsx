import { ToggleGroup } from "radix-ui";
import { useState, type KeyboardEvent } from "react";
import { nextRun, scheduleAt } from "../shared/schedule";
import type { Every, Schedule } from "../shared/types";
import { Dropdown, MenuButton } from "./RightClickMenu";

/**
 * When a recurring task's asked again (docs/design.md, Schedule): Hourly, Daily or Weekly (Never too, for a task that may
 * not repeat), then what that needs, each finer one kept as it's made coarser and back: hourly, at a minute past the hour;
 * daily, at a time (that minute, an hour added); weekly, on some days at that time. So going from hourly to daily keeps
 * the minute, daily to weekly the time, and weekly to daily and back the days.
 */
const PERIODS: [Every, string][] = [["hour", "Hourly"], ["day", "Daily"], ["week", "Weekly"]];
const NEVER = "never";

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

function daysText(days: number[]): string {
  const on = new Set(days);
  if (on.size === 7) return "Every day";
  if (on.size === 5 && [1, 2, 3, 4, 5].every((d) => on.has(d))) return "Weekdays";
  if (on.size === 2 && on.has(0) && on.has(6)) return "Weekends";
  const [only] = days;
  if (on.size === 1 && only !== undefined) return `Every ${dayName(only, "long")}`;
  return WEEK.filter((d) => on.has(d)).map((d) => dayName(d, "short")).join(", ");
}

/** It in a few words: "Every hour at :15", "Every day at 9:15 AM", "Weekdays at 9:15 AM", "Mon, Wed at 9:15 AM". */
export function scheduleText({ every, minute, hour, days }: Schedule): string {
  if (every === "hour") return minute === 0 ? "Every hour on the hour" : `Every hour at ${pastText(minute)}`;
  return `${every === "day" ? "Every day" : daysText(days)} at ${timeOf(hour, minute)}`;
}

/** A minute past the hour in words: "1 minute past", "23 minutes past" (never ":23", which reads as a time with its hour cut off). */
const pastText = (minute: number) => `${minute} ${minute === 1 ? "minute" : "minutes"} past`;

/** When it's next asked, from now: "Today at 3:15 PM", "Tomorrow at 9:00 AM", "Wed at 9:00 AM". */
function nextText(schedule: Schedule): string {
  const next = new Date(nextRun(schedule, Date.now()));
  const ahead = Math.round((new Date(next).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  const day = ["Today", "Tomorrow"][ahead] ?? dayName(next.getDay(), "short");
  return `${day} at ${timeOf(next.getHours(), next.getMinutes())}`;
}

/** Keys typed in it stay in it: the menu it's in would take them (its letters, its arrows, Tab), all but Escape, which closes it. */
const ownKeys = (e: KeyboardEvent) => e.key !== "Escape" && e.stopPropagation();

/** The minute past the hour, ":15": its two digits typed (kept while they're not one yet), or ↑ ↓ a minute on, round the hour. */
function MinuteField({ minute, onMinute }: { minute: number; onMinute: (minute: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <input
      className="input schedule-minute"
      aria-label="Minute past the hour"
      inputMode="numeric"
      value={typed ?? String(minute)}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, "").slice(-2);
        setTyped(digits);
        if (digits !== "" && Number(digits) < 60) onMinute(Number(digits));
      }}
      onBlur={() => setTyped(null)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        setTyped(null);
        onMinute((minute + (e.key === "ArrowUp" ? 1 : 59)) % 60);
      }}
    />
  );
}

/** Its time: the minute past the hour, hourly (At 23 minutes past the hour); else a time of day (the system's field: typed, or ↑ ↓ on its hour, minute and AM/PM). */
function AtField({ schedule, onChange }: { schedule: Schedule; onChange: (schedule: Schedule) => void }) {
  const { every, hour, minute } = schedule;
  return (
    <label className="schedule-at">
      <span className="schedule-at-word">At</span>
      {every === "hour" ? (
        <>
          <MinuteField minute={minute} onMinute={(m) => onChange({ ...schedule, minute: m })} />
          <span className="schedule-at-word">{minute === 1 ? "minute" : "minutes"} past the hour</span>
        </>
      ) : (
        <input
          type="time"
          className="input schedule-time"
          aria-label="Time"
          value={`${two(hour)}:${two(minute)}`}
          onChange={(e) => {
            const [h, m] = e.target.value.split(":").map(Number);
            if (h !== undefined && m !== undefined && !Number.isNaN(h) && !Number.isNaN(m)) onChange({ ...schedule, hour: h, minute: m });
          }}
        />
      )}
    </label>
  );
}

/**
 * Its fields (in a menu, Repeats; in the task box, how often a recurring task's asked): `schedule` null, it doesn't repeat
 * (Never picked: `never`, it can be). Each change at once (`onChange`; null, Never). `next`: when it's next asked, under them.
 */
export function ScheduleFields({ schedule, onChange, never = false, next = false }: { schedule: Schedule | null; onChange: (schedule: Schedule | null) => void; never?: boolean; next?: boolean }) {
  const periods = never ? [[NEVER, "Never"] as const, ...PERIODS] : PERIODS;
  const pick = (value: string) => {
    if (value === NEVER) return onChange(null);
    const every = PERIODS.find(([p]) => p === value)?.[0];
    // Its other fields as they were (a task that didn't repeat: now's minute, hour and day, as one made now has).
    if (every) onChange({ ...(schedule ?? scheduleAt(every, Date.now())), every });
  };
  return (
    <div className="schedule" onKeyDown={ownKeys}>
      <ToggleGroup.Root type="single" className="schedule-every" aria-label="Repeats" value={schedule?.every ?? NEVER} onValueChange={(value) => value && pick(value)}>
        {periods.map(([value, label]) => (
          <ToggleGroup.Item key={value} value={value} className="schedule-option">
            {label}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
      {schedule?.every === "week" && (
        // One day at least: the last one on stays on.
        <ToggleGroup.Root type="multiple" className="schedule-days" aria-label="Days" value={schedule.days.map(String)} onValueChange={(days) => days.length > 0 && onChange({ ...schedule, days: days.map(Number).sort((a, b) => a - b) })}>
          {WEEK.map((day) => (
            <ToggleGroup.Item key={day} value={String(day)} className="schedule-day" aria-label={dayName(day, "long")}>
              {dayName(day, "narrow")}
            </ToggleGroup.Item>
          ))}
        </ToggleGroup.Root>
      )}
      {schedule && <AtField schedule={schedule} onChange={onChange} />}
      {schedule && next && <span className="schedule-next">Next: {nextText(schedule)}</span>}
    </div>
  );
}

const keyOf = (s: Schedule | null) => (s ? `${s.every} ${s.hour}:${s.minute} ${s.days.join()}` : "never");

/**
 * Repeats' fields, as a task's menu has them (docs/design.md, Schedule): what's picked held till Save, which closes the menu
 * and only then changes when it's asked (its row moving, if it does, once the menu's gone); Escape leaves it as it was.
 */
export function ScheduleDraft({ schedule, onSave }: { schedule: Schedule | null; onSave: (schedule: Schedule | null) => void }) {
  const [draft, setDraft] = useState(schedule);
  // Save, once there's something to save.
  return (
    <div className="schedule-draft">
      <ScheduleFields never next schedule={draft} onChange={setDraft} />
      {keyOf(draft) !== keyOf(schedule) && (
        <div className="schedule-save">
          <MenuButton label="Save" onSelect={() => onSave(draft)} />
        </div>
      )}
    </div>
  );
}

/** A schedule made now: every `every`, at now's minute, hour and day (when one made now would next be asked, as it was). */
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
