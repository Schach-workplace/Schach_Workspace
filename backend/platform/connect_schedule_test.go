package platform

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

// T027.01–02: scheduled send, leased dispatch and cancel/edit races.

type scheduleFixture struct {
	t                      *testing.T
	s                      *Server
	cid                    string
	founder, alice, bob    string
	founderC, aliceC, bobC *http.Cookie
	room                   string
}

// newScheduleFixture: the founder owns a private group with Alice and Bob.
func newScheduleFixture(t *testing.T) *scheduleFixture {
	t.Helper()
	s, _ := testServer(t)
	f := &scheduleFixture{t: t, s: s}
	f.founderC = login(t, s, "founder@example.com")
	f.cid = firstCompany(t, s, f.founderC)
	f.founder = me(t, s, f.founderC)
	f.alice = addPerson(t, s, f.founderC, f.cid, "alice@example.com", "member")
	f.bob = addPerson(t, s, f.founderC, f.cid, "bob@example.com", "member")
	f.aliceC, f.bobC = login(t, s, "alice@example.com"), login(t, s, "bob@example.com")
	f.room = newConversation(t, s, f.founderC, f.cid, []string{f.founder, f.alice, f.bob}, "group")
	return f
}

func (f *scheduleFixture) root() string { return "/api/companies/" + f.cid }

// localIn is the wall time of at in zone, as a client sends it.
func localIn(t *testing.T, at time.Time, zone string) string {
	t.Helper()
	loc, e := time.LoadLocation(zone)
	if e != nil {
		t.Fatal(e)
	}
	return at.In(loc).Format("2006-01-02T15:04")
}

// schedule creates a schedule for Alice (or c) in room, lead after now, in zone.
func (f *scheduleFixture) schedule(c *http.Cookie, room, key, body string, lead time.Duration, zone string) map[string]any {
	f.t.Helper()
	// Rounded up to the minute, so the lead is never shorter than asked.
	at := time.Now().UTC().Add(lead).Truncate(time.Minute).Add(time.Minute)
	b := financeOK(f.t, f.s, "POST", f.root()+"/conversations/"+room+"/scheduled-messages", map[string]any{"clientMessageId": key, "body": body, "localTime": localIn(f.t, at, zone), "timeZone": zone}, c)
	return b["scheduledMessage"].(map[string]any)
}

func (f *scheduleFixture) row(id string) ConnectScheduledMessage {
	f.t.Helper()
	var row ConnectScheduledMessage
	if e := f.s.db.First(&row, "id = ?", id).Error; e != nil {
		f.t.Fatal(e)
	}
	return row
}

func (f *scheduleFixture) run(at time.Time) int {
	f.t.Helper()
	n, e := f.s.RunScheduledMessages(f.t.Context(), at, 100)
	if e != nil {
		f.t.Fatal(e)
	}
	return n
}

// messagesWith counts messages in room whose body is body.
func (f *scheduleFixture) messagesWith(room, body string) int64 {
	f.t.Helper()
	var n int64
	f.s.db.Model(&Message{}).Where("company_id = ? AND conversation_id = ? AND body = ?", f.cid, room, body).Count(&n)
	return n
}

func (f *scheduleFixture) audits(subject, action string) int64 {
	f.t.Helper()
	var n int64
	f.s.db.Model(&Activity{}).Where("company_id = ? AND task_id = ? AND action = ?", f.cid, "connect:"+subject, action).Count(&n)
	return n
}

