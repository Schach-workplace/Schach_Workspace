package platform

import (
	"context"
	"database/sql"
	"errors"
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
	// T028: canonical lifecycle (see call_lifecycle.go). State above stays the
	// legacy projection; an empty Phase marks a call written before T028.
	Phase            string     `json:"phase" gorm:"size:20;not null;default:''"`
	EndReason        string     `json:"endReason" gorm:"size:40;not null;default:''"`
	LifecycleVersion int64      `json:"lifecycleVersion" gorm:"not null;default:0"`
	AnsweredAt       *time.Time `json:"answeredAt,omitempty"`
	ConnectedAt      *time.Time `json:"connectedAt,omitempty"`
	// T034 (migration 85): a session rings nobody. Mode "" is a ringing call,
	// "huddle" an ad-hoc session, "voice_room" one generation of a persistent
	// voice room (see call_sessions.go). All omitted for ringing calls, so
	// older clients see the same JSON as before.
	Mode              string `json:"mode,omitempty" gorm:"size:20;not null;default:''"`
	VoiceRoomID       string `json:"voiceRoomId,omitempty" gorm:"size:80;not null;default:''"`
	SessionGeneration int64  `json:"sessionGeneration,omitempty" gorm:"not null;default:0"`
	ThreadRootID      string `json:"threadRootId,omitempty" gorm:"size:80;not null;default:''"`
	// T043 (migration 95): a stage session (see call_stage.go), fixed when
	// the session starts. Omitted for every other call.
	Stage bool `json:"stage,omitempty" gorm:"not null;default:false"`
	// Migration 120 (see call_requests.go): who presents, under which
	// reservation, and when a voice call became a video call.
	PresenterID          string     `json:"-" gorm:"size:80;not null;default:''"`
	PresenterReservation string     `json:"-" gorm:"size:80;not null;default:''"`
	KindChangedAt        *time.Time `json:"-"`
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

	// T033: the reservation's device epoch the grant was issued under.
	DeviceEpoch int64 `json:"-" gorm:"not null;default:0"`
	// Breakouts: the client that asked can follow its person into a breakout
	// room (T042); older clients never say so.
	Breakouts bool `json:"-" gorm:"not null;default:false"`
}

func (s *Server) callsConfigured() bool {
	return s.opts.LiveKitURL != "" && s.opts.LiveKitAPIKey != "" && len(s.opts.LiveKitAPISecret) >= 32
}

// requireCalls answers that calling is not set up only to a signed-in person.
func (s *Server) requireCalls(r *http.Request) error {
	if s.callsConfigured() {
		return nil
	}
	if _, _, e := s.authenticate(r); e != nil {
		return e
	}
	return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
}
func (s *Server) createCall(w http.ResponseWriter, r *http.Request) error {
	if e := s.requireCalls(r); e != nil {
		return e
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
	id, busy := "", false
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		now := time.Now().UTC()
		var existing CommunicationCall
		e := tx.First(&existing, "company_id=? AND created_by=? AND retry_key=?", a.CompanyID, a.UserID, input.RetryKey).Error
		if e == nil {
			// A voice call that became a video call is still the call this key
			// started.
			sameKind := existing.Kind == input.Kind || (existing.KindChangedAt != nil && input.Kind == "audio")
			if !sameKind || existing.ConversationID != a.Conversation.ID {
				return conflict()
			}
			if existing.EndReason != callReasonBusy {
				id = existing.ID
				return nil
			}
			if busy = busyAnswerStands(existing, now); busy {
				return nil
			}
			// "Try again" later: the busy call gives its key to a new call.
			if e := tx.Model(&CommunicationCall{}).Where("id=?", existing.ID).Update("retry_key", "busy:"+existing.ID).Error; e != nil {
				return e
			}
		} else if e != gorm.ErrRecordNotFound {
			return e
		}
		if busy, e = otherPersonBusy(tx, a, now); e != nil {
			return e
		}
		call, e := beginCall(tx, a, input.Kind, input.RetryKey, eventCallStarted)
		if e != nil {
			return e
		}
		id = call.ID
		if busy {
			// The other person's running call is not disturbed: this one ends in
			// the same commit, so it never rings, and is a missed call for them.
			_, e = finishCall(tx, a, &call, callPhaseMissed, callReasonBusy, "server", now)
			return e
		}
		return inviteCallPeople(tx, a, call, now)
	})
	if e != nil {
		return e
	}
	if busy {
		return userBusy()
	}
	return ok(w, id)
}

