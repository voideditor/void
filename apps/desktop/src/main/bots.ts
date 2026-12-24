import type { Bot, BotChange, NewBot, PrReview, ScheduleTrigger, Trigger } from "../shared/bots";
import { putSettings } from "../shared/chatSettings";
import { nextRun } from "../shared/schedule";
import { dataFile } from "./data";
import { isThreadId } from "./store";

/**
 * The projects' bots (bots.json; docs/design.md, A bot), PR reviewers among them. A bot's schedules send it their messages while
 * the app's open (one due while it was closed, once, within a minute of it opening), each starting a session of its own
 * (threads.ts runBot). A reviewer's reviews are read from bot-reviews.json, which nothing writes yet: they're the cloud's to make.
 */
const file = dataFile<Bot[]>("bots.json", () => []);
const reviewed = dataFile<PrReview[]>("bot-reviews.json", () => []);

export const list = (): Promise<Bot[]> => file.read();
export const reviews = (): Promise<PrReview[]> => reviewed.read();
export const botOf = async (id: string): Promise<Bot | undefined> => (await list()).find((b) => b.id === id);

export async function add(given: NewBot): Promise<void> {
  const bot: Bot = { ...given, name: given.name.trim(), instructions: given.instructions.trim(), triggers: [] };
  if (!isThreadId(bot.id) || !bot.name) throw new Error("A bot needs an ID and a name.");
  await file.change((all) => [...all.filter((b) => b.id !== bot.id), bot]);
}

export const remove = (id: string): Promise<unknown> => file.change((all) => all.filter((b) => b.id !== id));

/** A trigger as it's saved: a schedule new or changed from `was`, next as it has it, counted from now. */
function kept(trigger: Trigger, was: Trigger | undefined, now: number): Trigger {
  if (trigger.kind !== "schedule") return trigger;
  if (was?.kind === "schedule" && JSON.stringify(was.schedule) === JSON.stringify(trigger.schedule)) return { ...trigger, nextAt: was.nextAt };
  const schedule = { ...trigger.schedule, from: now };
  return { ...trigger, schedule, nextAt: nextRun(schedule, now) };
}

export async function change(id: string, { name, instructions, triggers, ...settings }: BotChange): Promise<void> {
  const now = Date.now();
  const named = name?.replace(/\s+/g, " ").trim();
  await file.change((all) =>
    all.map((b) => {
      if (b.id !== id) return b;
      const next: Bot = { ...b, ...(named && { name: named }), ...(instructions !== undefined && { instructions: instructions.trim() }) };
      if (triggers) next.triggers = triggers.map((t) => kept(t, b.triggers.find((w) => w.id === t.id), now));
      // A model picked comes with its effort and fast mode; Permissions alone leaves them.
      if (settings.model !== undefined) putSettings(next, { model: settings.model, ...(settings.effort && { effort: settings.effort }), ...(settings.fast && { fast: true as const }) });
      if (settings.autoApprove !== undefined) next.autoApprove = settings.autoApprove;
      return next;
    }),
  );
}

/** Named by the model in place of `was`: unless it's been renamed since (or it's gone). Whether it was. */
export async function renameIf(id: string, was: string, name: string): Promise<boolean> {
  let named = false;
  await file.change((all) => {
    named = all.some((b) => b.id === id && b.name === was);
    return named ? all.map((b) => (b.id === id ? { ...b, name } : b)) : all;
  });
  return named;
}

type Run = (bot: Bot, trigger: ScheduleTrigger) => Promise<unknown>;

/** Schedules due now, each next as it has it; then each run, one at a time, not under the file's lock (a session takes the store's). */
async function runDue(run: Run): Promise<void> {
  const due: [Bot, ScheduleTrigger][] = [];
  const now = Date.now();
  const isDue = (t: Trigger): t is ScheduleTrigger => t.kind === "schedule" && t.nextAt <= now;
  if (!(await list()).some((b) => b.triggers.some(isDue))) return;
  await file.change((all) =>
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
export function start(run: Run): void {
  setInterval(() => void runDue(run).catch((err: unknown) => console.error("Couldn't look at the bots' schedules:", err)), EVERY);
}
