import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Json } from "./rpc";
import type { McpServer } from "./types";

/**
 * What Codex's model is offered (codex.ts): none of its own tools but its web search, and the app's, its MCP server's, as its own
 * would be.
 * `codex debug prompt-input -c <setting>…` shows what that is, without a turn. Of its own, its models' catalog leaves code
 * mode's exec and wait (appServer), and send_message_to_user_async, which no setting takes away (`developer` tells it to ask
 * with the app's tools instead).
 */

/**
 * Its app-server. Its models' catalog puts every one in code mode: exec, which runs a script that calls tools, is offered
 * whatever's set, and its web search only from in there. The scripts run in its code mode's host, a program of its own beside it
 * (scripts/codex.mjs), with no files and no network. So the host's on for a chat, where a script has its web search alone
 * (OWN_TOOLS_OFF; the app's tools are offered directly), and off for the rest, where exec runs nothing. It's the process's to
 * turn on, not a thread's (a thread's setting did nothing). Its web search isn't offered directly instead (code mode's
 * direct_only_tool_namespaces, which OpenAI says not to use yet): its API refuses that for some models, and every chat on them
 * failed (GPT-6.3-Astra, GPT-6.2-Astra and GPT-6.2-Sol, in 0.2.76 to 0.2.78).
 */
export const appServer = (chat: boolean): string[] => ["app-server", chat ? "--enable" : "--disable", "code_mode_host"];
/** Where the app-server reads the app's MCP token from (in no config; Codex's commands don't inherit *TOKEN* variables). */
export const TOKEN_VAR = "VOID_MCP_TOKEN";
const DAY_SECONDS = 86_400;

/** Its own tools, off, in a thread's settings; its web search is a chat's (threadConfig). */
const OWN_TOOLS_OFF: Record<string, Json> = {
  // Its shell, its images, browsers and computer, its apps and plugins, its goals, sleep, tool suggestions and hooks.
  ...Object.fromEntries(
    ["shell_tool", "unified_exec", "view_image", "image_generation", "computer_use", "browser_use", "browser_use_external", "in_app_browser", "apps", "plugins", "goals", "sleep_tool", "tool_suggest", "hooks"].map(
      (feature): [string, Json] => [`features.${feature}`, false],
    ),
  ),
  // request_user_input and request_user_input_async, its own questions, which the app doesn't show: they came as its words.
  "tools.experimental_request_user_input": { enabled: false },
  // Its subagents (spawn_agent, send_message, wait_agent and the rest), whichever kind its models' catalog asks for.
  "agents.enabled": false,
  // Its tools code mode offers only inside exec (apply_patch, its MCP resources' and its clock's): so offered nowhere. What's
  // left in there is its web search (web.run), where that's on.
  "features.code_mode": { excluded_tool_namespaces: ["functions", "clock"] },
};

/** The MCP servers in the user's Codex config, each turned off (the app's own plugins come through its MCP server). */
function ownServersOff(env: Record<string, string>): Record<string, Json> {
  const home = env.CODEX_HOME || path.join(os.homedir(), ".codex");
  let config = "";
  try {
    config = fs.readFileSync(path.join(home, "config.toml"), "utf8");
  } catch {
    // none
  }
  const names = new Set([...config.matchAll(/^\[mcp_servers\.("[^"]+"|[^\].]+)\]/gm)].map((m) => m[1]));
  return Object.fromEntries([...names].map((name) => [`mcp_servers.${name}.enabled`, false]));
}

/**
 * A thread's settings: its own tools off, and (`mcp`) the app's MCP server, its token in TOKEN_VAR, its tools allowed
 * without asking and offered directly, as Claude Code's are: not deferred to a tool search, nor only inside exec. With those, a
 * chat's, its web search too (the user's call, Dec 24), of the web as it is, as an API key's model's is: "cached", Codex's own
 * default, is a copy that can be old, and the app's tools read live pages anyway.
 */
export function threadConfig(env: Record<string, string>, mcp: McpServer | null, searches = true): Record<string, Json> {
  const app = mcp && { [`mcp_servers.${mcp.name}`]: { url: mcp.url, default_tools_approval_mode: "approve", tool_timeout_sec: DAY_SECONDS, bearer_token_env_var: TOKEN_VAR, omit_tools_from: ["deferred", "code_mode"] } };
  return { ...OWN_TOOLS_OFF, web_search: mcp && searches ? "live" : "disabled", ...ownServersOff(env), ...app };
}

/** Told its model (its developer instructions), with the app's tools: what's left of its own isn't for them. */
export const developer = (mcp: McpServer | null) =>
  mcp && `Call the ${mcp.name} server's tools directly, never through exec, which only has web search. Ask questions with ask_user_options or ask_user_text, never send_message_to_user_async. Void asks for permission when required.`;

/** What its own question's answered with (or, said as its words, followed by): Void shows only its own tools' questions. */
export const NOT_ASKED = "The user didn't see that question: Void shows only its own tools' questions. Ask it with ask_user_options.";
