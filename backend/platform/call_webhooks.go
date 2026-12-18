package platform

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// CommunicationProviderEvent is the replay-safe inbox for signed provider
// webhooks (T007.01). One row per provider event ID; redelivery is a no-op.
// Only routing identifiers and a body digest are kept, never participant data.
type CommunicationProviderEvent struct {
	Provider    string    `gorm:"primaryKey;size:40"`
	EventID     string    `gorm:"primaryKey;size:120"`
	Kind        string    `gorm:"size:60;not null"`
	Room        string    `gorm:"size:120;not null;default:''"`
	RoomSID     string    `gorm:"column:room_sid;size:80;not null;default:''"`
	CallID      string    `gorm:"size:80;not null;default:''"`
	BodySHA256  string    `gorm:"column:body_sha256;size:64;not null"`
	Outcome     string    `gorm:"size:40;not null;default:''"`
	ReceivedAt  time.Time `gorm:"not null"`
	ProcessedAt *time.Time
}

const (
	liveKitWebhookLimit  = 64 << 10
	liveKitWebhookLeeway = 60 // seconds of clock skew tolerated on nbf/exp
)

// providerInt accepts protojson int64 values, which arrive as JSON strings.
type providerInt int64

func (n *providerInt) UnmarshalJSON(data []byte) error {
	raw := strings.Trim(string(data), `"`)
	if raw == "" || raw == "null" {
		*n = 0
		return nil
	}
	v, e := strconv.ParseInt(raw, 10, 64)
	*n = providerInt(v)
	return e
}

type liveKitWebhookEvent struct {
	Event string `json:"event"`
	ID    string `json:"id"`
	// CreatedAt is the provider's event time (unix seconds); it orders
	// participant events of one device (T028).
	CreatedAt providerInt `json:"createdAt"`
	Room      *struct {
		SID             string      `json:"sid"`
		Name            string      `json:"name"`
		NumParticipants providerInt `json:"numParticipants"`
		CreationTime    providerInt `json:"creationTime"`
		CreationTimeMs  providerInt `json:"creationTimeMs"`
	} `json:"room"`
	// Participant names the provider participant of participant_* events;
	// its identity is the Schach grant identity (opaque, see call_identity.go).
	// SID is the provider participant session (a full reconnect with the same
	// identity is a new session); JoinedAt/JoinedAtMs its join time.
	Participant *struct {
		Identity   string      `json:"identity"`
		SID        string      `json:"sid"`
		JoinedAt   providerInt `json:"joinedAt"`
		JoinedAtMs providerInt `json:"joinedAtMs"`
	} `json:"participant"`
}

func webhookUnauthorized() error {
	return &apiError{401, "unauthenticated", "Webhook signature is not valid.", nil}
}

// verifyLiveKitWebhook applies LiveKit's webhook scheme: the Authorization
// header carries an HS256 JWT issued by the API key and signed with the API
// secret, whose sha256 claim is the base64 SHA-256 digest of the exact body.
func verifyLiveKitWebhook(header string, body []byte, key, secret string, now time.Time) error {
	token := strings.TrimSpace(header)
	if len(token) > 7 && strings.EqualFold(token[:7], "Bearer ") {
		token = strings.TrimSpace(token[7:])
	}
	payload, valid := verifyHS256(token, secret)
	if !valid {
		return webhookUnauthorized()
	}
	var claims struct {
		Issuer    string `json:"iss"`
		NotBefore int64  `json:"nbf"`
		Expires   int64  `json:"exp"`
		Sha256    string `json:"sha256"`
	}
	if json.Unmarshal(payload, &claims) != nil || claims.Issuer != key || claims.Sha256 == "" || claims.Expires == 0 ||
		claims.Expires+liveKitWebhookLeeway < now.Unix() || claims.NotBefore-liveKitWebhookLeeway > now.Unix() {
		return webhookUnauthorized()
	}
	sum := sha256.Sum256(body)
	if subtle.ConstantTimeCompare([]byte(claims.Sha256), []byte(base64.StdEncoding.EncodeToString(sum[:]))) != 1 {
		return webhookUnauthorized()
	}
	return nil
}

