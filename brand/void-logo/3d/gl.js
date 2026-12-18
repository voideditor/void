// Shared by the 3D concepts: WebGL2 setup, quaternions, the iso pose, the face textures with
// contrast-keeping mipmaps, and a spinner that plays a loop, takes drags with inertia, and comes home.
import { faceLayers, FACES3D, HAIRLINE } from '../lib/void-core.js';

export const FACE_ORDER = ['top', 'left', 'right', 'back', 'rear', 'bottom'];
export const ISO_TILT = Math.atan(1 / Math.SQRT2); // 35.264°
/** An edge of the cube [-1,1]^3 projects to this many world units in the iso view. */
export const EDGE_PROJ = Math.sqrt(8 / 3); // 1.633

/**
 * The icon's light, as a tone that's linear in the view-space normal: tone = A + L·n.
 * Solved so the iso pose gives the icon's faces exactly (top 33, left 75, right 50); the rest of the
 * sphere falls out smoothly (it is lit from the lower left, which is why the top is darkest).
 */
export const LIGHT = (() => {
  const s2 = Math.SQRT1_2;
  const ny = Math.sqrt(2 / 3); // top normal's view y at iso
  const nz = 1 / Math.sqrt(3); // every visible face's view z at iso
  const Lx = (50 - 75) / (2 * s2);
  const K = (33 + 75 + 50) / 3; // A + nz·Lz
  const Ly = (33 - K) / ny;
  const facing = 60; // tone of a face turned square to the camera
  const Lz = (facing - K) / (1 - nz);
  const A = K - nz * Lz;
  return { A, L: [Lx, Ly, Lz] };
})();

// ---------- quaternions [x, y, z, w] ----------
export const quat = {
  id: () => [0, 0, 0, 1],
  axisAngle([x, y, z], a) {
    const l = Math.hypot(x, y, z) || 1;
    const s = Math.sin(a / 2) / l;
    return [x * s, y * s, z * s, Math.cos(a / 2)];
  },
  mul(a, b) {
    return [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ];
  },
  norm(q) {
    const l = Math.hypot(...q) || 1;
    return q.map((v) => v / l);
  },
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3],
  slerp(a, b, t) {
    let d = quat.dot(a, b);
    let bb = b;
    if (d < 0) {
      d = -d;
      bb = b.map((v) => -v);
    }
    if (d > 0.9995) return quat.norm(a.map((v, i) => v + (bb[i] - v) * t));
    const th = Math.acos(Math.min(1, d));
    const s = Math.sin(th);
    const wa = Math.sin((1 - t) * th) / s;
    const wb = Math.sin(t * th) / s;
    return a.map((v, i) => v * wa + bb[i] * wb);
  },
  /** Column-major 3×3 rotation matrix. */
  mat3([x, y, z, w]) {
    return [
      1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
      2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
      2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y),
    ];
  },
  apply(q, v) {
    const m = quat.mat3(q);
    return [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];
  },
  angle(a, b) {
    return 2 * Math.acos(Math.min(1, Math.abs(quat.dot(a, b))));
  },
};

/** The icon's pose: Rx(35.264°)·Ry(−45°), so +Y is the top face, +Z the left, +X the right. */
export const ISO = quat.mul(quat.axisAngle([1, 0, 0], ISO_TILT), quat.axisAngle([0, 1, 0], -Math.PI / 4));

// ---------- easing ----------
export const ease = {
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  inOutQuint: (t) => (t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2),
  smooth: (t) => t * t * (3 - 2 * t),
  smoother: (t) => t * t * t * (t * (t * 6 - 15) + 10),
};
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

/**
 * One full turn's progress over s in [0, 1]: a C2 ease to just past the mark, then an ease back onto it,
 * so it lands like something with weight. over: overshoot as a fraction of the turn; back: share of time for the return.
 */
export function turn(s, { over = 0.007, back = 0.11 } = {}) {
  s = clamp(s);
  const a = 1 - back;
  if (s < a) return (1 + over) * ease.smoother(s / a);
  return 1 + over * (1 - ease.smoother((s - a) / back));
}

