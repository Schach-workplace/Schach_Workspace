package platform

import (
	"errors"
	"net/http"
	"time"

	"gorm.io/gorm"
)

// The routes of the meeting minutes (M2-T05): what a person of the meeting
// sees of them, and the host's stop and start.

// meetingMinutesView is the answer of all three routes, without a wrapper.
// shared/communication/meetingMinutes.ts reads it.
type meetingMinutesView struct {
	State  string `json:"state"`
	Reason string `json:"reason"`
	// The ids are empty until the meeting is over, and for a person who may
	// not read the text.
	TranscriptID  string `json:"transcriptId"`
	RecapID       string `json:"recapId"`
	Summary       bool   `json:"summary"`
	Checked       bool   `json:"checked"`
	Pending       int64  `json:"pending"`
	Gaps          int64  `json:"gaps"`
	StartedAt     string `json:"startedAt"`
	EndedAt       string `json:"endedAt"`
	RetentionDays int    `json:"retentionDays"`
	CanControl    bool   `json:"canControl"`
}

const (
	minutesOff         = "off"
	minutesUnavailable = "unavailable"
	minutesListening   = "listening"
	minutesWriting     = "writing"
	minutesDone        = "ready"
	minutesFailed      = "failed"
	minutesNone        = "none"

	minutesWhyMeeting = "meeting_switch"
	minutesWhyCompany = "company_switch"
	minutesWhySilence = "nobody_spoke"
	minutesWhySpeech  = "speech"
	minutesWhySummary = "summary"
)

func minutesRefused(code, text string) error { return &apiError{409, code, text, nil} }

func minutesUnavailableError() error {
	return minutesRefused("minutes_unavailable", "Minutes are not available for this meeting.")
}

// minutesSubject is one meeting in a call with what decides about its minutes.
type minutesSubject struct {
	call    CommunicationCall
	session ConnectCaptionSession // no ID: none was made
	meeting ConnectMeeting
	occ     ConnectMeetingOccurrence
	bound   bool   // the call belongs to a meeting
	running bool   // the meeting still runs in the call
	host    string // of the meeting, now
	enabled bool   // the company's switch
}

// readMinutesSubject reads the meeting that was asked about (occurrenceID), or
// without one the meeting that the call runs for now, or ran for last.
func readMinutesSubject(tx *gorm.DB, call CommunicationCall, occurrenceID string, lock bool) (minutesSubject, error) {
	x := minutesSubject{}
	q := tx
	if lock {
		q = lockCommunicationRow(tx, "UPDATE")
	}
	if e := q.First(&x.call, "company_id=? AND id=?", call.CompanyID, call.ID).Error; e != nil {
		return x, missing()
	}
	var e error
	if occurrenceID == "" {
		x.meeting, x.occ, x.bound, e = minutesMeeting(tx, x.call)
	} else {
		x.meeting, x.occ, x.bound, e = askedOccurrence(tx, x.call, occurrenceID)
	}
	if e != nil {
		return x, e
	}
	x.running = meetingCallLive(x.call)
	if x.bound {
		if x.session, e = minutesSession(tx, call.CompanyID, call.ID, x.occ.ID, lock); e != nil {
			return x, e
		}
		moved, e := minutesMoved(tx, call.CompanyID, call.ID, x.occ.ID)
		if e != nil {
			return x, e
		}
		x.running = x.running && !moved
		if x.host, e = minutesHost(tx, x.meeting, x.occ); e != nil {
			return x, e
		}
	}
	x.enabled, e = minutesEnabled(tx, call.CompanyID)
	return x, e
}

// askedOccurrence is an occurrence that used the call, now or before. Any other
// one is not found.
func askedOccurrence(tx *gorm.DB, call CommunicationCall, occurrenceID string) (ConnectMeeting, ConnectMeetingOccurrence, bool, error) {
	m, o, ok, e := minutesOccurrence(tx, call.CompanyID, occurrenceID)
	if e != nil {
		return m, o, false, e
	}
	if ok && o.CallID != call.ID {
		var used int64
		if e := tx.Model(&ConnectMeetingOccurrenceCall{}).Where("company_id=? AND call_id=? AND occurrence_id=?", call.CompanyID, call.ID, o.ID).Count(&used).Error; e != nil {
			return m, o, false, e
		}
		ok = used > 0
	}
	if !ok {
		return m, o, false, missing()
	}
	return m, o, true, nil
}

// askedMinutes is the optional ?occurrence= of every route of the minutes. A
// call that moved from one meeting to the next has minutes for each of them.
func askedMinutes(r *http.Request) string { return r.URL.Query().Get("occurrence") }

// deleted: the text is gone, by the host or because its time was over.
func (x minutesSubject) deleted() bool {
	return x.session.ID != "" && !in(x.session.State, captionActive, captionEnded)
}

