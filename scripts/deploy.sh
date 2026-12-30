#!/usr/bin/env bash
# Deploys the latest main to this server. Run it on the server, from the
# checkout (for example /opt/schach):
#
#   scripts/deploy.sh            # show what will change, ask, then deploy
#   scripts/deploy.sh --check    # only show what would change
#   scripts/deploy.sh --yes      # no question (for a scheduled or remote run)
#   scripts/deploy.sh --yes --require-ci  # deploy only a main commit with passing CI
#   scripts/deploy.sh --activate-next --require-ci  # activate the overlay even at the current revision
# For the first Next rollout, run this version installed outside the previous
# checkout and set SCHACH_DEPLOY_ROOT to that checkout. Use the same Compose
# project and append deploy/compose.next-qa.yaml to the previous Compose files.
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
#   NEXT_WEB_ORIGIN optional Next proxy origin enabling asset retention and matching release checks
#   COMPOSE_FILES  compose files, space separated  (default compose.yaml
#                  compose.production.yaml, plus deploy/compose.livekit.yaml
#                  when deploy/livekit.yaml exists)
#   COMPOSE_ENV_FILES  environment files, space separated (default .env,
#                      plus .env.minio if the MinIO overlay is selected)
#   SCHACH_DEPLOY_ROOT  checkout path when this script is installed outside Git
set -euo pipefail

YES=0 CHECK=0 SKIP_CI=0 REQUIRE_CI=0 ACTIVATE_NEXT=0
for arg in "$@"; do
  case "$arg" in
    --yes | -y) YES=1 ;;
    --check) CHECK=1 ;;
    --skip-ci-check) SKIP_CI=1 ;;
    --require-ci) REQUIRE_CI=1 ;;
    --activate-next) ACTIVATE_NEXT=1 ;;
    -h | --help)
      sed -n '2,/^set -euo pipefail/{ /^#/p; }' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown option: $arg (see --help)" >&2
      exit 2
      ;;
  esac
done

cd "${SCHACH_DEPLOY_ROOT:-$(dirname "$0")/..}"
ROOT=$(pwd)
BACKUP_DIR=${BACKUP_DIR:-/backups}
if [ -n "${NEXT_WEB_ORIGIN:-}" ]; then
  HEALTH_URL=${HEALTH_URL:-"${NEXT_WEB_ORIGIN%/}/api/health"}
else
  HEALTH_URL=${HEALTH_URL:-http://127.0.0.1:8080/api/health}
fi
HEALTH_WAIT=${HEALTH_WAIT:-120}
if [ -z "${COMPOSE_FILES:-}" ]; then
  COMPOSE_FILES="compose.yaml compose.production.yaml"
  [ -f deploy/livekit.yaml ] && COMPOSE_FILES="$COMPOSE_FILES deploy/compose.livekit.yaml"
fi
if [ -z "${COMPOSE_ENV_FILES:-}" ]; then
  COMPOSE_ENV_FILES=.env
  for f in $COMPOSE_FILES; do
    case "$f" in
      deploy/compose.minio.yaml|*/deploy/compose.minio.yaml)
        COMPOSE_ENV_FILES="$COMPOSE_ENV_FILES .env.minio"
        break
        ;;
    esac
  done
fi
compose_args=()
next_overlay=deploy/compose.next-qa.yaml
use_next_overlay=0
for f in $COMPOSE_ENV_FILES; do compose_args+=(--env-file "$f"); done
for f in $COMPOSE_FILES; do
  compose_args+=(-f "$f")
  if [ "${f#./}" = "$next_overlay" ]; then use_next_overlay=1; fi
done
dc() { docker compose "${compose_args[@]}" "$@"; }

