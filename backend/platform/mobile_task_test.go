package platform

import (
	"bytes"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"
)

// mobileTaskCompany is one company with the people these tests need: the
// founder, a member, another member who sees nothing, and a viewer.
type mobileTaskCompany struct {
	s                                *Server
	db                               *gorm.DB
	cid, base, founderID, memberID   string
	founder, member, outside, viewer *http.Cookie
}

func newMobileTaskCompany(t *testing.T) *mobileTaskCompany {
	t.Helper()
	s, db := testServer(t)
	f := &mobileTaskCompany{s: s, db: db, founder: login(t, s, "founder@example.com")}
	f.cid = firstCompany(t, s, f.founder)
	f.base = "/api/companies/" + f.cid
	f.founderID = me(t, s, f.founder)
	f.memberID = addPerson(t, s, f.founder, f.cid, "task-member@example.com", "member")
	addPerson(t, s, f.founder, f.cid, "task-outside@example.com", "member")
	addPerson(t, s, f.founder, f.cid, "task-viewer@example.com", "viewer")
	f.member = login(t, s, "task-member@example.com")
	f.outside = login(t, s, "task-outside@example.com")
	f.viewer = login(t, s, "task-viewer@example.com")
	return f
}

// otherCompany makes a second company of the same founder.
func (f *mobileTaskCompany) otherCompany(t *testing.T) string {
	t.Helper()
	st, b, w := req(t, f.s, "POST", "/api/companies", map[string]any{"name": "Second company", "slug": "second", "timezone": "UTC", "color": "#F97316", "industry": "Operations"}, f.founder)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	return b["id"].(string)
}
func (f *mobileTaskCompany) send(t *testing.T, method, path string, body any, c *http.Cookie, want int) map[string]any {
	t.Helper()
	st, b, w := req(t, f.s, method, path, body, c)
	if st != want {
		t.Fatalf("%s %s: %d, want %d: %s", method, path, st, want, w.Body.String())
	}
	return b
}
func (f *mobileTaskCompany) task(t *testing.T, id string) Task {
	t.Helper()
	var v Task
	if e := f.db.First(&v, "id = ?", id).Error; e != nil {
		t.Fatal(e)
	}
	return v
}
func (f *mobileTaskCompany) lines(t *testing.T, id, action string) int64 {
	t.Helper()
	var n int64
	if e := f.db.Model(&Activity{}).Where("task_id = ? AND action = ?", id, action).Count(&n).Error; e != nil {
		t.Fatal(e)
	}
	return n
}

