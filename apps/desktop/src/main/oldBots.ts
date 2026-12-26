import { randomUUID } from "node:crypto";
import { putSettings, type OwnSettings } from "../shared/chatSettings";
import { nextRun, scheduleAt } from "../shared/schedule";
import type { Trigger } from "../shared/triggers";
import type { Priority, Schedule, Thread, Visibility } from "../shared/types";
import { dataFile, store } from "./data";
import { userMessage } from "../shared/newChat";
import { origin } from "./origin";

/**
 * Bots and Repeats, from before a session had triggers of its own (the user's calls, Dec 26: "remove the bot type", "repeats should
 * just be sessions with a trigger"): each one's session now has them, once, as the app first opens on this version. One with
 * no session (never run, or archived since) is a session not started yet, in the Backlog, which its first run starts. What was saved is
 * kept beside it, as it was (`before-triggers.json`).
 */
interface OldBot extends OwnSettings {
  id: string;
  projectId: string;
  name: string;
  instructions: string;
  triggers: { id: string; kind: "schedule"; schedule: Schedule; nextAt: number }[];
}
type OldRepeat = Pick<Schedule, "every"> & Partial<Schedule> & { id: string; projectId: string; title: string; text: string; priority?: Priority; visibility?: Visibility; nextAt: number };
type OldThread = Thread & { botId?: string; recurringId?: string };

const botsFile = dataFile<OldBot[]>("bots.json", () => []);
const repeatsFile = dataFile<OldRepeat[]>("recurring.json", () => []);
const keptFile = dataFile<{ bots?: OldBot[]; repeats?: OldRepeat[] }>("before-triggers.json", () => ({}));

/** What one was, as the session it becomes: its name, what it's asked first, its triggers and settings. */
interface Was {
  id: string;
  field: "botId" | "recurringId";
  projectId: string;
  title: string;
  text: string;
  triggers: Trigger[];
  visibility: Visibility;
  settings: OwnSettings;
  priority?: Priority | undefined;
}

const fromBot = ({ id, projectId, name, instructions, triggers, model, effort, fast, autoApprove }: OldBot): Was => ({
  id, field: "botId", projectId, title: name, text: instructions, triggers, visibility: "private",
  settings: { ...(model && { model }), ...(effort && { effort }), ...(fast && { fast }), ...(autoApprove !== undefined && { autoApprove }) },
});

/** Its schedule whole: one saved before schedules had a time and days, at its next time's. Its words again each time, as it asked them. */
function fromRepeat({ id, projectId, title, text, priority, visibility = "shared", nextAt, ...given }: OldRepeat): Was {
  const { every, interval, minute, hour, days, date, from } = { ...scheduleAt(given.every, nextAt), ...given };
  const schedule: Schedule = { every, minute, hour, days, ...(interval !== undefined && { interval }), ...(date !== undefined && { date }), ...(from !== undefined && { from }) };
  return { id, field: "recurringId", projectId, title, text, triggers: [{ id, kind: "schedule", schedule, nextAt: nextAt || nextRun(schedule, Date.now()), text }], visibility, settings: {}, priority };
}

/** The session it has: the last made, open; none, one made for it, not started, if it has anything to do. */
async function carry(was: Was, threads: readonly OldThread[]): Promise<void> {
  const own = threads.filter((t) => t[was.field] === was.id && !t.archivedAt).sort((a, b) => b.createdAt - a.createdAt)[0];
  const add = (t: Thread) => {
    const had = new Set(t.triggers?.map((one) => one.id));
    const triggers = [...(t.triggers ?? []), ...was.triggers.filter((one) => !had.has(one.id))];
    if (triggers.length > 0) t.triggers = triggers;
  };
  if (own) return store.update(own.id, add);
  if (!was.text.trim() || !(await store.projects()).some((p) => p.id === was.projectId && !p.removedAt)) return;
  const now = Date.now();
  const thread: Thread = {
    // Its own id's, so doing this again (quit partway) makes it once.
    id: was.id.length === 36 ? was.id : randomUUID(),
    projectId: was.projectId, worktreePath: null, worktreeLabel: "", title: was.title, createdAt: now, updatedAt: now, unassigned: true, visibility: was.visibility,
    ...(was.priority && { priority: was.priority }), ...(await origin()),
    messages: [userMessage({ id: randomUUID(), typed: was.text, files: [], createdAt: now })],
  };
  putSettings(thread, was.settings);
  add(thread);
  await store.saveThread(thread);
}

/** Once: with none saved, nothing. Each file's emptied only once all in it are sessions. */
export async function carryOldBots(): Promise<void> {
  const [bots, repeats] = await Promise.all([botsFile.read(), repeatsFile.read()]);
  if (bots.length === 0 && repeats.length === 0) return;
  await keptFile.change((kept) => ({ bots: [...(kept.bots ?? []), ...bots], repeats: [...(kept.repeats ?? []), ...repeats] }));
  const threads: OldThread[] = await store.threads().then((all) => all.map((t) => ({ ...t, messages: [] })));
  for (const was of [...bots.map(fromBot), ...repeats.map(fromRepeat)]) await carry(was, threads);
  await Promise.all([botsFile.change(() => []), repeatsFile.change(() => [])]);
}
