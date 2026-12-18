// Writes the SVG family from the shared geometry in lib/void-core.js:  node brand/void-logo/svg/src/build.mjs
// Coordinates: cube edge 100, front corner C at the origin, y down (the icon's iso drawing, scaled).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ISO, FACES2D, TONE, HAIRLINE, ASTEROID, BAND, bandPolyline, rng, THROUGH, ASTEROID3D, project3, throughPath, interiorStars } from '../../lib/void-core.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '..');
const E = 100;
const f = (n) => (Math.abs(n) < 1e-9 ? '0' : (+n.toFixed(2)).toString());
const P = Object.fromEntries(Object.entries(ISO).map(([k, [x, y]]) => [k, [x * E, y * E]]));
const pts = (keys) => keys.map((k) => `${f(P[k][0])},${f(P[k][1])}`).join(' ');
const HEX = ['T', 'R', 'BR', 'B', 'BL', 'L'];
const uvToXY = (face, u, v) => {
  const { O, U, V } = FACES2D[face];
  return [(O[0] + u * U[0] + v * V[0]) * E, (O[1] + u * U[1] + v * V[1]) * E];
};
const bandD = (face) =>
  bandPolyline(face)
    .filter((_, i, a) => i % 2 === 0 || i === a.length - 1)
    .map(([u, v], i) => {
      const [x, y] = uvToXY(face, u, v);
      return `${i ? 'L' : 'M'}${f(x)} ${f(y)}`;
    })
    .join('');
const lum = (l) => {
  const h = Math.round(Math.max(0, Math.min(255, l))).toString(16).padStart(2, '0');
  return `#${h}${h}${h}`;
};
const hairD = `M0 0L${f(P.L[0])} ${f(P.L[1])}M0 0L${f(P.R[0])} ${f(P.R[1])}M0 0V${E}`;
const hexD = `M${HEX.map((k) => `${f(P[k][0])} ${f(P[k][1])}`).join('L')}Z`;
const gaussStops = (color, peak) =>
  Array.from({ length: 11 }, (_, i) => {
    const t = i / 10;
    const o = peak * Math.exp(-((3 * t) ** 2) / 2);
    return `<stop offset="${f(t)}" stop-color="${color}" stop-opacity="${o.toFixed(3)}"/>`;
  }).join('');
const astDeg = (ASTEROID.angle * 180) / Math.PI;
const blob = (b, fill) =>
  `<ellipse cx="${f(b.c[0] * E)}" cy="${f(b.c[1] * E)}" rx="${f(b.sa * E * 3)}" ry="${f(b.sb * E * 3)}" transform="rotate(${f(astDeg)} ${f(b.c[0] * E)} ${f(b.c[1] * E)})" fill="${fill}"/>`;
const write = (name, svg) => {
  fs.writeFileSync(path.join(OUT, name), svg.replace(/\n\s*/g, '\n').trim() + '\n');
  console.log('wrote', name, (svg.length / 1024).toFixed(1) + ' KB');
};

