import type { Every, Schedule } from "./types";

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Each kind's count (Every N): how many at most (beyond, the next kind up says it: 90 minutes isn't, an hour and a half
 * isn't either), and the one it starts at, picked: every 15 minutes, else every one.
 */
export const COUNTS: Record<Every, { most: number; first: number }> = {
  minute: { most: 59, first: 15 },
  hour: { most: 23, first: 1 },
  day: { most: 31, first: 1 },
  week: { most: 52, first: 1 },
  month: { most: 12, first: 1 },
};

/** Its count, whole and in its kind's range (missing, 1). */
export const countOf = ({ every, interval }: Pick<Schedule, "every" | "interval">): number => Math.min(COUNTS[every].most, Math.max(1, Math.round(interval ?? 1)));

/** A schedule at a moment's minute, hour, weekday and date, every `every` (as many as its kind starts at): as one made then is. */
export function scheduleAt(every: Every, at: number): Schedule {
  const time = new Date(at);
  return { every, interval: COUNTS[every].first, minute: time.getMinutes(), hour: time.getHours(), days: [time.getDay()], date: time.getDate() };
}

/** Every `n` minutes from the minute it was set: the first after `from`. */
function nextMinute(n: number, start: number, from: number): number {
  const base = Math.floor(start / MINUTE) * MINUTE;
  return base + (Math.floor((from - base) / (n * MINUTE)) + 1) * n * MINUTE;
}

/** Every `n` hours at `minute` past, from the first such time after it was set: the first after `from`. */
function nextHour({ minute }: Schedule, n: number, start: number, from: number): number {
  const first = new Date(start);
  first.setSeconds(0, 0);
  first.setMinutes(minute);
  const at = first.getTime() > start ? first.getTime() : first.getTime() + HOUR;
  return at > from ? at : at + (Math.floor((from - at) / (n * HOUR)) + 1) * n * HOUR;
}

/** Its time of day on `day`'s date, `ahead` days on, by the calendar (a change of the clocks kept to its time). */
function onDay(day: Date, ahead: number, { hour, minute }: Schedule): number {
  const at = new Date(day);
  at.setDate(day.getDate() + ahead);
  at.setHours(hour, minute, 0, 0);
  return at.getTime();
}

/** Every `n` days at its time, from the first such time after it was set: the first after `from`. */
function nextDay(s: Schedule, n: number, start: number, from: number): number {
  const day = new Date(start);
  const first = onDay(day, 0, s) > start ? 0 : 1;
  // From near the answer on: at most a step or two past it.
  for (let k = Math.max(0, Math.floor((from - start) / (n * DAY)) - 1); ; k++) {
    const at = onDay(day, first + k * n, s);
    if (at > from) return at;
  }
}

/** Every `n` weeks on its days at its time, counted from the week of the first such time after it was set: the first after `from`. */
function nextWeek(s: Schedule, n: number, start: number, from: number): number {
  const on = [...(s.days.length > 0 ? s.days : EVERY_DAY)].sort((a, b) => a - b);
  const day = new Date(start);
  const ahead = Array.from({ length: 8 }, (_, i) => i).find((i) => on.includes((day.getDay() + i) % 7) && onDay(day, i, s) > start) ?? 0;
  const first = onDay(day, ahead, s);
  // Its week's Sunday, as days on from the day it was set.
  const sunday = ahead - ((day.getDay() + ahead) % 7);
  for (let k = Math.max(0, Math.floor((from - start) / (n * 7 * DAY)) - 1); ; k++) {
    for (const weekday of on) {
      const at = onDay(day, sunday + k * n * 7 + weekday, s);
      if (at >= first && at > from) return at;
    }
  }
}

/** Its date (a shorter month, its last day) at its time, `months` on from `day`'s month. */
function onDate(day: Date, months: number, { date, hour, minute }: Schedule): number {
  const year = day.getFullYear();
  const month = day.getMonth() + months;
  const last = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(date ?? day.getDate(), last), hour, minute).getTime();
}

/** Every `n` months on its date at its time, from the first such time after it was set: the first after `from`. */
function nextMonth(s: Schedule, n: number, start: number, from: number): number {
  const day = new Date(start);
  const first = onDate(day, 0, s) > start ? 0 : 1;
  const till = new Date(from);
  const months = (till.getFullYear() - day.getFullYear()) * 12 + till.getMonth() - day.getMonth();
  for (let k = Math.max(0, Math.floor((months - first) / n) - 1); ; k++) {
    const at = onDate(day, first + k * n, s);
    if (at > from) return at;
  }
}

/**
 * The first time after `from` (ms) that `schedule` asks again, by this computer's clock (its days and hours as they are, a
 * change of the clocks too): every so many minutes, from the minute it was set; else the first of its times (the next
 * `minute` past an hour, `hour`:`minute` on a day, on one of a week's `days`, on a month's `date`) after it was set, then
 * every so many hours, days, weeks or months from that one.
 */
export function nextRun(schedule: Schedule, from: number): number {
  const n = countOf(schedule);
  const start = Math.min(schedule.from ?? from, from);
  switch (schedule.every) {
    case "minute":
      return nextMinute(n, start, from);
    case "hour":
      return nextHour(schedule, n, start, from);
    case "day":
      return nextDay(schedule, n, start, from);
    case "week":
      return nextWeek(schedule, n, start, from);
    case "month":
      return nextMonth(schedule, n, start, from);
  }
}
