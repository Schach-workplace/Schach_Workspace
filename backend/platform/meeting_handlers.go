package platform

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T036: meeting write handlers (create, update, invite, reschedule, cancel,
// RSVP, start).

func (s *Server) createMeeting(w http.ResponseWriter, r *http.Request) error {
	var input meetingCreateInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := s.meetingNow()
	input.Title = strings.TrimSpace(input.Title)
	if !clean(input.RetryKey, 100) || !clean(input.ConversationID, 80) {
		return invalid("Choose a conversation and a retry key.")
	}
	if e := validMeetingText(input.Title, input.Description); e != nil {
		return e
	}
	zone, e := loadMeetingZone(input.TimeZone)
	if e != nil {
		return e
	}
	switch input.Kind {
	case "instant":
		if input.LocalStart != "" || input.Recurrence != nil || input.ReminderMinutes != nil {
			return invalid("An instant meeting starts now: no start time, repeat or reminder.")
		}
		if !in(input.CallKind, "audio", "video") {
			return invalid("Choose an audio or video call for an instant meeting.")
		}
		if !s.callsConfigured() {
			return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
		}
		if input.DurationMinutes == 0 {
			input.DurationMinutes = 60
		}
		input.LocalStart = now.In(zone).Format(wallTimeLayout)
		none := -1
		input.ReminderMinutes = &none
	case "one_time", "recurring":
		if input.CallKind != "" && !in(input.CallKind, "audio", "video") {
			return invalid("Choose an audio or video meeting.")
		}
		if (input.Kind == "recurring") != (input.Recurrence != nil) {
			return invalid("A recurring meeting needs a repeat rule, and only a recurring meeting has one.")
		}
		if _, e := validFutureStart(input.LocalStart, zone, now); e != nil {
			return e
		}
		if input.ReminderMinutes == nil {
			ten := 10
			input.ReminderMinutes = &ten
		}
	default:
		return invalid("Choose an instant, one-time or recurring meeting.")
	}
	if e := validDuration(input.DurationMinutes); e != nil {
		return e
	}
	if e := validReminder(*input.ReminderMinutes); e != nil {
		return e
	}
	if input.Recurrence != nil {
		start, _ := parseWallTime(input.LocalStart)
		if e := input.Recurrence.normalize(start); e != nil {
			return e
		}
	}
	// The request hash covers everything but the retry key (and, for an
	// instant meeting, the start the server chose), so a retry with the same
	// key and payload returns the first result and a different payload is 409.
	hashed := input
	hashed.RetryKey = ""
	if hashed.Kind == "instant" {
		hashed.LocalStart = ""
	}
	sum, _ := json.Marshal(hashed)
	digest := sha256.Sum256(sum)
	requestHash := hex.EncodeToString(digest[:])
	u, _, e := s.authenticate(r)
	if e != nil {
		return e
	}
	invitees, e := normalizeInvitees(input.InviteeIDs, u.ID)
	if e != nil {
		return e
	}
	r.SetPathValue("id", input.ConversationID)
	var out meetingView
	e = s.withCommunicationTransaction(r, invitees, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		var prior ConnectMeeting
		e := tx.First(&prior, "company_id=? AND organizer_id=? AND retry_key=?", a.CompanyID, a.UserID, input.RetryKey).Error
		if e == nil {
			if prior.RequestHash != requestHash || prior.ConversationID != a.Conversation.ID {
				return conflict()
			}
			out, e = s.loadMeetingView(tx, a, prior, zone)
			if e == nil && len(out.Occurrences) > 0 {
				out.CallID = out.Occurrences[0].CallID
			}
			return e
		}
		if e != gorm.ErrRecordNotFound {
			return e
		}
		if e := checkInvitees(tx, a, invitees); e != nil {
			return e
		}
		if e := requireMeetingProject(tx, a, input.ProjectID); e != nil {
			return e
		}
		stamp := now.Format(time.RFC3339Nano)
		kind := input.CallKind
		if kind == "" {
			kind = "video"
		}
		m := ConnectMeeting{ID: newID("mtg"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, OrganizerID: a.UserID, RetryKey: input.RetryKey, RequestHash: requestHash,
			Title: input.Title, Description: input.Description, Kind: input.Kind, CallKind: kind, TimeZone: input.TimeZone, LocalStart: input.LocalStart, DurationMinutes: input.DurationMinutes,
			ReminderMinutes: *input.ReminderMinutes, State: meetingScheduled, Version: 1, Sequence: 0, CreatedAt: stamp, UpdatedAt: stamp, ProjectID: input.ProjectID,
			TakeMinutes: input.TakeMinutes == nil || *input.TakeMinutes}
		if input.Recurrence != nil {
			raw, _ := json.Marshal(input.Recurrence)
			m.Recurrence = string(raw)
		}
		if e := createMeetingRow(tx, &m); e != nil {
			return e
		}
		if e := scheduleOccurrences(tx, &m, now); e != nil {
			return e
		}
		if e := tx.Model(&ConnectMeeting{}).Where("id=?", m.ID).Update("rrule", m.RRule).Error; e != nil {
			return e
		}
		rows := []ConnectMeetingInvitee{{MeetingID: m.ID, UserID: a.UserID, CompanyID: a.CompanyID, Role: "organizer", Response: meetingAccepted, Version: 1, UpdatedAt: stamp}}
		for _, id := range invitees {
			rows = append(rows, ConnectMeetingInvitee{MeetingID: m.ID, UserID: id, CompanyID: a.CompanyID, Role: "attendee", Response: meetingNeedsAction, Version: 1, UpdatedAt: stamp})
		}
		if e := tx.Create(&rows).Error; e != nil {
			return e
		}
		callID := ""
		if m.Kind == "instant" {
			var occurrence ConnectMeetingOccurrence
			if e := tx.First(&occurrence, "company_id=? AND meeting_id=?", m.CompanyID, m.ID).Error; e != nil {
				return e
			}
			if callID, e = startMeetingCall(tx, a, m, &occurrence, m.CallKind, now); e != nil {
				return e
			}
			if e := bindMeetingLobbyCall(tx, m, occurrence, callID, now); e != nil {
				return e
			}
			if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=?", occurrence.ID).Update("call_id", callID).Error; e != nil {
				return e
			}
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+m.ID, "connect_meeting_created", nil, map[string]any{"conversationId": m.ConversationID, "kind": m.Kind, "timeZone": m.TimeZone, "localStart": m.LocalStart, "rrule": m.RRule, "invitees": len(invitees), "callId": callID}); e != nil {
			return e
		}
		if e := s.deliverMeetingInvitations(tx, a, m.ID, invitees); e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
			return e
		}
		out, e = s.loadMeetingView(tx, a, m, zone)
		out.CallID = callID
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// --- Update ------------------------------------------------------------

type meetingPatchInput struct {
	ExpectedVersion int64              `json:"expectedVersion"`
	Title           *string            `json:"title"`
	Description     *string            `json:"description"`
	TimeZone        *string            `json:"timeZone"`
	LocalStart      *string            `json:"localStart"`
	DurationMinutes *int               `json:"durationMinutes"`
	Recurrence      *meetingRecurrence `json:"recurrence"`
	ReminderMinutes *int               `json:"reminderMinutes"`
	InviteeIDs      *[]string          `json:"inviteeIds"`
	ProjectID       *string            `json:"projectId"` // empty: no project
	TakeMinutes     *bool              `json:"takeMinutes"`
}

// patchMeeting edits a meeting (organizer only, expectedVersion required).
// A time, zone, duration or rule change of a series that already has history
// is a "this and following" edit: the series is split (splitSeries) and the
// response is the new series (previousSeriesId names the edited one). Any
// other edit is applied in place.
func (s *Server) patchMeeting(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input meetingPatchInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := s.meetingNow()
	var invitees []string
	if input.InviteeIDs != nil {
		if invitees, e = normalizeInvitees(*input.InviteeIDs, m.OrganizerID); e != nil {
			return e
		}
	}
	var out meetingView
	// Ended guests' raised hands are lowered in this commit; their hands
	// frame goes out after it (T040).
	ctx, frames := withMeetingHandFrames(r.Context())
	r = r.WithContext(ctx)
	e = s.withCommunicationTransaction(r, invitees, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		if e := requireOrganizer(a, current); e != nil {
			return e
		}
		if input.ExpectedVersion != current.Version {
			return conflict()
		}
		var active int64
		if e := meetingActiveOccurrences(tx, current, now).Count(&active).Error; e != nil {
			return e
		}
		if active == 0 {
			return meetingStartedError()
		}
		before := map[string]any{"version": current.Version, "timeZone": current.TimeZone, "localStart": current.LocalStart, "durationMinutes": current.DurationMinutes, "rrule": current.RRule, "reminderMinutes": current.ReminderMinutes}
		next := current
		if input.Title != nil {
			next.Title = strings.TrimSpace(*input.Title)
		}
		if input.Description != nil {
			next.Description = *input.Description
		}
		if e := validMeetingText(next.Title, next.Description); e != nil {
			return e
		}
		if input.ProjectID != nil {
			next.ProjectID = *input.ProjectID
			if e := requireMeetingProject(tx, a, next.ProjectID); e != nil {
				return e
			}
		}
		if input.TakeMinutes != nil {
			next.TakeMinutes = *input.TakeMinutes
		}
		if input.TimeZone != nil {
			next.TimeZone = *input.TimeZone
		}
		zone, e := loadMeetingZone(next.TimeZone)
		if e != nil {
			return e
		}
		if input.LocalStart != nil {
			if current.Kind == "instant" {
				return invalid("An instant meeting cannot be moved.")
			}
			if _, ok := parseWallTime(*input.LocalStart); !ok {
				return invalid("Choose a valid start (YYYY-MM-DDTHH:MM).")
			}
			next.LocalStart = *input.LocalStart
		}
		if input.DurationMinutes != nil {
			next.DurationMinutes = *input.DurationMinutes
			if e := validDuration(next.DurationMinutes); e != nil {
				return e
			}
		}
		if input.ReminderMinutes != nil {
			next.ReminderMinutes = *input.ReminderMinutes
			if e := validReminder(next.ReminderMinutes); e != nil {
				return e
			}
		}
		if input.Recurrence != nil && current.Kind != "recurring" {
			return invalid("Only a recurring meeting has a repeat rule.")
		}
		ruleChanged := input.Recurrence != nil && !sameRecurrence(input.Recurrence, meetingRecurrenceOf(current))
		timeChanged := next.TimeZone != current.TimeZone || next.LocalStart != current.LocalStart || next.DurationMinutes != current.DurationMinutes || ruleChanged
		if input.InviteeIDs != nil {
			if e := checkInvitees(tx, a, invitees); e != nil {
				return e
			}
		}
		if timeChanged {
			history, e := seriesHistory(tx, current, now)
			if e != nil {
				return e
			}
			if len(history) > 0 {
				edit := seriesEdit{next: next, invitees: input.InviteeIDs}
				if input.Recurrence != nil {
					edit.rule = input.Recurrence
				}
				if input.LocalStart != nil {
					edit.localStart = *input.LocalStart
				}
				if input.InviteeIDs != nil {
					edit.invitees = &invitees
				}
				split, e := s.splitSeries(tx, a, current, history, edit, now)
				if e != nil {
					return e
				}
				if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
					return e
				}
				out, e = s.loadMeetingView(tx, a, split, nil)
				return e
			}
		}
		// In place: nothing of this meeting has started yet.
		if input.LocalStart != nil {
			if _, e := validFutureStart(next.LocalStart, zone, now); e != nil {
				return e
			}
		}
		if input.Recurrence != nil {
			start, _ := parseWallTime(next.LocalStart)
			if e := input.Recurrence.normalize(start); e != nil {
				return e
			}
			raw, _ := json.Marshal(input.Recurrence)
			next.Recurrence = string(raw)
		} else if rec := meetingRecurrenceOf(next); rec != nil && (input.LocalStart != nil || input.TimeZone != nil) {
			start, _ := parseWallTime(next.LocalStart)
			if e := rec.normalize(start); e != nil {
				return e
			}
		}
		schedule := timeChanged || next.ReminderMinutes != current.ReminderMinutes
		next.Version, next.Sequence, next.UpdatedAt = current.Version+1, current.Sequence+1, now.Format(time.RFC3339Nano)
		if schedule {
			if e := scheduleOccurrences(tx, &next, now); e != nil {
				return e
			}
		}
		if e := tx.Model(&ConnectMeeting{}).Where("id=? AND version=?", current.ID, current.Version).Updates(map[string]any{"title": next.Title, "description": next.Description, "time_zone": next.TimeZone,
			"local_start": next.LocalStart, "duration_minutes": next.DurationMinutes, "recurrence": next.Recurrence, "rrule": next.RRule, "reminder_minutes": next.ReminderMinutes,
			"version": next.Version, "sequence": next.Sequence, "updated_at": next.UpdatedAt, "project_id": next.ProjectID, "take_minutes": next.TakeMinutes}).Error; e != nil {
			return e
		}
		if input.InviteeIDs != nil {
			if e := s.replaceInvitees(tx, a, next, invitees, now); e != nil {
				return e
			}
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_updated", before, map[string]any{"version": next.Version, "timeZone": next.TimeZone, "localStart": next.LocalStart, "durationMinutes": next.DurationMinutes, "rrule": next.RRule, "reminderMinutes": next.ReminderMinutes, "invitees": input.InviteeIDs != nil}); e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
			return e
		}
		out, e = s.loadMeetingView(tx, a, next, nil)
		return e
	})
	if e != nil {
		return e
	}
	s.sendMeetingHandFrames(frames)
	return respond(w, 200, out)
}

