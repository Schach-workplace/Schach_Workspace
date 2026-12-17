#!/bin/bash
# LOCAL small-scale run of the stage_audience scenario (T043.04). Everything it
# starts is named t043-* and removed at the end.
set -u
export MSYS_NO_PATHCONV=1
ROOT=$(git rev-parse --show-toplevel); OUT=${OUT:-$ROOT/../t043-load}; mkdir -p "$OUT"
PGPASS=$(openssl rand -hex 16); LKSECRET=$(openssl rand -hex 24)
LKIMAGE=$(docker images --format '{{.ID}}' livekit/livekit-server | head -1)
cleanup() { docker rm -f -v t043-lt-pg t043-lt-lk t043-lt-app >/dev/null 2>&1; docker network rm t043-lt >/dev/null 2>&1; }
cleanup
trap cleanup EXIT
docker network create t043-lt >/dev/null || exit 1
docker run -d --rm --name t043-lt-pg --network t043-lt --memory=1g -e POSTGRES_PASSWORD="$PGPASS" -v $ROOT/backend/migrations:/migrations:ro postgres:18-alpine >/dev/null || exit 1
docker run -d --rm --name t043-lt-lk --network t043-lt --memory=512m -e LIVEKIT_KEYS="t043: $LKSECRET" "$LKIMAGE" --bind 0.0.0.0 >/dev/null || exit 1
for i in $(seq 1 60); do docker exec t043-lt-pg pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 1; done
docker exec t043-lt-pg sh -c 'for f in $(ls /migrations/*.up.sql | sed "s#/migrations/##" | sort -n); do psql -q -v ON_ERROR_STOP=1 -1 -U postgres -f /migrations/$f >/dev/null || { echo "migration failed: $f"; exit 1; }; done; echo "migrations applied"' || exit 1
docker run --rm --name t043-lt-app --network t043-lt --memory=3g --cpus=6 \
  -v $ROOT:/src -v "$OUT":/out -v schach-gomod:/go/pkg/mod -v schach-gocache:/root/.cache/go-build -w /src/backend \
  -e DATABASE_URL="postgres://postgres:$PGPASS@t043-lt-pg:5432/postgres?sslmode=disable" \
  -e LIVEKIT_INTERNAL_URL=http://t043-lt-lk:7880 -e LIVEKIT_API_KEY=t043 -e LIVEKIT_API_SECRET="$LKSECRET" \
  -e ALLOWED_ORIGINS=http://127.0.0.1:8080 -e LISTENERS="${LISTENERS:-201}" -e DURATION="${DURATION:-60s}" golang:1.26 bash -c '
set -e
go build -o /tmp/server ./cmd/server && go build -o /tmp/loadtest ./cmd/loadtest
/tmp/server --demo >/tmp/server.log 2>&1 &
base=http://127.0.0.1:8080
for i in $(seq 1 60); do curl -sf $base/api/health >/dev/null && break; sleep 1; done
curl -sf $base/api/health >/dev/null || { tail -20 /tmp/server.log; exit 1; }
pw=$(sed -n "s/.*passwordHash(\"\(.*\)\").*/\1/p" platform/seed.go | head -1)
login=$(curl -s -c /tmp/jar -H "Origin: $base" -H "Content-Type: application/json" -d "{\"email\":\"founder@schach.demo\",\"password\":\"$pw\"}" $base/api/auth/login)
company=$(echo "$login" | sed "s/.*\"companies\":\[//" | grep -o "\"id\":\"[^\"]*\"" | head -1 | cut -d\" -f4)
[ -n "$company" ] || { echo "no company in the login answer; keys:"; echo "$login" | grep -o "\"[a-zA-Z]*\":" | sort -u | tr "\n" " "; exit 1; }
accounts=founder@schach.demo
for i in $(seq 1 $LISTENERS); do
  code=$(curl -s -o /tmp/person -w "%{http_code}" -b /tmp/jar -H "Origin: $base" -H "Content-Type: application/json" -d "{\"name\":\"Listener $i\",\"email\":\"listener$i@schach.demo\",\"password\":\"$pw\",\"role\":\"member\",\"departmentId\":\"\",\"managerId\":\"\",\"title\":\"\",\"capacityHours\":40}" $base/api/companies/$company/people)
  [ "$code" = 200 ] || { echo "person $i: $code"; cat /tmp/person; exit 1; }
  accounts=$accounts,listener$i@schach.demo
done
set +e
LOADTEST_BASE_URL=$base LOADTEST_COMPANY_ID=$company LOADTEST_ACCOUNTS=$accounts LOADTEST_PASSWORD=$pw LOADTEST_ENV_CLASS=local-smoke \
  /tmp/loadtest -tier smoke -scenarios stage_audience -duration $DURATION -out /out/stage_local
code=$?
grep -ciE "\"level\":\"ERROR\"|level=ERROR| ERROR " /tmp/server.log | sed "s/^/server error lines: /"
grep -iE "ERROR" /tmp/server.log | sort | uniq -c | head -5
exit $code'
code=$?
docker exec t043-lt-pg psql -U postgres -At -c "SELECT 'permission ops done='||done||' attempts<='||max(attempts)||' n='||count(*) FROM connect_call_permission_ops GROUP BY done"
exit $code
