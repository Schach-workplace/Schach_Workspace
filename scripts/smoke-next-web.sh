#!/usr/bin/env bash
# Accept the proxy origin and optional release revision. No credentials are needed.
set -euo pipefail

origin=${1:?Usage: bash scripts/smoke-next-web.sh http://host:port [revision]}
origin=${origin%/}
revision=${2:-}
read_http() { curl --fail --silent --show-error --max-time 10 "$origin$1"; }

api=$(read_http /api/health)
grep -Eq '"ok"[[:space:]]*:[[:space:]]*true' <<< "$api"
web=$(read_http /healthz)
grep -Eq '"ok"[[:space:]]*:[[:space:]]*true' <<< "$web"
if [ -n "$revision" ]; then
  if [[ ! "$revision" =~ ^[0-9a-f]{7,40}$ ]]; then
    echo "Expected release revision must be a Git SHA." >&2
    exit 2
  fi
  grep -Eq '"revision"[[:space:]]*:[[:space:]]*"'${revision}'"' <<< "$api"
  grep -Eq '"revision"[[:space:]]*:[[:space:]]*"'${revision}'"' <<< "$web"
fi

html=$(read_http /)
asset=$(sed -nE 's@.*(src|href)="(/_next/static/[^"]+\.(js|css)(\?[^"]*)?)".*@\2@p' <<< "$html" | head -n 1)
test -n "$asset"
asset_type=$(curl --fail --silent --show-error --max-time 10 --output /dev/null --write-out '%{content_type}' "$origin$asset")
case "${asset%%\?*}:$asset_type" in
  *.css:text/css*|*.js:*javascript*) ;;
  *) echo "Unexpected Next asset type: $asset_type" >&2; exit 1 ;;
esac
worker_type=$(curl --fail --silent --show-error --max-time 10 --output /dev/null --write-out '%{content_type}' "$origin/sw.js")
case "$worker_type" in
  *javascript*) ;;
  *) echo "Unexpected worker type: $worker_type" >&2; exit 1 ;;
esac
read_http /manifest.json >/dev/null
echo "Workspace web and API health, asset, manifest and worker passed."
