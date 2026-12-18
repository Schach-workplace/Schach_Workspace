# T043 evidence: stage channels and webinar mode

[Task](../milestones/M6.md#t043) · [QA-043-01](../qa/M6.md#qa-043-01) · [QA-043-02](../qa/M6.md#qa-043-02) · [E022](../e2e/M6.md#e022)

> **Renumbered at the integration (c2/t043-integrate, 2026-12-17):** the migration written as 99 on `c2/t043` is **95** (`95_connect_stage_webinar.*`, both trees, byte-identical); the test is `TestMigration95StageWebinarDownUp`. The T039 seam table `connect_call_permission_ops` was removed with `call_permission_seam.go`. The audience limit is now **100** (default and ceiling, product owner decision; listeners are exempt from the 50-person call cap, speakers are not). Results below that name 99 or 39 are the branch's historical runs; the integration's results are in `docs/connect-2.0/handoff/reports/integration-t043-report.md`.

Status: code complete on `c2/t043`. Nothing here was checked with real media. Who hears whom through a real media server is **Pending lab**.

## What it is

A stage is a T034 voice room with an audience. Its sessions are the same T028 calls, with the same grants, reservations, reports and expiry. They ring nobody.

- **Joining.** Everyone joins as a listener. A room owner or moderator joins as a speaker. Only a moderator starts a session.
- **Asking to speak.** A listener asks, and a moderator approves or declines. A moderator can also invite a listener, who accepts or declines.
- **Leaving the stage.** A speaker steps down, or a moderator moves them to the audience. A moderator cannot move an owner.
- **Microphones.** Nobody is unmuted by someone else. Becoming a speaker only allows publishing. The microphone, and the camera in a video stage, stay off until the person turns them on. The API has no mute or unmute action.
- **Webinar.** At most one open webinar per channel sits on the stage. It adds registration, moderated questions and the audience cap.

Code: `backend/platform/call_stage.go`, `call_webinar.go`, `call_permission_seam.go`.

## How publishing is enforced

The server decides. The client only shows the matching controls.

| Layer | Rule |
| --- | --- |
| Join token | A listener's token has `canPublish: false` and no sources. A speaker's has the room policy's sources (T032). |
| Media server | Every role change queues the permission of each live grant in the same commit. The worker sends LiveKit `UpdateParticipant`. The newest revision wins, also when an older one is in flight. |
| Transport gateway | A token stays valid for two minutes. On every connect its sources are compared with what the person may publish now; a token with more is refused with `403 call_token_outdated`. A missing or empty source list counts as every source, as it does at LiveKit. This applies to every call, not only to stages. |
| Lapsed seat | A seat counts for 30 s without a connection, a token is valid for 120 s. A connect after the seat lapsed is refused with `403 call_seat_lapsed`, so the cap holds. |
| After connecting | The media server answers `not_found` for a person who is not connected yet, and that counts as done. So when a grant connects and its role changed since the token was made, the current permission is queued again. |
| Fail closed | If the media server has not confirmed a demotion after 10 s (counted from the role change; a connect restarts it only if the demotion had been confirmed before), the per-second grant check ends the connection, and the revocation sweep removes the participant. |
| Access loss | The role is bound to the room membership epoch. A person who is removed and re-added is a listener. |

One function, `callGrantSources` in `call_publish.go`, answers "which sources may this grant publish now". The token, the gateway check and the re-queued permission all use it.

When a stage connection ends, web and mobile take a fresh token and connect again by themselves, at most three times a minute. The token request says whether the person may still be there. If not, the client leaves.

Older builds do not declare stage support. They get `409 stage_client_unsupported` ("Update the app to join it") on start, answer and token, before anything is reserved. So an older build never holds a stage grant, as a speaker or otherwise.

## Access model

| Action | Who | Others get |
| --- | --- | --- |
| See that a stage runs, its speakers and the audience count | Readers of the room (the T034 roster rule) | 404 |
| Join, ask to speak, register, ask a question | People who may join the room's calls | 403 or 404 |
| See who listens, who asked and who is invited | Owners and moderators | Left out of the answer |
| Approve, decline, invite, demote, run the webinar, moderate questions | Owners and moderators | 403 or 404 |
| Read registrations | Owners and moderators; each person sees their own | 403 or 404 |

- **Guests.** [T002.02](../decisions/T002_ACCESS_AND_PRIVACY_POLICY.md) lets guests join scheduled meetings only, through the lobby. A stage and its webinar are in a channel, so guests cannot reach them.
- **Announcement channels.** The T020 rule stays: only owners and moderators may join calls there. A stage in such a channel therefore has no audience.

## Webinar data

- **Cap.** One number (1 to 100, default 100: the product owner's stage audience limit; the load scenario has passed 39 so far) bounds both registrations and listener seats. Each is counted and taken under the room row lock.
  - Speakers and moderators do not count against a person's right to join.
  - A person who is already in keeps the seat on a reconnect.
  - Lowering the cap, or moving a speaker to the audience, removes nobody. Moderators see how many are over the limit, and new listeners wait.
  - At most 4 joins per room and 10 in total run at once, so one busy stage cannot take every database connection. The rest get `503 stage_busy` and retry at random intervals.
- **Privacy.** Registrations are returned to hosts only and are not written to the audit log. Withdrawing deletes the row. The registration of a person who loses access is deleted. A reader of a public channel who joins it keeps theirs.
- **Questions.** The author and the hosts see a question until a host shows it to everyone. A person may have five unmoderated questions.
- **Retention.** Registrations, questions, title and description are deleted once the webinar ended (or should have started) longer ago than the message retention. The worker job is `webinar retention`.

## Realtime

- `call_stage_changed` (event schema version 4) reaches only the moderators and the person concerned. A raised hand or a question does not reload the audience.
- A role change uses the room-wide `call_session_changed`.
- A listener joining or leaving sends no event. Clients read the count every 10 s.

## Migration 95 (99 on the task branch)

- New columns on `communication_voice_rooms` (`stage`, `audience_cap`) and `communication_calls` (`stage`), with constant defaults. Their checks are `NOT VALID` and registered in `online.go`.
- New tables: `connect_stage_participants`, `connect_webinars`, `connect_webinar_registrations`, `connect_webinar_questions`, and `connect_call_permission_ops` (removed at the T039 merge).
- Down ends live stage sessions and archives stage rooms first. Otherwise they would come back as voice rooms in which everyone may speak.
- The upgrade runner reports the gap between 85 and 99 on this branch, as expected.

## Revocation matrix

Eight columns. A deny must be a 401, 403 or 404 that carries no room content.

| Column | Allowed when |
| --- | --- |
| `stage_grant` | `call_grant`. In every row a publishing token for the listener is also refused. |
| `stage_join`, `stage_view`, `stage_request`, `webinar_register`, `webinar_ask` | `call_join` |
| `webinar_read` | `receipts` (a current reader of the room) |
| `stage_host` | Never: seven moderator-only requests by a plain member |

`cross_tenant` now also sends 14 stage and webinar requests under both company paths. Each must answer 404.

## Tests

**These results are for commit b4c92790.** Fix round 1 changed the code after them. Its own test results, and the suites that still have to run, are in the task report under "SAFE POINT 2026-12-17".

| Run | Result |
| --- | --- |
| `go vet ./...` | clean |
| `go test -short ./...` (SQLite) | one failure, the known `TestIntelligenceVoiceBoundsAndCleanup` (no ffmpeg in the image) |
| `TestRevocationMatrix`, not short, SQLite | pass: 52 rows, no unexpected cell. The `guest` row is skipped, as before, because guests are not on this base |
| PostgreSQL 18: T043, T034 and gateway tests, not short | pass, after one fix: T034's rollback test for migration 85 must take 99 down first |
| PostgreSQL 18: all migration tests, with 99 up, down, up, down, up and online validation | pass, except the five upgrade-runner tests, which all report `noncontiguous migration version 99`. That gap (85 to 99) is expected until the controller renumbers |
| `TestRevocationMatrix`, not short, PostgreSQL 18 | pass: 52 rows, no unexpected cell |
| Web: `tsc`, full vitest | clean; 165 files, 1,182 tests passed |
| Mobile: `tsc`, full vitest | clean; 151 files, 1,349 tests passed |

What the new Go tests cover:

| Test | Checks |
| --- | --- |
| `TestStagePromoteThenDemoteChangesAudioRights` | QA-043-01 up to the provider seam: token, gateway, provider permission, view and audit at each step; a raised hand wakes only the moderators and the person |
| `TestStageNeedsThePersonsOwnConsent` | Nobody is put on stage or unmuted by someone else |
| `TestStageModerationAuthority` | 403 for listeners, 404 for outsiders, owner protected, stale decision refused |
| `TestStageListenerCannotPublishWithAnyToken` | QA-043-02: forged rights refused; an unconfirmed demotion ends the connection |
| `TestStageDemotedSpeakerCannotReuseAnOldToken` | The speaker token is refused after the demotion; a fresh one connects. Real WebSocket through the gateway |
| `TestStageDemotionBeforeTheFirstConnect`, `TestStagePromotionBeforeTheFirstConnect` | A role change that the provider missed is sent again on connect |
| `TestCallGatewayComparesPublishSources` | More sources, a missing, an empty and an unreadable list are refused, on a stage and in an ordinary call |
| `TestStageProviderPermissionIsFencedByRevision` | The newest role is the provider's last word |
| `TestStageAudienceCapIsAtomic`, `TestWebinarRegistrationCapIsAtomic` | 8 people at once for 3 places: exactly 3 get one |
| `TestWebinar...` (3 more) | Private registrations, moderated questions, retention, archive |
| `TestStageAndWebinarCrossTenant` | 14 requests under two company paths, all 404 |
| `TestStageRefusesClientsWithoutStageSupport` | An older build gets 409 and holds nothing |
| `TestRevocationSweepKeepsASeatWhoseGrantWasRefreshed` | The defect below |

I broke the code on purpose in 17 places (gateway check, cap, consent, privacy, revision order and others). The tests caught 16. The other change had no effect, because a later step in the same function does the same work; a stronger version of it was caught.

### Load: LOCAL only, not evidence of any target

`stage_audience` on a developer machine: a throwaway PostgreSQL and LiveKit container, 40 listeners joining at once for 39 places, 45 s. No media was sent. Files: [T043_local](T043_local/summary.md).

- 39 seated, 1 refused as full, no listener token that could publish, no seat lost.
- Joins: p50 1.4 s, p95 1.8 s. Reads: p95 114 ms.
- Joins are handled one after the other, because the cap is counted under the room lock. That is about 45 ms each here, so 1,000 people joining at the same moment would wait for most of a minute. The branch kept the ceiling at 39 for that reason; the integration raised it to the product limit of 100, which still needs a lab run.
- This run used the token step only. The scenario now also starts, connects and reports as a client does; that version has not been run against a server yet.

The first run failed and found a defect in the existing call code: 204 of 1,670 reads said a listener was no longer in the stage. The sweep that removes people without access released the seat of a person whose token had just been refreshed. It now checks the grant again under the room lock. The rerun lost no seat.

## Pending lab

- **QA-043-01, E022 with real media:** web and phone on a real LiveKit. A listener is promoted, is heard only after turning the microphone on, and is then demoted. Capture the provider's track list at each step.
- **QA-043-02 with real media:** a modified or old client keeps its connection after the demotion and tries to publish. Show that the SFU refuses the track, and how long a demoted speaker can still be heard.
- **An unreachable media server during a demotion:** measure when the audio really stops. The server closes the signaling connection after 10 s; how long LiveKit keeps the media is not known from this work.
- **Audience at target size:** the control plane with one account per listener, and SFU egress for subscribers only (see the [runbook](../runbooks/SCALE_RELIABILITY.md)). Keep the cap at a size that passed.
- **Phones:** background, interruption and audio routing while listening and while on stage.
- Security review sign-off.

## Known limits

- At the media server, participants can see each other's connection identity, which on this base contains the user id. The API shows a listener only the speakers and a count, but a modified client could list the audience from LiveKit. T037 makes the identities opaque.
- The mobile app still asks for the microphone permission before it joins, also as a listener, because Android's call service needs it. The web does not: the browser asks when a speaker turns the microphone on.
- Scheduling and closing a webinar and the registration list are on the web only, like voice room management.
- A role change reloads the stage for everyone in the room. With a large audience that is one read per person.
