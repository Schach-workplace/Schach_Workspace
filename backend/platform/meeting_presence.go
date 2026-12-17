package platform

import (
	"context"
	"log/slog"
	"time"

	"gorm.io/gorm"
)

// T039 fix round 2: what happens when someone connects to a meeting call.
//
// A call token lives for two minutes and lists the sources it may publish.
// A moderator can restrict its holder in that time, before they connect
// (the provider does not know them yet, so there is nothing to change
// there) or between two connections. So both gateways compare the token with
// what its holder may publish now on every connect (call_publish.go:
// callGrantSources / guestGrantSources, tokenPublishSources): a token that
// allows more is refused with call_token_outdated, and the client gets a
// fresh token and joins again. Once connected, the provider is told the
// current permissions again (requeueCallPermission).
//
// The gateways also record who is connected: connect_meeting_participants.
// in_call_at is written at the connect (meetingPresent, in the 101
// transaction) and every callPresenceInterval while the signalling socket is
// open (meetingSeen, after each authorization check). A grant stays active
// after a disconnect, so it never says who is in the call. Without
// meetingSeen every host counts as away after meetingHostAwayAfter. The breakout
// transport (T042, proxyBreakout) does the same for a breakout room.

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

// meetingPresent records a connect (in the 101 transaction of either
// gateway, next to markParticipantSignaling): the principal's row of the
// occurrence the call is bound to is seen now. Not a meeting call, no row, or
// a removed person: nothing.
func meetingPresent(tx *gorm.DB, companyID, callID, principalID string, now time.Time) error {
	bound, ok, e := meetingCallBinding(tx, companyID, callID)
	if e != nil || !ok {
		return e
	}
	return tx.Model(&ConnectMeetingParticipant{}).Where("company_id=? AND occurrence_id=? AND principal_id=? AND removed=?", companyID, bound.OccurrenceID, principalID, false).Update("in_call_at", now).Error
}

// meetingSeen keeps in_call_at fresh while the socket is open. The gateways
// call it after every authorization check with the time of the last write; it
// writes once callPresenceInterval has passed, however long the checks take,
// and returns the new time. A failed write is tried again at the next check.
// The row is the one of the occurrence the call is bound to now.
func (s *Server) meetingSeen(ctx context.Context, last time.Time, companyID, callID, principalID string) time.Time {
	now := time.Now()
	if now.Sub(last) < callPresenceInterval {
		return last
	}
	// Bounded: a busy row must not hold up the next authorization check.
	write, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	if e := meetingPresent(s.db.WithContext(write), companyID, callID, principalID, now.UTC()); e != nil {
		if ctx.Err() == nil {
			slog.Warn("meeting presence not recorded", "call", callID, "error", e)
		}
		return last
	}
	return now
}

// meetingRunningCall is the call bound to the occurrence while it runs (no
// ID: none). The binding (connect_meeting_lobbies.call_id), not
// occurrences.call_id, decides: a call moved to another occurrence is not
// this one's any more.
func meetingRunningCall(tx *gorm.DB, o ConnectMeetingOccurrence) (CommunicationCall, error) {
	var call CommunicationCall
	var l ConnectMeetingLobby
	if e := tx.Where("company_id=? AND occurrence_id=?", o.CompanyID, o.ID).Limit(1).Find(&l).Error; e != nil || l.CallID == "" {
		return call, e
	}
	if e := tx.Where("company_id=? AND id=?", o.CompanyID, l.CallID).Limit(1).Find(&call).Error; e != nil {
		return CommunicationCall{}, e
	}
	if !meetingCallLive(call) {
		return CommunicationCall{}, nil
	}
	return call, nil
}

// meetingHostAway: the call runs and its host has not been in it for
// meetingHostAwayAfter. The count starts no earlier than the call and the
// scheduled start: a call may start up to 15 minutes early (meetingJoinLead),
// and nobody is late before the meeting is due.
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
	if o.StartAt.After(since) {
		since = o.StartAt
	}
	// An adopted call is older than its meeting: count from the bind.
	var l ConnectMeetingLobby
	if e := tx.Where("company_id=? AND occurrence_id=?", o.CompanyID, o.ID).Limit(1).Find(&l).Error; e != nil {
		return false, e
	}
	if l.BoundAt != nil && l.BoundAt.After(since) {
		since = *l.BoundAt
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
