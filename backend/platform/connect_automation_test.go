package platform

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T050: workflow automation and scoped integrations. Everything here is off
// by default behind tenant flags; a company admin turns a flag on (audited).

type automationFixture struct {
	t                *testing.T
	s                *Server
	ownerC, memberC  *http.Cookie
	cid, owner, uid  string
	room             string
	base, roomBase   string
	serviceAccountID string
}

func newAutomationFixture(t *testing.T) *automationFixture {
	t.Helper()
	s, c, cid, owner, uid, mc := conversationFixture(t)
	key := make([]byte, 32)
	if _, e := rand.Read(key); e != nil {
		t.Fatal(e)
	}
	s.opts.MFAEncryptionKey = key
	f := &automationFixture{t: t, s: s, ownerC: c, memberC: mc, cid: cid, owner: owner, uid: uid}
	f.room = newConversation(t, s, c, cid, []string{owner, uid}, "group")
	f.base = "/api/companies/" + cid
	f.roomBase = f.base + "/conversations/" + f.room + "/automation"
	return f
}

func (f *automationFixture) enable(feature string) {
	f.t.Helper()
	financeOK(f.t, f.s, "PUT", f.base+"/connect/v2/features/"+feature, map[string]any{"enabled": true}, f.ownerC)
}

func (f *automationFixture) serviceAccount(rooms []string, actions []string) string {
	f.t.Helper()
	b := financeOK(f.t, f.s, "POST", f.base+"/connect/v2/automation/service-accounts", map[string]any{"name": "Ops bot", "roomIds": rooms, "actions": actions}, f.ownerC)
	return b["serviceAccount"].(map[string]any)["id"].(string)
}

func (f *automationFixture) workflow(body map[string]any) map[string]any {
	f.t.Helper()
	return financeOK(f.t, f.s, "POST", f.roomBase+"/workflows", body, f.ownerC)["workflow"].(map[string]any)
}

func (f *automationFixture) mint(sa string, body map[string]any) (string, string) {
	f.t.Helper()
	b := financeOK(f.t, f.s, "POST", f.base+"/connect/v2/automation/service-accounts/"+sa+"/tokens", body, f.ownerC)
	return b["token"].(map[string]any)["id"].(string), b["secret"].(string)
}

// hook submits an inbound form with a service-account token.
func hook(t *testing.T, s *Server, cid, wf, token, key string, body any) (int, map[string]any) {
	t.Helper()
	return hookWith(t, s, cid, wf, token, key, body, nil)
}

