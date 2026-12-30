package platform

import (
	"errors"
	"fmt"
	"net/http"
	"time"

	"gorm.io/gorm"
)

// T038: prejoin and lobby.
//
// One server admission state machine per meeting occurrence, for members and
// guests alike (admissionStep). Guests keep their T037 rows
// (connect_meeting_guests: waiting, admitted, removed, left); members get one
// connect_meeting_lobby_entries row per occurrence:
//
//	(none) --request--> waiting --admit--> admitted --leave--> left --rejoin--> admitted
//	                    waiting --reject--> rejected --request--> waiting
//	                   admitted --remove--> removed  --request--> waiting
//
// Policy (connect_meeting_lobbies, defaults when no row exists):
//   - The host and the co-hosts of the occurrence (T039, isMeetingHost)
//     never wait, is never refused for capacity and is not blocked by the
//     lock.
//   - lobby_mode "guests" (default): an invited member who was never turned
//     away enters at once (still taking a seat); everyone else (room members
//     who are not invited, anyone rejected or removed) waits. "everyone":
//     every non-host waits.
//   - locked: nobody new enters, members included (409 meeting_locked; a
//     guest link redemption too, without consuming a use). People already
//     waiting can still be admitted by the host, and people admitted earlier
//     rejoin without waiting again, unless they were removed.
//   - A rejected or removed person needs a new request: at most
//     meetingLobbyMaxRequests per occurrence, and not within
//     meetingLobbyRequestGap of the last decision (429 lobby_request_limited).
//     A rejected or removed guest needs a new link use (T037).
//   - Seats (T038.04): admitted members and admitted guests. One seat is always
//     held for the host, so capacity-1 other people fit. The capacity check and
//     the admission write happen in one transaction under the room row lock and
//     the occurrence row lock (lockAdmission), so the next concurrent admit is
//     409 meeting_full.
//
// Admission gates the call: no LiveKit grant before it. The member token path
// (callToken) and its per-second re-authorization ask meeting_call_seam.go
// (meetingCallAdmission, meetingCallMediaAllowed); guests already get grants
// only once admitted (meetingCallForGuest). An older client that goes straight
// to POST /start or to the call token makes the same request implicitly: it is
// recorded (and the host notified) and the answer is 409 meeting_lobby_waiting.
//
// The host is notified of every new waiting request (appendLobbyNotice): a
// meeting_lobby event in the meeting's room, its audience narrowed to the host,
// so it reaches the host's clients as a realtime hint frame and through the
// T026 notification center and push, and is shown only while the request is
// still waiting (meetingLobbyNoticeCurrent).

const (
	lobbyMember = "member"
	lobbyGuest  = "guest"

	lobbyWaiting  = "waiting"
	lobbyAdmitted = "admitted"
	lobbyRejected = "rejected"
	lobbyRemoved  = "removed"
	lobbyLeft     = "left"

	lobbyModeGuests   = "guests"
	lobbyModeEveryone = "everyone"

	admissionRequest = "request"
	admissionRejoin  = "rejoin"
	admissionAdmit   = "admit"
	admissionReject  = "reject"
	admissionRemove  = "remove"
	admissionLeave   = "leave"
	// admissionReadmit (T039): a moderator lets someone they turned away
	// (rejected or removed) back in at once; it clears the removal.
	admissionReadmit = "readmit"

	meetingCapacityDefault = callCapacityMax
	meetingCapacityMin     = 2
	meetingCapacityMax     = callCapacityMax
	// A person asks to enter one occurrence at most this often, and not
	// again within the gap after the host's last decision about them.
	meetingLobbyMaxRequests = 5
	meetingLobbyRequestGap  = 30 * time.Second
	meetingLobbyPollMs      = 3000
)

type ConnectMeetingLobby struct {
	OccurrenceID   string     `gorm:"primaryKey;size:80"`
	CompanyID      string     `gorm:"size:80;not null;uniqueIndex:connect_meeting_lobbies_call,priority:1,where:call_id <> ''"`
	MeetingID      string     `gorm:"size:80;not null"`
	ConversationID string     `gorm:"size:80;not null"`
	CallID         string     `gorm:"size:80;not null;default:'';uniqueIndex:connect_meeting_lobbies_call,priority:2,where:call_id <> ''"`
	Locked         bool       `gorm:"not null;default:false"`
	LockedBy       string     `gorm:"size:80;not null;default:''"`
	LockedAt       *time.Time `gorm:""`
	LobbyMode      string     `gorm:"size:16;not null;default:'guests';check:connect_meeting_lobbies_lobby_mode_check,lobby_mode IN ('guests','everyone')"`
	Capacity       int        `gorm:"not null;default:500;check:connect_meeting_lobbies_capacity_check,capacity BETWEEN 2 AND 500"`
	// BoundAt (T039, migration 94) is when CallID was bound: an adopted call
	// may be older than its meeting, and its host is not "away" before it.
	BoundAt   *time.Time `gorm:""`
	Version   int64      `gorm:"not null"`
	UpdatedAt time.Time  `gorm:"not null"`
}

func (ConnectMeetingLobby) TableName() string { return "connect_meeting_lobbies" }

type ConnectMeetingLobbyEntry struct {
	ID             string     `gorm:"primaryKey;size:80"`
	CompanyID      string     `gorm:"size:80;not null;index:connect_meeting_lobby_entries_occurrence,priority:1"`
	MeetingID      string     `gorm:"size:80;not null"`
	OccurrenceID   string     `gorm:"size:80;not null;index:connect_meeting_lobby_entries_occurrence,priority:2;uniqueIndex:connect_meeting_lobby_entries_member_key,priority:1"`
	ConversationID string     `gorm:"size:80;not null"`
	UserID         string     `gorm:"size:80;not null;uniqueIndex:connect_meeting_lobby_entries_member_key,priority:2"`
	State          string     `gorm:"size:16;not null;index:connect_meeting_lobby_entries_occurrence,priority:3;check:connect_meeting_lobby_entries_state_check,state IN ('waiting','admitted','rejected','removed','left')"`
	Version        int64      `gorm:"not null"`
	Requests       int        `gorm:"not null;default:0;check:connect_meeting_lobby_entries_requests_check,requests >= 0"`
	EndReason      string     `gorm:"size:32;not null;default:''"`
	DecidedBy      string     `gorm:"size:80;not null;default:''"`
	RequestedAt    *time.Time `gorm:""`
	AdmittedAt     *time.Time `gorm:""`
	DecidedAt      *time.Time `gorm:""`
	// TurnedAway is sticky: set when the host rejects or removes the person,
	// kept through later requests, leaves and rejoins, cleared only by an
	// explicit host admit. It, not the current state, decides auto-admit.
	TurnedAway bool      `gorm:"not null;default:false"`
	CreatedAt  time.Time `gorm:"not null"`
}

func (ConnectMeetingLobbyEntry) TableName() string { return "connect_meeting_lobby_entries" }

// ConnectMeetingLobbyNotice ties a host notification (a meeting_lobby event)
// to the request it announces, at the version that was waiting.
type ConnectMeetingLobbyNotice struct {
	EventID        string    `gorm:"primaryKey;size:80"`
	CompanyID      string    `gorm:"size:80;not null;index:connect_meeting_lobby_notices_subject,priority:1"`
	MeetingID      string    `gorm:"size:80;not null"`
	OccurrenceID   string    `gorm:"size:80;not null"`
	SubjectKind    string    `gorm:"size:8;not null;check:connect_meeting_lobby_notices_subject_kind_check,subject_kind IN ('member','guest')"`
	SubjectID      string    `gorm:"size:80;not null;index:connect_meeting_lobby_notices_subject,priority:2"`
	SubjectVersion int64     `gorm:"not null"`
	CreatedAt      time.Time `gorm:"not null"`
}

