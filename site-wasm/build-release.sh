#!/bin/sh
# Release build, then the static-host fallback page.
# Many hosts serve 404.html for unknown paths (deep links).
set -e
cd "$(dirname "$0")"
# GitHub Pages serves the site under /<repo>/, so asset URLs need that prefix.
# PUBLIC_URL is set by CI; local builds default to the server root.
PUB="${PUBLIC_URL:-/}"
case "$PUB" in */) ;; *) PUB="$PUB/" ;; esac
trunk build --release --public-url "$PUB"
cp dist/index.html dist/404.html
