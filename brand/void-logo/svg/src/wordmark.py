"""Lockups: the cube with a wordmark, text set with HarfBuzz (kerning included) and written as outlines.

  python wordmark.py <fonts dir> <svg dir>

Reads the marks from the svg dir (void-flat.svg's faces, void-fractal.svg's defs) and writes lockup-*.svg.
Fonts: Inter (SIL OFL) from @fontsource/inter. Also draws "VOID" in the cube's own geometry: a V with 60° arms,
an O that is a flat-topped hexagon with the same 60° sides, an I, and a D that is half that hexagon.
"""
import re
import sys
import math
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

FONTS, OUT = sys.argv[1], sys.argv[2]


def shape(font_file, text, size, tracking_em=0.0, features=None):
    """Outline path for text at `size` px, baseline y=0, starting x=0. Returns (d, width, cap_height, x_height)."""
    tt = TTFont(font_file)
    upem = tt['head'].unitsPerEm
    # HarfBuzz reads sfnt, not WOFF2: hand it the decompressed font
    import io
    raw = io.BytesIO()
    tt.flavor = None
    tt.save(raw)
    tt = TTFont(io.BytesIO(raw.getvalue()))
    blob = hb.Blob(raw.getvalue())
    face = hb.Face(blob)
    font = hb.Font(face)
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(font, buf, features or {'kern': True, 'liga': True})
    gs = tt.getGlyphSet()
    order = tt.getGlyphOrder()
    k = size / upem
    x = 0
    parts = []
    for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
        name = order[info.codepoint]
        pen = SVGPathPen(gs)
        tpen = TransformPen(pen, (k, 0, 0, -k, x + pos.x_offset * k, -pos.y_offset * k))
        gs[name].draw(tpen)
        parts.append(pen.getCommands())
        x += pos.x_advance * k + tracking_em * size
    x -= tracking_em * size
    os2 = tt['OS/2']
    d = ''.join(parts)
    d = re.sub(r'(\d+\.\d{2})\d+', r'\1', d)
    return d, x, os2.sCapHeight * k, os2.sxHeight * k


def mark_parts(svg_file):
    s = open(svg_file).read()
    defs = re.search(r'<defs>(.*?)</defs>', s, re.S)
    body = re.sub(r'.*?</defs>', '', s, count=1, flags=re.S) if defs else re.sub(r'.*?<title>Void</title>', '', s, count=1, flags=re.S)
    body = body.replace('</svg>', '').strip()
    return (defs.group(1) if defs else ''), body


C30 = math.cos(math.pi / 6)
INTER = f'{FONTS}/@fontsource/inter/files/inter-latin-600-normal.woff2'
INTER5 = f'{FONTS}/@fontsource/inter/files/inter-latin-500-normal.woff2'


