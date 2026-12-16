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
	first := f.create(f.ownerC, map[string]any{"localStart": base.Add(5 * time.Minute).Format(wallTimeLayout)})
	second := f.create(f.ownerC, map[string]any{"localStart": base.Add(20 * time.Minute).Format(wallTimeLayout)})
	firstOcc := occurrencesOf(first)[0]["id"].(string)
	secondID, secondOcc := second["id"].(string), occurrencesOf(second)[0]["id"].(string)
	callID := financeOK(t, f.s, "POST", f.root+"/meetings/"+first["id"].(string)+"/start", map[string]any{"occurrenceId": firstOcc, "callKind": "audio"}, f.aliceC)["callId"].(string)
	var call CommunicationCall
	if f.s.db.First(&call, "id=?", callID); call.Kind != "audio" {
		t.Fatalf("requested kind not used: %q", call.Kind)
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
	joined := financeOK(t, f.s, "POST", f.root+"/meetings/"+secondID+"/start", map[string]any{"occurrenceId": secondOcc, "callKind": "video"}, f.bobC)
	if joined["callId"] != callID {
		t.Fatalf("ended meeting's call not reused: %v want %s", joined["callId"], callID)
	}
	var calls int64
	f.s.db.Model(&CommunicationCall{}).Where("conversation_id=? AND state=?", f.room, "active").Count(&calls)
	if calls != 1 {
		t.Fatalf("%d active calls", calls)
	}
}