func TestResolveScheduleTimeZonesAndDST(t *testing.T) {
	cases := []struct {
		name, local, zone, chosen, want, code string
	}{
		{"IST has no DST", "2027-03-14T09:00", "Asia/Kolkata", "", "2027-03-14T03:30:00Z", ""},
		{"UTC", "2027-01-01T00:00", "UTC", "", "2027-01-01T00:00:00Z", ""},
		{"New York winter", "2027-01-15T09:00", "America/New_York", "", "2027-01-15T14:00:00Z", ""},
		{"New York summer", "2027-07-15T09:00", "America/New_York", "", "2027-07-15T13:00:00Z", ""},
		{"spring-forward gap", "2027-03-14T02:30", "America/New_York", "", "", "schedule_time_gap"},
		{"just after the gap", "2027-03-14T03:00", "America/New_York", "", "2027-03-14T07:00:00Z", ""},
		{"fall-back repeated hour needs a choice", "2027-11-07T01:30", "America/New_York", "", "", "schedule_time_ambiguous"},
		{"first 01:30 (EDT)", "2027-11-07T01:30", "America/New_York", "2027-11-07T05:30:00Z", "2027-11-07T05:30:00Z", ""},
		{"second 01:30 (EST)", "2027-11-07T01:30", "America/New_York", "2027-11-07T06:30:00Z", "2027-11-07T06:30:00Z", ""},
		{"chosen instant with offset", "2027-11-07T01:30", "America/New_York", "2027-11-07T01:30:00-05:00", "2027-11-07T06:30:00Z", ""},
		{"chosen not that local time", "2027-11-07T01:30", "America/New_York", "2027-11-07T07:30:00Z", "", "schedule_time_mismatch"},
		{"London BST gap", "2027-03-28T01:30", "Europe/London", "", "", "schedule_time_gap"},
		{"London BST", "2027-06-01T12:00", "Europe/London", "", "2027-06-01T11:00:00Z", ""},
		{"Lord Howe 30-minute DST", "2027-10-03T02:15", "Australia/Lord_Howe", "", "", "schedule_time_gap"},
		{"Nepal +05:45", "2027-05-01T10:00", "Asia/Kathmandu", "", "2027-05-01T04:15:00Z", ""},
		{"unknown zone", "2027-05-01T10:00", "Mars/Olympus", "", "", "validation"},
		{"Local is not an IANA zone", "2027-05-01T10:00", "Local", "", "", "validation"},
		{"bad local time", "2027-05-01 10:00", "UTC", "", "", "validation"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, e := resolveScheduleTime(c.local, c.zone, c.chosen)
			if c.code != "" {
				api, ok := e.(*apiError)
				if !ok || api.Code != c.code {
					t.Fatalf("got %v %v, want %s", got, e, c.code)
				}
				return
			}
			if e != nil || got.Format(time.RFC3339) != c.want || got.Location() != time.UTC {
				t.Fatalf("got %v %v, want %s", got, e, c.want)
			}
		})
	}
}

