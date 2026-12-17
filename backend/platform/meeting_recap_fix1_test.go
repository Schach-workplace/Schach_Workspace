package platform

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"unicode/utf8"

	"gorm.io/gorm"
)

// T046 fix round 1.

// hindi returns n characters of Devanagari text, three bytes each.
func hindi(n int) string {
	word := []rune("बैठक में तय हुआ काम ")
	out := make([]rune, n)
	for i := range out {
		out[i] = word[i%len(word)]
	}
	out[0], out[n-1] = 'ब', 'म'
	return string(out)
}

// I1: the advertised maximum is accepted and drafted, in a script that needs
// three bytes a character, although the model takes only a part at a time.
func TestMeetingRecapMaximumSelection(t *testing.T) {
	f := newRecapFixture(t)
	segments, ids := []TranscriptSegment{}, []string{}
	for i := range 200 {
		id := fmt.Sprintf("seg_%076d", i) // the longest segment ID
		ids = append(ids, id)
		segments = append(segments, testSegment(id, int64(i)*5000, f.owner, hindi(94)))
	}
	f.src.current.Segments = segments
	limits := financeOK(t, f.s, "GET", f.root+"/recap-sources", nil, f.ownerC)["limits"].(map[string]any)
	if limits["segments"] != float64(200) || limits["characters"] != float64(200*95) {
		t.Fatal("advertised limits", limits)
	}
	f.model.limit = 6000
	f.model.answer = func(in GroundedInput) string {
		return fmt.Sprintf(`{"summary":[{"text":"Part from %[1]s","sourceKeys":["%[1]s"],"confidence":"supported"}],"actionItems":[{"title":"Action from %[2]s","description":"","sourceKeys":["%[2]s"],"unresolved":[]}]}`, in.Sources[0].Key, in.Sources[len(in.Sources)-1].Key)
	}
	st, b, w := req(t, f.s, "POST", f.root+"/recaps", f.selection("maximum", ids...), f.ownerC)
	if st != 202 {
		t.Fatal("the advertised maximum was refused", st, w.Body.String())
	}
	f.run()
	v := f.get(b["recap"].(map[string]any)["id"].(string), f.ownerC)
	if v["state"] != "draft" {
		t.Fatal("an accepted selection failed later", v["state"], v["reasonCode"])
	}
	// Every segment reached the model once, in order, within its limit.
	seen := []string{}
	for _, in := range f.model.accepted {
		for _, source := range in.Sources {
			seen = append(seen, source.Key)
		}
	}
	if len(seen) != 200 || seen[0] != "t1" || seen[199] != "t200" || len(f.model.accepted) < 2 {
		t.Fatal("parts", len(f.model.accepted), len(seen))
	}
	actions := asList(v["draft"].(map[string]any)["actionItems"])
	last := actions[len(actions)-1].(map[string]any)
	if len(actions) != len(f.model.accepted) || asList(last["segmentIds"])[0] != ids[199] {
		t.Fatal("citations across parts", len(actions), last)
	}
	// The whole draft can be reviewed and approved.
	recap := f.approve(v, f.member)
	if len(asList(recap["items"])) != len(actions) {
		t.Fatal("approval of the maximum", recap["state"])
	}
	// One character over the budget is refused at once, and nothing is kept.
	before := f.count(&ConnectMeetingRecap{}, "1=1")
	over := hindi(95)
	f.src.change(ids[0], func(s *TranscriptSegment) { s.Text, s.TextHash = over, transcriptTextHash(over) })
	if st, b, _ := req(t, f.s, "POST", f.root+"/recaps", f.selection("over", ids...), f.ownerC); st != 422 || recapErrorCode(b) != "selection_too_large" {
		t.Fatal("over the budget", st, b)
	}
	if f.count(&ConnectMeetingRecap{}, "1=1") != before {
		t.Fatal("a refused selection left a row")
	}
}