func TestMobileTaskSubmissionNote(t *testing.T) {
	f := newMobileTaskCompany(t)
	body := taskBody(f.memberID)
	body["reviewerId"] = f.founderID
	body["requiresApproval"] = true
	id := createTask(t, f.s, f.founder, f.cid, body)
	path := f.base + "/tasks/" + id
	if v := taskState(t, f.s, f.member, f.cid, id); v["submissionNote"] != "" || v["submittedAt"] != "" {
		t.Fatal("a new task was never sent", v)
	}
	f.send(t, "PATCH", path, map[string]any{"version": 1, "submissionNote": "Too early"}, f.member, 422)
	f.send(t, "PATCH", path, map[string]any{"version": 1, "status": "in_review", "submittedAt": "2020-01-01T00:00:00Z"}, f.member, 422)
	f.send(t, "PATCH", path, map[string]any{"version": 1, "status": "in_review", "submissionNote": "x"}, f.outside, 404)
	f.send(t, "PATCH", path, map[string]any{"version": 1, "status": "in_review", "submissionNote": "x"}, f.viewer, 403)
	other := f.otherCompany(t)
	f.send(t, "PATCH", "/api/companies/"+other+"/tasks/"+id, map[string]any{"version": 1, "status": "in_review", "submissionNote": "x"}, f.founder, 404)
	if f.task(t, id).Version != 1 {
		t.Fatal("a refused change was saved")
	}

	f.send(t, "PATCH", path, map[string]any{"version": 1, "status": "in_review", "submissionNote": "  All claims are checked.  "}, f.member, 200)
	row := f.send(t, "GET", path, nil, f.founder, 200)["task"].(map[string]any)
	if row["submissionNote"] != "All claims are checked." {
		t.Fatal(row["submissionNote"])
	}
	first, e := time.Parse(time.RFC3339Nano, row["submittedAt"].(string))
	if e != nil || time.Since(first) > time.Minute {
		t.Fatal(row["submittedAt"], e)
	}
	f.send(t, "PATCH", path, map[string]any{"version": 2, "submissionNote": "Changed later"}, f.member, 422)
	// Sending the same request again is a stale version, as for every change.
	f.send(t, "PATCH", path, map[string]any{"version": 1, "status": "in_review", "submissionNote": "All claims are checked."}, f.member, 409)

	// Sent back and sent again without a note: the old note is gone.
	f.send(t, "POST", path+"/review", map[string]any{"version": 2, "decision": "request_changes", "comment": "Add the photo"}, f.founder, 200)
	if f.task(t, id).SubmissionNote != "All claims are checked." {
		t.Fatal("the decision changed the note")
	}
	f.send(t, "PATCH", path, map[string]any{"version": 3, "status": "in_review"}, f.member, 200)
	again := f.task(t, id)
	second, e := time.Parse(time.RFC3339Nano, again.SubmittedAt)
	if again.SubmissionNote != "" || e != nil || second.Before(first) {
		t.Fatal(again.SubmissionNote, again.SubmittedAt, e)
	}

	// The limit counts characters, not bytes.
	f.send(t, "POST", path+"/review", map[string]any{"version": 4, "decision": "request_changes", "comment": "Once more"}, f.founder, 200)
	f.send(t, "PATCH", path, map[string]any{"version": 5, "status": "in_review", "submissionNote": strings.Repeat("a", 4001)}, f.member, 422)
	f.send(t, "PATCH", path, map[string]any{"version": 5, "status": "in_review", "submissionNote": strings.Repeat("ठ", 4000)}, f.member, 200)
	assertNativeTaskFacts(t, f.s)
}

func TestMobileTaskCreatedInReviewHasTime(t *testing.T) {
	f := newMobileTaskCompany(t)
	body := taskBody(f.founderID)
	body["reviewerId"] = f.memberID
	body["status"] = "in_review"
	v := f.task(t, createTask(t, f.s, f.founder, f.cid, body))
	if v.SubmittedAt == "" || v.SubmissionNote != "" {
		t.Fatal(v.SubmittedAt, v.SubmissionNote)
	}
}

func TestMobileTaskTakeBack(t *testing.T) {
	f := newMobileTaskCompany(t)
	id := createTask(t, f.s, f.founder, f.cid, taskBody(f.memberID))
	path := f.base + "/tasks/" + id + "/take-back"
	f.send(t, "POST", path, nil, nil, 401)
	f.send(t, "POST", path, nil, f.member, 403) // the owner did not create it
	f.send(t, "POST", path, nil, f.outside, 404)
	f.send(t, "POST", path, nil, f.viewer, 403)
	other := f.otherCompany(t)
	f.send(t, "POST", "/api/companies/"+other+"/tasks/"+id+"/take-back", nil, f.founder, 404)
	if v := f.task(t, id); v.Version != 1 || v.Status != "todo" {
		t.Fatal("a refused request changed the task", v.Version, v.Status)
	}

	if b := f.send(t, "POST", path, nil, f.founder, 200); b["id"] != id {
		t.Fatal(b)
	}
	if v := f.task(t, id); v.Version != 2 || v.Status != "cancelled" {
		t.Fatal(v.Version, v.Status)
	}
	var unread int64
	f.db.Model(&Notification{}).Where("task_id = ? AND read = ?", id, false).Count(&unread)
	if unread != 0 {
		t.Fatal("the owner is still asked to look at the task", unread)
	}
	// The same request again, also later, gets the same answer and does nothing.
	f.db.Model(&Task{}).Where("id = ?", id).Update("created_at", time.Now().UTC().Add(-time.Hour).Format(time.RFC3339Nano))
	f.send(t, "POST", path, nil, f.founder, 200)
	if v := f.task(t, id); v.Version != 2 || f.lines(t, id, "task_taken_back") != 1 {
		t.Fatal("the second request worked again", v.Version)
	}
	assertNativeTaskFacts(t, f.s)
	// Opened again on purpose: Undo does not cancel it a second time.
	f.send(t, "PATCH", f.base+"/tasks/"+id, map[string]any{"version": 2, "status": "todo"}, f.founder, 200)
	f.send(t, "POST", path, nil, f.founder, 409)
}

