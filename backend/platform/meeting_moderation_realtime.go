package platform

import (
	"context"
	"errors"
	"log/slog"
	"sort"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T039: the realtime "moderation" frame.
//
// A moderation action writes one notice per affected member in its own
// transaction (connect_meeting_moderation_notices), numbered per user by a
// counter row taken under its row lock, so a user's revisions follow commit
// order. After the commit the action wakes the user's sockets (the T017 user
// wake-up, through the broker across replicas); the gateway's user pass
// (also run by the change detector, so a lost wake-up only delays a frame)
// reads the user's recent notices and sends each one newer than the socket
// has seen as
//
//	{"v":2,"type":"moderation","revision":n,"action":"muted",
//	 "meetingId":…,"occurrenceId":…,"callId":…}
//
// ids and an action only; the client re-reads its state over HTTP
// (GET …/moderation), which re-checks access. A notice is delivered only
// while the user may still join the room's calls (checked at delivery), and
// only for moderationNoticeWindow after it was written. A socket starts at
// the user's counter revision when it connects (realtime_stream.go), so it
// is never replayed notices written before it connected; its client reads
// the state. Old notices and settled provider operations are pruned by
// pruneMeetingModeration (the minute retention job).

const (
	moderationNoticeWindow = 2 * time.Minute
	moderationNoticeBatch  = 500
	// Notices are useless after the delivery window; settled provider
	// operations after a call. Both are kept a little longer for diagnosis.
	moderationNoticeRetention   = time.Hour
	meetingProviderOpRetention  = 24 * time.Hour
	meetingModerationPruneBatch = 500
)

type ConnectMeetingModerationNotice struct {
	ID             string    `gorm:"primaryKey;size:80"`
	CompanyID      string    `gorm:"size:80;not null;uniqueIndex:connect_meeting_moderation_notices_revision,priority:1;index:connect_meeting_moderation_notices_recent,priority:1"`
	UserID         string    `gorm:"size:80;not null;uniqueIndex:connect_meeting_moderation_notices_revision,priority:2"`
	Revision       int64     `gorm:"not null;uniqueIndex:connect_meeting_moderation_notices_revision,priority:3"`
	ConversationID string    `gorm:"size:80;not null"`
	MeetingID      string    `gorm:"size:80;not null"`
	OccurrenceID   string    `gorm:"size:80;not null"`
	CallID         string    `gorm:"size:80;not null;default:''"`
	Action         string    `gorm:"size:32;not null"`
	CreatedAt      time.Time `gorm:"not null;index:connect_meeting_moderation_notices_recent,priority:2"`
}

func (ConnectMeetingModerationNotice) TableName() string { return "connect_meeting_moderation_notices" }

type ConnectMeetingNoticeCounter struct {
	CompanyID string `gorm:"primaryKey;size:80"`
	UserID    string `gorm:"primaryKey;size:80"`
	Revision  int64  `gorm:"not null;default:0"`
}

func (ConnectMeetingNoticeCounter) TableName() string { return "connect_meeting_notice_counters" }

// queueModerationNotices writes one notice per user in the caller's
// transaction. Users are taken in id order, so concurrent actions lock the
// counter rows in one order.
func queueModerationNotices(tx *gorm.DB, companyID, conversationID string, users []string, meetingID, occurrenceID, callID, action string, now time.Time) error {
	unique := map[string]bool{}
	for _, u := range users {
		unique[u] = true
	}
	ordered := make([]string, 0, len(unique))
	for u := range unique {
		ordered = append(ordered, u)
	}
	sort.Strings(ordered)
	for _, user := range ordered {
		if e := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&ConnectMeetingNoticeCounter{CompanyID: companyID, UserID: user}).Error; e != nil {
			return e
		}
		var counter ConnectMeetingNoticeCounter
		if e := lockCommunicationRow(tx, "UPDATE").First(&counter, "company_id=? AND user_id=?", companyID, user).Error; e != nil {
			return e
		}
		counter.Revision++
		if e := tx.Model(&ConnectMeetingNoticeCounter{}).Where("company_id=? AND user_id=?", companyID, user).Update("revision", counter.Revision).Error; e != nil {
			return e
		}
		if e := tx.Create(&ConnectMeetingModerationNotice{ID: newID("mnot"), CompanyID: companyID, UserID: user, Revision: counter.Revision, ConversationID: conversationID,
			MeetingID: meetingID, OccurrenceID: occurrenceID, CallID: callID, Action: action, CreatedAt: now}).Error; e != nil {
			return e
		}
	}
	return nil
}

