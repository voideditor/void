import largeText from "../assets/void-braille.json?raw";
import smallText from "../assets/void-braille-small.json?raw";

/** The brand's Braille cube (brand/void-logo/ascii, its make-spinner.mjs): each frame's cells, their characters and grays (0-9). */
interface Loop {
  cols: number;
  fps: number;
  frames: string[];
  tones: string[];
}
const isLoop = (value: unknown): value is Loop => typeof value === "object" && value !== null && "cols" in value && "fps" in value && "frames" in value && "tones" in value;

/** A cell's dots as Braille numbers them, row by row, left then right: two wide, four tall. */
const BITS = [0x01, 0x08, 0x02, 0x10, 0x04, 0x20, 0x40, 0x80];

/** Each frame's dots, `pitch` CSS pixels apart, from the first column and row of dots any frame reaches. */
function cube(text: string, pitch: number) {
  const loop: unknown = JSON.parse(text);
  if (!isLoop(loop)) throw new Error("Not a Braille loop");
  const frames = loop.frames.map((cells, f) =>
    cells.split("").flatMap((cell, k) => {
      const bits = cell.charCodeAt(0) - 0x2800;
      const alpha = 0.25 + (0.75 * ((loop.tones[f] ?? "").charCodeAt(k) - 48)) / 9;
      return BITS.flatMap((bit, n) => (bits & bit ? [{ x: (k % loop.cols) * 2 + (n % 2), y: Math.floor(k / loop.cols) * 4 + Math.floor(n / 2), alpha }] : []));
    }),
  );
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of frames.flat()) [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
  return { frames, fps: loop.fps, pitch, left, top, width: (right - left + 1) * pitch, height: (bottom - top + 1) * pitch };
}
type Cube = ReturnType<typeof cube>;

// Large, on the opening screen: 63 by 75. Small, where an agent's at work: 13.5 by 16.5.
const LARGE = cube(largeText, 3);
const SMALL = cube(smallText, 1.5);

/** The widest a strip is drawn, in device pixels: under the largest texture any GPU takes. */
const WIDEST = 16384;

/**
 * A cube's frames side by side, each in a box of whole device pixels (`cell` by `tall` CSS pixels), its dots black, each as
 * bright as its gray: the mask its strip shows its color through. Drawn once for each screen density, as the first is shown.
 */
interface Strip {
  mask: string;
  cell: number;
  tall: number;
}
const strips = new Map<string, Strip>();

function stripOf(c: Cube, dpr: number): Strip {
  const key = `${c.width}x${c.height}@${dpr}`;
  const made = strips.get(key);
  if (made) return made;
  const scale = Math.max(1, Math.min(dpr, Math.floor(WIDEST / (c.frames.length * c.width))));
  const [cell, tall] = [Math.ceil(c.width * scale), Math.ceil(c.height * scale)];
  const canvas = document.createElement("canvas");
  canvas.width = cell * c.frames.length;
  canvas.height = tall;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn’t draw the cube");
  const radius = c.pitch * 0.36;
  c.frames.forEach((dots, f) => {
    // A frame's dots of each gray as one path: ten fills a frame, not one a dot.
    const grays = new Map<number, Path2D>();
    for (const { x, y, alpha } of dots) {
      const path = grays.get(alpha) ?? new Path2D();
      const [cx, cy] = [(x - c.left + 0.5) * c.pitch, (y - c.top + 0.5) * c.pitch];
      path.moveTo(cx + radius, cy);
      path.arc(cx, cy, radius, 0, Math.PI * 2);
      grays.set(alpha, path);
    }
    ctx.setTransform(scale, 0, 0, scale, f * cell, 0);
    for (const [alpha, path] of grays) {
      ctx.globalAlpha = alpha;
      ctx.fill(path);
    }
  });
  const strip = { mask: `url(${canvas.toDataURL("image/png")})`, cell: cell / scale, tall: tall / scale };
  strips.set(key, strip);
  return strip;
}

/** On the page's clock (its document timeline's start), as every small one is. */
function onClock(strip: Element | null) {
  for (const animation of strip?.getAnimations() ?? []) if (animation.startTime !== 0) animation.startTime = 0;
}

/**
 * A loader: the cube tumbling in round dots, in the color of what's around it; still, as the icon, for reduced motion. Its
 * frames are a strip (stripOf) the compositor moves a frame at a time past a window the cube's size, as a CSS animation in
 * steps (ui.css, .void-braille-strip): nothing the page is busy with (a long chat drawn again as a reply streams) holds a frame
 * back, and each comes on the screen's beat. The large one starts its turn as it's drawn. Small ones all turn together, by
 * the page's clock, so one drawn in another's place (the reply's activity line, its words changing) carries on the same turn,
 * never starting over.
 */
export function VoidBraille({ small = false }: { small?: boolean }) {
  const c = small ? SMALL : LARGE;
  const { mask, cell, tall } = stripOf(c, window.devicePixelRatio || 1);
  return (
    <span className="void-braille" style={{ width: c.width, height: c.height }} aria-hidden>
      <span
        ref={small ? onClock : undefined}
        onAnimationStart={small ? (e) => onClock(e.currentTarget) : undefined}
        className="void-braille-strip"
        style={{ width: cell * c.frames.length, height: tall, maskImage: mask, animationDuration: `${c.frames.length / c.fps}s`, animationTimingFunction: `steps(${c.frames.length})` }}
      />
    </span>
  );
}
