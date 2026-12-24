/** The page held long enough to feel, as it tells the main process (main/freezes.ts): for how long, what ran then, and what the user had just done. */
export interface PageFreeze {
  ms: number;
  /** The app's own code that ran, the longest first: its chunk and where in it, what called it, and for how long. */
  by: string[];
  /** Their last press, key or scroll, and what it was on (its element's tag and classes: never its words, or which key). */
  after?: string;
}
