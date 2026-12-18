// Headless Chrome for the brand folder: screenshots, and file exports from pages that define window.__export().
// node snap.mjs <path?query> [out.png] [--w 1200] [--h 800] [--dpr 1] [--wait 300] [--export outdir] [--full] [--selector css] [--transparent]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.BRAND_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name, def) => {
  const i = args.indexOf('--' + name);
  if (i < 0) return def;
  const v = args[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
};
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && !['full', 'transparent'].includes(args[i - 1].slice(2))));
const target = positional[0];
const out = positional[1];
const W = +flag('w', 1200);
const H = +flag('h', 800);
const dpr = +flag('dpr', 1);
const wait = +flag('wait', 300);
const exportDir = flag('export', null);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain', '.webp': 'image/webp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.woff2': 'font/woff2', '.ttf': 'font/ttf' };

const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: dpr });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning' || process.env.SNAP_LOG) console.log('[page]', m.type(), m.text()); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.route('http://void.local/**', async (route) => {
  const u = new URL(route.request().url());
  let p = path.join(ROOT, decodeURIComponent(u.pathname));
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!fs.existsSync(p)) return route.fulfill({ status: 404, body: 'not found ' + p });
  route.fulfill({ status: 200, body: fs.readFileSync(p), headers: { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream', 'access-control-allow-origin': '*' } });
});
const t0 = Date.now();
await page.goto('http://void.local/' + target.replace(/^\//, ''));
await page.waitForFunction(() => window.__ready === true || document.readyState === 'complete' && !('__ready' in window), null, { timeout: 120000 });
await page.waitForTimeout(wait);
if (exportDir) {
  const files = await page.evaluate(async () => (window.__export ? await window.__export() : {}));
  fs.mkdirSync(exportDir, { recursive: true });
  for (const [name, data] of Object.entries(files)) {
    const fp = path.join(exportDir, name);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    if (typeof data === 'string' && data.startsWith('data:')) fs.writeFileSync(fp, Buffer.from(data.split(',')[1], 'base64'));
    else fs.writeFileSync(fp, data);
    console.log('wrote', fp);
  }
}
if (out) {
  const sel = flag('selector', null);
  const opts = { path: out, omitBackground: !!flag('transparent', false) };
  if (sel) await page.locator(sel).screenshot(opts);
  else await page.screenshot({ ...opts, fullPage: !!flag('full', false) });
  console.log('shot', out, (Date.now() - t0) + 'ms');
}
await browser.close();
