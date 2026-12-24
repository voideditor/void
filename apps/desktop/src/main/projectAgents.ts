import { withChange, type ProjectAgent, type ProjectAgentChange } from "../shared/projectAgents";
import { dataFile } from "./data";
import { isThreadId } from "./store";

/** `agent` with `change` made: its name and instructions trimmed (never left with no name). */
function changed<T extends ProjectAgent>(agent: T, { name, instructions, ...settings }: ProjectAgentChange): T {
  const named = name?.replace(/\s+/g, " ").trim();
  return withChange(agent, { ...settings, ...(named && { name: named }), ...(instructions !== undefined && { instructions: instructions.trim() }) });
}

/** The projects' agents of one kind, in a file of their own: their bots (bots.ts), or their PR reviewers (prReviewers.ts). */
export function agentsIn<T extends ProjectAgent>(name: string) {
  const file = dataFile<T[]>(name, () => []);
  const find = async (id: string): Promise<T | undefined> => (await file.read()).find((a) => a.id === id);
  return {
    file,
    find,
    add: async (given: T): Promise<void> => {
      const agent = changed(given, { name: given.name, instructions: given.instructions });
      if (!isThreadId(agent.id) || !agent.name.trim()) throw new Error("It needs an ID and a name.");
      await file.change((all) => [...all.filter((a) => a.id !== agent.id), agent]);
    },
    /** `more`: what only its kind has, changed too. */
    change: (id: string, change: ProjectAgentChange, more: (agent: T) => T = (agent) => agent) => file.change((all) => all.map((a) => (a.id === id ? more(changed(a, change)) : a))),
    remove: (id: string) => file.change((all) => all.filter((a) => a.id !== id)),
    /** Named by the model in place of `was`: unless it's been renamed since (or it's gone). Whether it was. */
    renameIf: async (id: string, was: string, to: string): Promise<boolean> => {
      let named = false;
      await file.change((all) => {
        named = all.some((a) => a.id === id && a.name === was);
        return named ? all.map((a) => (a.id === id ? { ...a, name: to } : a)) : all;
      });
      return named;
    },
  };
}
