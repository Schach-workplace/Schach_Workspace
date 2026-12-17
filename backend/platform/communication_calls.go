package platform

import (
	"context"
	"database/sql"
	"gorm.io/gorm"
	"log"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"sync/atomic"
	"time"
)

type CommunicationCall struct {
	ID             string `json:"id" gorm:"primaryKey;size:80"`
	CompanyID      string `json:"-" gorm:"index;uniqueIndex:call_retry"`
	ConversationID string `json:"conversationId"`
	CreatedBy      string `json:"createdBy" gorm:"uniqueIndex:call_retry"`
	RetryKey       string `json:"-" gorm:"uniqueIndex:call_retry"`
	Kind           string `json:"kind"`
	Room           string `json:"-"`
	State          string `json:"state"`
	Version        int64  `json:"version"`
	CreatedAt      string `json:"createdAt"`
	EndedAt        string `json:"endedAt"`
	// The provider can materialise one room name more than once. Each newer
	// room SID is a new generation, so events or occupancy for an older room
	// instance can never end or alter the current call (T007.02).
	ProviderRoomSID       string `json:"-" gorm:"column:provider_room_sid;size:80;not null;default:'';uniqueIndex:communication_calls_provider_room_sid,where:provider_room_sid <> ''"`
	ProviderRoomCreatedMs int64  `json:"-" gorm:"not null;default:0"`
	ProviderGeneration    int64  `json:"-" gorm:"not null;default:0"`
	// Occupancy reconciliation (T007.03): when the provider room was first seen
	// empty, and when occupancy was last queried.
	EmptySince         *time.Time `json:"-"`
	OccupancyCheckedAt *time.Time `json:"-"`
}
type CommunicationCallGrant struct {
	JoinedAt       *time.Time `json:"-"`
	CheckedAt      time.Time  `json:"-"`
	ID             string     `json:"id" gorm:"primaryKey;size:80"`
	CompanyID      string     `json:"-"`
	ConversationID string     `json:"conversationId"`
	CallID         string     `json:"callId" gorm:"index"`
	UserID         string     `json:"userId"`
	DeviceID       string     `json:"deviceId"`
	SessionHash    string     `json:"-"`
	Identity       string     `json:"-"`
	MemberEpoch    int64      `json:"-"`
	Active         bool       `json:"active"`
	ExpiresAt      time.Time  `json:"expiresAt"`
	// Breakouts: the client that asked can follow its person into a breakout
	// room (T042); older clients never say so.
	Breakouts bool `json:"-" gorm:"not null;default:false"`
}