func TestMobileTaskTakeBackTooLateOrChanged(t *testing.T) {
	f := newMobileTaskCompany(t)
	late := createTask(t, f.s, f.founder, f.cid, taskBody(f.memberID))
	f.db.Model(&Task{}).Where("id = ?", late).Update("created_at", time.Now().UTC().Add(-takeBackWindow-time.Second).Format(time.RFC3339Nano))
	if b := f.send(t, "POST", f.base+"/tasks/"+late+"/take-back", nil, f.founder, 409); errorCode(b) != "take_back_expired" {
		t.Fatal(b)
	}
	if v := f.task(t, late); v.Status != "todo" || v.Version != 1 {
		t.Fatal(v.Status, v.Version)
	}
	for name, touch := range map[string]func(path string){
		"edit":    func(p string) { f.send(t, "PATCH", p, map[string]any{"version": 1, "progress": 10}, f.member, 200) },
		"comment": func(p string) { f.send(t, "POST", p+"/comments", map[string]any{"body": "I start now"}, f.member, 200) },
		"nudge":   func(p string) { f.send(t, "POST", p+"/nudge", map[string]any{"message": "Any news?"}, f.founder, 200) },
		"time": func(p string) {
			f.send(t, "POST", p+"/time", map[string]any{"hours": 1, "date": "2026-10-10", "note": ""}, f.member, 200)
		},
	} {
		id := createTask(t, f.s, f.founder, f.cid, taskBody(f.memberID))
		touch(f.base + "/tasks/" + id)
		if b := f.send(t, "POST", f.base+"/tasks/"+id+"/take-back", nil, f.founder, 409); errorCode(b) != "take_back_changed" {
			t.Fatal(name, b)
		}
		if f.task(t, id).Status != "todo" {
			t.Fatal(name, "the task was cancelled")
		}
	}
}

func TestMobileTaskTakeBackTogether(t *testing.T) {
	f := newMobileTaskCompany(t)
	id := createTask(t, f.s, f.founder, f.cid, taskBody(f.memberID))
	codes := make(chan int, 2)
	var wg sync.WaitGroup
	for range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			st, _, _ := req(t, f.s, "POST", f.base+"/tasks/"+id+"/take-back", nil, f.founder)
			codes <- st
		}()
	}
	wg.Wait()
	close(codes)
	for st := range codes {
		if st != 200 {
			t.Fatal(st)
		}
	}
	if v := f.task(t, id); v.Version != 2 || f.lines(t, id, "task_taken_back") != 1 {
		t.Fatal("taken back twice", v.Version)
	}
}

