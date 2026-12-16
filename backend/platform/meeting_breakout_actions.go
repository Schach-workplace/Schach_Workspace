package platform

import (
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"
)

// T042: the breakout actions of hosts and participants, and the views.
// Every action is audited (connect_meeting_breakout*); one that changes
// nothing answers changed=false and writes nothing.

type breakoutPersonInput struct {
	Kind string `json:"kind"`
	ID   string `json:"id"`
}

type breakoutAssignmentInput struct {
	Kind   string `json:"kind"`
	ID     string `json:"id"`
	RoomID string `json:"roomId"`
}

type breakoutStayed struct {
	Kind   string `json:"kind"`
	ID     string `json:"id"`
	Reason string `json:"reason"`
}

// breakoutAction runs one moderator action on the occurrence's breakout set
// under the T039 locks and authority (is-moderator seam: moderation.role),
// and answers with the caller's new view. The set is zero when none exists.
// closing actions stay possible in an ended or cancelled meeting.
func (s *Server) breakoutAction(w http.ResponseWriter, r *http.Request, closing bool, fn func(*moderation, *ConnectBreakoutSet) (map[string]any, error)) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	now := time.Now().UTC()
	var x *moderation
	var view breakoutView
	var extra map[string]any
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		if a.previewOnly() {
			return missing()
		}
		o, e := lockOccurrence(tx, a, current.ID, r.PathValue("oid"))
		if e != nil {
			return e
		}
		c, e := lockMeetingControl(tx, current, o)
		if e != nil {
			return e
		}
		self, e := readParticipant(tx, a.CompanyID, o.ID, a.UserID, true)
		if e != nil {
			return e
		}
		x = &moderation{tx: tx, a: a, m: current, o: o, c: c, now: now, role: meetingRoleOf(a, current, c, self)}
		if x.role == meetingRoleNone {
			return denied()
		}
		if self.Removed {
			return meetingRemovedError()
		}
		if !moderatorRole(x.role) {
			return moderationDenied("moderator_only", "Only the host or a co-host can do this.")
		}
		if !closing {
			if c.EndedAt != nil {
				return meetingEndedForAllError()
			}
			if current.State != meetingScheduled || o.State != meetingScheduled {
				return meetingCancelledError()
			}
		}
		if o.CallID != "" {
			if e := tx.Where("company_id=? AND id=?", a.CompanyID, o.CallID).Limit(1).Find(&x.call).Error; e != nil {
				return e
			}
			if !breakoutCallLive(x.call) {
				x.call = CommunicationCall{}
			}
		}
		b, e := lockBreakoutSet(tx, a.CompanyID, o.ID)
		if e != nil {
			return e
		}
		if b.State == breakoutOpen && !b.running(now) {
			// Past its deadline: close it here rather than wait for the job.
			users, e := closeBreakoutsLocked(tx, &b, breakoutReasonTimer, breakoutSystemActor, now)
			if e != nil {
				return e
			}
			x.notified = append(x.notified, users...)
		}
		if extra, e = fn(x, &b); e != nil {
			return e
		}
		view, e = loadBreakoutView(tx, a, current, o, now)
		return e
	})
	if e != nil {
		return e
	}
	for _, user := range x.notified {
		s.realtime.publishUser(m.CompanyID, user)
	}
	out := map[string]any{"changed": x.changed, "breakouts": view}
	for k, v := range extra {
		out[k] = v
	}
	return respond(w, 200, out)
}

// touchBreakouts applies updates to the set under its version.
func (x *moderation) touchBreakouts(b *ConnectBreakoutSet, updates map[string]any) error {
	updates["version"], updates["updated_at"] = b.Version+1, x.now
	res := x.tx.Model(&ConnectBreakoutSet{}).Where("id=? AND version=?", b.ID, b.Version).Updates(updates)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return conflict()
	}
	x.changed = true
	var fresh ConnectBreakoutSet
	e := x.tx.First(&fresh, "id=?", b.ID).Error
	*b = fresh
	return e
}

// notifyBreakouts is notify including the actor: their own call screen and
// other devices follow the frame as well.
func (x *moderation) notifyBreakouts(action string, users ...string) error {
	if len(users) == 0 {
		return nil
	}
	x.notified = append(x.notified, users...)
	return queueModerationNotices(x.tx, x.a.CompanyID, x.m.ConversationID, users, x.m.ID, x.o.ID, x.o.CallID, action, x.now)
}