// liveKitWebhook is the provider-facing inbox. It accepts no session or
// company input: the signature is the only credential, and the call is found
// by its opaque provider room name. Fails closed when calling is unconfigured.
func (s *Server) liveKitWebhook(w http.ResponseWriter, r *http.Request) error {
	if !s.callsConfigured() {
		return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
	}
	body, e := io.ReadAll(io.LimitReader(r.Body, liveKitWebhookLimit+1))
	if e != nil {
		return webhookUnauthorized()
	}
	if len(body) > liveKitWebhookLimit {
		return &apiError{413, "too_large", "Webhook body is too large.", nil}
	}
	now := time.Now().UTC()
	if e := verifyLiveKitWebhook(r.Header.Get("Authorization"), body, s.opts.LiveKitAPIKey, s.opts.LiveKitAPISecret, now); e != nil {
		return e
	}
	var event liveKitWebhookEvent
	if json.Unmarshal(body, &event) != nil || !clean(event.ID, 120) || !clean(event.Event, 60) ||
		event.Room != nil && (len(event.Room.Name) > 120 || len(event.Room.SID) > 80) ||
		event.Participant != nil && len(event.Participant.Identity) > 180 {
		return invalid("Webhook event is malformed.")
	}
	sum := sha256.Sum256(body)
	record := CommunicationProviderEvent{Provider: "livekit", EventID: event.ID, Kind: event.Event, BodySHA256: hex.EncodeToString(sum[:]), ReceivedAt: now}
	if event.Room != nil {
		record.Room, record.RoomSID = event.Room.Name, event.Room.SID
	}
	duplicate := false
	e = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		created := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&record)
		if created.Error != nil {
			return created.Error
		}
		if created.RowsAffected == 0 {
			duplicate = true
			return nil
		}
		outcome, callID, e := "", "", error(nil)
		if strings.HasPrefix(event.Event, "egress_") {
			// T044: recorder egress status for its recording.
			outcome, callID, e = s.applyEgressWebhook(tx, body, event.Event, now)
		} else {
			outcome, callID, e = applyLiveKitEvent(tx, event, now)
		}
		if e != nil {
			return e
		}
		return tx.Model(&CommunicationProviderEvent{}).Where("provider=? AND event_id=?", record.Provider, record.EventID).
			Updates(map[string]any{"outcome": outcome, "call_id": callID, "processed_at": now}).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true, "duplicate": duplicate})
}

// applyLiveKitEvent maps a verified provider event onto the call that owns the
// room. Events only track the room generation and start or cancel the
// reconnect grace; ending a call always requires RunCallOccupancy to confirm
// the room is still empty with the provider after the grace.
func applyLiveKitEvent(tx *gorm.DB, event liveKitWebhookEvent, now time.Time) (string, string, error) {
	if !in(event.Event, "room_started", "room_finished", "participant_joined", "participant_left", "participant_connection_aborted") || event.Room == nil || event.Room.Name == "" {
		return "ignored", "", nil
	}
	var found CommunicationCall
	if e := tx.First(&found, "room=?", event.Room.Name).Error; e == gorm.ErrRecordNotFound {
		return "unknown_room", "", nil
	} else if e != nil {
		return "", "", e
	}
	var conv Conversation
	if e := lockCommunicationRow(tx, "UPDATE").First(&conv, "company_id=? AND id=?", found.CompanyID, found.ConversationID).Error; e != nil {
		return "", "", e
	}
	var call CommunicationCall
	if e := lockCommunicationRow(tx, "UPDATE").First(&call, "id=?", found.ID).Error; e != nil {
		return "", "", e
	}
	if call.State != "active" {
		return "inactive_call", call.ID, nil
	}
	if event.Room.SID == "" {
		return "ignored", call.ID, nil
	}
	created := int64(event.Room.CreationTimeMs)
	if created == 0 {
		created = int64(event.Room.CreationTime) * 1000
	}
	updates := map[string]any{}
	if event.Room.SID != call.ProviderRoomSID {
		// Only a strictly newer room instance becomes the current generation;
		// late or redelivered events from an older instance change nothing.
		if call.ProviderRoomSID != "" && created <= call.ProviderRoomCreatedMs {
			return "stale_generation", call.ID, nil
		}
		updates["provider_room_sid"] = event.Room.SID
		updates["provider_room_created_ms"] = created
		updates["provider_generation"] = call.ProviderGeneration + 1
		updates["empty_since"] = nil
		call.EmptySince = nil
	}
	switch event.Event {
	case "room_started", "participant_joined":
		updates["empty_since"] = nil
	default:
		if event.Event == "room_finished" || event.Room.NumParticipants == 0 {
			if call.EmptySince == nil {
				updates["empty_since"] = now
			}
			// Ask the provider promptly; the event alone never ends the call.
			updates["occupancy_checked_at"] = nil
		}
	}
	if e := applyLiveKitParticipant(tx, conv, &call, event, now); e != nil {
		return "", "", e
	}
	if len(updates) == 0 {
		return "applied", call.ID, nil
	}
	return "applied", call.ID, tx.Model(&call).Updates(updates).Error
}

