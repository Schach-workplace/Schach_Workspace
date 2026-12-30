# Meeting staging deployment and rollback

**Local candidate** `fix/meeting-admission` · `7ee577cc67a88e41444bf8af29969ab761a2749e`. Owner-operated rehearsal only. The test address in [BUILDS](../mobile-redesign/BUILDS.md) is `https://test.work.schachengineers.com`. An HTTPS API probe alone cannot identify the running code. Obtain the test operator's project, hosts, expected certificate, approved maintenance window, disposable company, test identities and previous working image digests first. Never use a production tenant, provider key, DNS entry or live recording bucket.

## 1. Verify source and release evidence

Use a clean, detached staging checkout. The scheduled deployment tool follows `origin/main`. A manual UAT checkout needs its own isolated project and deployment lock. Record the current image, Compose project and overrides, systemd timer state, database restore point, DNS and upstream routes. Inspect the **staging** host's pinned scripts, effective HTTPS listener, mount labels, env file order, ports, health paths and image registry. Avoid printing secrets from Docker, GitHub or host files.

```bash
set -euo pipefail
sha=7ee577cc67a88e41444bf8af29969ab761a2749e
git cat-file -e "$sha^{commit}"
git merge-base --is-ancestor 32159e09 "$sha"
git worktree add --detach "../workspace-qa-$sha" "$sha"
cd "../workspace-qa-$sha"
test "$(git rev-parse HEAD)" = "$sha"
test -z "$(git status --porcelain)"
git diff --name-only 32159e09 "$sha" -- backend/migrations encore/api/migrations
gh run list --workflow ci.yml --commit "$sha" --json headSha,status,conclusion,url
```

Verify an authorized delivery of the exact object and the release owner's approved SHA. The documentation commit follows the code. Reconcile any changed tree and obtain a new CI result for any subsequent candidate. Hold sign-off until [CI evidence](MEETING_FINAL_PERFORMANCE_CLOSURE.md) is complete.

## 2. Check the test environment

| Area | Operator action |
| --- | --- |
| HTTPS and traffic | Verify DNS, full certificate chain and time synchronization. Confirm the public origin, redirects, Caddy or the actual ingress, host header, WebSocket upgrades, long polling, forwarded protocol, secure guest cookie path and CORS. Keep direct app, database and Redis ports private. Match every test route to the staging network. |
| Storage | Confirm a dedicated PostgreSQL database, version, connection pool, CPU, IOPS, backups, available disk, migration rights and tenant isolation. Exercise restore on a copy. Include shared uploads and object storage, antivirus, report paths and cache volumes. Check media storage permissions for the runtime account. |
| Workspace configuration | Use `PUBLIC_BASE_URL=https://test.work.schachengineers.com`, `ALLOWED_ORIGINS=https://test.work.schachengineers.com` and `SECURE_COOKIES=true`. Confirm company guest policy, invite and room limits, time zone, session signing keys, mail catch-all and staging-only verification flows. Confirm HTTPS through the device network, DNS and certificate trust. |
| Real time and media | Verify provider keys, `LIVEKIT_INTERNAL_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, the public signaling URL, TURN credentials, TCP/UDP ports, firewall, load balancer, codec profile and signed callback delivery. Confirm media and storage isolation. If using `deploy/compose.livekit.yaml`, check `LIVEKIT_CONFIG_FILE`, `LIVEKIT_MEDIA_BIND_IP`, the actual endpoint and the recording overlay separately. Reserve headroom for TURN relay traffic. |
| Native and integration | Verify staging-only push project, APNs/FCM registrations, deep link files, calendar callback and allowed test domains. Supply protected keys through the host's secret manager. Require a test organizer, second host, unrelated company and fictional visitors. Confirm devices and provider access before enabling media. |
| Rollback | Save the deployed app and web image digests, prior proxy route, earlier environment and release SHA, numbered migration head and tested restore command. Keep a second person available to observe the existing test room during replacement. |

### Optional shared entry limits

The default is `WORKSPACE_MEETING_SHARED_LIMITS=false`. Keep it off until the operator signs off on durability. This change introduces no database migration and needs no increased connection, timeout or room limits. For a staging fleet set these values on **all** API containers together. Verify them on each replica without logging secrets.

| Name | Staging value and verification |
| --- | --- |
| `WORKSPACE_MEETING_SHARED_LIMITS` | `true` explicitly for the rehearsal. A mixture of enabled and disabled servers invalidates the result. |
| `CONNECT_REDIS_URL` | One private authenticated Redis primary or approved failover endpoint, including the same database number for each replica. For the repository Redis service use `redis://:<encoded password>@redis:6379/0` with a fresh staging-only secret. Use a protected channel supported by the actual client and validate failover discovery. |
| `CONNECT_REALTIME_BROKER` | `redis` for the multi-process rehearsal. Confirm stream and namespace isolation from any other deployment. |
| `CONNECT_REPLAY_CURSOR_KEY` | Same protected random 32-byte or longer hexadecimal key on every API replica. Maintain the existing approved key rotation plan. |
| `SCHACH_REDIS_PASSWORD` | Required by `deploy/compose.redis.yaml` for the Compose-managed service. Inject through protected configuration. The example overlay sets `save ""` and `appendonly no`. Use a reviewed persistent staging configuration or managed Redis for restart testing. Verify AOF, write health, no eviction, memory headroom, TTL, restart continuity and failover on disposable keys. |
| `WORKSPACE_EDGE_PROXY_CIDRS` and `TRUSTED_PROXY_CIDRS` | Set only actual immediate trusted ingress networks in the edge and real Go proxy paths. Check the Caddyfile and host overlays. Strip client-supplied forwarding headers at the edge. Compare one known client through each proxy, forged direct headers, IPv6, two different offices and several legitimate users on the same NAT. |