// sameRecurrence compares an edited rule with the stored one, ignoring the
// order of weekdays.
func sameRecurrence(edited, stored *meetingRecurrence) bool {
	if edited == nil || stored == nil {
		return edited == stored
	}
	days := func(r *meetingRecurrence) string {
		seen := map[string]bool{}
		for _, d := range r.ByDay {
			seen[d] = true
		}
		out := ""
		for _, d := range meetingWeekdays {
			if seen[d] {
				out += d + ","
			}
		}
		return out
	}
	return edited.Frequency == stored.Frequency && edited.Interval == stored.Interval && edited.Count == stored.Count && edited.Until == stored.Until && days(edited) == days(stored)
}

type meetingInviteInput struct {
	ExpectedVersion int64    `json:"expectedVersion"`
	InviteeIDs      []string `json:"inviteeIds"`
}

// inviteMeeting adds attendees (POST /meetings/{id}/invite): the same
// authorization and version check as PATCH inviteeIds, but additive. People
// already invited are left as they are (and keep their answers).
func (s *Server) inviteMeeting(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input meetingInviteInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if len(input.InviteeIDs) == 0 {
		return invalid("Choose at least one person to invite.")
	}
	added, e := normalizeInvitees(input.InviteeIDs, m.OrganizerID)
	if e != nil {
		return e
	}
	now := s.meetingNow()
	var out meetingView
	e = s.withCommunicationTransaction(r, added, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		if e := requireOrganizer(a, current); e != nil {
			return e
		}
		if input.ExpectedVersion != current.Version {
			return conflict()
		}
		var active int64
		if e := meetingActiveOccurrences(tx, current, now).Count(&active).Error; e != nil {
			return e
		}
		if active == 0 {
			return meetingStartedError()
		}
		if e := checkInvitees(tx, a, added); e != nil {
			return e
		}
		var existing []string
		if e := tx.Model(&ConnectMeetingInvitee{}).Where("company_id=? AND meeting_id=? AND role=?", a.CompanyID, current.ID, "attendee").Pluck("user_id", &existing).Error; e != nil {
			return e
		}
		all, e := normalizeInvitees(append(existing, added...), current.OrganizerID)
		if e != nil {
			return e
		}
		current.Version, current.Sequence, current.UpdatedAt = current.Version+1, current.Sequence+1, now.Format(time.RFC3339Nano)
		if e := tx.Model(&ConnectMeeting{}).Where("id=? AND version=?", current.ID, input.ExpectedVersion).Updates(map[string]any{"version": current.Version, "sequence": current.Sequence, "updated_at": current.UpdatedAt}).Error; e != nil {
			return e
		}
		if e := s.replaceInvitees(tx, a, current, all, now); e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_invited", map[string]any{"version": input.ExpectedVersion, "invitees": len(existing)},
			map[string]any{"version": current.Version, "invitees": len(all), "added": len(all) - len(existing)}); e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
			return e
		}
		out, e = s.loadMeetingView(tx, a, current, nil)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// replaceInvitees makes ids the attendees of m (the organizer stays). Removed
