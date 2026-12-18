// Builds the concept gallery (brand/void-logo/index.html) from each family's concepts.json:
//   node brand/void-logo/gallery/build.mjs
// Makes web-sized thumbnails (WebP) and videos (H.264, 960px) under gallery/, and inlines the manifest in the page.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FAMILIES = [
  { key: 'svg', title: 'Vector', blurb: 'The cube drawn without pixels: the faithful fractal version, a filter-free flat one, dot fields, one-color marks for UI, a favicon and lockups.', manifests: ['master', 'svg'] },
  { key: '3d', title: '3D', blurb: 'The cube as an object you can turn. Live WebGL pages that tumble and then settle back to rest, the version 2s as glass a little turned, the rest in the icon’s exact pose; drag to spin them.', manifests: ['3d', 'lab'] },
  { key: 'ascii', title: 'Characters', blurb: 'The cube in monospace: a live terminal renderer, a zero-dependency CLI, a C program shaped like the logo, and posters set in code.', manifests: ['ascii'] },
  { key: 'hero', title: 'Big screen', blurb: 'Welcome screens in the spirit of the Factory reference, built on Void’s own colors and type, with the cube bleeding off the edge.', manifests: ['hero'] },
  { key: 'renders', title: 'Renders', blurb: 'The cube as a physical object, rendered in Blender with Cycles.', manifests: ['renders'] },
];

const exists = (p) => fs.existsSync(path.join(ROOT, p));
const out = (p) => {
  const fp = path.join(ROOT, p);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  return fp;
};
const aspect = (p) => {
  if (!/\.(png|jpe?g|webp)$/i.test(p)) return 1;
  const o = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', path.join(ROOT, p)]).toString();
  return +o.match(/pixelWidth: (\d+)/)[1] / +o.match(/pixelHeight: (\d+)/)[1];
};
const newer = (src, dst) => !fs.existsSync(dst) || fs.statSync(src).mtimeMs > fs.statSync(dst).mtimeMs;

function thumb(src, key, maxW, lossless = false) {
  const ext = path.extname(src).toLowerCase();
  const dst = `gallery/thumbs/${key}.webp`;
  const sp = path.join(ROOT, src);
  if (ext === '.svg' || ext === '.gif') return src; // already light
  if (newer(sp, out(dst))) {
    const w = +execFileSync('sips', ['-g', 'pixelWidth', sp]).toString().match(/pixelWidth: (\d+)/)[1];
    execFileSync('cwebp', ['-quiet', ...(lossless ? ['-lossless'] : ['-q', '84']), '-alpha_q', '100', '-m', '6', ...(w > maxW ? ['-resize', String(maxW), '0'] : []), sp, '-o', path.join(ROOT, dst)]);
  }
  return dst;
}

function video(src, key, maxW, crf = 25) {
  const dst = `gallery/video/${key}.mp4`;
  const sp = path.join(ROOT, src);
  if (newer(sp, out(dst))) {
    try {
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', sp, '-vf', `scale='min(${maxW},iw)':-2`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', String(crf), '-preset', 'slow', '-an', '-movflags', '+faststart', path.join(ROOT, dst)], { stdio: 'pipe' });
    } catch (e) {
      fs.rmSync(path.join(ROOT, dst), { force: true });
      throw e;
    }
  }
  return dst;
}

// every concept, then each placed in its family's section (or the one its `section` names)
const placed = Object.fromEntries(FAMILIES.map((f) => [f.key, []]));
for (const fam of FAMILIES) {
  for (const m of fam.manifests) {
    const file = path.join(ROOT, m, 'concepts.json');
    if (!fs.existsSync(file)) continue;
    for (const c of JSON.parse(fs.readFileSync(file, 'utf8'))) {
      // a concept still being rendered has no poster yet: leave it out until it does
      if (!c.poster || !exists(c.poster)) {
        console.warn(`waiting on ${m}/${c.id}: no poster yet`);
        continue;
      }
      const home = c.section && placed[c.section] ? c.section : fam.key;
      const items = placed[home];
      const key = `${m}-${c.id}`;
      const wide = home === 'hero' || c.wide === true || aspect(c.poster) > 1.4;
      const item = { ...c, key, wide, family: m };
      // a file another process is still writing fails to decode: skip it this time, it is picked up on the next build
      const attempt = (fn) => {
        try {
          return fn();
        } catch {
          console.warn(`skipped ${key}: not readable yet`);
          return undefined;
        }
      };
      if (c.poster && exists(c.poster)) item.thumb = attempt(() => thumb(c.poster, key, wide ? 2000 : 1200, !!c.pixelated));
      // wide screens are mostly grain, which costs bits: a little smaller and softer keeps the page light
      if (c.video && exists(c.video)) item.vid = attempt(() => video(c.video, key, wide ? 1120 : 720, wide ? 30 : 28));
      item.files = (c.files ?? []).filter((f) => exists(f.replace(/\/$/, '')));
      if (c.page && !exists(c.page.split('?')[0])) item.page = null;
      items.push(item);
    }
  }
}
const sections = FAMILIES.filter((f) => placed[f.key].length).map((f) => ({ ...f, items: placed[f.key] }));

// the original icon and the rebuild, for the header
thumb('../../apps/desktop/build/icon.png', 'icon-original', 640);
thumb('master/png/void-icon-1024.png', 'icon-rebuild', 640);

const tpl = fs.readFileSync(path.join(ROOT, 'gallery/template.html'), 'utf8');
const data = JSON.stringify({ sections }).replace(/</g, '\\u003c');
fs.writeFileSync(path.join(ROOT, 'index.html'), tpl.replace('/*DATA*/null', data));
const n = sections.reduce((a, s) => a + s.items.length, 0);
console.log(`index.html: ${sections.length} sections, ${n} concepts`);
