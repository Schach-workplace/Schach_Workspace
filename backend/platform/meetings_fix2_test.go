package platform

import (
	"strings"
	"testing"
	"time"
)

// T036 fix round 2: a "this and following" split carries the exceptions of
// the future occurrences (cancelled, moved, per-occurrence answers) into the
// new series, and the room-call seam never links a call that belongs to
// another meeting that is still on.

// runningWeekly is a weekly Monday series of 6 meetings at 10:00 UTC whose
// first meeting is held (the clock is the next day).
func (f *meetingFixture) runningWeekly(clock *time.Time) (string, time.Time, []ConnectMeetingOccurrence) {
	f.t.Helper()
	*clock = time.Now().UTC()
	f.at(clock)
	monday := nextMonday(*clock)
	id := f.weekly(monday, []string{"MO"}, 1, 6)["id"].(string)
	*clock = monday.AddDate(0, 0, 1)
	return id, monday, f.rows(id)
}

// slot is the new series' occurrence generated at the wall time of old.
func (f *meetingFixture) slot(series string, old ConnectMeetingOccurrence) ConnectMeetingOccurrence {
	f.t.Helper()
	for _, o := range f.rows(series) {
		if o.RecurrenceLocal == old.RecurrenceLocal {
			return o
		}
	}
	f.t.Fatalf("no occurrence at %s in %s", old.RecurrenceLocal, series)
	return ConnectMeetingOccurrence{}
}

func (f *meetingFixture) splitDuration(id string, minutes int) string {
	f.t.Helper()
	edited := financeOK(f.t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1, "durationMinutes": minutes}, f.ownerC)
	next := edited["id"].(string)
	if next == id || edited["previousSeriesId"] != id {
		f.t.Fatalf("not split: %v", edited)
	}
	return next
}

func icsStamp(t time.Time) string { return t.UTC().Format("20060102T150405") }

// Cancel next week's meeting, then change the duration of the running series:
// the meeting stays cancelled in the new series, without a reminder, and the
// new series' ICS excludes it.
func TestMeetingSplitKeepsCancelledOccurrence(t *testing.T) {
	f := newMeetingFixture(t)
	var clock time.Time
	id, _, rows := f.runningWeekly(&clock)
	cancelled := rows[2]
	financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/cancel", map[string]any{"expectedVersion": cancelled.Version, "occurrenceId": cancelled.ID}, f.ownerC)
	next := f.splitDuration(id, 45)
	carried := f.slot(next, cancelled)
	if carried.State != meetingCancelled || carried.ReminderAt != nil {
		t.Fatalf("cancelled meeting came back: %+v", carried)
	}
	for _, o := range f.rows(next) {
		if o.ID != carried.ID && (o.State != meetingScheduled || o.EndAt.Sub(o.StartAt) != 45*time.Minute || o.ReminderAt == nil) {
			t.Errorf("other occurrence %+v", o)
		}
	}
	// No reminder is ever sent for it.
	if _, e := f.s.RunMeetingReminders(t.Context(), cancelled.StartAt.Add(-time.Minute)); e != nil {
		t.Fatal(e)
	}
	var reminders int64
	f.s.db.Model(&ConnectMeetingReminder{}).Where("occurrence_id=?", carried.ID).Count(&reminders)
	if reminders != 0 {
		t.Fatalf("%d reminders for a cancelled meeting", reminders)
	}
	// The calendar shows it cancelled.
	view := financeOK(t, f.s, "GET", f.root+"/meetings/"+next, nil, f.aliceC)
	for _, o := range occurrencesOf(view) {
		if o["id"] == carried.ID && o["state"] != meetingCancelled {
			t.Fatalf("view %v", o)
		}
	}
	if audits := connectAudits(t, f.s, f.cid, "connect_meeting_split"); len(audits) != 1 || audits[0]["after"].(map[string]any)["carriedExceptions"] != float64(1) {
		t.Fatalf("split audit %v", audits)
	}
}

// Move one future meeting, then change the duration: the moved meeting keeps
// its moved start and end (and gets its reminder for that time); the other
// meetings take the new duration.
func TestMeetingSplitKeepsMovedOccurrence(t *testing.T) {
	f := newMeetingFixture(t)
	var clock time.Time
	id, monday, rows := f.runningWeekly(&clock)
	moved := rows[3]
	to := monday.AddDate(0, 0, 22).Add(4 * time.Hour) // Tuesday 14:00
	financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id+"/occurrences/"+moved.ID, map[string]any{"expectedVersion": moved.Version, "localStart": to.Format(wallTimeLayout)}, f.ownerC)
	next := f.splitDuration(id, 45)
	carried := f.slot(next, moved)
	if !carried.Overridden || carried.State != meetingScheduled || !carried.StartAt.Equal(to) || !carried.EndAt.Equal(to.Add(30*time.Minute)) || carried.LocalStart != to.Format(wallTimeLayout) {
		t.Fatalf("moved meeting not kept: %+v", carried)
	}
	if carried.ReminderAt == nil || !carried.ReminderAt.Equal(to.Add(-10*time.Minute)) {
		t.Fatalf("reminder of the moved meeting %v", carried.ReminderAt)
	}
	if other := f.slot(next, rows[2]); other.Overridden || other.EndAt.Sub(other.StartAt) != 45*time.Minute {
		t.Fatalf("other occurrence %+v", other)
	}
}

