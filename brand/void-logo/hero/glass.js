// A see-through cube with the V running through its middle, for the screens set in type or in dots. The cube is
// glass: each face a faint tint, brighter toward its rim, the far faces seen through the near ones; the V, the stars
// and the asteroid are light inside it. Each goes to its own channel of the target, so the screen pass can set each
// in its own ink: r the near glass, b the far glass (seen through the near), g the light inside, a the cube's coverage. The edges come after, crisp, from edges():
// the near ones over everything, the far ones dashed and dimmer, hidden where the V passes in front of them, so the
// V reads as inside: behind the near edges, in front of the far ones.
import { FACES3D } from '../lib/void-core.js';
import { FACE_ORDER, ICON_LIGHT, program, fullscreen, createInterior, cameraFor, apply3 } from './gl-cube.js';

const VS = `#version 300 es
in vec3 aPos;
in vec2 aUV;
in float aFace;
uniform mat4 uMVP;
out vec2 vUV;
flat out int vFace;
void main() {
  vUV = aUV;
  vFace = int(aFace + 0.5);
  gl_Position = uMVP * vec4(aPos, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
in vec2 vUV;
flat in int vFace;
uniform float uFront[6];  // each face's tint seen from outside (the near faces)
uniform float uBack[6];   // and from inside (the far faces, through the near ones)
uniform float uRim;       // how much brighter a face gets toward its edges
uniform float uRimW;      // over what share of the face
out vec4 o;
void main() {
  float t = gl_FrontFacing ? uFront[vFace] : uBack[vFace];
  vec2 d = min(vUV, 1.0 - vUV);
  float e = min(d.x, d.y);
  t *= 1.0 + uRim * (1.0 - smoothstep(0.0, uRimW, e));
  o = gl_FrontFacing ? vec4(t, 0.0, 0.0, 1.0) : vec4(0.0, 0.0, t, 0.0);
}`;

/**
 * The glass and what is inside it. opts: stars (count). draw(s) takes createCube's draw state (R, width, height,
 * camera) plus glass: { front, back, rim, rimW, shade } (shade: how much the faces keep the icon's three tones,
 * 0 even, 1 as the icon; dark: brighter faces get more ink, else darker ones do) and the interior's own options
 * (lineGain, lineWidth, starGain, starSize, asteroidGain), all drawn into the bound framebuffer, which it clears.
 */
export function createGlass(gl, opts = {}) {
  const prog = program(gl, VS, FS);
  const U = { mvp: gl.getUniformLocation(prog, 'uMVP'), front: gl.getUniformLocation(prog, 'uFront[0]'), back: gl.getUniformLocation(prog, 'uBack[0]'), rim: gl.getUniformLocation(prog, 'uRim'), rimW: gl.getUniformLocation(prog, 'uRimW') };
  const verts = [];
  FACE_ORDER.forEach((name, fi) => {
    const { O, U: Uv, V } = FACES3D[name];
    const P = (u, v) => [0, 1, 2].map((i) => O[i] + 2 * u * Uv[i] + 2 * v * V[i]);
    for (const [u, v] of [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]]) verts.push(...P(u, v), u, v, fi);
  });
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
  for (const [name, size, off] of [['aPos', 3, 0], ['aUV', 2, 12], ['aFace', 1, 20]]) {
    const l = gl.getAttribLocation(prog, name);
    gl.enableVertexAttribArray(l);
    gl.vertexAttribPointer(l, size, gl.FLOAT, false, 24, off);
  }
  gl.bindVertexArray(null);
  const inside = createInterior(gl, { stars: opts.stars ?? 1200 });

  function draw(s) {
    const C = cameraFor(s);
    const g = s.glass ?? {};
    const dark = !!s.dark;
    // the icon's tones (top 33, left 75, right 50 in its pose) from the same light, as shares of the brightest
    const front = new Float32Array(6);
    const back = new Float32Array(6);
    FACE_ORDER.forEach((name, fi) => {
      const lum = 20 + 64 * Math.max(0, apply3(C.R, FACES3D[name].n).reduce((a, x, i) => a + x * ICON_LIGHT[i], 0));
      const tone = dark ? lum / 84 : (255 - lum) / (255 - 20);
      const k = 1 - (g.shade ?? 0.5) * (1 - tone);
      front[fi] = (g.front ?? 0.2) * k;
      back[fi] = g.back ?? 0.1;
    });
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(prog);
    gl.bindVertexArray(vao);
    gl.uniformMatrix4fv(U.mvp, false, C.MVP);
    gl.uniform1fv(U.front, front);
    gl.uniform1fv(U.back, back);
    gl.uniform1f(U.rim, g.rim ?? 0);
    gl.uniform1f(U.rimW, g.rimW ?? 0.12);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    // cube coordinates wind counter-clockwise from outside, so the near faces are the front-facing ones
    gl.frontFace(gl.CCW);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArrays(gl.TRIANGLES, 0, 36);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    // the light inside, into g alone
    inside.draw({ ...s, tint: [0, 1, 0] });
  }
  return { draw };
}

// the twelve edges, as pairs of faces (FACE_ORDER indices) and their two corners
const EDGES = (() => {
  const out = [];
  const names = FACE_ORDER;
  for (let a = 0; a < 6; a++) {
    for (let b = a + 1; b < 6; b++) {
      const na = FACES3D[names[a]].n;
      const nb = FACES3D[names[b]].n;
      if (na.some((x, i) => x !== 0 && nb[i] !== 0)) continue; // parallel faces share no edge
      // the edge runs along the axis neither normal uses, at the sum of the two normals
      const axis = [0, 1, 2].find((i) => na[i] === 0 && nb[i] === 0);
      const c = na.map((x, i) => x + nb[i]);
      const p0 = c.slice();
      const p1 = c.slice();
      p0[axis] = -1;
      p1[axis] = 1;
      out.push({ a, b, p0, p1 });
    }
  }
  return out;
})();

