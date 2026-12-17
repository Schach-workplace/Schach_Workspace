package platform

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

type webhookReceiver struct {
	mu       sync.Mutex
	requests []webhookCapture
	status   []int
}

type webhookCapture struct {
	header http.Header
	body   []byte
}

func (h *webhookReceiver) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	h.mu.Lock()
	h.requests = append(h.requests, webhookCapture{r.Header.Clone(), body})
	status := 200
	if n := len(h.requests); n <= len(h.status) {
		status = h.status[n-1]
	}
	h.mu.Unlock()
	if status == 302 {
		http.Redirect(w, r, "/elsewhere", 302)
		return
	}
	w.WriteHeader(status)
	_, _ = w.Write(bytes.Repeat([]byte("x"), 256<<10))
}

func (h *webhookReceiver) captured() []webhookCapture {
	h.mu.Lock()
	defer h.mu.Unlock()
	return append([]webhookCapture{}, h.requests...)
}

func (f *automationFixture) endpoint(url string) (string, string) {
	f.t.Helper()
	b := financeOK(f.t, f.s, "POST", f.base+"/connect/v2/automation/webhooks", map[string]any{"name": "Receiver", "url": url}, f.ownerC)
	return b["endpoint"].(map[string]any)["id"].(string), b["secret"].(string)
}

func (f *automationFixture) runRunsAt(now time.Time) {
	f.t.Helper()
	if _, e := f.s.RunWorkflowRuns(f.t.Context(), now, 100); e != nil {
		f.t.Fatal(e)
	}
}

