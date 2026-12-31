import { z } from "zod";
import { scheduleAt } from "../../shared/schedule";
import type { NewTrigger, Trigger } from "../../shared/triggers";
import type { Schedule } from "../../shared/types";

/*
 * A session's schedule as an agent's tools take one (add_trigger, start_session) and say one (docs/design.md, Triggers). A schedule is
 * all a session runs on: only PR bots run on pull requests (Mathew's call, Dec 31), so a session's pull request trigger of before then
 * isn't said, as it never runs.
 */

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

const SCHEDULE = z.strictObject({
  every: z.enum(["minute", "hour", "day", "week", "month"]),
  interval: z.number().int().min(1).max(59).optional().describe("Every how many of them (1 by default): 15 with minute is every 15 minutes."),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().describe('For day, week and month: when, on the user\'s 24-hour clock, like "09:00". For hour, its minutes are used.'),
  days: z.array(z.enum(DAYS)).optional().describe("For week: on which days."),
  date: z.number().int().min(1).max(31).optional().describe("For month: on which day of it."),
});

export const TRIGGER = {
  schedule: SCHEDULE,
  message: z.string().trim().max(8000).optional().describe("What it tells the session each time. Leave it out if its conversation already says what to do."),
};
type Asked = z.infer<z.ZodObject<typeof TRIGGER>>;

/** What the agent asked for, as a schedule's saved. */
export function triggerOf({ schedule, message }: Asked): NewTrigger {
  const { every, interval, time, days, date } = schedule;
  const now = scheduleAt(every, Date.now());
  const [hour, minute] = time ? time.split(":").map(Number) : [];
  return {
    kind: "schedule", text: message,
    schedule: { ...now, interval: interval ?? 1, ...(hour !== undefined && minute !== undefined && { hour, minute }), ...(days?.length && { days: days.map((d) => DAYS.indexOf(d)) }), ...(date !== undefined && { date }) },
  };
}

/** A schedule for an agent: "every week on Monday, Friday at 08:30"; its next run has the rest (its minute, its date). */
function scheduleSaid({ every, interval = 1, days, hour, minute, date }: Schedule): string {
  const often = interval === 1 ? `every ${every}` : `every ${interval} ${every}s`;
  if (every === "minute" || every === "hour") return often;
  const at = ` at ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  if (every === "week") return `${often} on ${days.map((d) => DAYS[d]).join(", ")}${at}`;
  return `${often}${every === "month" ? ` on day ${date ?? 1}` : ""}${at}`;
}

type Scheduled = Trigger & { kind: "schedule" };
/** A session's schedules: what it runs on (its pull request triggers of before Dec 31 never run, and aren't said). */
export const schedulesOf = (triggers: readonly Trigger[] | null | undefined): Scheduled[] => (triggers ?? []).filter((t): t is Scheduled => t.kind === "schedule");

/** One in a line, for an agent. */
export const triggerSaid = (t: Scheduled): string => `${scheduleSaid(t.schedule)}, next at ${new Date(t.nextAt).toString()}`;

/** A session's schedules, each with the id remove_trigger takes: what list_agents and list_chats say of them. None, nothing said. */
export function triggersOf({ triggers }: { triggers?: readonly Trigger[] | null | undefined }): { triggers?: { id: string; when: string }[] } {
  const schedules = schedulesOf(triggers);
  return schedules.length ? { triggers: schedules.map((t) => ({ id: t.id, when: triggerSaid(t) })) } : {};
}

/** What its session's agent is told of its schedules: their messages come as the user's do, so it knows what one is. None, nothing said. */
export function triggerLines(triggers: readonly Trigger[] | null | undefined): string[] {
  const schedules = schedulesOf(triggers);
  return schedules.length ? [`This session has a schedule, which sends it a message by itself at the times set. Its schedules are:\n${schedules.map((t) => `- (${t.id}) ${triggerSaid(t)}`).join("\n")}`] : [];
}