func (s *Server) callsConfigured() bool {
	return s.opts.LiveKitURL != "" && s.opts.LiveKitAPIKey != "" && len(s.opts.LiveKitAPISecret) >= 32
}
func (s *Server) createCall(w http.ResponseWriter, r *http.Request) error {
	if !s.callsConfigured() {
		return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
	}
	var input struct {
		Kind     string `json:"kind"`
		RetryKey string `json:"retryKey"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.Kind, "audio", "video") || !clean(input.RetryKey, 100) {
		return invalid("Choose audio/video and a retry key.")
	}
	id := ""
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		var existing CommunicationCall
		e := tx.First(&existing, "company_id=? AND created_by=? AND retry_key=?", a.CompanyID, a.UserID, input.RetryKey).Error
		if e == nil {
			if existing.Kind != input.Kind || existing.ConversationID != a.Conversation.ID {
				return conflict()
			}
			id = existing.ID
			return nil
		}
		if e != gorm.ErrRecordNotFound {
			return e
		}
		id = newID("call")
		call := CommunicationCall{ID: id, CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, CreatedBy: a.UserID, RetryKey: input.RetryKey, Kind: input.Kind, Room: newID("room"), State: "active", Version: 1, CreatedAt: nowString()}
		if e := tx.Create(&call).Error; e != nil {
			return e
		}
		return appendCommunicationEventWithCall(tx, a, "call_started", "", 0, call.ID)
	})
	if e != nil {
		return e
	}
	return ok(w, id)
}
func (s *Server) callScope(r *http.Request) (CommunicationCall, error) {
	var call CommunicationCall
	e := s.db.First(&call, "company_id=? AND id=?", r.PathValue("cid"), r.PathValue("call")).Error
	if e != nil {
		return call, missing()
	}
	r.SetPathValue("id", call.ConversationID)
	return call, nil
}
func (s *Server) callToken(w http.ResponseWriter, r *http.Request) error {
	if !s.callsConfigured() {
		return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
	}
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var input struct {
		DeviceID string `json:"deviceId"`
		// Breakouts: see CommunicationCallGrant (T042, optional).
		Breakouts bool `json:"breakouts"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	raw, e := sessionToken(r)
	if e != nil {
		return e
	}
	hash := hashToken(raw)
	var grant CommunicationCallGrant
	token := ""
	canEnd := false
	var moving error
	var meeting map[string]any // T039: the call's meeting, when it has one.
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		if e := tx.First(&call, "company_id=? AND id=? AND state=?", a.CompanyID, call.ID, "active").Error; e != nil {
			return missing()
		}
		canEnd = call.CreatedBy == a.UserID || a.canManage()
		var device CommunicationDevice
		if e := tx.First(&device, "id=? AND user_id=? AND session_hash=? AND active=?", input.DeviceID, a.UserID, hash, true).Error; e != nil {
			return missing()
		}
		// T042 (T028 SEAM): nobody is in the main room and a breakout room.
		if moving, e = breakoutMainJoin(tx, a.CompanyID, call.ID, breakoutPrincipal{principalMember, a.UserID, a.Epoch}, input.Breakouts, time.Now().UTC()); e != nil || moving != nil {
			return e
		}
		grant = CommunicationCallGrant{Breakouts: input.Breakouts, CheckedAt: time.Now().UTC(), ID: newID("grant"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, CallID: call.ID, UserID: a.UserID, DeviceID: device.ID, SessionHash: hash, Identity: "", MemberEpoch: a.Epoch, Active: true, ExpiresAt: time.Now().UTC().Add(2 * time.Minute)}
		// Provider cleanup addresses an immutable grant identity, so old leased
		// jobs cannot remove a later authorized rejoin on the same device. It is
		// opaque (T037: meeting guests see it), see call_identity.go.
		grant.Identity = newMemberCallIdentity()
		name, e := memberCallDisplayName(tx, a.UserID)
		if e != nil {
			return e
		}
		var older []CommunicationCallGrant
		if e := tx.Where("call_id=? AND user_id=? AND device_id=? AND active=?", call.ID, a.UserID, device.ID, true).Find(&older).Error; e != nil {
			return e
		}
		for _, old := range older {
			if e := tx.Model(&old).Update("active", false).Error; e != nil {
				return e
			}
			if e := enqueueCallJob(tx, call, "RemoveParticipant", old.Identity); e != nil {
				return e
			}
		}
		if e := tx.Create(&grant).Error; e != nil {
			return e
		}
		// T039 (T028 SEAM): a meeting call's moderation gate (removed, locked,
		// ended for all) and the sources a moderator restricted.
		sources, e := meetingMemberCallSources(tx, a, call, memberCallSources(call.Kind), time.Now().UTC())
		if e != nil {
			return e
		}
		if o, e := meetingOccurrenceForCall(tx, call); e != nil {
			return e
		} else if o.ID != "" {
			meeting = map[string]any{"meetingId": o.MeetingID, "occurrenceId": o.ID, "publishSources": sources}
		}
		token, e = signCallToken(liveKitClaims{Issuer: s.opts.LiveKitAPIKey, Subject: grant.Identity, Name: name, JWTID: grant.ID, NotBefore: time.Now().Unix() - 1, Expires: grant.ExpiresAt.Unix(), Video: map[string]any{"roomJoin": true, "room": call.Room, "canPublish": len(sources) > 0, "canPublishSources": sources, "canSubscribe": true, "canPublishData": false, "canUpdateOwnMetadata": false}}, s.opts.LiveKitAPISecret)
		return e
	})
	if e != nil {
		return e
	}
	if moving != nil {
		return moving
	}
	scheme := "ws"
	if r.TLS != nil || s.opts.SecureCookies {
		scheme = "wss"
	}
	gateway := scheme + "://" + r.Host + "/api/companies/" + call.CompanyID + "/calls/" + call.ID + "/transport"
	out := map[string]any{"token": token, "url": gateway, "expiresAt": grant.ExpiresAt, "call": call, "canEnd": canEnd}
	if meeting != nil {
		out["meeting"] = meeting
	}
	return respond(w, 200, out)
}
func (s *Server) authorizeCallGrant(ctx context.Context, claims liveKitClaims, cid, callID string, joining bool) error {
	return s.withAuthorizedCallGrant(ctx, claims, cid, callID, joining, nil)
}
func (s *Server) withAuthorizedCallGrant(ctx context.Context, claims liveKitClaims, cid, callID string, joining bool, fn func(*gorm.DB, CommunicationCallGrant) error) error {
	if joining && (claims.Issuer != s.opts.LiveKitAPIKey || claims.Expires <= time.Now().Unix() || claims.NotBefore > time.Now().Unix()) {
		return denied()
	}
	if _, _, ok := memberCallGrantRef(claims); !ok {
		return denied()
	}
	// The per-second presence check (fn == nil) only reads: it uses one
	// read-only snapshot without row locks so open calls never queue behind,
	// or delay, room writers. A grant write keeps the full lock fence.
	share, update := "SHARE", "UPDATE"
	var options []*sql.TxOptions
	if fn == nil {
		share, update = "", ""
		if s.db.Dialector.Name() == "postgres" {
			options = append(options, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
		}
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		grant, e := memberCallGrant(tx, claims, cid, callID)
		if e != nil {
			return missing()
		}
		if grant.Identity != claims.Subject {
			return denied()
		}
		var session SessionRecord
		if e := lockCommunicationRow(tx, share).First(&session, "token_hash=? AND user_id=? AND expires_at>?", grant.SessionHash, grant.UserID, time.Now().UTC()).Error; e != nil {
			return denied()
		}
		var member Membership
		if e := lockCommunicationRow(tx, share).First(&member, "company_id=? AND user_id=? AND active=?", cid, grant.UserID, true).Error; e != nil {
			return missing()
		}
		if _, e := fenceSessionUser(tx, session, share); e != nil {
			return e
		}
		var conversation Conversation
		if e := lockCommunicationRow(tx, update).First(&conversation, "company_id=? AND id=?", cid, grant.ConversationID).Error; e != nil {
			return missing()
		}
		var call CommunicationCall
		if e := lockCommunicationRow(tx, share).First(&call, "id=? AND company_id=? AND state=?", callID, cid, "active").Error; e != nil {
			return missing()
		}
		if claims.Video["room"] != call.Room {
			return denied()
		}
		scope, e := conversationAccess(tx, grant.UserID, cid, grant.ConversationID)
		if e != nil {
			return e
		}
		// T020: public channels too. A grant issued before a leave, ban or
		// rejoin names an older membership epoch.
		if scope.Epoch != grant.MemberEpoch || !scope.can(roomCall) {
			return denied()
		}
		// T039 (T028 SEAM): a person removed from the meeting occurrence of
		// this call keeps no grant.
		if removed, e := meetingGrantRemoved(tx, grant.CallID, grant.UserID); e != nil || removed {
			if e != nil {
				return e
			}
			return denied()
		}
		// T042 (T028 SEAM): nor does one whose place is a breakout room.
		if held, e := breakoutHoldsPrincipal(tx, grant.CompanyID, grant.CallID, grant.UserID); e != nil || held {
			if e != nil {
				return e
			}
			return denied()
		}
		if joining {
			if e := meetingTokenAllowed(tx, call.ID, grant.UserID, claims, memberCallSources(call.Kind)); e != nil {
				return e
			}
		}
		var device CommunicationDevice
		if e := tx.First(&device, "id=? AND user_id=? AND session_hash=? AND active=?", grant.DeviceID, grant.UserID, grant.SessionHash, true).Error; e != nil {
			return denied()
		}
		if fn != nil {
			return fn(tx, grant)
		}
		return nil
	}, options...)
}