// invitees lose their per-occurrence answers; new ones need to answer.
func (s *Server) replaceInvitees(tx *gorm.DB, a *conversationScope, m ConnectMeeting, ids []string, now time.Time) error {
	keep := append([]string{m.OrganizerID}, ids...)
	if e := tx.Where("company_id=? AND meeting_id=? AND user_id NOT IN ?", a.CompanyID, m.ID, keep).Delete(&ConnectMeetingInvitee{}).Error; e != nil {
		return e
	}
	if e := tx.Where("company_id=? AND meeting_id=? AND user_id NOT IN ?", a.CompanyID, m.ID, keep).Delete(&ConnectMeetingResponse{}).Error; e != nil {
		return e
	}
	var existing []string
	if e := tx.Model(&ConnectMeetingInvitee{}).Where("company_id=? AND meeting_id=?", a.CompanyID, m.ID).Pluck("user_id", &existing).Error; e != nil {
		return e
	}
	have := map[string]bool{}
	for _, id := range existing {
		have[id] = true
	}
	var added []string
	for _, id := range ids {
		if have[id] {
			continue
		}
		if e := tx.Create(&ConnectMeetingInvitee{MeetingID: m.ID, UserID: id, CompanyID: a.CompanyID, Role: "attendee", Response: meetingNeedsAction, Version: 1, UpdatedAt: now.Format(time.RFC3339Nano)}).Error; e != nil {
			return e
		}
		added = append(added, id)
	}
	return s.deliverMeetingInvitations(tx, a, m.ID, added)
}

