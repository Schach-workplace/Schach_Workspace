package platform

import (
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

type meetingFixture struct {
	t                           *testing.T
	s                           *Server
	cid, root                   string
	owner, alice, bob, peer     string
	ownerC, aliceC, bobC, peerC *http.Cookie
	room                        string
}

// newMeetingFixture: owner (organizer), Alice and Bob (invitees) and Peer (a
// room member who is not invited) share a private group.
func newMeetingFixture(t *testing.T) *meetingFixture {
	t.Helper()
	s, _ := testServer(t)
	f := &meetingFixture{t: t, s: s}
	f.ownerC = login(t, s, "founder@example.com")
	f.cid = firstCompany(t, s, f.ownerC)
	f.root = "/api/companies/" + f.cid
	f.owner = me(t, s, f.ownerC)
	f.alice = addPerson(t, s, f.ownerC, f.cid, "alice@example.com", "member")
	f.bob = addPerson(t, s, f.ownerC, f.cid, "bob@example.com", "member")
	f.peer = addPerson(t, s, f.ownerC, f.cid, "peer@example.com", "member")
	f.aliceC, f.bobC, f.peerC = login(t, s, "alice@example.com"), login(t, s, "bob@example.com"), login(t, s, "peer@example.com")
	f.room = newConversation(t, s, f.ownerC, f.cid, []string{f.owner, f.alice, f.bob, f.peer}, "group")
	return f
}

// wallIn is now+d as a wall time in zone, truncated to the minute.
func wallIn(d time.Duration, zone string) string {
	loc, _ := time.LoadLocation(zone)
	return time.Now().Add(d).In(loc).Format(wallTimeLayout)
}

func (f *meetingFixture) body(extra map[string]any) map[string]any {
	b := map[string]any{"conversationId": f.room, "retryKey": newID("rk"), "title": "Weekly planning", "kind": "one_time", "timeZone": "UTC",
		"localStart": wallIn(2*time.Hour, "UTC"), "durationMinutes": 30, "inviteeIds": []string{f.alice, f.bob}}
	for k, v := range extra {
		if v == nil {
			delete(b, k)
		} else {
			b[k] = v
		}
	}
	return b
}

func (f *meetingFixture) create(c *http.Cookie, extra map[string]any) map[string]any {
	f.t.Helper()
	return financeOK(f.t, f.s, "POST", f.root+"/meetings", f.body(extra), c)
}

func occurrencesOf(b map[string]any) []map[string]any {
	out := []map[string]any{}
	for _, raw := range asList(b["occurrences"]) {
		out = append(out, raw.(map[string]any))
	}
	return out
}

func num(v any) int64 { f, _ := v.(float64); return int64(f) }

// usSpringForward is the second Sunday of March (America/New_York DST start)
// of the first year whose date is at least two weeks away.
func usSpringForward(now time.Time) time.Time {
	for year := now.Year(); ; year++ {
		march := time.Date(year, 3, 1, 0, 0, 0, 0, time.UTC)
		first := march.AddDate(0, 0, (7-int(march.Weekday()))%7)
		second := first.AddDate(0, 0, 7)
		if second.After(now.AddDate(0, 0, 14)) {
			return second
		}
	}
}

// QA-036-01 / E018: a weekly meeting scheduled in IST, seen by an attendee in
// New York, crossing the US spring-forward: the UTC instants are fixed, the New
// York wall time moves by an hour, and each occurrence gets one reminder.
func TestMeetingWeeklyISTAcrossDSTForNewYorkAttendee(t *testing.T) {
	f := newMeetingFixture(t)
	sunday := usSpringForward(time.Now())
	first := sunday.AddDate(0, 0, -11) // a Wednesday
	created := f.create(f.ownerC, map[string]any{"kind": "recurring", "timeZone": "Asia/Kolkata", "localStart": first.Format("2006-01-02") + "T19:30",
		"recurrence": map[string]any{"frequency": "weekly", "interval": 1, "byDay": []string{"WE"}, "count": 3}, "reminderMinutes": 15})
	if created["rrule"] != "FREQ=WEEKLY;INTERVAL=1;BYDAY=WE;WKST=MO;COUNT=3" || created["timeZone"] != "Asia/Kolkata" || num(created["sequence"]) != 0 || num(created["version"]) != 1 {
		t.Fatalf("series %v", created)
	}
	if created["myResponse"] != "accepted" || created["canManage"] != true {
		t.Fatalf("organizer view %v", created)
	}
	from, to := first.Format("2006-01-02"), first.AddDate(0, 0, 20).Format("2006-01-02")
	list := financeOK(t, f.s, "GET", f.root+"/meetings?from="+from+"&to="+to+"&timeZone=America/New_York", nil, f.aliceC)
	occ := occurrencesOf(list)
	if len(occ) != 3 || list["timeZone"] != "America/New_York" || list["complete"] != true {
		t.Fatalf("calendar %v", list)
	}
	wantNY := []string{"T09:00", "T09:00", "T10:00"}
	for i, o := range occ {
		day := first.AddDate(0, 0, 7*i).Format("2006-01-02")
		if o["startAt"] != day+"T14:00:00Z" || o["localStart"] != day+"T19:30" || o["viewerLocalStart"] != day+wantNY[i] || o["resolution"] != "exact" {
			t.Errorf("occurrence %d: %v", i, o)
		}
		if o["response"] != "needs_action" || o["title"] != "Weekly planning" || o["recurring"] != true || o["canManage"] == true {
			t.Errorf("occurrence %d attendee fields: %v", i, o)
		}
	}
	// One reminder per occurrence, 15 minutes before each UTC start.
	var rows []ConnectMeetingOccurrence
	f.s.db.Where("meeting_id=?", created["id"]).Order("start_at").Find(&rows)
	for i, o := range rows {
		if o.ReminderAt == nil || !o.ReminderAt.Equal(o.StartAt.Add(-15*time.Minute)) {
			t.Errorf("occurrence %d reminder %v start %v", i, o.ReminderAt, o.StartAt)
		}
		sent, e := f.s.RunMeetingReminders(t.Context(), o.StartAt.Add(-14*time.Minute))
		if e != nil || sent != 1 {
			t.Fatalf("occurrence %d reminders sent=%d err=%v", i, sent, e)
		}
	}
	var reminders int64
	f.s.db.Model(&ConnectMeetingReminder{}).Where("meeting_id=?", created["id"]).Count(&reminders)
	if reminders != 3 {
		t.Fatalf("reminders %d", reminders)
	}
}

// A daily New York series across spring-forward and fall-back keeps the wall
// time and resolves the gap and fold deterministically (shared rule).
func TestMeetingSeriesResolvesGapAndFold(t *testing.T) {
	plan := func(local string, count int) []meetingPlan {
		t.Helper()
		rec := &meetingRecurrence{Frequency: "daily", Interval: 1, Count: count}
		start, _ := parseWallTime(local)
		if e := rec.normalize(start); e != nil {
			t.Fatal(e)
		}
		plans, e := planOccurrences(ConnectMeeting{TimeZone: "America/New_York", LocalStart: local, DurationMinutes: 30}, rec)
		if e != nil {
			t.Fatal(e)
		}
		return plans
	}
	spring := plan("2027-03-13T02:30", 3)
	want := []struct{ utc, resolution string }{{"2027-03-13T07:30:00Z", wallExact}, {"2027-03-14T07:30:00Z", wallGapShifted}, {"2027-03-15T06:30:00Z", wallExact}}
	for i, p := range spring {
		if p.start.Format(time.RFC3339) != want[i].utc || p.resolution != want[i].resolution || p.end.Sub(p.start) != 30*time.Minute {
			t.Errorf("spring %d: %v %s", i, p.start, p.resolution)
		}
	}
	fall := plan("2027-11-06T01:30", 3)
	want = []struct{ utc, resolution string }{{"2027-11-06T05:30:00Z", wallExact}, {"2027-11-07T05:30:00Z", wallFoldFirst}, {"2027-11-08T06:30:00Z", wallExact}}
	for i, p := range fall {
		if p.start.Format(time.RFC3339) != want[i].utc || p.resolution != want[i].resolution {
			t.Errorf("fall %d: %v %s", i, p.start, p.resolution)
		}
	}
}

func TestMeetingAccessAndValidation(t *testing.T) {
	f := newMeetingFixture(t)
	outsiderRoom := newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.alice}, "group")
	// Invitees must be able to open the room and join its calls.
	st, b, _ := req(t, f.s, "POST", f.root+"/meetings", f.body(map[string]any{"conversationId": outsiderRoom, "inviteeIds": []string{f.bob}}), f.ownerC)
	if st != 422 {
		t.Fatalf("invitee outside the room: %d %v", st, b)
	}
	// Someone outside the room cannot create a meeting in it (404, no probe).
	st, _, _ = req(t, f.s, "POST", f.root+"/meetings", f.body(map[string]any{"conversationId": outsiderRoom, "inviteeIds": []string{}}), f.bobC)
	if st != 404 {
		t.Fatalf("outsider create: %d", st)
	}
	for name, extra := range map[string]map[string]any{
		"past start":         {"localStart": wallIn(-3*time.Hour, "UTC")},
		"bad zone":           {"timeZone": "Mars/Base"},
		"bad wall":           {"localStart": "2027-02-30T10:00"},
		"duration":           {"durationMinutes": 2},
		"reminder":           {"reminderMinutes": 7},
		"recurring no rule":  {"kind": "recurring"},
		"rule on one_time":   {"recurrence": map[string]any{"frequency": "daily", "interval": 1, "count": 2}},
		"title":              {"title": "  "},
		"instant with start": {"kind": "instant", "callKind": "video"},
		"too many invitees":  {"inviteeIds": make([]string, maxMeetingInvitees+1)},
	} {
		if st, b, _ := req(t, f.s, "POST", f.root+"/meetings", f.body(extra), f.ownerC); st != 422 && st != 503 {
			t.Errorf("%s: %d %v", name, st, b)
		}
	}
	created := f.create(f.ownerC, nil)
	id := created["id"].(string)
	// Idempotent create: same key and payload returns the same meeting; a
	// different payload with the key is a conflict.
	body := f.body(map[string]any{"retryKey": "same-key"})
	first := financeOK(t, f.s, "POST", f.root+"/meetings", body, f.ownerC)
	again := financeOK(t, f.s, "POST", f.root+"/meetings", body, f.ownerC)
	if first["id"] != again["id"] {
		t.Fatalf("retry created a second meeting")
	}
	body["title"] = "Changed"
	if st, _, _ := req(t, f.s, "POST", f.root+"/meetings", body, f.ownerC); st != 409 {
		t.Fatalf("retry with another payload: %d", st)
	}
	// Peer reads the room, so reads the meeting, but is not invited.
	peer := financeOK(t, f.s, "GET", f.root+"/meetings/"+id, nil, f.peerC)
	if peer["invited"] != false || peer["canJoin"] != false {
		t.Fatalf("peer view %v", peer)
	}
	// Another tenant gets 404 under either company path.
	st, other, w := req(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	addPerson(t, f.s, f.ownerC, other["id"].(string), "eve@example.com", "member")
	eveC := login(t, f.s, "eve@example.com")
	for _, path := range []string{f.root + "/meetings/" + id, "/api/companies/" + other["id"].(string) + "/meetings/" + id, f.root + "/meetings/" + id + "/ics"} {
		if st, _, _ := req(t, f.s, "GET", path, nil, eveC); st != 404 {
			t.Errorf("cross tenant %s: %d", path, st)
		}
	}
	if st, _, _ := req(t, f.s, "GET", f.root+"/meetings/"+id, nil, nil); st != 401 {
		t.Errorf("unauthenticated: %d", st)
	}
	// Nobody answers for someone else: there is no user field.
	if st, _, _ := req(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "accepted", "expectedVersion": 1, "userId": f.bob}, f.aliceC); st != 400 {
		t.Errorf("rsvp on behalf: %d", st)
	}
	// Peer (not invited) cannot answer; attendees cannot change or cancel.
	if st, _, _ := req(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "accepted", "expectedVersion": 1}, f.peerC); st != 403 {
		t.Errorf("uninvited rsvp: %d", st)
	}
	if st, _, _ := req(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1, "title": "Mine"}, f.aliceC); st != 403 {
		t.Errorf("attendee patch: %d", st)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/meetings/"+id+"/cancel", map[string]any{"expectedVersion": 1}, f.aliceC); st != 403 {
		t.Errorf("attendee cancel: %d", st)
	}
	// Announcement channel: only moderators host meetings (T002 policy).
	f.s.db.Model(&Conversation{}).Where("id=?", f.room).Update("kind", "channel")
	financeOK(t, f.s, "PATCH", f.root+"/conversations/"+f.room, map[string]any{"expectedVersion": currentConversationVersion(t, f.s, f.room), "postingPolicy": "announcement"}, f.ownerC)
	if st, _, _ := req(t, f.s, "POST", f.root+"/meetings", f.body(map[string]any{"inviteeIds": []string{}}), f.aliceC); st != 403 {
		t.Errorf("announcement member create: %d", st)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/meetings", f.body(map[string]any{"inviteeIds": []string{f.alice}}), f.ownerC); st != 422 {
		t.Errorf("announcement member invited: %d", st)
	}
	financeOK(t, f.s, "POST", f.root+"/meetings", f.body(map[string]any{"inviteeIds": []string{}}), f.ownerC)
	// Audit trail of security-relevant actions.
	var audits int64
	f.s.db.Model(&Activity{}).Where("task_id=? AND action=?", "connect:meeting:"+id, "connect_meeting_created").Count(&audits)
	if audits != 1 {
		t.Fatalf("create audit %d", audits)
	}
}

