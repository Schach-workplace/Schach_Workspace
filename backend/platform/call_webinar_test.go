package platform

import (
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

type stageProbe struct {
	method, path string
	body         any
}

// stageProbes is every T043 surface of one channel, for the cross-tenant
// tests: each must answer 404 to another company's member.
func stageProbes(conversation, call, user string) []stageProbe {
	webinar := "/conversations/" + conversation + "/webinar"
	starts := time.Now().UTC().Add(time.Hour)
	return []stageProbe{
		{"GET", "/calls/" + call + "/stage", nil},
		{"GET", "/calls/" + call + "/stage/listeners", nil},
		{"POST", "/calls/" + call + "/stage", map[string]any{"action": "request"}},
		{"POST", "/calls/" + call + "/stage", map[string]any{"action": "demote", "userId": user}},
		{"POST", "/calls/" + call + "/token", map[string]any{"deviceId": "device", "stage": true}},
		{"POST", "/calls/" + call + "/answer", map[string]any{"deviceId": "device", "stage": true}},
		{"GET", webinar, nil},
		{"POST", webinar, map[string]any{"title": "Probe", "startsAt": starts}},
		{"PATCH", webinar, map[string]any{"expectedVersion": 1, "state": "closed"}},
		{"POST", webinar + "/registration", map[string]any{}},
		{"DELETE", webinar + "/registration", nil},
		{"GET", webinar + "/registrations", nil},
		{"GET", webinar + "/questions", nil},
		{"POST", webinar + "/questions", map[string]any{"clientKey": "probe", "body": "Probe?"}},
		{"POST", webinar + "/questions/question", map[string]any{"state": "approved"}},
	}
}

func (f *stageFixture) webinarPath() string {
	return f.root + "/conversations/" + f.conv + "/webinar"
}

// webinar opens one as Alice.
func (f *stageFixture) webinar(t *testing.T, registration bool) map[string]any {
	t.Helper()
	return financeOK(t, f.s, "POST", f.webinarPath(), map[string]any{"title": "Quarterly town hall", "description": "Results", "startsAt": time.Now().UTC().Add(time.Hour), "registrationRequired": registration}, f.aliceC)["webinar"].(map[string]any)
}

func (f *stageFixture) register(t *testing.T, c *http.Cookie, note string) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, f.s, "POST", f.webinarPath()+"/registration", map[string]any{"note": note}, c)
	return st, b
}

// Registration gates the listener seat, its data is the hosts' only, and it
// ends with the person's access.
func TestWebinarRegistrationIsPrivateAndGatesTheAudience(t *testing.T) {
	f := newStageFixture(t, 10)
	f.webinar(t, true)
	if st, b, _ := req(t, f.s, "POST", f.webinarPath(), map[string]any{"title": "Second", "startsAt": time.Now().UTC().Add(time.Hour)}, f.aliceC); st != 409 || errorCode(b) != "webinar_exists" {
		t.Fatalf("second open webinar %d %v", st, b)
	}
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD) // a host needs no registration
	if st, b := f.enter(t, call, f.bobC, f.bobD); st != 403 || errorCode(b) != "webinar_registration_required" {
		t.Fatalf("unregistered listener %d %v", st, b)
	}
	if st, b := f.register(t, f.bobC, "Private note from Bob"); st != 200 {
		t.Fatalf("register %d %v", st, b)
	}
	f.mustEnter(t, call, f.bobC, f.bobD)
	// Bob sees his own, Carol sees nothing of Bob, the host sees the list.
	if b := financeOK(t, f.s, "GET", f.webinarPath(), nil, f.bobC); b["registered"] != true || b["registrations"] != nil {
		t.Fatalf("own registration %v", b)
	}
	st, b, w := req(t, f.s, "GET", f.webinarPath(), nil, f.carolC)
	if st != 200 || b["registered"] != false || strings.Contains(w.Body.String(), "Private note") || b["registrations"] != nil {
		t.Fatalf("another member's view %d %s", st, w.Body.String())
	}
	if st, _, w := req(t, f.s, "GET", f.webinarPath()+"/registrations", nil, f.carolC); st != 403 || strings.Contains(w.Body.String(), f.bob) {
		t.Fatalf("a member read the registrations: %d %s", st, w.Body.String())
	}
	list := func() []any {
		return asList(financeOK(t, f.s, "GET", f.webinarPath()+"/registrations", nil, f.aliceC)["registrations"])
	}
	if rows := list(); len(rows) != 1 || rows[0].(map[string]any)["note"] != "Private note from Bob" {
		t.Fatalf("host list %v", rows)
	}
	// The audit log is readable by company admins, so it names no registrant.
	var leaked int64
	f.s.db.Model(&Activity{}).Where("detail LIKE ? OR action LIKE ?", "%Private note%", "%registr%ed").Count(&leaked)
	if leaked != 0 {
		t.Fatalf("%d audit rows carry registration data", leaked)
	}
	// Removed from the room: the row is gone for the host and is not revived.
	var c Conversation
	f.s.db.First(&c, "id=?", f.conv)
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/members", map[string]any{"expectedVersion": c.Version, "userId": f.bob, "role": "member", "active": false}, f.aliceC)
	if rows := list(); len(rows) != 0 {
		t.Fatalf("a removed person is still listed: %v", rows)
	}
	if _, e := f.s.RunWebinarHousekeeping(t.Context(), time.Now()); e != nil {
		t.Fatal(e)
	}
	var rows int64
	f.s.db.Model(&ConnectWebinarRegistration{}).Count(&rows)
	if rows != 0 {
		t.Fatalf("%d registration rows of people without access", rows)
	}
	// Withdrawing deletes the row.
	f.register(t, f.carolC, "")
	financeOK(t, f.s, "DELETE", f.webinarPath()+"/registration", nil, f.carolC)
	f.s.db.Model(&ConnectWebinarRegistration{}).Count(&rows)
	if rows != 0 {
		t.Fatalf("a withdrawn registration was kept: %d", rows)
	}
}

