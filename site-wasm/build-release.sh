#!/bin/sh
# Release build, then the static-host fallback page.
# Many hosts serve 404.html for unknown paths (deep links).
set -e
cd "$(dirname "$0")"
# GitHub Pages serves the site under /<repo>/, so asset URLs need that prefix.
# PUBLIC_URL is set by CI; local builds default to the server root.
# BASE_PATH is the same prefix without a trailing slash; the app strips
# it from the URL path before routing and adds it to every link.
PUB="${PUBLIC_URL:-/}"
# CI may give a full URL (https://owner.github.io/<repo>); keep only the path.
case "$PUB" in
  http://*|https://*)
    PUB="/${PUB#*://*/}"
    ;;
esac
case "$PUB" in */) ;; *) PUB="$PUB/" ;; esac
if [ "$PUB" = "/" ]; then export BASE_PATH=""; else export BASE_PATH="${PUB%/}"; fi
# Cargo records the env at build time; a changed value must rebuild the crate.
# Trunk does not re-run cargo when only the env changes, so do not rely on
# a stale fingerprint.
# (No-op marker: see lib.rs base_path().)
:
trunk build --release --public-url "$PUB"
cp dist/index.html dist/404.html
