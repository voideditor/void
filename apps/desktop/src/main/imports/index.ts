import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { IMPORT_AT_MOST, IMPORT_DAYS, IMPORT_PER_PROJECT, type ImportApp, type ImportPick, type ImportProject, type ImportScan } from "../../shared/imports";
import { newSettings } from "../../shared/chatSettings";
import type { AgentThread, ThreadInfo } from "../../shared/types";
import { aiSettings } from "../ai";
import { track } from "../analytics";
import { everyAgentThread } from "../chats";
import { store } from "../data";
import { emit, type Handlers } from "../ipc";
import { parseAs } from "../json";
import { importLocalMemories, localMemoryNames } from "../localMemories";
import { origin } from "../origin";
import { personalInstructions } from "../personalInstructions";
import { projectFor } from "../projects";
import { stateChanged } from "../state";
import { applyInstructions, applySettings } from "./apply";
import { foundInstructions, type FoundInstructions } from "./instructions";
import { claudeMemories, withClaudeMemories, type FoundMemory } from "./memories";
import { namesOf, notAProject, placeFinder, skipper, worktreeOf, type Place } from "./places";
import { bringSessions, comingKeys, importProgress, passedOver, type Coming } from "./sessions";
import { foundSettings } from "./settings";

/**
 * Your work, brought over from your other apps (docs/design.md, Your work): what's on this computer looked for (`importScan`), the
 * user picks, and it comes over (`importWork`): each project made (or the one here), its memories, the instructions for every
 * project, the settings; and its sessions, behind the app (sessions.ts). Asked again, only what hasn't come over is offered.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** A scan's kept this long, so what's picked is what was offered. */
const KEEP_MS = 60_000;

interface FoundProject {
  place: Place;
  projectId: string | null;
  chats: AgentThread[];
  memories: FoundMemory[];
}
interface Found {
  scan: ImportScan;
  projects: Map<string, FoundProject>;
  instructions: FoundInstructions[];
  at: number;
}

const ClaudeConfig = z.object({ projects: z.record(z.string(), z.unknown()) });

/** Folders Claude Code has opened (~/.claude.json): Gemini CLI's chats are kept by their hashes (chats/gemini.ts). */
async function claudeFolders(): Promise<string[]> {
  const config = parseAs(await readFile(path.join(homedir(), ".claude.json"), "utf8").catch(() => ""), ClaudeConfig);
  return Object.keys(config?.projects ?? {}).filter((folder) => path.isAbsolute(folder));
}

/** Chats that came over already, are coming, or were left in their apps (sessions.ts passedOver), by their apps' IDs; and Void's own, run through Claude Code or Codex here. */
function notNew(threads: ThreadInfo[], passed: Set<string>): (chat: AgentThread) => boolean {
  const had = new Set([...comingKeys(), ...passed, ...threads.flatMap((t) => (t.imported ? [`${t.imported.from}:${t.imported.id}`] : []))]);
  const own = new Set(threads.flatMap((t) => (t.agentSession ? [t.agentSession.id.replace(/^void:/, "")] : [])));
  return (chat) => had.has(`${chat.agent}:${chat.id}`) || own.has(chat.id);
}

/** Each project's chats, its newest IMPORT_PER_PROJECT, and of all, the newest IMPORT_AT_MOST. */
function capped(byRoot: Map<string, FoundProject>): void {
  for (const found of byRoot.values()) found.chats = found.chats.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, IMPORT_PER_PROJECT);
  const kept = new Set([...byRoot.values()].flatMap((f) => f.chats).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, IMPORT_AT_MOST));
  for (const found of byRoot.values()) found.chats = found.chats.filter((c) => kept.has(c));
}

/** The projects there's something to bring over for, by their folders: their chats and their notes. */
async function projectsFound(chats: AgentThread[], extra: string[]): Promise<Map<string, FoundProject>> {
  const [skip, projects] = await Promise.all([skipper(), store.projects()]);
  const live = projects.filter((p): p is typeof p & { path: string } => !!p.path && !p.removedAt);
  const place = placeFinder(live);
  const byRoot = new Map<string, FoundProject>();
  const add = async (folder: string, chat: AgentThread | null) => {
    const at = skip(folder) ? null : await place(folder);
    if (!at || notAProject(at) || skip(at.root)) return;
    const found = byRoot.get(at.root) ?? { place: at, projectId: live.find((p) => p.path === at.root)?.id ?? null, chats: [], memories: [] };
    if (chat) found.chats.push(chat);
    byRoot.set(at.root, found);
  };
  for (const chat of chats) await add(chat.worktreePath, chat);
  for (const folder of extra) await add(folder, null);
  capped(byRoot);
  for (const [root, found] of byRoot) {
    const folders = [root, ...found.place.worktrees.map((w) => w.path), ...found.chats.map((c) => c.worktreePath)];
    const had = found.projectId ? await localMemoryNames(found.projectId) : new Set<string>();
    found.memories = (await claudeMemories(folders)).filter((m) => !had.has(m.name.toLowerCase()));
    if (found.chats.length === 0 && found.memories.length === 0) byRoot.delete(root);
  }
  return byRoot;
}

