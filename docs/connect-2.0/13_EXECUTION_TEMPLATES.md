# Engineering and QA execution templates

[Home](README.md) · [QA strategy](05_TEST_STRATEGY.md) · [Milestones](07_MILESTONE_INDEX.md)

Copy the relevant block into your task or test-run record. These templates are not executed results.

## Task definition and evidence

- Task ID / milestone:
- Actual owner / reviewer:
- Target build, branch and commit:
- Dependencies accepted (links):
- Proposed implementation and touched repository paths:
- API/event/data migration changes and backward compatibility:
- Web / Android / iOS behavior and capability limits:
- Risk, feature flag and rollback:
- Required tests and actual run IDs:
- Evidence and sign-off:

## Test run

- Run ID (case ID + variant + build):
- Case ID / E2E ID:
- Tester / execution UTC timestamp:
- Backend, web, Android/iOS build SHA and migration version:
- Device models, OS/browser, permissions, feature flags:
- Tenant/role fixture, network scenario and provider versions:
- Actual steps and results:
- Status: Not run / Pass / Fail / Blocked / Not applicable (approved reason):
- Expected vs actual, defect ID and severity:
- Sanitized request/event/room IDs, screenshots, metrics and evidence link:
- Retest date and reviewer:

## Physical call/chat run matrix

For each direction record independently: send/read sync, voice, video, mute/camera, share reception and supported publication, reconnect and terminal history. Repeat background/locked/denied/force-stop on applicable devices; do not treat a background limitation as success. Evidence must include receiver-side decoded audio/video for actual calls. Each cell starts Not run.

| Sender/caller | Recipient | Chat | Audio | Video | Share | Recovery | Evidence |
|---|---|---|---|---|---|---|---|
| Web | Web | Not run | Not run | Not run | Not run | Not run | — |
| Web | Android | Not run | Not run | Not run | Not run | Not run | — |
| Web | iOS | Not run | Not run | Not run | Not run | Not run | — |
| Android | Web | Not run | Not run | Not run | Not run | Not run | — |
| Android | Android | Not run | Not run | Not run | Not run | Not run | — |
| Android | iOS | Not run | Not run | Not run | Not run | Not run | — |
| iOS | Web | Not run | Not run | Not run | Not run | Not run | — |
| iOS | Android | Not run | Not run | Not run | Not run | Not run | — |
| iOS | iOS | Not run | Not run | Not run | Not run | Not run | — |

## OS / network variant ledger

| Variant | Required assertions | Run ID / status |
|---|---|---|
| Foreground, eligible account | Ring, answer, real media, leave/end | Not run |
| Android background and lock | Supported system call UI, audio routing, no unauthorized camera | Not run |
| iOS background and lock | Genuine VoIP push, CallKit and actual audio, end state | Not run |
| Force-stop/force-quit and notification denied | Platform-specific recovery, accurate missed history, no phantom connection | Not run |
| Browser hidden/closed | Supported alert/reopen path; no background capture promise | Not run |
| Wi-Fi → cellular, 5 s outage | Reauthorize, reconnect, no duplicate publisher | Not run |
| UDP restricted | TURN fallback, decoded bidirectional media | Not run |
| Device revoke / company switch | Immediate API denial, bounded eviction, no stale cache or grant | Not run |
| Permission denied / hardware missing | Explicit actionable error; no media capture | Not run |

## Baseline regression evidence

For each F-ID in [the baseline inventory](09_BASELINE_FEATURE_TRACE.md), link a targeted case or individual exploratory/regression run and record current status. For a source-missing feature, verify the approved replacement or log deferred scope; do not label missing features as passed. Retain evidence of source-existing behavior across supported platforms. Report separately source classification, execution status, and residual risk.

## Milestone gate sign-off

- Milestone / build / scope:
- Task completion and dependencies verified:
- Test totals by platform and result (including blocked / not applicable):
- Existing behavior regression evidence and scope exceptions:
- Open critical/high defects: none permitted:
- SLO/security/accessibility/provider/restore evidence (as relevant):
- Rollout and rollback owner:
- Engineering reviewer / QA / product / security or SRE approval:
- Decision: Pass / Block / Conditional (no critical/high exception):
