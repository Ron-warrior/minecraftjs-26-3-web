#!/bin/bash
# Compare the native 26.3 tree engine against the real jar for several tree
# types, seeds and origins. Usage: bash tests/treebatch263.sh [type...]
set -u
cd "$(dirname "$0")/.."
TYPES=${@:-"fancy_oak oak birch dark_oak jungle spruce acacia cherry"}
JAVA="external/jdk25/bin/java"
SERVER_JAR="/tmp/srvjar/META-INF/versions/26.3/server-26.3.jar"
[ -f "$SERVER_JAR" ] || SERVER_JAR="$PWD/external/remote/MINECRAFT/26.3/26.3.jar"
CP="$SERVER_JAR:external/mclibs/*:/tmp/probe"
mkdir -p /tmp/probe
[ -f /tmp/probe/TreeProbe.class ] || external/jdk25/bin/javac -cp "$CP" -d /tmp/probe tests/fixtures/java-oracle/TreeProbe.java >/dev/null 2>&1
fails=0
for type in $TYPES; do
  f="tests/fixtures/263-data/data/minecraft/worldgen/feature/$type.json"
  [ -f "$f" ] || { echo "$type: no config"; continue; }
  for seed in 1 42 987654321 123456789; do
    J=$("$JAVA" -cp "$CP" TreeProbe "$f" "$seed" 3 65 -2 2>&1 | sed -n 's/.*\[STDOUT\]: //p')
    S=$(sed "s#feature/[a-z_0-9]*\.json#feature/$type.json#" tests/treecmp263.mjs > tests/treecmp_tmp.mjs;
        node tests/treecmp_tmp.mjs "$seed" 3 65 -2 2>&1)
    jh=$(echo "$J" | head -1); sh=$(echo "$S" | head -1)
    d=$(diff <(echo "$J" | tail -n +2 | sort) <(echo "$S" | tail -n +2 | sort) | wc -l)
    if [ "$jh" = "$sh" ] && [ "$d" = 0 ]; then
      echo "OK   $type seed=$seed $sh"
    else
      echo "FAIL $type seed=$seed java[$jh] js[$sh] diff=$d"
      fails=$((fails+1))
    fi
  done
done
rm -f tests/treecmp_tmp.mjs
echo "failures: $fails"
[ "$fails" = 0 ]
