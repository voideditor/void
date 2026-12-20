import { app } from "electron";
import path from "node:path";
import { jsonFile, Store } from "./store";

/** The app's projects, chats and layout, as saved, and its other files beside them: there once `openStore` has run. */
export let store: Store;

/**
 * Keep the desktop profile separate from the original editor's Void folder. Tests supply VOID_DATA_DIR.
 * Run before the app is ready. Plain Node can import this module without opening a profile.
 */
export function openStore(): void {
  const dir = process.env.VOID_DATA_DIR || path.join(app.getPath("appData"), "Void Desktop");
  app.setPath("userData", path.join(dir, "chromium"));
  store = new Store(dir);
}

/** One of the app's JSON files, by its name in the data folder (see jsonFile). */
export const dataFile = <T>(name: string, empty: () => T) => jsonFile(() => path.join(store.dir, name), empty);
