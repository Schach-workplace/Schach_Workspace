package platform

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Capture of the meeting minutes (M2-T03 and M2-T04; the rules are in
// docs/meeting-minutes/DECISIONS.md). A minutes session is a caption session
// with purpose minutes. It uses the caption runtime for leases, streams and
// sentences and differs in these points:
//   - it starts by itself for the call of a meeting, and nobody is asked: the
//     switch of the company and the switch of the meeting decide;
//   - a meeting has one minutes session in a call for ever. Stop ends it,
//     start makes the same one active again. When the host moves the running
//     call to another meeting, the session ends and the other meeting gets one
//     of its own (minutesMoved);
//   - a guest, a host who leaves or an engine that is away does not end it;
//   - its sentences wait on disk (meeting_minutes_line.go), not in memory.

const (
	// minutesLook is how often the worker looks for meetings to write down.
	minutesLook = 3 * time.Second
	// minutesLimit is how much of one meeting is written down.
	minutesLimit = 4 * time.Hour
	// minutesMaxSessions bounds the meetings that one process hears at the
	// same time. They never take the place of live captions.
	minutesMaxSessions = 16
	// minutesMaxSpeakers bounds the people heard in one meeting. Everybody is
	// heard by policy, so the limit is higher than the one of live captions.
	minutesMaxSpeakers = 100
)

// Why a minutes session ended, or runs: the meeting's host switched it on
// again, which counts more than the switch of the meeting.
const (
	minutesReasonStopped  = "host_stopped"
	minutesReasonStarted  = "host_started"
	minutesReasonCompany  = "company_disabled"
	minutesReasonMeeting  = "meeting_switch"
	minutesReasonTooLong  = "too_long"
	minutesReasonPolicy   = "policy"
	minutesReasonMoved    = "next_meeting"
	minutesAuditStarted   = "connect_meeting_minutes_started"
	minutesAuditEnded     = "connect_meeting_minutes_ended"
	minutesNoticeIDPrefix = "minutes:"
)

// minutesSwitchReasons are ends that may be over: when the switch is on again,
// or the call came back to the meeting, the session goes on by itself, unless
// its summary was begun meanwhile.
var minutesSwitchReasons = []string{minutesReasonCompany, minutesReasonMeeting, minutesReasonMoved}

// minutesResumable: an ended session that goes on by itself.
func minutesResumable(session ConnectCaptionSession) bool {
	return session.State == captionEnded && session.MinutesState == "" && in(session.Reason, minutesSwitchReasons...)
}

// minutesNoticeBody is the one line in the room (%d: the retention in days).
const minutesNoticeBody = "This meeting is being written down. What people of the company say is turned into text on the company's own servers. No sound is kept. Everybody who takes part gets the minutes after the meeting. The text is deleted after %d days."

// minutesReady: this server can write minutes for the company, as far as its
// settings and its disk say. A speech service that is away does not count: sentences wait.
func (s *Server) minutesReady(companyID string) bool {
	return s.minutesAllowed(companyID) && s.captions.line.usable(time.Now())
}

// minutesAhead tells a guest before the meeting whether it is written down,
// and for how many days the text is kept.
func (s *Server) minutesAhead(tx *gorm.DB, m ConnectMeeting) (bool, int, error) {
	if !m.TakeMinutes || !s.minutesReady(m.CompanyID) {
		return false, 0, nil
	}
	if on, e := minutesEnabled(tx, m.CompanyID); e != nil || !on {
		return false, 0, e
	}
	retention, e := s.roomRetention(tx, m.CompanyID, m.ConversationID)
	return e == nil, retention.Recordings.Days, e
}

// minutesEnabled is the company administrator's switch (no row: off).
func minutesEnabled(tx *gorm.DB, companyID string) (bool, error) {
	var row ConnectCaptionSettings
	e := tx.Limit(1).Find(&row, "company_id=?", companyID).Error
	return row.MinutesEnabled, e
}

// minutesMeeting is the meeting that a call belongs to: the one whose lobby
// it is bound to now, else the last one that used it.
func minutesMeeting(tx *gorm.DB, call CommunicationCall) (ConnectMeeting, ConnectMeetingOccurrence, bool, error) {
	m, o, ok, e := meetingOfCall(tx, call)
	if e != nil || ok {
		return m, o, ok, e
	}
	var used ConnectMeetingOccurrenceCall
	if e := tx.Where("company_id=? AND call_id=?", call.CompanyID, call.ID).Order("bound_at DESC, occurrence_id").Limit(1).Find(&used).Error; e != nil {
		return m, o, false, e
	}
	occurrenceID := used.OccurrenceID
	if occurrenceID == "" {
		if occurrenceID, e = captionOccurrence(tx, call.CompanyID, call.ID); e != nil {
			return m, o, false, e
		}
	}
	return minutesOccurrence(tx, call.CompanyID, occurrenceID)
}

// minutesOccurrence is an occurrence with its meeting.
func minutesOccurrence(tx *gorm.DB, companyID, occurrenceID string) (m ConnectMeeting, o ConnectMeetingOccurrence, ok bool, e error) {
	if occurrenceID == "" {
		return m, o, false, nil
	}
	if e := tx.Where("company_id=? AND id=?", companyID, occurrenceID).Limit(1).Find(&o).Error; e != nil || o.ID == "" {
		return m, o, false, e
	}
	e = tx.Where("company_id=? AND id=?", companyID, o.MeetingID).Limit(1).Find(&m).Error
	return m, o, e == nil && m.ID != "", e
}

// minutesMoved: the call runs for another meeting now, so this one is over
// although the call is not.
func minutesMoved(tx *gorm.DB, companyID, callID, occurrenceID string) (bool, error) {
	bound, ok, e := meetingCallBinding(tx, companyID, callID)
	return ok && bound.OccurrenceID != occurrenceID, e
}

// endMovedMinutes ends the minutes of a meeting whose running call goes to
// another one, in the commit that moves it: nobody of the next meeting may
// read what was said in this one, or the other way round.
func endMovedMinutes(tx *gorm.DB, companyID, callID, occurrenceID string, now time.Time) error {
	session, e := minutesSession(tx, companyID, callID, occurrenceID, true)
	if e != nil || session.State != captionActive {
		return e
	}
	_, e = endCaptionSession(tx, &session, minutesReasonMoved, "", now)
	return e
}

// minutesHost is the host of the meeting now (after a transfer, the new one).
func minutesHost(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence) (string, error) {
	c, e := readMeetingControl(tx, m, o)
	return meetingHostOf(m, c), e
}

// minutesSession is the one minutes session of a meeting in a call, in
// whatever state (no ID: none was made).
func minutesSession(tx *gorm.DB, companyID, callID, occurrenceID string, lock bool) (ConnectCaptionSession, error) {
	var session ConnectCaptionSession
	q := tx
	if lock {
		q = lockCommunicationRow(tx, "UPDATE")
	}
	e := q.Where("company_id=? AND call_id=? AND purpose=? AND occurrence_id=?", companyID, callID, captionPurposeMinutes, occurrenceID).Order("started_at, id").Limit(1).Find(&session).Error
	return session, e
}

// minutesEndReason is why an active minutes session must end now, or "".
func minutesEndReason(tx *gorm.DB, call CommunicationCall, session ConnectCaptionSession, now time.Time) (string, error) {
	if !meetingCallLive(call) {
		return "call_ended", nil
	}
	if moved, e := minutesMoved(tx, session.CompanyID, session.CallID, session.OccurrenceID); e != nil {
		return "", e
	} else if moved {
		return minutesReasonMoved, nil
	}
	if now.Sub(session.StartedAt) >= minutesLimit {
		return minutesReasonTooLong, nil
	}
	if on, e := minutesEnabled(tx, session.CompanyID); e != nil {
		return "", e
	} else if !on {
		return minutesReasonCompany, nil
	}
	if session.Reason == minutesReasonStarted {
		return "", nil
	}
	m, _, ok, e := minutesOccurrence(tx, session.CompanyID, session.OccurrenceID)
	if e == nil && ok && !m.TakeMinutes {
		return minutesReasonMeeting, nil
	}
	return "", e
}

// startMinutes makes the minutes session of every running meeting that has
// none. Only calls with somebody of the company in them count, so that
// the room gets no notice for an empty meeting.
func (c *captionRuntime) startMinutes(ctx context.Context, now time.Time) error {
	if !c.s.opts.MinutesEnabled {
		return nil
	}
	c.mu.Lock()
	due := now.Before(c.looked) || now.Sub(c.looked) >= minutesLook
	if due {
		c.looked = now
	}
	c.mu.Unlock()
	if !due {
		return nil
	}
	var calls []CommunicationCall
	if e := c.s.db.WithContext(ctx).Where("state=? AND mode=?", "active", "").
		Where("company_id IN (SELECT company_id FROM connect_caption_settings WHERE minutes_enabled=?)", true).
		Where("EXISTS (SELECT 1 FROM communication_call_participants p WHERE p.call_id=communication_calls.id AND p.state IN ?)", recordingSubjectStates).
		Where("EXISTS (SELECT 1 FROM connect_meeting_occurrences o JOIN connect_meetings m ON m.company_id=o.company_id AND m.id=o.meeting_id WHERE o.company_id=communication_calls.company_id AND o.call_id<>'' AND o.call_id=communication_calls.id AND m.take_minutes=?"+
			" AND NOT EXISTS (SELECT 1 FROM connect_meeting_lobbies l WHERE l.company_id=o.company_id AND l.call_id<>'' AND l.call_id=o.call_id AND l.occurrence_id<>o.id)"+
			" AND NOT EXISTS (SELECT 1 FROM connect_caption_sessions s WHERE s.call_id=o.call_id AND s.purpose=? AND s.occurrence_id=o.id AND NOT (s.state=? AND s.minutes_state='' AND s.reason IN ?)))",
			true, captionPurposeMinutes, captionEnded, minutesSwitchReasons).
		Order("created_at,id").Limit(200).Find(&calls).Error; e != nil {
		return e
	}
	var failures []error
	for _, call := range calls {
		if !c.s.minutesReady(call.CompanyID) {
			continue
		}
		if e := c.s.startMeetingMinutes(ctx, call, now); e != nil && !minutesLostRace(e) {
			failures = append(failures, e)
		}
	}
	return errors.Join(failures...)
}

// minutesLostRace: another process made the session first (the unique indexes
// of connect_caption_sessions allow one).
func minutesLostRace(e error) bool {
	return e != nil && (strings.Contains(e.Error(), "SQLSTATE 23505") || strings.Contains(e.Error(), "UNIQUE constraint failed"))
}

// startMeetingMinutes starts one call's minutes by policy. Everything is
// checked again under the room and call locks.
func (s *Server) startMeetingMinutes(ctx context.Context, found CommunicationCall, now time.Time) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if e := lockCompanyReference(tx, found.CompanyID); e != nil {
			return e
		}
		var room Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&room, "company_id=? AND id=?", found.CompanyID, found.ConversationID).Error; e != nil {
			return e
		}
		var call CommunicationCall
		if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=?", found.CompanyID, found.ID).Error; e != nil {
			return e
		}
		m, o, ok, e := minutesMeeting(tx, call)
		if e != nil || !ok || !m.TakeMinutes || !meetingCallLive(call) {
			return e
		}
		session, e := minutesSession(tx, call.CompanyID, call.ID, o.ID, true)
		if e != nil || session.ID != "" && (!minutesResumable(session) || now.Sub(session.StartedAt) >= minutesLimit) {
			return e
		}
		if on, e := minutesEnabled(tx, call.CompanyID); e != nil || !on {
			return e
		}
		scope := &conversationScope{CompanyID: call.CompanyID, Conversation: room}
		_, e = s.activateMinutes(tx, scope, call, m, o, session, minutesReasonPolicy, "", now)
		return e
	})
}