func TestScheduledSendPostsOnceAtTheIntendedInstant(t *testing.T) {
	f := newScheduleFixture(t)
	row := f.schedule(f.aliceC, f.room, "sched-1", "**Standup** notes", 2*time.Hour, "Asia/Kolkata")
	id := row["id"].(string)
	sendAt, _ := time.Parse(time.RFC3339Nano, row["sendAt"].(string))
	if row["status"] != "scheduled" || row["timeZone"] != "Asia/Kolkata" || row["localTime"] != localIn(t, sendAt, "Asia/Kolkata") || sendAt.Location().String() != "UTC" {
		t.Fatalf("scheduled row %v", row)
	}
	// Nobody else sees a scheduled message: not in the room, not in a list.
	if n := f.messagesWith(f.room, "**Standup** notes"); n != 0 {
		t.Fatal("posted early")
	}
	b := financeOK(t, f.s, "GET", f.root()+"/connect/v2/scheduled-messages", nil, f.bobC)
	if len(b["scheduledMessages"].([]any)) != 0 {
		t.Fatal("another member lists Alice's schedule")
	}
	if st, _, _ := req(t, f.s, "POST", f.root()+"/connect/v2/scheduled-messages/"+id+"/cancel", map[string]any{"expectedVersion": 1}, f.bobC); st != 404 {
		t.Fatalf("another member cancelled Alice's schedule: %d", st)
	}
	// One second before the instant nothing is sent; at the instant once.
	if n := f.run(sendAt.Add(-time.Second)); n != 0 {
		t.Fatal("dispatched before the instant")
	}
	if n := f.run(sendAt); n != 1 {
		t.Fatalf("dispatch at the instant posted %d", n)
	}
	for i := 0; i < 3; i++ {
		if n := f.run(sendAt.Add(time.Duration(i+1) * time.Minute)); n != 0 {
			t.Fatal("dispatched again")
		}
	}
	if n := f.messagesWith(f.room, "**Standup** notes"); n != 1 {
		t.Fatalf("%d copies", n)
	}
	sent := f.row(id)
	if sent.Status != scheduleSent || sent.MessageID == "" || sent.Body != "" || sent.FinishedAt == nil {
		t.Fatalf("sent row %+v", sent)
	}
	// Indistinguishable from a normal send: same client ID, payload hash and
	// author; Bob reads it like any message.
	var m Message
	if e := f.s.db.First(&m, "id = ?", sent.MessageID).Error; e != nil {
		t.Fatal(e)
	}
	normal := SendMessageInput{MentionIDs: []string{}, MediaIDs: []string{}, ClientMessageID: "sched-1", Body: "**Standup** notes"}
	if m.SenderID != f.alice || m.ClientMessageID != "sched-1" || m.RequestHash != payloadHash(normal) {
		t.Fatalf("message %+v", m)
	}
	_, seen := (&membershipFixture{t: t, s: f.s, cid: f.cid}).visible(f.bobC, f.room)
	if !seen[m.ID] {
		t.Fatal("Bob cannot read the dispatched message")
	}
	// A retry of the same send from a client that queued it is the same message.
	st, retry, _ := req(t, f.s, "POST", f.root()+"/conversations/"+f.room+"/messages", map[string]any{"clientMessageId": "sched-1", "body": "**Standup** notes"}, f.aliceC)
	if st != 200 || retry["message"].(map[string]any)["id"] != m.ID {
		t.Fatalf("retry %d %v", st, retry)
	}
	if f.audits("scheduled:"+id, "scheduled_message_created") != 1 || f.audits("scheduled:"+id, "scheduled_message_sent") != 1 {
		t.Fatal("audit rows missing")
	}
	// The default list hides the sent row; include=finished shows it.
	b = financeOK(t, f.s, "GET", f.root()+"/connect/v2/scheduled-messages", nil, f.aliceC)
	if len(b["scheduledMessages"].([]any)) != 0 {
		t.Fatal("sent row still pending")
	}
	b = financeOK(t, f.s, "GET", f.root()+"/connect/v2/scheduled-messages?include=finished", nil, f.aliceC)
	if rows := b["scheduledMessages"].([]any); len(rows) != 1 || rows[0].(map[string]any)["messageId"] != m.ID {
		t.Fatalf("finished list %v", rows)
	}
}

func TestScheduledSendValidation(t *testing.T) {
	f := newScheduleFixture(t)
	path := f.root() + "/conversations/" + f.room + "/scheduled-messages"
	soon := localIn(t, time.Now().UTC().Add(20*time.Second), "UTC")
	later := localIn(t, time.Now().UTC().Add(3*time.Hour), "UTC")
	cases := []struct {
		name string
		body map[string]any
		want int
	}{
		{"too soon", map[string]any{"clientMessageId": "v1", "body": "x", "localTime": soon, "timeZone": "UTC"}, 422},
		{"past", map[string]any{"clientMessageId": "v2", "body": "x", "localTime": "2020-01-01T10:00", "timeZone": "UTC"}, 422},
		{"over a year", map[string]any{"clientMessageId": "v3", "body": "x", "localTime": localIn(t, time.Now().Add(400*24*time.Hour), "UTC"), "timeZone": "UTC"}, 422},
		{"attachments", map[string]any{"clientMessageId": "v4", "body": "x", "localTime": later, "timeZone": "UTC", "mediaIds": []string{"med_x"}}, 422},
		{"empty body", map[string]any{"clientMessageId": "v5", "body": " ", "localTime": later, "timeZone": "UTC"}, 422},
		{"no zone", map[string]any{"clientMessageId": "v6", "body": "x", "localTime": later}, 422},
		{"no client id", map[string]any{"body": "x", "localTime": later, "timeZone": "UTC"}, 422},
		{"mention outsider", map[string]any{"clientMessageId": "v7", "body": "x", "localTime": later, "timeZone": "UTC", "mentionIds": []string{"usr_nobody"}}, 422},
		{"everyone needs a manager", map[string]any{"clientMessageId": "v8", "body": "x", "localTime": later, "timeZone": "UTC", "mentionAll": true}, 403},
		{"reply to unknown", map[string]any{"clientMessageId": "v9", "body": "x", "localTime": later, "timeZone": "UTC", "replyToId": "msg_unknown"}, 404},
	}
	for _, c := range cases {
		if st, _, w := req(t, f.s, "POST", path, c.body, f.aliceC); st != c.want {
			t.Errorf("%s: %d, want %d: %s", c.name, st, c.want, w.Body.String())
		}
	}
	// Retry identity: the same request returns the same row; a different
	// payload under the same client ID is a conflict.
	body := map[string]any{"clientMessageId": "same", "body": "Hello", "localTime": later, "timeZone": "UTC"}
	a := financeOK(t, f.s, "POST", path, body, f.aliceC)["scheduledMessage"].(map[string]any)
	b := financeOK(t, f.s, "POST", path, body, f.aliceC)["scheduledMessage"].(map[string]any)
	if a["id"] != b["id"] {
		t.Fatal("retry created a second schedule")
	}
	body["body"] = "Changed"
	if st, _, _ := req(t, f.s, "POST", path, body, f.aliceC); st != 409 {
		t.Fatalf("conflicting reuse %d", st)
	}
	// A client ID already used by a sent message cannot be scheduled.
	sendMessage(t, f.s, f.aliceC, f.cid, f.room, "used", "Sent now")
	if st, _, _ := req(t, f.s, "POST", path, map[string]any{"clientMessageId": "used", "body": "Later", "localTime": later, "timeZone": "UTC"}, f.aliceC); st != 409 {
		t.Fatalf("reused sent client ID %d", st)
	}
	// Outsiders get the room's not_found; a viewer may not schedule.
	outsider := addPerson(t, f.s, f.founderC, f.cid, "outsider@example.com", "member")
	_ = outsider
	if st, _, _ := req(t, f.s, "POST", path, map[string]any{"clientMessageId": "o", "body": "x", "localTime": later, "timeZone": "UTC"}, login(t, f.s, "outsider@example.com")); st != 404 {
		t.Fatalf("outsider %d", st)
	}
}

