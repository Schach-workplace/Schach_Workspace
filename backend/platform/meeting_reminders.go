package platform

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T036.03: meeting reminders. Each occurrence has at most one due reminder
// (reminder_at). RunMeetingReminders, a T014 worker job, claims due
// occurrences with a lease (FOR UPDATE SKIP LOCKED on PostgreSQL) so that each
// reminder fires once across replicas, and delivers it through the T026
// notification path: a meeting_reminder event in the meeting's room whose
// audience is narrowed to the invitees who should be reminded. From there the
// outbox writes inbox rows, the notification center lists it and the push
// worker sends it, each re-authorizing as for every other event (room access,
// epochs, T020 delivery, DND, inbox predicate), plus meetingReminderCurrent:
// a reminder whose occurrence was cancelled, moved or ended, or whose
// recipient declined or was uninvited, is never shown or pushed.

const (
	meetingReminderBatch       = 50
	meetingReminderMaxAttempts = 10
	meetingReminderRetryBase   = 5 * time.Second
	meetingReminderRetryLimit  = 5 * time.Minute
)

// meetingReminderHook lets tests commit a concurrent change between the claim
// and the delivery transaction.
var meetingReminderHook func(occurrenceID string)

// RunMeetingReminders delivers the reminders due at now.
func (s *Server) RunMeetingReminders(ctx context.Context, now time.Time) (int, error) {
	now = now.UTC()
	token := newID("lease")
	claimed := []ConnectMeetingOccurrence{}
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		query := tx.Where("reminder_at IS NOT NULL AND reminder_at <= ? AND state = ? AND (reminder_lease_until IS NULL OR reminder_lease_until < ?)", now, meetingScheduled, now).
			Order("reminder_at, id").Limit(meetingReminderBatch)
		if tx.Dialector.Name() == "postgres" {
			query = query.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		if e := query.Find(&claimed).Error; e != nil {
			return e
		}
		if len(claimed) == 0 {
			return nil
		}
		ids := make([]string, 0, len(claimed))
		for _, o := range claimed {
			ids = append(ids, o.ID)
		}
		return tx.Model(&ConnectMeetingOccurrence{}).Where("id IN ?", ids).
			Updates(map[string]any{"reminder_lease_token": token, "reminder_lease_until": now.Add(time.Minute), "reminder_attempts": gorm.Expr("reminder_attempts+1")}).Error
	})
	if e != nil {
		return 0, e
	}
	sent := 0
	var failures []error
	for i, o := range claimed {
		if ctx.Err() != nil {
			s.releaseMeetingReminders(ctx, claimed[i:], token)
			break
		}
		if meetingReminderHook != nil {
			meetingReminderHook(o.ID)
		}
		item, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationOutboxItemDeadline)
		delivered, e := s.deliverMeetingReminder(item, o, token, now)
		cancel()
		if e == nil {
			if delivered {
				sent++
			}
			continue
		}
		failures = append(failures, e)
		attempts := o.ReminderAttempts + 1
		updates := map[string]any{"reminder_lease_token": ""}
		if attempts >= meetingReminderMaxAttempts {
			// Giving up: a reminder is only useful before the meeting.
			updates["reminder_at"], updates["reminder_lease_until"] = nil, nil
			slog.Warn("meeting reminder abandoned", "occurrence", o.ID, "attempts", attempts, "class", workerErrorClass(e, "failed"))
		} else {
			updates["reminder_lease_until"] = time.Now().UTC().Add(workerRetryDelay(attempts, meetingReminderRetryBase, meetingReminderRetryLimit))
		}
		finish, cancel := workerFinishContext(ctx)
		_ = s.db.WithContext(finish).Model(&ConnectMeetingOccurrence{}).Where("id=? AND reminder_lease_token=?", o.ID, token).Updates(updates).Error
		cancel()
	}
	return sent, errors.Join(failures...)
}

