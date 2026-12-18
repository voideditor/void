// Writes source-cube.svg and source-cube-light.svg: the Void cube whose three faces are set in monospace code
// (this folder's own core, ../lib/void-core.js), each face's text projected onto it with an SVG matrix, lit like the
// icon: top dim, right in between, left bright, the V-band and the asteroid brightening the glyphs under them.
// node make-source-cube.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FACES2D, ISO, C30, bandPolyline, BAND, ASTEROID } from '../lib/void-core.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const code = fs.readFileSync(path.join(here, '../lib/void-core.js'), 'utf8');

const SIZE = 1600;
const EDGE = 560; // px
const CX = SIZE / 2;
const CY = SIZE / 2;
const S = 1000; // face-local square
const ROWS = 46;
const COLS = 88;

// one continuous stream of code; each face starts somewhere different so they read as different text
const stream = code.replace(/\s+/g, ' ');
const starts = { top: 0, left: Math.floor(stream.length * 0.34), right: Math.floor(stream.length * 0.66) };
const linesFor = (face) => {
  const out = [];
  let i = starts[face];
  for (let r = 0; r < ROWS; r++) {
    let line = '';
    while (line.length < COLS) {
      line += stream[i % stream.length];
      i++;
    }
    out.push(line);
  }
  return out;
};
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const P = (k) => [CX + ISO[k][0] * EDGE, CY + ISO[k][1] * EDGE];
const matrixFor = (face) => {
  const { O, U, V } = FACES2D[face];
  const a = (U[0] * EDGE) / S;
  const b = (U[1] * EDGE) / S;
  const c = (V[0] * EDGE) / S;
  const d = (V[1] * EDGE) / S;
  return { a, b, c, d, e: CX + O[0] * EDGE, f: CY + O[1] * EDGE };
};
const fmt = (n) => +n.toFixed(3);
const mstr = (m) => `matrix(${[m.a, m.b, m.c, m.d, m.e, m.f].map(fmt).join(' ')})`;
const inverse = (m) => {
  const det = m.a * m.d - m.b * m.c;
  return { a: m.d / det, b: -m.b / det, c: -m.c / det, d: m.a / det, e: (m.c * m.f - m.d * m.e) / det, f: (m.b * m.e - m.a * m.f) / det };
};