// beginCall is the T028 call start, shared by POST /conversations/{id}/calls
// and the meeting scheduler's seam (startMeetingCall): the call row enters
// the lifecycle in phase ringing (legacy state active, lifecycle version 1),
// the caller is an accepted participant from the start (reason initiator,
// with its history row; the device is bound when the caller's join token or
// answer reserves it). The start event determines whether this is an incoming
// call or a room state update. It runs inside the caller's room transaction;
// a.can(roomCall) is already checked.
func beginCall(tx *gorm.DB, a *conversationScope, kind, retryKey, startEvent string) (CommunicationCall, error) {
	call := CommunicationCall{ID: newID("call"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, CreatedBy: a.UserID, RetryKey: retryKey, Kind: kind, Room: newID("room"), State: "active", Version: 1, CreatedAt: nowString(),
		Phase: callPhaseRinging, LifecycleVersion: 1}
	if e := tx.Create(&call).Error; e != nil {
		return call, e
	}
	now := time.Now().UTC()
	caller := CommunicationCallParticipant{CallID: call.ID, UserID: a.UserID, CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, State: participantAccepted, Reason: "initiator", Version: 1, CreatedAt: now, UpdatedAt: now}
	if e := tx.Create(&caller).Error; e != nil {
		return call, e
	}
	if e := participantHistory(tx, caller, "initiated", "", "initiator", "server", now); e != nil {
		return call, e
	}
	return call, appendCommunicationEventWithCall(tx, a, startEvent, "", 0, call.ID)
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
	if e := s.requireCalls(r); e != nil {
		return e
	}
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var input struct {
		DeviceID         string `json:"deviceId"`
		LifecycleReports bool   `json:"lifecycleReports"`
		// T043: the client knows stages (it joins muted as a listener).
		Stage bool `json:"stage"`
		// T043: an automatic rejoin names the grant it replaces.
		RejoinOf string `json:"rejoinOf"`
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
	release, e := s.enterCallRoom(w, r, call.CompanyID, call.ConversationID, call.Stage)
	if e != nil {
		return e
	}
	defer release()
	var issued callGrantIssue
	var participant *CommunicationCallParticipant
	canEnd := false
	var admission error
	var moving error // T042
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		// T052: an external guest never joins a call (so it is never recorded
		// or captioned). Its credential is refused before this route; this
		// holds should a call route ever serve it.
		if isExternalGuestID(a.UserID) {
			return missing()
		}
		if !a.can(roomCall) {
			return denied()
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=? AND state=?", a.CompanyID, call.ID, "active").Error; e != nil {
			return missing()
		}
		canEnd, e = callMayEnd(tx, a, call)
		if e != nil {
			return e
		}
		// T044: no media before consent to a pending or running recording.
		if e := recordingJoinRefusal(tx, a.CompanyID, call.ID, a.UserID); e != nil {
			return e
		}
		var device CommunicationDevice
		if e := tx.First(&device, "id=? AND user_id=? AND session_hash=? AND active=?", input.DeviceID, a.UserID, hash, true).Error; e != nil {
			return missing()
		}
		// T042: nobody is in the main room and a breakout room. Before the
		// lobby admission and the seat check: someone coming back from a
		// breakout room keeps their admission and their seat.
		if moving, e = breakoutMainJoin(tx, a.CompanyID, call.ID, breakoutPrincipal{principalMember, a.UserID, a.Epoch}, input.Breakouts, time.Now().UTC()); e != nil || moving != nil {
			return e
		}
		// T038: a meeting's call grants media only after lobby admission (the
		// request is made here for older clients; see meetingCallAdmission).
		if pending, e := meetingCallAdmission(tx, a, call, s.callCapacity(), s.meetingNow()); e != nil {
			return e
		} else if pending != nil {
			admission = pending
			return nil
		}
		// T043: the stage role, registration and audience cap, before a seat
		// is taken (requireCallSeat reads the role: a listener is not counted
		// against the call cap, T041). An automatic rejoin of a tab whose
		// device another tab took over is refused.
		if input.RejoinOf != "" {
			var other int64
			if e := tx.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=? AND device_id=? AND active=? AND id<>?", call.ID, a.UserID, device.ID, true, input.RejoinOf).Count(&other).Error; e != nil {
				return e
			}
			if other > 0 {
				return joinedInAnotherTab()
			}
		}
		stage, e := admitToStage(tx, a, call, device.ID, input.Stage, time.Now().UTC())
		if e != nil {
			return e
		}
		// T028: a join token requires the person's answer reservation on this
		// device. Older clients that never call /answer take it here.
		if e := s.requireCallSeat(tx, call, callSeat{UserID: a.UserID}, time.Now().UTC()); e != nil {
			return e
		}
		entry, e := s.readMeetingEntry(tx, call, callSeat{UserID: a.UserID}, time.Now().UTC())
		if e != nil {
			return e
		}
		p, kind, e := reserveCallParticipant(tx, a, &call, device, input.LifecycleReports, time.Now().UTC())
		if e != nil {
			return e
		}
		participant = p
		if kind = stageRosterEvent(call, stage, a.Epoch, kind); kind != "" {
			if e := appendCallEvent(tx, a, kind, call.ID); e != nil {
				return e
			}
		}
		// T039: a meeting call's moderation refusals (ended for all, removed)
		// and the person's moderation row in the bound occurrence (a new
		// joiner is muted while the audio lock is on), before the grant reads
		// it through callGrantSources.
		if _, e := meetingMemberCallSources(tx, a, call, callPublishSources(call.Kind, a), time.Now().UTC()); e != nil {
			return e
		}
		if e := applyMeetingEntry(tx, a, call, a.UserID, entry, time.Now().UTC()); e != nil {
			return e
		}
		// T033: grant issuance (older grants of the device end, immutable
		// identity, device epoch, T032 publish sources narrowed by T039
		// moderation, T029 relay credentials) is shared with /renew and
		// /handoff.
		issued, e = s.issueCallGrant(tx, a, call, device, hash, *p, input.Breakouts)
		return e
	})
	if e != nil {
		return e
	}
	if moving != nil {
		return moving
	}
	if admission != nil {
		return admission
	}
	if ringingAsVoice(call, time.Now().UTC()) {
		// The person answers a call that rang as a voice call: their app must
		// not open the camera by itself. The token already allows it, and
		// GET /calls/{call} names every source ("publish").
		issued.sources = onlyMicrophone(issued.sources)
	}
	return respond(w, 200, callJoinAnswer(r, s.opts.SecureCookies, call, issued, canEnd, *participant))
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
		// T038: a meeting call's media needs lobby admission (or the host).
		// T039: and a member not removed from the bound occurrence, which was
		// not ended for everyone.
		if allowed, e := meetingCallMediaAllowed(tx, scope, call); e != nil {
			return e
		} else if !allowed {
			return denied()
		}
		// T042: nor does one whose place is a breakout room.
		if held, e := breakoutHoldsPrincipal(tx, grant.CompanyID, grant.CallID, grant.UserID); e != nil || held {
			if e != nil {
				return e
			}
			return denied()
		}
		// T039 (T043's check): a token that may publish more than its holder
		// may now (restricted since it was made) never opens a transport.
		if joining {
			allowed, e := callGrantSources(tx, scope, call, grant.UserID)
			if e != nil {
				return e
			}
			if !sourcesWithin(tokenPublishSources(claims), allowed) {
				return callTokenOutdated()
			}
		}
		var device CommunicationDevice
		if e := tx.First(&device, "id=? AND user_id=? AND session_hash=? AND active=?", grant.DeviceID, grant.UserID, grant.SessionHash, true).Error; e != nil {
			return denied()
		}
		// T028: the answer reservation fences the transport. A device that
		// lost it (another device answered, it left, access was revoked) is
		// refused here and by the per-second presence check. Grants issued
		// before T028 have no participant row and keep their behaviour.
		var participant CommunicationCallParticipant
		if e := tx.First(&participant, "call_id=? AND user_id=?", callID, grant.UserID).Error; e == nil {
			// T033: and the reservation's device epoch (handoff, new reservation).
			if !callGrantCurrent(participant, grant) || !in(participant.State, liveParticipantStates...) {
				return denied()
			}
		} else if e != gorm.ErrRecordNotFound {
			return e
		}
		// T043: a token is valid for two minutes, so it may outlive the seat
		// it was made for and carry publish rights its holder has lost
		// since. It never opens a transport then.
		if joining && call.Stage && !participantPresent(participant, time.Now().UTC()) {
			return stageSeatLapsed()
		}
		// T043: a demotion the provider does not confirm in time ends the
		// transport.
		if e := stageGrantAllowed(tx, scope, call, grant, time.Now().UTC()); e != nil {
			return e
		}
		// T044: a transport upgrade (a join or a full reconnect) needs consent
		// to the call's pending or running recording, like the token.
		if joining {
			if e := recordingJoinRefusal(tx, cid, callID, grant.UserID); e != nil {
				var api *apiError
				if errors.As(e, &api) {
					return denied()
				}
				return e
			}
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
	claimed, e := s.callScope(r)
	if e != nil {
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
			// The transaction below locks the room: wait for a turn first.
			release, ok := s.callJoins.enter(r.Context(), claimed.CompanyID+"/"+claimed.ConversationID, callJoinWait)
			if !ok {
				return errCallRoomBusy
			}
			defer release()
			return s.withAuthorizedCallGrant(r.Context(), claims, r.PathValue("cid"), r.PathValue("call"), true, func(tx *gorm.DB, grant CommunicationCallGrant) error {
				now := time.Now().UTC()
				if e := tx.Model(&grant).Update("joined_at", now).Error; e != nil {
					return e
				}
				// T044 review fix: media admitted while a recording may
				// capture makes the person a captured subject.
				if e := markRecordingJoined(tx, grant.CompanyID, grant.CallID, grant.UserID, false); e != nil {
					return e
				}
				// T039/T043: a restriction or stage role change decided before this
				// connection reaches the provider now, and the person counts as in
				// the call.
				if e := requeueCallPermission(tx, claims, grant, now); e != nil {
					return e
				}
				if e := meetingPresent(tx, grant.CompanyID, grant.CallID, grant.UserID, now); e != nil {
					return e
				}
				userID.Store(grant.UserID)
				// T028.03: provider signaling is recorded apart from media.
				return markParticipantSignaling(tx, grant, "gateway", now)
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
		for seen := time.Now(); ; {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if e := s.authorizeCallGrant(ctx, claims, r.PathValue("cid"), r.PathValue("call"), false); e != nil {
					cancel()
					return
				}
				if id, connected := userID.Load().(string); connected {
					// T039: presence, only once the socket is open; without it
					// every host counts as away after two minutes.
					seen = s.meetingSeen(ctx, seen, r.PathValue("cid"), r.PathValue("call"), id)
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
	ctx, frames := withMeetingHandFrames(r.Context())
	r = r.WithContext(ctx)
	var meetingEnd *moderation
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
			return missing()
		}
		bound, meeting, e := meetingCallBinding(tx, a.CompanyID, call.ID)
		if e != nil {
			return e
		}
		if meeting {
			m, o, lobby, e := lockAdmission(tx, a, bound.MeetingID, bound.OccurrenceID)
			if e != nil {
				return e
			}
			control, e := lockMeetingControl(tx, m, o)
			if e != nil {
				return e
			}
			self, e := readParticipant(tx, a.CompanyID, o.ID, a.UserID, true)
			if e != nil {
				return e
			}
			role := meetingRoleOf(a, m, control, self)
			if role != meetingRoleHost {
				return moderationDenied("host_only", "Only the host can end this meeting for everyone.")
			}
			if control.EndedAt != nil {
				return nil
			}
			if call.Version != input.ExpectedVersion || call.State != "active" || lobby.CallID != call.ID {
				return conflict()
			}
			meetingEnd = &moderation{tx: tx, a: a, m: m, o: o, c: control, l: lobby, role: role, call: call, now: time.Now().UTC()}
			if e := meetingEnd.endForAll(); e != nil {
				return e
			}
			if meetingEnd.event {
				return appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0)
			}
			return nil
		}
		if a.UserID != call.CreatedBy && !a.canManage() {
			return denied()
		}
		// T034: a huddle or voice room session belongs to the room; only its
		// owners and moderators end it for everyone (others leave it).
		if callSession(call) && !a.canManage() {
			return denied()
		}
		if call.Version != input.ExpectedVersion || call.State != "active" {
			return conflict()
		}
		// T028: the caller ending a call nobody answered cancels it; any other
		// End ends it for everyone.
		phase, reason, action := callPhaseEnded, "ended_for_everyone", "connect_call_ended"
		before := callPhase(call)
		if before == callPhaseRinging && call.CreatedBy == a.UserID {
			phase, reason, action = callPhaseCancelled, "caller_cancelled", "connect_call_cancelled"
		}
		// T042: its breakout rooms close first, closed by this person.
		if e := closeBreakoutsForCall(tx, a.CompanyID, call.ID, breakoutReasonCallEnded, a.UserID, time.Now().UTC()); e != nil {
			return e
		}
		if _, e := finishCall(tx, a, &call, phase, reason, "server", time.Now().UTC()); e != nil {
			return e
		}
		return connectAudit(tx, a.CompanyID, a.UserID, "call:"+call.ID, action, map[string]any{"phase": before}, map[string]any{"phase": phase, "reason": reason})
	})
	if e != nil {
		return e
	}
	s.sendMeetingHandFrames(frames)
	if meetingEnd != nil {
		for _, user := range meetingEnd.notified {
			s.realtime.publishUser(call.CompanyID, user)
		}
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
	s.route("GET /api/companies/{cid}/calls/{call}", s.getCall)
	s.route("POST /api/companies/{cid}/calls/{call}/answer", s.answerCall)
	s.route("POST /api/companies/{cid}/calls/{call}/participant", s.reportCallParticipant)
	s.route("POST /api/companies/{cid}/calls/{call}/renew", s.renewCallGrant)
	s.route("POST /api/companies/{cid}/calls/{call}/handoff", s.handoffCall)
	s.route("POST /api/companies/{cid}/calls/{call}/kind", s.changeCallKind)
	s.route("POST /api/companies/{cid}/calls/{call}/ask-unmute", s.askUnmute)
	s.route("POST /api/companies/{cid}/calls/{call}/present", s.presentInCall)
	s.route("GET /api/companies/{cid}/calls/{call}/transport/{path...}", s.callGateway)
	s.route("POST /api/internal/connect/livekit/webhook", s.liveKitWebhook)
}

func (s *Server) listCalls(w http.ResponseWriter, r *http.Request) error {
	type historyEntry struct {
		CommunicationCall
		Answered bool `json:"answered"`
		Declined bool `json:"declined"`
		Meeting  bool `json:"meeting,omitempty"`
		// HasTranscript: words were written down, so a recap is possible.
		HasTranscript bool `json:"hasTranscript,omitempty"`
	}
	rows := []historyEntry{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		query := tx.Table("communication_calls AS c").Select(`c.*,
			EXISTS (SELECT 1 FROM communication_call_grants g WHERE g.call_id=c.id AND g.user_id<>c.created_by AND g.joined_at IS NOT NULL) AS answered,
			EXISTS (SELECT 1 FROM communication_call_declines d WHERE d.call_id=c.id AND (d.user_id=? OR ?='dm')) AS declined,
			(EXISTS (SELECT 1 FROM connect_meeting_lobbies l WHERE l.company_id=c.company_id AND l.call_id=c.id AND l.call_id<>'')
			OR EXISTS (SELECT 1 FROM connect_meeting_occurrence_calls h WHERE h.company_id=c.company_id AND h.conversation_id=c.conversation_id AND h.call_id=c.id)
			OR (c.retry_key LIKE 'meeting:%' AND NOT EXISTS (SELECT 1 FROM communication_events e
				WHERE e.company_id=c.company_id AND e.call_id=c.id AND e.call_id<>'' AND e.kind='call_started'))) AS meeting,
			EXISTS (SELECT 1 FROM connect_caption_sessions t WHERE t.company_id=c.company_id AND t.call_id=c.id AND t.state=? AND t.last_sequence>0) AS has_transcript`, a.UserID, a.Conversation.Kind, captionEnded).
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
