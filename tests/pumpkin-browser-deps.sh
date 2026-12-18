#!/bin/sh
# Fetch Chromium's shared libraries into /tmp/sysroot without root (Ubuntu 24.04).
# Usage: sh tests/pumpkin-browser-deps.sh
# Then:  LD_LIBRARY_PATH=/tmp/sysroot/usr/lib/x86_64-linux-gnu:/tmp/sysroot/lib/x86_64-linux-gnu node tests/pumpkin-browser-e2e.mjs
set -eu
ROOT=/tmp/sysroot
LISTS=/tmp/aptroot/lists
mkdir -p "$ROOT" "$LISTS/partial" /tmp/aptroot/cache/archives/partial /tmp/debs
apt-get -o Dir::State::Lists="$LISTS" -o Dir::Cache=/tmp/aptroot/cache -o Acquire::Languages=none update >/dev/null
PKGS="libglib2.0-0t64 libnspr4 libnss3 libatk1.0-0t64 libatk-bridge2.0-0t64 libdbus-1-3 libx11-6 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxrandr2 libgbm1 libxcb1 libxkbcommon0 libasound2t64 libatspi2.0-0t64 libxrender1 libdrm2 libxau6 libxdmcp6 libxi6"
(cd /tmp/debs && apt-get -o Dir::State::Lists="$LISTS" -o Dir::Cache=/tmp/aptroot/cache download $PKGS >/dev/null)
for d in /tmp/debs/*.deb; do dpkg-deb -x "$d" "$ROOT"; done
echo "Chromium libraries are in $ROOT"
echo "Run with: LD_LIBRARY_PATH=$ROOT/usr/lib/x86_64-linux-gnu:$ROOT/lib/x86_64-linux-gnu node tests/pumpkin-browser-e2e.mjs"
