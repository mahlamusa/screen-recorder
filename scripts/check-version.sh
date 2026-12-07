#!/usr/bin/env bash
# Release version single-sourcing check (Windows spec, "Release pipeline"):
# the version must be identical in every manifest, and — when run from a
# release tag — must match the tag. Run locally before tagging, or in CI as:
#
#   scripts/check-version.sh "${GITHUB_REF_NAME#v}"
#
# Without an expected argument it just compares the three manifests.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

PKG_VERSION="$(node -p "require('$REPO_ROOT/package.json').version")"
TAURI_VERSION="$(node -p "JSON.parse(require('fs').readFileSync('$REPO_ROOT/src-tauri/tauri.conf.json','utf8')).version")"
CARGO_VERSION="$(sed -n 's/^version = "\(.*\)"/\1/p' "$REPO_ROOT/src-tauri/Cargo.toml" | head -n1)"

fail() { echo "check-version: $*" >&2; exit 1; }

[ -n "$CARGO_VERSION" ] || fail "could not read version from src-tauri/Cargo.toml"

status=0
for pair in "package.json=$PKG_VERSION" "tauri.conf.json=$TAURI_VERSION" "Cargo.toml=$CARGO_VERSION"; do
    file="${pair%%=*}"; ver="${pair#*=}"
    if [ "$ver" != "$PKG_VERSION" ]; then
        echo "check-version: $file has version $ver, package.json has $PKG_VERSION" >&2
        status=1
    fi
done
[ "$status" -eq 0 ] || fail "manifest versions disagree; bump all three to the same value"

if [ $# -ge 1 ] && [ -n "${1:-}" ]; then
    EXPECTED="${1#v}"  # accept both v1.2.3 and 1.2.3
    [ "$EXPECTED" = "$PKG_VERSION" ] \
        || fail "tag/expected version $EXPECTED does not match manifest version $PKG_VERSION"
    echo "check-version: tag v$EXPECTED matches all manifests"
else
    echo "check-version: all manifests agree on $PKG_VERSION"
fi
