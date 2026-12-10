#!/bin/sh
# Release build, then the static-host fallback page.
# Many hosts serve 404.html for unknown paths (deep links).
set -e
cd "$(dirname "$0")"
trunk build --release
cp dist/index.html dist/404.html
