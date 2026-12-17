package platform

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T050 fix round 1. Each Important finding has a test that failed on the
// reviewed code (fe1fc8e7) before the fix.

func (f *automationFixture) setFlag(feature string, on bool) {
	f.t.Helper()
	financeOK(f.t, f.s, "PUT", f.base+"/connect/v2/features/"+feature, map[string]any{"enabled": on}, f.ownerC)
}

func (f *automationFixture) messages(body string) int64 {
	f.t.Helper()
	return countRows(f.t, f.s.db, &Message{}, "company_id=? AND body=?", f.cid, body)
}

func postAction(body string) []any {
	return []any{map[string]any{"type": "message.post", "body": body}}
}

// formFlow is a form.submitted workflow and a token for it.
func (f *automationFixture) formFlow(name string, actions []any, kinds ...string) (string, string) {
	f.t.Helper()
	sa := f.serviceAccount([]string{f.room}, kinds)
	wf := f.workflow(map[string]any{"name": name, "serviceAccountId": sa, "trigger": "form.submitted", "actions": actions})["id"].(string)
	_, secret := f.mint(sa, map[string]any{"name": name, "roomIds": []string{f.room}, "actions": kinds, "expiresInDays": 1})
	return wf, secret
}

// I1: what happened before an activation never fires after it.
func TestAutomationNothingBeforeActivationFires(t *testing.T) {
	form := map[string]any{"fields": map[string]any{}}
	t.Run("messages posted while the flag was off", func(t *testing.T) {
		f := newAutomationFixture(t)
		f.setFlag("workflow_automation", true)
		sa := f.serviceAccount([]string{f.room}, []string{"message.post"})
		wf := f.workflow(map[string]any{"name": "Echo", "serviceAccountId": sa, "trigger": "message.posted", "actions": postAction("late")})["id"].(string)
		f.setFlag("workflow_automation", false)
		sendMessage(t, f.s, f.memberC, f.cid, f.room, "while-off", "posted while off")
		f.runAll()
		f.setFlag("workflow_automation", true)
		f.runAll()
		if n := len(f.runs(wf)); n != 0 || f.messages("late") != 0 {
			t.Fatalf("%d runs for a message posted while the flag was off", n)
		}
		sendMessage(t, f.s, f.memberC, f.cid, f.room, "after-on", "posted after")
		f.runAll()
		if f.messages("late") != 1 {
			t.Fatal("the workflow stopped working after the flag came back")
		}
	})
	t.Run("runs queued before a quick off and on", func(t *testing.T) {
		f := newAutomationFixture(t)
		f.setFlag("workflow_automation", true)
		wf, secret := f.formFlow("Form", postAction("late"), "message.post")
		st, b := hook(t, f.s, f.cid, wf, secret, "k1", form)
		if st != 202 {
			t.Fatal(st, b)
		}
		f.setFlag("workflow_automation", false)
		f.setFlag("workflow_automation", true)
		f.runAll()
		if run := f.run(b["runId"].(string)); run.Status != runCanceled || run.ErrorClass != "feature_disabled" || f.messages("late") != 0 {
			t.Fatalf("queued run survived the flag: %s %s", run.Status, run.ErrorClass)
		}
		if n := len(connectAudits(t, f.s, f.cid, "workflow_run_canceled")); n != 1 {
			t.Fatal("cancel audits", n)
		}
	})
	t.Run("runs queued before a quick pause and resume", func(t *testing.T) {
		f := newAutomationFixture(t)
		f.setFlag("workflow_automation", true)
		wf, secret := f.formFlow("Form", postAction("late"), "message.post")
		_, b := hook(t, f.s, f.cid, wf, secret, "k1", form)
		for _, status := range []string{"paused", "active"} {
			financeOK(t, f.s, "PATCH", f.roomBase+"/workflows/"+wf, map[string]any{"status": status}, f.ownerC)
		}
		f.runAll()
		if run := f.run(b["runId"].(string)); run.Status != runCanceled || f.messages("late") != 0 {
			t.Fatalf("queued run survived a pause: %s %s", run.Status, run.ErrorClass)
		}
	})
	t.Run("room history when the trigger changes", func(t *testing.T) {
		f := newAutomationFixture(t)
		f.setFlag("workflow_automation", true)
		sa := f.serviceAccount([]string{f.room}, []string{"message.post"})
		wf := f.workflow(map[string]any{"name": "Form", "serviceAccountId": sa, "trigger": "form.submitted", "actions": postAction("late")})["id"].(string)
		sendMessage(t, f.s, f.memberC, f.cid, f.room, "old-1", "history one")
		sendMessage(t, f.s, f.memberC, f.cid, f.room, "old-2", "history two")
		financeOK(t, f.s, "POST", f.roomBase+"/workflows/"+wf+"/versions", map[string]any{"expectedVersion": 1, "name": "Form", "serviceAccountId": sa, "trigger": "message.posted", "actions": postAction("late")}, f.ownerC)
		f.runAll()
		if n := f.messages("late"); n != 0 {
			t.Fatalf("publishing as message.posted replayed %d old messages", n)
		}
	})
	t.Run("a decision approved while off, then another response on its message", func(t *testing.T) {
		f := newAutomationFixture(t)
		f.setFlag("workflow_automation", true)
		sa := f.serviceAccount([]string{f.room}, []string{"message.post"})
		f.workflow(map[string]any{"name": "Approved", "serviceAccountId": sa, "trigger": "decision.approved", "actions": postAction("late")})
		anchor := sendMessage(t, f.s, f.ownerC, f.cid, f.room, "anchor", "Approve?")["id"].(string)
		record := func(key, kind, reviewer string, people []string) string {
			return financeOK(t, f.s, "POST", f.base+"/conversations/"+f.room+"/records", map[string]any{"retryKey": key, "kind": kind, "anchorMessageId": anchor, "sourceRevision": 1, "title": key, "body": "", "options": []string{}, "recipientIds": people, "reviewerId": reviewer, "dueAt": ""}, f.ownerC)["id"].(string)
		}
		respondTo := func(id, response string) {
			financeOK(t, f.s, "POST", f.base+"/conversations/"+f.room+"/records/"+id+"/respond", map[string]any{"expectedRevision": 1, "response": response}, f.memberC)
		}
		old, ack, fresh := record("old", "decision", f.uid, []string{}), record("ack", "ack", "", []string{f.uid}), record("fresh", "decision", f.uid, []string{})
		f.setFlag("workflow_automation", false)
		respondTo(old, "confirmed")
		f.setFlag("workflow_automation", true)
		respondTo(ack, "acknowledged")
		f.runAll()
		if n := f.messages("late"); n != 0 {
			t.Fatal("a decision approved while off fired later", n)
		}
		respondTo(fresh, "confirmed")
		f.runAll()
		if n := f.messages("late"); n != 1 {
			t.Fatal("a decision approved after activation must fire once", n)
		}
	})
}