// breakoutMembersInCall are the members in the meeting's main call or one of
// its breakout rooms: who an announcement or countdown is for.
func (x *moderation) breakoutMembersInCall(b ConnectBreakoutSet) ([]string, error) {
	users := []string{}
	e := x.tx.Raw(`SELECT user_id FROM communication_call_grants WHERE company_id=? AND call_id=? AND active=?
UNION SELECT principal_id FROM connect_breakout_assignments WHERE set_id=? AND in_room=? AND principal_kind=?`, b.CompanyID, b.CallID, true, b.ID, true, principalMember).Scan(&users).Error
	return users, e
}

// planAssignments stores planned rooms for people (nobody is moved).
func (x *moderation) planAssignments(b ConnectBreakoutSet, list []breakoutAssignmentInput) (int, error) {
	if len(list) > maxBreakoutAssignments {
		return 0, invalid("Too many people at once.")
	}
	rooms, e := breakoutRooms(x.tx, b.ID)
	if e != nil {
		return 0, e
	}
	known := map[string]bool{"": true}
	for _, room := range rooms {
		known[room.ID] = true
	}
	seen := map[string]bool{}
	changed := 0
	for _, in := range list {
		p := breakoutPrincipal{Kind: in.Kind, ID: in.ID}
		if !clean(p.ID, 80) || (p.Kind != principalMember && p.Kind != principalGuest) || seen[p.ID] {
			return 0, invalid("Choose each person once.")
		}
		seen[p.ID] = true
		if !known[in.RoomID] {
			return 0, breakoutRoomNotFound()
		}
		current, e := readBreakoutAssignment(x.tx, b.CompanyID, b.OccurrenceID, p.ID)
		if e != nil {
			return 0, e
		}
		if in.RoomID != "" {
			ok := false
			if p, ok, e = breakoutPrincipalAdmitted(x.tx, x.m, x.o, p, x.now); e != nil {
				return 0, e
			} else if !ok {
				return 0, participantNotFound()
			}
		}
		if current.RoomID == in.RoomID && (in.RoomID == "" || current.MemberEpoch == p.Epoch) {
			continue
		}
		if _, e := placeBreakoutPrincipal(x.tx, b, p, in.RoomID, false, x.a.UserID, x.now); e != nil {
			return 0, e
		}
		changed++
	}
	return changed, nil
}

// planBreakouts: POST .../breakouts {expectedVersion, rooms: [{id?, name,
// people: [{kind,id}]}]}. Replaces the whole plan while the rooms are not
// open; a room named by id is kept, the others are new.
func (s *Server) planBreakouts(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedVersion int64 `json:"expectedVersion"`
		Rooms           []struct {
			ID     string                `json:"id"`
			Name   string                `json:"name"`
			People []breakoutPersonInput `json:"people"`
		} `json:"rooms"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if len(input.Rooms) < 1 || len(input.Rooms) > maxBreakoutRooms {
		return invalid("Make between 1 and 20 rooms.")
	}
	names := map[string]bool{}
	for i := range input.Rooms {
		name, ok := cleanBreakoutText(input.Rooms[i].Name, maxBreakoutRoomName, false)
		if !ok || names[strings.ToLower(name)] {
			return invalid("Give each room its own name of at most 60 characters.")
		}
		names[strings.ToLower(name)] = true
		input.Rooms[i].Name = name
	}
	return s.breakoutAction(w, r, false, func(x *moderation, b *ConnectBreakoutSet) (map[string]any, error) {
		if b.State == breakoutOpen {
			return nil, breakoutsOpenError()
		}
		if b.Version != input.ExpectedVersion {
			return nil, conflict()
		}
		if b.ID == "" {
			*b = ConnectBreakoutSet{ID: newID("bset"), OccurrenceID: x.o.ID, CompanyID: x.a.CompanyID, MeetingID: x.m.ID, ConversationID: x.m.ConversationID, State: breakoutPlanned, Version: 1, CreatedBy: x.a.UserID, CreatedAt: x.now, UpdatedAt: x.now}
			if e := x.tx.Create(b).Error; e != nil {
				return nil, e
			}
			x.changed = true
		} else if e := x.touchBreakouts(b, map[string]any{}); e != nil {
			return nil, e
		}
		before, e := breakoutRooms(x.tx, b.ID)
		if e != nil {
			return nil, e
		}
		unused := map[string]bool{}
		for _, room := range before {
			unused[room.ID] = true
		}
		list := []breakoutAssignmentInput{}
		planned := map[string]bool{}
		for i, room := range input.Rooms {
			if room.ID == "" {
				room.ID = newID("brk")
				if e := x.tx.Create(&ConnectBreakoutRoom{ID: room.ID, SetID: b.ID, CompanyID: b.CompanyID, Name: room.Name, Position: i}).Error; e != nil {
					return nil, e
				}
			} else {
				if !unused[room.ID] {
					return nil, breakoutRoomNotFound()
				}
				delete(unused, room.ID)
				if e := x.tx.Model(&ConnectBreakoutRoom{}).Where("id=?", room.ID).Updates(map[string]any{"name": room.Name, "position": i}).Error; e != nil {
					return nil, e
				}
			}
			for _, p := range room.People {
				list = append(list, breakoutAssignmentInput{Kind: p.Kind, ID: p.ID, RoomID: room.ID})
				planned[p.ID] = true
			}
		}
		var rows []ConnectBreakoutAssignment
		if e := x.tx.Where("set_id=? AND room_id<>''", b.ID).Order("principal_id").Find(&rows).Error; e != nil {
			return nil, e
		}
		for _, row := range rows {
			if !planned[row.PrincipalID] {
				if _, e := placeBreakoutPrincipal(x.tx, *b, row.principal(), "", false, x.a.UserID, x.now); e != nil {
					return nil, e
				}
			}
		}
		if _, e := x.planAssignments(*b, list); e != nil {
			return nil, e
		}
		for id := range unused {
			if e := x.tx.Where("id=? AND set_id=?", id, b.ID).Delete(&ConnectBreakoutRoom{}).Error; e != nil {
				return nil, e
			}
		}
		return nil, x.audit("breakouts_planned", map[string]any{"rooms": len(before)}, map[string]any{"rooms": len(input.Rooms), "people": len(list)})
	})
}

// assignBreakouts: POST .../breakouts/assign {expectedVersion, assignments}.
// Changes the plan for some people ("" roomId: the main room) while the
// rooms are not open. Open rooms: /move.
func (s *Server) assignBreakouts(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedVersion int64                     `json:"expectedVersion"`
		Assignments     []breakoutAssignmentInput `json:"assignments"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	return s.breakoutAction(w, r, false, func(x *moderation, b *ConnectBreakoutSet) (map[string]any, error) {
		if b.ID == "" {
			return nil, breakoutRoomNotFound()
		}
		if b.State == breakoutOpen {
			return nil, breakoutsOpenError()
		}
		if b.Version != input.ExpectedVersion {
			return nil, conflict()
		}
		changed, e := x.planAssignments(*b, input.Assignments)
		if e != nil || changed == 0 {
			return nil, e
		}
		if e := x.touchBreakouts(b, map[string]any{}); e != nil {
			return nil, e
		}
		return nil, x.audit("breakouts_assigned", nil, map[string]any{"assignments": input.Assignments})
	})
}