Test an invalid synthetic link across three APIs, replace a process, interrupt the private test Redis and recover it. Confirm the failure budget follows the address, preview stays independent, a legitimate retry consumes a single use and the API refuses entry temporarily while the shared service is unreachable. Check proxy logs contain no guest credentials. Inspect shutdown completion with pending and in-flight requests, a health-based drain and a replacement. See the [local measurements](MEETING_FINAL_PERFORMANCE_CLOSURE.md) for scope.

## 3. Build and start in order

Use the repository production Docker targets. The Next overlay builds `web` and the Go application and migration service. Verify `Dockerfile`, `frontend/Dockerfile`, PostgreSQL, the frontend lockfile and the gateway overlay are all from this checkout. Use existing CI versions for Go, Node and Bun. Verify that production builds exclude demo data. Start the API first to preserve retry-secret recovery for both old and new clients.

The Bash example assumes a **new, authorized test project** with a reviewed env file. Use the actual staging host's audited overlay list and volumes for an existing project. Review every file path, including the proxy port and storage roots. The Redis and LiveKit examples are optional. Do not add a second Redis or media stack when staging already provides one.

```bash
export WORKSPACE_WEB_REVISION="$sha"
export WORKSPACE_PAGE_UPSTREAM=web:3000
export WORKSPACE_NEXT_IMAGE="schach-workspace-next:uat-$sha"
export WORKSPACE_NEXT_RUNTIME=runtime
export WORKSPACE_PAGE_SESSIONS=false
export WORKSPACE_SSR_PILOT_ORIGIN=
test -r "${UAT_ENV:?Set UAT_ENV to the protected staging environment file}"
dc=(docker compose --env-file "$UAT_ENV" -p schach-meeting-uat -f compose.yaml)
# Include only reviewed overlays for the test host before the Next overlay.
# dc+=(-f deploy/compose.redis.yaml -f deploy/compose.livekit.yaml)
dc+=(-f deploy/compose.next-qa.yaml)
"${dc[@]}" config --quiet
"${dc[@]}" config --services
"${dc[@]}" build migrate app web
```

