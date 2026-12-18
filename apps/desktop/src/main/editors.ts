import { shell } from "electron";
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { exec } from "./children";
import type { Handlers } from "./ipc";

/** The editors a file can open in, by their apps' names on macOS. */
const EDITORS = [
  { id: "vscode", name: "VS Code", app: "Visual Studio Code" },
  { id: "vscodium", name: "VSCodium", app: "VSCodium" },
  { id: "cursor", name: "Cursor", app: "Cursor" },
  { id: "windsurf", name: "Windsurf", app: "Windsurf" },
  { id: "zed", name: "Zed", app: "Zed" },
  { id: "xcode", name: "Xcode", app: "Xcode" },
];

const mac = process.platform === "darwin";

/** Where an editor's app is, in /Applications or ~/Applications; null when it isn't there (or this isn't a Mac). */
const appPath = (name: string): string | null =>
  (mac && [path.join("/Applications", `${name}.app`), path.join(os.homedir(), "Applications", `${name}.app`)].find((at) => existsSync(at))) || null;

async function openPath(file: string): Promise<void> {
  const error = await shell.openPath(file);
  if (error) throw new Error(error);
}

/** Opens the file in an editor; in Finder ("finder": a folder opened there, a file shown in its folder); or in the system's app for it ("system"). */
async function openIn(editor: string, file: string): Promise<void> {
  if (editor === "finder") {
    const folder = (await stat(file).catch(() => null))?.isDirectory() ?? false;
    if (mac) await exec("open", folder ? [file] : ["-R", file]);
    else if (folder) await openPath(file);
    else shell.showItemInFolder(file);
  } else if (editor === "system") {
    if (mac) await exec("open", [file]);
    else await openPath(file);
  } else {
    const chosen = EDITORS.find((e) => e.id === editor);
    if (!chosen) throw new Error("Unknown editor.");
    const at = appPath(chosen.app);
    if (!at) throw new Error(`${chosen.name} isn’t installed.`);
    await exec("open", ["-a", at, file]);
  }
}

export const editorHandlers = {
  editors: () => EDITORS.filter((e) => appPath(e.app)).map(({ id, name }) => ({ id, name })),
  openInEditor: openIn,
} satisfies Partial<Handlers>;