// Two workers race on many due schedules, repeatedly: every schedule posts
// exactly once (QA-027-01, E011 "run worker twice").
func TestScheduledDispatchExactlyOnceWithConcurrentWorkers(t *testing.T) {
	f := newScheduleFixture(t)
	ids := []string{}
	var latest time.Time
	for i := 0; i < 12; i++ {
		row := f.schedule(f.aliceC, f.room, fmt.Sprintf("race-%d", i), fmt.Sprintf("Race %d", i), time.Duration(2+i)*time.Minute, "Asia/Kolkata")
		ids = append(ids, row["id"].(string))
		at, _ := time.Parse(time.RFC3339Nano, row["sendAt"].(string))
		if at.After(latest) {
			latest = at
		}
	}
	var wg sync.WaitGroup
	var mu sync.Mutex
	total := 0
	for w := 0; w < 4; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for round := 0; round < 5; round++ {
				n, _ := f.s.RunScheduledMessages(context.Background(), latest.Add(time.Second), 3)
				mu.Lock()
				total += n
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	// Drain anything a busy database pushed back.
	for i := 0; i < 20 && total < len(ids); i++ {
		total += f.run(latest.Add(time.Duration(i+2) * time.Minute))
	}
	if total != len(ids) {
		t.Fatalf("workers reported %d posts for %d schedules", total, len(ids))
	}
	for i, id := range ids {
		if n := f.messagesWith(f.room, fmt.Sprintf("Race %d", i)); n != 1 {
			t.Fatalf("schedule %d posted %d times", i, n)
		}
		if row := f.row(id); row.Status != scheduleSent {
			t.Fatalf("schedule %d %s", i, row.Status)
		}
	}
}

// A worker whose lease expired (it stalled) cannot post after another
// worker took the row over, and a stale token never posts.
func TestScheduledDispatchStaleLeaseNeverPosts(t *testing.T) {
	f := newScheduleFixture(t)
	row := f.schedule(f.aliceC, f.room, "lease", "Lease test", 5*time.Minute, "UTC")
	id := row["id"].(string)
	at := f.row(id).SendAt
	// Worker A claims, then stalls past its lease.
	stale, until := "lease_stale", at.Add(-time.Second)
	f.s.db.Model(&ConnectScheduledMessage{}).Where("id = ?", id).Updates(map[string]any{"lease_token": stale, "lease_until": until, "attempts": 1})
	// Worker B takes over after the lease expired and posts.
	if n := f.run(at.Add(time.Second)); n != 1 {
		t.Fatalf("takeover posted %d", n)
	}
	// Worker A wakes up with its stale token.
	if ok, e := f.s.dispatchScheduledMessage(t.Context(), id, stale, at.Add(2*time.Second)); ok || e != nil {
		t.Fatalf("stale lease dispatched: %v %v", ok, e)
	}
	if n := f.messagesWith(f.room, "Lease test"); n != 1 {
		t.Fatalf("%d copies", n)
	}
	// A live lease held by another worker is not stolen.
	row2 := f.schedule(f.aliceC, f.room, "lease2", "Lease two", 5*time.Minute, "UTC")
	at2 := f.row(row2["id"].(string)).SendAt
	live := at2.Add(time.Minute)
	f.s.db.Model(&ConnectScheduledMessage{}).Where("id = ?", row2["id"]).Updates(map[string]any{"lease_token": "lease_live", "lease_until": live})
	if n := f.run(at2.Add(time.Second)); n != 0 {
		t.Fatal("live lease stolen")
	}
	if ok, _ := f.s.dispatchScheduledMessage(t.Context(), row2["id"].(string), "lease_live", at2.Add(time.Second)); !ok {
		t.Fatal("lease holder could not post")
	}
}

func TestScheduledCancelAndEditRaceWithDispatch(t *testing.T) {
	f := newScheduleFixture(t)
	path := func(id string) string { return f.root() + "/conversations/" + f.room + "/scheduled-messages/" + id }
	cancel := func(id string, version int64) (int, map[string]any) {
		st, b, _ := req(t, f.s, "POST", f.root()+"/connect/v2/scheduled-messages/"+id+"/cancel", map[string]any{"expectedVersion": version}, f.aliceC)
		return st, b
	}

	// Cancel before the instant: nothing is ever posted.
	a := f.schedule(f.aliceC, f.room, "c1", "Cancelled one", 10*time.Minute, "UTC")
	aID := a["id"].(string)
	if st, b := cancel(aID, 1); st != 200 || b["scheduledMessage"].(map[string]any)["status"] != "cancelled" {
		t.Fatalf("cancel %d %v", st, b)
	}
	f.run(f.row(aID).SendAt.Add(time.Minute))
	if f.messagesWith(f.room, "Cancelled one") != 0 || f.audits("scheduled:"+aID, "scheduled_message_cancelled") != 1 {
		t.Fatal("cancelled schedule posted or was not audited")
	}
	if f.row(aID).Body != "" {
		t.Fatal("cancelled row keeps its text")
	}

	// Edit once (E011 step 2), then dispatch: the edited text posts once.
	b := f.schedule(f.aliceC, f.room, "e1", "Draft text", 10*time.Minute, "UTC")
	bID := b["id"].(string)
	edited := financeOK(t, f.s, "PATCH", path(bID), map[string]any{"expectedVersion": 1, "body": "Approved text"}, f.aliceC)["scheduledMessage"].(map[string]any)
	if edited["version"] != float64(2) || edited["body"] != "Approved text" {
		t.Fatalf("edit %v", edited)
	}
	// A stale editor loses with version_conflict and gets the current row.
	st, conflictBody, _ := req(t, f.s, "PATCH", path(bID), map[string]any{"expectedVersion": 1, "body": "Stale"}, f.aliceC)
	if st != 409 || conflictBody["error"].(map[string]any)["code"] != "version_conflict" || conflictBody["scheduledMessage"].(map[string]any)["version"] != float64(2) {
		t.Fatalf("stale edit %d %v", st, conflictBody)
	}
	if st, _ := cancel(bID, 1); st != 409 {
		t.Fatalf("stale cancel %d", st)
	}
	f.run(f.row(bID).SendAt)
	if f.messagesWith(f.room, "Approved text") != 1 || f.messagesWith(f.room, "Draft text") != 0 {
		t.Fatal("dispatch did not post the approved text once")
	}
	// Cancel and edit after the dispatch report it was already sent.
	st, lost := cancel(bID, 2)
	if st != 409 || lost["error"].(map[string]any)["code"] != "scheduled_already_sent" || lost["scheduledMessage"].(map[string]any)["messageId"] == "" {
		t.Fatalf("cancel after send %d %v", st, lost)
	}
	st, lost, _ = req(t, f.s, "PATCH", path(bID), map[string]any{"expectedVersion": 3, "body": "Too late"}, f.aliceC)
	if st != 409 || lost["error"].(map[string]any)["code"] != "scheduled_already_sent" {
		t.Fatalf("edit after send %d %v", st, lost)
	}

	// Moving the time later while a worker holds the lease: the worker gives
	// the row back and posts at the new time.
	c := f.schedule(f.aliceC, f.room, "m1", "Moved", 5*time.Minute, "UTC")
	cID := c["id"].(string)
	first := f.row(cID).SendAt
	f.s.db.Model(&ConnectScheduledMessage{}).Where("id = ?", cID).Updates(map[string]any{"lease_token": "lease_held", "lease_until": first.Add(time.Minute), "attempts": 1})
	later := time.Now().UTC().Add(3 * time.Hour).Truncate(time.Minute)
	financeOK(t, f.s, "PATCH", path(cID), map[string]any{"expectedVersion": 1, "localTime": localIn(t, later, "UTC")}, f.aliceC)
	if ok, e := f.s.dispatchScheduledMessage(t.Context(), cID, "lease_held", first.Add(time.Second)); ok || e != nil {
		t.Fatalf("dispatched before the new time: %v %v", ok, e)
	}
	if row := f.row(cID); row.LeaseToken != "" || row.Status != scheduleScheduled {
		t.Fatalf("lease not released %+v", row)
	}
	if f.run(later) != 1 || f.messagesWith(f.room, "Moved") != 1 {
		t.Fatal("moved schedule not posted at its new time")
	}

	// Concurrent cancel and dispatch, many times: exactly one wins, and the
	// loser says so.
	for i := 0; i < 8; i++ {
		row := f.schedule(f.aliceC, f.room, fmt.Sprintf("race-c-%d", i), fmt.Sprintf("Race cancel %d", i), 3*time.Minute, "UTC")
		id := row["id"].(string)
		at := f.row(id).SendAt
		var wg sync.WaitGroup
		var status int
		var body map[string]any
		wg.Add(2)
		go func() {
			defer wg.Done()
			_, _ = f.s.RunScheduledMessages(context.Background(), at, 10)
		}()
		go func() {
			defer wg.Done()
			status, body = cancel(id, 1)
		}()
		wg.Wait()
		f.run(at.Add(time.Minute))
		posted := f.messagesWith(f.room, fmt.Sprintf("Race cancel %d", i))
		final := f.row(id)
		switch {
		case status == 200 && posted == 0 && final.Status == scheduleCancelled:
		case status == 409 && posted == 1 && final.Status == scheduleSent && body["error"].(map[string]any)["code"] == "scheduled_already_sent":
		default:
			t.Fatalf("race %d: cancel %d %v, posted %d, row %s", i, status, body, posted, final.Status)
		}
	}
}

// QA-027-02 and E011 step 4: a sender who lost the right to post by the
// instant gets no message, and a failed row with a reason.
func TestScheduledDispatchReauthorizesTheSender(t *testing.T) {
	cases := []struct {
		name   string
		revoke func(f *scheduleFixture, room string)
		reason string
	}{
		{"removed from room", func(f *scheduleFixture, room string) {
			financeOK(f.t, f.s, "POST", f.root()+"/conversations/"+room+"/members", map[string]any{"expectedVersion": conversationVersionOf(f, room), "userId": f.alice, "role": "member", "active": false}, f.founderC)
		}, scheduleReasonRoomGone},
		{"left the room", func(f *scheduleFixture, room string) {
			financeOK(f.t, f.s, "POST", f.root()+"/conversations/"+room+"/leave", map[string]any{}, f.aliceC)
		}, scheduleReasonRoomGone},
		{"removed and re-added (new epoch)", func(f *scheduleFixture, room string) {
			financeOK(f.t, f.s, "POST", f.root()+"/conversations/"+room+"/members", map[string]any{"expectedVersion": conversationVersionOf(f, room), "userId": f.alice, "role": "member", "active": false}, f.founderC)
			financeOK(f.t, f.s, "POST", f.root()+"/conversations/"+room+"/members", map[string]any{"expectedVersion": conversationVersionOf(f, room), "userId": f.alice, "role": "member", "active": true}, f.founderC)
		}, scheduleReasonAccessChanged},
		{"company departure", func(f *scheduleFixture, room string) {
			financeOK(f.t, f.s, "PATCH", f.root()+"/people/"+f.alice, map[string]any{"active": false}, f.founderC)
		}, scheduleReasonAccount},
		{"account suspended", func(f *scheduleFixture, room string) {
			f.s.db.Model(&User{}).Where("id = ?", f.alice).Update("suspended", true)
		}, scheduleReasonAccount},
		{"demoted to viewer", func(f *scheduleFixture, room string) {
			financeOK(f.t, f.s, "PATCH", f.root()+"/people/"+f.alice, map[string]any{"role": "viewer"}, f.founderC)
		}, scheduleReasonAccessChanged},
		{"room archived", func(f *scheduleFixture, room string) {
			financeOK(f.t, f.s, "PATCH", f.root()+"/conversations/"+room, map[string]any{"expectedVersion": conversationVersionOf(f, room), "archived": true}, f.founderC)
		}, scheduleReasonNotAllowed},
		{"announcement policy", func(f *scheduleFixture, room string) {
			f.s.db.Model(&Conversation{}).Where("id = ?", room).Update("kind", "channel")
			financeOK(f.t, f.s, "PATCH", f.root()+"/conversations/"+room, map[string]any{"expectedVersion": conversationVersionOf(f, room), "postingPolicy": "announcement"}, f.founderC)
		}, scheduleReasonNotAllowed},
		{"public ban", func(f *scheduleFixture, room string) {
			f.s.db.Model(&Conversation{}).Where("id = ?", room).Updates(map[string]any{"kind": "channel", "public": true})
			financeOK(f.t, f.s, "POST", f.root()+"/conversations/"+room+"/bans", map[string]any{"userId": f.alice, "reason": "test"}, f.founderC)
		}, scheduleReasonNotAllowed},
		{"mentioned person left the company", func(f *scheduleFixture, room string) {
			financeOK(f.t, f.s, "PATCH", f.root()+"/people/"+f.bob, map[string]any{"active": false}, f.founderC)
		}, scheduleReasonMention},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newScheduleFixture(t)
			at := time.Now().UTC().Add(30 * time.Minute).Truncate(time.Minute)
			body := map[string]any{"clientMessageId": "revoked", "body": "Should not post", "localTime": localIn(t, at, "UTC"), "timeZone": "UTC"}
			if c.reason == scheduleReasonMention {
				body["mentionIds"] = []string{f.bob}
			}
			row := financeOK(t, f.s, "POST", f.root()+"/conversations/"+f.room+"/scheduled-messages", body, f.aliceC)["scheduledMessage"].(map[string]any)
			id := row["id"].(string)
			c.revoke(f, f.room)
			if n := f.run(at.Add(time.Second)); n != 0 {
				t.Fatal("revoked sender posted")
			}
			if n := f.messagesWith(f.room, "Should not post"); n != 0 {
				t.Fatal("message leaked into the room")
			}
			final := f.row(id)
			if final.Status != scheduleFailed || final.FailureReason != c.reason || final.FinishedAt == nil {
				t.Fatalf("row %s %q, want failed %q", final.Status, final.FailureReason, c.reason)
			}
			if f.audits("scheduled:"+id, "scheduled_message_failed") != 1 {
				t.Fatal("failure not audited")
			}
			// It never retries, and the sender sees the reason (when they
			// can still sign in).
			if n := f.run(at.Add(time.Hour)); n != 0 {
				t.Fatal("failed schedule retried")
			}
			if c.reason == scheduleReasonAccount {
				return
			}
			cookie := login(t, f.s, "alice@example.com")
			list := financeOK(t, f.s, "GET", f.root()+"/connect/v2/scheduled-messages", nil, cookie)["scheduledMessages"].([]any)
			if len(list) != 1 || list[0].(map[string]any)["failureReason"] != c.reason || list[0].(map[string]any)["body"] != "Should not post" {
				t.Fatalf("sender list %v", list)
			}
			// Dismiss hides it and drops the text.
			financeOK(t, f.s, "POST", f.root()+"/connect/v2/scheduled-messages/"+id+"/dismiss", map[string]any{}, cookie)
			if list := financeOK(t, f.s, "GET", f.root()+"/connect/v2/scheduled-messages", nil, cookie)["scheduledMessages"].([]any); len(list) != 0 || f.row(id).Body != "" {
				t.Fatal("dismissed row still listed or keeps its text")
			}
		})
	}
}

