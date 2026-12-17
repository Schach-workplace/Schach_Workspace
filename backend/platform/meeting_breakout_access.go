package platform

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"sync/atomic"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T042: who gets media in which room. Everything the breakout code needs from
// the call lifecycle (T028), the lobby (T038), host roles (T039) and guests
// (T037) goes through the functions of the first section, so each is rewired
// in one place.

// --- Seams -------------------------------------------------------------------

// breakoutCallLive: the meeting's main call is running in T028's lifecycle
// (meetingCallLive, the rule of meetingRunningCall).
func breakoutCallLive(call CommunicationCall) bool { return call.ID != "" && meetingCallLive(call) }

// breakoutPrincipalAdmitted: the person is in the meeting right now as far as
// access goes: a member with call rights in the meeting's room who was not
// removed from the occurrence, or a guest who is admitted and whose access
// still holds. It returns them with their current membership epoch. A
// member the lobby turned away (T038: rejected or removed by a host) is not
// admitted either. This is who may be placed; media in a room also needs the
// main call's media rule (meetingCallAdmission at the breakout token,
// meetingCallMediaAllowed while connected, breakoutAccessHolds).
func breakoutPrincipalAdmitted(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence, p breakoutPrincipal, now time.Time) (breakoutPrincipal, bool, error) {
	if p.Kind == principalGuest {
		var g ConnectMeetingGuest
		if e := tx.Where("company_id=? AND meeting_id=? AND occurrence_id=? AND id=?", m.CompanyID, m.ID, o.ID, p.ID).Limit(1).Find(&g).Error; e != nil {
			return p, false, e
		}
		if g.ID == "" || g.State != guestAdmitted {
			return p, false, nil
		}
		gc, e := loadGuestContext(tx, g)
		if e != nil {
			return p, false, e
		}
		denial, e := guestDenial(tx, gc, now)
		return p, e == nil && denial == "", e
	}
	c, e := readMeetingControl(tx, m, o)
	if e != nil {
		return p, false, e
	}
	role, scope, e := memberRoleIn(tx, m, c, p.ID)
	if e != nil || role == meetingRoleNone || scope == nil || !scope.can(roomCall) {
		return p, false, e
	}
	p.Epoch = scope.Epoch
	row, e := readParticipant(tx, m.CompanyID, o.ID, p.ID, false)
	if e != nil || row.Removed {
		return p, false, e
	}
	var away int64
	e = tx.Model(&ConnectMeetingLobbyEntry{}).Where("company_id=? AND occurrence_id=? AND user_id=? AND turned_away=?", m.CompanyID, o.ID, p.ID, true).Count(&away).Error
	return p, e == nil && away == 0, e
}

// breakoutClientFollows: the client of the person's newest main-call grant
// can follow a move. A person without a grant is asked when they join.
func breakoutClientFollows(tx *gorm.DB, call CommunicationCall, p breakoutPrincipal) (bool, error) {
	follows, e := breakoutFollowers(tx, call.CompanyID, call.ID)
	can, known := follows[p.ID]
	return can || !known, e
}

// breakoutFollowers says, for everyone with an active main-call grant,
// whether the client of the newest one can follow a move.
func breakoutFollowers(tx *gorm.DB, companyID, callID string) (map[string]bool, error) {
	out := map[string]bool{}
	if callID == "" {
		return out, nil
	}
	var members []CommunicationCallGrant
	if e := tx.Select("user_id", "breakouts").Where("company_id=? AND call_id=? AND active=?", companyID, callID, true).Order("expires_at,id").Find(&members).Error; e != nil {
		return nil, e
	}
	for _, g := range members {
		out[g.UserID] = g.Breakouts
	}
	var guests []ConnectMeetingGuestGrant
	if e := tx.Select("guest_id", "breakouts").Where("company_id=? AND call_id=? AND active=?", companyID, callID, true).Order("expires_at,id").Find(&guests).Error; e != nil {
		return nil, e
	}
	for _, g := range guests {
		out[g.GuestID] = g.Breakouts
	}
	return out, nil
}

// endMainCallGrants is the revoke-grant seam for the main room: every active
// main-call grant of the person ends in this transaction, with the provider
// removal queued. T028 SEAM: the person's call participant must not count as
// gone while breakoutHoldsPrincipal says they are in a room.
func endMainCallGrants(tx *gorm.DB, b ConnectBreakoutSet, p breakoutPrincipal) error {
	if p.Kind == principalGuest {
		return endGuestGrantsLocked(tx, []string{p.ID})
	}
	return revokeCallGrantsLocked(tx, b.CompanyID, tx.Where("company_id=? AND call_id=? AND user_id=? AND active=?", b.CompanyID, b.CallID, p.ID, true))
}

