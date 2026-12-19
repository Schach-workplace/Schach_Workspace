package platform

import (
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// The product decisions about recordings, each in one place (T002.03,
// confirmed by the product owner on 2026-12-17).

// companyAdminsMayRecord: a company admin who is in the call may start and
// stop its recording, like the host. companyAdminsMayPlayRecordings: a
// company admin may play every recording of their own company, also of calls
// they did not attend. Variables only so tests can show both settings.
var (
	companyAdminsMayRecord         = true
	companyAdminsMayPlayRecordings = true
)

// recordingCutMargin is how long before a withdrawal the kept part ends.
const recordingCutMargin = 2 * time.Second

const (
	// recordingClockTolerance bounds the disagreement between the server's
	// and the recorder's observations of one capture; beyond it the cut
	// cannot be proven.
	recordingClockTolerance = time.Second
	// recordingStopProofWindow: a capture that went on longer than this after
	// the withdrawal (an unreachable recorder) is not cut but discarded.
	recordingStopProofWindow = time.Minute
	// recordingMinimumKept: a shorter kept part is not worth publishing.
	recordingMinimumKept = time.Second
)

// What happens to the bytes of a recording.
const (
	recordingKeepAll    = "all"
	recordingKeepBefore = "before_withdrawal"
	recordingKeepNone   = "none"
)

// recordingPublication is the one rule about what may ever be published:
//   - someone was captured who never agreed (consent_missing): nothing;
//   - someone withdrew: only the part before the withdrawal, and only if
//     recordingCut can prove where it ends;
//   - otherwise everything.
//
// moveRecordingState enforces "none" on every path to processing and ready,
// and the ingest job applies "before".
func recordingPublication(rec ConnectCallRecording) string {
	switch {
	case rec.Reason == "consent_missing":
		return recordingKeepNone
	case rec.WithdrawnAt != nil:
		if rec.EgressActiveAt == nil || !rec.EgressActiveAt.Add(recordingCutMargin+recordingMinimumKept).Before(*rec.WithdrawnAt) {
			// Withdrawn before, or right after, capture was seen running.
			return recordingKeepNone
		}
		return recordingKeepBefore
	case rec.Reason == "consent_withdrawn":
		return recordingKeepNone // no withdrawal time on record
	}
	return recordingKeepAll
}

// errRecordingCutUnproven: the end of the consented part cannot be proven,
// so nothing is kept.
var errRecordingCutUnproven = errors.New("recording cut cannot be proven")

// recordingCut returns how much of the file, from its start, was certainly
// captured before the withdrawal minus recordingCutMargin.
//
// The moment of file position 0 is taken as the latest of three
// observations, so an error in any one of them only shortens the kept part:
// when this server first saw the capture running (server clock), the
// recorder's own start of the file, and the recorder's end of the file minus
// the length measured in the file itself. The stop request plays no part.
// The proof fails when a timestamp is missing, when the recorder's clock
// disagrees with what the server saw, when the file is shorter or longer
// than the recorder's own span (a gap moves positions), or when the capture
// went on for longer than recordingStopProofWindow after the withdrawal.
func recordingCut(rec ConnectCallRecording, length time.Duration) (time.Duration, error) {
	if rec.WithdrawnAt == nil || rec.EgressRequestedAt == nil || rec.EgressActiveAt == nil || rec.EgressStartedAt == nil || rec.EgressEndedAt == nil || length <= 0 {
		return 0, errRecordingCutUnproven
	}
	started, ended := *rec.EgressStartedAt, *rec.EgressEndedAt
	if started.Before(rec.EgressRequestedAt.Add(-recordingClockTolerance)) || started.After(rec.EgressActiveAt.Add(recordingClockTolerance)) || !ended.After(started) {
		return 0, errRecordingCutUnproven
	}
	if ended.Sub(*rec.WithdrawnAt) > recordingStopProofWindow {
		return 0, errRecordingCutUnproven
	}
	missing := ended.Sub(started) - length
	if missing > recordingClockTolerance || missing < -recordingClockTolerance {
		return 0, errRecordingCutUnproven
	}
	zero := *rec.EgressActiveAt
	for _, other := range []time.Time{started, ended.Add(-length)} {
		if other.After(zero) {
			zero = other
		}
	}
	cut := rec.WithdrawnAt.Add(-recordingCutMargin).Sub(zero)
	if missing > 0 {
		cut -= missing
	}
	if cut < recordingMinimumKept {
		return 0, errRecordingCutUnproven
	}
	if cut > length {
		cut = length
	}
	return cut, nil
}

// callRecordingHost is "the host of this call" as a user id: for a call bound
// to a meeting occurrence (T038/T039 binding), the occurrence's CURRENT host
// (connect_meeting_controls.host_id after a transfer or claim, else the
// organizer); for any other call, whoever started it. A call bound to an
// occurrence that cannot be read has no host (""), fail closed.
// recordingHostSQL is the same rule as a filter on connect_call_recordings
// (one user id argument).
func callRecordingHost(tx *gorm.DB, companyID string, call CommunicationCall) (string, error) {
	call.CompanyID = companyID
	_, bound, e := meetingCallBinding(tx, companyID, call.ID)
	if e != nil {
		return "", e
	}
	if !bound {
		return call.CreatedBy, nil
	}
	m, o, ok, e := meetingOfCall(tx, call)
	if e != nil || !ok {
		return "", e
	}
	c, e := readMeetingControl(tx, m, o)
	if e != nil {
		return "", e
	}
	return meetingHostOf(m, c), nil
}

const recordingHostSQL = `(? = CASE WHEN EXISTS (SELECT 1 FROM connect_meeting_lobbies l
		WHERE l.company_id=connect_call_recordings.company_id AND l.call_id=connect_call_recordings.call_id AND l.call_id<>'')
	THEN (SELECT COALESCE(NULLIF(mc.host_id,''), m.organizer_id) FROM connect_meeting_lobbies l
		JOIN connect_meetings m ON m.company_id=l.company_id AND m.id=l.meeting_id
		JOIN connect_meeting_occurrences o ON o.company_id=l.company_id AND o.meeting_id=l.meeting_id AND o.id=l.occurrence_id
		LEFT JOIN connect_meeting_controls mc ON mc.company_id=l.company_id AND mc.occurrence_id=l.occurrence_id
		WHERE l.company_id=connect_call_recordings.company_id AND l.call_id=connect_call_recordings.call_id AND l.call_id<>'' LIMIT 1)
	ELSE (SELECT c.created_by FROM communication_calls c WHERE c.company_id=connect_call_recordings.company_id AND c.id=connect_call_recordings.call_id) END)`

// recordingMayControl: who may start or stop a recording now. The host
// (meetingCanRecord), or a company admin who is in the call: nobody but the
// host controls a recording from outside.
func recordingMayControl(tx *gorm.DB, a *conversationScope, call CommunicationCall) (bool, error) {
	host, e := meetingCanRecord(tx, a, call)
	if e != nil || host {
		return host, e
	}
	if !companyAdminsMayRecord || a == nil || !leadership(a.CompanyRole) || !a.can(roomCall) {
		return false, nil
	}
	var present int64
	e = tx.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=? AND state IN ?", call.ID, a.UserID, recordingSubjectStates).Count(&present).Error
	return present > 0, e
}

// How a reader may see a recording.
const (
	recordingAccessHost        = "host"
	recordingAccessParticipant = "participant"
	recordingAccessAdmin       = "admin"
)

// recordingAdminReader: the reader sees every recording of the company.
func recordingAdminReader(a *conversationScope) bool {
	return companyAdminsMayPlayRecordings && a != nil && a.CompanyID != "" && leadership(a.CompanyRole)
}

// recordingReaderSQL is the host and participant rule as a filter on
// connect_call_recordings: whoever asked for it, the host, or a person who
// consented, was a subject of this recording while it could capture
// (captured_at, markRecordingCaptured) and really was in the call (the
// gateway upgraded one of their grants). Consenting alone never buys
// access, nor does having been in the call before or after the recording.
func recordingReaderSQL(a *conversationScope) (string, []any) {
	return `(connect_call_recordings.requested_by=? OR ` + recordingHostSQL + ` OR (
		((NOT connect_call_recordings.notice_only AND EXISTS (SELECT 1 FROM connect_call_recording_consents c WHERE c.recording_id=connect_call_recordings.id AND c.user_id=? AND c.decision='granted' AND c.captured_at IS NOT NULL))
		OR (connect_call_recordings.notice_only AND EXISTS (SELECT 1 FROM connect_call_recording_participants p WHERE p.recording_id=connect_call_recordings.id AND p.user_id=?)))
		AND EXISTS (SELECT 1 FROM communication_call_grants g WHERE g.company_id=connect_call_recordings.company_id AND g.call_id=connect_call_recordings.call_id AND g.user_id=? AND g.joined_at IS NOT NULL)))`,
		[]any{a.UserID, a.UserID, a.UserID, a.UserID, a.UserID}
}

// recordingReader reports how a reader may see a recording ("" for not at
// all). Hosts and participants never see one from before their room history
// window; an admin's access does not depend on the room.
func recordingReader(tx *gorm.DB, a *conversationScope, rec ConnectCallRecording) (string, error) {
	if rec.CompanyID != a.CompanyID || rec.State == recordingDeleted {
		return "", nil
	}
	if a.Conversation.ID == rec.ConversationID && rec.HistorySequence >= a.HistoryFromSequence {
		if rec.RequestedBy == a.UserID {
			return recordingAccessHost, nil
		}
		filter, args := recordingReaderSQL(a)
		var n int64
		if e := tx.Model(&ConnectCallRecording{}).Where("id=?", rec.ID).Where(filter, args...).Count(&n).Error; e != nil {
			return "", e
		}
		if n > 0 {
			return recordingAccessParticipant, nil
		}
	}
	if recordingAdminReader(a) {
		return recordingAccessAdmin, nil
	}
	return "", nil
}

// --- Meeting guests ----------------------------------------------------------

// A consent-based recording and a guest exclude each other. A new
// notice-only meeting recording permits guests, with the guest session
// reporting recording state. For consent-based recordings:
//   - a recording is not started, and a pending one never starts capturing,
//     while a guest holds a call grant or held one less than
//     callReconnectGrace ago (recordingGuestInCall);
//   - guest tokens (guestCallToken) and guest transport upgrades
//     (withAuthorizedMeetingGuestGrant) are refused while a recording is
//     pending or running, or a stray egress is being stopped
//     (recordingGuestRefusal).
// Guests never list or play recordings (they have no member scope).

// recordingGuestInCall reports whether a guest may hold media in the call: an
// active grant, or one that ended (endGuestGrantLocked stamps checked_at),
// was swept or was created less than callReconnectGrace ago, or one whose
// provider removal (the RemoveParticipant job endGuestGrantLocked queues) is
// not done yet, however long ago it ended: the guest's provider session may
// outlive the grant until then (members count the same way,
// recordingSubjects). T037's table exists from migration 91 on; an error is
// returned, never "no guest".
func recordingGuestInCall(tx *gorm.DB, companyID, callID string) (bool, error) {
	since := time.Now().UTC().Add(-callReconnectGrace)
	removing := tx.Model(&CommunicationCallJob{}).Select("identity").Where("call_id=? AND operation=? AND done=?", callID, "RemoveParticipant", false)
	var n int64
	e := tx.Model(&ConnectMeetingGuestGrant{}).Where("company_id=? AND call_id=? AND (active=? OR checked_at>? OR created_at>? OR identity IN (?))", companyID, callID, true, since, since, removing).Count(&n).Error
	if e != nil || n > 0 {
		return n > 0, e
	}
	// T042 (integration): a guest in one of the call's breakout rooms takes
	// part in the meeting too; the recording waits until they are gone.
	e = tx.Model(&ConnectBreakoutGrant{}).Where("company_id=? AND call_id=? AND principal_kind=? AND (active=? OR checked_at>?)", companyID, callID, principalGuest, true, since).Count(&n).Error
	if e != nil || n > 0 {
		return n > 0, e
	}
	// T052: an external channel guest holding any call grant counts as a
	// guest too (none can get one; this keeps recording and captions off
	// should one ever exist).
	e = tx.Model(&CommunicationCallGrant{}).Where("company_id=? AND call_id=? AND user_id LIKE ? ESCAPE '!'", companyID, callID, "xguest!_%").Count(&n).Error
	return n > 0, e
}

// recordingGuestRefusal refuses a guest's token or transport upgrade while
// the call's recording is pending or running, its captions run (T045), or an
// egress is being stopped.
func recordingGuestRefusal(tx *gorm.DB, companyID, callID string) error {
	rec, e := activeRecording(tx, companyID, callID, false)
	if e != nil {
		return e
	}
	if rec != nil && !rec.NoticeOnly {
		return &apiError{409, "recording_no_guests", "This call is being recorded. Guests cannot join a recorded call.", nil}
	}
	// T045: the same exclusion for live captions (guests cannot consent).
	if e := captionsGuestRefusal(tx, companyID, callID); e != nil {
		return e
	}
	return strayEgressRefusal(tx, companyID, callID)
}

func recordingGuestsPresent() error {
	return &apiError{409, "recording_guests_present", "A guest is in this call. It cannot be recorded while a guest takes part.", nil}
}

// recordingConsentBroken: someone is being captured who never agreed (a
// subject who never granted, or a guest). A person who agreed and then
// withdrew is not: withdrawn_at marks where their consent ended.
//
// Every check of a recording that may capture runs through here (the start
// blocker, the reconciler, a stop), so it also records the subjects who
// agreed as captured (markRecordingCaptured).
func recordingConsentBroken(tx *gorm.DB, rec ConnectCallRecording) (bool, error) {
	if rec.NoticeOnly {
		subjects, e := recordingSubjects(tx, rec)
		if e != nil {
			return false, e
		}
		return false, markRecordingCaptured(tx, rec, subjects)
	}
	subjects, pending, e := recordingConsentGaps(tx, rec)
	if e != nil {
		return false, e
	}
	if e := markRecordingCaptured(tx, rec, subjects); e != nil {
		return false, e
	}
	if len(pending) > 0 {
		if rec.WithdrawnAt == nil {
			return true, nil
		}
		var agreed int64
		if e := tx.Model(&ConnectCallRecordingConsent{}).Where("recording_id=? AND user_id IN ? AND granted_at IS NOT NULL", rec.ID, pending).Count(&agreed).Error; e != nil {
			return false, e
		}
		if int(agreed) < len(pending) {
			return true, nil
		}
	}
	return recordingGuestInCall(tx, rec.CompanyID, rec.CallID)
}

// markRecordingCaptured stamps captured_at on the consent rows of people who
// are subjects of a recording while it may capture and who agreed to it.
// Participant playback requires the stamp (recordingReaderSQL): a person who
// was in the call only before or after the recording, or who consented
// without being present, never gets it. It is set at the start (the move to
// requested), by every capture-state check (recordingConsentBroken), on a
// consent given while present, and when media is admitted during the
// recording or a stage promotion (markRecordingJoined). The first stamp stays.
func markRecordingCaptured(tx *gorm.DB, rec ConnectCallRecording, users []string) error {
	if len(users) == 0 || !in(rec.State, recordingCaptureStates...) {
		return nil
	}
	if rec.NoticeOnly {
		// Store participation evidence without inventing consent decisions.
		now := time.Now().UTC()
		rows := make([]ConnectCallRecordingParticipant, 0, len(users))
		for _, user := range users {
			rows = append(rows, ConnectCallRecordingParticipant{RecordingID: rec.ID, CompanyID: rec.CompanyID, UserID: user, CapturedAt: now})
		}
		return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&rows).Error
	}
	return tx.Model(&ConnectCallRecordingConsent{}).
		Where("recording_id=? AND user_id IN ? AND decision=? AND granted_at IS NOT NULL AND captured_at IS NULL", rec.ID, users, "granted").
		UpdateColumn("captured_at", time.Now().UTC()).Error
}