// deliverModerationNotices sends the users' new moderation notices to their
// sockets on this replica (called with the T017 user pass).
func (g *realtimeGateway) deliverModerationNotices(ctx context.Context, company string, users []string) {
	db := g.s.db.WithContext(context.WithoutCancel(ctx))
	since := time.Now().UTC().Add(-moderationNoticeWindow)
	byUser := map[string][]ConnectMeetingModerationNotice{}
	for _, chunk := range chunkStrings(users, moderationNoticeBatch) {
		var rows []ConnectMeetingModerationNotice
		if e := db.Where("company_id=? AND created_at>? AND user_id IN ?", company, since, chunk).Order("user_id,revision").Limit(moderationNoticeBatch).Find(&rows).Error; e != nil {
			if ctx.Err() == nil {
				slog.Warn("realtime moderation notices failed; retrying", "error", e)
			}
			return
		}
		for _, n := range rows {
			byUser[n.UserID] = append(byUser[n.UserID], n)
		}
	}
	if len(byUser) == 0 {
		return
	}
	// Which notices some socket has not seen yet (cheap, under the lock).
	pending := []ConnectMeetingModerationNotice{}
	g.mu.Lock()
	for user, list := range byUser {
		lowest := int64(-1)
		for _, c := range g.users[userKey{company, user}] {
			if lowest < 0 || c.moderationRevision < lowest {
				lowest = c.moderationRevision
			}
		}
		if lowest < 0 {
			continue
		}
		for _, n := range list {
			if n.Revision > lowest {
				pending = append(pending, n)
			}
		}
	}
	g.mu.Unlock()
	if len(pending) == 0 {
		return
	}
	// Re-check room access for those only (outside the gateway lock).
	allowed := map[string]bool{}
	for _, n := range pending {
		key := n.UserID + "|" + n.ConversationID
		if _, done := allowed[key]; done {
			continue
		}
		scope, e := conversationAccess(db, n.UserID, company, n.ConversationID)
		if e != nil {
			var refused *apiError
			if !errors.As(e, &refused) {
				return
			}
			allowed[key] = false
			continue
		}
		// A notice is about the person's place in the call: it follows call
		// access (as meetingRoleOf does), not mere read access to the room.
		allowed[key] = !scope.previewOnly() && scope.can(roomCall)
	}
	type queued struct {
		conn  *gatewayConn
		frame []byte
	}
	out := []queued{}
	g.mu.Lock()
	for _, n := range pending {
		for _, c := range g.users[userKey{company, n.UserID}] {
			if n.Revision <= c.moderationRevision {
				continue
			}
			c.moderationRevision = n.Revision
			if !allowed[n.UserID+"|"+n.ConversationID] {
				continue
			}
			out = append(out, queued{c, realtimeFrame(map[string]any{"type": "moderation", "revision": n.Revision, "action": n.Action, "meetingId": n.MeetingID, "occurrenceId": n.OccurrenceID, "callId": n.CallID})})
		}
	}
	g.mu.Unlock()
	for _, q := range out {
		g.enqueue(q.conn, gatewayFrame{data: q.frame})
	}
}

// pruneMeetingModeration deletes moderation notices older than
// moderationNoticeRetention and provider operations settled longer than
// meetingProviderOpRetention ago, a bounded batch of each per run (run with
// the minute retention job). Pending provider operations are never pruned.
func (s *Server) pruneMeetingModeration(ctx context.Context, now time.Time) (int, error) {
	db := s.db.WithContext(ctx)
	var ids []string
	if e := db.Model(&ConnectMeetingModerationNotice{}).Where("created_at<?", now.Add(-moderationNoticeRetention)).Order("created_at,id").Limit(meetingModerationPruneBatch).Pluck("id", &ids).Error; e != nil {
		return 0, e
	}
	count := 0
	if len(ids) > 0 {
		deleted := db.Where("id IN ?", ids).Delete(&ConnectMeetingModerationNotice{})
		if deleted.Error != nil {
			return 0, deleted.Error
		}
		count += int(deleted.RowsAffected)
	}
	var ops []ConnectMeetingProviderOp
	if e := db.Select("call_id", "identity", "revision").Where("done=? AND updated_at<?", true, now.Add(-meetingProviderOpRetention)).Order("updated_at,call_id,identity").Limit(meetingModerationPruneBatch).Find(&ops).Error; e != nil {
		return count, e
	}
	for _, op := range ops {
		// Only the settled revision: a newer one queued meanwhile stays.
		deleted := db.Where("call_id=? AND identity=? AND revision=? AND done=?", op.CallID, op.Identity, op.Revision, true).Delete(&ConnectMeetingProviderOp{})
		if deleted.Error != nil {
			return count, deleted.Error
		}
		count += int(deleted.RowsAffected)
	}
	return count, nil
}
