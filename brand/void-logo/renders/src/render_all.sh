#!/bin/zsh
# Renders every shot in this folder's concepts.json. Run from anywhere:
#   PY=<python with Pillow+numpy> ./render_all.sh [stills|light-dark|turntable|extras|through|through-turntables|all]
# (stills: the five stills; light-dark: just the two obsidian stills; turntable: the white turntable;
#  extras: the night and glass turntables; through: the V-through-the-cube stills (needs node for the export);
#  through-turntables: their two turntables.) Render times on an Apple M5 with a free GPU: stills 30-110 s each,
#  turntable ~6 min, each extra turntable 5-15 min. The face textures come from textures.html, the VDB from galaxy.py.
# Raw 16-bit renders go to a new private temporary directory unless you set $RAW. Finished files land in renders/.
set -e
HERE=${0:A:h}
OUT=${HERE:h}
PY=${PY:-python3}
RAW=${RAW:-$(mktemp -d)}
B=/Applications/Blender.app/Contents/MacOS/Blender
WHAT=${1:-all}
mkdir -p $RAW
echo "Raw renders: $RAW"
render() { # shot w h samples out [extra args]
  local shot=$1 w=$2 h=$3 spp=$4 out=$5; shift 5
  local t0=$SECONDS
  $B -b --factory-startup -P $HERE/void_scene.py -- --shot $shot --res $w $h --samples $spp --threshold 0.008 --out $out "$@" >$RAW/${out:t:r}.log 2>&1
  echo "$shot ${w}x${h} ${spp}spp: $((SECONDS - t0))s"
}

if [[ $WHAT == stills || $WHAT == light-dark || $WHAT == all ]]; then
  render obsidian_light 2048 2048 256 $RAW/obsidian-light.png --blend $HERE/void-obsidian.blend
  $PY $HERE/composite.py $RAW/obsidian-light.png $OUT/obsidian-light.png
  $PY -c "import sys; from PIL import Image; Image.open(sys.argv[1]).convert('RGBA').save(sys.argv[2])" \
    "$RAW/obsidian-light.png" "$OUT/obsidian-light-cutout.png"
  render obsidian_dark 2048 2048 256 $RAW/obsidian-dark.png
  $PY $HERE/composite.py $RAW/obsidian-dark.png $OUT/obsidian-dark.png --bg 000000 --bloom 0.22
fi

if [[ $WHAT == stills || $WHAT == all ]]; then
  render glass 2048 2048 256 $RAW/glass-galaxy.png --blend $HERE/void-glass.blend
  $PY $HERE/composite.py $RAW/glass-galaxy.png $OUT/glass-galaxy.png --bg 000000 --bloom 0.45
  render wide 3840 2160 192 $RAW/obsidian-wide.png
  $PY $HERE/composite.py $RAW/obsidian-wide.png $OUT/obsidian-wide.png
  render monolith 3840 2160 192 $RAW/monolith.png --blend $HERE/void-monolith.blend
  $PY $HERE/composite.py $RAW/monolith.png $OUT/monolith.png --bg 000000 --bloom 0.35
fi