func (ConnectMeetingLobbyNotice) TableName() string { return "connect_meeting_lobby_notices" }

// migrateMeetingLobby creates the T038 tables from the models, which carry
// the same CHECKs, unique and index names as migration 93 (foreign keys are
// in migration 93 only, as for T037).
func migrateMeetingLobby(db *gorm.DB) error {
	return db.AutoMigrate(&ConnectMeetingLobby{}, &ConnectMeetingLobbyEntry{}, &ConnectMeetingLobbyNotice{})
}

// --- Errors ------------------------------------------------------------------

func meetingFullError() error {
	return &apiError{409, "meeting_full", "This meeting is full. The host can make room or raise the limit.", nil}
}
func meetingLockedError() error {
	return &apiError{409, "meeting_locked", "The host locked this meeting. Nobody new can join.", nil}
}
func meetingLobbyWaitingError() error {
	return &apiError{409, "meeting_lobby_waiting", "You are in the lobby. The host will let you in.", nil}
}
func lobbyRequestLimited() error {
	return &apiError{429, "lobby_request_limited", "Wait a moment before asking to join again.", nil}
}

// --- The state machine -------------------------------------------------------

// admissionStep is the one admission state machine (T038.03): for a member
// entry or a guest in state from, action gives the next state and its end
// reason, or the refusal. Policy (lock, mode, seats, rate) is decided by the
// callers; this only says which transitions exist.
func admissionStep(kind, from, action string) (string, string, error) {
	if kind == lobbyGuest {
		notWaiting := &apiError{409, "guest_not_waiting", "This guest is not waiting in the lobby.", nil}
		notActive := &apiError{409, "guest_not_active", "This guest already left or was removed.", nil}
		switch action {
		case admissionAdmit:
			if from == guestWaiting {
				return guestAdmitted, "", nil
			}
			return "", "", notWaiting
		case admissionReject:
			if from == guestWaiting {
				return guestRemoved, "denied", nil
			}
			return "", "", notWaiting
		case admissionRemove:
			switch from {
			case guestWaiting:
				return guestRemoved, "denied", nil
			case guestAdmitted:
				return guestRemoved, "removed", nil
			}
			return "", "", notActive
		case admissionLeave:
			if from == guestWaiting || from == guestAdmitted {
				return guestLeft, "left", nil
			}
		}
		// A guest never asks again with its session: that is a new redemption
		// of a link use, which the link's cap and the lock govern.
		return "", "", guestSessionEnded()
	}
	notWaiting := &apiError{409, "lobby_not_waiting", "This person is not waiting in the lobby.", nil}
	notActive := &apiError{409, "lobby_not_active", "This person is not in the meeting or its lobby.", nil}
	switch action {
	case admissionRequest:
		switch from {
		case "", lobbyRejected, lobbyRemoved, lobbyLeft, lobbyWaiting:
			return lobbyWaiting, "", nil
		case lobbyAdmitted:
			return lobbyAdmitted, "", nil
		}
	case admissionRejoin:
		if from == lobbyLeft || from == lobbyAdmitted {
			return lobbyAdmitted, "", nil
		}
		return "", "", &apiError{409, "lobby_not_admitted", "Ask to join again.", nil}
	case admissionAdmit:
		if from == lobbyWaiting {
			return lobbyAdmitted, "", nil
		}
		return "", "", notWaiting
	case admissionReject:
		if from == lobbyWaiting {
			return lobbyRejected, "rejected", nil
		}
		return "", "", notWaiting
	case admissionRemove:
		switch from {
		case lobbyWaiting:
			return lobbyRejected, "rejected", nil
		case lobbyAdmitted:
			return lobbyRemoved, "removed", nil
		}
		return "", "", notActive
	case admissionLeave:
		switch from {
		case lobbyAdmitted:
			return lobbyLeft, "left", nil
		case lobbyWaiting:
			return lobbyLeft, "withdrawn", nil
		}
		return "", "", notActive
	case admissionReadmit:
		if from == lobbyRemoved || from == lobbyRejected {
			return lobbyAdmitted, "", nil
		}
		return "", "", &apiError{409, "lobby_not_removed", "This person was not turned away.", nil}
	}
	return "", "", invalid("Unknown lobby action.")
}

// --- Host, settings and seats -------------------------------------------------

// meetingRoleInOccurrence is a's current T039 role in occurrence o (host,
// cohost, participant or none): the occurrence's host (the organizer unless
// the role moved), a co-host under the current room epoch, never someone
// removed from the occurrence, and only with full access and the right to
// join calls in the room.
func meetingRoleInOccurrence(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence) (string, error) {
	c, e := readMeetingControl(tx, m, o)
	if e != nil {
		return meetingRoleNone, e
	}
	p, e := readParticipant(tx, m.CompanyID, o.ID, a.UserID, false)
	if e != nil {
		return meetingRoleNone, e
	}
	return meetingRoleOf(a, m, c, lapseCohost(p, a.Epoch)), nil
}

// isMeetingHost is the one definition of a meeting host for admission and
// the live meeting: a moderator of the occurrence (T039: its host or a
// co-host; host and co-host are per occurrence).
func isMeetingHost(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence) (bool, error) {
	role, e := meetingRoleInOccurrence(tx, a, m, o)
	return moderatorRole(role), e
}

// meetingHostIDs are the occurrence's moderators: the people a lobby notice
// goes to and who enter without a lobby entry. A host removed from the
// occurrence is none; a co-host counts under the room epoch of the role.
func meetingHostIDs(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence) ([]string, error) {
	c, e := readMeetingControl(tx, m, o)
	if e != nil {
		return nil, e
	}
	var rows []ConnectMeetingParticipant
	if e := tx.Where("company_id=? AND occurrence_id=? AND principal_kind=? AND (role=? OR principal_id=?)", m.CompanyID, o.ID, principalMember, meetingRoleCohost, meetingHostOf(m, c)).Order("principal_id").Find(&rows).Error; e != nil {
		return nil, e
	}
	host, out := meetingHostOf(m, c), []string{}
	hostRemoved := false
	for _, p := range rows {
		if p.PrincipalID == host {
			hostRemoved = p.Removed
			continue
		}
		if p.Removed {
			continue
		}
		role, _, e := memberRoleIn(tx, m, c, p.PrincipalID)
		if e != nil {
			return nil, e
		}
		if role == meetingRoleCohost {
			out = append(out, p.PrincipalID)
		}
	}
	if !hostRemoved {
		out = append([]string{host}, out...)
	}
	return out, nil
}

func defaultMeetingLobby(m ConnectMeeting, o ConnectMeetingOccurrence) ConnectMeetingLobby {
	return ConnectMeetingLobby{OccurrenceID: o.ID, CompanyID: o.CompanyID, MeetingID: m.ID, ConversationID: o.ConversationID, LobbyMode: lobbyModeGuests, Capacity: meetingCapacityDefault}
}

// loadMeetingLobby reads an occurrence's admission settings, the defaults
// when none were saved (Version 0). Every write of the row happens under the
// occurrence row lock (lockAdmission).
func loadMeetingLobby(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence) (ConnectMeetingLobby, error) {
	var row ConnectMeetingLobby
	if e := tx.Where("company_id=? AND occurrence_id=?", o.CompanyID, o.ID).Limit(1).Find(&row).Error; e != nil {
		return row, e
	}
	if row.OccurrenceID == "" {
		return defaultMeetingLobby(m, o), nil
	}
	return row, nil
}

