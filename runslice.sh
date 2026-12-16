#!/bin/bash
start=$1; end=$2
: > slice.log
n=0
while IFS= read -r line; do
  n=$((n+1))
  [ $n -lt $start ] && continue
  [ $n -gt $end ] && break
  cmd=${line#*:}
  echo "=== $n $cmd" >> slice.log
  out=$(bash -c "$cmd" 2>&1); rc=$?
  echo "rc=$rc" >> slice.log
  if [ $rc -ne 0 ]; then echo "FAIL $n $cmd"; echo "$out" | tail -15; fi
done < cmds.txt
echo "slice $start-$end done"
