#!/usr/bin/env bash
# Checks the live server before a release. It changes nothing: it only reads, and it tries the new database steps
# on a copy that it deletes again. It never prints a password, a key or an address with a password.
#   sudo bash scripts/prod-check.sh [branch]      the branch that will go live, default: test
# See docs/deploy/PRODUCTION_RELEASE.md
set -uo pipefail
umask 077
ROOT=${SCHACH_DEPLOY_ROOT:-/opt/schach}; BRANCH=${1:-test}; BAD=0; NOTE=0
ok() { echo "  ok    $*"; }
bad() { echo "  STOP  $*"; BAD=$((BAD + 1)); }
note() { echo "  note  $*"; NOTE=$((NOTE + 1)); }
cd "$ROOT" 2>/dev/null || { echo "STOP: no folder $ROOT. Is this the live server?"; exit 1; }
[ -r .env ] || { echo "STOP: no $ROOT/.env. Is this the live server?"; exit 1; }
value() { sed -n "s/^[[:space:]]*\(export \)\{0,1\}$1=//p" .env | tail -n1 | sed -E "s/^\"(.*)\"[[:space:]]*$/\1/; s/^'(.*)'[[:space:]]*$/\1/; s/[[:space:]]+#.*$//; s/[[:space:]]*$//"; }
hex64() { [[ "$1" =~ ^[0-9A-Fa-f]{64}$ ]]; }
need() { if [ -n "$(value "$1")" ]; then ok "$1 is set"; else bad "$1 is empty: $2"; fi; }
want() { if [ -n "$(value "$1")" ]; then ok "$1 is set"; else note "$1 is empty: $2"; fi; }
as_owner() { local o; o=$(stat -c %U .git); if [ "$o" != "$(id -un)" ] && [ "$(id -u)" = 0 ]; then runuser -u "$o" -- env GIT_TERMINAL_PROMPT=0 git -C "$ROOT" "$@"; else GIT_TERMINAL_PROMPT=0 git -C "$ROOT" "$@"; fi; }
conf() { sed -n "s/^$1=//p" /etc/schach-deploy.conf 2>/dev/null | tail -n1 | sed -E "s/^[\"'](.*)[\"']$/\1/"; }
# The same Compose files as scripts/deploy.sh
list=$(conf COMPOSE_FILES); envs=$(conf COMPOSE_ENV_FILES); FILES=()
if [ -z "$list" ]; then list="compose.yaml compose.production.yaml"; [ -f deploy/livekit.yaml ] && list="$list deploy/compose.livekit.yaml"; fi
if [ -z "$envs" ]; then envs=.env; [[ "$list" == *compose.minio.yaml* ]] && envs=".env .env.minio"; fi
for f in $envs; do FILES+=(--env-file "$f"); done
for f in $list; do FILES+=(-f "$f"); done
dc() { docker compose "${FILES[@]}" "$@"; }

echo "== 1 Server"
free=$(df -Pk "$ROOT" | awk 'NR==2 {print int($4/1048576)}'); [ "$free" -ge 15 ] && ok "$free GB disk free" || bad "only $free GB disk free, 15 are needed for the build and the backup"
mem=$(awk '/^MemAvailable:/ {print int($2/1024)}' /proc/meminfo); [ "$mem" -ge 2500 ] && ok "$mem MB memory free" || note "only $mem MB memory free, the build may fail"
dc config --quiet 2>/dev/null && ok "the Compose files and .env fit together" || bad "docker compose config fails"
for s in app db clamav; do [ -n "$(dc ps -q --status running "$s" 2>/dev/null)" ] && ok "$s runs" || bad "$s does not run"; done

