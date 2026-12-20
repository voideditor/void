import { z } from "zod";
import { git } from "../git";
import { CO_AUTHOR } from "../github";
import { commandShellName } from "../shellEnv";

/** The card lists whole files. Never accept directories, globs or an implicit selection of staged work. */
export const COMMIT = z.object({
  message: z.string().trim().min(1).describe("Commit message for the completed change. Void adds its credit."),
  files: z.array(z.string().min(1)).min(1).describe("Exact changed file paths from the repository root. Include only files wholly in scope, both paths of a rename, and no directories."),
});

type Commit = z.infer<typeof COMMIT>;
export type CommitPush = { head: string; command: string };

/** Quote data for Void's bash tool. Its command has to match byte for byte, including all quoting. */
const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

function selection(status: string, files: string[]): string[] {
  const changed = new Map(status.split("\0").filter(Boolean).map((line) => [line.slice(3), line.slice(0, 2)]));
  const added: string[] = [];
  for (const path of files) {
    const code = changed.get(path);
    if (!code || path.endsWith("/") || /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(path)) throw new Error("List each changed file exactly once, using its path from the repository root.");
    if (code === "??") added.push(path);
    else if (!/^( [MDT]|[MADT] )$/.test(code)) throw new Error("Leave partially staged or conflicted files out of a combined commit and push.");
    changed.delete(path);
  }
  return added;
}

/** Build a single command for the agent to run after approval. Only new files need adding. --only keeps other staged work out. */
export async function commitPush(task: string, { message, files }: Commit): Promise<CommitPush> {
  if (!/^(?:bash|sh|zsh|dash|ksh|bash \(Git for Windows\))$/.test(commandShellName)) throw new Error("This shell needs separate command approval for committing files. Propose Push for committed work.");
  if (message.includes("\0")) throw new Error("Use a plain text commit message.");
  const [head, status] = await Promise.all([
    git(task, "rev-parse", "HEAD"),
    git(task, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"),
  ]);
  const added = selection(status, files);
  const parts = [];
  if (added.length) parts.push(`git --literal-pathspecs add --intent-to-add -- ${added.map(quote).join(" ")}`);
  const credit = message.split("\n").includes(CO_AUTHOR) ? "" : ` --trailer ${quote(CO_AUTHOR)}`;
  parts.push(`git --literal-pathspecs commit --only -m ${quote(message)}${credit} -- ${files.map(quote).join(" ")}`, "git push -u origin HEAD");
  return { head: head.trim(), command: parts.join(" && ") };
}