// The provider signaling port must be private. A cached or refreshed provider
// JWT still passes through current Schach session/device/membership authorization.
func (s *Server) callGateway(w http.ResponseWriter, r *http.Request) error {
	if !s.callsConfigured() {
		return missing()
	}
	if !s.communicationOriginAllowed(r) {
		return denied()
	}
	path := r.PathValue("path")
	if path != "rtc" && path != "rtc/validate" {
		return missing()
	}
	claims, e := parseCallToken(r.URL.Query().Get("access_token"), s.opts.LiveKitAPISecret, s.opts.LiveKitAPIKey)
	if e != nil {
		return e
	}
	if e = s.authorizeCallGrant(r.Context(), claims, r.PathValue("cid"), r.PathValue("call"), true); e != nil {
		return e
	}
	target, e := url.Parse(s.opts.LiveKitURL)
	if e != nil {
		return e
	}
	var userID atomic.Value // The connected member, once the socket is open.
	proxy := httputil.NewSingleHostReverseProxy(target)
	original := proxy.Director
	proxy.Director = func(out *http.Request) {
		original(out)
		out.URL.Path = "/" + path
		out.URL.RawPath = ""
		out.Header.Del("Cookie")
		out.Header.Del("Authorization")
	}
	proxy.ModifyResponse = func(response *http.Response) error {
		if response.StatusCode == http.StatusSwitchingProtocols {
			return s.withAuthorizedCallGrant(r.Context(), claims, r.PathValue("cid"), r.PathValue("call"), true, func(tx *gorm.DB, grant CommunicationCallGrant) error {
				now := time.Now().UTC()
				if e := tx.Model(&grant).Update("joined_at", now).Error; e != nil {
					return e
				}
				var call CommunicationCall
				if e := tx.Select("id", "kind").First(&call, "id=?", grant.CallID).Error; e != nil {
					return e
				}
				userID.Store(grant.UserID)
				return meetingConnected(tx, grant.CompanyID, grant.CallID, grant.UserID, grant.Identity, claims, memberCallSources(call.Kind), now)
			})
		}
		return nil
	}
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, e error) {
		http.Error(w, "Call transport unavailable.", 503)
	}
	// The proxied URL carries the participant token (access_token); the
	// proxy's own diagnostics are reduced to a fixed line (T018.04, R04).
	proxy.ErrorLog = callProxyLog
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for tick := 1; ; tick++ {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if e := s.authorizeCallGrant(ctx, claims, r.PathValue("cid"), r.PathValue("call"), false); e != nil {
					cancel()
					return
				}
				if id, connected := userID.Load().(string); connected {
					s.meetingSeen(ctx, tick, r.PathValue("call"), id)
				}
			}
		}
	}()
	proxy.ServeHTTP(w, r.WithContext(ctx))
	return nil
}