// releaseMeetingReminders returns unprocessed claims on shutdown, with the
// attempt counted at claim time given back.
func (s *Server) releaseMeetingReminders(ctx context.Context, rows []ConnectMeetingOccurrence, token string) {
	ids := make([]string, 0, len(rows))
	for _, o := range rows {
		ids = append(ids, o.ID)
	}
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	_ = s.db.WithContext(finish).Model(&ConnectMeetingOccurrence{}).Where("id IN ? AND reminder_lease_token=?", ids, token).
		Updates(map[string]any{"reminder_lease_token": "", "reminder_lease_until": nil, "reminder_attempts": gorm.Expr("CASE WHEN reminder_attempts > 0 THEN reminder_attempts-1 ELSE 0 END")}).Error
}

// deliverMeetingReminder sends one claimed reminder in one transaction, in
// the room lock order (room row, then the occurrence). It sends nothing when
// the lease was lost or the occurrence changed since the claim: any organizer
// change clears the lease token, so a stale claim can never send the old time.
func (s *Server) deliverMeetingReminder(ctx context.Context, claimed ConnectMeetingOccurrence, token string, now time.Time) (bool, error) {
	sent := false
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var c Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&c, "company_id=? AND id=?", claimed.CompanyID, claimed.ConversationID).Error; e != nil {
			return e
		}
		var o ConnectMeetingOccurrence
		if e := lockCommunicationRow(tx, "UPDATE").First(&o, "id=?", claimed.ID).Error; e != nil {
			return e
		}
		if o.ReminderLeaseToken != token {
			return nil
		}
		finish := map[string]any{"reminder_at": nil, "reminder_lease_token": "", "reminder_lease_until": nil, "reminder_attempts": 0}
		if o.ReminderAt == nil || o.ReminderAt.After(now) || o.Version != claimed.Version {
			// Moved later (or changed): hand the claim back unspent.
			return tx.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Updates(map[string]any{"reminder_lease_token": "", "reminder_lease_until": nil, "reminder_attempts": 0}).Error
		}
		var m ConnectMeeting
		if e := tx.First(&m, "company_id=? AND id=?", o.CompanyID, o.MeetingID).Error; e != nil {
			return e
		}
		// Already reminded for this version (one reminder per occurrence
		// version): nothing to send again.
		control, e := readMeetingControl(tx, m, o)
		if e != nil {
			return e
		}
		if m.State != meetingScheduled || !occurrenceActive(o, control.EndedAt, now) || o.RemindedVersion == o.Version {
			return tx.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Updates(finish).Error
		}
		recipients, e := meetingReminderRecipients(tx, o)
		if e != nil {
			return e
		}
		reminder := ConnectMeetingReminder{ID: newID("mrem"), CompanyID: o.CompanyID, MeetingID: o.MeetingID, OccurrenceID: o.ID, OccurrenceVersion: o.Version, ConversationID: o.ConversationID, Recipients: len(recipients), CreatedAt: now.Format(time.RFC3339Nano)}
		if len(recipients) > 0 {
			scope := &conversationScope{CompanyID: o.CompanyID, Conversation: c}
			if e := appendCommunicationEvent(tx, scope, eventMeetingReminder, "", 0); e != nil {
				return e
			}
			var event CommunicationEvent
			if e := tx.First(&event, "company_id=? AND conversation_id=? AND sequence=?", o.CompanyID, c.ID, c.NextEvent+1).Error; e != nil {
				return e
			}
			// The event's audience was captured for the whole room (with the
			// T020 delivery rules); narrow it to the recipients.
			if e := tx.Where("event_id=? AND user_id NOT IN ?", event.ID, recipients).Delete(&CommunicationAudience{}).Error; e != nil {
				return e
			}
			reminder.EventID = event.ID
		}
		if e := tx.Create(&reminder).Error; e != nil {
			return e
		}
		finish["reminded_version"] = o.Version
		if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Updates(finish).Error; e != nil {
			return e
		}
		sent = len(recipients) > 0
		return nil
	})
	return sent, e
}