// openBreakouts: POST .../breakouts/open {expectedVersion, durationSeconds?}.
// A new generation: every room gets a new provider room, and everyone in the
// plan who is in the meeting, on a client that can follow, is moved.
func (s *Server) openBreakouts(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedVersion int64 `json:"expectedVersion"`
		DurationSeconds int64 `json:"durationSeconds"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.DurationSeconds != 0 && (input.DurationSeconds < 60 || input.DurationSeconds > int64(maxBreakoutDuration/time.Second)) {
		return invalid("Choose a duration between 1 minute and 12 hours.")
	}
	if !s.callsConfigured() {
		return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
	}
	return s.breakoutAction(w, r, false, func(x *moderation, b *ConnectBreakoutSet) (map[string]any, error) {
		if b.ID == "" {
			return nil, breakoutRoomNotFound()
		}
		if b.State == breakoutOpen {
			return nil, breakoutsOpenError()
		}
		if b.Version != input.ExpectedVersion {
			return nil, conflict()
		}
		if x.call.ID == "" {
			return nil, &apiError{409, "meeting_not_started", "Start the meeting's call first.", nil}
		}
		var planned []ConnectBreakoutAssignment
		if e := x.tx.Where("set_id=? AND room_id<>''", b.ID).Order("principal_id").Find(&planned).Error; e != nil {
			return nil, e
		}
		stayed := []breakoutStayed{}
		moving := []ConnectBreakoutAssignment{}
		members, guests := map[string]int{}, map[string]int{}
		for _, row := range planned {
			p, ok, e := breakoutPrincipalAdmitted(x.tx, x.m, x.o, row.principal(), x.now)
			if e != nil {
				return nil, e
			}
			if !ok || p.Epoch != row.MemberEpoch {
				stayed = append(stayed, breakoutStayed{p.Kind, p.ID, breakoutNotInMeeting})
				continue
			}
			if ok, e := breakoutClientFollows(x.tx, x.call, p); e != nil {
				return nil, e
			} else if !ok {
				stayed = append(stayed, breakoutStayed{p.Kind, p.ID, breakoutUnsupportedClient})
				continue
			}
			moving = append(moving, row)
			if p.Kind == principalGuest {
				guests[row.RoomID]++
			} else {
				members[row.RoomID]++
			}
		}
		for room := range guests {
			if members[room] == 0 {
				return nil, breakoutGuestAloneError()
			}
		}
		updates := map[string]any{"state": breakoutOpen, "call_id": x.call.ID, "generation": b.Generation + 1, "opened_at": x.now, "opened_by": x.a.UserID, "closes_at": nil,
			"closed_at": nil, "closed_by": "", "close_reason": "", "moderator_absent_since": nil, "presence_checked_at": nil}
		if input.DurationSeconds > 0 {
			updates["closes_at"] = x.now.Add(time.Duration(input.DurationSeconds) * time.Second)
		}
		if e := x.touchBreakouts(b, updates); e != nil {
			return nil, e
		}
		rooms, e := breakoutRooms(x.tx, b.ID)
		if e != nil {
			return nil, e
		}
		for _, room := range rooms {
			if e := x.tx.Model(&ConnectBreakoutRoom{}).Where("id=?", room.ID).Update("media_room", newID("room")).Error; e != nil {
				return nil, e
			}
		}
		users := []string{}
		for _, row := range moving {
			if _, e := placeBreakoutPrincipal(x.tx, *b, row.principal(), row.RoomID, true, x.a.UserID, x.now); e != nil {
				return nil, e
			}
			if row.PrincipalKind == principalMember {
				users = append(users, row.PrincipalID)
			}
		}
		if e := x.audit("breakouts_opened", nil, map[string]any{"generation": b.Generation, "rooms": len(rooms), "moved": len(moving), "stayed": stayed, "closesAt": b.ClosesAt}); e != nil {
			return nil, e
		}
		return map[string]any{"stayed": stayed}, x.notifyBreakouts("breakout_opened", users...)
	})
}

// moveBreakout: POST .../breakouts/move {kind, id, roomId, generation}. Moves
// one person while the rooms are open ("" roomId: the main room). generation
// is the person's assignment generation the mover saw (0: none).
func (s *Server) moveBreakout(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Kind       string `json:"kind"`
		ID         string `json:"id"`
		RoomID     string `json:"roomId"`
		Generation int64  `json:"generation"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	return s.breakoutAction(w, r, false, func(x *moderation, b *ConnectBreakoutSet) (map[string]any, error) {
		if b.State != breakoutOpen {
			return nil, breakoutsClosedError()
		}
		p := breakoutPrincipal{Kind: input.Kind, ID: input.ID}
		t, e := x.target(moderationSpec{needModerator, targetAny}, moderationInput{Action: "breakout_move", TargetKind: p.Kind, TargetID: p.ID})
		if e != nil {
			return nil, e
		}
		if t.role == meetingRoleHost && x.role != meetingRoleHost {
			return nil, moderationDenied("target_is_host", "Nobody can do this to the host.")
		}
		current, e := readBreakoutAssignment(x.tx, b.CompanyID, b.OccurrenceID, p.ID)
		if e != nil {
			return nil, e
		}
		if current.Generation != input.Generation {
			return nil, breakoutStaleError()
		}
		if input.RoomID == "" {
			if !current.InRoom {
				return nil, nil
			}
		} else if p, e = x.breakoutMoveAllowed(*b, p, current, input.RoomID); e != nil {
			return nil, e
		} else if current.holds(p) && current.RoomID == input.RoomID {
			return nil, nil
		}
		next, e := placeBreakoutPrincipal(x.tx, *b, p, input.RoomID, input.RoomID != "", x.a.UserID, x.now)
		if e != nil {
			return nil, e
		}
		if e := x.touchBreakouts(b, map[string]any{}); e != nil {
			return nil, e
		}
		from := ""
		if current.InRoom {
			from = current.RoomID
		}
		if e := x.audit("breakout_moved", map[string]any{"targetKind": p.Kind, "targetId": p.ID, "roomId": from, "generation": current.Generation}, map[string]any{"targetKind": p.Kind, "targetId": p.ID, "roomId": input.RoomID, "generation": next.Generation}); e != nil {
			return nil, e
		}
		if p.Kind == principalGuest {
			return nil, nil
		}
		return nil, x.notifyBreakouts("breakout_moved", p.ID)
	})
}

