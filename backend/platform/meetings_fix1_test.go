package platform

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

// T036 fix round 1: "this and following" series edits, the invite route,
// reminder re-arming, the room-call seam, the calendar bound and the reminder
// currency check.

// nextMonday is the first Monday at least two days after t, at 10:00 UTC.
func nextMonday(t time.Time) time.Time {
	d := t.UTC().AddDate(0, 0, 2)
	for d.Weekday() != time.Monday {
		d = d.AddDate(0, 0, 1)
	}
	return time.Date(d.Year(), d.Month(), d.Day(), 10, 0, 0, 0, time.UTC)
}

func (f *meetingFixture) at(clock *time.Time) {
	f.s.meetingClock = func() time.Time { return *clock }
	f.t.Cleanup(func() { f.s.meetingClock = nil })
}

func errorCodeOf(b map[string]any) string {
	if e, ok := b["error"].(map[string]any); ok {
		code, _ := e["code"].(string)
		return code
	}
	return ""
}

func (f *meetingFixture) rows(meeting string) []ConnectMeetingOccurrence {
	var rows []ConnectMeetingOccurrence
	f.s.db.Where("meeting_id=?", meeting).Order("recurrence_local").Find(&rows)
	return rows
}

func (f *meetingFixture) weekly(first time.Time, byDay []string, interval, count int) map[string]any {
	return f.create(f.ownerC, map[string]any{"kind": "recurring", "localStart": first.Format(wallTimeLayout),
		"recurrence": map[string]any{"frequency": "weekly", "interval": interval, "byDay": byDay, "count": count}})
}

