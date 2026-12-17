package platform

import (
	"context"
	"log/slog"
	"slices"
	"strings"
	"time"

	"gorm.io/gorm"
)

// T039 fix round 2: what happens when someone connects to a meeting call.
//
// A call token lives for two minutes and lists the sources it may publish.
// A moderator can restrict its holder in that time, before they connect
// (the provider does not know them yet, so there is nothing to change
// there) or between two connections. So the gateway compares the token with
// the current restrictions on every connect (meetingTokenAllowed): a token
// that allows more is refused with call_token_outdated, and the client gets
// a fresh token and joins again. Once connected, the provider is told the
// current permissions again (meetingConnected).
//
// The gateway also records who is connected: connect_meeting_participants.
// in_call_at is written at the connect and every callPresenceInterval while
// the signalling socket is open. A grant stays active after a disconnect, so
// it never says who is in the call. T028 SEAM: the merged gateways must keep
// the three calls (meetingTokenAllowed, meetingConnected, meetingSeen). The
// breakout transport (T042, proxyBreakout) makes the same three.

const (
	callPresenceInterval = 10 * time.Second
	// callPresenceFresh: seen this recently counts as in the call (a short
	// reconnect does not empty the seat).
	callPresenceFresh = 30 * time.Second

	// meetingClaimFromAwayHost lets a co-host, or an admin when no co-host is
	// in the call, claim the host role from a host who has not been in the
	// running call for meetingHostAwayAfter (confirmed by the product owner,
	// 2026-12-17); false leaves only hosts who lost access claimable.
	meetingClaimFromAwayHost = true
	meetingHostAwayAfter     = 2 * time.Minute
)

func participantInCall(p ConnectMeetingParticipant, now time.Time) bool {
	return p.InCallAt != nil && now.Sub(*p.InCallAt) < callPresenceFresh
}

// lapseCohost returns the row as it counts under the current membership
// epoch: a co-host role granted under an earlier one is gone, and so is any
// exception to the audio lock the person had with it.
func lapseCohost(p ConnectMeetingParticipant, epoch int64) ConnectMeetingParticipant {
	if p.PrincipalKind == principalMember && p.Role == meetingRoleCohost && p.RoleEpoch != epoch {
		p.Role, p.RoleEpoch, p.UnmuteAllowed = meetingRoleParticipant, 0, false
	}
	return p
}

// tokenSources is what a call token may publish. LiveKit reads a missing or
// empty list, and a missing canPublish, as "everything".
func tokenSources(claims liveKitClaims) []string {
	if may, ok := claims.Video["canPublish"].(bool); ok && !may {
		return nil
	}
	out := []string{}
	switch list := claims.Video["canPublishSources"].(type) {
	case []any:
		for _, v := range list {
			name, ok := v.(string)
			if !ok {
				return memberCallSources("video")
			}
			out = append(out, strings.ToLower(name))
		}
	case []string:
		for _, name := range list {
			out = append(out, strings.ToLower(name))
		}
	}
	if len(out) == 0 {
		return memberCallSources("video")
	}
	return out
}

func sourcesWithin(sources, allowed []string) bool {
	for _, source := range sources {
		if !slices.Contains(allowed, source) {
			return false
		}
	}
	return true
}

func callTokenOutdated() error {
	return &apiError{403, "call_token_outdated", "Your permissions in this call changed. Join again.", nil}
}

// callParticipant is the moderation row of a principal in the meeting that
// owns the call (no PrincipalID: not a meeting call; every token issued for
// a meeting call writes the row).
func callParticipant(tx *gorm.DB, callID, principalID string) (ConnectMeetingParticipant, error) {
	var p ConnectMeetingParticipant
	e := tx.Where("call_id=? AND principal_id=?", callID, principalID).Limit(1).Find(&p).Error
	return p, e
}

// meetingTokenAllowed refuses a token that may publish more than its holder
// may now. base is what the holder may publish without restrictions.
func meetingTokenAllowed(tx *gorm.DB, callID, principalID string, claims liveKitClaims, base []string) error {
	p, e := callParticipant(tx, callID, principalID)
	if e != nil || p.PrincipalID == "" {
		return e
	}
	if !sourcesWithin(tokenSources(claims), moderatedSources(base, p)) {
		return callTokenOutdated()
	}
	return nil
}

// meetingConnected records the connect and, for someone who is restricted or
// whose token differs from what they may publish now, queues the current
// permissions for the provider: an operation from before the connect was
// settled as "participant not found".
func meetingConnected(tx *gorm.DB, companyID, callID, principalID, identity string, claims liveKitClaims, base []string, now time.Time) error {
	return meetingConnectedIn(tx, companyID, callID, callID, principalID, identity, claims, base, now)
}