func TestMobileTaskHistoryPages(t *testing.T) {
	f := newMobileTaskCompany(t)
	id := createTask(t, f.s, f.founder, f.cid, taskBody(f.memberID))
	noise := createTask(t, f.s, f.founder, f.cid, taskBody(f.founderID))
	path := f.base + "/tasks/" + id
	for i := range 3 {
		f.send(t, "POST", path+"/comments", map[string]any{"body": fmt.Sprintf("Comment %d", i)}, f.member, 200)
	}
	f.send(t, "POST", path+"/nudge", map[string]any{"message": "Any news?"}, f.founder, 200)

	seen, actions, cursor, pages := map[string]bool{}, []string{}, "", 0
	for {
		b := f.send(t, "GET", path+"/history?limit=2&cursor="+cursor, nil, f.member, 200)
		pages++
		for _, v := range b["activities"].([]any) {
			row := v.(map[string]any)
			if row["taskId"] != id || seen[row["id"].(string)] {
				t.Fatal("wrong or double line", row)
			}
			seen[row["id"].(string)] = true
			actions = append(actions, row["action"].(string))
		}
		if len(b["people"].([]any)) == 0 {
			t.Fatal("the page does not say who it was")
		}
		if b["hasMore"] != true {
			if b["cursor"] != "" {
				t.Fatal(b["cursor"])
			}
			break
		}
		cursor = b["cursor"].(string)
		if pages > 5 {
			t.Fatal("the pages do not end")
		}
	}
	if pages != 3 || len(actions) != 5 || actions[4] != "task_created" {
		t.Fatal(pages, actions)
	}

	first := f.send(t, "GET", path+"/history?limit=1", nil, f.member, 200)["cursor"].(string)
	f.send(t, "GET", path+"/history?limit=0", nil, f.member, 422)
	f.send(t, "GET", path+"/history?cursor=wrong", nil, f.member, 422)
	f.send(t, "GET", f.base+"/tasks/"+noise+"/history?cursor="+first, nil, f.founder, 422)
	f.send(t, "GET", path+"/history", nil, nil, 401)
	f.send(t, "GET", path+"/history", nil, f.outside, 404)
	f.send(t, "GET", path+"/history", nil, f.viewer, 200)
	other := f.otherCompany(t)
	f.send(t, "GET", "/api/companies/"+other+"/tasks/"+id+"/history", nil, f.founder, 404)
	f.send(t, "GET", "/api/companies/"+other+"/tasks/"+id+"/history", nil, f.member, 403)
	// The next page is refused as soon as the person may not open the task.
	f.db.Model(&Task{}).Where("id = ?", id).Update("owner_id", f.founderID)
	f.send(t, "GET", path+"/history?limit=1&cursor="+first, nil, f.member, 404)
}