// meetingReminderRecipients: invitees who did not decline this occurrence and
// who, right now, open the room, may join its calls and receive its
// notifications (T020: a person who left or was banned gets nothing).
func meetingReminderRecipients(tx *gorm.DB, o ConnectMeetingOccurrence) ([]string, error) {
	var invitees []ConnectMeetingInvitee
	if e := tx.Where("company_id=? AND meeting_id=?", o.CompanyID, o.MeetingID).Order("user_id").Find(&invitees).Error; e != nil {
		return nil, e
	}
	var answers []ConnectMeetingResponse
	if e := tx.Where("company_id=? AND occurrence_id=?", o.CompanyID, o.ID).Find(&answers).Error; e != nil {
		return nil, e
	}
	per := map[string]string{}
	for _, a := range answers {
		per[a.UserID] = a.Response
	}
	out := []string{}
	for _, i := range invitees {
		response := i.Response
		if r, ok := per[i.UserID]; ok {
			response = r
		}
		if response == meetingDeclined {
			continue
		}
		scope, e := conversationAccess(tx, i.UserID, o.CompanyID, o.ConversationID)
		if e != nil {
			var api *apiError
			if errors.As(e, &api) {
				continue
			}
			return nil, e
		}
		if scope.can(roomCall) && scope.receivesNotifications() {
			out = append(out, i.UserID)
		}
	}
	return out, nil
}

// meetingReminderTarget identifies what a reminder event is about.
type meetingReminderTarget struct {
	MeetingID, OccurrenceID string
}

// meetingReminderCurrent reports whether the reminder carried by event is
// still current for userID at now: the reminded occurrence version is the
// current one, it is still scheduled and not over, and userID is still an
// invitee who has not declined it. Obsolete reminders (including ones whose
// meeting or occurrence no longer exists) are neither listed nor pushed nor
// opened; only a database failure is an error. One query per reminder.
func meetingReminderCurrent(tx *gorm.DB, event CommunicationEvent, userID string, now time.Time) (meetingReminderTarget, bool, error) {
	var rows []struct {
		MeetingID          string
		OccurrenceID       string
		OccurrenceVersion  int64
		OccurrenceState    *string
		CurrentVersion     *int64
		EndAt              *time.Time
		EndedAt            *time.Time
		MeetingState       *string
		SeriesResponse     *string
		OccurrenceResponse *string
	}
	e := tx.Raw(`SELECT r.meeting_id, r.occurrence_id, r.occurrence_version, o.state AS occurrence_state, o.version AS current_version, o.end_at, c.ended_at,
 m.state AS meeting_state, i.response AS series_response, x.response AS occurrence_response
 FROM connect_meeting_reminders r
 LEFT JOIN connect_meeting_occurrences o ON o.id=r.occurrence_id AND o.company_id=r.company_id
 LEFT JOIN connect_meetings m ON m.id=r.meeting_id AND m.company_id=r.company_id
 LEFT JOIN connect_meeting_invitees i ON i.meeting_id=r.meeting_id AND i.company_id=r.company_id AND i.user_id=?
 LEFT JOIN connect_meeting_responses x ON x.occurrence_id=r.occurrence_id AND x.user_id=?
 LEFT JOIN connect_meeting_controls c ON c.company_id=r.company_id AND c.occurrence_id=r.occurrence_id
 WHERE r.company_id=? AND r.event_id=? LIMIT 1`, userID, userID, event.CompanyID, event.ID).Scan(&rows).Error
	if e != nil {
		return meetingReminderTarget{}, false, e
	}
	if len(rows) == 0 {
		return meetingReminderTarget{}, false, nil
	}
	row := rows[0]
	target := meetingReminderTarget{MeetingID: row.MeetingID, OccurrenceID: row.OccurrenceID}
	if row.OccurrenceState == nil || row.MeetingState == nil || row.CurrentVersion == nil || row.EndAt == nil || row.SeriesResponse == nil {
		return target, false, nil
	}
	if *row.OccurrenceState != meetingScheduled || *row.MeetingState != meetingScheduled || *row.CurrentVersion != row.OccurrenceVersion || !row.EndAt.After(now) || row.EndedAt != nil {
		return target, false, nil
	}
	response := *row.SeriesResponse
	if row.OccurrenceResponse != nil {
		response = *row.OccurrenceResponse
	}
	return target, response != meetingDeclined, nil
}