// Signing out is not a revocation: the schedule still posts.
func TestScheduledDispatchSurvivesSignOut(t *testing.T) {
	f := newScheduleFixture(t)
	row := f.schedule(f.aliceC, f.room, "logout", "After logout", 10*time.Minute, "UTC")
	financeOK(t, f.s, "POST", "/api/auth/logout", nil, f.aliceC)
	if n := f.run(f.row(row["id"].(string)).SendAt); n != 1 {
		t.Fatal("sign-out stopped the schedule")
	}
}

// A sender can cancel even after losing the room; editing needs the room.
func TestScheduledCancelWithoutRoomAccess(t *testing.T) {
	f := newScheduleFixture(t)
	row := f.schedule(f.aliceC, f.room, "lost", "Lost room", 10*time.Minute, "UTC")
	id := row["id"].(string)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": conversationVersionOf(f, f.room), "userId": f.alice, "role": "member", "active": false}, f.founderC)
	if st, _, _ := req(t, f.s, "PATCH", f.root()+"/conversations/"+f.room+"/scheduled-messages/"+id, map[string]any{"expectedVersion": 1, "body": "x"}, f.aliceC); st != 404 {
		t.Fatalf("edit without room access %d", st)
	}
	financeOK(t, f.s, "POST", f.root()+"/connect/v2/scheduled-messages/"+id+"/cancel", map[string]any{"expectedVersion": 1}, f.aliceC)
	if f.row(id).Status != scheduleCancelled {
		t.Fatal("not cancelled")
	}
}

