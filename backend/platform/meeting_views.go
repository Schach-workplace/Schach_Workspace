package platform

import (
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
	EndedAt        *time.Time `json:"endedAt,omitempty"`
	Title          string     `json:"title,omitempty"`
	OrganizerID    string     `json:"organizerId,omitempty"`
	Kind           string     `json:"kind,omitempty"`
	Recurring      bool       `json:"recurring,omitempty"`
	MeetingVersion int64      `json:"meetingVersion,omitempty"`
	MeetingState   string     `json:"meetingState,omitempty"`
	CanManage      bool       `json:"canManage,omitempty"`
	// CanManageOccurrence: the organizer may still move, cancel or answer this
	// one occurrence, also in a series that a split ended (an occurrence whose
	// slot is before the split stays with the old series). Additive: older
	// clients ignore it and use canManage. Always present (false for held
	// rows), so a client can tell it from a server without the field.
	CanManageOccurrence bool `json:"canManageOccurrence"`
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
	v.CanManage = m.OrganizerID == a.UserID && a.can(roomCall) && m.State == meetingScheduled && m.NextSeriesID == ""
	v.CanJoin = v.Invited && a.can(roomCall) && m.State == meetingScheduled
	return v, nil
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
	EndedAt      *time.Time
	Title        string
	OrganizerID  string
	Kind         string
	Rrule        string
	MeetingState string
	MVersion     int64
	NextSeriesID string
	Response     string
}

// listMeetings: GET /meetings?from=YYYY-MM-DD&to=YYYY-MM-DD&timeZone=Zone.
// The caller's calendar: occurrences of meetings they are invited to that
// overlap the viewer's civil dates, in rooms they can open right now.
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
	out := []meetingOccurrenceView{}
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		// First the rooms the caller can read right now (current epochs, T020),
		// then only their occurrences, so the 500-row bound counts only what
		// the caller would see.
		invited := func() *gorm.DB {
			return tx.Table("connect_meeting_occurrences AS o").
				Joins("JOIN connect_meeting_invitees i ON i.meeting_id=o.meeting_id AND i.company_id=o.company_id AND i.user_id=?", a.UserID).
				Where("o.company_id=? AND o.state<>? AND o.start_at<? AND o.end_at>?", a.CompanyID, meetingRemoved, windowEnd, windowStart)
		}
		var rooms []string
		if e := invited().Distinct("o.conversation_id").Order("o.conversation_id").Pluck("o.conversation_id", &rooms).Error; e != nil {
			return e
		}
		scopes := map[string]*conversationScope{}
		readable := []string{}
		for _, room := range rooms {
			scope, e := conversationAccess(tx, a.UserID, a.CompanyID, room)
			if e != nil {
				var api *apiError
				if !errors.As(e, &api) {
					return e
				}
				continue // no longer readable: its meetings are not listed
			}
			if scope.previewOnly() {
				continue
			}
			scopes[room] = scope
			readable = append(readable, room)
		}
		var rows []calendarRow
		if len(readable) > 0 {
			if e := invited().
				Select("o.*, m.title, m.organizer_id, m.kind, m.rrule, m.state AS meeting_state, m.version AS m_version, m.next_series_id, i.response, c.ended_at").
				Joins("JOIN connect_meetings m ON m.id=o.meeting_id AND m.company_id=o.company_id").
				Joins("LEFT JOIN connect_meeting_controls c ON c.occurrence_id=o.id AND c.company_id=o.company_id").
				Where("o.conversation_id IN ?", readable).
				Order("o.start_at, o.id").Limit(maxMeetingListResults + 1).Scan(&rows).Error; e != nil {
				return e
			}
		}
		if len(rows) > maxMeetingListResults {
			return &apiError{422, "range_too_large", "The calendar has more than 500 meetings in this range. Choose fewer days.", nil}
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
			v.EndedAt = row.EndedAt
			v.Response = effectiveResponse(row.Response, mine, row.ID)
			v.Title, v.OrganizerID, v.Kind, v.Recurring, v.MeetingVersion, v.MeetingState = row.Title, row.OrganizerID, row.Kind, row.Rrule != "", row.MVersion, row.MeetingState
			organizer := row.OrganizerID == a.UserID && scope.can(roomCall) && row.MeetingState == meetingScheduled
			v.CanManage = organizer && row.NextSeriesID == ""
			// One occurrence can be moved or cancelled only while it is
			// scheduled and not started (no call): held rows are history.
			v.CanManageOccurrence = organizer && row.State == meetingScheduled && !occurrenceIsHistory(row.ConnectMeetingOccurrence, now)
			out = append(out, v)
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"occurrences": out, "timeZone": viewer.String(), "complete": true})
}
