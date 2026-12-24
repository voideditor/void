import type { OwnSettings, SettingsChange } from "./chatSettings";
import type { Effort, Schedule } from "./types";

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
 * triggers it. Its sessions are its own (Thread.botId), as a person's are theirs. One that's a `reviewer` is a PR reviewer: it
 * reviews the project's pull requests, in the cloud, so it has no triggers or sessions here; nothing runs it yet.
 */
export interface Bot {
  id: string;
  projectId: string;
  reviewer?: true;
  name: string;
  instructions: string;
  triggers: Trigger[];
  /** Its sessions' settings, as a new session's box has them: its model, and that model's effort and fast mode. */
  model?: string;
  effort?: Effort;
  fast?: true;
  /** Whether its sessions' commands and file changes run without asking. */
  autoApprove?: boolean;
}

/** A bot's own settings, as its sessions start with them. */
export const settingsOf = ({ model, effort, fast, autoApprove }: Bot): OwnSettings => ({
  ...(model && { model, ...(effort && { effort }), ...(fast && { fast }) }),
  ...(autoApprove !== undefined && { autoApprove }),
});

/** What makes a bot: the rest is as a new one's. */
export type NewBot = Pick<Bot, "projectId" | "name" | "instructions"> & Partial<Pick<Bot, "reviewer" | "model" | "effort" | "fast" | "autoApprove">>;

/** What's changed on a bot's page. `triggers`, all of them, as they now are. */
export type BotChange = Partial<Pick<Bot, "name" | "instructions" | "triggers">> & SettingsChange;

/** A PR reviewer's review of a pull request. Nothing makes one yet: those there are, are the demo's (scripts/demo.js). */
export interface PrReview {
  id: string;
  botId: string;
  projectId: string;
  number: number;
  title: string;
  url: string;
  state: "running" | "passed" | "failed";
  /** What it found, in a line. */
  summary?: string;
  at: number;
}

/** What a bot's called till its instructions name it. */
export const newBotName = (reviewer: boolean): string => (reviewer ? "New reviewer" : "New bot");

/** Whether a bot's still called that (or New bot 2, another in its project). */
export const isUnnamed = (name: string): boolean => /^New (?:bot|reviewer)(?: \d+)?$/.test(name);

/** Next to nothing written (under 5 words: the user's number, Dec 18): too little to name a bot by. */
export const barelyWritten = (instructions: string): boolean => instructions.split(/\s+/).filter(Boolean).length < 5;

const RUN_AT = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** A run's name, when it ran ("Thu, Dec 24, 9:00 AM"): a schedule sends the same words each time, so only that tells its sessions apart. */
export const runName = (at: number): string => RUN_AT.format(at);
