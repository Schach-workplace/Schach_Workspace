package platform

import (
	"fmt"
	"os"
	"strconv"
	"time"

	"gorm.io/gorm"
)

// T041.03: the participant cap of one call (F226). Every way into a call's
// media is a join token, and every token needs the person's reservation
// (T028), so the cap is decided where the reservation is taken: in the same
// transaction, under the room and call row locks. Of concurrent joins for the
// last seat exactly one succeeds; the others get 409 call_full.
//
// A seat is a person, not a device: a person who holds one keeps it through
// token refreshes, reconnects and a takeover by their other device. Service
// participants (recording, captions) have no participant row and take none.

const (
	// callCapacityDefault is the product limit for every call, meeting,
	// huddle and voice room (product owner, 2026-12-17). The plan's media gate
	// (E020) was written for 25: 50 people on a real media server are not load
	// tested yet (docs/connect-2.0/lab/MEETING_CAPACITY.md).
	callCapacityDefault = 50
	callCapacityMin     = 2
	callCapacityMax     = 150
	// callSeatHold: an accepted person who has not reached signaling holds
	// the seat as long as the last join token (2 minutes) can still be used,
	// with a margin, so a late join never makes the call larger than its cap.
	callSeatHold = 2*time.Minute + 5*time.Second
)

// configureCallCapacity reads CALL_MAX_PARTICIPANTS.
func configureCallCapacity(options *Options) error {
	raw := os.Getenv("CALL_MAX_PARTICIPANTS")
	if raw == "" {
		return nil
	}
	n, e := strconv.Atoi(raw)
	if e != nil || n < callCapacityMin || n > callCapacityMax {
		return invalid(fmt.Sprintf("CALL_MAX_PARTICIPANTS must be between %d and %d", callCapacityMin, callCapacityMax))
	}
	options.CallCapacity = n
	return nil
}

func (s *Server) callCapacity() int {
	if s.opts.CallCapacity > 0 {
		return s.opts.CallCapacity
	}
	return callCapacityDefault
}

func callFull(capacity int) error {
	return &apiError{409, "call_full", fmt.Sprintf("This call is full (%d people). You can join when someone leaves.", capacity), nil}
}

// participantHoldsSeat: the person is in the call or can still enter with a
// token already issued. Unlike participantPresent this has no short connect
// window: states after accepted are bounded by RunCallParticipantExpiry, which
// moves the person to left after a reported or provider leave, or once the
// provider stops listing them (markListedParticipants).
func participantHoldsSeat(p CommunicationCallParticipant, now time.Time) bool {
	if p.DeviceID == "" || !in(p.State, liveParticipantStates...) {
		return false
	}
	if p.State == participantAccepted {
		return p.ReservedAt != nil && now.Sub(*p.ReservedAt) < callSeatHold
	}
	return true
}

// callSeat names who asks for a seat: a member (UserID) or a meeting guest
// (GuestID, T037). Guests hold no participant row; their seat is a live guest
// grant.
type callSeat struct {
	UserID  string
	GuestID string
}

// callSeatCapped is the one decision whether the participant cap applies to
// a seat. Every call, meeting, huddle and voice room is capped today.
// T043 (stages) sets callSeatExempt for a stage call's listeners: they follow
// the stage's own audience cap (default 100) and its own check, and an exempt
// seat is neither refused here nor counted against the people who are capped
// (the stage's speakers).
func (s *Server) callSeatCapped(call CommunicationCall, seat callSeat) bool {
	return s.callSeatExempt == nil || !s.callSeatExempt(call, seat)
}

// guestHoldsSeat: a guest grant that is connected, or still usable for a
// first connection (the token lives guestGrantTTL).
func guestHoldsSeat(g ConnectMeetingGuestGrant, now time.Time) bool {
	return g.Active && (g.JoinedAt != nil || g.ExpiresAt.After(now))
}

