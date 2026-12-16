package platform

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"time"
)

// Connect 2.0 T016.01/.04: signed replay cursors.
//
// A cursor is opaque to clients: "c2.<payload>.<mac>", where payload is the
// base64url JSON of replayCursorClaims and mac is HMAC-SHA256 under a
// server-side key over "c2.<payload>". The claims bind the cursor to the
// company, user, session (device), room, room membership epoch, room policy
// version and history window, company access epoch, cursor kind, position and
// issue time. Authorization never comes from the cursor: every request is
// authorized first by the same fail-closed read boundary as any room read, and
// the cursor is then checked against that fresh authorization. Any mismatch,
// expiry or gap is answered with 409 refetch_required plus a reason and
// "snapshotRequired": true, and never with data. The client then loads a full
// authorized snapshot.
const (
	replayCursorPrefix     = "c2"
	replayCursorVersion    = 2
	replayCursorMaxLen     = 2048
	replayClockSkew        = 5 * time.Minute
	defaultReplayCursorTTL = 24 * time.Hour
	// replayMaxEvents bounds how far behind an events cursor may be. Beyond
	// it a snapshot (one page) is cheaper than replaying the gap.
	replayMaxEvents = 1000
	// replayPageSize is the number of events per replay page.
	replayPageSize = 100
	// replayBatchRooms bounds one multi-room replay request.
	replayBatchRooms = 20
)

// replaySourceKinds are the event kinds whose message row is resolved
// (batched) with a replay page.
var replaySourceKinds = []string{"message_created", "message_edited", "message_removed", "content_expired"}

// Rejection reasons (the "reason" field of a 409 refetch_required).
const (
	replayCursorInvalid    = "cursor_invalid"         // malformed, unsigned (pre-T016), foreign key or tampered
	replayCursorScope      = "cursor_scope"           // another company, user, room or cursor kind
	replayCursorSession    = "cursor_session"         // another session or device of the same user
	replayAccessChanged    = "access_changed"         // company access epoch changed
	replayMembershipChange = "membership_changed"     // room epoch changed (left and rejoined)
	replayPolicyChanged    = "policy_changed"         // room version or history window changed
	replayCursorExpired    = "cursor_expired"         // older than the TTL (or issued in the future)
	replayHistoryGap       = "history_gap"            // position the server cannot account for
	replayWindowExceeded   = "replay_window_exceeded" // more than replayMaxEvents behind
	replayCursorMissing    = "cursor_missing"         // batch replay without a cursor
)

type replayCursorClaims struct {
	Version      int    `json:"v"`
	Company      string `json:"c"`
	User         string `json:"u"`
	Session      string `json:"s"`
	Conversation string `json:"r"`
	Epoch        int64  `json:"e"`
	Policy       int64  `json:"p"`
	History      int64  `json:"h"`
	Access       int64  `json:"a"`
	Kind         string `json:"k"`
	Position     int64  `json:"n"`
	// Key breaks ties at Position for keysets ordered by two columns (T022
	// thread list: activity sequence, then root id). Empty elsewhere.
	Key string `json:"x,omitempty"`
	Issued       int64  `json:"t"`
}

// replayRejection is a definitive "snapshot required" answer. It renders as
// 409 refetch_required, which every client build already treats as "reload
// authorized history"; the reason is additive.
type replayRejection struct{ Reason string }

const replayRejectionMessage = "Your replay position is no longer valid. Load the current authorized history again."

func (r *replayRejection) Error() string { return replayRejectionMessage }

func (r *replayRejection) As(target any) bool {
	if p, ok := target.(**apiError); ok {
		*p = &apiError{409, "refetch_required", replayRejectionMessage, nil}
		return true
	}
	return false
}

// deriveReplayKey separates the replay-cursor key from the configured secret
// it is derived from.
func deriveReplayKey(master []byte) []byte {
	mac := hmac.New(sha256.New, master)
	mac.Write([]byte("schach connect replay cursor v2"))
	return mac.Sum(nil)
}

