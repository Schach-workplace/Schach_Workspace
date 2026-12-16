package platform

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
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
	ID              string `json:"id" gorm:"primaryKey;size:80"`
	CompanyID       string `json:"-" gorm:"size:80;not null;uniqueIndex:connect_meetings_retry,priority:1"`
	ConversationID  string `json:"conversationId" gorm:"size:80;not null;index"`
	OrganizerID     string `json:"organizerId" gorm:"size:80;not null;uniqueIndex:connect_meetings_retry,priority:2"`
	RetryKey        string `json:"-" gorm:"size:100;not null;uniqueIndex:connect_meetings_retry,priority:3"`
	RequestHash     string `json:"-" gorm:"size:64;not null"`
	Title           string `json:"title" gorm:"size:200;not null"`
	Description     string `json:"description" gorm:"not null;default:''"`
	Kind            string `json:"kind" gorm:"size:16;not null"`
	TimeZone        string `json:"timeZone" gorm:"size:64;not null"`
	LocalStart      string `json:"localStart" gorm:"size:16;not null"`
	DurationMinutes int    `json:"durationMinutes" gorm:"not null"`
	Recurrence      string `json:"-" gorm:"size:400;not null;default:''"`
	RRule           string `json:"rrule" gorm:"column:rrule;size:200;not null;default:''"`
	ReminderMinutes int    `json:"reminderMinutes" gorm:"not null;default:10"`
	State           string `json:"state" gorm:"size:16;not null"`
	Version         int64  `json:"version" gorm:"not null"`
	Sequence        int64  `json:"sequence" gorm:"not null"`
	CreatedAt       string `json:"createdAt" gorm:"not null"`
	UpdatedAt       string `json:"updatedAt" gorm:"not null"`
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

