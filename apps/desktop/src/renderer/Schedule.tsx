import { ChevronDown, Repeat } from "lucide-react";
import { RadioGroup, ToggleGroup } from "radix-ui";
import { COUNTS, countOf, scheduleAt } from "../shared/schedule";
import type { Every, Schedule } from "../shared/types";
import { useNow } from "./clock";
import { Dropdown } from "./RightClickMenu";
import { dayName, nextRuns, scheduleText, timesWords, UNITS, WEEK } from "./scheduleWords";
import { FieldsLine, ownKeys } from "./ui/Fields";
import { Stepper } from "./ui/Stepper";

export { scheduleText } from "./scheduleWords";

/**
 * When a trigger's schedule runs (docs/design.md, Schedule), as a calendar's repeat is, in two lines that read as it's said:
 * every [2] [Min Hour Day Week Month], then when in it: at a minute past the hour; at a time of day, on a week's days or a
 * month's day. Each field's kept as another kind's picked and back: hourly to daily keeps the minute, daily to weekly the time,
 * weekly to daily and back the days.
 */
const PERIODS: [Every, string][] = [
  ["minute", "Min"],
  ["hour", "Hour"],
  ["day", "Day"],
  ["week", "Week"],
  ["month", "Month"],
];
const two = (n: number) => String(n).padStart(2, "0");
const named = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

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
        <ToggleGroup.Item key={day} value={String(day)} className="toggle schedule-day" aria-label={dayName(day, "long")}>
          {dayName(day, "narrow")}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}

/** Every so many minutes has nothing more to set: when it next runs, three times of it, in its fields' place. */
function NextTimes({ schedule }: { schedule: Schedule }) {
  const now = useNow();
  return <span className="fields-words">{timesWords(nextRuns(schedule, now, 3))}…</span>;
}

/** When in the kind picked: an hour's minute past it; a time of day, with a week's days or a month's day; a minute's, when it next runs. */
function When({ schedule, onChange }: { schedule: Schedule; onChange: (schedule: Schedule) => void }) {
  const { every, minute } = schedule;
  if (every === "minute") return <NextTimes schedule={schedule} />;
  if (every === "hour") {
    return (
      <>
        <Stepper value={minute} range={[0, 59]} round label="Minute past the hour" onValue={(m) => onChange({ ...schedule, minute: m })} />
        <span className="fields-words">past the hour</span>
      </>
    );
  }
  return (
    <>
      <TimeField schedule={schedule} onChange={onChange} />
      {every === "week" && <DaysField schedule={schedule} onChange={onChange} />}
      {every === "month" && (
        <>
          <span className="fields-words">on day</span>
          <Stepper value={schedule.date ?? 1} range={[1, 31]} label="Day of the month" onValue={(date) => onChange({ ...schedule, date })} />
        </>
      )}
    </>
  );
}

/** Its fields, in a menu: each change at once (`onChange`). */
export function ScheduleFields({ schedule, onChange }: { schedule: Schedule; onChange: (schedule: Schedule) => void }) {
  const { every } = schedule;
  const pick = (picked: string) => {
    const next = PERIODS.find(([p]) => p === picked)?.[0];
    if (!next || next === every) return;
    // Its other fields as they were; its count, the one its kind starts at: every 2 hours isn't every 2 days.
    onChange({ ...schedule, every: next, interval: COUNTS[next].first });
  };
  return (
    <div className="fields schedule" role="group" aria-label="Schedule" onKeyDown={ownKeys}>
      <FieldsLine icon={<Repeat size={14} />} about="Repeats every">
        <Stepper value={countOf(schedule)} range={[1, COUNTS[every].most]} label={`How many ${UNITS[every][1]}`} onValue={(interval) => onChange({ ...schedule, interval })} />
        <RadioGroup.Root className="segmented small schedule-every" orientation="horizontal" aria-label="Unit" value={every} onValueChange={pick}>
          {PERIODS.map(([period, label]) => (
            <RadioGroup.Item key={period} className="tab schedule-option" value={period} aria-label={named(UNITS[period][1])}>
              {label}
            </RadioGroup.Item>
          ))}
        </RadioGroup.Root>
      </FieldsLine>
      <FieldsLine>
        <span className="fields-words">at</span>
        <When schedule={schedule} onChange={onChange} />
      </FieldsLine>
    </div>
  );
}

/** A schedule made now: every `every` (a day, unless given), at now's minute, hour, day and date (when one made now would next be asked). */
export const newSchedule = (every: Every = "day"): Schedule => scheduleAt(every, Date.now());

/**
 * A schedule's pill: a picker saying when (scheduleText), its menu its fields, lined up with its right as a setting's is. The
 * task box's.
 */
export function SchedulePill({ schedule, onChange }: { schedule: Schedule; onChange: (schedule: Schedule) => void }) {
  return (
    <Dropdown
      align="end"
      entries={[{ id: "schedule", panel: <ScheduleFields schedule={schedule} onChange={onChange} /> }]}
      trigger={
        <button type="button" className="pill" aria-label="How often">
          <span className="pill-label">{scheduleText(schedule)}</span>
          <ChevronDown size={12} className="pill-chevron" />
        </button>
      }
    />
  );
}