func saveMeetingLobby(tx *gorm.DB, l *ConnectMeetingLobby, now time.Time) error {
	if l.Version == 0 {
		l.Version, l.UpdatedAt = 1, now
		return tx.Create(l).Error
	}
	res := tx.Model(&ConnectMeetingLobby{}).Where("occurrence_id=? AND version=?", l.OccurrenceID, l.Version).Updates(map[string]any{
		"call_id": l.CallID, "locked": l.Locked, "locked_by": l.LockedBy, "locked_at": l.LockedAt, "lobby_mode": l.LobbyMode, "capacity": l.Capacity, "bound_at": l.BoundAt, "version": l.Version + 1, "updated_at": now})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return conflict()
	}
	l.Version, l.UpdatedAt = l.Version+1, now
	return nil
}

// lockAdmission takes, after the room row lock the caller's transaction
// already holds, the meeting and then the occurrence row, and reads the
// occurrence's admission settings. Every admission decision and every seat
// count runs under it.
func lockAdmission(tx *gorm.DB, a *conversationScope, meetingID, occurrenceID string) (ConnectMeeting, ConnectMeetingOccurrence, ConnectMeetingLobby, error) {
	m, e := lockMeeting(tx, a, meetingID)
	if e != nil {
		return m, ConnectMeetingOccurrence{}, ConnectMeetingLobby{}, e
	}
	o, e := lockOccurrence(tx, a, m.ID, occurrenceID)
	if e != nil {
		return m, o, ConnectMeetingLobby{}, e
	}
	l, e := loadMeetingLobby(tx, m, o)
	return m, o, l, e
}

// meetingSeatsTaken counts the occurrence's admitted members and guests.
func meetingSeatsTaken(tx *gorm.DB, companyID, occurrenceID string) (int64, error) {
	var members, guests int64
	if e := tx.Model(&ConnectMeetingLobbyEntry{}).Where("company_id=? AND occurrence_id=? AND state=?", companyID, occurrenceID, lobbyAdmitted).Count(&members).Error; e != nil {
		return 0, e
	}
	if e := tx.Model(&ConnectMeetingGuest{}).Where("company_id=? AND occurrence_id=? AND state=?", companyID, occurrenceID, guestAdmitted).Count(&guests).Error; e != nil {
		return 0, e
	}
	return members + guests, nil
}

// reserveMeetingSeat (T038.04) must run in the transaction that writes the
// admission, under lockAdmission: one seat is held for the host, so the
// capacity-th other person is refused with 409 meeting_full. T041: the
// capacity is never above the call's participant cap (callSeats, the server's
// callCapacity), so people are refused in the lobby and not after admission.
func reserveMeetingSeat(tx *gorm.DB, l ConnectMeetingLobby, callSeats int) error {
	taken, e := meetingSeatsTaken(tx, l.CompanyID, l.OccurrenceID)
	if e != nil {
		return e
	}
	if callSeats > 0 && callSeats < l.Capacity {
		if taken >= int64(callSeats-1) {
			// Raising the meeting's limit would not help: say why.
			return &apiError{409, "meeting_full", fmt.Sprintf("This meeting is full: a call holds at most %d people.", callSeats), nil}
		}
		return nil
	}
	if taken >= int64(l.Capacity-1) {
		return meetingFullError()
	}
	return nil
}

func meetingInvited(tx *gorm.DB, m ConnectMeeting, userID string) (bool, error) {
	var n int64
	e := tx.Model(&ConnectMeetingInvitee{}).Where("company_id=? AND meeting_id=? AND user_id=?", m.CompanyID, m.ID, userID).Count(&n).Error
	return n > 0, e
}

// meetingLobbyEntrants: which of users the lobby of o lets into the meeting
// without a new decision of the host: the host, people who are admitted or
// were admitted and left, and, while the meeting is unlocked and only guests
// wait, invited members who never asked to enter. Someone waiting, turned
// away or held back by the lock or "everyone waits" is not. It is the lobby
// half of the live meeting's audience (chat, hands, reactions and polls,
// meetingMemberAdmitted) and writes nothing. Seats do not count here.
func meetingLobbyEntrants(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence, users []string) (map[string]bool, error) {
	out := map[string]bool{}
	l, e := loadMeetingLobby(tx, m, o)
	if e != nil {
		return nil, e
	}
	for _, chunk := range chunkStrings(users, 500) {
		var entries []ConnectMeetingLobbyEntry
		if e := tx.Where("company_id=? AND occurrence_id=? AND user_id IN ?", o.CompanyID, o.ID, chunk).Find(&entries).Error; e != nil {
			return nil, e
		}
		decided := map[string]bool{}
		for _, entry := range entries {
			rejoins := entry.State == lobbyLeft && entry.AdmittedAt != nil && !entry.TurnedAway
			switch {
			case entry.State == lobbyAdmitted || rejoins:
				out[entry.UserID], decided[entry.UserID] = true, true
			case entry.State != lobbyLeft || entry.TurnedAway:
				decided[entry.UserID] = true
			}
		}
		if l.Locked || l.LobbyMode != lobbyModeGuests {
			continue
		}
		var invited []string
		if e := tx.Model(&ConnectMeetingInvitee{}).Where("company_id=? AND meeting_id=? AND user_id IN ?", m.CompanyID, m.ID, chunk).Pluck("user_id", &invited).Error; e != nil {
			return nil, e
		}
		for _, id := range invited {
			if !decided[id] {
				out[id] = true
			}
		}
	}
	hosts, e := meetingHostIDs(tx, m, o)
	if e != nil {
		return nil, e
	}
	for _, host := range hosts {
		out[host] = true
	}
	return out, nil
}

// --- Member requests ------------------------------------------------------------

type memberAdmission struct {
	Host     bool
	Entry    ConnectMeetingLobbyEntry
	Changed  bool
	Notified bool
}

func (r memberAdmission) admitted() bool { return r.Host || r.Entry.State == lobbyAdmitted }

func lockMemberEntry(tx *gorm.DB, occurrenceID, userID string) (ConnectMeetingLobbyEntry, error) {
	var entry ConnectMeetingLobbyEntry
	e := lockCommunicationRow(tx, "UPDATE").Where("occurrence_id=? AND user_id=?", occurrenceID, userID).Limit(1).Find(&entry).Error
	return entry, e
}

func updateLobbyEntry(tx *gorm.DB, entry *ConnectMeetingLobbyEntry, changes map[string]any) error {
	changes["version"] = entry.Version + 1
	res := tx.Model(&ConnectMeetingLobbyEntry{}).Where("id=? AND version=?", entry.ID, entry.Version).Updates(changes)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return conflict()
	}
	return tx.First(entry, "id=?", entry.ID).Error
}

