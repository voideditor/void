// A copy of brand/void-logo/hero/gl-cube.js, for the site's hero (monolith.js); keep the two in step.
// The Void cube in WebGL2, for the hero screens that move. Same look as void-core's 2D drawing, worked out per
// pixel: each face's tone comes from a light that reproduces the icon's tones (top 33, left 75, right 50) in the
// iso pose; the band and asteroid come from void-core's fields; the grain is fractal value noise in the face's own
// coordinates (each face its own seed), with octaves finer than a pixel faded out; sparse stars show at large sizes.
// Only edges between two visible faces get the hairline, as in the icon; the silhouette can get one too.
import { FACES3D, bandField, asteroidField, BAND_LUM, GRAIN, ASTEROID, THROUGH, ASTEROID3D, throughPath, interiorStars } from './void-core.js';

export const FACE_ORDER = ['top', 'left', 'right', 'back', 'rear', 'bottom'];
/** In the iso pose (camera toward (1,1,1)), this light gives the icon's face tones: ambient 20 + 64·max(0, n·L). */
export const ICON_LIGHT = norm([0.469, 0.203, 0.859]);

const VS = `#version 300 es
in vec3 aPos;
in vec2 aUV;
in float aFace;
uniform mat4 uMVP;
out vec2 vUV;
out vec3 vPos;
flat out int vFace;
void main() {
  vUV = aUV;
  vPos = aPos;
  vFace = int(aFace + 0.5);
  gl_Position = uMVP * vec4(aPos, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
in vec2 vUV;
in vec3 vPos;               // in the cube's own coordinates, [-1,1]^3
flat in int vFace;
uniform sampler2DArray uLayers; // r: band 0..1, g: asteroid light / 200
uniform float uTone[6];
uniform vec4 uEdge[6];      // hairline weight for edges u=0, u=1, v=0, v=1
uniform vec4 uOutline[6];   // silhouette weight, same order
uniform float uHair;        // hairline width, in face widths
uniform float uHairPx;      // and at least this wide, in pixels (a line as thin wherever it is)
uniform float uHairLum;
uniform float uGrain;
uniform float uCells;       // grain cells per face width
uniform float uStars;
uniform float uBand;
uniform float uAst;
uniform float uGain;        // overall light (1 = the icon)
uniform vec3 uTint;
uniform uint uSeed;
uniform float uLinesOnly;   // 1: draw just the hairlines, as coverage in alpha, for overlaying
uniform vec3 uLineColor;
uniform vec2 uLineFade;     // lines-only: fade in across this span of window x (device px)
uniform float uSoft;        // 1: soft edges in place of hairlines: a fine core and a glow into the face, caught by the light
uniform float uSoftW;       // soft edges: the glow's width, in face widths
uniform vec3 uGlint;        // soft edges: where the light catches them most (cube coordinates)
uniform float uGlintR;      // soft edges: how far along them from there it reaches (cube units)
out vec4 outColor;

uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float h1(ivec2 p, uint seed) {
  return float(pcg(uint(p.x) * 1597334677u ^ pcg(uint(p.y) ^ seed))) * (1.0 / 4294967295.0);
}
float gauss(ivec2 p, uint seed) {
  float a = max(1e-7, h1(p, seed));
  float b = h1(p, seed + 0x9e3779b9u);
  return sqrt(-2.0 * log(a)) * cos(6.2831853 * b);
}
float vnoise(vec2 x, uint seed) {
  vec2 i = floor(x);
  vec2 f = x - i;
  vec2 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  ivec2 c = ivec2(i) + 4096;
  float a = gauss(c, seed), b = gauss(c + ivec2(1, 0), seed), d = gauss(c + ivec2(0, 1), seed), e = gauss(c + ivec2(1, 1), seed);
  return mix(mix(a, b, w.x), mix(d, e, w.x), w.y) / 0.7836;
}

void main() {
  int f = vFace;
  vec2 uv = vUV;
  vec2 gu = vec2(dFdx(uv.x), dFdy(uv.x));
  vec2 gv = vec2(dFdx(uv.y), dFdy(uv.y));
  float pu = max(length(gu), 1e-6); // face widths per pixel, across u
  float pv = max(length(gv), 1e-6);
  float pmax = max(pu, pv);
  float pavg = sqrt(pu * pv); // footprint for the grain: steady under perspective and at grazing angles

  vec4 L = texture(uLayers, vec3(uv, float(f)));
  float band = L.r * uBand;
  float ast = L.g * 200.0 * uAst;
  float tone = uTone[f];

  // fractal grain: octaves at uCells, 2x, 4x, 8x; each fades out as its cells shrink below a pixel,
  // and the whole speckle quiets as it averages away (what a downsample would do)
  uint seed = uSeed + uint(f) * 7919u;
  float n = 0.0, var = 0.0, amp = 1.0, cells = uCells;
  for (int o = 0; o < 4; o++) {
    float k = 1.0 - smoothstep(0.3, 1.5, cells * pavg);
    if (k > 0.0) {
      n += amp * k * vnoise(uv * cells, seed + uint(o) * 1013u);
      var += amp * amp * k * k;
    }
    amp *= 0.5;
    cells *= 2.0;
  }
  n = var > 1e-6 ? n / sqrt(var) : 0.0;
  n *= clamp(1.0 - 0.6 * smoothstep(0.5, 2.0, uCells * pavg), 0.3, 1.0);
  float s = ${GRAIN.shape.toFixed(3)};
  float z = (exp(s * n - s * s * 0.5) - 1.0) / sqrt(exp(s * s) - 1.0);
  float astMask = min(1.0, ast / ${(ASTEROID.body.lum + ASTEROID.head.lum * 0.6).toFixed(1)});
  float lum = tone + ${BAND_LUM.toFixed(1)} * band + ast
            + uGrain * (${GRAIN.add.toFixed(1)} + ${GRAIN.mul.toFixed(3)} * (tone + 0.5 * ${BAND_LUM.toFixed(1)} * band)) * z * (1.0 - 0.82 * astMask);

  // stars: one candidate per cell of a 56×56 grid, power-law bright, never thinner than a pixel
  if (uStars > 0.0) {
    vec2 g = uv * 56.0;
    ivec2 c0 = ivec2(floor(g)) + 4096;
    float st = 0.0;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      ivec2 c = c0 + ivec2(i, j);
      uint ss = seed ^ 0x51ed27u;
      if (h1(c, ss) > 0.55) continue;
      vec2 p = vec2(c - 4096) + vec2(h1(c, ss + 1u), h1(c, ss + 2u));
      float b = pow(h1(c, ss + 3u), 6.0);
      float r = (0.0007 + 0.0021 * pow(h1(c, ss + 4u), 3.0)) * 56.0; // in cells
      vec2 d = (g - p) / 56.0;
      float dpx = length(vec2(dot(d, vec2(1.0, 0.0)) / pu, dot(d, vec2(0.0, 1.0)) / pv));
      float rpx = r / 56.0 / pmax;
      float rr = max(rpx, 0.62);
      st += (18.0 + 230.0 * b) * min(1.0, (rpx * rpx) / (rr * rr)) * exp(-dpx * dpx / (2.0 * rr * rr));
    }
    lum += uStars * st;
  }

  lum *= uGain;
  // the same light without its grain (or stars), for under soft edges
  float plain = (tone + ${BAND_LUM.toFixed(1)} * band + ast) * uGain;

  // hairlines: each face draws its half of a shared edge; the silhouette gets the outline weight
  vec4 dist = vec4(uv.x / pu, (1.0 - uv.x) / pu, uv.y / pv, (1.0 - uv.y) / pv); // px to each edge
  vec4 hw = max(vec4(0.5 * uHair) / vec4(pu, pu, pv, pv), vec4(max(0.48, 0.5 * uHairPx)));
  vec4 cov = clamp(hw - dist + 0.5, 0.0, 1.0);
  vec4 wgt = max(uEdge[f], uOutline[f]);
  if (uSoft > 0.5 && uLinesOnly < 0.5) {
    // soft edges, as a bevel catching light: a fine core and a glow falling off into the face, brightest where the light
    // catches them (uGlint) and fading along them from there, so no edge is one flat line
    // (dist is a little under 0 on pixels the edge only partly covers, which multisampling shades from outside the face:
    // at 0 there, as pow() of a negative is undefined and would flicker as the edge moves across pixels)
    vec4 gw = max(vec4(uSoftW) / vec4(pu, pu, pv, pv), vec4(1.0));
    vec4 dd = max(dist, vec4(0.0));
    float g = length(vPos - uGlint) / uGlintR;
    float lit = exp(-g * g);
    vec4 prof = (0.04 + 0.2 * lit) * clamp(vec4(0.5) - dd + 0.5, 0.0, 1.0) + (0.1 + 0.55 * lit) * exp(-pow(dd / gw, vec4(1.4)));
    float e = max(max(prof.x * wgt.x, prof.y * wgt.y), max(prof.z * wgt.z, prof.w * wgt.w));
    // the grain smoothed away under the glow, so the edge stays steady as the grain drifts past it
    lum = mix(lum, plain, clamp(e * 1.6, 0.0, 0.85));
    lum = mix(lum, uHairLum, clamp(e, 0.0, 1.0));
    outColor = vec4(clamp(lum / 255.0 * uTint, 0.0, 1.0), 1.0);
    return;
  }
  float line = max(max(cov.x * wgt.x, cov.y * wgt.y), max(cov.z * wgt.z, cov.w * wgt.w));
  if (uLinesOnly > 0.5) {
    float fx = uLineFade.y > uLineFade.x ? smoothstep(uLineFade.x, uLineFade.y, gl_FragCoord.x) : 1.0;
    outColor = vec4(uLineColor, line * fx);
    return;
  }
  lum = mix(lum, uHairLum, line * 0.92);

  outColor = vec4(clamp(lum / 255.0 * uTint, 0.0, 1.0), 1.0);
}`;

