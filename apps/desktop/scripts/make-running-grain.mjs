// node apps/desktop/scripts/make-running-grain.mjs
// Beacon: one clockwise orbit in 1.14s. Render it once for every session to share, one 2× dot per frame down the strip.
import { writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

const size = 16, frames = 68;
const tau = 2 * Math.PI;
let seed = 2653;
const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32);

// Soft silver grain underneath the light. Whole cycles so the grain loops as smoothly as the spot.
const waves = Array.from({ length: 24 }, (_, i) => {
  const angle = i * 2.39996;
  const turns = random() < 0.8 ? 1 : 2;
  const pitch = Math.PI * (2.1 + random() * 3.1);
  return { dx: Math.cos(angle) * pitch, dy: Math.sin(angle) * pitch, phase: tau * random(), turns };
});

// Coordinates in radii from the center. A soft highlight 58% of the way out, with a broader shadow opposite it.
function beacon(x, y, angle) {
  const u = x * Math.cos(angle) + y * Math.sin(angle);
  const v = y * Math.cos(angle) - x * Math.sin(angle);
  const light = 145 * Math.exp(-4.4 * ((u - 0.58) ** 2 + v * v));
  const shade = 38 * Math.exp(-2.5 * ((u + 0.55) ** 2 + v * v));
  let grain = 0;
  for (const w of waves) grain += Math.sin(w.dx * x + w.dy * y + w.phase + w.turns * angle);
  return light - shade + 21.4 * Math.tanh(0.235 * grain);
}

// Average 4×4 samples per pixel. Hold the mean inside the circle steady so the dot never pulses.
const pixels = Buffer.alloc((size + 1) * size * frames); // Each grayscale scanline starts with PNG filter 0.
const samples = size * 4;
for (let f = 0; f < frames; f++) {
  const tile = new Float64Array(size * size);
  let sum = 0, area = 0;
  for (let y = 0; y < samples; y++) {
    for (let x = 0; x < samples; x++) {
      const u = (x + 0.5) * 2 / samples - 1, v = (y + 0.5) * 2 / samples - 1;
      const value = beacon(u, v, tau * f / frames);
      tile[Math.floor(y / 4) * size + Math.floor(x / 4)] += value;
      if (u * u + v * v < 1) {
        sum += value;
        area++;
      }
    }
  }
  for (let i = 0; i < tile.length; i++) {
    const delta = tile[i] / 16 - sum / area;
    const row = f * size + Math.floor(i / size);
    // Mid-gray in hard-light mode leaves --running unchanged. Keep even the highlight silver, not white.
    pixels[row * (size + 1) + 1 + i % size] = Math.round(127.5 + Math.min(91, delta));
  }
}

function chunk(type, data) {
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length);
  bytes.write(type, 4);
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}
const header = Buffer.alloc(13);
header.writeUInt32BE(size);
header.writeUInt32BE(size * frames, 4);
header[8] = 8;
writeFileSync(new URL("../src/renderer/assets/running-grain.png", import.meta.url), Buffer.concat([
  Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0)),
]));
