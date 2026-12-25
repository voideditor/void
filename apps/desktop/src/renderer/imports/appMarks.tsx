import amp from "@lobehub/icons-static-svg/icons/amp.svg?raw";
import claudeCode from "@lobehub/icons-static-svg/icons/claudecode-color.svg?raw";
import cline from "@lobehub/icons-static-svg/icons/cline.svg?raw";
import codex from "@lobehub/icons-static-svg/icons/codex.svg?raw";
import copilot from "@lobehub/icons-static-svg/icons/githubcopilot.svg?raw";
import cursor from "@lobehub/icons-static-svg/icons/cursor.svg?raw";
import gemini from "@lobehub/icons-static-svg/icons/geminicli.svg?raw";
import goose from "@lobehub/icons-static-svg/icons/goose.svg?raw";
import kilo from "@lobehub/icons-static-svg/icons/kilocode.svg?raw";
import kiro from "@lobehub/icons-static-svg/icons/kiro.svg?raw";
import opencode from "@lobehub/icons-static-svg/icons/opencode.svg?raw";
import qwen from "@lobehub/icons-static-svg/icons/qwen.svg?raw";
import roo from "@lobehub/icons-static-svg/icons/roocode.svg?raw";
import windsurf from "@lobehub/icons-static-svg/icons/windsurf.svg?raw";
import type { ImportApp } from "../../shared/imports";
import vscode from "../assets/logos/vscode.svg?raw";
import { untitled } from "../ui/logo";

/** The apps work comes over from, by name and mark (bundled, as Plugins' are: plugins/PluginSources.tsx). */
export const APPS: Record<ImportApp, { name: string; mark: string }> = {
  claude: { name: "Claude Code", mark: untitled(claudeCode) },
  codex: { name: "Codex", mark: untitled(codex) },
  cursor: { name: "Cursor", mark: untitled(cursor) },
  copilot: { name: "Copilot", mark: untitled(copilot) },
  opencode: { name: "OpenCode", mark: untitled(opencode) },
  gemini: { name: "Gemini CLI", mark: untitled(gemini) },
  windsurf: { name: "Windsurf", mark: untitled(windsurf) },
  cline: { name: "Cline", mark: untitled(cline) },
  roo: { name: "Roo Code", mark: untitled(roo) },
  kilo: { name: "Kilo Code", mark: untitled(kilo) },
  kiro: { name: "Kiro", mark: untitled(kiro) },
  amp: { name: "Amp", mark: untitled(amp) },
  goose: { name: "Goose", mark: untitled(goose) },
  qwen: { name: "Qwen Code", mark: untitled(qwen) },
  vscode: { name: "VS Code", mark: untitled(vscode) },
};

/** The apps something's from: their marks at a row's right, 8 apart, each named for a screen reader (as a plugin's sources are). */
export function AppMarks({ apps }: { apps: ImportApp[] }) {
  return (
    <span className="plugin-sources">
      {apps.map((app) => (
        <span className="plugin-source agent-icon" key={app} role="img" aria-label={APPS[app].name} dangerouslySetInnerHTML={{ __html: APPS[app].mark }} />
      ))}
    </span>
  );
}
