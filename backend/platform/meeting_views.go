package platform

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"gorm.io/gorm"
)

// T036: meeting detail and calendar views.

type meetingInviteeView struct {
	UserID   string `json:"userId"`
	Role     string `json:"role"`
	Response string `json:"response"`
}

type meetingOccurrenceView struct {
	ID               string   `json:"id"`
	MeetingID        string   `json:"meetingId"`
	ConversationID   string   `json:"conversationId"`
	RecurrenceLocal  string   `json:"recurrenceLocal"`
	LocalStart       string   `json:"localStart"`
	TimeZone         string   `json:"timeZone"`
	StartAt          string   `json:"startAt"`
	EndAt            string   `json:"endAt"`
	Resolution       string   `json:"resolution"`
	State            string   `json:"state"`
	Overridden       bool     `json:"overridden"`
	Version          int64    `json:"version"`
	Sequence         int64    `json:"sequence"`
	Response         string   `json:"response,omitempty"`
	CallID           string   `json:"callId,omitempty"`
	CallIDs          []string `json:"callIds,omitempty"`
	ViewerLocalStart string   `json:"viewerLocalStart,omitempty"`
	ViewerLocalEnd   string   `json:"viewerLocalEnd,omitempty"`
	// Calendar listing only: the series fields a calendar row needs.
	EndedAt        *time.Time `json:"endedAt,omitempty"`
	Status         string     `json:"status"`
	CallKind       string     `json:"callKind"`
	TakeMinutes    bool       `json:"takeMinutes"`
	CanJoin        bool       `json:"canJoin"`
	CanRsvp        bool       `json:"canRsvp"`
	Capacity       int        `json:"capacity"`
	Title          string     `json:"title,omitempty"`
	OrganizerID    string     `json:"organizerId,omitempty"`
	Kind           string     `json:"kind,omitempty"`
	Recurring      bool       `json:"recurring,omitempty"`
	MeetingVersion int64      `json:"meetingVersion,omitempty"`
	MeetingState   string     `json:"meetingState,omitempty"`
	CanManage      bool       `json:"canManage,omitempty"`
	CanTakeOver    bool       `json:"canTakeOver,omitempty"`
	// CanManageOccurrence: the organizer may still move, cancel or answer this
	// one occurrence, also in a series that a split ended (an occurrence whose
	// slot is before the split stays with the old series). Additive: older
	// clients ignore it and use canManage. Always present (false for held
	// rows), so a client can tell it from a server without the field.
	CanManageOccurrence bool `json:"canManageOccurrence"`
	// InvitedCount (calendar listing only) is the number of people on the
	// meeting's invitation list, the organizer included: the length of
	// invitees in the detail. Guests with a link are not counted.
	InvitedCount *int `json:"invitedCount,omitempty"`
	// The project (calendar listing only), only for a person who can see it.
	ProjectID   string `json:"projectId,omitempty"`
	ProjectName string `json:"projectName,omitempty"`
	// Answers (detail only, and only for the date asked for with occurrenceId)
	// holds what each invited person answered for this date: the answer for the
	// date, else the one for the series.
	Answers []meetingAnswerView `json:"answers,omitempty"`
}

type meetingAnswerView struct {
	UserID   string `json:"userId"`
	Response string `json:"response"`
}

type meetingView struct {
	ConnectMeeting
	Recurrence  *meetingRecurrence      `json:"recurrence"`
	Invitees    []meetingInviteeView    `json:"invitees"`
	Occurrences []meetingOccurrenceView `json:"occurrences"`
	MyResponse  string                  `json:"myResponse,omitempty"`
	Invited     bool                    `json:"invited"`
	CanManage   bool                    `json:"canManage"`
	CanTakeOver bool                    `json:"canTakeOver,omitempty"`
	CanJoin     bool                    `json:"canJoin"`
	Capacity    int                     `json:"capacity"`
	CallID      string                  `json:"callId,omitempty"`
	// The project, only for a person who can see it.
	ProjectID   string `json:"projectId,omitempty"`
	ProjectName string `json:"projectName,omitempty"`
}

// occurrenceLifecycle is the effective status of a visible occurrence. A
// cancelled series can retain historical occurrences, whose own state and
// scheduled/actual end still determine their status.
func occurrenceLifecycle(o ConnectMeetingOccurrence, endedAt *time.Time, now time.Time) string {
	if o.State == meetingCancelled {
		return meetingCancelled
	}
	if endedAt != nil || !o.EndAt.After(now) {
		return "ended"
	}
	if !o.StartAt.After(now) {
		return "ongoing"
	}
	return meetingScheduled
}