// breakoutMainJoin is the gate on a main-room grant: every path that writes
// one (member and guest token issue, and at merge T033's renewal and
// handoff) calls it first, under the meeting's room row lock. follows: the
// client can follow its person into a breakout room. Contract:
//   - the person's place is a breakout room and the client can follow:
//     breakout_assigned (409), no grant;
//   - the same on an older client, or placed under an earlier room
//     membership: the person's place becomes the main room
//     (their breakout grant ends in this transaction) and the join goes on;
//   - the provider has not confirmed the person's removal from a breakout
//     room yet: pending is breakout_moving (409); the caller commits and
//     answers it without a grant;
//   - a call without breakout rooms: nothing happens.
func breakoutMainJoin(tx *gorm.DB, companyID, callID string, p breakoutPrincipal, follows bool, now time.Time) (pending error, err error) {
	b, e := openBreakoutSetForCall(tx, companyID, callID)
	if e != nil {
		return nil, e
	}
	if b.ID != "" && !b.running(now) {
		if _, e := closeBreakoutsLocked(tx, &b, breakoutReasonTimer, breakoutSystemActor, now); e != nil {
			return nil, e
		}
	} else if b.ID != "" {
		place, e := readBreakoutAssignment(tx, companyID, b.OccurrenceID, p.ID)
		if e != nil {
			return nil, e
		}
		if place.InRoom {
			reason := breakoutOldMembership
			if place.holds(p) {
				if follows {
					return nil, breakoutAssignedError()
				}
				reason = breakoutUnsupportedClient
			}
			if e := returnToMain(tx, b, place, reason, p.ID, now); e != nil {
				return nil, e
			}
		}
	}
	waiting, e := breakoutRemovalPending(tx, callID, p, "")
	if e != nil || !waiting {
		return nil, e
	}
	return breakoutMovingError(), nil
}

// breakoutHoldsPrincipal: the person's place is an open breakout room of this
// call, so no main-room grant of theirs is valid (checked every second, next
// to meetingGrantRemoved).
func breakoutHoldsPrincipal(tx *gorm.DB, companyID, callID, principalID string) (bool, error) {
	var n int64
	e := tx.Model(&ConnectBreakoutAssignment{}).
		Where("principal_id=? AND in_room=? AND set_id IN (SELECT id FROM connect_breakout_sets WHERE company_id=? AND call_id=? AND state=?)", principalID, true, companyID, callID, breakoutOpen).Count(&n).Error
	return n > 0, e
}

// --- Grants --------------------------------------------------------------------

// enqueueBreakoutJob queues a provider operation on a breakout's provider
// room with the main call's durable jobs (RunCallCleanup: leased, retried
// until the provider confirms, never dropped). identity tells the jobs of one
// call apart; a room deletion uses the room name.
func enqueueBreakoutJob(tx *gorm.DB, companyID, callID, mediaRoom, operation, identity string) error {
	return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&CommunicationCallJob{CallID: callID, CompanyID: companyID, Room: mediaRoom, Operation: operation, Identity: identity}).Error
}

// endBreakoutGrantsLocked ends the active breakout grants q selects and
// queues each provider removal, in the caller's transaction.
func endBreakoutGrantsLocked(tx, q *gorm.DB) error {
	var grants []ConnectBreakoutGrant
	if e := lockCommunicationRow(q, "UPDATE").Where("active=?", true).Order("id").Find(&grants).Error; e != nil {
		return e
	}
	for _, g := range grants {
		if e := tx.Model(&ConnectBreakoutGrant{}).Where("id=?", g.ID).Update("active", false).Error; e != nil {
			return e
		}
		if e := enqueueBreakoutJob(tx, g.CompanyID, g.CallID, g.MediaRoom, "RemoveParticipant", g.Identity); e != nil {
			return e
		}
	}
	return nil
}