// A rule-only edit of a running series (MO -> MO,WE) ends the series at its
// last held meeting and continues it as a new series from the next meeting
// the new rule generates. Nothing is created in the past, COUNT is not eaten
// by phantom past rows, and the answers, reminders and times of held meetings
// survive.
func TestMeetingRuleEditOfRunningSeriesSplits(t *testing.T) {
	f := newMeetingFixture(t)
	clock := time.Now().UTC()
	f.at(&clock)
	monday := nextMonday(clock)
	series := f.weekly(monday, []string{"MO"}, 1, 6)
	id := series["id"].(string)
	before := f.rows(id)
	if len(before) != 6 {
		t.Fatalf("rows %d", len(before))
	}
	// Alice answers the first meeting; its reminder is sent.
	financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "accepted", "occurrenceId": before[0].ID, "expectedVersion": before[0].Version}, f.aliceC)
	if sent, e := f.s.RunMeetingReminders(t.Context(), before[0].StartAt.Add(-5*time.Minute)); e != nil || sent != 1 {
		t.Fatalf("reminder %d %v", sent, e)
	}
	// Tuesday after the second meeting: two meetings are history.
	clock = monday.AddDate(0, 0, 8)
	edited := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1,
		"recurrence": map[string]any{"frequency": "weekly", "interval": 1, "byDay": []string{"MO", "WE"}, "count": 6}}, f.ownerC)
	next := edited["id"].(string)
	if next == id || edited["previousSeriesId"] != id || edited["canManage"] != true {
		t.Fatalf("split response %v", edited)
	}
	// 6 meetings in all: 2 held, 4 more from Wednesday on.
	wednesday := monday.AddDate(0, 0, 9)
	if edited["rrule"] != "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE;WKST=MO;COUNT=4" || edited["localStart"] != wednesday.Format(wallTimeLayout) {
		t.Fatalf("new series %v %v", edited["rrule"], edited["localStart"])
	}
	newRows := f.rows(next)
	if len(newRows) != 4 {
		t.Fatalf("new rows %d", len(newRows))
	}
	for _, o := range newRows {
		if !o.StartAt.After(clock) {
			t.Fatalf("occurrence created in the past: %v", o.StartAt)
		}
	}
	if !newRows[0].StartAt.Equal(wednesday) || !newRows[3].StartAt.Equal(monday.AddDate(0, 0, 21)) {
		t.Fatalf("new times %v .. %v", newRows[0].StartAt, newRows[3].StartAt)
	}
	// The old series ends at its last held meeting; held rows are untouched.
	var old ConnectMeeting
	f.s.db.First(&old, "id=?", id)
	second := monday.AddDate(0, 0, 7)
	if old.NextSeriesID != next || old.RRule != "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;UNTIL="+second.Format("20060102T150405Z") || old.Version != 2 || old.Sequence != 1 {
		t.Fatalf("old series %+v", old)
	}
	after := f.rows(id)
	for i, o := range after {
		if i < 2 {
			if o.State != meetingScheduled || !o.StartAt.Equal(before[i].StartAt) || o.Version != before[i].Version {
				t.Errorf("held meeting %d changed: %+v", i, o)
			}
		} else if o.State != meetingRemoved || o.ReminderAt != nil {
			t.Errorf("old future meeting %d not removed: %+v", i, o)
		}
	}
	var answers, reminders int64
	f.s.db.Model(&ConnectMeetingResponse{}).Where("occurrence_id=? AND user_id=? AND response=?", before[0].ID, f.alice, meetingAccepted).Count(&answers)
	f.s.db.Model(&ConnectMeetingReminder{}).Where("occurrence_id=?", before[0].ID).Count(&reminders)
	if answers != 1 || reminders != 1 {
		t.Fatalf("history lost: answers %d reminders %d", answers, reminders)
	}
	// Attendees carry over and answer again.
	view := financeOK(t, f.s, "GET", f.root+"/meetings/"+next, nil, f.aliceC)
	if view["myResponse"] != meetingNeedsAction || view["invited"] != true {
		t.Fatalf("attendee on new series %v", view["myResponse"])
	}
	// The ended series cannot be edited, cancelled or answered as a series.
	for _, call := range []struct {
		method, path string
		body         map[string]any
	}{{"PATCH", "/meetings/" + id, map[string]any{"expectedVersion": 2, "title": "x"}}, {"POST", "/meetings/" + id + "/cancel", map[string]any{"expectedVersion": 2}}} {
		if st, b, _ := req(t, f.s, call.method, f.root+call.path, call.body, f.ownerC); st != 409 || errorCodeOf(b) != "meeting_superseded" {
			t.Errorf("%s %s on ended series: %d %v", call.method, call.path, st, b)
		}
	}
	if st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "declined", "expectedVersion": 2}, f.aliceC); st != 409 || errorCodeOf(b) != "meeting_superseded" {
		t.Errorf("series answer on ended series: %d %v", st, b)
	}
	if v := financeOK(t, f.s, "GET", f.root+"/meetings/"+id, nil, f.ownerC); v["canManage"] != false || v["nextSeriesId"] != next {
		t.Errorf("ended series view %v %v", v["canManage"], v["nextSeriesId"])
	}
	// The calendar shows both: 2 held + 4 new.
	list := financeOK(t, f.s, "GET", f.root+"/meetings?from="+monday.Format("2006-01-02")+"&to="+monday.AddDate(0, 0, 30).Format("2006-01-02")+"&timeZone=UTC", nil, f.aliceC)
	if got := len(occurrencesOf(list)); got != 6 {
		t.Fatalf("calendar rows %d", got)
	}
	// The new series has not started: it is edited in place.
	if st, b, _ := req(t, f.s, "PATCH", f.root+"/meetings/"+next, map[string]any{"expectedVersion": 1, "localStart": monday.AddDate(0, 0, 14).Format("2006-01-02") + "T09:00"}, f.ownerC); st != 200 {
		t.Fatalf("in-place edit of the unstarted new series: %d %v", st, b)
	}
}