func hookWith(t *testing.T, s *Server, cid, wf, token, key string, body any, headers map[string]string) (int, map[string]any) {
	t.Helper()
	raw, _ := json.Marshal(body)
	r := httptest.NewRequest("POST", "/api/companies/"+cid+"/connect/v2/automation/hooks/"+wf, bytes.NewReader(raw))
	r.Header.Set("Content-Type", "application/json")
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	if key != "" {
		r.Header.Set("Idempotency-Key", key)
	}
	for k, v := range headers {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	out := map[string]any{}
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	return w.Code, out
}

func (f *automationFixture) runAll() {
	f.t.Helper()
	now := time.Now().UTC()
	for range 10 {
		if _, e := f.s.RunWorkflowTriggers(f.t.Context(), now, 100); e != nil {
			f.t.Fatal(e)
		}
		n, e := f.s.RunWorkflowRuns(f.t.Context(), now, 100)
		if e != nil {
			f.t.Fatal(e)
		}
		if n == 0 {
			return
		}
	}
}

func (f *automationFixture) run(id string) ConnectWorkflowRun {
	f.t.Helper()
	var run ConnectWorkflowRun
	if e := f.s.db.First(&run, "company_id=? AND id=?", f.cid, id).Error; e != nil {
		f.t.Fatal(e)
	}
	return run
}

func (f *automationFixture) runs(wf string) []ConnectWorkflowRun {
	f.t.Helper()
	var rows []ConnectWorkflowRun
	if e := f.s.db.Where("company_id=? AND workflow_id=?", f.cid, wf).Order("created_at, depth, id").Find(&rows).Error; e != nil {
		f.t.Fatal(e)
	}
	return rows
}

func countRows(t *testing.T, db *gorm.DB, model any, where string, args ...any) int64 {
	t.Helper()
	var n int64
	if e := db.Model(model).Where(where, args...).Count(&n).Error; e != nil {
		t.Fatal(e)
	}
	return n
}

// T050 binding decision: both flags default off; only company leadership
// toggles them, audited; with a flag off every surface is one uniform 404.
func TestAutomationFlagsDefaultOffAdminOnlyAndFailClosed(t *testing.T) {
	f := newAutomationFixture(t)
	features := financeOK(t, f.s, "GET", f.base+"/connect/v2/features", nil, f.memberC)["features"].(map[string]any)
	if features["workflowAutomation"] != false || features["calendarConnector"] != false {
		t.Fatal("flags must default off", features)
	}
	var notFound []byte
	probes := []struct{ method, path string }{
		{"GET", f.roomBase},
		{"POST", f.roomBase + "/workflows"},
		{"GET", f.base + "/connect/v2/automation/catalog"},
		{"GET", f.base + "/connect/v2/automation/service-accounts"},
		{"POST", f.base + "/connect/v2/automation/service-accounts"},
		{"GET", f.base + "/connect/v2/automation/webhooks"},
		{"POST", f.base + "/connect/v2/automation/webhooks"},
		{"GET", f.base + "/connect/v2/calendar"},
		{"POST", f.base + "/connect/v2/calendar/authorize"},
	}
	for _, p := range probes {
		var body any
		if p.method != "GET" {
			body = map[string]any{}
		}
		st, _, w := req(t, f.s, p.method, p.path, body, f.ownerC)
		if st != 404 {
			t.Fatalf("%s %s with the flag off: %d %s", p.method, p.path, st, w.Body.String())
		}
		if notFound == nil {
			notFound = w.Body.Bytes()
		} else if !bytes.Equal(notFound, w.Body.Bytes()) {
			t.Fatalf("flag-off answer is not uniform: %s vs %s", notFound, w.Body.Bytes())
		}
	}
	if st, _ := hook(t, f.s, f.cid, "wfl_x", "swt_"+strings.Repeat("0", 64), "k", map[string]any{}); st != 401 {
		t.Fatal("unknown token", st)
	}
	// Only leadership toggles; a member gets 403, an outsider 404.
	if st, _, _ := req(t, f.s, "PUT", f.base+"/connect/v2/features/workflow_automation", map[string]any{"enabled": true}, f.memberC); st != 403 {
		t.Fatal("member toggled a flag", st)
	}
	addPerson(t, f.s, f.ownerC, f.cid, "other@example.com", "member")
	other := financeOK(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)["id"].(string)
	eve := addPerson(t, f.s, f.ownerC, other, "eve@example.com", "member")
	_ = eve
	eveC := login(t, f.s, "eve@example.com")
	if st, _, _ := req(t, f.s, "GET", f.base+"/connect/v2/features", nil, eveC); st != 404 {
		t.Fatal("outsider read flags", st)
	}
	if st, _, _ := req(t, f.s, "PUT", f.base+"/connect/v2/features/workflow_automation", map[string]any{"enabled": true}, eveC); st != 404 {
		t.Fatal("outsider toggled a flag", st)
	}
	if st, _, _ := req(t, f.s, "PUT", f.base+"/connect/v2/features/everything", map[string]any{"enabled": true}, f.ownerC); st != 404 {
		t.Fatal("unknown feature", st)
	}
	f.enable("workflow_automation")
	f.enable("workflow_automation") // idempotent: one audit row per real change
	audits := connectAudits(t, f.s, f.cid, "tenant_feature_changed")
	if len(audits) != 1 || audits[0]["subject"] != "feature:workflow_automation" || audits[0]["actor"] != f.owner {
		t.Fatal("flag change audit", audits)
	}
	if after := audits[0]["after"].(map[string]any); after["enabled"] != true {
		t.Fatal("audit after", audits)
	}
	features = financeOK(t, f.s, "GET", f.base+"/connect/v2/features", nil, f.memberC)["features"].(map[string]any)
	if features["workflowAutomation"] != true || features["calendarConnector"] != false {
		t.Fatal("flag state", features)
	}
	// The flag is tenant scoped: tenant B stays off.
	if st, _, _ := req(t, f.s, "GET", "/api/companies/"+other+"/connect/v2/automation/catalog", nil, f.ownerC); st != 404 {
		t.Fatal("tenant B inherits the flag", st)
	}
	catalog := financeOK(t, f.s, "GET", f.base+"/connect/v2/automation/catalog", nil, f.memberC)
	if catalog["version"] != float64(automationCatalogVersion) || len(catalog["triggers"].([]any)) != len(automationTriggers) || len(catalog["actions"].([]any)) != len(automationActions) {
		t.Fatal("catalog", catalog)
	}
	// Switching the flag off again closes every surface, including data
	// that now exists.
	sa := f.serviceAccount([]string{f.room}, []string{"message.post"})
	wf := f.workflow(map[string]any{"name": "Echo", "serviceAccountId": sa, "trigger": "message.posted", "actions": []any{map[string]any{"type": "message.post", "body": "Noted"}}})
	financeOK(t, f.s, "PUT", f.base+"/connect/v2/features/workflow_automation", map[string]any{"enabled": false}, f.ownerC)
	for _, path := range []string{f.roomBase, f.roomBase + "/workflows/" + wf["id"].(string) + "/runs", f.base + "/connect/v2/automation/service-accounts"} {
		if st, _, w := req(t, f.s, "GET", path, nil, f.ownerC); st != 404 || !bytes.Equal(w.Body.Bytes(), notFound) {
			t.Fatal("flag off after data exists", path, st, w.Body.String())
		}
	}
	// No trigger fires while the flag is off.
	sendMessage(t, f.s, f.ownerC, f.cid, f.room, "off-1", "hello")
	f.runAll()
	if n := len(f.runs(wf["id"].(string))); n != 0 {
		t.Fatal("a run started with the flag off", n)
	}
}

// A valid token meets the uniform 404 while the flag is off, and a run that
// was already queued is canceled without acting.
func TestAutomationFlagOffStopsTokensAndQueuedRuns(t *testing.T) {
	f := newAutomationFixture(t)
	f.enable("workflow_automation")
	sa := f.serviceAccount([]string{f.room}, []string{"message.post"})
	wf := f.workflow(map[string]any{"name": "Form", "serviceAccountId": sa, "trigger": "form.submitted", "actions": []any{map[string]any{"type": "message.post", "body": "flag off"}}})["id"].(string)
	_, secret := f.mint(sa, map[string]any{"name": "Forms", "roomIds": []string{f.room}, "actions": []string{"message.post"}, "expiresInDays": 1})
	form := map[string]any{"fields": map[string]any{}}
	st, b := hook(t, f.s, f.cid, wf, secret, "before", form)
	if st != 202 {
		t.Fatal("submit", st, b)
	}
	financeOK(t, f.s, "PUT", f.base+"/connect/v2/features/workflow_automation", map[string]any{"enabled": false}, f.ownerC)
	if st, _ := hook(t, f.s, f.cid, wf, secret, "after", form); st != 404 {
		t.Fatal("valid token with the flag off", st)
	}
	f.runAll()
	if run := f.run(b["runId"].(string)); run.Status != runCanceled || run.ErrorClass != "feature_disabled" {
		t.Fatalf("queued run %+v", run)
	}
	if n := countRows(t, f.s.db, &Message{}, "company_id=? AND body=?", f.cid, "flag off"); n != 0 {
		t.Fatal("acted with the flag off", n)
	}
}

// T050.01: a small allow-listed catalog, immutable published versions, room
// managers only, never in a DM, and runs record the exact version.
func TestWorkflowCatalogVersionsAndManageRights(t *testing.T) {
	f := newAutomationFixture(t)
	f.enable("workflow_automation")
	sa := f.serviceAccount([]string{f.room}, []string{"message.post", "task.create"})
	body := func(trigger string, actions ...map[string]any) map[string]any {
		list := []any{}
		for _, a := range actions {
			list = append(list, a)
		}
		return map[string]any{"name": "Triage", "serviceAccountId": sa, "trigger": trigger, "actions": list}
	}
	post := map[string]any{"type": "message.post", "body": "Thanks, we are on it"}
	// A plain room member cannot manage automations (403, they are in the room).
	if st, _, _ := req(t, f.s, "POST", f.roomBase+"/workflows", body("message.posted", post), f.memberC); st != 403 {
		t.Fatal("member created a workflow", st)
	}
	for name, bad := range map[string]map[string]any{
		"unknown trigger":       body("file.uploaded", post),
		"unknown action":        body("message.posted", map[string]any{"type": "shell.exec"}),
		"no action":             body("message.posted"),
		"empty body":            body("message.posted", map[string]any{"type": "message.post", "body": " "}),
		"action outside the SA": body("message.posted", map[string]any{"type": "webhook.call", "endpointId": "whk_x"}),
		"keyword on a meeting": func() map[string]any {
			b := body("meeting.ended", post)
			b["triggerConfig"] = map[string]any{"keyword": "x"}
			return b
		}(),
	} {
		st, _, w := req(t, f.s, "POST", f.roomBase+"/workflows", bad, f.ownerC)
		if st != 422 {
			t.Fatalf("%s: %d %s", name, st, w.Body.String())
		}
	}
	// Owner must be explicit and within the publisher's create rights.
	if st, _, _ := req(t, f.s, "POST", f.roomBase+"/workflows", body("decision.approved", map[string]any{"type": "task.create", "title": "Follow up"}), f.ownerC); st != 422 {
		t.Fatal("task without an owner", st)
	}
	// DMs never host automations.
	dm := newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.uid}, "dm")
	if st, _, _ := req(t, f.s, "POST", f.base+"/conversations/"+dm+"/automation/workflows", body("message.posted", post), f.ownerC); st != 422 {
		t.Fatal("workflow in a DM", st)
	}
	// A room the service account is not scoped to is refused.
	other := newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.uid}, "group")
	if st, _, _ := req(t, f.s, "POST", f.base+"/conversations/"+other+"/automation/workflows", body("message.posted", post), f.ownerC); st != 422 {
		t.Fatal("workflow outside the service account's rooms", st)
	}
	wf := f.workflow(body("message.posted", post))
	id := wf["id"].(string)
	if wf["currentVersion"] != float64(1) || wf["status"] != "active" {
		t.Fatal("created workflow", wf)
	}
	v2 := financeOK(t, f.s, "POST", f.roomBase+"/workflows/"+id+"/versions", map[string]any{"expectedVersion": 1, "name": "Triage", "serviceAccountId": sa, "trigger": "message.posted", "triggerConfig": map[string]any{"keyword": "urgent"}, "actions": []any{map[string]any{"type": "message.post", "body": "Escalated"}}}, f.ownerC)["workflow"].(map[string]any)
	if v2["currentVersion"] != float64(2) {
		t.Fatal("publish", v2)
	}
	if st, _, _ := req(t, f.s, "POST", f.roomBase+"/workflows/"+id+"/versions", map[string]any{"expectedVersion": 1, "name": "Triage", "serviceAccountId": sa, "trigger": "message.posted", "actions": []any{post}}, f.ownerC); st != 409 {
		t.Fatal("stale publish", st)
	}
	versions := financeOK(t, f.s, "GET", f.roomBase+"/workflows/"+id+"/versions", nil, f.ownerC)["versions"].([]any)
	if len(versions) != 2 {
		t.Fatal("versions", versions)
	}
	first := versions[0].(map[string]any)
	if first["version"] != float64(1) || first["actions"].([]any)[0].(map[string]any)["body"] != "Thanks, we are on it" || first["publishedBy"] != f.owner {
		t.Fatal("version 1 changed", first)
	}
	// The database itself refuses to change a published version.
	if f.s.db.Dialector.Name() == "postgres" {
		if e := f.s.db.Exec("UPDATE connect_workflow_versions SET name='changed' WHERE workflow_id=?", id).Error; e == nil || !strings.Contains(e.Error(), "immutable") {
			t.Fatal("published version updated", e)
		}
	}
	// Members see that automations act in their room (names, triggers,
	// status), never definitions, service accounts or endpoints.
	view := financeOK(t, f.s, "GET", f.roomBase, nil, f.memberC)
	if view["canManage"] != false || view["serviceAccounts"] != nil {
		t.Fatal("member view", view)
	}
	item := view["workflows"].([]any)[0].(map[string]any)
	if item["name"] != "Triage" || item["trigger"] != "message.posted" || item["definition"] != nil {
		t.Fatal("member workflow item", item)
	}
	if st, _, _ := req(t, f.s, "GET", f.roomBase+"/workflows/"+id+"/runs", nil, f.memberC); st != 403 {
		t.Fatal("member read run history", st)
	}
	if st, _, _ := req(t, f.s, "GET", f.roomBase+"/workflows/"+id+"/versions", nil, f.memberC); st != 403 {
		t.Fatal("member read definitions", st)
	}
	manager := financeOK(t, f.s, "GET", f.roomBase, nil, f.ownerC)
	if manager["canManage"] != true || manager["workflows"].([]any)[0].(map[string]any)["definition"] == nil || len(manager["serviceAccounts"].([]any)) != 1 {
		t.Fatal("manager view", manager)
	}
	// Someone outside the room gets the room's uniform 404.
	addPerson(t, f.s, f.ownerC, f.cid, "outside@example.com", "member")
	outC := login(t, f.s, "outside@example.com")
	for _, path := range []string{f.roomBase, f.roomBase + "/workflows/" + id + "/runs"} {
		if st, _, _ := req(t, f.s, "GET", path, nil, outC); st != 404 {
			t.Fatal("outside the room", path, st)
		}
	}
	// Runs record the exact version they ran.
	sendMessage(t, f.s, f.memberC, f.cid, f.room, "urgent-1", "This is urgent")
	f.runAll()
	runs := f.runs(id)
	if len(runs) != 1 || runs[0].WorkflowVersion != 2 || runs[0].Status != runSucceeded {
		t.Fatalf("run %+v", runs)
	}
	// The keyword filter of version 2 skips other messages.
	sendMessage(t, f.s, f.memberC, f.cid, f.room, "calm-1", "All calm")
	f.runAll()
	if len(f.runs(id)) != 1 {
		t.Fatal("keyword filter ignored")
	}
	// Pause and resume (audited).
	financeOK(t, f.s, "PATCH", f.roomBase+"/workflows/"+id, map[string]any{"status": "paused"}, f.ownerC)
	sendMessage(t, f.s, f.memberC, f.cid, f.room, "urgent-2", "urgent again")
	f.runAll()
	if len(f.runs(id)) != 1 {
		t.Fatal("paused workflow ran")
	}
	financeOK(t, f.s, "PATCH", f.roomBase+"/workflows/"+id, map[string]any{"status": "active"}, f.ownerC)
	if n := len(connectAudits(t, f.s, f.cid, "workflow_status_changed")); n != 2 {
		t.Fatal("status audits", n)
	}
	if n := len(connectAudits(t, f.s, f.cid, "workflow_published")); n != 2 {
		t.Fatal("publish audits", n)
	}
	// Events from while it was paused never backfill.
	f.runAll()
	if len(f.runs(id)) != 1 {
		t.Fatal("paused events backfilled")
	}
}

