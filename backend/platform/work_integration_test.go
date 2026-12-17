package platform

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"sort"
	"strings"
	"testing"

	"gorm.io/gorm"
)

// T049.01: room tabs hold existing project/task IDs; every read re-checks
// both the room and the record, and an unreadable record is a uniform
// "unavailable" tab (no ID, no title, same shape whatever the reason).
func TestRoomTabsLinkExistingIDsAndCheckAccessAtReadTime(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	base := "/api/companies/" + cid
	room := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	tabs := base + "/conversations/" + room + "/tabs"
	private := createTask(t, s, c, cid, taskBody(owner))
	mine := createTask(t, s, mc, cid, taskBody(uid))
	project := financeOK(t, s, "POST", base+"/projects", map[string]any{"name": "Apollo", "ownerId": owner, "status": "active"}, c)["id"].(string)

	// Creating a tab needs read access to the record: uniform 404 otherwise.
	if st, _, _ := req(t, s, "POST", tabs, map[string]any{"kind": "task", "targetId": private}, mc); st != 404 {
		t.Fatal("tab for an unreadable task", st)
	}
	if st, _, _ := req(t, s, "POST", tabs, map[string]any{"kind": "task", "targetId": "tsk_missing"}, c); st != 404 {
		t.Fatal("tab for a missing task", st)
	}
	if st, _, _ := req(t, s, "POST", tabs, map[string]any{"kind": "goal", "targetId": project}, c); st != 422 {
		t.Fatal("unknown tab kind", st)
	}
	privateTab := financeOK(t, s, "POST", tabs, map[string]any{"kind": "task", "targetId": private}, c)["tab"].(map[string]any)
	if again := financeOK(t, s, "POST", tabs, map[string]any{"kind": "task", "targetId": private}, c)["tab"].(map[string]any); again["id"] != privateTab["id"] {
		t.Fatal("tab retry duplicated", again, privateTab)
	}
	mineTab := financeOK(t, s, "POST", tabs, map[string]any{"kind": "task", "targetId": mine}, mc)["tab"].(map[string]any)
	projectTab := financeOK(t, s, "POST", tabs, map[string]any{"kind": "project", "targetId": project}, c)["tab"].(map[string]any)

	byID := func(cookie *http.Cookie) (map[string]map[string]any, string) {
		t.Helper()
		st, b, w := req(t, s, "GET", tabs, nil, cookie)
		if st != 200 {
			t.Fatalf("tabs %d %s", st, w.Body.String())
		}
		out := map[string]map[string]any{}
		for _, raw := range b["tabs"].([]any) {
			tab := raw.(map[string]any)
			out[tab["id"].(string)] = tab
		}
		return out, w.Body.String()
	}
	founder, _ := byID(c)
	if tab := founder[privateTab["id"].(string)]; tab["state"] != "available" || tab["task"].(map[string]any)["id"] != private || tab["targetId"] != private {
		t.Fatal("founder task tab", tab)
	}
	if tab := founder[projectTab["id"].(string)]; tab["state"] != "available" || tab["project"].(map[string]any)["name"] != "Apollo" {
		t.Fatal("founder project tab", tab)
	}
	member, raw := byID(mc)
	if member[mineTab["id"].(string)]["state"] != "available" {
		t.Fatal("own task tab", member)
	}
	hidden := member[privateTab["id"].(string)]
	if hidden["state"] != "unavailable" || hidden["targetId"] != nil || hidden["kind"] != nil || strings.Contains(raw, private) {
		t.Fatal("unreadable task leaked", raw)
	}
	if member[projectTab["id"].(string)]["state"] != "unavailable" || strings.Contains(raw, "Apollo") || strings.Contains(raw, project) {
		t.Fatal("unreadable project leaked", raw)
	}
	// Access is checked at read time: joining the project shows the tab,
	// leaving it hides it again, with the same uniform shape as never.
	financeOK(t, s, "PATCH", base+"/projects/"+project, map[string]any{"version": 1, "memberIds": []string{uid}}, c)
	if member, _ = byID(mc); member[projectTab["id"].(string)]["state"] != "available" {
		t.Fatal("project membership not honoured at read time", member)
	}
	financeOK(t, s, "PATCH", base+"/projects/"+project, map[string]any{"version": 2, "memberIds": []string{}}, c)
	member, raw = byID(mc)
	lost, never := member[projectTab["id"].(string)], member[privateTab["id"].(string)]
	if lost["state"] != "unavailable" || strings.Contains(raw, "Apollo") {
		t.Fatal("lost project access still previews", raw)
	}
	if keys(lost) != keys(never) {
		t.Fatalf("unavailable shapes differ: %v vs %v", lost, never)
	}
	// Outside the room: uniform 404, whatever the record access.
	addPerson(t, s, c, cid, "viewer@example.com", "viewer")
	vc := login(t, s, "viewer@example.com")
	if st, _, _ := req(t, s, "GET", tabs, nil, vc); st != 404 {
		t.Fatal("tabs outside the room", st)
	}
	if st, _, _ := req(t, s, "POST", tabs, map[string]any{"kind": "task", "targetId": private}, vc); st != 404 {
		t.Fatal("tab create outside the room", st)
	}
	// Removal: the creator or a room manager; others are denied.
	tabPath := tabs + "/" + privateTab["id"].(string)
	if st, _, _ := req(t, s, "DELETE", tabPath, nil, mc); st != 403 {
		t.Fatal("member removed another person's tab", st)
	}
	financeOK(t, s, "DELETE", tabs+"/"+mineTab["id"].(string), nil, mc)
	financeOK(t, s, "DELETE", tabPath, nil, c)
	if st, _, _ := req(t, s, "DELETE", tabPath, nil, c); st != 404 {
		t.Fatal("removed tab removed again", st)
	}
	if founder, _ = byID(c); len(founder) != 1 {
		t.Fatal("removed tabs still listed", founder)
	}
	// A removed tab can be pinned again (a new tab).
	if again := financeOK(t, s, "POST", tabs, map[string]any{"kind": "task", "targetId": private}, c)["tab"].(map[string]any); again["id"] == privateTab["id"] {
		t.Fatal("re-pin reused the removed tab")
	}
	var audits int64
	s.db.Model(&Activity{}).Where("company_id=? AND task_id LIKE ?", cid, "connect:room_tab:%").Count(&audits)
	if audits < 5 {
		t.Fatal("tab changes not audited", audits)
	}
	// An archived room keeps its tabs readable but frozen.
	financeOK(t, s, "PATCH", base+"/conversations/"+room, map[string]any{"expectedVersion": 1, "archived": true}, c)
	founder, _ = byID(c)
	for id, tab := range founder {
		if tab["canRemove"] != false {
			t.Fatal("archived tab removable", tab)
		}
		if st, _, _ := req(t, s, "DELETE", tabs+"/"+id, nil, c); st != 403 {
			t.Fatal("archived tab removed", st)
		}
	}
	if st, _, _ := req(t, s, "POST", tabs, map[string]any{"kind": "project", "targetId": project}, c); st != 403 {
		t.Fatal("pinned in an archived room", st)
	}
}

