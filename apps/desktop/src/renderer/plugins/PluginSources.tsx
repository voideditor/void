import claude from "@lobehub/icons-static-svg/icons/claude-color.svg?raw";
import claudeCode from "@lobehub/icons-static-svg/icons/claudecode-color.svg?raw";
import codex from "@lobehub/icons-static-svg/icons/codex.svg?raw";
import cursor from "@lobehub/icons-static-svg/icons/cursor.svg?raw";
import gemini from "@lobehub/icons-static-svg/icons/geminicli.svg?raw";
import opencode from "@lobehub/icons-static-svg/icons/opencode.svg?raw";
import windsurf from "@lobehub/icons-static-svg/icons/windsurf.svg?raw";
import type { ImportableServer } from "../../shared/types";
import vscode from "../assets/logos/vscode.svg?raw";
import { untitled } from "../ui/logo";

/** The apps named by main/plugins/imports.ts. Only bundled marks, never images from a server's configuration. */
const marks = new Map([
  ["Claude Code", untitled(claudeCode)],
  ["Claude Desktop", untitled(claude)],
  ["Codex", untitled(codex)],
  ["Cursor", untitled(cursor)],
  ["VS Code", untitled(vscode)],
  ["Windsurf", untitled(windsurf)],
  ["Gemini CLI", untitled(gemini)],
  ["opencode", untitled(opencode)],
]);

export function PluginSources({ server }: { server: ImportableServer }) {
  return (
    <span className="plugin-sources">
      {[server.app, ...server.alsoIn].map((app) => {
        const mark = marks.get(app);
        return mark && <span className="plugin-source agent-icon" key={app} role="img" aria-label={app} dangerouslySetInnerHTML={{ __html: mark }} />;
      })}
    </span>
  );
}
