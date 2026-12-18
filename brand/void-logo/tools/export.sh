#!/bin/zsh
# Re-renders everything under brand/void-logo that git doesn't keep (see ../.gitignore): the stills, loops and GIFs in
# each folder's exports/, the Blender renders with the face textures and volumes they read, and the gallery's
# thumbnails and videos. Each is made from its page or script the way it was made the first time.
#
#   cd brand/void-logo/tools && npm install      # once: playwright-core, which drives the installed Google Chrome
#   ./export.sh [svg master ascii lab 3d hero renders gallery]   # every part when none is named, in this order
#   ./export.sh --list [parts]                   # print the files each part writes, and render nothing
#
# Needs Google Chrome (or $CHROME), node, ffmpeg and cwebp; the renders also need Blender and a Python with Pillow and
# numpy ($PY), and take hours (renders/src/render_all.sh). Pages render on the GPU; run it with the Mac otherwise idle.
set -u
HERE=${0:A:h}
B=${HERE:h} # brand/void-logo
LIST=0
[[ ${1:-} == --list ]] && LIST=1 && shift
if (( $# )); then PARTS=($@); else PARTS=(svg master ascii lab 3d hero renders gallery); fi
TMP=$(mktemp -d)
trap 'rm -rf $TMP' EXIT

say() { (( LIST )) || echo "[$(date +%H:%M:%S)] $*"; }
out() { (( LIST )) && { for f in "$@"; do echo $f; done; return 0; }; return 1; }
# a still of a page: page out w h [dpr] [wait]
still() { out $2 && return; node $HERE/snap.mjs "$1" "$B/$2" --w $3 --h $4 --dpr ${5:-2} --wait ${6:-400} > /dev/null 2>&1 || echo "FAILED $2"; }
# a page's own files (window.__export): page dir w h
files() { (( LIST )) && return; node $HERE/snap.mjs "$1" --w $3 --h $4 --export "$B/$2" > /dev/null 2>&1 || echo "FAILED $1 export"; }
# a loop by deterministic frames (frames.mjs): page base w h seconds [--webm] [--gif W] → base.mp4, base-poster.png, …
loop() {
  local p=$1 o=$2 w=$3 h=$4 d=$5; shift 5
  if (( LIST )); then
    echo $o.mp4; echo $o-poster.png
    [[ " $* " == *" --webm "* ]] && echo $o.webm
    [[ " $* " == *" --gif "* ]] && echo $o.gif
    return
  fi
  node $HERE/frames.mjs "$p" "$B/$o" --w $w --h $h --fps 30 --dur $d "$@" > $TMP/log 2>&1 || { echo "FAILED $o"; tail -3 $TMP/log; }
}
# a loop of a grainy page, grabbed as JPEG through CDP (fastframes.mjs): page base w h seconds [--webm] → base.mp4 …
fast() {
  local p=$1 o=$2 w=$3 h=$4 d=$5; shift 5
  if (( LIST )); then echo $o.mp4; [[ " $* " == *" --webm "* ]] && echo $o.webm; return; fi
  node $HERE/fastframes.mjs "$p" "$B/$o" --w $w --h $h --fps 30 --dur $d "$@" > $TMP/log 2>&1 || { echo "FAILED $o"; tail -3 $TMP/log; }
}
# a lighter two-pass H.264 copy for the web: base kbps → base-web.mp4
web() {
  out $1-web.mp4 && return
  ffmpeg -v error -y -i $B/$1.mp4 -c:v libx264 -preset slow -b:v $2 -pass 1 -passlogfile $TMP/x264 -an -f mp4 /dev/null &&
    ffmpeg -v error -y -i $B/$1.mp4 -c:v libx264 -preset slow -b:v $2 -pass 2 -passlogfile $TMP/x264 -pix_fmt yuv420p -movflags +faststart $B/$1-web.mp4 || echo "FAILED $1-web"
}
# a 3D loop's GIF: the cube's 1000² square, 540 wide, from a fixed gray palette: base fps palette(40|48)
gif3d() {
  out $1.gif && return
  ffmpeg -loglevel error -y -i $B/$1.mp4 -i $HERE/palettes/gray$3.png -lavfi "fps=$2,crop=1000:1000:40:60,scale=540:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" $B/$1.gif || echo "FAILED $1.gif"
}
# a GIF with its own palette: in out fps width colors [gray]
gifpal() {
  out $2 && return
  local g=''; [[ ${6:-} == gray ]] && g=',format=gray'
  ffmpeg -loglevel error -y -i $B/$1 -vf "fps=$3,scale=$4:-1:flags=lanczos$g,palettegen=max_colors=$5:stats_mode=diff" $TMP/pal.png &&
    ffmpeg -loglevel error -y -i $B/$1 -i $TMP/pal.png -lavfi "fps=$3,scale=$4:-1:flags=lanczos$g[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" $B/$2 || echo "FAILED $2"
}
# one frame of a rendered loop: in out seconds (negative: from the end)
frame() {
  out $2 && return
  if [[ $3 == -* ]]; then ffmpeg -loglevel error -y -sseof $3 -i $B/$1 -frames:v 1 $B/$2; else ffmpeg -loglevel error -y -ss $3 -i $B/$1 -frames:v 1 $B/$2; fi || echo "FAILED $2"
}
rmposter() { (( LIST )) && return; rm -f $B/$1-poster.png; }

for part in $PARTS; do
case $part in

svg) # the vectors (kept in git; rebuilt here from svg/src) and their PNG renders
  say svg
  (( LIST )) || { node $B/svg/src/build.mjs > /dev/null && files svg/src/export.html svg 400 400; }
  ;;

master) # the rebuilt icon at every size, its appearances and the through icons (kept in git; rebuilt from the pages)
  say master
  files master/rebuild.html master 1100 1100
  files master/icons.html master 1100 1100
  files "master/through.html?mode=icon&size=512" master/png 600 600
  ;;

