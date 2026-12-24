import type { SetupState } from "../shared/types";
import { api, on } from "./api";

let listener: ((setup: SetupState) => void) | null = null;
/** Asked for before Boot was there to show it (signed out just as the window opens). */
let early: SetupState | null = null;

/** main.tsx's Boot: getting started shown again, in place of the app. */
export function onGettingStarted(show: (setup: SetupState) => void): () => void {
  listener = show;
  if (early) show(early);
  early = null;
  return () => {
    if (listener === show) listener = null;
  };
}

/** Signed out of Void, in Settings or by the server. */
export function showGettingStarted(setup: SetupState): void {
  if (listener) listener(setup);
  else early = setup;
}
// The server can end a sign-in at any time (main/account.ts signedOut).
on("account:signed-out", () => void api.setup().then(showGettingStarted));
