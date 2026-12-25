import type { AgentKind, AgentThread, Message } from "../../shared/types";
import { claude } from "./claude";
import { codex } from "./codex";
import { copilot } from "./copilot";
import { cursor } from "./cursor";
import { gemini } from "./gemini";
import { opencode } from "./opencode";
import { gone, logOnce, type AgentSource, type Everywhere } from "./shared";

const SOURCES: Record<AgentKind, AgentSource> = { claude, codex, opencode, cursor, copilot, gemini };

const lastFound = new Map<string, AgentThread[]>();

export async function findAgentThreads(worktrees: string[]): Promise<AgentThread[]> {
  const found = await Promise.all(
    Object.entries(SOURCES).map(async ([agent, source]) => {
      const key = `${agent}\n${worktrees.join("\n")}`;
      try {
        const threads = await source.find(worktrees);
        lastFound.set(key, threads);
        return threads;
      } catch (err) {
        // A database the agent is writing to can be locked for a moment: keep what it had.
        if (!/database is locked|SQLITE_BUSY/.test(String(err))) logOnce(`${agent} chats: ${String(err)}`);
        return lastFound.get(key) ?? [];
      }
    }),
  );
  return found.flat().sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Every agent's chats, anywhere on this computer (AgentSource.everywhere), the newest first: one agent's that can't be read, none. */
export async function everyAgentThread(look: Everywhere): Promise<AgentThread[]> {
  const found = await Promise.all(
    Object.entries(SOURCES).map(([agent, source]) =>
      source.everywhere(look).catch((err: unknown) => {
        if (!/database is locked|SQLITE_BUSY/.test(String(err))) logOnce(`${agent} chats, to bring over: ${String(err)}`);
        return [];
      }),
    ),
  );
  return found.flat().sort((a, b) => b.updatedAt - a.updatedAt);
}

export function readAgentThread(agent: AgentKind, id: string): Promise<Message[]> {
  // An id goes into a log's path (Claude Code's): none that could leave its folder.
  return /^[\w.:-]+$/.test(id) ? SOURCES[agent].read(id) : Promise.reject(gone());
}
