import { app } from "electron";
import { existsSync, mkdirSync, renameSync } from "node:fs";
import path from "node:path";
import { jsonFile, Store } from "./store";

/** The app's projects, chats and layout, as saved, and its other files beside them: there once `openStore` has run. */
export let store: Store;

/**
 * The app's data, with Chromium's own storage in it; the checks give their own (VOID_DATA_DIR). Named for the app before it was
 * Void (~/Library/Application Support/dispatch on macOS), so an update finds it; never Void, the Void editor's folder. Before the
 * app's ready, and not as this is imported: plain Node (a check) can import what imports this.
 */
export function openStore(): void {
  const dir = process.env.VOID_DATA_DIR || path.join(app.getPath("appData"), "dispatch");
  if (!process.env.VOID_DATA_DIR) {
    // From when the app was Efficient Worktrees: moved here once, never over what's here.
    const was = path.join(app.getPath("appData"), "efficient-worktrees");
    if (!existsSync(dir) && existsSync(was)) renameSync(was, dir);
    const chromium = path.join(app.getPath("appData"), "Efficient Worktrees");
    if (!existsSync(path.join(dir, "chromium")) && existsSync(chromium)) {
      mkdirSync(dir, { recursive: true });
      renameSync(chromium, path.join(dir, "chromium"));
    }
  }
  app.setPath("userData", path.join(dir, "chromium"));
  store = new Store(dir);
}

/** One of the app's JSON files, by its name in the data folder (see jsonFile). */
export const dataFile = <T>(name: string, empty: () => T) => jsonFile(() => path.join(store.dir, name), empty);