// T050.02: outgoing webhooks are signed with HMAC-SHA256 over the timestamp
// and the body with a per-endpoint runtime secret (encrypted at rest, shown
// once), retried with bounded backoff under one idempotency key, never
// redirected, and blocked from private and loopback targets at connection
// time.
func TestWebhookSignedRetriedAndSSRFBlocked(t *testing.T) {
	f := newAutomationFixture(t)
	f.enable("workflow_automation")
	for _, bad := range []string{"http://hooks.example.com/x", "https://user:pw@hooks.example.com/x", "https://127.0.0.1/x", "https://10.1.2.3/x", "https://[::1]/x", "https://169.254.169.254/latest", "ftp://hooks.example.com/x", "https://hooks.example.com/x#frag", "not a url"} {
		if st, _, w := req(t, f.s, "POST", f.base+"/connect/v2/automation/webhooks", map[string]any{"name": "Bad", "url": bad}, f.ownerC); st != 422 {
			t.Fatalf("%s accepted: %d %s", bad, st, w.Body.String())
		}
	}
	if st, _, _ := req(t, f.s, "POST", f.base+"/connect/v2/automation/webhooks", map[string]any{"name": "R", "url": "https://hooks.example.com/x"}, f.memberC); st != 403 {
		t.Fatal("member created an endpoint", st)
	}
	key := f.s.opts.MFAEncryptionKey
	f.s.opts.MFAEncryptionKey = nil
	if st, _, _ := req(t, f.s, "POST", f.base+"/connect/v2/automation/webhooks", map[string]any{"name": "R", "url": "https://hooks.example.com/x"}, f.ownerC); st != 503 {
		t.Fatal("endpoint without an encryption key", st)
	}
	f.s.opts.MFAEncryptionKey = key
	if id, secret := f.endpoint("https://hooks.example.com/x"); id == "" || !strings.HasPrefix(secret, "whsec_") {
		t.Fatal("public endpoint", id, secret)
	}

	receiver := &webhookReceiver{status: []int{500, 200}}
	server := httptest.NewServer(receiver)
	defer server.Close()
	f.s.automation.allowHTTP = true
	f.s.automation.allowAddr = func(netip.Addr) bool { return true }
	endpoint, secret := f.endpoint(server.URL + "/hook")
	var row ConnectWebhookEndpoint
	if e := f.s.db.First(&row, "id=?", endpoint).Error; e != nil {
		t.Fatal(e)
	}
	if raw, _ := json.Marshal(row); bytes.Contains(raw, []byte(secret)) || bytes.Contains(row.SecretCipher, []byte(secret)) {
		t.Fatal("webhook secret stored in the clear")
	}
	if listed, _ := json.Marshal(financeOK(t, f.s, "GET", f.base+"/connect/v2/automation/webhooks", nil, f.ownerC)); bytes.Contains(listed, []byte(secret)) {
		t.Fatal("secret shown twice")
	}
	sa := f.serviceAccount([]string{f.room}, []string{"webhook.call"})
	wf := f.workflow(map[string]any{"name": "Notify", "serviceAccountId": sa, "trigger": "message.posted", "actions": []any{map[string]any{"type": "webhook.call", "endpointId": endpoint}}})["id"].(string)
	sendMessage(t, f.s, f.memberC, f.cid, f.room, "hook-1", "confidential pricing words")
	now := time.Now().UTC()
	if _, e := f.s.RunWorkflowTriggers(t.Context(), now, 100); e != nil {
		t.Fatal(e)
	}
	f.runRunsAt(now)
	runs := f.runs(wf)
	if len(runs) != 1 || runs[0].Status != runQueued || runs[0].Attempts != 1 || !runs[0].NextAttemptAt.After(now) || runs[0].ErrorClass != "http_5xx" {
		t.Fatalf("after a 500: %+v", runs)
	}
	f.runRunsAt(now) // not due yet
	if n := len(receiver.captured()); n != 1 {
		t.Fatal("retried before the backoff", n)
	}
	f.runRunsAt(now.Add(10 * time.Minute))
	if run := f.run(runs[0].ID); run.Status != runSucceeded {
		t.Fatalf("after retry %+v", run)
	}
	got := receiver.captured()
	if len(got) != 2 {
		t.Fatal("deliveries", len(got))
	}
	for _, c := range got {
		ts := c.header.Get("X-Schach-Webhook-Timestamp")
		mac := hmac.New(sha256.New, []byte(secret))
		mac.Write([]byte(ts + "." + string(c.body)))
		if c.header.Get("X-Schach-Webhook-Signature") != "v1="+hex.EncodeToString(mac.Sum(nil)) {
			t.Fatal("signature does not verify", c.header)
		}
		if e := VerifyWebhookSignature(secret, c.header, c.body, time.Now(), 5*time.Minute); e != nil {
			t.Fatal("verify helper", e)
		}
		if c.header.Get("Idempotency-Key") != got[0].header.Get("Idempotency-Key") || c.header.Get("X-Schach-Webhook-Id") != got[0].header.Get("X-Schach-Webhook-Id") {
			t.Fatal("retry changed its identity")
		}
		if bytes.Contains(c.body, []byte("confidential")) {
			t.Fatal("payload carries message content", string(c.body))
		}
		var payload map[string]any
		if e := json.Unmarshal(c.body, &payload); e != nil || payload["runId"] != runs[0].ID || payload["workflowVersion"] != float64(1) || payload["trigger"] != "message.posted" {
			t.Fatal("payload", string(c.body))
		}
	}
	// A tampered body, a stale timestamp and a wrong secret are rejected.
	c := got[0]
	if VerifyWebhookSignature(secret, c.header, append(c.body, ' '), time.Now(), 5*time.Minute) == nil {
		t.Fatal("tampered body verified")
	}
	if VerifyWebhookSignature(secret, c.header, c.body, time.Now().Add(time.Hour), 5*time.Minute) == nil {
		t.Fatal("stale timestamp verified")
	}
	if VerifyWebhookSignature("whsec_other", c.header, c.body, time.Now(), 5*time.Minute) == nil {
		t.Fatal("wrong secret verified")
	}

	// Redirects are never followed: permanent failure, one request.
	redirect := &webhookReceiver{status: []int{302}}
	redirectServer := httptest.NewServer(redirect)
	defer redirectServer.Close()
	redirectEndpoint, _ := f.endpoint(redirectServer.URL + "/hook")
	wf2 := f.workflow(map[string]any{"name": "Redirect", "serviceAccountId": sa, "trigger": "message.posted", "triggerConfig": map[string]any{"keyword": "redirect"}, "actions": []any{map[string]any{"type": "webhook.call", "endpointId": redirectEndpoint}}})["id"].(string)
	sendMessage(t, f.s, f.memberC, f.cid, f.room, "hook-2", "redirect please")
	f.runAll()
	if runs := f.runs(wf2); len(runs) != 1 || runs[0].Status != runFailed || runs[0].ErrorClass != "redirect" || len(redirect.captured()) != 1 {
		t.Fatalf("redirect %+v", runs)
	}

	// Bounded retries: a receiver that always fails ends failed after the cap.
	down := &webhookReceiver{status: []int{503, 503, 503, 503, 503, 503, 503}}
	downServer := httptest.NewServer(down)
	defer downServer.Close()
	downEndpoint, _ := f.endpoint(downServer.URL + "/hook")
	wf3 := f.workflow(map[string]any{"name": "Down", "serviceAccountId": sa, "trigger": "message.posted", "triggerConfig": map[string]any{"keyword": "outage"}, "actions": []any{map[string]any{"type": "webhook.call", "endpointId": downEndpoint}}})["id"].(string)
	sendMessage(t, f.s, f.memberC, f.cid, f.room, "hook-3", "outage")
	if _, e := f.s.RunWorkflowTriggers(t.Context(), now, 100); e != nil {
		t.Fatal(e)
	}
	for i := range automationRunMaxAttempts + 2 {
		f.runRunsAt(now.Add(time.Duration(i) * time.Hour))
	}
	if runs := f.runs(wf3); len(runs) != 1 || runs[0].Status != runFailed || runs[0].Attempts != automationRunMaxAttempts || len(down.captured()) != automationRunMaxAttempts {
		t.Fatalf("bounded retries %+v (%d requests)", runs, len(down.captured()))
	}

	// SSRF: a host name that resolves to loopback passes the create check
	// (no IP literal) but is refused when the connection is made.
	f.s.automation.allowAddr = nil
	blocked := &webhookReceiver{}
	blockedServer := httptest.NewServer(blocked)
	defer blockedServer.Close()
	port := blockedServer.URL[strings.LastIndex(blockedServer.URL, ":")+1:]
	if _, e := strconv.Atoi(port); e != nil {
		t.Fatal(port)
	}
	blockedEndpoint, _ := f.endpoint("http://localhost:" + port + "/hook")
	wf4 := f.workflow(map[string]any{"name": "Internal", "serviceAccountId": sa, "trigger": "message.posted", "triggerConfig": map[string]any{"keyword": "internal"}, "actions": []any{map[string]any{"type": "webhook.call", "endpointId": blockedEndpoint}}})["id"].(string)
	sendMessage(t, f.s, f.memberC, f.cid, f.room, "hook-4", "internal")
	f.runAll()
	if runs := f.runs(wf4); len(runs) != 1 || runs[0].Status != runFailed || runs[0].ErrorClass != "blocked_destination" || len(blocked.captured()) != 0 {
		t.Fatalf("ssrf %+v (%d requests)", runs, len(blocked.captured()))
	}
	// A disabled endpoint stops deliveries (permanent).
	financeOK(t, f.s, "DELETE", f.base+"/connect/v2/automation/webhooks/"+endpoint, nil, f.ownerC)
	sendMessage(t, f.s, f.memberC, f.cid, f.room, "hook-5", "after disable")
	f.runAll()
	all := f.runs(wf)
	if last := all[len(all)-1]; last.Status != runFailed || last.ErrorClass != "endpoint_disabled" {
		t.Fatalf("disabled endpoint %+v", last)
	}
	if len(connectAudits(t, f.s, f.cid, "webhook_endpoint_created")) != 5 || len(connectAudits(t, f.s, f.cid, "webhook_endpoint_disabled")) != 1 {
		t.Fatal("endpoint audits")
	}
}

func TestAutomationAddressPolicy(t *testing.T) {
	for _, raw := range []string{"127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "198.18.0.1", "255.255.255.255", "::1", "fe80::1", "fc00::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::", "ff02::1", "64:ff9b::a00:1", "192.0.0.1", "240.0.0.1", "2001::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "fec0::1", "168.63.129.16"} {
		if publicAddress(netip.MustParseAddr(raw)) {
			t.Errorf("%s allowed", raw)
		}
	}
	for _, raw := range []string{"8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "2001:4860:4860::8888", "168.63.129.17", "93.184.216.34"} {
		if !publicAddress(netip.MustParseAddr(raw)) {
			t.Errorf("%s blocked", raw)
		}
	}
}
