package platform

import (
	"time"

	"gorm.io/gorm"
)

// Large meetings: up to 500 people, and all of them may speak, show their
// camera and present, as in every meeting (owner, 2026-12-27).
//
// A server that cannot carry so many can set MEETING_FREE_SPEAKERS. Then
// whoever comes in after that number is a listener: they hear and see
// everything, write, vote and raise their hand, but publish nothing. The
// server enforces it with the rights that a host can take away too
// (moderatedSources), so an old client cannot get around it.
//
// A host or co-host is never a listener. "Ask to unmute" (request_unmute)
// makes a listener an ordinary participant, who turns on the microphone and
// the camera themselves; "Allow presenting" (allow_share) lets them present.
// So does coming in again while there is room.

// meetingEntry is read before the seat is taken and before the moderation row
// is written. Only a person who comes in for the first time can become a
// listener, so a speaker who lost the network comes back as a speaker. A
// listener who comes in again (not a new token for somebody who is inside)
// is an ordinary participant when there is room.
type meetingEntry struct {
	Listen bool // becomes a listener
	Speak  bool // is a listener no more
}

func (s *Server) readMeetingEntry(tx *gorm.DB, call CommunicationCall, seat callSeat, now time.Time) (meetingEntry, error) {
	var out meetingEntry
	bound, ok, e := meetingCallBinding(tx, call.CompanyID, call.ID)
	if e != nil || !ok {
		return out, e
	}
	p, e := readParticipant(tx, call.CompanyID, bound.OccurrenceID, seat.UserID+seat.GuestID, false)
	if e != nil {
		return out, e
	}
	first := p.JoinedAt == nil
	if !first && (!p.Listener || participantInCall(p, now)) {
		return out, nil
	}
	taken, _, e := s.callSeatsTaken(tx, call, seat, nil, now)
	free := s.opts.MeetingFreeSpeakers
	if free < 1 {
		free = meetingFreeSpeakers
	}
	return meetingEntry{Listen: first && taken >= free, Speak: !first && taken < free}, e
}

// applyMeetingEntry writes what readMeetingEntry decided. It runs after the
// moderation row was written (meetingMemberCallSources,
// meetingGuestCallSources) and before the grant reads what the person may
// publish. a is nil for a guest.
func applyMeetingEntry(tx *gorm.DB, a *conversationScope, call CommunicationCall, principal string, entry meetingEntry, now time.Time) error {
	if !entry.Listen && !entry.Speak {
		return nil
	}
	m, o, ok, e := meetingOfCall(tx, call)
	if e != nil || !ok {
		return e
	}
	c, e := readMeetingControl(tx, m, o)
	if e != nil {
		return e
	}
	p, e := readParticipant(tx, call.CompanyID, o.ID, principal, true)
	if e != nil || p.PrincipalID == "" {
		return e
	}
	if entry.Listen && a != nil && moderatorRole(meetingRoleOf(a, m, c, p)) {
		return nil
	}
	return tx.Model(&ConnectMeetingParticipant{}).Where("occurrence_id=? AND principal_id=?", o.ID, principal).Updates(map[string]any{
		"listener": entry.Listen, "audio_muted": entry.Listen || c.AudioLocked, "video_stopped": entry.Listen, "share_stopped": entry.Listen,
		"unmute_allowed": false, "unmute_requested_at": nil, "version": p.Version + 1, "updated_at": now}).Error
}

// endListening: a listener who gets a role may do what the role may do. The
// microphone and the camera stay off until they turn them on.
func (x *moderation) endListening(principal string) error {
	p, e := x.participant(principalMember, principal)
	if e != nil || !p.Listener {
		return e
	}
	p.Listener, p.ShareStopped = false, false
	if e := x.save(&p); e != nil {
		return e
	}
	return x.apply(p)
}

func listenerDenied() error {
	return moderationDenied("listener", "Many people are in this meeting. Raise your hand, and the host can let you speak.")
}