func keys(m map[string]any) string {
	out := []string{}
	for k := range m {
		if k != "id" && k != "position" && k != "canRemove" {
			out = append(out, k)
		}
	}
	sort.Strings(out)
	return strings.Join(out, ",")
}

// A channel in a project space shows the space's project as an implicit tab
// (the existing project ID), subject to the same read-time check.
func TestProjectSpaceChannelShowsImplicitProjectTab(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	project := financeOK(t, s, "POST", "/api/companies/"+cid+"/projects", map[string]any{"name": "Apollo", "ownerId": owner, "status": "active"}, c)["id"].(string)
	sid := createSpace(t, s, c, cid, map[string]any{"name": "Apollo", "kind": "project", "projectId": project, "icon": "", "memberIds": []string{uid}})["id"].(string)
	channel := createRoom(t, s, c, cid, map[string]any{"title": "general", "kind": "channel", "public": true, "spaceId": sid})
	tabs := "/api/companies/" + cid + "/conversations/" + channel + "/tabs"
	first := financeOK(t, s, "GET", tabs, nil, c)["tabs"].([]any)
	if len(first) != 1 || first[0].(map[string]any)["implicit"] != true || first[0].(map[string]any)["project"].(map[string]any)["id"] != project {
		t.Fatal("implicit project tab", first)
	}
	if st, _, _ := req(t, s, "DELETE", tabs+"/"+first[0].(map[string]any)["id"].(string), nil, c); st != 404 {
		t.Fatal("implicit tab removed", st)
	}
	// Explicitly pinning the space's own project is answered exactly like a
	// duplicate pin: 200 with the existing (implicit) tab, no row, no audit.
	var audits int64
	s.db.Model(&Activity{}).Where("company_id=? AND task_id LIKE ?", cid, "connect:room_tab:%").Count(&audits)
	st, pinned, rw := req(t, s, "POST", tabs, map[string]any{"kind": "project", "targetId": project}, c)
	if st != 200 || pinned["tab"].(map[string]any)["id"] != "space:"+sid || pinned["tab"].(map[string]any)["implicit"] != true {
		t.Fatal("space project pin", st, rw.Body.String())
	}
	var rows, after int64
	s.db.Model(&ConnectRoomTab{}).Where("company_id=? AND conversation_id=?", cid, channel).Count(&rows)
	s.db.Model(&Activity{}).Where("company_id=? AND task_id LIKE ?", cid, "connect:room_tab:%").Count(&after)
	if rows != 0 || after != audits {
		t.Fatal("space project pin stored a tab", rows, audits, after)
	}
	if l := financeOK(t, s, "GET", tabs, nil, c)["tabs"].([]any); len(l) != 1 {
		t.Fatal("space project listed twice", l)
	}
	member := financeOK(t, s, "GET", tabs, nil, mc)["tabs"].([]any)
	if len(member) != 1 || member[0].(map[string]any)["state"] != "unavailable" {
		t.Fatal("space membership granted project access", member)
	}
}

