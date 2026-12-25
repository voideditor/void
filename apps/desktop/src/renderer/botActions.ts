import { NEW_BOT, sessionOf } from "../shared/bots";
import { newSettings } from "../shared/chatSettings";
import type { AppState, Bot } from "../shared/types";
import { api } from "./api";
import { updateState } from "./queries";
import type { Shell } from "./shell";
import { report, showError } from "./ui/ErrorPopups";

/** A bot's page (docs/design.md, A bot). */
export type BotView = { kind: "bot"; projectId: string; botId: string };
export const botPage = ({ id, projectId }: Bot): BotView => ({ kind: "bot", projectId, botId: id });

/** Whether it has something to run: its session, or a first message to start one with. */
export const canRun = ({ threads }: AppState, { id, instructions }: Bot): boolean => instructions !== "" || sessionOf(threads, id) !== undefined;

/** `name`, or with the next number free, one none of `taken` is: a project's bots are told apart by name (main/agent/bots.ts). */
function freeName(name: string, taken: string[]): string {
  const has = new Set(taken.map((t) => t.toLowerCase()));
  let free = name;
  for (let n = 2; has.has(free.toLowerCase()); n++) free = `${name} ${n}`;
  return free;
}

/** A bot made in a project, with a new session's settings: there at once, as it'll be saved. Nothing triggers it yet. */
export function makeBot(s: Shell, projectId: string, { name = NEW_BOT, instructions = "" }: Partial<Pick<Bot, "name" | "instructions">> = {}): Bot {
  const others = s.state.bots.filter((b) => b.projectId === projectId);
  const made = { id: crypto.randomUUID(), projectId, name: freeName(name, others.map((b) => b.name)), instructions, ...(s.aiSettings && newSettings(s.aiSettings, "main")) };
  const bot: Bot = { ...made, triggers: [] };
  void updateState(() => api.addBot(made), (st) => ({ ...st, bots: [...st.bots.filter((b) => b.id !== bot.id), bot] })).catch((err: unknown) => showError("Couldn’t make the bot", err));
  return bot;
}

/** What the board's people and bots do, and a bot's page (docs/design.md, A bot). */
export function botActions(s: Shell) {
  return {
    /** A person's card: their sessions, in the board's project or every one's (docs/design.md, A person). */
    openPerson: (personId: string, projectId: string | null) => s.setView({ kind: "person", personId, projectId }),
    /** A bot's card: its page. */
    openBot: (bot: Bot) => s.setView(botPage(bot)),
    /** Its settings, over the page shown (BotSettings.tsx). */
    openBotSettings: (bot: Bot) => s.setBotSettingsFor(bot.id),
    /** A new bot in a project: its onboarding, over the page shown, which makes it (BotOnboard's NewBotOnboard). */
    newBot: (projectId: string) => s.setNewBotFor(projectId),
    /** Run now: as if a schedule of its were due. Its row and its page show it at work. */
    runBot: ({ id }: Bot) => updateState(() => api.runBot(id)).catch((err: unknown) => showError("Couldn’t run the bot", err)),
    /** A bot deleted, asked first: its session stays, as yours. */
    removeBot: ({ id, name }: Bot) =>
      void (async () => {
        const started = sessionOf(s.state.threads, id) !== undefined;
        const description = started ? "This deletes its triggers. Its session stays, as yours. It can’t be undone." : "This deletes its first message and triggers. It can’t be undone.";
        if (!(await s.confirm({ title: `Delete “${name}”?`, description, action: "Delete", danger: true }))) return;
        await updateState(() => api.removeBot(id), (st) => ({ ...st, bots: st.bots.filter((b) => b.id !== id) }));
      })().catch(report),
  };
}