// requestMeetingEntry is one member's request to enter an occurrence
// (T038.02/.03), shared by POST /lobby/join, POST /start and the call token
// path. The caller holds lockAdmission. Already admitted people (and hosts)
// pass at any time; an admitted person who left rejoins until the occurrence
// end plus meetingGuestOverrun; a new request needs the join window, an
// unlocked meeting and the request rate.
func requestMeetingEntry(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, l ConnectMeetingLobby, callSeats int, now time.Time) (memberAdmission, error) {
	var out memberAdmission
	if !a.can(roomCall) || a.previewOnly() {
		return out, denied()
	}
	// T039: an occurrence a host ended for everyone takes no request, not
	// even its host's.
	if e := meetingOccurrenceEndedForAll(tx, m.CompanyID, o.ID); e != nil {
		return out, e
	}
	if host, e := isMeetingHost(tx, a, m, o); e != nil {
		return out, e
	} else if host {
		out.Host = true
		return out, nil
	}
	entry, e := lockMemberEntry(tx, o.ID, a.UserID)
	if e != nil {
		return out, e
	}
	out.Entry = entry
	if entry.State == lobbyAdmitted || entry.State == lobbyWaiting {
		return out, nil
	}
	if m.State != meetingScheduled || o.State != meetingScheduled {
		return out, meetingCancelledError()
	}
	if entry.State == lobbyLeft && entry.AdmittedAt != nil && !entry.TurnedAway {
		if !now.Before(o.EndAt.Add(meetingGuestOverrun)) {
			return out, meetingNotOpenError()
		}
		if e := reserveMeetingSeat(tx, l, callSeats); e != nil {
			return out, e
		}
		to, _, e := admissionStep(lobbyMember, entry.State, admissionRejoin)
		if e != nil {
			return out, e
		}
		if e := updateLobbyEntry(tx, &entry, map[string]any{"state": to, "end_reason": "", "admitted_at": now}); e != nil {
			return out, e
		}
		out.Entry, out.Changed = entry, true
		return out, connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+m.ID, "connect_meeting_lobby_requested", map[string]any{"entryId": entry.ID, "state": lobbyLeft}, map[string]any{"entryId": entry.ID, "occurrenceId": o.ID, "state": to, "rejoin": true})
	}
	// A new request.
	if now.Before(o.StartAt.Add(-meetingJoinLead)) || !now.Before(o.EndAt) {
		return out, meetingNotOpenError()
	}
	if l.Locked {
		return out, meetingLockedError()
	}
	if entry.ID != "" && (entry.Requests >= meetingLobbyMaxRequests || entry.DecidedAt != nil && now.Before(entry.DecidedAt.Add(meetingLobbyRequestGap))) {
		return out, lobbyRequestLimited()
	}
	to, _, e := admissionStep(lobbyMember, entry.State, admissionRequest)
	if e != nil {
		return out, e
	}
	invited, e := meetingInvited(tx, m, a.UserID)
	if e != nil {
		return out, e
	}
	// Auto-admit only someone the host never turned away for this occurrence
	// (the sticky marker survives requests, leaves and rejoins).
	if l.LobbyMode == lobbyModeGuests && invited && !entry.TurnedAway {
		if e := reserveMeetingSeat(tx, l, callSeats); e != nil {
			return out, e
		}
		to = lobbyAdmitted
	}
	var admittedAt *time.Time
	if to == lobbyAdmitted {
		admittedAt = &now
	}
	before := entry.State
	if entry.ID == "" {
		entry = ConnectMeetingLobbyEntry{ID: newID("mlbe"), CompanyID: a.CompanyID, MeetingID: m.ID, OccurrenceID: o.ID, ConversationID: o.ConversationID, UserID: a.UserID,
			State: to, Version: 1, Requests: 1, RequestedAt: &now, AdmittedAt: admittedAt, CreatedAt: now}
		if e := tx.Create(&entry).Error; e != nil {
			return out, e
		}
	} else if e := updateLobbyEntry(tx, &entry, map[string]any{"state": to, "requests": entry.Requests + 1, "requested_at": now, "admitted_at": admittedAt, "end_reason": "", "decided_by": "", "decided_at": nil}); e != nil {
		return out, e
	}
	out.Entry, out.Changed = entry, true
	if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+m.ID, "connect_meeting_lobby_requested", map[string]any{"entryId": entry.ID, "state": before}, map[string]any{"entryId": entry.ID, "occurrenceId": o.ID, "state": to, "invited": invited}); e != nil {
		return out, e
	}
	if to == lobbyWaiting {
		out.Notified = true
		return out, appendLobbyNotice(tx, a, m, o, lobbyMember, entry.ID, entry.Version, now)
	}
	return out, nil
}

// admitFromCall admits one person who is already in the call that becomes the
// meeting's call (admitCallPeople, which checked the seats). entry is the
// person's locked row, with only UserID set when they never asked to enter.
func admitFromCall(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, entry *ConnectMeetingLobbyEntry, callID string, now time.Time) error {
	before, userID := entry.State, entry.UserID
	if entry.ID == "" {
		*entry = ConnectMeetingLobbyEntry{ID: newID("mlbe"), CompanyID: a.CompanyID, MeetingID: m.ID, OccurrenceID: o.ID, ConversationID: o.ConversationID, UserID: userID,
			State: lobbyAdmitted, Version: 1, AdmittedAt: &now, DecidedBy: a.UserID, CreatedAt: now}
		if e := tx.Create(entry).Error; e != nil {
			return e
		}
	} else if e := updateLobbyEntry(tx, entry, map[string]any{"state": lobbyAdmitted, "admitted_at": now, "end_reason": "", "decided_by": a.UserID}); e != nil {
		return e
	}
	if e := deleteLobbyNotices(tx, a.CompanyID, entry.ID); e != nil {
		return e
	}
	return connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+m.ID, "connect_meeting_lobby_admitted", map[string]any{"entryId": entry.ID, "userId": userID, "state": before}, map[string]any{"entryId": entry.ID, "userId": userID, "occurrenceId": o.ID, "state": lobbyAdmitted, "reason": "in_call", "callId": callID})
}

// meetingStartAdmission is the lobby step of POST /start (the caller holds the
// meeting and occurrence locks of startMeeting): the same request as POST
// /lobby/join. A caller who now waits gets pending, answered after commit.
func meetingStartAdmission(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, callSeats int, now time.Time) (pending error, err error) {
	l, e := loadMeetingLobby(tx, m, o)
	if e != nil {
		return nil, e
	}
	res, e := requestMeetingEntry(tx, a, m, o, l, callSeats, now)
	if e != nil {
		return nil, e
	}
	if !res.admitted() {
		return meetingLobbyWaitingError(), nil
	}
	if res.Changed {
		return nil, appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0)
	}
	return nil, nil
}

// endMemberMeetingGrants ends a member's active grants on the occurrence's
// call in the caller's transaction, queues the provider removal of each and
// ends the participation in T028's lifecycle (revokeCallGrantsLocked).
func endMemberMeetingGrants(tx *gorm.DB, l ConnectMeetingLobby, userID string) error {
	if l.CallID == "" {
		return nil
	}
	var call CommunicationCall
	if e := tx.Where("company_id=? AND id=?", l.CompanyID, l.CallID).Limit(1).Find(&call).Error; e != nil || call.ID == "" {
		return e
	}
	return revokeCallGrantsLocked(tx, l.CompanyID, tx.Where("company_id=? AND call_id=? AND user_id=? AND active=?", l.CompanyID, call.ID, userID, true))
}

// --- Host notice ------------------------------------------------------------------

// appendLobbyNotice tells the meeting's host that someone waits: a
// meeting_lobby event in the meeting's room (a realtime hint frame to the
// host's subscribed clients; the outbox, notification center and push deliver
// it like every other event) whose audience is only the host: a personal event
// kind, so no one else's room reads or replay contain it either. The notice row ties it to the request at the version that waits.
func appendLobbyNotice(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, kind, subjectID string, version int64, now time.Time) error {
	hosts, e := meetingHostIDs(tx, m, o)
	if e != nil {
		return e
	}
	event, e := appendCommunicationEventTo(tx, a, eventMeetingLobby, "", 0, "", hosts...)
	if e != nil {
		return e
	}
	return tx.Create(&ConnectMeetingLobbyNotice{EventID: event.ID, CompanyID: m.CompanyID, MeetingID: m.ID, OccurrenceID: o.ID, SubjectKind: kind, SubjectID: subjectID, SubjectVersion: version, CreatedAt: now}).Error
}