func currentConversationVersion(t *testing.T, s *Server, id string) int64 {
	var c Conversation
	if e := s.db.First(&c, "id=?", id).Error; e != nil {
		t.Fatal(e)
	}
	return c.Version
}

// QA-036-02: reschedule and cancel race RSVPs; stale writes are refused and no
// obsolete reminder is sent; every update raises the ICS SEQUENCE.
func TestMeetingVersionsSequencesAndRaces(t *testing.T) {
	f := newMeetingFixture(t)
	start := time.Now().UTC().Add(26 * time.Hour).Truncate(time.Minute)
	created := f.create(f.ownerC, map[string]any{"kind": "recurring", "localStart": start.Format(wallTimeLayout), "recurrence": map[string]any{"frequency": "daily", "interval": 1, "count": 3}})
	id := created["id"].(string)
	occ := occurrencesOf(created)
	o2 := occ[1]["id"].(string)
	// Alice saw occurrence 2 at version 1; the organizer moves it.
	moved := start.Add(24*time.Hour + 2*time.Hour)
	after := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id+"/occurrences/"+o2, map[string]any{"expectedVersion": 1, "localStart": moved.Format(wallTimeLayout)}, f.ownerC)
	if num(after["sequence"]) != 1 || num(after["version"]) != 1 {
		t.Fatalf("after reschedule: sequence %v version %v", after["sequence"], after["version"])
	}
	if o := occurrencesOf(after)[1]; num(o["version"]) != 2 || o["overridden"] != true || o["startAt"] != moved.Format(time.RFC3339) {
		t.Fatalf("moved occurrence %v", o)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "accepted", "occurrenceId": o2, "expectedVersion": 1}, f.aliceC); st != 409 {
		t.Fatalf("stale rsvp: %d", st)
	}
	if st, _, _ := req(t, f.s, "PATCH", f.root+"/meetings/"+id+"/occurrences/"+o2, map[string]any{"expectedVersion": 1, "localStart": moved.Add(time.Hour).Format(wallTimeLayout)}, f.ownerC); st != 409 {
		t.Fatalf("stale reschedule: %d", st)
	}
	rsvp := financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "declined", "occurrenceId": o2, "expectedVersion": 2}, f.aliceC)
	if o := occurrencesOf(rsvp)[1]; o["response"] != "declined" || occurrencesOf(rsvp)[0]["response"] != "needs_action" {
		t.Fatalf("per-occurrence answer %v", occurrencesOf(rsvp))
	}
	financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "tentative", "expectedVersion": 1}, f.aliceC)
	// The series answer applies where no occurrence answer exists.
	view := financeOK(t, f.s, "GET", f.root+"/meetings/"+id, nil, f.aliceC)
	if r := occurrencesOf(view); r[0]["response"] != "tentative" || r[1]["response"] != "declined" || view["myResponse"] != "tentative" {
		t.Fatalf("effective answers %v", r)
	}
	// Series update: stale version refused, new version raises SEQUENCE.
	if st, _, _ := req(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 0, "title": "Renamed"}, f.ownerC); st != 409 {
		t.Fatalf("stale series patch: %d", st)
	}
	renamed := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1, "title": "Renamed"}, f.ownerC)
	if num(renamed["version"]) != 2 || num(renamed["sequence"]) != 2 || renamed["title"] != "Renamed" {
		t.Fatalf("renamed %v", renamed)
	}
	// A series answer given against the old version is now stale.
	if st, _, _ := req(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "accepted", "expectedVersion": 1}, f.aliceC); st != 409 {
		t.Fatalf("stale series rsvp: %d", st)
	}
	// Cancel occurrence 3: reminder cleared, cannot start or answer it.
	o3 := occ[2]["id"].(string)
	cancelled := financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/cancel", map[string]any{"expectedVersion": 1, "occurrenceId": o3}, f.ownerC)
	if o := occurrencesOf(cancelled)[2]; o["state"] != "cancelled" || num(cancelled["sequence"]) != 3 {
		t.Fatalf("cancel occurrence %v seq %v", o, cancelled["sequence"])
	}
	var row ConnectMeetingOccurrence
	f.s.db.First(&row, "id=?", o3)
	if row.ReminderAt != nil {
		t.Fatalf("cancelled occurrence keeps a reminder")
	}
	if st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "accepted", "occurrenceId": o3, "expectedVersion": 2}, f.aliceC); st != 409 || b["error"] == nil {
		t.Fatalf("answer to cancelled occurrence: %d %v", st, b)
	}
	ics := icsOf(t, f, id, f.aliceC)
	if !strings.Contains(ics, "SEQUENCE:3\r\n") || !strings.Contains(ics, "EXDATE;TZID=UTC:"+start.Add(48*time.Hour).Format("20060102T150405")) ||
		!strings.Contains(ics, "RECURRENCE-ID;TZID=UTC:"+start.Add(24*time.Hour).Format("20060102T150405")) || !strings.Contains(ics, "SUMMARY:Renamed") {
		t.Fatalf("ics after updates:\n%s", ics)
	}
	// Cancel the series: everything cancelled, ICS says so, no more answers.
	financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/cancel", map[string]any{"expectedVersion": 2}, f.ownerC)
	if st, _, _ := req(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "accepted", "expectedVersion": 3}, f.aliceC); st != 409 {
		t.Fatalf("answer to cancelled series: %d", st)
	}
	ics = icsOf(t, f, id, f.aliceC)
	if !strings.Contains(ics, "STATUS:CANCELLED") || !strings.Contains(ics, "SEQUENCE:4\r\n") {
		t.Fatalf("cancelled ics:\n%s", ics)
	}
	var pending int64
	f.s.db.Model(&ConnectMeetingOccurrence{}).Where("meeting_id=? AND reminder_at IS NOT NULL", id).Count(&pending)
	if pending != 0 {
		t.Fatalf("%d reminders left after cancel", pending)
	}
	for _, action := range []string{"connect_meeting_occurrence_rescheduled", "connect_meeting_rsvp", "connect_meeting_updated", "connect_meeting_occurrence_cancelled", "connect_meeting_cancelled"} {
		var n int64
		f.s.db.Model(&Activity{}).Where("task_id=? AND action=?", "connect:meeting:"+id, action).Count(&n)
		if n == 0 {
			t.Errorf("no audit %s", action)
		}
	}
}

