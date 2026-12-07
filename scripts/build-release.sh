#!/usr/bin/env bash
# Build release bundles and collect the installable artifacts into ./releases/
# (gitignored). Raw bundler output stays under src-tauri/target/release/bundle/.
#
# Usage:
#   npm run release                    # all configured targets (deb/rpm/AppImage)
#   npm run release -- --bundles deb   # a subset, extra args pass through

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RELEASES_DIR="$REPO_ROOT/releases"

(cd "$REPO_ROOT" && npm run tauri build -- "$@")

mkdir -p "$RELEASES_DIR"
find "$REPO_ROOT/src-tauri/target/release/bundle" -maxdepth 2 -type f \
    \( -name '*.deb' -o -name '*.rpm' -o -name '*.AppImage' \) \
    -exec cp -f {} "$RELEASES_DIR/" \;

echo ""
echo "Release artifacts in $RELEASES_DIR:"
ls -lh "$RELEASES_DIR"
