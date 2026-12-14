// The Braille concept as a loader: one loop of the cube's turn (poseAt as a turntable, held as the icon a moment, then
// turning once about the vertical, its top staying on top, and settling back: no bow toward you, no roll, which made it
// look to dive as it turned), drawn in Braille dots on a fixed grid, frame by frame, for an app to draw as ascii-canvas.js does (round
// dots, each cell in its own gray).
// Each frame is its cells in order (cols × rows, row by row): `frames` their Braille characters (U+2800 where empty), `tones`
// their gray as a digit, 0 (darkest) to 9 (the edges' white), a space where empty.
// Usage: node make-spinner.mjs <out.json> [--size 6] [--fps 24] [--period 3.2] [--hold 0.4]
import fs from 'node:fs';
import { renderFrame, poseAt, EDGE } from './ascii-core.js';

const args = process.argv.slice(2);
const flag = (name, def) => {
  const i = args.indexOf('--' + name);
  return i < 0 ? def : Number(args[i + 1]);
};
const out = args.find((a, i) => !a.startsWith('--') && (i === 0 || !args[i - 1].startsWith('--')));
const size = flag('size', 6);
const fps = flag('fps', 24);
const period = flag('period', 3.2);
const hold = flag('hold', 0.4);

// A grid the tumbling cube fits in throughout: its iso hexagon is `size` rows tall; a row more each side for the turn.
const aspect = 0.5;
const scale = size / (2 * EDGE);
const cols = Math.ceil((2 * Math.sqrt(3) * scale) / aspect) + 2;
const rows = Math.ceil(size) + 2;
const frames = [];
const tones = [];
for (let i = 0; i < Math.round(period * fps); i++) {
  const R = poseAt(i / fps, { period, hold, tumble: period - hold, bow: 0, roll: 0 });
  const f = renderFrame(R, { cols, rows, scale, aspect, cx: cols / 2, cy: rows / 2, mode: 'braille', theme: 'dark' });
  let dots = '';
  let tone = '';
  for (let k = 0; k < cols * rows; k++) {
    const empty = f.ch[k] === ' ';
    dots += empty ? '⠀' : f.ch[k];
    tone += empty ? ' ' : String(Math.min(9, Math.round((f.fg[k * 3] / 236) * 9)));
  }
  frames.push(dots);
  tones.push(tone);
}
fs.writeFileSync(out, JSON.stringify({ cols, rows, fps, frames, tones }) + '\n');
console.log(`${frames.length} frames, ${cols}×${rows} cells, ${fps} fps → ${out}`);