const EDGE_FS = `#version 300 es
precision highp float;
uniform vec4 uSeg[12];   // x0, y0, x1, y1 in device px from the top left
uniform vec2 uW[12];     // near weight, far weight
uniform vec2 uRes;
uniform float uHair;     // near line width, px
uniform float uHairFar;  // far line width, px
uniform float uDash;     // far lines: dash period, px (0: solid)
uniform float uNear, uFar;  // opacities
uniform vec3 uColor, uColorFar;
uniform sampler2D uTex;  // the glass target, to hide the far lines behind the V
uniform vec2 uTexScale, uTexOff;  // device px (from the bottom left) -> the target's uv: (p + off) * scale
uniform float uHide;     // how much the V hides the far lines
uniform vec2 uFade;      // fade in across this span of window x (device px)
out vec4 o;
float seg(vec2 p, vec2 a, vec2 b, out float t) {
  vec2 ab = b - a;
  t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
  return length(p - a - ab * t);
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  float near = 0.0, far = 0.0;
  for (int i = 0; i < 12; i++) {
    float t;
    float d = seg(p, uSeg[i].xy, uSeg[i].zw, t);
    if (uW[i].x > 0.0) near = max(near, uW[i].x * clamp(0.5 * uHair - d + 0.5, 0.0, 1.0));
    if (uW[i].y > 0.0) {
      float c = clamp(0.5 * uHairFar - d + 0.5, 0.0, 1.0);
      if (uDash > 0.0) {
        float len = length(uSeg[i].zw - uSeg[i].xy);
        float u = fract(t * len / uDash);
        c *= smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.5, 0.58, u));
      }
      far = max(far, uW[i].y * c);
    }
  }
  vec4 tx = texture(uTex, (gl_FragCoord.xy + uTexOff) * uTexScale);
  far *= 1.0 - uHide * smoothstep(0.08, 0.5, tx.g);
  float fx = uFade.y > uFade.x ? smoothstep(uFade.x, uFade.y, gl_FragCoord.x) : 1.0;
  float an = near * uNear * fx, af = far * uFar * fx;
  float a = an + af * (1.0 - an);
  vec3 col = a > 0.0 ? (uColor * an + uColorFar * af * (1.0 - an)) / a : uColor;
  o = vec4(col, a);
}`;

/** The cube's edges over the screen, crisp: near ones solid, far ones dashed, hidden behind the V. */
export function createEdges(gl) {
  const pass = fullscreen(gl, EDGE_FS);
  /**
   * s: the draw state in device px (R, width, height, camera); o: { hair, hairFar, dash, near, far, color, colorFar,
   * inner, outline (near weights for edges between two near faces and for the silhouette), tex, texScale, texOff
   * (the glass target and how device px map onto it), hide, fade }.
   */
  function draw(s, o) {
    const C = cameraFor(s);
    const seg = new Float32Array(48);
    const w = new Float32Array(24);
    const vis = (x) => {
      const t = Math.min(1, Math.max(0, (x + 0.02) / 0.18));
      return t * t * (3 - 2 * t);
    };
    EDGES.forEach((e, i) => {
      const a = C.project(e.p0);
      const b = C.project(e.p1);
      seg.set([a[0], a[1], b[0], b[1]], i * 4);
      const fa = vis(C.facing(FACES3D[FACE_ORDER[e.a]].n));
      const fb = vis(C.facing(FACES3D[FACE_ORDER[e.b]].n));
      const both = fa * fb; // between two near faces
      const one = Math.max(fa, fb) - both; // on the silhouette
      w[i * 2] = both * (o.inner ?? 1) + one * (o.outline ?? 1);
      w[i * 2 + 1] = (1 - fa) * (1 - fb); // between two far faces
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(pass.prog);
    gl.uniform4fv(pass.u('uSeg'), seg);
    gl.uniform2fv(pass.u('uW'), w);
    gl.uniform2f(pass.u('uRes'), s.width, s.height);
    gl.uniform1f(pass.u('uHair'), o.hair ?? 1.5);
    gl.uniform1f(pass.u('uHairFar'), o.hairFar ?? o.hair ?? 1.5);
    gl.uniform1f(pass.u('uDash'), o.dash ?? 0);
    gl.uniform1f(pass.u('uNear'), o.near ?? 1);
    gl.uniform1f(pass.u('uFar'), o.far ?? 0.5);
    gl.uniform3fv(pass.u('uColor'), o.color ?? [1, 1, 1]);
    gl.uniform3fv(pass.u('uColorFar'), o.colorFar ?? o.color ?? [1, 1, 1]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, o.tex);
    gl.uniform1i(pass.u('uTex'), 0);
    gl.uniform2fv(pass.u('uTexScale'), o.texScale ?? [0, 0]);
    gl.uniform2fv(pass.u('uTexOff'), o.texOff ?? [0, 0]);
    gl.uniform1f(pass.u('uHide'), o.hide ?? 0);
    gl.uniform2fv(pass.u('uFade'), o.fade ?? [0, 0]);
    pass.draw();
    gl.disable(gl.BLEND);
  }
  return { draw };
}