func icsOf(t *testing.T, f *meetingFixture, id string, c *http.Cookie) string {
	t.Helper()
	st, _, w := req(t, f.s, "GET", f.root+"/meetings/"+id+"/ics", nil, c)
	if st != 200 || !strings.HasPrefix(w.Header().Get("Content-Type"), "text/calendar") {
		t.Fatalf("ics %d %s", st, w.Body.String())
	}
	return w.Body.String()
}

// A series edit reschedules future occurrences in place (same IDs, new
// versions and reminders) and removes the ones the new rule no longer makes.
func TestMeetingSeriesEditReschedulesFutureOccurrences(t *testing.T) {
	f := newMeetingFixture(t)
	start := time.Now().UTC().Add(50 * time.Hour).Truncate(time.Minute)
	created := f.create(f.ownerC, map[string]any{"kind": "recurring", "localStart": start.Format(wallTimeLayout), "recurrence": map[string]any{"frequency": "daily", "interval": 1, "count": 4}})
	id := created["id"].(string)
	before := occurrencesOf(created)
	later := start.Add(90 * time.Minute)
	edited := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1, "localStart": later.Format(wallTimeLayout), "recurrence": map[string]any{"frequency": "daily", "interval": 1, "count": 3}}, f.ownerC)
	after := occurrencesOf(edited)
	if len(after) != 3 || edited["rrule"] != "FREQ=DAILY;INTERVAL=1;COUNT=3" {
		t.Fatalf("edited %v", edited)
	}
	for i, o := range after {
		if o["startAt"] != later.Add(time.Duration(i)*24*time.Hour).Format(time.RFC3339) {
			t.Errorf("occurrence %d at %v", i, o["startAt"])
		}
	}
	// The old wall times are no longer generated: removed, never shown.
	var removed int64
	f.s.db.Model(&ConnectMeetingOccurrence{}).Where("meeting_id=? AND state=?", id, meetingRemoved).Count(&removed)
	if removed != 4 || before[0]["id"] == after[0]["id"] {
		t.Fatalf("removed %d", removed)
	}
	// Same wall time, longer duration: same IDs, new versions.
	longer := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 2, "durationMinutes": 45}, f.ownerC)
	for i, o := range occurrencesOf(longer) {
		if o["id"] != after[i]["id"] || num(o["version"]) != 2 || o["endAt"] != later.Add(time.Duration(i)*24*time.Hour+45*time.Minute).Format(time.RFC3339) {
			t.Errorf("occurrence %d after duration change: %v", i, o)
		}
	}
	// Invitee change: Bob removed, Peer added (needs to answer).
	changed := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 3, "inviteeIds": []string{f.alice, f.peer}}, f.ownerC)
	got := map[string]string{}
	for _, raw := range asList(changed["invitees"]) {
		i := raw.(map[string]any)
		got[i["userId"].(string)] = i["response"].(string)
	}
	if len(got) != 3 || got[f.owner] != "accepted" || got[f.peer] != "needs_action" || got[f.bob] != "" {
		t.Fatalf("invitees %v", got)
	}
}

