// The site's hero, as the big-screen concept "Monolith" (brand/void-logo/hero/monolith.html): a night sky with a milky
// band rising left to right and stars, a low camera, and the cube enormous and solid, the icon's band and smudge on its
// faces, rising out of the bottom of the hero; its edges plain, thin white lines. As the page loads the camera swings a
// few degrees round it, turning it leftward, and stays there. Every sixteen
// seconds the asteroid flies straight away from us, at the 33.6° its smudge has on the icon: seen from here it heads for
// the point its flight vanishes at, smaller, dimmer and slower the farther it gets, never quite reaching it, its tail the
// stretch of flight just behind it. As the page scrolls, the cube rises a little faster than the page. Runs only while the
// hero is on screen; with reduced motion it is one still, as the concept's rest.
//
// The cube costs most of a frame (its faces' grain and the V's light, many times the sky), and once the camera has
// swung round it doesn't change: it's drawn, multisampled, into a layer of its own, again only while the camera swings
// (20 times a second: it turns less than a pixel a frame) or when the screen's size or the copy's place changes. The
// sky's still part (its night, glow, band and dust) is drawn into a texture of its own as the screen's size changes, and
// each frame only its stars and the asteroid are added to it and the layer laid over them.
// The layer reaches further down than the screen, as far as the scroll raises the cube: raising it is a shift of the
// lens, the same picture moved up, so scrolling only moves the layer.
import { createCube, createInterior, fullscreen, I3 } from './gl-cube.js';

// 'solid': "Monolith", the band and smudge on the cube's faces; 'through': "Monolith, through"
// (brand/void-logo/hero/monolith-through.html), the band a haze through its inside and stars at depth
const LOOK = 'through';

const T = 16; // the loop, seconds
const PARALLAX = 0.1; // how far the cube rises, as a share of the scroll
// The camera's swing as the page loads: from 45° round the cube to REST (its turn to the camera's right turning the cube
// leftward), over SWING seconds, easing to a stop.
const REST = Math.PI / 4 + 0.05;
const SWING = 4;
// On a wide screen the cube's left side is BESIDE of the way across (the copy ends at 46%) and its right side OVER of the
// width past the right edge; its foot at least FOOT of the height past the bottom edge.
const BESIDE = 0.52;
const OVER = 0.015;
const FOOT = 0.06;
// The asteroid: it appears COMET_AT seconds into each loop and flies straight away from us at an even speed, its depth
// 1 + RECEDE·t after t seconds (1: as near as it comes); its tail is the last TAIL seconds of its flight.
const COMET_AT = 2;
const RECEDE = 0.3;
const TAIL = 1.6;

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * How far up, down, left and right the cube (-1 to 1) reaches on screen, in clip units for a lens of focal length 1 and
 * a square screen (they scale with the one and shrink across with the other), seen from eye toward target: its corners'.
 */
function reach(eye, target) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = (a) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  };
  const back = norm(sub(eye, target));
  const side = norm([back[2], 0, -back[0]]); // up × back, up being +y
  const up = [back[1] * side[2] - back[2] * side[1], back[2] * side[0] - back[0] * side[2], back[0] * side[1] - back[1] * side[0]];
  const r = { top: -Infinity, bottom: Infinity, left: Infinity, right: -Infinity };
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
    const d = sub([x, y, z], eye);
    const depth = -dot(d, back);
    const v = dot(d, up) / depth;
    const u = dot(d, side) / depth;
    r.top = Math.max(r.top, v);
    r.bottom = Math.min(r.bottom, v);
    r.left = Math.min(r.left, u);
    r.right = Math.max(r.right, u);
  }
  return r;
}

/**
 * Mounts the hero on canvas (sized by CSS); returns a function that stops it. topAt, if given, says how far down the
 * canvas (CSS px) the cube's top should be on a wide screen; the cube then reaches from just right of the middle
 * (BESIDE of the width, by the copy) to a little past the right edge (OVER of the width), and past the bottom edge.
 */