func occurrenceActive(o ConnectMeetingOccurrence, endedAt *time.Time, now time.Time) bool {
	return o.State == meetingScheduled && endedAt == nil && o.EndAt.After(now)
}

// A recovery action is offered only to a person who could take ownership
// themselves through transferMeetingOrganizer. The write rechecks authority.
func meetingCanTakeOver(tx *gorm.DB, a *conversationScope, m ConnectMeeting) (bool, error) {
	if m.State != meetingScheduled || m.NextSeriesID != "" || m.OrganizerID == a.UserID || a.previewOnly() || !a.can(roomCall) {
		return false, nil
	}
	if !a.canManage() && !leadership(a.CompanyRole) {
		cohost, e := meetingCohostAnywhere(tx, a, m)
		if e != nil || !cohost {
			return false, e
		}
	}
	authorized, e := meetingHostAuthorized(tx, m)
	return !authorized && e == nil, e
}

// meetingActiveOccurrences is the write-side predicate matching occurrenceActive.
func meetingActiveOccurrences(tx *gorm.DB, m ConnectMeeting, now time.Time) *gorm.DB {
	return tx.Model(&ConnectMeetingOccurrence{}).Where("company_id=? AND meeting_id=? AND state=? AND end_at>? AND NOT EXISTS (SELECT 1 FROM connect_meeting_controls c WHERE c.company_id=connect_meeting_occurrences.company_id AND c.occurrence_id=connect_meeting_occurrences.id AND c.ended_at IS NOT NULL)", m.CompanyID, m.ID, meetingScheduled, now)
}

func endedMeetingOccurrences(tx *gorm.DB, m ConnectMeeting) (map[string]*time.Time, error) {
	var controls []ConnectMeetingControl
	if e := tx.Where("company_id=? AND meeting_id=? AND ended_at IS NOT NULL", m.CompanyID, m.ID).Find(&controls).Error; e != nil {
		return nil, e
	}
	ended := map[string]*time.Time{}
	for _, control := range controls {
		ended[control.OccurrenceID] = control.EndedAt
	}
	return ended, nil
}