// An explicit new first start at the wall time of a moved meeting is the edit
// setting that meeting's time: the move is reset (and audited as dropped).
func TestMeetingSplitExplicitStartResetsMove(t *testing.T) {
	f := newMeetingFixture(t)
	var clock time.Time
	id, monday, rows := f.runningWeekly(&clock)
	moved := rows[1]
	financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id+"/occurrences/"+moved.ID, map[string]any{"expectedVersion": moved.Version, "localStart": monday.AddDate(0, 0, 8).Add(4 * time.Hour).Format(wallTimeLayout)}, f.ownerC)
	edited := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1, "localStart": moved.RecurrenceLocal, "durationMinutes": 45}, f.ownerC)
	first := f.slot(edited["id"].(string), moved)
	if first.Overridden || !first.StartAt.Equal(monday.AddDate(0, 0, 7)) || first.EndAt.Sub(first.StartAt) != 45*time.Minute {
		t.Fatalf("explicit start did not apply: %+v", first)
	}
	audits := connectAudits(t, f.s, f.cid, "connect_meeting_exception_dropped")
	if len(audits) != 1 || audits[0]["after"].(map[string]any)["reason"] != "edited" || audits[0]["before"].(map[string]any)["occurrenceId"] != moved.ID {
		t.Fatalf("drop audit %v", audits)
	}
}

// Alice declines one future meeting: after the split she still declined it
// (no reminder for her), while the series answers start again.
func TestMeetingSplitCopiesOccurrenceAnswers(t *testing.T) {
	f := newMeetingFixture(t)
	var clock time.Time
	id, _, rows := f.runningWeekly(&clock)
	declined := rows[2]
	financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "declined", "occurrenceId": declined.ID, "expectedVersion": declined.Version}, f.aliceC)
	financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "tentative", "occurrenceId": rows[4].ID, "expectedVersion": rows[4].Version}, f.bobC)
	next := f.splitDuration(id, 45)
	carried := f.slot(next, declined)
	var answer ConnectMeetingResponse
	if e := f.s.db.First(&answer, "occurrence_id=? AND user_id=?", carried.ID, f.alice).Error; e != nil || answer.Response != meetingDeclined || answer.MeetingID != next {
		t.Fatalf("decline not copied: %+v %v", answer, e)
	}
	var other ConnectMeetingResponse
	if e := f.s.db.First(&other, "occurrence_id=? AND user_id=?", f.slot(next, rows[4]).ID, f.bob).Error; e != nil || other.Response != meetingTentative {
		t.Fatalf("tentative not copied: %+v %v", other, e)
	}
	recipients, e := meetingReminderRecipients(f.s.db, carried)
	if e != nil {
		t.Fatal(e)
	}
	if strings.Contains(strings.Join(recipients, ","), f.alice) || !strings.Contains(strings.Join(recipients, ","), f.bob) {
		t.Fatalf("recipients %v", recipients)
	}
	view := financeOK(t, f.s, "GET", f.root+"/meetings/"+next, nil, f.aliceC)
	if view["myResponse"] != meetingNeedsAction {
		t.Fatalf("series answer %v", view["myResponse"])
	}
	for _, o := range occurrencesOf(view) {
		if o["id"] == carried.ID && o["response"] != meetingDeclined {
			t.Fatalf("occurrence answer in view %v", o)
		}
	}
}

// An attendee removed by the split edit does not keep per-occurrence answers.
func TestMeetingSplitDropsAnswersOfRemovedAttendees(t *testing.T) {
	f2 := newMeetingFixture(t)
	var clock2 time.Time
	id2, _, rows2 := f2.runningWeekly(&clock2)
	financeOK(t, f2.s, "POST", f2.root+"/meetings/"+id2+"/rsvp", map[string]any{"response": "declined", "occurrenceId": rows2[2].ID, "expectedVersion": rows2[2].Version}, f2.aliceC)
	edited := financeOK(t, f2.s, "PATCH", f2.root+"/meetings/"+id2, map[string]any{"expectedVersion": 1, "durationMinutes": 45, "inviteeIds": []string{f2.bob}}, f2.ownerC)
	var kept int64
	f2.s.db.Model(&ConnectMeetingResponse{}).Where("meeting_id=?", edited["id"]).Count(&kept)
	if kept != 0 {
		t.Fatalf("%d answers of removed attendees copied", kept)
	}
}

