// The version 2 cubes: the cube as glass with the V through its middle, seen through a real perspective camera. Per
// pixel, a ray from the eye enters the cube through a near face and leaves through a far one; the far face (seen from
// inside), the far edges (dashed), the V, the near face and the near edges are laid down in that order, so the V
// reads as inside: in front of the far edges, which it hides, and behind the near ones, which cross over it. The
// glass is a faint tint with a dust of the icon's grain, brighter toward its rims. On a light ground the V and the
// stars are ink; on a dark one, light. It rests a little turned from the icon's pose (REST), so the near and far
// corners part and the box reads as a box.
import { program, FULLSCREEN_VS, faceTextureArray, FACES_GLSL, quat, ISO, LIGHT, HAIRLINE_WIDTH, clamp } from './gl.js';
import { FACES3D, throughPath, rng, distToThrough } from '../lib/void-core.js';
import { makeLights, STARS, ROCK } from './through.js';

/** At rest: the icon's pose, turned 14° about the cube's own vertical. */
export const REST = quat.mul(ISO, quat.axisAngle([0, 1, 0], (-14 * Math.PI) / 180));
/** The V, sampled for its glow (Gaussians blend smoothly, so a coarse polyline is enough). */
const PATH = throughPath({ outside: 0, step: 0.03 });

/**
 * The camera: the eye on the view's +z axis, D cube units from the cube's center, which lands at (cx, cy) px (GL
 * y-up), k px per cube unit there. project(p) → [x, y, px per cube unit at p, view z].
 */
export function camera(q, { cx, cy, k, D }) {
  const m = quat.mat3(q);
  const f = k * D;
  const view = (p) => [m[0] * p[0] + m[3] * p[1] + m[6] * p[2], m[1] * p[0] + m[4] * p[1] + m[7] * p[2], m[2] * p[0] + m[5] * p[1] + m[8] * p[2]];
  const project = (p) => {
    const v = view(p);
    const s = f / (D - v[2]);
    return [cx + v[0] * s, cy + v[1] * s, s, v[2]];
  };
  return { m, f, D, view, project };
}

const CORNERS = [];
for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) CORNERS.push([x, y, z]);
const EDGES = [];
for (let i = 0; i < 8; i++) {
  for (let j = i + 1; j < 8; j++) {
    const a = CORNERS[i];
    const b = CORNERS[j];
    if (a.filter((v, n) => v !== b[n]).length !== 1) continue;
    const axis = [0, 1, 2].find((n) => a[n] !== b[n]);
    const normals = [0, 1, 2].filter((n) => n !== axis).map((n) => [0, 1, 2].map((c) => (c === n ? a[n] : 0)));
    EDGES.push({ i, j, normals });
  }
}

const FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;
precision highp sampler3D;
uniform sampler2DArray uTex;  // the faces' layers: r is the icon's grain
uniform sampler2D uV;         // the V's light along each ray, this frame
uniform sampler3D uNeb, uProx;
uniform mat3 uRot;            // cube → view
uniform vec2 uC; uniform float uF; uniform float uD;
uniform vec3 uL; uniform float uA;
uniform vec4 uEdge[12]; uniform vec2 uEdgeW[12]; // screen segments; near and far weights
uniform float uLine, uLineFar, uDash;
uniform float uDark;
uniform vec4 uGlass;          // near tint, far tint, rim, dust
uniform float uNebula, uGlint, uTime, uSeed;
uniform vec2 uShadowC, uShadowSig; uniform float uShadowA;
uniform float uVGain, uVHide;
uniform vec3 uLight, uInk, uLineCol, uLineFarCol;
out vec4 o;
${FACES_GLSL}
const float TAU = 6.28318530718;
vec4 over(vec4 s, vec4 d) { return s + d * (1.0 - s.a); }
float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
int faceOf(vec3 p) {
  vec3 a = abs(p);
  if (a.x >= a.y && a.x >= a.z) return p.x > 0.0 ? 2 : 4;
  if (a.y >= a.z) return p.y > 0.0 ? 0 : 5;
  return p.z > 0.0 ? 1 : 3;
}
// one face of the glass at p: x its light (or ink), y how much of it is dust
vec2 glass(int f, vec3 p, vec3 rdv, float tint) {
  vec3 n = uRot * FACE_N[f];
  float tone = (uA + dot(uL, n)) / 75.0; // the icon's tones as shares of the brightest face (0.44, 0.67, 1)
  vec2 uv = vec2(dot(p - FACE_O[f], FACE_U[f]), dot(p - FACE_O[f], FACE_V[f])) * 0.5;
  float z = (texture(uTex, vec3(uv, float(f))).r * 255.0 - 128.0) / 32.0;
  float e = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  float rim = exp(-e / 0.04);
  float dust = smoothstep(1.5, 2.9, z);
  float cosI = abs(dot(n, rdv));
  float fres = pow(1.0 - cosI, 5.0);
  float shade = uDark > 0.5 ? tone : 1.25 - 0.55 * tone; // light ground: the icon's darkest face gets the most tint
  return vec2(tint * shade * (1.0 + uGlass.z * rim) + 0.16 * fres, uGlass.w * dust * (0.6 + 0.4 * shade));
}
float segDist(vec2 p, vec2 a, vec2 b, out float h) {
  vec2 pa = p - a, ba = b - a;
  h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-9), 0.0, 1.0);
  return length(pa - ba * h);
}
void main() {
  vec2 px = gl_FragCoord.xy;
  vec4 res = vec4(0.0);
  if (uShadowA > 0.0) {
    vec2 q = (px - uShadowC) / uShadowSig;
    res = vec4(0.0, 0.0, 0.0, uShadowA * exp(-0.5 * dot(q, q)));
  }
  // the edges, in screen space: near ones solid, far ones dashed
  float nearL = 0.0, farL = 0.0;
  for (int i = 0; i < 12; i++) {
    float h;
    float d = segDist(px, uEdge[i].xy, uEdge[i].zw, h);
    if (uEdgeW[i].x > 0.0) nearL = max(nearL, uEdgeW[i].x * clamp(0.5 * uLine - d + 0.5, 0.0, 1.0));
    if (uEdgeW[i].y > 0.0) {
      float u = fract(h * length(uEdge[i].zw - uEdge[i].xy) / uDash);
      float dash = smoothstep(0.0, 0.06, u) * (1.0 - smoothstep(0.52, 0.58, u));
      farL = max(farL, uEdgeW[i].y * dash * clamp(0.5 * uLineFar - d + 0.5, 0.0, 1.0));
    }
  }
  float tau = texelFetch(uV, ivec2(px), 0).r; // the V's light along this ray
  float behindV = exp(-uVHide * tau);         // what the V lets through from behind it

  vec3 rov = vec3(0.0, 0.0, uD);
  vec3 rdv = normalize(vec3((px - uC) / uF, -1.0));
  mat3 toLocal = transpose(uRot);
  vec3 ro = toLocal * rov, rd = toLocal * rdv;
  vec3 inv = 1.0 / rd;
  vec3 ta = (-1.0 - ro) * inv, tb = (1.0 - ro) * inv;
  vec3 tmin = min(ta, tb), tmax = max(ta, tb);
  float t0 = max(max(tmin.x, tmin.y), tmin.z);
  float t1 = min(min(tmax.x, tmax.y), tmax.z);
  bool hit = t1 > t0;
  vec3 p0 = ro + rd * t0, p1 = ro + rd * t1;

  // the far face, seen from inside, and the far edges, both behind the V
  if (hit) {
    vec2 g = glass(faceOf(p1), p1, rdv, uGlass.y);
    float a = (g.x + 0.5 * g.y) * behindV;
    res = uDark > 0.5 ? res + vec4(uLight * a, 0.0) : over(vec4(uInk * a, a), res);
  }
  float af = farL * behindV;
  res = over(vec4(uLineFarCol * af, af), res);

  // the nebula inside (Window): emission, gathered about the V, marched with a per-pixel jitter
  if (hit && uNebula > 0.0) {
    float neb = 0.0, glow = 0.0;
    float jit = hash13(vec3(px, uSeed));
    const int NS = 22;
    float dt = (t1 - t0) / float(NS);
    vec3 drift = 0.12 * vec3(cos(TAU * uTime / 8.0), sin(TAU * uTime / 8.0), 0.0);
    for (int i = 0; i < NS; i++) {
      vec3 p = ro + rd * (t0 + (float(i) + jit) * dt);
      float d = smoothstep(0.42, 0.85, texture(uNeb, p * 0.33 + drift + 0.5).r);
      neb += d * d * dt;
      glow += texture(uProx, p * 0.5 + 0.5).r * d * dt;
    }
    float a = uNebula * (neb * 0.05 + glow * 0.16);
    res = uDark > 0.5 ? res + vec4(uLight * a, 0.0) : over(vec4(uInk * a * 0.6, a * 0.6), res);
  }

  // the V: light, or ink; where it turns toward the eye and piles up, it rolls off short of full white
  float v = 0.9 * (1.0 - exp(-uVGain * tau));
  res = uDark > 0.5 ? res + vec4(uLight * v, 0.0) : over(vec4(uInk * v, v), res);

  // the near face over it all, then the near edges
  if (hit) {
    vec2 g = glass(faceOf(p0), p0, rdv, uGlass.x);
    float a = g.x + g.y;
    if (uGlint > 0.0) {
      // a softbox up and to the left, in front: its reflection slides across the glass as the cube turns
      vec3 n = uRot * FACE_N[faceOf(p0)];
      vec3 pv = uRot * p0;
      vec3 rr = reflect(rdv, n);
      vec3 boxC = vec3(-2.6, 3.4, 5.0);
      vec3 boxN = normalize(-boxC);
      float den = dot(rr, boxN);
      if (den < -1e-3) {
        float th = dot(boxC - pv, boxN) / den;
        if (th > 0.0) {
          vec3 hp = pv + rr * th - boxC;
          vec3 bx = normalize(cross(boxN, vec3(0.0, 1.0, 0.0)));
          vec3 by = cross(bx, boxN);
          vec2 q = vec2(dot(hp, bx), dot(hp, by)) / vec2(2.4, 1.1);
          a += uGlint * smoothstep(1.0, 0.55, abs(q.x)) * smoothstep(1.0, 0.4, abs(q.y)) * 0.2;
        }
      }
    }
    res = uDark > 0.5 ? res + vec4(uLight * a, 0.0) : over(vec4(uInk * a, a), res);
  }
  res = over(vec4(uLineCol * nearL, nearL), res);
  o = res;
}`;

/** The nebula's noise and the V's neighborhood (the nebula gathers along it), as in Window. */
function volumes(gl) {
  const N = 64;
  const rand = rng(11);
  const lat = (G) => {
    const a = new Float32Array(G * G * G);
    for (let i = 0; i < a.length; i++) a[i] = rand();
    return a;
  };
  const neb = new Float32Array(N * N * N);
  let amp = 1;
  let tot = 0;
  for (const G of [4, 8, 16, 32]) {
    const L = lat(G);
    for (let z = 0; z < N; z++) {
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          const fx = (x / N) * G, fy = (y / N) * G, fz = (z / N) * G;
          const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
          const tx = fx - ix, ty = fy - iy, tz = fz - iz;
          const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty), sz = tz * tz * (3 - 2 * tz);
          const g = (i, j, k) => L[((iz + k) % G) * G * G + ((iy + j) % G) * G + ((ix + i) % G)];
          const c0 = g(0, 0, 0) + (g(1, 0, 0) - g(0, 0, 0)) * sx;
          const c1 = g(0, 1, 0) + (g(1, 1, 0) - g(0, 1, 0)) * sx;
          const c2 = g(0, 0, 1) + (g(1, 0, 1) - g(0, 0, 1)) * sx;
          const c3 = g(0, 1, 1) + (g(1, 1, 1) - g(0, 1, 1)) * sx;
          const e0 = c0 + (c1 - c0) * sy;
          const e1 = c2 + (c3 - c2) * sy;
          neb[(z * N + y) * N + x] += amp * (e0 + (e1 - e0) * sz);
        }
      }
    }
    tot += amp;
    amp *= 0.5;
  }
  const M = 32;
  const prox = new Uint8Array(M * M * M);
  for (let z = 0; z < M; z++) {
    for (let y = 0; y < M; y++) {
      for (let x = 0; x < M; x++) {
        const dd = distToThrough([((x + 0.5) / M) * 2 - 1, ((y + 0.5) / M) * 2 - 1, ((z + 0.5) / M) * 2 - 1]);
        prox[(z * M + y) * M + x] = 255 * Math.exp(-(dd * dd) / (2 * 0.22 * 0.22));
      }
    }
  }
  const nebU8 = new Uint8Array(N * N * N);
  for (let i = 0; i < neb.length; i++) nebU8[i] = clamp(neb[i] / tot) * 255;
  const mk = (data, n, wrap) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, n, n, n, 0, gl.RED, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, wrap);
    return t;
  };
  return { neb: mk(nebU8, N, gl.REPEAT), prox: mk(prox, M, gl.CLAMP_TO_EDGE) };
}

/**
 * The glass cube. opts.nebula: build Window's nebula. draw(s) renders into the bound framebuffer (premultiplied,
 * over a transparent canvas): s.q (cube → view), s.W, s.H, s.cx, s.cy (px, GL y-up), s.k (px per cube unit at the
 * center), s.D (the eye's distance, cube units), s.dark, s.t (seconds, for the stars' twinkle and the nebula's drift),
 * s.seed, and the look: glass [near tint, far tint, rim, dust], v (the V's gain), stars (how many), starGain,
 * nebula (0 off), glint, rock ({ at, dir, spin } or false), shadow (true on a light ground).
 */
export function createGlassCube(gl, opts = {}) {
  gl.getExtension('EXT_color_buffer_float');
  gl.getExtension('EXT_color_buffer_half_float');
  const prog = program(gl, FULLSCREEN_VS, FS);
  const tex = faceTextureArray(gl, 1024);
  const vols = opts.nebula ? volumes(gl) : null;
  // without a nebula, the 3D samplers still need 3D textures on their own units
  const none3d = (() => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, 1, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(1));
    return t;
  })();
  const lights = makeLights(gl);
  const vao = gl.createVertexArray();
  let vt = null;
  const vTarget = (W, H) => {
    if (vt && vt.W === W && vt.H === H) return vt;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, W, H, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    vt = { W, H, t, fb };
    return vt;
  };

  function draw(s) {
    const { W, H, dark } = s;
    const cam = camera(s.q, s);
    const back = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const edgePx = s.k * Math.sqrt(8 / 3); // a projected edge at the center's depth, as in the icon

    // the V's light along each ray: a line integral of Gaussians across the curve, wider and dimmer deeper in,
    // denser where the curve turns toward the eye
    const strip = PATH.map((q, i) => {
      const [x, y, sc, vz] = cam.project(q.p);
      const near = clamp(0.5 + vz / (2 * Math.sqrt(3)));
      const nx = PATH[Math.min(PATH.length - 1, i + 1)].p;
      const w = i < PATH.length - 1 ? Math.hypot(nx[0] - q.p[0], nx[1] - q.p[1], nx[2] - q.p[2]) * sc : 0;
      const a = 0.62 + 0.38 * near;
      return { x, y, w, g: [[(0.034 + 0.012 * (1 - near)) * sc, 0.6 * a], [(0.085 + 0.035 * (1 - near)) * sc, 0.36 * a]] };
    });
    const V = vTarget(W, H);
    gl.bindFramebuffer(gl.FRAMEBUFFER, V.fb);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    lights(W, H, [], [strip]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, back);
    gl.viewport(0, 0, W, H);

    // the edges: near where either face turns toward the eye, far where both turn away
    const vis = (n) => {
      const nv = cam.view(n);
      const x = nv[2] - 1 / s.D; // the eye sees a face's outside when it is on the outer side of its plane
      const t = clamp((x + 0.02) / 0.1);
      return t * t * (3 - 2 * t);
    };
    const seg = new Float32Array(48);
    const ew = new Float32Array(24);
    EDGES.forEach((e, i) => {
      const a = cam.project(CORNERS[e.i]);
      const b = cam.project(CORNERS[e.j]);
      seg.set([a[0], a[1], b[0], b[1]], i * 4);
      const [fa, fb] = e.normals.map(vis);
      ew.set([1 - (1 - fa) * (1 - fb), (1 - fa) * (1 - fb)], i * 2);
    });
    // the floor's shadow (light grounds): breathes with the cube's footprint
    let ext = 0;
    for (const c of CORNERS) ext = Math.max(ext, Math.abs(cam.view(c)[0]));
    const fp = ext / Math.SQRT2;

    const ink = dark ? [0, 0, 0] : [0.16, 0.15, 0.14];
    const u = prog.u;
    gl.useProgram(prog.p);
    gl.uniformMatrix3fv(u.uRot, false, cam.m);
    gl.uniform2f(u.uC, s.cx, s.cy);
    gl.uniform1f(u.uF, cam.f);
    gl.uniform1f(u.uD, s.D);
    gl.uniform3f(u.uL, ...LIGHT.L);
    gl.uniform1f(u.uA, LIGHT.A);
    gl.uniform4fv(u.uEdge, seg);
    gl.uniform2fv(u.uEdgeW, ew);
    gl.uniform1f(u.uLine, Math.max(1.2, HAIRLINE_WIDTH * edgePx * 1.15));
    gl.uniform1f(u.uLineFar, Math.max(1, HAIRLINE_WIDTH * edgePx * 0.95));
    gl.uniform1f(u.uDash, Math.max(6, 0.042 * edgePx));
    gl.uniform1f(u.uDark, dark ? 1 : 0);
    gl.uniform4fv(u.uGlass, s.glass ?? [0.1, 0.06, 1.2, 0.35]);
    gl.uniform1f(u.uNebula, vols ? s.nebula ?? 1 : 0);
    gl.uniform1f(u.uGlint, s.glint ?? 0);
    gl.uniform1f(u.uTime, s.t ?? 0);
    gl.uniform1f(u.uSeed, s.seed ?? 0);
    gl.uniform2f(u.uShadowC, s.cx, s.cy - 1.074 * edgePx * 1.04);
    gl.uniform2f(u.uShadowSig, 0.245 * edgePx * fp, 0.09 * edgePx * (0.85 + 0.15 * fp));
    gl.uniform1f(u.uShadowA, s.shadow ? 0.2 / Math.sqrt(fp) : 0);
    gl.uniform1f(u.uVGain, s.v ?? 1.6);
    gl.uniform1f(u.uVHide, 3.5);
    gl.uniform3fv(u.uLight, [0.97, 0.98, 1.0]);
    gl.uniform3fv(u.uInk, ink);
    gl.uniform3fv(u.uLineCol, dark ? [0.92, 0.91, 0.89] : [0.2, 0.19, 0.17]);
    gl.uniform3fv(u.uLineFarCol, dark ? [0.62, 0.6, 0.57] : [0.36, 0.34, 0.31]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.uniform1i(u.uTex, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, V.t);
    gl.uniform1i(u.uV, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D, vols ? vols.neb : none3d);
    gl.uniform1i(u.uNeb, 2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_3D, vols ? vols.prox : none3d);
    gl.uniform1i(u.uProx, 3);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(vao);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    // the stars and the rock inside: light on dark, ink on light; nearer ones larger and brighter
    const sprites = [];
    const n = Math.min(s.stars ?? 900, STARS.length);
    const t = s.t ?? 0;
    for (let i = 0; i < n; i++) {
      const st = STARS[i];
      const [x, y, sc, vz] = cam.project(st.p);
      const near = clamp(0.5 + vz / (2 * Math.sqrt(3)));
      const tw = 0.86 + 0.14 * Math.sin((2 * Math.PI * (1 + (i % 3)) * t) / 8 + i * 2.39);
      sprites.push({ x, y, size: ((0.5 + 0.55 * st.r) * Math.sqrt(sc / 200) + 0.15) * (0.75 + 0.5 * near), i: st.b * tw * (s.starGain ?? 1) * (0.45 + 0.55 * near), kind: 0 });
    }
    if (s.rock !== false) {
      const r = s.rock ?? {};
      const at = r.at ?? ROCK.p;
      const dir = r.dir ?? ROCK.dir;
      const [x, y, sc] = cam.project(at);
      const ahead = cam.project(at.map((c, j) => c + dir[j] * 0.05));
      sprites.push({ x, y, size: ROCK.radius * sc, i: 1, kind: 1, param: [Math.atan2(ahead[1] - y, ahead[0] - x), r.spin ?? 0, ROCK.radius * sc, ROCK.tail * sc] });
    }
    lights(W, H, sprites, [], { ink: !dark });
  }
  return { draw };
}
