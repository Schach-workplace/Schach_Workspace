# Merge notes from the independent reviews (2026-12-17)

What the reviewers said must happen when each task is combined with the others. Use this together with the task's own report. T033 and T039 have their own files (`T033-MERGE-NOTES.md`, `T039-MERGE-NOTES.md`). File and line numbers are from the time of the review and may have moved.

## T041 Meeting layouts
- Conflicts in web `CallRoom.tsx` (imports) and mobile `Calls.tsx`. Keep `leaveRef`/`hangUp` and `useCallWindow`. Put `NativeCallSession` and `IosCallKitRoomBridge` beside `NativeCallSurface`, not inside it. The LiveKit room stays outside the call modal.
- Conflict with the meetings batch in `IncomingCallHost.tsx` and its test: keep the lobby branch, then exclude `call_full` from `GONE`.
- T030: use `TelecomAudioRoutes`, with its fallback, in the mini-player branch too.
- T034: keep the push-to-talk state in `ActiveCall`; minimising must not turn it into an open microphone.
- T033: renew and handoff need no seat check; `reconnectEnd` must force full screen.
- T037: count distinct guests (joined, or with an unexpired grant, not counting the caller) in the call limit. Check it in `guestCallToken` after `endGuestGrantsLocked`, with the call row locked. Test the last seat between a member and a guest.
- T038: enforce `min(l.Capacity, callCapacity())` inside `reserveMeetingSeat`. Changing only the default misses stored rows of 100.
- T043: a stage's listeners follow the stage's own audience limit, not the 50-person limit.
- Pass `stageSlots` from web `Calls.tsx` and `IncomingCallHost.tsx`, and from mobile `ActiveCall`.

## T042 Breakout rooms (never reviewed)
- Needs T039's last commits and migration 92 with `in_call_at`.
- T028's jobs may end the main call while everyone is in breakout rooms. Test this first.
- A breakout token goes through the same source check as any other token; a mute follows the person between rooms.

## T043 Stage and webinar
- `callGrantSources` in `call_publish.go` is the one answer to "what may this grant publish". Keep one copy of `callTokenOutdated` and `sourcesWithin`.
- T033: `call_handoff.go` signs `canPublish: true` with `callPublishSources`; it must use `callGrantSources` and run the stage-support check. Both branches fix the same revocation sweep: keep one. Use one reconnect path.
- T039: keep `meetingSeen`, the `in_call_at` write and `meetingGrantRemoved`. Delete `call_permission_seam.go`, its marked blocks in the stage migration, its model migration and the duplicate worker job.
- Guest tokens hard-code `canPublish: true`; guests need their own source lookup.
- T044: `pendingUserIds` must be visible only to moderators on a stage.
- T034's rollback test names the stage migration files: renumber them there too.

## T044 Recording
- **Guests:** `recordingSubjects` doesn't know guests, so a guest could be recorded without consent. Until guest consent exists, refuse to start while a guest is in the call or left in the last 30 seconds, and refuse guest tokens and connects while a recording runs. Full support needs: consent storage for guests (the current key points to `memberships`), audit, status and consent routes, the refusal in `guestCallToken` and `withAuthorizedMeetingGuestGrant`, guests counted in `recordingSubjects`, and a banner and consent sheet on `GuestMeeting`. Guests never get the list or playback.
- `meetingCallHasMember` counts any identity that isn't a guest, so the recorder could count as a member. Filter by participant kind.
- T033: call `recordingJoinRefusal` in `/renew` and `/handoff`, and return `recording` in `callJoinAnswer`. Handoff resets the person to `accepted`, which isn't a recorded state: keep counting them until the old device is gone.
- The meetings batch rewrote `withAuthorizedCallGrant`: keep the consent check on joining.
- `meetingCanRecord` exists in T039 with other parameters. Keep it host-only with T044's signature; the rule "host, or a company admin who is in the call" lives in `recordingMayControl`, used by captions too. `callRecordingHost` and `recordingHostSQL` must use the current host.
- Huddle joins and native answers need the consent prompt: web and mobile `Calls.tsx`, `IosCallKitHost.tsx`, `NativeCallHost.tsx`.

