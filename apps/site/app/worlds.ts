/**
 * The swarms demo's worlds (previews-sims.ts), in CSS (worlds.css), as Self-steering's suns are (stars.css): no pictures,
 * no pixels drawn. Each one's surface is an SVG in its CSS background, made of gradients and noise (feTurbulence): a gas
 * giant's bands, their edges torn by the noise (feDisplacementMap) and streaked along, its storm swirling in them; seas,
 * land and cloud; rock and craters; dunes. Its surface runs twice round a strip that slides on a loop behind its round
 * window: its turn. A star's face seethes, two layers of light cells turning each its own way, in its corona.
 */

/** An SVG, `w` by `h`, stretched to its box, as a CSS url(). */
const svg = (body: string, w = 400, h = 200) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}' preserveAspectRatio='none'>${body}</svg>`)}")`;

/** Noise over a tile (feTurbulence, seamless at its edges), its first channel mapped to a color and how opaque. */
const noise = (id: string, frequency: string, octaves: number, seed: number, matrix: string) =>
  `<filter id='${id}' filterUnits='userSpaceOnUse' x='0' y='0' width='400' height='200'><feTurbulence type='fractalNoise' baseFrequency='${frequency}' numOctaves='${octaves}' seed='${seed}' stitchTiles='stitch'/><feColorMatrix values='${matrix}'/></filter>`;

/** A color (0 to 1 each) and an opacity from the noise: `gain` times it, less `cut` (a high gain, a hard edge). */
const tint = (r: number, g: number, b: number, gain: number, cut: number) => `0 0 0 0 ${r} 0 0 0 0 ${g} 0 0 0 0 ${b} ${gain} 0 0 0 ${-cut}`;

const stops = (list: [number, string][]) => list.map(([at, color]) => `<stop offset='${at}' stop-color='${color}'/>`).join("");

interface Storm {
  /** Its middle (in the 400 by 200 tile), its half width and height, its eye's color and its collar's */
  x: number;
  y: number;
  rx: number;
  ry: number;
  eye: string;
  collar: string;
}

/**
 * A gas giant: `list`'s bands, north at the top, torn along their edges by noise drawn out along them (`warp` how far), its
 * storms in them (torn as they are); over them, fine dark streaks along the bands.
 */
function giant(list: [number, string][], seed: number, warp: number, storms: Storm[]) {
  const swirls = storms
    .map(
      (s, i) =>
        `<radialGradient id='s${i}'><stop offset='0' stop-color='${s.eye}'/><stop offset='0.55' stop-color='${s.eye}' stop-opacity='0.85'/><stop offset='0.78' stop-color='${s.collar}'/><stop offset='1' stop-color='${s.collar}' stop-opacity='0'/></radialGradient>`,
    )
    .join("");
  // Keep the bands aligned to the tile, with extra color beyond the poles for the displacement filter.
  const pad = warp / 2 + 1;
  const surface = svg(
    `<defs><linearGradient id='b' gradientUnits='userSpaceOnUse' x1='0' y1='0' x2='0' y2='200'>${stops(list)}</linearGradient>${swirls}` +
      `<filter id='w' filterUnits='userSpaceOnUse' x='0' y='0' width='400' height='200'>` +
      `<feTurbulence type='fractalNoise' baseFrequency='0.012 0.07' numOctaves='4' seed='${seed}' stitchTiles='stitch' result='n'/>` +
      `<feDisplacementMap in='SourceGraphic' in2='n' scale='${warp}' xChannelSelector='R' yChannelSelector='G' result='d'/>` +
      `<feTurbulence type='fractalNoise' baseFrequency='0.02 0.5' numOctaves='3' seed='${seed + 1}' stitchTiles='stitch'/>` +
      `<feColorMatrix values='0.5 0 0 0 0.68 0.5 0 0 0 0.68 0.5 0 0 0 0.68 0 0 0 0 1'/>` +
      `<feBlend in='d' mode='multiply'/></filter></defs>` +
      `<g filter='url(#w)'><rect x='-${pad}' y='-${pad}' width='${400 + 2 * pad}' height='${200 + 2 * pad}' fill='url(#b)'/>` +
      storms.map((s, i) => `<ellipse cx='${s.x}' cy='${s.y}' rx='${s.rx}' ry='${s.ry}' fill='url(#s${i})'/>`).join("") +
      `</g>`,
  );
  return { surface, rim: true };
}