// T049.02/T049.04: a message's link previews (task, expense, intake, record)
// re-check the room/message and each destination at read time; anything the
// reader cannot read now is one uniform {"state":"unavailable"} entry.
func TestMessageLinkPreviewsCheckBothEndsAtReadTime(t *testing.T) {
	w := newWorkRegression(t)
	s, f := w.f.s, w.f
	m := sendMessage(t, s, w.requesterC, f.cid, w.room, "links-src", "Order material and plan delivery")
	mid := m["id"].(string)
	tid := financeOK(t, s, "POST", w.root+"/task-conversions", conversionInput(m, taskBody(w.requester), "links-task"), w.requesterC)["id"].(string)
	expenseInput := conversionInput(m, nil, "links-expense")
	delete(expenseInput, "task")
	expenseInput["expense"] = f.expense(900)
	eid := financeOK(t, s, "POST", w.root+"/expense-conversions", expenseInput, w.requesterC)["id"].(string)
	rid := financeOK(t, s, "POST", w.root+"/requests", map[string]any{"retryKey": "links-intake", "anchorMessageId": mid, "sourceRevision": 1, "expectedPolicyVersion": 2, "departmentId": f.department, "title": "Material", "summary": "Selected"}, w.requesterC)["id"].(string)
	rec := financeOK(t, s, "POST", w.root+"/records", map[string]any{"retryKey": "links-record", "kind": "ack", "anchorMessageId": mid, "sourceRevision": 1, "title": "Read the plan", "body": "Please acknowledge", "recipientIds": []string{w.finance}}, w.requesterC)["id"].(string)
	path := w.root + "/messages/" + mid + "/links"
	read := func(c *http.Cookie) (map[string]map[string]any, int, string) {
		t.Helper()
		st, b, rw := req(t, s, "GET", path, nil, c)
		if st != 200 {
			t.Fatalf("links %d %s", st, rw.Body.String())
		}
		out, unavailable := map[string]map[string]any{}, 0
		for _, raw := range b["links"].([]any) {
			l := raw.(map[string]any)
			if l["state"] == "unavailable" {
				if len(l) != 1 {
					t.Fatalf("unavailable link carries detail: %v", l)
				}
				unavailable++
				continue
			}
			out[l["kind"].(string)] = l
		}
		return out, unavailable, rw.Body.String()
	}
	links, unavailable, _ := read(w.requesterC)
	if unavailable != 0 || links["task"]["id"] != tid || links["expense"]["id"] != eid || links["intake"]["id"] != rid || links["record"]["id"] != rec || links["task"]["outOfDate"] != false {
		t.Fatal("requester links", links, unavailable)
	}
	// The outsider (room member, no destination access) gets one uniform
	// entry per task, expense and intake; the record addressed only to
	// finance is omitted entirely (no entry, no count).
	links, unavailable, raw := read(w.outsiderC)
	if len(links) != 0 || unavailable != 3 {
		t.Fatal("outsider links", links, unavailable)
	}
	for _, secret := range []string{tid, eid, rid, rec, "Material", "Read the plan", "A concrete delivery"} {
		if strings.Contains(raw, secret) {
			t.Fatalf("outsider sees %s: %s", secret, raw)
		}
	}
	links, unavailable, _ = read(w.financeC)
	if links["expense"]["id"] != eid || links["record"]["id"] != rec || links["task"] != nil || links["intake"] != nil || unavailable != 2 {
		t.Fatal("finance links", links, unavailable)
	}
	// Exact revision: an edited source flags the task link out of date.
	financeOK(t, s, "PATCH", w.root+"/messages/"+mid, map[string]any{"expectedRevision": 1, "body": "Edited plan"}, w.requesterC)
	if links, _, _ = read(w.requesterC); links["task"]["outOfDate"] != true || links["task"]["sourceRevision"] != float64(1) || links["task"]["currentRevision"] != float64(2) {
		t.Fatal("stale source not flagged", links["task"])
	}
	// Losing destination access later (finance role removed) hides the
	// expense at the next read; the room stays readable.
	financeOK(t, s, "PATCH", f.base()+"/people/"+w.finance, map[string]any{"role": "member"}, f.cookie)
	financeC := login(t, s, "finance@example.com")
	if links, unavailable, _ = read(financeC); links["expense"] != nil || unavailable != 3 {
		t.Fatal("lost finance access still previews", links, unavailable)
	}
	// Outside the room: uniform 404.
	if st, _, _ := req(t, s, "GET", path, nil, w.viewerC); st != 404 {
		t.Fatal("links outside the room", st)
	}
	// A removed message is still a tombstone in the readable room: 200 with
	// no previews (a 404 would read as "room lost" to the client).
	financeOK(t, s, "PATCH", w.root+"/messages/"+mid, map[string]any{"expectedRevision": 2, "removed": true}, w.requesterC)
	st, b, rw := req(t, s, "GET", path, nil, w.requesterC)
	if st != 200 || len(b["links"].([]any)) != 0 {
		t.Fatal("links of a removed message", st, rw.Body.String())
	}
}

