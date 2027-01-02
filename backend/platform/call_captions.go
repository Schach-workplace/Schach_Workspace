package platform

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"

	"gorm.io/gorm"
)

// T045: live captions and the meeting transcript.
//
// Policy (T002.03 and the product owner's decisions of 2026-12-16):
//   - speech is recognised only by the self-hosted Whisper engine
//     (call_captions_engine.go). Without a configured engine and audio source
//     captions are unavailable and nothing is ever captured (fail closed);
//   - captions are off until the host, or a company admin who is in the call,
//     starts them, in a company the deployment approved and
//     whose administrator has not turned them off, and while no guest is in
//     the call (guests cannot consent yet);
//   - only a person who consented to captions is captured, on that person's
//     own microphone track. Nobody has to consent to stay in the call: the
//     speech of everyone else is never sent to the engine, captioned or
//     stored. Consent to be recorded (T044) is not consent to be transcribed;
//   - withdrawing cuts by capture time: what the person said before that
//     moment is kept, nothing from that moment on is, and an utterance that
//     spans it is dropped whole, however late the engine answers;
//   - live captions reach the people connected to the call. The transcript
//     (call_transcripts.go) is private to the host, the person who started
//     the captions, the people who consented and joined, and the company's
//     admins (whose reads are audited). Access is re-checked on every read,
//     and the text is deleted after the recording retention (90 days) by the
//     media cleanup job.

const eventCallCaptionsChanged = "call_captions_changed"

const (
	// captionLiveWindow is how far back the live view of a call reaches; the
	// rest of the session is the transcript, with its own access rule.
	captionLiveWindow = 2 * time.Minute
	captionLiveLimit  = 50
	// captionDrainWindow: audio captured before an ordinary end may still be
	// transcribed and stored for this long.
	captionDrainWindow = time.Minute
	// captionEndSlack bounds audio from after the end: another process closes
	// its streams at its next tick.
	captionEndSlack  = 2 * captionTick
	captionTextLimit = 2000
)

// captionDrainReasons are the ordinary ends after which the last words that
// were already captured are still stored. Every other end discards them.
var captionDrainReasons = []string{"call_ended", "host_stopped", "guest_joined"}

// minutesDrainReasons: a switch that goes off, or the time limit, ends minutes
// at a moment; what was said before it is written down.
var minutesDrainReasons = append([]string{minutesReasonCompany, minutesReasonMeeting, minutesReasonTooLong, minutesReasonMoved}, captionDrainReasons...)

// captionDrains: the session ended for an ordinary reason.
func captionDrains(session ConnectCaptionSession) bool {
	reasons := captionDrainReasons
	if session.Purpose == captionPurposeMinutes {
		reasons = minutesDrainReasons
	}
	return session.State == captionEnded && in(session.Reason, reasons...)
}

// Who counts as connected to media is T044's answer. The text is kept 90 days,
// or as long as the deployment names in RECORDING_RETENTION_DAYS; the access rules are in call_captions_access.go.
func captionConnected(state string) bool { return in(state, recordingSubjectStates...) }
func (s *Server) captionRetentionDays() int {
	if days := s.opts.RecordingRetentionDays; days >= 1 && days <= maxRecordingRetentionDays {
		return days
	}
	return maxRecordingRetentionDays
}

func captionsUnavailable() error {
	return &apiError{503, "captions_unavailable", "Live captions are not available.", nil}
}
func captionsActiveError() error {
	return &apiError{409, "captions_active", "Live captions are already on in this call.", nil}
}
func captionsForEveryone() error {
	return &apiError{409, "captions_for_everyone", "Captions are for everyone in the call. Only the host can turn them off.", nil}
}
func captionsNotActive() error {
	return &apiError{409, "captions_not_active", "Live captions are no longer on in this call.", nil}
}
func captionGuestPresentError() error {
	return &apiError{409, "captions_guest_present", "Live captions cannot run while a guest is in the call or has just left it.", nil}
}
func captionHostAbsent() error {
	return &apiError{409, "captions_host_absent", "Join the call before you turn on captions.", nil}
}

// captionsConfigured: this deployment can caption calls of the company.
func (s *Server) captionsConfigured(companyID string) bool {
	return s.callsConfigured() && s.opts.CaptionEngine != nil && s.opts.CaptionAudio != nil &&
		(in("*", s.opts.CaptionCompanies...) || in(companyID, s.opts.CaptionCompanies...))
}