func TestMeetingRemindersFireOnceAndNeverObsolete(t *testing.T) {
	f := newMeetingFixture(t)
	f.s.opts.PushSender = &matrixPush{}
	push := f.s.opts.PushSender.(*matrixPush)
	aliceDevice := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Alice phone", "pushProvider": "fcm", "pushToken": "alice-push"}, f.aliceC)["id"].(string)
	bobDevice := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Bob phone", "pushProvider": "fcm", "pushToken": "bob-push"}, f.bobC)["id"].(string)
	peerDevice := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Peer phone", "pushProvider": "fcm", "pushToken": "peer-push"}, f.peerC)["id"].(string)
	start := time.Now().UTC().Add(3 * time.Hour).Truncate(time.Minute)
	created := f.create(f.ownerC, map[string]any{"localStart": start.Format(wallTimeLayout), "reminderMinutes": 10})
	id, occurrence := created["id"].(string), occurrencesOf(created)[0]["id"].(string)
	// Bob declines.
	financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/rsvp", map[string]any{"response": "declined", "expectedVersion": 1}, f.bobC)
	if sent, e := f.s.RunMeetingReminders(t.Context(), start.Add(-11*time.Minute)); e != nil || sent != 0 {
		t.Fatalf("early: %d %v", sent, e)
	}
	due := start.Add(-9 * time.Minute)
	if sent, e := f.s.RunMeetingReminders(t.Context(), due); e != nil || sent != 1 {
		t.Fatalf("due: %d %v", sent, e)
	}
	if sent, _ := f.s.RunMeetingReminders(t.Context(), due.Add(time.Minute)); sent != 0 {
		t.Fatalf("reminder fired twice")
	}
	var reminder ConnectMeetingReminder
	if e := f.s.db.First(&reminder, "occurrence_id=?", occurrence).Error; e != nil || reminder.EventID == "" || reminder.Recipients != 2 {
		t.Fatalf("reminder %+v %v", reminder, e)
	}
	var audience []string
	f.s.db.Model(&CommunicationAudience{}).Where("event_id=?", reminder.EventID).Order("user_id").Pluck("user_id", &audience)
	if strings.Join(audience, ",") != strings.Join(sortedIDs(f.owner, f.alice), ",") {
		t.Fatalf("audience %v", audience)
	}
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	if _, e := f.s.RunCommunicationPush(t.Context(), time.Now()); e != nil {
		t.Fatal(e)
	}
	reminded := func(device string) int {
		n := 0
		for _, h := range push.hints(device) {
			if h.EventID == reminder.EventID {
				if nativePushTitle(h) != "Meeting reminder" {
					t.Errorf("title %q", nativePushTitle(h))
				}
				n++
			}
		}
		return n
	}
	if reminded(aliceDevice) != 1 || reminded(bobDevice) != 0 || reminded(peerDevice) != 0 {
		t.Fatalf("pushes alice=%d bob=%d peer=%d", reminded(aliceDevice), reminded(bobDevice), reminded(peerDevice))
	}
	// Center and deep link name the meeting for Alice only.
	center := financeOK(t, f.s, "GET", f.root+"/communication/notifications", nil, f.aliceC)
	found := false
	for _, raw := range asList(center["items"]) {
		item := raw.(map[string]any)
		if item["eventId"] == reminder.EventID {
			found = item["reason"] == "meeting_reminder" && item["meetingId"] == id && item["occurrenceId"] == occurrence
		}
	}
	if !found {
		t.Fatalf("center %v", center["items"])
	}
	target := financeOK(t, f.s, "GET", f.root+"/communication/notifications/"+reminder.EventID+"/target", nil, f.aliceC)
	if target["meetingId"] != id || target["occurrenceId"] != occurrence || target["conversationId"] != f.room {
		t.Fatalf("target %v", target)
	}
	for _, c := range []*http.Cookie{f.bobC, f.peerC} {
		if st, _, _ := req(t, f.s, "GET", f.root+"/communication/notifications/"+reminder.EventID+"/target", nil, c); st != 404 {
			t.Errorf("non-recipient target %d", st)
		}
	}
	// The organizer moves the meeting: the old reminder is obsolete (gone from
	// the center, its link closed) and a new one fires at the new time.
	moved := start.Add(2 * time.Hour)
	financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id+"/occurrences/"+occurrence, map[string]any{"expectedVersion": 1, "localStart": moved.Format(wallTimeLayout)}, f.ownerC)
	if st, _, _ := req(t, f.s, "GET", f.root+"/communication/notifications/"+reminder.EventID+"/target", nil, f.aliceC); st != 404 {
		t.Fatalf("obsolete reminder still opens: %d", st)
	}
	center = financeOK(t, f.s, "GET", f.root+"/communication/notifications", nil, f.aliceC)
	for _, raw := range asList(center["items"]) {
		if raw.(map[string]any)["eventId"] == reminder.EventID {
			t.Fatalf("obsolete reminder listed")
		}
	}
	if sent, _ := f.s.RunMeetingReminders(t.Context(), due); sent != 0 {
		t.Fatalf("old time fired again")
	}
	if sent, _ := f.s.RunMeetingReminders(t.Context(), moved.Add(-9*time.Minute)); sent != 1 {
		t.Fatalf("new time did not fire")
	}
	var count int64
	f.s.db.Model(&ConnectMeetingReminder{}).Where("occurrence_id=?", occurrence).Count(&count)
	if count != 2 {
		t.Fatalf("reminders %d, want one per occurrence version", count)
	}
}