// breakoutRemovalPending: the person was connected in another room of this
// call and the provider has not confirmed their removal yet. target is the
// provider room they are entering ("" for the main room): a removal from the
// same room is an ordinary reconnect and does not hold it up.
func breakoutRemovalPending(tx *gorm.DB, callID string, p breakoutPrincipal, target string) (bool, error) {
	const base = `SELECT count(*) FROM communication_call_jobs j JOIN `
	const on = ` g ON g.call_id=j.call_id AND g.identity=j.identity WHERE j.call_id=? AND j.operation='RemoveParticipant' AND j.done=? AND g.joined_at IS NOT NULL AND `
	var n int64
	if e := tx.Raw(base+"connect_breakout_grants"+on+"g.principal_id=? AND g.media_room<>?", callID, false, p.ID, target).Scan(&n).Error; e != nil || n > 0 || target == "" {
		return n > 0, e
	}
	main := "communication_call_grants" + on + "g.user_id=?"
	if p.Kind == principalGuest {
		main = "connect_meeting_guest_grants" + on + "g.guest_id=?"
	}
	e := tx.Raw(base+main, callID, false, p.ID).Scan(&n).Error
	return n > 0, e
}

// currentBreakoutPlace is the fence of every breakout request of a person:
// the rooms are open, the server has them in exactly this room, and they act
// on their current assignment.
func currentBreakoutPlace(tx *gorm.DB, companyID, occurrenceID string, p breakoutPrincipal, roomID string, generation int64, now time.Time) (ConnectBreakoutSet, ConnectBreakoutRoom, ConnectBreakoutAssignment, error) {
	var b ConnectBreakoutSet
	var room ConnectBreakoutRoom
	var place ConnectBreakoutAssignment
	if e := tx.Where("company_id=? AND occurrence_id=?", companyID, occurrenceID).Limit(1).Find(&b).Error; e != nil {
		return b, room, place, e
	}
	if !b.running(now) {
		return b, room, place, breakoutsClosedError()
	}
	place, e := readBreakoutAssignment(tx, companyID, occurrenceID, p.ID)
	if e != nil {
		return b, room, place, e
	}
	if !place.holds(p) || place.RoomID != roomID {
		return b, room, place, breakoutNotAssignedError()
	}
	if place.Generation != generation {
		return b, room, place, breakoutStaleError()
	}
	e = tx.First(&room, "id=? AND set_id=?", roomID, b.ID).Error
	return b, room, place, e
}

type breakoutTokenInput struct {
	RoomID     string `json:"roomId"`
	Generation int64  `json:"generation"`
}

// issueBreakoutGrant writes the person's one breakout grant (an older one for
// the same room ends: a reconnect) and signs its token, or answers
// breakout_moving while the provider still has them in another room.
func (s *Server) issueBreakoutGrant(tx *gorm.DB, b ConnectBreakoutSet, room ConnectBreakoutRoom, place ConnectBreakoutAssignment, g ConnectBreakoutGrant, name, metadata string, sources []string, now time.Time) (ConnectBreakoutGrant, string, error) {
	p := place.principal()
	if waiting, e := breakoutRemovalPending(tx, b.CallID, p, room.MediaRoom); e != nil {
		return g, "", e
	} else if waiting {
		return g, "", breakoutMovingError()
	}
	if e := endBreakoutGrantsLocked(tx, tx.Where("occurrence_id=? AND principal_id=?", b.OccurrenceID, p.ID)); e != nil {
		return g, "", e
	}
	g.CompanyID, g.OccurrenceID, g.ConversationID, g.SetID, g.RoomID, g.MediaRoom, g.CallID = b.CompanyID, b.OccurrenceID, b.ConversationID, b.ID, room.ID, room.MediaRoom, b.CallID
	g.PrincipalKind, g.PrincipalID, g.SetGeneration, g.Generation = p.Kind, p.ID, b.Generation, place.Generation
	g.Active, g.ExpiresAt, g.CheckedAt, g.CreatedAt = true, now.Add(2*time.Minute), now, now
	if e := tx.Create(&g).Error; e != nil {
		return g, "", e
	}
	token, e := signCallToken(liveKitClaims{Issuer: s.opts.LiveKitAPIKey, Subject: g.Identity, Name: name, JWTID: g.ID, NotBefore: now.Unix() - 1, Expires: g.ExpiresAt.Unix(), Metadata: metadata,
		Video: map[string]any{"roomJoin": true, "room": room.MediaRoom, "canPublish": len(sources) > 0, "canPublishSources": sources, "canSubscribe": true, "canPublishData": false, "canUpdateOwnMetadata": false}}, s.opts.LiveKitAPISecret)
	if e != nil {
		return g, "", e
	}
	return g, token, connectAudit(tx, b.CompanyID, p.ID, "meeting:"+b.MeetingID, "connect_meeting_breakout_joined", nil,
		map[string]any{"targetKind": p.Kind, "targetId": p.ID, "occurrenceId": b.OccurrenceID, "roomId": room.ID, "grantId": g.ID, "generation": place.Generation})
}

