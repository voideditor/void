// Lists every file the built gallery needs, as the Artifact tool's `files` map {published path: source path}:
//   node brand/void-logo/gallery/publish-list.mjs > files.json
// Thumbnails and videos the cards show, SVG posters, and each live page with its scripts, styles and the assets
// those reference. Paths are published relative to brand/void-logo; sources are relative to the repo root.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(ROOT, '../..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const data = JSON.parse(html.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
const files = new Set();
const add = (p) => {
  const clean = path.normalize(p).replace(/^\/+/, '');
  const full = path.join(ROOT, clean);
  if (clean.startsWith('..') || !fs.existsSync(full) || !fs.statSync(full).isFile()) return;
  // terminal art with escape bytes can't be published as text; pages use escape-free copies instead
  if (/\.(ans|txt|c)$/.test(clean) && fs.readFileSync(full).includes(0x1b)) return;
  files.add(clean);
};
['gallery/thumbs/icon-original.webp', 'gallery/thumbs/icon-rebuild.webp', 'lib/void-core.js'].forEach(add);

const CODE = /\.(html|js|mjs|css)$/;
const seen = new Set();
function addPage(page) {
  const rel = page.split(/[?#]/)[0];
  if (seen.has(rel)) return;
  seen.add(rel);
  add(rel);
  const dir = path.dirname(rel);
  // the page's folder: its code (not drafts starting with _), and whatever those files point at
  for (const f of fs.readdirSync(path.join(ROOT, dir))) {
    if (f.startsWith('_') || !CODE.test(f)) continue;
    scan(path.join(dir, f));
  }
}
function scan(rel) {
  if (seen.has('scan:' + rel)) return;
  seen.add('scan:' + rel);
  add(rel);
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  for (const m of src.matchAll(/['"`(]((?:\.\.?\/)?[\w.-]+(?:\/[\w.-]+)*\.(?:js|mjs|css|png|svg|json|txt|webp|jpg|woff2|ans|c))['"`)]/g)) {
    const target = path.normalize(path.join(path.dirname(rel), m[1]));
    if (target.startsWith('..') || !fs.existsSync(path.join(ROOT, target))) continue;
    if (CODE.test(target)) scan(target);
    else add(target);
  }
}

for (const s of data.sections) {
  for (const c of s.items) {
    if (c.thumb) add(c.thumb);
    if (c.vid) add(c.vid);
    if (c.page) addPage(c.page);
  }
}

const map = {};
let bytes = 0;
const SERVED = /\.(html|css|js|mjs|json|txt|md|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|mp4|webm)$/;
for (const f of [...files].sort()) {
  const from = path.relative(REPO, path.join(ROOT, f));
  map[f] = SERVED.test(f) ? from : { from, contentType: 'text/plain' };
  bytes += fs.statSync(path.join(ROOT, f)).size;
}
console.error(`${files.size} files, ${(bytes / 1e6).toFixed(1)} MB`);
console.log(JSON.stringify(map, null, 1));