func sortedIDs(ids ...string) []string {
	out := append([]string(nil), ids...)
	for i := range out {
		for j := i + 1; j < len(out); j++ {
			if out[j] < out[i] {
				out[i], out[j] = out[j], out[i]
			}
		}
	}
	return out
}

// QA-036-02: a worker that claimed a reminder loses the race to a reschedule
// or a cancellation committed before it delivers: nothing is sent for the old
// time, and an undelivered push of an obsolete reminder is never sent.
func TestMeetingReminderRacesWithRescheduleAndCancel(t *testing.T) {
	f := newMeetingFixture(t)
	start := time.Now().UTC().Add(3 * time.Hour).Truncate(time.Minute)
	resched := f.create(f.ownerC, map[string]any{"localStart": start.Format(wallTimeLayout), "reminderMinutes": 10})
	cancel := f.create(f.ownerC, map[string]any{"localStart": start.Format(wallTimeLayout), "reminderMinutes": 10})
	moved := start.Add(4 * time.Hour)
	meetingReminderHook = func(occurrence string) {
		switch occurrence {
		case occurrencesOf(resched)[0]["id"]:
			financeOK(t, f.s, "PATCH", f.root+"/meetings/"+resched["id"].(string)+"/occurrences/"+occurrence, map[string]any{"expectedVersion": 1, "localStart": moved.Format(wallTimeLayout)}, f.ownerC)
		case occurrencesOf(cancel)[0]["id"]:
			financeOK(t, f.s, "POST", f.root+"/meetings/"+cancel["id"].(string)+"/cancel", map[string]any{"expectedVersion": 1}, f.ownerC)
		}
	}
	t.Cleanup(func() { meetingReminderHook = nil })
	if sent, e := f.s.RunMeetingReminders(t.Context(), start.Add(-5*time.Minute)); e != nil || sent != 0 {
		t.Fatalf("raced reminders sent=%d err=%v", sent, e)
	}
	meetingReminderHook = nil
	var n int64
	f.s.db.Model(&ConnectMeetingReminder{}).Count(&n)
	if n != 0 {
		t.Fatalf("%d obsolete reminders recorded", n)
	}
	if sent, _ := f.s.RunMeetingReminders(t.Context(), moved.Add(-5*time.Minute)); sent != 1 {
		t.Fatalf("moved meeting not reminded once: %d", sent)
	}
	// An already queued push of a reminder made obsolete before it was sent.
	push := &matrixPush{}
	f.s.opts.PushSender = push
	device := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Alice phone", "pushProvider": "fcm", "pushToken": "alice-push"}, f.aliceC)["id"].(string)
	third := f.create(f.ownerC, map[string]any{"localStart": start.Format(wallTimeLayout), "reminderMinutes": 10})
	if sent, _ := f.s.RunMeetingReminders(t.Context(), start.Add(-5*time.Minute)); sent != 1 {
		t.Fatal("third not reminded")
	}
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	financeOK(t, f.s, "POST", f.root+"/meetings/"+third["id"].(string)+"/cancel", map[string]any{"expectedVersion": 1}, f.ownerC)
	if _, e := f.s.RunCommunicationPush(t.Context(), time.Now()); e != nil {
		t.Fatal(e)
	}
	var reminder ConnectMeetingReminder
	f.s.db.First(&reminder, "meeting_id=?", third["id"])
	for _, h := range push.hints(device) {
		if h.EventID == reminder.EventID {
			t.Fatalf("obsolete reminder pushed")
		}
	}
	var outcome CommunicationPush
	if e := f.s.db.First(&outcome, "event_id=? AND device_id=?", reminder.EventID, device).Error; e != nil || outcome.Outcome != pushOutcomeSuperseded {
		t.Fatalf("obsolete push outcome %q %v", outcome.Outcome, e)
	}
}

