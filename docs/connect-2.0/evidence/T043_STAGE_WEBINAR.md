# T043 evidence: stage channels and webinar mode

[Task](../milestones/M6.md#t043) · [QA-043-01](../qa/M6.md#qa-043-01) · [QA-043-02](../qa/M6.md#qa-043-02) · [E022](../e2e/M6.md#e022)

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
| Transport gateway | A token that can publish is refused unless the person is a speaker now. A token without an explicit `canPublish: false` counts as publishing. |
| Fail closed | If the media server has not confirmed a demotion after 10 s, the per-second grant check ends the connection, and the revocation sweep removes the participant. |
| Access loss | The role is bound to the room membership epoch. A person who is removed and re-added is a listener. |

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

- **Cap.** One number (1 to 1,000, default 100) bounds both registrations and listener seats. Each is counted and taken under the room row lock.
  - Speakers and moderators do not count against a person's right to join.
  - A person who is already in keeps the seat on a reconnect.
  - Lowering the cap removes nobody.
- **Privacy.** Registrations are returned to hosts only and are not written to the audit log. Withdrawing deletes the row. The registration of a person who loses access is deleted.
- **Questions.** The author and the hosts see a question until a host shows it to everyone. A person may have five unmoderated questions.
- **Retention.** Registrations, questions, title and description are deleted once the webinar ended (or should have started) longer ago than the message retention. The worker job is `webinar retention`.

## Realtime

- `call_stage_changed` (event schema version 4) reaches only the moderators and the person concerned. A raised hand or a question does not reload the audience.
- A role change uses the room-wide `call_session_changed`.
- A listener joining or leaving sends no event. Clients read the count every 10 s.

## Migration 99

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

@@RESULTS@@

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
