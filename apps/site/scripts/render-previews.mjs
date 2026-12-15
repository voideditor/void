// Rebuild the Organized swarms demo's cubes (previews-demo.tsx): each agent's take on the site's cube, a brand animation
// (brand/void-logo/3d) as its 8 s loop and its first frame, in public/previews.
// Requires ffmpeg, cwebp and `npm ci --prefix brand/void-logo/tools` from the repo root.
// Run: node apps/site/scripts/render-previews.mjs
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const previews = fileURLToPath(new URL('../public/previews/', import.meta.url));
// Each page, and how much of its 480 px square to keep: Stardust's galaxy and Assembly's faces stay inside 432, so their cube
// rests as large as Hypercube's inner cell, whose outer one needs all of it.
const LOOPS = [
  { name: 'stardust', page: '3d/particles.html?capture=1', crop: 432 },
  { name: 'assembly', page: '3d/assembly.html?capture=1&bg=dark', crop: 432 },
  { name: 'hypercube', page: '3d/hypercube.html?capture=1', crop: 480 },
];
// The pages' ground (#0c0c0d) taken down to black and the rest stretched to match, so the loop's ground is the page's black in
// every browser (a video's dark grays show a little lighter or darker than the page's own, by browser).
const BLACK = "lutrgb=r='clip((val-12)*255/243,0,255)':g='clip((val-12)*255/243,0,255)':b='clip((val-13)*255/242,0,255)'";
const temp = mkdtempSync(join(tmpdir(), 'void-previews-'));
try {
  for (const { name, page, crop } of LOOPS) {
    execFileSync(process.execPath, [
      join(root, 'brand/void-logo/tools/frames.mjs'), page, join(temp, name), '--w', '480', '--h', '480', '--fps', '30', '--dur', '8',
    ], { stdio: 'inherit' });
    // Shown at 240 px at most, so 432 is about its 2× size; seamless, as the pages' loops are 8 s.
    execFileSync('ffmpeg', [
      '-y', '-loglevel', 'error', '-i', join(temp, `${name}.mp4`),
      '-vf', `crop=${crop}:${crop},${BLACK},scale=432:432:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p`,
      '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'veryslow', '-crf', '24', '-movflags', '+faststart', '-an',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', join(temp, `${name}-web.mp4`),
    ], { stdio: 'inherit' });
    // Its poster from the loop's own first frame, so it's what the browser shows as the loop starts.
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(temp, `${name}-web.mp4`), '-frames:v', '1', join(temp, `${name}-first.png`)], { stdio: 'inherit' });
    execFileSync('cwebp', ['-quiet', '-q', '90', join(temp, `${name}-first.png`), '-o', join(temp, `${name}.webp`)], { stdio: 'inherit' });
    copyFileSync(join(temp, `${name}-web.mp4`), join(previews, `${name}.mp4`));
    copyFileSync(join(temp, `${name}.webp`), join(previews, `${name}.webp`));
  }
  console.log('Updated the previews demo\'s loops and their posters.');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
