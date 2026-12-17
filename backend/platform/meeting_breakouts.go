package platform

import (
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"gorm.io/gorm"
)

// T042: breakout rooms.
//
// A host or co-host (T039) splits a running meeting call into rooms. Each
// opened room is its own provider room with its own grants
// (meeting_breakout_access.go): the only way in is a grant for the room the
// server has the person in.
//
// One principal (member or guest) has one place per meeting occurrence,
// connect_breakout_assignments: a breakout room (in_room) or the main room.
// Every change of place happens under the meeting's room row lock
// (placeBreakoutPrincipal), which in one commit writes the new place under a
// new generation and ends every grant of the old place. A grant for the new
// place is issued only after that commit, and only once the provider
// confirmed that the old one is out (breakoutRemovalPending), so nobody hears
// or publishes in two rooms.
//
// Generations: the set's counts openings (each opening gives every room a new
// provider room), an assignment's counts the person's changes of place.
// Grants carry both, requests name the one they act on, and anything older is
// refused.
//
// Closing (by a moderator, the server timer, the end of the call or meeting,
// or no moderator left) is closeBreakoutsLocked, whoever triggers it:
// idempotent, and everyone's place becomes the main room.
// RunMeetingBreakouts (meeting_breakout_jobs.go) does it durably when no
// request does.
//
// Older clients cannot follow a move. A main-call grant records whether its
// client can (the "breakouts" field of the token request); a person on a
// client that cannot stays in the main room.
//
// Host actions and views: meeting_breakout_actions.go.

const (
	breakoutPlanned = "planned"
	breakoutOpen    = "open"
	breakoutClosed  = "closed"

	maxBreakoutRooms           = 20
	maxBreakoutAssignments     = 500
	maxBreakoutRoomName        = 60
	maxBreakoutAnnouncement    = 500
	maxBreakoutAnnouncements   = 100
	shownBreakoutAnnouncements = 20
	maxBreakoutCountdown       = time.Hour
	maxBreakoutDuration        = 12 * time.Hour

	// breakoutSystemActor is the audit actor of a change no person made.
	breakoutSystemActor = "system"

	breakoutReasonHost         = "host"
	breakoutReasonTimer        = "timer"
	breakoutReasonCallEnded    = "call_ended"
	breakoutReasonMeetingEnded = "meeting_ended"
	breakoutReasonCancelled    = "meeting_cancelled"
	breakoutReasonHostAbsent   = "host_absent"

	breakoutUnsupportedClient = "unsupported_client"
	breakoutNotInMeeting      = "not_in_meeting"
	breakoutOldMembership     = "membership_changed"
	breakoutReturnedSelf      = "self"
	breakoutReturnedAlone     = "guest_alone"
)

type ConnectBreakoutSet struct {
	ID                string     `gorm:"primaryKey;size:80"`
	OccurrenceID      string     `gorm:"size:80;not null;uniqueIndex:connect_breakout_sets_occurrence_key"`
	CompanyID         string     `gorm:"size:80;not null"`
	MeetingID         string     `gorm:"size:80;not null"`
	ConversationID    string     `gorm:"size:80;not null"`
	CallID            string     `gorm:"size:80;not null;default:'';index:connect_breakout_sets_call"`
	State             string     `gorm:"size:16;not null;check:connect_breakout_sets_state_check,state IN ('planned','open','closed') AND (state <> 'open' OR call_id <> '')"`
	Generation        int64      `gorm:"not null;default:0;check:connect_breakout_sets_generation_check,generation >= 0"`
	Version           int64      `gorm:"not null"`
	ClosesAt          *time.Time `gorm:""`
	OpenedAt          *time.Time `gorm:""`
	OpenedBy          string     `gorm:"size:80;not null;default:''"`
	ClosedAt          *time.Time `gorm:""`
	ClosedBy          string     `gorm:"size:80;not null;default:''"`
	CloseReason       string     `gorm:"size:32;not null;default:''"`
	PresenceCheckedAt *time.Time `gorm:"index:connect_breakout_sets_open,where:state = 'open'"`
	CreatedBy         string     `gorm:"size:80;not null"`
	CreatedAt         time.Time  `gorm:"not null"`
	UpdatedAt         time.Time  `gorm:"not null"`
}

func (ConnectBreakoutSet) TableName() string { return "connect_breakout_sets" }

