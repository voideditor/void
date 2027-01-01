import { showError } from "./ui/ErrorPopups";

/** A preview that couldn't be opened, said; not where its tab was closed as its server started (main/browser.ts tabOf): nothing went wrong. */
export function previewFailed(err: unknown): void {
  if (!(err instanceof Error && /Browser tab \S+ is closed\.$/.test(err.message))) showError("Couldn’t open the preview", err);
}
