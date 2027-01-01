package platform

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
)

// T036: the meeting scheduler. A meeting (series) belongs to one company and
// one conversation, which is its authority: every read, write and reminder
// re-checks the caller's (or recipient's) current access to that room through
// conversationAccess, with the T020 rules (left or banned people get nothing)
// and the room's posting policy for calls (an announcement channel lets only
// its moderators host or attend). Calendar and call runtime are separate: an
// occurrence stays scheduled whatever happens to a call started for it.
//
// Every change to a series or an occurrence is versioned (optimistic
// concurrency: a stale expectedVersion is 409) and raises the series' ICS
// SEQUENCE. Only the organizer changes or cancels; every person answers
// (RSVP) only for themselves.

type ConnectMeeting struct {
	ID             string `json:"id" gorm:"primaryKey;size:80"`
	CompanyID      string `json:"-" gorm:"size:80;not null;uniqueIndex:connect_meetings_retry,priority:1"`
	ConversationID string `json:"conversationId" gorm:"size:80;not null;index"`
	OrganizerID    string `json:"organizerId" gorm:"size:80;not null;uniqueIndex:connect_meetings_retry,priority:2"`
	RetryKey       string `json:"-" gorm:"size:100;not null;uniqueIndex:connect_meetings_retry,priority:3"`
	// A "this and following" edit of a running series ends it (next_series_id)
	// and continues it as a new series (previous_series_id), so the history
	// and answers of past occurrences never change.
	PreviousSeriesID string `json:"previousSeriesId,omitempty" gorm:"column:previous_series_id;size:80;not null;default:''"`
	NextSeriesID     string `json:"nextSeriesId,omitempty" gorm:"column:next_series_id;size:80;not null;default:''"`
	RequestHash      string `json:"-" gorm:"size:64;not null"`
	Title            string `json:"title" gorm:"size:200;not null"`
	Description      string `json:"description" gorm:"not null;default:''"`
	Kind             string `json:"kind" gorm:"size:16;not null"`
	CallKind         string `json:"callKind" gorm:"size:16;not null;default:video"`
	TimeZone         string `json:"timeZone" gorm:"size:64;not null"`
	LocalStart       string `json:"localStart" gorm:"size:16;not null"`
	DurationMinutes  int    `json:"durationMinutes" gorm:"not null"`
	Recurrence       string `json:"-" gorm:"size:400;not null;default:''"`
	RRule            string `json:"rrule" gorm:"column:rrule;size:200;not null;default:''"`
	ReminderMinutes  int    `json:"reminderMinutes" gorm:"not null"`
	State            string `json:"state" gorm:"size:16;not null"`
	Version          int64  `json:"version" gorm:"not null"`
	Sequence         int64  `json:"sequence" gorm:"not null"`
	CreatedAt        string `json:"createdAt" gorm:"not null"`
	UpdatedAt        string `json:"updatedAt" gorm:"not null"`
	// ProjectID is never sent from here: a view names the project only to a
	// person who can see it (migration 126).
	ProjectID string `json:"-" gorm:"size:80;not null;default:''"`
	// TakeMinutes is the switch of this meeting for minutes (migration 133).
	// A new row is stored with createMeetingRow: GORM writes the default of
	// the column, true, in place of a false value.
	TakeMinutes bool `json:"takeMinutes" gorm:"not null;default:true"`
}

func (ConnectMeeting) TableName() string { return "connect_meetings" }

type ConnectMeetingOccurrence struct {
	ID             string `gorm:"primaryKey;size:80"`
	CompanyID      string `gorm:"size:80;not null;index:connect_meeting_occurrences_start,priority:1"`
	MeetingID      string `gorm:"size:80;not null;uniqueIndex:connect_meeting_occurrences_recurrence,priority:1"`
	ConversationID string `gorm:"size:80;not null"`
	// RecurrenceLocal is the wall time the series generated (the ICS
	// RECURRENCE-ID); LocalStart and StartAt move when it is rescheduled.
	RecurrenceLocal string    `gorm:"size:16;not null;uniqueIndex:connect_meeting_occurrences_recurrence,priority:2"`
	TimeZone        string    `gorm:"size:64;not null"`
	LocalStart      string    `gorm:"size:16;not null"`
	StartAt         time.Time `gorm:"not null;index:connect_meeting_occurrences_start,priority:2"`
	EndAt           time.Time `gorm:"not null"`
	Resolution      string    `gorm:"size:16;not null"`
	// State: scheduled, cancelled (shown, ICS EXDATE) or removed (a series
	// edit no longer generates it; never shown).
	State      string `gorm:"size:16;not null"`
	Overridden bool   `gorm:"not null;default:false"`
	Version    int64  `gorm:"not null"`
	Sequence   int64  `gorm:"not null"`
	// One reminder per occurrence version, delivered by RunMeetingReminders
	// under a lease (T014). Any organizer change clears the lease, so a worker
	// that claimed the old time can never send it.
	ReminderAt         *time.Time `gorm:"index:connect_meeting_occurrences_reminder"`
	ReminderLeaseToken string     `gorm:"size:80;not null;default:''"`
	ReminderLeaseUntil *time.Time
	ReminderAttempts   int    `gorm:"not null;default:0"`
	RemindedVersion    int64  `gorm:"not null;default:0"`
	CallID             string `gorm:"size:80;not null;default:''"`
}