// captionsEnabled is the company administrator's switch (no row: on).
func captionsEnabled(tx *gorm.DB, companyID string) (bool, error) {
	var row ConnectCaptionSettings
	e := tx.Limit(1).Find(&row, "company_id=?", companyID).Error
	return e == nil && (row.CompanyID == "" || row.Enabled), e
}

// captionEngineReady: the engine can hear right now. Only an engine that
// reaches its speech service over the network can be away for a while; then
// captions read as not available, and a start is refused, until it is back.
func (s *Server) captionEngineReady() bool {
	state, network := s.opts.CaptionEngine.(interface{ Ready() bool })
	return !network || state.Ready()
}

// minutesAllowed: this deployment may write minutes for the company's
// meetings. It does not ask whether the speech service answers right now:
// sentences can wait for it.
func (s *Server) minutesAllowed(companyID string) bool {
	return s.opts.MinutesEnabled && s.captionsConfigured(companyID) &&
		(len(s.opts.MinutesCompanies) == 0 || in("*", s.opts.MinutesCompanies...) || in(companyID, s.opts.MinutesCompanies...))
}

func (s *Server) captionsAvailable(tx *gorm.DB, companyID string) (bool, error) {
	if !s.captionsConfigured(companyID) || !s.captionEngineReady() {
		return false, nil
	}
	return captionsEnabled(tx, companyID)
}

func (s *Server) captionLanguages() []string {
	if s.opts.CaptionEngine == nil {
		return []string{}
	}
	return s.opts.CaptionEngine.Languages()
}

// activeCaptions is the call's running live captions. A minutes session of
// the same call (purpose minutes) is not captions and is never returned.
func activeCaptions(tx *gorm.DB, companyID, callID string, lock bool) (*ConnectCaptionSession, error) {
	var session ConnectCaptionSession
	q := tx
	if lock {
		q = lockCommunicationRow(tx, "UPDATE")
	}
	e := q.Where("company_id=? AND call_id=? AND state=? AND purpose=?", companyID, callID, captionActive, captionPurposeCaptions).Limit(1).Find(&session).Error
	if e != nil || session.ID == "" {
		return nil, e
	}
	return &session, nil
}

// captionOccurrence is the meeting occurrence a call belongs to, or "".
func captionOccurrence(tx *gorm.DB, companyID, callID string) (string, error) {
	var occurrence ConnectMeetingOccurrence
	e := tx.Where("company_id=? AND call_id=?", companyID, callID).Order("start_at DESC, id").Limit(1).Find(&occurrence).Error
	return occurrence.ID, e
}

func captionAudit(tx *gorm.DB, session ConnectCaptionSession, actor, action string, before, after map[string]any) error {
	if actor == "" {
		actor = "system"
	}
	after["sessionId"] = session.ID
	return connectAudit(tx, session.CompanyID, actor, "call:"+session.CallID, action, before, after)
}

// endCaptionSession ends an active session (its row is locked). The
// transcript's retention starts now.
func endCaptionSession(tx *gorm.DB, session *ConnectCaptionSession, reason, actor string, now time.Time) (bool, error) {
	if session.State != captionActive {
		return false, nil
	}
	if session.OccurrenceID == "" {
		// A call may be linked to its meeting after captions started.
		id, e := captionOccurrence(tx, session.CompanyID, session.CallID)
		if e != nil {
			return false, e
		}
		session.OccurrenceID = id
	}
	var expires *time.Time // minutes of a meeting: kept until somebody deletes them
	if session.Purpose != captionPurposeMinutes {
		at := now.Add(time.Duration(session.RetentionDays) * 24 * time.Hour)
		expires = &at
	}
	session.State, session.Reason, session.EndedAt, session.ExpiresAt, session.UpdatedAt = captionEnded, reason, &now, expires, now
	session.Version++
	if e := tx.Model(&ConnectCaptionSession{}).Where("id=?", session.ID).Updates(map[string]any{"state": session.State, "reason": reason, "version": session.Version,
		"occurrence_id": session.OccurrenceID, "ended_at": now, "expires_at": expires, "updated_at": now}).Error; e != nil {
		return false, e
	}
	action := "connect_call_captions_ended"
	if session.Purpose == captionPurposeMinutes {
		action = minutesAuditEnded
	}
	return true, captionAudit(tx, *session, actor, action, map[string]any{"state": captionActive}, map[string]any{"state": captionEnded, "reason": reason})
}