// replayKeyFormat is how every replay-key error describes a valid key.
const replayKeyFormat = "CONNECT_REPLAY_CURSOR_KEY must be at least 64 hexadecimal characters (32 bytes, e.g. from `openssl rand -hex 32`), the same value on every replica"

// initReplayKey chooses the signing key: CONNECT_REPLAY_CURSOR_KEY, else the
// configured MFA encryption key (domain-separated), else a random per-process
// key. A per-process key is allowed only on a single-node development or test
// server: with replicas (a Redis broker or Redis publishing) or in production,
// every hop to another replica would reject the cursor, so the server refuses
// to start instead (fail closed).
func (s *Server) initReplayKey() error {
	switch {
	case len(s.opts.ReplayCursorKey) > 0:
		if len(s.opts.ReplayCursorKey) < 32 {
			return fmt.Errorf("%s; the configured key is shorter", replayKeyFormat)
		}
		s.replayKey = deriveReplayKey(s.opts.ReplayCursorKey)
	case len(s.opts.MFAEncryptionKey) == 32:
		s.replayKey = deriveReplayKey(s.opts.MFAEncryptionKey)
	case s.opts.Production || s.opts.Realtime.Broker == realtimeBrokerRedis || s.opts.Realtime.RedisAddr != "":
		return fmt.Errorf("%s. It is required with a Redis broker (CONNECT_REALTIME_BROKER / CONNECT_REDIS_URL) or ENVIRONMENT=production; alternatively set MFA_ENCRYPTION_KEY, from which it is derived", replayKeyFormat)
	default:
		master := make([]byte, 32)
		if _, e := rand.Read(master); e != nil {
			return fmt.Errorf("initialize replay cursor key: %w", e)
		}
		s.replayKey = deriveReplayKey(master)
	}
	if s.opts.ReplayCursorTTL != 0 && (s.opts.ReplayCursorTTL < time.Minute || s.opts.ReplayCursorTTL > 7*24*time.Hour) {
		return fmt.Errorf("ReplayCursorTTL must be 1 minute–7 days")
	}
	return nil
}

// configureReplayCursor reads CONNECT_REPLAY_CURSOR_KEY (hex, at least 32
// bytes; the same value on every replica) and CONNECT_REPLAY_CURSOR_TTL_MINUTES.
func configureReplayCursor(options *Options) error {
	if raw := strings.TrimSpace(os.Getenv("CONNECT_REPLAY_CURSOR_KEY")); raw != "" {
		b, e := hex.DecodeString(raw)
		if e != nil || len(b) < 32 {
			return invalid(replayKeyFormat + "; replace the current value (it is not hexadecimal or too short).")
		}
		options.ReplayCursorKey = b
	} else if len(options.MFAEncryptionKey) != 32 {
		slog.Warn("CONNECT_REPLAY_CURSOR_KEY is not set; replay cursors use a per-process key (single-node development only; production and Redis deployments refuse to start)")
	}
	if raw := strings.TrimSpace(os.Getenv("CONNECT_REPLAY_CURSOR_TTL_MINUTES")); raw != "" {
		n, e := strconv.Atoi(raw)
		if e != nil || n < 1 || n > 7*24*60 {
			return invalid("CONNECT_REPLAY_CURSOR_TTL_MINUTES must be between 1 and 10080")
		}
		options.ReplayCursorTTL = time.Duration(n) * time.Minute
	}
	return nil
}

func (s *Server) replayTTL() time.Duration {
	if s.opts.ReplayCursorTTL > 0 {
		return s.opts.ReplayCursorTTL
	}
	return defaultReplayCursorTTL
}

// sessionTag identifies the session without revealing its token hash.
func (s *Server) sessionTag(hash string) string {
	if hash == "" {
		return ""
	}
	mac := hmac.New(sha256.New, s.replayKey)
	mac.Write([]byte("session\x00" + hash))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil)[:12])
}