func (ConnectMeetingOccurrence) TableName() string { return "connect_meeting_occurrences" }

// ConnectMeetingOccurrenceCall retains every media session used by an
// occurrence. The lobby's call_id remains the sole current media binding.
// A call can move to another occurrence, and an occurrence can restart its
// media after the last participant leaves; both histories remain available.
type ConnectMeetingOccurrenceCall struct {
	OccurrenceID   string    `gorm:"primaryKey;size:80;index:connect_meeting_occurrence_calls_order,priority:2"`
	CallID         string    `gorm:"primaryKey;size:80;index:connect_meeting_occurrence_calls_call,priority:2"`
	CompanyID      string    `gorm:"size:80;not null;index:connect_meeting_occurrence_calls_order,priority:1;index:connect_meeting_occurrence_calls_call,priority:1"`
	ConversationID string    `gorm:"size:80;not null"`
	BoundAt        time.Time `gorm:"not null;index:connect_meeting_occurrence_calls_order,priority:3"`
}

func (ConnectMeetingOccurrenceCall) TableName() string { return "connect_meeting_occurrence_calls" }

type ConnectMeetingInvitee struct {
	MeetingID string `gorm:"primaryKey;size:80"`
	UserID    string `gorm:"primaryKey;size:80;index:connect_meeting_invitees_user,priority:2"`
	CompanyID string `gorm:"size:80;not null;index:connect_meeting_invitees_user,priority:1"`
	Role      string `gorm:"size:16;not null"`
	Response  string `gorm:"size:16;not null"`
	Version   int64  `gorm:"not null"`
	UpdatedAt string `gorm:"not null"`

	InvitationEventID string `gorm:"size:80;not null;default:'';index:connect_meeting_invitees_invitation"`
}

func (ConnectMeetingInvitee) TableName() string { return "connect_meeting_invitees" }

// ConnectMeetingResponse is one invitee's answer for one occurrence; it
// overrides their series answer for that occurrence.
type ConnectMeetingResponse struct {
	OccurrenceID string `gorm:"primaryKey;size:80"`
	UserID       string `gorm:"primaryKey;size:80"`
	CompanyID    string `gorm:"size:80;not null"`
	MeetingID    string `gorm:"size:80;not null;index"`
	Response     string `gorm:"size:16;not null"`
	UpdatedAt    string `gorm:"not null"`
}

func (ConnectMeetingResponse) TableName() string { return "connect_meeting_responses" }

// ConnectMeetingReminder records one delivered reminder (its ID is the
// reminder ID in evidence); unique per occurrence version.
type ConnectMeetingReminder struct {
	ID                string `gorm:"primaryKey;size:80"`
	CompanyID         string `gorm:"size:80;not null"`
	MeetingID         string `gorm:"size:80;not null"`
	OccurrenceID      string `gorm:"size:80;not null;uniqueIndex:connect_meeting_reminders_once,priority:1"`
	OccurrenceVersion int64  `gorm:"not null;uniqueIndex:connect_meeting_reminders_once,priority:2"`
	ConversationID    string `gorm:"size:80;not null"`
	EventID           string `gorm:"size:80;not null;default:'';index"`
	Recipients        int    `gorm:"not null;default:0"`
	CreatedAt         string `gorm:"not null"`
}

func (ConnectMeetingReminder) TableName() string { return "connect_meeting_reminders" }

const (
	meetingScheduled = "scheduled"
	meetingCancelled = "cancelled"
	meetingRemoved   = "removed"

	meetingNeedsAction = "needs_action"
	meetingAccepted    = "accepted"
	meetingDeclined    = "declined"
	meetingTentative   = "tentative"

	maxMeetingInvitees    = callCapacityMax - 1 // and the organizer
	maxMeetingDescription = 2000
	// Join window: from this long before the start until the end.
	meetingJoinLead = 15 * time.Minute
	// Calendar range and size bounds.
	maxMeetingRangeDays   = 62
	maxMeetingListResults = 500
)

var meetingReminderChoices = []int{-1, 0, 5, 10, 15, 30, 60, 1440}