// breakoutMoveAllowed: the room exists, the person is in the meeting on a
// client that can follow, and a guest gets a room with a member. It returns
// the person with their current membership.
func (x *moderation) breakoutMoveAllowed(b ConnectBreakoutSet, p breakoutPrincipal, current ConnectBreakoutAssignment, roomID string) (breakoutPrincipal, error) {
	var room ConnectBreakoutRoom
	if e := x.tx.Where("id=? AND set_id=?", roomID, b.ID).Limit(1).Find(&room).Error; e != nil {
		return p, e
	}
	if room.ID == "" {
		return p, breakoutRoomNotFound()
	}
	p, ok, e := breakoutPrincipalAdmitted(x.tx, x.m, x.o, p, x.now)
	if e != nil {
		return p, e
	}
	if !ok {
		return p, participantNotFound()
	}
	if !current.holds(p) {
		if ok, e := breakoutClientFollows(x.tx, x.call, p); e != nil {
			return p, e
		} else if !ok {
			return p, breakoutUnsupportedError()
		}
	}
	if p.Kind != principalGuest {
		return p, nil
	}
	var members int64
	if e := x.tx.Model(&ConnectBreakoutAssignment{}).Where("set_id=? AND room_id=? AND in_room=? AND principal_kind=?", b.ID, room.ID, true, principalMember).Count(&members).Error; e != nil {
		return p, e
	}
	if members == 0 {
		return p, breakoutGuestAloneError()
	}
	return p, nil
}

