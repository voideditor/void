import type { SetupState } from "../shared/types";

let listener: ((setup: SetupState) => void) | null = null;

/** main.tsx's Boot: getting started shown again, in place of the app. */
export function onGettingStarted(show: (setup: SetupState) => void): () => void {
  listener = show;
  return () => {
    if (listener === show) listener = null;
  };
}

/** Signed out of Void, in Settings. */
export const showGettingStarted = (setup: SetupState) => listener?.(setup);