// Interval 2 -> 1 on a running series keeps the phase of the first date and
// counts only real meetings.
func TestMeetingIntervalEditSplitsWithoutPhantomRows(t *testing.T) {
	f := newMeetingFixture(t)
	clock := time.Now().UTC()
	f.at(&clock)
	monday := nextMonday(clock)
	id := f.weekly(monday, []string{"MO"}, 2, 5)["id"].(string)
	clock = monday.AddDate(0, 0, 1) // after the first meeting only
	// Five meetings in all and one held: a count of 1 cannot continue it.
	if st, b, _ := req(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1,
		"recurrence": map[string]any{"frequency": "weekly", "interval": 1, "byDay": []string{"MO"}, "count": 1}}, f.ownerC); st != 422 || !strings.Contains(fmt.Sprint(b), "already had 1 meetings") {
		t.Fatalf("used-up count: %d %v", st, b)
	}
	edited := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1,
		"recurrence": map[string]any{"frequency": "weekly", "interval": 1, "byDay": []string{"MO"}, "count": 5}}, f.ownerC)
	rows := f.rows(edited["id"].(string))
	if edited["rrule"] != "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;COUNT=4" || len(rows) != 4 || !rows[0].StartAt.Equal(monday.AddDate(0, 0, 7)) {
		t.Fatalf("interval split %v %d %v", edited["rrule"], len(rows), rows)
	}
	var past int64
	f.s.db.Model(&ConnectMeetingOccurrence{}).Where("meeting_id=? AND start_at<=?", edited["id"], clock).Count(&past)
	if past != 0 {
		t.Fatalf("%d past rows", past)
	}
}

// A time change of a running series ("this and following") starts the new
// series at the chosen first start; past instances keep their times in the
// ICS, which exports both series as separate masters.
func TestMeetingTimeEditSplitsAndExportsBothSeries(t *testing.T) {
	f := newMeetingFixture(t)
	clock := time.Now().UTC()
	f.at(&clock)
	monday := nextMonday(clock)
	id := f.weekly(monday, []string{"MO"}, 1, 4)["id"].(string)
	clock = monday.AddDate(0, 0, 2)
	// A first start that is not after the held meetings is refused.
	if st, b, _ := req(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1, "localStart": monday.Format("2006-01-02") + "T15:00"}, f.ownerC); st != 422 {
		t.Fatalf("past first start: %d %v", st, b)
	}
	newStart := monday.AddDate(0, 0, 7).Format("2006-01-02") + "T15:00"
	edited := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1, "localStart": newStart, "durationMinutes": 45}, f.ownerC)
	next := edited["id"].(string)
	rows := f.rows(next)
	if edited["rrule"] != "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;COUNT=3" || len(rows) != 3 || rows[0].LocalStart != newStart || rows[0].EndAt.Sub(rows[0].StartAt) != 45*time.Minute {
		t.Fatalf("time split %v %d %+v", edited["rrule"], len(rows), rows)
	}
	resp := f.s.ics(t, f.root+"/meetings/"+next+"/ics", f.aliceC)
	unfolded := strings.ReplaceAll(resp, "\r\n ", "")
	until := "UNTIL=" + monday.Format("20060102T150405Z")
	for _, want := range []string{
		"UID:" + id + "@schach.connect\r\nDTSTAMP:",
		"SEQUENCE:1\r\nDTSTART;TZID=UTC:" + monday.Format("20060102T150405") + "\r\nDURATION:PT30M\r\nRRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;" + until + "\r\n",
		"UID:" + next + "@schach.connect\r\nDTSTAMP:",
		"SEQUENCE:0\r\nDTSTART;TZID=UTC:" + strings.ReplaceAll(strings.ReplaceAll(newStart, "-", ""), ":", "") + "00\r\nDURATION:PT45M\r\nRRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;COUNT=3\r\n",
	} {
		if !strings.Contains(unfolded, want) {
			t.Errorf("missing %q in\n%s", want, resp)
		}
	}
	if strings.Count(unfolded, "BEGIN:VEVENT") != 2 || strings.Contains(unfolded, "EXDATE") || strings.Contains(unfolded, "RECURRENCE-ID") {
		t.Errorf("events:\n%s", resp)
	}
	// The same document from the old series' id.
	if old := f.s.ics(t, f.root+"/meetings/"+id+"/ics", f.aliceC); strings.Count(old, "BEGIN:VEVENT") != 2 {
		t.Errorf("old id export:\n%s", old)
	}
}