// endCallCaptionsLocked ends the call's captions and minutes when the call
// ends (finishCall, in the terminal commit). Sentences of the minutes that
// still wait are written down afterwards.
func endCallCaptionsLocked(tx *gorm.DB, scope *conversationScope, call CommunicationCall, actor string, now time.Time) error {
	var sessions []ConnectCaptionSession
	if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND call_id=? AND state=?", call.CompanyID, call.ID, captionActive).Order("id").Find(&sessions).Error; e != nil || len(sessions) == 0 {
		return e
	}
	for i := range sessions {
		if _, e := endCaptionSession(tx, &sessions[i], "call_ended", actor, now.UTC()); e != nil {
			return e
		}
	}
	return appendCommunicationEventWithCall(tx, scope, eventCallCaptionsChanged, "", 0, call.ID)
}

// withCaptionsLocked runs fn under the company reference and the room, call and
// session row locks (the lock order of every room writer).
func (s *Server) withCaptionsLocked(ctx context.Context, id string, fn func(tx *gorm.DB, scope *conversationScope, call CommunicationCall, session *ConnectCaptionSession) error) error {
	var row ConnectCaptionSession
	if e := s.db.WithContext(ctx).First(&row, "id=?", id).Error; e != nil {
		return e
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if e := lockCompanyReference(tx, row.CompanyID); e != nil {
			return e
		}
		var conv Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&conv, "company_id=? AND id=?", row.CompanyID, row.ConversationID).Error; e != nil {
			return e
		}
		var call CommunicationCall
		if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=?", row.CompanyID, row.CallID).Error; e != nil {
			return e
		}
		var session ConnectCaptionSession
		if e := lockCommunicationRow(tx, "UPDATE").First(&session, "id=?", id).Error; e != nil {
			return e
		}
		return fn(tx, &conversationScope{CompanyID: row.CompanyID, Conversation: conv}, call, &session)
	})
}

// endCaptions ends a session for a system reason.
func (s *Server) endCaptions(ctx context.Context, id, reason string) error {
	return s.withCaptionsLocked(ctx, id, func(tx *gorm.DB, scope *conversationScope, _ CommunicationCall, session *ConnectCaptionSession) error {
		changed, e := endCaptionSession(tx, session, reason, "", time.Now().UTC())
		if e != nil || !changed {
			return e
		}
		return appendCommunicationEventWithCall(tx, scope, eventCallCaptionsChanged, "", 0, session.CallID)
	})
}

// callCaptionView is a session as one person in the room sees it.
type callCaptionView struct {
	ID             string     `json:"id"`
	CallID         string     `json:"callId"`
	ConversationID string     `json:"conversationId"`
	OccurrenceID   string     `json:"occurrenceId"`
	State          string     `json:"state"`
	Reason         string     `json:"reason"`
	RequestedBy    string     `json:"requestedBy"`
	Language       string     `json:"language"`
	StartedAt      time.Time  `json:"startedAt"`
	EndedAt        *time.Time `json:"endedAt"`
	ExpiresAt      *time.Time `json:"expiresAt"`
	Version        int64      `json:"version"`
	MyConsent      string     `json:"myConsent"`
	ConsentGranted int        `json:"consentGranted"`
	Gaps           int64      `json:"gaps"`
	RetentionDays  int        `json:"retentionDays"`
	CanStop        bool       `json:"canStop"`
}

func (s *Server) captionView(tx *gorm.DB, session ConnectCaptionSession, viewer string, host bool) (*callCaptionView, error) {
	session, e := withTranscriptExpiry(tx, session)
	if e != nil {
		return nil, e
	}
	view := &callCaptionView{ID: session.ID, CallID: session.CallID, ConversationID: session.ConversationID, OccurrenceID: session.OccurrenceID, State: session.State, Reason: session.Reason,
		RequestedBy: session.RequestedBy, Language: session.Language, StartedAt: session.StartedAt, EndedAt: session.EndedAt, ExpiresAt: session.ExpiresAt, Version: session.Version, Gaps: session.Gaps,
		RetentionDays: session.RetentionDays, CanStop: host && session.State == captionActive, MyConsent: "not_required"}
	if session.State == captionActive {
		view.MyConsent = "pending"
		if !s.opts.CaptionAsk { // nobody is asked: everybody in the call is written down
			view.MyConsent = transcriptConsentGranted
		}
	}
	var consents []ConnectCaptionConsent
	if e := tx.Where("session_id=?", session.ID).Find(&consents).Error; e != nil {
		return nil, e
	}
	for _, c := range consents {
		if c.Decision == transcriptConsentGranted {
			view.ConsentGranted++
		}
		if c.UserID == viewer {
			view.MyConsent = c.Decision
		}
	}
	return view, nil
}