// Exceptions at wall times the new rule no longer generates (Monday ->
// Wednesday) are dropped and audited; nothing else changes.
func TestMeetingSplitDropsExceptionsNotGenerated(t *testing.T) {
	f := newMeetingFixture(t)
	var clock time.Time
	id, _, rows := f.runningWeekly(&clock)
	financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/cancel", map[string]any{"expectedVersion": rows[2].Version, "occurrenceId": rows[2].ID}, f.ownerC)
	financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "declined", "occurrenceId": rows[3].ID, "expectedVersion": rows[3].Version}, f.aliceC)
	edited := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1,
		"recurrence": map[string]any{"frequency": "weekly", "interval": 1, "byDay": []string{"WE"}, "count": 6}}, f.ownerC)
	next := edited["id"].(string)
	for _, o := range f.rows(next) {
		if o.State != meetingScheduled || o.Overridden || o.ReminderAt == nil {
			t.Errorf("new occurrence %+v", o)
		}
	}
	var answers int64
	f.s.db.Model(&ConnectMeetingResponse{}).Where("meeting_id=?", next).Count(&answers)
	if answers != 0 {
		t.Fatalf("%d answers copied to other days", answers)
	}
	audits := connectAudits(t, f.s, f.cid, "connect_meeting_exception_dropped")
	if len(audits) != 2 {
		t.Fatalf("drop audits %v", audits)
	}
	got := map[string]bool{}
	for _, a := range audits {
		before, after := a["before"].(map[string]any), a["after"].(map[string]any)
		if after["reason"] != "not_generated" || after["nextSeriesId"] != next || a["actor"] != f.owner {
			t.Errorf("audit %v", a)
		}
		got[before["recurrenceLocal"].(string)] = true
	}
	if !got[rows[2].RecurrenceLocal] || !got[rows[3].RecurrenceLocal] {
		t.Fatalf("dropped %v", got)
	}
	split := connectAudits(t, f.s, f.cid, "connect_meeting_split")[0]["after"].(map[string]any)
	if split["droppedExceptions"] != float64(2) || split["carriedExceptions"] != float64(0) {
		t.Fatalf("split audit %v", split)
	}
}

// The new series' ICS shows the carried exceptions: the cancelled meeting is
// an EXDATE of its master and the moved one an override with RECURRENCE-ID.
func TestMeetingSplitICSCarriesExceptions(t *testing.T) {
	f := newMeetingFixture(t)
	var clock time.Time
	id, monday, rows := f.runningWeekly(&clock)
	financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/cancel", map[string]any{"expectedVersion": rows[2].Version, "occurrenceId": rows[2].ID}, f.ownerC)
	to := monday.AddDate(0, 0, 22).Add(4 * time.Hour)
	financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id+"/occurrences/"+rows[3].ID, map[string]any{"expectedVersion": rows[3].Version, "localStart": to.Format(wallTimeLayout)}, f.ownerC)
	next := f.splitDuration(id, 45)
	doc := strings.ReplaceAll(f.s.ics(t, f.root+"/meetings/"+next+"/ics", f.aliceC), "\r\n ", "")
	events := strings.Split(doc, "BEGIN:VEVENT")
	var master, override string
	for _, ev := range events[1:] {
		switch {
		case strings.Contains(ev, "UID:"+next+"@") && strings.Contains(ev, "RRULE:"):
			master = ev
		case strings.Contains(ev, "UID:"+next+"@") && strings.Contains(ev, "RECURRENCE-ID"):
			override = ev
		}
	}
	if master == "" || override == "" {
		t.Fatalf("events:\n%s", doc)
	}
	if !strings.Contains(master, "DURATION:PT45M\r\n") || !strings.Contains(master, "EXDATE;TZID=UTC:"+icsStamp(rows[2].StartAt)+"\r\n") || strings.Count(master, "EXDATE") != 1 {
		t.Errorf("master:\n%s", master)
	}
	for _, want := range []string{"RECURRENCE-ID;TZID=UTC:" + icsStamp(rows[3].StartAt) + "\r\n", "DTSTART;TZID=UTC:" + icsStamp(to) + "\r\n", "DURATION:PT30M\r\n", "STATUS:CONFIRMED"} {
		if !strings.Contains(override, want) {
			t.Errorf("override missing %q:\n%s", want, override)
		}
	}
	if strings.Count(doc, "RECURRENCE-ID") != 1 {
		t.Errorf("overrides:\n%s", doc)
	}
}

