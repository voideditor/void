import type { ModelOption } from "../../shared/types";
import type { ModelChoice } from "./context";

/** The models a chat can be put on (start_agent's and start_background_agent's model): every one the user has, by its ID and name. */
export const modelChoices = (models: ModelOption[]): ModelChoice[] => models.map((m) => ({ id: m.id, label: m.label }));