// Concurrent workers deliver each due reminder exactly once.
func TestMeetingRemindersConcurrentWorkersExactlyOnce(t *testing.T) {
	f := newMeetingFixture(t)
	start := time.Now().UTC().Add(3 * time.Hour).Truncate(time.Minute)
	for i := 0; i < 6; i++ {
		f.create(f.ownerC, map[string]any{"localStart": start.Add(time.Duration(i) * time.Minute).Format(wallTimeLayout), "reminderMinutes": 10})
	}
	var wg sync.WaitGroup
	for w := 0; w < 4; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for round := 0; round < 3; round++ {
				_, _ = f.s.RunMeetingReminders(t.Context(), start.Add(-time.Minute))
			}
		}()
	}
	wg.Wait()
	var reminders, events int64
	f.s.db.Model(&ConnectMeetingReminder{}).Count(&reminders)
	f.s.db.Model(&CommunicationEvent{}).Where("kind=?", eventMeetingReminder).Count(&events)
	if reminders != 6 || events != 6 {
		t.Fatalf("reminders=%d events=%d, want 6 each", reminders, events)
	}
}

// Delivery follows the room at the moment of the reminder: someone removed
// from the room, or who left, is not reminded; DND holds back the push only.
func TestMeetingReminderFollowsMembershipAndDND(t *testing.T) {
	f := newMeetingFixture(t)
	push := &matrixPush{}
	f.s.opts.PushSender = push
	device := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Alice phone", "pushProvider": "fcm", "pushToken": "alice-push"}, f.aliceC)["id"].(string)
	start := time.Now().UTC().Add(3 * time.Hour).Truncate(time.Minute)
	created := f.create(f.ownerC, map[string]any{"localStart": start.Format(wallTimeLayout), "reminderMinutes": 10})
	// Bob leaves the room after being invited.
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/leave", map[string]any{}, f.bobC)
	financeOK(t, f.s, "PUT", f.root+"/communication/notifications/dnd", map[string]any{"enabled": true}, f.aliceC)
	if sent, e := f.s.RunMeetingReminders(t.Context(), start.Add(-5*time.Minute)); sent != 1 || e != nil {
		t.Fatalf("sent %d %v", sent, e)
	}
	var reminder ConnectMeetingReminder
	f.s.db.First(&reminder, "meeting_id=?", created["id"])
	var audience []string
	f.s.db.Model(&CommunicationAudience{}).Where("event_id=?", reminder.EventID).Pluck("user_id", &audience)
	if strings.Join(sortedIDs(audience...), ",") != strings.Join(sortedIDs(f.owner, f.alice), ",") {
		t.Fatalf("audience %v (Bob left the room)", audience)
	}
	_, _ = f.s.RunCommunicationOutbox(t.Context(), 100)
	_, _ = f.s.RunCommunicationPush(t.Context(), time.Now())
	if len(push.hints(device)) != 0 {
		t.Fatalf("DND push sent")
	}
	var p CommunicationPush
	if e := f.s.db.First(&p, "event_id=? AND device_id=?", reminder.EventID, device).Error; e != nil || p.Outcome != pushOutcomeDND {
		t.Fatalf("push outcome %q %v", p.Outcome, e)
	}
	center := financeOK(t, f.s, "GET", f.root+"/communication/notifications", nil, f.aliceC)
	var remindersInCenter int
	for _, item := range asList(center["items"]) {
		if notification, ok := item.(map[string]any); ok && notification["eventId"] == reminder.EventID && notification["kind"] == eventMeetingReminder {
			remindersInCenter++
		}
	}
	if remindersInCenter != 1 {
		t.Fatalf("expected one reminder in the notification center under DND: %v", center["items"])
	}
	if st, _, _ := req(t, f.s, "GET", f.root+"/meetings/"+created["id"].(string), nil, f.bobC); st != 404 {
		t.Fatalf("left member reads the meeting: %d", st)
	}
	list := financeOK(t, f.s, "GET", f.root+"/meetings?from="+start.Format("2006-01-02")+"&to="+start.Format("2006-01-02")+"&timeZone=UTC", nil, f.bobC)
	if len(occurrencesOf(list)) != 0 {
		t.Fatalf("left member's calendar lists the meeting")
	}
}

