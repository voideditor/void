# Puts a transparent Cycles render (straight alpha; the shadow catcher's shadow lives in the alpha) over a
# background color, optionally resizing. Needs Pillow + numpy.
#   python composite.py in.png out.png [--bg ffffff] [--size 1024] [--frames dir_in dir_out]
import argparse
import os

import numpy as np
from PIL import Image


def over(src, bg, size=None):
    im = Image.open(src)
    if im.mode != 'RGBA':
        im = im.convert('RGBA')
    a = np.asarray(im).astype(np.float32) / 255.0
    rgb, al = a[..., :3], a[..., 3:4]
    b = np.array(bg, dtype=np.float32)[None, None, :] / 255.0
    out = rgb * al + b * (1 - al)
    img = Image.fromarray(np.clip(out * 255 + 0.5, 0, 255).astype(np.uint8), 'RGB')
    if size and size != img.width:
        img = img.resize((size, round(img.height * size / img.width)), Image.LANCZOS)
    return img


def bloom(img, threshold=0.62, strength=0.55, radii=(3, 10, 28)):
    """A photographic glow around the brightest parts (stars, the nebula, lit edges): blurred highlights, screened back."""
    from PIL import ImageFilter

    a = np.asarray(img.convert('RGB')).astype(np.float32) / 255.0
    hi = np.clip((a - threshold) / (1 - threshold), 0, 1)
    hi_img = Image.fromarray((hi * 255).astype(np.uint8), 'RGB')
    glow = np.zeros_like(a)
    for r, w in zip(radii, (0.5, 0.32, 0.18)):
        glow += w * np.asarray(hi_img.filter(ImageFilter.GaussianBlur(r))).astype(np.float32) / 255.0
    out = 1 - (1 - a) * (1 - np.clip(strength * glow, 0, 1))
    return Image.fromarray(np.clip(out * 255 + 0.5, 0, 255).astype(np.uint8), 'RGB')


def stack(cube_png, shadow_png, bg=(255, 255, 255)):
    """White, darkened by a (possibly smaller) shadow-only render's alpha, then the cube over it."""
    c = Image.open(cube_png).convert('RGBA')
    sh = Image.open(shadow_png).convert('RGBA')
    if sh.size != c.size:
        sh = sh.resize(c.size, Image.BICUBIC)
    a = np.asarray(c).astype(np.float32) / 255.0
    sa = np.asarray(sh).astype(np.float32)[..., 3:4] / 255.0
    base = np.array(bg, dtype=np.float32)[None, None, :] / 255.0 * (1 - sa)
    out = a[..., :3] * a[..., 3:4] + base * (1 - a[..., 3:4])
    return Image.fromarray(np.clip(out * 255 + 0.5, 0, 255).astype(np.uint8), 'RGB')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src')
    ap.add_argument('dst')
    ap.add_argument('--bg', default='ffffff')
    ap.add_argument('--size', type=int, default=None)
    ap.add_argument('--frames', action='store_true', help='src and dst are directories of frames')
    ap.add_argument('--shadow', default=None, help='with --frames: a directory of shadow-only frames to stack under src')
    ap.add_argument('--bloom', type=float, default=0, help='glow strength for dark images (0 = none)')
    a = ap.parse_args()
    bg = tuple(int(a.bg[i:i + 2], 16) for i in (0, 2, 4))
    if a.frames:
        os.makedirs(a.dst, exist_ok=True)
        for f in sorted(os.listdir(a.src)):
            if not f.endswith('.png'):
                continue
            if a.shadow:
                img = stack(os.path.join(a.src, f), os.path.join(a.shadow, f), bg)
            else:
                img = over(os.path.join(a.src, f), bg, a.size)
            if a.bloom:
                img = bloom(img, strength=a.bloom)
            img.save(os.path.join(a.dst, f))
    else:
        img = over(a.src, bg, a.size)
        if a.bloom:
            img = bloom(img, strength=a.bloom)
        img.save(a.dst)


if __name__ == '__main__':
    main()
