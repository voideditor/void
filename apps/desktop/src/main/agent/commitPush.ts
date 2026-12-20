import { lstat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Proposal } from "../../shared/types";
import { git } from "../git";
import { CO_AUTHOR } from "../github";
import { commandShellName } from "../shellEnv";

/** The card lists whole files. Never accept directories, globs or an implicit selection of staged work. */
export const COMMIT = z.object({
  message: z.string().trim().min(1).describe("Commit message for the completed change. Void adds its credit."),
  files: z.array(z.string().min(1)).min(1).describe("Exact changed file paths from the repository root. Include only files wholly in scope, both paths of a rename, and no directories."),
});

type Commit = z.infer<typeof COMMIT>;
export type CommitPush = { head: string; command: string; versions: string };

/** Quote data for Void's bash tool. Its command has to match byte for byte, including all quoting. */
export const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** Publishing to another branch must leave the task's upstream alone. Name the branch ref even if it doesn't exist yet. */
export function pushCommand({ source, destination }: NonNullable<Proposal["push"]>): string {
  if (source === destination) return "git push -u origin HEAD";
  return `git push origin ${quote(`HEAD:refs/heads/${destination}`)}`;
}

function selection(status: string, files: string[]): string[] {
  const changed = new Map(status.split("\0").filter(Boolean).map((line) => [line.slice(3), line.slice(0, 2)]));
  const added: string[] = [];
  for (const file of files) {
    const code = changed.get(file);
    if (!code || file.endsWith("/") || /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(file)) throw new Error("List each changed file exactly once, using its path from the repository root.");
    if (code === "??") added.push(file);
    else if (!/^( [MDT]|[MADT] )$/.test(code)) throw new Error("Leave partially staged or conflicted files out of the proposed commit.");
    changed.delete(file);
  }
  return added;
}

/** Catch edits while the card is open, including a deleted file coming back. Don't follow symlinks. */
async function version(task: string, file: string) {
  const stat = await lstat(path.join(task, file), { bigint: true }).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  });
  if (!stat) return null;
  if (!stat.isFile() && !stat.isSymbolicLink()) throw new Error("Only individual changed files can be committed here.");
  return [stat.ino, stat.ctimeNs, stat.mtimeNs, stat.size].join("/");
}

/** Build a single command for the agent to run after approval. Only new files need adding. --only keeps other staged work out. */
export async function commitPush(task: string, { message, files }: Commit, push: Proposal["push"]): Promise<CommitPush> {
  if (!/^(?:bash|sh|zsh|dash|ksh|bash \(Git for Windows\))$/.test(commandShellName)) throw new Error("This shell needs separate command approval for committing files. Propose Push for committed work.");
  if (/[\p{Bidi_Control}\p{Cc}]/u.test(message.replaceAll("\n", ""))) throw new Error("Use a plain text commit message.");
  const [head, status] = await Promise.all([
    git(task, "rev-parse", "HEAD"),
    git(task, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"),
  ]);
  const added = selection(status, files);
  const versions = JSON.stringify(await Promise.all(files.map((file) => version(task, file))));
  const parts = [];
  if (added.length) parts.push(`git --literal-pathspecs add --intent-to-add -- ${added.map(quote).join(" ")}`);
  const credit = message.split("\n").includes(CO_AUTHOR) ? "" : ` --trailer ${quote(CO_AUTHOR)}`;
  parts.push(`git --literal-pathspecs commit --only -m ${quote(message)}${credit} -- ${files.map(quote).join(" ")}`);
  if (push) parts.push(pushCommand(push));
  return { head: head.trim(), command: parts.join(" && "), versions };
}