/** The squircle of a macOS icon (continuous corners), as path data. */
function squircleD(x, y, s, r = s * 0.225) {
  const x1 = x + s;
  const y1 = y + s;
  const c = (a) => f(a);
  return [
    `M${c(x + 1.52866483 * r)} ${c(y)}`,
    `L${c(x1 - 1.52866471 * r)} ${c(y)}`,
    `C${c(x1 - 1.08849323 * r)} ${c(y)} ${c(x1 - 0.86840689 * r)} ${c(y)} ${c(x1 - 0.66993427 * r)} ${c(y + 0.065496 * r)}`,
    `L${c(x1 - 0.63149399 * r)} ${c(y + 0.074911 * r)}`,
    `C${c(x1 - 0.37282392 * r)} ${c(y + 0.16905899 * r)} ${c(x1 - 0.16906013 * r)} ${c(y + 0.37282401 * r)} ${c(x1 - 0.07491176 * r)} ${c(y + 0.63149399 * r)}`,
    `L${c(x1 - 0.06549569 * r)} ${c(y + 0.66993423 * r)}`,
    `C${c(x1)} ${c(y + 0.86840701 * r)} ${c(x1)} ${c(y + 1.08849299 * r)} ${c(x1)} ${c(y + 1.52866483 * r)}`,
    `L${c(x1)} ${c(y1 - 1.52866471 * r)}`,
    `C${c(x1)} ${c(y1 - 1.08849323 * r)} ${c(x1)} ${c(y1 - 0.86840689 * r)} ${c(x1 - 0.065496 * r)} ${c(y1 - 0.66993427 * r)}`,
    `L${c(x1 - 0.074911 * r)} ${c(y1 - 0.63149399 * r)}`,
    `C${c(x1 - 0.16905899 * r)} ${c(y1 - 0.37282392 * r)} ${c(x1 - 0.37282401 * r)} ${c(y1 - 0.16906013 * r)} ${c(x1 - 0.63149399 * r)} ${c(y1 - 0.07491176 * r)}`,
    `L${c(x1 - 0.66993423 * r)} ${c(y1 - 0.06549569 * r)}`,
    `C${c(x1 - 0.86840701 * r)} ${c(y1)} ${c(x1 - 1.08849299 * r)} ${c(y1)} ${c(x1 - 1.52866483 * r)} ${c(y1)}`,
    `L${c(x + 1.52866471 * r)} ${c(y1)}`,
    `C${c(x + 1.08849323 * r)} ${c(y1)} ${c(x + 0.86840689 * r)} ${c(y1)} ${c(x + 0.66993427 * r)} ${c(y1 - 0.065496 * r)}`,
    `L${c(x + 0.63149399 * r)} ${c(y1 - 0.074911 * r)}`,
    `C${c(x + 0.37282392 * r)} ${c(y1 - 0.16905899 * r)} ${c(x + 0.16906013 * r)} ${c(y1 - 0.37282401 * r)} ${c(x + 0.07491176 * r)} ${c(y1 - 0.63149399 * r)}`,
    `L${c(x + 0.06549569 * r)} ${c(y1 - 0.66993423 * r)}`,
    `C${c(x)} ${c(y1 - 0.86840701 * r)} ${c(x)} ${c(y1 - 1.08849299 * r)} ${c(x)} ${c(y1 - 1.52866483 * r)}`,
    `L${c(x)} ${c(y + 1.52866471 * r)}`,
    `C${c(x)} ${c(y + 1.08849323 * r)} ${c(x)} ${c(y + 0.86840689 * r)} ${c(x + 0.065496 * r)} ${c(y + 0.66993427 * r)}`,
    `L${c(x + 0.074911 * r)} ${c(y + 0.63149399 * r)}`,
    `C${c(x + 0.16905899 * r)} ${c(y + 0.37282392 * r)} ${c(x + 0.37282401 * r)} ${c(y + 0.16906013 * r)} ${c(x + 0.63149399 * r)} ${c(y + 0.07491176 * r)}`,
    `L${c(x + 0.66993423 * r)} ${c(y + 0.06549569 * r)}`,
    `C${c(x + 0.86840701 * r)} ${c(y)} ${c(x + 1.08849299 * r)} ${c(y)} ${c(x + 1.52866483 * r)} ${c(y)}Z`,
  ].join('');
}

// ---------------------------------------------------------------------------------------------------------------
// 1. Fractal: the icon in vector. One fractal-noise field (feTurbulence) lies under all three faces, so they share
//    the same speckle; each face sets its own tone. The band is a blurred stroke, the asteroid two Gaussian ellipses.
// ---------------------------------------------------------------------------------------------------------------
const FR = JSON.parse(process.env.FRACTAL ?? 'null') ?? {
  // fitted so each face's speckle matches the icon's percentiles (1st through 99th) within a couple of levels
  freq: 1.2, // at edge 100, close to the icon's grain (1.0 matches its pixel correlation exactly but shows Perlin veins)
  octaves: 3,
  k: 1.6, // alpha = (k·R + b)^gamma, from the noise's red channel (mean 0.5, sd 0.119)
  b: -0.4,
  gamma: 1.6,
  faces: { top: { base: 1, op: 0.439 }, left: { base: 28, op: 0.789 }, right: { base: 16, op: 0.508 } },
  bandOpacity: 0.17,
  bandBlur: 4.2,
  bandWidth: 7,
  astBody: 0.5,
  astHead: 0.55,
};