func (s *Server) ics(t *testing.T, path string, c *http.Cookie) string {
	t.Helper()
	st, _, w := req(t, s, "GET", path, nil, c)
	if st != 200 {
		t.Fatalf("ics %s: %d", path, st)
	}
	return w.Body.String()
}

// Golden ICS of a split series: each series is its own master; EXDATE and
// RECURRENCE-ID lines belong only to the series whose rule generates them.
func TestMeetingICSGoldenForSplitSeries(t *testing.T) {
	at := func(v string) time.Time { x, _ := time.Parse(wallTimeLayout, v); return x }
	occ := func(series, slot, local, state string, overridden bool, minutes int) ConnectMeetingOccurrence {
		return ConnectMeetingOccurrence{MeetingID: series, RecurrenceLocal: slot, LocalStart: local, TimeZone: "UTC", StartAt: at(local), EndAt: at(local).Add(time.Duration(minutes) * time.Minute), State: state, Overridden: overridden}
	}
	old := ConnectMeeting{ID: "mtg_a", TimeZone: "UTC", LocalStart: "2027-03-01T10:00", DurationMinutes: 30, Title: "Sync", State: meetingScheduled, Sequence: 3, NextSeriesID: "mtg_b",
		Recurrence: `{"frequency":"weekly","interval":1,"byDay":["MO"],"until":"2027-03-15"}`, RRule: "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;UNTIL=20270315T100000Z"}
	next := ConnectMeeting{ID: "mtg_b", TimeZone: "UTC", LocalStart: "2027-03-17T10:00", DurationMinutes: 30, Title: "Sync", State: meetingScheduled, Sequence: 1, PreviousSeriesID: "mtg_a",
		Recurrence: `{"frequency":"weekly","interval":1,"byDay":["WE"],"count":3}`, RRule: "FREQ=WEEKLY;INTERVAL=1;BYDAY=WE;WKST=MO;COUNT=3"}
	chain := []meetingSeries{
		{Meeting: old, Occurrences: []ConnectMeetingOccurrence{
			occ("mtg_a", "2027-03-01T10:00", "2027-03-01T10:00", meetingScheduled, false, 30),
			occ("mtg_a", "2027-03-08T10:00", "2027-03-08T10:00", meetingCancelled, false, 30),
			occ("mtg_a", "2027-03-15T10:00", "2027-03-15T11:00", meetingScheduled, true, 30),
			// Removed by the split, outside the old rule's UNTIL: no EXDATE.
			occ("mtg_a", "2027-03-22T10:00", "2027-03-22T10:00", meetingRemoved, false, 30),
		}},
		{Meeting: next, Occurrences: []ConnectMeetingOccurrence{
			occ("mtg_b", "2027-03-17T10:00", "2027-03-17T10:00", meetingScheduled, false, 30),
			occ("mtg_b", "2027-03-24T10:00", "2027-03-24T10:00", meetingCancelled, false, 30),
			occ("mtg_b", "2027-03-31T10:00", "2027-03-31T10:00", meetingScheduled, false, 30),
		}},
	}
	doc, e := meetingCalendar(chain, time.Date(2027, 2, 1, 12, 0, 0, 0, time.UTC))
	if e != nil {
		t.Fatal(e)
	}
	want := strings.Join([]string{
		"BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Schach//Connect Meetings//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
		"BEGIN:VTIMEZONE", "TZID:UTC", "BEGIN:STANDARD", "DTSTART:20270228T100000", "TZOFFSETFROM:+0000", "TZOFFSETTO:+0000", "TZNAME:UTC", "END:STANDARD", "END:VTIMEZONE",
		"BEGIN:VEVENT", "UID:mtg_a@schach.connect", "DTSTAMP:20270201T120000Z", "SEQUENCE:3",
		"DTSTART;TZID=UTC:20270301T100000", "DURATION:PT30M", "RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;UNTIL=20270315T100000Z",
		"EXDATE;TZID=UTC:20270308T100000", "STATUS:CONFIRMED", "SUMMARY:Sync", "END:VEVENT",
		"BEGIN:VEVENT", "UID:mtg_a@schach.connect", "DTSTAMP:20270201T120000Z", "SEQUENCE:3",
		"RECURRENCE-ID;TZID=UTC:20270315T100000", "DTSTART;TZID=UTC:20270315T110000", "DURATION:PT30M", "STATUS:CONFIRMED", "SUMMARY:Sync", "END:VEVENT",
		"BEGIN:VEVENT", "UID:mtg_b@schach.connect", "DTSTAMP:20270201T120000Z", "SEQUENCE:1",
		"DTSTART;TZID=UTC:20270317T100000", "DURATION:PT30M", "RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=WE;WKST=MO;COUNT=3",
		"EXDATE;TZID=UTC:20270324T100000", "STATUS:CONFIRMED", "SUMMARY:Sync", "END:VEVENT",
		"END:VCALENDAR", "",
	}, "\r\n")
	if doc != want {
		t.Fatalf("golden mismatch:\n%s\nwant:\n%s", doc, want)
	}
}

