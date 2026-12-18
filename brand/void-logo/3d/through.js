// The "through" versions: the icon's band as a wide, soft haze along a winding curve through the cube's volume,
// stars at depth, the asteroid as a small rock inside, all from the shared geometry in lib/void-core.js (THROUGH,
// throughPath, interiorStars, ASTEROID3D), so every concept draws the same band and the same sky. Points are
// projected on the CPU by each concept (a turning cube, flying faces, a 4D cell) and drawn here as additive light.
// Nothing is drawn outside the cube. Light from inside crosses glass on its way out; glassPath() measures how much.
import { interiorStars, throughPath, ASTEROID3D } from '../lib/void-core.js';
import { program, LIGHT, clamp, FULLSCREEN_VS } from './gl.js';

/** The shared sky: every concept takes a prefix of this list (the first n stars agree for any n). */
export const STARS = interiorStars(2400);
/** The band's curve inside the cube, sampled finely enough for a smooth haze. */
export const PATH_IN = throughPath({ outside: 0, step: 0.012 });
/** The deepest the curve sits behind the glass in the icon's pose (cube units): the band's depth scale. */
const DEEP_AT_REST = 1.34;
/**
 * The rock: at ASTEROID3D.p, heading the way the icon's smear points (down and to the right in the icon's pose,
 * with no depth component there), its tail of light trailing behind.
 */
export const ROCK = { p: ASTEROID3D.p, dir: [0.814, -0.451, -0.364], tail: ASTEROID3D.length, width: ASTEROID3D.width, radius: 0.034 };

/** Length of the ray from p toward the viewer (direction d, cube coords) that lies inside the cube [-1,1]^3. */
export function glassPath(p, d) {
  let t0 = 0;
  let t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) {
      if (p[i] < -1 || p[i] > 1) return 0;
      continue;
    }
    let a = (-1 - p[i]) / d[i];
    let b = (1 - p[i]) / d[i];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
  }
  return t1 > t0 ? t1 - t0 : 0;
}

/** The camera's +z in cube coords for a column-major local→view rotation m. */
export const towardViewer = (m) => [m[2], m[5], m[8]];
/** Local → view for a column-major 3×3. */
export const apply3 = (m, v) => [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];