function norm(v) {
  const l = Math.hypot(...v);
  return v.map((x) => x / l);
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** 3×3 rotation (row-major arrays) helpers. */
export function axisAngle(axis, angle) {
  const [x, y, z] = norm(axis);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [
    [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
  ];
}
export function mul3(a, b) {
  return a.map((row) => [0, 1, 2].map((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));
}
export const apply3 = (m, v) => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];
export const I3 = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/** Column-major 4×4 helpers. */
function mat4Mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
function model4(R) {
  return new Float32Array([R[0][0], R[1][0], R[2][0], 0, R[0][1], R[1][1], R[2][1], 0, R[0][2], R[1][2], R[2][2], 0, 0, 0, 0, 1]);
}
function lookAt(eye, target, up) {
  const zb = norm(eye.map((e, i) => e - target[i])); // back
  const xr = norm(cross(up, zb));
  const yu = cross(zb, xr);
  return new Float32Array([xr[0], yu[0], zb[0], 0, xr[1], yu[1], zb[1], 0, xr[2], yu[2], zb[2], 0, -dot(xr, eye), -dot(yu, eye), -dot(zb, eye), 1]);
}
function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
}

/** The iso camera's axes: looking from (1,1,1) at the origin, +Y up. */
export const ISO_CAM = (() => {
  const back = norm([1, 1, 1]);
  const right = norm(cross([0, 1, 0], back));
  const up = cross(back, right);
  return { back, right, up };
})();

/**
 * The cube, its faces (`faces`, of FACE_ORDER) drawn by draw(). `layers`: whether its faces' band and asteroid are made, as
 * textures (layerSize square): measuring every texel against the band's curve takes a sixth of a second on the page's thread
 * for six faces, so not where they're never lit (drawn with no band or asteroid, or no light).
 */
export function createCube(gl, { layerSize = 256, faces = FACE_ORDER, layers = true } = {}) {
  const prog = program(gl, VS, FS);
  const loc = (n) => gl.getUniformLocation(prog, n);
  const U = {};
  for (const n of ['uMVP', 'uLayers', 'uHair', 'uHairLum', 'uGrain', 'uCells', 'uStars', 'uBand', 'uAst', 'uGain', 'uTint', 'uSeed', 'uLinesOnly', 'uLineColor', 'uLineFade', 'uSoft', 'uSoftW', 'uGlint', 'uGlintR', 'uHairPx']) U[n] = loc(n);
  U.uTone = loc('uTone[0]');
  U.uEdge = loc('uEdge[0]');
  U.uOutline = loc('uOutline[0]');

  // geometry: six quads, each with its face's uv frame from FACES3D (cube [-1,1]^3)
  const verts = [];
  FACE_ORDER.forEach((name, fi) => {
    if (!faces.includes(name)) return;
    const { O, U: Uv, V } = FACES3D[name];
    const P = (u, v) => [O[0] + 2 * u * Uv[0] + 2 * v * V[0], O[1] + 2 * u * Uv[1] + 2 * v * V[1], O[2] + 2 * u * Uv[2] + 2 * v * V[2]];
    const quad = [
      [0, 0],
      [0, 1],
      [1, 1],
      [0, 0],
      [1, 1],
      [1, 0],
    ];
    // wind counter-clockwise as seen from outside (cross(U,V) = -n, so (0,0)->(0,1)->(1,1) is CCW from outside)
    for (const [u, v] of quad) verts.push(...P(u, v), u, v, fi);
  });
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
  const stride = 6 * 4;
  for (const [name, size, off] of [
    ['aPos', 3, 0],
    ['aUV', 2, 12],
    ['aFace', 1, 20],
  ]) {
    const l = gl.getAttribLocation(prog, name);
    gl.enableVertexAttribArray(l);
    gl.vertexAttribPointer(l, size, gl.FLOAT, false, stride, off);
  }
  gl.bindVertexArray(null);

  // band + asteroid, 6 layers: made for the faces drawn (the others have no geometry, so nothing reads theirs), and blank, a
  // texel each, without `layers`
  const N = layers ? layerSize : 1;
  const data = new Uint8Array(N * N * 4 * 6);
  FACE_ORDER.forEach((name, fi) => {
    if (!layers || !faces.includes(name)) return;
    const b = bandField(name, N);
    const a = asteroidField(name, N);
    for (let i = 0; i < N * N; i++) {
      const o = (fi * N * N + i) * 4;
      data[o] = Math.min(255, b[i] * 255);
      data[o + 1] = Math.min(255, (a[i] / 200) * 255);
      data[o + 3] = 255;
    }
  });
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, N, N, 6, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  /**
   * Draws the cube into the bound framebuffer, over whatever is there.
   * s.R: rotation (3×3 rows); s.width/height: target size in px;
   * s.camera: { kind: 'ortho', cx, cy, edge } (px, edge as in the iso drawing: front corner to top corner)
   *        or { kind: 'persp', eye, target, up, fov };
   * s.light (world), s.ambient, s.diffuse; s.hair (face widths), s.hairPx (and at least this many pixels), s.hairLum,
   * s.outline (0..1);
   * s.grain, s.cells, s.stars, s.band, s.asteroid, s.gain, s.tint [r,g,b], s.seed;
   * s.linesOnly: draw only the hairlines (color s.lineColor, coverage in alpha) — blend it over something else.
   * s.soft: soft edges in place of hairlines (s.softWidth, in face widths; s.glint, where the light catches them, in cube
   * coordinates; s.glintReach, how far along them it reaches).
   */
  function draw(s) {
    const R = s.R ?? I3;
    const W = s.width;
    const H = s.height;
    let VP;
    let toCam; // direction from the cube toward the camera, world space
    const cam = s.camera;
    if (cam.kind === 'ortho') {
      const k = cam.edge / (2 * Math.sqrt(2 / 3)); // px per world unit
      const { right, up, back } = cam.axes ?? ISO_CAM;
      // world → px → clip; z from the back axis (larger = nearer)
      const sx = (2 * k) / W;
      const sy = (2 * k) / H;
      const ox = (2 * cam.cx) / W - 1;
      const oy = 1 - (2 * cam.cy) / H;
      VP = new Float32Array([right[0] * sx, up[0] * sy, -back[0] * 0.2, 0, right[1] * sx, up[1] * sy, -back[1] * 0.2, 0, right[2] * sx, up[2] * sy, -back[2] * 0.2, 0, ox, oy, 0, 1]);
      toCam = back;
    } else {
      const V = lookAt(cam.eye, cam.target ?? [0, 0, 0], cam.up ?? [0, 1, 0]);
      const P = perspective(cam.fov ?? 0.6, W / H, 0.1, 100);
      VP = mat4Mul(P, V);
      if (cam.shift) {
        // lens shift (off-axis), in clip units
        VP = mat4Mul(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, cam.shift[0], cam.shift[1], 0, 1]), VP);
      }
      toCam = norm(cam.eye.map((e, i) => e - (cam.target ?? [0, 0, 0])[i]));
    }
    const MVP = mat4Mul(VP, model4(R));

    const light = s.light ?? ICON_LIGHT;
    const amb = s.ambient ?? 20;
    const dif = s.diffuse ?? 64;
    const tones = new Float32Array(6);
    const edges = new Float32Array(24);
    const outl = new Float32Array(24);
    const facing = (n) => dot(apply3(R, n), toCam);
    const vis = (n) => smooth(-0.02, 0.16, facing(n));
    FACE_ORDER.forEach((name, fi) => {
      const { n, U: Uv, V } = FACES3D[name];
      tones[fi] = amb + dif * Math.max(0, dot(apply3(R, n), light));
      const nbs = [Uv.map((x) => -x), Uv, V.map((x) => -x), V];
      nbs.forEach((nb, k) => {
        const v = vis(nb);
        edges[fi * 4 + k] = v * (s.inner ?? 1);
        outl[fi * 4 + k] = (1 - v) * (s.outline ?? 0);
      });
    });

    gl.useProgram(prog);
    gl.bindVertexArray(vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.uniform1i(U.uLayers, 0);
    gl.uniformMatrix4fv(U.uMVP, false, MVP);
    gl.uniform1fv(U.uTone, tones);
    gl.uniform4fv(U.uEdge, edges);
    gl.uniform4fv(U.uOutline, outl);
    gl.uniform1f(U.uHair, s.hair ?? 0.0052);
    gl.uniform1f(U.uHairPx, s.hairPx ?? 0);
    gl.uniform1f(U.uHairLum, s.hairLum ?? 196);
    gl.uniform1f(U.uGrain, s.grain ?? 1);
    gl.uniform1f(U.uCells, s.cells ?? 330);
    gl.uniform1f(U.uStars, s.stars ?? 0);
    gl.uniform1f(U.uBand, s.band ?? 1);
    gl.uniform1f(U.uAst, s.asteroid ?? 1);
    gl.uniform1f(U.uGain, s.gain ?? 1);
    gl.uniform3fv(U.uTint, s.tint ?? [1, 1, 1]);
    gl.uniform1ui(U.uSeed, s.seed ?? 7);
    gl.uniform1f(U.uLinesOnly, s.linesOnly ? 1 : 0);
    gl.uniform3fv(U.uLineColor, s.lineColor ?? [1, 1, 1]);
    gl.uniform2fv(U.uLineFade, s.lineFade ?? [0, 0]);
    gl.uniform1f(U.uSoft, s.soft ? 1 : 0);
    gl.uniform1f(U.uSoftW, s.softWidth ?? 0.008);
    gl.uniform3fv(U.uGlint, s.glint ?? [1, 1, 1]);
    gl.uniform1f(U.uGlintR, s.glintReach ?? 1.2);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.drawArrays(gl.TRIANGLES, 0, verts.length / 6);
    gl.bindVertexArray(null);
  }
  return { draw };
}

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function program(gl, vs, fs) {
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + '\n' + src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n'));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}

/** A render target: color texture (with mipmaps on demand) + depth. */
export function target(gl, w, h) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGBA8, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const depth = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return {
    fb,
    tex,
    w,
    h,
    dispose() {
      gl.deleteTexture(tex);
      gl.deleteRenderbuffer(depth);
      gl.deleteFramebuffer(fb);
    },
  };
}