if [[ $WHAT == turntable || $WHAT == all ]]; then
  # One eased turn with a one-second rest in the iso pose at each end: frames 0-29 and 150-179 are the
  # iso pose itself, so only 29-149 are rendered and frame 29 fills the rests.
  T=$RAW/turntable
  rm -rf $T && mkdir -p $T/cube $T/shadow $T/white
  t0=$SECONDS
  $B -b --factory-startup -P $HERE/void_scene.py -- --shot turntable --variant cube --res 1080 1080 --samples 48 \
    --threshold 0.02 --frames 29-149 --out $T/cube/f >$RAW/turntable-cube.log 2>&1
  echo "turntable cube pass: $((SECONDS - t0))s"
  t0=$SECONDS
  $B -b --factory-startup -P $HERE/void_scene.py -- --shot turntable --variant shadow --res 360 360 --samples 48 \
    --threshold 0.02 --frames 29-149 --out $T/shadow/f >$RAW/turntable-shadow.log 2>&1
  echo "turntable shadow pass: $((SECONDS - t0))s"
  for pass in cube shadow; do
    for i in $(seq 0 28) $(seq 150 179); do cp $T/$pass/f0029.png $T/$pass/f$(printf %04d $i).png; done
  done
  $PY $HERE/composite.py $T/cube $T/white --frames --shadow $T/shadow
  ffmpeg -y -loglevel error -framerate 30 -i $T/white/f%04d.png -c:v libx264 -pix_fmt yuv420p -crf 16 -preset slow \
    -movflags +faststart $OUT/turntable.mp4
  ffmpeg -y -loglevel error -framerate 30 -i $T/white/f%04d.png \
    -vf "fps=15,scale=540:-1:flags=lanczos,palettegen=max_colors=96:stats_mode=diff" $T/pal.png
  ffmpeg -y -loglevel error -framerate 30 -i $T/white/f%04d.png -i $T/pal.png \
    -lavfi "fps=15,scale=540:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" \
    -loop 0 $OUT/turntable.gif
  cp $T/white/f0000.png $OUT/turntable-poster.png
  ls -la $OUT/turntable.mp4 $OUT/turntable.gif
fi

if [[ $WHAT == extras || $WHAT == all ]]; then
  # The night stone and the glass case, turning: one opaque pass each, same rests as the white turntable.
  for shot in turntable_dark glass_turntable; do
    T=$RAW/$shot
    rm -rf $T && mkdir -p $T/f $T/out
    t0=$SECONDS
    spp=48; [[ $shot == glass_turntable ]] && spp=96
    $B -b --factory-startup -P $HERE/void_scene.py -- --shot $shot --res 1080 1080 --samples $spp \
      --threshold 0.02 --frames 29-149 --out $T/f/f >$RAW/$shot.log 2>&1
    echo "$shot: $((SECONDS - t0))s"
    for i in $(seq 0 28) $(seq 150 179); do cp $T/f/f0029.png $T/f/f$(printf %04d $i).png; done
    bloom=0.22; [[ $shot == glass_turntable ]] && bloom=0.4
    $PY $HERE/composite.py $T/f $T/out --frames --bg 000000 --bloom $bloom
    name=${shot/turntable_dark/turntable-dark}; name=${name/glass_turntable/glass-turntable}
    ffmpeg -y -loglevel error -framerate 30 -i $T/out/f%04d.png -c:v libx264 -pix_fmt yuv420p -crf 16 -preset slow \
      -movflags +faststart $OUT/$name.mp4
    ffmpeg -y -loglevel error -framerate 30 -i $T/out/f%04d.png \
      -vf "fps=15,scale=540:-1:flags=lanczos,palettegen=max_colors=128:stats_mode=diff" $T/pal.png
    ffmpeg -y -loglevel error -framerate 30 -i $T/out/f%04d.png -i $T/pal.png \
      -lavfi "fps=15,scale=540:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" \
      -loop 0 $OUT/$name.gif
    cp $T/out/f0000.png $OUT/$name-poster.png
  done
fi

if [[ $WHAT == through || $WHAT == all ]]; then
  # The band through the cube: exported from lib/void-core.js at build time, then the volume is rebuilt from it.
  (cd ${HERE:h:h} && node renders/src/export_through.mjs)
  render glass_through 2048 2048 256 $RAW/glass-through.png --variant rebuild --blend $HERE/void-glass-through.blend
  $PY $HERE/composite.py $RAW/glass-through.png $OUT/glass-through.png --bg 000000 --bloom 0.3
  render smoked_through 2048 2048 256 $RAW/smoked-through.png --blend $HERE/void-smoked-through.blend
  $PY $HERE/composite.py $RAW/smoked-through.png $OUT/smoked-through.png --bloom 0.3
  render monolith_through 3840 2160 192 $RAW/monolith-through.png --blend $HERE/void-monolith-through.blend
  $PY $HERE/composite.py $RAW/monolith-through.png $OUT/monolith-through.png --bg 000000 --bloom 0.35