// deleteLobbyNotices drops the host notices of a request that was decided or
// withdrawn (they are obsolete; the notification center already hides them).
func deleteLobbyNotices(tx *gorm.DB, companyID, subjectID string) error {
	return tx.Where("company_id=? AND subject_id=?", companyID, subjectID).Delete(&ConnectMeetingLobbyNotice{}).Error
}

// meetingLobbyNoticeCurrent: the notice's request still waits at the notified
// version and userID is still a host of its scheduled meeting. Obsolete
// notices are neither listed nor pushed nor opened.
func meetingLobbyNoticeCurrent(tx *gorm.DB, companyID, eventID, userID string) (meetingReminderTarget, bool, error) {
	var n ConnectMeetingLobbyNotice
	if e := tx.Where("company_id=? AND event_id=?", companyID, eventID).Limit(1).Find(&n).Error; e != nil || n.EventID == "" {
		return meetingReminderTarget{}, false, e
	}
	target := meetingReminderTarget{MeetingID: n.MeetingID, OccurrenceID: n.OccurrenceID}
	var m ConnectMeeting
	if e := tx.Where("company_id=? AND id=?", companyID, n.MeetingID).Limit(1).Find(&m).Error; e != nil {
		return target, false, e
	}
	if m.ID == "" || m.State != meetingScheduled {
		return target, false, nil
	}
	// A cancelled or removed occurrence (T036 cancel, series edit or split)
	// has no lobby to open.
	var o ConnectMeetingOccurrence
	if e := tx.Where("company_id=? AND id=?", companyID, n.OccurrenceID).Limit(1).Find(&o).Error; e != nil || o.State != meetingScheduled {
		return target, false, e
	}
	// T039: the occurrence's moderators now (after a transfer, the new host).
	hosts, e := meetingHostIDs(tx, m, o)
	if e != nil || !in(userID, hosts...) {
		return target, false, e
	}
	switch n.SubjectKind {
	case lobbyMember:
		var entry ConnectMeetingLobbyEntry
		if e := tx.Where("company_id=? AND id=?", companyID, n.SubjectID).Limit(1).Find(&entry).Error; e != nil {
			return target, false, e
		}
		return target, entry.State == lobbyWaiting && entry.Version == n.SubjectVersion, nil
	case lobbyGuest:
		var g ConnectMeetingGuest
		if e := tx.Where("company_id=? AND id=?", companyID, n.SubjectID).Limit(1).Find(&g).Error; e != nil {
			return target, false, e
		}
		return target, g.State == guestWaiting && g.Version == n.SubjectVersion, nil
	}
	return target, false, nil
}

// --- Views ---------------------------------------------------------------------

type lobbySettingsView struct {
	OccurrenceID       string     `json:"occurrenceId"`
	Locked             bool       `json:"locked"`
	LockedAt           *time.Time `json:"lockedAt,omitempty"`
	LobbyMode          string     `json:"lobbyMode"`
	Capacity           int        `json:"capacity"`
	MaxCapacity        int        `json:"maxCapacity"`
	SeatsTaken         int64      `json:"seatsTaken"`
	Version            int64      `json:"version"`
	CanManage          bool       `json:"canManage"`
	CanShareGuestLinks bool       `json:"canShareGuestLinks"`
}

type lobbyEntryView struct {
	ID          string     `json:"id"`
	Kind        string     `json:"kind"`
	UserID      string     `json:"userId,omitempty"`
	DisplayName string     `json:"displayName,omitempty"`
	Guest       bool       `json:"guest"`
	State       string     `json:"state"`
	EndReason   string     `json:"endReason,omitempty"`
	Version     int64      `json:"version"`
	RequestedAt *time.Time `json:"requestedAt,omitempty"`
	AdmittedAt  *time.Time `json:"admittedAt,omitempty"`
	// Guests only: the company the guest typed and how often it asked.
	Company  string `json:"company,omitempty"`
	Requests int    `json:"requests,omitempty"`
}

type lobbyYouView struct {
	State      string     `json:"state"`
	EntryID    string     `json:"entryId,omitempty"`
	Version    int64      `json:"version,omitempty"`
	RetryAt    *time.Time `json:"retryAt,omitempty"`
	CanRequest bool       `json:"canRequest"`
	EndReason  string     `json:"endReason,omitempty"`
}

type meetingLobbyView struct {
	Lobby       lobbySettingsView `json:"lobby"`
	You         lobbyYouView      `json:"you"`
	Entries     []lobbyEntryView  `json:"entries"`
	PollAfterMs int               `json:"pollAfterMs"`
}

func viewMemberEntry(e ConnectMeetingLobbyEntry) lobbyEntryView {
	return lobbyEntryView{ID: e.ID, Kind: lobbyMember, UserID: e.UserID, State: e.State, EndReason: e.EndReason, Version: e.Version, RequestedAt: e.RequestedAt, AdmittedAt: e.AdmittedAt}
}

func viewGuestEntry(g meetingGuestView) lobbyEntryView {
	requested := g.CreatedAt
	if g.RequestedAt != nil {
		requested = *g.RequestedAt
	}
	return lobbyEntryView{ID: g.ID, Kind: lobbyGuest, DisplayName: guestDisplayName(g.DisplayName), Guest: true, State: g.State, EndReason: g.EndReason, Version: g.Version, RequestedAt: &requested, AdmittedAt: g.AdmittedAt, Company: g.Company, Requests: g.Requests}
}

// loadMeetingLobbyView: the occurrence's lobby as a, a reader of the meeting,
// sees it (the same audience as the T037 guest list).
func loadMeetingLobbyView(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, callSeats int, now time.Time) (meetingLobbyView, error) {
	v := meetingLobbyView{Entries: []lobbyEntryView{}, PollAfterMs: meetingLobbyPollMs}
	l, e := loadMeetingLobby(tx, m, o)
	if e != nil {
		return v, e
	}
	taken, e := meetingSeatsTaken(tx, m.CompanyID, o.ID)
	if e != nil {
		return v, e
	}
	role, e := meetingRoleInOccurrence(tx, a, m, o)
	if e != nil {
		return v, e
	}
	host := moderatorRole(role)
	v.Lobby = lobbySettingsView{OccurrenceID: o.ID, Locked: l.Locked, LockedAt: l.LockedAt, LobbyMode: l.LobbyMode, Capacity: min(l.Capacity, callSeats), MaxCapacity: callSeats, SeatsTaken: taken, Version: l.Version, CanManage: host, CanShareGuestLinks: role == meetingRoleHost && a.can(roomCall) && !a.previewOnly()}
	v.You.CanRequest = a.can(roomCall) && !a.previewOnly()
	// The waiting and admitted queue is complete; old withdrawals and removals
	// must never take the place of someone the host needs to act on.
	var entries []ConnectMeetingLobbyEntry
	if e := tx.Where("company_id=? AND occurrence_id=? AND state IN ?", m.CompanyID, o.ID, []string{lobbyWaiting, lobbyAdmitted}).Order("created_at, id").Find(&entries).Error; e != nil {
		return v, e
	}
	// Read the viewer's own state independently of any list or history limit.
	var self ConnectMeetingLobbyEntry
	if e := tx.Where("company_id=? AND occurrence_id=? AND user_id=?", m.CompanyID, o.ID, a.UserID).Limit(1).Find(&self).Error; e != nil {
		return v, e
	}
	names := map[string]string{}
	if host && len(entries) > 0 {
		ids := make([]string, 0, len(entries))
		for _, entry := range entries {
			ids = append(ids, entry.UserID)
		}
		var people []struct{ ID, Name string }
		if e := tx.Model(&User{}).Select("id, name").Where("id IN ?", ids).Find(&people).Error; e != nil {
			return v, e
		}
		for _, person := range people {
			names[person.ID] = person.Name
		}
	}
	v.You.State = "none"
	if self.ID != "" {
		v.You.State, v.You.EntryID, v.You.Version, v.You.EndReason = self.State, self.ID, self.Version, self.EndReason
		if self.DecidedAt != nil && (self.State == lobbyRejected || self.State == lobbyRemoved) {
			if retry := self.DecidedAt.Add(meetingLobbyRequestGap); now.Before(retry) {
				v.You.RetryAt = &retry
			}
		}
	}
	for _, entry := range entries {
		view := viewMemberEntry(entry)
		view.DisplayName = names[entry.UserID]
		v.Entries = append(v.Entries, view)
	}
	if host {
		v.You = lobbyYouView{State: "host", CanRequest: true}
	}
	control, e := readMeetingControl(tx, m, o)
	if e != nil {
		return v, e
	}
	if m.State != meetingScheduled || !occurrenceActive(o, control.EndedAt, now) {
		v.Lobby.CanManage, v.Lobby.CanShareGuestLinks, v.You.CanRequest = false, false, false
		v.PollAfterMs = 0
		if m.State != meetingScheduled || o.State != meetingScheduled {
			v.You.EndReason = "cancelled"
		} else {
			v.You.EndReason = "ended"
		}
	} else if !v.You.CanRequest {
		v.You.EndReason = "unavailable"
		v.PollAfterMs = 0
	}
	guests, _, e := meetingGuestViews(tx, a, m, o.ID, now, "", true)
	if e != nil {
		return v, e
	}
	for _, g := range guests {
		v.Entries = append(v.Entries, viewGuestEntry(g))
	}
	return v, nil
}