ascii)
  say ascii
  if (( ! LIST )); then
    (cd $B/ascii && node build.mjs && node make-static.mjs && node make-static-through.mjs && node make-source-cube.mjs) > /dev/null
    for th in '' ' --through'; do
      n=cli-still${th:+-through}
      { printf '\033[38;2;111;106;99m~/void ❯ \033[38;2;239;237;233mnode void.mjs --still%s\033[0m\n\n' "$th"; (cd $B/ascii && node void.mjs --still ${=th} --size 26 --truecolor < /dev/null); printf '\n\033[38;2;111;106;99m~/void ❯ \033[0m\n'; } > $B/ascii/exports/$n.ans
    done
  fi
  # the static logos and the CLI's still, set in the viewer at 1200² (2400² files)
  for job in logo-ansi.txt:logo-ansi:dark:16 logo-ansi-light.txt:logo-ansi-light:light:16 exports/cli-still.ans:cli-still:dark:16 \
    logo-small.txt:logo-small:dark:22 logo-medium.txt:logo-medium:dark:16 logo-large.txt:logo-large:dark:11 \
    logo-braille.txt:logo-braille:dark:20 logo-blocks.ans:logo-blocks:dark:16; do
    IFS=: read src name bg fs <<< $job
    for th in '' -through; do
      s=${src%.*}$th.${src##*.}
      [[ $src == exports/cli-still.ans ]] && s=exports/cli-still$th.ans
      (( LIST )) && { echo ascii/exports/$name$th.png; continue; }
      node $HERE/snap.mjs "ascii/view.html?src=$s&fs=$fs&w=1200&h=1200&dpr=2&bg=$bg" $B/ascii/exports/$name$th.png --w 1200 --h 1200 --dpr 2 --selector canvas > /dev/null 2>&1 || echo "FAILED $name$th"
    done
  done
  # the live terminals: 8 s loops, a webm for the ascii mode, and GIFs
  for m in ascii braille blocks; do
    for th in '' -through; do
      if [[ $m == ascii ]]; then loop "ascii/terminal$th.html?capture=1&mode=$m" ascii/exports/terminal-$m$th 1080 1080 8 --webm
      else loop "ascii/terminal$th.html?capture=1&mode=$m" ascii/exports/terminal-$m$th 1080 1080 8; fi
      gifpal ascii/exports/terminal-$m$th.mp4 ascii/exports/terminal-$m$th.gif 15 480 64
    done
  done
  # cube.c, running: its source on the left, the spinning cube on the right
  for th in '' -through; do
    loop "ascii/cube-c$th.html?capture=1" ascii/exports/cube-c$th 1920 1080 11.1334 --gif 720
    rmposter ascii/exports/cube-c$th
    still "ascii/cube-c$th.html?capture=1&f=0" ascii/exports/cube-c$th.png 1920 1080 1 600
  done
  still "ascii/view.html?src=exports/cube-source.ans&fs=13&w=1600&h=1000&dpr=2&bg=dark" ascii/exports/cube-source.png 1600 1000
  still "ascii/view.html?src=exports/cube-source.ans&fs=13&w=1600&h=1000&dpr=2&bg=light" ascii/exports/cube-source-light.png 1600 1000
  still ascii/source-cube.svg ascii/exports/source-cube.png 800 800
  still ascii/source-cube-light.svg ascii/exports/source-cube-light.png 800 800
  # the hex dump of the icon's bytes, scrolling
  loop "ascii/hexdump.html?capture=1" ascii/exports/hexdump 1920 1080 6
  rmposter ascii/exports/hexdump
  still "ascii/hexdump.html?t=2&scroll=0" ascii/exports/hexdump.png 1600 1000
  still "ascii/hexdump.html?t=2&scroll=0&bg=light" ascii/exports/hexdump-light.png 1600 1000
  ;;

lab)
  say lab
  for th in '' -through; do
    loop "lab/recursion$th.html?capture=1" lab/exports/recursion$th 1080 1080 8 --webm
    gifpal lab/exports/recursion$th.mp4 lab/exports/recursion$th.gif 20 420 48 gray
  done
  loop "lab/reveal.html?capture=1" lab/exports/reveal-dark 1920 1080 6
  loop "lab/reveal.html?capture=1&bg=light" lab/exports/reveal-light 1920 1080 6
  loop "lab/reveal-through.html?capture=1" lab/exports/reveal-through-dark 1920 1080 7
  loop "lab/reveal-through.html?capture=1&bg=light" lab/exports/reveal-through-light 1920 1080 7
  frame lab/exports/reveal-dark.mp4 lab/exports/reveal-dark-end.png -0.1
  frame lab/exports/reveal-light.mp4 lab/exports/reveal-light-end.png -0.1
  frame lab/exports/reveal-through-dark.mp4 lab/exports/reveal-through-dark-end.png -0.1
  frame lab/exports/reveal-through-dark.mp4 lab/exports/reveal-through-dark-mid.png 3.9
  ;;