// Concurrent registrations never pass the audience cap.
func TestWebinarRegistrationCapIsAtomic(t *testing.T) {
	const seats, people = 3, 8
	f := newStageFixture(t, seats)
	f.webinar(t, true)
	cookies, _ := f.crowd(t, people)
	codes := make([]int, people)
	bodies := make([]map[string]any, people)
	var wg sync.WaitGroup
	for i := range cookies {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes[i], bodies[i], _ = req(t, f.s, "POST", f.webinarPath()+"/registration", map[string]any{"note": ""}, cookies[i])
		}()
	}
	wg.Wait()
	accepted, first := 0, -1
	for i, code := range codes {
		if code == 200 {
			accepted, first = accepted+1, i
		} else if code != 409 || errorCode(bodies[i]) != "webinar_full" {
			t.Fatalf("registration %d: %d %v", i, code, bodies[i])
		}
	}
	var rows int64
	f.s.db.Model(&ConnectWebinarRegistration{}).Count(&rows)
	if accepted != seats || rows != seats {
		t.Fatalf("%d accepted, %d rows; the cap is %d", accepted, rows, seats)
	}
	// Changing one's own note needs no second place.
	if st, b := f.register(t, cookies[first], "changed"); st != 200 {
		t.Fatalf("update own registration %d %v", st, b)
	}
	if b := financeOK(t, f.s, "GET", f.webinarPath(), nil, f.bobC); b["full"] != true {
		t.Fatalf("full is not shown %v", b)
	}
}