type occurrencePatchInput struct {
	ExpectedVersion int64  `json:"expectedVersion"`
	LocalStart      string `json:"localStart"`
	DurationMinutes *int   `json:"durationMinutes"`
}

// lockOccurrence reads one occurrence of m under the room transaction.
func lockOccurrence(tx *gorm.DB, a *conversationScope, meetingID, id string) (ConnectMeetingOccurrence, error) {
	var o ConnectMeetingOccurrence
	e := lockCommunicationRow(tx, "UPDATE").First(&o, "company_id=? AND meeting_id=? AND id=? AND state<>?", a.CompanyID, meetingID, id, meetingRemoved).Error
	if e == gorm.ErrRecordNotFound {
		return o, missing()
	}
	return o, e
}

// patchOccurrence reschedules one occurrence (an ICS override with its
// RECURRENCE-ID) and raises the series SEQUENCE.
func (s *Server) patchOccurrence(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input occurrencePatchInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := s.meetingNow()
	var out meetingView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		if e := requireOccurrenceOrganizer(a, current); e != nil {
			return e
		}
		o, e := lockOccurrence(tx, a, current.ID, r.PathValue("oid"))
		if e != nil {
			return e
		}
		if input.ExpectedVersion != o.Version {
			return conflict()
		}
		if o.State != meetingScheduled {
			return meetingCancelledError()
		}
		if e := meetingOccurrenceEndedForAll(tx, a.CompanyID, o.ID); e != nil {
			return e
		}
		if !o.StartAt.After(now) || o.CallID != "" {
			return meetingStartedError()
		}
		zone, e := loadMeetingZone(o.TimeZone)
		if e != nil {
			return e
		}
		start, e := validFutureStart(input.LocalStart, zone, now)
		if e != nil {
			return e
		}
		w, _ := parseWallTime(input.LocalStart)
		_, resolution := resolveWallTime(w, zone)
		duration := int(o.EndAt.Sub(o.StartAt) / time.Minute)
		if input.DurationMinutes != nil {
			duration = *input.DurationMinutes
		}
		if e := validDuration(duration); e != nil {
			return e
		}
		sequence := current.Sequence + 1
		updates := map[string]any{"local_start": input.LocalStart, "start_at": start, "end_at": start.Add(time.Duration(duration) * time.Minute), "resolution": resolution, "overridden": true,
			"version": o.Version + 1, "sequence": sequence, "reminder_at": meetingReminderAt(start, current.ReminderMinutes, now), "reminder_lease_token": "", "reminder_lease_until": nil, "reminder_attempts": 0}
		if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=? AND version=?", o.ID, o.Version).Updates(updates).Error; e != nil {
			return e
		}
		current.Sequence, current.UpdatedAt = sequence, now.Format(time.RFC3339Nano)
		if e := tx.Model(&ConnectMeeting{}).Where("id=?", current.ID).Updates(map[string]any{"sequence": current.Sequence, "updated_at": current.UpdatedAt}).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_occurrence_rescheduled", map[string]any{"occurrenceId": o.ID, "version": o.Version, "localStart": o.LocalStart}, map[string]any{"occurrenceId": o.ID, "version": o.Version + 1, "localStart": input.LocalStart, "sequence": sequence}); e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
			return e
		}
		out, e = s.loadMeetingView(tx, a, current, nil)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// --- Cancel ------------------------------------------------------------