// Changing the lead time after a reminder was sent does not re-arm it for the
// same occurrence version (and never loops on the once-per-version row).
func TestMeetingReminderNotRearmedForSameVersion(t *testing.T) {
	f := newMeetingFixture(t)
	created := f.create(f.ownerC, map[string]any{"reminderMinutes": 10})
	id := created["id"].(string)
	o := f.rows(id)[0]
	if sent, e := f.s.RunMeetingReminders(t.Context(), o.StartAt.Add(-5*time.Minute)); e != nil || sent != 1 {
		t.Fatalf("first reminder %d %v", sent, e)
	}
	financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1, "reminderMinutes": 60}, f.ownerC)
	after := f.rows(id)[0]
	if after.ReminderAt != nil || after.RemindedVersion != after.Version || after.Version != o.Version {
		t.Fatalf("re-armed: %+v", after)
	}
	if sent, e := f.s.RunMeetingReminders(t.Context(), o.StartAt.Add(-time.Minute)); e != nil || sent != 0 {
		t.Fatalf("second run %d %v", sent, e)
	}
	// Moving the occurrence makes a new version, which is reminded again.
	moved := wallIn(3*time.Hour, "UTC")
	financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id+"/occurrences/"+o.ID, map[string]any{"expectedVersion": o.Version, "localStart": moved}, f.ownerC)
	if again := f.rows(id)[0]; again.ReminderAt == nil || again.Version != o.Version+1 {
		t.Fatalf("moved occurrence not re-armed: %+v", again)
	}
}

// A call already running in the room (started from the room, not from the
// calendar) is the meeting's call: Join links it instead of making a second.
func TestMeetingJoinReusesRunningRoomCall(t *testing.T) {
	f := newMeetingFixture(t)
	configureTestLiveKit(f.s, "https://livekit.invalid")
	roomCall := financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/calls", map[string]any{"kind": "video", "retryKey": "room-first"}, f.bobC)["id"].(string)
	soon := f.create(f.ownerC, map[string]any{"localStart": wallIn(5*time.Minute, "UTC")})
	occurrence := occurrencesOf(soon)[0]["id"].(string)
	// Only someone in the call makes it the meeting's call: Alice joins it.
	if st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+soon["id"].(string)+"/start", map[string]any{"occurrenceId": occurrence, "callKind": "video"}, f.aliceC); st != 409 || errorCodeOf(b) != "room_call_busy" {
		t.Fatalf("not in the call: %d %v", st, b)
	}
	device := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Alice web"}, f.aliceC)["id"].(string)
	financeOK(t, f.s, "POST", f.root+"/calls/"+roomCall+"/token", map[string]any{"deviceId": device}, f.aliceC)
	joined := financeOK(t, f.s, "POST", f.root+"/meetings/"+soon["id"].(string)+"/start", map[string]any{"occurrenceId": occurrence, "callKind": "video"}, f.aliceC)
	if joined["callId"] != roomCall {
		t.Fatalf("second call: %v want %s", joined["callId"], roomCall)
	}
	var row ConnectMeetingOccurrence
	f.s.db.First(&row, "id=?", occurrence)
	var calls int64
	f.s.db.Model(&CommunicationCall{}).Where("conversation_id=? AND state=?", f.room, "active").Count(&calls)
	if row.CallID != roomCall || calls != 1 {
		t.Fatalf("link %q calls %d", row.CallID, calls)
	}
}