echo "== 2 Code and automatic update"
[ "$(as_owner rev-parse --abbrev-ref HEAD)" = main ] && ok "the server is on main, $(as_owner log -1 --format=%h)" || bad "the server is not on main"
[ -z "$(as_owner status --porcelain --untracked-files=no)" ] && ok "no local changes" || bad "somebody changed files on the server, the update refuses that"
[ -e .git/schach-deploy.incomplete ] && bad "an earlier update was not finished: .git/schach-deploy.incomplete" || ok "no unfinished update"
if systemctl is-active --quiet schach-deploy.timer 2>/dev/null; then ok "the automatic update is ON: a push to main goes live by itself when GitHub is green"; else note "the automatic update is OFF: run scripts/deploy.sh after the merge"; fi
BACK=/backups; [ -r /etc/schach-deploy.conf ] && b=$(sed -n 's/^BACKUP_DIR=//p' /etc/schach-deploy.conf | tail -n1) && [ -n "$b" ] && BACK=$b
[ -d "$BACK" ] && ok "backup folder $BACK, newest: $(ls -t "$BACK" 2>/dev/null | grep dump | head -n1)" || note "no backup folder $BACK"

echo "== 3 Settings that must be right (values are not shown)"
need POSTGRES_PASSWORD "the database password"; need BOOTSTRAP_EMAIL "Compose needs it"; need BOOTSTRAP_NAME "Compose needs it"; need BOOTSTRAP_PASSWORD "Compose needs it"
o=$(value ALLOWED_ORIGINS); [[ -n "$o" && ! "$o" =~ http:// && ! "$o" =~ (^|/)test\. ]] && ok "ALLOWED_ORIGINS=$o" || bad "ALLOWED_ORIGINS must be the https address of the live site"
id=$(value PEOPLE_CREDENTIAL_RETRY_ACTIVE_KEY_ID)
if value PEOPLE_CREDENTIAL_RETRY_KEYS_JSON | python3 -c 'import json,re,sys; d=json.load(sys.stdin); sys.exit(0 if re.fullmatch("[0-9A-Fa-f]{64}", d.get(sys.argv[1], "")) else 1)' "$id" 2>/dev/null; then ok "PEOPLE_CREDENTIAL_RETRY_*: the active key is in the list"; else bad "PEOPLE_CREDENTIAL_RETRY_KEYS_JSON has no 64-hex key for the active key ID"; fi
hex64 "$(value MFA_ENCRYPTION_KEY)" && ok "MFA_ENCRYPTION_KEY has 64 hex characters (never change it)" || bad "MFA_ENCRYPTION_KEY must have 64 hex characters"
k=$(value CONNECT_REPLAY_CURSOR_KEY); [[ -z "$k" || "$k" =~ ^[0-9A-Fa-f]{64,}$ ]] && ok "CONNECT_REPLAY_CURSOR_KEY is fine" || bad "CONNECT_REPLAY_CURSOR_KEY must have 64 or more hex characters"

echo "== 4 Messages and files"
for n in COMMUNICATION_MESSAGE_RETENTION_DAYS COMMUNICATION_MEDIA_RETENTION_DAYS; do v=$(value $n); [[ -z "$v" || "$v" == forever ]] && ok "$n: forever" || bad "$n=$v: older chat content is DELETED. The decision is: forever"; done
v=$(value COMMUNICATION_USER_QUOTA_BYTES); [[ -z "$v" || "$v" -ge 5368709120 ]] 2>/dev/null && ok "5 GB or more for each person" || note "COMMUNICATION_USER_QUOTA_BYTES=$v, the decision is 5368709120 (5 GB)"
v=$(value CALL_MAX_PARTICIPANTS); [[ -z "$v" || "$v" == 500 ]] && ok "meetings up to 500 people" || note "CALL_MAX_PARTICIPANTS=$v, the decision is 500 (leave it empty)"

echo "== 5 Calls and meetings"
s=$(value LIVEKIT_API_SECRET)
if [ -f deploy/livekit.yaml ]; then
  [ -n "$(value LIVEKIT_API_KEY)" ] && [ "${#s}" -ge 32 ] && ok "key and secret are set" || bad "LIVEKIT_API_KEY or LIVEKIT_API_SECRET (32 characters or more) is missing"
  grep -qF -- "$(value LIVEKIT_API_KEY):" deploy/livekit.yaml && [ -n "$s" ] && grep -qF -- "$s" deploy/livekit.yaml && ok "deploy/livekit.yaml has the same key" || bad "deploy/livekit.yaml and .env have different keys"
  [ -n "$(dc ps -q --status running livekit 2>/dev/null)" ] && ok "the call service runs" || bad "the call service does not run"
  [ "$(value LIVEKIT_MEDIA_BIND_IP)" = 127.0.0.1 ] && bad "LIVEKIT_MEDIA_BIND_IP=127.0.0.1: phones cannot reach sound and video, use 0.0.0.0" || ok "sound and video ports 7881/tcp and 7882/udp are published"
  want CALL_TURN_URLS "calls may fail in strict company networks"
else note "the call service is not set up: no calls and meetings with sound and video (SERVER_DEPLOYMENT.md, 10a)"; fi
want RECORDING_EGRESS "meetings cannot be recorded"

echo "== 6 Email and notifications"
want PUBLIC_BASE_URL "no links in emails"; want SMTP_HOST "no emails (forgotten password, invitations)"
f=$(value FCM_SERVICE_ACCOUNT_FILE); if [ -z "$f" ]; then note "FCM_SERVICE_ACCOUNT_FILE is empty: Android phones do not ring and get no notification while the app is closed"
elif dc exec -T app test -r "$f" 2>/dev/null; then ok "the app can read the Firebase key"; else bad "the app cannot read the file in FCM_SERVICE_ACCOUNT_FILE"; fi
want WEB_PUSH_VAPID_PUBLIC_KEY "no notifications in the browser"

echo "== 7 New database steps, tried on a copy"
if ! as_owner fetch --quiet origin "refs/heads/$BRANCH"; then bad "cannot fetch $BRANCH from GitHub"; else
  NEW=$(as_owner rev-parse FETCH_HEAD); echo "        version that would go live: ${NEW:0:8} ($BRANCH)"
  as_owner merge-base --is-ancestor HEAD "$NEW" && ok "it continues from the running version" || bad "it does not continue from the running version"
  sql() { dc exec -T db psql -U schach -v ON_ERROR_STOP=1 -qAt "$@"; }
  now=$(sql -d schach_workspace -c 'select max(version) from schach_schema_migrations'); echo "        database is at step $now, size $(sql -d schach_workspace -c 'select pg_size_pretty(pg_database_size(current_database()))')"
  copy=schach_try_$(date +%s)
  if [[ "$now" =~ ^[0-9]+$ ]] && sql -d postgres -c "create database $copy" </dev/null; then
    trap 'sql -d postgres -c "drop database if exists $copy with (force)" </dev/null' EXIT
    if dc exec -T db sh -c "pg_dump -U schach -Fc schach_workspace | pg_restore -U schach -d $copy --exit-on-error" </dev/null; then
      done_=0; failed=""
      while read -r file; do n=$(basename "$file" | grep -oE '^[0-9]+'); [ "$((10#$n))" -gt "$now" ] || continue
        if as_owner show "$NEW:$file" | sql -d "$copy" --single-transaction >/dev/null; then done_=$((done_ + 1)); else failed=$file; break; fi
      done < <(as_owner ls-tree -r --name-only "$NEW" backend/migrations | grep '\.up\.sql$' | sort -V)
      [ -z "$failed" ] && ok "$done_ new steps work on a copy of the live data" || bad "this step fails on the live data: $failed"
    else bad "the copy of the database could not be made"; fi
  else bad "the copy of the database could not be made"; fi
fi

echo "== 8 From outside"
site=${o%%,*}; curl -fsS -m 10 "$site/api/health" 2>/dev/null | grep -q '"ok":true' && ok "$site answers" || bad "$site does not answer"
if command -v nginx >/dev/null; then nginx -T 2>/dev/null | grep -qiE 'proxy_set_header +upgrade' && ok "nginx passes live connections on" || bad "nginx has no 'proxy_set_header Upgrade': no calls, no live chat"; fi
echo
[ "$BAD" = 0 ] && echo "LIVE_CHECK=PASS ($NOTE notes)" || echo "LIVE_CHECK=STOP ($BAD problems, $NOTE notes): do not merge into main yet"
[ "$BAD" = 0 ]