/** A full-screen pass: one triangle; the fragment shader gets gl_FragCoord. */
export function fullscreen(gl, fs) {
  const p = program(
    gl,
    `#version 300 es
    void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`,
    fs,
  );
  const vao = gl.createVertexArray();
  // each uniform's place looked up once (a pass drawn every frame sets its uniforms every frame)
  const places = new Map();
  return {
    prog: p,
    vao,
    u: (n) => {
      if (!places.has(n)) places.set(n, gl.getUniformLocation(p, n));
      return places.get(n);
    },
    draw() {
      gl.useProgram(p);
      gl.bindVertexArray(vao);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    },
  };
}

/** Eases 0→1 with zero speed at both ends. */
export const easeInOut = (t) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, t)));

/** A loop of period T: hold the iso pose for `hold` s, then turn 360° about `axis`, easing in and out. */
export function tumble(t, { T = 14, hold = 3, axis = [0.32, 1, 0.12] } = {}) {
  const tt = ((t % T) + T) % T;
  const a = tt < hold ? 0 : easeInOut((tt - hold) / (T - hold)) * Math.PI * 2;
  return axisAngle(axis, a);
}


// ---------------------------------------------------------------------------------------------------------------
// What is inside the cube (opt-in, for the "-through" screens): the icon's band as a soft haze following the
// curve in lib/void-core.js (THROUGH, sampled with throughPath) through the volume, wider and dimmer the deeper
// it runs; stars at depth (interiorStars); the asteroid as a small streak in the volume (ASTEROID3D); optional soft
// shafts where it carries on outside. Draw it after
// createCube().draw() with the same state object; it adds light through the faces.
// ---------------------------------------------------------------------------------------------------------------