function fractalDefs(id) {
  return `
<clipPath id="${id}t"><polygon points="${pts(FACES2D.top.poly)}"/></clipPath>
<clipPath id="${id}l"><polygon points="${pts(FACES2D.left.poly)}"/></clipPath>
<clipPath id="${id}r"><polygon points="${pts(FACES2D.right.poly)}"/></clipPath>
<filter id="${id}g" filterUnits="userSpaceOnUse" x="-90" y="-102" width="180" height="204" color-interpolation-filters="sRGB">
<feTurbulence type="fractalNoise" baseFrequency="${FR.freq}" numOctaves="${FR.octaves}" seed="7"/>
<feColorMatrix values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 ${FR.k} 0 0 0 ${FR.b}"/>
<feComponentTransfer><feFuncA type="gamma" exponent="${FR.gamma}"/></feComponentTransfer>
</filter>
<filter id="${id}b" filterUnits="userSpaceOnUse" x="-100" y="-112" width="200" height="224"><feGaussianBlur stdDeviation="${FR.bandBlur}"/></filter>
<radialGradient id="${id}a1">${gaussStops('#fff', FR.astBody)}</radialGradient>
<radialGradient id="${id}a2">${gaussStops('#fff', FR.astHead)}</radialGradient>`;
}

/** Below `px` rendered width (cube edge under ~70px), faces settle toward their mean tone, as a downscaled raster does. */
const fractalStyle = (px) => `<style>@media (max-width:${px}px){${['top', 'left', 'right']
  .map((k) => `.b${k[0]}{fill:${lum(TONE[k] - 9)}}.g${k[0]}{opacity:${f(FR.faces[k].op * 0.4)}}`)
  .join('')}}</style>`;

