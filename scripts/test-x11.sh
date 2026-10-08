#!/bin/bash
# Runs the X11 integration tests (window activation/geometry, RandR monitors)
# against a headless desktop: Xvfb + Openbox + overlapping test windows.
# Usage: xvfb-run -a -s "-screen 0 3840x1080x24 +extension RANDR" scripts/test-x11.sh
set -euo pipefail
cd "$(dirname "$0")/../src-tauri"
cargo test --locked --no-run
PIDS=()
cleanup() { kill "${PIDS[@]}" 2>/dev/null || true; }
trap cleanup EXIT
LOG=$(mktemp)
openbox >"$LOG" 2>&1 & WM=$!; PIDS+=($WM)
sleep 1
win() { ffplay -loglevel quiet -f lavfi -i "color=$1:size=800x600:rate=10" -window_title "$2" -left "$3" -top "$4" >/dev/null 2>&1 & PIDS+=($!); sleep 1; }
win red RedWindow 100 100
win blue BlueWindow 2300 200
win green GreenWindow 400 300   # covers RedWindow
sleep 1
if ! kill -0 "$WM" 2>/dev/null; then
  echo "openbox exited:"; cat "$LOG"; exit 1
fi
cargo test --locked x11_live -- --ignored --test-threads=1