// I1: the review limits are also advertised, so their maximum must pass.
func TestMeetingRecapMaximumReview(t *testing.T) {
	f := newRecapFixture(t)
	v := f.draft("long review")
	body := f.review(v)
	lines, items := []map[string]any{}, []map[string]any{}
	for i := range 40 {
		lines = append(lines, map[string]any{"text": hindi(2000), "segmentIds": []string{"seg_1", "seg_2", "seg_3"}})
		items = append(items, map[string]any{"title": fmt.Sprintf("%02d", i) + hindi(238), "description": hindi(4000), "segmentIds": []string{"seg_1"}, "ownerId": f.member})
	}
	body["summary"], body["items"] = lines, items
	st, p, w := req(t, f.s, "POST", f.root+"/recaps/"+v["id"].(string)+"/preview", body, f.ownerC)
	if st != 200 || p["reviewHash"] == "" {
		t.Fatal("the advertised maximum review was refused", st, w.Body.String())
	}
	lines[0]["text"] = hindi(2001)
	if st, _, _ := req(t, f.s, "POST", f.root+"/recaps/"+v["id"].(string)+"/preview", body, f.ownerC); st != 422 {
		t.Fatal("one character too many", st)
	}
}

// Characters, not bytes: a Hindi title of 240 characters becomes a task.
func TestMeetingRecapCountsCharacters(t *testing.T) {
	if !recapText(hindi(240), 240) || recapText(hindi(241), 240) {
		t.Error("recapText counts bytes")
	}
	f := newRecapFixture(t)
	title := hindi(240)
	f.model.raw = `{"summary":[{"text":"` + hindi(300) + `","sourceKeys":["t1"],"confidence":"supported"}],"actionItems":[{"title":"` + title + `","description":"","sourceKeys":["t1"],"unresolved":[]}]}`
	st, b := f.task(f.approve(f.draft("hindi")), 0)
	if st != 200 {
		t.Fatal(st, b)
	}
	var task Task
	if e := f.s.db.First(&task, "id=?", b["id"]).Error; e != nil || task.Title != title || utf8.RuneCountInString(task.Title) != 240 {
		t.Fatal("title", task.Title, e)
	}
}

// I3: the same action, approved again with another owner and date, links to
// the task that exists and says what differs. No dead end, no second task.
func TestMeetingRecapExistingTaskIsLinkedWithDifferences(t *testing.T) {
	f := newRecapFixture(t)
	st, first := f.task(f.approve(f.draft("first")), 0)
	if st != 200 {
		t.Fatal(st, first)
	}
	v := f.draft("second")
	id, body := v["id"].(string), f.review(v)
	item := body["items"].([]map[string]any)[0]
	item["ownerId"], item["dueDate"] = f.owner, "2026-12-24"
	p := financeOK(t, f.s, "POST", f.root+"/recaps/"+id+"/preview", body, f.ownerC)
	body["intelligenceBasis"].(map[string]any)["reviewHash"], body["approved"] = p["reviewHash"], true
	recap := financeOK(t, f.s, "POST", f.root+"/recaps/"+id+"/approve", body, f.ownerC)["recap"].(map[string]any)
	p = financeOK(t, f.s, "POST", f.itemPath(recap, 0)+"/task-preview", nil, f.ownerC)
	existing, _ := p["existingTask"].(map[string]any)
	if p["outcome"] != "existing" || existing["id"] != first["id"] || existing["title"] != "Send the launch plan" || existing["status"] != "todo" {
		t.Fatal("existing task not shown", p)
	}
	differences := map[string]map[string]any{}
	for _, raw := range asList(p["differences"]) {
		d := raw.(map[string]any)
		differences[d["field"].(string)] = d
	}
	if len(differences) != 2 || differences["ownerId"]["approved"] != f.owner || differences["ownerId"]["existing"] != f.member || differences["dueDate"]["approved"] != "2026-12-24" || differences["dueDate"]["existing"] != "" {
		t.Fatal("differences", differences)
	}
	for range 2 {
		st, b, _ := req(t, f.s, "POST", f.itemPath(recap, 0)+"/task", map[string]any{"reviewHash": p["reviewHash"], "confirmAudience": true}, f.ownerC)
		if st != 200 || b["outcome"] != "existing" || b["id"] != first["id"] {
			t.Fatal("dead end", st, b)
		}
	}
	var task Task
	f.s.db.First(&task, "id=?", first["id"])
	if f.count(&Task{}, "company_id=?", f.cid) != 1 || task.OwnerID != f.member || task.DueDate != "" {
		t.Fatal("linking changed the existing task", task.OwnerID, task.DueDate)
	}
	// If the task changes after the preview, what was confirmed is not what
	// exists: ask again.
	third := f.approve(f.draft("third"))
	p = financeOK(t, f.s, "POST", f.itemPath(third, 0)+"/task-preview", nil, f.ownerC)
	f.s.db.Model(&Task{}).Where("id=?", first["id"]).Update("due_date", "2026-12-31")
	if st, b, _ := req(t, f.s, "POST", f.itemPath(third, 0)+"/task", map[string]any{"reviewHash": p["reviewHash"], "confirmAudience": true}, f.ownerC); st != 409 {
		t.Fatal("linked to a task that changed after the preview", st, b)
	}
}