/** Halton (2, 3) jitter in [-0.5, 0.5]^2, for accumulation anti-aliasing. */
export function halton(i) {
  const h = (b, n) => {
    let f = 1;
    let r = 0;
    while (n > 0) {
      f /= b;
      r += f * (n % b);
      n = Math.floor(n / b);
    }
    return r;
  };
  return [h(2, i + 1) - 0.5, h(3, i + 1) - 0.5];
}

// ---------- WebGL ----------
export function createGL(canvas, attrs = {}) {
  const gl = canvas.getContext('webgl2', { antialias: true, premultipliedAlpha: true, alpha: true, preserveDrawingBuffer: false, ...attrs });
  if (!gl) throw new Error('WebGL2 is not available');
  return gl;
}

export function program(gl, vs, fs) {
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s);
      const lines = src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n');
      throw new Error(`shader: ${log}\n${lines}`);
    }
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const uni = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    uni[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name);
  }
  return { p, u: uni };
}

/**
 * Accumulation for captures: draw(jitter, i) renders sub-frame i into the bound framebuffer (premultiplied),
 * N of them are averaged in half floats (motion blur + anti-aliasing), and the result lands on the canvas.
 */
export function makeAccumulator(gl) {
  gl.getExtension('EXT_color_buffer_float');
  gl.getExtension('EXT_color_buffer_half_float');
  const blit = program(gl, FULLSCREEN_VS, `#version 300 es
precision highp float;
uniform sampler2D uSrc; uniform float uK;
in vec2 vNdc; out vec4 o;
void main() { o = texture(uSrc, vNdc * 0.5 + 0.5) * uK; }`);
  const vao = gl.createVertexArray();
  let W = 0;
  let H = 0;
  let sub;
  let acc;
  const target = (internal, type, depth) => {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, W, H, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (depth) {
      const rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, W, H);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    }
    return { tex, fb };
  };
  return (w, h, N, draw) => {
    if (w !== W || h !== H) {
      W = w;
      H = h;
      sub = target(gl.RGBA8, gl.UNSIGNED_BYTE, true);
      acc = target(gl.RGBA16F, gl.HALF_FLOAT, false);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, acc.fb);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    for (let i = 0; i < N; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, sub.fb);
      gl.viewport(0, 0, W, H);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      draw(halton(i), i);
      gl.bindFramebuffer(gl.FRAMEBUFFER, acc.fb);
      gl.viewport(0, 0, W, H);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(blit.p);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sub.tex);
      gl.uniform1i(blit.u.uSrc, 0);
      gl.uniform1f(blit.u.uK, 1 / N);
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(blit.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, acc.tex);
    gl.uniform1i(blit.u.uSrc, 0);
    gl.uniform1f(blit.u.uK, 1);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  };
}
/** A vertex-less full-screen triangle: draw with gl.drawArrays(gl.TRIANGLES, 0, 3). */
export const FULLSCREEN_VS = `#version 300 es
out vec2 vNdc;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  vNdc = p;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

/**
 * The six faces' layer maps (R grain z, G band, B asteroid) in one texture array, with mipmaps built here:
 * each level's grain is renormalized to the base contrast, so the speckle stays as crisp as the icon's at any
 * size and never shimmers (every level is band-limited to its own texel size).
 */
export function faceTextureArray(gl, N = 1024) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
  const levels = Math.log2(N) + 1;
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RGBA8, N, N, 6);
  FACE_ORDER.forEach((face, layer) => {
    // each face its own grain (same character, different stars), so no two faces repeat
    let px = faceLayers(face, N, { grain: { seed: 7 + layer * 101 } });
    let n = N;
    // z as floats for the mip chain
    let z = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) z[i] = (px[i * 4] - 128) / 32;
    for (let level = 0; level < levels; level++) {
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, layer, n, n, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      if (n === 1) break;
      const m = n / 2;
      const nz = new Float32Array(m * m);
      const npx = new Uint8ClampedArray(m * m * 4);
      let s = 0;
      let s2 = 0;
      for (let y = 0; y < m; y++) {
        for (let x = 0; x < m; x++) {
          const a = 2 * y * n + 2 * x;
          const v = (z[a] + z[a + 1] + z[a + n] + z[a + n + 1]) / 4;
          nz[y * m + x] = v;
          s += v;
          s2 += v * v;
          for (let c = 1; c < 4; c++) npx[(y * m + x) * 4 + c] = (px[a * 4 + c] + px[(a + 1) * 4 + c] + px[(a + n) * 4 + c] + px[(a + n + 1) * 4 + c]) / 4;
        }
      }
      const mean = s / (m * m);
      const sd = Math.sqrt(Math.max(1e-9, s2 / (m * m) - mean * mean));
      // keep the base contrast (sd 1), but let the tiniest levels relax toward flat
      const k = m >= 8 ? 1 / sd : 0.5 / sd;
      for (let i = 0; i < m * m; i++) {
        nz[i] = (nz[i] - mean) * k;
        npx[i * 4] = 128 + 32 * nz[i];
      }
      z = nz;
      px = npx;
      n = m;
    }
  });
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  if (aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  return tex;
}

/** GLSL: the six faces' frames (normal, origin, U, V) in the same order as the texture array. */
export const FACES_GLSL = (() => {
  const v = (a) => `vec3(${a.map((x) => x.toFixed(1)).join(', ')})`;
  const rows = (k) => FACE_ORDER.map((f) => v(FACES3D[f][k])).join(', ');
  return `const vec3 FACE_N[6] = vec3[6](${rows('n')});