// --- Handlers ------------------------------------------------------------------

type lobbyOccurrenceInput struct {
	OccurrenceID string `json:"occurrenceId"`
}

func (in lobbyOccurrenceInput) valid() error {
	if !clean(in.OccurrenceID, 80) {
		return invalid("Choose an occurrence.")
	}
	return nil
}

// getMeetingLobby: GET /meetings/{mid}/lobby?occurrenceId=. Anyone who can
// read the meeting (like the meeting and its T037 guest list).
func (s *Server) getMeetingLobby(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	occurrenceID := r.URL.Query().Get("occurrenceId")
	if !clean(occurrenceID, 80) {
		return invalid("Choose an occurrence.")
	}
	var out meetingLobbyView
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var current ConnectMeeting
		if a.previewOnly() || tx.First(&current, "company_id=? AND id=? AND conversation_id=?", a.CompanyID, m.ID, a.Conversation.ID).Error != nil {
			return missing()
		}
		var o ConnectMeetingOccurrence
		if tx.First(&o, "company_id=? AND meeting_id=? AND id=? AND state<>?", a.CompanyID, current.ID, occurrenceID, meetingRemoved).Error != nil {
			return missing()
		}
		var e error
		out, e = loadMeetingLobbyView(tx, a, current, o, s.callCapacity(), s.meetingNow())
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// joinMeetingLobby: POST /meetings/{mid}/lobby/join {occurrenceId}. The
// caller asks to enter (after the prejoin device check): the answer is the
// lobby view, with you.state admitted, waiting or host.
func (s *Server) joinMeetingLobby(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input lobbyOccurrenceInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if e := input.valid(); e != nil {
		return e
	}
	now := s.meetingNow()
	var out meetingLobbyView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, o, l, e := lockAdmission(tx, a, m.ID, input.OccurrenceID)
		if e != nil {
			return e
		}
		res, e := requestMeetingEntry(tx, a, current, o, l, s.callCapacity(), now)
		if e != nil {
			return e
		}
		if res.Changed && !res.Notified {
			if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
				return e
			}
		}
		out, e = loadMeetingLobbyView(tx, a, current, o, s.callCapacity(), now)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// leaveMeetingLobby: POST /meetings/{mid}/lobby/leave {occurrenceId}. The
// caller leaves the meeting (its seat frees and its media ends) or withdraws
// its request. Someone who was admitted may rejoin without waiting.
func (s *Server) leaveMeetingLobby(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input lobbyOccurrenceInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if e := input.valid(); e != nil {
		return e
	}
	now := s.meetingNow()
	var out meetingLobbyView
	// The person's raised hand is lowered in this commit; its hands
	// frame goes out after it (T040).
	ctx, frames := withMeetingHandFrames(r.Context())
	r = r.WithContext(ctx)
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, o, l, e := lockAdmission(tx, a, m.ID, input.OccurrenceID)
		if e != nil {
			return e
		}
		entry, e := lockMemberEntry(tx, o.ID, a.UserID)
		if e != nil {
			return e
		}
		to, reason, e := admissionStep(lobbyMember, entry.State, admissionLeave)
		if e != nil {
			return e
		}
		before := entry.State
		if e := updateLobbyEntry(tx, &entry, map[string]any{"state": to, "end_reason": reason}); e != nil {
			return e
		}
		if e := endMemberMeetingGrants(tx, l, a.UserID); e != nil {
			return e
		}
		if e := lowerMemberHandLocked(tx, o, a.UserID, "member_"+to, now); e != nil {
			return e
		}
		if e := deleteLobbyNotices(tx, a.CompanyID, entry.ID); e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_lobby_left", map[string]any{"entryId": entry.ID, "state": before}, map[string]any{"entryId": entry.ID, "state": to, "reason": reason}); e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
			return e
		}
		out, e = loadMeetingLobbyView(tx, a, current, o, s.callCapacity(), now)
		return e
	})
	if e != nil {
		return e
	}
	s.sendMeetingHandFrames(frames)
	return respond(w, 200, out)
}

