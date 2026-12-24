import type { OwnSettings } from "./chatSettings";
import type { ProjectAgent, ProjectAgentChange } from "./projectAgents";
import type { Schedule, ThreadHead } from "./types";

/**
 * What sends a bot a message (docs/design.md, Triggers), in its session. A schedule, the only kind there is yet: it sends its
 * own words (`message`; blank, `SCHEDULED`) at its times, next at `nextAt` (ms since the epoch).
 */
export type Trigger = { id: string; kind: "schedule"; schedule: Schedule; message: string; nextAt: number };

/** What a schedule with no message of its own sends. */
export const SCHEDULED = "Do what your instructions say.";

/**
 * A bot (docs/design.md, A bot): an agent a project keeps, as it has people: a name, what it does (`instructions`), and what
 * triggers it. It has one session (sessionOf), which everything sent to it goes to; those it starts are that one's agents.
 */
export interface Bot extends ProjectAgent {
  triggers: Trigger[];
  /** Whether its sessions' commands and file changes run without asking. */
  autoApprove?: boolean;
}

/** A bot's session (`Thread.botId`): the last made, if there's more than one; none till something's sent to it, or once it's archived or deleted. */
export const sessionOf = <T extends Pick<ThreadHead, "botId" | "archivedAt" | "createdAt">>(threads: readonly T[], botId: string): T | undefined =>
  threads.filter((t) => t.botId === botId && !t.archivedAt).sort((a, b) => b.createdAt - a.createdAt)[0];

/** A bot's own settings, as its session starts with them. */
export const settingsOf = ({ model, effort, fast, autoApprove }: Bot): OwnSettings => ({
  ...(model && { model, ...(effort && { effort }), ...(fast && { fast }) }),
  ...(autoApprove !== undefined && { autoApprove }),
});

/** What makes a bot, its ID the page's, which shows it at once: nothing triggers a new one. */
export type NewBot = Omit<Bot, "triggers">;

/** What's changed on a bot's page. `triggers`, all of them, as they now are. */
export type BotChange = ProjectAgentChange & Partial<Pick<Bot, "triggers" | "autoApprove">>;

const RUN_AT = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** A run's name, when it ran ("Thu, Dec 24, 9:00 AM"), over the message that started it: a schedule sends the same words each time, so only that tells its runs apart. */
export const runName = (at: number): string => RUN_AT.format(at);