// running: the rooms are open and their deadline has not passed. The server
// clock decides, also when the job that closes them is late.
func (b ConnectBreakoutSet) running(now time.Time) bool {
	return b.State == breakoutOpen && (b.ClosesAt == nil || now.Before(*b.ClosesAt))
}

type ConnectBreakoutRoom struct {
	ID        string `gorm:"primaryKey;size:80"`
	SetID     string `gorm:"size:80;not null;index:connect_breakout_rooms_set,priority:1"`
	CompanyID string `gorm:"size:80;not null"`
	Name      string `gorm:"size:240;not null"`
	Position  int    `gorm:"not null;index:connect_breakout_rooms_set,priority:2"`
	MediaRoom string `gorm:"size:80;not null;default:'';uniqueIndex:connect_breakout_rooms_media_key,where:media_room <> ''"`
}

func (ConnectBreakoutRoom) TableName() string { return "connect_breakout_rooms" }

type ConnectBreakoutAssignment struct {
	OccurrenceID  string `gorm:"primaryKey;size:80"`
	PrincipalID   string `gorm:"primaryKey;size:80"`
	PrincipalKind string `gorm:"size:8;not null;check:connect_breakout_assignments_kind_check,principal_kind IN ('member','guest')"`
	CompanyID     string `gorm:"size:80;not null"`
	SetID         string `gorm:"size:80;not null;index:connect_breakout_assignments_room,priority:1"`
	RoomID        string `gorm:"size:80;not null;default:'';index:connect_breakout_assignments_room,priority:2"`
	// MemberEpoch is the room membership the member was placed under: someone
	// who left the conversation and came back has to be placed again.
	MemberEpoch int64     `gorm:"not null;default:0"`
	InRoom      bool      `gorm:"not null;default:false;check:connect_breakout_assignments_place_check,NOT in_room OR room_id <> ''"`
	Generation  int64     `gorm:"not null;check:connect_breakout_assignments_generation_check,generation >= 1"`
	AssignedBy  string    `gorm:"size:80;not null"`
	UpdatedAt   time.Time `gorm:"not null"`
	// ReturnedAt: when the person last came back from a room to the main
	// room (a close or a return; not a removal). They keep their call seat
	// for callSeatHold, so the way back is never refused as full (T041).
	ReturnedAt *time.Time `gorm:""`
}

func (ConnectBreakoutAssignment) TableName() string { return "connect_breakout_assignments" }

type ConnectBreakoutGrant struct {
	ID             string     `gorm:"primaryKey;size:80"`
	CompanyID      string     `gorm:"size:80;not null"`
	OccurrenceID   string     `gorm:"size:80;not null;uniqueIndex:connect_breakout_grants_one_active,priority:1,where:active"`
	ConversationID string     `gorm:"size:80;not null"`
	SetID          string     `gorm:"size:80;not null"`
	RoomID         string     `gorm:"size:80;not null"`
	MediaRoom      string     `gorm:"size:80;not null"`
	CallID         string     `gorm:"size:80;not null;index:connect_breakout_grants_call,priority:1"`
	PrincipalKind  string     `gorm:"size:8;not null;check:connect_breakout_grants_kind_check,principal_kind IN ('member','guest')"`
	PrincipalID    string     `gorm:"size:80;not null;uniqueIndex:connect_breakout_grants_one_active,priority:2,where:active;index:connect_breakout_grants_call,priority:2"`
	DeviceID       string     `gorm:"size:80;not null;default:''"`
	SessionHash    string     `gorm:"size:64;not null;default:''"`
	MemberEpoch    int64      `gorm:"not null;default:0"`
	Identity       string     `gorm:"size:200;not null;uniqueIndex:connect_breakout_grants_identity_key"`
	SetGeneration  int64      `gorm:"not null"`
	Generation     int64      `gorm:"not null"`
	Active         bool       `gorm:"not null"`
	ExpiresAt      time.Time  `gorm:"not null"`
	JoinedAt       *time.Time `gorm:""`
	CheckedAt      time.Time  `gorm:"not null;index:connect_breakout_grants_checked,where:active"`
	AloneSince     *time.Time `gorm:""`
	CreatedAt      time.Time  `gorm:"not null"`
}

func (ConnectBreakoutGrant) TableName() string { return "connect_breakout_grants" }

