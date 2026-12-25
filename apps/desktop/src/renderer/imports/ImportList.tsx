import { queryOptions, useQuery } from "@tanstack/react-query";
import { Check, Folder, ScrollText, ShieldOff, Sparkles, SunMoon, type LucideIcon } from "lucide-react";
import { Checkbox } from "radix-ui";
import { useEffect, useState, type ReactNode } from "react";
import type { ImportApp, ImportPick, ImportProgress, ImportProject, ImportScan, ImportSetting } from "../../shared/imports";
import { api, on } from "../api";
import { queryClient } from "../queries";
import { APPS, AppMarks } from "./appMarks";
import "./Imports.css";

/**
 * Your work in other apps, to bring over (main/imports; docs/design.md, Your work): each a row to check, all checked at first,
 * as the first run's plugins are (ConnectStep). Getting started's Your work and Settings › Import show them.
 */

// Kept while the app's open (read again as Settings › Import is shown): Settings opens with it, never a loader first.
export const importScanQuery = queryOptions({ queryKey: ["import-scan"], queryFn: () => api.importScan(), staleTime: 60_000, gcTime: Infinity });

/** Looked for again (Settings › Import shown, or after an import): what's left to bring over. */
export const scanAgain = () => queryClient.fetchQuery({ ...importScanQuery, queryFn: () => api.importScan(true), staleTime: 0 });

/** How the sessions coming over are doing, as the main process says (imports:progress). */
export function useImportProgress(): ImportProgress | undefined {
  const progress = useQuery({ queryKey: ["import-progress"], queryFn: () => api.importProgress() }).data;
  useEffect(() => on("imports:progress", (now) => queryClient.setQueryData(["import-progress"], now)), []);
  return progress;
}

const projectKey = (project: ImportProject) => `project:${project.path}`;
const settingKey = (key: ImportSetting["key"]) => `setting:${key}`;
const INSTRUCTIONS = "instructions";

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
  const pick: ImportPick = {
    projects: projects.filter((p) => checked(projectKey(p))).map((p) => p.path),
    instructions: !!scan?.instructions && checked(INSTRUCTIONS),
    settings: (scan?.settings ?? []).filter((row) => checked(settingKey(row.setting.key))).map((row) => row.setting.key),
  };
  /** All projects checked, or none (Select all, Deselect all). */
  const allProjects = (onNow: boolean) =>
    setUnchecked((was) => {
      const next = new Set([...was].filter((key) => !key.startsWith("project:")));
      if (!onNow) for (const project of projects) next.add(projectKey(project));
      return next;
    });
  const count = pick.projects.length + (pick.instructions ? 1 : 0) + pick.settings.length;
  return { checked, toggle, pick, allProjects, count };
}
export type Picks = ReturnType<typeof usePicks>;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const projectDetail = ({ sessions, memories }: ImportProject) =>
  [sessions > 0 && plural(sessions, "session", "sessions"), memories > 0 && plural(memories, "memory", "memories")].filter(Boolean).join(" · ");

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

/** The projects: each its sessions and memories. */
export function ProjectRows({ scan, picks, disabled }: { scan: ImportScan; picks: Picks; disabled: boolean }) {
  return scan.projects.map((project) => (
    <Row key={project.path} id={projectKey(project)} label={project.name} detail={projectDetail(project)} icon={<Folder size={14} />} apps={project.apps} picks={picks} disabled={disabled} />
  ));
}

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
