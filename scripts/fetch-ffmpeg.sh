#!/usr/bin/env bash
# Fetch the pinned Windows ffmpeg build and verify it against the recorded
# SHA256 before extracting it for bundling. Used by the release workflow
# (and locally on the Windows dev PC) — see .specs issue #9, "ffmpeg supply".
#
# The pin lives in two files next to this script's repo:
#   src-tauri/windows/ffmpeg.url      download URL (BtbN or gyan GPL build)
#   src-tauri/windows/ffmpeg.sha256   expected "sha256  filename" line
# BtbN rebuilds `latest` from time to time; when the check fails with a hash
# mismatch, confirm the release notes and update the .sha256 pin.
#
# Usage:
#   scripts/fetch-ffmpeg.sh            download, verify, extract
#   scripts/fetch-ffmpeg.sh --check    download + verify only (CI gate)
#   scripts/fetch-ffmpeg.sh --clean    remove the extracted copies
#
# Extracted files land in src-tauri/resources/ffmpeg/ (ffmpeg.exe, ffprobe.exe
# plus their license/readme). That directory is gitignored; Phase 6 of the
# Windows spec wires it into the NSIS bundle.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PIN_URL_FILE="$REPO_ROOT/src-tauri/windows/ffmpeg.url"
PIN_SHA_FILE="$REPO_ROOT/src-tauri/windows/ffmpeg.sha256"
OUT_DIR="$REPO_ROOT/src-tauri/resources/ffmpeg"

fail() { echo "fetch-ffmpeg: $*" >&2; exit 1; }

[ -f "$PIN_URL_FILE" ] || fail "missing pin file: $PIN_URL_FILE"
[ -f "$PIN_SHA_FILE" ] || fail "missing pin file: $PIN_SHA_FILE"

URL="$(tr -d '[:space:]' < "$PIN_URL_FILE")"
[ -n "$URL" ] || fail "$PIN_URL_FILE is empty"
ARCHIVE_NAME="$(basename "$URL")"
CACHE_FILE="$REPO_ROOT/.tmp/$ARCHIVE_NAME"

download() {
    mkdir -p "$(dirname "$CACHE_FILE")"
    if [ ! -f "$CACHE_FILE" ]; then
        echo "Downloading $(basename "$URL") ..."
        curl -fSL --retry 3 -o "$CACHE_FILE" "$URL" || fail "download failed: $URL"
    fi
}

verify() {
    # Verify against the recorded pin regardless of the user's umask/cwd
    ( cd "$(dirname "$CACHE_FILE")" && sha256sum -c <(grep -v '^\s*$' "$PIN_SHA_FILE") ) \
        || fail "SHA256 mismatch. The upstream build may have been replaced — \
check $URL, then update $PIN_SHA_FILE (and re-run)."
}

case "${1:-}" in
    --clean)
        rm -rf "$OUT_DIR" "$CACHE_FILE"
        echo "Removed $OUT_DIR and the cached archive."
        exit 0
        ;;
    --check)
        download
        verify
        echo "SHA256 verified: $(awk '{print $1}' "$PIN_SHA_FILE" | head -c 16)… ($(basename "$URL"))"
        exit 0
        ;;
    ""|--fetch)
        download
        verify
        ;;
    *)
        fail "unknown argument: $1 (expected --check, --clean or nothing)"
        ;;
esac

mkdir -p "$OUT_DIR"
# Extract with whatever is available (works for BtbN zips and gyan .7z), then
# copy the binaries out — layouts vary (e.g. gyan nests under "full_build").
TMP_EXTRACT="$(mktemp -d)"
trap 'rm -rf "$TMP_EXTRACT"' EXIT

if command -v bsdtar >/dev/null 2>&1; then
    bsdtar -xf "$CACHE_FILE" -C "$TMP_EXTRACT"
elif command -v unzip >/dev/null 2>&1; then
    unzip -q "$CACHE_FILE" -d "$TMP_EXTRACT"
elif command -v 7z >/dev/null 2>&1; then
    7z x -y "-o$TMP_EXTRACT" "$CACHE_FILE" >/dev/null
elif command -v python3 >/dev/null 2>&1; then
    python3 - "$CACHE_FILE" "$TMP_EXTRACT" <<'PY'
import sys, zipfile
zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])
PY
else
    fail "no extractor found (need bsdtar, unzip, 7z or python3)"
fi

ffmpeg_bin="$(find "$TMP_EXTRACT" -type f -name ffmpeg.exe | head -n1)"
ffprobe_bin="$(find "$TMP_EXTRACT" -type f -name ffprobe.exe | head -n1)"
[ -n "$ffmpeg_bin" ] && [ -n "$ffprobe_bin" ] \
    || fail "ffmpeg.exe/ffprobe.exe not found in $(basename "$CACHE_FILE")"
cp "$ffmpeg_bin" "$ffprobe_bin" "$OUT_DIR"/
license="$(find "$TMP_EXTRACT" -maxdepth 2 -type f -iname 'license*' | head -n1)"
[ -n "$license" ] && cp "$license" "$OUT_DIR"/ || true

echo "ffmpeg ready for bundling in $OUT_DIR:"
ls -1 "$OUT_DIR"
echo
echo "Next (Windows spec Phase 6): reference this directory from tauri.conf.json"
echo "bundle.resources as <resource target>/ffmpeg so the NSIS installer ships it."