// newMinutesSession is the row of a meeting's minutes in a call. The host is the one who
// asked for it, so the text counts for the host's storage.
func (s *Server) newMinutesSession(tx *gorm.DB, room Conversation, call CommunicationCall, m ConnectMeeting, o ConnectMeetingOccurrence, now time.Time) (ConnectCaptionSession, error) {
	host, e := minutesHost(tx, m, o)
	if e != nil {
		return ConnectCaptionSession{}, e
	}
	retention, e := s.roomRetention(tx, call.CompanyID, room.ID)
	if e != nil {
		return ConnectCaptionSession{}, e
	}
	return ConnectCaptionSession{ID: newID("cap"), CompanyID: call.CompanyID, ConversationID: room.ID, CallID: call.ID, OccurrenceID: o.ID, RequestedBy: host, RetryKey: "minutes:" + call.ID + ":" + o.ID,
		Purpose: captionPurposeMinutes, Version: 1, Engine: s.opts.CaptionEngine.Identity(), RetentionDays: min(max(retention.Recordings.Days, 1), maxRecordingRetentionDays), HistorySequence: room.NextSequence, StartedAt: now, UpdatedAt: now}, nil
}

// activateMinutes makes the meeting's minutes session active: a new one
// (session without an ID) or the ended one again. The caller holds the room,
// call and session locks and decided that minutes may be written. The room
// gets its notice the first time only.
func (s *Server) activateMinutes(tx *gorm.DB, scope *conversationScope, call CommunicationCall, m ConnectMeeting, o ConnectMeetingOccurrence, session ConnectCaptionSession, reason, actor string, now time.Time) (ConnectCaptionSession, error) {
	before := map[string]any{"state": session.State}
	fresh := session.ID == ""
	if fresh {
		var e error
		if session, e = s.newMinutesSession(tx, scope.Conversation, call, m, o, now); e != nil {
			return session, e
		}
		before = nil
	} else {
		session.Version++
	}
	session.State, session.Reason, session.EndedAt, session.ExpiresAt, session.UpdatedAt = captionActive, reason, nil, nil, now
	if session.NoticeMessageID == "" {
		if e := s.postMinutesNotice(tx, &session); e != nil {
			return session, e
		}
	}
	if fresh {
		if e := tx.Create(&session).Error; e != nil {
			return session, e
		}
	} else if e := tx.Model(&ConnectCaptionSession{}).Where("id=?", session.ID).Updates(map[string]any{"state": session.State, "reason": reason, "version": session.Version, "ended_at": nil, "expires_at": nil,
		"history_sequence": session.HistorySequence, "notice_message_id": session.NoticeMessageID, "updated_at": now}).Error; e != nil {
		return session, e
	}
	if e := captionAudit(tx, session, actor, minutesAuditStarted, before, map[string]any{"state": captionActive, "reason": reason, "occurrenceId": session.OccurrenceID, "consent": captionSourcePolicy}); e != nil {
		return session, e
	}
	return session, appendCommunicationEventWithCall(tx, scope, eventCallCaptionsChanged, "", 0, call.ID)
}

