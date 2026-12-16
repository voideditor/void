import type { Effort, ModelOption } from "../../shared/types";
import { AGENTS } from "../cli-agents";
import type { AgentModelOf, ProviderModel } from "../providers";
import type { SubagentModel, ToolContext } from "./context";

/**
 * What a chat's background agents can be given (start_background_agent's model and effort): the models of the chat's own
 * kind (an API key's, or the same coding agent's: `via`, the chat's), and one by its ID and effort, ready for its loop (an
 * API key's model made by `call`; a coding agent's, its own name for it, from `agentFor`). And every model, for an agent a
 * Swarm Manager starts (start_agent's), a chat of its own.
 */
export function backgroundModels(o: {
  option: ModelOption;
  via: AgentModelOf | null;
  models: ModelOption[];
  efforts: Partial<Record<string, Effort>>;
  call: (picked: ModelOption, effort: Effort | null) => Promise<ProviderModel>;
  agentFor: (picked: ModelOption) => Promise<AgentModelOf | null>;
}): Pick<ToolContext, "models" | "chatModels" | "modelOf"> {
  const { option, via, efforts } = o;
  // The coding agents' IDs (their models' providers), read as it's called: cli-agents imports this module's, in turn.
  const agents = new Set(AGENTS.map((a) => a.id));
  const kin = o.models.filter((m) => (via ? m.provider === via.agent.id : !agents.has(m.provider)));
  const modelOf = async (id: string | null, effort: Effort | null): Promise<SubagentModel> => {
    const picked = id === null ? option : kin.find((m) => m.id === id);
    if (!picked) throw new Error(`There's no model ${id} for a background agent here: one of ${kin.map((m) => m.id).join(", ")}.`);
    if (effort !== null && !picked.efforts.includes(effort)) throw new Error(`${picked.label} doesn't take effort ${effort}: ${picked.efforts.length > 0 ? `one of ${picked.efforts.join(", ")}` : "its effort can't be set"}.`);
    const thinks = effort ?? efforts[picked.id] ?? null;
    if (!via) return { kind: "api", model: await o.call(picked, thinks) };
    const theirs = await o.agentFor(picked);
    return { kind: "agent", model: theirs?.model ?? via.model, effort: thinks ?? picked.defaultEffort ?? null };
  };
  const choice = (m: ModelOption) => ({ id: m.id, label: m.label, efforts: m.efforts });
  return { models: kin.map(choice), chatModels: o.models.map(choice), modelOf };
}
