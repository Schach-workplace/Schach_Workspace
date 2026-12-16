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

// T039 SEAM (T043 early start): "change this participant's publish permission".
//
// This file is T039's meeting_provider.go (c2/t039 after 94fc162) with the
// same identifiers and behaviour, because T039 is not on T043's base. Only
// the table differs (connect_call_permission_ops, migration 99). At the merge
// with T039: delete this file and the marked table block of migration 99; T043
// then uses T039's enqueueProviderOp, RunMeetingProviderOps,
// participantProvider and ConnectMeetingProviderOp unchanged.
//
// Every change that alters what a participant may publish is written in the
// deciding transaction as a durable, leased provider operation (one row per
// call and provider identity, latest revision wins). RunMeetingProviderOps
// applies the rows through the CallParticipantProvider seam. Server-side
// enforcement does not wait for the provider: from the commit on, new call
// grants carry only the permitted sources and a token that asks for more is
// refused by the transport gateway.
//
// The seam has two implementations: the LiveKit server API (RoomService
// UpdateParticipant and RemoveParticipant), used only when calling is
// configured (LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET; never
// committed), and the recording fake in the tests.

// CallParticipantPermissions is what one participant may do in a call.
// Sources use the token vocabulary: microphone, camera, screen_share,
// screen_share_audio.
type CallParticipantPermissions struct {
	CanSubscribe      bool     `json:"canSubscribe"`
	CanPublish        bool     `json:"canPublish"`
	CanPublishData    bool     `json:"canPublishData"`
	CanPublishSources []string `json:"canPublishSources"`
}

// CallParticipantProvider changes a live participant at the call provider.
// Both operations are idempotent; a participant the provider does not know
// is a success (they already left).
type CallParticipantProvider interface {
	UpdateParticipantPermissions(ctx context.Context, callID, identity string, perms CallParticipantPermissions) error
	RemoveParticipant(ctx context.Context, callID, identity string) error
}

const (
	providerOpUpdate = "update_permissions"
	providerOpRemove = "remove_participant"
	// A provider permission change is retried until the provider confirms
	// (fail closed, like participant removal); overdue is reported once.
	meetingProviderOpOverdueAttempts = 20
	meetingProviderOpBatch           = 100
)

type ConnectMeetingProviderOp struct {
	CallID     string     `gorm:"primaryKey;size:80"`
	Identity   string     `gorm:"primaryKey;size:200"`
	CompanyID  string     `gorm:"size:80;not null"`
	Operation  string     `gorm:"size:24;not null;check:connect_call_permission_ops_operation_check,operation IN ('update_permissions','remove_participant')"`
	Sources    string     `gorm:"size:200;not null;default:''"`
	Revision   int64      `gorm:"not null;default:1"`
	Attempts   int        `gorm:"not null;default:0"`
	LeaseToken string     `gorm:"size:80;not null;default:''"`
	LeaseUntil *time.Time `gorm:"index:connect_call_permission_ops_pending,where:NOT done"`
	Done       bool       `gorm:"not null;default:false"`
	LastError  string     `gorm:"size:40;not null;default:''"`
	UpdatedAt  time.Time  `gorm:"not null"`
}

func (ConnectMeetingProviderOp) TableName() string { return "connect_call_permission_ops" }

// participantProvider is the seam in use: the injected one (tests), else the
// LiveKit server API when calling is configured, else none.
func (s *Server) participantProvider() CallParticipantProvider {
	if s.callParticipants != nil {
		return s.callParticipants
	}
	if s.callsConfigured() {
		return liveKitParticipantProvider{s: s}
	}
	return nil
}

// enqueueProviderOp records the latest wanted provider state for one
// identity in the caller's transaction. A newer revision is due at once: a
// retry backoff of the old revision is cleared, and an operation in flight
// releases its lease when it settles (RunMeetingProviderOps), so the new
// revision is applied on the next worker tick, not when the lease expires.
func enqueueProviderOp(tx *gorm.DB, companyID, callID, identity, operation string, sources []string, now time.Time) error {
	if callID == "" || identity == "" {
		return nil
	}
	encoded := strings.Join(sources, ",")
	return tx.Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "call_id"}, {Name: "identity"}},
		DoUpdates: clause.Assignments(map[string]any{
			"operation": operation, "sources": encoded, "revision": gorm.Expr("connect_call_permission_ops.revision + 1"),
			"done": false, "attempts": 0, "last_error": "", "updated_at": now,
			// Not leased: drop the backoff. Leased: the worker releases it.
			"lease_until": gorm.Expr("CASE WHEN connect_call_permission_ops.lease_token = '' THEN NULL ELSE connect_call_permission_ops.lease_until END"),
		}),
	}).Create(&ConnectMeetingProviderOp{CallID: callID, Identity: identity, CompanyID: companyID, Operation: operation, Sources: encoded, Revision: 1, UpdatedAt: now}).Error
}

// providerPermissions turns a source list into provider permissions:
// subscribe always, publish only the listed sources, never data or metadata.
func providerPermissions(sources []string) CallParticipantPermissions {
	list := append([]string{}, sources...)
	return CallParticipantPermissions{CanSubscribe: true, CanPublish: len(list) > 0, CanPublishData: false, CanPublishSources: list}
}

func decodeProviderSources(v string) []string {
	if v == "" {
		return []string{}
	}
	return strings.Split(v, ",")
}