// postMinutesNotice posts the one line in the room in the name of the host,
// like the notice of captions. When the room does not take a message of the
// host (they left it, or it is archived) there is none; the sign in the meeting is shown in
// any case.
func (s *Server) postMinutesNotice(tx *gorm.DB, session *ConnectCaptionSession) error {
	host, e := conversationAccess(tx, session.RequestedBy, session.CompanyID, session.ConversationID)
	var refused *apiError
	if errors.As(e, &refused) {
		return nil
	}
	if e != nil || !host.canPost() {
		return e
	}
	notice := SendMessageInput{ClientMessageID: minutesNoticeIDPrefix + session.ID, Body: strings.Replace(minutesNoticeBody, "%d", strconv.Itoa(session.RetentionDays), 1)}
	message, _, e := s.postMessage(tx, host, outgoingMessage{Input: notice, Hash: payloadHash(notice)})
	if errors.As(e, &refused) {
		return nil
	}
	if e != nil {
		return e
	}
	session.HistorySequence, session.NoticeMessageID = message.Sequence, message.ID
	return markNotice(tx, session.CompanyID, message.ID, noticeCaptions)
}

// admitMinutesPeople writes the consent of everybody of the company who is
// connected now, by policy. captured_at gives the right to read the minutes,
// also to a listener on a stage, whose microphone is never heard. Guests have
// no membership, so they get no row and are never heard.
func admitMinutesPeople(tx *gorm.DB, session ConnectCaptionSession, now time.Time) error {
	people := []string{}
	if e := tx.Model(&CommunicationCallParticipant{}).Where("call_id=? AND state IN ?", session.CallID, recordingSubjectStates).
		Where("user_id IN (SELECT user_id FROM memberships WHERE company_id=? AND active=?)", session.CompanyID, true).
		Where("NOT EXISTS (SELECT 1 FROM connect_caption_consents c WHERE c.session_id=? AND c.user_id=communication_call_participants.user_id)", session.ID).
		Order("user_id").Pluck("user_id", &people).Error; e != nil || len(people) == 0 {
		return e
	}
	rows := make([]ConnectCaptionConsent, 0, len(people))
	for _, user := range people {
		rows = append(rows, ConnectCaptionConsent{SessionID: session.ID, UserID: user, CompanyID: session.CompanyID, Decision: transcriptConsentGranted, Source: captionSourcePolicy, Version: 1, DecidedAt: now, CapturedAt: &now})
	}
	return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&rows).Error
}