// I4: a company admin reads any transcript and recap of the company, also
// outside the room, and every read is recorded. Nothing else opens up.
func TestMeetingRecapAdminReadsAreAudited(t *testing.T) {
	f := newRecapFixture(t)
	admin := addPerson(t, f.s, f.ownerC, f.cid, "recap-admin@example.com", "admin")
	adminC := login(t, f.s, "recap-admin@example.com")
	manager := addPerson(t, f.s, f.ownerC, f.cid, "recap-manager@example.com", "manager")
	managerC := login(t, f.s, "recap-manager@example.com")
	f.src.denied[admin], f.src.denied[manager], f.src.denied[f.outsider] = true, true, true
	draft := f.draft("admin draft")
	draftID, approval := f.approveBody(draft)
	recap := f.approve(f.draft("admin approved"), f.member)
	path := f.root + "/recaps/" + recap["id"].(string)
	reads := func(action string) int {
		n := 0
		for _, row := range connectAudits(t, f.s, f.cid, action) {
			// The founder is a company admin who took part: T045 audits
			// those reads too (company_admin_participant).
			if row["actor"] == admin {
				n++
			} else if row["actor"] != f.owner {
				t.Fatal("audited the wrong person", row)
			}
		}
		return n
	}
	check := func(where string, round int) {
		t.Helper()
		b := financeOK(t, f.s, "GET", f.root+"/recap-sources", nil, adminC)
		if len(asList(b["segments"])) != 4 || b["canCreate"] != false {
			t.Fatal(where, "transcript", b)
		}
		if reads("connect_call_transcript_read") != 2*round-1 {
			t.Fatal(where, "transcript read not audited")
		}
		got := f.get(recap["id"].(string), adminC)
		if got["state"] != "approved" || len(asList(got["summary"])) != 1 || got["canCreateTasks"] == true || got["mine"] != false {
			t.Fatal(where, "recap", got)
		}
		if reads("meeting_recap_read_by_admin") != round {
			t.Fatal(where, "recap read not audited")
		}
		// T045's contract: the recap's text is transcript text too.
		if reads("connect_call_transcript_read") != 2*round {
			t.Fatal(where, "recap text read without T045's audit")
		}
		listed := asList(financeOK(t, f.s, "GET", f.root+"/recaps", nil, adminC)["recaps"])
		if len(listed) != 1 || listed[0].(map[string]any)["id"] != recap["id"] {
			t.Fatal(where, "an admin sees approved recaps, never another person's draft", listed)
		}
		for _, p := range []struct {
			path string
			body any
		}{{"/recaps", f.selection("by admin"+where, "seg_1")}, {"/recaps/" + draftID + "/approve", approval}, {"/recaps/" + draftID + "/preview", f.review(draft)}, {"/recaps/" + recap["id"].(string) + "/discard", nil},
			{strings.TrimPrefix(f.itemPath(recap, 0), f.root) + "/task-preview", nil}, {strings.TrimPrefix(f.itemPath(recap, 0), f.root) + "/task", map[string]any{"confirmAudience": true}}} {
			if st, b, _ := req(t, f.s, "POST", f.root+p.path, p.body, adminC); st != 403 && st != 404 {
				t.Fatal(where, "admin changed something", p.path, st, b)
			}
		}
		if st, _, _ := req(t, f.s, "GET", f.root+"/recaps/"+draftID, nil, adminC); st != 404 {
			t.Fatal(where, "admin read a draft", st)
		}
	}
	check("outside the room", 1)
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": 1, "userId": admin, "role": "member", "active": true}, f.ownerC)
	check("in the room, not in the call", 2)
	// Being an admin does not make someone a recipient or an owner who took
	// part; being a manager opens nothing.
	for _, p := range []string{"/recap-sources", "/recaps", "/recaps/" + recap["id"].(string)} {
		for name, c := range map[string]*http.Cookie{"manager": managerC, "outsider": f.outsiderC} {
			if st, _, _ := req(t, f.s, "GET", f.root+p, nil, c); st != 404 {
				t.Fatal(name, p, st)
			}
		}
	}
	// People of the meeting read under T046's participant rule, so no
	// meeting_recap_read_by_admin row. T045's contract (integration) still
	// records every transcript read by a company admin, also one who took
	// part: the founder is one, the member is not.
	founder := func() (n int) {
		for _, row := range connectAudits(t, f.s, f.cid, "connect_call_transcript_read") {
			if row["actor"] == f.owner {
				n++
			}
		}
		return n
	}
	before := founder()
	f.get(recap["id"].(string), f.ownerC)
	f.get(recap["id"].(string), f.memberC)
	financeOK(t, f.s, "GET", f.root+"/recap-sources", nil, f.ownerC)
	if reads("connect_call_transcript_read") != 4 || reads("meeting_recap_read_by_admin") != 2 || len(connectAudits(t, f.s, f.cid, "meeting_recap_read_by_admin")) != 2 {
		t.Fatal("ordinary reads audited as admin reads")
	}
	if founder() != before+2 {
		t.Fatal("an admin who took part read the transcript without T045's audit", founder()-before)
	}
	// Another company's admin gets nothing.
	st, other, _ := req(t, f.s, "POST", "/api/companies", map[string]any{"name": "Other", "slug": "recap-other", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)
	if st != 200 {
		t.Fatal(st)
	}
	addPerson(t, f.s, f.ownerC, other["id"].(string), "recap-foreign@example.com", "admin")
	if st, _, _ := req(t, f.s, "GET", path, nil, login(t, f.s, "recap-foreign@example.com")); st != 404 {
		t.Fatal("foreign admin", st)
	}
	// A lost admin role ends it.
	f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, admin).Update("role", "manager")
	if st, _, _ := req(t, f.s, "GET", path, nil, adminC); st != 404 {
		t.Fatal("former admin", st)
	}
}

