#!/usr/bin/env bash
# Deploys the latest main to this server. Run it on the server, from the
# checkout (for example /opt/schach):
#
#   scripts/deploy.sh            # show what will change, ask, then deploy
#   scripts/deploy.sh --check    # only show what would change
#   scripts/deploy.sh --yes      # no question (for a scheduled or remote run)
#
# What it does, in order, stopping at the first problem:
#   1. Refuses if the checkout has local edits, is not on main, or cannot
#      fast-forward to origin/main.
#   2. Shows the new commits and any new database migrations.
#   3. If the GitHub CLI is signed in, refuses a commit whose CI did not pass
#      (override with --skip-ci-check).
#   4. Backs up the database and verifies the backup can be read.
#   5. Updates the code and builds the new images while the old version keeps
#      running. A failed build puts the code back and changes nothing else.
#   6. Starts the new version (migrations run first) and waits for the health
#      checks. If it fails and the release had no new migrations, it puts the
#      previous version back automatically; otherwise it prints restore steps.
#
# Settings (environment variables, all optional):
#   BACKUP_DIR     where backups and deploy.log go          (default /backups)
#   HEALTH_URL     local health check  (default http://127.0.0.1:8080/api/health)
#   HEALTH_WAIT    seconds to wait for health                (default 120)
#   COMPOSE_FILES  compose files, space separated  (default compose.yaml
#                  compose.production.yaml, plus deploy/compose.livekit.yaml
#                  when deploy/livekit.yaml exists)
set -euo pipefail

YES=0 CHECK=0 SKIP_CI=0
for arg in "$@"; do
  case "$arg" in
    --yes | -y) YES=1 ;;
    --check) CHECK=1 ;;
    --skip-ci-check) SKIP_CI=1 ;;
    -h | --help)
      sed -n '2,32p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown option: $arg (see --help)" >&2
      exit 2
      ;;
  esac
done

cd "$(dirname "$0")/.."
ROOT=$(pwd)
BACKUP_DIR=${BACKUP_DIR:-/backups}
HEALTH_URL=${HEALTH_URL:-http://127.0.0.1:8080/api/health}
HEALTH_WAIT=${HEALTH_WAIT:-120}
if [ -z "${COMPOSE_FILES:-}" ]; then
  COMPOSE_FILES="compose.yaml compose.production.yaml"
  [ -f deploy/livekit.yaml ] && COMPOSE_FILES="$COMPOSE_FILES deploy/compose.livekit.yaml"
fi
compose_args=()
for f in $COMPOSE_FILES; do compose_args+=(-f "$f"); done
dc() { docker compose "${compose_args[@]}" "$@"; }

say() { printf '\n== %s\n' "$*"; }
fail() {
  printf '\nDEPLOY STOPPED: %s\n' "$*" >&2
  exit 1
}
log() {
  mkdir -p "$BACKUP_DIR" 2>/dev/null || true
  printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >>"$BACKUP_DIR/deploy.log" 2>/dev/null || true
}

# 1. Preconditions -----------------------------------------------------------
[ -f .env ] || fail "No .env in $ROOT. Run this from the server checkout."
command -v docker >/dev/null || fail "docker is not installed."
docker compose version >/dev/null 2>&1 || fail "docker compose is not available."
branch=$(git rev-parse --abbrev-ref HEAD)
[ "$branch" = main ] || fail "The checkout is on '$branch'. Switch to main first."
if ! git diff --quiet || ! git diff --cached --quiet; then
  git status --short
  fail "The checkout has local edits (listed above). Commit them to the repository or discard them; the server copy must match main."
fi

say "Fetching origin/main"
git fetch --quiet origin main
OLD=$(git rev-parse HEAD)
NEW=$(git rev-parse origin/main)
if [ "$OLD" = "$NEW" ]; then
  echo "Already running the latest main (${OLD:0:7}). Nothing to deploy."
  exit 0
fi
git merge-base --is-ancestor "$OLD" "$NEW" ||
  fail "origin/main does not continue from the deployed commit ${OLD:0:7} (history was rewritten). Resolve this by hand."

# 2. What will change ---------------------------------------------------------
say "Deploying ${OLD:0:7} -> ${NEW:0:7}"
git --no-pager log --oneline --no-decorate "$OLD..$NEW"
migrations=$(git diff --name-only --diff-filter=A "$OLD" "$NEW" -- 'backend/migrations/*.up.sql' || true)
if [ -n "$migrations" ]; then
  echo
  echo "New database migrations (the previous version cannot simply be put back afterwards):"
  echo "$migrations" | sed 's/^/  /'
else
  echo
  echo "No new database migrations."
fi

# 3. CI status (when the GitHub CLI is available) -----------------------------
if [ "$SKIP_CI" = 0 ] && command -v gh >/dev/null && gh auth status >/dev/null 2>&1; then
  ci=$(gh run list --workflow CI --commit "$NEW" --limit 1 --json status,conclusion \
    --jq '.[0] | "\(.status) \(.conclusion)"' 2>/dev/null || true)
  case "$ci" in
    "completed success") echo "CI passed for ${NEW:0:7}." ;;
    "") fail "No CI run found for ${NEW:0:7}. Wait for CI, or use --skip-ci-check." ;;
    *) fail "CI for ${NEW:0:7} is '$ci', not passed. Fix it first, or use --skip-ci-check." ;;
  esac