type ConnectBreakoutAnnouncement struct {
	ID         string    `gorm:"primaryKey;size:80"`
	CompanyID  string    `gorm:"size:80;not null"`
	SetID      string    `gorm:"size:80;not null;uniqueIndex:connect_breakout_announcements_retry_key,priority:1;index:connect_breakout_announcements_recent,priority:1"`
	Generation int64     `gorm:"not null;index:connect_breakout_announcements_recent,priority:2"`
	AuthorID   string    `gorm:"size:80;not null;uniqueIndex:connect_breakout_announcements_retry_key,priority:2"`
	RetryKey   string    `gorm:"size:100;not null;uniqueIndex:connect_breakout_announcements_retry_key,priority:3"`
	Text       string    `gorm:"size:2000;not null"`
	CreatedAt  time.Time `gorm:"not null;index:connect_breakout_announcements_recent,priority:3"`
}

func (ConnectBreakoutAnnouncement) TableName() string { return "connect_breakout_announcements" }

// migrateMeetingBreakouts creates the T042 tables from the models (same CHECK,
// unique and index names as migration 97; its foreign keys are in the
// migration only, as for T037 and T039).
func migrateMeetingBreakouts(db *gorm.DB) error {
	return db.AutoMigrate(&ConnectBreakoutSet{}, &ConnectBreakoutRoom{}, &ConnectBreakoutAssignment{}, &ConnectBreakoutGrant{}, &ConnectBreakoutAnnouncement{})
}

// --- Errors ------------------------------------------------------------------

func breakoutsClosedError() error {
	return &apiError{409, "breakouts_closed", "The breakout rooms are closed.", nil}
}
func breakoutsOpenError() error {
	return &apiError{409, "breakouts_open", "The breakout rooms are already open.", nil}
}
func breakoutStaleError() error {
	return &apiError{409, "breakout_stale", "This breakout room assignment changed. Refresh and try again.", nil}
}
func breakoutNotAssignedError() error {
	return &apiError{403, "breakout_not_assigned", "You are not assigned to this breakout room.", nil}
}

// breakoutAssignedError: the person's place is a breakout room, so the main
// room gives no grant to a client that can follow them there.
func breakoutAssignedError() error {
	return &apiError{409, "breakout_assigned", "You are in a breakout room.", nil}
}

// breakoutMovingError: the provider has not confirmed yet that the person is
// out of the room they were in. The client asks again after a second.
func breakoutMovingError() error {
	return &apiError{409, "breakout_moving", "You are being moved. One moment.", nil}
}
func breakoutUnsupportedError() error {
	return &apiError{409, "breakout_unsupported", "This person's app cannot join breakout rooms. They stay in the main room.", nil}
}
func breakoutGuestAloneError() error {
	return &apiError{422, "breakout_guest_alone", "Put at least one member in every room that has a guest.", nil}
}
func breakoutRoomNotFound() error {
	return &apiError{404, "breakout_room_not_found", "This breakout room does not exist.", nil}
}

// cleanBreakoutText trims and refuses empty, over-long or control text; a
// line break is allowed only in an announcement.
func cleanBreakoutText(v string, max int, lines bool) (string, bool) {
	v = strings.TrimSpace(v)
	if v == "" || !utf8.ValidString(v) || utf8.RuneCountInString(v) > max {
		return "", false
	}
	for _, c := range v {
		// The zero width joiner (U+200D) is part of ordinary emoji.
		if unicode.In(c, unicode.Cc, unicode.Cf) && !(lines && c == '\n') && c != 0x200d {
			return "", false
		}
	}
	return v, true
}

// --- Places ------------------------------------------------------------------

// breakoutPrincipal is a member (with their current room membership epoch) or
// a guest (epoch 0).
type breakoutPrincipal struct {
	Kind, ID string
	Epoch    int64
}

func (a ConnectBreakoutAssignment) principal() breakoutPrincipal {
	return breakoutPrincipal{a.PrincipalKind, a.PrincipalID, a.MemberEpoch}
}

// holds: the assignment puts p in a room, under p's current membership.
func (a ConnectBreakoutAssignment) holds(p breakoutPrincipal) bool {
	return a.InRoom && a.MemberEpoch == p.Epoch
}

func lockBreakoutSet(tx *gorm.DB, companyID, occurrenceID string) (ConnectBreakoutSet, error) {
	var b ConnectBreakoutSet
	e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND occurrence_id=?", companyID, occurrenceID).Limit(1).Find(&b).Error
	return b, e
}