func applyOccurrenceLifecycle(v *meetingOccurrenceView, o ConnectMeetingOccurrence, endedAt *time.Time, now time.Time, meeting ConnectMeeting, canAttend, canManage bool) {
	v.EndedAt = endedAt
	v.Status = occurrenceLifecycle(o, endedAt, now)
	v.CallKind, v.TakeMinutes = meeting.CallKind, meeting.TakeMinutes
	active := meeting.State == meetingScheduled && occurrenceActive(o, endedAt, now)
	v.CanRsvp = canAttend && active
	v.CanJoin = v.CanRsvp && !now.Before(o.StartAt.Add(-meetingJoinLead))
	v.CanManageOccurrence = canManage && active && !occurrenceIsHistory(o, now)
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

// meetingCallHistories exposes session identities only for occurrences the
// caller has authorized through their room's call capability. Validate every
// association against the meeting occurrence and the call's company and room;
// the recap/transcript endpoints still enforce their own read permissions.
func meetingCallHistories(tx *gorm.DB, companyID string, occurrences []string, scopes map[string]*conversationScope) (map[string][]string, error) {
	out := map[string][]string{}
	if len(occurrences) == 0 {
		return out, nil
	}
	var rows []struct {
		OccurrenceID   string
		CallID         string
		ConversationID string
		CreatedAt      string
		Latest         bool
	}
	e := tx.Raw(`SELECT h.occurrence_id, h.call_id, h.conversation_id, c.created_at, (h.call_id=o.call_id) AS latest, h.bound_at
 FROM connect_meeting_occurrence_calls h
 JOIN connect_meeting_occurrences o ON o.company_id=h.company_id AND o.conversation_id=h.conversation_id AND o.id=h.occurrence_id
 JOIN communication_calls c ON c.company_id=h.company_id AND c.conversation_id=h.conversation_id AND c.id=h.call_id
 WHERE h.company_id=? AND h.occurrence_id IN ?
 UNION ALL
 SELECT o.id AS occurrence_id, o.call_id, o.conversation_id, c.created_at, true AS latest, o.start_at AS bound_at
 FROM connect_meeting_occurrences o
 JOIN communication_calls c ON c.company_id=o.company_id AND c.conversation_id=o.conversation_id AND c.id=o.call_id
 WHERE o.company_id=? AND o.id IN ? AND o.call_id<>''
 ORDER BY bound_at DESC, call_id`, companyID, occurrences, companyID, occurrences).Scan(&rows).Error
	if e != nil {
		return nil, e
	}
	if len(rows) == 0 {
		return out, nil
	}
	// Historical session IDs must follow the same membership interval as
	// the call-history endpoint. The latest association was already exposed
	// via callId, including when a person joined the room during that call.
	joined := map[string]string{}
	rooms := []string{}
	userID := ""
	for _, scope := range scopes {
		if scope != nil && scope.can(roomCall) && scope.Joined && !scope.Conversation.fullPublic() {
			rooms = append(rooms, scope.Conversation.ID)
			userID = scope.UserID
		}
	}
	if len(rooms) > 0 {
		var intervals []ConversationInterval
		if e := tx.Where("company_id=? AND user_id=? AND conversation_id IN ? AND through_sequence IS NULL", companyID, userID, rooms).Order("joined_at DESC").Find(&intervals).Error; e != nil {
			return nil, e
		}
		for _, interval := range intervals {
			if joined[interval.ConversationID] == "" {
				joined[interval.ConversationID] = interval.JoinedAt
			}
		}
	}
	for _, row := range rows {
		scope := scopes[row.ConversationID]
		if scope == nil || !scope.can(roomCall) || scope.previewOnly() {
			continue
		}
		if !row.Latest && !scope.Conversation.fullPublic() && (joined[row.ConversationID] == "" || row.CreatedAt < joined[row.ConversationID]) {
			continue
		}
		if !containsString(out[row.OccurrenceID], row.CallID) {
			out[row.OccurrenceID] = append(out[row.OccurrenceID], row.CallID)
		}
	}
	return out, nil
}

// loadMeetingView builds the detail of m for the caller in scope a.
func (s *Server) loadMeetingView(tx *gorm.DB, a *conversationScope, m ConnectMeeting, viewer *time.Location) (meetingView, error) {
	v := meetingView{ConnectMeeting: m, Recurrence: meetingRecurrenceOf(m), Invitees: []meetingInviteeView{}, Occurrences: []meetingOccurrenceView{}, Capacity: min(s.callCapacity(), meetingCapacityDefault)}
	now := s.meetingNow()
	projects, e := readableProjectNames(tx, a, []string{m.ProjectID})
	if e != nil {
		return v, e
	}
	if name, visible := projects[m.ProjectID]; visible {
		v.ProjectID, v.ProjectName = m.ProjectID, name
	}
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
	ended, e := endedMeetingOccurrences(tx, m)
	if e != nil {
		return v, e
	}
	var lobbies []ConnectMeetingLobby
	if e := tx.Where("company_id=? AND meeting_id=?", m.CompanyID, m.ID).Find(&lobbies).Error; e != nil {
		return v, e
	}
	capacities := map[string]int{}
	for _, lobby := range lobbies {
		capacities[lobby.OccurrenceID] = min(s.callCapacity(), lobby.Capacity)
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
	organizer := m.OrganizerID == a.UserID && a.can(roomCall)
	canTakeOver, e := meetingCanTakeOver(tx, a, m)
	if e != nil {
		return v, e
	}
	var calls map[string][]string
	if a.can(roomCall) {
		ids := make([]string, 0, len(occurrences))
		for _, o := range occurrences {
			ids = append(ids, o.ID)
		}
		if calls, e = meetingCallHistories(tx, m.CompanyID, ids, map[string]*conversationScope{a.Conversation.ID: a}); e != nil {
			return v, e
		}
	}
	for _, o := range occurrences {
		ov := occurrenceView(o, viewer)
		ov.CallIDs = calls[o.ID]
		ov.Capacity = v.Capacity
		if capacity, ok := capacities[o.ID]; ok {
			ov.Capacity = capacity
		}
		applyOccurrenceLifecycle(&ov, o, ended[o.ID], now, m, v.Invited && a.can(roomCall), organizer)
		v.CanJoin = v.CanJoin || ov.CanJoin
		v.CanManage = v.CanManage || (organizer && m.State == meetingScheduled && m.NextSeriesID == "" && occurrenceActive(o, ended[o.ID], now))
		ov.CanTakeOver = canTakeOver && occurrenceActive(o, ended[o.ID], now)
		v.CanTakeOver = v.CanTakeOver || ov.CanTakeOver
		if v.Invited {
			ov.Response = effectiveResponse(series, mine, o.ID)
		}
		v.Occurrences = append(v.Occurrences, ov)
	}
	v.MyResponse = series
	return v, nil
}

// addOccurrenceAnswers fills in the answers of all invited people for one date
// of v. A date that v does not show is ignored.
func addOccurrenceAnswers(tx *gorm.DB, v *meetingView, occurrenceID string) error {
	for i := range v.Occurrences {
		if v.Occurrences[i].ID != occurrenceID {
			continue
		}
		var rows []ConnectMeetingResponse
		if e := tx.Where("company_id=? AND meeting_id=? AND occurrence_id=?", v.CompanyID, v.ConnectMeeting.ID, occurrenceID).Find(&rows).Error; e != nil {
			return e
		}
		dated := map[string]string{}
		for _, r := range rows {
			dated[r.UserID] = r.Response
		}
		answers := make([]meetingAnswerView, 0, len(v.Invitees))
		for _, invitee := range v.Invitees {
			response, ok := dated[invitee.UserID]
			if !ok {
				response = invitee.Response
			}
			answers = append(answers, meetingAnswerView{UserID: invitee.UserID, Response: response})
		}
		v.Occurrences[i].Answers = answers
		return nil
	}
	return nil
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
		if out, e = s.loadMeetingView(tx, a, current, viewer); e != nil {
			return e
		}
		if id := r.URL.Query().Get("occurrenceId"); id != "" {
			return addOccurrenceAnswers(tx, &out, id)
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// recoverableMeetings returns which candidates the caller could take over
// (meetingCanTakeOver), as a set and as a list of ids. It fills scopes with the
// room access it resolved; a room the caller cannot open is stored as nil.
// Shared by the calendar and the meeting search.
func recoverableMeetings(tx *gorm.DB, a *conversationScope, candidates []ConnectMeeting, scopes map[string]*conversationScope) (map[string]bool, []string, error) {
	recoverable := map[string]bool{}
	var ids []string
	for _, m := range candidates {
		scope, known := scopes[m.ConversationID]
		if !known {
			var e error
			scope, e = conversationAccess(tx, a.UserID, a.CompanyID, m.ConversationID)
			if e != nil {
				var api *apiError
				if !errors.As(e, &api) {
					return nil, nil, e
				}
				scope = nil
			}
			scopes[m.ConversationID] = scope
		}
		if scope == nil {
			continue
		}
		ok, e := meetingCanTakeOver(tx, scope, m)
		if e != nil {
			return nil, nil, e
		}
		if ok {
			recoverable[m.ID] = true
			ids = append(ids, m.ID)
		}
	}
	return recoverable, ids, nil
}

// readableMeetingRooms keeps the rooms whose meetings the caller may see right
// now and stores their access in scopes. Shared by the calendar and the
// meeting search.
func readableMeetingRooms(tx *gorm.DB, a *conversationScope, rooms []string, scopes map[string]*conversationScope) ([]string, error) {
	readable := []string{}
	for _, room := range rooms {
		scope, e := conversationAccess(tx, a.UserID, a.CompanyID, room)
		if e != nil {
			var api *apiError
			if !errors.As(e, &api) {
				return nil, e
			}
			continue // no longer readable: its meetings are not listed
		}
		if scope.previewOnly() {
			continue
		}
		scopes[room] = scope
		readable = append(readable, room)
	}
	return readable, nil
}

// invitedCounts counts the invited people per meeting. The caller passes only
// meetings that the person may see.
func invitedCounts(tx *gorm.DB, companyID string, meetings []string) (map[string]int, error) {
	out := map[string]int{}
	if len(meetings) == 0 {
		return out, nil
	}
	var rows []struct {
		MeetingID string
		People    int
	}
	if e := tx.Model(&ConnectMeetingInvitee{}).Select("meeting_id, COUNT(*) AS people").
		Where("company_id=? AND meeting_id IN ?", companyID, meetings).Group("meeting_id").Scan(&rows).Error; e != nil {
		return nil, e
	}
	for _, row := range rows {
		out[row.MeetingID] = row.People
	}
	return out, nil
}

type calendarRow struct {
	ConnectMeetingOccurrence
	EndedAt       *time.Time
	Title         string
	OrganizerID   string
	Kind          string
	CallKind      string
	TakeMinutes   bool
	LobbyCapacity int
	Rrule         string
	MeetingState  string
	MVersion      int64
	NextSeriesID  string
	Response      string
	ProjectID     string
}

type calendarCursor struct {
	StartAt time.Time `json:"startAt"`
	ID      string    `json:"id"`
	From    string    `json:"from"`
	To      string    `json:"to"`
	Zone    string    `json:"zone"`
	Project string    `json:"project,omitempty"`
}

// listMeetings: GET /meetings?from=YYYY-MM-DD&to=YYYY-MM-DD&timeZone=Zone.
// The caller's calendar: occurrences of meetings they are invited to that
// overlap the viewer's civil dates, in rooms they can open right now. With
// projectId only the meetings of that project; a project the caller cannot see
// has none.
func (s *Server) listMeetings(w http.ResponseWriter, r *http.Request) error {
	now := s.meetingNow()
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
	project := q.Get("projectId")
	cursor := calendarCursor{From: q.Get("from"), To: q.Get("to"), Zone: viewer.String(), Project: project}
	if raw := q.Get("cursor"); raw != "" {
		var parsed calendarCursor
		b, err := base64.RawURLEncoding.DecodeString(raw)
		if err != nil || json.Unmarshal(b, &parsed) != nil || parsed.StartAt.IsZero() || !clean(parsed.ID, 80) || parsed.From != cursor.From || parsed.To != cursor.To || parsed.Zone != cursor.Zone || parsed.Project != cursor.Project {
			return invalid("The calendar page cursor is invalid for this range.")
		}
		cursor = parsed
	}
	nextCursor := ""
	out := []meetingOccurrenceView{}
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if project != "" {
			names, e := readableProjectNames(tx, a, []string{project})
			if e != nil {
				return e
			}
			if _, visible := names[project]; !visible {
				return nil
			}
		}
		// First the rooms the caller can read right now (current epochs, T020),
		// then only their occurrences, so the 500-row bound counts only what
		// the caller would see.
		// Recoverable orphaned meetings also belong in an eligible organizer's
		// calendar, even if they were not previously invited. Check the full
		// room authority before returning any details.
		var candidates []ConnectMeeting
		if e := tx.Where("company_id=? AND state=? AND next_series_id='' AND organizer_id<>? AND EXISTS (SELECT 1 FROM connect_meeting_occurrences o WHERE o.company_id=connect_meetings.company_id AND o.meeting_id=connect_meetings.id AND o.state=? AND o.start_at<? AND o.end_at>? AND o.end_at>? AND NOT EXISTS (SELECT 1 FROM connect_meeting_controls c WHERE c.company_id=o.company_id AND c.occurrence_id=o.id AND c.ended_at IS NOT NULL))",
			a.CompanyID, meetingScheduled, a.UserID, meetingScheduled, windowEnd, windowStart, now).Find(&candidates).Error; e != nil {
			return e
		}
		scopes := map[string]*conversationScope{}
		recoverable, recoveryIDs, e := recoverableMeetings(tx, a, candidates, scopes)
		if e != nil {
			return e
		}
		invited := func() *gorm.DB {
			return tx.Table("connect_meeting_occurrences AS o").
				Joins("LEFT JOIN connect_meeting_invitees i ON i.meeting_id=o.meeting_id AND i.company_id=o.company_id AND i.user_id=?", a.UserID).
				Where("(i.user_id IS NOT NULL OR (o.meeting_id IN ? AND o.state=? AND o.end_at>? AND NOT EXISTS (SELECT 1 FROM connect_meeting_controls c WHERE c.company_id=o.company_id AND c.occurrence_id=o.id AND c.ended_at IS NOT NULL)))", recoveryIDs, meetingScheduled, now).
				Where("o.company_id=? AND o.state<>? AND o.start_at<? AND o.end_at>?", a.CompanyID, meetingRemoved, windowEnd, windowStart)
		}
		var rooms []string
		if e := invited().Distinct("o.conversation_id").Order("o.conversation_id").Pluck("o.conversation_id", &rooms).Error; e != nil {
			return e
		}
		readable, e := readableMeetingRooms(tx, a, rooms, scopes)
		if e != nil {
			return e
		}
		var rows []calendarRow
		if len(readable) > 0 {
			query := invited().
				Select("o.*, m.title, m.organizer_id, m.kind, m.call_kind, m.take_minutes, m.rrule, m.state AS meeting_state, m.version AS m_version, m.next_series_id, m.project_id, COALESCE(i.response, '') AS response, c.ended_at, COALESCE(l.capacity, ?) AS lobby_capacity", meetingCapacityDefault).
				Joins("JOIN connect_meetings m ON m.id=o.meeting_id AND m.company_id=o.company_id").
				Joins("LEFT JOIN connect_meeting_controls c ON c.occurrence_id=o.id AND c.company_id=o.company_id").
				Joins("LEFT JOIN connect_meeting_lobbies l ON l.occurrence_id=o.id AND l.company_id=o.company_id").
				Where("o.conversation_id IN ?", readable)
			if project != "" {
				query = query.Where("m.project_id = ?", project)
			}
			if cursor.ID != "" {
				query = query.Where("(o.start_at > ? OR (o.start_at = ? AND o.id > ?))", cursor.StartAt, cursor.StartAt, cursor.ID)
			}
			if e := query.Order("o.start_at, o.id").Limit(maxMeetingListResults + 1).Scan(&rows).Error; e != nil {
				return e
			}
		}
		if len(rows) > maxMeetingListResults {
			rows = rows[:maxMeetingListResults]
			last := rows[len(rows)-1]
			cursor.StartAt, cursor.ID = last.StartAt, last.ID
			b, e := json.Marshal(cursor)
			if e != nil {
				return e
			}
			nextCursor = base64.RawURLEncoding.EncodeToString(b)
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
		ids := make([]string, 0, len(rows))
		for _, row := range rows {
			if scope := scopes[row.ConversationID]; scope != nil && scope.can(roomCall) {
				ids = append(ids, row.ID)
			}
		}
		calls, e := meetingCallHistories(tx, a.CompanyID, ids, scopes)
		if e != nil {
			return e
		}
		meetingIDs, projectIDs := make([]string, 0, len(rows)), make([]string, 0, len(rows))
		for _, row := range rows {
			meetingIDs, projectIDs = append(meetingIDs, row.MeetingID), append(projectIDs, row.ProjectID)
		}
		people, e := invitedCounts(tx, a.CompanyID, meetingIDs)
		if e != nil {
			return e
		}
		projects, e := readableProjectNames(tx, a, projectIDs)
		if e != nil {
			return e
		}
		for _, row := range rows {
			scope := scopes[row.ConversationID]
			if scope == nil {
				continue
			}
			v := occurrenceView(row.ConnectMeetingOccurrence, viewer)
			count := people[row.MeetingID]
			v.InvitedCount = &count
			if name, visible := projects[row.ProjectID]; visible {
				v.ProjectID, v.ProjectName = row.ProjectID, name
			}
			v.CallIDs = calls[row.ID]
			v.Capacity = min(s.callCapacity(), row.LobbyCapacity)
			v.Response = effectiveResponse(row.Response, mine, row.ID)
			v.Title, v.OrganizerID, v.Kind, v.Recurring, v.MeetingVersion, v.MeetingState = row.Title, row.OrganizerID, row.Kind, row.Rrule != "", row.MVersion, row.MeetingState
			organizer := row.OrganizerID == a.UserID && scope.can(roomCall) && row.MeetingState == meetingScheduled
			v.CanManage = organizer && row.NextSeriesID == "" && occurrenceActive(row.ConnectMeetingOccurrence, row.EndedAt, now)
			v.CanTakeOver = recoverable[row.MeetingID] && occurrenceActive(row.ConnectMeetingOccurrence, row.EndedAt, now)
			applyOccurrenceLifecycle(&v, row.ConnectMeetingOccurrence, row.EndedAt, now, ConnectMeeting{State: row.MeetingState, CallKind: row.CallKind, TakeMinutes: row.TakeMinutes}, row.Response != "" && scope.can(roomCall), organizer)
			out = append(out, v)
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"occurrences": out, "timeZone": viewer.String(), "complete": nextCursor == "", "nextCursor": nextCursor, "capacity": min(s.callCapacity(), meetingCapacityDefault)})
}
