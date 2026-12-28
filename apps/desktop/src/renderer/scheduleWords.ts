import { countOf, nextRun } from "../shared/schedule";
import type { Every, Schedule } from "../shared/types";

/** A schedule in words (docs/design.md, Schedule): when it runs, when it next does, and its parts' names. */

/** Each kind's unit, one and several. */
export const UNITS: Record<Every, [string, string]> = { minute: ["minute", "minutes"], hour: ["hour", "hours"], day: ["day", "days"], week: ["week", "weeks"], month: ["month", "months"] };

/** This computer's week, its first day first (Sunday in the US, Monday in much of the world). */
export const WEEK = (() => {
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number } };
  const first = (locale.getWeekInfo?.().firstDay ?? 7) % 7;
  return Array.from({ length: 7 }, (_, i) => (first + i) % 7);
})();

/** A weekday's name (0 Sunday), as long as asked: 7 January 2024 was a Sunday. */
export const dayName = (day: number, weekday: "narrow" | "short" | "long") => new Intl.DateTimeFormat(undefined, { weekday }).format(new Date(2024, 0, 7 + day));
const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const timeOf = (hour: number, minute: number) => TIME.format(new Date(2024, 0, 1, hour, minute));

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

/** When one set at `now` next runs, and then: its next `count` times (ms). One saved counts from when it was set (its `from`). */
export function nextRuns(schedule: Schedule, now: number, count: number): number[] {
  const set = { ...schedule, from: schedule.from ?? now };
  const times: number[] = [];
  for (let at = now; times.length < count; ) {
    at = nextRun(set, at);
    times.push(at);
  }
  return times;
}

const DAY = 24 * 3600_000;
/** How many days on from `now`'s `at`'s is, by the calendar. */
const daysOn = (at: number, now: number) => Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / DAY);
const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const DATE = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/** The day a time's on, from `now`: "Today", "Tomorrow", within the week its name ("Mon"), past that its date ("Jan 4"). */
function dayWords(at: number, now: number): string {
  const on = daysOn(at, now);
  if (on <= 0) return "Today";
  if (on === 1) return "Tomorrow";
  return (on < 7 ? WEEKDAY : DATE).format(at);
}

/**
 * When a schedule next runs, in a word or two beside what says how often: one with a time of day, the day ("Today",
 * "Tomorrow", "Mon", "Jan 4": its sentence has the time); every so many minutes or hours, the time ("3:15 PM"; "Tomorrow
 * 12:15 AM" past midnight).
 */
export function nextWords(every: Every, at: number, now: number): string {
  if (every !== "minute" && every !== "hour") return dayWords(at, now);
  return daysOn(at, now) > 0 ? `${dayWords(at, now)} ${TIME.format(at)}` : TIME.format(at);
}

/** The same whole, for its tooltip: "Runs next Mon Jan 4 at 9:15 AM". */
export const nextWhole = (at: number): string => `Runs next ${WEEKDAY.format(at)} ${DATE.format(at)} at ${TIME.format(at)}`;

/** A few times in a row, the day's half said once where they share it: "3:15, 3:30, 3:45 PM". */
export function timesWords(times: readonly number[]): string {
  const said = times.map((at) => TIME.format(at));
  const half = (text: string) => /\s?[AP]M$/i.exec(text)?.[0] ?? "";
  return said.map((text, i) => (i < said.length - 1 && half(text) !== "" && half(text) === half(said[i + 1] ?? "") ? text.slice(0, -half(text).length) : text)).join(", ");
}
