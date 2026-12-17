package platform

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// T050 follow-up after approval: one test per item.

// A run whose batch has ended never blocks while reporting its result.
func TestWorkflowRunsNeverBlockOnAnEndedBatch(t *testing.T) {
	f := newAutomationFixture(t)
	f.setFlag("workflow_automation", true)
	wf, secret := f.formFlow("Form", postAction("done"), "message.post")
	hook(t, f.s, f.cid, wf, secret, "k1", map[string]any{"fields": map[string]any{}})
	ctx, stop := context.WithCancel(t.Context())
	// Nobody reads the results, as after the batch's budget has passed.
	if n, e := f.s.startWorkflowRuns(ctx, time.Now().UTC(), 10, make(chan error)); n != 1 || e != nil {
		t.Fatal("start", n, e)
	}
	stop()
	f.s.waitWorkflowRuns()
	if f.messages("done") != 1 {
		t.Fatal("the run in progress must finish")
	}
	stack := make([]byte, 4<<20)
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		if !strings.Contains(string(stack[:runtime.Stack(stack, true)]), "startWorkflowRuns.func") {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("a finished run still waits for a reader")
		}
	}
}

// A run that panics (or whose worker dies) every time ends as failed.
func TestWorkflowRunThatAlwaysPanicsEndsFailed(t *testing.T) {
	f := newAutomationFixture(t)
	f.setFlag("workflow_automation", true)
	f.s.automation.allowHTTP = true
	f.s.automation.allowAddr = func(netip.Addr) bool { return true }
	endpoint, _ := f.endpoint("http://127.0.0.1:9/hook")
	wf, secret := f.formFlow("Panics", []any{map[string]any{"type": "webhook.call", "endpointId": endpoint}}, "webhook.call")
	_, b := hook(t, f.s, f.cid, wf, secret, "k1", map[string]any{"fields": map[string]any{}})
	var panics atomic.Int64
	f.s.automation.allowAddr = func(netip.Addr) bool {
		panics.Add(1)
		panic("poisoned run")
	}
	now := time.Now().UTC()
	for i := range 10 {
		// Each attempt leaves its lease to expire.
		_, _ = f.s.RunWorkflowRuns(t.Context(), now.Add(time.Duration(i)*3*time.Minute), 10)
	}
	run := f.run(b["runId"].(string))
	if run.Status != runFailed || run.ErrorClass != "attempts_exhausted" || run.Attempts != automationRunMaxAttempts || run.FinishedAt == nil || panics.Load() != automationRunMaxAttempts {
		t.Fatalf("run %s %q after %d attempts and %d panics", run.Status, run.ErrorClass, run.Attempts, panics.Load())
	}
	if n := len(connectAudits(t, f.s, f.cid, "workflow_run_failed")); n != 1 {
		t.Fatal("failure audits", n)
	}
}

// A webhook is not sent when its run was canceled after the authority check.
func TestWebhookChecksItsLeaseRightBeforeSending(t *testing.T) {
	f := newAutomationFixture(t)
	f.setFlag("workflow_automation", true)
	var requests atomic.Int64
	receiver := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { requests.Add(1) }))
	defer receiver.Close()
	f.s.automation.allowHTTP = true
	f.s.automation.allowAddr = func(netip.Addr) bool { return true }
	endpoint, _ := f.endpoint(receiver.URL + "/hook")
	wf, secret := f.formFlow("Notify", []any{map[string]any{"type": "webhook.call", "endpointId": endpoint}}, "webhook.call")
	_, b := hook(t, f.s, f.cid, wf, secret, "k1", map[string]any{"fields": map[string]any{}})
	// The address check runs between the authority check and the request.
	var once sync.Once
	f.s.automation.allowAddr = func(netip.Addr) bool {
		once.Do(func() { f.setFlag("workflow_automation", false) })
		return true
	}
	f.runAll()
	if run := f.run(b["runId"].(string)); run.Status != runCanceled || requests.Load() != 0 {
		t.Fatalf("run %s, %d requests sent after the cancel", run.Status, requests.Load())
	}
}