// captionNoticeEveryone is the plain notice in the room (%d: the retention in
// days). captionNoticeBody is the one where each person is asked.
const captionNoticeEveryone = "Live captions are on for this call. What everyone says is written down. Speech is recognised on the company's own servers. The transcript can be read by the host, the people who were captioned, and company admins. It is deleted after %d days."

const captionNoticeBody = "Live captions are on for this call. Only people who agree in the app are captioned; everyone else is not transcribed. Speech is recognised on the company's own servers. The transcript can be read by the host, the people who agreed, and company admins. It is deleted after %d days."

func (s *Server) startCaptions(w http.ResponseWriter, r *http.Request) error {
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var input struct {
		RetryKey string `json:"retryKey"`
		Language string `json:"language"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !clean(input.RetryKey, 100) {
		return invalid("Send a retry key.")
	}
	var view *callCaptionView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
			return missing()
		}
		var existing ConnectCaptionSession
		if e := tx.Limit(1).Find(&existing, "company_id=? AND requested_by=? AND retry_key=?", a.CompanyID, a.UserID, input.RetryKey).Error; e != nil {
			return e
		}
		if existing.ID != "" {
			if existing.CallID != call.ID {
				return conflict()
			}
			var e error
			view, e = s.captionView(tx, existing, a.UserID, true)
			return e
		}
		host, e := captionMayControl(tx, a, call)
		if e != nil {
			return e
		}
		if !host {
			return denied()
		}
		// Outsiders get the room's 404 first; only the host learns this.
		if available, e := s.captionsAvailable(tx, a.CompanyID); e != nil {
			return e
		} else if !available {
			return captionsUnavailable()
		}
		if input.Language != "" && !in(input.Language, s.captionLanguages()...) {
			return invalid("Choose a language the speech engine supports.")
		}
		if !meetingCallLive(call) {
			return callEnded()
		}
		var me CommunicationCallParticipant
		if e := tx.Limit(1).Find(&me, "call_id=? AND user_id=?", call.ID, a.UserID).Error; e != nil {
			return e
		}
		if !in(me.State, liveParticipantStates...) {
			return captionHostAbsent()
		}
		if current, e := activeCaptions(tx, a.CompanyID, call.ID, true); e != nil {
			return e
		} else if current != nil {
			return captionsActiveError()
		}
		if guest, e := captionGuestInCall(tx, a.CompanyID, call.ID); e != nil {
			return e
		} else if guest {
			return captionGuestPresentError()
		}
		occurrence, e := captionOccurrence(tx, a.CompanyID, call.ID)
		if e != nil {
			return e
		}
		now := time.Now().UTC()
		session := ConnectCaptionSession{ID: newID("cap"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, CallID: call.ID, OccurrenceID: occurrence, RequestedBy: a.UserID, RetryKey: input.RetryKey,
			State: captionActive, Reason: "requested", Version: 1, Language: input.Language, Engine: s.opts.CaptionEngine.Identity(), RetentionDays: s.captionRetentionDays(), StartedAt: now, UpdatedAt: now}
		// The room notice anchors the transcript in the room history and
		// tells clients that predate T045 (they see an ordinary message).
		body := captionNoticeEveryone
		if s.opts.CaptionAsk {
			body = captionNoticeBody
		}
		notice := SendMessageInput{ClientMessageID: "captions:" + session.ID, Body: strings.Replace(body, "%d", strconv.Itoa(session.RetentionDays), 1)}
		message, _, e := s.postMessage(tx, a, outgoingMessage{Input: notice, Hash: payloadHash(notice)})
		if e != nil {
			return e
		}
		session.HistorySequence, session.NoticeMessageID = message.Sequence, message.ID
		if e := markNotice(tx, a.CompanyID, message.ID, noticeCaptions); e != nil {
			return e
		}
		if e := tx.Create(&session).Error; e != nil {
			return e
		}
		if e := captionAudit(tx, session, a.UserID, "connect_call_captions_started", nil, map[string]any{"state": captionActive, "language": session.Language, "engine": session.Engine, "occurrenceId": occurrence}); e != nil {
			return e
		}
		// Starting is the host's own consent (the client says so first).
		if e := tx.Create(&ConnectCaptionConsent{SessionID: session.ID, UserID: a.UserID, CompanyID: a.CompanyID, Decision: transcriptConsentGranted, Source: "requester", Version: 1, DecidedAt: now}).Error; e != nil {
			return e
		}
		if e := captionAudit(tx, session, a.UserID, "connect_call_captions_consent", map[string]any{"decision": ""}, map[string]any{"decision": transcriptConsentGranted, "source": "requester"}); e != nil {
			return e
		}
		if e := appendCommunicationEventWithCall(tx, a, eventCallCaptionsChanged, "", 0, call.ID); e != nil {
			return e
		}
		view, e = s.captionView(tx, session, a.UserID, true)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"session": view})
}

// captionSessionInCall locks the session of a call route; anything else,
// also the minutes session of the call, is the uniform not found. A running session is the call's current state, so a
// person who (re)joined the room after it started can still decide on it; an
// ended one is room history.
func captionSessionInCall(tx *gorm.DB, a *conversationScope, call *CommunicationCall, id string) (*ConnectCaptionSession, error) {
	if e := lockCommunicationRow(tx, "UPDATE").First(call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
		return nil, missing()
	}
	var session ConnectCaptionSession
	if !clean(id, 80) {
		return nil, missing()
	}
	if e := lockCommunicationRow(tx, "UPDATE").Limit(1).Find(&session, "company_id=? AND call_id=? AND id=? AND purpose=?", a.CompanyID, call.ID, id, captionPurposeCaptions).Error; e != nil {
		return nil, e
	}
	if session.ID == "" || session.State == captionDeleted || session.State != captionActive && session.HistorySequence < a.HistoryFromSequence {
		return nil, missing()
	}
	return &session, nil
}

// consentCaptions records one person's decision on a running session. A
// withdrawal counts from the moment its request arrived, not from when the
// database locks were free.
func (s *Server) consentCaptions(w http.ResponseWriter, r *http.Request) error {
	now := time.Now().UTC()
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var input struct {
		SessionID string `json:"sessionId"`
		Decision  string `json:"decision"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.Decision, "granted", "declined") {
		return invalid("Decide granted or declined.")
	}
	var view *callCaptionView
	user := ""
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		user = a.UserID
		// Withdrawing is never blocked by a lost right to call.
		if input.Decision == "granted" && !a.can(roomCall) {
			return denied()
		}
		session, e := captionSessionInCall(tx, a, &call, input.SessionID)
		if e != nil {
			return e
		}
		var consent ConnectCaptionConsent
		if e := lockCommunicationRow(tx, "UPDATE").Limit(1).Find(&consent, "session_id=? AND user_id=?", session.ID, a.UserID).Error; e != nil {
			return e
		}
		if session.State != captionActive {
			return captionsNotActive()
		}
		// The owner's decision of 2027-01-02: captions are for everybody in
		// the call, and only the host turns them off.
		if input.Decision == "declined" && !s.opts.CaptionAsk {
			return captionsForEveryone()
		}
		if consent.Decision != input.Decision {
			if e := decideCaptions(tx, session, &consent, a.UserID, input.Decision, now); e != nil {
				return e
			}
			if e := appendCommunicationEventWithCall(tx, a, eventCallCaptionsChanged, "", 0, call.ID); e != nil {
				return e
			}
		}
		host, e := captionMayControl(tx, a, call)
		if e != nil {
			return e
		}
		view, e = s.captionView(tx, *session, a.UserID, host)
		return e
	})
	if e != nil {
		return e
	}
	if input.Decision == "declined" {
		// Capture stops now in this process; another process stops at its
		// next tick, and nothing it captured after this moment can be stored
		// (the storing transaction compares capture times).
		s.captions.revoke(view.ID, user)
	}
	return respond(w, 200, map[string]any{"session": view})
}

