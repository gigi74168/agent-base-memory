#!/bin/sh
# Transforme la vidéo de démo (docs/demo/demo.webm, faite par e2e/demo.spec.js) en GIF pour le README.
# Il faut ffmpeg. Usage : sh scripts/demo-gif.sh
set -eu
IN="${1:-docs/demo/demo.webm}"
OUT="${2:-docs/demo/demo.gif}"
FPS="${FPS:-8}"
WIDTH="${WIDTH:-880}"
PAL="$(mktemp -t palette-XXXXXX).png"
trap 'rm -f "$PAL"' EXIT
FILTERS="trim=start=0.6,setpts=PTS-STARTPTS,fps=$FPS,scale=$WIDTH:-1:flags=lanczos"
ffmpeg -loglevel error -y -i "$IN" -vf "$FILTERS,palettegen=max_colors=128:stats_mode=diff" "$PAL"
ffmpeg -loglevel error -y -i "$IN" -i "$PAL" -lavfi "$FILTERS [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" "$OUT"
echo "GIF prêt : $OUT ($(du -h "$OUT" | cut -f1))"
