#!/bin/bash
# Runs a heavy command when a machine-wide slot is free: heavy.sh <task> <command...>
# Everyone shares slot1..5. Merge work (batch*, merge-*) also has prio1..2 to itself.
SLOTS=${HEAVY_SLOTS:-5}; DIR=/d/Schach_C2/tmp/slots; task=$1; shift
mkdir -p "$DIR"
names=$(seq -f 'slot%g' 1 "$SLOTS")
case "$task" in batch*|merge-*) names="prio1 prio2 $names";; esac
while :; do
  for n in $names; do
    s="$DIR/$n"
    # a slot older than 2 hours belongs to a run that died
    [ -d "$s" ] && [ -n "$(find "$s" -maxdepth 0 -mmin +120 2>/dev/null)" ] && rm -f "$s/owner" && rmdir "$s" 2>/dev/null
    if mkdir "$s" 2>/dev/null; then
      echo "$task pid=$$ $(date +%H:%M:%S)" > "$s/owner"
      trap 'rm -f "$s/owner"; rmdir "$s" 2>/dev/null' EXIT
      trap 'exit 130' INT TERM HUP
      "$@"; exit $?
    fi
  done
  sleep 15
done
