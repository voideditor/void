import { newBotName, runName, SCHEDULED } from "../shared/bots";
import { newSettings } from "../shared/chatSettings";
import type { Bot } from "../shared/types";
import { api } from "./api";
import { startBotSession } from "./boxTasks";
import { putState, updateState } from "./queries";
import { botPage, type BotTab, type Shell } from "./shell";
import { report, showError } from "./ui/ErrorPopups";

/** `name`, or with the next number free, one none of `taken` is. */
function freeName(name: string, taken: ReadonlySet<string>): string {
  let free = name;
  for (let n = 2; taken.has(free); n++) free = `${name} ${n}`;
  return free;
}

/** What the board's cards do, and its bots' and PR reviewers' pages (docs/design.md, A bot). */
export function botActions(s: Shell) {
  return {
    /** A person's card's head, or its See all: their sessions, in the board's project or every one's (docs/design.md, A person). */
    openPerson: (personId: string, projectId: string | null) => s.setView({ kind: "person", personId, projectId }),
    /** A bot's card's head, or a PR reviewer's row: its page (docs/design.md, A bot), on `tab`, else the one it was last on. */
    openBot: (bot: Bot, tab?: BotTab) => s.setView(botPage(bot, tab)),
    /** A new bot in a project, or a PR reviewer: made with a new session's settings, its page open on what it does. */
    newBot: (projectId: string, reviewer: boolean) =>
      void (async () => {
        const taken = new Set(s.state.bots.flatMap((b) => (b.projectId === projectId ? [b.name] : [])));
        const bot = { projectId, name: freeName(newBotName(reviewer), taken), instructions: "", ...(s.aiSettings && newSettings(s.aiSettings, "main")), ...(reviewer && { reviewer: true as const }) };
        const { state, botId } = await api.addBot(bot);
        putState(state);
        const made = state.bots.find((b) => b.id === botId);
        if (made) s.setView(botPage(made, "setup"));
      })().catch((err: unknown) => showError("Couldn’t make the bot", err)),
    /** Run now: a session of the bot's, sent what its first schedule sends, as if it were due. */
    runBot: (bot: Bot) => {
      const schedule = bot.triggers.find((t) => t.kind === "schedule");
      startBotSession(s, bot, { text: schedule?.message.trim() || SCHEDULED, title: runName(Date.now()) });
    },
    /** A bot deleted, asked first. */
    removeBot: (bot: Bot) =>
      void (async () => {
        const kept = bot.reviewer || !s.state.threads.some((t) => t.botId === bot.id) ? "" : " Its sessions stay, as yours.";
        if (!(await s.confirm({ title: `Delete “${bot.name}”?`, description: `This deletes its instructions and triggers.${kept} It can’t be undone.`, action: "Delete", danger: true }))) return;
        await updateState(() => api.removeBot(bot.id), (st) => ({ ...st, bots: st.bots.filter((b) => b.id !== bot.id) }));
      })().catch(report),
  };
}
