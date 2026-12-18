// The command line around ascii-core.js. build.mjs bundles this, ascii-core.js and ../lib/void-core.js into
// void.mjs, a single file with no dependencies that runs anywhere Node 18+ does.
import { renderFrame, poseAt, IDENTITY, toAnsi, toText, EDGE, stillFrame } from './ascii-core.js';

const HELP = `void — the Void cube, turning in your terminal

  node void.mjs              animate (q or Ctrl-C to quit)
  node void.mjs --still      print the logo once, for banners and READMEs

  --ascii | --braille | --blocks   how to draw it (default ascii)
  --light                          for light terminals (ascii/braille draw the logo's negative)
  --size N                         cube height in rows (default: fit the window; 24 with --still)
  --fps N                          frames per second (default 30)
  --truecolor | --256 | --mono     color (default: detected; NO_COLOR is respected)
  --aspect R                       cell width ÷ height of your font (default 0.5)
  --t S                            with --still: the frame S seconds into the 8 s loop
  --frames N                       print N frames and exit (for recording)
  --through                        the cube as a translucent volume, its band winding through the inside
`;

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const val = (f, d) => {
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : d;
};

if (has('-h') || has('--help')) {
  process.stdout.write(HELP);
  process.exit(0);
}

const mode = has('--braille') ? 'braille' : has('--blocks') ? 'blocks' : 'ascii';
const theme = has('--light') ? 'light' : 'dark';
const extra = has('--through') ? { through: true } : {};
const aspect = +val('--aspect', 0.5);
const fps = Math.max(1, Math.min(60, +val('--fps', 30)));
const env = process.env;
const color = has('--mono') || 'NO_COLOR' in env ? 'mono' : has('--256') ? '256' : has('--truecolor') ? 'truecolor' : /truecolor|24bit/i.test(env.COLORTERM || '') ? 'truecolor' : /256/.test(env.TERM || '') ? '256' : process.stdout.isTTY ? '256' : 'mono';
const out = process.stdout;

/** Grid for a cube whose iso hexagon (still) or tumbling circle (animated) is `rows` tall. */
function cliGrid(rows, still, cols, termRows) {
  // the iso hexagon is 2·EDGE tall; the tumbling cube needs its bounding circle, 2·√3
  const span = still ? 2 * EDGE : 2 * Math.sqrt(3);
  const scale = rows / span;
  const width = Math.ceil((2 * Math.sqrt(3) * scale) / aspect) + 2;
  const c = cols ?? width;
  const r = termRows ?? Math.ceil(rows) + 2;
  return { cols: c, rows: r, scale, aspect, cx: c / 2, cy: r / 2 };
}

function frameAnsi(f) {
  if (color === 'mono') return toText(f);
  return toAnsi(f, color, { trim: true });
}

if (has('--still')) {
  const size = +val('--size', 24);
  const t = +val('--t', 0);
  const f = t ? renderFrame(poseAt(t), { ...cliGrid(size, false), mode, theme, ...extra }) : stillFrame(size, { mode, theme, ...extra });
  out.write(frameAnsi(f) + '\n');
  process.exit(0);
}

const frames = +val('--frames', 0);
let grid;
function fit() {
  const cols = out.columns || 100;
  const rows = (out.rows || 40) - 1;
  const size = +val('--size', 0) || Math.min(rows, cols * aspect) * 0.94;
  grid = cliGrid(size, false, cols, rows);
}
fit();

if (frames) {
  // recording mode: print the frames one after another and leave
  for (let i = 0; i < frames; i++) {
    const f = renderFrame(poseAt(i / fps), { ...grid, mode, theme, ...extra });
    out.write((color === 'mono' ? toText(f, { trim: false }) : toAnsi(f, color)) + '\n\n');
  }
  process.exit(0);
}

const ESC = '\x1b[';
let done = false;
function restore() {
  if (done) return;
  done = true;
  out.write(`${ESC}0m${ESC}?25h${ESC}?1049l`);
  if (process.stdin.isTTY) process.stdin.setRawMode(false);
}
process.on('exit', restore);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(0));
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on('data', (d) => {
    const k = d.toString();
    if (k === 'q' || k === '\x03' || k === '\x1b') process.exit(0);
  });
}
out.on('resize', () => {
  fit();
  out.write(`${ESC}2J`);
});

out.write(`${ESC}?1049h${ESC}?25l${ESC}2J`);
const start = Date.now();
setInterval(() => {
  const t = (Date.now() - start) / 1000;
  const f = renderFrame(poseAt(t), { ...grid, mode, theme, ...extra });
  const body = color === 'mono' ? toText(f, { trim: false }) : toAnsi(f, color);
  // one write per frame, cursor home first, every row redrawn in place
  out.write(`${ESC}H` + body.split('\n').join(`${ESC}K\n`) + `${ESC}K${ESC}0m`);
}, 1000 / fps);
