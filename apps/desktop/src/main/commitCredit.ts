import { forEachChild, parse, type Command, type SyntaxNode, type Word } from "unbash";
import { dataFile } from "./data";
import type { Handlers } from "./ipc";

const settings = dataFile<{ on?: boolean }>("commit-credit.json", () => ({}));
export const commitCreditHandlers = {
  getCommitCredit: async () => (await settings.read()).on !== false,
  setCommitCredit: async (on) => (await settings.change(() => ({ on }))).on !== false,
} satisfies Partial<Handlers>;

// Void's own name and address, separate from the user's Git identity (and from the void-swarm GitHub App). Lowercase: commitIn matches it so.
const BOT = "void-editor <noreply@voideditor.com>";
export const CO_AUTHOR = "Co-Authored-By: " + BOT;

// Respect other authors, including when amending a commit or reading its message from a file.
// This option is local to the invocation. Git normally checks only the adjacent trailer for duplicates.
const CREDITED_COMMIT = "-c trailer.co-authored-by.ifExists=addIfDifferent commit --trailer '" + CO_AUTHOR + "'";

function executable(words: Word[]): number {
  let i = 0;
  if (words[i]?.value === "command") i += words[i + 1]?.value === "--" ? 2 : 1;
  if (words[i]?.value === "env") {
    i++;
    while (/^[A-Za-z_]\w*=/.test(words[i]?.text ?? "")) i++;
  }
  return i;
}

/** Skip Git's global options without searching arbitrary arguments for "commit". */
function gitVerb(words: Word[]): number {
  let i = executable(words);
  if (!/(?:^|[/\\])git(?:\.exe)?$/.test(words[i]?.value ?? "")) return -1;
  i++;
  while (words[i]?.value.startsWith("-")) {
    const flag = words[i]?.value ?? "";
    if (["--", "--help", "-h", "--version"].includes(flag)) return -1;
    i += /^(?:-C|-c|--git-dir|--work-tree|--namespace|--config-env|--super-prefix)$/.test(flag) ? 2 : 1;
  }
  return i;
}

function commitIn(command: Command): Word | undefined {
  if (!command.name) return;
  const words = [command.name, ...command.args.filter((arg) => arg.type === "Word")];
  const index = gitVerb(words);
  const verb = words[index];
  if (verb?.value !== "commit") return;
  for (const word of words.slice(index + 1)) {
    if (word.value === "--") break;
    if (word.value === "--dry-run" || word.value === "--help") return;
    if (word.value.toLowerCase().includes(BOT) && /co-authored-by\s*[:=]/i.test(word.value)) return;
  }
  return verb;
}

/** Add the trailer before approval. Keep the shell's original quoting, redirects and message bodies intact. */
export async function withCommitCredit(command: string, shell: string): Promise<string> {
  if (!command.includes("commit") || !command.includes("git")) return command;
  if (!(await commitCreditHandlers.getCommitCredit())) return command;
  const posix = /^(?:bash|sh|zsh|dash|ksh|bash \(Git for Windows\))$/.test(shell);
  // PowerShell and fish share simple commands and chains with Bash. Avoid guessing about shell-specific
  // escapes, block comments, here-strings or substitutions outside the first direct invocation.
  const simple = !/[`\\$(){}]|<#|@['"]/.test(command);
  const verbs: Word[] = [];
  function visit(node: SyntaxNode): void {
    // Backtick substitutions can have their own decoded source and offsets.
    if (node.type === "Script" && (node.source !== undefined || node.errors?.length)) return;
    if (node.type === "Command") {
      const verb = commitIn(node);
      if (verb) verbs.push(verb);
    }
    forEachChild(node, visit);
  }
  try {
    const script = parse(command);
    if (posix || simple) visit(script);
    else if (/^\s*git(?:\.exe)?\s/.test(command) && !script.errors?.length) {
      const first = script.commands[0]?.command;
      const verb = first?.type === "Command" && commitIn(first);
      if (verb) verbs.push(verb);
    }
  } catch {
    return command;
  }
  let result = command;
  for (const verb of verbs.sort((a, b) => b.pos - a.pos)) {
    result = result.slice(0, verb.pos) + CREDITED_COMMIT + result.slice(verb.end);
  }
  return result;
}