type meetingCancelInput struct {
	ExpectedVersion int64  `json:"expectedVersion"`
	OccurrenceID    string `json:"occurrenceId"`
}

// cancelMeeting cancels the whole series (expectedVersion is the meeting's)
// or one occurrence (expectedVersion is the occurrence's). Cancelled
// occurrences lose their reminder in the same commit.
func (s *Server) cancelMeeting(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input meetingCancelInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := s.meetingNow()
	var out meetingView
	// Ended guests' raised hands are lowered in this commit; their hands
	// frame goes out after it (T040).
	ctx, frames := withMeetingHandFrames(r.Context())
	r = r.WithContext(ctx)
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		if e := requireOccurrenceOrganizer(a, current); e != nil {
			return e
		}
		sequence := current.Sequence + 1
		clear := map[string]any{"state": meetingCancelled, "sequence": sequence, "reminder_at": nil, "reminder_lease_token": "", "reminder_lease_until": nil}
		if input.OccurrenceID != "" {
			o, e := lockOccurrence(tx, a, current.ID, input.OccurrenceID)
			if e != nil {
				return e
			}
			if input.ExpectedVersion != o.Version {
				return conflict()
			}
			if o.State != meetingScheduled {
				return meetingCancelledError()
			}
			if e := meetingOccurrenceEndedForAll(tx, a.CompanyID, o.ID); e != nil {
				return e
			}
			if !o.EndAt.After(now) {
				return meetingStartedError()
			}
			clear["version"] = o.Version + 1
			if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=? AND version=?", o.ID, o.Version).Updates(clear).Error; e != nil {
				return e
			}
			// T037: a cancelled occurrence's guests and links end for good.
			if e := endOccurrenceGuests(tx, o.ID, "occurrence_cancelled"); e != nil {
				return e
			}
			if e := tx.Model(&ConnectMeeting{}).Where("id=?", current.ID).Updates(map[string]any{"sequence": sequence, "updated_at": now.Format(time.RFC3339Nano)}).Error; e != nil {
				return e
			}
			if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_occurrence_cancelled", map[string]any{"occurrenceId": o.ID, "version": o.Version}, map[string]any{"occurrenceId": o.ID, "version": o.Version + 1, "sequence": sequence}); e != nil {
				return e
			}
		} else {
			if current.NextSeriesID != "" {
				return meetingSupersededError()
			}
			if input.ExpectedVersion != current.Version {
				return conflict()
			}
			var eligible []ConnectMeetingOccurrence
			if e := meetingActiveOccurrences(tx, current, now).Find(&eligible).Error; e != nil {
				return e
			}
			if len(eligible) == 0 {
				return meetingStartedError()
			}
			if e := meetingActiveOccurrences(tx, current, now).Updates(map[string]any{"state": meetingCancelled, "sequence": sequence, "version": gorm.Expr("version+1"), "reminder_at": nil, "reminder_lease_token": "", "reminder_lease_until": nil}).Error; e != nil {
				return e
			}
			if e := endMeetingGuests(tx, current.ID, "meeting_cancelled"); e != nil {
				return e
			}
			if e := tx.Model(&ConnectMeeting{}).Where("id=? AND version=?", current.ID, current.Version).Updates(map[string]any{"state": meetingCancelled, "version": current.Version + 1, "sequence": sequence, "updated_at": now.Format(time.RFC3339Nano)}).Error; e != nil {
				return e
			}
			if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_cancelled", map[string]any{"version": current.Version, "state": meetingScheduled}, map[string]any{"version": current.Version + 1, "state": meetingCancelled, "sequence": sequence}); e != nil {
				return e
			}
		}
		if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
			return e
		}
		if e := tx.First(&current, "id=?", current.ID).Error; e != nil {
			return e
		}
		out, e = s.loadMeetingView(tx, a, current, nil)
		return e
	})
	if e != nil {
		return e
	}
	s.sendMeetingHandFrames(frames)
	return respond(w, 200, out)
}

