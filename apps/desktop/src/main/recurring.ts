import { randomUUID } from "node:crypto";
import type { Every, Recurring, Thread } from "../shared/types";
import { dataFile } from "./data";

/**
 * The projects' recurring tasks (recurring.json): each a task as any other, that's made, started at once, when it's added,
 * then asked its words again every hour, day or week while the app's open (one due while it was closed, once, within a
 * minute of it opening); its task gone, it's made again.
 */
const file = dataFile<Recurring[]>("recurring.json", () => []);
const PERIOD: Record<Every, number> = { hour: 3_600_000, day: 86_400_000, week: 604_800_000 };
let make: (recurring: Recurring) => Promise<void> = async () => {};

export const list = (): Promise<Recurring[]> => file.read();

/** Changed by `edit`; then what's due is made (one at a time, not under the store's lock: making a task takes it), next due a period on. */
async function change(edit: (all: Recurring[]) => Recurring[]): Promise<void> {
  let due: Recurring[] = [];
  await file.change((all) => {
    const now = Date.now();
    const edited = edit(all);
    due = edited.filter((r) => r.nextAt <= now);
    return edited.map((r) => (r.nextAt <= now ? { ...r, nextAt: now + PERIOD[r.every] } : r));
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

/** A task there already, made to repeat: not made again now (it's run), but asked its words a period from now: its id. */
export async function repeat(input: Omit<Recurring, "id" | "nextAt">): Promise<string> {
  const id = randomUUID();
  await change((all) => [...all, { ...input, id, nextAt: Date.now() + PERIOD[input.every] }]);
  return id;
}

/** How often one's asked again, changed: next a period of it from now. */
export const setEvery = (id: string, every: Every): Promise<void> => change((all) => all.map((r) => (r.id === id ? { ...r, every, nextAt: Date.now() + PERIOD[every] } : r)));

/** Tasks deleted: a recurring one's not made again (deleting it is the end of it, as of any task). */
export async function stopRepeating(deleted: Thread[]): Promise<void> {
  for (const id of new Set(deleted.flatMap((t) => t.recurringId ?? []))) await remove(id);
}

/** From now on, each made by `making` when it's due. */
export function start(making: (recurring: Recurring) => Promise<void>): void {
  make = making;
  setInterval(() => void change((all) => all), 60_000);
}
