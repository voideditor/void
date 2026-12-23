import { useLayoutEffect, useRef } from "react";
import largeText from "../assets/void-braille.json?raw";
import smallText from "../assets/void-braille-small.json?raw";

/** The brand's Braille cube (brand/void-logo/ascii, its make-spinner.mjs): each frame's cells, their characters and grays (0-9). */
interface Loop {
  cols: number;
  fps: number;
  frames: string[];
  tones: string[];
}
const isLoop = (value: unknown): value is Loop => typeof value === "object" && value !== null && "cols" in value && "fps" in value && "frames" in value && "tones" in value;

/** A cell's dots as Braille numbers them, row by row, left then right: two wide, four tall. */
const BITS = [0x01, 0x08, 0x02, 0x10, 0x04, 0x20, 0x40, 0x80];

/** Each frame's dots, `pitch` CSS pixels apart, from the first column and row of dots any frame reaches. */
function cube(text: string, pitch: number) {
  const loop: unknown = JSON.parse(text);
  if (!isLoop(loop)) throw new Error("Not a Braille loop");
  const frames = loop.frames.map((cells, f) =>
    cells.split("").flatMap((cell, k) => {
      const bits = cell.charCodeAt(0) - 0x2800;
      const alpha = 0.25 + (0.75 * ((loop.tones[f] ?? "").charCodeAt(k) - 48)) / 9;
      return BITS.flatMap((bit, n) => (bits & bit ? [{ x: (k % loop.cols) * 2 + (n % 2), y: Math.floor(k / loop.cols) * 4 + Math.floor(n / 2), alpha }] : []));
    }),
  );
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of frames.flat()) [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
  return { frames, fps: loop.fps, pitch, left, top, width: (right - left + 1) * pitch, height: (bottom - top + 1) * pitch };
}

// Large, on the opening screen: 63 by 75. Small, where an agent's at work: 13.5 by 16.5.
const LARGE = cube(largeText, 3);
const SMALL = cube(smallText, 1.5);

/**
 * A loader: the cube tumbling in round dots, in the color of what's around it; still, as the icon, for reduced motion. The
 * large one starts its turn as it's drawn. Small ones all turn together, by the page's clock, so one drawn in another's
 * place (the reply's activity line, its words changing) carries on the same turn, never starting over.
 */
export function VoidBraille({ small = false }: { small?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { frames, fps, pitch, left, top, width, height } = small ? SMALL : LARGE;
  useLayoutEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const radius = pitch * 0.36;
    const draw = (at: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = getComputedStyle(canvas).color;
      for (const { x, y, alpha } of frames[at] ?? []) {
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc((x - left + 0.5) * pitch, (y - top + 0.5) * pitch, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      draw(0);
      return;
    }
    const frame = 1000 / fps;
    const origin = small ? 0 : performance.now();
    let timer = 0;
    // Each frame on its beat, from the clock: a late tick never slows the turn or puts it out of step.
    const tick = () => {
      const since = performance.now() - origin;
      draw(Math.floor(since / frame) % frames.length);
      timer = window.setTimeout(tick, frame - (since % frame));
    };
    tick();
    return () => clearTimeout(timer);
  }, [small, frames, fps, pitch, left, top, width, height]);
  return <canvas ref={ref} className="void-braille" style={{ width, height }} aria-hidden />;
}
