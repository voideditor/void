// The welcome screen every hero concept shares. A page calls shell({ theme }) and draws its mark into the stage.
// URL: ?frame=0 full bleed (no window) · ?theme=light|dark · ?copy=0 the mark alone · ?capture=1 frames are driven
// by window.__frame(t) (for video export) · ?t=seconds a still at that moment.
import { drawLogo } from '../lib/void-core.js';

const HISTORY_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>';

export const params = new URLSearchParams(location.search);

export function shell({ theme = 'light', copy = true } = {}) {
  const t = params.get('theme') || theme;
  document.documentElement.dataset.theme = t;
  const frameless = params.get('frame') === '0';
  document.body.classList.toggle('frameless', frameless);
  const showCopy = copy && params.get('copy') !== '0';

  document.body.insertAdjacentHTML(
    'beforeend',
    `<div class="backdrop"><div class="window">
      <div class="stage"></div>
      <div class="titlebar"><span class="lights"><i></i><i></i><i></i></span><span class="brand"><canvas></canvas>Void</span></div>
      ${
        showCopy
          ? `<main class="copy">
        <h1>Welcome to<br>Void</h1>
        <p>Write what you want as a spec, an item a line. Agents work through it, each in its own worktree.</p>
        <div class="actions"><button class="button primary" type="button">Open a project</button><button class="button" type="button">Connect a provider</button></div>
        <div class="rule"></div>
        <div class="aside">${HISTORY_ICON}<span>Continue a chat from Claude Code, Codex or OpenCode</span></div>
      </main>`
          : ''
      }
    </div></div>`,
  );
  const win = document.querySelector('.window');
  const stage = document.querySelector('.stage');
  drawBrand(document.querySelector('.brand canvas'), t);

  const listeners = new Set();
  const size = () => {
    const r = win.getBoundingClientRect();
    return { w: r.width, h: r.height, dpr: Math.min(3, window.devicePixelRatio || 1) };
  };
  new ResizeObserver(() => listeners.forEach((f) => f(size()))).observe(win);

  return {
    theme: t,
    frameless,
    showCopy,
    win,
    stage,
    size,
    onResize: (f) => listeners.add(f),
    /** A canvas filling the stage, kept at the window's size in device pixels. */
    canvas(opts = {}) {
      const c = document.createElement('canvas');
      stage.appendChild(c);
      const fit = (initial) => {
        const { w, h, dpr } = size();
        const W = Math.round(w * dpr);
        const H = Math.round(h * dpr);
        if (c.width !== W || c.height !== H) {
          c.width = W;
          c.height = H;
          if (initial !== true) opts.onResize?.(W, H, dpr);
        }
      };
      fit(true);
      listeners.add(fit);
      return c;
    },
  };
}

/** The faithful cube, small, beside the name in the title bar. */
function drawBrand(c, theme) {
  const css = 22;
  const dpr = Math.min(3, window.devicePixelRatio || 1) * 2;
  c.width = c.height = Math.round(css * dpr);
  const ctx = c.getContext('2d');
  const s = c.width;
  drawLogo(ctx, { cx: s / 2, cy: s / 2, edge: s * 0.485, shadow: false, outline: theme === 'dark', hairlineWidth: 0.02 });
}

/**
 * Runs an animation: requestAnimationFrame normally; in capture mode, window.__frame(t) draws instant t;
 * with ?t= or reduced motion, one still at that time (or at `rest`).
 */
export function animate(draw, { rest = 0 } = {}) {
  const capture = params.get('capture') === '1';
  const still = params.has('t') ? +params.get('t') : null;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.__frame = (t) => draw(t);
  if (capture) {
    draw(0);
    window.__ready = true;
    return;
  }
  if (still !== null || reduced) {
    const at = still ?? rest;
    draw(at);
    addEventListener('resize', () => draw(at));
    window.__ready = true;
    return;
  }
  const t0 = performance.now();
  const tick = (now) => {
    draw((now - t0) / 1000);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__ready = true;
}

export const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const mix = (a, b, t) => a + (b - a) * t;
export function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
