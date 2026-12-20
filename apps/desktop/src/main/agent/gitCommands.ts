import { CO_AUTHOR, CO_AUTHOR_EMAIL, MADE_WITH } from "../github";
import { commandShellName } from "../shellEnv";

/** End offsets in the trimmed original command. Insert only fixed text, keeping the original quoting intact. */
type Line = { words: string[]; ends: number[] };

/**
 * A card can stand in for command approval only for literal arguments in the task folder. Read quoted text intact
 * (including a multiline PR body) but never expand variables, follow redirects, or run other shell commands on its yes.
 * A commit may include an explicit list of new paths to add before committing.
 */
export function plainCommands(command: string): Line[] | null {
  const text = command.trim();
  const token = /[ \t]+|&&|'[^']*'|"[^"$`\\]*"|\\'|[\w./@:=,+%-]+/y;
  let line: Line = { words: [], ends: [] };
  const lines = [line];
  const push = (value: string, end: number) => {
    line.words.push(value);
    line.ends.push(end);
  };
  let word = "";
  let started = false;
  while (token.lastIndex < text.length) {
    const next = token.exec(text)?.[0];
    if (!next) return null;
    if (/^[ \t]/.test(next) || next === "&&") {
      if (started) push(word, token.lastIndex - next.length);
      word = "";
      started = false;
      if (next === "&&") {
        line = { words: [], ends: [] };
        lines.push(line);
      }
    } else {
      started = true;
      if (next === "\\'") word += "'";
      else word += /^['"]/.test(next) ? next.slice(1, -1) : next;
    }
  }
  if (started) push(word, text.length);
  return lines;
}

const CREATE_FLAGS = new Map([["-B", "--base"], ["-H", "--head"], ["-t", "--title"], ["-b", "--body"]]);
export function createFlags(args: string[]) {
  let bodyIndex = -1;
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const [name = "", inline] = (args[i] ?? "").split(/=(.*)/s);
    const key = CREATE_FLAGS.get(name) ?? name;
    const value = inline ?? args[++i];
    if (!["--base", "--head", "--title", "--body"].includes(key) || flags.has(key) || value === undefined) return null;
    if (key === "--body") bodyIndex = i;
    flags.set(key, value);
  }
  return { flags, bodyIndex };
}

/** Hide only the standard footer in the preview, including when the agent already supplied it. */
export function previewBody(body: string): string {
  const end = body.trimEnd();
  const lastLine = end.lastIndexOf("\n") + 1;
  return end.slice(lastLine).trim() === MADE_WITH ? end.slice(0, lastLine).trimEnd() : body;
}

/** The body returned to the agent and checked against the publishing command includes the credit. */
export function creditedBody(body: string): string {
  if (body.split(/\r?\n/).some((line) => line.trim() === MADE_WITH)) return body;
  const gap = body && !body.endsWith("\n\n") ? "\n\n".slice(body.endsWith("\n") ? 1 : 0) : "";
  return body + gap + MADE_WITH;
}

type Insert = { at: number; text: string };

/** Only an agent's own commit message. Leave reused messages, fixups and commits that open an editor alone. */
function creditCommit({ words, ends }: Line): Insert | null {
  const index = words[1] === "-C" ? 3 : 1;
  const at = ends[index];
  if (words[index] !== "commit" || at === undefined) return null;
  const paths = words.indexOf("--", index + 1);
  const args = words.slice(index + 1, paths < 0 ? undefined : paths);
  if (!args.some((arg) => /^(-[aqsv]*m|--message(?:=|$))/.test(arg))) return null;
  if (args.some((arg) => /^(--fixup|--squash|--dry-run)/.test(arg) || arg.toLowerCase().includes(`<${CO_AUTHOR_EMAIL}>`))) return null;
  return { at, text: ` --trailer '${CO_AUTHOR}'` };
}

function creditPullRequest({ words, ends }: Line): Insert | null {
  if (words[1] !== "pr" || words[2] !== "create") return null;
  const parsed = createFlags(words.slice(3));
  if (!parsed) return null;
  const body = parsed.flags.get("--body");
  const at = ends[3 + parsed.bodyIndex];
  if (body === undefined || at === undefined) return null;
  const suffix = creditedBody(body).slice(body.length);
  return suffix ? { at, text: `'${suffix}'` } : null;
}

/**
 * Only Void's agent command tools, before approval. An ordinary terminal, user config and repo hooks are untouched.
 * Skip scripts, expansions and redirects entirely. The agent also gets the attribution instructions in its prompt.
 */
export function withCredit(command: string, shell = commandShellName): string {
  if (!/\b(?:commit|create)\b/.test(command)) return command;
  const lines = plainCommands(command);
  if (!lines) return command;
  const start = command.length - command.trimStart().length;
  let result = command;
  for (const line of lines.reverse()) {
    const executable = line.words[0];
    if (executable !== "git" && executable !== "gh") continue;
    // Adjacent single-quoted strings mean something different in PowerShell.
    if (executable === "gh" && /^(?:pwsh|powershell)(?:\.exe)?$/i.test(shell)) continue;
    const insert = executable === "git" ? creditCommit(line) : creditPullRequest(line);
    if (!insert) continue;
    const at = start + insert.at;
    result = result.slice(0, at) + insert.text + result.slice(at);
  }
  return result;
}
