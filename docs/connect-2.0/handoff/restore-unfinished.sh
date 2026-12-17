#!/usr/bin/env bash
# Restores the unfinished Connect 2.0 task branches from this folder.
#   bash docs/connect-2.0/handoff/restore-unfinished.sh            list what is inside
#   bash docs/connect-2.0/handoff/restore-unfinished.sh --branches create the local branches c2/<task>
#   bash docs/connect-2.0/handoff/restore-unfinished.sh --worktree t044 ../c2-t044
#                                                                  also check one out in its own folder
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; bundle="$here/unfinished-branches.bundle"
cd "$(git -C "$here" rev-parse --show-toplevel)"
git bundle verify -q "$bundle" >/dev/null 2>&1
restore() { # an existing branch is never overwritten
  git bundle list-heads "$bundle" | while read -r sha ref; do
    name="${ref#refs/heads/}"
    if git show-ref --verify --quiet "refs/heads/$name"; then
      [ "$(git rev-parse "refs/heads/$name")" = "$sha" ] || echo "kept your own $name (the handoff has $(echo "$sha" | cut -c1-8))"
    else git fetch -q "$bundle" "$ref:$ref" && echo "created $name"; fi
  done
}
case "${1:-}" in
  "") git bundle list-heads "$bundle" | sed 's#refs/heads/##' ;;
  --branches) restore ;;
  --worktree) restore; git worktree add "${3:?folder, for example ../c2-$2}" "c2/${2:?task, for example t044}" ;;
  *) sed -n 2,7p "$0"; exit 2 ;;
esac
