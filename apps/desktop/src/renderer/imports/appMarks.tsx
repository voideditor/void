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
import { IMPORT_APP_NAMES, type ImportApp } from "../../shared/imports";
import vscode from "../assets/logos/vscode.svg?raw";
import { untitled } from "../ui/logo";

/** The apps work comes over from, by name and mark (bundled, as Plugins' are: plugins/PluginSources.tsx). */
export const APPS: Record<ImportApp, { name: string; mark: string }> = {
  claude: { name: IMPORT_APP_NAMES.claude, mark: untitled(claudeCode) },
  codex: { name: IMPORT_APP_NAMES.codex, mark: untitled(codex) },
  cursor: { name: IMPORT_APP_NAMES.cursor, mark: untitled(cursor) },
  copilot: { name: IMPORT_APP_NAMES.copilot, mark: untitled(copilot) },
  opencode: { name: IMPORT_APP_NAMES.opencode, mark: untitled(opencode) },
  gemini: { name: IMPORT_APP_NAMES.gemini, mark: untitled(gemini) },
  windsurf: { name: IMPORT_APP_NAMES.windsurf, mark: untitled(windsurf) },
  cline: { name: IMPORT_APP_NAMES.cline, mark: untitled(cline) },
  roo: { name: IMPORT_APP_NAMES.roo, mark: untitled(roo) },
  kilo: { name: IMPORT_APP_NAMES.kilo, mark: untitled(kilo) },
  kiro: { name: IMPORT_APP_NAMES.kiro, mark: untitled(kiro) },
  amp: { name: IMPORT_APP_NAMES.amp, mark: untitled(amp) },
  goose: { name: IMPORT_APP_NAMES.goose, mark: untitled(goose) },
  qwen: { name: IMPORT_APP_NAMES.qwen, mark: untitled(qwen) },
  vscode: { name: IMPORT_APP_NAMES.vscode, mark: untitled(vscode) },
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