elif [ "$SKIP_CI" = 0 ]; then
  echo "(GitHub CLI not signed in here: check CI on GitHub before continuing.)"
fi

[ "$CHECK" = 1 ] && {
  echo
  echo "--check: nothing was changed."
  exit 0
}
if [ "$YES" = 0 ]; then
  printf '\nDeploy now? Type "deploy" to continue: '
  read -r answer
  [ "$answer" = deploy ] || fail "Cancelled; nothing was changed."
fi
log "start ${OLD:0:7} -> ${NEW:0:7}"

# 4. Backup -------------------------------------------------------------------
say "Backing up the database"
mkdir -p "$BACKUP_DIR"
backup="$BACKUP_DIR/pre-update-$(date +%Y%m%d-%H%M%S)-${OLD:0:7}.dump"
dc exec -T db pg_dump -U schach -d schach_workspace --format=custom >"$backup" ||
  fail "Backup failed; nothing was changed."
[ -s "$backup" ] || fail "Backup file is empty; nothing was changed."
dc exec -T db pg_restore --list <"$backup" >/dev/null ||
  fail "Backup $backup cannot be read back; nothing was changed."
echo "Backup: $backup ($(du -h "$backup" | cut -f1))"

# 5. Update code and build while the old version keeps running ----------------
say "Updating code and building"
git merge --ff-only --quiet "$NEW"
if ! dc build; then
  git reset --keep "$OLD"
  log "build failed for ${NEW:0:7}; code put back to ${OLD:0:7}"
  fail "Build failed. The code is back at ${OLD:0:7} and the running version was not touched."
fi

# 6. Start, migrate, health-check ---------------------------------------------
healthy() {
  local deadline=$((SECONDS + HEALTH_WAIT))
  while [ $SECONDS -lt $deadline ]; do
    if curl -fsS -m 5 "$HEALTH_URL" 2>/dev/null | grep -q '"ok":true'; then return 0; fi
    sleep 3
  done
  return 1
}
migrate_ok() {
  local id code
  id=$(dc ps -a -q migrate | head -n1)
  [ -n "$id" ] || return 0 # no migrate service in this compose setup
  code=$(docker inspect -f '{{.State.ExitCode}}' "$id")
  [ "$code" = 0 ]
}
start_failed() {
  echo
  dc ps -a || true
  dc logs --tail 40 migrate app || true
  if [ -z "$migrations" ]; then
    say "Putting ${OLD:0:7} back (this release had no migrations)"
    git reset --keep "$OLD"
    if dc up -d --build && healthy; then
      log "failed ${NEW:0:7}: $1; rolled back to ${OLD:0:7}"
      fail "$1 The previous version ${OLD:0:7} is running again."
    fi
    log "failed ${NEW:0:7}: $1; rollback to ${OLD:0:7} ALSO failed"
    fail "$1 Rolling back also failed; check the logs above. Backup: $backup"
  fi
  log "failed ${NEW:0:7}: $1; release has migrations, manual restore needed"
  cat >&2 <<EOF

This release changed the database, so the old version cannot simply be restarted.
To return to ${OLD:0:7} with the data as it was before this deploy:
  cd $ROOT
  git reset --keep ${OLD}
  docker compose ${compose_args[*]} stop app
  docker compose ${compose_args[*]} exec -T db pg_restore -U schach -d schach_workspace --clean --if-exists < $backup
  docker compose ${compose_args[*]} up -d --build
Anything saved after the backup would be lost; fixing forward is often better.
EOF
  fail "$1"
}

say "Starting the new version (migrations run first)"
dc up -d || start_failed "Containers failed to start."
migrate_ok || start_failed "The database migration step failed."
healthy || start_failed "The app did not become healthy within ${HEALTH_WAIT}s."
echo "Local health check passed."

public=$(grep -E '^PUBLIC_BASE_URL=' .env | tail -n1 | cut -d= -f2- | tr -d '"'"'" || true)
if [ -n "$public" ]; then
  if curl -fsS -m 10 "${public%/}/api/health" | grep -q '"ok":true'; then
    echo "Public health check passed: ${public%/}/api/health"
  else
    echo "WARNING: ${public%/}/api/health did not answer ok. Check Caddy/HTTPS." >&2
  fi
fi

log "deployed ${NEW:0:7} (backup $backup)"
say "Deployed ${NEW:0:7}"
echo "Backup kept at $backup. Old backups are never deleted by this script."