// Back-to-back meetings: the second meeting is never linked to the first
// meeting's running call (409 room_call_busy, and it can still be moved);
// once the first meeting has ended its still-running call is reused.
func TestMeetingStartRefusesAnotherMeetingsCall(t *testing.T) {
	f := newMeetingFixture(t)
	configureTestLiveKit(f.s, "https://livekit.invalid")
	base := time.Now().UTC().Truncate(time.Minute)
	clock := base
	f.at(&clock)
	first := f.create(f.ownerC, map[string]any{"localStart": base.Add(5 * time.Minute).Format(wallTimeLayout), "callKind": "audio"})
	second := f.create(f.ownerC, map[string]any{"localStart": base.Add(20 * time.Minute).Format(wallTimeLayout)})
	firstOcc := occurrencesOf(first)[0]["id"].(string)
	secondID, secondOcc := second["id"].(string), occurrencesOf(second)[0]["id"].(string)
	callID := financeOK(t, f.s, "POST", f.root+"/meetings/"+first["id"].(string)+"/start", map[string]any{"occurrenceId": firstOcc, "callKind": "audio"}, f.aliceC)["callId"].(string)
	var call CommunicationCall
	if f.s.db.First(&call, "id=?", callID); call.Kind != "audio" {
		t.Fatalf("configured meeting kind not used: %q", call.Kind)
	}
	clock = base.Add(10 * time.Minute)
	st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+secondID+"/start", map[string]any{"occurrenceId": secondOcc, "callKind": "video"}, f.bobC)
	if st != 409 || errorCodeOf(b) != "room_call_busy" {
		t.Fatalf("second meeting linked to the first one's call: %d %v", st, b)
	}
	var row ConnectMeetingOccurrence
	f.s.db.First(&row, "id=?", secondOcc)
	if row.CallID != "" {
		t.Fatalf("linked %q", row.CallID)
	}
	// An instant meeting is refused the same way, and nothing is created.
	if st, b, _ := req(t, f.s, "POST", f.root+"/meetings", f.body(map[string]any{"kind": "instant", "localStart": "", "callKind": "video"}), f.ownerC); st != 409 || errorCodeOf(b) != "room_call_busy" {
		t.Fatalf("instant meeting: %d %v", st, b)
	}
	var instant int64
	f.s.db.Model(&ConnectMeeting{}).Where("kind=?", "instant").Count(&instant)
	if instant != 0 {
		t.Fatalf("%d instant meetings left behind", instant)
	}
	// The second meeting is not history: it can still be moved.
	moved := base.Add(40 * time.Minute)
	financeOK(t, f.s, "PATCH", f.root+"/meetings/"+secondID+"/occurrences/"+secondOcc, map[string]any{"expectedVersion": row.Version, "localStart": moved.Format(wallTimeLayout)}, f.ownerC)
	// After the first meeting ended, its call (still running) is reused.
	clock = base.Add(36 * time.Minute)
	// Only its host moves it; an attendee gets the same 409.
	if st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+secondID+"/start", map[string]any{"occurrenceId": secondOcc, "callKind": "video"}, f.bobC); st != 409 || errorCodeOf(b) != "room_call_busy" {
		t.Fatalf("an attendee moved the first meeting's call: %d %v", st, b)
	}
	joined := financeOK(t, f.s, "POST", f.root+"/meetings/"+secondID+"/start", map[string]any{"occurrenceId": secondOcc, "callKind": "video"}, f.ownerC)
	if joined["callId"] != callID {
		t.Fatalf("ended meeting's call not reused: %v want %s", joined["callId"], callID)
	}
	var calls int64
	f.s.db.Model(&CommunicationCall{}).Where("conversation_id=? AND state=?", f.room, "active").Count(&calls)
	if calls != 1 {
		t.Fatalf("%d active calls", calls)
	}
}

