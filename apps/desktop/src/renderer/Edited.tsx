import { useNow } from "./clock";
import { ago } from "./time";

/** When a chat request was last changed, as it is now ("Edited 6m ago"): its recipient's and its sender's alike. */
export function Edited({ at }: { at: number }) {
  // The server's time: a little ahead of this computer's, it's now.
  return `Edited ${ago(Math.min(at, useNow()), true)}`;
}