// POST /meetings/{id}/invite adds attendees with the PATCH authorization and
// version check, and keeps existing answers.
func TestMeetingInviteRoute(t *testing.T) {
	f := newMeetingFixture(t)
	created := f.create(f.ownerC, map[string]any{"inviteeIds": []string{f.alice}})
	id := created["id"].(string)
	financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "accepted", "expectedVersion": 1}, f.aliceC)
	path := f.root + "/meetings/" + id + "/invite"
	if st, _, _ := req(t, f.s, "POST", path, map[string]any{"expectedVersion": 1, "inviteeIds": []string{f.peer}}, f.aliceC); st != 403 {
		t.Fatalf("attendee invites: %d", st)
	}
	if st, _, _ := req(t, f.s, "POST", path, map[string]any{"expectedVersion": 0, "inviteeIds": []string{f.peer}}, f.ownerC); st != 409 {
		t.Fatalf("stale invite: %d", st)
	}
	outsider := addPerson(t, f.s, f.ownerC, f.cid, "outsider@example.com", "member")
	if st, _, _ := req(t, f.s, "POST", path, map[string]any{"expectedVersion": 1, "inviteeIds": []string{outsider}}, f.ownerC); st != 422 {
		t.Fatalf("outsider invite: %d", st)
	}
	if st, _, _ := req(t, f.s, "POST", path, map[string]any{"expectedVersion": 1, "inviteeIds": []string{}}, f.ownerC); st != 422 {
		t.Fatalf("empty invite: %d", st)
	}
	view := financeOK(t, f.s, "POST", path, map[string]any{"expectedVersion": 1, "inviteeIds": []string{f.peer, f.alice}}, f.ownerC)
	if num(view["version"]) != 2 || num(view["sequence"]) != 1 {
		t.Fatalf("version %v sequence %v", view["version"], view["sequence"])
	}
	responses := map[string]string{}
	for _, raw := range asList(view["invitees"]) {
		i := raw.(map[string]any)
		responses[i["userId"].(string)] = i["response"].(string)
	}
	if len(responses) != 3 || responses[f.alice] != meetingAccepted || responses[f.peer] != meetingNeedsAction {
		t.Fatalf("invitees %v", responses)
	}
	if audits := connectAudits(t, f.s, f.cid, "connect_meeting_invited"); len(audits) != 1 || audits[0]["subject"] != "meeting:"+id {
		t.Fatalf("audit %v", audits)
	}
	if v := financeOK(t, f.s, "GET", f.root+"/meetings/"+id, nil, f.peerC); v["invited"] != true {
		t.Fatalf("peer not invited %v", v["invited"])
	}
}