// announceBreakouts: POST .../breakouts/announce {generation, retryKey, text}.
// One text for the main room and every breakout room. Members get a frame and
// read it in the breakout view; guests get it with their session poll.
func (s *Server) announceBreakouts(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Generation int64  `json:"generation"`
		RetryKey   string `json:"retryKey"`
		Text       string `json:"text"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	text, ok := cleanBreakoutText(strings.ReplaceAll(input.Text, "\r\n", "\n"), maxBreakoutAnnouncement, true)
	if !ok || !clean(input.RetryKey, 100) {
		return invalid("Write an announcement of at most 500 characters.")
	}
	return s.breakoutAction(w, r, false, func(x *moderation, b *ConnectBreakoutSet) (map[string]any, error) {
		if b.State != breakoutOpen {
			return nil, breakoutsClosedError()
		}
		if b.Generation != input.Generation {
			return nil, breakoutStaleError()
		}
		var existing ConnectBreakoutAnnouncement
		if e := x.tx.Where("set_id=? AND author_id=? AND retry_key=?", b.ID, x.a.UserID, input.RetryKey).Limit(1).Find(&existing).Error; e != nil {
			return nil, e
		}
		if existing.ID != "" {
			if existing.Text != text || existing.Generation != b.Generation {
				return nil, conflict()
			}
			return nil, nil
		}
		var sent int64
		if e := x.tx.Model(&ConnectBreakoutAnnouncement{}).Where("set_id=? AND generation=?", b.ID, b.Generation).Count(&sent).Error; e != nil {
			return nil, e
		}
		if sent >= maxBreakoutAnnouncements {
			return nil, &apiError{429, "breakout_announcement_limit", "This is too many announcements for one opening.", nil}
		}
		row := ConnectBreakoutAnnouncement{ID: newID("bann"), CompanyID: b.CompanyID, SetID: b.ID, Generation: b.Generation, AuthorID: x.a.UserID, RetryKey: input.RetryKey, Text: text, CreatedAt: x.now}
		if e := x.tx.Create(&row).Error; e != nil {
			return nil, e
		}
		x.changed = true
		// The text itself is not copied into the audit trail.
		if e := x.audit("breakouts_announced", nil, map[string]any{"announcementId": row.ID, "generation": b.Generation}); e != nil {
			return nil, e
		}
		users, e := x.breakoutMembersInCall(*b)
		if e != nil {
			return nil, e
		}
		return nil, x.notifyBreakouts("breakout_announcement", users...)
	})
}

// closeBreakouts: POST .../breakouts/close {generation, afterSeconds?,
// cancel?}. Closes now, starts a countdown that the server ends, or (cancel)
// stops a running countdown. A repeat for an opening already closed changes
// nothing; one for an older opening is refused.
func (s *Server) closeBreakouts(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Generation   int64 `json:"generation"`
		AfterSeconds int64 `json:"afterSeconds"`
		Cancel       bool  `json:"cancel"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.AfterSeconds < 0 || input.AfterSeconds > int64(maxBreakoutCountdown/time.Second) || (input.Cancel && input.AfterSeconds != 0) {
		return invalid("Choose a countdown of at most one hour.")
	}
	return s.breakoutAction(w, r, true, func(x *moderation, b *ConnectBreakoutSet) (map[string]any, error) {
		if b.ID == "" || b.Generation != input.Generation {
			return nil, breakoutStaleError()
		}
		if b.State != breakoutOpen {
			if input.Cancel {
				return nil, breakoutsClosedError()
			}
			return nil, nil
		}
		before := b.ClosesAt
		switch {
		case input.Cancel:
			if before == nil {
				return nil, nil
			}
			if e := x.touchBreakouts(b, map[string]any{"closes_at": nil}); e != nil {
				return nil, e
			}
			if e := x.audit("breakouts_countdown_cancelled", map[string]any{"closesAt": before}, map[string]any{"generation": b.Generation}); e != nil {
				return nil, e
			}
		case input.AfterSeconds > 0:
			at := x.now.Add(time.Duration(input.AfterSeconds) * time.Second)
			if e := x.touchBreakouts(b, map[string]any{"closes_at": at}); e != nil {
				return nil, e
			}
			if e := x.audit("breakouts_countdown_started", map[string]any{"closesAt": before}, map[string]any{"generation": b.Generation, "closesAt": at}); e != nil {
				return nil, e
			}
		default:
			users, e := closeBreakoutsLocked(x.tx, b, breakoutReasonHost, x.a.UserID, x.now)
			x.notified, x.changed = append(x.notified, users...), true
			return nil, e
		}
		users, e := x.breakoutMembersInCall(*b)
		if e != nil {
			return nil, e
		}
		return nil, x.notifyBreakouts("breakout_countdown", users...)
	})
}