def lockup(name, mark_file, text_d, text_w, text_y, gap, ink, bg=None, mark_scale=1.0, pad=10):
    """Mark (edge 100, C at origin, hexagon 173×200) on the left, the text to its right, vertically placed by text_y."""
    defs, body = mark_parts(f'{OUT}/{mark_file}')
    mw = 2 * C30 * 100 * mark_scale
    x0 = -C30 * 100 * mark_scale - pad
    x1 = C30 * 100 * mark_scale + gap + text_w + pad
    y0 = -100 * mark_scale - pad
    h = 200 * mark_scale + 2 * pad
    tx = C30 * 100 * mark_scale + gap
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x0:.1f} {y0:.1f} {x1 - x0:.1f} {h:.1f}" width="{(x1 - x0) * 1.2:.0f}" height="{h * 1.2:.0f}">
<title>Void</title>
<defs>{defs}</defs>
{f'<rect x="{x0:.1f}" y="{y0:.1f}" width="{x1 - x0:.1f}" height="{h:.1f}" fill="{bg}"/>' if bg else ''}
<g transform="scale({mark_scale})">{body}</g>
<path d="{text_d}" transform="translate({tx:.2f} {text_y:.2f})" fill="{ink}"/>
</svg>
'''
    open(f'{OUT}/{name}', 'w').write(svg)
    print('wrote', name, f'{len(svg) / 1024:.1f} KB')


# 1. VOID, uppercase and tracked out, cap height 62% of the cube's height, centered on it (like a header lockup)
size = 200 * 0.62 / 0.727  # Inter's cap height is 0.727 em
d, w, cap, xh = shape(INTER5, 'VOID', size, tracking_em=0.14)
for suffix, ink, bg, mark in [('', '#1b1a18', None, 'void-fractal.svg'), ('-dark', '#efede9', '#0c0c0d', 'void-fractal-outlined.svg')]:
    lockup(f'lockup-caps{suffix}.svg', mark, d, w, cap / 2, 56, ink, bg)

# 2. void, lowercase, the x-height centered on the cube
size = 200 * 0.44 / 0.546  # x-height 0.546 em
d, w, cap, xh = shape(INTER, 'void', size, tracking_em=-0.025)
for suffix, ink, bg, mark in [('', '#1b1a18', None, 'void-fractal.svg'), ('-dark', '#efede9', '#0c0c0d', 'void-fractal-outlined.svg')]:
    lockup(f'lockup-void{suffix}.svg', mark, d, w, xh / 2, 44, ink, bg)

# 3. VOID drawn from the cube's geometry, monoline
def geo_void(h=120.0, sw=10.5):
    t = math.tan(math.radians(30))
    s = h / 2 * t  # a 60° side, top to middle, moves this far sideways
    paths = []
    x = 0.0
    # V: arms at 60°, like the O's sides
    vw = 2 * h * t
    paths.append(f'M{x:.2f} 0L{x + vw / 2:.2f} {h:.2f}L{x + vw:.2f} 0')
    x += vw + 0.2 * h
    # O: a flat-topped hexagon about as wide as it is tall
    top = 0.44 * h
    ow = top + 2 * s
    paths.append(f'M{x + s:.2f} 0L{x + s + top:.2f} 0L{x + ow:.2f} {h / 2:.2f}L{x + s + top:.2f} {h:.2f}L{x + s:.2f} {h:.2f}L{x:.2f} {h / 2:.2f}Z')
    x += ow + 0.3 * h
    # I
    paths.append(f'M{x:.2f} 0V{h:.2f}')
    x += 0.3 * h
    # D: the stem, then half of that hexagon
    dt = 0.46 * h
    paths.append(f'M{x:.2f} 0L{x + dt:.2f} 0L{x + dt + s:.2f} {h / 2:.2f}L{x + dt:.2f} {h:.2f}L{x:.2f} {h:.2f}Z')
    x += dt + s
    return ''.join(paths), x, h, sw


gd, gw, gh, gsw = geo_void()
for suffix, ink, bg, mark in [('', '#1b1a18', None, 'void-fractal.svg'), ('-dark', '#efede9', '#0c0c0d', 'void-fractal-outlined.svg')]:
    defs, body = mark_parts(f'{OUT}/{mark}')
    gap = 60
    x0, x1 = -C30 * 100 - 12, C30 * 100 + gap + gw + gsw + 12
    y0, hh = -112, 224
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x0:.1f} {y0} {x1 - x0:.1f} {hh}" width="{(x1 - x0) * 1.2:.0f}" height="{hh * 1.2:.0f}">
<title>Void</title>
<defs>{defs}</defs>
{f'<rect x="{x0:.1f}" y="{y0}" width="{x1 - x0:.1f}" height="{hh}" fill="{bg}"/>' if bg else ''}
{body}
<path d="{gd}" transform="translate({C30 * 100 + gap + gsw / 2:.2f} {-gh / 2:.2f})" fill="none" stroke="{ink}" stroke-width="{gsw}" stroke-linejoin="miter" stroke-miterlimit="4" stroke-linecap="butt"/>
</svg>
'''
    open(f'{OUT}/lockup-geometric{suffix}.svg', 'w').write(svg)
    print('wrote', f'lockup-geometric{suffix}.svg')
