package platform

import (
	"fmt"
	"net/http"
	"net/url"
	"testing"
	"time"
)

func TestMeetingAuditTerminalReadersAndReminders(t *testing.T) {
	f := newMeetingFixture(t)
	clock := time.Now().UTC().Truncate(time.Minute)
	f.at(&clock)
	start := clock.Add(10 * time.Minute)
	m := f.create(f.ownerC, map[string]any{"localStart": start.Format(wallTimeLayout), "reminderMinutes": 0})
	id := m["id"].(string)
	o := f.rows(id)[0]
	if m["reminderMinutes"] != float64(0) || o.ReminderAt == nil || !o.ReminderAt.Equal(start) {
		t.Fatalf("at-start reminder was not preserved: %v %+v", m["reminderMinutes"], o.ReminderAt)
	}
	path := f.root + "/meetings/" + id
	// End before the reminder is due, without even starting a media call.
	financeOK(t, f.s, "POST", path+"/occurrences/"+o.ID+"/moderation", map[string]any{"action": "end_for_all"}, f.ownerC)
	ended := financeOK(t, f.s, "GET", path, nil, f.aliceC)
	occ := occurrencesOf(ended)[0]
	if ended["canJoin"] != false || occ["status"] != "ended" || occ["endedAt"] == nil || occ["canJoin"] != false || occ["canRsvp"] != false {
		t.Fatalf("terminal occurrence still actionable: %v", ended)
	}
	if after := f.rows(id)[0]; after.ReminderAt != nil || after.ReminderLeaseToken != "" || after.ReminderLeaseUntil != nil {
		t.Fatalf("terminal reminder still scheduled: %+v", after)
	}
	if sent, e := f.s.RunMeetingReminders(t.Context(), start); e != nil || sent != 0 {
		t.Fatalf("reminder for ended occurrence: %d %v", sent, e)
	}
	for _, request := range []struct {
		path string
		body map[string]any
	}{
		{"/rsvp", map[string]any{"response": "accepted", "occurrenceId": o.ID, "expectedVersion": o.Version}},
		{"/rsvp", map[string]any{"response": "accepted", "expectedVersion": 1}},
		{"/cancel", map[string]any{"expectedVersion": 1}},
		{"/cancel", map[string]any{"occurrenceId": o.ID, "expectedVersion": o.Version}},
	} {
		if st, b, _ := req(t, f.s, "POST", path+request.path, request.body, f.ownerC); st != 409 {
			t.Fatalf("terminal %s: %d %v", request.path, st, b)
		}
	}
	// A natural expiry is also history and cannot be retroactively cancelled.
	m = f.create(f.ownerC, map[string]any{"localStart": start.Add(time.Hour).Format(wallTimeLayout)})
	clock = start.Add(2 * time.Hour)
	if st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+m["id"].(string)+"/cancel", map[string]any{"expectedVersion": 1}, f.ownerC); st != 409 {
		t.Fatalf("elapsed meeting cancellation: %d %v", st, b)
	}
}

