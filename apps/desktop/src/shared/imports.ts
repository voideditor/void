import type { AgentKind, Effort, Theme } from "./types";

/**
 * Bringing your work over from your other apps (docs/design.md, Your work): what's found on this computer, each app's; what's
 * picked to come over; and how the sessions' import is going, as it goes on behind the app.
 */

/** The apps work comes over from: those whose chats are read (AgentKind), and those with only instructions or settings. */
export type ImportApp = AgentKind | "windsurf" | "cline" | "roo" | "kilo" | "kiro" | "amp" | "goose" | "qwen" | "vscode";

/** How far back a project's sessions come over, and how many: its newest, of the last few months (the rest stay in their apps). */
export const IMPORT_DAYS = 90;
export const IMPORT_PER_PROJECT = 30;
export const IMPORT_AT_MOST = 300;

/** A folder worked in with another app, its sessions and memories to come over with it: a project here, made unless there's one. */
export interface ImportProject {
  /** The project's folder: a repository's own checkout, or a plain folder. What picks it. */
  path: string;
  /** Its folder's name; where it is too, when another has the same name. */
  name: string;
  /** Already a project here: what comes over goes in it. */
  projectId: string | null;
  /** Sessions to come over (its newest: IMPORT_DAYS, IMPORT_PER_PROJECT), none of them brought over before. */
  sessions: number;
  /** Notes an app kept on the project for itself (Claude Code's memory), to be its memories here. */
  memories: number;
  /** The apps they're from, the one used last first. */
  apps: ImportApp[];
  /** When it was last worked in. */
  usedAt: number;
}

/** A setting of another app's, as Void has it. */
export type ImportSetting = { key: "theme"; theme: Theme } | { key: "model"; model: string; effort?: Effort } | { key: "full-access" };

/** A setting found that differs from Void's now: what it is (Theme), what it'd be (Light), and whose it is. */
export interface ImportSettingRow {
  setting: ImportSetting;
  label: string;
  value: string;
  apps: ImportApp[];
}

/** What's on this computer to bring over. Nothing in it: nothing to ask. */
export interface ImportScan {
  projects: ImportProject[];
  /** Instructions you gave every project in other apps (~/.claude/CLAUDE.md, ~/.codex/AGENTS.md…) not in Void's yet; null, none. */
  instructions: { apps: ImportApp[] } | null;
  settings: ImportSettingRow[];
}

/** What's to come over: the projects by their folders, the instructions, and the settings by their keys. */
export interface ImportPick {
  projects: string[];
  instructions: boolean;
  settings: ImportSetting["key"][];
}

/** The sessions coming over, behind the app: how many there are, how many are in, and whether it's still at it. */
export interface ImportProgress {
  total: number;
  done: number;
  running: boolean;
}

export const isEmptyScan = (scan: ImportScan): boolean => scan.projects.length === 0 && !scan.instructions && scan.settings.length === 0;