first_overlay=0
previous_app_image=
# On first adoption the old checkout cannot supply the candidate overlay. Keep
# its public routing configuration available if the release must return to Vite.
prepare_first_overlay() {
  local f directory
  local -a args=()
  [ -n "${NEXT_WEB_ORIGIN:-}" ] && [ "$use_next_overlay" = 1 ] || return 0
  if [ -e "$next_overlay" ] && [ "$ACTIVATE_NEXT" = 0 ]; then return 0; fi
  first_overlay=1
  directory="$(git rev-parse --absolute-git-dir)/schach-next-recovery/$NEW"
  if [ "$CHECK" = 1 ]; then
    directory=$(mktemp -d)
    trap 'rm -rf -- "$SCHACH_DEPLOY_RECOVERY_DIR"' EXIT
  else
    mkdir -p "$directory"
  fi
  export SCHACH_DEPLOY_RECOVERY_DIR="$directory"
  git show "$NEW:$next_overlay" > "$directory/compose.yaml"
  git show "$NEW:deploy/Caddyfile.next" > "$directory/Caddyfile.next"
  cat > "$directory/gateway.yaml" <<'YAML'
services:
  web-gateway:
    volumes:
      - type: bind
        source: ${SCHACH_DEPLOY_RECOVERY_DIR:?}/Caddyfile.next
        target: /etc/caddy/Caddyfile
        read_only: true
YAML
  for f in $COMPOSE_ENV_FILES; do args+=(--env-file "$f"); done
  for f in $COMPOSE_FILES; do
    if [ "${f#./}" = "$next_overlay" ]; then
      args+=(-f "$directory/compose.yaml" -f "$directory/gateway.yaml")
    else
      args+=(-f "$f")
    fi
  done
  compose_args=("${args[@]}")
}

retain_vite_assets() {
  local previous archive status=0
  previous=$(dc ps --all --quiet app) || return 1
  [ -n "$previous" ] || return 0
  if [[ "$previous" == *$'\n'* ]]; then
    echo "More than one previous app container was found." >&2
    return 1
  fi
  if [ "$first_overlay" = 1 ]; then
    previous_app_image=$(docker inspect --format '{{.Image}}' "$previous") || return 1
  fi
  archive=$(mktemp) || return 1
  # Finish the source read before handing it to the replacement image. Then
  # unpack in the volume and link only complete, previously unseen files.
  docker cp "$previous:/app/web/assets" - >"$archive" &&
    dc run --rm --no-deps -T --entrypoint sh web -ceu '
      retained=/app/retained-assets
      stage=$(mktemp -d "$retained/.vite.XXXXXX")
      trap '\''rm -rf -- "$stage"'\'' EXIT
      tar -xf - -C "$stage"
      cp -a -l -n "$stage/assets" "$retained/"
    ' <"$archive" || status=$?
  rm -f -- "$archive"
  return "$status"
}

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
[ "$SKIP_CI" = 0 ] || [ "$REQUIRE_CI" = 0 ] || fail "Choose either --skip-ci-check or --require-ci."
[ -f .env ] || fail "No .env in $ROOT. Run this from the server checkout."
command -v docker >/dev/null || fail "docker is not installed."
docker compose version >/dev/null 2>&1 || fail "docker compose is not available."
branch=$(git rev-parse --abbrev-ref HEAD)
[ "$branch" = main ] || fail "The checkout is on '$branch'. Switch to main first."
if ! git diff --quiet || ! git diff --cached --quiet; then
  git status --short
  fail "The checkout has local edits (listed above). Commit them to the repository or discard them; the server copy must match main."
fi
exec {deploy_lock}>"$(git rev-parse --git-path schach-deploy.lock)"
flock -n "$deploy_lock" || fail "Another deployment is running."
incomplete=$(git rev-parse --git-path schach-deploy.incomplete)
if [ -e "$incomplete" ]; then
  fail "A previous deployment needs review. See $ROOT/$incomplete and $BACKUP_DIR/deploy.log."
fi

say "Fetching origin/main"
GIT_TERMINAL_PROMPT=0 git fetch --quiet origin refs/heads/main:refs/remotes/origin/main ||
  fail "Could not fetch origin/main. Check network access and Git credentials for the deployment account."
OLD=$(git rev-parse HEAD)
NEW=$(git rev-parse refs/remotes/origin/main)
if [ "$ACTIVATE_NEXT" = 1 ]; then
  [ -n "${NEXT_WEB_ORIGIN:-}" ] || fail "--activate-next requires NEXT_WEB_ORIGIN."
  [ "$use_next_overlay" = 1 ] || fail "--activate-next requires $next_overlay in COMPOSE_FILES."
fi
if [ "$OLD" = "$NEW" ]; then
  if [ "$ACTIVATE_NEXT" = 0 ]; then
    echo "Already running the latest main (${OLD:0:7}). Nothing to deploy."
    exit 0
  fi
  [ -f "$next_overlay" ] || fail "This revision does not include the Next deployment overlay."
  if bash "$ROOT/scripts/smoke-next-web.sh" "$NEXT_WEB_ORIGIN" "$NEW" >/dev/null 2>&1; then
    echo "Next already serves the latest main (${NEW:0:7}). Nothing to deploy."
    exit 0
  fi