## T045 Captions and transcript (never reviewed)
- Uses T044's consent model: guests and people moving between devices must count here too.
- Text from before a consent withdrawal stays; nothing from that moment on is stored, cut by capture time.
- `CanRead` and `ForCall` now also allow company admins, so T046 must call `auditTranscriptRead` before it shows transcript text.
- Keep `transcript_contract.go` as the single contract for T046, and fire its change hook on correction, deletion and expiry.

## T046 Meeting recap
1. Take T045's `transcript_contract.go` whole, add the hook file, and set `Transcripts` to `transcriptStore{}` in `New` when it is nil. Without this, recaps answer `transcript_unavailable`. Both files are in this folder (`task-T046-*.go.txt`).
2. Expected conflicts. With the main branch: `online.go`, the matrix test, `Calls.tsx`, mobile `client.ts`. With T048 and T050 also `server.go` and `NativeConversation.tsx`. With T045 also the contract file, `Connect.tsx`, `connect-dialogs.css`.
3. Renumber the migration in `online.go`, both migration tests and both mirrors. The comment "migration 94" in the down file is stale: that table is now in 87.
4. The main branch requires call rights for a meeting's work links. Recap routes don't check this: decide whether they should.
5. Run the seam inside one READ COMMITTED transaction: `intelligencePublicationFirstWrite` before it, `recordIntelligencePublication` after it.
6. Rerun the recap, matrix and upgrade tests on PostgreSQL. The correction race test has parts that have never run.
7. Admins outside a room can read recaps through the API only. Add a link from T044's recordings list.

## T050 Workflow automation
- T052: in `matchTrigger`, case `triggerMessagePosted`: `if m.Removed || isExternalGuestID(m.SenderID) { return nil, nil }`, before keyword matching. Add a test.
- Keep both tenant flags off until the security and OAuth reviews are done.
- T056's kill switch must not stop automation, because that would cancel customers' runs. A separate, audited platform pause is a follow-up.

## T051 Admin policy and retention
- Remove the own retention jobs of T040, T044 and T045 (`RunCaptionRetention`): they ignore holds. Replace T045's stamped `ExpiresAt` read checks.
- T040: replace `meetingChatRetention()` and `meetingRetentionShortest()` as the report shows. The hands purge deletes a whole occurrence, including rows newer than the cut-off.
- T044: `After` must reload the artifact key.
- T048: export media has no `message_id`, so `RunMediaCleanup` and `keepManagedFile` skip holds, and even an "Everything" hold loses exports. Byte deletion in `After` is missing too. Live boards never expire.
- T050: runs are cleared after 90 days, honour holds, delete effects first, and cover form text in `trigger_context`.
- T037: `linkExpiry`, `linkState` and `viewGuestLink` need the policy. Guest display names are cleared with that meeting's chat.

## T052 External channels
- T050: delete `connect_external_feature_seam.go`, keep T050's `writeTenantFeature`, add `external_channels` to `tenantFeatureNames`, move the `externalRequest` check into `communicationTransactionFenced`, and give `externalMessage` an `automated` flag without the workflow name.
- **Security:** T050's `writeTenantFeature` must call `tenantFeatureApproved`. Without it, a company admin can switch on the pilot without the operator's approval (`CONNECT_EXTERNAL_CHANNELS_APPROVED`).
- T034, T044, T045: huddle, voice-room, recording and caption notices are ordinary messages, so guests would read them. Filter by a marker set by the server, never by the client's `clientMessageId`.
- T037: `register` takes one `guest` flag there. Keep both markers, refuse each credential on the other's routes, and merge both `Root.tsx` pages.
- T051: fill in `externalGuestPolicy`.
- Add an orphan check for both triggers to the migration rehearsal.

## T056 Staged rollout
- Regenerate the point-of-no-return table in the migration runbook; it stops at 80.
- Add huddle and meeting joins to the `call_setup` measure.
- Update the "not on this branch" rows in `CANARY_ROLLOUT.md` and `SUPPORT_MATRIX.md`.
- On the older realtime, these degrade silently: on mobile a huddle doesn't appear in an open, empty room; on web "seen by" refreshes late; read state across devices waits for the 15-second poll.

## Meetings batch (T037, T038, T040)
- Second review still needed for `2c9644fd`, `ab110f03`, `f228b6ca` and `ba78c8aa`.
- Renumber from the highest number down. The report lists every file.
- Confirmed rules: adopting a call never admits people the host turned away, and someone who isn't host can't bring in people whom a locked lobby would hold back.
