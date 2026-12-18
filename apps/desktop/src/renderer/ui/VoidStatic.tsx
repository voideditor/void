import { useEffect, useRef } from "react";
import { grain } from "./voidGrain";

/** The grain's tile, device pixels a side, one cell to a pixel as the icon's: it wraps, so its copies meet unseen. */
const TILE = 256;
let tile: Float32Array | null = null;
/** Made once (about 10 milliseconds), then kept. */
const tileOf = () => (tile ??= grain(TILE, { cells: TILE, octaves: 3, seed: 7 }));
// Made while the app's idle after it opens, so it's ready before Auto-merge is first shown (shown sooner, it's made then).
requestIdleCallback(() => tileOf(), { timeout: 10_000 });

/** How strongly a speck shows, at the grain's standard deviation: its words' color at this much over its button's. */
const INK = 0.38;

/** Its size: in CSS pixels as laid out, and in the screen's own pixels, which it's drawn in. */
interface Size {
  w: number;
  h: number;
  W: number;
  H: number;
}

/** Where it's kept clear of the grain, as its button lays out (CSS pixels): its icon and words, its arrow, the line between, its corners. */
interface Marks {
  words: [number, number];
  arrow: [number, number];
  divider: number;
  radius: number;
}

/** Where its icon and words, its arrow and the line between are, and its corners, as its button lays them out now (CSS pixels, from its left). */
function marksOf(canvas: HTMLCanvasElement): Marks {
  const button = canvas.parentElement;
  const left = canvas.getBoundingClientRect().left;
  const main = button?.querySelector(".split-button-main")?.getBoundingClientRect();
  const more = button?.querySelector(".split-button-more")?.getBoundingClientRect();
  return {
    // Its icon and words as its main half has them: in from its padding (7 at its left, 8 at its right).
    words: main ? [main.left - left + 7, main.right - left - 8] : [0, 0],
    arrow: more ? [more.left - left, more.right - left] : [0, 0],
    divider: more ? more.left - left : -10,
    radius: button ? parseFloat(getComputedStyle(button).borderTopLeftRadius) || 0 : 0,
  };
}

/**
 * Where the grain's kept clear, so what's on it reads (no outline on the letters): round its icon and words, a rounded box
 * a little wider and taller than they are, soft at its edge; the same round its arrow; the line between, and a band just in
 * from its edge, so its hairline shows.
 */
function maskFor({ w, h, W }: Size, marks: Marks): HTMLCanvasElement {
  const mask = document.createElement("canvas");
  const scale = W / w;
  mask.width = W;
  mask.height = Math.round(h * scale);
  const m = mask.getContext("2d");
  if (!m) return mask;
  m.setTransform(scale, 0, 0, scale, 0, 0);
  const mid = h / 2;
  const [from, to] = marks.words;
  const [arrowFrom, arrowTo] = marks.arrow;
  m.fillStyle = "rgba(0, 0, 0, 0.92)";
  m.filter = `blur(${2.5 * scale}px)`;
  m.beginPath();
  m.roundRect(from - 3, mid - 7, to - from + 6, 14, 7);
  m.roundRect(arrowFrom + 4, mid - 6, arrowTo - arrowFrom - 8, 12, 6);
  m.fill();
  m.filter = "none";
  const line = m.createLinearGradient(marks.divider - 3, 0, marks.divider + 3, 0);
  line.addColorStop(0, "rgba(0, 0, 0, 0)");
  line.addColorStop(0.5, "rgba(0, 0, 0, 0.85)");
  line.addColorStop(1, "rgba(0, 0, 0, 0)");
  m.fillStyle = line;
  m.fillRect(marks.divider - 3, 0, 6, h);
  m.strokeStyle = "rgba(0, 0, 0, 0.8)";
  m.lineWidth = 3;
  m.beginPath();
  m.roundRect(0, 0, w, h, marks.radius);
  m.stroke();
  return mask;
}

/** A computed color's channels (`rgb(r, g, b)`), 0 to 255. */
function channels(color: string): [number, number, number] {
  const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map(Number);
  return [r, g, b];
}

/**
 * The logo's grain, once, at the screen's own pixels: each pixel its words' color (white on the black, near-black on the
 * white) at as much as the grain says there over its button's own (none where the grain's under its mean), so its specks
 * show as the icon's do; then kept clear where its mask says.
 */
function paint(ctx: CanvasRenderingContext2D, { W, H }: Size, ink: [number, number, number], mask: HTMLCanvasElement) {
  const z = tileOf();
  const image = ctx.createImageData(W, H);
  const [r, g, b] = ink;
  for (let y = 0; y < H; y++) {
    const row = (y % TILE) * TILE;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      image.data[i] = r;
      image.data[i + 1] = g;
      image.data[i + 2] = b;
      // Clamped to 0 to 255 as it's set: none under the mean, all at its brightest.
      image.data[i + 3] = 255 * INK * (z[row + (x % TILE)] ?? 0);
    }
  }
  ctx.putImageData(image, 0, 0);
  ctx.globalCompositeOperation = "destination-out";
  ctx.drawImage(mask, 0, 0);
  ctx.globalCompositeOperation = "source-over";
}

/**
 * Auto-merge's fill (docs/design.md, Split button): the Void logo's grain, still, as fine as the screen's own pixels, its
 * specks in its words' color over its button's own (the black in light mode, the white in dark), as a spray can's on the
 * icon's faces; kept clear round its icon, words and arrow, soft to the edge, so they read. Nothing moves: it's painted once
 * the frame after it shows (so it never holds the click that picked it), and again only as its size or the theme changes.
 */
export function VoidStatic() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let size: Size | null = null;
    const draw = () => {
      if (!size) return;
      canvas.width = size.W;
      canvas.height = size.H;
      paint(ctx, size, channels(getComputedStyle(canvas.parentElement ?? canvas).color), maskFor(size, marksOf(canvas)));
    };
    // Its size as laid out, and in the screen's pixels exactly (so each of its pixels is one of the screen's: never blurred).
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width: w, height: h } = entry.contentRect;
      const device = entry.devicePixelContentBoxSize[0];
      const dpr = window.devicePixelRatio || 1;
      size = { w, h, W: device?.inlineSize ?? Math.round(w * dpr), H: device?.blockSize ?? Math.round(h * dpr) };
      draw();
    });
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    scheme.addEventListener("change", draw);
    const start = requestAnimationFrame(() => observer.observe(canvas, { box: "device-pixel-content-box" }));
    return () => {
      cancelAnimationFrame(start);
      observer.disconnect();
      scheme.removeEventListener("change", draw);
    };
  }, []);
  return <canvas ref={ref} className="void-static" aria-hidden />;
}