// Product owner, 2026-12-17: what someone said before withdrawing consent
// stays usable, so withdrawing later does not end a recap made from it.
func TestMeetingRecapSurvivesALaterWithdrawal(t *testing.T) {
	f := newRecapFixture(t)
	draft := f.draft("before")
	recap := f.approve(f.draft("approved before"), f.member)
	tell := func(reason string, ids ...string) {
		t.Helper()
		if e := f.s.db.Transaction(func(tx *gorm.DB) error { return f.changed(tx, ids, reason) }); e != nil {
			t.Fatal(e)
		}
	}
	// T045 names every segment of the speaker; their text is unchanged.
	tell(recapConsentWithdrawn, "seg_2", "seg_3")
	if a, b := f.get(draft["id"].(string), f.ownerC), f.get(recap["id"].(string), f.ownerC); a["state"] != "draft" || b["state"] != "approved" {
		t.Fatal("a later withdrawal ended an earlier recap", a["state"], b["state"])
	}
	if st, b := f.task(recap, 1); st != 200 {
		t.Fatal("task from kept text", st, b)
	}
	// A segment that was really cut does end it.
	f.src.withdraw("seg_3")
	tell(recapConsentWithdrawn, "seg_2", "seg_3")
	var row ConnectMeetingRecap
	f.s.db.First(&row, "id=?", recap["id"])
	if row.State != recapStateStale || row.StaleReason != recapConsentWithdrawn {
		t.Fatal("cut text kept a recap", row.State, row.StaleReason)
	}
}

