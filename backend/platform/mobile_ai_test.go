package platform

import (
	"bytes"
	"context"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// --- The three questions of the design ----------------------------------------

func askAI(t *testing.T, s *Server, c *http.Cookie, path, question string) map[string]any {
	t.Helper()
	return financeOK(t, s, http.MethodPost, path, map[string]string{"question": question}, c)
}

func TestDesignQuestionsAnswerWithTheScopeOfThePerson(t *testing.T) {
	f := newReportQuestionFixture(t)
	for _, notification := range []Notification{
		{ID: "ai-visible", CompanyID: f.company, UserID: f.memberID, TaskID: "task_8", Title: "Visible update"},
		{ID: "ai-hidden", CompanyID: f.company, UserID: f.memberID, TaskID: "task_hidden", Title: "Hidden update"},
		{ID: "ai-other", CompanyID: f.company, UserID: f.peerID, TaskID: "task_8", Title: "Other recipient"},
	} {
		if err := f.db.Create(&notification).Error; err != nil {
			t.Fatal(err)
		}
	}
	path := "/api/companies/" + f.company + "/chat"
	for _, test := range []struct{ design, known, view string }{
		{"What needs my answer?", "What needs my attention?", "inbox"},
		{"Who has too much work?", "Who is overloaded?", "workload"},
		{"What is next today?", "What should I do today?", "my-work"},
	} {
		got := askAI(t, f.server, f.member, path, test.design)
		if got["state"] != "answered" {
			t.Fatalf("%q was not understood: %v", test.design, got)
		}
		destinations := asList(got["destinations"])
		if len(destinations) == 0 || destinations[0].(map[string]any)["view"] != test.view {
			t.Errorf("%q leads to %v", test.design, got["destinations"])
		}
		if text := got["answer"].(string); strings.Contains(text, "Hidden") || strings.Contains(text, "Other recipient") {
			t.Errorf("%q shows data of someone else: %s", test.design, text)
		}
		for _, source := range asList(got["sources"]) {
			if in(source.(map[string]any)["taskId"].(string), "task_hidden", "task_external") {
				t.Errorf("%q cites a task the person cannot see", test.design)
			}
		}
		// The same answer and the same limits as the question known before.
		for name, cookie := range map[string]*http.Cookie{"member": f.member, "viewer": f.viewer} {
			a, b := askAI(t, f.server, cookie, path, test.design), askAI(t, f.server, cookie, path, test.known)
			if a["state"] != b["state"] || a["answer"] != b["answer"] {
				t.Errorf("%s: %q answers %v, %q answers %v", name, test.design, a, test.known, b)
			}
		}
		if st, _, _ := req(t, f.server, http.MethodPost, "/api/companies/"+f.foreign+"/chat", map[string]string{"question": test.design}, f.member); st != http.StatusForbidden {
			t.Errorf("%q in another company: %d", test.design, st)
		}
	}
	if got := askAI(t, f.server, f.member, path, "What needs my answer?"); !strings.Contains(got["answer"].(string), "1 unread inbox update.") {
		t.Errorf("inbox answer %v", got)
	}
}

// --- Meeting search and the number of invited people --------------------------

// calendarMeetings lists the meetings in the calendar of c around now.
func (f *meetingFixture) calendarMeetings(c *http.Cookie) []string {
	f.t.Helper()
	now := time.Now().UTC()
	list := financeOK(f.t, f.s, "GET", f.root+"/meetings?from="+now.AddDate(0, 0, -1).Format(time.DateOnly)+"&to="+now.AddDate(0, 0, 3).Format(time.DateOnly)+"&timeZone=UTC", nil, c)
	ids, seen := []string{}, map[string]bool{}
	for _, row := range occurrencesOf(list) {
		if id := row["meetingId"].(string); !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	return ids
}

func (f *meetingFixture) foundMeetings(c *http.Cookie, words string) []string {
	f.t.Helper()
	st, b := searchV2(f.t, f.s, c, f.cid, "meetings", url.Values{"q": {words}})
	if st != 200 {
		f.t.Fatalf("meeting search %d %v", st, b)
	}
	return searchHitIDs(f.t, b, "meetings")
}

func TestMeetingSearchFindsWhatTheCalendarShows(t *testing.T) {
	f := newMeetingFixture(t)
	both := f.create(f.ownerC, map[string]any{"title": "Podium review"})["id"].(string)
	bobOnly := f.create(f.ownerC, map[string]any{"title": "Podium budget", "inviteeIds": []string{f.bob}})["id"].(string)

	for _, test := range []struct {
		name   string
		cookie *http.Cookie
		want   []string
	}{
		{"organizer", f.ownerC, []string{both, bobOnly}},
		{"invited to one", f.aliceC, []string{both}},
		{"invited to both", f.bobC, []string{both, bobOnly}},
		{"in the room, not invited", f.peerC, nil},
	} {
		if got := f.foundMeetings(test.cookie, "podium"); !sameIDs(got, test.want) {
			t.Errorf("%s found %v, want %v", test.name, got, test.want)
		}
		if got := f.calendarMeetings(test.cookie); !sameIDs(got, test.want) {
			t.Errorf("%s: the calendar shows %v, want %v", test.name, got, test.want)
		}
	}
	// Every word counts, in any case and order; part of a word is enough.
	if got := f.foundMeetings(f.ownerC, "REV podium"); !sameIDs(got, []string{both}) {
		t.Errorf("words %v", got)
	}
	if got := f.foundMeetings(f.ownerC, "podium holiday"); len(got) != 0 {
		t.Errorf("a missing word still matched %v", got)
	}

	_, b := searchV2(t, f.s, f.aliceC, f.cid, "meetings", url.Values{"q": {"podium"}})
	hit := asList(b["meetings"])[0].(map[string]any)
	occurrence := f.rows(both)[0]
	if hit["title"] != "Podium review" || hit["occurrenceId"] != occurrence.ID || hit["conversationId"] != f.room || hit["organizerId"] != f.owner ||
		hit["startAt"] != occurrence.StartAt.UTC().Format(time.RFC3339) || hit["status"] != "scheduled" || hit["recurring"] != false || num(hit["invitedCount"]) != 3 {
		t.Errorf("hit %v", hit)
	}

	// Out of the room: gone from the calendar and from the search.
	setRoomMember(t, f.s, f.ownerC, f.cid, f.room, f.alice, false)
	if got, calendar := f.foundMeetings(f.aliceC, "podium"), f.calendarMeetings(f.aliceC); len(got) != 0 || len(calendar) != 0 {
		t.Errorf("after leaving the room: search %v, calendar %v", got, calendar)
	}
}

func TestMeetingSearchRefusals(t *testing.T) {
	f := newMeetingFixture(t)
	f.create(f.ownerC, map[string]any{"title": "Podium review"})
	other := Company{ID: "company_other", Name: "Other company", Slug: "meeting-search-other", Timezone: "UTC", CreatedAt: nowString()}
	if e := f.s.db.Create(&other).Error; e != nil {
		t.Fatal(e)
	}
	if e := f.s.db.Create(&Membership{ID: "other-owner", CompanyID: other.ID, UserID: f.owner, Role: "founder", Active: true}).Error; e != nil {
		t.Fatal(e)
	}
	words := url.Values{"q": {"podium"}}
	if st, _ := searchV2(t, f.s, nil, f.cid, "meetings", words); st != 401 {
		t.Errorf("signed out: %d", st)
	}
	if st, b := searchV2(t, f.s, f.aliceC, other.ID, "meetings", words); st != 404 {
		t.Errorf("not a member: %d %v", st, b)
	}
	// The organizer is in both companies; the meeting is only in one.
	if st, b := searchV2(t, f.s, f.ownerC, other.ID, "meetings", words); st != 200 || len(asList(b["meetings"])) != 0 {
		t.Errorf("other company: %d %v", st, b)
	}
	for _, params := range []url.Values{{}, {"q": {"  "}}, {"q": {"podium"}, "limit": {"0"}}, {"q": {"podium"}, "cursor": {"nonsense"}}} {
		if st, b := searchV2(t, f.s, f.ownerC, f.cid, "meetings", params); st != 422 {
			t.Errorf("%v: %d %v", params, st, b)
		}
	}
}

func TestMeetingSearchPages(t *testing.T) {
	f := newMeetingFixture(t)
	want := []string{}
	for _, title := range []string{"Podium a", "Podium b", "Podium c"} {
		want = append(want, f.create(f.ownerC, map[string]any{"title": title})["id"].(string))
	}
	params := url.Values{"q": {"podium"}, "limit": {"2"}}
	st, first := searchV2(t, f.s, f.aliceC, f.cid, "meetings", params)
	cursor, _ := first["nextCursor"].(string)
	if st != 200 || cursor == "" {
		t.Fatalf("first page %d %v", st, first)
	}
	params.Set("cursor", cursor)
	st, second := searchV2(t, f.s, f.aliceC, f.cid, "meetings", params)
	got := append(searchHitIDs(t, first, "meetings"), searchHitIDs(t, second, "meetings")...)
	if st != 200 || second["nextCursor"] != nil || strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("pages %d %v, want %v", st, got, want)
	}
	// The place in the list belongs to this person and these words.
	if st, _ := searchV2(t, f.s, f.bobC, f.cid, "meetings", params); st == 200 {
		t.Error("another person used the cursor")
	}
	params.Set("q", "review")
	if st, _ := searchV2(t, f.s, f.aliceC, f.cid, "meetings", params); st == 200 {
		t.Error("the cursor worked for other words")
	}
}

func TestMeetingSearchShowsASeriesOnceWithItsNextDate(t *testing.T) {
	f := newMeetingFixture(t)
	clock := time.Now().UTC()
	f.at(&clock)
	monday := nextMonday(clock)
	id := f.weekly(monday, []string{"MO"}, 1, 3)["id"].(string)
	for _, test := range []struct {
		at     time.Time
		start  time.Time
		status string
	}{
		{clock, monday, "scheduled"},
		{monday.Add(10 * time.Minute), monday, "ongoing"},
		{monday.Add(time.Hour), monday.AddDate(0, 0, 7), "scheduled"},
		{monday.AddDate(0, 0, 30), monday.AddDate(0, 0, 14), "ended"},
	} {
		clock = test.at
		_, b := searchV2(t, f.s, f.aliceC, f.cid, "meetings", url.Values{"q": {"weekly"}})
		hits := asList(b["meetings"])
		if len(hits) != 1 {
			t.Fatalf("a series is one hit: %v", b)
		}
		hit := hits[0].(map[string]any)
		if hit["id"] != id || hit["recurring"] != true || hit["startAt"] != test.start.Format(time.RFC3339) || hit["status"] != test.status {
			t.Errorf("at %s: %v", test.at, hit)
		}
	}
}

// A person who may take over a meeting without an organizer sees it in the
// calendar, so the search finds it too.
func TestMeetingSearchFollowsTheRecoveryRuleOfTheCalendar(t *testing.T) {
	f := newMeetingFixture(t)
	id := f.create(f.ownerC, map[string]any{"title": "Podium review"})["id"].(string)
	if got := f.foundMeetings(f.peerC, "podium"); len(got) != 0 {
		t.Fatalf("found before the organizer left: %v", got)
	}
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/leave", map[string]any{"transferTo": f.peer}, f.ownerC)
	if got := f.calendarMeetings(f.peerC); !sameIDs(got, []string{id}) {
		t.Fatalf("calendar %v", got)
	}
	if got := f.foundMeetings(f.peerC, "podium"); !sameIDs(got, []string{id}) {
		t.Errorf("search %v", got)
	}
}

func TestCalendarGivesTheNumberOfInvitedPeople(t *testing.T) {
	f := newMeetingFixture(t)
	three := f.create(f.ownerC, map[string]any{"title": "Three people"})["id"].(string)
	two := f.create(f.ownerC, map[string]any{"title": "Two people", "inviteeIds": []string{f.alice}})["id"].(string)
	want := map[string]int64{three: 3, two: 2}
	now := time.Now().UTC()
	path := f.root + "/meetings?from=" + now.AddDate(0, 0, -1).Format(time.DateOnly) + "&to=" + now.AddDate(0, 0, 3).Format(time.DateOnly) + "&timeZone=UTC"
	rows := occurrencesOf(financeOK(t, f.s, "GET", path, nil, f.aliceC))
	if len(rows) != 2 {
		t.Fatalf("calendar %v", rows)
	}
	for _, row := range rows {
		id := row["meetingId"].(string)
		if num(row["invitedCount"]) != want[id] {
			t.Errorf("%v: %v people, want %d", row["title"], row["invitedCount"], want[id])
		}
		detail := financeOK(t, f.s, "GET", f.root+"/meetings/"+id, nil, f.aliceC)
		if int64(len(asList(detail["invitees"]))) != want[id] {
			t.Errorf("the detail lists %v", detail["invitees"])
		}
	}
	// Who may not see the meeting gets no row and so no number.
	if rows := occurrencesOf(financeOK(t, f.s, "GET", path, nil, f.peerC)); len(rows) != 0 {
		t.Errorf("not invited, but got %v", rows)
	}
}

// --- History of AI questions ----------------------------------------------------

func chatHistoryOf(t *testing.T, s *Server, c *http.Cookie, cid, query string) ([]map[string]any, map[string]any) {
	t.Helper()
	b := financeOK(t, s, "GET", "/api/companies/"+cid+"/chat/history"+query, nil, c)
	out := []map[string]any{}
	for _, raw := range asList(b["entries"]) {
		out = append(out, raw.(map[string]any))
	}
	return out, b
}

func chatHistoryRows(t *testing.T, db *gorm.DB, where string, args ...any) int64 {
	t.Helper()
	var count int64
	if e := db.Model(&ChatHistoryEntry{}).Where(where, args...).Count(&count).Error; e != nil {
		t.Fatal(e)
	}
	return count
}

func TestChatHistoryKeepsQuestionsForTheirOwnerOnly(t *testing.T) {
	f := newReportQuestionFixture(t)
	path := "/api/companies/" + f.company
	before := time.Now().UTC().Truncate(time.Second)
	first := askAI(t, f.server, f.member, path+"/chat", "Who has too much work?")
	second := askAI(t, f.server, f.member, path+"/projects/project_from_task/chat", "What is still pending?")
	founder := login(t, f.server, "founder@example.com")
	askAI(t, f.server, founder, path+"/chat", "Workspace summary")

	entries, body := chatHistoryOf(t, f.server, f.member, f.company, "")
	if len(entries) != 2 || num(body["keptDays"]) != 30 || body["nextCursor"] != nil {
		t.Fatalf("history %v", body)
	}
	newest, oldest := entries[0], entries[1]
	if newest["question"] != "What is still pending?" || newest["answer"] != second["answer"] || newest["state"] != second["state"] || newest["projectId"] != "project_from_task" {
		t.Errorf("newest entry %v", newest)
	}
	if oldest["question"] != "Who has too much work?" || oldest["answer"] != first["answer"] || oldest["projectId"] != nil {
		t.Errorf("oldest entry %v", oldest)
	}
	asked, e1 := time.Parse(time.RFC3339, oldest["askedAt"].(string))
	until, e2 := time.Parse(time.RFC3339, oldest["expiresAt"].(string))
	if e1 != nil || e2 != nil || asked.Before(before) || until.Sub(asked) != 30*24*time.Hour {
		t.Errorf("asked %v, kept until %v", oldest["askedAt"], oldest["expiresAt"])
	}

	// Nobody else sees them: not the founder of the company, not a colleague.
	if entries, _ := chatHistoryOf(t, f.server, founder, f.company, ""); len(entries) != 1 || entries[0]["question"] != "Workspace summary" {
		t.Errorf("the founder reads %v", entries)
	}
	if entries, _ := chatHistoryOf(t, f.server, f.manager, f.company, ""); len(entries) != 0 {
		t.Errorf("the manager reads %v", entries)
	}
	// The other company of the founder has its own, empty history.
	if entries, _ := chatHistoryOf(t, f.server, founder, f.foreign, ""); len(entries) != 0 {
		t.Errorf("history of another company %v", entries)
	}
	if st, _, _ := req(t, f.server, "GET", path+"/chat/history", nil, nil); st != 401 {
		t.Errorf("signed out: %d", st)
	}
	if st, _, _ := req(t, f.server, "GET", "/api/companies/"+f.foreign+"/chat/history", nil, f.member); st != 404 {
		t.Errorf("not a member: %d", st)
	}
	// Reading stays possible when the AI is switched off.
	if entries, _ := chatHistoryOf(t, f.disabled, f.member, f.company, ""); len(entries) != 2 {
		t.Errorf("history without the AI %v", entries)
	}
}

func TestChatHistoryPages(t *testing.T) {
	f := newReportQuestionFixture(t)
	path := "/api/companies/" + f.company + "/chat"
	for _, question := range []string{"My tasks", "Projects", "Goals"} {
		askAI(t, f.server, f.member, path, question)
	}
	first, body := chatHistoryOf(t, f.server, f.member, f.company, "?limit=2")
	cursor, _ := body["nextCursor"].(string)
	if len(first) != 2 || cursor == "" {
		t.Fatalf("first page %v", body)
	}
	second, body := chatHistoryOf(t, f.server, f.member, f.company, "?limit=2&cursor="+url.QueryEscape(cursor))
	if len(second) != 1 || body["nextCursor"] != nil {
		t.Fatalf("second page %v", body)
	}
	for i, entry := range append(first, second...) {
		if want := []string{"Goals", "Projects", "My tasks"}[i]; entry["question"] != want {
			t.Errorf("place %d: %v, want %s", i, entry["question"], want)
		}
	}
	for _, query := range []string{"?cursor=nonsense", "?limit=0", "?limit=51"} {
		if st, _, _ := req(t, f.server, "GET", path+"/history"+query, nil, f.member); st != 422 {
			t.Errorf("%s: %d", query, st)
		}
	}
	if st, _, _ := req(t, f.server, "GET", path+"/history?cursor="+url.QueryEscape(cursor), nil, f.viewer); st != 422 {
		t.Errorf("another person used the cursor: %d", st)
	}
}

func TestChatHistoryDeletesOneAndAllOfTheOwner(t *testing.T) {
	f := newReportQuestionFixture(t)
	path := "/api/companies/" + f.company + "/chat"
	for _, question := range []string{"My tasks", "Projects", "Goals"} {
		askAI(t, f.server, f.member, path, question)
	}
	askAI(t, f.server, f.viewer, path, "Projects")
	entries, _ := chatHistoryOf(t, f.server, f.member, f.company, "")
	id := entries[1]["id"].(string)

	founder := login(t, f.server, "founder@example.com")
	for name, cookie := range map[string]*http.Cookie{"viewer": f.viewer, "founder": founder} {
		if st, _, _ := req(t, f.server, "DELETE", path+"/history/"+id, nil, cookie); st != 404 {
			t.Errorf("%s deleted the entry of someone else: %d", name, st)
		}
	}
	if st, _, _ := req(t, f.server, "DELETE", "/api/companies/"+f.foreign+"/chat/history/"+id, nil, f.member); st != 404 {
		t.Errorf("deleted through another company: %d", st)
	}
	financeOK(t, f.server, "DELETE", path+"/history/"+id, nil, f.member)
	if st, _, _ := req(t, f.server, "DELETE", path+"/history/"+id, nil, f.member); st != 404 {
		t.Errorf("deleted twice: %d", st)
	}
	left, _ := chatHistoryOf(t, f.server, f.member, f.company, "")
	if len(left) != 2 || left[0]["question"] != "Goals" || left[1]["question"] != "My tasks" {
		t.Errorf("after one deletion %v", left)
	}
	financeOK(t, f.server, "DELETE", path+"/history", nil, f.member)
	if n := chatHistoryRows(t, f.db, "user_id = ?", f.memberID); n != 0 {
		t.Errorf("%d entries left after deleting all", n)
	}
	if entries, _ := chatHistoryOf(t, f.server, f.viewer, f.company, ""); len(entries) != 1 {
		t.Errorf("deleting all touched another person: %v", entries)
	}
}

func TestChatHistoryIsReallyDeletedAfterThirtyDays(t *testing.T) {
	f := newReportQuestionFixture(t)
	path := "/api/companies/" + f.company + "/chat"
	askAI(t, f.server, f.member, path, "My tasks")
	askAI(t, f.server, f.member, path, "Projects")
	entries, _ := chatHistoryOf(t, f.server, f.member, f.company, "")
	old := entries[1]["id"].(string)
	now := time.Now().UTC()
	if e := f.db.Model(&ChatHistoryEntry{}).Where("id = ?", old).Updates(map[string]any{"created_at": now.AddDate(0, 0, -31), "expires_at": now.AddDate(0, 0, -1)}).Error; e != nil {
		t.Fatal(e)
	}
	// Hidden at once, also before the clean-up ran.
	if entries, _ := chatHistoryOf(t, f.server, f.member, f.company, ""); len(entries) != 1 || entries[0]["question"] != "Projects" {
		t.Errorf("expired entry is listed: %v", entries)
	}
	if n, e := f.server.RunChatHistoryCleanup(context.Background(), now); e != nil || n != 1 {
		t.Errorf("clean-up deleted %d: %v", n, e)
	}
	if n := chatHistoryRows(t, f.db, "id = ?", old); n != 0 {
		t.Error("the expired entry is still stored")
	}
	if n, e := f.server.RunChatHistoryCleanup(context.Background(), now.AddDate(0, 0, 29)); e != nil || n != 0 {
		t.Errorf("deleted too early: %d %v", n, e)
	}
	if n, e := f.server.RunChatHistoryCleanup(context.Background(), now.AddDate(0, 0, 31)); e != nil || n != 1 {
		t.Errorf("not deleted after 30 days: %d %v", n, e)
	}
}

func TestChatHistoryEndsWhenThePersonLeaves(t *testing.T) {
	f := newReportQuestionFixture(t)
	path := "/api/companies/" + f.company
	askAI(t, f.server, f.viewer, path+"/chat", "Projects")
	askAI(t, f.server, f.member, path+"/chat", "Projects")
	founder := login(t, f.server, "founder@example.com")
	viewerID := me(t, f.server, f.viewer)
	var member Membership
	if e := f.db.First(&member, "company_id = ? AND user_id = ?", f.company, viewerID).Error; e != nil {
		t.Fatal(e)
	}
	financeOK(t, f.server, "PATCH", path+"/people/"+viewerID, map[string]any{"active": false}, founder)
	if n := chatHistoryRows(t, f.db, "user_id = ?", viewerID); n != 0 {
		t.Errorf("%d entries left after the person left", n)
	}
	if st, _, _ := req(t, f.server, "GET", path+"/chat/history", nil, f.viewer); st == 200 {
		t.Error("the person who left still reads the history")
	}
	if n := chatHistoryRows(t, f.db, "user_id = ?", f.memberID); n != 1 {
		t.Errorf("another person lost entries: %d left", n)
	}

	// An answer that was on its way while the person was removed is not kept.
	late := &access{User: User{ID: viewerID}, Company: Company{ID: f.company}, Member: member}
	f.server.keepChatHistory(context.Background(), late, "", "Late question", projectChatResponse{State: "answered", Answer: "Late answer"})
	if n := chatHistoryRows(t, f.db, "user_id = ?", viewerID); n != 0 {
		t.Error("a late answer was stored for a person who left")
	}

	// A row an older server version left behind goes with the clean-up.
	now := time.Now().UTC()
	orphan := ChatHistoryEntry{ID: newID("aiq"), CompanyID: f.company, UserID: viewerID, State: "answered", Body: []byte("{}"), CreatedAt: now, ExpiresAt: now.AddDate(0, 0, 30)}
	if e := f.db.Create(&orphan).Error; e != nil {
		t.Fatal(e)
	}
	if n, e := f.server.RunChatHistoryCleanup(context.Background(), now); e != nil || n != 1 {
		t.Errorf("clean-up deleted %d: %v", n, e)
	}
}

func TestChatHistoryIsEncryptedWithTheDeploymentKey(t *testing.T) {
	f := newReportQuestionFixture(t)
	f.server.opts.MFAEncryptionKey = bytes.Repeat([]byte{7}, 32)
	askAI(t, f.server, f.member, "/api/companies/"+f.company+"/chat", "Who has too much work?")
	var row ChatHistoryEntry
	if e := f.db.First(&row, "user_id = ?", f.memberID).Error; e != nil {
		t.Fatal(e)
	}
	if !row.Sealed || bytes.Contains(row.Body, []byte("too much work")) {
		t.Fatal("the question is stored in plain text")
	}
	if entries, _ := chatHistoryOf(t, f.server, f.member, f.company, ""); len(entries) != 1 || entries[0]["question"] != "Who has too much work?" {
		t.Errorf("history %v", entries)
	}
	// The text is tied to its row: copied to another person it does not open.
	stolen := row
	stolen.ID, stolen.UserID = newID("aiq"), f.peerID
	if e := f.db.Create(&stolen).Error; e != nil {
		t.Fatal(e)
	}
	if entries, _ := chatHistoryOf(t, f.server, login(t, f.server, "peer-report@example.com"), f.company, ""); len(entries) != 0 {
		t.Errorf("copied text opened: %v", entries)
	}
}

// Without its table the history cannot be kept. The answer still arrives, and
// the log says so without the text.
func TestChatAnswersWhenTheHistoryFailsAndLogsNoText(t *testing.T) {
	f := newReportQuestionFixture(t)
	if e := f.db.Migrator().DropTable(&ChatHistoryEntry{}); e != nil {
		t.Fatal(e)
	}
	var log bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&log, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	got := askAI(t, f.server, f.member, "/api/companies/"+f.company+"/chat", "Who has too much work?")
	if got["state"] != "answered" {
		t.Fatalf("answer %v", got)
	}
	if text := log.String(); !strings.Contains(text, "history_unavailable") || strings.Contains(text, "too much work") || strings.Contains(text, got["answer"].(string)) {
		t.Errorf("log %q", text)
	}
}

// Migration 115 is mirrored for Encore, creates every column of the model, and
// goes down and up on PostgreSQL.
func TestMobileAIMigration115(t *testing.T) {
	for _, name := range []string{"115_mobile_ai.up.sql", "115_mobile_ai.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	up, e := os.ReadFile("../migrations/115_mobile_ai.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	f := newReportQuestionFixture(t)
	statement := &gorm.Statement{DB: f.db}
	if e := statement.Parse(&ChatHistoryEntry{}); e != nil {
		t.Fatal(e)
	}
	if !bytes.Contains(up, []byte("CREATE TABLE "+statement.Schema.Table+" (")) {
		t.Fatalf("table %s missing", statement.Schema.Table)
	}
	for _, field := range statement.Schema.Fields {
		if field.DBName != "" && !bytes.Contains(up, []byte("\n "+field.DBName+" ")) {
			t.Errorf("%s is not created by migration 115", field.DBName)
		}
	}
	path := "/api/companies/" + f.company + "/chat"
	askAI(t, f.server, f.member, path, "Projects")
	redoMigrations(t, f.db, 115)
	askAI(t, f.server, f.member, path, "Goals")
	if entries, _ := chatHistoryOf(t, f.server, f.member, f.company, ""); len(entries) == 0 || entries[0]["question"] != "Goals" {
		t.Errorf("history after down and up: %v", entries)
	}
}