func (s *Server) transportURL(r *http.Request, path string) string {
	scheme := "ws"
	if r.TLS != nil || s.opts.SecureCookies {
		scheme = "wss"
	}
	return scheme + "://" + r.Host + path
}

func breakoutPlaceResponse(room ConnectBreakoutRoom, place ConnectBreakoutAssignment) map[string]any {
	return map[string]any{"roomId": room.ID, "roomName": room.Name, "generation": place.Generation}
}

// breakoutToken: POST .../breakouts/token {deviceId, roomId, generation}. A
// member's grant for the breakout room they are in. It takes the main call's
// own gates (device, call rights, T039 removal, lock and media restrictions)
// and answers in the shape of the main call token.
func (s *Server) breakoutToken(w http.ResponseWriter, r *http.Request) error {
	if !s.callsConfigured() {
		return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
	}
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input struct {
		DeviceID string `json:"deviceId"`
		breakoutTokenInput
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	raw, e := sessionToken(r)
	if e != nil {
		return e
	}
	hash, now := hashToken(raw), time.Now().UTC()
	var call CommunicationCall
	var room ConnectBreakoutRoom
	var place ConnectBreakoutAssignment
	var grant ConnectBreakoutGrant
	token, publish := "", []string{}
	var admission error
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, o, e := meetingOccurrenceRead(tx, a, m.ID, r.PathValue("oid"))
		if e != nil {
			return e
		}
		if !a.can(roomCall) {
			return denied()
		}
		self := breakoutPrincipal{principalMember, a.UserID, a.Epoch}
		var b ConnectBreakoutSet
		if b, room, place, e = currentBreakoutPlace(tx, a.CompanyID, o.ID, self, input.RoomID, input.Generation, now); e != nil {
			return e
		}
		if _, ok, e := breakoutPrincipalAdmitted(tx, current, o, self, now); e != nil {
			return e
		} else if !ok {
			return meetingRemovedError()
		}
		if e := lockCommunicationRow(tx, "SHARE").First(&call, "company_id=? AND id=?", a.CompanyID, b.CallID).Error; e != nil {
			return e
		}
		if !breakoutCallLive(call) {
			return breakoutsClosedError()
		}
		var device CommunicationDevice
		if e := tx.First(&device, "id=? AND user_id=? AND session_hash=? AND active=?", input.DeviceID, a.UserID, hash, true).Error; e != nil {
			return missing()
		}
		name, e := memberCallDisplayName(tx, a.UserID)
		if e != nil {
			return e
		}
		// The main call's gates: lobby admission or host (T038; an invitee is
		// admitted here as on the main token, someone else waits), ended for
		// all, removed and the moderation row (T039); then the one read-only
		// rule for what the grant may publish (callGrantSources), as
		// issueCallGrant does. No seat check: a move never needs one (the
		// person's seat is their place, callSeatsTaken).
		if pending, e := meetingCallAdmission(tx, a, call, s.callCapacity(), s.meetingNow()); e != nil {
			return e
		} else if pending != nil {
			admission = pending
			return nil
		}
		if _, e := meetingMemberCallSources(tx, a, call, callPublishSources(call.Kind, a), now); e != nil {
			return e
		}
		sources, e := callGrantSources(tx, a, call, a.UserID)
		if e != nil {
			return e
		}
		publish = sources
		grant = ConnectBreakoutGrant{ID: newID("bgr"), DeviceID: device.ID, SessionHash: hash, MemberEpoch: a.Epoch, Identity: newMemberCallIdentity()}
		grant, token, e = s.issueBreakoutGrant(tx, b, room, place, grant, name, "", sources, now)
		return e
	})
	if e != nil {
		return e
	}
	if admission != nil {
		return admission // committed: the lobby request and the host notice
	}
	return respond(w, 200, map[string]any{"token": token, "url": s.transportURL(r, "/api/companies/"+call.CompanyID+"/breakouts/"+room.ID+"/transport"), "expiresAt": grant.ExpiresAt, "call": call, "canEnd": false, "breakout": breakoutPlaceResponse(room, place),
		"meeting": map[string]any{"meetingId": m.ID, "occurrenceId": r.PathValue("oid"), "publishSources": publish}})
}

