package platform

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// ConnectCallStrayEgress is an egress in one of our rooms that no recording
// supervises (a second start, a lost answer, somebody else's tool). It is
// stopped until the provider reports it ended; until then nobody joins the
// call, because it may be capturing people who never agreed.
type ConnectCallStrayEgress struct {
	EgressID   string    `gorm:"primaryKey;size:120"`
	CompanyID  string    `gorm:"size:80;not null"`
	CallID     string    `gorm:"size:80;not null;index:connect_call_stray_egresses_call"`
	NotBefore  time.Time `gorm:"not null"`
	Attempts   int       `gorm:"not null;default:0"`
	LeaseUntil *time.Time
	LeaseToken string    `gorm:"size:80;not null;default:''"`
	Done       bool      `gorm:"not null;default:false"`
	LastError  string    `gorm:"size:40;not null;default:''"`
	CreatedAt  time.Time `gorm:"not null"`
}

func (ConnectCallStrayEgress) TableName() string { return "connect_call_stray_egresses" }

// queueStrayEgress records an unsupervised egress to stop. A known one that
// runs again is re-opened.
func queueStrayEgress(tx *gorm.DB, companyID, callID, egressID string, notBefore, now time.Time) error {
	return tx.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "egress_id"}},
		DoUpdates: clause.AssignmentColumns([]string{"done", "attempts"}),
	}).Create(&ConnectCallStrayEgress{EgressID: egressID, CompanyID: companyID, CallID: callID, NotBefore: notBefore, CreatedAt: now}).Error
}

// strayEgressRefusal holds the join gate while an unsupervised egress of the
// call has not been confirmed ended.
func strayEgressRefusal(tx *gorm.DB, companyID, callID string) error {
	var open int64
	if e := tx.Model(&ConnectCallStrayEgress{}).Where("company_id=? AND call_id=? AND done=? AND not_before<=?", companyID, callID, false, time.Now().UTC()).Count(&open).Error; e != nil {
		return e
	}
	if open > 0 {
		return &apiError{409, "recording_stopping", "A recording of this call is being stopped. Try again in a moment.", nil}
	}
	return nil
}

// recordingStartLease is how long a start may be in flight: an unknown
// egress seen meanwhile may be the one that start is about to report.
const recordingStartLease = recordingJobDeadline + 30*time.Second

// strayEgressSeen handles a provider event for an egress no recording owns.
func strayEgressSeen(tx *gorm.DB, call CommunicationCall, egressID string, now time.Time) error {
	notBefore := now
	rec, e := activeRecording(tx, call.CompanyID, call.ID, false)
	if e != nil {
		return e
	}
	if rec != nil && rec.State == recordingRequested && rec.EgressID == "" {
		notBefore = now.Add(recordingStartLease)
	}
	if e := queueStrayEgress(tx, call.CompanyID, call.ID, egressID, notBefore, now); e != nil {
		return e
	}
	return connectAudit(tx, call.CompanyID, "system", "call:"+call.ID, "connect_call_recording_stray", nil, map[string]any{"egressId": egressID})
}

// runStrayEgresses stops every due stray egress and settles those the
// provider reports as ended. It never gives up.
func (s *Server) runStrayEgresses(ctx context.Context) (int, error) {
	now := time.Now().UTC()
	var rows []ConnectCallStrayEgress
	token := newID("lease")
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		q := tx.Where("done=? AND not_before<=? AND (lease_until IS NULL OR lease_until<?)", false, now, now).Order("created_at,egress_id").Limit(recordingJobBatch)
		if tx.Dialector.Name() == "postgres" {
			q = q.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		if e := q.Find(&rows).Error; e != nil {
			return e
		}
		for _, row := range rows {
			if e := tx.Model(&ConnectCallStrayEgress{}).Where("egress_id=?", row.EgressID).Updates(map[string]any{"lease_token": token, "lease_until": now.Add(time.Minute), "attempts": row.Attempts + 1}).Error; e != nil {
				return e
			}
		}
		return nil
	})
	if e != nil {
		return 0, e
	}
	count := 0
	var failures []error
	for _, row := range rows {
		item, cancel := context.WithTimeout(ctx, recordingJobDeadline)
		e := s.stopStrayEgress(item, row)
		cancel()
		finish, done := workerFinishContext(ctx)
		columns := map[string]any{"lease_token": "", "lease_until": nil, "done": true, "last_error": ""}
		if e != nil {
			failures = append(failures, e)
			columns = map[string]any{"lease_token": "", "lease_until": time.Now().UTC().Add(workerRetryDelay(row.Attempts+1, 2*time.Second, 30*time.Second)), "last_error": workerErrorClass(e, "provider")}
			if row.Attempts+1 == communicationCallJobOverdueAttempts {
				slog.Error("stray egress stop overdue", "egress", row.EgressID, "call", row.CallID)
			}
		} else {
			count++
		}
		if e := s.db.WithContext(finish).Model(&ConnectCallStrayEgress{}).Where("egress_id=? AND lease_token=?", row.EgressID, token).Updates(columns).Error; e != nil {
			failures = append(failures, e)
		}
		done()
	}
	return count, errors.Join(failures...)
}

func (s *Server) stopStrayEgress(ctx context.Context, row ConnectCallStrayEgress) error {
	// A start that was in flight may own it by now: its recording's own
	// lifecycle stops it.
	var owned int64
	if e := s.db.WithContext(ctx).Model(&ConnectCallRecording{}).Where("egress_id=? AND state IN ?", row.EgressID, recordingActiveStates).Count(&owned).Error; e != nil || owned > 0 {
		return e
	}
	return s.stopEgressConfirmed(ctx, row.EgressID)
}

// errRecordingStillRunning: the provider has not confirmed the end yet.
var errRecordingStillRunning = errors.New("egress still running after its stop")

func egressEnded(state string) bool {
	return in(state, egressComplete, egressFailed, egressMissing)
}

// stopEgressConfirmed stops one egress and returns nil only when the
// provider says that it ended.
func (s *Server) stopEgressConfirmed(ctx context.Context, egressID string) error {
	egress := s.opts.RecordingEgress
	if egress == nil {
		return errRecordingUnavailable
	}
	if e := egress.Stop(ctx, egressID); e != nil {
		return e
	}
	status, e := egress.Status(ctx, egressID)
	if e != nil {
		return e
	}
	if !egressEnded(status.State) {
		return errRecordingStillRunning
	}
	return nil
}

// strayEgressEvent applies an egress_* webhook whose egress is unknown.
func (s *Server) strayEgressEvent(tx *gorm.DB, info liveKitEgressInfo, event string, now time.Time) (string, string, error) {
	if info.RoomName == "" {
		info.RoomName = info.RoomNameSnake
	}
	// Our own listening for captions and minutes is not a stray.
	if audio, ok := s.opts.CaptionAudio.(*liveKitCaptionAudio); ok && audio.owns(info) {
		return "caption_egress", "", nil
	}
	if strings.HasSuffix(event, "_ended") || egressEnded(info.status().State) || info.RoomName == "" || len(info.RoomName) > 120 {
		return "unknown_egress", "", nil
	}
	var call CommunicationCall
	if e := tx.First(&call, "room=?", info.RoomName).Error; e == gorm.ErrRecordNotFound {
		return "unknown_egress", "", nil
	} else if e != nil {
		return "", "", e
	}
	if e := lockCompanyReference(tx, call.CompanyID); e != nil {
		return "", "", e
	}
	return "stray_egress", call.ID, strayEgressSeen(tx, call, info.id(), now)
}