// --- RSVP --------------------------------------------------------------

type meetingRSVPInput struct {
	Response        string `json:"response"`
	ExpectedVersion int64  `json:"expectedVersion"`
	OccurrenceID    string `json:"occurrenceId"`
}

// rsvpMeeting records the caller's own answer. There is no user field: a
// person can never answer for someone else. expectedVersion is the meeting's
// version for a series answer and the occurrence's for one occurrence, so an
// answer given to a time that has since moved is refused (409).
func (s *Server) rsvpMeeting(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input meetingRSVPInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.Response, meetingAccepted, meetingDeclined, meetingTentative) {
		return invalid("Answer accepted, declined or tentative.")
	}
	now := s.meetingNow()
	var out meetingView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		var invitee ConnectMeetingInvitee
		if e := lockCommunicationRow(tx, "UPDATE").First(&invitee, "company_id=? AND meeting_id=? AND user_id=?", a.CompanyID, current.ID, a.UserID).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return denied()
			}
			return e
		}
		if !a.can(roomCall) {
			return denied()
		}
		if current.State != meetingScheduled {
			return meetingCancelledError()
		}
		before := map[string]any{"response": invitee.Response}
		after := map[string]any{"response": input.Response}
		stamp := now.Format(time.RFC3339Nano)
		if input.OccurrenceID == "" {
			if current.NextSeriesID != "" {
				return meetingSupersededError() // the past of a split series does not change
			}
			if input.ExpectedVersion != current.Version {
				return conflict()
			}
			var eligible []ConnectMeetingOccurrence
			if e := meetingActiveOccurrences(tx, current, now).Find(&eligible).Error; e != nil {
				return e
			}
			if len(eligible) == 0 {
				return meetingStartedError()
			}
			// Preserve responses shown for completed/cancelled dates when the
			// attendee changes their series answer for remaining occurrences.
			ids := make([]string, 0, len(eligible))
			for _, o := range eligible {
				ids = append(ids, o.ID)
			}
			var history []ConnectMeetingOccurrence
			if e := tx.Where("company_id=? AND meeting_id=? AND state<>? AND id NOT IN ?", a.CompanyID, current.ID, meetingRemoved, ids).Find(&history).Error; e != nil {
				return e
			}
			for _, o := range history {
				if e := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&ConnectMeetingResponse{OccurrenceID: o.ID, UserID: a.UserID, CompanyID: a.CompanyID, MeetingID: current.ID, Response: invitee.Response, UpdatedAt: stamp}).Error; e != nil {
					return e
				}
			}
			if e := tx.Model(&ConnectMeetingInvitee{}).Where("meeting_id=? AND user_id=?", current.ID, a.UserID).Updates(map[string]any{"response": input.Response, "version": invitee.Version + 1, "updated_at": stamp}).Error; e != nil {
				return e
			}
		} else {
			o, e := lockOccurrence(tx, a, current.ID, input.OccurrenceID)
			if e != nil {
				return e
			}
			if input.ExpectedVersion != o.Version {
				return conflict()
			}
			if o.State != meetingScheduled {
				return meetingCancelledError()
			}
			if e := meetingOccurrenceEndedForAll(tx, a.CompanyID, o.ID); e != nil {
				return e
			}
			if !o.EndAt.After(now) {
				return meetingStartedError()
			}
			var prior ConnectMeetingResponse
			found := tx.First(&prior, "occurrence_id=? AND user_id=?", o.ID, a.UserID).Error == nil
			before["occurrenceId"], after["occurrenceId"] = o.ID, o.ID
			if found {
				before["response"] = prior.Response
				e = tx.Model(&ConnectMeetingResponse{}).Where("occurrence_id=? AND user_id=?", o.ID, a.UserID).Updates(map[string]any{"response": input.Response, "updated_at": stamp}).Error
			} else {
				e = tx.Create(&ConnectMeetingResponse{OccurrenceID: o.ID, UserID: a.UserID, CompanyID: a.CompanyID, MeetingID: current.ID, Response: input.Response, UpdatedAt: stamp}).Error
			}
			if e != nil {
				return e
			}
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_rsvp", before, after); e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
			return e
		}
		out, e = s.loadMeetingView(tx, a, current, nil)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// --- Start / join --------------------------------------------------------

