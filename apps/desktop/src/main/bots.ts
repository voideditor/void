import type { Bot, BotChange, NewBot, ScheduleTrigger, Trigger } from "../shared/bots";
import { nextRun } from "../shared/schedule";
import { agentsIn } from "./projectAgents";

/**
 * The projects' bots (bots.json; docs/design.md, A bot). A bot's schedules send it their messages while the app's open (one due
 * while it was closed, once, within a minute of it opening), each starting a session of its own (threads.ts runBot).
 */
export const bots = agentsIn<Bot>("bots.json");

export const addBot = (bot: NewBot) => bots.add({ ...bot, triggers: [] });

/** A trigger as it's saved: a schedule new or changed from `was`, next as it has it, counted from now. */
function kept(trigger: Trigger, was: Trigger | undefined, now: number): Trigger {
  if (trigger.kind !== "schedule") return trigger;
  if (was?.kind === "schedule" && JSON.stringify(was.schedule) === JSON.stringify(trigger.schedule)) return { ...trigger, nextAt: was.nextAt };
  const schedule = { ...trigger.schedule, from: now };
  return { ...trigger, schedule, nextAt: nextRun(schedule, now) };
}

export function changeBot(id: string, { triggers, autoApprove, ...change }: BotChange) {
  const now = Date.now();
  return bots.change(id, change, (bot) => ({
    ...bot,
    ...(autoApprove !== undefined && { autoApprove }),
    ...(triggers && { triggers: triggers.map((t) => kept(t, bot.triggers.find((w) => w.id === t.id), now)) }),
  }));
}

type Run = (bot: Bot, trigger: ScheduleTrigger) => Promise<unknown>;

/** Schedules due now, each next as it has it; then each run, one at a time, not under the file's lock (a session takes the store's). */
async function runDue(run: Run): Promise<void> {
  const due: [Bot, ScheduleTrigger][] = [];
  const now = Date.now();
  const isDue = (t: Trigger): t is ScheduleTrigger => t.kind === "schedule" && t.nextAt <= now;
  if (!(await bots.file.read()).some((b) => b.triggers.some(isDue))) return;
  await bots.file.change((all) =>
    all.map((b) => {
      if (!b.triggers.some(isDue)) return b;
      for (const t of b.triggers) if (isDue(t)) due.push([b, t]);
      return { ...b, triggers: b.triggers.map((t) => (isDue(t) ? { ...t, nextAt: nextRun(t.schedule, now) } : t)) };
    }),
  );
  for (const [bot, trigger] of due) await run(bot, trigger).catch((err: unknown) => console.error(`“${bot.name}” didn’t run:`, err));
}

/** How often schedules are looked at; sooner in the checks. */
const EVERY = (process.argv.includes("--mock-ai") && Number(process.env.VOID_BOTS_EVERY_MS)) || 60_000;

/** From now on, each schedule's run by `run` when it's due. */
export function startBots(run: Run): void {
  setInterval(() => void runDue(run).catch((err: unknown) => console.error("Couldn't look at the bots' schedules:", err)), EVERY);
}
