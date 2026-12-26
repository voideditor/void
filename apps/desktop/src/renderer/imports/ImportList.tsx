import { queryOptions, useQuery } from "@tanstack/react-query";
import { Brain, Check, Folder, ScrollText, ShieldOff, Sparkles, SunMoon, type LucideIcon } from "lucide-react";
import { Checkbox } from "radix-ui";
import { useEffect, useState, type ReactNode } from "react";
import type { ImportApp, ImportMemories, ImportPick, ImportProgress, ImportProject, ImportScan, ImportSetting } from "../../shared/imports";
import { api, on } from "../api";
import { queryClient } from "../queries";
import { APPS, AppMarks } from "./appMarks";
import "./Imports.css";

/**
 * Your work in other apps, to bring over (main/imports; docs/design.md, Your work): each a row to check, all checked at first,
 * as the first run's plugins are (ConnectStep). Getting started's Your work and Settings › Import show them.
 */

export const importScanQuery = queryOptions({ queryKey: ["import-scan"], queryFn: () => api.importScan(), staleTime: 60_000 });

/** Looked for again, now (Settings › Import's dialog opened): what's left to bring over. */
export const scanAgain = () => queryClient.fetchQuery({ ...importScanQuery, queryFn: () => api.importScan(true), staleTime: 0 });

/** How the sessions coming over are doing, as the main process says (imports:progress). */
export function useImportProgress(): ImportProgress | undefined {
  const progress = useQuery({ queryKey: ["import-progress"], queryFn: () => api.importProgress() }).data;
  useEffect(() => on("imports:progress", (now) => queryClient.setQueryData(["import-progress"], now)), []);
  return progress;
}

const projectKey = (project: ImportProject) => `project:${project.path}`;
const memoriesKey = (memories: ImportMemories) => `memories:${memories.path}`;
const settingKey = (key: ImportSetting["key"]) => `setting:${key}`;
const INSTRUCTIONS = "instructions";
const EVERY_PROJECT = "every-project-memories";

/** A part whose rows Select all and Deselect all check or clear at once. */
export type Part = "project" | "memories";

/** Which rows are checked: all, but those unchecked. */
export function usePicks(scan: ImportScan | undefined) {
  const [unchecked, setUnchecked] = useState(() => new Set<string>());
  const checked = (key: string) => !unchecked.has(key);
  const toggle = (key: string, onNow: boolean) =>
    setUnchecked((was) => {
      const next = new Set(was);
      if (onNow) next.delete(key);
      else next.add(key);
      return next;
    });
  const projects = scan?.projects ?? [];
  const memories = scan?.memories ?? [];
  const pick: ImportPick = {
    projects: projects.filter((p) => checked(projectKey(p))).map((p) => p.path),
    memories: memories.filter((m) => checked(memoriesKey(m))).map((m) => m.path),
    everyProject: !!scan?.everyProject && checked(EVERY_PROJECT),
    instructions: !!scan?.instructions && checked(INSTRUCTIONS),
    settings: (scan?.settings ?? []).filter((row) => checked(settingKey(row.setting.key))).map((row) => row.setting.key),
  };
  const keysOf = (part: Part) => (part === "project" ? projects.map(projectKey) : [...memories.map(memoriesKey), ...(scan?.everyProject ? [EVERY_PROJECT] : [])]);
  /** A part's rows all checked, or none (Select all, Deselect all). */
  const all = (part: Part, onNow: boolean) =>
    setUnchecked((was) => {
      const keys = keysOf(part);
      const next = new Set([...was].filter((key) => !keys.includes(key)));
      if (!onNow) for (const key of keys) next.add(key);
      return next;
    });
  /** How many of a part's rows are checked. */
  const picked = (part: Part) => keysOf(part).filter(checked).length;
  const count = pick.projects.length + pick.memories.length + (pick.everyProject ? 1 : 0) + (pick.instructions ? 1 : 0) + pick.settings.length;
  return { checked, toggle, pick, all, picked, count };
}
export type Picks = ReturnType<typeof usePicks>;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const SETTING_ICONS: Record<ImportSetting["key"], LucideIcon> = { theme: SunMoon, model: Sparkles, "full-access": ShieldOff };

/** A row: its checkbox, its mark, its name, what it brings, and the apps it's from at its right; clicking anywhere toggles it. */
function Row({ id, label, detail, icon, apps, picks, disabled }: { id: string; label: string; detail: string; icon: ReactNode; apps: ImportApp[]; picks: Picks; disabled: boolean }) {
  return (
    <label className="option import-row" data-import={id}>
      <Checkbox.Root className="checkbox" checked={picks.checked(id)} disabled={disabled} onCheckedChange={(onNow) => picks.toggle(id, onNow === true)} aria-label={label} aria-description={[detail, ...apps.map((app) => APPS[app].name)].filter(Boolean).join(", ")}>
        <Checkbox.Indicator><Check size={11} strokeWidth={3} /></Checkbox.Indicator>
      </Checkbox.Root>
      <span className="logo">{icon}</span>
      <span className="label">{label}</span>
      {detail && <span className="import-detail">{detail}</span>}
      <AppMarks apps={apps} />
    </label>
  );
}

/** The projects: each its sessions. */
export function ProjectRows({ scan, picks, disabled }: { scan: ImportScan; picks: Picks; disabled: boolean }) {
  return scan.projects.map((project) => (
    <Row key={project.path} id={projectKey(project)} label={project.name} detail={plural(project.sessions, "session", "sessions")} icon={<Folder size={14} />} apps={project.apps} picks={picks} disabled={disabled} />
  ));
}

/** The memories: those for every project (to go in Settings › Instructions), then each project's. */
export function MemoryRows({ scan, picks, disabled }: { scan: ImportScan; picks: Picks; disabled: boolean }) {
  const count = (n: number) => plural(n, "memory", "memories");
  return (
    <>
      {scan.everyProject && <Row id={EVERY_PROJECT} label="For every project" detail={count(scan.everyProject.count)} icon={<Brain size={14} />} apps={scan.everyProject.apps} picks={picks} disabled={disabled} />}
      {scan.memories.map((memories) => (
        <Row key={memories.path} id={memoriesKey(memories)} label={memories.name} detail={count(memories.count)} icon={<Brain size={14} />} apps={memories.apps} picks={picks} disabled={disabled} />
      ))}
    </>
  );
}

/** Rows a part has: past five, Select all and Deselect all, and how many are checked beside Continue. */
export const memoryRowCount = (scan: ImportScan) => scan.memories.length + (scan.everyProject ? 1 : 0);

/** The instructions for every project, then the settings. */
export function SettingRows({ scan, picks, disabled }: { scan: ImportScan; picks: Picks; disabled: boolean }) {
  return (
    <>
      {scan.instructions && <Row id={INSTRUCTIONS} label="Instructions for every project" detail="" icon={<ScrollText size={14} />} apps={scan.instructions.apps} picks={picks} disabled={disabled} />}
      {scan.settings.map((row) => {
        const Icon = SETTING_ICONS[row.setting.key];
        return <Row key={row.setting.key} id={settingKey(row.setting.key)} label={row.label} detail={row.value} icon={<Icon size={14} />} apps={row.apps} picks={picks} disabled={disabled} />;
      })}
    </>
  );
}

/** Brought over: Void's own settings read again, as they've changed (the theme, the default model, Full access). */
export function afterImport(): void {
  for (const key of [["ai-settings"], ["Theme"], ["instructions"], ["import-progress"]]) void queryClient.invalidateQueries({ queryKey: key });
}