/** Rock: `list`'s tones, mottled, pitted with craters (each a dark floor in a bright rim) at `craters` (x, y, r). */
function rock(list: [number, string][], seed: number, craters: [number, number, number][]) {
  return svg(
    `<defs><linearGradient id='b' x1='0' y1='0' x2='0' y2='1'>${stops(list)}</linearGradient>` +
      noise("m", "0.03", 5, seed, tint(0, 0, 0, 2.2, 0.75)) +
      noise("l", "0.06", 3, seed + 3, tint(1, 1, 1, 2, 1.05)) +
      `<radialGradient id='c'><stop offset='0' stop-color='#000' stop-opacity='0.42'/><stop offset='0.72' stop-color='#000' stop-opacity='0.28'/><stop offset='0.86' stop-color='#fff' stop-opacity='0.32'/><stop offset='1' stop-color='#fff' stop-opacity='0'/></radialGradient></defs>` +
      `<rect width='400' height='200' fill='url(#b)'/><rect width='400' height='200' filter='url(#m)'/><rect width='400' height='200' filter='url(#l)'/>` +
      craters.map(([x, y, r]) => `<ellipse cx='${x}' cy='${y}' rx='${r}' ry='${r * 0.9}' fill='url(#c)'/>`).join(""),
  );
}

/** Seas, land in them (hard coasts, green to dry), ice at the poles, cloud over it all. */
function ocean(seed: number) {
  return svg(
    `<defs><linearGradient id='s' x1='0' y1='0' x2='0' y2='1'>${stops([
      [0, "#0b4a58"],
      [0.5, "#0a3f4f"],
      [1, "#0b4a58"],
    ])}</linearGradient>` +
      noise("d", "0.02", 4, seed + 7, tint(0.05, 0.35, 0.4, 1.8, 0.75)) +
      noise("l", "0.011", 5, seed, tint(0.36, 0.45, 0.24, 14, 7.2)) +
      noise("h", "0.03", 4, seed + 1, tint(0.62, 0.53, 0.38, 6, 3.4)) +
      noise("c", "0.016 0.034", 5, seed + 2, tint(0.97, 0.98, 1, 3.4, 1.62)) +
      `</defs><rect width='400' height='200' fill='url(#s)'/><rect width='400' height='200' filter='url(#d)'/>` +
      `<rect width='400' height='200' filter='url(#l)'/><rect width='400' height='200' filter='url(#h)' opacity='0.5'/>` +
      `<rect width='400' height='20' fill='#eef6f8'/><rect y='180' width='400' height='20' fill='#eef6f8'/>` +
      `<rect width='400' height='200' filter='url(#c)'/>`,
  );
}

/** Dunes in rose: long ridges of them, darker hollows, frost at the poles. */
function dunes(seed: number) {
  return svg(
    `<defs><linearGradient id='b' x1='0' y1='0' x2='0' y2='1'>${stops([
      [0, "#f6dbe4"],
      [0.08, "#d991aa"],
      [0.3, "#b8607e"],
      [0.5, "#c8708d"],
      [0.72, "#a85372"],
      [0.92, "#d991aa"],
      [1, "#f6dbe4"],
    ])}</linearGradient>` +
      noise("r", "0.025 0.11", 4, seed, tint(0.25, 0.05, 0.12, 2.6, 1.1)) +
      noise("g", "0.06 0.2", 3, seed + 1, tint(1, 0.86, 0.9, 2.4, 1.25)) +
      `</defs><rect width='400' height='200' fill='url(#b)'/><rect width='400' height='200' filter='url(#r)'/><rect width='400' height='200' filter='url(#g)'/>`,
  );
}

/** A world for the page: its surface (a CSS background), a day (seconds a turn), its air's color, and its kind of face. */
export interface World {
  surface: string;
  day: number;
  air: string;
  rim?: boolean;
}

/** Near-orbit's planet: Jupiter, cream zones and rust belts, its great storm in its south, a string of white ovals below it. */
export const JUPITER: World = {
  ...giant(
    [
      [0, "#5f5953"],
      [0.08, "#7e7062"],
      [0.16, "#9f8669"],
      [0.23, "#d8c19c"],
      [0.28, "#b27e55"],
      [0.33, "#ebdabd"],
      [0.375, "#c4845a"],
      [0.41, "#a4603b"],
      [0.45, "#e0c296"],
      [0.5, "#efe1c6"],
      [0.54, "#cf9564"],
      [0.58, "#a9663f"],
      [0.63, "#e7d4b4"],
      [0.67, "#c4895a"],
      [0.71, "#a3714b"],
      [0.76, "#d6c09c"],
      [0.82, "#a8906f"],
      [0.9, "#7d6f62"],
      [1, "#615a55"],
    ],
    7,
    16,
    [
      { x: 110, y: 136, rx: 22, ry: 9, eye: "#b14d33", collar: "#f1d6b4" },
      { x: 40, y: 156, rx: 6, ry: 3.4, eye: "#f4ecdf", collar: "#a98060" },
      { x: 175, y: 158, rx: 5, ry: 3, eye: "#f4ecdf", collar: "#a98060" },
      { x: 262, y: 155, rx: 6, ry: 3.4, eye: "#f4ecdf", collar: "#a98060" },
      { x: 345, y: 157, rx: 5, ry: 3, eye: "#f4ecdf", collar: "#a98060" },
    ],
  ),
  day: 40,
  air: "rgb(255 214 168 / 0.5)",
};