function fractalFaces(id, { painted = true } = {}) {
  const knot = BAND.right.knots[0];
  const [kx, ky] = uvToXY('right', knot[0], knot[1]);
  const face = (k, extra = '') => `
<g clip-path="url(#${id}${k[0]})">
<rect class="b${k[0]}" x="-90" y="-102" width="180" height="204" fill="${lum(FR.faces[k].base)}"/>
<rect class="g${k[0]}" x="-90" y="-102" width="180" height="204" filter="url(#${id}g)" opacity="${FR.faces[k].op}"/>
${painted ? `<path d="${bandD(k)}" fill="none" stroke="#fff" stroke-width="${FR.bandWidth * (BAND[k].sigma ? BAND[k].sigma / 0.056 : 1)}" stroke-linecap="round" stroke-linejoin="round" opacity="${f(FR.bandOpacity * BAND[k].gain)}" filter="url(#${id}b)"/>${extra}` : ''}
</g>`;
  return (
    face('top') +
    face('left') +
    face(
      'right',
      `
<ellipse cx="${f(kx)}" cy="${f(ky)}" rx="${f(knot[2] * E * 0.9)}" ry="${f(knot[2] * E * 0.9)}" fill="#fff" opacity="${f(FR.bandOpacity * knot[3] * 0.9)}" filter="url(#${id}b)"/>
${blob(ASTEROID.body, `url(#${id}a1)`)}
${blob(ASTEROID.head, `url(#${id}a2)`)}`,
    )
  );
}

const hairlines = (color = lum(HAIRLINE.lum), w = HAIRLINE.width * E, outline = false) =>
  `<path d="${hairD}${outline ? hexD : ''}" fill="none" stroke="${color}" stroke-width="${f(w)}" stroke-linecap="round" stroke-linejoin="round"/>`;

const shadow = (id) => `
<radialGradient id="${id}s">${gaussStops('#000', 0.235)}</radialGradient>
<ellipse cx="0" cy="${f(1.074 * E)}" rx="${f(0.245 * E * 3)}" ry="${f(0.09 * E * 3)}" fill="url(#${id}s)"/>`;

write(
  'void-fractal.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-90 -103 180 206" width="180" height="206">
<title>Void</title>
${fractalStyle(130)}
<defs>${fractalDefs('v')}</defs>
${fractalFaces('v')}
${hairlines()}
</svg>`,
);

write(
  'void-fractal-dark.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-120 -130 240 260" width="240" height="260">
<title>Void</title>
${fractalStyle(170)}
<defs>${fractalDefs('v')}</defs>
<rect x="-120" y="-130" width="240" height="260" fill="#0c0c0d"/>
${fractalFaces('v')}
${hairlines(lum(HAIRLINE.lum), HAIRLINE.width * E, true)}
</svg>`,
);

const iconSvg = (inner, defs = '', bg = '#fff') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
<title>Void</title>
<defs>
<filter id="drop" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="5" stdDeviation="6" flood-color="#000" flood-opacity="0.3"/></filter>
<clipPath id="sq"><path d="${squircleD(100, 100, 824)}"/></clipPath>
${defs}
</defs>
<path d="${squircleD(100, 100, 824)}" fill="${bg}" filter="url(#drop)"/>
<g clip-path="url(#sq)"><g transform="translate(512 497) scale(3.27)">${inner}</g></g>
</svg>`;

write('void-fractal-icon.svg', iconSvg(`${shadow('i')}${fractalFaces('v')}${hairlines()}`, fractalDefs('v')).replace('<title>Void</title>', `<title>Void</title>\n${fractalStyle(220)}`));

// ---------------------------------------------------------------------------------------------------------------
// 2. Flat: no filters at all, so it renders the same everywhere and stays tiny. Three tones, a soft band built from
//    stacked translucent strokes, the asteroid as Gaussian gradients, and a sparse field of stars.
// ---------------------------------------------------------------------------------------------------------------
function stars(face, n, seed, density) {
  const r = rng(seed);
  const out = [];
  let tries = 0;
  while (out.length < n && tries++ < n * 40) {
    const u = r();
    const v = r();
    // more stars near the band, like the Milky Way
    const line = bandPolyline(face);
    let d = Infinity;
    for (const [a, b] of line) d = Math.min(d, Math.hypot(a - u, b - v));
    const p = 0.25 + 0.75 * Math.exp(-(d * d) / (2 * 0.09 * 0.09));
    if (r() > p * density) continue;
    const [x, y] = uvToXY(face, 0.04 + u * 0.92, 0.04 + v * 0.92);
    const m = r();
    out.push({ x, y, rad: 0.18 + 0.42 * m ** 3, o: 0.35 + 0.6 * r() });
  }
  return out;
}
function flatFaces(id, opt = {}) {
  const tones = opt.tones ?? TONE;
  const knot = BAND.right.knots[0];
  const [kx, ky] = uvToXY('right', knot[0], knot[1]);
  const glow = (k) =>
    [19, 15, 11.5, 8.5, 6, 3.5]
      .map((w) => `<path d="${bandD(k)}" fill="none" stroke="#fff" stroke-width="${f(w * (BAND[k].sigma ? BAND[k].sigma / 0.056 : 1))}" stroke-linecap="round" stroke-linejoin="round" opacity="${f(0.024 * BAND[k].gain)}"/>`)
      .join('');
  const starDots = (k, n, seed) =>
    stars(k, n, seed, 1)
      .map((s) => `<circle cx="${f(s.x)}" cy="${f(s.y)}" r="${f(s.rad)}" fill="#fff" opacity="${f(s.o)}"/>`)
      .join('');
  const face = (k, extra = '') => `
<g clip-path="url(#${id}${k[0]})">
<polygon points="${pts(FACES2D[k].poly)}" fill="${lum(tones[k])}"/>${glow(k)}${opt.stars === false ? '' : starDots(k, k === 'top' ? 26 : 34, { top: 3, left: 5, right: 9 }[k])}${extra}
</g>`;
  return (
    face('top') +
    face('left') +
    face(
      'right',
      `<circle cx="${f(kx)}" cy="${f(ky)}" r="${f(knot[2] * E * 1.6)}" fill="url(#${id}k)"/>${blob(ASTEROID.body, `url(#${id}a1)`)}${blob(ASTEROID.head, `url(#${id}a2)`)}`,
    )
  );
}
const flatDefs = (id) => `
<clipPath id="${id}t"><polygon points="${pts(FACES2D.top.poly)}"/></clipPath>
<clipPath id="${id}l"><polygon points="${pts(FACES2D.left.poly)}"/></clipPath>
<clipPath id="${id}r"><polygon points="${pts(FACES2D.right.poly)}"/></clipPath>
<radialGradient id="${id}k">${gaussStops('#fff', 0.07)}</radialGradient>
<radialGradient id="${id}a1">${gaussStops('#fff', 0.5)}</radialGradient>
<radialGradient id="${id}a2">${gaussStops('#fff', 0.6)}</radialGradient>`;

write(
  'void-flat.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-90 -103 180 206" width="180" height="206">
<title>Void</title>
<defs>${flatDefs('f')}</defs>
${flatFaces('f')}
${hairlines()}
</svg>`,
);
write(
  'void-flat-dark.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-120 -130 240 260" width="240" height="260">
<title>Void</title>
<defs>${flatDefs('f')}</defs>
<rect x="-120" y="-130" width="240" height="260" fill="#0c0c0d"/>
${flatFaces('f')}
${hairlines(lum(HAIRLINE.lum), HAIRLINE.width * E, true)}
</svg>`,
);
write('void-flat-icon.svg', iconSvg(`${shadow('i')}${flatFaces('f')}${hairlines()}`, flatDefs('f')));

export { squircleD, uvToXY, bandD, hexD, hairD, P, E, f, pts, lum, gaussStops, write, OUT };

// ---------------------------------------------------------------------------------------------------------------
// 3. One-color marks, in currentColor so they take the text color they sit in (sidebars, menus, docs, embossing).
//    Line: the outline, the Y, the band and the asteroid as strokes. Glyph: a solid cube with the Y, the band and
//    the asteroid cut out. Tones: the three faces as three strengths of one ink.
// ---------------------------------------------------------------------------------------------------------------
// A cleaner band for small sizes: the icon's path, sampled sparsely and kept a single stroke across the faces.
function bandSimpleD() {
  const seq = [
    ['left', [[0, 0.14], [0.5, 0.175], [1, 0.25]]],
    ['right', [[0, 0.25], [0.16, 0.52], [0.27, 0.7], [0.35, 0.5], [0.43, 0]]],
    ['top', [[1, 0.57], [0.72, 0.28], [0.45, 0]]],
  ];
  const all = [];
  for (const [face, uvs] of seq) for (const [u, v] of uvs) all.push(uvToXY(face, u, v));
  // dedupe the shared edge points, then round the corners a little with Chaikin
  const pts = all.filter((p, i) => i === 0 || Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) > 0.5);
  let q = pts;
  for (let k = 0; k < 3; k++) {
    const r = [q[0]];
    for (let i = 0; i < q.length - 1; i++) {
      const [ax, ay] = q[i];
      const [bx, by] = q[i + 1];
      r.push([0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by], [0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by]);
    }
    r.push(q[q.length - 1]);
    q = r;
  }
  return q.map(([x, y], i) => `${i ? 'L' : 'M'}${f(x)} ${f(y)}`).join('');
}
const BAND_SIMPLE = bandSimpleD();
const ast = ASTEROID;
const astStart = [ast.body.c[0] * E - Math.cos(ast.angle) * 4.2, ast.body.c[1] * E - Math.sin(ast.angle) * 4.2];
const astEnd = [ast.head.c[0] * E, ast.head.c[1] * E];
const astD = `M${f(astStart[0])} ${f(astStart[1])}L${f(astEnd[0])} ${f(astEnd[1])}`;

const lineMark = (sw) => `
<path d="${hexD}${hairD}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round"/>
<path d="${BAND_SIMPLE}" fill="none" stroke="currentColor" stroke-width="${f(sw * 0.8)}" stroke-linejoin="round" stroke-linecap="round" opacity="0.7"/>
<path d="${astD}" stroke="currentColor" stroke-width="${f(sw * 1.25)}" stroke-linecap="round"/>`;

write(
  'void-line.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-96 -108 192 216" width="24" height="27" fill="none">
<title>Void</title>${lineMark(7)}
</svg>`,
);

const glyph = (id, gap, band, astW) => `
<mask id="${id}" maskUnits="userSpaceOnUse" x="-100" y="-110" width="200" height="220">
<path d="${hexD}" fill="#fff"/>
<path d="${hairD}" stroke="#000" stroke-width="${gap}" stroke-linecap="round"/>
<path d="${BAND_SIMPLE}" fill="none" stroke="#000" stroke-width="${band}" stroke-linejoin="round" stroke-linecap="round"/>
<path d="${astD}" stroke="#000" stroke-width="${astW}" stroke-linecap="round"/>
</mask>`;

write(
  'void-glyph.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-90 -103 180 206" width="24" height="27">
<title>Void</title>
<defs>${glyph('m', 6, 6.5, 9)}</defs>
<path d="${hexD}" fill="currentColor" mask="url(#m)"/>
</svg>`,
);

write(
  'void-tones.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-90 -103 180 206" width="24" height="27">
<title>Void</title>
<defs>${glyph('m', 5, 4.5, 7)}</defs>
<g mask="url(#m)">
<polygon points="${pts(FACES2D.top.poly)}" fill="currentColor"/>
<polygon points="${pts(FACES2D.right.poly)}" fill="currentColor" opacity="0.78"/>
<polygon points="${pts(FACES2D.left.poly)}" fill="currentColor" opacity="0.56"/>
</g>
</svg>`,
);

// ---------------------------------------------------------------------------------------------------------------
// 4. Favicon: drawn on a 32 grid so the edges land on pixels, flat tones, the band as one faint stroke, and a
//    built-in dark-mode outline (SVG favicons honour prefers-color-scheme).
// ---------------------------------------------------------------------------------------------------------------
{
  const k = 0.15; // 100 units -> 15px
  const T = (x, y) => `${f(16 + x * k)},${f(16 + y * k)}`;
  const poly32 = (keys) => keys.map((key) => T(...P[key])).join(' ');
  const band32 = BAND_SIMPLE.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${f(16 + x * k)} ${f(16 + y * k)}`);
  const ast32 = astD.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${f(16 + x * k)} ${f(16 + y * k)}`);
  const hex32 = `M${HEX.map((key) => T(...P[key]).replace(',', ' ')).join('L')}Z`;
  write(
    'favicon.svg',
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">
<style>.o{fill:none;stroke:#3a3a3a;stroke-width:.9}@media (prefers-color-scheme:dark){.o{stroke:#cfcfcf}}</style>
<polygon points="${poly32(FACES2D.top.poly)}" fill="${lum(TONE.top)}"/>
<polygon points="${poly32(FACES2D.left.poly)}" fill="${lum(TONE.left)}"/>
<polygon points="${poly32(FACES2D.right.poly)}" fill="${lum(TONE.right)}"/>
<path d="${band32}" fill="none" stroke="#fff" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" opacity="0.26"/>
<path d="${ast32}" stroke="#fff" stroke-width="1.5" stroke-linecap="round" opacity="0.8"/>
<path d="M16 16L${T(...P.L).replace(',', ' ')}M16 16L${T(...P.R).replace(',', ' ')}M16 16V31" stroke="#c9c9c9" stroke-width=".8" stroke-linecap="round"/>
<path class="o" d="${hex32}" stroke-linejoin="round"/>
</svg>`,
  );
}

// The fractal mark with its silhouette outlined and no ground: for placing on dark backgrounds.
write(
  'void-fractal-outlined.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-90 -103 180 206" width="180" height="206">
<title>Void</title>
${fractalStyle(130)}
<defs>${fractalDefs('v')}</defs>
${fractalFaces('v')}
${hairlines(lum(HAIRLINE.lum), HAIRLINE.width * E, true)}
</svg>`,
);

// ---------------------------------------------------------------------------------------------------------------
// 5. Loaders: animated SVG (CSS inside the file), for Void's busy states. They animate in <img> too, and stop
//    under prefers-reduced-motion.
//    Trace: the outline rests faint while a comet of light runs along the V-band at one steady speed, its tail
//    fading behind it (five stacked dashes, shorter ones brighter), so the loop never pauses or lurches; the
//    cube's lines lie over it (a mask cuts the comet where it passes under them), and the asteroid streaks past at a
//    steady speed too.
//    Faces: the three faces brighten in turn, top, right, left, like a spinner that never leaves the iso pose.
// ---------------------------------------------------------------------------------------------------------------
// the comet's five dashes, longest first: their heads run together, so where they overlap the light builds up
const TAIL = [0.5, 0.38, 0.27, 0.17, 0.08];
write(
  'void-loader.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-96 -108 192 216" width="48" height="54" fill="none">
<title>Loading</title>
<style>
.b{opacity:.3;animation:1.6s linear infinite}
${TAIL.map((L, i) => `.b${i}{stroke-dasharray:${L} ${f(2 - L)};animation-name:t${i}}@keyframes t${i}{from{stroke-dashoffset:${L}}to{stroke-dashoffset:${f(L - 2)}}}`).join('\n')}
.a{animation:a 1.6s linear infinite}
@keyframes a{0%,40%{opacity:0;transform:translate(-9px,-6px)}60%{opacity:1}100%{opacity:0;transform:translate(6px,4px)}}
@media (prefers-reduced-motion:reduce){.b,.a{animation:none}.b{stroke-dasharray:none}.b:not(.b0){display:none}.b0{opacity:1}}
</style>
<defs><mask id="k" maskUnits="userSpaceOnUse" x="-96" y="-108" width="192" height="216"><rect x="-96" y="-108" width="192" height="216" fill="#fff"/><path d="${hexD}${hairD}" stroke="#000" stroke-width="13" stroke-linejoin="round" stroke-linecap="round"/></mask></defs>
<g mask="url(#k)">
${TAIL.map((L, i) => `<path class="b b${i}" d="${BAND_SIMPLE}" pathLength="2" stroke="currentColor" stroke-width="8" stroke-linejoin="round" stroke-linecap="round"/>`).join('\n')}
</g>
<path d="${hexD}${hairD}" stroke="currentColor" stroke-width="7" stroke-linejoin="round" stroke-linecap="round" opacity=".22"/>
<path class="a" d="${astD}" stroke="currentColor" stroke-width="9" stroke-linecap="round"/>
</svg>`,
);

write(
  'void-loader-faces.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-90 -103 180 206" width="48" height="55">
<title>Loading</title>
<style>
.f{fill:currentColor;opacity:.16;animation:p 1.5s ease-in-out infinite}
.r{animation-delay:.5s}.l{animation-delay:1s}
@keyframes p{0%,100%{opacity:.16}22%{opacity:.85}55%{opacity:.16}}
@media (prefers-reduced-motion:reduce){.f{animation:none;opacity:.5}}
</style>
<defs>${glyph('lm', 6, 0.001, 0.001)}</defs>
<g mask="url(#lm)">
<polygon class="f t" points="${pts(FACES2D.top.poly)}"/>
<polygon class="f r" points="${pts(FACES2D.right.poly)}"/>
<polygon class="f l" points="${pts(FACES2D.left.poly)}"/>
</g>
</svg>`,
);

// ---------------------------------------------------------------------------------------------------------------
// 6. Droste: the logo printed on its own faces, four levels deep. Each face carries the whole flat mark through the
//    face's own affine map, so every face holds a cube whose faces hold cubes. Built with <use>, so it stays small.
// ---------------------------------------------------------------------------------------------------------------
{
  // a face's affine map from the unit square: x' = O + u·U + v·V (edge 100, C at origin)
  const M = (face) => {
    const { O, U, V } = FACES2D[face];
    return [U[0] * E, U[1] * E, V[0] * E, V[1] * E, O[0] * E, O[1] * E];
  };
  // the mark, scaled into a unit square: hexagon 1.732 × 2 edges, so edge 0.5 · s, centered
  const s = 0.8;
  const unit = `translate(.5 .5) scale(${+((0.5 * s) / E).toFixed(6)})`;
  const levels = 4;
  let defs = '';
  const tone = (face, depth) => lum(TONE[face] * (1 + 0.3 * depth));
  for (let d = 0; d < levels; d++) {
    const inner = d === 0 ? '' : (face) => `<use href="#L${d - 1}" transform="matrix(${M(face).map(f).join(' ')}) ${unit}"/>`;
    const face = (k) => `<polygon points="${pts(FACES2D[k].poly)}" fill="${tone(k, levels - 1 - d)}"/>${inner ? inner(k) : ''}`;
    defs += `<g id="L${d}">${face('top')}${face('left')}${face('right')}<path d="${hairD}" fill="none" stroke="${lum(HAIRLINE.lum)}" stroke-width="${f(HAIRLINE.width * E * (d === levels - 1 ? 1 : 1.6))}" stroke-linecap="round"/></g>`;
  }
  write(
    'void-droste.svg',
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-90 -103 180 206" width="180" height="206">
<title>Void</title>
<defs>${defs}</defs>
<use href="#L${levels - 1}"/>
</svg>`,
  );
}


// ---------------------------------------------------------------------------------------------------------------
// 7. Through, in vector: the V as a line inside the cube (lib/void-core.js THROUGH), seen through the dark faces.
//    Each arm is a stroke whose gradient runs from bright at the face it crosses to dim at the point in the middle;
//    stars sit at depth (the far ones blurred), and all of it is screened over the grained faces.
// ---------------------------------------------------------------------------------------------------------------
function throughSvg(name, { dark = false, outside = 0 } = {}) {
  const S = (p) => {
    const [x, y, d] = project3(p);
    return [x * E, y * E, (d + Math.sqrt(3)) / (2 * Math.sqrt(3))];
  };
  const pt = (p) => S(p).slice(0, 2).map(f).join(' ');
  // the band: the shared curve, cut into short runs so each can take the light of its depth, all heavily blurred
  // into one soft haze (wider and dimmer the deeper it runs), like the icon's band but inside the glass
  const inside = throughPath({ outside: 0, step: 0.01 }).filter((q) => q.inside);
  const chunks = [];
  const n = 14;
  for (let c = 0; c < n; c++) {
    const i0 = Math.floor((c * (inside.length - 1)) / n);
    const i1 = Math.floor(((c + 1) * (inside.length - 1)) / n);
    const seg = inside.slice(i0, i1 + 1);
    const k = seg.reduce((a, q) => a + S(q.p)[2], 0) / seg.length;
    chunks.push({ d: seg.map((q, i) => `${i ? 'L' : 'M'}${pt(q.p)}`).join(''), k });
  }
  const band = (w, blur, a) =>
    chunks.map(({ d, k }) => `<path d="${d}" fill="none" stroke="#fff" stroke-width="${f(w * (1.25 - 0.2 * k))}" stroke-linecap="round" stroke-linejoin="round" opacity="${f(a * (0.55 + 0.45 * k))}" filter="url(#${blur})"/>`).join('');
  const stars = interiorStars(700, { seed: 11 })
    .map((s) => ({ s, q: S(s.p) }))
    .sort((a, b) => a.q[2] - b.q[2]);
  const starDots = (far) =>
    stars
      .filter(({ q }) => (far ? q[2] < 0.5 : q[2] >= 0.5))
      .map(({ s, q }) => `<circle cx="${f(q[0])}" cy="${f(q[1])}" r="${f(0.22 + 0.42 * s.r * (0.6 + 0.6 * q[2]))}" fill="#fff" opacity="${f(0.75 * s.b * (0.35 + 0.65 * q[2]))}"/>`)
      .join('');
  const [ax, ay, ak] = S(ASTEROID3D.p);
  const astDeg = (ASTEROID.angle * 180) / Math.PI;
  // outside: a soft shaft leaving each face, fading out, one stroke each
  const whole = throughPath({ outside, step: 0.01 });
  const runs = outside
    ? [whole.filter((q) => !q.inside && q.s < 0.5).reverse(), whole.filter((q) => !q.inside && q.s > 0.5)]
    : [];
  const ends = [THROUGH.left, THROUGH.right];
  const shafts = runs
    .map((run, i) => {
      const pts = [ends[i], ...run.map((q) => q.p)];
      const [x0, y0] = S(pts[0]);
      const [x1, y1] = S(pts[pts.length - 1]);
      const id = `sh${i}`;
      const d = pts.map((p, j) => `${j ? 'L' : 'M'}${pt(p)}`).join('');
      return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${f(x0)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(y1)}"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".55" stop-color="#fff" stop-opacity=".18"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<path d="${d}" fill="none" stroke="url(#${id})" stroke-width="12" stroke-linecap="round" opacity=".25" filter="url(#tsoft)"/>
<path d="${d}" fill="none" stroke="url(#${id})" stroke-width="3.5" stroke-linecap="round" opacity=".5" filter="url(#tmid)"/>`;
    })
    .join('');
  const vb = outside ? '-150 -190 300 310' : dark ? '-120 -130 240 260' : '-90 -103 180 206';
  const [vbx, vby, vbw, vbh] = vb.split(' ').map(Number);
  write(
    name,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${vbw}" height="${vbh}">
<title>Void</title>
<defs>${fractalDefs('v')}
<clipPath id="thex"><path d="${hexD}"/></clipPath>
<filter id="tsoft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="5.5"/></filter>
<filter id="tmid" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.4"/></filter>
<filter id="tfar" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation=".7"/></filter>
<radialGradient id="tast">${gaussStops('#fff', 0.45)}</radialGradient>
</defs>
${dark || outside ? `<rect x="${vbx}" y="${vby}" width="${vbw}" height="${vbh}" fill="#0c0c0d"/>` : ''}
${fractalFaces('v', { painted: false })}
<g clip-path="url(#thex)" style="mix-blend-mode:screen">
<g filter="url(#tfar)">${starDots(true)}</g>
${starDots(false)}
<ellipse cx="${f(ax)}" cy="${f(ay)}" rx="5.5" ry="2.6" transform="rotate(${f(astDeg)} ${f(ax)} ${f(ay)})" fill="url(#tast)" opacity="${f(0.6 + 0.4 * ak)}"/>
${band(14, 'tsoft', 0.17)}
${band(6, 'tmid', 0.12)}
</g>
${shafts}
${hairlines(lum(HAIRLINE.lum), HAIRLINE.width * E, dark || !!outside)}
</svg>`,
  );
}
throughSvg('void-through.svg');
throughSvg('void-through-dark.svg', { dark: true });
