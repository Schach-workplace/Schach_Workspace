package platform

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"gorm.io/gorm"
)

// T037 fix 1: a meeting guest is never in a call without a member.
//
// A guest is only given a grant while the provider room has a member in it
// (guestCallToken asks the provider first), and RunMeetingGuestPresence ends
// the media of every guest that has been in the room without any member for
// guestAloneWindow. Without this, a guest left alone would keep the call
// alive (the occupancy job counts every participant) until the occurrence
// end plus the grace. The guest stays admitted: when a member is back in the
// call it can join again from the lobby.
//
// T037 fix 2: the check fails closed. A guest already marked alone for
// guestAloneWindow is evicted at the next check unless the provider then
// answers that a member is in the room: an empty or guest-only room, or no
// answer, evicts it. guestPresenceMaxFailures checks in a row that the
// provider leaves unanswered evict the call's guests too.

const (
	// guestPresenceInterval is how often one call's room is asked.
	guestPresenceInterval = 10 * time.Second
	// guestAloneWindow is how long a guest may be in a call without a member
	// (a member's reconnect or a short drop does not evict guests).
	guestAloneWindow = 2 * time.Minute
	// guestPresenceMaxFailures consecutive failed provider checks end the
	// guests' media (fail closed: about 30 seconds of provider outage).
	guestPresenceMaxFailures = 3
)

// meetingCallHasMember reports whether the provider room has a participant
// that is not a meeting guest. An unreachable or unreadable provider is an
// error; an unknown room has no member.
func (s *Server) meetingCallHasMember(ctx context.Context, room string) (bool, error) {
	if room == "" {
		return false, nil
	}
	data, e := s.liveKitRoomService(ctx, "ListParticipants", map[string]any{"room": room})
	if e != nil {
		return false, e
	}
	if len(data) == 0 {
		return false, nil
	}
	var listed struct {
		Participants []struct {
			Identity string          `json:"identity"`
			Kind     json.RawMessage `json:"kind"`
		} `json:"participants"`
	}
	if json.Unmarshal(data, &listed) != nil {
		return false, errors.New("call provider participants unreadable")
	}
	for _, p := range listed.Participants {
		if p.Identity != "" && !strings.HasPrefix(p.Identity, guestIdentityPrefix) && providerStandardParticipant(p.Kind) {
			return true, nil
		}
	}
	return false, nil
}

// providerStandardParticipant: the provider lists the participant as a
// person's client (ParticipantInfo.Kind STANDARD, which protobuf JSON omits
// as the zero value). A recorder (EGRESS, T044), ingress, SIP or agent
// participant is never a member, and an unknown kind is not either.
func providerStandardParticipant(kind json.RawMessage) bool {
	switch strings.TrimSpace(string(kind)) {
	case "", "null", "0", `"STANDARD"`:
		return true
	}
	return false
}

// RunMeetingGuestPresence checks, at most every guestPresenceInterval per
// call, the rooms that have joined guests. A room with a member clears the
// guests' alone mark and failure count. A room without one (empty or guests
// only) marks them and evicts (grant ended, provider removal queued) those
// marked for guestAloneWindow. An unanswered query counts a failure and
// evicts those already past the window, and guestPresenceMaxFailures
// failures in a row evict.
func (s *Server) RunMeetingGuestPresence(ctx context.Context, now time.Time) (int, error) {
	if !s.callsConfigured() {
		return 0, nil
	}
	now = now.UTC()
	var calls []string
	if e := s.db.WithContext(ctx).Model(&ConnectMeetingGuestGrant{}).
		Where("active=? AND joined_at IS NOT NULL AND (presence_checked_at IS NULL OR presence_checked_at<=?)", true, now.Add(-guestPresenceInterval)).
		Distinct("call_id").Order("call_id").Limit(50).Pluck("call_id", &calls).Error; e != nil {
		return 0, e
	}
	joined := func(callID string) *gorm.DB {
		return s.db.WithContext(ctx).Model(&ConnectMeetingGuestGrant{}).Where("call_id=? AND active=? AND joined_at IS NOT NULL", callID, true)
	}
	n := 0
	var failures []error
	for _, callID := range calls {
		if ctx.Err() != nil {
			break
		}
		// evict ends the media of the call's joined guests matching where.
		evict := func(where string, args ...any) {
			var grants []ConnectMeetingGuestGrant
			if e := joined(callID).Where(where, args...).Order("id").Find(&grants).Error; e != nil {
				failures = append(failures, e)
				return
			}
			for _, g := range grants {
				revoked, e := s.revokeMeetingGuestGrant(ctx, g)
				if e != nil {
					failures = append(failures, e)
					continue
				}
				if revoked {
					n++
				}
			}
		}
		overdue := now.Add(-guestAloneWindow)
		var call CommunicationCall
		e := s.db.WithContext(ctx).Where("id=?", callID).Limit(1).Find(&call).Error
		present := false
		if e == nil {
			item, cancel := context.WithTimeout(ctx, communicationJobItemDeadline)
			present, e = s.meetingCallHasMember(item, call.Room)
			cancel()
		}
		if e != nil {
			failures = append(failures, e)
			if e := joined(callID).Updates(map[string]any{"presence_checked_at": now, "presence_failures": gorm.Expr("presence_failures+1")}).Error; e != nil {
				failures = append(failures, e)
				continue
			}
			evict("presence_failures>=? OR (alone_since IS NOT NULL AND alone_since<=?)", guestPresenceMaxFailures, overdue)
			continue
		}
		if present {
			if e := joined(callID).Updates(map[string]any{"alone_since": nil, "presence_checked_at": now, "presence_failures": 0}).Error; e != nil {
				failures = append(failures, e)
			}
			continue
		}
		if e := joined(callID).Where("alone_since IS NULL").Update("alone_since", now).Error; e != nil {
			failures = append(failures, e)
			continue
		}
		if e := joined(callID).Updates(map[string]any{"presence_checked_at": now, "presence_failures": 0}).Error; e != nil {
			failures = append(failures, e)
			continue
		}
		evict("alone_since<=?", overdue)
	}
	return n, errors.Join(failures...)
}