// minutesState is the state of the read model and its reason.
func (s *Server) minutesState(x minutesSubject) (state, reason string) {
	if x.session.ID != "" && (!x.running || x.session.MinutesState != "") {
		return minutesStateAfter(x)
	}
	switch {
	case !x.bound || !s.minutesReady(x.call.CompanyID):
		return minutesUnavailable, ""
	case x.deleted():
		return minutesOff, ""
	case !x.enabled:
		return minutesOff, minutesWhyCompany
	case x.session.State == captionActive && x.session.Unheard:
		return minutesUnavailable, ""
	case x.session.State == captionActive:
		return minutesListening, ""
	case x.session.Reason == minutesReasonTooLong:
		return minutesListening, minutesReasonTooLong
	case x.session.Reason == minutesReasonStopped:
		return minutesOff, ""
	case !x.meeting.TakeMinutes:
		return minutesOff, minutesWhyMeeting
	case !x.running:
		return minutesOff, "" // The meeting is over and was never written down.
	}
	return minutesListening, "" // It starts, or goes on, in a moment.
}

// minutesStateAfter is the state when the meeting is over.
func minutesStateAfter(x minutesSubject) (state, reason string) {
	if x.deleted() {
		return minutesUnavailable, ""
	}
	if x.session.Reason == minutesReasonTooLong {
		reason = minutesReasonTooLong
	}
	switch {
	case x.session.State == captionActive || x.session.LeaseToken != "" || x.session.Pending > 0:
		return minutesWriting, reason
	case x.session.LastSequence == 0 && (x.session.Gaps > 0 || x.session.Unheard):
		return minutesFailed, minutesWhySpeech
	case x.session.LastSequence == 0:
		return minutesNone, minutesWhySilence
	case x.session.MinutesState == summaryFailed && x.session.MinutesError == minutesWhySpeech:
		return minutesFailed, minutesWhySpeech
	case x.session.MinutesState == summaryFailed:
		return minutesFailed, minutesWhySummary
	case x.session.MinutesState == summaryDone:
		return minutesDone, reason
	}
	return minutesWriting, reason
}

func minutesStamp(at *time.Time) string {
	if at == nil || at.IsZero() {
		return ""
	}
	return at.UTC().Format(time.RFC3339)
}

// viewMinutes is the read model for the scope's person.
func (s *Server) viewMinutes(tx *gorm.DB, a *conversationScope, x minutesSubject, now time.Time) (meetingMinutesView, error) {
	session, e := withTranscriptExpiry(tx, x.session)
	if e != nil {
		return meetingMinutesView{}, e
	}
	if session.ExpiresAt != nil && session.State == captionEnded && !now.Before(*session.ExpiresAt) {
		session.State = captionExpired
	}
	x.session = session
	view := meetingMinutesView{Pending: session.Pending, Gaps: session.Gaps, StartedAt: minutesStamp(&session.StartedAt), EndedAt: minutesStamp(session.EndedAt), RetentionDays: session.RetentionDays}
	view.State, view.Reason = s.minutesState(x)
	if session.ID == "" {
		retention, e := s.roomRetention(tx, x.call.CompanyID, x.call.ConversationID)
		if e != nil {
			return view, e
		}
		view.RetentionDays = retention.Recordings.Days
	}
	over := !x.running
	view.CanControl = !x.deleted() && view.State != minutesUnavailable && (a.UserID == x.host || over && session.ID != "" && a.UserID == session.RequestedBy)
	if !over || session.ID == "" || x.deleted() {
		return view, nil
	}
	access, e := transcriptAccess(tx, a, session, now)
	if e != nil {
		return view, e
	}
	recap, checked, e := minutesOutcome(tx, session)
	if e != nil {
		return view, e
	}
	view.Summary, view.Checked = recap != "", checked
	if access != "" {
		view.TranscriptID, view.RecapID = session.ID, recap
	}
	return view, nil
}

// minutesVisible turns the refusal of a person who may not see the call into
// "not found": they do not learn that it exists.
func minutesVisible(e error, inside bool) error {
	var refused *apiError
	if !inside && errors.As(e, &refused) && refused.Status == 403 {
		return missing()
	}
	return e
}

// meetingMinutes is GET /calls/{call}/minutes.
func (s *Server) meetingMinutes(w http.ResponseWriter, r *http.Request) error {
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var view meetingMinutesView
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if a.previewOnly() {
			return missing()
		}
		x, e := readMinutesSubject(tx, call, askedMinutes(r), false)
		if e != nil {
			return e
		}
		view, e = s.viewMinutes(tx, a, x, time.Now().UTC())
		return e
	})
	if e != nil {
		return minutesVisible(e, false)
	}
	w.Header().Set("Cache-Control", "private, no-store")
	return respond(w, 200, view)
}

