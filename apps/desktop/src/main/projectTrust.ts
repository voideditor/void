import { dataFile } from "./data";
import type { Handlers } from "./ipc";

/**
 * Settings › Toggles' Trust projects in Cursor (docs/coding-agents.md, Folders an agent has to trust): whether an agent that won't start in
 * a folder it hasn't been told to trust is told to trust a project's. On at first, as in Orca (Andrew's call, Dec 26): every session
 * works in a new folder, so an agent that had to be told about each one would never start.
 */
const settings = dataFile<{ on?: boolean }>("project-trust.json", () => ({}));
export const projectTrustHandlers = {
  getProjectTrust: async () => (await settings.read()).on !== false,
  setProjectTrust: async (on) => (await settings.change(() => ({ on }))).on !== false,
} satisfies Partial<Handlers>;