fi
git merge-base --is-ancestor "$OLD" "$NEW" ||
  fail "origin/main does not continue from the deployed commit ${OLD:0:7} (history was rewritten). Resolve this by hand."

# 2. What will change ---------------------------------------------------------
if [ "$OLD" = "$NEW" ]; then
  say "Activating Next at ${NEW:0:7}"
else
  say "Deploying ${OLD:0:7} -> ${NEW:0:7}"
  git --no-pager log --oneline --no-decorate "$OLD..$NEW"
fi
migrations=$(git diff --name-only "$OLD" "$NEW" -- 'backend/migrations/*.up.sql')
if [ -n "$migrations" ]; then
  echo
  echo "Database migration changes (the previous version cannot simply be put back afterwards):"
  echo "$migrations" | sed 's/^/  /'
else
  echo
  echo "No new database migrations."
fi
prepare_first_overlay
dc config --quiet || fail "The production Compose configuration is invalid."

# 3. CI status ---------------------------------------------------------------
if [ "$REQUIRE_CI" = 1 ]; then
  command -v python3 >/dev/null || fail "python3 is required for the CI check."
  command -v gh >/dev/null || fail "GitHub CLI is required to read Actions in the private repository."
  gh auth status --hostname github.com >/dev/null 2>&1 ||
    fail "Authenticate GitHub CLI for the deployment account with access to read repository Actions."
  if ! ci=$(gh api --hostname github.com --method GET \
    repos/Schach-workplace/Schach_Workspace/actions/workflows/ci.yml/runs \
    -f branch=main -f event=push -f "head_sha=$NEW" -F per_page=1 |
    python3 -c '
import json
import sys

runs = json.load(sys.stdin)["workflow_runs"]
if runs:
    run = runs[0]
    if (run["head_sha"] != sys.argv[1] or run["head_branch"] != "main"
            or run["event"] != "push"
            or run["head_repository"]["full_name"] != "Schach-workplace/Schach_Workspace"):
        raise ValueError("GitHub returned an unexpected workflow run")
    print(run["status"], run["conclusion"])
' "$NEW"); then
    fail "Could not verify CI for ${NEW:0:7}."
  fi
  if [ "$ci" != "completed success" ]; then
    echo "Waiting for passing CI on ${NEW:0:7} (${ci:-no push run})."
    exit 3
  fi
  echo "CI passed for ${NEW:0:7}."
elif [ "$SKIP_CI" = 0 ] && command -v gh >/dev/null && gh auth status >/dev/null 2>&1; then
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
(umask 077; dc exec -T db pg_dump -U schach -d schach_workspace --format=custom >"$backup") ||
  fail "Backup failed; nothing was changed."
[ -s "$backup" ] || fail "Backup file is empty; nothing was changed."
dc exec -T db pg_restore --list <"$backup" >/dev/null ||
  fail "Backup $backup cannot be read back; nothing was changed."
echo "Backup: $backup ($(du -h "$backup" | cut -f1))"

# 5. Update code and build while the old version keeps running ----------------
say "Updating code and building"
printf '%s %s\n' "$OLD" "$NEW" >"$incomplete"
git merge --ff-only --quiet "$NEW"
export WORKSPACE_WEB_REVISION="$NEW"
if ! dc build; then
  git reset --keep "$OLD"
  rm -f -- "$incomplete"
  log "build failed for ${NEW:0:7}; code put back to ${OLD:0:7}"
  fail "Build failed. The code is back at ${OLD:0:7} and the running version was not touched."
fi
if [ -n "${NEXT_WEB_ORIGIN:-}" ]; then
  say "Preparing Vite assets and recovery files"
  if ! retain_vite_assets || ! dc run --rm --no-deps -T web true; then
    git reset --keep "$OLD"
    rm -f -- "$incomplete"
    log "web asset preparation failed for ${NEW:0:7}; code put back to ${OLD:0:7}"
    fail "Could not prepare the web assets. The code is back at ${OLD:0:7} and existing services were not replaced."
  fi
fi

# 6. Start, migrate, health-check ---------------------------------------------
healthy() {
  local deadline=$((SECONDS + HEALTH_WAIT))
  while [ $SECONDS -lt $deadline ]; do
    if curl -fsS -m 5 "$HEALTH_URL" 2>/dev/null | grep -q '"ok":true'; then
      if [ -z "${NEXT_WEB_ORIGIN:-}" ] || bash "$ROOT/scripts/smoke-next-web.sh" "$NEXT_WEB_ORIGIN" "${1:-$NEW}"; then
        return 0
      fi
    fi
    sleep 3
  done
  return 1
}
migrate_ok() {
  local id state
  id=$(dc ps -a -q migrate) || return 1
  if [ -z "$id" ]; then
    [ "$REQUIRE_CI" = 0 ]
    return
  fi
  state=$(docker inspect -f '{{.State.Status}} {{.State.ExitCode}}' "$id") || return 1
  [ "$state" = 'exited 0' ]
}
wait_for_vite_gateway() {
  local deadline=$((SECONDS + HEALTH_WAIT))
  while [ $SECONDS -lt $deadline ]; do
    if curl -fsS -m 5 "$HEALTH_URL" | grep -F '"ok":true' >/dev/null &&
       curl -fsS -m 10 "${NEXT_WEB_ORIGIN%/}/" | grep -F '/assets/' >/dev/null &&
       curl -fsS -m 10 "${NEXT_WEB_ORIGIN%/}/sw.js" | grep -F 'workspace-offline' >/dev/null &&
       curl -fsS -m 10 "${NEXT_WEB_ORIGIN%/}/offline.html" | grep -F 'name="workspace-offline"' >/dev/null; then
      return 0
    fi
    sleep 2
  done
  return 1
}
start_failed() {
  echo
  dc ps -a || true
  dc logs --tail 40 migrate app || true
  if [ -n "${NEXT_WEB_ORIGIN:-}" ]; then dc logs --tail 40 web web-gateway || true; fi
  if [ -z "$migrations" ]; then
    if [ -n "${NEXT_WEB_ORIGIN:-}" ] &&
       curl -fsS -m 5 "$HEALTH_URL" | grep -q '"ok":true'; then
      # The API is ready. Roll back the UI route and keep the corrected worker.
      # Leave the incomplete marker so a later deploy cannot silently remove
      # the fallback before an operator verifies the release.
      if WORKSPACE_PAGE_UPSTREAM=app:8080 dc up -d --no-deps --force-recreate web-gateway &&
         wait_for_vite_gateway; then
        log "failed ${NEW:0:7}: $1; Vite UI fallback active"
        fail "$1 The Vite UI fallback is active. Review web logs and retry the Next rollout."
      fi
    fi
    say "Putting ${OLD:0:7} back (this release had no migrations)"
    if [ "$first_overlay" = 1 ]; then
      [ -n "$previous_app_image" ] ||
        fail "No previous Go image is available to restore. Backup: $backup"
      cat > "$SCHACH_DEPLOY_RECOVERY_DIR/previous-app.yaml" <<YAML
services:
  app:
    image: "$previous_app_image"
    pull_policy: never
YAML
      compose_args+=(-f "$SCHACH_DEPLOY_RECOVERY_DIR/previous-app.yaml")
      git reset --keep "$OLD"
      if dc up -d --no-deps --no-build app &&
         WORKSPACE_PAGE_UPSTREAM=app:8080 dc up -d --no-deps --no-build --force-recreate web-gateway &&
         wait_for_vite_gateway &&
         [ "$(docker inspect --format '{{.Image}}' "$(dc ps -q app)")" = "$previous_app_image" ]; then
        rm -f -- "$incomplete"
        log "failed ${NEW:0:7}: $1; restored Go ${OLD:0:7} and Vite through the retained gateway"
        fail "$1 Restored the previous Go image and Vite UI at ${OLD:0:7}. Recovery configuration: $SCHACH_DEPLOY_RECOVERY_DIR"
      fi
      log "failed ${NEW:0:7}: $1; first-overlay rollback failed"
      fail "$1 Could not verify the previous Go image and Vite gateway. Backup: $backup"
    fi
    git reset --keep "$OLD"
    if WORKSPACE_WEB_REVISION="$OLD" dc up -d --build && healthy "$OLD"; then
      rm -f -- "$incomplete"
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
rm -f -- "$incomplete"
say "Deployed ${NEW:0:7}"
echo "Backup kept at $backup. Old backups are never deleted by this script."