// A forwarded automated message stays marked for everyone; only people who
// can open the source learn which workflow it was.
func TestForwardedAutomatedMessageStaysMarked(t *testing.T) {
	f := newAutomationFixture(t)
	f.setFlag("workflow_automation", true)
	wf, secret := f.formFlow("Secret intake", postAction("Automated words"), "message.post")
	_, b := hook(t, f.s, f.cid, wf, secret, "k1", map[string]any{"fields": map[string]any{}})
	f.runAll()
	source := f.run(b["runId"].(string)).Steps[0].MessageID
	human := sendMessage(t, f.s, f.memberC, f.cid, f.room, "human", "Typed words")["id"].(string)
	reader := addPerson(t, f.s, f.ownerC, f.cid, "reader@example.com", "member")
	readerC := login(t, f.s, "reader@example.com")
	second := newConversation(t, f.s, f.memberC, f.cid, []string{f.uid, reader}, "group")
	third := newConversation(t, f.s, f.memberC, f.cid, []string{f.uid, reader}, "group")
	if e := f.s.db.Model(&Conversation{}).Where("company_id=?", f.cid).Update("forwarding", "selected").Error; e != nil {
		t.Fatal(e)
	}
	forward := func(key, from, message, to string) string {
		t.Helper()
		return financeOK(t, f.s, "POST", f.base+"/conversations/"+to+"/forwards", map[string]any{"clientMessageId": key, "sourceConversationId": from, "sourceMessageId": message}, f.memberC)["message"].(map[string]any)["id"].(string)
	}
	ref := func(c *http.Cookie, room, message string) map[string]any {
		t.Helper()
		for _, raw := range asList(financeOK(t, f.s, "GET", f.base+"/conversations/"+room+"/messages", nil, c)["messages"]) {
			if m := raw.(map[string]any); m["id"] == message {
				return m["forwardedFrom"].(map[string]any)
			}
		}
		t.Fatal("forwarded copy missing")
		return nil
	}
	first := forward("f1", f.room, source, second)
	hidden := ref(readerC, second, first)
	if hidden["accessible"] != false || hidden["automated"] != true || hidden["automation"] != nil || strings.Contains(b2s(hidden), "Secret") || strings.Contains(b2s(hidden), wf) {
		t.Error("reader without the source room", hidden)
	}
	if open := ref(f.memberC, second, first); open["automated"] != true || open["automation"].(map[string]any)["workflowName"] != "Secret intake" {
		t.Error("reader of the source room", open)
	}
	// Forwarding the copy again does not launder the mark.
	if again := ref(readerC, third, forward("f2", second, first, third)); again["automated"] != true || strings.Contains(b2s(again), "Secret") {
		t.Error("second forward", again)
	}
	if plain := ref(readerC, second, forward("f3", f.room, human, second)); plain["automated"] != nil || plain["automation"] != nil {
		t.Error("a person's message marked as automated", plain)
	}
}

// Many providers revoke per person and app. Unless the provider is set up as
// revoking single grants, no revocation may end a connection that is in use.
func TestCalendarRevocationSparesConnectionsInUse(t *testing.T) {
	f := newAutomationFixture(t)
	provider := &interruptedCalendarProvider{fakeCalendarProvider: newFakeCalendarProvider()}
	f.s.opts.CalendarProvider = provider
	f.setFlag("calendar_connector", true)
	other := financeOK(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)["id"].(string)
	financeOK(t, f.s, "PUT", "/api/companies/"+other+"/connect/v2/features/calendar_connector", map[string]any{"enabled": true}, f.ownerC)
	// The owner belongs to both companies.
	connect := func(cid string, want int) string {
		t.Helper()
		base := "/api/companies/" + cid + "/connect/v2/calendar"
		target := financeOK(t, f.s, "POST", base+"/authorize", map[string]any{}, f.ownerC)["authorizeUrl"].(string)
		state := httptest.NewRequest("GET", target, nil).URL.Query().Get("state")
		if st, _, w := req(t, f.s, "POST", base+"/callback", map[string]any{"state": state, "code": "code-for-" + state}, f.ownerC); st != want {
			t.Fatal("callback", st, w.Body.String())
		}
		return "fake-refresh-code-for-" + state
	}
	connect(f.cid, 200)
	connect(f.cid, 200) // reconnect
	last := connect(other, 200)
	provider.after = func() { f.setFlag("calendar_connector", false) }
	connect(f.cid, 404) // the new grant cannot be stored
	if len(provider.revoked) != 0 {
		t.Fatal("revoked while a connection is in use", provider.revoked)
	}
	financeOK(t, f.s, "DELETE", f.base+"/connect/v2/calendar", nil, f.ownerC)
	if len(provider.revoked) != 0 {
		t.Fatal("disconnecting one company revoked another's", provider.revoked)
	}
	financeOK(t, f.s, "DELETE", "/api/companies/"+other+"/connect/v2/calendar", nil, f.ownerC)
	if len(provider.revoked) != 1 || provider.revoked[0] != last {
		t.Fatal("the last connection must be revoked", provider.revoked)
	}
}

// Nobody can put their own words under a workflow's name; removing stays
// allowed.
func TestAutomatedMessageCannotBeEdited(t *testing.T) {
	f := newAutomationFixture(t)
	f.setFlag("workflow_automation", true)
	wf, secret := f.formFlow("Form", postAction("Automated words"), "message.post")
	_, b := hook(t, f.s, f.cid, wf, secret, "k1", map[string]any{"fields": map[string]any{}})
	f.runAll()
	path := f.base + "/conversations/" + f.room + "/messages/" + f.run(b["runId"].(string)).Steps[0].MessageID
	if st, _, w := req(t, f.s, "PATCH", path, map[string]any{"expectedRevision": 1, "body": "Words of the publisher"}, f.ownerC); st != 422 {
		t.Fatal("edited", st, w.Body.String())
	}
	if f.messages("Automated words") != 1 {
		t.Fatal("body changed")
	}
	own := sendMessage(t, f.s, f.ownerC, f.cid, f.room, "own", "My words")["id"].(string)
	financeOK(t, f.s, "PATCH", f.base+"/conversations/"+f.room+"/messages/"+own, map[string]any{"expectedRevision": 1, "body": "My better words"}, f.ownerC)
	financeOK(t, f.s, "PATCH", path, map[string]any{"expectedRevision": 1, "removed": true}, f.ownerC)
}