// openBreakoutSetForCall is the open set of a main call ("" ID when none).
func openBreakoutSetForCall(tx *gorm.DB, companyID, callID string) (ConnectBreakoutSet, error) {
	var b ConnectBreakoutSet
	if callID == "" {
		return b, nil
	}
	e := tx.Where("company_id=? AND call_id=? AND state=?", companyID, callID, breakoutOpen).Limit(1).Find(&b).Error
	return b, e
}

func breakoutRooms(tx *gorm.DB, setID string) ([]ConnectBreakoutRoom, error) {
	rooms := []ConnectBreakoutRoom{}
	if setID == "" {
		return rooms, nil
	}
	e := tx.Where("set_id=?", setID).Order("position,id").Find(&rooms).Error
	return rooms, e
}

func readBreakoutAssignment(tx *gorm.DB, companyID, occurrenceID, principalID string) (ConnectBreakoutAssignment, error) {
	var a ConnectBreakoutAssignment
	e := tx.Where("company_id=? AND occurrence_id=? AND principal_id=?", companyID, occurrenceID, principalID).Limit(1).Find(&a).Error
	return a, e
}

// placeBreakoutPrincipal writes a principal's place under a new generation
// and, in the same transaction, ends every grant that place does not cover:
// the breakout grants always, the main-call grants too when the new place is
// a room. The caller holds the meeting's room row lock.
func placeBreakoutPrincipal(tx *gorm.DB, b ConnectBreakoutSet, p breakoutPrincipal, roomID string, inRoom bool, by string, now time.Time) (ConnectBreakoutAssignment, error) {
	current, e := readBreakoutAssignment(tx, b.CompanyID, b.OccurrenceID, p.ID)
	if e != nil {
		return current, e
	}
	next := ConnectBreakoutAssignment{OccurrenceID: b.OccurrenceID, PrincipalID: p.ID, PrincipalKind: p.Kind, CompanyID: b.CompanyID, SetID: b.ID, RoomID: roomID, MemberEpoch: p.Epoch, InRoom: inRoom, Generation: current.Generation + 1, AssignedBy: by, UpdatedAt: now}
	if current.PrincipalID == "" {
		e = tx.Create(&next).Error
	} else {
		// T041: someone coming back from a room keeps a seat for the way
		// back; a removal (roomID "") keeps none.
		var returned *time.Time
		if current.InRoom && !inRoom && roomID != "" {
			returned = &now
		} else if !inRoom && roomID != "" {
			returned = current.ReturnedAt
		}
		next.ReturnedAt = returned
		e = tx.Model(&ConnectBreakoutAssignment{}).Where("occurrence_id=? AND principal_id=?", b.OccurrenceID, p.ID).
			Updates(map[string]any{"room_id": roomID, "in_room": inRoom, "member_epoch": p.Epoch, "generation": next.Generation, "assigned_by": by, "updated_at": now, "returned_at": returned}).Error
	}
	if e != nil {
		return next, e
	}
	if e := endBreakoutGrantsLocked(tx, tx.Where("occurrence_id=? AND principal_id=?", b.OccurrenceID, p.ID)); e != nil {
		return next, e
	}
	if inRoom {
		return next, endMainCallGrants(tx, b, p)
	}
	return next, nil
}

// returnToMain moves one person from their open room to the main room (the
// plan for a reopening stays) and audits why.
func returnToMain(tx *gorm.DB, b ConnectBreakoutSet, place ConnectBreakoutAssignment, reason, by string, now time.Time) error {
	next, e := placeBreakoutPrincipal(tx, b, place.principal(), place.RoomID, false, by, now)
	if e != nil {
		return e
	}
	return connectAudit(tx, b.CompanyID, by, "meeting:"+b.MeetingID, "connect_meeting_breakout_returned",
		map[string]any{"targetKind": place.PrincipalKind, "targetId": place.PrincipalID, "roomId": place.RoomID, "generation": place.Generation},
		map[string]any{"targetKind": place.PrincipalKind, "targetId": place.PrincipalID, "generation": next.Generation, "occurrenceId": b.OccurrenceID, "reason": reason})
}

