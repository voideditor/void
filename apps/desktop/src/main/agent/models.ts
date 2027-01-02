import { baseProvider, onFirstAccount } from "../../shared/providers";
import type { ModelOption } from "../../shared/types";
import type { ModelChoice } from "./context";

/**
 * The models a chat can be put on (start_session's and start_background_agent's model), by ID and name: every one that can reply
 * now, each once. Of a provider with several accounts, those of the account the chat's on (`own`, its connection's ID), which
 * its agents stay on; else its first's.
 */
export function modelChoices(models: ModelOption[], own: string): ModelChoice[] {
  const there = models.filter((m) => !m.off);
  const once = new Map<string, ModelOption>();
  for (const m of there.filter((m) => baseProvider(m.provider) !== baseProvider(own) || m.provider === own)) if (!once.has(onFirstAccount(m.id))) once.set(onFirstAccount(m.id), m);
  return [...once.values()].map((m) => ({ id: m.id, label: m.label }));
}
