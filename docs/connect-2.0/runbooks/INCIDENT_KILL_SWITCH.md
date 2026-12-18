# Runbook: incident and kill switch (Connect 2.0 T056)

**Status:** draft for review. **Sign-off: pending.** The switch is tested automatically; a live incident drill with real clients (E030 step 4) is **Pending lab**.

**Related:** [canary and rollout](CANARY_ROLLOUT.md), [migration, restore and rollback](MIGRATION_RESTORE_ROLLBACK.md) (T055), [communication operations](../../COMMUNICATION_OPERATIONS.md), [QA-056-02](../qa/M8.md#qa-056-02).

## 1. First five minutes

1. **Is it one of these?** Cross-tenant leak, loss of an acknowledged message, wrong access after a removal, or calls failing for many people. If so, do steps 2 to 4 now and investigate afterwards.
2. **Engage the kill switch.** It needs no version and no approval:

   ```sh
   curl -sS -b "$COOKIES" -H 'Content-Type: application/json' -X POST \
     https://<host>/api/platform/connect-release/kill-switch \
     -d '{"engaged":true,"reason":"INC-…: short description"}'
   ```

3. **Check the answer:** `"killed": true` **and** `"enforced": true`. If `enforced` is false, the switch did nothing on this deployment: go to step 4.
4. **Decide whether the switch is enough.** It withdraws only the v2 realtime gateway. If the fault is elsewhere (REST, calls, meetings, uploads), roll the app back as well. For a cross-tenant leak whose cause is unknown, take the service offline rather than rely on the switch.
5. Declare the incident, name a commander, and post the first message (section 5).

## 2. What the switch does

- New v2 connections get 404 at once on every replica, because each connection reads the database. This includes a connection that was being opened at that moment.
- The replica that served the request closes its open v2 sockets at once. Other replicas close theirs on their next guard run (at most `CONNECT_RELEASE_GUARD_INTERVAL`, default 1 minute).
- An open client reconnects at a random moment within about 5 seconds, is refused, asks the server once whether v2 exists, gets 404 and uses the v1 stream. Until then it polls. It does not need a reload. Only clients with capability 1 or higher do this; require them with the minimum client ([canary runbook](CANARY_ROLLOUT.md#4-operator-api)).
- Messages, drafts, the offline queue, the outbox and calls in progress are not changed. Presence, typing and some live refreshes stop ([support matrix](SUPPORT_MATRIX.md#3-old-and-new-clients-together)).
- It does not revoke sessions, stop workers, stop workflow automation, end calls or change stored data.

**No database, no switch.** If the API cannot reach PostgreSQL, set `CONNECT_GATEWAY_V2=false` and restart the replicas instead.

**A second incident.** Engage again, even if the switch is already on. Each engage is audited and its reason is added to `killReasons`.

### Automatic actions

The guard writes to the audit trail as `system:slo-guard`:

| Audit action | Meaning | Do |
|---|---|---|
| `connect:release_auto_halt` | A critical threshold was crossed for several people; the kill switch is engaged | Treat as Sev 2 until triaged |
| `connect:release_auto_freeze` | A warning threshold was crossed for several people; expansion is blocked | Investigate the same working day |

The guard never releases the switch or lifts a freeze; a person does. One person's failures never trigger either.

## 3. Severity (proposed, sign-off pending)

| Severity | Examples | Respond within | Rollout |
|---|---|---|---|
| Sev 1 | Cross-tenant leak, acknowledged data loss, access after revocation, total outage | 15 min, any hour | Kill switch, stop rollout |
| Sev 2 | Calls failing for many, delivery stuck, auto-halt | 30 min, any hour | Kill switch or freeze |
| Sev 3 | One feature degraded with a workaround | Same working day | Freeze |
| Sev 4 | Cosmetic, single user | Next triage | Continue |

## 4. Symptom to service

| Symptom | Look at | Likely service |
|---|---|---|
| Messages arrive late for everyone | `outbox_oldest_pending_s`, `GET /api/platform/worker-dead-letters` | Worker, PostgreSQL |
| Late on some replicas only | `GET /api/platform/realtime-gateway` | Gateway, Redis broker |
| Presence and typing missing | Cohort state; v1 has neither | Expected outside the cohort |
| Calls do not start | `call_setup_success`, the workspace readiness report | LiveKit signalling, credentials |
| Calls connect without sound | TURN reachability, call media statistics | TURN, UDP/TCP ports |
| No ring on locked phones | Push dead letters, provider console | APNs, FCM |
| Uploads stay "checking" | Readiness report | ClamAV, object store |
| Many 401 or 403 answers | Recent membership or session changes | Authentication |
| Errors right after a deploy | `cmd/migrate` result, build SHA | Release; T055 runbook |

## 5. People and messages

| Role | Name and contact |
|---|---|
| Incident commander (on call) | _Pending_ |
| SRE / pager owner | _Pending_ |
| Security and privacy lead | _Pending_ |
| Customer communication | _Pending_ |

First message: *"We are investigating a problem with [area] in Schach Connect since [time, time zone]. [What still works.] We will update you by [time]."*

Final message: what happened, who was affected, what was lost or delayed (state it plainly, or "nothing"), and what changes. Never name another customer. Legal or contractual breach notices are decided by the security and privacy lead.

## 6. Reconcile before you resume

- [ ] Root cause known; fix deployed and verified in staging.
- [ ] No undelivered outbox backlog; dead letters reviewed and explained.
- [ ] Affected rooms: acknowledged messages present once each, in order.
- [ ] No room or call left open at the provider after it ended in Schach.
- [ ] For an access fault: affected reads identified; sessions revoked where needed.
- [ ] After a restore: media reconciled (`backend/cmd/media-reconcile`) and the T055 checks passed.
- [ ] Halt window no longer critical (`POST .../evaluate`).

Then read the state. `killReasons` lists **every** open incident; releasing lifts them all, so each one must be reconciled. Use the `version` from that same read:

```sh
curl -sS -b "$COOKIES" https://<host>/api/platform/connect-release
curl -sS -b "$COOKIES" -H 'Content-Type: application/json' -X POST \
  https://<host>/api/platform/connect-release/kill-switch \
  -d '{"engaged":false,"expectedVersion":<version>,"reason":"INC-…: resolved, see review","reconciled":true}'
```

| Answer | Meaning |
|---|---|
| 409 `version_conflict` | Something changed since you read it, perhaps a new incident. Read `killReasons` again |
| 409 `reconcile_first` | `reconciled: true` is missing |
| 409 `slo_breached` | The shared evidence still shows a critical breach. It leaves the window 15 minutes after the last failures |

Releasing restores the previous allow list and percentage **at once**. To resume more carefully, first reduce the percentage while the switch is engaged; that is always allowed. `reconciled: true` is your statement, not a check the server makes.

## 7. Afterwards

Hold a blameless review within five working days: timeline, the audit trail from `GET /api/platform/connect-release`, detection gap, actions with owners. Add or tighten a threshold when the guard missed it.

## 8. Drill record

| Date | Environment | Scenario | Time to detect / halt / recover | Result |
|---|---|---|---|---|
| _Pending lab_ | _Pending_ | Critical incident with old and new clients (E030) | _Pending_ | _Not run_ |