function build(theme) {
  const dark = theme === 'dark';
  const bg = dark ? '#0c0c0d' : '#ffffff';
  // face fills and text tones; the cube stays the icon's dark cube on either ground
  const fill = { top: '#121213', left: '#1f1f20', right: '#18181a' };
  const ink = { top: '#4b4946', left: '#8f8c87', right: '#686662' };
  const fontSize = (S / ROWS) * 0.86;
  const lh = S / ROWS;
  const font = `font-family="SF Mono, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="${fmt(fontSize)}"`;
  let defs = '';
  let body = '';
  for (const face of ['top', 'left', 'right']) {
    const m = matrixFor(face);
    const lines = linesFor(face);
    const text = lines
      .map((l, r) => `<text x="0" y="${fmt((r + 0.78) * lh)}" textLength="${S}" lengthAdjust="spacingAndGlyphs">${esc(l)}</text>`)
      .join('');
    // the light that brightens glyphs: the band, wide and soft, and on the right face the asteroid
    const band = bandPolyline(face).map(([u, v]) => `${fmt(u * S)},${fmt(v * S)}`).join(' ');
    const sigma = (BAND[face].sigma ?? 0.056) * S;
    let light = `<polyline points="${band}" fill="none" stroke="#fff" stroke-opacity="${fmt(Math.min(1, 1.05 * BAND[face].gain))}" stroke-width="${fmt(sigma * 2.8)}" stroke-linecap="round" stroke-linejoin="round" filter="url(#soft-${face})"/>`;
    for (const [ku, kv, ks, kg] of BAND[face].knots ?? []) light += `<circle cx="${fmt(ku * S)}" cy="${fmt(kv * S)}" r="${fmt(ks * S * 1.4)}" fill="#fff" fill-opacity="${fmt(kg * 0.7)}" filter="url(#soft-${face})"/>`;
    if (face === ASTEROID.face) {
      const inv = inverse(m);
      const deg = (ASTEROID.angle * 180) / Math.PI;
      const blob = (b, op) => {
        const x = CX + b.c[0] * EDGE;
        const y = CY + b.c[1] * EDGE;
        return `<ellipse cx="${fmt(x)}" cy="${fmt(y)}" rx="${fmt(b.sa * EDGE * 2.2)}" ry="${fmt(b.sb * EDGE * 2.2)}" transform="rotate(${fmt(deg)} ${fmt(x)} ${fmt(y)})" fill="#fff" fill-opacity="${op}"/>`;
      };
      light += `<g transform="${mstr(inv)}" filter="url(#ast)">${blob(ASTEROID.body, 1)}${blob(ASTEROID.head, 1)}</g>`;
    }
    defs += `<filter id="soft-${face}" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${fmt(sigma * 0.75)}"/></filter>`;
    defs += `<mask id="light-${face}" maskUnits="userSpaceOnUse" x="0" y="0" width="${S}" height="${S}"><rect width="${S}" height="${S}" fill="#000"/>${light}</mask>`;
    defs += `<clipPath id="clip-${face}"><rect width="${S}" height="${S}"/></clipPath>`;
    body += `<g transform="${mstr(m)}" clip-path="url(#clip-${face})">`;
    body += `<rect width="${S}" height="${S}" fill="${fill[face]}"/>`;
    body += `<g ${font} fill="${ink[face]}">${text}</g>`;
    body += `<g ${font} fill="#ffffff" mask="url(#light-${face})">${text}</g>`;
    body += `</g>`;
  }
  defs += `<filter id="ast" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${fmt(EDGE * 0.012)}"/></filter>`;
  const hair = dark ? 'rgba(236,235,232,0.92)' : 'rgba(205,205,203,0.95)';
  const sw = fmt(EDGE * 0.0052);
  const [T, L, R, C, BL, BR, B] = ['T', 'L', 'R', 'C', 'BL', 'BR', 'B'].map(P);
  const pts = (arr) => arr.map((p) => p.map(fmt).join(',')).join(' ');
  let edges = `<path d="M${C.map(fmt)}L${L.map(fmt)}M${C.map(fmt)}L${R.map(fmt)}M${C.map(fmt)}L${B.map(fmt)}" stroke="${hair}" stroke-width="${sw}" stroke-linecap="round" fill="none"/>`;
  if (dark) edges += `<polygon points="${pts([T, R, BR, B, BL, L])}" stroke="${hair}" stroke-width="${sw}" stroke-linejoin="round" fill="none"/>`;
  const shadow = dark
    ? ''
    : `<defs><radialGradient id="sh" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#000" stop-opacity="0.22"/><stop offset="0.45" stop-color="#000" stop-opacity="0.1"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient></defs><ellipse cx="${CX}" cy="${fmt(CY + EDGE * 1.074)}" rx="${fmt(EDGE * 0.74)}" ry="${fmt(EDGE * 0.27)}" fill="url(#sh)"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" width="${SIZE}" height="${SIZE}">
<title>The Void cube, set in its own source</title>
<defs>${defs}</defs>
<rect width="${SIZE}" height="${SIZE}" fill="${bg}"/>
${shadow}
${body}
${edges}
</svg>
`;
}

for (const theme of ['dark', 'light']) {
  const name = theme === 'dark' ? 'source-cube.svg' : 'source-cube-light.svg';
  const svg = build(theme);
  fs.writeFileSync(path.join(here, name), svg);
  console.log('wrote', name, (svg.length / 1024).toFixed(1) + ' KB');
}
