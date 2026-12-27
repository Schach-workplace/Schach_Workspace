package platform

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
)

// Recordings are kept for a few days (recordingRetentionDefault). Before one
// is deleted, the people who may play it are told once, so that they can
// download it (owner, 27 December 2026).
//
// The notice fixes the time: ExpiresAt becomes the time that people read, and
// the retention job (recordingRetentionSource) deletes nothing without a
// notice, and nothing before that time. So a recording that is overdue
// already, because the worker stood still or because a shorter time was
// chosen, still gets its notice first.

const (
	recordingExpiryNotice     = 3 * 24 * time.Hour
	recordingExpiryNoticePage = 200
	recordingExpiringKind     = "recording_expiring"
)

// recordingNoticeAhead is how long before the end people are told: three
// days, or the whole time of a recording that is kept for less.
func recordingNoticeAhead(days int) time.Duration {
	return min(recordingExpiryNotice, time.Duration(max(days, 1))*24*time.Hour)
}

// RunRecordingExpiryNotices tells the people of every recording whose end is
// near and returns how many recordings it told about.
func (s *Server) RunRecordingExpiryNotices(ctx context.Context, now time.Time) (int, error) {
	now = now.UTC()
	free, args := s.recordingRetentionSource().notHeld("")
	told, failures := 0, []error{}
	var after time.Time
	afterID := ""
	for ctx.Err() == nil {
		var rows []ConnectCallRecording
		q := s.db.WithContext(ctx).Select("id", "company_id", "conversation_id", "ready_at").
			Where("connect_call_recordings.state=? AND connect_call_recordings.ready_at IS NOT NULL AND connect_call_recordings.expiry_warned_at IS NULL", recordingReady).Where(free, args...)
		if afterID != "" {
			q = q.Where("connect_call_recordings.ready_at>? OR (connect_call_recordings.ready_at=? AND connect_call_recordings.id>?)", after, after, afterID)
		}
		if e := q.Order("connect_call_recordings.ready_at,connect_call_recordings.id").Limit(recordingExpiryNoticePage).Find(&rows).Error; e != nil {
			return told, errors.Join(append(failures, e)...)
		}
		if len(rows) == 0 {
			break
		}
		rooms := make([]Conversation, 0, len(rows))
		for _, row := range rows {
			rooms = append(rooms, Conversation{ID: row.ConversationID, CompanyID: row.CompanyID})
		}
		policies, e := s.loadRoomRetention(s.db.WithContext(ctx), rooms)
		if e != nil {
			return told, errors.Join(append(failures, e)...)
		}
		for _, row := range rows {
			after, afterID = *row.ReadyAt, row.ID
			days := policies[row.ConversationID].Recordings.Days
			if row.ReadyAt.UTC().AddDate(0, 0, days).Sub(now) > recordingNoticeAhead(days) {
				continue
			}
			done, e := s.announceRecordingExpiry(ctx, row, now)
			if e != nil {
				failures = append(failures, e)
			} else if done {
				told++
			}
		}
		if len(rows) < recordingExpiryNoticePage {
			break
		}
	}
	return told, errors.Join(failures...)
}

