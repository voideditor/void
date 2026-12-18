// Halftone: the faithful cube resampled into a grid of square dots, sized by how dark (light theme) or how
// bright (dark theme) the icon is under each cell. Faces read as three dot sizes; the V-band and the asteroid
// as smaller (or larger) dots; the hairlines as clean gaps (or lines). Bleeds off the right edge, fades toward the copy.
import { drawLogo, drawThrough, rng } from '../lib/void-core.js';
import { smoothstep, mix, hexRgb, cssVar } from './shell.js';

/** Where the cube sits in a window of w×h css px. */
export function layout(w, h, { scale = 1, right = 0.975, copy = true } = {}) {
  // no copy (?copy=0): the cube alone, centered, nothing to fade toward
  if (!copy) {
    const edge = Math.min(h * 0.4, w * 0.28) * scale;
    return { narrow: false, edge, cx: w / 2, cy: h / 2, copyRight: -w };
  }
  const narrow = w < 860;
  const edge = (narrow ? Math.min(h * 0.46, w * 0.6) : Math.min(h * 0.575, w * 0.37)) * scale;
  // the whole right face shows (it carries the V and the asteroid); the cube bleeds off the top and bottom
  // and its left face dissolves toward the copy
  const cx = narrow ? w - edge * 0.5 : w * right - edge * 0.866;
  const cy = h * (narrow ? 0.64 : 0.54);
  const copyRight = narrow ? Math.min(w - 28, 408) : Math.min(w * 0.094, 220) + Math.min(Math.max(280, w * 0.34), 640);
  return { narrow, edge, cx, cy, copyRight };
}

/**
 * opts.through (default off): sample void-core's drawThrough instead of the painted icon, so the dots carry the V as
 * a line through the volume and the interior stars.
 */
export function mountHalftone(sh, { dark = false, stars = dark, grain = 1, band = 1.45, pitchDiv = 205, through = false, fade = 0.17 } = {}) {
  const canvas = sh.canvas({ onResize: () => draw() });
  const ctx = canvas.getContext('2d');

  function draw() {
    const { w, h, dpr } = sh.size();
    const W = canvas.width;
    const H = canvas.height;
    const L = layout(w, h, { copy: sh.showCopy });
    const pitch = Math.max(4.5, w / pitchDiv) * dpr; // device px
    const cols = Math.ceil(W / pitch) + 1;
    const rows = Math.ceil(H / pitch) + 1;
    const k = 4; // samples per cell side

    // The icon, drawn in cell space at k samples per cell, on a transparent ground: alpha is coverage.
    const sample = new OffscreenCanvas(cols * k, rows * k);
    const sctx = sample.getContext('2d');
    const s = (k * dpr) / pitch;
    const look = { cx: L.cx * s, cy: L.cy * s, edge: L.edge * s, shadow: false, outline: dark, grainAmount: grain, grainCells: Math.min(330, L.edge * s * 1.05), hairlineWidth: dark ? 0.0062 : 0.0075, hairlineColor: 'rgba(255,255,255,1)', outlineColor: 'rgba(255,255,255,0.9)' };
    if (through) drawThrough(sctx, { ...look, stars: 1100, transmit: 1 });
    else drawLogo(sctx, { ...look, band });
    const px = sctx.getImageData(0, 0, cols * k, rows * k).data;

    const bg = hexRgb(cssVar('--bg'));
    ctx.fillStyle = cssVar('--bg');
    ctx.fillRect(0, 0, W, H);

    const ink0 = hexRgb(dark ? '#5d5852' : '#d9d3cb'); // lightest dots
    const ink1 = hexRgb(dark ? '#efede9' : '#857f77'); // heaviest dots
    const fieldInk = dark ? 'rgba(239,237,233,' : 'rgba(111,105,98,';
    const rand = rng(11);
    const fade0 = (L.narrow ? L.copyRight - w * 0.3 : L.copyRight - w * 0.015) * dpr;
    const fade1 = (L.copyRight + w * (L.narrow ? 0.1 : fade)) * dpr;

    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        // average the k×k block: luminance (over covered samples) and coverage
        let sum = 0;
        let cov = 0;
        for (let y = 0; y < k; y++) {
          let o = ((j * k + y) * cols * k + i * k) * 4;
          for (let x = 0; x < k; x++, o += 4) {
            const a = px[o + 3] / 255;
            cov += a;
            sum += px[o] * a; // premultiplied
          }
        }
        cov /= k * k;
        const x = i * pitch;
        const y = j * pitch;
        const cxp = x + pitch / 2;
        const fade = smoothstep(fade0, fade1, cxp) * (L.narrow ? 0.55 : 1);
        const r = rand();
        let area = 0;
        let tone = 0;
        if (cov > 0.01) {
          const lum = sum / (cov * k * k); // 0..255, in the icon's own scale
          if (!dark) {
            // darkness: the top face (lum ≈ 33) heaviest, the left (≈ 75) lightest, band, asteroid and hairlines lighter still
            const d = Math.min(1, Math.max(0, (112 - lum) / 80));
            area = cov * d ** 1.3 * 0.7;
            tone = d;
          } else {
            const b = Math.min(1, Math.max(0, (lum - 14) / 120));
            area = cov * b ** 0.9 * 0.82;
            tone = b;
          }
        }
        // the ground: a fine field of dots (light), or a sparse sky (dark)
        let field = 0;
        if (!dark) field = (1 - cov) * 0.012;
        else if (stars && cov < 0.5 && r < 0.022) field = 0.03 + 0.25 * rand() ** 3;
        area = Math.max(area * fade, field * fade);
        if (area <= 0.0005) continue;
        const side = pitch * Math.sqrt(area);
        const t = smoothstep(0.15, 1, tone);
        if (cov > 0.01 && tone > 0) {
          const c = [mix(ink0[0], ink1[0], t), mix(ink0[1], ink1[1], t), mix(ink0[2], ink1[2], t)];
          ctx.fillStyle = `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
        } else ctx.fillStyle = fieldInk + (dark ? 0.85 : 0.55) + ')';
        ctx.fillRect(cxp - side / 2, y + pitch / 2 - side / 2, side, side);
      }
    }
    void bg;
  }
  draw();
  return { draw };
}