// endBreakoutPlaces takes people whose access to the meeting ended (removed,
// left, lost the room) out of their breakout rooms, plan included, in the
// transaction that ended it. q selects connect_breakout_assignments rows.
func endBreakoutPlaces(tx, q *gorm.DB, by string, now time.Time) error {
	var rows []ConnectBreakoutAssignment
	if e := q.Where("room_id<>''").Order("occurrence_id,principal_id").Find(&rows).Error; e != nil {
		return e
	}
	for _, row := range rows {
		b := ConnectBreakoutSet{ID: row.SetID, CompanyID: row.CompanyID, OccurrenceID: row.OccurrenceID}
		if _, e := placeBreakoutPrincipal(tx, b, row.principal(), "", false, by, now); e != nil {
			return e
		}
	}
	return nil
}

// endBreakoutMemberPlaces is endBreakoutPlaces for the members of one
// conversation (user "": all of them), following the main-call grants ended
// by revokeRoomCallGrantsLocked and revokeReaderCallGrantsLocked. where
// narrows it further ("" for none).
func endBreakoutMemberPlaces(tx *gorm.DB, companyID, conversationID, userID, where string, args ...any) error {
	q := tx.Where("company_id=? AND principal_kind=? AND set_id IN (SELECT id FROM connect_breakout_sets WHERE company_id=? AND conversation_id=?)", companyID, principalMember, companyID, conversationID)
	if userID != "" {
		q = q.Where("principal_id=?", userID)
	}
	if where != "" {
		q = q.Where(where, args...)
	}
	return endBreakoutPlaces(tx, q, breakoutSystemActor, time.Now().UTC())
}

// closeBreakoutsLocked closes an open set: every grant of its rooms ends and
// everyone's place is the main room again, in one commit, with the provider
// rooms' deletion queued. Closing a set that is not open changes nothing. It
// returns the members to wake. The caller holds the meeting's room row lock.
func closeBreakoutsLocked(tx *gorm.DB, b *ConnectBreakoutSet, reason, by string, now time.Time) ([]string, error) {
	if b.State != breakoutOpen {
		return nil, nil
	}
	closed := tx.Model(&ConnectBreakoutSet{}).Where("id=? AND state=? AND generation=?", b.ID, breakoutOpen, b.Generation).Updates(map[string]any{
		"state": breakoutClosed, "closes_at": nil, "closed_at": now, "closed_by": by, "close_reason": reason, "version": gorm.Expr("version+1"), "updated_at": now})
	if closed.Error != nil || closed.RowsAffected == 0 {
		return nil, closed.Error
	}
	generation := b.Generation
	if e := tx.First(b, "id=?", b.ID).Error; e != nil {
		return nil, e
	}
	var inside []ConnectBreakoutAssignment
	if e := tx.Where("set_id=? AND in_room=?", b.ID, true).Order("principal_id").Find(&inside).Error; e != nil {
		return nil, e
	}
	users := []string{}
	for _, row := range inside {
		if _, e := placeBreakoutPrincipal(tx, *b, row.principal(), row.RoomID, false, by, now); e != nil {
			return nil, e
		}
		if row.PrincipalKind == principalMember {
			users = append(users, row.PrincipalID)
		}
	}
	// A grant without a place cannot exist; end any all the same.
	if e := endBreakoutGrantsLocked(tx, tx.Where("set_id=?", b.ID)); e != nil {
		return nil, e
	}
	rooms, e := breakoutRooms(tx, b.ID)
	if e != nil {
		return nil, e
	}
	for _, room := range rooms {
		if room.MediaRoom != "" {
			if e := enqueueBreakoutJob(tx, b.CompanyID, b.CallID, room.MediaRoom, "DeleteRoom", room.MediaRoom); e != nil {
				return nil, e
			}
		}
	}
	if e := connectAudit(tx, b.CompanyID, by, "meeting:"+b.MeetingID, "connect_meeting_breakouts_closed", map[string]any{"generation": generation}, map[string]any{"occurrenceId": b.OccurrenceID, "reason": reason, "returned": len(inside)}); e != nil {
		return nil, e
	}
	return users, queueModerationNotices(tx, b.CompanyID, b.ConversationID, users, b.MeetingID, b.OccurrenceID, b.CallID, "breakout_closed", now)
}

// closeBreakoutsForCall closes the set of a call that ends, in the
// transaction that ends it. SEAM (T028): call it from the one function that
// finishes a call.
func closeBreakoutsForCall(tx *gorm.DB, companyID, callID, reason, by string, now time.Time) error {
	b, e := openBreakoutSetForCall(tx, companyID, callID)
	if e != nil || b.ID == "" {
		return e
	}
	_, e = closeBreakoutsLocked(tx, &b, reason, by, now)
	return e
}
