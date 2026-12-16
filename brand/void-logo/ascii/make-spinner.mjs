// The Braille concept as a loader: one loop of the cube's turn (poseAt as a turntable, held as the icon a moment, then
// turning once about the vertical, its top staying on top, and settling back: no bow toward you, no roll, which made it
// look to dive as it turned), drawn in Braille dots on a fixed grid, frame by frame, for an app to draw as ascii-canvas.js does (round
// dots, each cell in its own gray).
// It lands on the dots: at rest its middle is on a dot's middle and its top and bottom corners inside dots (3/4 and 1/4
// down their rows), not on the lines between them, where the slightest turn rounded them the other way, so its tips
// popped on as it landed and 15 dots twitched as it set off; its faces have none of the icon's grain, which, 8 specks to a
// dot, only flickered as it turned; and its turn's last frames, under half a dot from rest, are rest, as dots can't show
// a turn finer than that but by flickering.
// Each frame is its cells in order (cols × rows, row by row): `frames` their Braille characters (U+2800 where empty), `tones`
// their gray as a digit, 0 (darkest) to 9 (the edges' white), a space where empty.
// Usage: node make-spinner.mjs <out.json> [--size 6] [--fps 24] [--period 3.2] [--hold 0.4]
import fs from 'node:fs';
import { renderFrame, poseAt, EDGE, CAM, IDENTITY } from './ascii-core.js';

const args = process.argv.slice(2);
const flag = (name, def) => {
  const i = args.indexOf('--' + name);
  return i < 0 ? def : Number(args[i + 1]);
};
const out = args.find((a, i) => !a.startsWith('--') && (i === 0 || !args[i - 1].startsWith('--')));
// The size asked for, or the most under it whose hexagon's height in dots (size × 4) is odd and a half (23.5 for 6, 9.5
// for 2.5), so that, its middle on a dot's middle, its top and bottom corners sit 3/4 and 1/4 down their rows.
const size = (Math.floor(flag('size', 6) * 2 - 0.75) + 0.75) / 2;
const fps = flag('fps', 24);
const period = flag('period', 3.2);
const hold = flag('hold', 0.4);
const tumble = period - hold;

// A grid the tumbling cube fits in throughout: its iso hexagon is `size` rows tall; a row more each side for the turn.
const aspect = 0.5;
const scale = size / (2 * EDGE);
const cols = Math.ceil((2 * Math.sqrt(3) * scale) / aspect) + 2;
const rows = Math.ceil(size) + 2;
// Half a dot right and down of the grid's middle: a dot's middle (a column is 2 dots, a row 4).
const cx = cols / 2 + 0.25;
const cy = rows / 2 + 0.125;

// How far a pose has the cube's corners from rest, in dots (as many to a unit across as down): the farthest one's.
const perUnit = (scale / aspect) * 2;
const corners = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x, y, z])));
const onScreen = (R, [x, y, z]) => {
  const w = [R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z];
  return [w[0] * CAM.r[0] + w[1] * CAM.r[1] + w[2] * CAM.r[2], w[0] * CAM.u[0] + w[1] * CAM.u[1] + w[2] * CAM.u[2]];
};
const fromRest = (R) =>
  Math.max(
    ...corners.map((p) => {
      const [a, b] = onScreen(R, p);
      const [c, d] = onScreen(IDENTITY, p);
      return Math.hypot(a - c, b - d) * perUnit;
    }),
  );

const frames = [];
const tones = [];
for (let i = 0; i < Math.round(period * fps); i++) {
  const t = i / fps;
  let R = poseAt(t, { period, hold, tumble, bow: 0, roll: 0 });
  if (t > hold + tumble / 2 && fromRest(R) < 0.5) R = IDENTITY;
  const f = renderFrame(R, { cols, rows, scale, aspect, cx, cy, mode: 'braille', theme: 'dark', grainAmount: 0 });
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
console.log(`${frames.length} frames, ${cols}×${rows} cells, size ${size}, ${fps} fps → ${out}`);
