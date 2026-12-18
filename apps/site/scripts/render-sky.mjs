// Rebuild the hero's still after editing the sky in lib/void/monolith.js: its sky alone (no cube, no asteroid), as its
// first frame has it, for the hero to show while the canvas loads. 1000 px tall (the size a laptop's hero has) and 2.4
// times as wide, its glow where a 1.7:1 screen has it. Requires Google Chrome, cwebp and
// `npm ci --prefix brand/void-logo/tools` from the repo root.
// Run: node apps/site/scripts/render-sky.mjs
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const H = 1000;
const W = Math.round(2.4 * H);
const GLOW = 0.74 * 1.7 * H; // the live sky's glow is 0.74 of the screen's width across

const root = fileURLToPath(new URL('../../../', import.meta.url));
const out = fileURLToPath(new URL('../public/hero/', import.meta.url));
const { chromium } = createRequire(join(root, 'brand/void-logo/tools/package.json'))('playwright-core');
const source = readFileSync(new URL('../lib/void/monolith.js', import.meta.url), 'utf8');
const shader = source.match(/const sky = fullscreen\(gl, `([\s\S]*?)`\);/)?.[1];
const loop = source.match(/const T = ([\d.]+);/)?.[1];
if (!shader || !loop) throw new Error("monolith.js's sky shader, or its loop, wasn't found");
const fragment = shader.replace('${T.toFixed(1)}', Number(loop).toFixed(1));

const temp = mkdtempSync(join(tmpdir(), 'void-sky-'));
const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage();
  const png = await page.evaluate(
    ({ fragment, W, H, GLOW }) => {
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
      const compile = (type, text) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, text);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const p = gl.createProgram();
      // the fullscreen triangle, as gl-cube.js's fullscreen() draws it
      gl.attachShader(p, compile(gl.VERTEX_SHADER, `#version 300 es
        void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`));
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fragment));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      gl.useProgram(p);
      const u = (n) => gl.getUniformLocation(p, n);
      // its first frame's (t 0, the asteroid not yet out, a page's density), the cube's layer empty (a new texture's
      // all zeros)
      gl.uniform2f(u('uRes'), W, H);
      gl.uniform1f(u('uT'), 0);
      gl.uniform1f(u('uLife'), 0);
      gl.uniform1f(u('uBright'), 1);
      gl.uniform1f(u('uWH'), 1);
      gl.uniform1f(u('uWE'), 1);
      gl.uniform2f(u('uHead'), 0, 0);
      gl.uniform2f(u('uEnd'), 0, 0);
      gl.uniform2f(u('uGlow'), GLOW, 1.02 * H);
      const layer = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, layer);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H);
      gl.uniform1i(u('uLayer'), 0);
      gl.uniform1i(u('uOff'), 0);
      gl.viewport(0, 0, W, H);
      gl.bindVertexArray(gl.createVertexArray());
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return canvas.toDataURL('image/png');
    },
    { fragment, W, H, GLOW },
  );
  const still = join(temp, 'sky.png');
  writeFileSync(still, Buffer.from(png.slice(png.indexOf(',') + 1), 'base64'));
  execFileSync('cwebp', ['-quiet', '-q', '90', '-m', '6', '-sharp_yuv', still, '-o', join(temp, 'sky.webp')], { stdio: 'inherit' });
  mkdirSync(out, { recursive: true });
  copyFileSync(join(temp, 'sky.webp'), join(out, 'sky.webp'));
  console.log(`Updated the hero's still (${W}×${H}).`);
} finally {
  await browser.close();
  rmSync(temp, { recursive: true, force: true });
}
