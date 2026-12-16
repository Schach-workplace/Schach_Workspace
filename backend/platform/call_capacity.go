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
	// callCapacityDefault is the size the media gate is run at (E020: 25
	// mixed participants). Raise CALL_MAX_PARTICIPANTS only with load
	// evidence for the larger size.
	callCapacityDefault = 25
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
// window: states after accepted are bounded by the expiry sweeper and the
// provider reconciliation, which move the person to left.
func participantHoldsSeat(p CommunicationCallParticipant, now time.Time) bool {
	if p.DeviceID == "" || !in(p.State, liveParticipantStates...) {
		return false
	}
	if p.State == participantAccepted {
		return p.ReservedAt != nil && now.Sub(*p.ReservedAt) < callSeatHold
	}
	return true
}

// requireCallSeat refuses a person without a seat when the call is at its
// cap. It must run right before reserveCallParticipant, in the transaction
// that holds the call row lock. A call that is no longer active is left to
// the reservation, which names the reason.
func (s *Server) requireCallSeat(tx *gorm.DB, call CommunicationCall, userID string, now time.Time) error {
	if call.State != "active" {
		return nil
	}
	var rows []CommunicationCallParticipant
	if e := tx.Where("call_id=? AND device_id<>'' AND state IN ?", call.ID, liveParticipantStates).Find(&rows).Error; e != nil {
		return e
	}
	taken := 0
	for _, p := range rows {
		if !participantHoldsSeat(p, now) {
			continue
		}
		if p.UserID == userID {
			return nil
		}
		taken++
	}
	if capacity := s.callCapacity(); taken >= capacity {
		return callFull(capacity)
	}
	return nil
}