// A slot before the split that was moved to after it stays with the old
// series (RECURRENCE-ID <= UNTIL, as in iCalendar): it is not removed or
// dropped, keeps its time, reminder and answers, appears in the calendar, is
// exported as an override of the old master, and can still be answered,
// moved and cancelled on its own while the old series as a whole is
// superseded.
func TestMeetingSplitKeepsSlotMovedPastTheSplit(t *testing.T) {
	f := newMeetingFixture(t)
	clock := time.Now().UTC()
	f.at(&clock)
	monday := nextMonday(clock)
	id := f.weekly(monday, []string{"MO"}, 1, 6)["id"].(string)
	rows := f.rows(id)
	slot := rows[1] // Monday of week 2, moved to Thursday 14:00 of that week
	to := monday.AddDate(0, 0, 10).Add(4 * time.Hour)
	financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id+"/occurrences/"+slot.ID, map[string]any{"expectedVersion": slot.Version, "localStart": to.Format(wallTimeLayout)}, f.ownerC)
	moved := f.rows(id)[1]
	// Tuesday of week 2: the first meeting is held, the second slot passed.
	clock = monday.AddDate(0, 0, 8)
	next := f.splitDuration(id, 45)
	kept := f.rows(id)[1]
	if kept.ID != slot.ID || kept.State != meetingScheduled || !kept.StartAt.Equal(to) || kept.Version != moved.Version || kept.ReminderAt == nil || !kept.ReminderAt.Equal(to.Add(-10*time.Minute)) {
		t.Fatalf("kept occurrence changed: %+v", kept)
	}
	var old ConnectMeeting
	f.s.db.First(&old, "id=?", id)
	if old.RRule != "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;UNTIL="+monday.AddDate(0, 0, 7).Format("20060102T150405Z") || old.NextSeriesID != next {
		t.Fatalf("old series %+v", old)
	}
	// COUNT 6 = 1 held + 1 kept + 4 new from week 3.
	newRows := f.rows(next)
	if len(newRows) != 4 || !newRows[0].StartAt.Equal(monday.AddDate(0, 0, 14)) {
		t.Fatalf("new series %d %+v", len(newRows), newRows)
	}
	if n := len(connectAudits(t, f.s, f.cid, "connect_meeting_exception_dropped")); n != 0 {
		t.Fatalf("%d drops", n)
	}
	if split := connectAudits(t, f.s, f.cid, "connect_meeting_split")[0]["after"].(map[string]any); split["keptOccurrences"] != float64(1) {
		t.Fatalf("split audit %v", split)
	}
	// The calendar shows it at its moved time; the organizer may manage the
	// occurrence but not the ended series.
	list := financeOK(t, f.s, "GET", f.root+"/meetings?from="+monday.Format("2006-01-02")+"&to="+monday.AddDate(0, 0, 40).Format("2006-01-02")+"&timeZone=UTC", nil, f.ownerC)
	found := false
	for _, o := range occurrencesOf(list) {
		if o["id"] == slot.ID {
			found = true
			if o["startAt"] != to.Format(time.RFC3339) || o["canManageOccurrence"] != true || o["canManage"] == true {
				t.Fatalf("calendar row %v", o)
			}
		}
	}
	if !found || len(occurrencesOf(list)) != 6 {
		t.Fatalf("calendar %d rows, kept found %v", len(occurrencesOf(list)), found)
	}
	// Answered, then moved again, on its own.
	financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "declined", "occurrenceId": slot.ID, "expectedVersion": kept.Version}, f.aliceC)
	again := monday.AddDate(0, 0, 11).Add(-time.Hour) // Friday 09:00
	financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id+"/occurrences/"+slot.ID, map[string]any{"expectedVersion": kept.Version, "localStart": again.Format(wallTimeLayout)}, f.ownerC)
	// The old series' ICS: the slot is an override inside the UNTIL range.
	doc := strings.ReplaceAll(f.s.ics(t, f.root+"/meetings/"+id+"/ics", f.aliceC), "\r\n ", "")
	if !strings.Contains(doc, "UID:"+id+"@schach.connect\r\nDTSTAMP:") ||
		!strings.Contains(doc, "RECURRENCE-ID;TZID=UTC:"+icsStamp(slot.StartAt)+"\r\nDTSTART;TZID=UTC:"+icsStamp(again)+"\r\nDURATION:PT30M\r\n") {
		t.Fatalf("old series ICS:\n%s", doc)
	}
	// It is reminded at its new time (Alice declined it).
	if sent, e := f.s.RunMeetingReminders(t.Context(), again.Add(-5*time.Minute)); e != nil || sent != 1 {
		t.Fatalf("reminder %d %v", sent, e)
	}
	var reminder ConnectMeetingReminder
	if e := f.s.db.First(&reminder, "occurrence_id=?", slot.ID).Error; e != nil || reminder.Recipients != 2 {
		t.Fatalf("reminder row %+v %v", reminder, e)
	}
	// The ended series as a whole stays superseded; the occurrence can be cancelled.
	if st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+id+"/cancel", map[string]any{"expectedVersion": old.Version}, f.ownerC); st != 409 || errorCodeOf(b) != "meeting_superseded" {
		t.Fatalf("series cancel of ended series: %d %v", st, b)
	}
	latest := f.rows(id)[1]
	financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/cancel", map[string]any{"expectedVersion": latest.Version, "occurrenceId": slot.ID}, f.ownerC)
	if c := f.rows(id)[1]; c.State != meetingCancelled || c.ReminderAt != nil {
		t.Fatalf("cancel one on ended series %+v", c)
	}
	// Held meetings of the ended series stay unmanageable.
	if st, b, _ := req(t, f.s, "PATCH", f.root+"/meetings/"+id+"/occurrences/"+rows[0].ID, map[string]any{"expectedVersion": rows[0].Version, "localStart": monday.AddDate(0, 0, 12).Format(wallTimeLayout)}, f.ownerC); st != 409 || errorCodeOf(b) != "meeting_started" {
		t.Fatalf("move of a held meeting: %d %v", st, b)
	}
}