// RunMeetingProviderOps applies due provider operations (T014 style: a
// bounded batch claimed with a lease, each item with its own deadline,
// failures back off and never block the batch; never dead-lettered).
func (s *Server) RunMeetingProviderOps(ctx context.Context) (int, error) {
	provider := s.participantProvider()
	if provider == nil {
		return 0, nil
	}
	token := newID("lease")
	now := time.Now().UTC()
	until := now.Add(time.Minute)
	ops := []ConnectMeetingProviderOp{}
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		q := tx.Where("done=? AND (lease_until IS NULL OR lease_until<?)", false, now).Order("updated_at,call_id,identity").Limit(meetingProviderOpBatch)
		if tx.Dialector.Name() == "postgres" {
			q = q.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		if e := q.Find(&ops).Error; e != nil {
			return e
		}
		for _, op := range ops {
			if e := tx.Model(&ConnectMeetingProviderOp{}).Where("call_id=? AND identity=? AND revision=?", op.CallID, op.Identity, op.Revision).
				Updates(map[string]any{"lease_token": token, "lease_until": until, "attempts": gorm.Expr("attempts+1")}).Error; e != nil {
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
	for _, op := range ops {
		// Stop before the lease could end during an apply: another worker
		// might then apply a newer revision first and this one overwrite it.
		if ctx.Err() != nil || time.Now().Add(communicationCallJobDeadline).After(until) {
			break
		}
		item, cancel := context.WithTimeout(ctx, communicationCallJobDeadline)
		var applied error
		if op.Operation == providerOpRemove {
			applied = provider.RemoveParticipant(item, op.CallID, op.Identity)
		} else {
			applied = provider.UpdateParticipantPermissions(item, op.CallID, op.Identity, providerPermissions(decodeProviderSources(op.Sources)))
		}
		cancel()
		finish, done := workerFinishContext(ctx)
		if applied != nil {
			failures = append(failures, applied)
			attempts := op.Attempts + 1
			class := workerErrorClass(applied, "provider")
			_ = s.settleProviderOp(finish, op, token, map[string]any{"lease_token": "", "last_error": class, "lease_until": time.Now().UTC().Add(workerRetryDelay(attempts, 2*time.Second, 10*time.Minute))})
			if attempts == meetingProviderOpOverdueAttempts {
				slog.Error("meeting provider operation overdue", "call", op.CallID, "operation", op.Operation, "attempts", attempts, "class", class)
			}
			done()
			continue
		}
		e := s.settleProviderOp(finish, op, token, map[string]any{"done": true, "lease_token": "", "lease_until": nil, "last_error": ""})
		done()
		if e != nil {
			failures = append(failures, e)
			continue
		}
		count++
	}
	// Claimed but not reached: due again at once, not when the lease ends.
	finish, done := workerFinishContext(ctx)
	defer done()
	if e := s.db.WithContext(finish).Model(&ConnectMeetingProviderOp{}).Where("lease_token=?", token).
		Updates(map[string]any{"lease_token": "", "lease_until": nil, "attempts": gorm.Expr("CASE WHEN attempts>0 THEN attempts-1 ELSE 0 END")}).Error; e != nil {
		failures = append(failures, e)
	}
	return count, errors.Join(failures...)
}

// settleProviderOp records the outcome of the claimed revision. When a newer
// revision was queued while it was in flight, that outcome is moot: the
// lease is released (no backoff) so the newer revision is due at once.
func (s *Server) settleProviderOp(ctx context.Context, op ConnectMeetingProviderOp, token string, outcome map[string]any) error {
	settled := s.db.WithContext(ctx).Model(&ConnectMeetingProviderOp{}).Where("call_id=? AND identity=? AND revision=? AND lease_token=?", op.CallID, op.Identity, op.Revision, token).Updates(outcome)
	if settled.Error != nil || settled.RowsAffected > 0 {
		return settled.Error
	}
	return s.db.WithContext(ctx).Model(&ConnectMeetingProviderOp{}).Where("call_id=? AND identity=? AND lease_token=? AND revision>?", op.CallID, op.Identity, token, op.Revision).
		Updates(map[string]any{"lease_token": "", "lease_until": nil}).Error
}

// --- LiveKit server API ------------------------------------------------------------

// liveKitParticipantProvider implements the seam with LiveKit's RoomService
// (Twirp, JSON). It signs a short server-only token with roomAdmin for the
// one room; credentials come from the server options only.
type liveKitParticipantProvider struct{ s *Server }

// liveKitSources maps token source names to LiveKit TrackSource enum names.
var liveKitSources = map[string]string{"microphone": "MICROPHONE", "camera": "CAMERA", "screen_share": "SCREEN_SHARE", "screen_share_audio": "SCREEN_SHARE_AUDIO"}

func (p liveKitParticipantProvider) room(ctx context.Context, callID string) (string, error) {
	var call CommunicationCall
	if e := p.s.db.WithContext(ctx).Select("id", "room").First(&call, "id=?", callID).Error; e != nil {
		return "", e
	}
	return call.Room, nil
}

func (p liveKitParticipantProvider) UpdateParticipantPermissions(ctx context.Context, callID, identity string, perms CallParticipantPermissions) error {
	room, e := p.room(ctx, callID)
	if e != nil {
		return e
	}
	sources := []string{}
	for _, source := range perms.CanPublishSources {
		if name, ok := liveKitSources[source]; ok {
			sources = append(sources, name)
		}
	}
	_, e = p.s.liveKitRoomService(ctx, "UpdateParticipant", map[string]any{"room": room, "identity": identity, "permission": map[string]any{
		"canSubscribe": perms.CanSubscribe, "canPublish": perms.CanPublish, "canPublishData": perms.CanPublishData,
		"canPublishSources": sources, "canUpdateMetadata": false,
	}})
	return e
}

func (p liveKitParticipantProvider) RemoveParticipant(ctx context.Context, callID, identity string) error {
	room, e := p.room(ctx, callID)
	if e != nil {
		return e
	}
	_, e = p.s.liveKitRoomService(ctx, "RemoveParticipant", map[string]any{"room": room, "identity": identity})
	return e
}