// I2: form submissions, message and task steps, scans, pauses and publishes
// running together never deadlock (PostgreSQL row and foreign-key locks).
func TestAutomationConcurrentWritesDoNotDeadlock(t *testing.T) {
	f := newAutomationFixture(t)
	if f.s.db.Dialector.Name() != "postgres" {
		t.Skip("needs PostgreSQL row locks")
	}
	f.setFlag("workflow_automation", true)
	f.s.automation.perWorkflow, f.s.automation.perTenant = 100000, 100000
	actions := []any{map[string]any{"type": "message.post", "body": "step"}, map[string]any{"type": "task.create", "title": "step", "ownerId": f.uid}}
	wf, secret := f.formFlow("Form", actions, "message.post", "task.create")
	sa := f.serviceAccount([]string{f.room}, []string{"message.post"})
	second := f.workflow(map[string]any{"name": "Second", "serviceAccountId": sa, "trigger": "message.posted", "triggerConfig": map[string]any{"keyword": "go"}, "actions": postAction("seen")})["id"].(string)
	deadlocks := func() (n int64) {
		// Each session reports its statistics when it goes idle.
		time.Sleep(1500 * time.Millisecond)
		if e := f.s.db.Raw("SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()").Scan(&n).Error; e != nil {
			t.Fatal(e)
		}
		return n
	}
	before := deadlocks()
	ctx, stop := context.WithTimeout(t.Context(), 12*time.Second)
	defer stop()
	var wg sync.WaitGroup
	var submitted, changed atomic.Int64
	var problems sync.Map
	loop := func(fn func(i int) string) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; ctx.Err() == nil; i++ {
				if problem := fn(i); problem != "" {
					problems.Store(problem, true)
				}
			}
		}()
	}
	for w := range 3 {
		loop(func(i int) string {
			st, b := hook(t, f.s, f.cid, wf, secret, "c"+strconv.Itoa(w)+"-"+strconv.Itoa(i), map[string]any{"fields": map[string]any{}})
			if st == 202 {
				submitted.Add(1)
			}
			if st != 202 && st != 409 {
				return "hook " + strconv.Itoa(st) + " " + b2s(b)
			}
			return ""
		})
	}
	for range 2 {
		loop(func(int) string {
			_, e := f.s.RunWorkflowRuns(ctx, time.Now(), 5)
			if ctx.Err() != nil {
				return "" // the claim in progress was canceled with the test
			}
			return errText("runs", e)
		})
	}
	loop(func(i int) string {
		_, e := f.s.RunWorkflowTriggers(context.WithoutCancel(ctx), time.Now(), 10)
		return errText("triggers", e)
	})
	loop(func(i int) string {
		st, b, _ := req(t, f.s, "POST", f.base+"/conversations/"+f.room+"/messages", map[string]any{"clientMessageId": "m" + strconv.Itoa(i), "body": "go"}, f.memberC)
		if st != 200 {
			return "send " + strconv.Itoa(st) + " " + b2s(b)
		}
		return ""
	})
	loop(func(i int) string {
		time.Sleep(20 * time.Millisecond)
		status := []string{"paused", "active"}[i%2]
		st, b, _ := req(t, f.s, "PATCH", f.roomBase+"/workflows/"+second, map[string]any{"status": status}, f.ownerC)
		if st != 200 {
			return "pause " + strconv.Itoa(st) + " " + b2s(b)
		}
		st, b, _ = req(t, f.s, "POST", f.roomBase+"/workflows/"+wf+"/versions", map[string]any{"expectedVersion": i + 1, "name": "Form", "serviceAccountId": f.flowAccount(wf), "trigger": "form.submitted", "actions": actions}, f.ownerC)
		if st != 200 {
			return "publish " + strconv.Itoa(st) + " " + b2s(b)
		}
		changed.Add(1)
		return ""
	})
	wg.Wait()
	f.s.waitWorkflowRuns()
	problems.Range(func(k, _ any) bool { t.Error(k); return true })
	if n := deadlocks() - before; n != 0 {
		t.Errorf("PostgreSQL reported %d deadlocks", n)
	}
	// A deadlock inside a step does not surface as an HTTP error: the run
	// goes back to the queue with the class "internal".
	if n := countRows(t, f.s.db, &ConnectWorkflowRun{}, "company_id=? AND error_class=?", f.cid, "internal"); n != 0 {
		t.Errorf("%d runs hit a database error", n)
	}
	if submitted.Load() == 0 || changed.Load() == 0 {
		t.Fatal("the test did not run concurrently", submitted.Load(), changed.Load())
	}
	t.Logf("%d submissions, %d pause and publish rounds", submitted.Load(), changed.Load())
}

