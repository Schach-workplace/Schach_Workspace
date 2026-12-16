#!/usr/bin/env bash
# Connect 2.0 T055: run the migration, restore and rollback rehearsal locally.
#
# Starts its own postgres:18 container on its own Docker network (random
# password, never printed), builds backend/cmd/migration-rehearsal as a
# static binary in golang:1.26, and runs it inside the postgres:18 image so
# pg_dump/pg_restore match the server's major version. The container and
# network are removed afterwards. Everything else is passed through:
#
#   scripts/connect2/migration-rehearsal.sh                       # baseline 65, rollback to 65
#   scripts/connect2/migration-rehearsal.sh --baseline 80 --rollback-to 76
#   scripts/connect2/migration-rehearsal.sh --companies 10 --messages 200
#
# Results: backend/.rehearsal-out/result.json and summary.md (gitignored;
# REHEARSAL_OUT overrides). The dump and the object roots stay on the
# container's own disk (--work /work), so their timings are not a Windows
# bind mount's. Exit status: 0 passed, 2 a check failed, 1 could
# not run. The result is LOCAL evidence, not production-like.
set -euo pipefail
export MSYS_NO_PATHCONV=1

root=$(cd "$(dirname "$0")/../.." && pwd)
host_path() { (cd "$1" && pwd -W 2>/dev/null) || (cd "$1" && pwd); }
name=${REHEARSAL_NAME:-c2-t055-rehearsal}
out=${REHEARSAL_OUT:-$root/backend/.rehearsal-out}
mkdir -p "$out/bin"
host_root=$(host_path "$root")
host_out=$(host_path "$out")

password=$(openssl rand -hex 16)
cleanup() {
  docker rm -f -v "$name-pg" >/dev/null 2>&1 || true
  docker network rm "$name-net" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup
docker network create "$name-net" >/dev/null
docker run -d --name "$name-pg" --network "$name-net" -e POSTGRES_PASSWORD="$password" postgres:18 >/dev/null
for _ in $(seq 1 60); do
  if docker exec "$name-pg" pg_isready -U postgres -q 2>/dev/null; then break; fi
  sleep 1
done
# pg_isready can pass during the image's init restart; wait for a real query.
for _ in $(seq 1 30); do
  if docker exec "$name-pg" psql -U postgres -Atc 'SELECT 1' >/dev/null 2>&1; then break; fi
  sleep 1
done

echo "Building backend/cmd/migration-rehearsal ..."
# shellcheck disable=SC2086 # REHEARSAL_BUILD_ARGS is a word list, e.g. "--memory=4g --cpus=6"
docker run --rm ${REHEARSAL_BUILD_ARGS:-} -e CGO_ENABLED=0 \
  -v "$host_root:/src" -v schach-gomod:/go/pkg/mod -v schach-gocache:/root/.cache/go-build \
  -w /src/backend golang:1.26 go build -o /src/backend/.rehearsal-build/migration-rehearsal ./cmd/migration-rehearsal
cp "$root/backend/.rehearsal-build/migration-rehearsal" "$out/bin/migration-rehearsal"

echo "Running the rehearsal against postgres:18 ($name-pg) ..."
status=0
docker run --rm --network "$name-net" \
  -v "$host_out:/out" -v "$host_root/encore/api/migrations:/encore:ro" \
  -e ENVIRONMENT=test \
  -e REHEARSAL_ADMIN_URL="postgres://postgres:$password@$name-pg:5432/postgres?sslmode=disable" \
  postgres:18 /out/bin/migration-rehearsal --out /out --work /work --encore-dir /encore --recreate "$@" || status=$?
echo "Summary: $out/summary.md (exit $status)"
exit $status