// A structured record's existence is confidential to its audience: a room
// member never addressed by it gets no entry and no count in the message's
// link previews; a former recipient (addressed by an earlier revision, not
// the current one) gets the uniform unavailable entry.
func TestMessageLinkRecordsOmitNonRecipientsAndHideFormerOnes(t *testing.T) {
	w := newWorkRegression(t)
	s, f := w.f.s, w.f
	m := sendMessage(t, s, w.requesterC, f.cid, w.room, "record-src", "Please acknowledge the plan")
	mid := m["id"].(string)
	rec := financeOK(t, s, "POST", w.root+"/records", map[string]any{"retryKey": "record-only", "kind": "ack", "anchorMessageId": mid, "sourceRevision": 1, "title": "Confidential acknowledgement", "body": "Please acknowledge", "recipientIds": []string{w.finance}}, w.requesterC)["id"].(string)
	path := w.root + "/messages/" + mid + "/links"
	read := func(c *http.Cookie) []any {
		t.Helper()
		st, b, rw := req(t, s, "GET", path, nil, c)
		if st != 200 {
			t.Fatalf("links %d %s", st, rw.Body.String())
		}
		if c == w.outsiderC && (strings.Contains(rw.Body.String(), rec) || strings.Contains(rw.Body.String(), "Confidential")) {
			t.Fatalf("record leaked: %s", rw.Body.String())
		}
		return b["links"].([]any)
	}
	if l := read(w.financeC); len(l) != 1 || l[0].(map[string]any)["id"] != rec {
		t.Fatal("recipient", l)
	}
	// Never a recipient: nothing at all.
	if l := read(w.outsiderC); len(l) != 0 {
		t.Fatal("non-recipient sees the record", l)
	}
	// Former recipient: finance stays addressed by revision 1 only while the
	// record moves to a revision that no longer includes them (revisions
	// copy recipients today, so the state is set up directly).
	var record CommunicationRecord
	if e := s.db.First(&record, "id=?", rec).Error; e != nil {
		t.Fatal(e)
	}
	if e := s.db.Model(&CommunicationRecord{}).Where("id=?", rec).Update("revision", record.Revision+1).Error; e != nil {
		t.Fatal(e)
	}
	l := read(w.financeC)
	if len(l) != 1 || l[0].(map[string]any)["state"] != "unavailable" || len(l[0].(map[string]any)) != 1 {
		t.Fatal("former recipient", l)
	}
	// The non-recipient still sees nothing; the creator still sees it.
	if l := read(w.outsiderC); len(l) != 0 {
		t.Fatal("non-recipient after revision", l)
	}
	if l := read(w.requesterC); len(l) != 1 || l[0].(map[string]any)["id"] != rec {
		t.Fatal("creator", l)
	}
}

