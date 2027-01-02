import { randomUUID } from "node:crypto";
import type { BotLearning } from "../shared/types";
import { ok } from "./account";
import { dataFile } from "./data";
import type { Handlers } from "./ipc";
import { learningsAt } from "./teamPrBots";

/**
 * What each PR bot has learned (docs/design.md, PR bots): its own memories, apart from the project's (the user's call, Dec 26: "each
 * should get its own memories independent from the team's"). It keeps them as it reviews (save_learning), and is told them all as it
 * next does; its page lists them, to delete. A team's bot's are the team's; this computer's, here.
 */
const file = dataFile<Record<string, BotLearning[]>>("bot-learnings.json", () => ({}));
export const MOST_LEARNINGS = 100;
const LONGEST = 2000;

export async function learningsOf(botId: string): Promise<BotLearning[]> {
  const at = await learningsAt(botId);
  if (!at) return (await file.read())[botId] ?? [];
  const rows = ok(await at.s.client.from("pr_bot_learnings").select("id, content, updated_at").eq("bot_id", botId).order("created_at"));
  return rows.map((row) => ({ id: row.id, content: row.content, updatedAt: Date.parse(row.updated_at) }));
}

/** One more, or one said again in place of `id`. */
export async function saveLearning(botId: string, given: string, id?: string): Promise<BotLearning> {
  const content = given.trim().slice(0, LONGEST);
  if (!content) throw new Error("Say what you learned.");
  const had = await learningsOf(botId);
  // Learned already: kept once, however often it's come to.
  const same = had.find((l) => l.id !== id && l.content === content);
  if (same) return same;
  if (id !== undefined && !had.some((l) => l.id === id)) throw new Error("You have no learning with that id.");
  if (id === undefined && had.length >= MOST_LEARNINGS) throw new Error(`You have ${MOST_LEARNINGS} learnings already. Replace or delete one that matters less.`);
  const saved = { id: id ?? randomUUID(), content, updatedAt: Date.now() };
  const at = await learningsAt(botId);
  if (at) {
    const table = at.s.client.from("pr_bot_learnings");
    ok(await (id === undefined ? table.insert({ id: saved.id, bot_id: botId, project_id: at.project, org_id: at.team, content }) : table.update({ content }).eq("id", id).eq("bot_id", botId)));
  } else await file.change((all) => ({ ...all, [botId]: id === undefined ? [...had, saved] : had.map((l) => (l.id === id ? saved : l)) }));
  return saved;
}

export async function deleteLearning(botId: string, id: string): Promise<void> {
  const at = await learningsAt(botId);
  if (at) ok(await at.s.client.from("pr_bot_learnings").delete().eq("id", id).eq("bot_id", botId));
  else await forget(botId, (l) => l.id === id);
}

/** This computer's own gone: some, or with its bot, all. */
export const forget = (botId: string, gone: (l: BotLearning) => boolean = () => true) =>
  file.change(({ [botId]: had = [], ...others }) => {
    const left = had.filter((l) => !gone(l));
    return left.length > 0 ? { ...others, [botId]: left } : others;
  });

/** A bot gone up to its team: what it had learned here too. */
export async function moveUp(botId: string): Promise<void> {
  const had = (await file.read())[botId] ?? [];
  const at = had.length > 0 ? await learningsAt(botId) : null;
  if (!at) return;
  // Sent before, its answer lost: the same ids, so no copies.
  const sent = await at.s.client.from("pr_bot_learnings").insert(had.map((l) => ({ id: l.id, bot_id: botId, project_id: at.project, org_id: at.team, content: l.content })));
  if (sent.error?.code !== "23505") ok(sent);
  await forget(botId);
}

export const learningHandlers = {
  botLearnings: learningsOf,
  deleteBotLearning: async (botId, id) => {
    await deleteLearning(botId, id);
    return learningsOf(botId);
  },
} satisfies Partial<Handlers>;