/** The camera for a draw state, as createCube's draw() builds it: MVP, the direction to the camera, a projector. */
export function cameraFor(s) {
  const R = s.R ?? I3;
  const W = s.width;
  const H = s.height;
  const cam = s.camera;
  let VP;
  let toCam;
  let pxUnit; // px per cube unit at clip w = 1
  if (cam.kind === 'ortho') {
    const k = cam.edge / (2 * Math.sqrt(2 / 3));
    const { right, up, back } = cam.axes ?? ISO_CAM;
    const sx = (2 * k) / W;
    const sy = (2 * k) / H;
    const ox = (2 * cam.cx) / W - 1;
    const oy = 1 - (2 * cam.cy) / H;
    VP = new Float32Array([right[0] * sx, up[0] * sy, -back[0] * 0.2, 0, right[1] * sx, up[1] * sy, -back[1] * 0.2, 0, right[2] * sx, up[2] * sy, -back[2] * 0.2, 0, ox, oy, 0, 1]);
    toCam = back;
    pxUnit = k;
  } else {
    const V = lookAt(cam.eye, cam.target ?? [0, 0, 0], cam.up ?? [0, 1, 0]);
    const fov = cam.fov ?? 0.6;
    VP = mat4Mul(perspective(fov, W / H, 0.1, 100), V);
    if (cam.shift) VP = mat4Mul(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, cam.shift[0], cam.shift[1], 0, 1]), VP);
    toCam = norm(cam.eye.map((e, i) => e - (cam.target ?? [0, 0, 0])[i]));
    pxUnit = H / 2 / Math.tan(fov / 2);
  }
  const MVP = mat4Mul(VP, model4(R));
  const project = (p) => {
    const x = MVP[0] * p[0] + MVP[4] * p[1] + MVP[8] * p[2] + MVP[12];
    const y = MVP[1] * p[0] + MVP[5] * p[1] + MVP[9] * p[2] + MVP[13];
    const z = MVP[2] * p[0] + MVP[6] * p[1] + MVP[10] * p[2] + MVP[14];
    const w = MVP[3] * p[0] + MVP[7] * p[1] + MVP[11] * p[2] + MVP[15];
    return [(x / w * 0.5 + 0.5) * W, (1 - (y / w * 0.5 + 0.5)) * H, z / w * 0.5 + 0.5, pxUnit / w];
  };
  /** How near a cube point is to the camera: 0 at the far corner, 1 at the near one. */
  const nearness = (p) => 0.5 + 0.5 * (dot(apply3(R, p), toCam) / Math.sqrt(3));
  const facing = (n) => dot(apply3(R, n), toCam);
  return { R, W, H, MVP, toCam, pxUnit, project, nearness, facing };
}