const SPRITE_VS = `#version 300 es
in vec2 aCenter; in float aSize; in float aI; in float aKind; in vec4 aParam;
uniform vec2 uRes;
out vec2 vLocal; out float vSize; out float vI; flat out int vKind; out vec4 vParam;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0 - 1.0;
  int kind = int(aKind + 0.5);
  float ext = kind == 0 ? aSize * 5.0 : aParam.z + aParam.w * 1.2 + 4.0;
  vec2 p = aCenter + corner * ext;
  vLocal = corner * ext; vSize = aSize; vI = aI; vKind = kind; vParam = aParam;
  gl_Position = vec4(p / (uRes * 0.5) - 1.0, 0.0, 1.0);
}`;
const SPRITE_FS = `#version 300 es
precision highp float;
uniform vec2 uLight; uniform float uInk;
in vec2 vLocal; in float vSize; in float vI; flat in int vKind; in vec4 vParam;
out vec4 o;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  float d2 = dot(vLocal, vLocal);
  vec3 c;
  if (vKind == 0) {
    // a star: a tight core and a breath of halo
    float s = vSize;
    c = vec3(exp(-0.5 * d2 / (s * s)) + 0.05 * exp(-sqrt(d2) / (s * 2.2)));
  } else {
    // the rock: a lumpy, lit body with a soft trail of light behind it (param: dir angle, spin, radius, trail)
    float ang = vParam.x;
    vec2 dir = vec2(cos(ang), sin(ang));
    vec2 q = vec2(dot(vLocal, dir), dot(vLocal, vec2(-dir.y, dir.x)));
    float R = vParam.z;
    float trail = vParam.w;
    float behind = max(-q.x, 0.0);
    float smear = exp(-0.5 * pow(behind / (trail * 0.45), 2.0) - 0.5 * pow(max(q.x, 0.0) / (R * 0.8), 2.0) - 0.5 * pow(q.y / (R * (0.95 + behind / trail * 0.5)), 2.0));
    c = vec3(1.0, 0.97, 0.93) * smear * 0.42;
    float r = length(vLocal) / R;
    float th = atan(vLocal.y, vLocal.x);
    float lump = 1.0 + 0.16 * (vnoise(vec2(th * 2.2 + vParam.y, 3.1)) - 0.5) + 0.08 * (vnoise(vec2(th * 5.0 - vParam.y, 7.7)) - 0.5);
    float body = smoothstep(lump + 0.12, lump - 0.12, r);
    if (body > 0.0) {
      vec2 n2 = vLocal / (R * lump);
      vec3 n = normalize(vec3(n2, sqrt(max(0.0, 1.0 - dot(n2, n2)))));
      float tex = 0.75 + 0.5 * vnoise(n2 * 3.0 + vParam.y);
      float lit = 0.12 + 0.95 * max(0.0, dot(n, normalize(vec3(uLight, 0.55)))) * tex + 0.25 * pow(1.0 - n.z, 2.5);
      c = mix(c, vec3(0.7, 0.68, 0.65) * lit, body * 0.95);
    }
  }
  vec3 col = c * vI;
  if (uInk > 0.5) {
    float a = clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0);
    o = vec4(vec3(0.106, 0.102, 0.094) * a, a); // ink: the app's text color, laid over
  } else o = vec4(col, 0.0);
}`;
// the band: a line integral. Each segment adds up to three Gaussians across it, weighted by its length in 3D (in px),
// so the haze sums like light spread along the curve: even along straight runs, brighter where the curve turns
// toward us or folds over itself, and never doubled at the joints.
const LINE_FS = `#version 300 es
precision highp float;
uniform highp sampler2D uPts; // per point, rows: 0 (x, y, σ1, a1), 1 (σ2, a2, σ3, a3), 2 (3D length to the next point in px); a1 < 0 breaks
uniform int uN; uniform vec4 uBox; uniform float uInk;
out vec4 o;
const float INV_SQRT_TAU = 0.3989422804;
void main() {
  vec2 p = gl_FragCoord.xy;
  if (p.x < uBox.x || p.y < uBox.y || p.x > uBox.z || p.y > uBox.w) { o = vec4(0.0); return; }
  float sum = 0.0;
  vec4 A0 = texelFetch(uPts, ivec2(0, 0), 0);
  vec4 A1 = texelFetch(uPts, ivec2(0, 1), 0);
  float Aw = texelFetch(uPts, ivec2(0, 2), 0).x;
  for (int i = 1; i < 2048; i++) {
    if (i >= uN) break;
    vec4 B0 = texelFetch(uPts, ivec2(i, 0), 0);
    vec4 B1 = texelFetch(uPts, ivec2(i, 1), 0);
    float Bw = texelFetch(uPts, ivec2(i, 2), 0).x;
    if (A0.w >= 0.0 && B0.w >= 0.0) {
      vec2 ab = B0.xy - A0.xy, ap = p - A0.xy;
      float t = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
      vec2 d = ap - ab * t;
      float dd = dot(d, d);
      float s1 = mix(A0.z, B0.z, t), a1 = mix(A0.w, B0.w, t);
      float s2 = mix(A1.x, B1.x, t), a2 = mix(A1.y, B1.y, t);
      float s3 = mix(A1.z, B1.z, t), a3 = mix(A1.w, B1.w, t);
      float g = a1 * exp(-0.5 * dd / (s1 * s1)) / s1;
      if (a2 > 0.0) g += a2 * exp(-0.5 * dd / (s2 * s2)) / s2;
      if (a3 > 0.0) g += a3 * exp(-0.5 * dd / (s3 * s3)) / s3;
      sum += g * Aw * INV_SQRT_TAU;
    }
    A0 = B0; A1 = B1; Aw = Bw;
  }
  if (uInk > 0.5) {
    float a = clamp(sum, 0.0, 1.0);
    o = vec4(vec3(0.106, 0.102, 0.094) * a, a);
  } else o = vec4(vec3(0.97, 0.98, 1.0) * sum, 0.0);
}`;

/**
 * Additive light, drawn into whatever framebuffer is bound: sprites [{x, y, size, i, kind, param:[4]}] (px, GL
 * y-up) and strips [[{x, y, core, glow, i}, ...]] (a polyline each). kind: 0 star, 1 rock.
 * Pass { ink: true } to lay the same marks down as dark ink instead (open air over a light ground).
 */