func meetingCancelledError() error {
	return &apiError{409, "meeting_cancelled", "This meeting was cancelled.", nil}
}
func meetingStartedError() error {
	return &apiError{409, "meeting_started", "This meeting already started. Past or running meetings cannot be changed.", nil}
}

// meetingSupersededError: a "this and following" edit ended this series; it
// continues as the series named by next_series_id.
func meetingSupersededError() error {
	return &apiError{409, "meeting_superseded", "This series was changed from a later date on and continues as a new series. Open the current one.", nil}
}
func meetingNotOpenError() error {
	return &apiError{409, "meeting_not_open", "This meeting can be joined from 15 minutes before it starts until it ends.", nil}
}

// meetingNow is the scheduler's current time (UTC).
func (s *Server) meetingNow() time.Time {
	if s.meetingClock != nil {
		return s.meetingClock().UTC()
	}
	return time.Now().UTC()
}

// meetingRecurrenceOf reads the stored recurrence (nil for a single meeting).
func meetingRecurrenceOf(m ConnectMeeting) *meetingRecurrence {
	if m.Recurrence == "" {
		return nil
	}
	var r meetingRecurrence
	if json.Unmarshal([]byte(m.Recurrence), &r) != nil {
		return nil
	}
	return &r
}

// meetingReminderAt is when the reminder of an occurrence starting at start
// is due: lead minutes before, but never in the past (a meeting created close
// to its start is reminded at once). No reminder for minutes < 0 or a
// meeting that already started.
func meetingReminderAt(start time.Time, minutes int, now time.Time) *time.Time {
	if minutes < 0 || !start.After(now) {
		return nil
	}
	at := start.Add(-time.Duration(minutes) * time.Minute).UTC()
	if at.Before(now) {
		at = now.UTC()
	}
	return &at
}

// effectiveResponse is the invitee's answer for one occurrence.
func effectiveResponse(series string, occurrence map[string]string, occurrenceID string) string {
	if r, ok := occurrence[occurrenceID]; ok {
		return r
	}
	return series
}

// --- Scoping -----------------------------------------------------------

// meetingScope authenticates first (no existence probe without a session),
// then finds the meeting in the path company and points the request at its
// conversation, so the communication transaction authorizes the room.
func (s *Server) meetingScope(r *http.Request) (ConnectMeeting, error) {
	var m ConnectMeeting
	if _, _, e := s.authenticate(r); e != nil {
		return m, e
	}
	e := s.db.WithContext(r.Context()).First(&m, "company_id=? AND id=?", r.PathValue("cid"), r.PathValue("mid")).Error
	if e == gorm.ErrRecordNotFound {
		return m, missing()
	}
	if e != nil {
		return m, e
	}
	r.SetPathValue("id", m.ConversationID)
	return m, nil
}

// lockMeeting re-reads the meeting inside the room transaction (the room row
// lock already serializes every meeting write in that room).
func lockMeeting(tx *gorm.DB, a *conversationScope, id string) (ConnectMeeting, error) {
	var m ConnectMeeting
	e := lockCommunicationRow(tx, "UPDATE").First(&m, "company_id=? AND id=? AND conversation_id=?", a.CompanyID, id, a.Conversation.ID).Error
	if e == gorm.ErrRecordNotFound {
		return m, missing()
	}
	return m, e
}

// requireOrganizer: only the organizer changes or cancels a meeting, and only
// while they may still host calls in its room. A series a split ended is
// superseded as a whole.
func requireOrganizer(a *conversationScope, m ConnectMeeting) error {
	if e := requireOccurrenceOrganizer(a, m); e != nil {
		return e
	}
	if m.NextSeriesID != "" {
		return meetingSupersededError()
	}
	return nil
}

// requireOccurrenceOrganizer is requireOrganizer for a change of one
// occurrence (move, cancel one). It also works on a series a split ended: an
// occurrence whose slot (RECURRENCE-ID) is before the split stays with the old
// series, as in iCalendar, even if it was moved after the split, and remains
// manageable. History is protected by the occurrence checks (started or
// ended occurrences are 409).
func requireOccurrenceOrganizer(a *conversationScope, m ConnectMeeting) error {
	if m.OrganizerID != a.UserID || !a.can(roomCall) {
		return denied()
	}
	if m.State != meetingScheduled {
		return meetingCancelledError()
	}
	return nil
}

// checkInvitees: every invitee must currently open the room and be allowed to
// join calls in it (a viewer, a banned person or someone who left cannot).
func checkInvitees(tx *gorm.DB, a *conversationScope, ids []string) error {
	for _, id := range ids {
		scope, e := conversationAccess(tx, id, a.CompanyID, a.Conversation.ID)
		if e != nil {
			var api *apiError
			if errors.As(e, &api) {
				return invalid("Every invitee must be able to open this conversation and join its calls.")
			}
			return e
		}
		if !scope.can(roomCall) {
			return invalid("Every invitee must be able to open this conversation and join its calls.")
		}
	}
	return nil
}

