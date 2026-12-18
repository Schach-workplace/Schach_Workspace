#!/usr/bin/env bash
set -euo pipefail

tests=$(go test ./platform -list '^(Test|Fuzz|Example)')
pattern=$(awk -v shard="$SHARD_INDEX" -v count="$SHARD_COUNT" '
  /^(Test|Fuzz|Example)[[:alnum:]_]+$/ && found++ % count == shard {
    printf "%s%s", separator, $0
    separator = "|"
  }' <<< "$tests")
test -n "$pattern"
printf 'Running platform test shard %s of %s\n' "$((SHARD_INDEX + 1))" "$SHARD_COUNT"
go test -v ./platform -run "^($pattern)$" -count=1 -p 1 -timeout 40m
