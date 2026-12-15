import { randomUUID } from "node:crypto";
import { nextRun, scheduleAt } from "../shared/schedule";
import type { Recurring, Schedule, Thread } from "../shared/types";
import { dataFile } from "./data";

/**
 * The projects' recurring tasks (recurring.json): each a task as any other, that's made, started at once, when it's added,
 * then asked its words again on its schedule (every hour at a minute past it, every day at a time, every week on some days
 * at a time: shared/schedule.ts) while the app's open (one due while it was closed, once, within a minute of it opening);
 * its task gone, it's made again.
 */
type Saved = Omit<Recurring, "minute" | "hour" | "days"> & Partial<Pick<Recurring, "minute" | "hour" | "days">>;
const file = dataFile<Saved[]>("recurring.json", () => []);
let make: (recurring: Recurring) => Promise<void> = async () => {};

/** Its schedule whole: one saved before schedules had a time and days, at its next time's (when it'd have been asked). */
const whole = (saved: Saved): Recurring => ({ ...scheduleAt(saved.every, saved.nextAt), ...saved });

export const list = async (): Promise<Recurring[]> => (await file.read()).map(whole);

/** Changed by `edit`; then what's due is made (one at a time, not under the store's lock: making a task takes it), next due as its schedule has it. */
async function change(edit: (all: Recurring[]) => Recurring[]): Promise<void> {
  let due: Recurring[] = [];
  await file.change((saved) => {
    const now = Date.now();
    const edited = edit(saved.map(whole));
    due = edited.filter((r) => r.nextAt <= now);
    return edited.map((r) => (r.nextAt <= now ? { ...r, nextAt: nextRun(r, now) } : r));
  });
  for (const r of due) await make(r).catch((err: unknown) => console.error(`“${r.title}” wasn’t made:`, err));
}

/** Added as a window sent it (its title, else its words' first line), its task made at once: its id. */
export async function add(input: Omit<Recurring, "id" | "nextAt">): Promise<string> {
  const words = input.text.trim();
  if (!words) throw new Error("A recurring task needs a project, words and how often.");
  const id = randomUUID();
  await change((all) => [...all, { ...input, title: input.title.trim() || words.replace(/\n[\s\S]*/, "").slice(0, 80), text: words, id, nextAt: 0 }]);
  return id;
}

export const remove = (id: string): Promise<void> => change((all) => all.filter((r) => r.id !== id));

/** A task there already, made to repeat: not made again now (it's run), but asked its words at its schedule's next time: its id. */
export async function repeat(input: Omit<Recurring, "id" | "nextAt">): Promise<string> {
  const id = randomUUID();
  await change((all) => [...all, { ...input, id, nextAt: nextRun(input, Date.now()) }]);
  return id;
}

/** When it's asked again, changed: next as its new schedule has it, from now. */
export const setSchedule = (id: string, schedule: Schedule): Promise<void> =>
  change((all) => all.map((r) => (r.id === id ? { ...r, ...schedule, nextAt: nextRun(schedule, Date.now()) } : r)));

/** Tasks deleted: a recurring one's not made again (deleting it is the end of it, as of any task). */
export async function stopRepeating(deleted: Thread[]): Promise<void> {
  for (const id of new Set(deleted.flatMap((t) => t.recurringId ?? []))) await remove(id);
}

/** From now on, each made by `making` when it's due. */
export function start(making: (recurring: Recurring) => Promise<void>): void {
  make = making;
  setInterval(() => void change((all) => all), 60_000);
}