func normalizeInvitees(ids []string, organizer string) ([]string, error) {
	if len(ids) > maxMeetingInvitees {
		return nil, invalid(fmt.Sprintf("A meeting can have at most %d invitees.", maxMeetingInvitees))
	}
	seen := map[string]bool{organizer: true}
	out := []string{}
	for _, id := range ids {
		if !clean(id, 80) {
			return nil, invalid("Choose valid invitees.")
		}
		if !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	sort.Strings(out)
	return out, nil
}

// --- Create ------------------------------------------------------------

type meetingCreateInput struct {
	ConversationID  string             `json:"conversationId"`
	RetryKey        string             `json:"retryKey"`
	Title           string             `json:"title"`
	Description     string             `json:"description"`
	Kind            string             `json:"kind"`
	TimeZone        string             `json:"timeZone"`
	LocalStart      string             `json:"localStart"`
	DurationMinutes int                `json:"durationMinutes"`
	Recurrence      *meetingRecurrence `json:"recurrence"`
	ReminderMinutes *int               `json:"reminderMinutes"`
	InviteeIDs      []string           `json:"inviteeIds"`
	CallKind        string             `json:"callKind"`
	// Left out of the request hash when empty, so a retry of an older request
	// still matches.
	ProjectID string `json:"projectId,omitempty"`
	// Absent: minutes are taken. Left out of the request hash when absent, as
	// the project is.
	TakeMinutes *bool `json:"takeMinutes,omitempty"`
}

// createMeetingRow stores a new meeting. GORM replaces a false value of a
// column whose default is true by that default, so "no minutes" is written
// by a second statement in the same transaction.
func createMeetingRow(tx *gorm.DB, m *ConnectMeeting) error {
	take := m.TakeMinutes
	if e := tx.Create(m).Error; e != nil || take {
		return e
	}
	m.TakeMinutes = false
	return tx.Model(&ConnectMeeting{}).Where("id=?", m.ID).Update("take_minutes", false).Error
}

func validMeetingText(title, description string) error {
	if !clean(title, 200) || strings.ContainsAny(title, "\r\n") {
		return invalid("Give the meeting a title of at most 200 characters on one line.")
	}
	if len(description) > maxMeetingDescription {
		return invalid("Keep the description to at most 2000 characters.")
	}
	return nil
}

func validReminder(minutes int) error {
	for _, choice := range meetingReminderChoices {
		if minutes == choice {
			return nil
		}
	}
	return invalid("Choose a reminder of none, 0, 5, 10, 15, 30 or 60 minutes, or 1 day.")
}

func validDuration(minutes int) error {
	if minutes < 5 || minutes > 1440 {
		return invalid("Choose a duration from 5 minutes to 24 hours.")
	}
	return nil
}

// validFutureStart refuses a start in the past (a minute of clock skew is
// tolerated) and outside 2000-2200.
func validFutureStart(local string, zone *time.Location, now time.Time) (time.Time, error) {
	w, ok := parseWallTime(local)
	if !ok || w.Year < 2000 {
		return time.Time{}, invalid("Choose a valid start (YYYY-MM-DDTHH:MM).")
	}
	at, _ := resolveWallTime(w, zone)
	if at.Before(now.Add(-time.Minute)) {
		return time.Time{}, invalid("Choose a start time in the future.")
	}
	return at, nil
}

func (s *Server) meetingRoutes() {
	s.route("GET /api/companies/{cid}/conversations/{id}/messages/{mid}/meeting-invitation", s.messageMeetingInvitation)
	s.route("GET /api/companies/{cid}/meetings", s.listMeetings)
	s.route("POST /api/companies/{cid}/meetings", s.createMeeting)
	s.route("GET /api/companies/{cid}/meetings/{mid}", s.getMeeting)
	s.route("PATCH /api/companies/{cid}/meetings/{mid}", s.patchMeeting)
	s.route("PATCH /api/companies/{cid}/meetings/{mid}/occurrences/{oid}", s.patchOccurrence)
	s.route("POST /api/companies/{cid}/meetings/{mid}/cancel", s.cancelMeeting)
	s.route("POST /api/companies/{cid}/meetings/{mid}/rsvp", s.rsvpMeeting)
	s.route("POST /api/companies/{cid}/meetings/{mid}/invite", s.inviteMeeting)
	s.route("POST /api/companies/{cid}/meetings/{mid}/start", s.startMeeting)
	s.route("GET /api/companies/{cid}/meetings/{mid}/ics", s.meetingICS)
}