3d)
  say 3d
  E=3d/exports
  # the CSS cubes' face images (kept in git; rebuilt from their build pages)
  files 3d/css-cube-build.html 3d 600 600
  files 3d/css-cube-through-build.html 3d 600 600
  # loops: 8 s at 1080², with webm and a poster
  for job in monolith:monolith-light:bg=light monolith:monolith-dark:bg=dark monolith:monolith-tumble-light:bg=light\&motion=tumble \
    window:window-light:bg=light window:window-dark:bg=dark particles:particles-dark: assembly:assembly-light:bg=light \
    assembly:assembly-dark:bg=dark hypercube:hypercube-dark: hypercube:hypercube-light:bg=light \
    monolith-through:monolith-through-light:bg=light monolith-through:monolith-through-dark:bg=dark \
    monolith-through:monolith-through-tumble-light:bg=light\&motion=tumble window-through:window-through-dark:bg=dark \
    window-through:window-through-light:bg=light particles-through:particles-through-dark: \
    assembly-through:assembly-through-light:bg=light assembly-through:assembly-through-dark:bg=dark \
    hypercube-through:hypercube-through-dark: hypercube-through:hypercube-through-light:bg=light \
    monolith-2:monolith-2-light:bg=light monolith-2:monolith-2-dark:bg=dark window-2:window-2-dark:bg=dark \
    window-2:window-2-light:bg=light particles-2:particles-2-dark: hypercube-2:hypercube-2-dark: \
    hypercube-2:hypercube-2-light:bg=light; do
    IFS=: read page name q <<< $job
    loop "3d/$page.html?capture=1${q:+&$q}" $E/$name 1080 1080 8 --webm
  done
  # posters: one sharp frame at 1024² × 2 (many sub-frames, no motion blur)
  for job in 'monolith.html?bg=light&t=1.85&mb=16&fps=3000:monolith-light' 'monolith.html?bg=dark&t=1.85&mb=16&fps=3000:monolith-dark' \
    'window.html?bg=dark&t=2.05&mb=12&fps=3000:window-dark' 'window.html?bg=light&t=2.05&mb=12&fps=3000:window-light' \
    'particles.html?t=2.0&mb=8:particles-melt' 'particles.html?t=4.4&mb=8:particles-galaxy' \
    'assembly.html?bg=light&t=2.9&mb=16:assembly-light' 'assembly.html?bg=dark&t=2.9&mb=16:assembly-dark' \
    'hypercube.html?t=2.7&mb=16&fps=3000:hypercube-dark' 'hypercube.html?bg=light&t=0.3&mb=16:hypercube-light' \
    'monolith-through.html?bg=light&t=1.85&mb=16&fps=3000:monolith-through-light' 'monolith-through.html?bg=dark&t=1.85&mb=16&fps=3000:monolith-through-dark' \
    'window-through.html?bg=dark&t=2.05&mb=12&fps=3000:window-through-dark' 'window-through.html?bg=light&t=2.05&mb=12&fps=3000:window-through-light' \
    'particles-through.html?t=2.0&mb=8:particles-through-melt' 'particles-through.html?t=4.4&mb=8:particles-through-galaxy' \
    'assembly-through.html?bg=light&t=2.9&mb=16:assembly-through-light' 'assembly-through.html?bg=dark&t=2.9&mb=16:assembly-through-dark' \
    'hypercube-through.html?t=2.7&mb=16&fps=3000:hypercube-through-dark' 'hypercube-through.html?bg=light&t=0.3&mb=16:hypercube-through-light' \
    'monolith-2.html?bg=light&t=0.3&mb=16&fps=3000:monolith-2-light' 'monolith-2.html?bg=dark&t=0.3&mb=16&fps=3000:monolith-2-dark' \
    'window-2.html?bg=dark&t=0.4&mb=12&fps=3000:window-2-dark' 'window-2.html?bg=light&t=0.4&mb=12&fps=3000:window-2-light' \
    'particles-2.html?t=0.3&mb=8:particles-2-rest' 'particles-2.html?t=2.0&mb=8:particles-2-melt' 'particles-2.html?t=4.4&mb=8:particles-2-galaxy' \
    'hypercube-2.html?t=0.5&mb=12&fps=3000:hypercube-2-dark' 'hypercube-2.html?bg=light&t=0.5&mb=12&fps=3000:hypercube-2-light'; do
    page=${job%:*}; name=${job##*:}
    still "3d/${page/\?/?capture=1&}" $E/$name.png 1024 1024 2 300
  done
  for th in '' -through; do
    still "3d/css-cube$th.html?t=1.85" $E/css-cube$th-light.png 1024 1024 2 900
    still "3d/css-cube$th.html?t=1.85&bg=dark" $E/css-cube$th-dark.png 1024 1024 2 900
  done
  for job in monolith-light:12:40 window-dark:15:40 particles-dark:15:48 monolith-through-light:12:40 window-through-dark:15:40 \
    particles-through-dark:15:48 monolith-2-light:12:40 window-2-dark:15:40 particles-2-dark:15:48; do
    IFS=: read name fps pal <<< $job
    gif3d $E/$name $fps $pal
  done
  ;;

hero)
  say hero
  E=hero/exports
  # the welcome screens, framed, at 1440×900 × 2
  for job in halftone:0 halftone-dark:0 deep-field:0 exploded:6 live-halftone:0 glyphs:0 monolith:6.2 monolith-clear:6.2 \
    halftone-through:0 halftone-dark-through:0 deep-field-through:0 exploded-through:6 live-halftone-through:0 glyphs-through:0 \
    monolith-through:6.2 monolith-through-clear:6.2 glyphs-glass:0 live-halftone-glass:0; do
    still "hero/${job%:*}.html?t=${job##*:}" $E/${job%:*}.png 1440 900 2 500
  done
  # mid-turn
  for job in glyphs:11 live-halftone:8.5 deep-field:20 deep-field-through:13 live-halftone-through:8.5 glyphs-through:11 \
    glyphs-glass:6 live-halftone-glass:5.5; do
    still "hero/${job%:*}.html?t=${job##*:}" $E/${job%:*}-turning.png 1440 900 2 500
  done
  # full bleed, 3840×2160
  for job in halftone:0 halftone-dark:0 deep-field:0 monolith:6.2 exploded:6 monolith-clear:6 deep-field-through:0 \
    halftone-dark-through:0 exploded-through:6 glyphs-glass:0 live-halftone-glass:0; do
    still "hero/${job%:*}.html?t=${job##*:}&frame=0" $E/${job%:*}-3840.png 1920 1080 2 500
  done
  # the mark alone
  still "hero/halftone.html?t=0&frame=0&copy=0" $E/halftone-mark-3840.png 1920 1080 2 500
  still "hero/halftone-dark.html?t=0&frame=0&copy=0" $E/halftone-dark-mark-3840.png 1920 1080 2 500
  # loops, one period each
  for job in live-halftone:14 exploded:12 monolith:16 glyphs:20 deep-field:36; do
    loop "hero/${job%:*}.html?capture=1" $E/${job%:*} 1440 900 ${job##*:} --webm
    rmposter $E/${job%:*}
  done
  for job in monolith-clear:16 exploded-through:12 live-halftone-through:14 monolith-through:16 monolith-through-clear:16 \
    glyphs-through:20 deep-field-through:30 live-halftone-glass:14 glyphs-glass:20; do
    fast "hero/${job%:*}.html?capture=1" $E/${job%:*} 1440 900 ${job##*:}
  done
  gifpal $E/exploded.mp4 $E/exploded.gif 12 720 128
  gifpal $E/live-halftone.mp4 $E/live-halftone.gif 10 560 64
  for job in deep-field:2200k glyphs:3000k monolith:2400k deep-field-through:2200k glyphs-through:3000k glyphs-glass:3000k \
    live-halftone-glass:2400k; do
    web $E/${job%:*} ${job##*:}
  done
  ;;

renders)
  say renders
  # the face textures and the band's path the Blender scenes read; the volumes (galaxy.vdb, through.vdb) are built
  # by void_scene.py when missing
  files "renders/src/textures.html?n=2048" renders/src/textures 400 400
  files "renders/src/textures.html?n=768" renders/src/textures 400 400
  if (( LIST )); then
    for f in obsidian-light obsidian-light-cutout obsidian-dark glass-galaxy obsidian-wide monolith glass-through smoked-through monolith-through; do echo renders/$f.png; done
    for f in turntable turntable-dark glass-turntable glass-through-turntable smoked-through-turntable; do out renders/$f.mp4 renders/$f.gif renders/$f-poster.png; done
  else
    zsh $B/renders/src/render_all.sh all
  fi
  ;;

gallery)
  say gallery
  (( LIST )) || node $B/gallery/build.mjs
  ;;
esac
done
say done
