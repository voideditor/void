import { lstat } from "node:fs/promises";
import path from "node:path";
import { git } from "../git";
import { CO_AUTHOR } from "../github";
import { commandShellName } from "../shellEnv";

/** Quote one literal argument for Void's bash tool. */
export const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

function selection(status: string, files: string[]): string[] {
  const changed = new Map(status.split("\0").filter(Boolean).map((line) => [line.slice(3), line.slice(0, 2)]));
  const added: string[] = [];
  for (const file of files) {
    const code = changed.get(file);
    if (!code || file.endsWith("/") || /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(file)) throw new Error("List each changed file exactly once, using its path from the repository root.");
    if (code === "??") added.push(file);
    else if (!/^( [MDT]|[MADT] )$/.test(code)) throw new Error("Leave partially staged or conflicted files out of the commit.");
    changed.delete(file);
  }
  return added;
}

/** Catch edits while the question is open, including a deleted file coming back. Don't follow symlinks. */
async function version(task: string, file: string) {
  const stat = await lstat(path.join(task, file), { bigint: true }).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  });
  if (!stat) return null;
  if (!stat.isFile() && !stat.isSymbolicLink()) throw new Error("Only individual changed files can be committed here.");
  return [stat.ino, stat.ctimeNs, stat.mtimeNs, stat.size].join("/");
}

/** Prepare a commit of exactly the named files. Only the approved command adds new paths. */
export async function commitCommand(task: string, args: string[]) {
  const [flag, message, separator, ...files] = args[0] === "--only" ? args.slice(1) : args;
  if (!(flag === "-m" || flag === "--message") || !message?.trim() || separator !== "--" || !files.length) {
    throw new Error("Use git commit -m 'message' -- <exact changed files> without staging first. Void handles new files.");
  }
  if (!/^(?:bash|sh|zsh|dash|ksh|bash \(Git for Windows\))$/.test(commandShellName)) throw new Error("This shell doesn't support committing files through Void.");
  if (/[\p{Bidi_Control}\p{Cc}]/u.test(message.replaceAll("\n", ""))) throw new Error("Use a plain text commit message.");
  const status = await git(task, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all");
  const added = selection(status, files);
  const versions = JSON.stringify(await Promise.all(files.map((file) => version(task, file))));
  const parts = [];
  if (added.length) parts.push(`git --literal-pathspecs add --intent-to-add -- ${added.map(quote).join(" ")}`);
  const credit = message.split("\n").includes(CO_AUTHOR) ? "" : ` --trailer ${quote(CO_AUTHOR)}`;
  parts.push(`git --literal-pathspecs commit --only -m ${quote(message)}${credit} -- ${files.map(quote).join(" ")}`);
  return { message, files, command: parts.join(" && "), versions };
}
