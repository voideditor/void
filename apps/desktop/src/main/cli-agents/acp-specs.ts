import os from "node:os";
import path from "node:path";
import { conductorCopies, pathDirs, programFiles } from "../which";
import { standIns } from "./types";

/** An agent run over ACP (acp.ts). */
export interface AcpSpec {
  id: string;
  name: string;
  /** Looked for on PATH and where installers put programs. */
  programs: string[];
  /** What starts its ACP server. */
  args: string[];
  /** More places its program might be (Conductor's copies), newest first. */
  places?: () => string[];
  /** How it's signed in, for Settings ("Google account"). */
  how: string;
  /** What signs it in, run in a terminal, where it has no way of its own over ACP: the command its docs give ("cursor-agent login"). */
  login?: string;
  /** Variables that'd sign it in some other way than its own login. */
  drop?: string[];
  /**
   * What has it start in a folder it hasn't been told to trust, where it otherwise won't (Cursor, since Dec 2026). Given only once it
   * won't, and only where it may be: in a project's folder as the user has it (projectTrust.ts), in the app's own empty ones always.
   */
  trust?: string[];
  /**
   * Its own way for a message to go into the turn going, where it doesn't say it has the usual one: a prompt of its own (`prompt`, a
   * command of the agent's), which it answers at once with a line (`said`) that isn't the turn's words.
   */
  steer?: { prompt: (text: string) => string; said: RegExp };
  /**
   * Or a prompt sent as one goes joins it, at its turn's next step, both answered as that ends: OpenCode's 1.x (npm's), which doesn't
   * say it can be steered, as its 2.x does. Sent before the turn's first step, it breaks both.
   */
  joins?: true;
}