// guestBreakoutToken: POST /api/meeting-guest/breakouts/token {roomId,
// generation}. Like guestCallToken: admitted guests only, and only while a
// member is in that room.
func (s *Server) guestBreakoutToken(w http.ResponseWriter, r *http.Request) error {
	if !s.callsConfigured() {
		return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
	}
	var input breakoutTokenInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := time.Now().UTC()
	var call CommunicationCall
	var b ConnectBreakoutSet
	var room ConnectBreakoutRoom
	var place ConnectBreakoutAssignment
	find := func(tx *gorm.DB, gc *guestContext) error {
		if gc.Guest.State != guestAdmitted {
			return guestNotAdmitted()
		}
		var e error
		if call, e = meetingCallForGuest(tx, gc.Occurrence); e != nil {
			return e
		}
		b, room, place, e = currentBreakoutPlace(tx, gc.Guest.CompanyID, gc.Occurrence.ID, breakoutPrincipal{Kind: principalGuest, ID: gc.Guest.ID}, input.RoomID, input.Generation, now)
		if e == nil && b.CallID != call.ID {
			e = breakoutsClosedError()
		}
		return e
	}
	if e := s.withMeetingGuestRead(r, find); e != nil {
		return e
	}
	checked := room.MediaRoom
	if present, e := s.meetingCallHasMember(r.Context(), checked); e != nil || !present {
		return meetingHostAbsentError()
	}
	var grant ConnectBreakoutGrant
	token, publish := "", []string{}
	e := s.withMeetingGuestWrite(r, func(tx *gorm.DB, gc *guestContext) error {
		if e := find(tx, gc); e != nil {
			return e
		}
		if room.MediaRoom != checked {
			return breakoutStaleError()
		}
		// T044 (integration): as for the main room's guest token.
		if e := recordingGuestRefusal(tx, call.CompanyID, call.ID); e != nil {
			return e
		}
		if _, e := meetingGuestCallSources(tx, gc, call, guestCallSources(call.Kind), now); e != nil {
			return e
		}
		sources, e := guestGrantSources(tx, call, gc.Guest.ID)
		if e != nil {
			return e
		}
		publish = sources
		grant = ConnectBreakoutGrant{ID: newID("bgr")}
		grant.Identity = guestIdentityPrefix + gc.Guest.ID + "." + grant.ID
		grant, token, e = s.issueBreakoutGrant(tx, b, room, place, grant, gc.Guest.DisplayName+" (guest)", guestCallMetadata, sources, now)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"token": token, "url": s.transportURL(r, "/api/meeting-guest/breakouts/"+room.ID+"/transport"), "expiresAt": grant.ExpiresAt,
		"call": map[string]any{"id": call.ID, "kind": call.Kind, "state": call.State, "version": call.Version}, "publishSources": publish, "breakout": breakoutPlaceResponse(room, place)})
}

// --- Authorization and transport ---------------------------------------------------