// lockMeetingLobby: POST /meetings/{mid}/lobby/lock {occurrenceId, locked}.
// Host only, also after the start. A lock blocks every new entrant.
func (s *Server) lockMeetingLobby(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input struct {
		OccurrenceID string `json:"occurrenceId"`
		Locked       *bool  `json:"locked"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !clean(input.OccurrenceID, 80) || input.Locked == nil {
		return invalid("Choose an occurrence and whether it is locked.")
	}
	now := s.meetingNow()
	var out meetingLobbyView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, o, l, e := lockAdmission(tx, a, m.ID, input.OccurrenceID)
		if e != nil {
			return e
		}
		if host, e := isMeetingHost(tx, a, current, o); e != nil {
			return e
		} else if !host {
			return denied()
		}
		if changed, e := setMeetingLock(tx, a, current, o, &l, *input.Locked, now); e != nil {
			return e
		} else if changed {
			if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
				return e
			}
		}
		out, e = loadMeetingLobbyView(tx, a, current, o, s.callCapacity(), now)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// setMeetingLock is the one lock write (T038 POST /lobby/lock and the T039
// moderation action "lock"): connect_meeting_lobbies.locked, under
// lockAdmission, audited. It answers whether anything changed.
func setMeetingLock(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, l *ConnectMeetingLobby, locked bool, now time.Time) (bool, error) {
	if l.Locked == locked {
		return false, nil
	}
	l.Locked, l.LockedBy, l.LockedAt = locked, "", nil
	action := "connect_meeting_unlocked"
	if l.Locked {
		l.LockedBy, l.LockedAt, action = a.UserID, &now, "connect_meeting_locked"
	}
	if e := saveMeetingLobby(tx, l, now); e != nil {
		return false, e
	}
	return true, connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+m.ID, action, map[string]any{"occurrenceId": o.ID, "locked": !l.Locked}, map[string]any{"occurrenceId": o.ID, "locked": l.Locked})
}

// meetingLobbySettings: POST /meetings/{mid}/lobby/settings {occurrenceId,
// expectedVersion?, capacity?, lobbyMode?}. Host only. Lowering the capacity
// below the seats taken removes nobody; it only stops new admissions.
func (s *Server) meetingLobbySettings(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input struct {
		OccurrenceID    string `json:"occurrenceId"`
		ExpectedVersion *int64 `json:"expectedVersion"`
		Capacity        *int   `json:"capacity"`
		LobbyMode       string `json:"lobbyMode"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	maxCapacity := s.callCapacity()
	if !clean(input.OccurrenceID, 80) || input.Capacity != nil && (*input.Capacity < meetingCapacityMin || *input.Capacity > maxCapacity) || input.LobbyMode != "" && !in(input.LobbyMode, lobbyModeGuests, lobbyModeEveryone) {
		return invalid(fmt.Sprintf("Choose an occurrence, a capacity from %d to %d and who waits in the lobby.", meetingCapacityMin, maxCapacity))
	}
	now := s.meetingNow()
	var out meetingLobbyView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, o, l, e := lockAdmission(tx, a, m.ID, input.OccurrenceID)
		if e != nil {
			return e
		}
		if host, e := isMeetingHost(tx, a, current, o); e != nil {
			return e
		} else if !host {
			return denied()
		}
		if input.ExpectedVersion != nil && *input.ExpectedVersion != l.Version {
			return conflict()
		}
		before := map[string]any{"occurrenceId": o.ID, "capacity": l.Capacity, "lobbyMode": l.LobbyMode}
		if input.Capacity != nil {
			l.Capacity = *input.Capacity
		}
		if input.LobbyMode != "" {
			l.LobbyMode = input.LobbyMode
		}
		if e := saveMeetingLobby(tx, &l, now); e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_lobby_settings", before, map[string]any{"occurrenceId": o.ID, "capacity": l.Capacity, "lobbyMode": l.LobbyMode}); e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
			return e
		}
		out, e = loadMeetingLobbyView(tx, a, current, o, s.callCapacity(), now)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// lobbySubject is one person in an occurrence's lobby: a member entry or a
// T037 guest.
type lobbySubject struct {
	Kind   string
	Member ConnectMeetingLobbyEntry
	Guest  ConnectMeetingGuest
}

// findLobbySubject finds id among the meeting's member entries, then its
// guests, without a lock (the caller locks it after the occurrence).
func findLobbySubject(tx *gorm.DB, a *conversationScope, meetingID, id string) (lobbySubject, string, error) {
	var entry ConnectMeetingLobbyEntry
	if e := tx.Where("company_id=? AND meeting_id=? AND id=?", a.CompanyID, meetingID, id).Limit(1).Find(&entry).Error; e != nil {
		return lobbySubject{}, "", e
	}
	if entry.ID != "" {
		return lobbySubject{Kind: lobbyMember, Member: entry}, entry.OccurrenceID, nil
	}
	var g ConnectMeetingGuest
	if e := tx.Where("company_id=? AND meeting_id=? AND id=?", a.CompanyID, meetingID, id).Limit(1).Find(&g).Error; e != nil {
		return lobbySubject{}, "", e
	}
	if g.ID != "" {
		return lobbySubject{Kind: lobbyGuest, Guest: g}, g.OccurrenceID, nil
	}
	return lobbySubject{}, "", missing()
}

// decideLobbySubject applies a moderator action (admit, reject, remove) to
// one person in the lobby, in the caller's room transaction: the meeting, the
// occurrence and then the person are locked (lockAdmission order), the one
// state machine decides the transition, and an admission reserves its seat in
// the same transaction. Guests keep their T037 audit and error codes. A
// version is required except for remove (T037: remove may omit it).
//
// T039: the actor is a moderator of the subject's occurrence (its host or a
// co-host), and the moderation target rules hold here too: nobody acts on
// the host, only the host removes a co-host, and nobody removes themselves.
func decideLobbySubject(tx *gorm.DB, a *conversationScope, meetingID, kind, id, action string, expected int64, callSeats int, now time.Time) (lobbySubject, error) {
	current, e := lockMeeting(tx, a, meetingID)
	if e != nil {
		return lobbySubject{}, e
	}
	if a.previewOnly() || !a.can(roomCall) {
		return lobbySubject{}, denied()
	}
	subject, occurrenceID, e := findLobbySubject(tx, a, current.ID, id)
	if e != nil {
		return subject, e
	}
	if kind != "" && subject.Kind != kind {
		return subject, missing()
	}
	var o ConnectMeetingOccurrence
	if e := lockCommunicationRow(tx, "UPDATE").First(&o, "company_id=? AND meeting_id=? AND id=?", a.CompanyID, current.ID, occurrenceID).Error; e != nil {
		return subject, e
	}
	role, e := meetingRoleInOccurrence(tx, a, current, o)
	if e != nil {
		return subject, e
	}
	if !moderatorRole(role) {
		return subject, denied()
	}
	l, e := loadMeetingLobby(tx, current, o)
	if e != nil {
		return subject, e
	}
	if subject.Kind == lobbyGuest {
		return decideGuest(tx, a, current, o, l, callSeats, subject, action, expected, now)
	}
	entry := subject.Member
	if e := lockCommunicationRow(tx, "UPDATE").First(&entry, "id=?", entry.ID).Error; e != nil {
		return subject, e
	}
	if e := lobbyTargetAllowed(tx, a, current, o, role, entry.UserID, action); e != nil {
		return subject, e
	}
	if (expected != 0 || action != admissionRemove) && expected != entry.Version {
		return subject, conflict()
	}
	subject.Member, e = decideMemberEntryLocked(tx, a, current, o, l, callSeats, entry, action, now)
	return subject, e
}

// lobbyTargetAllowed applies T039's target rules to a moderator's lobby
// decision about a member.
func lobbyTargetAllowed(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, role, userID, action string) error {
	if action != admissionRemove && action != admissionReject {
		return nil
	}
	if userID == a.UserID {
		return invalid("Choose someone else.")
	}
	c, e := readMeetingControl(tx, m, o)
	if e != nil {
		return e
	}
	target, _, e := memberRoleIn(tx, m, c, userID)
	if e != nil {
		return e
	}
	if target == meetingRoleHost {
		return moderationDenied("target_is_host", "Nobody can do this to the host.")
	}
	if target == meetingRoleCohost && role != meetingRoleHost {
		return moderationDenied("host_only", "Only the host can remove a co-host.")
	}
	return nil
}

// decideMemberEntryLocked moves a member's locked lobby entry through the
// state machine for a moderator (the caller checked the authority, the
// target rules and the version, and holds lockAdmission): seats, grants,
// hands, host notices, the audit and the room event. Removal is one state
// with T039: a removed member is marked removed in the occurrence's
// moderation row too (no role, no call grant), and any admission clears it.
func decideMemberEntryLocked(tx *gorm.DB, a *conversationScope, current ConnectMeeting, o ConnectMeetingOccurrence, l ConnectMeetingLobby, callSeats int, entry ConnectMeetingLobbyEntry, action string, now time.Time) (ConnectMeetingLobbyEntry, error) {
	to, reason, e := admissionStep(lobbyMember, entry.State, action)
	if e != nil {
		return entry, e
	}
	before := entry.State
	changes := map[string]any{"state": to, "end_reason": reason, "decided_by": a.UserID, "decided_at": now}
	switch to {
	case lobbyRejected, lobbyRemoved:
		changes["turned_away"] = true
	case lobbyAdmitted:
		changes["turned_away"] = false
	}
	if to == lobbyAdmitted {
		if current.State != meetingScheduled || o.State != meetingScheduled {
			return entry, meetingCancelledError()
		}
		if !now.Before(o.EndAt.Add(meetingGuestOverrun)) {
			return entry, meetingEndedError()
		}
		if e := meetingOccurrenceEndedForAll(tx, a.CompanyID, o.ID); e != nil {
			return entry, e
		}
		scope, e := conversationAccess(tx, entry.UserID, a.CompanyID, o.ConversationID)
		var refused *apiError
		if e != nil && !errors.As(e, &refused) {
			return entry, e
		}
		if e != nil || !scope.can(roomCall) || scope.previewOnly() {
			return entry, &apiError{409, "lobby_entry_ended", "This person can no longer join calls in this room.", nil}
		}
		if e := reserveMeetingSeat(tx, l, callSeats); e != nil {
			return entry, e
		}
		changes["admitted_at"] = now
	}
	if e := updateLobbyEntry(tx, &entry, changes); e != nil {
		return entry, e
	}
	if to != lobbyAdmitted {
		if e := endMemberMeetingGrants(tx, l, entry.UserID); e != nil {
			return entry, e
		}
		if e := lowerMemberHandLocked(tx, o, entry.UserID, "member_"+to, now); e != nil {
			return entry, e
		}
	}
	switch to {
	case lobbyRemoved:
		if e := markMeetingRemoved(tx, a, current, o, entry.UserID, now); e != nil {
			return entry, e
		}
	case lobbyAdmitted:
		if e := clearMeetingRemoved(tx, a.CompanyID, o.ID, entry.UserID, now); e != nil {
			return entry, e
		}
	}
	if e := deleteLobbyNotices(tx, a.CompanyID, entry.ID); e != nil {
		return entry, e
	}
	audit := map[string]string{lobbyAdmitted: "connect_meeting_lobby_admitted", lobbyRejected: "connect_meeting_lobby_rejected", lobbyRemoved: "connect_meeting_lobby_removed"}[to]
	if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, audit, map[string]any{"entryId": entry.ID, "userId": entry.UserID, "state": before}, map[string]any{"entryId": entry.ID, "userId": entry.UserID, "occurrenceId": o.ID, "state": to, "reason": reason, "action": action}); e != nil {
		return entry, e
	}
	return entry, appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0)
}