// requireCallSeat refuses a person without a seat when the call is at its
// cap. It must run right before the seat is taken (reserveCallParticipant for
// a member, the guest grant for a guest), in the transaction that holds the
// call row lock. A call that is no longer active is left to the reservation,
// which names the reason.
//
// Someone who already holds a seat is never refused: a token refresh, a
// guest's grant renewal, and T033's /renew and /handoff (which do not call
// this at all; they move or renew a seat the person holds). Members and
// guests both count.
func (s *Server) requireCallSeat(tx *gorm.DB, call CommunicationCall, seat callSeat, now time.Time) error {
	if call.State != "active" || !s.callSeatCapped(call, seat) {
		return nil
	}
	var rows []CommunicationCallParticipant
	if e := tx.Where("call_id=? AND device_id<>'' AND state IN ?", call.ID, liveParticipantStates).Find(&rows).Error; e != nil {
		return e
	}
	taken := 0
	for _, p := range rows {
		if !participantHoldsSeat(p, now) || !s.callSeatCapped(call, callSeat{UserID: p.UserID}) {
			continue
		}
		if seat.UserID != "" && p.UserID == seat.UserID {
			return nil
		}
		taken++
	}
	var grants []ConnectMeetingGuestGrant
	if e := tx.Where("call_id=? AND active=?", call.ID, true).Find(&grants).Error; e != nil {
		return e
	}
	guests := map[string]bool{}
	for _, g := range grants {
		if !guestHoldsSeat(g, now) || guests[g.GuestID] || !s.callSeatCapped(call, callSeat{GuestID: g.GuestID}) {
			continue
		}
		if seat.GuestID != "" && g.GuestID == seat.GuestID {
			return nil
		}
		guests[g.GuestID] = true
		taken++
	}
	if capacity := s.callCapacity(); taken >= capacity {
		return callFull(capacity)
	}
	return nil
}

// markListedParticipants compares the people in a call with the provider's own
// participant list (RunCallOccupancy, every callOccupancyInterval). A
// connected person whose current grant the provider does not list gets
// provider_left_at, the mark a held-back provider leave sets: the expiry
// sweeper ends the participation after callReconnectGrace, so a client that
// crashed and whose "left" webhook was lost does not keep its seat. A client
// report, a provider join or a later list with the person clears the mark, so
// a live device is never removed by one stale answer. Nothing happens while
// the provider is unreachable (the caller has no list then).
func markListedParticipants(tx *gorm.DB, call CommunicationCall, listed []liveKitParticipant, now time.Time) error {
	present := map[string]bool{}
	for _, p := range listed {
		present[p.Identity] = true
	}
	var rows []CommunicationCallParticipant
	if e := lockCommunicationRow(tx, "UPDATE").Where("call_id=? AND device_id<>'' AND state IN ?", call.ID, []string{participantMediaActive, participantConnecting}).Order("user_id").Find(&rows).Error; e != nil {
		return e
	}
	var grants []CommunicationCallGrant
	if e := tx.Where("call_id=? AND active=?", call.ID, true).Find(&grants).Error; e != nil {
		return e
	}
	connected := map[string]bool{}
	for _, g := range grants {
		if present[g.Identity] {
			connected[g.UserID+"|"+g.DeviceID] = true
		}
	}
	for _, p := range rows {
		here := connected[p.UserID+"|"+p.DeviceID]
		var mark any
		switch {
		case here && p.ProviderLeftAt != nil:
		case !here && p.ProviderLeftAt == nil:
			mark = now
		default:
			continue
		}
		if e := updateParticipantColumns(tx, p, map[string]any{"provider_left_at": mark}); e != nil {
			return e
		}
	}
	// Guests have no participant row: a joined guest grant the provider has
	// not listed for callReconnectGrace loses its joined mark, so a guest
	// whose tab closed frees the seat once the grant's own token lifetime
	// has passed (guestHoldsSeat). A guest who connects again sets it anew.
	var guests []ConnectMeetingGuestGrant
	if e := tx.Where("call_id=? AND active=? AND joined_at IS NOT NULL AND joined_at<?", call.ID, true, now.Add(-callReconnectGrace)).Find(&guests).Error; e != nil {
		return e
	}
	for _, g := range guests {
		if present[g.Identity] {
			continue
		}
		if e := tx.Model(&ConnectMeetingGuestGrant{}).Where("id=? AND joined_at=?", g.ID, *g.JoinedAt).Update("joined_at", nil).Error; e != nil {
			return e
		}
	}
	return nil
}
