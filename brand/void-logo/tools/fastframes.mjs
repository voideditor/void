// Like frames.mjs, but grabs frames as JPEG through CDP (optimizeForSpeed), which is several times faster
// for grainy, incompressible frames. node fastframes.mjs <path?query> <out-basename> --w --h --fps --dur [--webm] [--from N --to M]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = process.env.BRAND_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (n, d) => {
  const i = args.indexOf('--' + n);
  if (i < 0) return d;
  const v = args[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
};
const [target, outBase] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && args[i - 1] !== '--webm'));
const W = +flag('w', 1440), H = +flag('h', 900), fps = +flag('fps', 30), dur = +flag('dur', 8);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'ff-'));
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.route('http://void.local/**', (route) => {
  const u = new URL(route.request().url());
  const p = path.join(ROOT, decodeURIComponent(u.pathname));
  if (!fs.existsSync(p)) return route.fulfill({ status: 404, body: 'nf' });
  route.fulfill({ status: 200, body: fs.readFileSync(p), headers: { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' } });
});
await page.goto('http://void.local/' + target);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 180000 });
const cdp = await page.context().newCDPSession(page);
const n = Math.round(fps * dur);
const t0 = Date.now();
for (let i = 0; i < n; i++) {
  await page.evaluate((t) => window.__frame(t), i / fps);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 94, optimizeForSpeed: true });
  fs.writeFileSync(path.join(tmp, `f${String(i).padStart(5, '0')}.jpg`), Buffer.from(data, 'base64'));
  if (i % 60 === 0) console.log(`frame ${i}/${n} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
await browser.close();
const ff = (a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a], { stdio: 'inherit' });
ff(['-framerate', String(fps), '-i', path.join(tmp, 'f%05d.jpg'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'slow', '-movflags', '+faststart', `${outBase}.mp4`]);
if (flag('webm', false) && dur <= 30) ff(['-framerate', String(fps), '-i', path.join(tmp, 'f%05d.jpg'), '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '33', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1', '-tile-columns', '2', '-threads', '8', '-pix_fmt', 'yuv420p', `${outBase}.webm`]);
fs.rmSync(tmp, { recursive: true, force: true });
console.log('done', outBase, ((Date.now() - t0) / 1000).toFixed(1) + 's');