// decideGuest is decideLobbySubject for a T037 guest (the admit and remove
// semantics of T037, now through the one state machine and with seats).
func decideGuest(tx *gorm.DB, a *conversationScope, current ConnectMeeting, o ConnectMeetingOccurrence, l ConnectMeetingLobby, callSeats int, subject lobbySubject, action string, expected int64, now time.Time) (lobbySubject, error) {
	g := subject.Guest
	if e := lockCommunicationRow(tx, "UPDATE").First(&g, "id=?", g.ID).Error; e != nil {
		return subject, e
	}
	if (expected != 0 || action != admissionRemove) && expected != g.Version {
		return subject, conflict()
	}
	to, reason, e := admissionStep(lobbyGuest, g.State, action)
	if e != nil {
		return subject, e
	}
	before := g.State
	if to == guestAdmitted {
		if e := meetingOccurrenceEndedForAll(tx, a.CompanyID, o.ID); e != nil {
			return subject, e
		}
		gc, e := loadGuestContext(tx, g)
		if e != nil {
			return subject, e
		}
		if denial, e := guestDenial(tx, gc, now); e != nil {
			return subject, e
		} else if denial != "" {
			return subject, &apiError{409, "guest_session_ended", "This guest's access has ended.", nil}
		}
		if e := reserveMeetingSeat(tx, l, callSeats); e != nil {
			return subject, e
		}
		res := tx.Model(&ConnectMeetingGuest{}).Where("id=? AND version=? AND state=?", g.ID, g.Version, guestWaiting).Updates(map[string]any{"state": guestAdmitted, "admitted_by": a.UserID, "admitted_at": now, "version": g.Version + 1})
		if res.Error != nil {
			return subject, res.Error
		}
		if res.RowsAffected != 1 {
			return subject, conflict()
		}
		g.State, g.AdmittedBy, g.AdmittedAt, g.Version = guestAdmitted, a.UserID, &now, g.Version+1
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_guest_admitted", map[string]any{"guestId": g.ID, "state": guestWaiting}, map[string]any{"guestId": g.ID, "state": guestAdmitted, "occurrenceId": g.OccurrenceID}); e != nil {
			return subject, e
		}
	} else {
		if e := endGuestsLocked(tx, []ConnectMeetingGuest{g}, to, reason, a.UserID, now); e != nil {
			return subject, e
		}
		g.State, g.EndReason, g.EndedBy, g.EndedAt, g.Version = to, reason, a.UserID, &now, g.Version+1
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_guest_removed", map[string]any{"guestId": g.ID, "state": before}, map[string]any{"guestId": g.ID, "state": to, "reason": reason}); e != nil {
			return subject, e
		}
	}
	subject.Guest = g
	if e := deleteLobbyNotices(tx, a.CompanyID, g.ID); e != nil {
		return subject, e
	}
	return subject, appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0)
}

// decideMeetingLobby: POST /meetings/{mid}/lobby/{eid}/admit|reject|remove
// {expectedVersion}. A moderator of the occurrence (T039: host or co-host,
// within the target rules); eid is a member entry or a guest.
func (s *Server) decideMeetingLobby(action string) func(http.ResponseWriter, *http.Request) error {
	return func(w http.ResponseWriter, r *http.Request) error {
		m, e := s.meetingScope(r)
		if e != nil {
			return e
		}
		var input struct {
			ExpectedVersion int64 `json:"expectedVersion"`
		}
		if e := decode(w, r, &input); e != nil {
			return e
		}
		now := s.meetingNow()
		var out lobbyEntryView
		// A removed person's raised hand is lowered in this commit; its hands
		// frame goes out after it (T040).
		ctx, frames := withMeetingHandFrames(r.Context())
		r = r.WithContext(ctx)
		e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
			subject, e := decideLobbySubject(tx, a, m.ID, "", r.PathValue("eid"), action, input.ExpectedVersion, s.callCapacity(), now)
			if e != nil {
				return e
			}
			if subject.Kind == lobbyGuest {
				guest, e := loadMeetingGuestView(tx, subject.Guest)
				if e != nil {
					return e
				}
				out = viewGuestEntry(guest)
			} else {
				out = viewMemberEntry(subject.Member)
			}
			return nil
		})
		if e != nil {
			return e
		}
		s.sendMeetingHandFrames(frames)
		return respond(w, 200, map[string]any{"entry": out})
	}
}

func (s *Server) meetingLobbyRoutes() {
	s.route("GET /api/companies/{cid}/meetings/{mid}/lobby", s.getMeetingLobby)
	s.route("POST /api/companies/{cid}/meetings/{mid}/lobby/join", s.joinMeetingLobby)
	s.route("POST /api/companies/{cid}/meetings/{mid}/lobby/leave", s.leaveMeetingLobby)
	s.route("POST /api/companies/{cid}/meetings/{mid}/lobby/lock", s.lockMeetingLobby)
	s.route("POST /api/companies/{cid}/meetings/{mid}/lobby/settings", s.meetingLobbySettings)
	s.route("POST /api/companies/{cid}/meetings/{mid}/lobby/{eid}/admit", s.decideMeetingLobby(admissionAdmit))
	s.route("POST /api/companies/{cid}/meetings/{mid}/lobby/{eid}/reject", s.decideMeetingLobby(admissionReject))
	s.route("POST /api/companies/{cid}/meetings/{mid}/lobby/{eid}/remove", s.decideMeetingLobby(admissionRemove))
}