const STAR_VS = `#version 300 es
in vec3 aP;
in vec2 aBR; // brightness 0..1, size
uniform mat4 uMVP;
uniform vec3 uToCamM;  // the camera direction in cube coordinates
uniform float uPx, uSize, uGain;
out float vLum;
out float vSig;
out float vSize;
void main() {
  vec4 c = uMVP * vec4(aP, 1.0);
  gl_Position = c;
  float k = 0.5 + 0.5 * dot(aP, uToCamM) / 1.7320508; // 0 far .. 1 near
  float sigTrue = aBR.y * uSize * uPx / c.w * (0.8 + 0.4 * k);
  float sig = max(0.62, sigTrue);
  vSig = sig;
  vSize = min(64.0, ceil(sig * 6.0) + 2.0);
  gl_PointSize = vSize;
  vLum = aBR.x * uGain * (0.3 + 0.7 * k) * min(1.0, (sigTrue * sigTrue) / (sig * sig) * 1.6 + 0.25);
}`;
const STAR_FS = `#version 300 es
precision highp float;
in float vLum;
in float vSig;
in float vSize;
uniform vec3 uTint;
out vec4 o;
void main() {
  vec2 d = (gl_PointCoord - 0.5) * vSize;
  float v = vLum * exp(-dot(d, d) / (2.0 * vSig * vSig));
  o = vec4(uTint * v / 255.0, 0.0);
}`;