// Golden ICS: a slot kept by the old series after a split is an override
// (RECURRENCE-ID within UNTIL) of the old master, at its moved time.
func TestMeetingICSGoldenKeptSlotAfterSplit(t *testing.T) {
	at := func(v string) time.Time { x, _ := time.Parse(wallTimeLayout, v); return x }
	occ := func(series, slot, local, state string, overridden bool, minutes int) ConnectMeetingOccurrence {
		return ConnectMeetingOccurrence{MeetingID: series, RecurrenceLocal: slot, LocalStart: local, TimeZone: "UTC", StartAt: at(local), EndAt: at(local).Add(time.Duration(minutes) * time.Minute), State: state, Overridden: overridden}
	}
	old := ConnectMeeting{ID: "mtg_a", TimeZone: "UTC", LocalStart: "2027-03-01T10:00", DurationMinutes: 30, Title: "Sync", State: meetingScheduled, Sequence: 2, NextSeriesID: "mtg_b",
		Recurrence: `{"frequency":"weekly","interval":1,"byDay":["MO"],"until":"2027-03-08"}`, RRule: "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;UNTIL=20270308T100000Z"}
	next := ConnectMeeting{ID: "mtg_b", TimeZone: "UTC", LocalStart: "2027-03-15T10:00", DurationMinutes: 45, Title: "Sync", State: meetingScheduled, Sequence: 0, PreviousSeriesID: "mtg_a",
		Recurrence: `{"frequency":"weekly","interval":1,"byDay":["MO"],"count":3}`, RRule: "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;COUNT=3"}
	chain := []meetingSeries{
		{Meeting: old, Occurrences: []ConnectMeetingOccurrence{
			occ("mtg_a", "2027-03-01T10:00", "2027-03-01T10:00", meetingScheduled, false, 30),
			// Slot before the split, moved after it: stays with the old series.
			occ("mtg_a", "2027-03-08T10:00", "2027-03-11T14:00", meetingScheduled, true, 30),
			occ("mtg_a", "2027-03-15T10:00", "2027-03-15T10:00", meetingRemoved, false, 30),
		}},
		{Meeting: next, Occurrences: []ConnectMeetingOccurrence{
			occ("mtg_b", "2027-03-15T10:00", "2027-03-15T10:00", meetingScheduled, false, 45),
			occ("mtg_b", "2027-03-22T10:00", "2027-03-22T10:00", meetingScheduled, false, 45),
			occ("mtg_b", "2027-03-29T10:00", "2027-03-29T10:00", meetingScheduled, false, 45),
		}},
	}
	doc, e := meetingCalendar(chain, time.Date(2027, 3, 9, 12, 0, 0, 0, time.UTC))
	if e != nil {
		t.Fatal(e)
	}
	want := strings.Join([]string{
		"BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Schach//Connect Meetings//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
		"BEGIN:VTIMEZONE", "TZID:UTC", "BEGIN:STANDARD", "DTSTART:20270228T100000", "TZOFFSETFROM:+0000", "TZOFFSETTO:+0000", "TZNAME:UTC", "END:STANDARD", "END:VTIMEZONE",
		"BEGIN:VEVENT", "UID:mtg_a@schach.connect", "DTSTAMP:20270309T120000Z", "SEQUENCE:2",
		"DTSTART;TZID=UTC:20270301T100000", "DURATION:PT30M", "RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;UNTIL=20270308T100000Z",
		"STATUS:CONFIRMED", "SUMMARY:Sync", "END:VEVENT",
		"BEGIN:VEVENT", "UID:mtg_a@schach.connect", "DTSTAMP:20270309T120000Z", "SEQUENCE:2",
		"RECURRENCE-ID;TZID=UTC:20270308T100000", "DTSTART;TZID=UTC:20270311T140000", "DURATION:PT30M", "STATUS:CONFIRMED", "SUMMARY:Sync", "END:VEVENT",
		"BEGIN:VEVENT", "UID:mtg_b@schach.connect", "DTSTAMP:20270309T120000Z", "SEQUENCE:0",
		"DTSTART;TZID=UTC:20270315T100000", "DURATION:PT45M", "RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;COUNT=3",
		"STATUS:CONFIRMED", "SUMMARY:Sync", "END:VEVENT",
		"END:VCALENDAR", "",
	}, "\r\n")
	if doc != want {
		t.Fatalf("golden mismatch:\n%s\nwant:\n%s", doc, want)
	}
}

