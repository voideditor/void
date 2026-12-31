import { ChevronDown } from "lucide-react";
import { ToggleGroup } from "radix-ui";
import { useState } from "react";
import { COUNTS, countOf, scheduleAt } from "../shared/schedule";
import type { Every, Schedule } from "../shared/types";
import { Picker } from "./Picker";
import { Dropdown } from "./RightClickMenu";
import { dayName, scheduleText, UNITS, WEEK } from "./scheduleWords";
import { FieldRow } from "./ui/Fields";
import { Stepper } from "./ui/Stepper";

export { scheduleText } from "./scheduleWords";

/**
 * When a session's schedule runs (docs/design.md, Schedule), as a calendar's repeat is: how often, picked from the few ways most do
 * (every hour, every day, weekdays, every week, every month), then when in it, a row each by its name in plain words (How often, Days,
 * Time: Mathew's call, Dec 31, of Repeat and At, "less curt"). Anything else is Custom: every so many minutes, hours, days, weeks or
 * months; and Never, none, as Apple's Reminders has it: a way picked from it makes one, Never takes one off. Each field's kept as
 * another way's picked and back: every hour to every day keeps the minute, every day to every week the time.
 */
type Way = "never" | "hour" | "day" | "weekdays" | "week" | "month" | "custom";
const WAYS: [Way, string][] = [
  ["never", "Never"],
  ["hour", "Every hour"],
  ["day", "Every day"],
  ["weekdays", "Weekdays"],
  ["week", "Every week"],
  ["month", "Every month"],
  ["custom", "Custom…"],
];
const EVERY: Every[] = ["minute", "hour", "day", "week", "month"];
const MON_TO_FRI = [1, 2, 3, 4, 5];
const two = (n: number) => String(n).padStart(2, "0");
const isWeekdays = (days: readonly number[]) => days.length === 5 && MON_TO_FRI.every((d) => days.includes(d));

/** The way a schedule says it repeats: one of the few, where it's every one of something; else Custom; none, Never. */
function wayOf(schedule: Schedule | null): Way {
  if (!schedule) return "never";
  if (countOf(schedule) !== 1 || schedule.every === "minute") return "custom";
  if (schedule.every !== "week") return schedule.every;
  return isWeekdays(schedule.days) ? "weekdays" : "week";
}

/** Whether a schedule can be shown as `way`: Custom shows any; Every week, any week's days (Monday to Friday too, as they're picked). */
const shows = (way: Way, schedule: Schedule | null) => (way === "custom" && !!schedule) || way === wayOf(schedule) || (way === "week" && wayOf(schedule) === "weekdays");