const MAXP = 70; // 3·70 vec4 uniforms and a few scalars, under WebGL2's guaranteed 224
const LINE_FS = `#version 300 es
precision highp float;
#define MAXP ${MAXP}
uniform vec4 uP[MAXP]; // x, y (px, from top left), depth 0..1, light
uniform vec4 uQ[MAXP]; // sd px, second sd px, inside (1/0), starts a new line (1/0)
uniform vec4 uL[MAXP]; // cube-unit length of the segment ending here, px per cube unit here
uniform int uN;
uniform float uPart;   // 0: the parts inside the cube, 1: the parts outside
uniform float uInk;    // outside parts as dark ink (alpha) instead of light
uniform vec2 uRes;
uniform vec3 uTint;
uniform float uW;      // weight of the second Gaussian (inside: a narrower inner glow; outside: a wider halo)
uniform vec4 uHull[4]; // the cube's outline on screen, up to 8 corners in order round it, two to a vec4 (px, from top left)
uniform int uHullN;    // its corners; under 3, no outline
out vec4 o;
// Φ, the normal CDF, from Winitzki's erf
float Phi(float x) {
  float y = x * 0.70710678;
  float y2 = y * y;
  float e = sqrt(1.0 - exp(-y2 * (1.2732395 + 0.147 * y2) / (1.0 + 0.147 * y2)));
  return 0.5 + 0.5 * sign(y) * e;
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  // The band is light spread along the curve: each segment adds the integral of a Gaussian along it (closed form),
  // so joints are seamless, and a stretch that runs toward the viewer, short on screen for its length, glows more.
  float v = 0.0, zNear = 1.0;
  for (int i = 1; i < MAXP; i++) {
    if (i >= uN) break;
    if (uQ[i].w > 0.5) continue;
    float ins = min(uQ[i - 1].z, uQ[i].z);
    if ((uPart < 0.5) != (ins > 0.5)) continue;
    vec2 a = uP[i - 1].xy, b = uP[i].xy, ab = b - a;
    float L2 = max(length(ab), 0.25);
    vec2 dir = ab / L2;
    vec2 ap = p - a;
    float tp = dot(ap, dir);
    float dp = dot(ap, vec2(-dir.y, dir.x));
    float I = 0.5 * (uP[i - 1].w + uP[i].w);
    float s1 = 0.5 * (uQ[i - 1].x + uQ[i].x);
    float s2 = 0.5 * (uQ[i - 1].y + uQ[i].y);
    float k = min(1.9, uL[i].x * 0.5 * (uL[i - 1].y + uL[i].y) / L2); // foreshortening, 1 across the view, capped
    float g1 = exp(-dp * dp / (2.0 * s1 * s1)) * (Phi((L2 - tp) / s1) - Phi(-tp / s1));
    float g2 = exp(-dp * dp / (2.0 * s2 * s2)) * (Phi((L2 - tp) / s2) - Phi(-tp / s2));
    float c = I * k * (g1 + uW * g2);
    v += c;
    if (c > 0.5) zNear = min(zNear, 0.5 * (uP[i - 1].z + uP[i].z));
  }
  // with an outline, light only within the cube as seen, cut at its edges
  if (uHullN > 2) {
    float din = 1e9;
    for (int j = 0; j < 8; j++) {
      if (j >= uHullN) break;
      int k = j + 1 == uHullN ? 0 : j + 1;
      vec2 a = (j % 2 == 0) ? uHull[j / 2].xy : uHull[j / 2].zw;
      vec2 b = (k % 2 == 0) ? uHull[k / 2].xy : uHull[k / 2].zw;
      vec2 e = normalize(b - a);
      din = min(din, e.x * (p.y - a.y) - e.y * (p.x - a.x));
    }
    v *= clamp(din + 0.5, 0.0, 1.0);
  }
  gl_FragDepth = uPart > 0.5 ? zNear : gl_FragCoord.z;
  float a = clamp(v / 255.0, 0.0, 1.0);
  if (uInk > 1.5) o = vec4(vec3(a), a);        // invert what is behind: ink on paper, light on the dark glass
  else if (uInk > 0.5) o = vec4(uTint, a);     // ink
  else o = vec4(uTint * v / 255.0, 0.0);       // light
}`;

/** The 3D direction the asteroid streaks along: in the icon's pose it reads at the icon's 33.6° below horizontal. */
const AST_DIR = (() => {
  const c = Math.cos(ASTEROID.angle);
  const sn = Math.sin(ASTEROID.angle);
  return norm(ISO_CAM.right.map((r, i) => c * r - sn * ISO_CAM.up[i]));
})();

/**
 * The cube's interior, opt-in. opts: stars (count, default 1400), seed, outside (cube units the V runs past each face,
 * default 0), beamFade (how the outside runs fade: 'end' fades to nothing at their tips, a number keeps light that long).
 */