1. Compare every numbered SQL file under `backend/migrations` and `encore/api/migrations` using the **Migration mirror** job. The candidate has 130 up versions. Validate existing migration history and checksums against a restored test copy. No new SQL belongs to this closure. Run `"${dc[@]}" up -d db` only for an approved Compose-managed test DB. Confirm it is healthy. Run `"${dc[@]}" run --rm migrate` once with staging secrets, capture the exit code and check the final version. A second run must have no pending work. Stop on a failed migration, a broken online index or an unexpected schema difference.
2. Bring up the approved Redis, storage, LiveKit, TURN and dependent services. Start `"${dc[@]}" up -d app` after migrations succeed. Check the health endpoint and API revision before enabling the new client. Exercise a guest request and a lost-response retry using a disposable tenant. Drain previous API workers gracefully. Check that the existing web build and supported native clients can still reconnect.
3. Start `"${dc[@]}" up -d web web-gateway` and inspect `"${dc[@]}" ps`. Ensure the proxy forwards `/api/*` to Go and page traffic to Next. Keep static resources, worker and manifest available during a restart. Confirm the actual gateway can read its mounted Caddyfile under host permissions and labels. Confirm the upstream is saved for recreation. Route only the approved testing hostname through the gateway.
4. Set `site=https://test.work.schachengineers.com`. Run `curl -fsS "$site/api/health"`, `curl -fsS "$site/healthz"` and `bash scripts/smoke-next-web.sh "$site" "$sha"`. Require a successful API and web response, identical expected revision, valid HTTPS, worker, web manifest and a real Next asset. A successful API health response alone cannot confirm a deployment.
5. Sign in using a staging organizer. Issue a short-lived invite, open it on a separate phone and private browser, preview it, request entry, admit one visitor and decline another. Refresh and revoke from a second device. Confirm blocked re-entry, same-tenant controls, working cookies, real media and no stale decision. Then use the [QA card](MEETING_MANUAL_QA_CHECKLIST.md). Check provider callbacks, queue depth and database waits alongside user-visible delays.

## 4. Install the mobile candidates

The local staging APK in the handoff is debug-key signed for internal device checks. Verify its SHA-256 against the [candidate report](MEETING_FINAL_PERFORMANCE_CLOSURE.md). Obtain the authorized staging Firebase configuration and approved test accounts before validating notifications, background and identity flow. The APK is stored outside the repository.

- Android uses `mobile/eas.json` profile `staging` and `EXPO_PUBLIC_STAGING_BUILD=1` with `EXPO_PUBLIC_STAGING_SERVER_URL=https://test.work.schachengineers.com`. Verify `com.schachengineers.workspace.staging`, certificate, SHA-256, ARM64 libraries and the packaged hostname. For the approved team device build follow [BUILDS](../mobile-redesign/BUILDS.md). Use `STAGING_GOOGLE_SERVICES_JSON` with authorized staging credentials to verify push. Do not infer background delivery from an installation. Record device ABI, signature, host/co-host decisions, camera, microphone, share, background and recovery separately.
- iOS requires an approved Apple team, a registered tester device, matching staging bundle and signing identities, provisioning, Apple push capability, a trusted macOS/Xcode runner or authorized EAS account, staging VoIP settings and approved team access. From `mobile` run `npm ci` and verify the repository's Expo config using `EXPO_PUBLIC_STAGING_BUILD=1 EXPO_PUBLIC_STAGING_SERVER_URL=https://test.work.schachengineers.com npx expo config --type public`. Check `com.schachengineers.workspace.staging` and its app-link, push and media extensions. Verify the internal profile's preview environment points only at the test origin and has the approved signing credentials. With the team-approved EAS CLI, use `eas build --profile staging --platform ios` after the authorized owner approves the upload. Install on a registered phone with the internal delivery link. For an approved Mac build prepare native sources via the project Expo plugins, open the resulting Xcode workspace, select the staging app and signing team, archive for an authorized device, and distribute with the approved profile. Run matching test cases on a physical device. The local Windows preflight alone cannot sign an IPA.
- Use staging profiles only. The repository's preview and store profiles point at the live site. Validate entitlement and extension settings, audio routes, permission prompts, background transitions and push from a real test call. No user credentials belong in a build, QA log or issue.

## 5. Rollback drill

Freeze new arrivals on the test host, preserve sanitized failure counts and drain active meetings. Restore the previous web images and remembered page route first. Keep the compatible API live during the 30-minute guest recovery window and ensure cached clients have refreshed. Revert affected API replicas using the previously verified image digests and environment. For Redis availability incidents restore the tested Redis path first. Apply any approved fallback on all replicas with equivalent edge controls already active. Keep the database intact when the schema is compatible. If it is incompatible, stop writes and have the DBA restore the rehearsed snapshot under the change plan.

Restore the earlier mobile artifact through the authorized distribution channel. Recheck the two health revisions against the rollback SHA, authenticated Workspace reads, guest recovery, lobby actions, callback delivery and TURN. Record the owner, actual rollback time, remaining failures and sign-off before resuming staging traffic. Any lost host decision, wrong tenant, duplicate use, unexpected 5xx, quota violation or missing provider evidence stops promotion.
