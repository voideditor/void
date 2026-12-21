import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";
import type { Bridge } from "../shared/types";

// This channel accepts only a path obtained here from a native File.
const linkChannel = "attachment:link";

const bridge: Bridge = {
  platform: process.platform,
  dictation: process.argv.includes("--void-dictation"),
  home: (process.platform === "win32" ? process.env.USERPROFILE : process.env.HOME) ?? "",
  pathOf: (file) => webUtils.getPathForFile(file),
  linkFile: async (file) => {
    const path = webUtils.getPathForFile(file);
    if (!path) throw new Error("This file has no path on disk.");
    const url: unknown = await ipcRenderer.invoke(linkChannel, path);
    if (typeof url !== "string") throw new Error("Couldn’t link that file.");
    return url;
  },
  invoke: (method: unknown, args, page) => {
    if (typeof method !== "string" || method === linkChannel) return Promise.reject(new Error("Invalid method."));
    return ipcRenderer.invoke(method, args, page);
  },
  on: (event, listener) => {
    const handler = (_event: IpcRendererEvent, ...args: Parameters<typeof listener>) => listener(...args);
    ipcRenderer.on(event, handler);
    return () => ipcRenderer.removeListener(event, handler);
  },
};

contextBridge.exposeInMainWorld("bridge", bridge);