func b2s(v any) string { raw, _ := json.Marshal(v); return string(raw) }

func errText(where string, e error) string {
	if e == nil {
		return ""
	}
	return where + ": " + e.Error()
}

func (f *automationFixture) flowAccount(wf string) string {
	var v ConnectWorkflowVersion
	_ = f.s.db.Where("company_id=? AND workflow_id=?", f.cid, wf).Order("version DESC").First(&v).Error
	return v.ServiceAccountID
}

// I3: a tenant whose endpoint hangs never delays another tenant's runs.
func TestAutomationSlowTenantDoesNotDelayOthers(t *testing.T) {
	f := newAutomationFixture(t)
	f.setFlag("workflow_automation", true)
	release := make(chan struct{})
	var hanging atomic.Int64
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hanging.Add(1)
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	defer slow.Close()
	f.s.automation.allowHTTP = true
	f.s.automation.allowAddr = func(netip.Addr) bool { return true }
	endpoint, _ := f.endpoint(slow.URL + "/hook")
	slowFlow, slowToken := f.formFlow("Slow", []any{map[string]any{"type": "webhook.call", "endpointId": endpoint}}, "webhook.call")

	other := financeOK(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)["id"].(string)
	b := &automationFixture{t: t, s: f.s, ownerC: f.ownerC, cid: other, owner: f.owner, base: "/api/companies/" + other}
	b.uid = addPerson(t, f.s, f.ownerC, other, "bee@example.com", "member")
	b.room = newConversation(t, f.s, f.ownerC, other, []string{b.owner, b.uid}, "group")
	b.roomBase = b.base + "/conversations/" + b.room + "/automation"
	b.setFlag("workflow_automation", true)
	quickFlow, quickToken := b.formFlow("Quick", postAction("quick"), "message.post")

	for i := range 10 {
		if st, body := hook(t, f.s, f.cid, slowFlow, slowToken, "s"+strconv.Itoa(i), map[string]any{"fields": map[string]any{}}); st != 202 {
			t.Fatal(st, body)
		}
	}
	// The worker's loop: one job, run again and again.
	ctx, stop := context.WithCancel(t.Context())
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		for ctx.Err() == nil {
			_, _ = f.s.RunWorkflowRuns(ctx, time.Now(), 50)
			time.Sleep(20 * time.Millisecond)
		}
	}()
	defer func() { <-stopped }()
	defer stop()
	defer close(release)
	for deadline := time.Now().Add(10 * time.Second); hanging.Load() == 0; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the slow endpoint was never called")
		}
	}
	// Tenant B submits while tenant A hangs.
	st, body := hook(t, f.s, other, quickFlow, quickToken, "q1", map[string]any{"fields": map[string]any{}})
	if st != 202 {
		t.Fatal(st, body)
	}
	started := time.Now()
	for b.run(body["runId"].(string)).Status != runSucceeded {
		if time.Since(started) > 5*time.Second {
			t.Fatalf("tenant B waited more than 5 s behind tenant A (%d hanging calls)", hanging.Load())
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Logf("tenant B finished after %s with %d of tenant A's calls hanging", time.Since(started).Round(time.Millisecond), hanging.Load())
}

// I4: every surface that shows an automated message says so, to its readers
// only; a person's message never carries the field.
func TestAutomatedMessagesAreAttributed(t *testing.T) {
	f := newAutomationFixture(t)
	f.setFlag("workflow_automation", true)
	wf, secret := f.formFlow("Intake bot", postAction("Request: {{form.topic}}"), "message.post")
	sendMessage(t, f.s, f.ownerC, f.cid, f.room, "human", "Request: typed by a person")
	st, b := hook(t, f.s, f.cid, wf, secret, "k1", map[string]any{"fields": map[string]any{"topic": "I approve the zirconbudget"}})
	if st != 202 {
		t.Fatal(st, b)
	}
	f.runAll()
	id := f.run(b["runId"].(string)).Steps[0].MessageID
	check := func(where string, rows any, key string) {
		t.Helper()
		found := false
		for _, raw := range asList(rows) {
			m := raw.(map[string]any)
			a, _ := m["automation"].(map[string]any)
			if m[key] == id {
				found = true
				if a["workflowId"] != wf || a["workflowName"] != "Intake bot" {
					t.Errorf("%s does not attribute the automated message: %v", where, m)
				}
			} else if m["automation"] != nil {
				t.Errorf("%s marks a person's message as automated: %v", where, m)
			}
		}
		if !found {
			t.Errorf("%s: automated message missing: %v", where, rows)
		}
	}
	room := f.base + "/conversations/" + f.room
	check("timeline", financeOK(t, f.s, "GET", room+"/messages", nil, f.memberC)["messages"], "id")
	check("search", financeOK(t, f.s, "GET", f.base+"/connect/v2/search/messages?q=request", nil, f.memberC)["results"], "id")
	check("legacy search", financeOK(t, f.s, "GET", f.base+"/communication/search?q=request", nil, f.memberC)["messages"], "id")
	if e := f.s.db.Model(&Conversation{}).Where("id=?", f.room).Update("forwarding", "selected").Error; e != nil {
		t.Fatal(e)
	}
	check("export", financeOK(t, f.s, "POST", room+"/exports", map[string]any{"expectedPolicyVersion": f.version(), "messageIds": []string{id}, "purpose": "Audit", "acknowledgedIndependentCopy": true}, f.ownerC)["messages"], "id")
	for _, raw := range asList(financeRows(t, f, f.base+"/communication/attention?conversationIds="+f.room)) {
		row := raw.(map[string]any)
		if a, _ := row["latestAutomation"].(map[string]any); a["workflowId"] != wf {
			t.Errorf("conversation preview does not attribute: %v", row)
		}
	}
	// A forwarded copy is the forwarder's message; its source stays marked.
	dest := newConversation(t, f.s, f.memberC, f.cid, []string{f.owner, f.uid}, "group")
	copied := financeOK(t, f.s, "POST", f.base+"/conversations/"+dest+"/forwards", map[string]any{"clientMessageId": "fwd", "sourceConversationId": f.room, "sourceMessageId": id}, f.memberC)["message"].(map[string]any)
	if source, _ := copied["forwardedFrom"].(map[string]any); copied["automation"] != nil || source["automation"] == nil {
		t.Errorf("forwarded copy: %v", copied)
	}
	// The attribution outlives the flag.
	f.setFlag("workflow_automation", false)
	check("timeline with the flag off", financeOK(t, f.s, "GET", room+"/messages", nil, f.memberC)["messages"], "id")
	// Outside the room nothing is visible.
	addPerson(t, f.s, f.ownerC, f.cid, "outside@example.com", "member")
	outC := login(t, f.s, "outside@example.com")
	if st, _, w := req(t, f.s, "GET", room+"/messages", nil, outC); st != 404 || strings.Contains(w.Body.String(), "Intake") {
		t.Error("outsider", st, w.Body.String())
	}
}

func TestAutomatedMessageNotificationsSayAutomated(t *testing.T) {
	f := newAutomationFixture(t)
	push := &matrixPush{}
	f.s.opts.PushSender = push
	financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Phone", "pushProvider": "fcm", "pushToken": "fix1-push"}, f.memberC)
	f.setFlag("workflow_automation", true)
	wf, secret := f.formFlow("Intake bot", postAction("Automated note"), "message.post")
	_, b := hook(t, f.s, f.cid, wf, secret, "k1", map[string]any{"fields": map[string]any{}})
	f.runAll()
	id := f.run(b["runId"].(string)).Steps[0].MessageID
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	if _, e := f.s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil {
		t.Fatal(e)
	}
	// The center lists only mentions, followed threads, direct messages and
	// calls, which no workflow action produces today; a mention stands in for
	// a later one, so the center can never present it as a person's.
	if e := f.s.db.Exec("UPDATE messages SET mention_ids=? WHERE id=?", b2s([]string{f.uid}), id).Error; e != nil {
		t.Fatal(e)
	}
	items := asList(financeOK(t, f.s, "GET", f.base+"/communication/notifications", nil, f.memberC)["items"])
	if len(items) != 1 || items[0].(map[string]any)["messageId"] != id || items[0].(map[string]any)["automated"] != true {
		t.Errorf("notification item %v", items)
	}
	titles := []string{}
	push.mu.Lock()
	for _, list := range push.sent {
		for _, hint := range list {
			titles = append(titles, nativePushTitle(hint))
		}
	}
	push.mu.Unlock()
	if len(titles) != 1 || !strings.Contains(strings.ToLower(titles[0]), "automated") {
		t.Errorf("push titles %v", titles)
	}
}

func financeRows(t *testing.T, f *automationFixture, path string) any {
	t.Helper()
	_, _, w := req(t, f.s, "GET", path, nil, f.memberC)
	var rows any
	if e := json.Unmarshal(w.Body.Bytes(), &rows); e != nil {
		t.Fatal(e)
	}
	if m, ok := rows.(map[string]any); ok {
		for _, v := range m {
			if list, ok := v.([]any); ok {
				return list
			}
		}
	}
	return rows
}

func TestRunAuditNamesItsTriggerKey(t *testing.T) {
	f := newAutomationFixture(t)
	f.setFlag("workflow_automation", true)
	wf, secret := f.formFlow("Form", postAction("done"), "message.post")
	hook(t, f.s, f.cid, wf, secret, "order-17", map[string]any{"fields": map[string]any{}})
	f.runAll()
	audits := connectAudits(t, f.s, f.cid, "workflow_run_succeeded")
	if len(audits) != 1 || audits[0]["after"].(map[string]any)["triggerKey"] != "form:order-17" {
		t.Fatal("run audit", audits)
	}
}

// Turning an automated message into a task never triggers task.linked.
func TestTaskLinkedFromAutomatedMessageIsSuppressed(t *testing.T) {
	f := newAutomationFixture(t)
	f.setFlag("workflow_automation", true)
	wf, secret := f.formFlow("Form", postAction("automated"), "message.post")
	sa := f.serviceAccount([]string{f.room}, []string{"message.post"})
	linked := f.workflow(map[string]any{"name": "Linked", "serviceAccountId": sa, "trigger": "task.linked", "actions": postAction("task seen")})["id"].(string)
	_, b := hook(t, f.s, f.cid, wf, secret, "k1", map[string]any{"fields": map[string]any{}})
	f.runAll()
	link := func(message string) {
		t.Helper()
		if e := f.s.db.Transaction(func(tx *gorm.DB) error {
			scope, e := conversationAccess(tx, f.uid, f.cid, f.room)
			if e != nil {
				return e
			}
			return appendCommunicationEvent(tx, scope, eventWorkLinked, message, 0)
		}); e != nil {
			t.Fatal(e)
		}
		f.runAll()
	}
	link(f.run(b["runId"].(string)).Steps[0].MessageID)
	if runs := f.runs(linked); len(runs) != 1 || runs[0].Status != runSuppressed || runs[0].ErrorClass != "loop_prevented" || f.messages("task seen") != 0 {
		t.Fatalf("automated anchor %+v", runs)
	}
	link(sendMessage(t, f.s, f.memberC, f.cid, f.room, "human", "Please do this")["id"].(string))
	if f.messages("task seen") != 1 {
		t.Fatal("a person's message must still trigger")
	}
}

// Submissions at the depth limit obey the rate limits, and refusals add a
// bounded number of run and audit rows, whatever the sender does.
func TestFloodedHookKeepsRunAndAuditRowsBounded(t *testing.T) {
	deep := map[string]string{"X-Schach-Automation-Depth": "2"}
	body := map[string]any{"fields": map[string]any{}}
	t.Run("depth limit opens the circuit", func(t *testing.T) {
		f := newAutomationFixture(t)
		f.setFlag("workflow_automation", true)
		f.s.automation.perWorkflow = 3
		wf, secret := f.formFlow("Form", postAction("x"), "message.post")
		answers := map[int]int{}
		for i := range 12 {
			st, _ := hookWith(t, f.s, f.cid, wf, secret, "d"+strconv.Itoa(i), body, deep)
			answers[st]++
		}
		if answers[202] != 3 || answers[429] != 1 || answers[409] != 8 || len(f.runs(wf)) != 4 {
			t.Fatal("depth flood", answers, len(f.runs(wf)))
		}
	})
	t.Run("tenant limit records one refusal and keeps the key usable", func(t *testing.T) {
		f := newAutomationFixture(t)
		f.setFlag("workflow_automation", true)
		f.s.automation.perTenant = 2
		wf, secret := f.formFlow("Form", postAction("x"), "message.post")
		for i := range 10 {
			st, b := hook(t, f.s, f.cid, wf, secret, "t"+strconv.Itoa(i), body)
			if want := map[bool]int{true: 202, false: 429}[i < 2]; st != want {
				t.Fatal(i, st, b)
			}
		}
		audits := countRows(t, f.s.db, &Activity{}, "company_id=? AND action=?", f.cid, "workflow_run_rate_limited")
		if rows := len(f.runs(wf)); rows != 3 || audits != 1 {
			t.Fatal("rows after a tenant flood", rows, audits)
		}
		f.s.automation.perTenant = 100
		if st, b := hook(t, f.s, f.cid, wf, secret, "t9", body); st != 202 || b["replayed"] != false {
			t.Fatal("a refused key must work on retry", st, b)
		}
	})
}

// An admin who has not joined a from_join channel reads none of its content:
// no action text, versions or runs.
func TestPreviewVisitorReadsNoWorkflowDefinition(t *testing.T) {
	f := newAutomationFixture(t)
	f.setFlag("workflow_automation", true)
	sa := f.serviceAccount([]string{f.room}, []string{"message.post"})
	wf := f.workflow(map[string]any{"name": "Secretive", "serviceAccountId": sa, "trigger": "message.posted", "triggerConfig": map[string]any{"keyword": "zirconkey"}, "actions": postAction("zirconaction")})["id"].(string)
	if e := f.s.db.Model(&Conversation{}).Where("id=?", f.room).Updates(map[string]any{"kind": "channel", "public": true, "history_visibility": historyFromJoin}).Error; e != nil {
		t.Fatal(e)
	}
	addPerson(t, f.s, f.ownerC, f.cid, "admin@example.com", "admin")
	adminC := login(t, f.s, "admin@example.com")
	_, _, w := req(t, f.s, "GET", f.roomBase, nil, adminC)
	if strings.Contains(w.Body.String(), "zircon") {
		t.Fatal("definition shown to a preview visitor", w.Body.String())
	}
	for _, path := range []string{"/versions", "/runs"} {
		if st, _, w := req(t, f.s, "GET", f.roomBase+"/workflows/"+wf+path, nil, adminC); st != 403 {
			t.Fatal(path, st, w.Body.String())
		}
	}
	if _, _, w := req(t, f.s, "GET", f.roomBase, nil, f.ownerC); !strings.Contains(w.Body.String(), "zirconaction") {
		t.Fatal("a joined manager reads the definition")
	}
}

// interruptedCalendarProvider runs a hook right after a successful exchange.
type interruptedCalendarProvider struct {
	*fakeCalendarProvider
	after func()
}

func (p *interruptedCalendarProvider) Exchange(ctx context.Context, code, verifier string) (CalendarTokens, error) {
	tokens, e := p.fakeCalendarProvider.Exchange(ctx, code, verifier)
	if e == nil && p.after != nil {
		p.after()
	}
	return tokens, e
}

func TestCalendarGrantsAreRevokedAndStatesBoundToTheSession(t *testing.T) {
	f := newAutomationFixture(t)
	provider := &interruptedCalendarProvider{fakeCalendarProvider: newFakeCalendarProvider()}
	provider.singleGrant = true
	f.s.opts.CalendarProvider = provider
	f.setFlag("calendar_connector", true)
	base := f.base + "/connect/v2/calendar"
	begin := func() map[string]any {
		t.Helper()
		target := financeOK(t, f.s, "POST", base+"/authorize", map[string]any{}, f.memberC)["authorizeUrl"].(string)
		state := httptest.NewRequest("GET", target, nil).URL.Query().Get("state")
		return map[string]any{"state": state, "code": "code-for-" + state}
	}
	token := func(sign map[string]any) string { return "fake-refresh-" + sign["code"].(string) }
	// Another session of the same person cannot finish the sign-in.
	first := begin()
	otherSession := login(t, f.s, "member@example.com")
	if st, _, _ := req(t, f.s, "POST", base+"/callback", first, otherSession); st != 404 {
		t.Fatal("state used from another session", st)
	}
	financeOK(t, f.s, "POST", base+"/callback", first, f.memberC)
	if len(provider.revoked) != 0 {
		t.Fatal("revoked too early", provider.revoked)
	}
	// Reconnecting revokes the grant it replaces.
	second := begin()
	financeOK(t, f.s, "POST", base+"/callback", second, f.memberC)
	if len(provider.revoked) != 1 || provider.revoked[0] != token(first) {
		t.Fatal("replaced grant", provider.revoked)
	}
	// A grant that cannot be stored is revoked; the stored one stays.
	third := begin()
	provider.after = func() { f.setFlag("calendar_connector", false) }
	if st, _, _ := req(t, f.s, "POST", base+"/callback", third, f.memberC); st != 404 {
		t.Fatal("stored with the flag off", st)
	}
	if len(provider.revoked) != 2 || provider.revoked[1] != token(third) {
		t.Fatal("unstored grant", provider.revoked)
	}
	// With the flag off the person still sees and removes the connection.
	if b := financeOK(t, f.s, "GET", f.base+"/connect/v2/features", nil, f.memberC); b["calendarConnected"] != true {
		t.Fatal("leftover connection not reported", b)
	}
	financeOK(t, f.s, "DELETE", base, nil, f.memberC)
	if len(provider.revoked) != 3 || provider.revoked[2] != token(second) {
		t.Fatal("disconnect with the flag off", provider.revoked)
	}
	if b := financeOK(t, f.s, "GET", f.base+"/connect/v2/features", nil, f.memberC); b["calendarConnected"] != nil {
		t.Fatal("connection still reported", b)
	}
	if st, _, _ := req(t, f.s, "DELETE", base, nil, f.memberC); st != 404 {
		t.Fatal("second disconnect", st)
	}
}

func TestCalendarRevokeNeverFollowsRedirects(t *testing.T) {
	var elsewhere atomic.Int64
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/revoke" {
			http.Redirect(w, r, "/elsewhere", http.StatusTemporaryRedirect)
			return
		}
		elsewhere.Add(1)
	}))
	defer server.Close()
	p := &oauthCalendarProvider{name: "test", revokeURL: server.URL + "/revoke"}
	if e := p.Revoke(t.Context(), "placeholder"); e == nil || elsewhere.Load() != 0 {
		t.Fatal("redirect followed with the token", e, elsewhere.Load())
	}
}