/** Every agent in the ACP registry (and Conductor's and Paradev's) that runs from a program the user installs. */
export const ACP_SPECS: AcpSpec[] = [
  {
    id: "antigravity",
    name: "Antigravity",
    programs: ["agy", "antigravity"],
    // A worker process per session, which HTTP MCP servers need.
    args: ["acp", "--process-per-session"],
    places: () => conductorCopies("acp-providers/antigravity", `${process.platform}-${process.arch}/antigravity`),
    how: "Google account",
    login: "agy",
    drop: ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENAI_"],
  },
  { id: "gemini-cli", name: "Gemini CLI", programs: ["gemini"], args: ["--acp"], how: "Gemini CLI's sign-in", login: "gemini" },
  { id: "copilot-cli", name: "GitHub Copilot", programs: ["copilot"], args: ["--acp"], how: "GitHub Copilot plan", login: "copilot" },
  { id: "cursor-agent", name: "Cursor", programs: ["cursor-agent"], args: ["acp"], how: "Cursor plan", login: "cursor-agent login", trust: ["--trust"] },
  { id: "opencode-cli", name: "OpenCode", programs: ["opencode"], args: ["acp"], places: () => conductorCopies("opencode", "opencode"), how: "OpenCode's providers", login: "opencode auth login", joins: true },
  { id: "muse-code", name: "Muse Code", programs: ["muse"], args: ["acp"], places: () => conductorCopies("muse", "muse"), how: "Meta account", login: "muse" },
  { id: "droid", name: "Factory Droid", programs: ["droid"], args: ["exec", "--output-format", "acp-daemon"], how: "Factory account", login: "droid" },
  { id: "amp-cli", name: "Amp", programs: ["amp-acp"], args: [], how: "Amp account" },
  { id: "qwen-code", name: "Qwen Code", programs: ["qwen"], args: ["--acp"], how: "Qwen Code's sign-in", login: "qwen" },
  { id: "kimi-cli", name: "Kimi Code", programs: ["kimi"], args: ["acp"], how: "Kimi account", login: "kimi" },
  { id: "kiro-cli", name: "Kiro", programs: ["kiro-cli"], args: ["acp"], how: "Kiro account", login: "kiro-cli login" },
  { id: "goose", name: "goose", programs: ["goose"], args: ["acp"], how: "goose's providers", login: "goose configure" },
  { id: "cline", name: "Cline", programs: ["cline"], args: ["--acp"], how: "Cline account", login: "cline auth" },
  { id: "mistral-vibe", name: "Mistral Vibe", programs: ["vibe-acp"], args: [], how: "Mistral account", login: "vibe" },
  { id: "grok-cli", name: "Grok Build", programs: ["grok"], args: ["agent", "stdio"], how: "xAI account", login: "grok" },
  { id: "devin", name: "Devin", programs: ["devin"], args: ["acp"], how: "Devin account", login: "devin" },
  { id: "pi-cli", name: "Pi", programs: ["pi-acp"], args: [], how: "Pi's providers" },
  { id: "auggie", name: "Auggie", programs: ["auggie"], args: ["--acp"], how: "Augment account", login: "auggie login" },
  { id: "junie", name: "Junie", programs: ["junie"], args: ["--acp=true"], how: "JetBrains account", login: "junie" },
  { id: "qoder-cli", name: "Qoder", programs: ["qodercli"], args: ["--acp"], how: "Qoder account", login: "qodercli" },
  { id: "kilo-cli", name: "Kilo", programs: ["kilocode", "kilo"], args: ["acp"], how: "Kilo account", login: "kilocode" },
  { id: "codebuddy", name: "CodeBuddy", programs: ["codebuddy"], args: ["--acp"], how: "CodeBuddy account", login: "codebuddy" },
  { id: "gitlab-duo", name: "GitLab Duo", programs: ["duo"], args: ["acp"], how: "GitLab account", login: "duo" },
  { id: "cortex-code", name: "Cortex Code", programs: ["cortex"], args: ["acp", "serve"], how: "Snowflake account", login: "cortex" },
  { id: "poolside-cli", name: "Poolside", programs: ["pool"], args: ["acp"], how: "Poolside account", login: "pool" },
  { id: "stakpak", name: "Stakpak", programs: ["stakpak"], args: ["acp"], how: "Stakpak account", login: "stakpak" },
  { id: "vtcode", name: "VT Code", programs: ["vtcode"], args: ["acp"], how: "VT Code's providers", login: "vtcode" },
  {
    id: "hermes",
    name: "Hermes",
    programs: ["hermes"],
    args: ["acp"],
    how: "Hermes account",
    login: "hermes",
    steer: { prompt: (text) => `/steer ${text}`, said: /^⏩ Steer queued for the active turn/ },
  },
  { id: "openhands", name: "OpenHands", programs: ["openhands"], args: ["acp"], how: "OpenHands' providers", login: "openhands" },
];

/** Where installers put programs, besides on PATH: the app's own is as it was when it started, before an agent was installed. On Windows, npm's folder and Cursor's. */
function installed(env: Record<string, string>): string[] {
  const home = os.homedir();
  const own = [".local/bin", ".npm-global/bin", ".bun/bin"].map((dir) => path.join(home, dir));
  if (process.platform !== "win32") return [...own, "/opt/homebrew/bin", "/usr/local/bin"];
  return [...(env.APPDATA ? [path.join(env.APPDATA, "npm")] : []), ...(env.LOCALAPPDATA ? [path.join(env.LOCALAPPDATA, "cursor-agent")] : []), ...own];
}

/** Where its program might be: on PATH, where installers put programs, and the spec's own places. */
export function candidates(spec: Pick<AcpSpec, "programs" | "places">, env: Record<string, string>): string[] {
  const names = spec.programs.flatMap(programFiles);
  const checks = standIns(names);
  if (checks) return checks;
  const dirs = [...pathDirs(env.PATH), ...installed(env)];
  return [...names.flatMap((name) => dirs.map((dir) => path.join(dir, name))), ...(spec.places?.() ?? [])];
}