// withAuthorizedBreakoutGrant re-authorizes a breakout grant: it is active,
// names this room, the opening and the person's current assignment, the rooms
// and the call are still open, and the person still has the access it was
// issued under (a member's session, device, room epoch and call rights; a
// guest's admission). companyID "" is the guest transport. With fn nil it
// only reads (one snapshot, no locks); with fn it holds the room row lock.
func (s *Server) withAuthorizedBreakoutGrant(ctx context.Context, claims liveKitClaims, companyID, roomID string, joining bool, fn func(*gorm.DB, ConnectBreakoutGrant) error) error {
	now := time.Now().UTC()
	if joining && (claims.Issuer != s.opts.LiveKitAPIKey || claims.Expires <= now.Unix() || claims.NotBefore > now.Unix()) {
		return denied()
	}
	kind := principalMember
	if companyID == "" {
		kind = principalGuest
	}
	share, update := "SHARE", "UPDATE"
	var options []*sql.TxOptions
	if fn == nil {
		share, update = "", ""
		if s.db.Dialector.Name() == "postgres" {
			options = append(options, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
		}
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var grant ConnectBreakoutGrant
		find := func() error {
			if e := tx.First(&grant, "identity=? AND room_id=? AND principal_kind=? AND active=?", claims.Subject, roomID, kind, true).Error; e != nil {
				return missing()
			}
			return nil
		}
		if e := find(); e != nil {
			return e
		}
		if kind == principalMember {
			if grant.CompanyID != companyID {
				return missing()
			}
			var session SessionRecord
			if e := lockCommunicationRow(tx, share).First(&session, "token_hash=? AND user_id=? AND expires_at>?", grant.SessionHash, grant.PrincipalID, now).Error; e != nil {
				return denied()
			}
			var member Membership
			if e := lockCommunicationRow(tx, share).First(&member, "company_id=? AND user_id=? AND active=?", companyID, grant.PrincipalID, true).Error; e != nil {
				return missing()
			}
			if _, e := fenceSessionUser(tx, session, share); e != nil {
				return e
			}
		}
		if fn != nil {
			var conversation Conversation
			if e := lockCommunicationRow(tx, update).First(&conversation, "company_id=? AND id=?", grant.CompanyID, grant.ConversationID).Error; e != nil {
				return missing()
			}
			// The grant may have ended while this waited for the lock.
			if e := find(); e != nil {
				return e
			}
		}
		if claims.Video["room"] != grant.MediaRoom || (grant.JoinedAt == nil && !now.Before(grant.ExpiresAt)) {
			return denied()
		}
		b, room, _, e := currentBreakoutPlace(tx, grant.CompanyID, grant.OccurrenceID, breakoutPrincipal{grant.PrincipalKind, grant.PrincipalID, grant.MemberEpoch}, roomID, grant.Generation, now)
		if e != nil {
			return e
		}
		if b.Generation != grant.SetGeneration || room.MediaRoom != grant.MediaRoom || b.CallID != grant.CallID {
			return denied()
		}
		if e := breakoutAccessHolds(tx, b, grant, now); e != nil {
			return e
		}
		if joining {
			// T039 (T043's check): a token that may publish more than its
			// holder may now never opens a transport (call_token_outdated).
			allowed, e := breakoutGrantSources(tx, grant)
			if e != nil {
				return e
			}
			if !sourcesWithin(tokenPublishSources(claims), allowed) {
				return callTokenOutdated()
			}
		}
		if fn != nil {
			return fn(tx, grant)
		}
		return nil
	}, options...)
}

// breakoutGrantSources is what the grant's holder may publish now: the same
// one rule as for the main room (callGrantSources for a member,
// guestGrantSources for a guest), so the token issued, the connect check
// and a moderation change never disagree.
func breakoutGrantSources(tx *gorm.DB, grant ConnectBreakoutGrant) ([]string, error) {
	var call CommunicationCall
	if e := tx.First(&call, "company_id=? AND id=?", grant.CompanyID, grant.CallID).Error; e != nil {
		return nil, e
	}
	if grant.PrincipalKind == principalGuest {
		return guestGrantSources(tx, call, grant.PrincipalID)
	}
	scope, e := conversationAccess(tx, grant.PrincipalID, grant.CompanyID, grant.ConversationID)
	if e != nil {
		return nil, denied()
	}
	return callGrantSources(tx, scope, call, grant.PrincipalID)
}

// breakoutAccessHolds: the call and the meeting are still on and the grant's
// holder still has the access it was issued under.
func breakoutAccessHolds(tx *gorm.DB, b ConnectBreakoutSet, grant ConnectBreakoutGrant, now time.Time) error {
	if reason, e := breakoutCloseReason(tx, b, now); e != nil {
		return e
	} else if reason != "" {
		return breakoutsClosedError()
	}
	var m ConnectMeeting
	if e := tx.First(&m, "company_id=? AND id=?", b.CompanyID, b.MeetingID).Error; e != nil {
		return e
	}
	var o ConnectMeetingOccurrence
	if e := tx.First(&o, "company_id=? AND id=?", b.CompanyID, b.OccurrenceID).Error; e != nil {
		return e
	}
	p, ok, e := breakoutPrincipalAdmitted(tx, m, o, breakoutPrincipal{Kind: grant.PrincipalKind, ID: grant.PrincipalID}, now)
	if e != nil {
		return e
	}
	if !ok || p.Epoch != grant.MemberEpoch {
		return denied()
	}
	if grant.PrincipalKind == principalGuest {
		// T044 (integration): no guest takes part in a meeting whose call
		// may be recorded, in the main room or a breakout room (a guest has
		// no consent to give). The revocation sweep ends the grant.
		if e := recordingGuestRefusal(tx, b.CompanyID, b.CallID); e != nil {
			var refused *apiError
			if errors.As(e, &refused) {
				return denied()
			}
			return e
		}
		return nil
	}
	// T038/T039: the main call's media rule, as for a main-room grant.
	var call CommunicationCall
	if e := tx.Where("company_id=? AND id=?", b.CompanyID, b.CallID).Limit(1).Find(&call).Error; e != nil {
		return e
	}
	scope, e := conversationAccess(tx, grant.PrincipalID, b.CompanyID, b.ConversationID)
	if e != nil {
		return denied()
	}
	if allowed, e := meetingCallMediaAllowed(tx, scope, call); e != nil {
		return e
	} else if !allowed {
		return denied()
	}
	var device CommunicationDevice
	if e := tx.First(&device, "id=? AND user_id=? AND session_hash=? AND active=?", grant.DeviceID, grant.PrincipalID, grant.SessionHash, true).Error; e != nil {
		return denied()
	}
	return nil
}