func TestMeetingAuditInvitationAfterTransferAndEarlyEnd(t *testing.T) {
	f := newMeetingFixture(t)
	clock := time.Now().UTC().Truncate(time.Minute)
	f.at(&clock)
	start := clock.Add(10 * time.Minute)
	m := f.create(f.ownerC, map[string]any{"kind": "recurring", "localStart": start.Format(wallTimeLayout), "recurrence": map[string]any{"frequency": "daily", "interval": 1, "count": 2}})
	id := m["id"].(string)
	rows := f.rows(id)
	var dm Conversation
	if e := f.s.db.First(&dm, "company_id=? AND kind=? AND pair_key IN (?, ?)", f.cid, "dm", f.owner+":"+f.alice, f.alice+":"+f.owner).Error; e != nil {
		t.Fatal(e)
	}
	path := f.root + "/conversations/" + dm.ID + "/messages"
	history := financeOK(t, f.s, "GET", path, nil, f.aliceC)
	msg := asList(history["messages"])[0].(map[string]any)
	card := path + "/" + msg["id"].(string) + "/meeting-invitation"
	if v := financeOK(t, f.s, "GET", card, nil, f.aliceC); v["id"] != rows[0].ID {
		t.Fatalf("initial invitation: %v", v)
	}
	meeting := f.root + "/meetings/" + id
	financeOK(t, f.s, "POST", meeting+"/organizer", map[string]any{"userId": f.bob, "expectedVersion": 1}, f.ownerC)
	if v := financeOK(t, f.s, "GET", card, nil, f.aliceC); v["organizerId"] != f.bob || v["id"] != rows[0].ID {
		t.Fatalf("retained invitation after transfer: %v", v)
	}
	financeOK(t, f.s, "POST", meeting+"/occurrences/"+rows[0].ID+"/moderation", map[string]any{"action": "end_for_all"}, f.bobC)
	if v := financeOK(t, f.s, "GET", card, nil, f.aliceC); v["id"] != rows[1].ID || v["endedAt"] != nil {
		t.Fatalf("series invitation did not advance: %v", v)
	}
	removed := financeOK(t, f.s, "PATCH", meeting, map[string]any{"expectedVersion": 2, "inviteeIds": []string{f.owner}}, f.bobC)
	for _, reader := range []*http.Cookie{f.ownerC, f.aliceC} {
		if st, b, _ := req(t, f.s, "GET", card, nil, reader); st != 404 {
			t.Fatalf("removed invitation still resolved: %d %v", st, b)
		}
	}
	reinvited := financeOK(t, f.s, "POST", meeting+"/invite", map[string]any{"expectedVersion": removed["version"], "inviteeIds": []string{f.alice}}, f.bobC)
	if st, b, _ := req(t, f.s, "GET", card, nil, f.aliceC); st != 404 {
		t.Fatalf("old card revived on re-invite: %d %v", st, b)
	}
	var newDM Conversation
	if e := f.s.db.First(&newDM, "company_id=? AND kind=? AND pair_key IN (?, ?)", f.cid, "dm", f.bob+":"+f.alice, f.alice+":"+f.bob).Error; e != nil {
		t.Fatal(e)
	}
	newPath := f.root + "/conversations/" + newDM.ID + "/messages"
	newHistory := financeOK(t, f.s, "GET", newPath, nil, f.aliceC)
	newMessages := asList(newHistory["messages"])
	if len(newMessages) != 1 {
		t.Fatalf("expected one replacement invitation: %v", newMessages)
	}
	newCard := newPath + "/" + newMessages[0].(map[string]any)["id"].(string) + "/meeting-invitation"
	if v := financeOK(t, f.s, "GET", newCard, nil, f.aliceC); v["id"] != rows[1].ID || v["organizerId"] != f.bob {
		t.Fatalf("replacement invitation: %v", v)
	}
	financeOK(t, f.s, "POST", meeting+"/cancel", map[string]any{"expectedVersion": reinvited["version"]}, f.bobC)
	view := financeOK(t, f.s, "GET", meeting, nil, f.aliceC)
	occurrences := occurrencesOf(view)
	if occurrences[0]["status"] != "ended" || occurrences[0]["state"] != meetingScheduled || occurrences[1]["status"] != meetingCancelled {
		t.Fatalf("series cancellation changed historical occurrence: %v", occurrences)
	}
}

func TestMeetingAuditGenericEndFollowsTransferredHost(t *testing.T) {
	f := newModerationFixture(t)
	f.join(f.ownerC)
	f.join(f.bobC)
	f.must(f.ownerC, "transfer_host", member(f.bob))
	if st, _, b := f.token(f.ownerC); st != 200 || b["canEnd"] != false {
		t.Fatalf("former host grant end permission: %d %v", st, b)
	}
	if st, _, b := f.token(f.bobC); st != 200 || b["canEnd"] != true {
		t.Fatalf("new host grant end permission: %d %v", st, b)
	}
	var call CommunicationCall
	if e := f.s.db.First(&call, "id=?", f.call).Error; e != nil {
		t.Fatal(e)
	}
	path := f.root + "/calls/" + f.call + "/end"
	end := map[string]any{"expectedVersion": call.Version}
	if st, b, _ := req(t, f.s, "POST", path, end, f.ownerC); st != 403 || errorCode(b) != "host_only" {
		t.Fatalf("former host ended the meeting: %d %v", st, b)
	}
	financeOK(t, f.s, "POST", path, end, f.bobC)
	financeOK(t, f.s, "POST", path, end, f.bobC)
	if st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/start", map[string]any{"occurrenceId": f.occurrence}, f.bobC); st != 409 || errorCode(b) != "meeting_ended" {
		t.Fatalf("restarted ended meeting: %d %v", st, b)
	}
	if n := len(connectAudits(t, f.s, f.cid, "connect_meeting_ended_for_all")); n != 1 {
		t.Fatalf("end was audited %d times", n)
	}
}

func TestMeetingAuditZeroReminderAndRoomKindSurviveSeriesSplit(t *testing.T) {
	f := newMeetingFixture(t)
	clock := time.Now().UTC().Truncate(time.Minute)
	f.at(&clock)
	start := nextMonday(clock)
	body := f.body(map[string]any{"kind": "recurring", "localStart": start.Format(wallTimeLayout), "recurrence": map[string]any{"frequency": "weekly", "interval": 1, "byDay": []string{"MO"}, "count": 3}, "reminderMinutes": 0, "callKind": "audio"})
	created := financeOK(t, f.s, "POST", f.root+"/meetings", body, f.ownerC)
	retry := financeOK(t, f.s, "POST", f.root+"/meetings", body, f.ownerC)
	if retry["id"] != created["id"] || retry["reminderMinutes"] != float64(0) || retry["callKind"] != "audio" {
		t.Fatalf("retry changed room or reminder: %v", retry)
	}
	if n, e := f.s.RunMeetingReminders(t.Context(), start.Add(-time.Second)); e != nil || n != 0 {
		t.Fatalf("at-start reminder delivered early: %d %v", n, e)
	}
	if n, e := f.s.RunMeetingReminders(t.Context(), start); e != nil || n != 1 {
		t.Fatalf("at-start reminder delivery: %d %v", n, e)
	}
	clock = start.Add(time.Hour)
	updated := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+created["id"].(string), map[string]any{"expectedVersion": 1, "durationMinutes": 45}, f.ownerC)
	if updated["previousSeriesId"] != created["id"] || updated["reminderMinutes"] != float64(0) || updated["callKind"] != "audio" {
		t.Fatalf("room kind or zero reminder lost during split: %v", updated)
	}
	for _, occurrence := range f.rows(updated["id"].(string)) {
		if occurrence.ReminderAt == nil || !occurrence.ReminderAt.Equal(occurrence.StartAt) {
			t.Fatalf("split reminder lead: %+v", occurrence)
		}
	}
}

