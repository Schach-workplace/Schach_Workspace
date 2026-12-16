package platform

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T039.04: applying moderation to the call provider.
//
// Every moderation change that alters what a participant may publish, and
// every removal, is written in the moderation transaction as a durable,
// leased provider operation (connect_meeting_provider_ops, one row per call
// and provider identity, latest wins). RunMeetingProviderOps applies the rows
// through the CallParticipantProvider seam. Server-side enforcement does not
// wait for the provider: from the commit on, new call grants carry only the
// permitted sources, a removed person gets no grant and their transport is
// closed by the per-second grant check.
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
	Operation  string     `gorm:"size:24;not null;check:connect_meeting_provider_ops_operation_check,operation IN ('update_permissions','remove_participant')"`
	Sources    string     `gorm:"size:200;not null;default:''"`
	Revision   int64      `gorm:"not null;default:1"`
	Attempts   int        `gorm:"not null;default:0"`
	LeaseToken string     `gorm:"size:80;not null;default:''"`
	LeaseUntil *time.Time `gorm:"index:connect_meeting_provider_ops_pending,where:NOT done"`
	Done       bool       `gorm:"not null;default:false"`
	LastError  string     `gorm:"size:40;not null;default:''"`
	UpdatedAt  time.Time  `gorm:"not null"`
}

func (ConnectMeetingProviderOp) TableName() string { return "connect_meeting_provider_ops" }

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
// identity in the caller's transaction. A newer revision supersedes an
// operation in flight (it is applied again when its lease ends).
func enqueueProviderOp(tx *gorm.DB, companyID, callID, identity, operation string, sources []string, now time.Time) error {
	if callID == "" || identity == "" {
		return nil
	}
	encoded := strings.Join(sources, ",")
	return tx.Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "call_id"}, {Name: "identity"}},
		DoUpdates: clause.Assignments(map[string]any{
			"operation": operation, "sources": encoded, "revision": gorm.Expr("connect_meeting_provider_ops.revision + 1"),
			"done": false, "attempts": 0, "last_error": "", "updated_at": now,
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
		if ctx.Err() != nil {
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
		// Only the claimed revision is settled: a newer one stays pending.
		q := s.db.WithContext(finish).Model(&ConnectMeetingProviderOp{}).Where("call_id=? AND identity=? AND revision=? AND lease_token=?", op.CallID, op.Identity, op.Revision, token)
		if applied != nil {
			failures = append(failures, applied)
			attempts := op.Attempts + 1
			class := workerErrorClass(applied, "provider")
			_ = q.Updates(map[string]any{"lease_token": "", "last_error": class, "lease_until": time.Now().UTC().Add(workerRetryDelay(attempts, 2*time.Second, 10*time.Minute))}).Error
			if attempts == meetingProviderOpOverdueAttempts {
				slog.Error("meeting provider operation overdue", "call", op.CallID, "operation", op.Operation, "attempts", attempts, "class", class)
			}
			done()
			continue
		}
		e := q.Updates(map[string]any{"done": true, "lease_token": "", "lease_until": nil, "last_error": ""}).Error
		done()
		if e != nil {
			failures = append(failures, e)
			continue
		}
		count++
	}
	return count, errors.Join(failures...)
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
	return p.s.liveKitTwirp(ctx, "UpdateParticipant", room, map[string]any{"room": room, "identity": identity, "permission": map[string]any{
		"canSubscribe": perms.CanSubscribe, "canPublish": perms.CanPublish, "canPublishData": perms.CanPublishData,
		"canPublishSources": sources, "canUpdateMetadata": false,
	}})
}

func (p liveKitParticipantProvider) RemoveParticipant(ctx context.Context, callID, identity string) error {
	room, e := p.room(ctx, callID)
	if e != nil {
		return e
	}
	return p.s.liveKitTwirp(ctx, "RemoveParticipant", room, map[string]any{"room": room, "identity": identity})
}

// liveKitTwirp calls one RoomService participant operation. A provider
// not_found (room or participant gone) is a success.
func (s *Server) liveKitTwirp(ctx context.Context, operation, room string, body map[string]any) error {
	if operation != "UpdateParticipant" && operation != "RemoveParticipant" {
		return errors.New("unsupported call provider operation")
	}
	target, e := url.Parse(s.opts.LiveKitURL)
	if e != nil {
		return e
	}
	target.Path = "/twirp/livekit.RoomService/" + operation
	token, e := signCallToken(liveKitClaims{Issuer: s.opts.LiveKitAPIKey, Subject: "schach-server", NotBefore: time.Now().Unix() - 1, Expires: time.Now().Unix() + 60, Video: map[string]any{"room": room, "roomAdmin": true}}, s.opts.LiveKitAPISecret)
	if e != nil {
		return e
	}
	data, e := json.Marshal(body)
	if e != nil {
		return e
	}
	request, e := http.NewRequestWithContext(ctx, "POST", target.String(), strings.NewReader(string(data)))
	if e != nil {
		return e
	}
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("Content-Type", "application/json")
	response, e := (&http.Client{Timeout: 10 * time.Second}).Do(request)
	if e != nil {
		return e
	}
	defer response.Body.Close()
	answer, _ := io.ReadAll(io.LimitReader(response.Body, 1<<16))
	if response.StatusCode == 404 {
		var failure struct {
			Code string `json:"code"`
		}
		if json.Unmarshal(answer, &failure) == nil && failure.Code == "not_found" {
			return nil
		}
	}
	if response.StatusCode/100 != 2 {
		// A fixed message: the provider's body can echo request details.
		return errors.New("call provider refused " + operation)
	}
	return nil
}