func (s *Server) replayMAC(payload string) string {
	mac := hmac.New(sha256.New, s.replayKey)
	mac.Write([]byte(replayCursorPrefix + "." + payload))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (s *Server) signReplayCursor(c replayCursorClaims) string {
	b, _ := json.Marshal(c)
	payload := base64.RawURLEncoding.EncodeToString(b)
	return replayCursorPrefix + "." + payload + "." + s.replayMAC(payload)
}

// makeCommunicationCursor signs a position of the given kind ("messages",
// "events" or "thread:<root>") for the authorized scope.
func (s *Server) makeCommunicationCursor(a *conversationScope, position int64, kind string) string {
	return s.signReplayCursor(replayCursorClaims{
		Version: replayCursorVersion, Company: a.CompanyID, User: a.UserID, Session: s.sessionTag(a.sessionHash),
		Conversation: a.Conversation.ID, Epoch: a.Epoch, Policy: a.Version, History: a.HistoryFromSequence,
		Access: a.AccessEpoch, Kind: kind, Position: position, Issued: time.Now().Unix(),
	})
}

// parseCommunicationCursor verifies a cursor against the scope that was just
// authorized for this request and returns its position (0 for no cursor).
func (s *Server) parseCommunicationCursor(a *conversationScope, raw, kind string) (int64, error) {
	position, _, e := s.parseCommunicationCursorKey(a, raw, kind)
	return position, e
}

// makeCommunicationCursorKey is makeCommunicationCursor with a tie-break key.
func (s *Server) makeCommunicationCursorKey(a *conversationScope, position int64, key, kind string) string {
	return s.signReplayCursor(replayCursorClaims{
		Version: replayCursorVersion, Company: a.CompanyID, User: a.UserID, Session: s.sessionTag(a.sessionHash),
		Conversation: a.Conversation.ID, Epoch: a.Epoch, Policy: a.Version, History: a.HistoryFromSequence,
		Access: a.AccessEpoch, Kind: kind, Position: position, Key: key, Issued: time.Now().Unix(),
	})
}

// parseCommunicationCursorKey verifies a cursor like parseCommunicationCursor
// and also returns its tie-break key.
func (s *Server) parseCommunicationCursorKey(a *conversationScope, raw, kind string) (int64, string, error) {
	if raw == "" {
		return 0, "", nil
	}
	reject := func(reason string) (int64, string, error) { return 0, "", &replayRejection{reason} }
	if len(raw) > replayCursorMaxLen {
		return 0, "", invalid("Invalid communication cursor.")
	}
	parts := strings.Split(raw, ".")
	if len(parts) != 3 || parts[0] != replayCursorPrefix {
		// The unsigned pre-T016 format (base64url JSON) may still be held by
		// running clients: tell them to reload. Anything else is malformed.
		var legacy map[string]any
		if b, e := base64.RawURLEncoding.DecodeString(raw); e == nil && json.Unmarshal(b, &legacy) == nil {
			return reject(replayCursorInvalid)
		}
		return 0, "", invalid("Invalid communication cursor.")
	}
	if !hmac.Equal([]byte(s.replayMAC(parts[1])), []byte(parts[2])) {
		return reject(replayCursorInvalid)
	}
	b, e := base64.RawURLEncoding.DecodeString(parts[1])
	var c replayCursorClaims
	if e != nil || json.Unmarshal(b, &c) != nil || c.Version != replayCursorVersion {
		return reject(replayCursorInvalid)
	}
	switch {
	case c.Company != a.CompanyID || c.User != a.UserID:
		return reject(replayCursorScope)
	case a.sessionHash == "" || c.Session != s.sessionTag(a.sessionHash):
		return reject(replayCursorSession)
	case c.Conversation != a.Conversation.ID || c.Kind != kind:
		return reject(replayCursorScope)
	case c.Access != a.AccessEpoch:
		return reject(replayAccessChanged)
	case c.Epoch != a.Epoch:
		return reject(replayMembershipChange)
	case c.Policy != a.Version || c.History != a.HistoryFromSequence:
		return reject(replayPolicyChanged)
	}
	now, issued := time.Now(), time.Unix(c.Issued, 0)
	if now.Sub(issued) > s.replayTTL() || issued.After(now.Add(replayClockSkew)) {
		return reject(replayCursorExpired)
	}
	if c.Position < 0 {
		return reject(replayCursorInvalid)
	}
	return c.Position, c.Key, nil
}
