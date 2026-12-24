import type { OwnSettings } from "./chatSettings";
import type { ProjectAgent, ProjectAgentChange } from "./projectAgents";
import type { Schedule } from "./types";

/**
 * What sends a bot a message (docs/design.md, Triggers): each message starts a session of the bot's. A schedule sends its own
 * (`message`; blank, `SCHEDULED`) at its times, next at `nextAt` (ms since the epoch). Slack's and a webhook's would be what
 * someone or something sent: nothing receives those yet (triggerWorks), so one added only shows where it goes.
 */
export type Trigger = { id: string } & ({ kind: "schedule"; schedule: Schedule; message: string; nextAt: number } | { kind: "slack"; channel: string } | { kind: "webhook" });
export type TriggerKind = Trigger["kind"];
export type ScheduleTrigger = Extract<Trigger, { kind: "schedule" }>;

/** Whether a trigger of this kind sends anything yet. */
export const triggerWorks = (kind: TriggerKind): boolean => kind === "schedule";

/** What a schedule with no message of its own sends. */
export const SCHEDULED = "Do what your instructions say.";

/**
 * A bot (docs/design.md, A bot): an agent a project keeps, as it has people: a name, what it does (`instructions`), and what
 * triggers it. Its sessions are its own (Thread.botId), as a person's are theirs.
 */
export interface Bot extends ProjectAgent {
  triggers: Trigger[];
  /** Whether its sessions' commands and file changes run without asking. */
  autoApprove?: boolean;
}

/** A bot's own settings, as its sessions start with them. */
export const settingsOf = ({ model, effort, fast, autoApprove }: Bot): OwnSettings => ({
  ...(model && { model, ...(effort && { effort }), ...(fast && { fast }) }),
  ...(autoApprove !== undefined && { autoApprove }),
});

/** What makes a bot, its ID the page's, which shows it at once: nothing triggers a new one. */
export type NewBot = Omit<Bot, "triggers">;

/** What's changed on a bot's page. `triggers`, all of them, as they now are. */
export type BotChange = ProjectAgentChange & Partial<Pick<Bot, "triggers" | "autoApprove">>;

const RUN_AT = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** A run's name, when it ran ("Thu, Dec 24, 9:00 AM"): a schedule sends the same words each time, so only that tells its sessions apart. */
export const runName = (at: number): string => RUN_AT.format(at);