func (s *Server) announceRecordingExpiry(ctx context.Context, row ConnectCallRecording, now time.Time) (bool, error) {
	done := false
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Lock order: room, then recording, as every writer of a room.
		var c Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&c, "company_id=? AND id=?", row.CompanyID, row.ConversationID).Error; e != nil {
			return e
		}
		var rec ConnectCallRecording
		if e := lockCommunicationRow(tx, "UPDATE").First(&rec, "company_id=? AND id=?", row.CompanyID, row.ID).Error; e != nil {
			return e
		}
		if rec.State != recordingReady || rec.ReadyAt == nil || rec.ExpiryWarnedAt != nil {
			return nil
		}
		policy, e := s.roomRetention(tx, rec.CompanyID, rec.ConversationID)
		if e != nil {
			return e
		}
		days := policy.Recordings.Days
		ahead, ends := recordingNoticeAhead(days), rec.ReadyAt.UTC().AddDate(0, 0, days)
		if ends.Sub(now) > ahead {
			return nil // a longer time was chosen meanwhile
		}
		if least := now.Add(ahead); ends.Before(least) {
			ends = least
		}
		if e := tx.Model(&ConnectCallRecording{}).Where("id=?", rec.ID).Updates(map[string]any{"expiry_warned_at": now, "expires_at": ends, "updated_at": now}).Error; e != nil {
			return e
		}
		if e := notifyRecordingExpiry(tx, c, rec, ends); e != nil {
			return e
		}
		done = true
		return nil
	})
	return done && e == nil, e
}

// notifyRecordingExpiry writes one update for each person who may play the
// recording and is still in the room: whoever recorded it and who took part.
// Company admins, who may play every recording, are not told about calls
// they were not in.
func notifyRecordingExpiry(tx *gorm.DB, c Conversation, rec ConnectCallRecording, ends time.Time) error {
	var people []string
	if e := tx.Raw(`SELECT cm.user_id FROM conversation_members cm
 JOIN memberships m ON m.company_id=cm.company_id AND m.user_id=cm.user_id AND m.active=?
 WHERE cm.company_id=? AND cm.conversation_id=? AND cm.active=? AND cm.history_from_sequence<=? AND (cm.user_id=? OR (
  (EXISTS (SELECT 1 FROM connect_call_recording_consents k WHERE k.recording_id=? AND k.user_id=cm.user_id AND k.decision='granted' AND k.captured_at IS NOT NULL)
   OR EXISTS (SELECT 1 FROM connect_call_recording_participants p WHERE p.recording_id=? AND p.user_id=cm.user_id))
  AND EXISTS (SELECT 1 FROM communication_call_grants g WHERE g.company_id=cm.company_id AND g.call_id=? AND g.user_id=cm.user_id AND g.joined_at IS NOT NULL)))
 ORDER BY cm.user_id`, true, rec.CompanyID, rec.ConversationID, true, rec.HistorySequence, rec.RequestedBy, rec.ID, rec.ID, rec.CallID).Scan(&people).Error; e != nil {
		return e
	}
	if len(people) == 0 {
		return nil
	}
	var company Company
	if e := tx.Select("id", "timezone").First(&company, "id=?", rec.CompanyID).Error; e != nil {
		return e
	}
	view := &callRecordingView{CallID: rec.CallID, ConversationID: rec.ConversationID, RequestedAt: rec.RequestedAt}
	if e := recordingListTitles(tx, rec.CompanyID, []*callRecordingView{view}); e != nil {
		return e
	}
	meetingID := ""
	if view.OccurrenceID != "" {
		if e := tx.Table("connect_meeting_occurrences").Select("meeting_id").Where("company_id=? AND id=?", rec.CompanyID, view.OccurrenceID).Limit(1).Scan(&meetingID).Error; e != nil {
			return e
		}
	}
	name := view.MeetingTitle
	if name == "" && c.Kind != "dm" {
		name = view.RoomTitle
	}
	if name == "" {
		name = "Call"
	}
	zone, e := time.LoadLocation(company.Timezone)
	if e != nil {
		zone = time.UTC
	}
	body := name + " · Deleted on " + ends.In(zone).Format("2 January 2006, 3:04 pm") + ". Download it before."
	for _, user := range people {
		if e := tx.Create(&Notification{ID: newID("not"), CompanyID: rec.CompanyID, UserID: user, Title: "A recording will be deleted soon", Body: body, Kind: recordingExpiringKind, CreatedAt: nowString(),
			ConversationID: rec.ConversationID, MeetingID: meetingID, OccurrenceID: view.OccurrenceID}).Error; e != nil {
			return e
		}
	}
	return nil
}