// The task side of a message<->task link: the reader must be able to read
// the task (else 404) and, separately, the source room and message now
// (else a uniform unavailable source).
func TestTaskConversationSourcesCheckRoomAccessAtReadTime(t *testing.T) {
	w := newWorkRegression(t)
	s, f := w.f.s, w.f
	m := sendMessage(t, s, w.requesterC, f.cid, w.room, "task-side", "Prepare the plan")
	tid := financeOK(t, s, "POST", w.root+"/task-conversions", conversionInput(m, taskBody(w.requester), "task-side"), w.requesterC)["id"].(string)
	path := f.base() + "/tasks/" + tid + "/conversation-sources"
	b := financeOK(t, s, "GET", path, nil, w.requesterC)
	src := b["sources"].([]any)
	if len(src) != 1 || src[0].(map[string]any)["state"] != "available" || src[0].(map[string]any)["messageId"] != m["id"] || src[0].(map[string]any)["conversationId"] != w.room || src[0].(map[string]any)["outOfDate"] != false {
		t.Fatal("source", src)
	}
	// The viewer reads every task but is not in the room.
	st, vb, vw := req(t, s, "GET", path, nil, w.viewerC)
	if st != 200 || len(vb["sources"].([]any)) != 1 || vb["sources"].([]any)[0].(map[string]any)["state"] != "unavailable" || len(vb["sources"].([]any)[0].(map[string]any)) != 1 || strings.Contains(vw.Body.String(), w.room) || strings.Contains(vw.Body.String(), m["id"].(string)) {
		t.Fatal("room leaked through the task", st, vw.Body.String())
	}
	// The room member without task access: uniform 404.
	if st, _, _ := req(t, s, "GET", path, nil, w.outsiderC); st != 404 {
		t.Fatal("unreadable task", st)
	}
	// Losing room access later hides the source for the task owner too.
	financeOK(t, s, "POST", w.root+"/members", map[string]any{"expectedVersion": 2, "userId": w.requester, "role": "member", "active": false}, f.cookie)
	b = financeOK(t, s, "GET", path, nil, w.requesterC)
	if b["sources"].([]any)[0].(map[string]any)["state"] != "unavailable" {
		t.Fatal("removed member still sees the source", b)
	}
	// Another tenant: uniform 404 under either company path.
	other := financeOK(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.cookie)["id"].(string)
	addPerson(t, s, f.cookie, other, "eve@example.com", "member")
	eve := login(t, s, "eve@example.com")
	for _, p := range []string{path, "/api/companies/" + other + "/tasks/" + tid + "/conversation-sources"} {
		if st, _, _ := req(t, s, "GET", p, nil, eve); st != 404 {
			t.Fatal("cross tenant", p, st)
		}
	}
}

