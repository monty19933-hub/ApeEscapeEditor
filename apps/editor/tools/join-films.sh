#!/bin/sh
# Puts the film of the tutorial together, from the folder that record-tutorial.cjs (OUT) and
# research/film.py (climb, catch) wrote to:   sh apps/editor/tools/join-films.sh <folder>
set -e
to="$(cd "$(dirname "$0")/../../../docs/tutorial" && pwd)"
cd "$1"
x264="-c:v libx264 -preset medium -crf 26 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv -movflags +faststart"
# The pictures use the full range of brightness, films the usual smaller one.
range="in_range=full:out_range=tv:out_color_matrix=bt709"
ffmpeg -y -loglevel error -f concat -safe 0 -i frames.txt -vf "scale=1600:1000:force_original_aspect_ratio=decrease:flags=lanczos,pad=1600:1000:(ow-iw)/2:(oh-ih)/2:color=0x0f1324,setsar=1,fps=30,format=yuv420p" -c:v libx264 -preset veryfast -crf 23 editor.mp4
printf "file 'editor.mp4'\nfile 'climb.mp4'\nfile 'catch.mp4'\n" > parts.txt
ffmpeg -y -loglevel error -f concat -safe 0 -i parts.txt -c copy joined.mp4
ffmpeg -y -loglevel error -i joined.mp4 -vf "scale=1600:1000:$range,format=yuv420p" $x264 "$to/monkey-mesa.mp4"
# For iPhones: smaller, and with a (silent) sound track.
ffmpeg -y -loglevel error -i joined.mp4 -f lavfi -i anullsrc=r=44100:cl=stereo -shortest -vf "scale=1280:800:flags=lanczos:$range,format=yuv420p" -r 30 $x264 -profile:v high -level 4.0 -c:a aac -b:a 32k "$to/monkey-mesa-iphone.mp4"