export function mountMonolith(canvas, { topAt } = {}) {
  // The page's own buffer gets only full-screen passes, the sky and the cube's layer: nothing in it to antialias.
  // On software renderers a single frame can take hundreds of milliseconds. Keep the cube, drawn once.
  const fast = canvas.getContext('webgl2', { antialias: false, failIfMajorPerformanceCaveat: true });
  const gl = fast || canvas.getContext('webgl2', { antialias: false });
  if (!gl) return () => {};
  // The two front walls keep their texture; the rear walls and caps close the cube in solid black. Neither needs its faces'
  // band and asteroid made (a sixth of a second's work, as the page loads), but the front walls in the solid look: through,
  // they're only grained, that light coming from inside; the rear ones are unlit.
  const cube = createCube(gl, { faces: ['left', 'right'], layers: LOOK !== 'through' });
  const rear = createCube(gl, { faces: ['top', 'back', 'rear', 'bottom'], layers: false });
  // through: the V runs on past the faces it crosses far enough to reach the cube's edges, where it's cut (toEdges)
  const inside = LOOK === 'through' ? createInterior(gl, { stars: 1600, outside: 0.8 }) : null;
  let reduced = !fast || matchMedia('(prefers-reduced-motion: reduce)').matches;

  // the sky's hash, and its value noise in octaves
  const HASH = `
    uint pcg(uint v){ uint s=v*747796405u+2891336453u; uint w=((s>>((s>>28u)+4u))^s)*277803737u; return (w>>22u)^w; }
    float h(ivec2 p, uint k){ return float(pcg(uint(p.x)*1597334677u ^ pcg(uint(p.y)^k)))/4294967295.0; }`;
  const NOISE = `
    float vn(vec2 x, uint k){ vec2 i=floor(x), f=x-i; vec2 w=f*f*(3.0-2.0*f); ivec2 c=ivec2(i)+4096;
      return mix(mix(h(c,k),h(c+ivec2(1,0),k),w.x), mix(h(c+ivec2(0,1),k),h(c+ivec2(1,1),k),w.x), w.y); }
    float fbm(vec2 x){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s+=a*vn(x, uint(i)*31u); x*=2.03; a*=0.5; } return s; }`;
  // the sky's unit: the hero's height, or its width over 2.4 on a screen wider than that, as the still covers the hero
  // (scripts/render-sky.mjs): all of it in the unit, from the top left, so the still lies on it at any size
  const UNIT = 'max(uRes.y, uRes.x / 2.4)';

  // The sky's still part, two thirds of its work a pixel: its night, warming toward the horizon, the glow under the hero,
  // the milky band and its dust; and in a, the band's strength, which the stars are thicker for (a share of BAND_MAX).
  // Smooth, it's drawn at half the screen's pixels each way into a texture of its own (ground), only as the screen's size
  // changes; each frame the stars and the asteroid are added to it.
  const BAND_MAX = 1.5;
  const groundPass = fullscreen(gl, `#version 300 es
    precision highp float;
    uniform vec2 uRes, uScale, uGlow; // the screen (device px); the screen's px to a texel; the glow's middle
    out vec4 o;
    ${HASH}
    ${NOISE}
    void main(){
      vec2 f = gl_FragCoord.xy * uScale; // the screen's place this texel stands for
      vec2 p = vec2(f.x, uRes.y - f.y); // top-left origin, device px
      vec2 q = p / ${UNIT}; // sky units
      // night, warming toward the horizon under the hero
      vec3 c = mix(vec3(13.0,12.0,11.0), vec3(30.0,27.0,24.0), smoothstep(0.25, 1.15, q.y)) / 255.0;
      float g = length((p - uGlow) / vec2(uRes.y * 0.9, uRes.y * 0.45));
      c += vec3(0.055, 0.048, 0.04) * exp(-g * g * 2.2);
      // a milky band, rising left to right, like the icon's
      vec2 dir = normalize(vec2(1.0, -0.42));
      float across = dot(q - vec2(0.9, 0.55), vec2(-dir.y, dir.x));
      float band = exp(-across * across / 0.016) * (0.55 + 0.9 * fbm(q * 3.0 + 1.7));
      float dust = smoothstep(0.42, 0.78, fbm(q * 5.5 + 9.1));
      c += vec3(0.05, 0.047, 0.044) * band * (1.0 - 0.6 * dust);
      o = vec4(c, band / ${BAND_MAX.toFixed(1)});
    }`);

  const sky = fullscreen(gl, `#version 300 es
    precision highp float;
    uniform vec2 uRes; uniform float uT, uLife, uBright, uWH, uWE; uniform vec2 uHead, uEnd;
    uniform sampler2D uGround; // the sky's still part
    uniform sampler2D uLayer; uniform int uOff; // the cube's layer, and how far up in it this pixel is (it's raised)
    out vec4 o;
    ${HASH}
    void main(){
      // the cube in front, its light premultiplied: where it's solid there's no sky to see
      vec4 cube = texelFetch(uLayer, ivec2(gl_FragCoord.xy) + ivec2(0, uOff), 0);
      if (cube.a > 0.999) { o = vec4(cube.rgb, 1.0); return; }
      vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y); // top-left origin, device px
      float unit = ${UNIT};
      vec4 ground = texture(uGround, gl_FragCoord.xy / uRes);
      vec3 c = ground.rgb;
      float band = ground.a * ${BAND_MAX.toFixed(1)};
      // stars, denser in the band, as many to the sky at any size: 9px apart on a 900px hero
      float cell = unit / 100.0;
      vec2 gc = p / cell; ivec2 c0 = ivec2(floor(gc));
      float st = 0.0;
      for (int j=-1;j<=1;j++) for (int i=-1;i<=1;i++){
        ivec2 cc = c0 + ivec2(i,j) + 4096;
        float dens = 0.07 + 0.22 * band;
        if (h(cc, 3u) > dens) continue;
        vec2 sp = vec2(cc - 4096) + vec2(h(cc,4u), h(cc,5u));
        float b = pow(h(cc,6u), 7.0);
        float tw = 0.8 + 0.2 * sin(6.2831853 * uT / ${T.toFixed(1)} * floor(2.0 + 7.0*h(cc,7u)) + 6.283*h(cc,8u)); // whole cycles per loop
        float r = (0.5 + 1.1*b) * unit / 900.0;
        float d = length((gc - sp) * cell);
        st += (0.12 + 1.1*b) * tw * exp(-d*d/(2.0*r*r));
      }
      c += vec3(0.95, 0.93, 0.9) * st * 0.7;
      // the asteroid: its head at uHead (uWH wide); its tail the stretch of its flight behind it, from the head back to
      // uEnd, widening to uWE there (nearer us), fading from the head; all of it uBright for how far away it is
      if (uLife > 0.0) {
        vec2 seg = uEnd - uHead;
        vec2 d = p - uHead;
        float q = clamp(dot(d, seg) / max(dot(seg, seg), 1e-4), 0.0, 1.0);
        vec2 off = d - seg * q;
        float w = mix(uWH, uWE, q);
        float tail = pow(1.0 - q, 1.7) * exp(-dot(off, off) / (2.0 * w * w)) * sqrt(uWH / w);
        float head = exp(-dot(d, d) / (2.0 * pow(uWH * 1.5, 2.0)));
        c += vec3(0.86, 0.84, 0.8) * (0.55 * tail + 0.9 * head) * uLife * uBright;
      }
      o = vec4(cube.rgb + c * (1.0 - cube.a), 1.0);
    }`);

  // The cube's layer: a texture as wide as the screen and e px taller, drawn into through a multisampled buffer (kept
  // only while it's being drawn again and again, as the camera swings); the sky's pass lays it over the sky, raised.
  const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0);
  let layer = null; // { W, H, e, tex, fb, ms: { fb, color, depth } | null, key }
  const freeMs = () => {
    if (!layer?.ms) return;
    gl.deleteFramebuffer(layer.ms.fb);
    gl.deleteRenderbuffer(layer.ms.color);
    gl.deleteRenderbuffer(layer.ms.depth);
    layer.ms = null;
  };
  const freeLayer = () => {
    if (!layer) return;
    freeMs();
    gl.deleteTexture(layer.tex);
    gl.deleteFramebuffer(layer.fb);
    layer = null;
  };
  const layerFor = (W, H, e) => {
    if (layer && (layer.W !== W || layer.H !== H || layer.e !== e)) freeLayer();
    if (!layer) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H + e);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      layer = { W, H, e, tex, fb, ms: null, key: null };
    }
    if (!layer.ms) {
      const store = (format) => {
        const rb = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, W, H + e);
        return rb;
      };
      const color = store(gl.RGBA8);
      const depth = store(gl.DEPTH_COMPONENT24);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
      layer.ms = { fb, color, depth };
    }
    return layer;
  };

  // The sky's still part (groundPass), half the screen's pixels each way: in half floats where the GPU can draw into them,
  // else in bytes. Drawn again only when the screen's size, or its layout, changes.
  const floats = !!gl.getExtension('EXT_color_buffer_float');
  let ground = null; // { tex, fb, w, h, key }
  const freeGround = () => {
    if (!ground) return;
    gl.deleteTexture(ground.tex);
    gl.deleteFramebuffer(ground.fb);
    ground = null;
  };
  function drawGround(W, H, narrow) {
    const key = `${W} ${H} ${narrow}`;
    if (ground?.key === key) return;
    const gw = Math.ceil(W / 2);
    const gh = Math.ceil(H / 2);
    if (ground && (ground.w !== gw || ground.h !== gh)) freeGround();
    if (!ground) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, floats ? gl.RGBA16F : gl.RGBA8, gw, gh);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      ground = { tex, fb, w: gw, h: gh, key: null };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, ground.fb);
    gl.viewport(0, 0, gw, gh);
    gl.useProgram(groundPass.prog);
    gl.uniform2f(groundPass.u('uRes'), W, H);
    gl.uniform2f(groundPass.u('uScale'), W / gw, H / gh);
    gl.uniform2f(groundPass.u('uGlow'), (narrow ? 0.8 : 0.74) * W, 1.02 * H);
    groundPass.draw();
    ground.key = key;
  }

  let w = 0;
  let h = 0;
  let dpr = 1;
  let device = 0; // the screen's pixel ratio, as of the last fit (dpr is it, at most 2, or less on a big screen)
  let roof = null; // where the cube's top is, CSS px down the canvas, beside the copy (topAt's)
  let dirty = true; // the canvas's size (or the copy's place) to be read again
  const readRoof = () => {
    roof = topAt?.() ?? null;
  };
  const fit = () => {
    dirty = false;
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    device = window.devicePixelRatio || 1;
    dpr = Math.min(fast ? 2 : 1, device);
    if (w * h * dpr * dpr > 5.2e6) dpr = Math.sqrt(5.2e6 / (w * h)); // a big screen at full density costs too much
    const W = Math.max(1, Math.round(w * dpr));
    const H = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    readRoof();
  };

  /** The cube, at time t (its camera swinging till SWING), into its layer: the screen's W × H and e px more below. */
  function drawCube(t, W, H, e, narrow) {
    const L = layerFor(W, H, e);
    const Hc = H + e;
    gl.bindFramebuffer(gl.FRAMEBUFFER, L.ms.fb);
    gl.viewport(0, 0, W, Hc);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // a low camera; it swings round to its rest as the page loads (t: seconds since then), and stays
    const yaw = Math.PI / 4 + (REST - Math.PI / 4) * Math.sin((Math.PI / 2) * Math.min(t / SWING, 1));
    const dist = 6.4;
    const eye = [Math.sin(yaw) * dist, -0.32, Math.cos(yaw) * dist];
    // the camera aims off to the left so the cube sits right of center. Beside the copy, its top is level with the
    // copy's name (roof), it reaches from by the copy to a little past the right edge, and past the bottom edge (all from
    // the camera's rest, so its swing doesn't change its size); without roof, its middle is the hero's. On a narrow
    // screen, under the copy, it rises from the bottom edge (lower on a phone held upright). (As the page scrolls the lens
    // shifts up, so the cube rises a little faster than the page: the layer, raised.)
    const low = h > w ? 0.24 : 0;
    let aim = [0, 0.55, 0];
    let fov = 0.62;
    let shift = [0.62, -0.32 - low];
    if (!narrow) {
      aim = [0, 0, 0];
      fov = 0.68;
      shift = [0.5 * (h / w) * 1.6, -0.04]; // seen from below its middle, it looks a touch high
      if (roof != null) {
        const r = reach([Math.sin(REST) * dist, -0.32, Math.cos(REST) * dist], aim);
        const aspect = W / H;
        const top = 1 - (2 * roof) / h;
        const left = 2 * BESIDE - 1;
        const right = 1 + 2 * OVER;
        // as big as reaching from left to right takes, or bigger if its foot would show (on a squarer screen), its left
        // side kept by the copy, so then it runs further off the right
        const f = Math.max((aspect * (right - left)) / (r.right - r.left), (top + 1 + 2 * FOOT) / (r.top - r.bottom));
        fov = 2 * Math.atan(1 / f);
        shift = [left - (f * r.left) / aspect, top - f * r.top];
      }
    }
    // the layer is e px taller than the screen, below it: the same lens, so that its top H rows are the screen's
    const f = H / Hc / Math.tan(fov / 2);
    const state = {
      R: I3,
      width: W,
      height: Hc,
      camera: { kind: 'persp', eye, target: aim, fov: 2 * Math.atan(1 / f), shift: [shift[0], (shift[1] * H + e) / Hc] },
      cells: 520,
      grain: 0.85,
      stars: 1.3,
      band: 1.5,
      // its edges plain, thin and white: a line a little over a pixel of the page wide, wherever it is, on every edge seen,
      // the silhouette's too
      hair: 0,
      hairPx: 1.2 * dpr,
      hairLum: 255,
      outline: 1,
      gain: 0.95,
      seed: 11,
    };
    if (inside) {
      // through: the faces only grained, and the light from inside
      cube.draw({ ...state, stars: 0, band: 0, asteroid: 0 });
      inside.draw({ ...state, starGain: 1.2, lineGain: 1.05, toEdges: true });
    } else cube.draw(state);
    // Draw last, with depth testing against the front walls, so interior light cannot brighten these faces.
    rear.draw({ ...state, gain: 0, hairLum: 0 });

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, L.ms.fb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, L.fb);
    gl.blitFramebuffer(0, 0, W, Hc, 0, 0, W, Hc, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /**
   * A frame at time t: the cube's layer drawn again if what it shows has changed (or is changing), and the sky's still part
   * if the screen's has; then the sky, under the cube. While the camera swings, the cube turns less than a pixel a frame,
   * so its layer is drawn again 20 times a second, not every frame: as smooth, for a third of the work.
   */
  let cubeAt = -Infinity; // when the cube's layer was last drawn
  function draw(t) {
    const W = canvas.width, H = canvas.height;
    const narrow = w < 860;
    const top = narrow ? null : roof;
    const e = Math.ceil(PARALLAX * h * dpr) + 1; // as far as the scroll raises the cube, in px
    const key = `${W} ${H} ${e} ${dpr} ${narrow} ${top}`;
    const swinging = t < SWING;
    const stale = !layer || layer.W !== W || layer.H !== H || layer.e !== e;
    if (stale || (swinging ? t - cubeAt >= 1 / 20 : layer.key !== key)) {
      drawCube(t, W, H, e, narrow);
      cubeAt = t;
      layer.key = swinging ? null : key;
      if (!swinging) freeMs();
    }
    drawGround(W, H, narrow);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    const tt = ((t % T) + T) % T;
    // the asteroid, high over the cube: where it appears, and the point its flight vanishes at, 0.36 of the width on at
    // 33.6°, or short of that so the point stays clear above the cube's top (nor is the end of its trail hidden behind
    // it). At depth z it's 1/z of the way from that point back to where it appeared, 1/z its size there; its tail
    // reaches back to where it was TAIL seconds before (nearer, so wider), and it dims as it goes, to nothing to speak
    // of by the loop's end, when it starts again
    const ang = (33.6 * Math.PI) / 180;
    const start = [(narrow ? 0.55 : 0.5) * W, 0.06 * H];
    const fly = top == null ? 0.36 * W : Math.min(0.36 * W, Math.max(0.1 * W, ((top * H) / h - 0.07 * H - start[1]) / Math.sin(ang)));
    const vanish = [start[0] + Math.cos(ang) * fly, start[1] + Math.sin(ang) * fly];
    const at = (z) => [vanish[0] + (start[0] - vanish[0]) / z, vanish[1] + (start[1] - vanish[1]) / z];
    const ct = tt - COMET_AT;
    const z = 1 + RECEDE * Math.max(ct, 0);
    const zEnd = Math.max(z - RECEDE * TAIL, 0.35);
    const wide = 0.0042 * 1.25 * H;
    const head = at(z);
    const end = at(zEnd);
    gl.useProgram(sky.prog);
    gl.uniform2f(sky.u('uRes'), W, H);
    gl.uniform1f(sky.u('uT'), tt);
    gl.uniform1f(sky.u('uLife'), ct > 0 ? smooth(0, 1, ct) * smooth(T, T - 1.5, tt) : 0); // by then a far, faint dot
    gl.uniform1f(sky.u('uBright'), 1 / z);
    gl.uniform1f(sky.u('uWH'), Math.max(wide / z, 0.6 * dpr));
    gl.uniform1f(sky.u('uWE'), Math.max(wide / zEnd, 0.6 * dpr));
    gl.uniform2f(sky.u('uHead'), head[0], head[1]);
    gl.uniform2f(sky.u('uEnd'), end[0], end[1]);
    // the cube over it, raised as the page scrolls: a share of the scroll, to the pixel
    const rise = reduced ? 0 : Math.round(PARALLAX * Math.min(Math.max(window.scrollY, 0), h) * dpr);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, ground.tex);
    gl.uniform1i(sky.u('uGround'), 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, layer.tex);
    gl.uniform1i(sky.u('uLayer'), 0);
    gl.uniform1i(sky.u('uOff'), e - Math.min(rise, e));
    sky.draw();
  }

  // Some software renderers accept failIfMajorPerformanceCaveat but still take hundreds of ms
  // per frame. After three consecutive slow frames use the reduced-motion still until unmount.
  let raf = 0;
  let visible = true;
  let frames = 0;
  let previous = 0;
  let slow = 0;
  let lastSize;
  const t0 = performance.now();
  const tick = (now) => {
    raf = 0;
    if (!visible) return;
    if (dirty || (window.devicePixelRatio || 1) !== device) fit();
    else if (++frames % 60 === 0) readRoof();
    slow = previous && now - previous > 100 ? slow + 1 : 0;
    previous = now;
    if (slow >= 3) reduced = true;
    if (reduced) {
      const size = `${canvas.width} ${canvas.height} ${roof}`;
      if (size !== lastSize) draw(6);
      lastSize = size;
      return;
    }
    draw((now - t0) / 1000);
    raf = requestAnimationFrame(tick);
  };
  const resize = () => {
    dirty = true;
    if (visible && !raf) raf = requestAnimationFrame(tick);
  };
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  document.fonts?.ready.then(resize);
  const io = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    previous = 0;
    if (visible && !raf) raf = requestAnimationFrame(tick);
  });
  io.observe(canvas);
  raf = requestAnimationFrame(tick);
  return () => {
    io.disconnect();
    ro.disconnect();
    cancelAnimationFrame(raf);
    raf = 0;
    visible = false;
    freeLayer();
    freeGround();
  };
}
