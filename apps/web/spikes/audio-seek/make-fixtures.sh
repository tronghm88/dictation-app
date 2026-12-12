#!/usr/bin/env bash
# Spike T002 (spec 002, research R4): test audio for the seek-accuracy check.
#
# The source is a 10-minute repeating chirp: every 20 s the frequency rises from 300 Hz to
# 10 300 Hz (500 Hz per second). A tone's frequency tells which moment of the file is playing,
# so the page can compare "what the browser says" (currentTime) with "what is heard".
#
#   apps/web/spikes/audio-seek/make-fixtures.sh <out-dir>
set -euo pipefail
OUT="${1:?usage: make-fixtures.sh <out-dir>}"
mkdir -p "$OUT"
FF=(ffmpeg -loglevel error -y)

# Phase = 2π(300·τ + 250·τ²), τ = t mod 20  →  frequency 300 + 500·τ.
"${FF[@]}" -f lavfi -i "aevalsrc=0.5*sin(2*PI*(300*mod(t\,20)+250*mod(t\,20)*mod(t\,20))):s=44100:d=600" \
  -c:a pcm_s16le "$OUT/source.wav"

# The three kinds of original file named in T002.
"${FF[@]}" -i "$OUT/source.wav" -c:a libmp3lame -b:a 128k "$OUT/cbr.mp3"
"${FF[@]}" -i "$OUT/source.wav" -c:a libmp3lame -q:a 4 "$OUT/vbr.mp3"
cp "$OUT/source.wav" "$OUT/orig.wav"

# The playback copy the import makes (research R4): AAC-LC mono 64 kbit/s, faststart.
for src in cbr.mp3 vbr.mp3 orig.wav; do
  "${FF[@]}" -i "$OUT/$src" -c:a aac -b:a 64k -ac 1 -movflags +faststart "$OUT/${src%.*}.m4a"
done
ls -l "$OUT"