// callProxyLog replaces the reverse proxy's default logger, whose messages
// can include provider errors for the token-bearing transport URL.
var callProxyLog = log.New(callProxyLogWriter{}, "", 0)

type callProxyLogWriter struct{}

func (callProxyLogWriter) Write(p []byte) (int, error) {
	slog.Warn("call transport proxy error")
	return len(p), nil
}

func (s *Server) endCall(w http.ResponseWriter, r *http.Request) error {
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var input struct {
		ExpectedVersion int64 `json:"expectedVersion"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if a.UserID != call.CreatedBy && !a.canManage() {
			return denied()
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
			return missing()
		}
		if call.Version != input.ExpectedVersion {
			return conflict()
		}
		call.State = "ended"
		call.EndedAt = nowString()
		call.Version++
		if e := tx.Save(&call).Error; e != nil {
			return e
		}
		if e := tx.Model(&CommunicationCallGrant{}).Where("company_id=? AND call_id=?", a.CompanyID, call.ID).Update("active", false).Error; e != nil {
			return e
		}
		if e := enqueueCallJob(tx, call, "DeleteRoom", ""); e != nil {
			return e
		}
		if e := closeBreakoutsForCall(tx, a.CompanyID, call.ID, breakoutReasonCallEnded, a.UserID, time.Now().UTC()); e != nil {
			return e
		}
		return appendCommunicationEvent(tx, a, "call_ended", "", 0)
	})
	if e != nil {
		return e
	}
	// Local state revokes gateway joins immediately. Provider cleanup is a separate
	// retryable operation; no successful provider cleanup is inferred here.
	// The worker performs provider cleanup using the durable job.
	return ok(w, call.ID)
}
func (s *Server) callRoutes() {
	s.route("GET /api/companies/{cid}/calls/incoming", s.incomingCalls)
	s.route("GET /api/companies/{cid}/conversations/{id}/calls", s.listCalls)
	s.route("POST /api/companies/{cid}/conversations/{id}/calls", s.createCall)
	s.route("POST /api/companies/{cid}/calls/{call}/token", s.callToken)
	s.route("POST /api/companies/{cid}/calls/{call}/end", s.endCall)
	s.route("POST /api/companies/{cid}/calls/{call}/decline", s.declineCall)
	s.route("GET /api/companies/{cid}/calls/{call}/transport/{path...}", s.callGateway)
	s.route("POST /api/internal/connect/livekit/webhook", s.liveKitWebhook)
}

func (s *Server) listCalls(w http.ResponseWriter, r *http.Request) error {
	type historyEntry struct {
		CommunicationCall
		Answered bool `json:"answered"`
		Declined bool `json:"declined"`
	}
	rows := []historyEntry{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		query := tx.Table("communication_calls AS c").Select(`c.*,
			EXISTS (SELECT 1 FROM communication_call_grants g WHERE g.call_id=c.id AND g.user_id<>c.created_by AND g.joined_at IS NOT NULL) AS answered,
			EXISTS (SELECT 1 FROM communication_call_declines d WHERE d.call_id=c.id AND (d.user_id=? OR ?='dm')) AS declined`, a.UserID, a.Conversation.Kind).
			Where("c.company_id=? AND c.conversation_id=?", a.CompanyID, a.Conversation.ID)
		if !a.Conversation.fullPublic() {
			// T020: a from_join channel shows calls from the join on, like
			// a private room; a non-member there sees none.
			if !a.Joined {
				return nil
			}
			var interval ConversationInterval
			if e := tx.Where("company_id=? AND conversation_id=? AND user_id=? AND through_sequence IS NULL", a.CompanyID, a.Conversation.ID, a.UserID).Order("joined_at DESC").First(&interval).Error; e != nil {
				return e
			}
			if r.URL.Query().Get("history") == "1" {
				query = query.Where("c.created_at>=?", interval.JoinedAt)
			} else {
				query = query.Where("c.state=? OR c.created_at>=?", "active", interval.JoinedAt)
			}
		}
		return query.Order("created_at DESC,id").Limit(100).Find(&rows).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"calls": rows})
}
