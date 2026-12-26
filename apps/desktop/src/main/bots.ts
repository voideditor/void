import { withChange, type Bot, type BotChange, type NewBot, type Trigger } from "../shared/bots";
import { nextRun } from "../shared/schedule";
import { dataFile } from "./data";
import { repliesHeld } from "./replies";
import { isThreadId } from "./store";

/**
 * The projects' bots (bots.json; docs/design.md, A bot). A bot's schedules run it (botRuns.ts) while the app's open (one due while
 * it was closed, once, within a minute of it opening).
 */
export const botsFile = dataFile<Bot[]>("bots.json", () => []);

export const findBot = async (id: string): Promise<Bot | undefined> => (await botsFile.read()).find((b) => b.id === id);

/** `bot` with `change` made: its name and instructions trimmed (never left with no name). */
function changed(bot: Bot, { name, instructions, ...change }: BotChange): Bot {
  const named = name?.replace(/\s+/g, " ").trim();
  return withChange(bot, { ...change, ...(named && { name: named }), ...(instructions !== undefined && { instructions: instructions.trim() }) });
}

export async function addBot(given: NewBot): Promise<void> {
  const bot = changed({ ...given, triggers: [] }, { name: given.name, instructions: given.instructions });
  if (!isThreadId(bot.id) || !bot.name.trim()) throw new Error("It needs an ID and a name.");
  await botsFile.change((all) => [...all.filter((b) => b.id !== bot.id), bot]);
}

/** A trigger as it's saved: a schedule new or changed from `was`, next as it has it, counted from now. */
function kept(trigger: Trigger, was: Trigger | undefined, now: number): Trigger {
  if (was && JSON.stringify(was.schedule) === JSON.stringify(trigger.schedule)) return { ...trigger, nextAt: was.nextAt };
  const schedule = { ...trigger.schedule, from: now };
  return { ...trigger, schedule, nextAt: nextRun(schedule, now) };
}

export function changeBot(id: string, { triggers, ...change }: BotChange) {
  const now = Date.now();
  const made = (bot: Bot) => changed(bot, { ...change, ...(triggers && { triggers: triggers.map((t) => kept(t, bot.triggers.find((w) => w.id === t.id), now)) }) });
  return botsFile.change((all) => all.map((b) => (b.id === id ? made(b) : b)));
}

export const removeBot = (id: string) => botsFile.change((all) => all.filter((b) => b.id !== id));

/** Named by the model in place of `was`: unless it's been renamed since (or it's gone). Whether it was. */
export async function renameIf(id: string, was: string, name: string): Promise<boolean> {
  let named = false;
  await botsFile.change((all) => {
    named = all.some((b) => b.id === id && b.name === was);
    return named ? all.map((b) => (b.id === id ? { ...b, name } : b)) : all;
  });
  return named;
}

type Run = (bot: Bot) => Promise<unknown>;

/**
 * Bots with a schedule due now, each of those next as it has it; then each bot's run, once though several of its were due, one at
 * a time, not under the file's lock (its session takes the store's).
 */
async function runDue(run: Run): Promise<void> {
  // Signed out (stopSessions.ts): one due meanwhile runs once someone's in again, as one due while the app was closed does.
  if (repliesHeld()) return;
  const due: Bot[] = [];
  const now = Date.now();
  const isDue = (t: Trigger) => t.nextAt <= now;
  if (!(await botsFile.read()).some((b) => b.triggers.some(isDue))) return;
  await botsFile.change((all) =>
    all.map((b) => {
      if (!b.triggers.some(isDue)) return b;
      due.push(b);
      return { ...b, triggers: b.triggers.map((t) => (isDue(t) ? { ...t, nextAt: nextRun(t.schedule, now) } : t)) };
    }),
  );
  for (const bot of due) await run(bot).catch((err: unknown) => console.error(`“${bot.name}” didn’t run:`, err));
}

/** How often schedules are looked at; sooner in the checks. */
const EVERY = (process.argv.includes("--mock-ai") && Number(process.env.VOID_BOTS_EVERY_MS)) || 60_000;

/** From now on, bots are run by `run` when a schedule of theirs is due. */
export function startBots(run: Run): void {
  setInterval(() => void runDue(run).catch((err: unknown) => console.error("Couldn't look at the bots' schedules:", err)), EVERY);
}
