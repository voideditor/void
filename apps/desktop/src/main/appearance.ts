import { BrowserWindow, nativeTheme } from "electron";
import path from "node:path";
import type { Handlers } from "./ipc";
import { readJson, writeJson } from "./store";

/** The page's background (--bg). */
export const windowBackground = () => (nativeTheme.shouldUseDarkColors ? "#141416" : "#ffffff");

/** The saved theme applied (none saved yet, dark): call it before any window opens. */
export async function appearance(dir: string) {
  const file = path.join(dir, "appearance.json");
  const saved = (await readJson<{ theme?: unknown }>(file).catch(() => null))?.theme;
  nativeTheme.themeSource = saved === "system" || saved === "light" || saved === "dark" ? saved : "dark";
  nativeTheme.on("updated", () => {
    for (const win of BrowserWindow.getAllWindows()) win.setBackgroundColor(windowBackground());
  });
  return {
    getTheme: () => nativeTheme.themeSource,
    setTheme: async (theme) => {
      nativeTheme.themeSource = theme;
      await writeJson(file, { theme });
      return theme;
    },
  } satisfies Partial<Handlers>;
}
