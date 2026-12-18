// Types for what the Welcome screen uses of voidCore.js.

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** How drawThrough draws the cube: its front corner at (cx, cy), its edge in px, and how it's finished. */
export interface ThroughOptions {
  cx: number;
  cy: number;
  edge: number;
  shadow?: boolean;
  outline?: boolean;
  grainCells?: number;
  hairlineWidth?: number;
  hairlineColor?: string;
  outlineColor?: string;
  stars?: number;
  transmit?: number;
}

/** The cube with the V through its volume, the stars and the asteroid inside, as light through dark glass. */
export function drawThrough(ctx: Context, opts: ThroughOptions): void;

/** A small, fast, seeded random number generator. */
export function rng(seed?: number): () => number;
