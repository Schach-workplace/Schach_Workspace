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

const (
	// guestPresenceInterval is how often one call's room is asked.
	guestPresenceInterval = 10 * time.Second
	// guestAloneWindow is how long a guest may be in a call without a member
	// (a member's reconnect or a short drop does not evict guests).
	guestAloneWindow = 2 * time.Minute
)

// meetingCallHasMember reports whether the provider room has a participant
// that is not a meeting guest. An unreachable or unreadable provider is an
// error; an unknown room has no member.
func (s *Server) meetingCallHasMember(ctx context.Context, room string) (bool, error) {
	if room == "" {
		return false, nil
	}
	data, e := s.liveKitRoomService(ctx, "ListParticipants", map[string]string{"room": room})
	if e != nil {
		return false, e
	}
	if len(data) == 0 {
		return false, nil
	}
	var listed struct {
		Participants []struct {
			Identity string `json:"identity"`
		} `json:"participants"`
	}
	if json.Unmarshal(data, &listed) != nil {
		return false, errors.New("call provider participants unreadable")
	}
	for _, p := range listed.Participants {
		if p.Identity != "" && !strings.HasPrefix(p.Identity, guestIdentityPrefix) {
			return true, nil
		}
	}
	return false, nil
}

// RunMeetingGuestPresence checks, at most every guestPresenceInterval per
// call, the rooms that have joined guests. A room with a member clears the
// guests' alone mark; a room without one marks them, and guests marked for
// guestAloneWindow lose their grant (with provider removal). An unanswered
// provider query changes nothing: guest media is then bounded by the other
// checks (revocation job, occurrence end plus grace).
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
		var call CommunicationCall
		if e := s.db.WithContext(ctx).Where("id=?", callID).Limit(1).Find(&call).Error; e != nil {
			failures = append(failures, e)
			continue
		}
		item, cancel := context.WithTimeout(ctx, communicationJobItemDeadline)
		present, e := s.meetingCallHasMember(item, call.Room)
		cancel()
		if e != nil {
			failures = append(failures, e)
			if e := joined(callID).Update("presence_checked_at", now).Error; e != nil {
				failures = append(failures, e)
			}
			continue
		}
		if present {
			if e := joined(callID).Updates(map[string]any{"alone_since": nil, "presence_checked_at": now}).Error; e != nil {
				failures = append(failures, e)
			}
			continue
		}
		if e := joined(callID).Where("alone_since IS NULL").Update("alone_since", now).Error; e != nil {
			failures = append(failures, e)
			continue
		}
		if e := joined(callID).Update("presence_checked_at", now).Error; e != nil {
			failures = append(failures, e)
			continue
		}
		var alone []ConnectMeetingGuestGrant
		if e := joined(callID).Where("alone_since<=?", now.Add(-guestAloneWindow)).Order("id").Find(&alone).Error; e != nil {
			failures = append(failures, e)
			continue
		}
		for _, g := range alone {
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
	return n, errors.Join(failures...)
}