// controlMinutes runs change for the host of the meeting, under the room,
// call and session locks, and answers with the new read model. change returns
// the session as it is now.
func (s *Server) controlMinutes(w http.ResponseWriter, r *http.Request, change func(tx *gorm.DB, a *conversationScope, x minutesSubject, now time.Time) (ConnectCaptionSession, error)) (ConnectCaptionSession, error) {
	var session ConnectCaptionSession
	call, e := s.callScope(r)
	if e != nil {
		return session, e
	}
	var view meetingMinutesView
	inside := false
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if a.previewOnly() {
			return missing()
		}
		inside = true
		x, e := readMinutesSubject(tx, call, askedMinutes(r), true)
		if e != nil {
			return e
		}
		if !x.bound {
			return minutesUnavailableError()
		}
		if x.host != a.UserID {
			return denied()
		}
		now := time.Now().UTC()
		if session, e = change(tx, a, x, now); e != nil {
			return constraintConflict(e)
		}
		x.session = session
		view, e = s.viewMinutes(tx, a, x, now)
		return e
	})
	if e != nil {
		return session, minutesVisible(e, inside)
	}
	w.Header().Set("Cache-Control", "private, no-store")
	return session, respond(w, 200, view)
}

// stopMinutes is POST /calls/{call}/minutes/stop. What was said until now is
// still written down. A second stop changes nothing. A stop before the worker
// made the session counts too: the session is made as a stopped one.
func (s *Server) stopMinutes(w http.ResponseWriter, r *http.Request) error {
	stopped := ""
	_, e := s.controlMinutes(w, r, func(tx *gorm.DB, a *conversationScope, x minutesSubject, now time.Time) (ConnectCaptionSession, error) {
		session := x.session
		switch {
		case x.deleted() || session.Reason == minutesReasonStopped && session.State == captionEnded:
			return session, nil
		case session.State == captionActive:
			stopped = session.ID
			if _, e := endCaptionSession(tx, &session, minutesReasonStopped, a.UserID, now); e != nil {
				return session, e
			}
		case !x.running || session.MinutesState != "" || session.Reason == minutesReasonTooLong:
			return session, nil
		case !s.minutesReady(x.call.CompanyID):
			return session, minutesUnavailableError()
		default:
			var e error
			if session, e = s.keepMinutesStopped(tx, a, x, now); e != nil {
				return session, e
			}
		}
		return session, appendCommunicationEventWithCall(tx, a, eventCallCaptionsChanged, "", 0, x.call.ID)
	})
	if stopped != "" && e == nil {
		s.captions.finish(stopped, true)
	}
	return e
}

// keepMinutesStopped is the host's stop while nothing runs: before the first
// start, or after a switch ended the minutes. They do not start by themselves
// any more.
func (s *Server) keepMinutesStopped(tx *gorm.DB, a *conversationScope, x minutesSubject, now time.Time) (ConnectCaptionSession, error) {
	session := x.session
	if session.ID == "" {
		var e error
		if session, e = s.newMinutesSession(tx, a.Conversation, x.call, x.meeting, x.occ, now); e != nil {
			return session, e
		}
		expires := now.Add(time.Duration(session.RetentionDays) * 24 * time.Hour)
		session.State, session.Reason, session.EndedAt, session.ExpiresAt = captionEnded, minutesReasonStopped, &now, &expires
		if e := tx.Create(&session).Error; e != nil {
			return session, e
		}
	} else {
		session.Reason, session.UpdatedAt = minutesReasonStopped, now
		session.Version++
		if e := tx.Model(&ConnectCaptionSession{}).Where("id=?", session.ID).Updates(map[string]any{"reason": session.Reason, "version": session.Version, "updated_at": now}).Error; e != nil {
			return session, e
		}
	}
	return session, captionAudit(tx, session, a.UserID, minutesAuditEnded, nil, map[string]any{"state": captionEnded, "reason": session.Reason})
}

// restartMinutes is POST /calls/{call}/minutes/start: the minutes go on, also
// in a meeting whose switch is off. A second start changes nothing.
func (s *Server) restartMinutes(w http.ResponseWriter, r *http.Request) error {
	_, e := s.controlMinutes(w, r, func(tx *gorm.DB, a *conversationScope, x minutesSubject, now time.Time) (ConnectCaptionSession, error) {
		switch {
		case !x.running:
			return x.session, callEnded()
		case !s.minutesReady(x.call.CompanyID):
			return x.session, minutesUnavailableError()
		case !x.enabled:
			return x.session, minutesRefused("minutes_company_off", "Minutes are off for this company.")
		case x.session.State == captionActive:
			return x.session, nil
		case x.deleted():
			return x.session, minutesRefused("minutes_deleted", "The minutes of this meeting were deleted.")
		case x.session.MinutesState != "":
			return x.session, minutesRefused("minutes_written", "The minutes of this meeting are written already.")
		case x.session.ID != "" && now.Sub(x.session.StartedAt) >= minutesLimit:
			return x.session, minutesRefused("minutes_too_long", "Only the first 4 hours of a meeting are written down.")
		}
		return s.activateMinutes(tx, a, x.call, x.meeting, x.occ, x.session, minutesReasonStarted, a.UserID, now)
	})
	return e
}

func (s *Server) meetingMinutesRoutes() {
	s.route("GET /api/companies/{cid}/calls/{call}/minutes", s.meetingMinutes)
	s.route("POST /api/companies/{cid}/calls/{call}/minutes/stop", s.stopMinutes)
	s.route("POST /api/companies/{cid}/calls/{call}/minutes/start", s.restartMinutes)
}
