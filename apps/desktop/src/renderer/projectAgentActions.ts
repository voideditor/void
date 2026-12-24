import { runName, SCHEDULED, sessionOf } from "../shared/bots";
import { newSettings } from "../shared/chatSettings";
import { NEW_NAMES, type ProjectAgent, type ProjectAgentKind } from "../shared/projectAgents";
import type { AppState, Bot, PrReviewer } from "../shared/types";
import { api } from "./api";
import { startBotSession } from "./boxTasks";
import { updateState } from "./queries";
import type { Shell, View } from "./shell";
import { report, showError } from "./ui/ErrorPopups";

/** A PR reviewer's page's tabs: its reviews, and what it does. A bot's page has none. */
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

/** Each bot's session's page, by the session: the same one each time, so nothing draws anew as the app's state changes. */
const sessionViews = new Map<string, View>();

/** What shows for `view`: a bot's page is its session's, from the frame it has one (docs/design.md, A bot). */
export function atItsSession(state: AppState, view: View | null): View | null {
  const own = view?.kind === "bot" ? sessionOf(state.threads, view.agentId) : undefined;
  if (!own) return view;
  const page = sessionViews.get(own.id) ?? { kind: "thread", threadId: own.id };
  sessionViews.set(own.id, page);
  return page;
}

/** Whether `page`, gone back to, would be the page shown, `view`: the same chat's. */
export function isShown(state: AppState, page: View, view: View): boolean {
  const at = atItsSession(state, page);
  return at?.kind === "thread" && view.kind === "thread" && at.threadId === view.threadId;
}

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
    /** A bot's card: its page. */
    openBot: (bot: Bot) => s.setView(pageOf("bot", bot)),
    /** A PR reviewer's row: its page, on the tab it was last on. */
    openReviewer: (reviewer: PrReviewer) => s.setView(pageOf("reviewer", reviewer)),
    /** A new bot in a project: made with a new session's settings, its page there at once, its instructions to type. */
    newBot: (projectId: string) => {
      const made = { ...newAgent("bot", projectId, s.state.bots), ...settings };
      void updateState(() => api.addBot(made), (st) => ({ ...st, bots: [...st.bots.filter((b) => b.id !== made.id), { ...made, triggers: [] }] })).catch((err: unknown) => showError("Couldn’t make the bot", err));
      s.setView(pageOf("bot", made));
    },
    /** A new PR reviewer in a project, as a new bot is: a new session's model, and nothing to allow. */
    newReviewer: (projectId: string) => {
      const { autoApprove: _, ...model } = settings || {};
      const made = { ...newAgent("reviewer", projectId, s.state.prReviewers), ...model };
      void updateState(() => api.addPrReviewer(made), (st) => ({ ...st, prReviewers: [...st.prReviewers.filter((r) => r.id !== made.id), made] })).catch((err: unknown) => showError("Couldn’t make the PR reviewer", err));
      s.setView(pageOf("reviewer", made, "setup"));
    },
    /** Run now: its session sent what its first schedule sends, as if it were due, on its page; made for it, if it has none. */
    runBot: (bot: Bot) => {
      s.setView(pageOf("bot", bot));
      if (!sessionOf(s.state.threads, bot.id)) return startBotSession(s, bot, { text: bot.triggers[0]?.message.trim() || SCHEDULED, title: runName(Date.now()) });
      void updateState(() => api.runBot(bot.id)).catch((err: unknown) => showError("Couldn’t run the bot", err));
    },
    /** A bot deleted, asked first: its session stays, as yours. */
    removeBot: ({ id, name }: Bot) =>
      void (async () => {
        const kept = sessionOf(s.state.threads, id) ? " Its session stays, as yours." : "";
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