// meetingConnectedIn is meetingConnected for a connection to room: the main
// room (the call's id) or one of the call's breakout rooms (its id, T042).
func meetingConnectedIn(tx *gorm.DB, companyID, callID, room, principalID, identity string, claims liveKitClaims, base []string, now time.Time) error {
	p, e := callParticipant(tx, callID, principalID)
	if e != nil || p.PrincipalID == "" {
		return e
	}
	if e := tx.Model(&ConnectMeetingParticipant{}).Where("occurrence_id=? AND principal_id=?", p.OccurrenceID, p.PrincipalID).Update("in_call_at", now).Error; e != nil {
		return e
	}
	allowed := moderatedSources(base, p)
	if len(allowed) == len(base) && sourcesWithin(allowed, tokenSources(claims)) {
		return nil
	}
	return enqueueProviderOp(tx, companyID, room, identity, providerOpUpdate, allowed, now)
}

// meetingSeen keeps in_call_at fresh while the socket is open. The gateways
// call it on every one-second tick; it writes every callPresenceInterval.
func (s *Server) meetingSeen(ctx context.Context, tick int, callID, principalID string) {
	if tick%int(callPresenceInterval/time.Second) != 0 {
		return
	}
	// Bounded: a busy row must not hold up the next authorization check.
	write, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	if e := s.db.WithContext(write).Model(&ConnectMeetingParticipant{}).Where("call_id=? AND principal_id=? AND removed=?", callID, principalID, false).Update("in_call_at", time.Now().UTC()).Error; e != nil && ctx.Err() == nil {
		slog.Warn("meeting presence not recorded", "call", callID, "error", e)
	}
}

// meetingRunningCall is the occurrence's call while it runs (no ID: none).
func meetingRunningCall(tx *gorm.DB, o ConnectMeetingOccurrence) (CommunicationCall, error) {
	var call CommunicationCall
	if o.CallID == "" {
		return call, nil
	}
	if e := tx.Where("company_id=? AND id=?", o.CompanyID, o.CallID).Limit(1).Find(&call).Error; e != nil {
		return CommunicationCall{}, e
	}
	if call.State != "active" {
		return CommunicationCall{}, nil
	}
	return call, nil
}

// meetingHostAway: the call runs and its host has not been in it for
// meetingHostAwayAfter (counted from the call's start for a host who never
// joined).
func meetingHostAway(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence, call CommunicationCall, hostID string, now time.Time) (bool, error) {
	if !meetingClaimFromAwayHost || call.ID == "" {
		return false, nil
	}
	p, e := readParticipant(tx, m.CompanyID, o.ID, hostID, false)
	if e != nil {
		return false, e
	}
	since, e := time.Parse(time.RFC3339Nano, call.CreatedAt)
	if e != nil {
		return false, nil // Unknown start: keep the host.
	}
	if p.InCallAt != nil && p.InCallAt.After(since) {
		since = *p.InCallAt
	}
	return now.Sub(since) >= meetingHostAwayAfter, nil
}

// meetingClaim decides whether a member may take the host role now, and why
// the host counts as gone. The claimer must be in the meeting: not removed
// and, while the call runs, connected to it.
func meetingClaim(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, c ConnectMeetingControl, call CommunicationCall, role string, self ConnectMeetingParticipant, now time.Time) (string, error) {
	if self.Removed {
		return "", meetingRemovedError()
	}
	host := meetingHostOf(m, c)
	hosting, e := meetingHostPresent(tx, m, o.ID, host)
	if e != nil {
		return "", e
	}
	reason := "host_unavailable"
	if hosting {
		away, e := meetingHostAway(tx, m, o, call, host, now)
		if e != nil {
			return "", e
		}
		if !away {
			return "", &apiError{409, "host_present", "The host is still here. Ask them to transfer the host role.", nil}
		}
		reason = "host_away"
	}
	if role != meetingRoleCohost && !a.canManage() && !in(a.CompanyRole, "owner", "admin") {
		return "", moderationDenied("claim_not_allowed", "Only a co-host or a room admin can take over.")
	}
	if call.ID != "" && !participantInCall(self, now) {
		return "", &apiError{422, "claimer_not_present", "Join the call first, then take over as host.", nil}
	}
	if hosting && role != meetingRoleCohost {
		cohost, e := meetingCohostInCall(tx, m, o, c, now)
		if e != nil {
			return "", e
		}
		if cohost {
			return "", &apiError{409, "cohost_present", "A co-host is in the call and can take over as host.", nil}
		}
	}
	return reason, nil
}

// meetingCohostInCall: someone who is a co-host now is connected.
func meetingCohostInCall(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence, c ConnectMeetingControl, now time.Time) (bool, error) {
	var rows []ConnectMeetingParticipant
	if e := tx.Where("company_id=? AND occurrence_id=? AND role=? AND removed=? AND in_call_at>?", m.CompanyID, o.ID, meetingRoleCohost, false, now.Add(-callPresenceFresh)).Order("principal_id").Find(&rows).Error; e != nil {
		return false, e
	}
	for _, p := range rows {
		role, _, e := memberRoleIn(tx, m, c, p.PrincipalID)
		if e != nil {
			return false, e
		}
		if role == meetingRoleCohost {
			return true, nil
		}
	}
	return false, nil
}