func TestMobileTaskEntriesWithRetryKey(t *testing.T) {
	for _, kind := range []struct {
		path, action  string
		body, changed map[string]any
	}{
		{"/comments", "comment_added", map[string]any{"body": "Slab is ready"}, map[string]any{"body": "Slab is not ready"}},
		{"/time", "time_logged", map[string]any{"hours": 1.5, "date": "2026-10-10", "note": "Checks"}, map[string]any{"hours": 2, "date": "2026-10-10", "note": "Checks"}},
		{"/nudge", "owner_nudged", map[string]any{"message": "Any news?"}, map[string]any{"message": "Please answer today"}},
	} {
		t.Run(strings.TrimPrefix(kind.path, "/"), func(t *testing.T) {
			f := newMobileTaskCompany(t)
			id := createTask(t, f.s, f.founder, f.cid, taskBody(f.memberID))
			second := createTask(t, f.s, f.founder, f.cid, taskBody(f.memberID))
			path := f.base + "/tasks/" + id + kind.path
			with := func(body map[string]any, key any) map[string]any {
				out := map[string]any{"retryKey": key}
				for k, v := range body {
					out[k] = v
				}
				return out
			}
			count := func(id string, want int64) {
				t.Helper()
				if n := f.lines(t, id, kind.action); n != want {
					t.Fatalf("%d entries, want %d", n, want)
				}
			}
			one := f.send(t, "POST", path, with(kind.body, "try-1"), f.member, 200)
			two := f.send(t, "POST", path, with(kind.body, "try-1"), f.member, 200)
			if one["id"] != two["id"] {
				t.Fatal("the second try has another entry", one, two)
			}
			count(id, 1)
			// Other content, or the same words on another task, is a conflict.
			f.send(t, "POST", path, with(kind.changed, "try-1"), f.member, 409)
			f.send(t, "POST", f.base+"/tasks/"+second+kind.path, with(kind.body, "try-1"), f.member, 409)
			count(id, 1)
			count(second, 0)
			// The key belongs to one person and one company.
			f.send(t, "POST", path, with(kind.body, "try-1"), f.founder, 200)
			count(id, 2)
			other := f.otherCompany(t)
			f.send(t, "POST", "/api/companies/"+other+"/tasks/"+id+kind.path, with(kind.body, "try-1"), f.founder, 404)
			foreign := createTask(t, f.s, f.founder, other, taskBody(f.founderID))
			f.send(t, "POST", "/api/companies/"+other+"/tasks/"+foreign+kind.path, with(kind.body, "try-1"), f.founder, 200)
			count(foreign, 1)
			for _, key := range []any{nil, "", "  ", 7, strings.Repeat("k", 101)} {
				f.send(t, "POST", path, with(kind.body, key), f.member, 422)
			}
			// Without a key each call adds an entry, as before.
			f.send(t, "POST", path, kind.body, f.member, 200)
			f.send(t, "POST", path, kind.body, f.member, 200)
			count(id, 4)
			f.send(t, "POST", path, with(kind.body, "try-2"), f.outside, 404)
			f.send(t, "POST", path, with(kind.body, "try-2"), f.viewer, 403)
			// A second try is also checked against the access of today.
			f.db.Model(&Task{}).Where("id = ?", id).Update("owner_id", f.founderID)
			f.send(t, "POST", path, with(kind.body, "try-1"), f.member, 404)
			count(id, 4)
		})
	}
}

func TestMobileTaskTimeIsAddedOnce(t *testing.T) {
	f := newMobileTaskCompany(t)
	id := createTask(t, f.s, f.founder, f.cid, taskBody(f.memberID))
	body := map[string]any{"hours": 2.5, "date": "2026-10-10", "note": "Site visit", "retryKey": "hours"}
	ids := make(chan any, 2)
	var wg sync.WaitGroup
	for range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, b, _ := req(t, f.s, "POST", f.base+"/tasks/"+id+"/time", body, f.member)
			ids <- b["id"]
		}()
	}
	wg.Wait()
	if a, b := <-ids, <-ids; a == nil || a != b {
		t.Fatal(a, b)
	}
	if v := f.task(t, id); v.ActualHours != 2.5 || v.Version != 2 {
		t.Fatal(v.ActualHours, v.Version)
	}
	assertNativeTaskFacts(t, f.s)
}

func mobileTaskFile(t *testing.T, s *Server, path, content string, keys []string, c *http.Cookie) (int, map[string]any) {
	t.Helper()
	var buf bytes.Buffer
	m := multipart.NewWriter(&buf)
	for _, key := range keys {
		if e := m.WriteField("retryKey", key); e != nil {
			t.Fatal(e)
		}
	}
	part, e := m.CreateFormFile("file", "proof.txt")
	if e != nil {
		t.Fatal(e)
	}
	_, _ = part.Write([]byte(content))
	_ = m.Close()
	r := httptest.NewRequest("POST", path+"/attachments", &buf)
	r.Header.Set("Content-Type", m.FormDataContentType())
	r.AddCookie(c)
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	b := map[string]any{}
	_ = json.Unmarshal(w.Body.Bytes(), &b)
	return w.Code, b
}

