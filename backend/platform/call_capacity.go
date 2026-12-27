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
	// callCapacityDefault is the product limit for every call, huddle and
	// voice room that is no meeting (product owner, 2026-12-17). There everybody
	// may speak, so it stays small.
	callCapacityDefault = 50
	callCapacityMin     = 2
	// callCapacityMax is the product limit of a meeting (product owner,
	// 2026-12-26). A real media server is not load tested with it yet
	// (docs/connect-2.0/lab/MEETING_CAPACITY.md).
	callCapacityMax = 500
	// meetingFreeSpeakers: this many people come into a meeting with their
	// microphone, camera and screen: everybody (product owner, 2026-12-27).
	// MEETING_FREE_SPEAKERS can lower it for a server that is too weak; whoever
	// comes after them listens until a host lets them speak (meeting_large.go).
	meetingFreeSpeakers = callCapacityMax
	// callSeatHold: an accepted person who has not reached signaling holds
	// the seat as long as the last join token (2 minutes) can still be used,
	// with a margin, so a late join never makes the call larger than its cap.
	callSeatHold = 2*time.Minute + 5*time.Second
)

// configureCallCapacity reads CALL_MAX_PARTICIPANTS and MEETING_FREE_SPEAKERS.
func configureCallCapacity(options *Options) error {
	for _, setting := range []struct {
		name string
		min  int
		to   *int
	}{{"CALL_MAX_PARTICIPANTS", callCapacityMin, &options.CallCapacity}, {"MEETING_FREE_SPEAKERS", 1, &options.MeetingFreeSpeakers}} {
		raw := os.Getenv(setting.name)
		if raw == "" {
			continue
		}
		n, e := strconv.Atoi(raw)
		if e != nil || n < setting.min || n > callCapacityMax {
			return invalid(fmt.Sprintf("%s must be between %d and %d", setting.name, setting.min, callCapacityMax))
		}
		*setting.to = n
	}
	return nil
}

// callCapacity is the cap of a meeting: CALL_MAX_PARTICIPANTS, or 500.
func (s *Server) callCapacity() int {
	if s.opts.CallCapacity > 0 {
		return s.opts.CallCapacity
	}
	return callCapacityMax
}

