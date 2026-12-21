import type { AppCommand } from "./types";

/** ⌘F, ⌘G and ⇧⌘G: find in the place the user's in, then on to the next match or back (docs/design.md, Find). */
export type FindCommand = Extract<AppCommand, "find" | "find-next" | "find-previous">;

/**
 * Which match a find has picked (from 0; -1 with none picked: more than the terminal lights), of how many; `more`: there are
 * more than that, the most it finds.
 */
export interface Found {
  index: number;
  count: number;
  more: boolean;
}
