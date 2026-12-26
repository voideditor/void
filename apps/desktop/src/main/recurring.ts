import { randomUUID } from "node:crypto";
import { nextRun, scheduleAt } from "../shared/schedule";
import type { Recurring, Schedule, ThreadHead } from "../shared/types";
import { dataFile } from "./data";
import { repliesHeld } from "./replies";

/**
 * The projects' recurring tasks (recurring.json): each a task as any other, that's made, started at once, when it's added,
 * then asked its words again on its schedule (every so many minutes, hours, days, weeks or months, counted from when it was
 * set: shared/schedule.ts) while the app's open (one due while it was closed, once, within a minute of it opening);
 * its task gone, it's made again.
 */
type Saved = Omit<Recurring, "minute" | "hour" | "days"> & Partial<Pick<Recurring, "minute" | "hour" | "days">>;
const file = dataFile<Saved[]>("recurring.json", () => []);
type Make = (recurring: Recurring, hasCustomTitle?: boolean) => Promise<void>;
let make: Make = async () => {};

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
  if (!words) throw new Error("A repeating session needs a project, words and how often.");
  const id = randomUUID();
  const title = input.title.trim();
  const task = { ...input, title: title || words.replace(/\n[\s\S]*/, "").slice(0, 80), text: words, id, from: Date.now(), nextAt: 0 };
  // Only this first send can have a name typed in the box, not the fallback or a later run's saved name.
  await make(task, title !== "");
  await change((all) => [...all, { ...task, nextAt: nextRun(task, Date.now()) }]);
  return id;
}

export const remove = (id: string): Promise<void> => change((all) => all.filter((r) => r.id !== id));

/** A task there already, made to repeat: not made again now (it's run), but asked its words at its schedule's next time: its id. */
export async function repeat(input: Omit<Recurring, "id" | "nextAt">): Promise<string> {
  const id = randomUUID();
  const now = Date.now();
  await change((all) => [...all, { ...input, id, from: now, nextAt: nextRun({ ...input, from: now }, now) }]);
  return id;
}

/** When it's asked again, changed: next as its new schedule has it, counted from now. */
export function setSchedule(id: string, schedule: Schedule): Promise<void> {
  const now = Date.now();
  const set = { ...schedule, from: now };
  return change((all) => all.map((r) => (r.id === id ? { ...r, ...set, nextAt: nextRun(set, now) } : r)));
}

/** Tasks deleted: a recurring one's not made again (deleting it is the end of it, as of any task). */
export async function stopRepeating(deleted: ThreadHead[]): Promise<void> {
  for (const id of new Set(deleted.flatMap((t) => t.recurringId ?? []))) await remove(id);
}

/** From now on, each made by `making` when it's due. */
export function start(making: Make): void {
  make = making;
  // Signed out (stopSessions.ts), one due waits till someone's in again.
  setInterval(() => {
    if (!repliesHeld()) void change((all) => all);
  }, 60_000);
}