type ConnectMeetingInvitee struct {
	MeetingID string `gorm:"primaryKey;size:80"`
	UserID    string `gorm:"primaryKey;size:80;index:connect_meeting_invitees_user,priority:2"`
	CompanyID string `gorm:"size:80;not null;index:connect_meeting_invitees_user,priority:1"`
	Role      string `gorm:"size:16;not null"`
	Response  string `gorm:"size:16;not null"`
	Version   int64  `gorm:"not null"`
	UpdatedAt string `gorm:"not null"`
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

	maxMeetingInvitees    = 100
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
func meetingNotOpenError() error {
	return &apiError{409, "meeting_not_open", "This meeting can be joined from 15 minutes before it starts until it ends.", nil}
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

// --- Views -------------------------------------------------------------

type meetingInviteeView struct {
	UserID   string `json:"userId"`
	Role     string `json:"role"`
	Response string `json:"response"`
}

type meetingOccurrenceView struct {
	ID               string `json:"id"`
	MeetingID        string `json:"meetingId"`
	ConversationID   string `json:"conversationId"`
	RecurrenceLocal  string `json:"recurrenceLocal"`
	LocalStart       string `json:"localStart"`
	TimeZone         string `json:"timeZone"`
	StartAt          string `json:"startAt"`
	EndAt            string `json:"endAt"`
	Resolution       string `json:"resolution"`
	State            string `json:"state"`
	Overridden       bool   `json:"overridden"`
	Version          int64  `json:"version"`
	Sequence         int64  `json:"sequence"`
	Response         string `json:"response,omitempty"`
	CallID           string `json:"callId,omitempty"`
	ViewerLocalStart string `json:"viewerLocalStart,omitempty"`
	ViewerLocalEnd   string `json:"viewerLocalEnd,omitempty"`
	// Calendar listing only: the series fields a calendar row needs.
	Title          string `json:"title,omitempty"`
	OrganizerID    string `json:"organizerId,omitempty"`
	Kind           string `json:"kind,omitempty"`
	Recurring      bool   `json:"recurring,omitempty"`
	MeetingVersion int64  `json:"meetingVersion,omitempty"`
	MeetingState   string `json:"meetingState,omitempty"`
	CanManage      bool   `json:"canManage,omitempty"`
}

type meetingView struct {
	ConnectMeeting
	Recurrence  *meetingRecurrence      `json:"recurrence"`
	Invitees    []meetingInviteeView    `json:"invitees"`
	Occurrences []meetingOccurrenceView `json:"occurrences"`
	MyResponse  string                  `json:"myResponse,omitempty"`
	Invited     bool                    `json:"invited"`
	CanManage   bool                    `json:"canManage"`
	CanJoin     bool                    `json:"canJoin"`
	CallID      string                  `json:"callId,omitempty"`
}

func occurrenceView(o ConnectMeetingOccurrence, viewer *time.Location) meetingOccurrenceView {
	v := meetingOccurrenceView{ID: o.ID, MeetingID: o.MeetingID, ConversationID: o.ConversationID, RecurrenceLocal: o.RecurrenceLocal, LocalStart: o.LocalStart, TimeZone: o.TimeZone,
		StartAt: o.StartAt.UTC().Format(time.RFC3339), EndAt: o.EndAt.UTC().Format(time.RFC3339), Resolution: o.Resolution, State: o.State, Overridden: o.Overridden, Version: o.Version, Sequence: o.Sequence, CallID: o.CallID}
	if viewer != nil {
		v.ViewerLocalStart = o.StartAt.In(viewer).Format(wallTimeLayout)
		v.ViewerLocalEnd = o.EndAt.In(viewer).Format(wallTimeLayout)
	}
	return v
}

// loadMeetingView builds the detail of m for the caller in scope a.
func loadMeetingView(tx *gorm.DB, a *conversationScope, m ConnectMeeting, viewer *time.Location) (meetingView, error) {
	v := meetingView{ConnectMeeting: m, Recurrence: meetingRecurrenceOf(m), Invitees: []meetingInviteeView{}, Occurrences: []meetingOccurrenceView{}}
	var invitees []ConnectMeetingInvitee
	if e := tx.Where("company_id=? AND meeting_id=?", m.CompanyID, m.ID).Order("role DESC, user_id").Find(&invitees).Error; e != nil {
		return v, e
	}
	series := ""
	for _, i := range invitees {
		v.Invitees = append(v.Invitees, meetingInviteeView{UserID: i.UserID, Role: i.Role, Response: i.Response})
		if i.UserID == a.UserID {
			series, v.Invited = i.Response, true
		}
	}
	var occurrences []ConnectMeetingOccurrence
	if e := tx.Where("company_id=? AND meeting_id=? AND state<>?", m.CompanyID, m.ID, meetingRemoved).Order("start_at, id").Find(&occurrences).Error; e != nil {
		return v, e
	}
	mine := map[string]string{}
	if v.Invited {
		var responses []ConnectMeetingResponse
		if e := tx.Where("company_id=? AND meeting_id=? AND user_id=?", m.CompanyID, m.ID, a.UserID).Find(&responses).Error; e != nil {
			return v, e
		}
		for _, r := range responses {
			mine[r.OccurrenceID] = r.Response
		}
	}
	for _, o := range occurrences {
		ov := occurrenceView(o, viewer)
		if v.Invited {
			ov.Response = effectiveResponse(series, mine, o.ID)
		}
		v.Occurrences = append(v.Occurrences, ov)
	}
	v.MyResponse = series
	v.CanManage = m.OrganizerID == a.UserID && a.can(roomCall) && m.State == meetingScheduled
	v.CanJoin = v.Invited && a.can(roomCall) && m.State == meetingScheduled
	return v, nil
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
// while they may still host calls in its room.
func requireOrganizer(a *conversationScope, m ConnectMeeting) error {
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
		return nil, invalid("A meeting can have at most 100 invitees.")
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

// --- Scheduling --------------------------------------------------------

type meetingPlan struct {
	local      string
	start, end time.Time
	resolution string
}

// planOccurrences expands and resolves the series of m.
func planOccurrences(m ConnectMeeting, rec *meetingRecurrence) ([]meetingPlan, error) {
	zone, e := loadMeetingZone(m.TimeZone)
	if e != nil {
		return nil, e
	}
	start, ok := parseWallTime(m.LocalStart)
	if !ok {
		return nil, invalid("Choose a valid start (YYYY-MM-DDTHH:MM).")
	}
	walls, e := expandRecurrence(start, rec)
	if e != nil {
		return nil, e
	}
	plans := make([]meetingPlan, 0, len(walls))
	for _, w := range walls {
		at, resolution := resolveWallTime(w, zone)
		plans = append(plans, meetingPlan{local: w.String(), start: at, end: at.Add(time.Duration(m.DurationMinutes) * time.Minute), resolution: resolution})
	}
	return plans, nil
}

// scheduleOccurrences reconciles the stored occurrences of m with its rule.
// Occurrences that started (or have a call) are history and never change.
// A future occurrence keeps its ID when the series still generates its
// recurrence wall time; it moves (new version and reminder) when the times
// changed, unless the organizer rescheduled it individually. Future
// occurrences the series no longer generates are removed.
func scheduleOccurrences(tx *gorm.DB, m *ConnectMeeting, now time.Time) error {
	rec := meetingRecurrenceOf(*m)
	plans, e := planOccurrences(*m, rec)
	if e != nil {
		return e
	}
	if rec != nil {
		m.RRule = rec.rrule(plans[len(plans)-1].start)
	} else {
		m.RRule = ""
	}
	var existing []ConnectMeetingOccurrence
	if e := tx.Where("company_id=? AND meeting_id=?", m.CompanyID, m.ID).Find(&existing).Error; e != nil {
		return e
	}
	byLocal := map[string]*ConnectMeetingOccurrence{}
	for i := range existing {
		byLocal[existing[i].RecurrenceLocal] = &existing[i]
	}
	kept := map[string]bool{}
	for _, p := range plans {
		kept[p.local] = true
		o, found := byLocal[p.local]
		if !found {
			row := ConnectMeetingOccurrence{ID: newID("mocc"), CompanyID: m.CompanyID, MeetingID: m.ID, ConversationID: m.ConversationID, RecurrenceLocal: p.local, TimeZone: m.TimeZone,
				LocalStart: p.local, StartAt: p.start, EndAt: p.end, Resolution: p.resolution, State: meetingScheduled, Version: 1, Sequence: m.Sequence,
				ReminderAt: meetingReminderAt(p.start, m.ReminderMinutes, now)}
			if e := tx.Create(&row).Error; e != nil {
				return e
			}
			continue
		}
		if !o.StartAt.After(now) || o.CallID != "" {
			continue
		}
		updates := map[string]any{"reminder_lease_token": "", "reminder_lease_until": nil, "reminder_attempts": 0}
		if o.State == meetingRemoved {
			updates["state"] = meetingScheduled
		}
		if !o.Overridden {
			updates["time_zone"], updates["local_start"], updates["start_at"], updates["end_at"], updates["resolution"] = m.TimeZone, p.local, p.start, p.end, p.resolution
		}
		start := p.start
		if o.Overridden {
			start = o.StartAt
		}
		if o.State != meetingCancelled {
			updates["reminder_at"] = meetingReminderAt(start, m.ReminderMinutes, now)
		}
		changed := o.State == meetingRemoved || (!o.Overridden && (!o.StartAt.Equal(p.start) || !o.EndAt.Equal(p.end) || o.TimeZone != m.TimeZone))
		if changed {
			updates["version"], updates["sequence"] = o.Version+1, m.Sequence
		}
		if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Updates(updates).Error; e != nil {
			return e
		}
	}
	for _, o := range existing {
		if kept[o.RecurrenceLocal] || o.State == meetingRemoved || !o.StartAt.After(now) || o.CallID != "" {
			continue
		}
		if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Updates(map[string]any{"state": meetingRemoved, "version": o.Version + 1, "sequence": m.Sequence,
			"reminder_at": nil, "reminder_lease_token": "", "reminder_lease_until": nil}).Error; e != nil {
			return e
		}
	}
	return nil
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

func (s *Server) createMeeting(w http.ResponseWriter, r *http.Request) error {
	var input meetingCreateInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := time.Now().UTC()
	input.Title = strings.TrimSpace(input.Title)
	if !clean(input.RetryKey, 100) || !clean(input.ConversationID, 80) {
		return invalid("Choose a conversation and a retry key.")
	}
	if e := validMeetingText(input.Title, input.Description); e != nil {
		return e
	}
	zone, e := loadMeetingZone(input.TimeZone)
	if e != nil {
		return e
	}
	switch input.Kind {
	case "instant":
		if input.LocalStart != "" || input.Recurrence != nil || input.ReminderMinutes != nil {
			return invalid("An instant meeting starts now: no start time, repeat or reminder.")
		}
		if !in(input.CallKind, "audio", "video") {
			return invalid("Choose an audio or video call for an instant meeting.")
		}
		if !s.callsConfigured() {
			return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
		}
		if input.DurationMinutes == 0 {
			input.DurationMinutes = 60
		}
		input.LocalStart = now.In(zone).Format(wallTimeLayout)
		none := -1
		input.ReminderMinutes = &none
	case "one_time", "recurring":
		if input.CallKind != "" {
			return invalid("Only an instant meeting starts a call when it is created.")
		}
		if (input.Kind == "recurring") != (input.Recurrence != nil) {
			return invalid("A recurring meeting needs a repeat rule, and only a recurring meeting has one.")
		}
		if _, e := validFutureStart(input.LocalStart, zone, now); e != nil {
			return e
		}
		if input.ReminderMinutes == nil {
			ten := 10
			input.ReminderMinutes = &ten
		}
	default:
		return invalid("Choose an instant, one-time or recurring meeting.")
	}
	if e := validDuration(input.DurationMinutes); e != nil {
		return e
	}
	if e := validReminder(*input.ReminderMinutes); e != nil {
		return e
	}
	if input.Recurrence != nil {
		start, _ := parseWallTime(input.LocalStart)
		if e := input.Recurrence.normalize(start); e != nil {
			return e
		}
	}
	// The request hash covers everything but the retry key (and, for an
	// instant meeting, the start the server chose), so a retry with the same
	// key and payload returns the first result and a different payload is 409.
	hashed := input
	hashed.RetryKey = ""
	if hashed.Kind == "instant" {
		hashed.LocalStart = ""
	}
	sum, _ := json.Marshal(hashed)
	digest := sha256.Sum256(sum)
	requestHash := hex.EncodeToString(digest[:])
	u, _, e := s.authenticate(r)
	if e != nil {
		return e
	}
	invitees, e := normalizeInvitees(input.InviteeIDs, u.ID)
	if e != nil {
		return e
	}
	r.SetPathValue("id", input.ConversationID)
	var out meetingView
	e = s.withCommunicationTransaction(r, invitees, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		var prior ConnectMeeting
		e := tx.First(&prior, "company_id=? AND organizer_id=? AND retry_key=?", a.CompanyID, a.UserID, input.RetryKey).Error
		if e == nil {
			if prior.RequestHash != requestHash || prior.ConversationID != a.Conversation.ID {
				return conflict()
			}
			out, e = loadMeetingView(tx, a, prior, zone)
			if e == nil && len(out.Occurrences) > 0 {
				out.CallID = out.Occurrences[0].CallID
			}
			return e
		}
		if e != gorm.ErrRecordNotFound {
			return e
		}
		if e := checkInvitees(tx, a, invitees); e != nil {
			return e
		}
		stamp := now.Format(time.RFC3339Nano)
		m := ConnectMeeting{ID: newID("mtg"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, OrganizerID: a.UserID, RetryKey: input.RetryKey, RequestHash: requestHash,
			Title: input.Title, Description: input.Description, Kind: input.Kind, TimeZone: input.TimeZone, LocalStart: input.LocalStart, DurationMinutes: input.DurationMinutes,
			ReminderMinutes: *input.ReminderMinutes, State: meetingScheduled, Version: 1, Sequence: 0, CreatedAt: stamp, UpdatedAt: stamp}
		if input.Recurrence != nil {
			raw, _ := json.Marshal(input.Recurrence)
			m.Recurrence = string(raw)
		}
		if e := tx.Create(&m).Error; e != nil {
			return e
		}
		if e := scheduleOccurrences(tx, &m, now); e != nil {
			return e
		}
		if e := tx.Model(&ConnectMeeting{}).Where("id=?", m.ID).Update("rrule", m.RRule).Error; e != nil {
			return e
		}
		rows := []ConnectMeetingInvitee{{MeetingID: m.ID, UserID: a.UserID, CompanyID: a.CompanyID, Role: "organizer", Response: meetingAccepted, Version: 1, UpdatedAt: stamp}}
		for _, id := range invitees {
			rows = append(rows, ConnectMeetingInvitee{MeetingID: m.ID, UserID: id, CompanyID: a.CompanyID, Role: "attendee", Response: meetingNeedsAction, Version: 1, UpdatedAt: stamp})
		}
		if e := tx.Create(&rows).Error; e != nil {
			return e
		}
		callID := ""
		if m.Kind == "instant" {
			var occurrence ConnectMeetingOccurrence
			if e := tx.First(&occurrence, "company_id=? AND meeting_id=?", m.CompanyID, m.ID).Error; e != nil {
				return e
			}
			if callID, e = startMeetingCall(tx, a, &occurrence, input.CallKind); e != nil {
				return e
			}
			if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=?", occurrence.ID).Update("call_id", callID).Error; e != nil {
				return e
			}
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+m.ID, "connect_meeting_created", nil, map[string]any{"conversationId": m.ConversationID, "kind": m.Kind, "timeZone": m.TimeZone, "localStart": m.LocalStart, "rrule": m.RRule, "invitees": len(invitees), "callId": callID}); e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
			return e
		}
		out, e = loadMeetingView(tx, a, m, zone)
		out.CallID = callID
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// --- Read --------------------------------------------------------------

func (s *Server) getMeeting(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var viewer *time.Location
	if zone := r.URL.Query().Get("timeZone"); zone != "" {
		if viewer, e = loadMeetingZone(zone); e != nil {
			return e
		}
	}
	var out meetingView
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var current ConnectMeeting
		if a.previewOnly() || tx.First(&current, "company_id=? AND id=? AND conversation_id=?", a.CompanyID, m.ID, a.Conversation.ID).Error != nil {
			return missing() // a from_join non-member reads nothing of the room (T020)
		}
		var e error
		out, e = loadMeetingView(tx, a, current, viewer)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

type calendarRow struct {
	ConnectMeetingOccurrence
	Title         string
	OrganizerID   string
	Kind          string
	Rrule         string
	MeetingState  string
	MVersion      int64
	Response      string
}

// listMeetings: GET /meetings?from=YYYY-MM-DD&to=YYYY-MM-DD&timeZone=Zone.
// The caller's calendar: occurrences of meetings they are invited to that
// overlap the viewer's civil dates, in rooms they can open right now.
func (s *Server) listMeetings(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	viewer, e := loadMeetingZone(q.Get("timeZone"))
	if e != nil {
		return e
	}
	from, e1 := time.Parse("2006-01-02", q.Get("from"))
	to, e2 := time.Parse("2006-01-02", q.Get("to"))
	if e1 != nil || e2 != nil || to.Before(from) || from.Year() < 2000 || to.Year() > 2200 {
		return invalid("Choose valid dates from and to (YYYY-MM-DD).")
	}
	if to.Sub(from) > (maxMeetingRangeDays-1)*24*time.Hour {
		return invalid("Choose at most 62 calendar days.")
	}
	windowStart, _ := resolveWallTime(wallFrom(from), viewer)
	windowEnd, _ := resolveWallTime(wallFrom(to.AddDate(0, 0, 1)), viewer)
	out := []meetingOccurrenceView{}
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var rows []calendarRow
		if e := tx.Table("connect_meeting_occurrences AS o").
			Select("o.*, m.title, m.organizer_id, m.kind, m.rrule, m.state AS meeting_state, m.version AS m_version, i.response").
			Joins("JOIN connect_meetings m ON m.id=o.meeting_id AND m.company_id=o.company_id").
			Joins("JOIN connect_meeting_invitees i ON i.meeting_id=o.meeting_id AND i.company_id=o.company_id AND i.user_id=?", a.UserID).
			Where("o.company_id=? AND o.state<>? AND o.start_at<? AND o.end_at>?", a.CompanyID, meetingRemoved, windowEnd, windowStart).
			Order("o.start_at, o.id").Limit(maxMeetingListResults + 1).Scan(&rows).Error; e != nil {
			return e
		}
		if len(rows) > maxMeetingListResults {
			return &apiError{422, "range_too_large", "The calendar has more than 500 meetings in this range. Choose fewer days.", nil}
		}
		scopes := map[string]*conversationScope{}
		for _, row := range rows {
			if _, seen := scopes[row.ConversationID]; seen {
				continue
			}
			scope, e := conversationAccess(tx, a.UserID, a.CompanyID, row.ConversationID)
			if e != nil {
				var api *apiError
				if !errors.As(e, &api) {
					return e
				}
				scope = nil // no longer readable: its meetings are not listed
			}
			if scope != nil && scope.previewOnly() {
				scope = nil
			}
			scopes[row.ConversationID] = scope
		}
		mine := map[string]string{}
		var responses []ConnectMeetingResponse
		if len(rows) > 0 {
			occurrenceIDs := make([]string, 0, len(rows))
			for _, row := range rows {
				occurrenceIDs = append(occurrenceIDs, row.ID)
			}
			if e := tx.Where("company_id=? AND user_id=? AND occurrence_id IN ?", a.CompanyID, a.UserID, occurrenceIDs).Find(&responses).Error; e != nil {
				return e
			}
		}
		for _, answer := range responses {
			mine[answer.OccurrenceID] = answer.Response
		}
		for _, row := range rows {
			scope := scopes[row.ConversationID]
			if scope == nil {
				continue
			}
			v := occurrenceView(row.ConnectMeetingOccurrence, viewer)
			v.Response = effectiveResponse(row.Response, mine, row.ID)
			v.Title, v.OrganizerID, v.Kind, v.Recurring, v.MeetingVersion, v.MeetingState = row.Title, row.OrganizerID, row.Kind, row.Rrule != "", row.MVersion, row.MeetingState
			v.CanManage = row.OrganizerID == a.UserID && scope.can(roomCall) && row.MeetingState == meetingScheduled
			out = append(out, v)
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"occurrences": out, "timeZone": viewer.String(), "complete": true})
}

// --- Update ------------------------------------------------------------

type meetingPatchInput struct {
	ExpectedVersion int64              `json:"expectedVersion"`
	Title           *string            `json:"title"`
	Description     *string            `json:"description"`
	TimeZone        *string            `json:"timeZone"`
	LocalStart      *string            `json:"localStart"`
	DurationMinutes *int               `json:"durationMinutes"`
	Recurrence      *meetingRecurrence `json:"recurrence"`
	ReminderMinutes *int               `json:"reminderMinutes"`
	InviteeIDs      *[]string          `json:"inviteeIds"`
}

func (s *Server) patchMeeting(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input meetingPatchInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := time.Now().UTC()
	var invitees []string
	if input.InviteeIDs != nil {
		if invitees, e = normalizeInvitees(*input.InviteeIDs, m.OrganizerID); e != nil {
			return e
		}
	}
	var out meetingView
	e = s.withCommunicationTransaction(r, invitees, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		if e := requireOrganizer(a, current); e != nil {
			return e
		}
		if input.ExpectedVersion != current.Version {
			return conflict()
		}
		before := map[string]any{"version": current.Version, "timeZone": current.TimeZone, "localStart": current.LocalStart, "durationMinutes": current.DurationMinutes, "rrule": current.RRule, "reminderMinutes": current.ReminderMinutes}
		next := current
		if input.Title != nil {
			next.Title = strings.TrimSpace(*input.Title)
		}
		if input.Description != nil {
			next.Description = *input.Description
		}
		if e := validMeetingText(next.Title, next.Description); e != nil {
			return e
		}
		if input.TimeZone != nil {
			next.TimeZone = *input.TimeZone
		}
		zone, e := loadMeetingZone(next.TimeZone)
		if e != nil {
			return e
		}
		if input.LocalStart != nil {
			if current.Kind == "instant" {
				return invalid("An instant meeting cannot be moved.")
			}
			next.LocalStart = *input.LocalStart
			if _, e := validFutureStart(next.LocalStart, zone, now); e != nil {
				return e
			}
		}
		if input.DurationMinutes != nil {
			next.DurationMinutes = *input.DurationMinutes
			if e := validDuration(next.DurationMinutes); e != nil {
				return e
			}
		}
		if input.ReminderMinutes != nil {
			next.ReminderMinutes = *input.ReminderMinutes
			if e := validReminder(next.ReminderMinutes); e != nil {
				return e
			}
		}
		if input.Recurrence != nil {
			if current.Kind != "recurring" {
				return invalid("Only a recurring meeting has a repeat rule.")
			}
			start, ok := parseWallTime(next.LocalStart)
			if !ok {
				return invalid("Choose a valid start (YYYY-MM-DDTHH:MM).")
			}
			if e := input.Recurrence.normalize(start); e != nil {
				return e
			}
			raw, _ := json.Marshal(input.Recurrence)
			next.Recurrence = string(raw)
		} else if rec := meetingRecurrenceOf(next); rec != nil && (input.LocalStart != nil || input.TimeZone != nil) {
			start, _ := parseWallTime(next.LocalStart)
			if e := rec.normalize(start); e != nil {
				return e
			}
		}
		schedule := next.TimeZone != current.TimeZone || next.LocalStart != current.LocalStart || next.DurationMinutes != current.DurationMinutes || next.Recurrence != current.Recurrence || next.ReminderMinutes != current.ReminderMinutes
		next.Version, next.Sequence, next.UpdatedAt = current.Version+1, current.Sequence+1, now.Format(time.RFC3339Nano)
		if schedule {
			if e := scheduleOccurrences(tx, &next, now); e != nil {
				return e
			}
		}
		if e := tx.Model(&ConnectMeeting{}).Where("id=? AND version=?", current.ID, current.Version).Updates(map[string]any{"title": next.Title, "description": next.Description, "time_zone": next.TimeZone,
			"local_start": next.LocalStart, "duration_minutes": next.DurationMinutes, "recurrence": next.Recurrence, "rrule": next.RRule, "reminder_minutes": next.ReminderMinutes,
			"version": next.Version, "sequence": next.Sequence, "updated_at": next.UpdatedAt}).Error; e != nil {
			return e
		}
		if input.InviteeIDs != nil {
			if e := checkInvitees(tx, a, invitees); e != nil {
				return e
			}
			if e := replaceInvitees(tx, a, next, invitees, now); e != nil {
				return e
			}
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_updated", before, map[string]any{"version": next.Version, "timeZone": next.TimeZone, "localStart": next.LocalStart, "durationMinutes": next.DurationMinutes, "rrule": next.RRule, "reminderMinutes": next.ReminderMinutes, "invitees": input.InviteeIDs != nil}); e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
			return e
		}
		out, e = loadMeetingView(tx, a, next, nil)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// replaceInvitees makes ids the attendees of m (the organizer stays). Removed
// invitees lose their per-occurrence answers; new ones need to answer.
func replaceInvitees(tx *gorm.DB, a *conversationScope, m ConnectMeeting, ids []string, now time.Time) error {
	keep := append([]string{m.OrganizerID}, ids...)
	if e := tx.Where("company_id=? AND meeting_id=? AND user_id NOT IN ?", a.CompanyID, m.ID, keep).Delete(&ConnectMeetingInvitee{}).Error; e != nil {
		return e
	}
	if e := tx.Where("company_id=? AND meeting_id=? AND user_id NOT IN ?", a.CompanyID, m.ID, keep).Delete(&ConnectMeetingResponse{}).Error; e != nil {
		return e
	}
	var existing []string
	if e := tx.Model(&ConnectMeetingInvitee{}).Where("company_id=? AND meeting_id=?", a.CompanyID, m.ID).Pluck("user_id", &existing).Error; e != nil {
		return e
	}
	have := map[string]bool{}
	for _, id := range existing {
		have[id] = true
	}
	for _, id := range ids {
		if have[id] {
			continue
		}
		if e := tx.Create(&ConnectMeetingInvitee{MeetingID: m.ID, UserID: id, CompanyID: a.CompanyID, Role: "attendee", Response: meetingNeedsAction, Version: 1, UpdatedAt: now.Format(time.RFC3339Nano)}).Error; e != nil {
			return e
		}
	}
	return nil
}

type occurrencePatchInput struct {
	ExpectedVersion int64  `json:"expectedVersion"`
	LocalStart      string `json:"localStart"`
	DurationMinutes *int   `json:"durationMinutes"`
}

// lockOccurrence reads one occurrence of m under the room transaction.
func lockOccurrence(tx *gorm.DB, a *conversationScope, meetingID, id string) (ConnectMeetingOccurrence, error) {
	var o ConnectMeetingOccurrence
	e := lockCommunicationRow(tx, "UPDATE").First(&o, "company_id=? AND meeting_id=? AND id=? AND state<>?", a.CompanyID, meetingID, id, meetingRemoved).Error
	if e == gorm.ErrRecordNotFound {
		return o, missing()
	}
	return o, e
}

// patchOccurrence reschedules one occurrence (an ICS override with its
// RECURRENCE-ID) and raises the series SEQUENCE.
func (s *Server) patchOccurrence(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input occurrencePatchInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := time.Now().UTC()
	var out meetingView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		if e := requireOrganizer(a, current); e != nil {
			return e
		}
		o, e := lockOccurrence(tx, a, current.ID, r.PathValue("oid"))
		if e != nil {
			return e
		}
		if input.ExpectedVersion != o.Version {
			return conflict()
		}
		if o.State != meetingScheduled {
			return meetingCancelledError()
		}
		if !o.StartAt.After(now) || o.CallID != "" {
			return meetingStartedError()
		}
		zone, e := loadMeetingZone(o.TimeZone)
		if e != nil {
			return e
		}
		start, e := validFutureStart(input.LocalStart, zone, now)
		if e != nil {
			return e
		}
		w, _ := parseWallTime(input.LocalStart)
		_, resolution := resolveWallTime(w, zone)
		duration := int(o.EndAt.Sub(o.StartAt) / time.Minute)
		if input.DurationMinutes != nil {
			duration = *input.DurationMinutes
		}
		if e := validDuration(duration); e != nil {
			return e
		}
		sequence := current.Sequence + 1
		updates := map[string]any{"local_start": input.LocalStart, "start_at": start, "end_at": start.Add(time.Duration(duration) * time.Minute), "resolution": resolution, "overridden": true,
			"version": o.Version + 1, "sequence": sequence, "reminder_at": meetingReminderAt(start, current.ReminderMinutes, now), "reminder_lease_token": "", "reminder_lease_until": nil, "reminder_attempts": 0}
		if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=? AND version=?", o.ID, o.Version).Updates(updates).Error; e != nil {
			return e
		}
		current.Sequence, current.UpdatedAt = sequence, now.Format(time.RFC3339Nano)
		if e := tx.Model(&ConnectMeeting{}).Where("id=?", current.ID).Updates(map[string]any{"sequence": current.Sequence, "updated_at": current.UpdatedAt}).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_occurrence_rescheduled", map[string]any{"occurrenceId": o.ID, "version": o.Version, "localStart": o.LocalStart}, map[string]any{"occurrenceId": o.ID, "version": o.Version + 1, "localStart": input.LocalStart, "sequence": sequence}); e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
			return e
		}
		out, e = loadMeetingView(tx, a, current, nil)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// --- Cancel ------------------------------------------------------------

type meetingCancelInput struct {
	ExpectedVersion int64  `json:"expectedVersion"`
	OccurrenceID    string `json:"occurrenceId"`
}

// cancelMeeting cancels the whole series (expectedVersion is the meeting's)
// or one occurrence (expectedVersion is the occurrence's). Cancelled
// occurrences lose their reminder in the same commit.
func (s *Server) cancelMeeting(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input meetingCancelInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := time.Now().UTC()
	var out meetingView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		if e := requireOrganizer(a, current); e != nil {
			return e
		}
		sequence := current.Sequence + 1
		clear := map[string]any{"state": meetingCancelled, "sequence": sequence, "reminder_at": nil, "reminder_lease_token": "", "reminder_lease_until": nil}
		if input.OccurrenceID != "" {
			o, e := lockOccurrence(tx, a, current.ID, input.OccurrenceID)
			if e != nil {
				return e
			}
			if input.ExpectedVersion != o.Version {
				return conflict()
			}
			if o.State != meetingScheduled {
				return meetingCancelledError()
			}
			if !o.EndAt.After(now) {
				return meetingStartedError()
			}
			clear["version"] = o.Version + 1
			if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=? AND version=?", o.ID, o.Version).Updates(clear).Error; e != nil {
				return e
			}
			if e := tx.Model(&ConnectMeeting{}).Where("id=?", current.ID).Updates(map[string]any{"sequence": sequence, "updated_at": now.Format(time.RFC3339Nano)}).Error; e != nil {
				return e
			}
			if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_occurrence_cancelled", map[string]any{"occurrenceId": o.ID, "version": o.Version}, map[string]any{"occurrenceId": o.ID, "version": o.Version + 1, "sequence": sequence}); e != nil {
				return e
			}
		} else {
			if input.ExpectedVersion != current.Version {
				return conflict()
			}
			if e := tx.Model(&ConnectMeetingOccurrence{}).Where("company_id=? AND meeting_id=? AND state=? AND end_at>?", a.CompanyID, current.ID, meetingScheduled, now).
				Updates(map[string]any{"state": meetingCancelled, "sequence": sequence, "version": gorm.Expr("version+1"), "reminder_at": nil, "reminder_lease_token": "", "reminder_lease_until": nil}).Error; e != nil {
				return e
			}
			if e := tx.Model(&ConnectMeeting{}).Where("id=? AND version=?", current.ID, current.Version).Updates(map[string]any{"state": meetingCancelled, "version": current.Version + 1, "sequence": sequence, "updated_at": now.Format(time.RFC3339Nano)}).Error; e != nil {
				return e
			}
			if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_cancelled", map[string]any{"version": current.Version, "state": meetingScheduled}, map[string]any{"version": current.Version + 1, "state": meetingCancelled, "sequence": sequence}); e != nil {
				return e
			}
		}
		if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
			return e
		}
		if e := tx.First(&current, "id=?", current.ID).Error; e != nil {
			return e
		}
		out, e = loadMeetingView(tx, a, current, nil)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// --- RSVP --------------------------------------------------------------

type meetingRSVPInput struct {
	Response        string `json:"response"`
	ExpectedVersion int64  `json:"expectedVersion"`
	OccurrenceID    string `json:"occurrenceId"`
}

// rsvpMeeting records the caller's own answer. There is no user field: a
// person can never answer for someone else. expectedVersion is the meeting's
// version for a series answer and the occurrence's for one occurrence, so an
// answer given to a time that has since moved is refused (409).
func (s *Server) rsvpMeeting(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input meetingRSVPInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.Response, meetingAccepted, meetingDeclined, meetingTentative) {
		return invalid("Answer accepted, declined or tentative.")
	}
	now := time.Now().UTC()
	var out meetingView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		var invitee ConnectMeetingInvitee
		if e := lockCommunicationRow(tx, "UPDATE").First(&invitee, "company_id=? AND meeting_id=? AND user_id=?", a.CompanyID, current.ID, a.UserID).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return denied()
			}
			return e
		}
		if !a.can(roomCall) {
			return denied()
		}
		if current.State != meetingScheduled {
			return meetingCancelledError()
		}
		before := map[string]any{"response": invitee.Response}
		after := map[string]any{"response": input.Response}
		stamp := now.Format(time.RFC3339Nano)
		if input.OccurrenceID == "" {
			if input.ExpectedVersion != current.Version {
				return conflict()
			}
			if e := tx.Model(&ConnectMeetingInvitee{}).Where("meeting_id=? AND user_id=?", current.ID, a.UserID).Updates(map[string]any{"response": input.Response, "version": invitee.Version + 1, "updated_at": stamp}).Error; e != nil {
				return e
			}
		} else {
			o, e := lockOccurrence(tx, a, current.ID, input.OccurrenceID)
			if e != nil {
				return e
			}
			if input.ExpectedVersion != o.Version {
				return conflict()
			}
			if o.State != meetingScheduled {
				return meetingCancelledError()
			}
			if !o.EndAt.After(now) {
				return meetingStartedError()
			}
			var prior ConnectMeetingResponse
			found := tx.First(&prior, "occurrence_id=? AND user_id=?", o.ID, a.UserID).Error == nil
			before["occurrenceId"], after["occurrenceId"] = o.ID, o.ID
			if found {
				before["response"] = prior.Response
				e = tx.Model(&ConnectMeetingResponse{}).Where("occurrence_id=? AND user_id=?", o.ID, a.UserID).Updates(map[string]any{"response": input.Response, "updated_at": stamp}).Error
			} else {
				e = tx.Create(&ConnectMeetingResponse{OccurrenceID: o.ID, UserID: a.UserID, CompanyID: a.CompanyID, MeetingID: current.ID, Response: input.Response, UpdatedAt: stamp}).Error
			}
			if e != nil {
				return e
			}
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_rsvp", before, after); e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
			return e
		}
		out, e = loadMeetingView(tx, a, current, nil)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// --- Start / join --------------------------------------------------------

type meetingStartInput struct {
	OccurrenceID string `json:"occurrenceId"`
	CallKind     string `json:"callKind"`
}

// startMeeting starts the occurrence's call, or returns the call already
// running for it, through the startMeetingCall seam. Invitees only, inside the
// join window, never for a cancelled meeting or occurrence.
func (s *Server) startMeeting(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input meetingStartInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.CallKind, "audio", "video") || !clean(input.OccurrenceID, 80) {
		return invalid("Choose an occurrence and an audio or video call.")
	}
	if !s.callsConfigured() {
		return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
	}
	now := time.Now().UTC()
	callID := ""
	var admission error
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		var invited int64
		if e := tx.Model(&ConnectMeetingInvitee{}).Where("company_id=? AND meeting_id=? AND user_id=?", a.CompanyID, current.ID, a.UserID).Count(&invited).Error; e != nil {
			return e
		}
		// T038: someone the host admitted from the lobby joins too.
		var admitted int64
		if e := tx.Model(&ConnectMeetingLobbyEntry{}).Where("company_id=? AND meeting_id=? AND occurrence_id=? AND user_id=? AND state=?", a.CompanyID, current.ID, input.OccurrenceID, a.UserID, lobbyAdmitted).Count(&admitted).Error; e != nil {
			return e
		}
		if invited+admitted == 0 || !a.can(roomCall) {
			return denied()
		}
		if current.State != meetingScheduled {
			return meetingCancelledError()
		}
		o, e := lockOccurrence(tx, a, current.ID, input.OccurrenceID)
		if e != nil {
			return e
		}
		if o.State != meetingScheduled {
			return meetingCancelledError()
		}
		if now.Before(o.StartAt.Add(-meetingJoinLead)) || !now.Before(o.EndAt) {
			return meetingNotOpenError()
		}
		// T038: lobby admission before any call is started or joined; a
		// caller who now waits gets 409 meeting_lobby_waiting after commit.
		if admission, e = meetingStartAdmission(tx, a, current, o, now); e != nil || admission != nil {
			return e
		}
		previous := o.CallID
		if callID, e = startMeetingCall(tx, a, &o, input.CallKind); e != nil {
			return e
		}
		if e := bindMeetingLobbyCall(tx, current, o, callID, now); e != nil {
			return e
		}
		if callID == previous {
			return nil
		}
		if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Update("call_id", callID).Error; e != nil {
			return e
		}
		return connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_started", map[string]any{"occurrenceId": o.ID, "callId": previous}, map[string]any{"occurrenceId": o.ID, "callId": callID})
	})
	if e != nil {
		return e
	}
	if admission != nil {
		return admission
	}
	return respond(w, 200, map[string]any{"callId": callID, "occurrenceId": input.OccurrenceID})
}

func (s *Server) meetingRoutes() {
	s.route("GET /api/companies/{cid}/meetings", s.listMeetings)
	s.route("POST /api/companies/{cid}/meetings", s.createMeeting)
	s.route("GET /api/companies/{cid}/meetings/{mid}", s.getMeeting)
	s.route("PATCH /api/companies/{cid}/meetings/{mid}", s.patchMeeting)
	s.route("PATCH /api/companies/{cid}/meetings/{mid}/occurrences/{oid}", s.patchOccurrence)
	s.route("POST /api/companies/{cid}/meetings/{mid}/cancel", s.cancelMeeting)
	s.route("POST /api/companies/{cid}/meetings/{mid}/rsvp", s.rsvpMeeting)
	s.route("POST /api/companies/{cid}/meetings/{mid}/start", s.startMeeting)
	s.route("GET /api/companies/{cid}/meetings/{mid}/ics", s.meetingICS)
}