export function makeLights(gl) {
  const sp = program(gl, SPRITE_VS, SPRITE_FS);
  const st = program(gl, FULLSCREEN_VS, LINE_FS);
  const lineTex = gl.createTexture();
  const lineVao = gl.createVertexArray();
  const spVao = gl.createVertexArray();
  const spBuf = gl.createBuffer();
  gl.bindVertexArray(spVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, spBuf);
  const SPF = 10;
  let off = 0;
  for (const [name, n] of [['aCenter', 2], ['aSize', 1], ['aI', 1], ['aKind', 1], ['aParam', 4]]) {
    const loc = gl.getAttribLocation(sp.p, name);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, n, gl.FLOAT, false, SPF * 4, off);
    gl.vertexAttribDivisor(loc, 1);
    off += n * 4;
  }
  gl.bindVertexArray(null);
  const L = LIGHT.L;
  const ll = Math.hypot(L[0], L[1]);
  const light2 = [L[0] / ll, L[1] / ll];

  /** mode.ink: darken instead of add (light drawn as ink, for open air over a light ground). */
  return (W, H, sprites, strips, mode = {}) => {
    gl.enable(gl.BLEND);
    if (mode.ink) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    else gl.blendFunc(gl.ONE, gl.ONE);
    const ink = mode.ink ? 1 : 0;
    if (strips.length) {
      // all polylines in one row, separated by break markers
      const pts = [];
      for (const strip of strips) {
        if (pts.length) pts.push(null);
        pts.push(...strip);
      }
      const n = Math.min(2048, pts.length);
      const data = new Float32Array(n * 12);
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (let i = 0; i < n; i++) {
        const q = pts[i];
        if (!q) {
          data.set([0, 0, 1, -1], i * 4);
          continue;
        }
        const g = q.g;
        data.set([q.x, q.y, Math.max(0.35, g[0][0]), g[0][1]], i * 4);
        data.set([Math.max(0.35, g[1]?.[0] ?? 1), g[1]?.[1] ?? 0, Math.max(0.35, g[2]?.[0] ?? 1), g[2]?.[1] ?? 0], (n + i) * 4);
        data.set([q.w ?? 0, 0, 0, 0], (2 * n + i) * 4);
        const r = Math.max(...g.map((e) => e[0])) * 3.5 + 2;
        x0 = Math.min(x0, q.x - r);
        y0 = Math.min(y0, q.y - r);
        x1 = Math.max(x1, q.x + r);
        y1 = Math.max(y1, q.y + r);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, lineTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, n, 3, 0, gl.RGBA, gl.FLOAT, data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.useProgram(st.p);
      gl.uniform1f(st.u.uInk, ink);
      gl.uniform1i(st.u.uPts, 0);
      gl.uniform1i(st.u.uN, n);
      gl.uniform4f(st.u.uBox, x0, y0, x1, y1);
      gl.bindVertexArray(lineVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    if (sprites.length) {
      const data = new Float32Array(sprites.length * SPF);
      sprites.forEach((s, i) => {
        data.set([s.x, s.y, s.size, s.i, s.kind, ...(s.param ?? [0, 0, 0, 0])], i * SPF);
      });
      gl.useProgram(sp.p);
      gl.uniform1f(sp.u.uInk, ink);
      gl.uniform2f(sp.u.uRes, W, H);
      gl.uniform2f(sp.u.uLight, ...light2);
      gl.bindVertexArray(spVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, spBuf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, sprites.length);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  };
}

/**
 * Builds the interior's light for one frame.
 * opts.project(p) → [xPx, yPx] (GL y-up) for a cube point; opts.dLocal: the viewer's direction in cube coords
 * (for how much glass the light crosses); opts.sigma: the glass's absorption per cube unit, for stars and the rock
 * (0 for clear); opts.k: px per cube unit; opts.stars: how many of STARS; opts.gain; opts.time (s, the twinkle,
 * period 8 s); opts.deepScale:
 * how much the band widens and dims with depth (1 inside closed glass, 0 in open air); opts.rock: false to leave it
 * out; opts.rockAt / rockDir: move it.
 */
export function interiorLights(opts) {
  const { project, dLocal, sigma = 0.9, k, stars = 1200, gain = 1, time = 0 } = opts;
  const deepScale = opts.deepScale ?? 1;
  const att = (p) => Math.exp(-sigma * glassPath(p, dLocal));
  const scale = k / 200; // star and rock sizes are tuned at the icon's scale (projected edge 327 px → 200 px per cube unit)
  const sprites = [];
  // stars at depth
  for (let i = 0; i < Math.min(stars, STARS.length); i++) {
    const s = STARS[i];
    const [x, y] = project(s.p);
    const tw = 0.86 + 0.14 * Math.sin((2 * Math.PI * (1 + (i % 3)) * time) / 8 + i * 2.39);
    const a = att(s.p);
    sprites.push({ x, y, size: ((0.5 + 0.55 * s.r) * Math.sqrt(scale) + 0.15) * (0.72 + 0.4 * Math.sqrt(a)), i: s.b * a * tw * gain * 0.95, kind: 0 });
  }
  // the band: a wide soft haze along the curve, like the icon's, about +45 (0-255) where it nears the glass and +25
  // deepest inside, and wider the deeper it runs (light scattering in the glass); no crisp core
  const strip = [];
  const P = PATH_IN;
  const bandGain = gain * (opts.band ?? 1);
  for (let i = 0; i < P.length; i++) {
    const p = P[i].p;
    const [x, y] = project(p);
    const deep = clamp(glassPath(p, dLocal) / DEEP_AT_REST) * deepScale;
    const peak = ((45 / 255) * (1 - deep) + (25 / 255) * deep) * bandGain;
    const q = P[Math.min(P.length - 1, i + 1)].p;
    const w = i < P.length - 1 ? Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) * k : 0;
    strip.push({ x, y, w, g: [[(0.046 + 0.033 * deep) * k, 0.22 * peak], [(0.101 + 0.074 * deep) * k, 0.78 * peak]] });
  }
  const strips = [strip];
  // the rock
  if (opts.rock !== false) {
    const rp = opts.rockAt ?? ROCK.p;
    const rd = opts.rockDir ?? ROCK.dir;
    const [x, y] = project(rp);
    const ahead = project(rp.map((v, j) => v + rd[j] * 0.05));
    const ang = Math.atan2(ahead[1] - y, ahead[0] - x);
    const R = ROCK.radius * k;
    const trail = ROCK.tail * k;
    sprites.push({ x, y, size: R, i: att(rp) * gain, kind: 1, param: [ang, opts.spin ?? 0, R, trail] });
  }
  return { sprites, strips };
}