// decideCaptions stores a changed decision with its audit row. consent is
// the person's locked row (zero when they never decided).
func decideCaptions(tx *gorm.DB, session *ConnectCaptionSession, consent *ConnectCaptionConsent, user, decision string, now time.Time) error {
	before := consent.Decision
	found := consent.UserID != ""
	consent.SessionID, consent.UserID, consent.CompanyID = session.ID, user, session.CompanyID
	consent.Decision, consent.Source, consent.DecidedAt = decision, "participant", now
	consent.Version++
	if decision == "declined" {
		consent.WithdrawnAt = &now
	}
	write := tx.Create
	if found {
		write = tx.Save
	}
	if e := write(consent).Error; e != nil {
		return e
	}
	after := map[string]any{"decision": decision, "source": "participant"}
	if before == transcriptConsentGranted && decision == "declined" {
		dropped, e := cutCaptions(tx, session, user, now)
		if e != nil {
			return e
		}
		after["droppedSegments"] = dropped
	}
	return captionAudit(tx, *session, user, "connect_call_captions_consent", map[string]any{"decision": before}, after)
}

// cutCaptions applies a withdrawal to what is stored already. Text from
// before it stays as it is. A segment that reached past it (stored while the
// request waited, or by a process with another clock) loses its text: the
// row stays as an empty, withdrawn line, and anything made from it is told.
func cutCaptions(tx *gorm.DB, session *ConnectCaptionSession, user string, now time.Time) (int, error) {
	late := []string{}
	if e := tx.Model(&ConnectCaptionSegment{}).Where("company_id=? AND session_id=? AND speaker_id=? AND consent_state=? AND end_ms>?", session.CompanyID, session.ID, user, transcriptConsentGranted, now.Sub(session.StartedAt).Milliseconds()).
		Order("sequence").Pluck("id", &late).Error; e != nil || len(late) == 0 {
		return 0, e
	}
	if e := tx.Where("company_id=? AND segment_id IN ?", session.CompanyID, late).Delete(&ConnectCaptionRevision{}).Error; e != nil {
		return 0, e
	}
	if e := tx.Model(&ConnectCaptionSegment{}).Where("company_id=? AND id IN ?", session.CompanyID, late).
		Updates(map[string]any{"text": "", "text_hash": "", "consent_state": transcriptConsentWithdrawn, "updated_at": now}).Error; e != nil {
		return 0, e
	}
	if e := bumpTranscript(tx, session, now); e != nil {
		return 0, e
	}
	return len(late), transcriptSourceChanged(tx, session.CompanyID, session.ID, late, transcriptWithdrawn)
}