// Join goes through the startMeetingCall seam: one call per occurrence,
// joined by later starts, never for a cancelled occurrence or outside the
// join window, never for someone not invited.
func TestMeetingStartAndJoinThroughSeam(t *testing.T) {
	f := newMeetingFixture(t)
	soon := f.create(f.ownerC, map[string]any{"localStart": wallIn(5*time.Minute, "UTC")})
	later := f.create(f.ownerC, map[string]any{"localStart": wallIn(3*time.Hour, "UTC")})
	path := func(m map[string]any) string { return f.root + "/meetings/" + m["id"].(string) + "/start" }
	body := func(m map[string]any) map[string]any {
		return map[string]any{"occurrenceId": occurrencesOf(m)[0]["id"], "callKind": "video"}
	}
	if st, _, _ := req(t, f.s, "POST", path(soon), body(soon), f.aliceC); st != 503 {
		t.Fatalf("unconfigured calls: %d", st)
	}
	configureTestLiveKit(f.s, "https://livekit.invalid")
	started := financeOK(t, f.s, "POST", path(soon), body(soon), f.aliceC)
	callID := started["callId"].(string)
	var call CommunicationCall
	if e := f.s.db.First(&call, "id=?", callID).Error; e != nil || call.ConversationID != f.room || call.State != "active" || call.CreatedBy != f.alice || call.Kind != "video" {
		t.Fatalf("call %+v %v", call, e)
	}
	var events int64
	f.s.db.Model(&CommunicationEvent{}).Where("call_id=? AND kind=?", callID, eventCallStateChanged).Count(&events)
	if events != 1 {
		t.Fatalf("call state events %d", events)
	}
	incoming := financeOK(t, f.s, "GET", f.root+"/calls/incoming", nil, f.bobC)
	if len(asList(incoming["calls"])) != 0 {
		t.Fatalf("scheduled meeting call rang as an ordinary call: %v", incoming)
	}
	if joined := financeOK(t, f.s, "POST", path(soon), body(soon), f.ownerC); joined["callId"] != callID {
		t.Fatalf("second start made another call")
	}
	if st, b, _ := req(t, f.s, "POST", path(later), body(later), f.aliceC); st != 409 || b["error"].(map[string]any)["code"] != "meeting_not_open" {
		t.Fatalf("outside window: %d %v", st, b)
	}
	if st, _, _ := req(t, f.s, "POST", path(soon), body(soon), f.peerC); st != 403 {
		t.Fatalf("uninvited start: %d", st)
	}
	financeOK(t, f.s, "POST", f.root+"/meetings/"+soon["id"].(string)+"/cancel", map[string]any{"expectedVersion": 1, "occurrenceId": occurrencesOf(soon)[0]["id"]}, f.ownerC)
	if st, b, _ := req(t, f.s, "POST", path(soon), body(soon), f.aliceC); st != 409 || b["error"].(map[string]any)["code"] != "meeting_cancelled" {
		t.Fatalf("cancelled occurrence join: %d %v", st, b)
	}
	// The occurrence keeps its calendar state whatever the call does: after the
	// call ends, a new start makes a new call.
	again := f.create(f.ownerC, map[string]any{"localStart": wallIn(5*time.Minute, "UTC")})
	first := financeOK(t, f.s, "POST", path(again), body(again), f.ownerC)["callId"]
	f.s.db.Model(&CommunicationCall{}).Where("id=?", first).Update("state", "ended")
	if second := financeOK(t, f.s, "POST", path(again), body(again), f.ownerC)["callId"]; second == first {
		t.Fatalf("ended call returned again")
	}
	// Instant meeting: created and started in one request, idempotently (once
	// the other meeting's call ended: its call is not the instant meeting's).
	f.s.db.Model(&CommunicationCall{}).Where("conversation_id=? AND state=?", f.room, "active").Update("state", "ended")
	instant := map[string]any{"conversationId": f.room, "retryKey": "instant-1", "title": "Quick sync", "kind": "instant", "timeZone": "Asia/Kolkata", "durationMinutes": 30, "inviteeIds": []string{f.alice}, "callKind": "audio"}
	made := financeOK(t, f.s, "POST", f.root+"/meetings", instant, f.ownerC)
	again2 := financeOK(t, f.s, "POST", f.root+"/meetings", instant, f.ownerC)
	if made["callId"] == nil || made["callId"] == "" || made["id"] != again2["id"] || made["callId"] != again2["callId"] || made["reminderMinutes"] != float64(-1) {
		t.Fatalf("instant %v / %v", made, again2)
	}
	center := financeOK(t, f.s, "GET", f.root+"/communication/notifications", nil, f.aliceC)
	found := false
	for _, raw := range asList(center["items"]) {
		item := raw.(map[string]any)
		if item["reason"] == reasonMeetingInvitation && item["meetingId"] == made["id"] {
			found = item["occurrenceId"] == occurrencesOf(made)[0]["id"]
		}
	}
	if !found {
		t.Fatalf("instant meeting did not deliver an invitation: %v", center)
	}
	incoming = financeOK(t, f.s, "GET", f.root+"/calls/incoming", nil, f.aliceC)
	if len(asList(incoming["calls"])) != 0 {
		t.Fatalf("instant meeting call rang as an ordinary call: %v", incoming)
	}
}

