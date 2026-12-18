import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";
import type { Bridge } from "../shared/types";

// Every call goes to the main process's handler of its name (main/ipc.ts); renderer/api.ts types them.
const bridge: Bridge = {
  platform: process.platform,
  dictation: process.argv.includes("--void-dictation"),
  home: (process.platform === "win32" ? process.env.USERPROFILE : process.env.HOME) ?? "",
  pathOf: (file) => webUtils.getPathForFile(file),
  invoke: (method, args, page) => ipcRenderer.invoke(method, args, page),
  on: (event, listener) => {
    const handler = (_event: IpcRendererEvent, ...args: Parameters<typeof listener>) => listener(...args);
    ipcRenderer.on(event, handler);
    return () => ipcRenderer.removeListener(event, handler);
  },
};

contextBridge.exposeInMainWorld("bridge", bridge);