// Transient failures back off and dead-letter as delivery_failed.
func TestScheduledDispatchDeadLetters(t *testing.T) {
	f := newScheduleFixture(t)
	row := f.schedule(f.aliceC, f.room, "dead", "Dead letter", 10*time.Minute, "UTC")
	id := row["id"].(string)
	at := f.row(id).SendAt
	f.s.db.Model(&ConnectScheduledMessage{}).Where("id = ?", id).Updates(map[string]any{"attempts": scheduledMaxAttempts - 1})
	if e := f.s.retryScheduledMessage(t.Context(), id, "nobody", fmt.Errorf("boom"), at); e == nil {
		t.Fatal("retry swallowed the failure")
	}
	if f.row(id).Status != scheduleScheduled {
		t.Fatal("a non-holder changed the row")
	}
	f.s.db.Model(&ConnectScheduledMessage{}).Where("id = ?", id).Updates(map[string]any{"lease_token": "lease_x", "attempts": scheduledMaxAttempts})
	_ = f.s.retryScheduledMessage(t.Context(), id, "lease_x", context.DeadlineExceeded, at)
	final := f.row(id)
	if final.Status != scheduleFailed || final.FailureReason != scheduleReasonDeliveryFailed || final.DeadLetteredAt == nil || final.LastError != "timeout" {
		t.Fatalf("row %+v", final)
	}
	backlog, e := f.s.communicationBacklog(t.Context(), at)
	if e != nil {
		t.Fatal(e)
	}
	found := false
	for _, b := range backlog {
		if b.Queue == "scheduled_messages" && b.DeadLettered == 1 {
			found = true
		}
	}
	if !found {
		t.Fatalf("backlog %v", backlog)
	}
	if strings.Contains(fmt.Sprint(backlog), "Dead letter") {
		t.Fatal("content in backlog")
	}
}

func conversationVersionOf(f *scheduleFixture, room string) int64 {
	f.t.Helper()
	var c Conversation
	if e := f.s.db.First(&c, "company_id = ? AND id = ?", f.cid, room).Error; e != nil {
		f.t.Fatal(e)
	}
	return c.Version
}