// One date carries everybody's answers when it is asked for by name: the
// answer for the date, else the one for the series.
func TestMeetingAnswersOfOneDate(t *testing.T) {
	f := newMeetingFixture(t)
	created := f.create(f.ownerC, map[string]any{"kind": "recurring", "localStart": wallIn(26*time.Hour, "UTC"), "recurrence": map[string]any{"frequency": "daily", "interval": 1, "count": 2}})
	path := f.root + "/meetings/" + created["id"].(string)
	second := occurrencesOf(created)[1]["id"].(string)
	financeOK(t, f.s, "POST", path+"/rsvp", map[string]any{"response": "accepted", "expectedVersion": 1}, f.aliceC)
	financeOK(t, f.s, "POST", path+"/rsvp", map[string]any{"response": "declined", "occurrenceId": second, "expectedVersion": 1}, f.aliceC)
	rows := occurrencesOf(financeOK(t, f.s, "GET", path+"?occurrenceId="+second, nil, f.bobC))
	if rows[0]["answers"] != nil {
		t.Fatalf("another date carries answers: %v", rows[0])
	}
	got := map[string]any{}
	for _, raw := range asList(rows[1]["answers"]) {
		answer := raw.(map[string]any)
		got[answer["userId"].(string)] = answer["response"]
	}
	if len(got) != 3 || got[f.owner] != "accepted" || got[f.alice] != "declined" || got[f.bob] != "needs_action" {
		t.Fatalf("answers %v", got)
	}
	// The other date shows the series answer; an unknown date and an old
	// client change nothing.
	first := occurrencesOf(financeOK(t, f.s, "GET", path+"?occurrenceId="+rows[0]["id"].(string), nil, f.peerC))
	for _, raw := range asList(first[0]["answers"]) {
		if answer := raw.(map[string]any); answer["userId"] == f.alice && answer["response"] != "accepted" {
			t.Fatalf("series answer %v", answer)
		}
	}
	for _, query := range []string{"", "?occurrenceId=occ_nope"} {
		for _, row := range occurrencesOf(financeOK(t, f.s, "GET", path+query, nil, f.bobC)) {
			if row["answers"] != nil {
				t.Fatalf("answers for %q: %v", query, row)
			}
		}
	}
}

func TestMeetingICSDocument(t *testing.T) {
	stamp := time.Date(2027, 2, 1, 12, 0, 0, 0, time.UTC)
	m := ConnectMeeting{ID: "mtg_ics", TimeZone: "America/New_York", LocalStart: "2027-03-08T09:00", DurationMinutes: 45, RRule: "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;COUNT=3", Recurrence: `{"frequency":"weekly","interval":1,"byDay":["MO"],"count":3}`,
		Title: "Planning; budget, Q1 \\ review " + strings.Repeat("é", 40), Description: "Line one\nLine two", State: meetingScheduled, Sequence: 5}
	ny, _ := time.LoadLocation("America/New_York")
	occ := []ConnectMeetingOccurrence{
		{RecurrenceLocal: "2027-03-08T09:00", LocalStart: "2027-03-08T09:00", TimeZone: "America/New_York", StartAt: time.Date(2027, 3, 8, 9, 0, 0, 0, ny), EndAt: time.Date(2027, 3, 8, 9, 45, 0, 0, ny), State: meetingScheduled},
		{RecurrenceLocal: "2027-03-15T09:00", LocalStart: "2027-03-15T11:00", TimeZone: "America/New_York", StartAt: time.Date(2027, 3, 15, 11, 0, 0, 0, ny), EndAt: time.Date(2027, 3, 15, 12, 0, 0, 0, ny), State: meetingScheduled, Overridden: true},
		{RecurrenceLocal: "2027-03-22T09:00", LocalStart: "2027-03-22T09:00", TimeZone: "America/New_York", StartAt: time.Date(2027, 3, 22, 9, 0, 0, 0, ny), EndAt: time.Date(2027, 3, 22, 9, 45, 0, 0, ny), State: meetingCancelled},
	}
	doc, e := meetingCalendar([]meetingSeries{{Meeting: m, Occurrences: occ}}, stamp)
	if e != nil {
		t.Fatal(e)
	}
	for _, line := range strings.Split(strings.TrimSuffix(doc, "\r\n"), "\r\n") {
		if len(line) > 75 {
			t.Errorf("line longer than 75 octets: %q", line)
		}
	}
	if strings.Contains(strings.ReplaceAll(doc, "\r\n", ""), "\n") {
		t.Fatal("bare LF in ICS")
	}
	unfolded := strings.ReplaceAll(doc, "\r\n ", "")
	for _, want := range []string{
		"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Schach//Connect Meetings//EN\r\n",
		"BEGIN:VTIMEZONE\r\nTZID:America/New_York\r\n",
		// The spring-forward observance inside the series: local 02:00 EST.
		"BEGIN:DAYLIGHT\r\nDTSTART:20270314T020000\r\nTZOFFSETFROM:-0500\r\nTZOFFSETTO:-0400\r\nTZNAME:EDT\r\nEND:DAYLIGHT",
		"UID:mtg_ics@schach.connect\r\nDTSTAMP:20270201T120000Z\r\nSEQUENCE:5\r\n",
		"DTSTART;TZID=America/New_York:20270308T090000\r\nDURATION:PT45M\r\nRRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;COUNT=3\r\n",
		"EXDATE;TZID=America/New_York:20270322T090000\r\n",
		"RECURRENCE-ID;TZID=America/New_York:20270315T090000\r\nDTSTART;TZID=America/New_York:20270315T110000\r\nDURATION:PT60M\r\n",
		"SUMMARY:Planning\\; budget\\, Q1 \\\\ review ",
		"DESCRIPTION:Line one\\nLine two",
		"END:VCALENDAR\r\n",
	} {
		if !strings.Contains(unfolded, want) {
			t.Errorf("missing %q in\n%s", want, doc)
		}
	}
	if strings.Count(unfolded, "BEGIN:VEVENT") != 2 || strings.Contains(unfolded, "mailto:") {
		t.Errorf("events or addresses:\n%s", doc)
	}
	ist, _ := meetingCalendar([]meetingSeries{{Meeting: ConnectMeeting{ID: "x", TimeZone: "Asia/Kolkata", LocalStart: "2027-03-03T19:30", DurationMinutes: 30, Title: "IST", State: meetingCancelled},
		Occurrences: []ConnectMeetingOccurrence{{RecurrenceLocal: "2027-03-03T19:30", LocalStart: "2027-03-03T19:30", TimeZone: "Asia/Kolkata", StartAt: time.Date(2027, 3, 3, 14, 0, 0, 0, time.UTC), EndAt: time.Date(2027, 3, 3, 14, 30, 0, 0, time.UTC), State: meetingCancelled}}}}, stamp)
	if !strings.Contains(ist, "TZOFFSETFROM:+0530\r\nTZOFFSETTO:+0530\r\nTZNAME:IST") || !strings.Contains(ist, "STATUS:CANCELLED") || strings.Contains(ist, "RRULE") {
		t.Errorf("IST single cancelled:\n%s", ist)
	}
	_ = fmt.Sprintf
}
