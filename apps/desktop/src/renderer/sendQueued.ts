import { sendingAtOnce } from "../shared/newChat";
import type { AppState } from "../shared/types";
import { api } from "./api";
import { heldMessages } from "./making";
import { keptPutAway, updateState } from "./queries";

/**
 * The user's waiting messages `ids` in the chat `id` sent now (their Send now, or a Stop: chatEditing.ts stopOrReset), what the
 * agent's doing cut for them (main/queues.ts), what a quit left it asking put away too: shown so from the frame it's asked, not
 * once the main process has them.
 */
export const sendQueued = (id: string, ids: readonly string[]) => {
  const sent = new Set(ids);
  const shown = (s: AppState): AppState => {
    const held = heldMessages(s, id);
    if (!held?.steers?.some((x) => sent.has(x.id) && !x.atOnce)) return s;
    return keptPutAway({ ...s, messages: { ...s.messages, [id]: { ...held, steers: sendingAtOnce(held.steers, sent) } } }, id);
  };
  return updateState(() => api.sendQueued(id, [...ids]).then(() => api.getState()), shown);
};
