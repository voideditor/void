import { useEffect, useRef } from "react";
import { useShown } from "./kept";

// The arrival behind a project's page (docs/design.md, The arrival): static in the page's own ink that a ragged front
// crosses, from a side picked each time, leaving an ordered dither of a soft field behind it; still within SETTLE seconds,
// and not drawn again after. One canvas a cell to a pixel, scaled up unsmoothed (its CSS), so a frame is about a hundred
// thousand pixels; only its ink is the theme's (its `color`, --text), over the page's own background, which it leaves alone.

/** A cell's side, in CSS pixels (the canvas's CSS rounds its box up to whole cells: styles.css). */
const CELL = 3;
/** How long the wipe takes, in seconds (Mathew, Dec 31: "1.5s animation transition not 3"; 3 till then). */
const SETTLE = 1.5;
/** A lit cell's ink, as a share of --text; on a light page a little more, where the same share reads fainter. */
const INK = 0.12;
const INK_LIGHT = 0.13;
/** The static ahead of the front, beside the pattern it becomes: quieter (Mathew, Dec 31: "the static effects are too strong in fadein"). */
const STATIC = 0.45;

const VERTEX = `#version 300 es
void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2)); gl_Position=vec4(p*2.-1.,0.,1.); }`;

// A cell each fragment. sd: a number for this arrival; nz: noise per cell, changing as time goes; field: the soft field the
// pattern's made of, somewhere else each time; bayer8: the ordered thresholds. Nothing depends on uT once it reaches uD.
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uCells; uniform float uT,uD,uSeed,uStatic,uAlpha; uniform vec3 uInk;
out vec4 o;
const float TAU=6.28318530718;
const float PX=${CELL}.;
float h11(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
float h21(vec2 p){ vec3 p3=fract(vec3(p.xyx)*.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float h31(vec3 p3){ p3=fract(p3*.1031); p3+=dot(p3,p3.zyx+31.32); return fract((p3.x+p3.y)*p3.z); }
float vn3(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
float fbm3(vec3 p){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*vn3(p); p=p*2.03+vec3(13.,7.,3.); a*=.5; } return s; }
float bayer2(vec2 a){ a=floor(a); return fract(a.x/2.+a.y*a.y*.75); }
#define bayer4(a) (bayer2(.5*(a))*.25+bayer2(a))
#define bayer8(a) (bayer4(.5*(a))*.25+bayer2(a))
float sd(float k){ return h11(uSeed*1.371+k*7.13+.5); }
float nz(vec2 c,float tau){ float f=floor(tau); return mix(h21(c+f*13.7+uSeed),h21(c+(f+1.)*13.7+uSeed),smoothstep(0.,1.,tau-f)); }
void main(){
  vec2 c=vec2(floor(gl_FragCoord.x),uCells.y-1.-floor(gl_FragCoord.y));
  float W=uCells.x*PX, H=uCells.y*PX, U=min(W,H);
  vec2 p=(c+.5)*PX;
  float s=clamp(uT/uD,0.,1.);
  float a=sd(3.)*TAU; vec2 dir=vec2(cos(a),sin(a)); float ext=abs(dir.x)*W+abs(dir.y)*H;
  float u=dot(p-vec2(W,H)*.5,dir)/ext+.5;
  float locked=step(u+(h21(c+7.)-.5)*.3,(1.-pow(1.-s,2.2))*1.5-.2);
  float fl=step(nz(c,uT*18.),.3);
  vec2 q=(p-vec2(W,H)*.5)/U;
  float field=smoothstep(.3,.84,fbm3(vec3(q*1.1+sd(1.)*40.,sd(2.)*9.)))*.6;
  float ord=step(bayer8(c)+.03,field);
  float al=uAlpha*mix(fl*uStatic,ord,locked)*smoothstep(0.,.2*uD,uT);
  o=vec4(uInk*al,al);
}`;

type Uniforms = Record<"uCells" | "uT" | "uD" | "uSeed" | "uStatic" | "uAlpha" | "uInk", WebGLUniformLocation | null>;
type Rgb = [number, number, number];

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const darkScheme = window.matchMedia("(prefers-color-scheme: dark)");

/** The canvas's ink, the theme's --text (its CSS `color`), as 0..1. */
function inkOf(canvas: HTMLCanvasElement): Rgb {
  const [r = 0, g = 0, b = 0] = (getComputedStyle(canvas).color.match(/[\d.]+/g) ?? []).map((n) => Number(n) / 255);
  return [r, g, b];
}

/**
 * The shader, compiling. Asked for without waiting where the driver can compile aside (KHR_parallel_shader_compile):
 * `uniforms` gives them once it has, null till then, and `failed` says it never will.
 */
function shaderOf(gl: WebGL2RenderingContext) {
  const aside = gl.getExtension("KHR_parallel_shader_compile");
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  let found: Uniforms | null = null;
  let failed = false;
  const uniforms = (): Uniforms | null => {
    if (found || failed) return found;
    if (aside && gl.getProgramParameter(program, aside.COMPLETION_STATUS_KHR) !== true) return null;
    failed = gl.getProgramParameter(program, gl.LINK_STATUS) !== true;
    if (failed) return null;
    gl.useProgram(program);
    const at = (name: string) => gl.getUniformLocation(program, name);
    found = { uCells: at("uCells"), uT: at("uT"), uD: at("uD"), uSeed: at("uSeed"), uStatic: at("uStatic"), uAlpha: at("uAlpha"), uInk: at("uInk") };
    return found;
  };
  return { uniforms, failed: () => failed };
}

/** A frame: the wipe `t` seconds in, of the arrival `seed`, in `ink`. */
function paint(gl: WebGL2RenderingContext, u: Uniforms, look: { seed: number; ink: Rgb }, t: number) {
  const { width, height } = gl.canvas;
  if (width === 0 || height === 0) return;
  gl.viewport(0, 0, width, height);
  gl.uniform2f(u.uCells, width, height);
  gl.uniform1f(u.uT, t);
  gl.uniform1f(u.uD, SETTLE);
  gl.uniform1f(u.uSeed, look.seed);
  gl.uniform1f(u.uStatic, STATIC);
  // A dark ink is a light page's.
  gl.uniform1f(u.uAlpha, look.ink[0] + look.ink[1] + look.ink[2] < 1.5 ? INK_LIGHT : INK);
  gl.uniform3f(u.uInk, ...look.ink);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

/** What a layer answers to besides its page: its box's size and the theme (`again`), and motion reduced or the window hidden (`rest`). Returns what stops it. */
function listen(box: HTMLElement, again: () => void, rest: () => void) {
  // The theme's colors come a frame after its name.
  const recolor = () => requestAnimationFrame(again);
  const hidden = () => document.visibilityState !== "visible" && rest();
  const sized = new ResizeObserver(again);
  sized.observe(box);
  darkScheme.addEventListener("change", recolor);
  reducedMotion.addEventListener("change", rest);
  document.addEventListener("visibilitychange", hidden);
  return () => {
    sized.disconnect();
    darkScheme.removeEventListener("change", recolor);
    reducedMotion.removeEventListener("change", rest);
    document.removeEventListener("visibilitychange", hidden);
  };
}

type Layer = { arrive: () => void; leave: () => void; end: () => void };

/**
 * A canvas's layer: its one WebGL context, made here and let go by `end`. `arrive` starts a wipe, a new one each time;
 * `leave` ends it where it'll settle (the page out of sight). It draws a frame at a time while a wipe's going and the
 * window shows, then never: at once whole where motion's reduced or the window's hidden, and again only as its size or
 * the theme changes, the same frame in the new one.
 */
function layerOf(canvas: HTMLCanvasElement, box: HTMLElement): Layer | null {
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
  const shader = gl && shaderOf(gl);
  if (!gl || !shader) return null;
  gl.bindVertexArray(gl.createVertexArray());
  const look = { seed: 0, ink: inkOf(canvas) };
  // Its wipe: when it started (the first frame its shader could draw), how far in the last frame drawn was, whether it's
  // still going, and whether it's to end at once.
  let started: number | null = null;
  let at = 0;
  let going = false;
  let whole = false;
  let frame = 0;

  const draw = (t: number) => {
    const u = shader.uniforms();
    if (!u) return;
    at = t;
    paint(gl, u, look, t);
  };
  /** Its cells, as many as its box holds (the canvas's CSS box is that many whole cells). */
  const fit = () => {
    const width = Math.ceil(box.clientWidth / CELL), height = Math.ceil(box.clientHeight / CELL);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
  };
  const settle = () => {
    going = false;
    draw(SETTLE);
    box.dataset.arrival = "settled";
  };
  const tick = (now: number) => {
    if (shader.failed()) return;
    // Its shader not there yet: a look a frame, nothing drawn, its clock not started.
    if (!shader.uniforms()) {
      frame = requestAnimationFrame(tick);
      return;
    }
    started ??= now;
    const t = (now - started) / 1000;
    if (whole || t >= SETTLE || reducedMotion.matches || document.visibilityState !== "visible") return settle();
    draw(t);
    frame = requestAnimationFrame(tick);
  };
  const arrive = () => {
    cancelAnimationFrame(frame);
    look.seed = 1 + Math.random() * 900;
    started = null;
    going = true;
    whole = false;
    box.dataset.arrival = "arriving";
    fit();
    frame = requestAnimationFrame(tick);
  };
  /** Whole at once: now if it can draw (no frame comes to a hidden window), else as soon as it can. */
  const leave = () => {
    if (!going) return;
    whole = true;
    if (shader.uniforms()) {
      cancelAnimationFrame(frame);
      settle();
    }
  };
  /** The same frame again, in the theme's ink and at its size now: nothing replays. */
  const again = () => {
    fit();
    look.ink = inkOf(canvas);
    draw(at);
  };
  const unlisten = listen(box, again, leave);
  const end = () => {
    cancelAnimationFrame(frame);
    going = false;
    unlisten();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  return { arrive, leave, end };
}

/**
 * The arrival, behind everything on a project's page: a wipe each time the page is come to (`page`: whose it is; the same
 * one left and come back to, kept or not, too), then still. `under`: what's over it. Nothing waits on it: its context and
 * its shader are made after the page's first frame, and its box is there from that frame, empty, where it stays. Out of
 * the way of clicks, and of what reads the page aloud.
 */
export function VoidArrival({ page, under }: { page: string; under: "welcome" | "rows" }) {
  const shown = useShown();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<Layer | null>(null);
  const arriving = useRef(false);
  useEffect(() => {
    // After the frame the page is first drawn in.
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        if (!canvas.current || !box.current) return;
        layer.current = layerOf(canvas.current, box.current);
        if (arriving.current) layer.current?.arrive();
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      layer.current?.end();
      layer.current = null;
    };
  }, []);
  useEffect(() => {
    arriving.current = shown;
    if (shown) layer.current?.arrive();
    else layer.current?.leave();
  }, [shown, page]);
  return (
    <div ref={box} className="void-arrival" data-under={under} aria-hidden="true">
      <canvas ref={canvas} />
    </div>
  );
}
