// The Welcome screen's art, the brand's "Halftone, dark, through" (brand/void-logo/hero/halftone.js): the Void cube resampled
// into square dots sized by its brightness, in a sparse sky of dots, its inks the theme's text colors.
import { drawThrough, rng } from "./voidCore";

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** A token's color, #rrggbb, as its channels. */
function token(name: string): [number, number, number] {
  const n = parseInt(getComputedStyle(document.documentElement).getPropertyValue(name).trim().slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const k = 4; // samples per cell side

/**
 * The cube, drawn in cell space at k samples per cell on a transparent ground (alpha is coverage), for a window w×h (css px) at
 * dpr, its cells `pitch` device px across. Where it sits: its front corner and its edge. The whole right face shows (it carries
 * the V and the asteroid); the cube bleeds off the top and bottom.
 */
function sampleCube(cols: number, rows: number, { w, h, dpr, pitch }: { w: number; h: number; dpr: number; pitch: number }) {
  const narrow = w < 860;
  const edge = narrow ? Math.min(h * 0.46, w * 0.6) : Math.min(h * 0.575, w * 0.37);
  const cx = narrow ? w - edge * 0.5 : w * 0.975 - edge * 0.866;
  const cy = h * (narrow ? 0.64 : 0.54);
  const sample = new OffscreenCanvas(cols * k, rows * k);
  const sctx = sample.getContext("2d", { willReadFrequently: true });
  if (!sctx) return null;
  const s = (k * dpr) / pitch;
  drawThrough(sctx, {
    cx: cx * s,
    cy: cy * s,
    edge: edge * s,
    shadow: false,
    outline: true,
    grainCells: Math.min(330, edge * s * 1.05),
    hairlineWidth: 0.0062,
    hairlineColor: "rgba(255,255,255,1)",
    outlineColor: "rgba(255,255,255,0.9)",
    stars: 1100,
    transmit: 1,
  });
  return sctx.getImageData(0, 0, cols * k, rows * k).data;
}

/** For a window w×h (css px) at dpr, fading out toward words ending at `copyRight`. */
export function drawHalftone(canvas: HTMLCanvasElement, { w, h, dpr, copyRight }: { w: number; h: number; dpr: number; copyRight: number }): void {
  const W = Math.round(w * dpr);
  const H = Math.round(h * dpr);
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const pitch = Math.max(4.5, w / 205) * dpr; // device px
  const cols = Math.ceil(W / pitch) + 1;
  const rows = Math.ceil(H / pitch) + 1;
  const px = sampleCube(cols, rows, { w, h, dpr, pitch });
  if (!px) return;
  // A cell's k×k block's average: brightness (over what's covered) and coverage.
  const block = (i: number, j: number) => {
    let sum = 0;
    let cov = 0;
    for (let y = 0; y < k; y++) {
      let o = ((j * k + y) * cols * k + i * k) * 4;
      for (let x = 0; x < k; x++, o += 4) {
        const a = (px[o + 3] ?? 0) / 255;
        cov += a;
        sum += (px[o] ?? 0) * a; // premultiplied
      }
    }
    return { sum, cov: cov / (k * k) };
  };
  ctx.clearRect(0, 0, W, H);
  const [r0, g0, b0] = token("--faint"); // the faintest dots
  const [r1, g1, b1] = token("--text"); // the brightest
  const sky = `rgba(${r1},${g1},${b1},0.85)`;
  const rand = rng(11);
  // None of it under the words, nor within 40 of them; past that, it fades in over a tenth of the window.
  const fade0 = (copyRight + 40) * dpr;
  const fade1 = (copyRight + 40 + w * 0.1) * dpr;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const { sum, cov } = block(i, j);
      const x = i * pitch + pitch / 2;
      const y = j * pitch + pitch / 2;
      const r = rand();
      const tone = cov > 0.01 ? Math.min(1, Math.max(0, (sum / (cov * k * k) - 14) / 120)) : 0;
      // the sky around it: a few dots
      const field = cov < 0.5 && r < 0.022 ? 0.03 + 0.25 * rand() ** 3 : 0;
      const area = Math.max(cov * tone ** 0.9 * 0.82, field) * smoothstep(fade0, fade1, x);
      if (area <= 0.0005) continue;
      const side = pitch * Math.sqrt(area);
      const t = smoothstep(0.15, 1, tone);
      ctx.fillStyle = tone > 0 ? `rgb(${Math.round(r0 + (r1 - r0) * t)},${Math.round(g0 + (g1 - g0) * t)},${Math.round(b0 + (b1 - b0) * t)})` : sky;
      ctx.fillRect(x - side / 2, y - side / 2, side, side);
    }
  }
}