/** A project as offered: its apps, the one used last first. */
function offered(root: string, found: FoundProject, name: string): ImportProject {
  const apps = [...new Set<ImportApp>([...found.chats.map((c) => c.agent), ...(found.memories.length ? ["claude" as const] : [])])];
  return { path: root, name, projectId: found.projectId, sessions: found.chats.length, memories: found.memories.length, apps, usedAt: found.chats[0]?.updatedAt ?? 0 };
}

async function look(): Promise<Found> {
  const [skip, threads, folders] = await Promise.all([skipper(), store.threads(), claudeFolders()]);
  const known = [...new Set([...folders, ...(await store.projects()).flatMap((p) => (p.path ? [p.path] : []))])];
  const all = await everyAgentThread({ since: Date.now() - IMPORT_DAYS * DAY_MS, skip, perFolder: IMPORT_PER_PROJECT + 10, known });
  const old = notNew(threads, await passedOver());
  const chats = all.filter((chat) => !old(chat));
  // A folder with Claude Code's notes, though none of its sessions is recent, has them to bring over too.
  const projects = await projectsFound(chats, await withClaudeMemories(folders.filter((folder) => !skip(folder))));
  const names = namesOf([...projects.keys()]);
  const list = [...projects].map(([root, found]) => offered(root, found, names.get(root) ?? path.basename(root))).sort((a, b) => b.usedAt - a.usedAt || a.name.localeCompare(b.name));
  const lastUsed = (app: ImportApp) => all.find((c) => c.agent === app)?.updatedAt ?? 0;
  const [instructions, settings] = await Promise.all([personalInstructions().then(foundInstructions), aiSettings().then((ai) => foundSettings(ai, lastUsed))]);
  const scan: ImportScan = { projects: list, instructions: instructions.length ? { apps: instructions.map((i) => i.app) } : null, settings };
  return { scan, projects, instructions, at: Date.now() };
}

let kept: Found | null = null;
let looking: Promise<Found> | null = null;
/** What's here to bring over: as looked for a moment ago, or looked for now (once, for all who ask meanwhile). */
async function found(fresh: boolean): Promise<Found> {
  if (!fresh && kept && Date.now() - kept.at < KEEP_MS) return kept;
  looking ??= look().finally(() => (looking = null));
  kept = await looking;
  return kept;
}

/** The sessions of the projects brought over, each where it ran, starting as a new chat would. */
async function sessionsOf(projects: { found: FoundProject; projectId: string }[]): Promise<Coming[]> {
  const [ai, who] = await Promise.all([aiSettings(), origin()]);
  const head = { ...newSettings(ai, "main"), ...who };
  return projects.flatMap(({ found: { place, chats }, projectId }) => chats.map((chat) => ({ chat, projectId, worktree: worktreeOf(place, chat.worktreePath), head })));
}

/** What's picked, brought over: what's quick at once, the sessions behind the app. How much came. */
async function bring(pick: ImportPick) {
  const { projects, instructions, scan } = await found(false);
  const settings = scan.settings.filter((row) => pick.settings.includes(row.setting.key));
  await applySettings(settings.map((row) => row.setting));
  if (pick.instructions && instructions.length) await applyInstructions(instructions);
  const made: { found: FoundProject; projectId: string }[] = [];
  let memories = 0;
  for (const folder of pick.projects) {
    const one = projects.get(folder);
    if (!one) continue;
    const projectId = one.projectId ?? (await projectFor(folder, "imported"));
    memories += await importLocalMemories(projectId, one.memories);
    made.push({ found: one, projectId });
  }
  const coming = await sessionsOf(made);
  bringSessions(coming);
  kept = null;
  stateChanged();
  if (settings.length) emit("ai:changed");
  const apps = [...new Set([...made.flatMap((m) => m.found.chats.map((c) => c.agent)), ...(pick.instructions ? instructions.map((i) => i.app) : [])])];
  track("work_imported", { projects: made.length, sessions: coming.length, memories, instructions: pick.instructions && instructions.length > 0, settings: settings.length, apps: apps.sort().join(",") });
  return { projects: made.length, sessions: coming.length, memories };
}

export const importHandlers = {
  importScan: async (fresh) => (await found(fresh === true)).scan,
  // As the page sends it: only what it can be.
  importWork: (pick) => bring({ projects: pick.projects.filter((p) => typeof p === "string"), instructions: Boolean(pick.instructions), settings: pick.settings.filter((s) => typeof s === "string") }),
  importProgress: () => importProgress(),
} satisfies Partial<Handlers>;
