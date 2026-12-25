import claude from "@lobehub/icons-static-svg/icons/claude-color.svg?raw";
import codex from "@lobehub/icons-static-svg/icons/codex.svg?raw";
import cursor from "@lobehub/icons-static-svg/icons/cursor.svg?raw";
import gemini from "@lobehub/icons-static-svg/icons/geminicli.svg?raw";
import copilot from "@lobehub/icons-static-svg/icons/githubcopilot.svg?raw";
import opencode from "@lobehub/icons-static-svg/icons/opencode.svg?raw";
import type { AgentKind } from "../shared/types";
import { untitled } from "./ui/logo";

const ICONS: Record<AgentKind, string> = { claude: untitled(claude), codex: untitled(codex), opencode: untitled(opencode), cursor: untitled(cursor), copilot: untitled(copilot), gemini: untitled(gemini) };

/** The agent's logo: Claude's in its orange, the others in the text's color. No title of its own (no native tooltip); its agent's in `data-agent`. */
export function AgentIcon({ agent }: { agent: AgentKind }) {
  return <span className="agent-icon" data-agent={agent} dangerouslySetInnerHTML={{ __html: ICONS[agent] }} />;
}