// updateParticipantColumns writes bookkeeping columns without touching
// updated_at (the age of the participant's state).
func updateParticipantColumns(tx *gorm.DB, p CommunicationCallParticipant, columns map[string]any) error {
	if len(columns) == 0 {
		return nil
	}
	return tx.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", p.CallID, p.UserID).UpdateColumns(columns).Error
}

// applyLiveKitParticipant maps a participant_* event of the current room
// generation onto the reserved device that owns the grant identity (T028.03).
// A provider join is signaling only, never media. A provider leave is a
// reconnect, never an end: the expiry sweeper (after the reconnect grace) and
// the occupancy reconciliation decide that.
//
// Only the device's current transport counts: an event for a grant that is no
// longer active (superseded by a newer token of the same device, taken over,
// revoked) or that belongs to another device is ignored, and so is an event
// older than the last applied provider event of the participant. Duplicates
// are no-ops because the transitions are idempotent.
//
// A full reconnect keeps the grant identity but opens a new provider session
// (sid), and provider event times have second resolution. So sessions are
// ordered by their join time, and event times only within one session: an
// event of an older session is ignored (a join does not signal, a leave does
// not move), and a newer session's join or leave replaces the current
// session whatever its event time. When the previous session's leave had
// moved a media-active device to reconnecting, the newer session's join
// restores it. A leave of the current session stamped within
// callProviderClockSkew before the last client report is held back (the
// client is fresher evidence) but arms the reconnect check. Ignored events
// record nothing; bookkeeping never touches updated_at.
func applyLiveKitParticipant(tx *gorm.DB, conv Conversation, call *CommunicationCall, event liveKitWebhookEvent, now time.Time) error {
	if event.Participant == nil || event.Participant.Identity == "" || !in(event.Event, "participant_joined", "participant_left", "participant_connection_aborted") {
		return nil
	}
	var grant CommunicationCallGrant
	if e := tx.First(&grant, "company_id=? AND call_id=? AND identity=? AND active=?", call.CompanyID, call.ID, event.Participant.Identity, true).Error; e == gorm.ErrRecordNotFound {
		return nil
	} else if e != nil {
		return e
	}
	var p CommunicationCallParticipant
	if e := lockCommunicationRow(tx, "UPDATE").First(&p, "call_id=? AND user_id=?", call.ID, grant.UserID).Error; e == gorm.ErrRecordNotFound {
		return nil
	} else if e != nil {
		return e
	}
	// T033: an event of a renewed or handed-off grant (closed, or from an
	// older device epoch) never moves the device that holds the call now, and
	// never touches its provider session bookkeeping.
	if !grant.Active || !callGrantCurrent(p, grant) || !in(p.State, liveParticipantStates...) {
		return nil
	}
	at := max(int64(event.CreatedAt), 0)
	sid := event.Participant.SID
	if len(sid) > 80 {
		return nil // not a provider session id: never stored, never fences
	}
	joined := int64(event.Participant.JoinedAtMs)
	if joined <= 0 {
		joined = int64(event.Participant.JoinedAt) * 1000
	}
	joined = max(joined, 0)
	columns := map[string]any{}
	switched := false
	switch {
	case sid == p.ProviderSID:
		// The current session (or, while no session id is known, the
		// session-less stream): ordered by the provider event time.
		if at < p.ProviderEventAt {
			return nil
		}
	case sid == "" || !newerProviderSession(p, joined, at):
		// An event without a session id once a session is known, or of an
		// older session: ignored, and nothing is recorded.
		return nil
	default:
		// A newer session replaces the current one; event times are ordered
		// within a session only.
		switched = true
		p.ProviderSID, p.ProviderJoinedMs, p.ProviderEventAt = sid, joined, 0
		columns["provider_sid"], columns["provider_joined_ms"] = sid, joined
	}
	if event.Event == "participant_joined" {
		p.ProviderEventAt, columns["provider_event_at"] = at, at
		if p.ProviderLeftAt != nil {
			p.ProviderLeftAt, columns["provider_left_at"] = nil, nil
		}
		if e := updateParticipantColumns(tx, p, columns); e != nil {
			return e
		}
		if switched && p.State == participantReconnecting && p.Reason == "provider_left" && p.ProviderLeftFrom == participantMediaActive {
			// The leave of the previous session and this join are one
			// provider-side session handover of a device whose client had
			// media and has not reported trouble since: restore it.
			moved, e := moveParticipant(tx, &p, participantMediaActive, "", "provider_rejoined", "provider", now)
			if e != nil || !moved {
				return e
			}
			// T033.04: media is back on this reservation.
			if e := noteCallResumed(tx, *call, p, now); e != nil {
				return e
			}
			return settleProviderChange(tx, conv, call, now)
		}
		_, e := recordSignaling(tx, &p, "", "provider", now)
		return e
	}
	if !switched && p.ClientReportAt != nil {
		reported := p.ClientReportAt.Unix()
		if at <= reported && reported-at <= int64(callProviderClockSkew/time.Second) {
			// The client reported in the same moment (within the clock skew
			// bound): hold the leave back, but arm the reconnect check, so a
			// genuine leave still ends the participation after the grace
			// unless a client report or a provider join follows.
			if p.ProviderLeftAt == nil {
				columns["provider_left_at"] = now
			}
			return updateParticipantColumns(tx, p, columns)
		}
	}
	p.ProviderEventAt, columns["provider_event_at"] = at, at
	if e := updateParticipantColumns(tx, p, columns); e != nil {
		return e
	}
	previous := p.ProviderLeftFrom
	p.ProviderLeftFrom = p.State
	moved, e := moveParticipant(tx, &p, participantReconnecting, "", "provider_left", "provider", now)
	if e != nil || !moved {
		p.ProviderLeftFrom = previous
		return e
	}
	return settleProviderChange(tx, conv, call, now)
}

// newerProviderSession orders a provider session against the participant's
// current one by join time (joinedAtMs, else joinedAt in seconds). Without
// join times on both sides, or with equal ones, it falls back to the provider
// event time: a session seen at or after the current session's last event is
// taken as newer (arrival order within a second).
func newerProviderSession(p CommunicationCallParticipant, joined, at int64) bool {
	if p.ProviderSID == "" {
		return true
	}
	if joined > 0 && p.ProviderJoinedMs > 0 && joined != p.ProviderJoinedMs {
		return joined > p.ProviderJoinedMs
	}
	return at >= p.ProviderEventAt
}

// settleProviderChange settles the call phase after a provider-driven
// participant change; a provider event never ends the call.
func settleProviderChange(tx *gorm.DB, conv Conversation, call *CommunicationCall, now time.Time) error {
	scope := &conversationScope{CompanyID: call.CompanyID, Conversation: conv}
	kind, e := settleCallPhase(tx, scope, call, false, "provider", now)
	if e != nil || kind == "" {
		return e
	}
	return appendCommunicationEventWithCall(tx, scope, kind, "", 0, call.ID)
}