const vec3 FACE_O[6] = vec3[6](${rows('O')});
const vec3 FACE_U[6] = vec3[6](${rows('U')});
const vec3 FACE_V[6] = vec3[6](${rows('V')});`;
})();

/**
 * GLSL: the icon's face shading from the layer maps, given a lit tone. Returns luminance 0..1.
 * grain scales the speckle (texture filtering softens it a little; ~1.1 live, ~1.2 for accumulated captures).
 */
export const SHADE_GLSL = `
float voidLum(vec4 L, float tone, float grain) {
  float z = (L.r * 255.0 - 128.0) / 32.0 * grain;
  float band = L.g * 29.0;
  float ast = L.b * 200.0;
  float peak = 90.0 + 98.0 * 0.6;
  float amp = (13.0 + 0.24 * (tone + 0.5 * band)) * (1.0 - 0.82 * min(1.0, ast / peak));
  return max(0.0, tone + band + ast + amp * z) / 255.0;
}
`;

export const HAIRLINE_WIDTH = HAIRLINE.width;

/** Cube mesh: 6 faces × 2 triangles, with face index and texture uv. */
export function cubeMesh() {
  const pos = [];
  const uv = [];
  const face = [];
  FACE_ORDER.forEach((f, i) => {
    const { O, U, V } = FACES3D[f];
    const P = (u, v) => [O[0] + 2 * (u * U[0] + v * V[0]), O[1] + 2 * (u * U[1] + v * V[1]), O[2] + 2 * (u * U[2] + v * V[2])];
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
      pos.push(...P(u, v));
      uv.push(u, v);
      face.push(i);
    }
  });
  return { pos: new Float32Array(pos), uv: new Float32Array(uv), face: new Float32Array(face), count: 36 };
}

// ---------- page plumbing ----------
export const params = new URLSearchParams(location.search);
export const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const capture = params.has('capture');

export function bgMode() {
  const b = params.get('bg');
  if (b === 'light' || b === 'dark') return b;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Keeps a canvas's backing store at its CSS size × DPR (capped). Returns a function that resizes and reports. */
export function autosize(canvas, maxDpr = 2, maxPixels = 4.2e6) {
  if (capture) maxPixels = 1.7e7; // captures render at full size
  return () => {
    let dpr = Math.min(maxDpr, window.devicePixelRatio || 1);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w * h * dpr * dpr > maxPixels) dpr = Math.sqrt(maxPixels / (w * h));
    const W = Math.max(1, Math.round(w * dpr));
    const H = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    return { W, H, dpr };
  };
}

/**
 * Orientation over time: a looping choreography, plus drags with inertia that hand control back by easing
 * home to the iso pose and restarting the loop at its hold.
 * pose(t) → quaternion for loop time t. home → the pose the loop starts and ends in.
 */
export class Spinner {
  constructor(el, { pose, period, home = ISO, onInput } = {}) {
    this.pose = pose;
    this.period = period;
    this.home = home;
    this.q = home.slice();
    this.loopStart = performance.now() / 1000;
    this.mode = 'loop'; // loop | drag | coast | return
    this.vel = [0, 0]; // radians/s about view y (x drag) and x (y drag)
    this.onInput = onInput;
    let last = null;
    let lastT = 0;
    const down = (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      el.setPointerCapture?.(e.pointerId);
      last = [e.clientX, e.clientY];
      lastT = performance.now();
      this.mode = 'drag';
      this.vel = [0, 0];
      el.style.cursor = 'grabbing';
      this.onInput?.();
    };
    const move = (e) => {
      if (this.mode !== 'drag' || !last) return;
      const now = performance.now();
      const dt = Math.max(1, now - lastT) / 1000;
      const dx = e.clientX - last[0];
      const dy = e.clientY - last[1];
      const k = 0.0085;
      this.rotateView(dx * k, dy * k);
      const a = 0.35;
      this.vel = [this.vel[0] * (1 - a) + ((dx * k) / dt) * a, this.vel[1] * (1 - a) + ((dy * k) / dt) * a];
      last = [e.clientX, e.clientY];
      lastT = now;
    };
    const up = () => {
      if (this.mode !== 'drag') return;
      last = null;
      el.style.cursor = 'grab';
      if (performance.now() - lastT > 80) this.vel = [0, 0];
      this.mode = 'coast';
      this.idle = 0;
    };
    el.style.cursor = 'grab';
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }
  rotateView(ax, ay) {
    // drag right turns the cube right (about view y); drag down tips it toward you (about view x)
    const r = quat.mul(quat.axisAngle([0, 1, 0], ax), quat.axisAngle([1, 0, 0], ay));
    this.q = quat.norm(quat.mul(r, this.q));
  }
  /** Advance by dt seconds at wall time now; returns the orientation and loop time. */
  step(now, dt, frozen = false) {
    if (this.mode === 'loop') {
      const t = frozen ? 0 : (now - this.loopStart) % this.period;
      this.q = this.pose(t);
      return { q: this.q, t };
    }
    if (this.mode === 'coast') {
      const decay = Math.exp(-dt * 1.6);
      this.vel = [this.vel[0] * decay, this.vel[1] * decay];
      this.rotateView(this.vel[0] * dt, this.vel[1] * dt);
      this.idle += dt;
      if (Math.hypot(...this.vel) < 0.08 && this.idle > 1.4) {
        this.mode = 'return';
        this.from = this.q.slice();
        this.retT = 0;
        this.retDur = clamp(0.6 + quat.angle(this.from, this.home) * 0.45, 0.8, 1.8);
      }
    } else if (this.mode === 'return') {
      this.retT += dt;
      const k = clamp(this.retT / this.retDur);
      this.q = quat.slerp(this.from, this.home, ease.inOutQuint(k));
      if (k >= 1) {
        this.mode = 'loop';
        this.loopStart = now;
      }
    }
    return { q: this.q, t: 0 };
  }
}

/** Runs draw(now, dt) every frame unless capturing; exposes __frame(t) and __ready for the capture tools. */
export function run(draw, { frame } = {}) {
  window.__frame = (t) => frame(t);
  if (capture) {
    frame(0);
    window.__ready = true;
    return;
  }
  let prev = performance.now() / 1000;
  let firstDone = false;
  window.__frames = 0;
  const tick = () => {
    window.__frames++;
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, now - prev);
    prev = now;
    draw(now, dt);
    if (!firstDone) {
      firstDone = true;
      window.__ready = true;
    }
    if (!document.hidden) requestAnimationFrame(tick);
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      prev = performance.now() / 1000;
      requestAnimationFrame(tick);
    }
  });
  requestAnimationFrame(tick);
}