// QA-050-01 / E027: an approved decision (message form) triggers exactly one
// task through the existing task engine, its assignment notification, a
// deterministic audit and a run the manager can see.
func TestApprovedDecisionTriggersOneTaskNotificationAndAudit(t *testing.T) {
	f := newAutomationFixture(t)
	f.enable("workflow_automation")
	sa := f.serviceAccount([]string{f.room}, []string{"task.create", "message.post"})
	wf := f.workflow(map[string]any{"name": "Approved -> task", "serviceAccountId": sa, "trigger": "decision.approved", "actions": []any{
		map[string]any{"type": "task.create", "title": "Deliver the approved scope", "ownerId": f.uid, "priority": "high"},
		map[string]any{"type": "message.post", "body": "A task was created for the approved decision."},
	}})
	id := wf["id"].(string)
	anchor := sendMessage(t, f.s, f.ownerC, f.cid, f.room, "decision-anchor", "Approve the vendor quote?")["id"].(string)
	record := financeOK(t, f.s, "POST", f.base+"/conversations/"+f.room+"/records", map[string]any{"retryKey": "d1", "kind": "decision", "anchorMessageId": anchor, "sourceRevision": 1, "title": "Vendor quote", "body": "", "options": []string{}, "recipientIds": []string{}, "reviewerId": f.uid, "dueAt": ""}, f.ownerC)["id"].(string)
	f.runAll()
	if n := len(f.runs(id)); n != 0 {
		t.Fatal("an open decision triggered", n)
	}
	financeOK(t, f.s, "POST", f.base+"/conversations/"+f.room+"/records/"+record+"/respond", map[string]any{"expectedRevision": 1, "response": "confirmed"}, f.memberC)
	f.runAll()
	// A replayed scan and a second response event change nothing.
	f.runAll()
	runs := f.runs(id)
	if len(runs) != 1 || runs[0].Status != runSucceeded || runs[0].TriggerKey != "decision:"+record {
		t.Fatalf("runs %+v", runs)
	}
	tasks := []Task{}
	if e := f.s.db.Where("company_id=? AND title=?", f.cid, "Deliver the approved scope").Find(&tasks).Error; e != nil || len(tasks) != 1 {
		t.Fatal("exactly one task", tasks, e)
	}
	task := tasks[0]
	if task.OwnerID != f.uid || task.CreatedBy != f.owner || task.Priority != "high" {
		t.Fatalf("task %+v", task)
	}
	if n := countRows(t, f.s.db, &Notification{}, "company_id=? AND user_id=? AND task_id=? AND kind=?", f.cid, f.uid, task.ID, "assignment"); n != 1 {
		t.Fatal("assignment notification", n)
	}
	if n := countRows(t, f.s.db, &Message{}, "company_id=? AND conversation_id=? AND body=?", f.cid, f.room, "A task was created for the approved decision."); n != 1 {
		t.Fatal("result message", n)
	}
	// The user-visible result: run history with status and step results.
	history := financeOK(t, f.s, "GET", f.roomBase+"/workflows/"+id+"/runs", nil, f.ownerC)["runs"].([]any)
	run := history[0].(map[string]any)
	if run["status"] != runSucceeded || run["version"] != float64(1) || run["trigger"] != "decision.approved" {
		t.Fatal("run view", run)
	}
	steps := run["steps"].([]any)
	if len(steps) != 2 || steps[0].(map[string]any)["taskId"] != task.ID || steps[0].(map[string]any)["status"] != "done" {
		t.Fatal("steps", steps)
	}
	audits := connectAudits(t, f.s, f.cid, "workflow_run_succeeded")
	if len(audits) != 1 || audits[0]["subject"] != "workflow_run:"+runs[0].ID {
		t.Fatal("run audit", audits)
	}
	after := audits[0]["after"].(map[string]any)
	if after["workflowId"] != id || after["version"] != float64(1) || after["serviceAccountId"] != sa {
		t.Fatal("audit detail", after)
	}
}