func seamAccess(t *testing.T, s *Server, c *http.Cookie, cid string) *access {
	t.Helper()
	r := httptest.NewRequest("GET", "/", nil)
	r.AddCookie(c)
	r.SetPathValue("cid", cid)
	a, e := s.access(r)
	if e != nil {
		t.Fatal(e)
	}
	return a
}

func runSeam(s *Server, a *access, item ApprovedActionItem) (ActionItemTaskResult, error) {
	var out ActionItemTaskResult
	e := s.db.Transaction(func(tx *gorm.DB) error {
		var e error
		out, e = s.createTaskFromApprovedActionItem(tx, a, item)
		return e
	})
	return out, e
}

func status(e error) int {
	var api *apiError
	if errors.As(e, &api) {
		return api.Status
	}
	if e != nil {
		return 500
	}
	return 200
}

func rawTask(t *testing.T, fields map[string]any) map[string]json.RawMessage {
	t.Helper()
	out := map[string]json.RawMessage{}
	for k, v := range fields {
		b, e := json.Marshal(v)
		if e != nil {
			t.Fatal(e)
		}
		out[k] = b
	}
	return out
}

// T049.03 seam for T046: one approved meeting action item becomes one task
// through the task engine, idempotently by source hash. Nothing is inferred
// from attendance: the owner is explicit, attendees are not collaborators,
// no time or HR record is written, and the task audience is the task's own.
func TestApprovedActionItemSeamIsIdempotentAndInfersNothingFromAttendance(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	configureTestLiveKit(s, newMatrixLiveKit(t).server.URL)
	attendee := addPerson(t, s, c, cid, "attendee@example.com", "member")
	ac := login(t, s, "attendee@example.com")
	room := newConversation(t, s, c, cid, []string{owner, uid, attendee}, "group")
	base := "/api/companies/" + cid
	call := financeOK(t, s, "POST", base+"/conversations/"+room+"/calls", map[string]any{"kind": "audio", "retryKey": "meeting"}, c)["id"].(string)
	device := financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Attendee"}, ac)["id"].(string)
	financeOK(t, s, "POST", base+"/calls/"+call+"/token", map[string]any{"deviceId": device}, ac)
	hash := strings.Repeat("ab", 32)
	fa := seamAccess(t, s, c, cid)
	item := ApprovedActionItem{CallID: call, SourceHash: hash, Approved: true, ApprovedBy: owner, Task: rawTask(t, taskBody(uid))}
	for name, bad := range map[string]ApprovedActionItem{
		"unapproved":     {CallID: call, SourceHash: hash, Approved: false, ApprovedBy: owner, Task: item.Task},
		"other approver": {CallID: call, SourceHash: hash, Approved: true, ApprovedBy: uid, Task: item.Task},
		"bad hash":       {CallID: call, SourceHash: "short", Approved: true, ApprovedBy: owner, Task: item.Task},
		"no owner":       {CallID: call, SourceHash: hash, Approved: true, ApprovedBy: owner, Task: rawTask(t, map[string]any{"title": "Inferred owner", "dueDate": "2026-10-20"})},
		"unknown field":  {CallID: call, SourceHash: hash, Approved: true, ApprovedBy: owner, Task: rawTask(t, map[string]any{"ownerId": uid, "title": "X", "attendees": []string{attendee}})},
	} {
		if _, e := runSeam(s, fa, bad); status(e) != 422 {
			t.Fatalf("%s: %v", name, e)
		}
	}
	// The owner is checked on the canonical value: padded, escaped or blank
	// spellings of "no owner" are refused with the same message.
	for _, raw := range []string{`""`, ` "" `, "null", " null\n", `" "`, "\"\\u0020\"", "7", "{}"} {
		fields := rawTask(t, taskBody(uid))
		fields["ownerId"] = json.RawMessage(raw)
		_, e := runSeam(s, fa, ApprovedActionItem{CallID: call, SourceHash: hash, Approved: true, ApprovedBy: owner, Task: fields})
		if status(e) != 422 || !strings.Contains(e.Error(), "owner explicitly") {
			t.Fatalf("owner %q: %v", raw, e)
		}
	}
	if _, e := runSeam(s, fa, ApprovedActionItem{CallID: "call_missing", SourceHash: hash, Approved: true, ApprovedBy: owner, Task: item.Task}); status(e) != 404 {
		t.Fatal("missing meeting", e)
	}
	first, e := runSeam(s, fa, item)
	if e != nil || first.Outcome != "created" || first.TaskID == "" {
		t.Fatal(first, e)
	}
	again, e := runSeam(s, fa, item)
	if e != nil || again.TaskID != first.TaskID || again.Outcome != "existing" {
		t.Fatal("retry", again, e)
	}
	changed := item
	changed.Task = rawTask(t, map[string]any{"title": "Changed after review", "ownerId": uid, "dueDate": "2026-10-20"})
	if _, e := runSeam(s, fa, changed); status(e) != 409 {
		t.Fatal("changed retry", e)
	}
	var task Task
	if e := s.db.First(&task, "id=?", first.TaskID).Error; e != nil {
		t.Fatal(e)
	}
	if task.OwnerID != uid || len(task.Collaborators) != 0 || task.CreatedBy != owner {
		t.Fatalf("attendance inferred into the task %+v", task)
	}
	var times, notes int64
	s.db.Model(&TimeEntry{}).Where("company_id=?", cid).Count(&times)
	if times != 0 {
		t.Fatal("meeting attendance became time entries", times)
	}
	s.db.Model(&Activity{}).Where("company_id=? AND task_id=?", cid, "connect:meeting:"+call).Count(&notes)
	if notes != 1 {
		t.Fatal("seam audit", notes)
	}
	// A member may only create work for themselves (task engine rule), even
	// from an approved item; outside the meeting room it is not found.
	ma := seamAccess(t, s, mc, cid)
	other := ApprovedActionItem{CallID: call, SourceHash: strings.Repeat("cd", 32), Approved: true, ApprovedBy: uid, Task: rawTask(t, taskBody(owner))}
	if _, e := runSeam(s, ma, other); status(e) != 403 {
		t.Fatal("member assigned work to the founder", e)
	}
	outsider := addPerson(t, s, c, cid, "outsider@example.com", "admin")
	oa := seamAccess(t, s, login(t, s, "outsider@example.com"), cid)
	if _, e := runSeam(s, oa, ApprovedActionItem{CallID: call, SourceHash: strings.Repeat("ef", 32), Approved: true, ApprovedBy: outsider, Task: item.Task}); status(e) != 404 {
		t.Fatal("outside the meeting room", e)
	}
	// Meeting -> task links: re-checked at read time; the attendee cannot
	// read the task, so it is unavailable to them.
	links := base + "/calls/" + call + "/work-links"
	if l := financeOK(t, s, "GET", links, nil, c)["tasks"].([]any); len(l) != 1 || l[0].(map[string]any)["id"] != first.TaskID {
		t.Fatal("founder meeting links", l)
	}
	st, b, rw := req(t, s, "GET", links, nil, ac)
	if st != 200 || len(b["tasks"].([]any)) != 1 || b["tasks"].([]any)[0].(map[string]any)["state"] != "unavailable" || strings.Contains(rw.Body.String(), first.TaskID) {
		t.Fatal("attendee meeting links", rw.Body.String())
	}
	if st, _, _ := req(t, s, "GET", links, nil, login(t, s, "outsider@example.com")); st != 404 {
		t.Fatal("meeting links outside the room", st)
	}
}