type meetingStartInput struct {
	OccurrenceID string `json:"occurrenceId"`
	CallKind     string `json:"callKind"`
}

// startMeeting starts the occurrence's call, or returns the call already
// running for it, through the startMeetingCall seam. Invitees only, inside the
// join window, never for a cancelled meeting or occurrence.
func (s *Server) startMeeting(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input meetingStartInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if (input.CallKind != "" && !in(input.CallKind, "audio", "video")) || !clean(input.OccurrenceID, 80) {
		return invalid("Choose a meeting occurrence.")
	}
	if !s.callsConfigured() {
		return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
	}
	now := s.meetingNow()
	callID := ""
	var admission error
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		var invited int64
		if e := tx.Model(&ConnectMeetingInvitee{}).Where("company_id=? AND meeting_id=? AND user_id=?", a.CompanyID, current.ID, a.UserID).Count(&invited).Error; e != nil {
			return e
		}
		// T038: someone the host admitted from the lobby joins too.
		var admitted int64
		if e := tx.Model(&ConnectMeetingLobbyEntry{}).Where("company_id=? AND meeting_id=? AND occurrence_id=? AND user_id=? AND state=?", a.CompanyID, current.ID, input.OccurrenceID, a.UserID, lobbyAdmitted).Count(&admitted).Error; e != nil {
			return e
		}
		if invited+admitted == 0 || !a.can(roomCall) {
			return denied()
		}
		if current.State != meetingScheduled {
			return meetingCancelledError()
		}
		o, e := lockOccurrence(tx, a, current.ID, input.OccurrenceID)
		if e != nil {
			return e
		}
		if o.State != meetingScheduled {
			return meetingCancelledError()
		}
		if now.Before(o.StartAt.Add(-meetingJoinLead)) || !now.Before(o.EndAt) {
			return meetingNotOpenError()
		}
		// T039: an occurrence a host ended for everyone is not started again.
		if e := meetingOccurrenceEndedForAll(tx, a.CompanyID, o.ID); e != nil {
			return e
		}
		// T038: lobby admission before any call is started or joined; a
		// caller who now waits gets 409 meeting_lobby_waiting after commit.
		if admission, e = meetingStartAdmission(tx, a, current, o, s.callCapacity(), now); e != nil || admission != nil {
			return e
		}
		previous := o.CallID
		if callID, e = startMeetingCall(tx, a, current, &o, current.CallKind, now); e != nil {
			return e
		}
		if e := bindMeetingLobbyCall(tx, current, o, callID, now); e != nil {
			return e
		}
		if callID == previous {
			return nil
		}
		if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Update("call_id", callID).Error; e != nil {
			return e
		}
		return connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_started", map[string]any{"occurrenceId": o.ID, "callId": previous}, map[string]any{"occurrenceId": o.ID, "callId": callID})
	})
	if e != nil {
		return e
	}
	if admission != nil {
		return admission
	}
	return respond(w, 200, map[string]any{"callId": callID, "occurrenceId": input.OccurrenceID})
}
