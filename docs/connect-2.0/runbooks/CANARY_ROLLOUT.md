# Runbook: canary and rollout (Connect 2.0 T056)

**Status:** draft for review. **Sign-off: pending** ([section 9](#9-sign-off)). No canary has been run: staging, signed clients, real LiveKit/TURN/push and a production-like database are **Pending lab**.

**Related:** [rollout plan](../04_DELIVERY_AND_GATES.md), [incident and kill switch](INCIDENT_KILL_SWITCH.md), [support matrix](SUPPORT_MATRIX.md), [training and UAT](TRAINING_AND_UAT.md), [migration, restore and rollback](MIGRATION_RESTORE_ROLLBACK.md) (T055), [scale and reliability](SCALE_RELIABILITY.md) (T053), [QA-056-01/02](../qa/M8.md#qa-056-01), [E028](../e2e/M8.md#e028), [E030](../e2e/M8.md#e030).

## 1. What the release cohort controls

The cohort `connect_2_0` decides **which tenants** get gated Connect 2.0 surfaces. It is a platform control: only a platform administrator (`isPlatformAdmin`) can read or change it. A company's own founder, CEO or admin cannot.

| Plan flag | Gated by the cohort? | Outside the cohort |
|---|---|---|
| `gateway_v2` | **Yes**, per tenant, on the server | `GET .../connect/v2/stream` answers 404. Web and mobile fall back to the v1 conversation stream. Presence and typing are not shown on v1 |
| `rooms_v2`, `composer_v2`, `offline_queue`, `call_v2`, `meetings_v2` | **No.** Already merged and additive; T056 does not retrofit gates | Available to every tenant on the release. To withdraw one, roll the app back (section 7) |
| `native_ring`, `voice_rooms`, `guests`, `recording`, `captions`, `automation` | Not on this branch | Each task adds its own flag. T050's tenant flags are separate: they say *what* a company turned on |

**The kill switch therefore withdraws the v2 gateway, not every Connect 2.0 feature.** Read that line again before relying on it in an incident.

Evaluation order, failing closed: kill switch → deny list → allow list → stable hash bucket below the percentage. No configuration, an unknown cohort or a read error all mean "not in the cohort". The bucket is SHA-256 of the cohort and tenant ID, so a tenant keeps its place and a larger percentage only adds tenants.

## 2. Settings

| Variable | Default | Meaning |
|---|---|---|
| `CONNECT_RELEASE_GATE` | `enforce` when `ENVIRONMENT=production`, else `off` | `off` applies no cohort **and ignores the kill switch** |
| `CONNECT_RELEASE_MIN_SOAK` | `24h` | Least time between two expansions |
| `CONNECT_RELEASE_GUARD_INTERVAL` | `1m` | How often each replica evaluates the thresholds |

**Upgrade note.** After a production upgrade no tenant is in the cohort, so every tenant is on v1 realtime until step 1 of section 5. This is intended.

## 3. Entry criteria

All must hold. Record the evidence link for each.

- [ ] Migration, backup and restore rehearsal passed on production-like data ([MIGRATION_RESTORE_ROLLBACK.md](MIGRATION_RESTORE_ROLLBACK.md), sections 3 and 9).
- [ ] Load, impairment and 8 h soak passed in the lab ([SCALE_RELIABILITY.md](SCALE_RELIABILITY.md)).
- [ ] No open critical or high security, data-loss or RTC issue.
- [ ] Signed Android and iOS builds exist, and the previous builds were tested against the new server (E028).
- [ ] The [support matrix](SUPPORT_MATRIX.md) has real device results for the pilot's devices.
- [ ] On-call and escalation names are filled in ([INCIDENT_KILL_SWITCH.md](INCIDENT_KILL_SWITCH.md)).
- [ ] `GET /api/platform/connect-release` returns `"enforced": true` on **every** replica.

## 4. Operator API

Sign in as a platform administrator. Keep the session cookie in a private file outside the repository. Every change needs a review or incident reference and writes an audit row.

```sh
R=https://<host>/api/platform/connect-release
curl -sS -b "$COOKIES" "$R"                         # state, thresholds, last 50 audit rows
curl -sS -b "$COOKIES" -H 'Content-Type: application/json' -X PUT "$R/tenants/<companyId>" \
  -d '{"expectedVersion":0,"mode":"allow","reviewRef":"REL-…"}'      # allow | deny | none
curl -sS -b "$COOKIES" -H 'Content-Type: application/json' -X PUT "$R" \
  -d '{"expectedVersion":1,"percentage":5,"reviewRef":"REL-…"}'      # 0 | 5 | 25 | 100
curl -sS -b "$COOKIES" -H 'Content-Type: application/json' -X POST "$R/evaluate" -d '{}'
```

`expectedVersion` is the `version` from the last read. 409 `version_conflict` means somebody changed it: read again and decide again.

## 5. Stages

| Stage | Action | Leave the stage when |
|---|---|---|
| 0. Staging | Synthetic data, distinct providers | Entry criteria met |
| 1. Internal test tenant | `allow` the internal company | At least one representative working day, thresholds healthy, smoke test passed on old and new builds |
| 2. 5% pilot | `percentage: 5` | The same, plus UAT approval ([TRAINING_AND_UAT.md](TRAINING_AND_UAT.md)) |
| 3. 25% | `percentage: 25` | The same |
| 4. 100% | `percentage: 100` | General availability review |

The server enforces: one step at a time; a test tenant first; the soak time; no kill switch or freeze; and a **healthy** 24 h window. Too few samples is `insufficient`, which blocks expansion. Reducing the cohort is always allowed.

**The plan's 5% stage is opt-in, and a hash is not consent.** Before stage 2, compute which tenants fall inside 5%, obtain their agreement, and put any that decline on the deny list.

**Mobile.** Use the stores' staged rollout in step with the cohort (proposed: internal track, then 5%, 25%, 100%). An app release cannot be recalled from a phone, so the server must keep supporting the previous build. Store rollout itself is **Pending lab** (no store credentials).

## 6. Daily release gate

Run once each working day of the canary. Any "no" means: do not expand.

- [ ] `halt.status` is not `warning` or `critical`, and `expansion.status` is `healthy`, on every replica.
- [ ] No duplicate or missing message reports; the T053 loss audit is clean if it was run.
- [ ] No rise in authentication errors, and no cross-tenant report.
- [ ] Provider joins and ring delivery are normal (LiveKit and push consoles).
- [ ] Queue backlog is normal and there are no new dead letters (`GET /api/platform/worker-dead-letters`).
- [ ] No open Sev 1 or Sev 2; support tickets reviewed.

Record: date, build SHA, migration version, cohort version, statuses, decision, reviewer.

### Thresholds

The rules are code: `backend/platform/connect_release_thresholds.json`. A change is a reviewed commit.

| Rule | Warning (freeze expansion) | Critical (kill switch) | Source |
|---|---|---|---|
| API 5xx share | > 1% | > 5% | Proposed, **SRE sign-off pending** |
| Send commit p95 / p99 | > 300 ms / > 1,000 ms | none | Plan, T053 |
| Sends without a server error | < 99.9% | < 99% | Proposed, **SRE sign-off pending** |
| Call setup without a server error | < 99% | < 95% | Plan (99%, at least 200 attempts); 95% proposed |
| Search p95 | > 750 ms | none | Plan, T053 |
| Oldest undelivered outbox event | > 30 s | > 300 s | Plan (30 s); 300 s proposed |

What these do **not** measure: two-way audio, ring delivery, message visibility on the recipient's screen, duplicates, or lost acknowledged messages. "Call setup" counts the server's answers when starting a call or issuing a join token, not whether media connected. Check those by hand in the daily gate.

Each replica judges only its own traffic, and its window starts empty after a restart. Expansion therefore needs a replica that has been up with real traffic. A shared metrics store and a pager are **Pending lab**; until then, alert on the log line `connect release SLO breach`.

## 7. Halt, rollback and resume

- **Stop expanding:** `POST $R/expansion-freeze` with `{"frozen":true,"reason":"…"}`.
- **Hold back one tenant:** set `mode: "deny"`.
- **Withdraw the v2 gateway everywhere:** the kill switch, in [INCIDENT_KILL_SWITCH.md](INCIDENT_KILL_SWITCH.md).
- **Any other Connect 2.0 problem:** roll the app back. The schema is additive and stays. Follow the decision tree in [MIGRATION_RESTORE_ROLLBACK.md](MIGRATION_RESTORE_ROLLBACK.md), section 7. Never run a down migration in production without a reviewed restore decision.

A client that fell back to v1 stays on v1 until the page is reloaded or the app restarts, also after you re-enable the cohort.

## 8. General availability

- [ ] 100% for at least one representative working day with every daily gate passed.
- [ ] All P0/P1 cases passed with evidence; lower bugs have a named risk owner.
- [ ] UAT approval and training record signed.
- [ ] Release notes published ([draft](RELEASE_NOTES_DRAFT.md)).
- [ ] A decision recorded on when to retire the gate. Keep v1 until the oldest supported mobile build understands v2.

## 9. Sign-off

| Role | Name | Date | Decision |
|---|---|---|---|
| Release owner | _Pending_ | _Pending_ | _Pending_ |
| SRE (thresholds marked "proposed", monitoring) | _Pending_ | _Pending_ | _Pending_ |
| QA lead | _Pending_ | _Pending_ | _Pending_ |
| Product owner (pilot tenants, consent) | _Pending_ | _Pending_ | _Pending_ |
