# Void logo concepts

Concepts for the Void cube (the app icon, `apps/desktop/build/icon.png`), all drawn from one measured rebuild of it.
Open the gallery to see them all: serve this folder and open `index.html`.

```bash
python3 -m http.server 5340 --directory brand/void-logo
```

| Path | What it is |
|---|---|
| [`lib/void-core.js`](lib/void-core.js) | The cube as data: isometric geometry, face tones, the grain, the V-band, the asteroid, the squircle, and the band as a curve through the cube (`THROUGH`, `drawThrough`, interior stars). Every concept draws from it. |
| [`master/`](master) | The rebuilt icon at any size (PNG up to 4096), the bare mark, face textures and layer maps for 3D, the icon's light, dark and tinted appearances, and the through versions (`through.html`): the band as a curve through the cube. |
| [`svg/`](svg) | Vector: fractal, flat, stipple, engraving, Droste, 1-bit, line, glyph, tones, loaders, favicon, lockups, the through version (light and dark), and the marks in context. `node svg/src/build.mjs` rebuilds them. |
| [`3d/`](3d) | Live WebGL: Monolith (light and dark), Window, Stardust, Assembly, Hypercube, and a CSS-only cube, each also as a through version with the band and stars inside the cube; each rests in the icon's pose. Monolith, Window, Stardust and Hypercube also as version 2s in the glass view (`glass.js`): see-through glass with the V through its middle, the near edges over it and the far ones dashed behind it, a real perspective camera, resting a little turned; Hypercube 2 draws no cube at all. Drag to turn. |
| [`ascii/`](ascii) | Characters: a terminal renderer (ASCII, Braille, blocks), the `void.mjs` CLI, `cube.c`, text logos, the Source cube and Bytes. All but the last two also come as through versions (`void.mjs --through`, `cube-through.c`). |
| [`hero/`](hero) | Big-screen welcome screens on Void's tokens: halftone (light, dark, live), deep field, exploded, glyph field, monolith (also clear, with no smudge on the cube), each also as a through version; live halftone and glyph field also as glass, the V through the middle of a see-through cube (`glass.js`). `?frame=0` drops the window frame. |
| [`lab/`](lab) | Recursion (the cube's faces show the cube) and Reveal, a six-second sting, each also as a through version with the V inside the cube. |
| [`renders/`](renders) | Blender renders of the cube as an object, including glass and smoked glass with the band inside, with the scene and scripts in `renders/src/`. |
| [`gallery/`](gallery) | The gallery's template and build script (`node gallery/build.mjs`), which makes its thumbnails and preview videos. |
| [`tools/`](tools) | Headless Chrome for the pages: stills (`snap.mjs`), loops (`frames.mjs`, `fastframes.mjs`), and `export.sh`, which renders every export again. |

Git keeps the pages, scripts, vectors and icons, not what they render (`.gitignore`): the stills, loops and GIFs in each
`exports/` folder, the Blender renders and the textures and volumes they read, and the gallery's thumbnails and videos.
Make them all again (Google Chrome, node, ffmpeg and cwebp; the renders also need Blender and a Python with Pillow and
numpy as `$PY`, and take hours):

```bash
cd brand/void-logo/tools && npm install && ./export.sh
```

Name parts to make only those, in any of `svg master ascii lab 3d hero renders gallery`; `./export.sh --list` prints
every file it writes.

Run the cube in a terminal, or print it once:

```bash
node brand/void-logo/ascii/void.mjs
```

```bash
node brand/void-logo/ascii/void.mjs --still
```

Build and run the C program shaped like the logo:

```bash
cc brand/void-logo/ascii/cube.c -o cube -lm && ./cube
```