// heldEarlyFromLaterSlot: a weekly Monday series of 6 (first on M); the
// third slot (M+14) is moved to Friday M+4 14:00 and held; the clock is
// Saturday M+5. The second slot (M+7) is still to come.
func (f *meetingFixture) heldEarlyFromLaterSlot(clock *time.Time) (string, time.Time, []ConnectMeetingOccurrence) {
	f.t.Helper()
	*clock = time.Now().UTC()
	f.at(clock)
	monday := nextMonday(*clock)
	id := f.weekly(monday, []string{"MO"}, 1, 6)["id"].(string)
	rows := f.rows(id)
	early := monday.AddDate(0, 0, 4).Add(4 * time.Hour)
	financeOK(f.t, f.s, "PATCH", f.root+"/meetings/"+id+"/occurrences/"+rows[2].ID, map[string]any{"expectedVersion": rows[2].Version, "localStart": early.Format(wallTimeLayout)}, f.ownerC)
	*clock = monday.AddDate(0, 0, 5)
	return id, monday, f.rows(id)
}

// A held meeting moved earlier from a later slot: the old series ends at that
// slot (UNTIL), the slot is never generated again by the new series, the
// meeting in between stays with the old series, and COUNT stays exact.
func TestMeetingSplitAfterMeetingHeldEarlyFromLaterSlot(t *testing.T) {
	f := newMeetingFixture(t)
	var clock time.Time
	id, monday, rows := f.heldEarlyFromLaterSlot(&clock)
	next := f.splitDuration(id, 45)
	var old, created ConnectMeeting
	f.s.db.First(&old, "id=?", id)
	f.s.db.First(&created, "id=?", next)
	if old.RRule != "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;UNTIL="+monday.AddDate(0, 0, 14).Format("20060102T150405Z") {
		t.Fatalf("old rule %s", old.RRule)
	}
	// 6 = 2 held + 1 kept (M+7) + 3 new from M+21.
	if created.RRule != "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;COUNT=3" {
		t.Fatalf("new rule %s", created.RRule)
	}
	newRows := f.rows(next)
	if len(newRows) != 3 || !newRows[0].StartAt.Equal(monday.AddDate(0, 0, 21)) {
		t.Fatalf("new rows %+v", newRows)
	}
	kept := f.rows(id)[1]
	if kept.ID != rows[1].ID || kept.State != meetingScheduled || kept.Version != rows[1].Version || kept.ReminderAt == nil {
		t.Fatalf("meeting between the slots %+v", kept)
	}
	var live int64
	f.s.db.Model(&ConnectMeetingOccurrence{}).Where("meeting_id IN ? AND state<>?", []string{id, next}, meetingRemoved).Count(&live)
	if live != 6 {
		t.Fatalf("%d meetings in all", live)
	}
	doc := strings.ReplaceAll(f.s.ics(t, f.root+"/meetings/"+next+"/ics", f.aliceC), "\r\n ", "")
	slot := "RECURRENCE-ID;TZID=UTC:" + icsStamp(monday.AddDate(0, 0, 14))
	if strings.Count(doc, slot) != 1 || !strings.Contains(doc, slot+"\r\nDTSTART;TZID=UTC:"+icsStamp(monday.AddDate(0, 0, 4).Add(4*time.Hour))) {
		t.Fatalf("ICS:\n%s", doc)
	}
	// Calendar rows: held ones cannot be managed one by one, the kept one can.
	list := financeOK(t, f.s, "GET", f.root+"/meetings?from="+monday.Format("2006-01-02")+"&to="+monday.AddDate(0, 0, 40).Format("2006-01-02")+"&timeZone=UTC", nil, f.ownerC)
	for _, o := range occurrencesOf(list) {
		history := o["id"] == rows[0].ID || o["id"] == rows[2].ID
		if o["canManageOccurrence"] != !history {
			t.Errorf("canManageOccurrence of %v (history %v): %v", o["id"], history, o["canManageOccurrence"])
		}
	}
}

// The explicit-start variant: a first start at or before the last held slot
// is refused; one after it is accepted.
func TestMeetingSplitExplicitStartAfterLastHeldSlot(t *testing.T) {
	f := newMeetingFixture(t)
	var clock time.Time
	id, monday, _ := f.heldEarlyFromLaterSlot(&clock)
	for _, start := range []time.Time{monday.AddDate(0, 0, 7), monday.AddDate(0, 0, 14), monday.AddDate(0, 0, 14).Add(-time.Hour)} {
		if st, b, _ := req(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1, "localStart": start.Format(wallTimeLayout)}, f.ownerC); st != 422 {
			t.Fatalf("start %v: %d %v", start, st, b)
		}
	}
	start := monday.AddDate(0, 0, 14).Add(5 * time.Hour)
	edited := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1, "localStart": start.Format(wallTimeLayout)}, f.ownerC)
	rows := f.rows(edited["id"].(string))
	if edited["rrule"] != "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;COUNT=3" || len(rows) != 3 || !rows[0].StartAt.Equal(start) {
		t.Fatalf("explicit split %v %+v", edited["rrule"], rows)
	}
}

