import { putSettings, type OwnSettings, type SettingsChange } from "./chatSettings";
import type { Effort, Schedule, ThreadHead } from "./types";

/** What sends a bot's session a message (docs/design.md, Triggers): a schedule, the only kind there is yet, next due at `nextAt` (ms since the epoch). */
export type Trigger = { id: string; kind: "schedule"; schedule: Schedule; nextAt: number };

/** What a run says in a bot's session once it has started: its first message says what to do. */
export const NEXT_RUN = "It’s time for your next run.";

/**
 * A bot (docs/design.md, A bot): a session a project keeps, as it has people, and what triggers it. It has one (sessionOf),
 * which everything sent to it goes to; those it starts are that one's agents. What it does is only that session's first message
 * (the user's call, Dec 24: "bots shouldnt have a system prmpt it should jsut be their first meessage").
 */
export interface Bot {
  id: string;
  projectId: string;
  name: string;
  /** What it does: its session's first message, sent with its first run. Changed after that by writing to it, as any session is. */
  instructions: string;
  triggers: Trigger[];
  /** Its model, and that model's effort and fast mode, as a new session's box has them. */
  model?: string;
  effort?: Effort;
  fast?: true;
  /** Whether its sessions' commands and file changes run without asking. */
  autoApprove?: boolean;
}

/** A bot's session (`Thread.botId`): the last made, if there's more than one; none till its first run, or once it's archived or deleted (its next run starts it again). */
export const sessionOf = <T extends Pick<ThreadHead, "botId" | "archivedAt" | "createdAt">>(threads: readonly T[], botId: string): T | undefined =>
  threads.filter((t) => t.botId === botId && !t.archivedAt).sort((a, b) => b.createdAt - a.createdAt)[0];

/** Whether `chat` is a bot's session: not once that bot's deleted, as it's its maker's then, like any other. */
export const isBots = (bots: readonly Pick<Bot, "id">[], { botId }: Pick<ThreadHead, "botId">): boolean => botId !== undefined && bots.some((b) => b.id === botId);

/** A bot's own settings, as its session starts with them. */
export const settingsOf = ({ model, effort, fast, autoApprove }: Bot): OwnSettings => ({
  ...(model && { model, ...(effort && { effort }), ...(fast && { fast }) }),
  ...(autoApprove !== undefined && { autoApprove }),
});

/** What makes a bot, its ID the page's, which shows it at once: nothing triggers a new one. */
export type NewBot = Omit<Bot, "triggers">;

/** What's changed in a bot's settings: its instructions and settings only till it has its session. `triggers`, all of them, as they now are. */
export type BotChange = Partial<Pick<Bot, "name" | "instructions" | "triggers">> & SettingsChange;

/** `bot` with `change` made: a model picked comes with its effort and fast mode, in place of those it had. */
export function withChange(bot: Bot, { model, effort, fast, ...change }: BotChange): Bot {
  const next = { ...bot, ...change };
  if (model !== undefined) putSettings(next, { model, ...(effort && { effort }), ...(fast && { fast: true as const }) });
  return next;
}

/** What one's called till its instructions name it. */
export const NEW_BOT = "New bot";

/** Whether it's still called that (or New bot 2, another in its project). */
export const isNewBot = (name: string): boolean => /^New bot(?: \d+)?$/.test(name);

/** Next to nothing written (under 5 words: the user's number, Dec 18): too little to name one by, or to do. */
export const barelyWritten = (instructions: string): boolean => instructions.split(/\s+/).filter(Boolean).length < 5;

const RUN_AT = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** When a run was ("Thu, Dec 24, 9:00 AM"), over its message: each says the same, so only that tells them apart. */
export const runName = (at: number): string => RUN_AT.format(at);