func TestMobileTaskFileWithRetryKey(t *testing.T) {
	f := newMobileTaskCompany(t)
	id := createTask(t, f.s, f.founder, f.cid, taskBody(f.memberID))
	path := f.base + "/tasks/" + id
	key := []string{"photo-1"}
	st, one := mobileTaskFile(t, f.s, path, "Measured 12 m", key, f.member)
	if st != 200 {
		t.Fatal(st, one)
	}
	if st, two := mobileTaskFile(t, f.s, path, "Measured 12 m", key, f.member); st != 200 || two["id"] != one["id"] {
		t.Fatal(st, one, two)
	}
	if st, b := mobileTaskFile(t, f.s, path, "Measured 13 m", key, f.member); st != 409 {
		t.Fatal("another file with the same key", st, b)
	}
	for _, keys := range [][]string{{""}, {strings.Repeat("k", 101)}, {"a", "b"}} {
		if st, _ := mobileTaskFile(t, f.s, path, "Measured 12 m", keys, f.member); st != 422 {
			t.Fatal(len(keys), st)
		}
	}
	if st, _ := mobileTaskFile(t, f.s, path, "Measured 12 m", key, f.outside); st != 404 {
		t.Fatal(st)
	}
	if st, _ := mobileTaskFile(t, f.s, path, "Measured 12 m", key, f.viewer); st != 403 {
		t.Fatal(st)
	}
	other := f.otherCompany(t)
	if st, _ := mobileTaskFile(t, f.s, "/api/companies/"+other+"/tasks/"+id, "Measured 12 m", key, f.founder); st != 404 {
		t.Fatal(st)
	}
	var files int64
	f.db.Model(&Attachment{}).Where("task_id = ?", id).Count(&files)
	if v := f.task(t, id); files != 1 || v.Version != 2 {
		t.Fatal(files, v.Version)
	}
	// The first try was saved. The answer stays true when the task is done.
	f.send(t, "PATCH", path, map[string]any{"version": 2, "status": "done"}, f.member, 200)
	if st, b := mobileTaskFile(t, f.s, path, "Measured 12 m", key, f.member); st != 200 || b["id"] != one["id"] {
		t.Fatal(st, b)
	}
	if st, _ := mobileTaskFile(t, f.s, path, "Measured 12 m", nil, f.member); st != 422 {
		t.Fatal("a done task took a new file", st)
	}
	f.send(t, "PATCH", path, map[string]any{"version": 3, "status": "todo"}, f.member, 200)
	// Without a key each call adds a file, as before.
	for range 2 {
		if st, b := mobileTaskFile(t, f.s, path, "Measured 12 m", nil, f.member); st != 200 {
			t.Fatal(st, b)
		}
	}
	f.db.Model(&Attachment{}).Where("task_id = ?", id).Count(&files)
	if files != 3 {
		t.Fatal(files)
	}
	assertNativeTaskFacts(t, f.s)
}

func TestMobileTaskRepeatsWithTime(t *testing.T) {
	f := newMobileTaskCompany(t)
	body := taskBody(f.founderID)
	body["startDate"] = ""
	body["recurrence"] = "weekly"
	body["deadlineMode"] = "timed"
	body["dueDate"] = "2026-03-04"
	body["dueAt"] = "2026-03-04T16:00:00-05:00"
	body["dueTimezone"] = "America/New_York"
	id := createTask(t, f.s, f.founder, f.cid, body)
	body["dueAt"] = "2026-03-04T16:00:00+05:30"
	f.send(t, "POST", f.base+"/tasks", body, f.founder, 422) // the wrong offset is still refused

	f.send(t, "PATCH", f.base+"/tasks/"+id, map[string]any{"version": 1, "status": "done"}, f.founder, 200)
	for run, want := range []int{1, 0} {
		if n, _, e := f.s.RunAutomations(t.Context()); e != nil || n != want {
			t.Fatalf("run %d made %d tasks: %v", run, n, e)
		}
	}
	var next Task
	if e := f.db.First(&next, "id <> ?", id).Error; e != nil {
		t.Fatal(e)
	}
	// Summer time began on 8 March: 4 pm stays 4 pm, one hour earlier in UTC.
	if next.DueDate != "2026-03-11" || next.DueAt != "2026-03-11T20:00:00Z" || next.DueTimezone != "America/New_York" || next.DeadlineMode != "timed" {
		t.Fatal(next.DueDate, next.DueAt, next.DueTimezone, next.DeadlineMode)
	}
	if next.OriginalDueDate != next.DueDate || next.OriginalDueAt != next.DueAt || next.OriginalDueTimezone != next.DueTimezone || next.OriginalDeadlineMode != "timed" {
		t.Fatal("the new task shows the first deadline of the old one", next.OriginalDueDate, next.OriginalDueAt)
	}
	if next.Status != "todo" || next.Recurrence != "weekly" || next.SubmissionNote != "" || next.SubmittedAt != "" {
		t.Fatal(next.Status, next.Recurrence, next.SubmissionNote, next.SubmittedAt)
	}
	assertNativeTaskFacts(t, f.s)
	// The server made this one, so there is nothing to undo for the person.
	f.send(t, "POST", f.base+"/tasks/"+next.ID+"/take-back", nil, f.founder, 403)
	// The person can go on working with it.
	f.send(t, "PATCH", f.base+"/tasks/"+next.ID, map[string]any{"version": 1, "recurrence": "monthly"}, f.founder, 200)
}