// One company with many busy rooms never pushes another out of a scan batch.
func TestTriggerScanTakesTurnsBetweenCompanies(t *testing.T) {
	f := newAutomationFixture(t)
	f.setFlag("workflow_automation", true)
	rooms := []string{}
	for range 4 {
		rooms = append(rooms, newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.uid}, "group"))
	}
	other := financeOK(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)["id"].(string)
	b := &automationFixture{t: t, s: f.s, ownerC: f.ownerC, cid: other, owner: f.owner, base: "/api/companies/" + other}
	b.uid = addPerson(t, f.s, f.ownerC, other, "bee@example.com", "member")
	b.setFlag("workflow_automation", true)
	b.room = newConversation(t, f.s, f.ownerC, other, []string{b.owner, b.uid}, "group")
	listen := func(x *automationFixture, room string) {
		sa := x.serviceAccount([]string{room}, []string{"message.post"})
		financeOK(t, x.s, "POST", x.base+"/conversations/"+room+"/automation/workflows", map[string]any{"name": "Echo", "serviceAccountId": sa, "trigger": "message.posted", "actions": postAction("turn")}, x.ownerC)
		sendMessage(t, x.s, x.ownerC, x.cid, room, "m-"+room, "busy")
	}
	for _, room := range rooms {
		listen(f, room)
	}
	listen(b, b.room)
	if _, e := f.s.RunWorkflowTriggers(t.Context(), time.Now(), 2); e != nil {
		t.Fatal(e)
	}
	for _, cid := range []string{f.cid, other} {
		if n := countRows(t, f.s.db, &ConnectWorkflowRun{}, "company_id=?", cid); n != 1 {
			t.Errorf("company %s got %d of 2 turns", cid, n)
		}
	}
}
