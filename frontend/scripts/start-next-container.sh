#!/bin/sh
set -eu

# Preserve immutable assets from earlier builds during the rollout window.
cp -a -n /app/frontend/.next/static/. /app/retained-assets/_next/static/

# Stage the recovery set from this image, then publish complete files with the
# worker last so its dependencies are already available through the gateway.
recovery=/app/retained-assets/recovery
mkdir -p "$recovery/icons"
stage=$(mktemp -d "$recovery/.stage.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
mkdir "$stage/icons"
files='manifest.json offline.html icons/apple-touch-icon.png icons/icon-192.png icons/icon-512.png sw.js'
for file in $files; do
  cp "/app/frontend/public/$file" "$stage/$file"
done
for file in $files; do
  mv -f -- "$stage/$file" "$recovery/$file"
done
rm -rf -- "$stage"
trap - EXIT
exec "$@"