// Two concurrent calls for the same approved item yield exactly one task and
// one ledger row: one "created", the other "existing" (READ COMMITTED: it
// waits on the meeting row lock, then sees the winner) or 409 (the ledger
// primary key, if its snapshot predates the winner).
func TestApprovedActionItemSeamConcurrentDuplicateCreatesOneTask(t *testing.T) {
	s, c, cid, owner, uid, _ := conversationFixture(t)
	configureTestLiveKit(s, newMatrixLiveKit(t).server.URL)
	room := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	call := financeOK(t, s, "POST", "/api/companies/"+cid+"/conversations/"+room+"/calls", map[string]any{"kind": "audio", "retryKey": "race"}, c)["id"].(string)
	fa := seamAccess(t, s, c, cid)
	item := ApprovedActionItem{CallID: call, SourceHash: strings.Repeat("9f", 32), Approved: true, ApprovedBy: owner, Task: rawTask(t, taskBody(uid))}
	type result struct {
		out ActionItemTaskResult
		err error
	}
	results := make(chan result, 2)
	start := make(chan struct{})
	for range 2 {
		go func() {
			<-start
			out, err := runSeam(s, fa, item)
			results <- result{out, err}
		}()
	}
	close(start)
	created, existing, conflicts := 0, 0, 0
	var taskID string
	for range 2 {
		r := <-results
		switch {
		case r.err == nil && r.out.Outcome == "created":
			created++
			taskID = r.out.TaskID
		case r.err == nil && r.out.Outcome == "existing":
			existing++
		case status(r.err) == 409:
			conflicts++
		default:
			t.Fatalf("unexpected seam result %+v %v", r.out, r.err)
		}
	}
	if created != 1 || existing+conflicts != 1 {
		t.Fatal("concurrent duplicate", created, existing, conflicts)
	}
	var tasks, ledger int64
	s.db.Model(&Task{}).Where("company_id=? AND title=?", cid, taskBody(uid)["title"]).Count(&tasks)
	s.db.Model(&CommunicationActionItemTask{}).Where("company_id=? AND source_hash=?", cid, item.SourceHash).Count(&ledger)
	if tasks != 1 || ledger != 1 {
		t.Fatal("one item became several tasks", tasks, ledger)
	}
	// Canonical request hash: the same values with different JSON spelling
	// (here whitespace) are the same item.
	respelled := map[string]json.RawMessage{}
	for k, v := range item.Task {
		respelled[k] = append(json.RawMessage(" "), v...)
	}
	again, e := runSeam(s, fa, ApprovedActionItem{CallID: call, SourceHash: item.SourceHash, Approved: true, ApprovedBy: owner, Task: respelled})
	if e != nil || again.Outcome != "existing" || again.TaskID != taskID {
		t.Fatal("re-encoded item", again, e)
	}
	bad := map[string]json.RawMessage{}
	for k, v := range item.Task {
		bad[k] = v
	}
	bad["title"] = json.RawMessage(`"x" "y"`)
	if _, e := runSeam(s, fa, ApprovedActionItem{CallID: call, SourceHash: strings.Repeat("8e", 32), Approved: true, ApprovedBy: owner, Task: bad}); status(e) != 422 {
		t.Fatal("malformed task value", e)
	}
}

// Migration 87 (94 on the task branch) is mirrored byte for byte for Encore and declares every
// column the GORM models write.
func TestMigration87MirrorsAndCoversModels(t *testing.T) {
	up, e := os.ReadFile("../migrations/87_connect_work_integration.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"87_connect_work_integration.up.sql", "87_connect_work_integration.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	s, _ := testServer(t)
	for _, model := range []any{&ConnectRoomTab{}, &CommunicationActionItemTask{}} {
		statement := &gorm.Statement{DB: s.db}
		if e := statement.Parse(model); e != nil {
			t.Fatal(e)
		}
		if !bytes.Contains(up, []byte("CREATE TABLE "+statement.Schema.Table+" (")) {
			t.Fatalf("table %s missing", statement.Schema.Table)
		}
		for _, field := range statement.Schema.Fields {
			if field.DBName != "" && !bytes.Contains(up, []byte("\n "+field.DBName+" ")) {
				t.Errorf("%s.%s is not created by migration 87", statement.Schema.Table, field.DBName)
			}
		}
	}
}