export function createInterior(gl, opts = {}) {
  const starProg = program(gl, STAR_VS, STAR_FS);
  const su = (n) => gl.getUniformLocation(starProg, n);
  const S = { mvp: su('uMVP'), toCam: su('uToCamM'), px: su('uPx'), size: su('uSize'), gain: su('uGain'), tint: su('uTint') };
  const stars = interiorStars(opts.stars ?? 1400, { seed: opts.seed ?? 11 });
  const sdata = new Float32Array(stars.length * 5);
  stars.forEach((st, i) => sdata.set([st.p[0], st.p[1], st.p[2], st.b, st.r], i * 5));
  const svao = gl.createVertexArray();
  gl.bindVertexArray(svao);
  const sbuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, sbuf);
  gl.bufferData(gl.ARRAY_BUFFER, sdata, gl.STATIC_DRAW);
  const la = gl.getAttribLocation(starProg, 'aP');
  gl.enableVertexAttribArray(la);
  gl.vertexAttribPointer(la, 3, gl.FLOAT, false, 20, 0);
  const lb = gl.getAttribLocation(starProg, 'aBR');
  gl.enableVertexAttribArray(lb);
  gl.vertexAttribPointer(lb, 2, gl.FLOAT, false, 20, 12);
  gl.bindVertexArray(null);

  const line = fullscreen(gl, LINE_FS);
  const L = { P: line.u('uP[0]'), Q: line.u('uQ[0]'), Lq: line.u('uL[0]'), N: line.u('uN'), part: line.u('uPart'), ink: line.u('uInk'), res: line.u('uRes'), tint: line.u('uTint'), w: line.u('uW'), hull: line.u('uHull[0]'), hullN: line.u('uHullN') };

  // the V, sampled finely, then thinned: a point every 0.12 along straight runs, more where it bends, and always at a crossing
  const outside = opts.outside ?? 0;
  const raw = throughPath({ outside, step: 0.004 });
  const kept = [];
  let last = null;
  let lastDir = null;
  raw.forEach((q, i) => {
    const prev = raw[i - 1];
    const dir = prev ? norm(q.p.map((x, j) => x - prev.p[j])) : null;
    const flip = prev && prev.inside !== q.inside;
    const far = last && Math.hypot(...q.p.map((x, j) => x - last.p[j])) >= (q.inside ? 0.14 : 0.24);
    const bend = lastDir && dir && dot(dir, lastDir) < Math.cos((10 * Math.PI) / 180);
    if (!last || flip || far || bend || i === raw.length - 1) {
      kept.push(q);
      last = q;
      lastDir = dir;
    }
  });
  // arc length along the line to the nearest crossing of a face
  const cross = [];
  raw.forEach((q, i) => {
    if (i && raw[i - 1].inside !== q.inside) cross.push(q.inside ? q.s : raw[i - 1].s);
  });
  if (!outside) cross.push(0, 1);
  let total = 0;
  for (let i = 1; i < raw.length; i++) total += Math.hypot(...raw[i].p.map((x, j) => x - raw[i - 1].p[j]));
  const runOut = outside;
  const V = kept.map((q) => {
    const dc = Math.min(...cross.map((c) => Math.abs(q.s - c))) * total; // cube units
    return { p: q.p, inside: q.inside, dc };
  });
  // the asteroid's streak, tail to head
  const A = [];
  for (let i = 0; i <= 8; i++) {
    const u = i / 8 - 0.5;
    A.push({ p: ASTEROID3D.p.map((x, j) => x + AST_DIR[j] * u * ASTEROID3D.length * 1.6), u: i / 8 });
  }

  /**
   * Adds the interior to the bound framebuffer. s: the createCube draw state (R, camera, width, height) plus
   * starGain, starSize, lineGain, lineWidth (multiplier), nearGain (how much brighter the V's near parts are than its
   * far ones, beyond the default), tint [r,g,b], outsideInk (true: the outside runs as
   * ink of color s.inkColor; 'invert': as the inverse of what is behind them), inkColor, asteroidGain, beam ('long' keeps the outside runs lit far from the faces,
   * 'solid' keeps them at full strength nearly to their ends), toEdges (the outside runs drawn as the inside haze, and all
   * of the V's light kept within the cube's outline as seen: the V runs on to the cube's edges and is cut there, as the
   * icon's band is; made with opts.outside long enough to reach them). Inside light is added through the faces; outside
   * runs are hidden where the cube is in front.
   */
  function draw(s) {
    const C = cameraFor(s);
    const tint = s.tint ?? [1, 1, 1];
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); // add light, leave coverage alone

    // stars
    if ((s.starGain ?? 1) > 0) {
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(starProg);
      gl.bindVertexArray(svao);
      gl.uniformMatrix4fv(S.mvp, false, C.MVP);
      // the camera direction, in cube coordinates: Rᵀ·toCam
      const Rt = [0, 1, 2].map((j) => C.R[0][j] * C.toCam[0] + C.R[1][j] * C.toCam[1] + C.R[2][j] * C.toCam[2]);
      gl.uniform3fv(S.toCam, Rt);
      gl.uniform1f(S.px, C.pxUnit);
      gl.uniform1f(S.size, s.starSize ?? 0.0021);
      gl.uniform1f(S.gain, 215 * (s.starGain ?? 1));
      gl.uniform3fv(S.tint, tint);
      gl.drawArrays(gl.POINTS, 0, stars.length);
      gl.bindVertexArray(null);
    }

    // the V and the asteroid, as polylines in screen space
    const gain = s.lineGain ?? 1;
    const P = new Float32Array(MAXP * 4);
    const Q = new Float32Array(MAXP * 4);
    const Lq = new Float32Array(MAXP * 4);
    let n = 0;
    let prev3 = null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, reach = 0;
    const lw = s.lineWidth ?? 1; // a multiplier on the line's widths, for coarse targets (type, dots)
    const push = (p, I, sdUnits, sd2Units, inside, start) => {
      if (n >= MAXP) return;
      const [x, y, z, px] = C.project(p);
      let sd = sdUnits * px * lw;
      let light = I;
      if (sd < 0.75) {
        light *= sd / 0.75;
        sd = 0.75;
      }
      const sh = Math.max(0.75, sd2Units * px * lw);
      P.set([x, y, z, light], n * 4);
      Q.set([sd, sh, inside ? 1 : 0, start ? 1 : 0], n * 4);
      Lq.set([prev3 && !start ? Math.hypot(p[0] - prev3[0], p[1] - prev3[1], p[2] - prev3[2]) : 0, px, 0, 0], n * 4);
      prev3 = p;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      reach = Math.max(reach, Math.max(sd, sh) * 3.2);
      n++;
    };
    // the band, as void-core's drawThrough draws it: a wide soft haze, sd about THROUGH.width, wider and dimmer the
    // deeper it runs; about +45 (0-255) nearest the viewer and +25 deepest, so the grain still shows through it.
    // Outside the cube: a soft shaft, a narrow glow in a wide halo, fading as it leaves.
    const edges = !!s.toEdges;
    V.forEach((q, i) => {
      const near = Math.min(1, Math.max(0, C.nearness(q.p)));
      let I, sd, sd2;
      if (q.inside || edges) {
        sd = THROUGH.width * (0.95 + 0.6 * (1 - near));
        sd2 = sd * 0.45;
        I = ((25 + 20 * near) / 1.6) * Math.max(0, 1 + (s.nearGain ?? 0) * (near - 0.5)); // the two Gaussians peak at 1.6·I
      } else {
        // 'long': fades slowly with distance; 'solid': full strength until the last fifth of the run; default: fades to nothing
        const u = q.dc / Math.max(1e-3, runOut);
        const fade = s.beam === 'long' ? Math.exp(-q.dc / Math.max(0.5, runOut * 0.6)) : s.beam === 'solid' ? 1 - Math.max(0, (u - 0.8) / 0.2) ** 2 : Math.max(0, 1 - u) ** 1.3;
        sd = 0.02;
        sd2 = 0.075;
        I = (130 / 1.45) * fade;
      }
      push(q.p, I * gain, sd, sd2, q.inside || edges, i === 0);
    });
    if (V.length + A.length > MAXP) console.warn(`createInterior: ${V.length + A.length} line points, ${MAXP} drawn`);
    const ag = s.asteroidGain ?? 1;
    if (ag > 0) A.forEach((a, i) => push(a.p, ((18 + 95 * a.u ** 1.6) * ag * (0.6 + 0.4 * C.nearness(a.p))) / 1.6, 0.016 - 0.004 * a.u, 0.04, true, i === 0));

    gl.useProgram(line.prog);
    gl.uniform4fv(L.P, P);
    gl.uniform4fv(L.Q, Q);
    gl.uniform4fv(L.Lq, Lq);
    gl.uniform1i(L.N, n);
    gl.uniform2f(L.res, C.W, C.H);
    // the cube's outline as seen: the hull of its corners on screen, its inside to the left of each edge as the shader reads it
    let hull = [];
    if (edges) {
      const pts = [];
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) pts.push(C.project([x, y, z]).slice(0, 2));
      pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
      const lower = [];
      for (const q of pts) {
        while (lower.length >= 2 && turn(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
        lower.push(q);
      }
      const upper = [];
      for (const q of pts.slice().reverse()) {
        while (upper.length >= 2 && turn(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
        upper.push(q);
      }
      hull = lower.slice(0, -1).concat(upper.slice(0, -1)).slice(0, 8);
      let area = 0;
      hull.forEach((a, j) => {
        const b = hull[(j + 1) % hull.length];
        area += a[0] * b[1] - a[1] * b[0];
      });
      if (area < 0) hull.reverse();
    }
    const H4 = new Float32Array(16);
    hull.forEach((q, j) => H4.set(q, j * 2));
    gl.uniform4fv(L.hull, H4);
    gl.uniform1i(L.hullN, hull.length);
    gl.enable(gl.SCISSOR_TEST);
    const pad = reach + 0.06 * C.pxUnit;
    const sx0 = Math.max(0, Math.floor(minX - pad)), sx1 = Math.min(C.W, Math.ceil(maxX + pad));
    const sy0 = Math.max(0, Math.floor(minY - pad)), sy1 = Math.min(C.H, Math.ceil(maxY + pad));
    gl.scissor(sx0, C.H - sy1, Math.max(0, sx1 - sx0), Math.max(0, sy1 - sy0));
    // inside: light through the faces
    gl.disable(gl.DEPTH_TEST);
    gl.uniform1f(L.part, 0);
    gl.uniform1f(L.ink, 0);
    gl.uniform1f(L.w, 0.6);
    gl.uniform3fv(L.tint, tint);
    line.draw();
    // outside: in front of the glass, hidden behind it (none apart from the inside when it runs to the edges)
    if (outside > 0 && !edges) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      gl.uniform1f(L.part, 1);
      gl.uniform1f(L.w, 0.45);
      if (s.outsideInk === 'invert') {
        // result = dst + a·(1 − 2·dst): dark over white paper, light over the dark cube
        gl.blendFuncSeparate(gl.ONE_MINUS_DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
        gl.uniform1f(L.ink, 2);
      } else if (s.outsideInk) {
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
        gl.uniform1f(L.ink, 1);
        gl.uniform3fv(L.tint, s.inkColor ?? [0.1, 0.1, 0.09]);
      } else {
        gl.uniform1f(L.ink, 0);
        gl.uniform3fv(L.tint, tint);
      }
      // fullscreen() turns depth testing off; draw the triangle ourselves to keep it
      gl.disable(gl.CULL_FACE);
      gl.useProgram(line.prog);
      gl.bindVertexArray(line.vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      gl.depthMask(true);
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
  }
  return { draw };
}
