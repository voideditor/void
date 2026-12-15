import type { Every, Schedule } from "./types";

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

/** A schedule at a moment's minute, hour and weekday, every `every` (a new one's: as it's made, from now on). */
export function scheduleAt(every: Every, at: number): Schedule {
  const time = new Date(at);
  return { every, minute: time.getMinutes(), hour: time.getHours(), days: [time.getDay()] };
}

/**
 * The first time after `from` (ms) that `schedule` asks again, by this computer's clock (its days and hours as they are,
 * a change of the clocks too): the next `minute` past an hour; the next `hour`:`minute` of a day; of a week, on one of its
 * `days` (none, any day).
 */
export function nextRun({ every, minute, hour, days }: Schedule, from: number): number {
  const at = new Date(from);
  at.setSeconds(0, 0);
  if (every === "hour") {
    at.setMinutes(minute);
    if (at.getTime() <= from) at.setHours(at.getHours() + 1);
    return at.getTime();
  }
  at.setHours(hour, minute);
  const on = every === "week" && days.length > 0 ? days : EVERY_DAY;
  for (let ahead = 0; ahead < 8; ahead++) {
    const day = new Date(at);
    day.setDate(at.getDate() + ahead);
    if (day.getTime() > from && on.includes(day.getDay())) return day.getTime();
  }
  return from + 7 * 86_400_000;
}
