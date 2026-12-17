# T051 merge notes

For whoever merges T037, T040, T044, T045, T048 or T050 with T051. Design: [T051 evidence](T051_ADMIN_POLICY_RETENTION.md).

Nothing below is compiled against those branches: they are not on this base. Every source goes into `retentionSources()` (`connect_retention.go`). Every branch's own retention job must go: it ignores holds and per-conversation values.

Useful fields of a source: `IDExpr` (no `id` column), `Days` (its own period), `HeldWith` (another kind whose holds keep it too), `item.Cutoff` inside `Purge` (spare what is newer), `After` (bytes, after the commit).

## T040 meeting chat (exact replacement)

1. `meetingChatRetention(c Conversation) time.Duration` becomes:

```go
func (s *Server) meetingChatRetention(tx *gorm.DB, c Conversation) (time.Duration, error) {
	days, e := s.messageRetentionDays(tx, c.CompanyID, c.ID)
	return time.Duration(days) * 24 * time.Hour, e
}
```

   In `loadMeetingLiveView`, call it with `tx` and return its error. Adapt the three test calls.
2. Delete `meetingRetentionShortest`, `meetingRetentionCandidates`, `RunMeetingChatRetention`, `purgeMeetingRoom` and the "meeting chat retention" worker line. No shortest bound is needed: the job resolves each room. Point T040's retention tests at `RunRetention`.
3. Add three sources, class `retainMessages`:
   - `meeting_chat`: table `connect_meeting_chat_messages`, age `created_at`, live `NOT content_purged`.
   - `meeting_polls`: table `connect_meeting_polls`, age `created_at`, live `NOT content_purged`, `HeldWith: "meeting_chat"`; its purge also resets the voters.
   - `meeting_hands`: table `connect_meeting_hands`, `IDExpr: "connect_meeting_hands.occurrence_id"`, age `raised_at`, live `raised_at IS NOT NULL`, `HeldWith: "meeting_chat"`, `Quiet`. **Purge only `occurrence_id=? AND raised_at<?` with `item.ID` and `item.Cutoff`.** Deleting the whole occurrence would also delete newer rows.
   The purge bodies are otherwise the updates in `purgeMeetingRoom`.

## T037 guests

- `linkExpiry`, `linkState` and `viewGuestLink` take the policy: `linkExpiry(p ConnectCompanyPolicy, l, o)` returns the earlier of its present result and `p.guestLinkDeadline(l.CreatedAt, o.EndAt)`, and the other two pass it on. Callers: issue (619, 624), list (667, read the policy once per request), revoke (745, 769), redeem (1049). All of them hold a transaction, so read `companyPolicy(tx, companyID)` there.
- `issueGuestLink`: refuse with 403 when `!p.GuestsAllowed`; cap `maxUses` at `GuestLinkMaxUses`.
- `guestDenial`: deny with a reason such as `guests_off` when `!p.GuestsAllowed`, so switching guests off also ends guests already admitted. A shorter link lifetime only stops new redemptions (product owner decision of 2026-12-16).
- **Guest display names** (decision of 2026-12-17): this job clears them with the same retention as that meeting's chat. Source `guest_names`, class `retainMessages`, `HeldWith: "meeting_chat"`, table `connect_meeting_guests` joined to `connect_meeting_occurrences go` on `go.id = occurrence_id`, age `go.end_at`, live `display_name <> ''`. Purge: `display_name = ''`. Show "Former guest" for an empty name. Audit rows keep the guest ID only; T037's rows already carry no name, but the link **label** is in `connect_meeting_guest_link_issued` (619) and can be a person's name: leave it out of the audit row.

## T044 recordings

