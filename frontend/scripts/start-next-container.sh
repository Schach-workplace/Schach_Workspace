#!/bin/sh
set -eu

# Preserve immutable assets from earlier builds during the rollout window.
cp -a -n /app/frontend/.next/static/. /app/retained-assets/_next/static/
exec "$@"