// Questions are moderated: the audience sees one only after a host approved
// it; the author always sees their own.
func TestWebinarQuestionsAreModerated(t *testing.T) {
	f := newStageFixture(t, 10)
	webinar := f.webinar(t, true)
	ask := func(c *http.Cookie, key, body string) (int, map[string]any) {
		st, b, _ := req(t, f.s, "POST", f.webinarPath()+"/questions", map[string]any{"clientKey": key, "body": body}, c)
		return st, b
	}
	seen := func(c *http.Cookie) []string {
		out := []string{}
		for _, raw := range asList(financeOK(t, f.s, "GET", f.webinarPath()+"/questions", nil, c)["questions"]) {
			q := raw.(map[string]any)
			out = append(out, q["body"].(string)+":"+q["state"].(string))
		}
		return out
	}
	if st, _ := ask(f.bobC, "q1", "When?"); st != 403 {
		t.Fatalf("an unregistered person asked: %d", st)
	}
	f.register(t, f.bobC, "")
	f.register(t, f.carolC, "")
	st, b := ask(f.bobC, "q1", "When?")
	if st != 200 {
		t.Fatalf("ask %d %v", st, b)
	}
	id := b["question"].(map[string]any)["id"].(string)
	if _, again := ask(f.bobC, "q1", "When?"); again["question"].(map[string]any)["id"] != id {
		t.Fatal("a retry made a second question")
	}
	if got := seen(f.carolC); len(got) != 0 {
		t.Fatalf("an unmoderated question is public: %v", got)
	}
	if got := seen(f.bobC); fmt.Sprint(got) != "[When?:pending]" {
		t.Fatalf("author sees %v", got)
	}
	path := f.webinarPath() + "/questions/" + id
	if st, _, _ := req(t, f.s, "POST", path, map[string]any{"state": "approved"}, f.bobC); st != 403 {
		t.Fatalf("the author approved it: %d", st)
	}
	financeOK(t, f.s, "POST", path, map[string]any{"state": "approved"}, f.aliceC)
	if got := seen(f.carolC); fmt.Sprint(got) != "[When?:approved]" {
		t.Fatalf("approved question %v", got)
	}
	financeOK(t, f.s, "POST", path, map[string]any{"state": "dismissed"}, f.aliceC)
	if got := seen(f.carolC); len(got) != 0 {
		t.Fatalf("a dismissed question stays public: %v", got)
	}
	for i := 0; i < maxPendingQuestions; i++ {
		if st, b := ask(f.bobC, fmt.Sprint("more", i), "More?"); st != 200 {
			t.Fatalf("question %d: %d %v", i, st, b)
		}
	}
	if st, _ := ask(f.bobC, "flood", "Flood?"); st != 429 {
		t.Fatalf("unbounded pending questions: %d", st)
	}
	financeOK(t, f.s, "PATCH", f.webinarPath(), map[string]any{"expectedVersion": webinar["version"], "questionsOpen": false}, f.aliceC)
	if st, b := ask(f.carolC, "late", "Late?"); st != 409 || errorCode(b) != "questions_closed" {
		t.Fatalf("question after closing %d %v", st, b)
	}
	// Closed: hosts still read it, the audience does not, nobody writes.
	financeOK(t, f.s, "PATCH", f.webinarPath(), map[string]any{"expectedVersion": 2, "state": "closed"}, f.aliceC)
	if st, _, _ := req(t, f.s, "GET", f.webinarPath()+"/questions", nil, f.carolC); st != 404 {
		t.Fatalf("questions of a closed webinar: %d", st)
	}
	if st, b := f.register(t, f.carolC, ""); st != 409 || errorCode(b) != "webinar_closed" {
		t.Fatalf("register after closing %d %v", st, b)
	}
	if len(seen(f.aliceC)) == 0 {
		t.Fatal("the host lost the questions")
	}
}

// Retention: past the message retention the registrations, questions and text
// are gone; a recent webinar is untouched. Archiving the stage cancels it.
func TestWebinarRetentionAndArchive(t *testing.T) {
	f := newStageFixture(t, 10)
	f.webinar(t, true)
	f.register(t, f.bobC, "keep me private")
	financeOK(t, f.s, "POST", f.webinarPath()+"/questions", map[string]any{"clientKey": "q", "body": "Old question?"}, f.bobC)
	now := time.Now().UTC()
	if n, e := runRetentionKinds(t, f.s, now, "webinars"); e != nil || n != 0 {
		t.Fatalf("a current webinar was purged: %d %v", n, e)
	}
	later := now.AddDate(0, 0, f.s.opts.MessageRetentionDays+1)
	if n, e := runRetentionKinds(t, f.s, later, "webinars"); e != nil || n != 1 {
		t.Fatalf("retention %d %v", n, e)
	}
	var registrations, questions int64
	f.s.db.Model(&ConnectWebinarRegistration{}).Count(&registrations)
	f.s.db.Model(&ConnectWebinarQuestion{}).Count(&questions)
	var w ConnectWebinar
	f.s.db.First(&w, "conversation_id=?", f.conv)
	if registrations != 0 || questions != 0 || !w.ContentPurged || w.State != webinarClosed || w.Title != webinarPurgedTitle || w.Description != "" {
		t.Fatalf("after retention: %d registrations, %d questions, %+v", registrations, questions, w)
	}
	if b := financeOK(t, f.s, "GET", f.webinarPath(), nil, f.aliceC); b["webinar"] != nil {
		t.Fatalf("a purged webinar is shown: %v", b)
	}
	f.webinar(t, false)
	_, b, _ := f.view(t, f.aliceC)
	version := b["voiceRoom"].(map[string]any)["version"]
	if st, b, _ := req(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": version, "stage": false}, f.aliceC); st != 409 || errorCode(b) != "webinar_open" {
		t.Fatalf("stage switched off under a webinar %d %v", st, b)
	}
	financeOK(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": version, "archived": true}, f.aliceC)
	if b := financeOK(t, f.s, "GET", f.webinarPath(), nil, f.aliceC); b["webinar"].(map[string]any)["state"] != webinarCancelled {
		t.Fatalf("archiving left the webinar %v", b)
	}
	if b := financeOK(t, f.s, "GET", f.webinarPath(), nil, f.bobC); b["webinar"] != nil {
		t.Fatalf("a cancelled webinar is shown to a member: %v", b)
	}
}