// QA-050-02: an automation-authored message never triggers automations
// (loop prevention), and a flood trips the per-workflow circuit breaker.
func TestWorkflowLoopPreventionRateLimitsAndCircuitBreaker(t *testing.T) {
	f := newAutomationFixture(t)
	f.enable("workflow_automation")
	sa := f.serviceAccount([]string{f.room}, []string{"message.post"})
	echo := f.workflow(map[string]any{"name": "Echo", "serviceAccountId": sa, "trigger": "message.posted", "actions": []any{map[string]any{"type": "message.post", "body": "echo"}}})["id"].(string)
	sendMessage(t, f.s, f.memberC, f.cid, f.room, "loop-1", "ping")
	f.runAll()
	f.runAll()
	runs := f.runs(echo)
	if len(runs) != 2 || runs[0].Status != runSucceeded || runs[1].Status != runSuppressed || runs[1].ErrorClass != "loop_prevented" {
		t.Fatalf("loop runs %+v", runs)
	}
	if n := countRows(t, f.s.db, &Message{}, "company_id=? AND conversation_id=? AND body=?", f.cid, f.room, "echo"); n != 1 {
		t.Fatal("loop posted", n)
	}
	// Circuit breaker: more triggers than the per-workflow limit pause it.
	f.s.automation.perWorkflow = 2
	for i := range 3 {
		sendMessage(t, f.s, f.memberC, f.cid, f.room, "flood-"+string(rune('a'+i)), "flood")
	}
	f.runAll()
	var head ConnectWorkflow
	if e := f.s.db.First(&head, "id=?", echo).Error; e != nil {
		t.Fatal(e)
	}
	if head.Status != workflowPaused || head.PausedReason != "circuit_open" {
		t.Fatalf("breaker %+v", head)
	}
	limited := 0
	for _, run := range f.runs(echo) {
		if run.Status == runRateLimited {
			limited++
		}
	}
	if limited != 1 || len(connectAudits(t, f.s, f.cid, "workflow_circuit_opened")) != 1 {
		t.Fatal("rate limited runs", limited)
	}
	view := financeOK(t, f.s, "GET", f.roomBase, nil, f.ownerC)["workflows"].([]any)[0].(map[string]any)
	if view["status"] != workflowPaused || view["pausedReason"] != "circuit_open" {
		t.Fatal("breaker is user visible", view)
	}
	// Tenant-wide limit: runs are recorded as rate limited, nothing paused.
	f.s.automation.perWorkflow, f.s.automation.perTenant = 100, 0
	financeOK(t, f.s, "PATCH", f.roomBase+"/workflows/"+echo, map[string]any{"status": "active"}, f.ownerC)
	sendMessage(t, f.s, f.memberC, f.cid, f.room, "tenant-1", "tenant")
	f.runAll()
	all := f.runs(echo)
	if last := all[len(all)-1]; last.Status != runRateLimited || last.ErrorClass != "tenant_rate_limit" {
		t.Fatalf("tenant limit %+v", last)
	}
	if e := f.s.db.First(&head, "id=?", echo).Error; e != nil || head.Status != workflowActive {
		t.Fatal("tenant limit paused the workflow", head.Status)
	}
}