/** Rings' planet: Saturn's colors, pale gold zones and tan belts, bluish gray at its poles. */
export const SATURN: World = {
  ...giant(
    [
      [0, "#7f8790"],
      [0.1, "#a8a491"],
      [0.22, "#d9c9a0"],
      [0.31, "#c7ad7e"],
      [0.39, "#e7d6ad"],
      [0.46, "#d2b886"],
      [0.5, "#f0e2bd"],
      [0.56, "#ddc496"],
      [0.63, "#ead9b2"],
      [0.71, "#c9ae80"],
      [0.8, "#d8c7a0"],
      [0.9, "#a49f8e"],
      [1, "#7d848c"],
    ],
    83,
    6,
    [],
  ),
  day: 34,
  air: "rgb(255 238 205 / 0.45)",
};

/** Orbits' planets, nearest the star first (rock, seas, the orange giant, rose dunes), and the giant's moon. */
export const PLANETS: World[] = [
  {
    surface: rock(
      [
        [0, "#8c9aa8"],
        [0.5, "#7d8d9c"],
        [1, "#8c9aa8"],
      ],
      21,
      [
        [60, 70, 16],
        [140, 130, 10],
        [230, 60, 20],
        [300, 140, 12],
        [350, 80, 8],
        [100, 160, 7],
        [200, 110, 6],
      ],
    ),
    day: 26,
    air: "transparent",
  },
  { surface: ocean(31), day: 18, air: "rgb(140 215 255 / 0.75)" },
  {
    ...giant(
      [
        [0, "#6c4a33"],
        [0.15, "#b0703e"],
        [0.25, "#f0b47a"],
        [0.32, "#c4763f"],
        [0.4, "#ffd3a0"],
        [0.46, "#d0783c"],
        [0.52, "#ffe2b8"],
        [0.59, "#c96f35"],
        [0.67, "#f6be86"],
        [0.76, "#b5693a"],
        [0.86, "#d79b68"],
        [1, "#6e4a34"],
      ],
      41,
      14,
      [{ x: 260, y: 70, rx: 20, ry: 8, eye: "#b44e2a", collar: "#ffe6c4" }],
    ),
    day: 14,
    air: "rgb(255 200 150 / 0.5)",
  },
  { surface: dunes(51), day: 22, air: "rgb(255 180 210 / 0.5)" },
];
export const MOON: World = {
  surface: rock(
    [
      [0, "#8b8b90"],
      [1, "#8b8b90"],
    ],
    71,
    [
      [80, 60, 18],
      [210, 140, 14],
      [320, 70, 10],
      [150, 90, 7],
    ],
  ),
  day: 30,
  air: "transparent",
};

/** A star's two layers of light cells, as Self-steering's suns have them (stars.css): fine, and coarser. */
export const GRANULES = [
  svg(`${noise("f", "0.09", 2, 4, tint(1, 0.96, 0.85, 2.6, 0.7))}<rect width='200' height='200' filter='url(#f)'/>`, 200, 200),
  svg(`${noise("f", "0.05", 3, 11, tint(1, 0.8, 0.5, 2.4, 0.95))}<rect width='200' height='200' filter='url(#f)'/>`, 200, 200),
];

/**
 * A world's element: its round window on its sliding surface, then its shade (its night side, its limb, its air on its lit
 * side), which the page turns to its light. `r` its radius, in CSS pixels.
 */
export function worldElement(world: World, r: number) {
  const el = document.createElement("div");
  el.className = world.rim ? "pv-world pv-world-rim" : "pv-world";
  el.style.setProperty("--r", `${r}px`);
  el.style.setProperty("--surface", world.surface);
  el.style.setProperty("--day", `${world.day}s`);
  el.style.setProperty("--air", world.air);
  el.innerHTML = "<i class='pv-world-face'><i></i></i><i class='pv-world-shade'></i>";
  return el;
}

/** A star's element: its glowing ball, its two layers of cells turning each its own way, its corona. */
export function starElement(r: number) {
  const el = document.createElement("div");
  el.className = "pv-star";
  el.style.setProperty("--r", `${r}px`);
  for (const [i, cells] of GRANULES.entries()) {
    const layer = document.createElement("i");
    if (i) layer.className = "two";
    layer.style.backgroundImage = cells;
    el.append(layer);
  }
  return el;
}