func bumpTranscript(tx *gorm.DB, session *ConnectCaptionSession, now time.Time) error {
	session.Revision++
	session.UpdatedAt = now
	return tx.Model(&ConnectCaptionSession{}).Where("id=?", session.ID).Updates(map[string]any{"revision": session.Revision, "updated_at": now}).Error
}

func (s *Server) stopCaptions(w http.ResponseWriter, r *http.Request) error {
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var input struct {
		SessionID string `json:"sessionId"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var view *callCaptionView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		session, e := captionSessionInCall(tx, a, &call, input.SessionID)
		if e != nil {
			return e
		}
		host, e := captionMayControl(tx, a, call)
		if e != nil {
			return e
		}
		if !host {
			return denied()
		}
		changed, e := endCaptionSession(tx, session, "host_stopped", a.UserID, time.Now().UTC())
		if e != nil {
			return e
		}
		if !changed {
			return captionsNotActive()
		}
		if e := appendCommunicationEventWithCall(tx, a, eventCallCaptionsChanged, "", 0, call.ID); e != nil {
			return e
		}
		view, e = s.captionView(tx, *session, a.UserID, host)
		return e
	})
	if e != nil {
		return e
	}
	s.captions.finish(view.ID, true)
	return respond(w, 200, map[string]any{"session": view})
}

// captionLine is one live caption. The speaker is the server's user id.
type captionLine struct {
	ID       string `json:"id"`
	Sequence int64  `json:"sequence"`
	Revision int64  `json:"revision"`
	Speaker  string `json:"speakerId"`
	Name     string `json:"speakerName"`
	Language string `json:"language"`
	StartMS  int64  `json:"startMs"`
	EndMS    int64  `json:"endMs"`
	Text     string `json:"text"`
}

func sequenceParameter(r *http.Request) (int64, error) {
	raw := r.URL.Query().Get("after")
	if raw == "" {
		return 0, nil
	}
	after, e := strconv.ParseInt(raw, 10, 64)
	if e != nil || after < 0 {
		return 0, invalid("after must be a sequence number.")
	}
	return after, nil
}

// captionStatus is GET /calls/{id}/captions: the captions state of a call for
// anyone who may take part in it and, only for a person connected to the
// call right now, the live captions after the given sequence.
func (s *Server) captionStatus(w http.ResponseWriter, r *http.Request) error {
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	after, e := sequenceParameter(r)
	if e != nil {
		return e
	}
	var view *callCaptionView
	canStart, available, live := false, false, false
	lines := []captionLine{}
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		if e := tx.First(&call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
			return missing()
		}
		host, e := captionMayControl(tx, a, call)
		if e != nil {
			return e
		}
		if available, e = s.captionsAvailable(tx, a.CompanyID); e != nil {
			return e
		}
		session, e := activeCaptions(tx, a.CompanyID, call.ID, false)
		if e != nil {
			return e
		}
		canStart = host && session == nil && available && meetingCallLive(call)
		if session == nil {
			return nil
		}
		if view, e = s.captionView(tx, *session, a.UserID, host); e != nil {
			return e
		}
		live, lines, e = liveCaptions(tx, a, *session, after, time.Now().UTC())
		return e
	})
	if e != nil {
		return e
	}
	w.Header().Set("Cache-Control", "private, no-store")
	return respond(w, 200, map[string]any{"session": view, "available": available, "canStart": canStart, "live": live, "everyone": !s.opts.CaptionAsk, "languages": s.captionLanguages(), "captions": lines})
}

// liveCaptions are the recent captions for a person who is connected to the
// call now: never older than the live window, nor from before they joined.
func liveCaptions(tx *gorm.DB, a *conversationScope, session ConnectCaptionSession, after int64, now time.Time) (bool, []captionLine, error) {
	lines := []captionLine{}
	var me CommunicationCallParticipant
	if e := tx.Limit(1).Find(&me, "call_id=? AND user_id=?", session.CallID, a.UserID).Error; e != nil {
		return false, lines, e
	}
	if !captionConnected(me.State) {
		return false, lines, nil
	}
	// The same rule as the live hint (realtime_captions.go): only a person
	// who still holds a live join grant of their current room membership.
	// A grant revoked by an archive, an announcement-only switch, a DM block
	// or a removal no longer reads live captions.
	var granted int64
	if e := tx.Model(&CommunicationCallGrant{}).Where("company_id=? AND call_id=? AND user_id=? AND member_epoch=? AND active=?", a.CompanyID, session.CallID, a.UserID, a.Epoch, true).Count(&granted).Error; e != nil {
		return false, lines, e
	}
	if granted == 0 {
		return false, lines, nil
	}
	since := now.Add(-captionLiveWindow)
	if me.ReservedAt != nil && me.ReservedAt.After(since) {
		since = *me.ReservedAt
	}
	var rows []ConnectCaptionSegment
	if e := tx.Where("company_id=? AND session_id=? AND sequence>? AND created_at>=? AND consent_state=?", a.CompanyID, session.ID, after, since, transcriptConsentGranted).
		Order("sequence DESC").Limit(captionLiveLimit).Find(&rows).Error; e != nil || len(rows) == 0 {
		return true, lines, e
	}
	if e := a.loadCompanyDirectory(tx); e != nil {
		return true, lines, e
	}
	for i := len(rows) - 1; i >= 0; i-- {
		row := rows[i]
		lines = append(lines, captionLine{ID: row.ID, Sequence: row.Sequence, Revision: row.Revision, Speaker: row.SpeakerID, Name: a.companyUsers[row.SpeakerID].Name, Language: row.Language, StartMS: row.StartMS, EndMS: row.EndMS, Text: row.Text})
	}
	return true, lines, nil
}

// captionText normalizes engine or corrected text: valid UTF-8 without
// control characters, single spaces.
func captionText(text string) string {
	text = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.IsSpace(r) {
			return ' '
		}
		return r
	}, strings.ToValidUTF8(text, ""))
	return strings.Join(strings.Fields(text), " ")
}

// captionSettingsOf reads the company's switches from its row (no row:
// captions on, minutes off).
func captionSettingsOf(row ConnectCaptionSettings) ConnectCaptionSettings {
	if row.CompanyID == "" {
		row.Enabled, row.MinutesEnabled = true, false
	}
	if row.MinutesMode == "" {
		row.MinutesMode = minutesModePolicy
	}
	return row
}

// captionSettings is the company administrator's switch (QA-045-02), and the
// company's switch for meeting minutes.
func (s *Server) captionSettings(w http.ResponseWriter, r *http.Request) error {
	var row ConnectCaptionSettings
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !leadership(a.CompanyRole) {
			return denied()
		}
		return tx.Limit(1).Find(&row, "company_id=?", a.CompanyID).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, s.captionSettingsView(r, captionSettingsOf(row)))
}

// captionSettingsView names the switch of minutes only where this server
// offers them to the company, so the clients show no switch without effect.
func (s *Server) captionSettingsView(r *http.Request, settings ConnectCaptionSettings) map[string]any {
	view := map[string]any{"enabled": settings.Enabled, "configured": s.captionsConfigured(r.PathValue("cid")) && s.captionEngineReady(), "languages": s.captionLanguages()}
	if s.minutesAllowed(r.PathValue("cid")) {
		view["minutesEnabled"], view["minutesMode"] = settings.MinutesEnabled, settings.MinutesMode
	}
	return view
}

// updateCaptionSettings changes the switches that the body names; a switch
// that is absent keeps its value.
func (s *Server) updateCaptionSettings(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Enabled        *bool `json:"enabled"`
		MinutesEnabled *bool `json:"minutesEnabled"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.Enabled == nil && input.MinutesEnabled == nil {
		return invalid("Send enabled or minutesEnabled.")
	}
	active, minutes := []string{}, []string{}
	var next ConnectCaptionSettings
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !leadership(a.CompanyRole) {
			return denied()
		}
		// The row is locked before it is read, so two administrators who
		// change different switches at the same time both keep their change.
		var row ConnectCaptionSettings
		if e := lockCommunicationRow(tx, "UPDATE").Limit(1).Find(&row, "company_id=?", a.CompanyID).Error; e != nil {
			return e
		}
		before := captionSettingsOf(row)
		next = before
		if input.Enabled != nil {
			next.Enabled = *input.Enabled
		}
		if input.MinutesEnabled != nil {
			next.MinutesEnabled = *input.MinutesEnabled
		}
		if next.Enabled != before.Enabled || next.MinutesEnabled != before.MinutesEnabled {
			row = ConnectCaptionSettings{CompanyID: a.CompanyID, Enabled: next.Enabled, MinutesEnabled: next.MinutesEnabled, MinutesMode: next.MinutesMode, Version: row.Version + 1, UpdatedBy: a.UserID, UpdatedAt: time.Now().UTC()}
			if e := tx.Save(&row).Error; e != nil {
				return constraintConflict(e)
			}
			if next.Enabled != before.Enabled {
				if e := connectAudit(tx, a.CompanyID, a.UserID, "captions", "connect_captions_setting", map[string]any{"enabled": before.Enabled}, map[string]any{"enabled": row.Enabled}); e != nil {
					return e
				}
			}
			if next.MinutesEnabled != before.MinutesEnabled {
				if e := connectAudit(tx, a.CompanyID, a.UserID, "minutes", "connect_minutes_setting", map[string]any{"minutesEnabled": before.MinutesEnabled}, map[string]any{"minutesEnabled": row.MinutesEnabled}); e != nil {
					return e
				}
			}
		}
		if input.MinutesEnabled != nil && !*input.MinutesEnabled {
			if e := tx.Model(&ConnectCaptionSession{}).Where("company_id=? AND state=? AND purpose=?", a.CompanyID, captionActive, captionPurposeMinutes).Pluck("id", &minutes).Error; e != nil {
				return e
			}
		}
		if input.Enabled == nil || *input.Enabled {
			return nil
		}
		return tx.Model(&ConnectCaptionSession{}).Where("company_id=? AND state=? AND purpose=?", a.CompanyID, captionActive, captionPurposeCaptions).Pluck("id", &active).Error
	})
	if e != nil {
		return e
	}
	// Running captions end now. The storing transaction refuses text of a
	// company that is switched off, so nothing slips in between; a session
	// that cannot be ended here is ended by the next capture tick.
	failures := []error{s.stopMinutesSessions(r.Context(), minutes)}
	for _, id := range active {
		s.captions.finish(id, false)
		failures = append(failures, s.endCaptions(r.Context(), id, "company_disabled"))
	}
	if e := errors.Join(failures...); e != nil {
		return e
	}
	return respond(w, 200, s.captionSettingsView(r, next))
}

func (s *Server) callCaptionRoutes() {
	s.route("GET /api/companies/{cid}/calls/{call}/captions", s.captionStatus)
	s.route("POST /api/companies/{cid}/calls/{call}/captions", s.startCaptions)
	s.route("POST /api/companies/{cid}/calls/{call}/captions/consent", s.consentCaptions)
	s.route("POST /api/companies/{cid}/calls/{call}/captions/stop", s.stopCaptions)
	s.route("GET /api/companies/{cid}/conversations/{id}/transcripts", s.listTranscripts)
	s.route("GET /api/companies/{cid}/transcripts", s.listCompanyTranscripts)
	s.route("GET /api/companies/{cid}/transcripts/{tid}", s.getTranscript)
	s.route("DELETE /api/companies/{cid}/transcripts/{tid}", s.deleteTranscript)
	s.route("POST /api/companies/{cid}/transcripts/{tid}/segments/{seg}/corrections", s.correctTranscript)
	s.route("GET /api/companies/{cid}/caption-settings", s.captionSettings)
	s.route("PUT /api/companies/{cid}/caption-settings", s.updateCaptionSettings)
	s.route("GET "+captionAudioPath+"{stream}", s.captionAudioStream)
}
