// When a recurring task is asked again, or a bot's schedule runs (shared/schedule.ts, docs/design.md, Schedule), as a calendar's repeat is: every so
// many minutes from the minute it was set; else the first of its times after it was set (a minute past the hour, a time of
// day, a week's days, a month's day: a shorter month, its last), then every so many hours, days, weeks or months from that
// one. A schedule saved before it had a count, or when it's counted from, is asked as it always was. No app: the built
// function, on this computer's clock.
// Usage: node e2e/schedule.js
const path = require("node:path");

const { nextRun } = require(path.join(__dirname, "..", "dist/shared/schedule.js"));

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}

const at = (year, month, day, hour = 0, minute = 0) => new Date(year, month - 1, day, hour, minute).getTime();
const shown = (ms) => new Date(ms).toString().slice(0, 21);
// Tuesday 15 December 2026, 3:07 PM: when each is set.
const SET = at(2026, 12, 15, 15, 7);
const base = { minute: 0, hour: 9, days: [1], date: 15, from: SET };
const cases = [
  ["every 15 minutes: 15 minutes after it's set", { ...base, every: "minute", interval: 15 }, SET, SET + 15 * 60_000],
  ["every 15 minutes, 40 minutes on: at 45", { ...base, every: "minute", interval: 15 }, SET + 40 * 60_000, SET + 45 * 60_000],
  ["every hour at 15 past: this hour's", { ...base, every: "hour", minute: 15, interval: 1 }, SET, at(2026, 12, 15, 15, 15)],
  ["every 3 hours at 15 past, from its first (3:15): 6:15", { ...base, every: "hour", minute: 15, interval: 3 }, at(2026, 12, 15, 16), at(2026, 12, 15, 18, 15)],
  ["every day at 9, set after 9: tomorrow's", { ...base, every: "day", interval: 1 }, SET, at(2026, 12, 16, 9)],
  ["every 2 days at 9, from its first (the 16th): the 18th", { ...base, every: "day", interval: 2 }, at(2026, 12, 16, 10), at(2026, 12, 18, 9)],
  ["every 2 days at 9, weeks on: still every other day", { ...base, every: "day", interval: 2 }, at(2027, 1, 1, 10), at(2027, 1, 3, 9)],
  ["one saved before counts (no interval, no from): every day, as it was", { minute: 0, hour: 9, days: [1], every: "day" }, SET, at(2026, 12, 16, 9)],
  ["every week on Monday at 9: next Monday", { ...base, every: "week", interval: 1 }, SET, at(2026, 12, 21, 9)],
  ["every 2 weeks on Monday, after its first: two weeks on", { ...base, every: "week", interval: 2 }, at(2026, 12, 21, 10), at(2027, 1, 4, 9)],
  ["every 2 weeks on Monday and Friday: this Friday first", { ...base, days: [1, 5], every: "week", interval: 2 }, SET, at(2026, 12, 18, 9)],
  ["every 2 weeks on Monday and Friday, after it: the Monday two weeks on", { ...base, days: [1, 5], every: "week", interval: 2 }, at(2026, 12, 18, 10), at(2026, 12, 28, 9)],
  ["every month on the 15th at 9, set on the 15th after 9: next month's", { ...base, every: "month", interval: 1 }, SET, at(2027, 1, 15, 9)],
  ["every month on the 31st: February's last day", { ...base, every: "month", date: 31, interval: 1, from: at(2027, 1, 31, 10) }, at(2027, 1, 31, 10), at(2027, 2, 28, 9)],
  ["every 3 months on the 1st: April's", { ...base, every: "month", date: 1, interval: 3 }, at(2027, 1, 2), at(2027, 4, 1, 9)],
  ["every month on the 20th, years on: that month's", { ...base, every: "month", date: 20, interval: 1 }, at(2028, 6, 25), at(2028, 7, 20, 9)],
];
for (const [what, schedule, from, want] of cases) {
  const got = nextRun(schedule, from);
  check(got === want, what, { got: shown(got), want: shown(want) });
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