// returnFromBreakout: POST .../breakouts/return {generation}. A member leaves
// their breakout room for the main room. Guests cannot: they go only where a
// host sends them.
func (s *Server) returnFromBreakout(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input struct {
		Generation int64 `json:"generation"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := time.Now().UTC()
	changed := false
	var view breakoutView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, o, e := meetingOccurrenceRead(tx, a, m.ID, r.PathValue("oid"))
		if e != nil {
			return e
		}
		if !a.can(roomCall) {
			return denied()
		}
		b, e := lockBreakoutSet(tx, a.CompanyID, o.ID)
		if e != nil {
			return e
		}
		place, e := readBreakoutAssignment(tx, a.CompanyID, o.ID, a.UserID)
		if e != nil {
			return e
		}
		if place.PrincipalID == "" {
			return breakoutNotAssignedError()
		}
		if place.InRoom {
			if place.Generation != input.Generation {
				return breakoutStaleError()
			}
			if e := returnToMain(tx, b, place, breakoutReturnedSelf, a.UserID, now); e != nil {
				return e
			}
			changed = true
		}
		view, e = loadBreakoutView(tx, a, current, o, now)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"changed": changed, "breakouts": view})
}

// --- Views ---------------------------------------------------------------------

type breakoutAnnouncementView struct {
	ID         string    `json:"id"`
	Text       string    `json:"text"`
	AuthorName string    `json:"authorName"`
	CreatedAt  time.Time `json:"createdAt"`
}

type breakoutRoomView struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// breakoutPersonView is a moderator's view of one person.
type breakoutPersonView struct {
	Kind       string `json:"kind"`
	ID         string `json:"id"`
	Name       string `json:"name"`
	Role       string `json:"role"`
	RoomID     string `json:"roomId"`
	InRoom     bool   `json:"inRoom"`
	Generation int64  `json:"generation"`
	InCall     bool   `json:"inCall"`
	// Supported: this person's app can follow a move (older ones cannot).
	Supported bool `json:"supported"`
}

type breakoutMeView struct {
	// Place is "main" or "room".
	Place      string `json:"place"`
	RoomID     string `json:"roomId"`
	RoomName   string `json:"roomName"`
	Generation int64  `json:"generation"`
	CanReturn  bool   `json:"canReturn"`
}

type breakoutView struct {
	MeetingID    string `json:"meetingId"`
	OccurrenceID string `json:"occurrenceId"`
	CallID       string `json:"callId"`
	// State is none, planned, open or closed.
	State      string     `json:"state"`
	Generation int64      `json:"generation"`
	Version    int64      `json:"version"`
	ClosesAt   *time.Time `json:"closesAt"`
	// ServerTime lets a client show the countdown on the server's clock.
	ServerTime    time.Time                  `json:"serverTime"`
	CloseReason   string                     `json:"closeReason"`
	CanManage     bool                       `json:"canManage"`
	Me            breakoutMeView             `json:"me"`
	Rooms         []breakoutRoomView         `json:"rooms"`
	People        []breakoutPersonView       `json:"people"`
	Announcements []breakoutAnnouncementView `json:"announcements"`
}

func breakoutAnnouncements(tx *gorm.DB, b ConnectBreakoutSet) ([]breakoutAnnouncementView, error) {
	out := []breakoutAnnouncementView{}
	e := tx.Table("connect_breakout_announcements AS n").Select("n.id, n.text, u.name AS author_name, n.created_at").Joins("JOIN users u ON u.id=n.author_id").
		Where("n.set_id=? AND n.generation=?", b.ID, b.Generation).Order("n.created_at DESC,n.id DESC").Limit(shownBreakoutAnnouncements).Scan(&out).Error
	return out, e
}

// loadBreakoutView: a moderator sees every room and person; anyone else only
// their own room.
func loadBreakoutView(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, now time.Time) (breakoutView, error) {
	v := breakoutView{MeetingID: m.ID, OccurrenceID: o.ID, CallID: o.CallID, State: "none", ServerTime: now, Me: breakoutMeView{Place: "main"}, Rooms: []breakoutRoomView{}, People: []breakoutPersonView{}, Announcements: []breakoutAnnouncementView{}}
	c, e := readMeetingControl(tx, m, o)
	if e != nil {
		return v, e
	}
	self, e := readParticipant(tx, a.CompanyID, o.ID, a.UserID, false)
	if e != nil {
		return v, e
	}
	v.CanManage = moderatorRole(meetingRoleOf(a, m, c, self)) && !self.Removed && c.EndedAt == nil && m.State == meetingScheduled && o.State == meetingScheduled
	var b ConnectBreakoutSet
	if e := tx.Where("company_id=? AND occurrence_id=?", a.CompanyID, o.ID).Limit(1).Find(&b).Error; e != nil {
		return v, e
	}
	running := b.ID != "" && b.running(now)
	if b.ID != "" {
		v.State, v.Generation, v.Version, v.CloseReason = b.State, b.Generation, b.Version, b.CloseReason
		if running {
			v.ClosesAt = b.ClosesAt
		} else if b.State == breakoutOpen {
			v.State, v.CloseReason = breakoutClosed, breakoutReasonTimer
		}
	}
	rooms, e := breakoutRooms(tx, b.ID)
	if e != nil {
		return v, e
	}
	place, e := readBreakoutAssignment(tx, a.CompanyID, o.ID, a.UserID)
	if e != nil {
		return v, e
	}
	v.Me.Generation = place.Generation
	for _, room := range rooms {
		mine := running && place.holds(breakoutPrincipal{principalMember, a.UserID, a.Epoch}) && place.RoomID == room.ID && !self.Removed
		if mine {
			v.Me.Place, v.Me.RoomID, v.Me.RoomName, v.Me.CanReturn = "room", room.ID, room.Name, true
		}
		if mine || v.CanManage {
			v.Rooms = append(v.Rooms, breakoutRoomView{ID: room.ID, Name: room.Name})
		}
	}
	if running && !self.Removed {
		if v.Announcements, e = breakoutAnnouncements(tx, b); e != nil {
			return v, e
		}
	}
	if v.CanManage {
		v.People, e = breakoutPeople(tx, a, m, o, b, running)
	}
	return v, e
}

// breakoutPeople lists whom a moderator can place: the meeting's people (the
// T039 view) and its invitees.
func breakoutPeople(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, b ConnectBreakoutSet, running bool) ([]breakoutPersonView, error) {
	people := []breakoutPersonView{}
	state, e := loadModerationView(tx, a, m, o)
	if e != nil {
		return people, e
	}
	places := map[string]ConnectBreakoutAssignment{}
	if b.ID != "" {
		var rows []ConnectBreakoutAssignment
		if e := tx.Where("set_id=?", b.ID).Find(&rows).Error; e != nil {
			return people, e
		}
		for _, row := range rows {
			places[row.PrincipalID] = row
		}
	}
	follows, e := breakoutFollowers(tx, m.CompanyID, o.CallID)
	if e != nil {
		return people, e
	}
	add := func(kind, id, name, role string, inCall bool) {
		row := places[id]
		can, known := follows[id]
		inRoom := running && row.InRoom
		people = append(people, breakoutPersonView{Kind: kind, ID: id, Name: name, Role: role, RoomID: row.RoomID, InRoom: inRoom, Generation: row.Generation, InCall: inCall, Supported: can || !known || inRoom})
	}
	seen := map[string]bool{}
	for _, p := range state.Participants {
		seen[p.ID] = true
		if !p.Removed {
			add(p.Kind, p.ID, p.Name, p.Role, p.InCall)
		}
	}
	var invited []User
	if e := tx.Select("id", "name").Where("id IN (SELECT user_id FROM connect_meeting_invitees WHERE company_id=? AND meeting_id=?)", m.CompanyID, m.ID).Order("name,id").Limit(maxBreakoutAssignments).Find(&invited).Error; e != nil {
		return people, e
	}
	for _, u := range invited {
		if !seen[u.ID] {
			seen[u.ID] = true
			add(principalMember, u.ID, u.Name, meetingRoleParticipant, false)
		}
	}
	return people, nil
}

// getBreakouts: GET .../breakouts, read like the meeting.
func (s *Server) getBreakouts(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	return s.readBreakouts(w, r, func(tx *gorm.DB, a *conversationScope) (ConnectMeeting, ConnectMeetingOccurrence, error) {
		return meetingOccurrenceRead(tx, a, m.ID, r.PathValue("oid"))
	})
}

// getCallBreakouts: GET /calls/{call}/breakouts, the same view for a client
// that knows only its call; 404 for a call that is no meeting's.
func (s *Server) getCallBreakouts(w http.ResponseWriter, r *http.Request) error {
	if _, _, e := s.authenticate(r); e != nil {
		return e
	}
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	return s.readBreakouts(w, r, func(tx *gorm.DB, a *conversationScope) (ConnectMeeting, ConnectMeetingOccurrence, error) {
		o, e := meetingOccurrenceForCall(tx, call)
		if e == nil && o.ID == "" {
			e = missing()
		}
		if e != nil {
			return ConnectMeeting{}, o, e
		}
		return meetingOccurrenceRead(tx, a, o.MeetingID, o.ID)
	})
}

func (s *Server) readBreakouts(w http.ResponseWriter, r *http.Request, find func(*gorm.DB, *conversationScope) (ConnectMeeting, ConnectMeetingOccurrence, error)) error {
	var view breakoutView
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		m, o, e := find(tx, a)
		if e != nil {
			return e
		}
		view, e = loadBreakoutView(tx, a, m, o, time.Now().UTC())
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, view)
}

// guestBreakoutView is what an admitted guest learns in its session poll: its
// own place and, while rooms are open, the countdown and announcements. It is
// there without rooms too, so a guest page knows to say it can follow a move.
type guestBreakoutView struct {
	Open          bool                       `json:"open"`
	Place         string                     `json:"place"`
	RoomID        string                     `json:"roomId"`
	RoomName      string                     `json:"roomName"`
	Generation    int64                      `json:"generation"`
	ClosesAt      *time.Time                 `json:"closesAt"`
	ServerTime    time.Time                  `json:"serverTime"`
	Announcements []breakoutAnnouncementView `json:"announcements"`
}

func loadGuestBreakoutView(tx *gorm.DB, gc *guestContext, now time.Time) (*guestBreakoutView, error) {
	if gc.Guest.State != guestAdmitted {
		return nil, nil
	}
	v := &guestBreakoutView{Place: "main", ServerTime: now, Announcements: []breakoutAnnouncementView{}}
	b, e := openBreakoutSetForCall(tx, gc.Guest.CompanyID, gc.Occurrence.CallID)
	if e != nil || !b.running(now) {
		return v, e
	}
	v.Open, v.ClosesAt = true, b.ClosesAt
	place, e := readBreakoutAssignment(tx, gc.Guest.CompanyID, gc.Occurrence.ID, gc.Guest.ID)
	if e != nil {
		return nil, e
	}
	v.Generation = place.Generation
	if place.InRoom {
		var room ConnectBreakoutRoom
		if e := tx.First(&room, "id=? AND set_id=?", place.RoomID, b.ID).Error; e != nil {
			return nil, e
		}
		v.Place, v.RoomID, v.RoomName = "room", room.ID, room.Name
	}
	v.Announcements, e = breakoutAnnouncements(tx, b)
	return v, e
}

func (s *Server) meetingBreakoutRoutes() {
	const base = "/api/companies/{cid}/meetings/{mid}/occurrences/{oid}/breakouts"
	s.route("GET "+base, s.getBreakouts)
	s.route("POST "+base, s.planBreakouts)
	s.route("POST "+base+"/assign", s.assignBreakouts)
	s.route("POST "+base+"/open", s.openBreakouts)
	s.route("POST "+base+"/move", s.moveBreakout)
	s.route("POST "+base+"/announce", s.announceBreakouts)
	s.route("POST "+base+"/close", s.closeBreakouts)
	s.route("POST "+base+"/return", s.returnFromBreakout)
	s.route("POST "+base+"/token", s.breakoutToken)
	s.route("GET /api/companies/{cid}/calls/{call}/breakouts", s.getCallBreakouts)
	s.route("GET /api/companies/{cid}/breakouts/{room}/transport/{path...}", s.breakoutGateway)
	s.guestRoute("POST /api/meeting-guest/breakouts/token", s.guestBreakoutToken)
	s.guestRoute("GET /api/meeting-guest/breakouts/{room}/transport/{path...}", s.guestBreakoutGateway)
}