// The 500-row calendar bound counts only rooms the caller can read: many
// meetings in an unreadable room do not hide the readable ones.
func TestMeetingCalendarBoundCountsReadableRoomsOnly(t *testing.T) {
	f := newMeetingFixture(t)
	hidden := newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.bob}, "group")
	visible := f.create(f.ownerC, map[string]any{"inviteeIds": []string{f.alice}})
	start := time.Now().UTC().Add(3 * time.Hour).Truncate(time.Minute)
	stamp := nowString()
	m := ConnectMeeting{ID: newID("mtg"), CompanyID: f.cid, ConversationID: hidden, OrganizerID: f.owner, RetryKey: "bulk", RequestHash: "bulk", Title: "Hidden", Kind: "one_time",
		TimeZone: "UTC", LocalStart: start.Format(wallTimeLayout), DurationMinutes: 30, State: meetingScheduled, Version: 1, CreatedAt: stamp, UpdatedAt: stamp}
	if e := f.s.db.Create(&m).Error; e != nil {
		t.Fatal(e)
	}
	// Alice's invitation outlived her access to that room.
	if e := f.s.db.Create(&ConnectMeetingInvitee{MeetingID: m.ID, UserID: f.alice, CompanyID: f.cid, Role: "attendee", Response: meetingNeedsAction, Version: 1, UpdatedAt: stamp}).Error; e != nil {
		t.Fatal(e)
	}
	rows := make([]ConnectMeetingOccurrence, 0, 510)
	for i := 0; i < 510; i++ {
		slot := time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC).AddDate(0, 0, i).Format(wallTimeLayout) // unique recurrence ids
		rows = append(rows, ConnectMeetingOccurrence{ID: newID("mocc"), CompanyID: f.cid, MeetingID: m.ID, ConversationID: hidden, RecurrenceLocal: slot, TimeZone: "UTC",
			LocalStart: start.Format(wallTimeLayout), StartAt: start, EndAt: start.Add(30 * time.Minute), Resolution: wallExact, State: meetingScheduled, Version: 1})
	}
	if e := f.s.db.CreateInBatches(&rows, 100).Error; e != nil {
		t.Fatal(e)
	}
	day := time.Now().UTC().Format("2006-01-02")
	list := financeOK(t, f.s, "GET", f.root+"/meetings?from="+day+"&to="+time.Now().UTC().AddDate(0, 0, 2).Format("2006-01-02")+"&timeZone=UTC", nil, f.aliceC)
	got := occurrencesOf(list)
	if len(got) != 1 || got[0]["meetingId"] != visible["id"] {
		t.Fatalf("calendar %d rows", len(got))
	}
}

// A reminder whose meeting or occurrence no longer exists is skipped, never
// an error that would fail the whole notification center.
func TestMeetingReminderCurrentSkipsMissingRows(t *testing.T) {
	f := newMeetingFixture(t)
	created := f.create(f.ownerC, map[string]any{"reminderMinutes": 10})
	o := f.rows(created["id"].(string))[0]
	event := CommunicationEvent{ID: newID("evt"), CompanyID: f.cid}
	if e := f.s.db.Create(&ConnectMeetingReminder{ID: newID("mrem"), CompanyID: f.cid, MeetingID: o.MeetingID, OccurrenceID: o.ID, OccurrenceVersion: o.Version, ConversationID: f.room, EventID: event.ID, CreatedAt: nowString()}).Error; e != nil {
		t.Fatal(e)
	}
	if _, current, e := meetingReminderCurrent(f.s.db, event, f.alice, time.Now().UTC()); e != nil || !current {
		t.Fatalf("invitee: %v %v", current, e)
	}
	// peer is a room member without an invitee row: not current, no error.
	if target, current, e := meetingReminderCurrent(f.s.db, event, f.peer, time.Now().UTC()); e != nil || current || target.MeetingID != o.MeetingID {
		t.Fatalf("missing invitee: %v %v %v", target, current, e)
	}
	if _, current, e := meetingReminderCurrent(f.s.db, CommunicationEvent{ID: "none", CompanyID: f.cid}, f.alice, time.Now().UTC()); e != nil || current {
		t.Fatalf("no reminder: %v %v", current, e)
	}
	// Orphaned reminder rows (no occurrence, no meeting) cannot exist on
	// PostgreSQL (foreign keys); SQLite tests do not enforce them, so check
	// the LEFT JOIN path there.
	if f.s.db.Dialector.Name() == "sqlite" {
		gone := CommunicationEvent{ID: newID("evt"), CompanyID: f.cid}
		if e := f.s.db.Create(&ConnectMeetingReminder{ID: newID("mrem"), CompanyID: f.cid, MeetingID: "mtg_gone", OccurrenceID: "mocc_gone", OccurrenceVersion: 1, ConversationID: f.room, EventID: gone.ID, CreatedAt: nowString()}).Error; e != nil {
			t.Fatal(e)
		}
		if target, current, e := meetingReminderCurrent(f.s.db, gone, f.alice, time.Now().UTC()); e != nil || current || target.MeetingID != "mtg_gone" {
			t.Fatalf("missing rows: %v %v %v", target, current, e)
		}
	}
}
