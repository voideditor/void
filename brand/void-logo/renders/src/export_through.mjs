// Writes through.json for the Blender scenes: the band through the cube (THROUGH's spline, sampled by throughPath),
// the interior stars and the asteroid, all from lib/void-core.js so the renders agree with every other concept.
// Nothing runs outside the cube: the band and its glow stay inside the glass.
//   node renders/src/export_through.mjs
// Coordinates stay in void-core's cube space ([-1, 1]^3, +Y up, +Z the icon's left face, +X its right face);
// void_scene.py maps them to Blender's axes the same way it maps FACES3D.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THROUGH, ASTEROID3D, throughPath, interiorStars } from '../../lib/void-core.js';

const here = dirname(fileURLToPath(import.meta.url));
const round = (a) => a.map((v) => Math.round(v * 1e5) / 1e5);
const path = throughPath({ outside: 0, step: 0.01 }).map((q) => ({ p: round(q.p), s: Math.round(q.s * 1e5) / 1e5, inside: q.inside }));
const stars = interiorStars(1400, { seed: 11 }).map((s) => ({ p: round(s.p), b: Math.round(s.b * 1e4) / 1e4, r: Math.round(s.r * 1e4) / 1e4 }));
const out = { through: THROUGH, asteroid: ASTEROID3D, path, stars };
writeFileSync(join(here, 'through.json'), JSON.stringify(out));
console.log(`through.json: ${path.length} path samples (${path.filter((q) => q.inside).length} inside), ${stars.length} stars`);