/** A schedule as `way` has it, its other fields as they were. Every week, from weekdays: one day, today's. */
function picked(schedule: Schedule, way: Exclude<Way, "never">): Schedule {
  if (way === "custom") return schedule;
  if (way === "weekdays") return { ...schedule, every: "week", interval: 1, days: MON_TO_FRI };
  if (way !== "week") return { ...schedule, every: way, interval: 1 };
  return { ...schedule, every: "week", interval: 1, days: isWeekdays(schedule.days) || schedule.days.length === 0 ? [new Date().getDay()] : schedule.days };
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

/** Custom's own line: every how many of what. Its count's kept as its unit changes, but for minutes from one: every 15 of those. */
function EveryLine({ schedule, onChange }: { schedule: Schedule; onChange: (schedule: Schedule) => void }) {
  const { every } = schedule;
  const n = countOf(schedule);
  const unit = (next: Every) => onChange({ ...schedule, every: next, interval: next === "minute" && n === 1 ? COUNTS.minute.first : Math.min(n, COUNTS[next].most) });
  return (
    <FieldRow label="Every" several>
      <Stepper value={n} range={[1, COUNTS[every].most]} label={`How many ${UNITS[every][1]}`} onValue={(interval) => onChange({ ...schedule, interval })} />
      <Picker label="Unit" value={every} options={EVERY.map((value) => ({ value, label: UNITS[value][n === 1 ? 0 : 1] }))} onChange={(next) => unit(EVERY.find((e) => e === next) ?? every)} />
    </FieldRow>
  );
}

/** When in what it repeats by: an hour's minute past it; a week's days; a month's day; and a time of day. Minutes have none. */
function WhenLines({ schedule, onChange }: { schedule: Schedule; onChange: (schedule: Schedule) => void }) {
  const { every, minute } = schedule;
  if (every === "minute") return null;
  if (every === "hour") {
    return (
      <FieldRow label="Minutes past the hour">
        <Stepper value={minute} range={[0, 59]} round label="Minutes past the hour" onValue={(m) => onChange({ ...schedule, minute: m })} />
      </FieldRow>
    );
  }
  return (
    <>
      {every === "week" && (
        <FieldRow label="Days" several>
          <DaysField schedule={schedule} onChange={onChange} />
        </FieldRow>
      )}
      {every === "month" && (
        <FieldRow label="Day">
          <Stepper value={schedule.date ?? 1} range={[1, 31]} label="Day of the month" onValue={(date) => onChange({ ...schedule, date })} />
        </FieldRow>
      )}
      <FieldRow label="Time">
        <TimeField schedule={schedule} onChange={onChange} />
      </FieldRow>
    </>
  );
}

/** Its fields past How often: Custom's count, then when in what it repeats by (Weekdays' days are said: only its time's left to set). */
function RestOf({ way, schedule, onChange }: { way: Way; schedule: Schedule; onChange: (schedule: Schedule) => void }) {
  return (
    <>
      {way === "custom" && <EveryLine schedule={schedule} onChange={onChange} />}
      {way === "weekdays" ? (
        <FieldRow label="Time">
          <TimeField schedule={schedule} onChange={onChange} />
        </FieldRow>
      ) : (
        <WhenLines schedule={schedule} onChange={onChange} />
      )}
    </>
  );
}

/**
 * Its fields, in a menu: each change at once (`onChange`). With none (`schedule` null), How often alone, at Never: a way picked makes one,
 * every day at 9:00 AM till it's changed, as that way has it; Never takes one off (`onChange(null)`). `next`: when it next runs, in words,
 * under its fields while it has one.
 */
export function ScheduleFields({ schedule, next, onChange }: { schedule: Schedule | null; next?: string | undefined; onChange: (schedule: Schedule | null) => void }) {
  // The way picked, kept while the schedule can be shown so: Custom picked for every day stays Custom; Every week stays as its days become Monday to Friday.
  const [asked, setAsked] = useState<Way>(() => wayOf(schedule));
  const way = shows(asked, schedule) ? asked : wayOf(schedule);
  const pick = (chosen: string) => {
    const to = WAYS.find(([w]) => w === chosen)?.[0];
    if (!to || to === way) return;
    setAsked(to);
    if (to === "never") onChange(null);
    else if (to !== "custom" || !schedule) onChange(picked(schedule ?? newSchedule(), to));
  };
  return (
    <div className="fields schedule" role="group" aria-label="Schedule">
      <FieldRow label="How often">
        <Picker label="How often" value={way} options={WAYS.map(([value, label]) => ({ value, label }))} onChange={pick} />
      </FieldRow>
      {schedule && <RestOf way={way} schedule={schedule} onChange={onChange} />}
      {schedule && next && <p className="fields-note">{next}</p>}
    </div>
  );
}

/**
 * A schedule made now: every `every` (a day, unless given) at 9:00 AM, on now's weekday and date: the commonest one in a click (at now's
 * minute till Dec 28, which read "Every day at 2:37 PM" and had to be set right).
 */
export const newSchedule = (every: Every = "day"): Schedule => ({ ...scheduleAt(every, Date.now()), hour: 9, minute: 0 });

/**
 * A schedule's pill: a picker saying when (scheduleText), its menu its fields (`next` under them), lined up with its right as a setting's
 * is. The task box's.
 */
export function SchedulePill({ schedule, next, onChange }: { schedule: Schedule; next?: string; onChange: (schedule: Schedule | null) => void }) {
  return (
    <Dropdown
      align="end"
      entries={[{ id: "schedule", panel: <ScheduleFields schedule={schedule} next={next} onChange={onChange} /> }]}
      trigger={
        <button type="button" className="pill" aria-label="How often">
          <span className="pill-label">{scheduleText(schedule)}</span>
          <ChevronDown size={12} className="pill-chevron" />
        </button>
      }
    />
  );
}