// A new time of day keeps the exceptions on their dates: the cancelled
// meeting stays cancelled, the moved one keeps its moved instant.
func TestMeetingSplitTimeOfDayChangeKeepsExceptionsByDate(t *testing.T) {
	f := newMeetingFixture(t)
	var clock time.Time
	id, monday, rows := f.runningWeekly(&clock)
	financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/cancel", map[string]any{"expectedVersion": rows[2].Version, "occurrenceId": rows[2].ID}, f.ownerC)
	to := monday.AddDate(0, 0, 22).Add(4 * time.Hour)
	financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id+"/occurrences/"+rows[3].ID, map[string]any{"expectedVersion": rows[3].Version, "localStart": to.Format(wallTimeLayout)}, f.ownerC)
	start := monday.AddDate(0, 0, 7).Add(5 * time.Hour) // 15:00 from week 2
	edited := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1, "localStart": start.Format(wallTimeLayout)}, f.ownerC)
	next := edited["id"].(string)
	byDate := map[string]ConnectMeetingOccurrence{}
	for _, o := range f.rows(next) {
		byDate[o.RecurrenceLocal[:10]] = o
	}
	cancelled, moved := byDate[rows[2].RecurrenceLocal[:10]], byDate[rows[3].RecurrenceLocal[:10]]
	if cancelled.State != meetingCancelled || cancelled.ReminderAt != nil || !strings.HasSuffix(cancelled.RecurrenceLocal, "T15:00") {
		t.Fatalf("cancelled %+v", cancelled)
	}
	if !moved.Overridden || !moved.StartAt.Equal(to) || moved.State != meetingScheduled {
		t.Fatalf("moved %+v", moved)
	}
	if n := len(connectAudits(t, f.s, f.cid, "connect_meeting_exception_dropped")); n != 0 {
		t.Fatalf("%d drops", n)
	}
	doc := strings.ReplaceAll(f.s.ics(t, f.root+"/meetings/"+next+"/ics", f.aliceC), "\r\n ", "")
	if !strings.Contains(doc, "EXDATE;TZID=UTC:"+icsStamp(monday.AddDate(0, 0, 14).Add(5*time.Hour))) ||
		!strings.Contains(doc, "RECURRENCE-ID;TZID=UTC:"+icsStamp(monday.AddDate(0, 0, 21).Add(5*time.Hour))+"\r\nDTSTART;TZID=UTC:"+icsStamp(to)) {
		t.Fatalf("ICS:\n%s", doc)
	}
}

// Across a zone change (UTC 10:00 -> Asia/Kolkata 09:00) the exceptions stay
// on their civil dates; the moved meeting keeps its instant and zone.
func TestMeetingSplitZoneChangeKeepsExceptionsByDate(t *testing.T) {
	f := newMeetingFixture(t)
	var clock time.Time
	id, monday, rows := f.runningWeekly(&clock)
	financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/cancel", map[string]any{"expectedVersion": rows[2].Version, "occurrenceId": rows[2].ID}, f.ownerC)
	to := monday.AddDate(0, 0, 22).Add(4 * time.Hour)
	financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id+"/occurrences/"+rows[3].ID, map[string]any{"expectedVersion": rows[3].Version, "localStart": to.Format(wallTimeLayout)}, f.ownerC)
	start := monday.AddDate(0, 0, 7).Format("2006-01-02") + "T09:00"
	edited := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1, "timeZone": "Asia/Kolkata", "localStart": start}, f.ownerC)
	next := edited["id"].(string)
	byDate := map[string]ConnectMeetingOccurrence{}
	for _, o := range f.rows(next) {
		byDate[o.RecurrenceLocal[:10]] = o
	}
	cancelled, moved := byDate[rows[2].RecurrenceLocal[:10]], byDate[rows[3].RecurrenceLocal[:10]]
	ist, _ := time.LoadLocation("Asia/Kolkata")
	if cancelled.State != meetingCancelled || cancelled.TimeZone != "Asia/Kolkata" || !cancelled.StartAt.Equal(time.Date(monday.Year(), monday.Month(), monday.Day()+14, 9, 0, 0, 0, ist)) {
		t.Fatalf("cancelled %+v", cancelled)
	}
	if !moved.Overridden || !moved.StartAt.Equal(to) || moved.TimeZone != "UTC" {
		t.Fatalf("moved %+v", moved)
	}
	if n := len(connectAudits(t, f.s, f.cid, "connect_meeting_exception_dropped")); n != 0 {
		t.Fatalf("%d drops", n)
	}
}
