// Draws ascii-core frames onto a 2D canvas the way a good terminal would: glyphs on a fixed cell grid,
// braille as round dots, half blocks as two square pixels per cell.

export const MONO = '"SF Mono", SFMono-Regular, ui-monospace, Menlo, Monaco, Consolas, "Liberation Mono", monospace';

/** Cell metrics for a font size: width from the font, height = lineHeight × size. */
export function cellMetrics(ctx, fontSize, lineHeight = 1.2, family = MONO) {
  ctx.font = `${fontSize}px ${family}`;
  const cw = ctx.measureText('MMMMMMMMMM').width / 10;
  const ch = fontSize * lineHeight;
  return { cw, ch, fontSize, family, aspect: cw / ch };
}

const rgb = (a, k) => `rgb(${a[k * 3]},${a[k * 3 + 1]},${a[k * 3 + 2]})`;

/** Draws frame f with its top-left cell at (x0, y0). m: cellMetrics. */
export function drawFrame(ctx, f, x0, y0, m, opts = {}) {
  const { cols, rows } = f;
  if (f.mode === 'blocks') {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const k = r * cols + c;
        if (f.kind[k] === 0) continue;
        const x = x0 + c * m.cw;
        const y = y0 + r * m.ch;
        // overlap by a hair so no seams show between cells; ▄ paints only the lower half, ▀ the upper (and its bg the lower)
        ctx.fillStyle = rgb(f.fg, k);
        if (f.ch[k] === '▄') ctx.fillRect(x, y + m.ch / 2, m.cw + 0.6, m.ch / 2 + 0.6);
        else ctx.fillRect(x, y, m.cw + 0.6, m.ch / 2 + 0.6);
        if (f.ch[k] === '▀' && (!f.bgOn || f.bgOn[k])) {
          ctx.fillStyle = rgb(f.bg, k);
          ctx.fillRect(x, y + m.ch / 2, m.cw + 0.6, m.ch / 2 + 0.6);
        }
      }
    }
    return;
  }
  if (f.mode === 'braille') {
    const dr = opts.dotRadius ?? Math.min(m.cw / 2, m.ch / 4) * 0.33;
    const byColor = new Map();
    for (let k = 0; k < cols * rows; k++) {
      const ch = f.ch[k];
      if (ch === ' ') continue;
      const key = rgb(f.fg, k);
      if (!byColor.has(key)) byColor.set(key, []);
      byColor.get(key).push(k);
    }
    const BITS = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]];
    for (const [color, cells] of byColor) {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (const k of cells) {
        const bits = f.ch[k].charCodeAt(0) - 0x2800;
        const c = k % cols;
        const r = (k / cols) | 0;
        for (let j = 0; j < 4; j++) {
          for (let i = 0; i < 2; i++) {
            if (!(bits & BITS[j][i])) continue;
            const x = x0 + c * m.cw + (i + 0.5) * (m.cw / 2);
            const y = y0 + r * m.ch + (j + 0.5) * (m.ch / 4);
            ctx.moveTo(x + dr, y);
            ctx.arc(x, y, dr, 0, Math.PI * 2);
          }
        }
      }
      ctx.fill();
    }
    return;
  }
  ctx.font = `${m.fontSize}px ${m.family}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const byColor = new Map();
  for (let k = 0; k < cols * rows; k++) {
    if (f.ch[k] === ' ') continue;
    const key = rgb(f.fg, k);
    if (!byColor.has(key)) byColor.set(key, []);
    byColor.get(key).push(k);
  }
  const dy = opts.baselineShift ?? m.fontSize * 0.04;
  for (const [color, cells] of byColor) {
    ctx.fillStyle = color;
    for (const k of cells) {
      const c = k % cols;
      const r = (k / cols) | 0;
      ctx.fillText(f.ch[k], x0 + (c + 0.5) * m.cw, y0 + (r + 0.5) * m.ch + dy);
    }
  }
}
