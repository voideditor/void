// Deterministic frame capture → video. The page must define window.__frame(t) (seconds) that renders that instant
// synchronously or returns a promise, and window.__ready = true when it can.
// node frames.mjs <path?query> <out-basename> [--w 1080] [--h 1080] [--dpr 1] [--fps 30] [--dur 8] [--selector css]
//   [--gif 540] (also write a GIF this wide) [--keep] (keep the PNG frames) [--webm]
// Writes <out>.mp4 (H.264, yuv420p, crf 18), optionally <out>.webm and <out>.gif, and <out>-poster.png (frame 0).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = process.env.BRAND_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name, def) => {
  const i = args.indexOf('--' + name);
  if (i < 0) return def;
  const v = args[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
};
const [target, outBase] = args.filter((a) => !a.startsWith('--')).filter((a, i, arr) => {
  const j = args.indexOf(a);
  return !(j > 0 && args[j - 1].startsWith('--') && !['keep', 'webm'].includes(args[j - 1].slice(2)));
});
const W = +flag('w', 1080);
const H = +flag('h', 1080);
const dpr = +flag('dpr', 1);
const fps = +flag('fps', 30);
const dur = +flag('dur', 8);
const sel = flag('selector', null);
const gifW = flag('gif', null);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain', '.woff2': 'font/woff2', '.ttf': 'font/ttf' };

const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'frames-'));
const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: dpr });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('[page]', m.text()); });
await page.route('http://void.local/**', async (route) => {
  const u = new URL(route.request().url());
  let p = path.join(ROOT, decodeURIComponent(u.pathname));
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!fs.existsSync(p)) return route.fulfill({ status: 404, body: 'not found' });
  route.fulfill({ status: 200, body: fs.readFileSync(p), headers: { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' } });
});
await page.goto('http://void.local/' + target.replace(/^\//, ''));
await page.waitForFunction(() => window.__ready === true, null, { timeout: 180000 });
const n = Math.round(fps * dur);
const t0 = Date.now();
for (let i = 0; i < n; i++) {
  await page.evaluate((t) => window.__frame(t), i / fps);
  const file = path.join(tmp, `f${String(i).padStart(5, '0')}.png`);
  if (sel) await page.locator(sel).screenshot({ path: file });
  else await page.screenshot({ path: file });
  if (i % 30 === 0) console.log(`frame ${i}/${n} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
await browser.close();
fs.mkdirSync(path.dirname(outBase), { recursive: true });
fs.copyFileSync(path.join(tmp, 'f00000.png'), `${outBase}-poster.png`);
const ff = (a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a], { stdio: 'inherit' });
ff(['-framerate', String(fps), '-i', path.join(tmp, 'f%05d.png'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'slow', '-movflags', '+faststart', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', `${outBase}.mp4`]);
if (flag('webm', false)) ff(['-framerate', String(fps), '-i', path.join(tmp, 'f%05d.png'), '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '32', '-pix_fmt', 'yuv420p', `${outBase}.webm`]);
if (gifW) {
  const pal = path.join(tmp, 'pal.png');
  ff(['-framerate', String(fps), '-i', path.join(tmp, 'f%05d.png'), '-vf', `fps=${Math.min(fps, 25)},scale=${gifW}:-1:flags=lanczos,palettegen=stats_mode=diff`, pal]);
  ff(['-framerate', String(fps), '-i', path.join(tmp, 'f%05d.png'), '-i', pal, '-lavfi', `fps=${Math.min(fps, 25)},scale=${gifW}:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=sierra2_4a`, `${outBase}.gif`]);
}
if (!flag('keep', false)) fs.rmSync(tmp, { recursive: true, force: true });
else console.log('frames kept in', tmp);
console.log('done', outBase, ((Date.now() - t0) / 1000).toFixed(1) + 's');
