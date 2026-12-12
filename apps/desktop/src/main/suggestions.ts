import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { glob } from "tinyglobby";
import { z } from "zod";
import type { Suggestion } from "../shared/types";
import { readStart } from "./files";
import { parseAs } from "./json";
import { mainWorktreePath } from "./git";

/** A folder some coding agent was used in, and when (0 if unknown). */
interface Candidate {
  path: string;
  usedAt: number;
}

const mtime = (file: string) => stat(file).then((s) => s.mtimeMs, () => 0);
const ClaudeConfig = z.object({ projects: z.record(z.string(), z.unknown()) });
const CodexSession = z.object({ payload: z.object({ cwd: z.string() }) });
const OpenCodeProjects = z.array(z.object({ worktree: z.string().catch(""), time_updated: z.coerce.number().catch(0) }));

/** The git repositories the user has worked in with Claude Code, Codex or OpenCode, most recently used first, but `exclude`'s (projects already). */
export async function suggestProjects(exclude: Iterable<string>): Promise<Suggestion[]> {
  const home = homedir();
  const sources = await Promise.all(
    [claudeCode(home), codex(home), openCode(home)].map((source) =>
      source.catch((err: unknown) => {
        // OpenCode's database is locked for a moment while it writes; it's read again next time.
        if (!/database is locked/.test(String(err))) console.error("project suggestions:", err);
        return [];
      }),
    ),
  );
  const lastUsed = new Map<string, number>();
  for (const { path: dir, usedAt } of sources.flat()) if (path.isAbsolute(dir)) lastUsed.set(dir, Math.max(lastUsed.get(dir) ?? 0, usedAt));

  // Subfolders and worktrees, as their repository's main worktree; 8 at a time.
  const skip = new Set(exclude);
  const repos = new Map<string, number>();
  const folders = [...lastUsed];
  for (let i = 0; i < folders.length; i += 8) {
    await Promise.all(
      folders.slice(i, i + 8).map(async ([dir, usedAt]) => {
        const root = (await stat(dir).catch(() => null))?.isDirectory() ? await mainWorktreePath(dir) : null;
        if (root && !skip.has(root)) repos.set(root, Math.max(repos.get(root) ?? 0, usedAt));
      }),
    );
  }
  const roots = [...repos].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 15).map(([root]) => root);
  // Folder names, and where they are when two share a name.
  return roots.map((root) => {
    const name = path.basename(root);
    const clash = roots.some((other) => other !== root && path.basename(other) === name);
    return { path: root, label: clash ? `${name} (${path.dirname(root).replace(home, "~")})` : name };
  });
}

/** ~/.claude.json lists the folders Claude Code has opened; each one's sessions are in ~/.claude/projects/<its path, "-" for non-alphanumerics>, last used as that's modified. */
async function claudeCode(home: string): Promise<Candidate[]> {
  const config = parseAs(await readFile(path.join(home, ".claude.json"), "utf8").catch(() => ""), ClaudeConfig);
  const folders = Object.keys(config?.projects ?? {});
  return Promise.all(folders.map(async (dir) => ({ path: dir, usedAt: await mtime(path.join(home, ".claude", "projects", dir.replace(/[^a-zA-Z0-9]/g, "-"))) })));
}

/** Codex: trusted folders in ~/.codex/config.toml ([projects."<path>"]), and its newest session logs (~/.codex/sessions/YYYY/MM/DD/*.jsonl), whose first line has the folder. */
async function codex(home: string): Promise<Candidate[]> {
  const config = await readFile(path.join(home, ".codex", "config.toml"), "utf8").catch(() => "");
  const found = [...config.matchAll(/^\[projects\.("(?:[^"\\]|\\.)*"|'[^']*')\]/gm)].map(([, key = ""]) => ({
    path: (key.startsWith('"') ? parseAs(key, z.string()) : key.slice(1, -1)) ?? "",
    usedAt: 0,
  }));
  const sessions = path.join(home, ".codex", "sessions");
  for (const log of (await glob("*/*/*/*.jsonl", { cwd: sessions }).catch((): string[] => [])).sort().reverse().slice(0, 200)) {
    const file = path.join(sessions, log);
    const first = (await readStart(file, 512 * 1024).catch(() => Buffer.alloc(0))).toString("utf8").split("\n", 1)[0] ?? "";
    const session = parseAs(first, CodexSession);
    if (session) found.push({ path: session.payload.cwd, usedAt: await mtime(file) });
  }
  return found;
}

/** OpenCode keeps its projects in a SQLite database in the XDG data folder. */
async function openCode(home: string): Promise<Candidate[]> {
  const file = path.join(process.env.XDG_DATA_HOME ?? path.join(home, ".local", "share"), "opencode", "opencode.db");
  if (!(await stat(file).then((s) => s.isFile(), () => false))) return [];
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return OpenCodeProjects.parse(db.prepare("SELECT worktree, time_updated FROM project").all()).map((row) => ({ path: row.worktree, usedAt: row.time_updated }));
  } finally {
    db.close();
  }
}