// T050.01: a run acts with no more than its publisher could, re-checked at
// run time; a lost authority fails the run closed (audited, visible).
func TestWorkflowRunFailsClosedWhenPublisherLosesAuthority(t *testing.T) {
	for _, change := range []string{"room_removal", "company_role", "service_account_disabled", "suspension"} {
		t.Run(change, func(t *testing.T) {
			f := newAutomationFixture(t)
			f.enable("workflow_automation")
			admin := addPerson(t, f.s, f.ownerC, f.cid, "admin@example.com", "admin")
			adminC := login(t, f.s, "admin@example.com")
			financeOK(t, f.s, "POST", f.base+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": f.version(), "userId": admin, "role": "member", "active": true}, f.ownerC)
			sa := f.serviceAccount([]string{f.room}, []string{"message.post"})
			wf := financeOK(t, f.s, "POST", f.roomBase+"/workflows", map[string]any{"name": "Echo", "serviceAccountId": sa, "trigger": "message.posted", "triggerConfig": map[string]any{"keyword": "go"}, "actions": []any{map[string]any{"type": "message.post", "body": "acted"}}}, adminC)["workflow"].(map[string]any)["id"].(string)
			switch change {
			case "room_removal":
				financeOK(t, f.s, "POST", f.base+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": f.version(), "userId": admin, "role": "member", "active": false}, f.ownerC)
			case "company_role":
				financeOK(t, f.s, "PATCH", f.base+"/people/"+admin, map[string]any{"role": "member"}, f.ownerC)
			case "service_account_disabled":
				financeOK(t, f.s, "PATCH", f.base+"/connect/v2/automation/service-accounts/"+sa, map[string]any{"status": "disabled"}, f.ownerC)
			case "suspension":
				if e := f.s.db.Model(&User{}).Where("id=?", admin).Update("suspended", true).Error; e != nil {
					t.Fatal(e)
				}
			}
			sendMessage(t, f.s, f.ownerC, f.cid, f.room, "go-1", "go")
			f.runAll()
			runs := f.runs(wf)
			if len(runs) != 1 || runs[0].Status != runFailed || runs[0].ErrorClass != "authority_lost" {
				t.Fatalf("%s: %+v", change, runs)
			}
			if n := countRows(t, f.s.db, &Message{}, "company_id=? AND body=?", f.cid, "acted"); n != 0 {
				t.Fatal("acted without authority")
			}
			if n := len(connectAudits(t, f.s, f.cid, "workflow_run_failed")); n != 1 {
				t.Fatal("failure audit", n)
			}
		})
	}
}

func (f *automationFixture) version() int64 {
	var c Conversation
	if e := f.s.db.First(&c, "company_id=? AND id=?", f.cid, f.room).Error; e != nil {
		f.t.Fatal(e)
	}
	return c.Version
}

// T050.02: service-account tokens are scoped, hash-only, shown once,
// revocable and expiring; inbound replays are idempotent (one task).
func TestServiceTokensScopedHashedReplaySafe(t *testing.T) {
	f := newAutomationFixture(t)
	f.enable("workflow_automation")
	if st, _, _ := req(t, f.s, "POST", f.base+"/connect/v2/automation/service-accounts", map[string]any{"name": "x", "roomIds": []string{f.room}, "actions": []string{"message.post"}}, f.memberC); st != 403 {
		t.Fatal("member created a service account", st)
	}
	if st, _, _ := req(t, f.s, "POST", f.base+"/connect/v2/automation/service-accounts", map[string]any{"name": "x", "roomIds": []string{f.room}, "actions": []string{"root"}}, f.ownerC); st != 422 {
		t.Fatal("unknown action scope", st)
	}
	hidden := newConversation(t, f.s, f.memberC, f.cid, []string{f.uid}, "group")
	if st, _, _ := req(t, f.s, "POST", f.base+"/connect/v2/automation/service-accounts", map[string]any{"name": "x", "roomIds": []string{hidden}, "actions": []string{"message.post"}}, f.ownerC); st != 422 {
		t.Fatal("service account scoped to a room the admin cannot open", st)
	}
	sa := f.serviceAccount([]string{f.room}, []string{"task.create", "message.post"})
	wf := f.workflow(map[string]any{"name": "Form", "serviceAccountId": sa, "trigger": "form.submitted", "actions": []any{map[string]any{"type": "task.create", "title": "Form: {{form.subject}}", "ownerId": f.uid}}})["id"].(string)
	if st, _, _ := req(t, f.s, "POST", f.base+"/connect/v2/automation/service-accounts/"+sa+"/tokens", map[string]any{"name": "wide", "roomIds": []string{f.room}, "actions": []string{"webhook.call"}, "expiresInDays": 30}, f.ownerC); st != 422 {
		t.Fatal("token wider than its service account", st)
	}
	tid, secret := f.mint(sa, map[string]any{"name": "Forms", "roomIds": []string{f.room}, "actions": []string{"task.create"}, "expiresInDays": 30})
	if !strings.HasPrefix(secret, "swt_") || len(secret) < 60 {
		t.Fatal("token format", secret)
	}
	var stored ConnectServiceToken
	if e := f.s.db.First(&stored, "id=?", tid).Error; e != nil {
		t.Fatal(e)
	}
	raw, _ := json.Marshal(stored)
	if stored.TokenHash != hashToken(secret) || bytes.Contains(raw, []byte(secret)) {
		t.Fatal("token stored in the clear")
	}
	list := financeOK(t, f.s, "GET", f.base+"/connect/v2/automation/service-accounts", nil, f.ownerC)
	if listed, _ := json.Marshal(list); bytes.Contains(listed, []byte(secret)) {
		t.Fatal("secret shown twice")
	}
	form := map[string]any{"fields": map[string]any{"subject": "Replace the pump"}}
	st, b := hook(t, f.s, f.cid, wf, secret, "submit-1", form)
	if st != 202 || b["replayed"] != false {
		t.Fatal("submit", st, b)
	}
	runID := b["runId"].(string)
	st, b = hook(t, f.s, f.cid, wf, secret, "submit-1", form)
	if st != 200 || b["runId"] != runID || b["replayed"] != true {
		t.Fatal("replay", st, b)
	}
	if st, _ = hook(t, f.s, f.cid, wf, secret, "submit-1", map[string]any{"fields": map[string]any{"subject": "Other"}}); st != 409 {
		t.Fatal("changed replay", st)
	}
	if st, _ = hook(t, f.s, f.cid, wf, secret, "", form); st != 422 {
		t.Fatal("missing idempotency key", st)
	}
	f.runAll()
	st, _ = hook(t, f.s, f.cid, wf, secret, "submit-1", form)
	if st != 200 {
		t.Fatal("replay after the run", st)
	}
	f.runAll()
	if n := countRows(t, f.s.db, &Task{}, "company_id=? AND title=?", f.cid, "Form: Replace the pump"); n != 1 {
		t.Fatal("one task", n)
	}
	if run := f.run(runID); run.Status != runSucceeded || run.TokenID != tid {
		t.Fatalf("run %+v", run)
	}
	// Scope: another room, an action outside the token, another tenant path.
	other := newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.uid}, "group")
	sa2 := f.serviceAccount([]string{f.room, other}, []string{"message.post", "task.create"})
	wfOther := financeOK(t, f.s, "POST", f.base+"/conversations/"+other+"/automation/workflows", map[string]any{"name": "Other", "serviceAccountId": sa2, "trigger": "form.submitted", "actions": []any{map[string]any{"type": "task.create", "title": "x", "ownerId": f.uid}}}, f.ownerC)["workflow"].(map[string]any)["id"].(string)
	if st, _ = hook(t, f.s, f.cid, wfOther, secret, "k2", form); st != 404 {
		t.Fatal("token used outside its rooms", st)
	}
	wfPost := f.workflow(map[string]any{"name": "Post", "serviceAccountId": sa, "trigger": "form.submitted", "actions": []any{map[string]any{"type": "message.post", "body": "x"}}})["id"].(string)
	if st, _ = hook(t, f.s, f.cid, wfPost, secret, "k3", form); st != 404 {
		t.Fatal("token used beyond its actions", st)
	}
	if st, _ = hook(t, f.s, "cmp_other", wf, secret, "k4", form); st != 404 {
		t.Fatal("token on another tenant path", st)
	}
	wfEvent := f.workflow(map[string]any{"name": "Event", "serviceAccountId": sa, "trigger": "meeting.ended", "actions": []any{map[string]any{"type": "task.create", "title": "x", "ownerId": f.uid}}})["id"].(string)
	if st, _ = hook(t, f.s, f.cid, wfEvent, secret, "k5", form); st != 404 {
		t.Fatal("token fired a non-form trigger", st)
	}
	for name, bad := range map[string]any{
		"too many fields": map[string]any{"fields": func() map[string]any {
			m := map[string]any{}
			for i := range 25 {
				m["f"+string(rune('a'+i))] = "x"
			}
			return m
		}()},
		"bad key":      map[string]any{"fields": map[string]any{"Bad Key": "x"}},
		"non-string":   map[string]any{"fields": map[string]any{"n": 1}},
		"unknown root": map[string]any{"fields": map[string]any{}, "extra": true},
	} {
		if st, _ = hook(t, f.s, f.cid, wf, secret, "bad-"+name, bad); st != 422 && st != 400 {
			t.Fatal(name, st)
		}
	}
	// Expiry and revocation: 401, uniform.
	if e := f.s.db.Model(&ConnectServiceToken{}).Where("id=?", tid).Update("expires_at", time.Now().UTC().Add(-time.Minute)).Error; e != nil {
		t.Fatal(e)
	}
	if st, _ = hook(t, f.s, f.cid, wf, secret, "k6", form); st != 401 {
		t.Fatal("expired token", st)
	}
	tid2, secret2 := f.mint(sa, map[string]any{"name": "Forms 2", "roomIds": []string{f.room}, "actions": []string{"task.create"}, "expiresInDays": 1})
	financeOK(t, f.s, "DELETE", f.base+"/connect/v2/automation/service-accounts/"+sa+"/tokens/"+tid2, nil, f.ownerC)
	if st, _ = hook(t, f.s, f.cid, wf, secret2, "k7", form); st != 401 {
		t.Fatal("revoked token", st)
	}
	if len(connectAudits(t, f.s, f.cid, "service_token_revoked")) != 1 || len(connectAudits(t, f.s, f.cid, "service_token_created")) != 2 {
		t.Fatal("token audits")
	}
	// A run queued before revocation fails closed at run time.
	_, secret3 := f.mint(sa, map[string]any{"name": "Forms 3", "roomIds": []string{f.room}, "actions": []string{"task.create"}, "expiresInDays": 1})
	st, b = hook(t, f.s, f.cid, wf, secret3, "k8", form)
	if st != 202 {
		t.Fatal(st)
	}
	financeOK(t, f.s, "PATCH", f.base+"/connect/v2/automation/service-accounts/"+sa, map[string]any{"status": "disabled"}, f.ownerC)
	f.runAll()
	if run := f.run(b["runId"].(string)); run.Status != runFailed || run.ErrorClass != "authority_lost" {
		t.Fatalf("run after disable %+v", run)
	}
	if st, _ = hook(t, f.s, f.cid, wf, secret3, "k9", form); st != 401 {
		t.Fatal("token of a disabled service account", st)
	}
}