// callCapacityOf is the cap of this call. Without a meeting there is no host
// who could keep hundreds of people quiet, so it is never above 50.
func (s *Server) callCapacityOf(tx *gorm.DB, call CommunicationCall) (int, error) {
	_, meeting, e := meetingCallBinding(tx, call.CompanyID, call.ID)
	if e != nil || meeting {
		return s.callCapacity(), e
	}
	return min(s.callCapacity(), callCapacityDefault), nil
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
// a seat. Every call, meeting, huddle and voice room is capped. A stage
// (T043) caps only its speakers: its listeners follow the stage's own
// audience cap (default and ceiling 100, admitToStage) and its own check, so
// a listener seat is neither refused here nor counted against the people who
// are capped. speakers names the stage's speakers (stageSpeakerSet); a guest
// never joins a stage and stays capped. callSeatExempt (tests) frees more.
func (s *Server) callSeatCapped(call CommunicationCall, seat callSeat, speakers map[string]bool) bool {
	if call.Stage && seat.UserID != "" && !speakers[seat.UserID] {
		return false
	}
	return s.callSeatExempt == nil || !s.callSeatExempt(call, seat)
}

// stageSpeakerSet lists the people with the speaker role in a stage session
// (nil for any other call). A role from an older membership epoch still
// counts here: that only ever counts someone more, never less; admitToStage
// resets the joining person's own stale role before the seat check.
func stageSpeakerSet(tx *gorm.DB, call CommunicationCall) (map[string]bool, error) {
	if !call.Stage {
		return nil, nil
	}
	var ids []string
	if e := tx.Model(&ConnectStageParticipant{}).Where("call_id=? AND role=?", call.ID, stageSpeaker).Pluck("user_id", &ids).Error; e != nil {
		return nil, e
	}
	out := map[string]bool{}
	for _, id := range ids {
		out[id] = true
	}
	return out, nil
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
	if call.State != "active" {
		return nil
	}
	speakers, e := stageSpeakerSet(tx, call)
	if e != nil {
		return e
	}
	if !s.callSeatCapped(call, seat, speakers) {
		return nil
	}
	taken, held, e := s.callSeatsTaken(tx, call, seat, speakers, now)
	if e != nil || held {
		return e
	}
	capacity, e := s.callCapacityOf(tx, call)
	if e != nil {
		return e
	}
	if taken >= capacity {
		return callFull(capacity)
	}
	return nil
}

// requireStageSpeakerSeat (T043) is the cap check of a promotion: a listener
// who becomes a speaker starts to count, so the other capped seats must leave
// room for them. It runs under the call row lock, like requireCallSeat.
func (s *Server) requireStageSpeakerSeat(tx *gorm.DB, call CommunicationCall, userID string, now time.Time) error {
	speakers, e := stageSpeakerSet(tx, call)
	if e != nil {
		return e
	}
	if speakers == nil {
		speakers = map[string]bool{}
	}
	speakers[userID] = true
	if !s.callSeatCapped(call, callSeat{UserID: userID}, speakers) {
		return nil
	}
	taken, _, e := s.callSeatsTaken(tx, call, callSeat{UserID: userID}, speakers, now)
	if e != nil {
		return e
	}
	capacity, e := s.callCapacityOf(tx, call)
	if e != nil {
		return e
	}
	if taken >= capacity {
		return callFull(capacity)
	}
	return nil
}

// callSeatsTaken counts the capped seats of a call other than seat's, and
// reports whether seat already holds one.
func (s *Server) callSeatsTaken(tx *gorm.DB, call CommunicationCall, seat callSeat, speakers map[string]bool, now time.Time) (int, bool, error) {
	held := false
	var rows []CommunicationCallParticipant
	if e := tx.Where("call_id=? AND device_id<>'' AND state IN ?", call.ID, liveParticipantStates).Find(&rows).Error; e != nil {
		return 0, false, e
	}
	taken := 0
	members := map[string]bool{}
	for _, p := range rows {
		if !participantHoldsSeat(p, now) || !s.callSeatCapped(call, callSeat{UserID: p.UserID}, speakers) {
			continue
		}
		members[p.UserID] = true
		if seat.UserID != "" && p.UserID == seat.UserID {
			held = true
			continue
		}
		taken++
	}
	var grants []ConnectMeetingGuestGrant
	if e := tx.Where("call_id=? AND active=?", call.ID, true).Find(&grants).Error; e != nil {
		return 0, false, e
	}
	guests := map[string]bool{}
	for _, g := range grants {
		if !guestHoldsSeat(g, now) || guests[g.GuestID] || !s.callSeatCapped(call, callSeat{GuestID: g.GuestID}, speakers) {
			continue
		}
		guests[g.GuestID] = true
		if seat.GuestID != "" && g.GuestID == seat.GuestID {
			held = true
			continue
		}
		taken++
	}
	// T042: someone in a breakout room of the call, or on the way back from
	// one, holds their seat there; a person is counted once.
	places, e := breakoutSeats(tx, call, now)
	if e != nil {
		return 0, false, e
	}
	for _, place := range places {
		id := place.PrincipalID
		self := callSeat{UserID: id}
		if place.PrincipalKind == principalGuest {
			self = callSeat{GuestID: id}
		}
		if members[id] || guests[id] || !s.callSeatCapped(call, self, speakers) {
			continue
		}
		if (seat.UserID != "" && seat.UserID == id) || (seat.GuestID != "" && seat.GuestID == id) {
			held = true
			continue
		}
		taken++
	}
	return taken, held, nil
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
