import type { CSSProperties } from "react";

/** How far in from its edge a side's twinkling stars go (past the page's column they're faded, globals.css). */
const WIDTH = 720;

/** The same stars on every visit: a small seeded random (mulberry32). */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (n: number, places = 1) => Math.round(n * 10 ** places) / 10 ** places;

interface Twinkle {
  x: number;
  y: number;
  r: number;
  o: number;
  delay: number;
  length: number;
}

/**
 * The twinkling ones, among the still (public/side-stars.svg): the hero's brighter stars, drawn as it draws them (a soft
 * gaussian dot, to three sigmas), spread down the whole page (`y` a share of it), each in its own time.
 */
function twinkles(seed: number, count: number): Twinkle[] {
  const rand = seeded(seed);
  return Array.from({ length: count }, () => {
    const b = 0.35 + rand() * 0.5;
    return {
      x: round(rand() * WIDTH),
      y: round(rand() * 100, 2),
      r: round(3 * (0.5 + 1.1 * b) * 0.93, 2),
      o: round((0.12 + 1.1 * b) * 0.7, 2),
      delay: round(rand() * 6),
      length: round(3 + rand() * 4),
    };
  });
}

const LEFT = twinkles(29, 44);
const RIGHT = twinkles(47, 44);

/** A star's light, as the hero's: a gaussian to three sigmas, warm white (scripts/render-side-stars.mjs). */
function Light() {
  const stops = [
    [0, 1],
    [0.333, 0.61],
    [0.5, 0.32],
    [0.667, 0.135],
    [0.833, 0.044],
    [1, 0],
  ];
  return (
    <defs>
      <radialGradient id="side-star">
        {stops.map(([offset, opacity]) => (
          <stop key={offset} offset={offset} stopColor="#f2ede6" stopOpacity={opacity} />
        ))}
      </radialGradient>
    </defs>
  );
}

function Side({ at, stars }: { at: "left" | "right"; stars: Twinkle[] }) {
  return (
    <svg className={`side-stars-${at}`} width={WIDTH} height="100%">
      {at === "left" && <Light />}
      {stars.map(({ x, y, r, o, delay, length }, i) => (
        <circle key={i} cx={at === "left" ? x : WIDTH - x} cy={`${y}%`} r={r} style={{ "--o": o, animationDelay: `-${delay}s`, animationDuration: `${length}s` } as CSSProperties} />
      ))}
    </svg>
  );
}

/**
 * Stars down the page's sides, under the hero (page.tsx), as its sky has them, so the dark either side of the column isn't
 * empty: the still ones a tile repeated (public/side-stars.svg), and a few twinkling. Behind the page, at full strength
 * past its column and faint across it, faded in under the hero and out at the foot. Still with reduced motion.
 */
export default function SideStars() {
  return (
    <div className="side-stars" aria-hidden="true">
      <Side at="left" stars={LEFT} />
      <Side at="right" stars={RIGHT} />
    </div>
  );
}
