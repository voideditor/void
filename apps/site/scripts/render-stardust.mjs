// Rebuild the footer film and its matching still after editing particles-through.html.
// Requires ffmpeg, cwebp and `npm ci --prefix brand/void-logo/tools` from the repo root.
// Run: node apps/site/scripts/render-stardust.mjs
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const marks = fileURLToPath(new URL('../public/marks/', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'void-stardust-'));
try {
  // Include a short rest at either end, so the poster handoff and replay both start on a settled cube.
  execFileSync(process.execPath, [
    join(root, 'brand/void-logo/tools/frames.mjs'),
    '3d/particles-through.html?capture=1&scale=1.44&bg=black&start=0.75&edges=inner&rock=icon',
    join(temp, 'render'), '--w', '528', '--h', '528', '--fps', '30', '--dur', String(202 / 30),
  ], { stdio: 'inherit' });
  // Supersample to the existing 2× display size and keep the cube centered in its 132 px square.
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-i', join(temp, 'render.mp4'),
    '-vf', 'scale=264:264:flags=lanczos,pad=264:276:0:6:black,crop=264:264:0:0',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'slow', '-movflags', '+faststart',
    join(temp, 'stardust.mp4'),
  ], { stdio: 'inherit' });
  // Decode the actual first frame: a lossless poster matches what the browser displays, including video compression.
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-i', join(temp, 'stardust.mp4'), '-frames:v', '1',
    join(temp, 'first-frame.png'),
  ], { stdio: 'inherit' });
  execFileSync('cwebp', ['-quiet', '-lossless', join(temp, 'first-frame.png'), '-o', join(temp, 'stardust.webp')], { stdio: 'inherit' });
  for (const file of ['stardust.mp4', 'stardust.webp']) copyFileSync(join(temp, file), join(marks, file));
  console.log('Updated the stardust film and matching poster.');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