// breakoutCloseReason: why an open set must close now ("" when it may stay
// open): its deadline, the end of its call or meeting, or a cancellation.
func breakoutCloseReason(tx *gorm.DB, b ConnectBreakoutSet, now time.Time) (string, error) {
	if !b.running(now) {
		return breakoutReasonTimer, nil
	}
	var c ConnectMeetingControl
	if e := tx.Where("company_id=? AND occurrence_id=?", b.CompanyID, b.OccurrenceID).Limit(1).Find(&c).Error; e != nil {
		return "", e
	}
	if c.EndedAt != nil {
		return breakoutReasonMeetingEnded, nil
	}
	var m ConnectMeeting
	if e := tx.Where("company_id=? AND id=?", b.CompanyID, b.MeetingID).Limit(1).Find(&m).Error; e != nil {
		return "", e
	}
	var o ConnectMeetingOccurrence
	if e := tx.Where("company_id=? AND id=?", b.CompanyID, b.OccurrenceID).Limit(1).Find(&o).Error; e != nil {
		return "", e
	}
	if m.State != meetingScheduled || o.State != meetingScheduled {
		return breakoutReasonCancelled, nil
	}
	var call CommunicationCall
	if e := tx.Where("company_id=? AND id=?", b.CompanyID, b.CallID).Limit(1).Find(&call).Error; e != nil {
		return "", e
	}
	if !breakoutCallLive(call) || o.CallID != b.CallID {
		return breakoutReasonCallEnded, nil
	}
	return "", nil
}

func (s *Server) breakoutGateway(w http.ResponseWriter, r *http.Request) error {
	return s.proxyBreakout(w, r, r.PathValue("cid"))
}
func (s *Server) guestBreakoutGateway(w http.ResponseWriter, r *http.Request) error {
	return s.proxyBreakout(w, r, "")
}

// proxyBreakout proxies a breakout room's call signalling as callGateway and
// guestCallGateway do for the main room: authorized by the breakout grant
// only, checked again every second, closed at the first refusal.
func (s *Server) proxyBreakout(w http.ResponseWriter, r *http.Request, companyID string) error {
	if !s.callsConfigured() {
		return missing()
	}
	if !s.communicationOriginAllowed(r) {
		return denied()
	}
	path, roomID := r.PathValue("path"), r.PathValue("room")
	if path != "rtc" && path != "rtc/validate" {
		return missing()
	}
	claims, e := parseCallToken(r.URL.Query().Get("access_token"), s.opts.LiveKitAPISecret, s.opts.LiveKitAPIKey)
	if e != nil {
		return e
	}
	if e := s.withAuthorizedBreakoutGrant(r.Context(), claims, companyID, roomID, true, nil); e != nil {
		return e
	}
	target, e := url.Parse(s.opts.LiveKitURL)
	if e != nil {
		return e
	}
	// The connected person, once the socket is open.
	var connected atomic.Pointer[ConnectBreakoutGrant]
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
			return s.withAuthorizedBreakoutGrant(r.Context(), claims, companyID, roomID, true, func(tx *gorm.DB, grant ConnectBreakoutGrant) error {
				now := time.Now().UTC()
				if e := tx.Model(&ConnectBreakoutGrant{}).Where("id=?", grant.ID).Update("joined_at", now).Error; e != nil {
					return e
				}
				sources, e := breakoutGrantSources(tx, grant)
				if e != nil {
					return e
				}
				// T039: a restriction decided before this connection reaches
				// the provider's breakout room now (the operation names the
				// breakout room, breakoutMediaRoom), and someone in a breakout
				// room is in the call.
				if e := requeueProviderPermission(tx, claims, grant.RoomID, grant.CompanyID, grant.Identity, sources, now); e != nil {
					return e
				}
				if e := meetingPresent(tx, grant.CompanyID, grant.CallID, grant.PrincipalID, now); e != nil {
					return e
				}
				connected.Store(&grant)
				return nil
			})
		}
		return nil
	}
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, e error) {
		http.Error(w, "Call transport unavailable.", 503)
	}
	// The proxied URL carries the participant token (T018.04).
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
				if e := s.withAuthorizedBreakoutGrant(ctx, claims, companyID, roomID, false, nil); e != nil {
					cancel()
					return
				}
				if grant := connected.Load(); grant != nil {
					seen = s.meetingSeen(ctx, seen, grant.CompanyID, grant.CallID, grant.PrincipalID)
				}
			}
		}
	}()
	proxy.ServeHTTP(w, r.WithContext(ctx))
	return nil
}