1. `recordingRetentionDefault()` returns `s.opts.RecordingRetentionDays` when it is 1 to 90, otherwise 90.
2. Source `recordings`, class `retainRecordings`, table `connect_call_recordings`, age `connect_call_recordings.ready_at`, live `state = 'ready'`. Purge: lock the call, then the recording (the room is already locked), then `moveRecording(tx, &rec, recordingExpired, "retention", "worker", now)` and `recordingChanged`.
3. **`After` must load the recording again by `item.ID`** and pass that row to `deleteRecordingBytes`. The item carries no `ArtifactKey`, and `deleteRecordingBytes` returns silently when it is empty: the bytes would stay.
4. Remove `RunRecordingRetention` from the worker.
5. Playback checks `ExpiresAt`, stamped once. Compare `ready_at` plus `s.roomRetention(tx, ...).Recordings.Days` at read time instead, so a later change applies both ways.

## T045 transcripts

1. Remove `RunCaptionRetention` and its worker call. Source `transcripts`, class `retainRecordings`, table `connect_caption_sessions`, age `ended_at`, live `state = 'ended'`. Purge: lock the call and session as `withCaptionsLocked` does, then `closeTranscript(tx, session, captionExpired, "retention", "", now)` and the `eventCallCaptionsChanged` event.
2. Replace the stamped checks: the list filter `expires_at>?` (call_transcripts.go:114) and `ExpiresAt` in both views become `ended_at` plus the effective recording days. A longer retention would otherwise keep text nobody can read, a shorter one would show text that is due.

## T048 boards

- The export stamp `time.Now().UTC().AddDate(0, 0, s.opts.MediaRetentionDays)` becomes `s.fileExpiry(tx, companyID, roomID, time.Now())`.
- Source `board_exports`, class `retainFiles`, `HeldWith: "files"`, table `connect_board_exports`, age `substr(connect_board_exports.created_at,1,19)`, `TextAge`, same `Applies` as files. Purge: `purgeBoardExportRows`. **`After` must delete the bytes** (`s.deletePurgedMedia`). The export row is gone by then, so the purge has to remember its `media_id` for it, for example in a map keyed by `item.ID` in the source's closure.
- **Holds:** an export's media has no `message_id`, so `RunMediaCleanup` (its candidate filter starts with `message_id=''`) and `keepManagedFile` (returns early) both skip holds, and even an "Everything" hold loses exports at their stamp. Change both: the filter lets a row without a message through only when no `connect_board_exports` row has that `media_id`, and tests exports with `activeHoldSQL(..., "", "board_exports", "files")`; `keepManagedFile` finds the export by `media_id` and checks the same. Add a test that an expired export survives an "Everything" hold.
- **Boards have no automatic expiry** (decision of 2026-12-17). Do not register them.

## T050 workflow runs

- Workflow runs are housekept after 90 days (decision of 2026-12-17). Source `workflow_runs`, class `retainMessages`, table `connect_workflow_runs`, age `finished_at`, live `finished_at IS NOT NULL`.
- `Days: func(r effectiveRetention) int { return min(90, r.Messages.Days) }`. `trigger_context` can hold text from a form, so it must not outlive the conversation's messages. If 90 days should hold even there, clear `trigger_context` at the message retention instead and delete the run at 90.
- Purge deletes the run's `connect_workflow_effects` **first** (foreign key), then the run. Once an effect is gone, its message no longer counts as automated for loop prevention, and an "Automated" badge read from it disappears: check both in T050.

## T049

Stores no message text in tabs or links; previews are read live, so a purged message has none. Nothing to register.

## Access decisions of 2026-12-17

- Company administrators may play recordings and read transcripts of any meeting in their company, audited. That is access in T044 and T045; retention and holds do not change. Those audit rows must use a `meeting:` or `call:` subject: the export then treats them as not public and pseudonymises the people.
- Text and media from before a consent withdrawal is kept. It follows the recording retention; there is no earlier purge.

## Migration

- 99 (written as 102) replaces `communication_job_failures_job_check` with a format check. No other worktree changes this check today (checked 2026-12-17). A later migration that puts a fixed list back would break retention retries.
- 99's down file restores the list of migration 81, and drops holds. See `docs/connect-2.0/runbooks/RETENTION_POLICY.md`.
