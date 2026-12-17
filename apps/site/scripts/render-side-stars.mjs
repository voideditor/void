// The page's side stars (public/side-stars.svg, globals.css .side-stars): a tile of them, repeated, drawn as the hero's sky
// draws its stars (lib/void/monolith.js, its star pass), a little thicker and brighter than its sky away from the band, as
// thick as it is near it: a cell every 8px, a star in 12% of them, its brightness a power law (few bright, many faint), each
// a soft gaussian dot, warm white. Seeded, so it's the same each time it's made.
// Run: node apps/site/scripts/render-side-stars.mjs
import { writeFileSync } from 'node:fs';

const W = 960;
const H = 1600;
const CELL = 8;
const DENSITY = 0.12;
// a star's spread (its gaussian's sigma) at its faintest, in CSS px: the hero's unit / 900, its unit ~840px
const SIGMA = 0.93;

/** mulberry32 */
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = seeded(7);
const fix = (n, places) => +n.toFixed(places);
const circles = [];
for (let y = 0; y < H / CELL; y++) {
  for (let x = 0; x < W / CELL; x++) {
    const here = rand();
    const cx = (x + rand()) * CELL;
    const cy = (y + rand()) * CELL;
    const b = rand() ** 7;
    if (here > DENSITY) continue;
    // to three sigmas, past which there's nothing to see; its peak the hero's (0.12 + 1.1b) * 0.7, a little brighter
    const r = 3 * (0.5 + 1.1 * b) * SIGMA;
    if (cx < r || cx > W - r || cy < r || cy > H - r) continue;
    const a = Math.min(1, (0.12 + 1.1 * b) * 0.8);
    circles.push(`<circle cx="${fix(cx, 1)}" cy="${fix(cy, 1)}" r="${fix(r, 2)}" opacity="${fix(a, 3)}"/>`);
  }
}

// a gaussian, to three sigmas: its stops at 0, 1, 1.5, 2, 2.5 and 3 sigmas
const color = '#f2ede6';
const stops = [
  [0, 1],
  [0.333, 0.61],
  [0.5, 0.32],
  [0.667, 0.135],
  [0.833, 0.044],
  [1, 0],
].map(([o, a]) => `<stop offset="${o}" stop-color="${color}" stop-opacity="${a}"/>`);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs><radialGradient id="s">${stops.join('')}</radialGradient></defs><g fill="url(#s)">${circles.join('')}</g></svg>\n`;
writeFileSync(new URL('../public/side-stars.svg', import.meta.url), svg);
console.log(`Wrote public/side-stars.svg: ${circles.length} stars, ${(svg.length / 1024).toFixed(0)} KB.`);