func TestMobileTaskRepeatAllDayAsBefore(t *testing.T) {
	f := newMobileTaskCompany(t)
	body := taskBody(f.founderID)
	body["startDate"] = ""
	body["recurrence"] = "daily"
	id := createTask(t, f.s, f.founder, f.cid, body)
	f.send(t, "PATCH", f.base+"/tasks/"+id, map[string]any{"version": 1, "status": "done"}, f.founder, 200)
	if n, _, e := f.s.RunAutomations(t.Context()); e != nil || n != 1 {
		t.Fatal(n, e)
	}
	var next Task
	if e := f.db.First(&next, "id <> ?", id).Error; e != nil {
		t.Fatal(e)
	}
	if next.DueDate != "2026-10-21" || next.OriginalDueDate != "2026-10-21" || next.DeadlineMode != "all_day" || next.DueAt != "" || next.OriginalDueAt != "" || next.DueTimezone != "" {
		t.Fatal(next.DueDate, next.DeadlineMode, next.DueAt, next.OriginalDueAt)
	}
}

func TestMobileTaskNextTimedDeadline(t *testing.T) {
	for _, v := range []struct{ name, zone, date, at, recurrence, wantDate, want string }{
		{"month end", "Asia/Kolkata", "2026-01-31", "2026-01-31T10:30:00Z", "monthly", "2026-02-28", "2026-02-28T10:30:00Z"},
		{"daily with seconds", "UTC", "2026-01-31", "2026-01-31T10:30:15Z", "daily", "2026-02-01", "2026-02-01T10:30:15Z"},
		{"winter time comes", "America/New_York", "2026-10-28", "2026-10-28T20:00:00Z", "weekly", "2026-11-04", "2026-11-04T21:00:00Z"},
		{"the time does not exist", "America/New_York", "2026-03-01", "2026-03-01T07:30:00Z", "weekly", "2026-03-08", "2026-03-08T07:30:00Z"},
		{"the time exists twice", "America/New_York", "2026-10-25", "2026-10-25T05:30:00Z", "weekly", "2026-11-01", "2026-11-01T05:30:00Z"},
	} {
		t.Run(v.name, func(t *testing.T) {
			task := Task{DeadlineMode: "timed", DueDate: v.date, DueAt: DeadlineInstant(v.at), DueTimezone: v.zone, Recurrence: v.recurrence}
			if e := validateDeadline(&task); e != nil {
				t.Fatal(e)
			}
			date := advanceDate(task.DueDate, task.Recurrence)
			at, e := nextTimedDeadline(task, date)
			if e != nil || date != v.wantDate || string(at) != v.want {
				t.Fatal(date, at, e)
			}
			// The next task must pass the same check as every other task.
			task.DueDate, task.DueAt = date, at
			if e := validateDeadline(&task); e != nil {
				t.Fatal(e)
			}
		})
	}
}
