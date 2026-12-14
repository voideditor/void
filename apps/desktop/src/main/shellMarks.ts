import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import * as data from "./data";

/**
 * The terminal's shell (terminal.ts) marks where each command's output starts and where it ends, with its exit code: OSC
 * 133's C and D, printed by the shell's own hooks, as VS Code's, kitty's and Ghostty's terminals have it do. The user's
 * startup files run as they would, and nothing's typed onto the command line.
 *
 * zsh reads this folder's .zshenv, ZDOTDIR pointing it here: it puts the user's ZDOTDIR back (so zsh reads the rest of their
 * startup files from where it would have), reads their .zshenv, then adds a preexec hook (C) and a precmd one (D, after a
 * command only: nothing's printed at the first prompt, where an instant prompt, powerlevel10k's, still holds what's
 * printed). bash reads this folder's bash.sh in place of its own startup files (--init-file): it reads those as the login
 * shell a terminal starts would, then adds PROMPT_COMMAND's D and PS0's C (bash 4.4 and later; older, D alone, which marks
 * nothing). Other shells (fish, PowerShell) start as they did, unmarked, unless they mark commands themselves.
 */

const ZSHENV = `# Void's terminal (apps/desktop/src/main/shellMarks.ts) points ZDOTDIR here, so zsh reads this in place of the user's
# .zshenv: their ZDOTDIR put back, for the rest of their startup files; their .zshenv; then the marks of where each command's
# output starts (OSC 133 C) and where it ends, with its exit code (D).
if [[ -n \${VOID_USER_ZDOTDIR+x} ]]; then
  builtin export ZDOTDIR=$VOID_USER_ZDOTDIR
  builtin unset VOID_USER_ZDOTDIR
else
  builtin unset ZDOTDIR
fi
[[ ! -r "\${ZDOTDIR-$HOME}/.zshenv" ]] || builtin source "\${ZDOTDIR-$HOME}/.zshenv"
if [[ -o interactive ]]; then
  __void_ran=
  __void_preexec() {
    builtin emulate -L zsh
    __void_ran=1
    builtin printf '\\033]133;C\\007'
  }
  __void_precmd() {
    builtin local code=$?
    builtin emulate -L zsh
    [[ -z $__void_ran ]] || builtin printf '\\033]133;D;%s\\007' $code
    __void_ran=
  }
  builtin autoload -Uz add-zsh-hook
  add-zsh-hook preexec __void_preexec
  add-zsh-hook precmd __void_precmd
fi
`;

const BASH = `# Void's terminal (apps/desktop/src/main/shellMarks.ts) starts bash with this in place of its startup files (--init-file):
# it reads those as a terminal's login shell would, then marks where each command's output starts (OSC 133 C, PS0) and
# where it ends, with its exit code (D, PROMPT_COMMAND, first, so it has the command's).
if [ -r /etc/profile ]; then . /etc/profile; fi
if [ -r ~/.bash_profile ]; then . ~/.bash_profile
elif [ -r ~/.bash_login ]; then . ~/.bash_login
elif [ -r ~/.profile ]; then . ~/.profile
fi
__void_precmd() {
  local code=$?
  builtin printf '\\033]133;D;%s\\007' "$code"
  return $code
}
PROMPT_COMMAND=$'__void_precmd\\n'"\${PROMPT_COMMAND-}"
PS0="\${PS0-}"$'\\033]133;C\\007'
`;

/** The folder the startup files are in, written again before each shell starts: an older app's, or a cleaned-out folder, won't do. */
async function written(): Promise<string> {
  const dir = path.join(data.store.dir, "shell");
  await mkdir(path.join(dir, "zsh"), { recursive: true });
  await Promise.all([writeFile(path.join(dir, "zsh", ".zshenv"), ZSHENV), writeFile(path.join(dir, "bash.sh"), BASH)]);
  return dir;
}

/** The shell's name, as a process: zsh for /bin/zsh, or -zsh. */
export const shellName = (file: string): string => path.basename(file).replace(/^-/, "").replace(/\.exe$/i, "");

/** Whether the terminal's `shell` gets the marks: zsh and bash, not on Windows. */
export const marksCommands = (shell: string): boolean => process.platform !== "win32" && ["zsh", "bash"].includes(shellName(shell));

/**
 * What starts `shell` in a terminal, with `env`: a login shell, as a terminal app starts (PowerShell has no such thing), its
 * commands marked if it's zsh or bash (`marked`). Its files not written, it starts unmarked.
 */
export async function withMarks(shell: string, env: Record<string, string>): Promise<{ args: string[]; env: Record<string, string>; marked: boolean }> {
  const plain = { args: process.platform === "win32" ? [] : ["-l"], env, marked: false };
  const name = shellName(shell);
  if (!marksCommands(shell)) return plain;
  const dir = await written().catch((err: unknown) => console.error("The terminal's shell marks couldn't be written:", err));
  if (!dir) return plain;
  if (name === "bash") return { args: ["--init-file", path.join(dir, "bash.sh")], env, marked: true };
  const { ZDOTDIR: own, ...rest } = env;
  return { args: ["-l"], env: { ...rest, ZDOTDIR: path.join(dir, "zsh"), ...(own === undefined ? {} : { VOID_USER_ZDOTDIR: own }) }, marked: true };
}