func TestMeetingAuditOccurrenceCallHistoryAfterLeave(t *testing.T) {
	f := newGuestFixture(t)
	first := f.startCall()
	_, hostDevice := f.enterCall(first, f.owner, f.ownerC)
	_, aliceDevice := f.enterCall(first, f.alice, f.aliceC)
	leave := func(user, device string, c *http.Cookie) {
		t.Helper()
		p := participantOf(t, f.s, first, user)
		financeOK(t, f.s, "POST", f.root+"/calls/"+first+"/participant", map[string]any{"deviceId": device, "reservationId": p.ReservationID, "seq": p.ReportSeq + 1, "event": "left", "reason": "user_left"}, c)
	}
	leave(f.alice, aliceDevice, f.aliceC)
	leave(f.owner, hostDevice, f.ownerC)
	if call := f.loadCall(first); call.State != "ended" || call.EndReason != "last_leave" {
		t.Fatalf("last personal leave did not finish the session: %+v", call)
	}
	second := f.startCall()
	if first == second || f.startCall() != second {
		t.Fatal("meeting restart or retry did not produce the expected session")
	}
	check := func(o map[string]any) {
		t.Helper()
		ids := asList(o["callIds"])
		if len(ids) != 2 || ids[0] != second || ids[1] != first || o["callId"] != second {
			t.Fatalf("occurrence session history: %v", o)
		}
	}
	detail := financeOK(t, f.s, "GET", f.root+"/meetings/"+f.meeting, nil, f.aliceC)
	check(occurrencesOf(detail)[0])
	day := f.rows(f.meeting)[0].StartAt.UTC().Format("2006-01-02")
	calendar := financeOK(t, f.s, "GET", f.root+"/meetings?from="+day+"&to="+day+"&timeZone=UTC", nil, f.aliceC)
	for _, row := range occurrencesOf(calendar) {
		if row["id"] == f.occurrence {
			check(row)
			return
		}
	}
	t.Fatal("meeting occurrence missing from calendar")
}

func TestMeetingAuditCalendarCursorAtDenseDay(t *testing.T) {
	f := newMeetingFixture(t)
	clock := time.Now().UTC().Truncate(time.Minute)
	f.at(&clock)
	start := clock.AddDate(0, 0, 1)
	m := f.create(f.ownerC, map[string]any{"localStart": start.Format(wallTimeLayout)})
	base := f.rows(m["id"].(string))[0]
	// All rows share start_at so the ID tie-breaker must be included in the
	// cursor. The existing meeting supplies the source room and invitation.
	rows := make([]ConnectMeetingOccurrence, 500)
	for i := range rows {
		row := base
		row.ID = fmt.Sprintf("dense-%04d", i)
		row.RecurrenceLocal = start.Add(time.Duration(i+1) * time.Minute).Format(wallTimeLayout)
		row.LocalStart = row.RecurrenceLocal
		rows[i] = row
	}
	if e := f.s.db.CreateInBatches(rows[:499], 100).Error; e != nil {
		t.Fatal(e)
	}
	day := start.Format("2006-01-02")
	calendar := f.root + "/meetings?from=" + day + "&to=" + day + "&timeZone=UTC"
	first := financeOK(t, f.s, "GET", calendar, nil, f.aliceC)
	if len(occurrencesOf(first)) != 500 || first["complete"] != true {
		t.Fatalf("exact boundary: %d complete=%v", len(occurrencesOf(first)), first["complete"])
	}
	if e := f.s.db.Create(&rows[499]).Error; e != nil {
		t.Fatal(e)
	}
	first = financeOK(t, f.s, "GET", calendar, nil, f.aliceC)
	if len(occurrencesOf(first)) != 500 || first["complete"] != false || first["nextCursor"] == "" || first["capacity"] != float64(f.s.callCapacity()) {
		t.Fatalf("first page: %d complete=%v cursor=%v", len(occurrencesOf(first)), first["complete"], first["nextCursor"])
	}
	second := financeOK(t, f.s, "GET", calendar+"&cursor="+url.QueryEscape(first["nextCursor"].(string)), nil, f.aliceC)
	if len(occurrencesOf(second)) != 1 || second["complete"] != true {
		t.Fatalf("final page: %v", second)
	}
	for _, row := range occurrencesOf(first) {
		if row["id"] == occurrencesOf(second)[0]["id"] {
			t.Fatalf("duplicate row across cursor: %v", row["id"])
		}
	}
}