// --- Moderation of people in a breakout room (T039) ----------------------------------

// breakoutProviderOps queues the person's permitted sources for their live
// breakout grant, as moderation.apply does for the main call. The provider
// operation names the breakout room where a main one names the call.
func breakoutProviderOps(tx *gorm.DB, companyID, occurrenceID, principalID string, sources []string, now time.Time) error {
	var grants []ConnectBreakoutGrant
	if e := tx.Where("company_id=? AND occurrence_id=? AND principal_id=? AND active=?", companyID, occurrenceID, principalID, true).Find(&grants).Error; e != nil {
		return e
	}
	for _, g := range grants {
		if e := enqueueProviderOp(tx, companyID, g.RoomID, g.Identity, providerOpUpdate, sources, now); e != nil {
			return e
		}
	}
	return nil
}

// breakoutIdentities lists the live provider identities in a call's breakout
// rooms by person.
func breakoutIdentities(tx *gorm.DB, companyID, callID string) (map[string][]string, error) {
	out := map[string][]string{}
	var grants []ConnectBreakoutGrant
	if e := tx.Select("principal_id", "identity").Where("company_id=? AND call_id=? AND active=?", companyID, callID, true).Order("id").Find(&grants).Error; e != nil {
		return nil, e
	}
	for _, g := range grants {
		out[g.PrincipalID] = append(out[g.PrincipalID], g.Identity)
	}
	return out, nil
}

// breakoutMediaRoom is the provider room of a provider operation that names a
// breakout room ("" when id is not one).
func breakoutMediaRoom(tx *gorm.DB, id string) (string, error) {
	if !strings.HasPrefix(id, "brk_") {
		return "", nil
	}
	var room ConnectBreakoutRoom
	e := tx.Select("id", "media_room").First(&room, "id=?", id).Error
	return room.MediaRoom, e
}

// callGrantFollows: the newest main-call grant of the person on this device
// was asked for by a client that can follow a move (T042). /renew renews the
// grant of the client that asked for it, so it keeps that answer.
func callGrantFollows(tx *gorm.DB, callID, userID, deviceID string) (bool, error) {
	var grants []CommunicationCallGrant
	if e := tx.Select("breakouts").Where("call_id=? AND user_id=? AND device_id=?", callID, userID, deviceID).Order("expires_at DESC,id DESC").Limit(1).Find(&grants).Error; e != nil || len(grants) == 0 {
		return false, e
	}
	return grants[0].Breakouts, nil
}

// breakoutPeopleInRooms counts the people whose place is a room of the
// call's open breakout set (T042). While it is not zero, an empty main room
// is not the end of the call (settleCallPhase).
func breakoutPeopleInRooms(tx *gorm.DB, companyID, callID string) (int64, error) {
	var n int64
	e := tx.Model(&ConnectBreakoutAssignment{}).
		Where("in_room=? AND set_id IN (SELECT id FROM connect_breakout_sets WHERE company_id=? AND call_id=? AND state=?)", true, companyID, callID, breakoutOpen).Count(&n).Error
	return n, e
}

// breakoutSeats lists the places that hold a seat of the call (T041): people
// whose place is a room of its open set, and people who came back from a room
// less than callSeatHold ago (their main-room token request follows).
func breakoutSeats(tx *gorm.DB, call CommunicationCall, now time.Time) ([]ConnectBreakoutAssignment, error) {
	var rows []ConnectBreakoutAssignment
	e := tx.Where("company_id=? AND set_id IN (SELECT id FROM connect_breakout_sets WHERE company_id=? AND call_id=?) AND ((in_room=? AND set_id IN (SELECT id FROM connect_breakout_sets WHERE call_id=? AND state=?)) OR returned_at>?)",
		call.CompanyID, call.CompanyID, call.ID, true, call.ID, breakoutOpen, now.Add(-callSeatHold)).Order("principal_id").Find(&rows).Error
	return rows, e
}
