import { runName, SCHEDULED } from "../shared/bots";
import { newSettings } from "../shared/chatSettings";
import { NEW_NAMES, type ProjectAgent, type ProjectAgentKind } from "../shared/projectAgents";
import type { AppState, Bot, PrReviewer } from "../shared/types";
import { api } from "./api";
import { startBotSession } from "./boxTasks";
import { updateState } from "./queries";
import type { Shell } from "./shell";
import { report, showError } from "./ui/ErrorPopups";

/** A bot's or a PR reviewer's page's tabs: its sessions, or its reviews; and what it does. */
export type ProjectAgentTab = "work" | "setup";

/** A bot's page, or a PR reviewer's (docs/design.md, A bot, PR reviewers), on one of its tabs. */
export type ProjectAgentView = { kind: ProjectAgentKind; projectId: string; agentId: string; tab: ProjectAgentTab };

/** Each one's page's tab as it was last on: opened again, it's on that one (docs/design.md, As it was left). */
const lastTabs = new Map<string, ProjectAgentTab>();

/** Its page, on `tab`: at first, its sessions or reviews; after, the tab it was last on. */
export function pageOf(kind: ProjectAgentKind, { id, projectId }: ProjectAgent, tab: ProjectAgentTab = lastTabs.get(id) ?? "work"): ProjectAgentView {
  lastTabs.set(id, tab);
  return { kind, projectId, agentId: id, tab };
}

/** The bot or PR reviewer whose page `view` is; none once it's deleted. */
export const agentOf = (state: AppState, { kind, agentId }: ProjectAgentView): Bot | PrReviewer | undefined => (kind === "bot" ? state.bots : state.prReviewers).find((a) => a.id === agentId);

/** `name`, or with the next number free, one none of `taken` is. */
function freeName(name: string, taken: ReadonlySet<string>): string {
  let free = name;
  for (let n = 2; taken.has(free); n++) free = `${name} ${n}`;
  return free;
}

/** A new one in a project, named apart from `others` there, with a new session's model. */
function newAgent(kind: ProjectAgentKind, projectId: string, others: readonly ProjectAgent[]): ProjectAgent {
  const taken = new Set(others.flatMap((a) => (a.projectId === projectId ? [a.name] : [])));
  return { id: crypto.randomUUID(), projectId, name: freeName(NEW_NAMES[kind], taken), instructions: "" };
}

/** What the board's cards do, and its bots' and PR reviewers' pages (docs/design.md, A bot, PR reviewers). */
export function projectAgentActions(s: Shell) {
  const settings = s.aiSettings && newSettings(s.aiSettings, "main");
  const confirmDelete = (name: string, description: string) => s.confirm({ title: `Delete “${name}”?`, description: `${description} It can’t be undone.`, action: "Delete", danger: true });
  return {
    /** A person's card: their sessions, in the board's project or every one's (docs/design.md, A person). */
    openPerson: (personId: string, projectId: string | null) => s.setView({ kind: "person", personId, projectId }),
    /** A bot's card: its page, on the tab it was last on. */
    openBot: (bot: Bot) => s.setView(pageOf("bot", bot)),
    /** A PR reviewer's row: its page, on the tab it was last on. */
    openReviewer: (reviewer: PrReviewer) => s.setView(pageOf("reviewer", reviewer)),
    /** A new bot in a project: made with a new session's settings, its page there at once, open on what it does. */
    newBot: (projectId: string) => {
      const made = { ...newAgent("bot", projectId, s.state.bots), ...settings };
      void updateState(() => api.addBot(made), (st) => ({ ...st, bots: [...st.bots.filter((b) => b.id !== made.id), { ...made, triggers: [] }] })).catch((err: unknown) => showError("Couldn’t make the bot", err));
      s.setView(pageOf("bot", made, "setup"));
    },
    /** A new PR reviewer in a project, as a new bot is: a new session's model, and nothing to allow. */
    newReviewer: (projectId: string) => {
      const { autoApprove: _, ...model } = settings || {};
      const made = { ...newAgent("reviewer", projectId, s.state.prReviewers), ...model };
      void updateState(() => api.addPrReviewer(made), (st) => ({ ...st, prReviewers: [...st.prReviewers.filter((r) => r.id !== made.id), made] })).catch((err: unknown) => showError("Couldn’t make the PR reviewer", err));
      s.setView(pageOf("reviewer", made, "setup"));
    },
    /** Run now: a session of the bot's, sent what its first schedule sends, as if it were due. */
    runBot: (bot: Bot) => {
      const schedule = bot.triggers.find((t) => t.kind === "schedule");
      startBotSession(s, bot, { text: schedule?.message.trim() || SCHEDULED, title: runName(Date.now()) });
    },
    /** A bot deleted, asked first: its sessions stay, as yours. */
    removeBot: ({ id, name }: Bot) =>
      void (async () => {
        const kept = s.state.threads.some((t) => t.botId === id) ? " Its sessions stay, as yours." : "";
        if (!(await confirmDelete(name, `This deletes its instructions and triggers.${kept}`))) return;
        await updateState(() => api.removeBot(id), (st) => ({ ...st, bots: st.bots.filter((b) => b.id !== id) }));
      })().catch(report),
    /** A PR reviewer deleted, asked first. */
    removeReviewer: ({ id, name }: PrReviewer) =>
      void (async () => {
        if (!(await confirmDelete(name, "This deletes its instructions."))) return;
        await updateState(() => api.removePrReviewer(id), (st) => ({ ...st, prReviewers: st.prReviewers.filter((r) => r.id !== id) }));
      })().catch(report),
  };
}