// Migration 95 is mirrored byte for byte for Encore and declares every
// column the GORM models write.
func TestMigration95MirrorsAndCoversModels(t *testing.T) {
	up, e := os.ReadFile("../migrations/95_connect_workflow_automation.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	down, e := os.ReadFile("../migrations/95_connect_workflow_automation.down.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"95_connect_workflow_automation.up.sql", "95_connect_workflow_automation.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	s, _ := testServer(t)
	for _, model := range automationModels() {
		statement := &gorm.Statement{DB: s.db}
		if e := statement.Parse(model); e != nil {
			t.Fatal(e)
		}
		if !bytes.Contains(up, []byte("CREATE TABLE "+statement.Schema.Table+" (")) {
			t.Fatalf("table %s missing", statement.Schema.Table)
		}
		if !bytes.Contains(down, []byte("DROP TABLE "+statement.Schema.Table+";")) {
			t.Fatalf("table %s not dropped", statement.Schema.Table)
		}
		for _, field := range statement.Schema.Fields {
			if field.DBName != "" && !bytes.Contains(up, []byte("\n "+field.DBName+" ")) {
				t.Errorf("%s.%s is not created by migration 95", statement.Schema.Table, field.DBName)
			}
		}
	}
}

// QA-050-02 across systems: a form submitted by a webhook receiver that is
// itself reacting to an automation carries X-Schach-Automation-Depth; at
// the depth limit the run is recorded as suppressed and does nothing.
func TestFormHookDepthHeaderStopsAutomationChains(t *testing.T) {
	f := newAutomationFixture(t)
	f.enable("workflow_automation")
	sa := f.serviceAccount([]string{f.room}, []string{"message.post"})
	wf := f.workflow(map[string]any{"name": "Form", "serviceAccountId": sa, "trigger": "form.submitted", "actions": []any{map[string]any{"type": "message.post", "body": "Form {{form.topic}}"}}})["id"].(string)
	_, secret := f.mint(sa, map[string]any{"name": "Forms", "roomIds": []string{f.room}, "actions": []string{"message.post"}, "expiresInDays": 30})
	body := map[string]any{"fields": map[string]any{"topic": "chain"}}
	if st, _ := hookWith(t, f.s, f.cid, wf, secret, "depth-bad", body, map[string]string{"X-Schach-Automation-Depth": "-1"}); st != 422 {
		t.Fatal("negative depth", st)
	}
	st, b := hookWith(t, f.s, f.cid, wf, secret, "depth-limit", body, map[string]string{"X-Schach-Automation-Depth": strconv.Itoa(automationMaxDepth)})
	if st != 202 || b["status"] != runSuppressed {
		t.Fatal("depth limit", st, b)
	}
	st, b = hookWith(t, f.s, f.cid, wf, secret, "depth-one", body, map[string]string{"X-Schach-Automation-Depth": "1"})
	if st != 202 || b["status"] != runQueued {
		t.Fatal("depth below the limit", st, b)
	}
	f.runAll()
	var run ConnectWorkflowRun
	if e := f.s.db.First(&run, "id=?", b["runId"]).Error; e != nil || run.Depth != 1 || run.Status != runSucceeded {
		t.Fatal("depth run", run, e)
	}
	if n := countRows(t, f.s.db, &Message{}, "company_id=? AND conversation_id=? AND body=?", f.cid, f.room, "Form chain"); n != 1 {
		t.Fatal("suppressed run posted", n)
	}
}