// Nobody is dropped from the choice of people in a large room, and the work
// per request does not grow with the room.
func TestMeetingRecapLargeRoom(t *testing.T) {
	f := newRecapFixture(t)
	var user User
	var member Membership
	var seat ConversationMember
	f.s.db.First(&user, "id=?", f.member)
	f.s.db.First(&member, "company_id=? AND user_id=?", f.cid, f.member)
	f.s.db.First(&seat, "company_id=? AND conversation_id=? AND user_id=?", f.cid, f.room, f.member)
	last := ""
	for i := range 230 {
		last = fmt.Sprintf("usr_z%03d", i)
		user.ID, user.Email = last, last+"@example.com"
		member.ID, member.UserID, seat.UserID = "mem_"+last, last, last
		for _, row := range []any{&user, &member, &seat} {
			if e := f.s.db.Create(row).Error; e != nil {
				t.Fatal(e)
			}
		}
	}
	v := f.draft("large")
	eligible := asList(v["eligibleUserIds"])
	if len(eligible) != 232 || !containsAny(eligible, last) {
		t.Fatal("people missing from the choice", len(eligible))
	}
	queries := 0
	count := func(*gorm.DB) { queries++ }
	if e := errors.Join(f.s.db.Callback().Query().Before("gorm:query").Register("recap_count", count), f.s.db.Callback().Row().Before("gorm:row").Register("recap_count", count)); e != nil {
		t.Fatal(e)
	}
	f.get(v["id"].(string), f.ownerC)
	if queries > 300 { // the company fence itself reads each person once
		t.Fatal("queries grow with the room", queries)
	}
}

func containsAny(list []any, id string) bool {
	for _, x := range list {
		if x == id {
			return true
		}
	}
	return false
}

// One recap that cannot be checked must not stop the others.
func TestMeetingRecapMaintenanceIsolatesFailures(t *testing.T) {
	f := newRecapFixture(t)
	broken, good := f.approve(f.draft("broken")), f.approve(f.draft("good"))
	f.s.db.Model(&ConnectMeetingRecap{}).Where("id=?", broken["id"]).Updates(map[string]any{"transcript_id": "cap_broken", "checked_at": "2020-01-01 00:00:00"})
	f.src.correct("seg_1", "Changed.")
	for range 2 {
		if _, e := f.s.RunMeetingRecapMaintenance(t.Context(), 1); e != nil && !strings.Contains(e.Error(), "broken store") {
			t.Fatal(e)
		}
	}
	var row ConnectMeetingRecap
	f.s.db.First(&row, "id=?", good["id"])
	if row.State != recapStateStale {
		t.Fatal("one failing recap stopped the sweep", row.State)
	}
	var untouched ConnectMeetingRecap // a reused struct would keep the first ID
	if e := f.s.db.First(&untouched, "id=?", broken["id"]).Error; e != nil {
		t.Fatal(e)
	}
	if raw, _ := json.Marshal(untouched.Summary); untouched.State != recapStateApproved || string(raw) == "[]" {
		t.Fatal("a failed check ended a recap", untouched.State)
	}
}