fi

if [[ $WHAT == through-turntables || $WHAT == all ]]; then
  # Glass case: one opaque pass. Smoked obsidian on white: a cube pass and a small shadow pass, as the white turntable.
  T=$RAW/glass_through_turntable
  rm -rf $T && mkdir -p $T/f $T/out
  t0=$SECONDS
  $B -b --factory-startup -P $HERE/void_scene.py -- --shot glass_through_turntable --res 1080 1080 --samples 96 \
    --threshold 0.02 --frames 29-149 --out $T/f/f >$RAW/glass_through_turntable.log 2>&1
  echo "glass_through_turntable: $((SECONDS - t0))s"
  for i in $(seq 0 28) $(seq 150 179); do cp $T/f/f0029.png $T/f/f$(printf %04d $i).png; done
  $PY $HERE/composite.py $T/f $T/out --frames --bg 000000 --bloom 0.3
  name=glass-through-turntable
  ffmpeg -y -loglevel error -framerate 30 -i $T/out/f%04d.png -c:v libx264 -pix_fmt yuv420p -crf 16 -preset slow \
    -movflags +faststart $OUT/$name.mp4
  ffmpeg -y -loglevel error -framerate 30 -i $T/out/f%04d.png \
    -vf "fps=15,scale=540:-1:flags=lanczos,palettegen=max_colors=128:stats_mode=diff" $T/pal.png
  ffmpeg -y -loglevel error -framerate 30 -i $T/out/f%04d.png -i $T/pal.png \
    -lavfi "fps=15,scale=540:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" \
    -loop 0 $OUT/$name.gif
  cp $T/out/f0000.png $OUT/$name-poster.png

  T=$RAW/smoked_through_turntable
  rm -rf $T && mkdir -p $T/cube $T/shadow $T/white
  t0=$SECONDS
  # in two processes: one long run of glass, smoke and volume on the GPU ran out of Metal memory near the end
  for range in 29-89 90-149; do
    $B -b --factory-startup -P $HERE/void_scene.py -- --shot smoked_through_turntable --variant cube --res 1080 1080 \
      --samples 64 --threshold 0.02 --frames $range --out $T/cube/f >>$RAW/smoked_through_cube.log 2>&1
  done
  echo "smoked_through_turntable cube pass: $((SECONDS - t0))s"
  t0=$SECONDS
  $B -b --factory-startup -P $HERE/void_scene.py -- --shot smoked_through_turntable --variant shadow --res 360 360 \
    --samples 48 --threshold 0.02 --frames 29-149 --out $T/shadow/f >$RAW/smoked_through_shadow.log 2>&1
  echo "smoked_through_turntable shadow pass: $((SECONDS - t0))s"
  for pass in cube shadow; do
    for i in $(seq 0 28) $(seq 150 179); do cp $T/$pass/f0029.png $T/$pass/f$(printf %04d $i).png; done
  done
  $PY $HERE/composite.py $T/cube $T/white --frames --shadow $T/shadow --bloom 0.3
  name=smoked-through-turntable
  ffmpeg -y -loglevel error -framerate 30 -i $T/white/f%04d.png -c:v libx264 -pix_fmt yuv420p -crf 16 -preset slow \
    -movflags +faststart $OUT/$name.mp4
  ffmpeg -y -loglevel error -framerate 30 -i $T/white/f%04d.png \
    -vf "fps=15,scale=540:-1:flags=lanczos,palettegen=max_colors=128:stats_mode=diff" $T/pal.png
  ffmpeg -y -loglevel error -framerate 30 -i $T/white/f%04d.png -i $T/pal.png \
    -lavfi "fps=15,scale=540:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" \
    -loop 0 $OUT/$name.gif
  cp $T/white/f0000.png $OUT/$name-poster.png
fi