// stopMinutesSessions ends the running minutes of a company whose
// administrator switched them off. What was said before is still written down.
func (s *Server) stopMinutesSessions(ctx context.Context, sessions []string) error {
	var failures []error
	for _, id := range sessions {
		failures = append(failures, s.endCaptions(ctx, id, minutesReasonCompany))
		s.captions.finish(id, true)
	}
	return errors.Join(failures...)
}

// RunMinutesExpiry deletes the text of minutes whose time is over. Minutes
// are kept as long as recordings, which can be shorter than the time of other
// transcripts, so the time that was written at their end decides. A hold on
// transcripts or recordings keeps them.
func (s *Server) RunMinutesExpiry(ctx context.Context, now time.Time) (int, error) {
	free, args := transcriptRetentionSource().notHeld("")
	ids := []string{}
	if e := s.db.WithContext(ctx).Model(&ConnectCaptionSession{}).Where("connect_caption_sessions.purpose=? AND connect_caption_sessions.state=? AND connect_caption_sessions.expires_at<?", captionPurposeMinutes, captionEnded, now).
		Where(free, args...).Order("expires_at,id").Limit(100).Pluck("connect_caption_sessions.id", &ids).Error; e != nil {
		return 0, e
	}
	var failures []error
	for _, id := range ids {
		failures = append(failures, s.withCaptionsLocked(ctx, id, func(tx *gorm.DB, scope *conversationScope, _ CommunicationCall, session *ConnectCaptionSession) error {
			if session.State != captionEnded || session.ExpiresAt == nil || !session.ExpiresAt.Before(now) {
				return nil
			}
			for _, kind := range transcriptRetentionSource().holdKinds() {
				if held, e := retentionHeld(tx, session.CompanyID, session.ConversationID, kind, session.ID); e != nil || held {
					return e
				}
			}
			if e := closeTranscript(tx, session, captionExpired, "retention", "", now); e != nil {
				return e
			}
			return appendCommunicationEventWithCall(tx, scope, eventCallCaptionsChanged, "", 0, session.CallID)
		}))
	}
	return len(ids), errors.Join(failures...)
}

// minutesCapacityReached is logged at most once a minute.
func (c *captionRuntime) minutesCapacityReached(now time.Time) {
	c.mu.Lock()
	quiet := now.Sub(c.fullSaid) < time.Minute
	if !quiet {
		c.fullSaid = now
	}
	c.mu.Unlock()
	if !quiet {
		slog.Warn("minutes session limit reached: a meeting is not written down yet", "limit", minutesMaxSessions)
	}
}
