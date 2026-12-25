import { BrowserWindow, nativeTheme } from "electron";
import path from "node:path";
import type { Theme } from "../shared/types";
import type { Handlers } from "./ipc";
import { readJson, writeJson } from "./store";

/** The page's background (--bg). */
export const windowBackground = () => (nativeTheme.shouldUseDarkColors ? "#141416" : "#ffffff");

const THEMES: readonly Theme[] = ["system", "light", "dark"];
export const isTheme = (value: unknown): value is Theme => THEMES.some((theme) => theme === value);

/** The theme chosen (none saved yet, dark), whatever's shown: getting started shows dark whatever it is (holdDark). */
let chosen: Theme = "dark";
let held = false;
let file = "";
export const chosenTheme = (): Theme => chosen;

/** Getting started showing (account.ts registerSetup): in the dark theme; a theme chosen meanwhile (brought over) is shown after. */
export function holdDark(hold: boolean): void {
  held = hold;
  nativeTheme.themeSource = hold ? "dark" : chosen;
}

/** A theme chosen: saved, and shown unless getting started holds the dark one. */
export async function chooseTheme(theme: Theme): Promise<Theme> {
  if (!isTheme(theme)) throw new Error("That isn’t a theme.");
  chosen = theme;
  if (!held) nativeTheme.themeSource = theme;
  await writeJson(file, { theme });
  return theme;
}

/** The saved theme applied (none saved yet, dark): call it before any window opens. */
export async function appearance(dir: string) {
  file = path.join(dir, "appearance.json");
  const saved = (await readJson<{ theme?: unknown }>(file).catch(() => null))?.theme;
  chosen = isTheme(saved) ? saved : "dark";
  nativeTheme.themeSource = chosen;
  nativeTheme.on("updated", () => {
    for (const win of BrowserWindow.getAllWindows()) win.setBackgroundColor(windowBackground());
  });
  return {
    getTheme: () => chosen,
    setTheme: chooseTheme,
  } satisfies Partial<Handlers>;
}
