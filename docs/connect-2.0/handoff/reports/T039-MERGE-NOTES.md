# T039 merge notes for c2/batch3-integrate (re-review 2026-12-17)

Merge AFTER fix round 2 is approved. Migration 92. Line numbers refer to c2/batch3-integrate at the time of review.
A trial merge showed 12 conflicting files. Backend: communication_calls, communication_runtime, meeting_guests, meetings, realtime_gateway, revocation_matrix_test, server. Clients/shared: GuestMeeting, MeetingScheduler, MeetingsSection, events.ts, realtime.ts. The traps below mostly do NOT show up as conflicts.

## Authority
- `isMeetingHost` (meeting_lobby.go:253) and `meetingHostIDs` (:258) need the occurrence: host and co-host are per occurrence. Callers: meeting_lobby.go 385, 431, 557, 584, 675, 878, 933; meeting_call_seam.go:259; meeting_live.go:211.
- `decideLobbySubject` (:1003): replace `requireMeetingOrganizer` with moderator authority AND T039's target rules, otherwise a co-host can remove the host or another co-host through `/lobby/{eid}/remove`.
- Give moderators real admitted lobby entries. Otherwise, after a host transfer, `meetingCallMediaAllowed` cuts the former host's call within a second; same for a demoted co-host.
- Guest-link routes (meeting_guests.go 579, 585, 641, 748): CONTROLLER DECISION = organizer or current host; not co-hosts.
- Use `meetingOccurrenceHostAvailable` at meeting_guests.go 343, 831 and meeting_guest_endings.go:173. The last one caches per meeting and must be per occurrence, otherwise the sweep permanently ends guests of a transferred host.
- `withMeetingGuestWrite` (:1161): lock the memberships of organizer and current host, in sorted order.

## Admission, lock, removal
- Route admit_guest/deny_guest through `decideLobbySubject`; drop `admitMeetingGuestLocked`/`removeMeetingGuestLocked`. Keep T039's no-op answers (admissionStep returns 409).
- `lockAdmission` is the one lock helper, then lock controls.
- One lock state: `connect_meeting_lobbies.locked`. Drop `controls.locked` from migration 92; both endpoints write through `saveMeetingLobby`.
- While locked, may a host admit someone already waiting? CONTROLLER DECISION = yes (T038 rule): the lock stops new arrivals; an explicit host/co-host admit is a deliberate act.
- `meetingLockedError` is defined twice (403 T039, 409 T038): keep 409.
- One removal state: member removal goes through `decideLobbySubject` (T039's `removed` alone leaves seat, chat and hands). Readmit needs a new transition; an explicit admit clears `removed`.

## Calls (T028/T032)
- Find the occurrence with `meetingCallBinding`, not `occurrences.call_id` (calls are reused; `meetingOccurrenceForCall` picks the oldest). Then the `occurrences(call_id)` index is not needed.
- Scope `meetingGrantRemoved` to the bound occurrence.
- Put the removed/ended check in `meetingCallAdmission` (covers `/answer` and `/token`); compute sources after it.
- `callPublishSources` is the base for the token, the `publish.sources` answer and `x.apply`; keep `canPublish: len(sources)>0`.
- Carry the fix-round-2 token-source check into both gateways, ONE shared function (T043 uses the same idea).
- End for all: `finishCall` with `ended_for_everyone`, then end guest grants (finishCall does not).
- `ended_at` must stop lobby requests and make `meetingLiveState` return "ended".

## Provider queue, frames, UI
- Removals go through `revokeCallGrantsLocked`/`enqueueCallJob` (also releases the T028 participant); `provider_ops` only for `update_permissions`.
- Wrap `postMeetingModeration` in `withMeetingHandFrames` and send after commit; member removal lowers hands too.
- Keep `meeting_live` and `moderation` in both Go and TS frame lists.
- In-call UI must show moderation state and "Unmute me".

## Tests to add after the merge
- Former host stays connected after a transfer.
- A co-host cannot remove the host through the lobby route.
- A reused call ignores earlier removals.
- Guests survive the organizer leaving after a transfer.
- Locking in one UI shows in the other.

# Update after fix round 2 (2026-12-17). Where this differs from the text above, this wins.
A trial merge shows 18 conflicting files; new ones: web CallRoom, Calls, IncomingCallHost; mobile Calls, Calls.test, Workspace.

## Token check: keep T043's
- Keep `callGrantSources`, `tokenPublishSources`, `sourcesWithin`, `callTokenOutdated`, `requeueCallPermission` (D:/Schach_C2/worktrees/c2-t043, call_publish.go). Bring that block into batch 3 now, without the stage part.
- Narrow `callGrantSources` with `moderatedSources`, using the participant row of the BOUND occurrence. `callToken` still calls `meetingMemberCallSources` for its refusals and row writes.
- Add a guest version on the same helpers with `guestCallSources` as its base.
- Drop T039's `meetingTokenAllowed`, `tokenSources` and the re-queue half of `meetingConnected`.

## Presence
- Call `meetingSeen` after the authorization check in both tick loops (communication_calls.go:403, meeting_guests.go:1458), only once the socket is open. Record `in_call_at` in the 101 transaction next to `markParticipantSignaling`.
- TRAP: a host already in a running call that `startMeetingCall` adopts has no participant row, so they look "away" at once. `bindMeetingLobbyCall` must create rows for connected members, and "away" counts from the bind time (store it).
- Scope `meetingSeen` and `callParticipant` to the bound occurrence.

## Recording and captions: keep `meetingCanRecord` host-only, signature `(tx, a, call)` as in T044
- The product owner's rule (host OR company admin who is in the call) lives in T044's `recordingMayControl`; captions (T045) use that same function, not a wider `meetingCanRecord`.
- Point `callRecordingHost` and `recordingHostSQL` at the CURRENT host. Feed `me.canRecord` from `recordingMayControl`.

## In-call bar and rejoin
- Web: `CallModerationBar` inside `LiveKitRoom`, before the stage; `CallRoom` needs a `company` prop from Calls.tsx and IncomingCallHost.tsx. Mobile: above `CallControls` in Calls.tsx. Keep `meeting` in the token answer.
- One moderated list for `publish.sources` and `meeting.publishSources`; set `audio` from it; pass `audioOnly` to the media monitor when the camera is not allowed.
- One rejoin mechanism for meetings and stages; try the rejoin before `leave('disconnected')`.

## Later merges
- T042 needs the final T039 files and migration 92 with `in_call_at`.
- T043: delete `call_permission_seam.go`, its marked blocks in migration 99, its model migration and the duplicate worker job.

## Extra tests
- A host already in an adopted call is not "away". A removed admin gains nothing as organizer. An admin outside the call cannot record. An outdated guest token is refused.
