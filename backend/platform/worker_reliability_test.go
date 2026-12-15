package platform

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T014 tests: independent bounded workers, batch eligibility, retry with
// backoff and dead letters, sender exclusion and reauthorization, and replay
// convergence after a crash or with concurrent workers. They run on SQLite and,
// with TEST_DATABASE_URL, on PostgreSQL.

// t014Sender records every provider call. hook runs before the call returns.
type t014Sender struct {
	mu    sync.Mutex
	sends []t014Send
	hook  func(n int, ctx context.Context, device CommunicationDevice, hint PushHint) error
}

type t014Send struct{ device, event, collapse string }

func (p *t014Sender) Send(ctx context.Context, device CommunicationDevice, hint PushHint) error {
	_, collapse := nativePushData(hint)
	p.mu.Lock()
	n := len(p.sends)
	p.sends = append(p.sends, t014Send{device.ID, hint.EventID, collapse})
	hook := p.hook
	p.mu.Unlock()
	if hook != nil {
		return hook(n, ctx, device, hint)
	}
	return nil
}

func (p *t014Sender) snapshot() []t014Send {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]t014Send(nil), p.sends...)
}

func (p *t014Sender) to(device string) int {
	n := 0
	for _, s := range p.snapshot() {
		if s.device == device {
			n++
		}
	}
	return n
}

func pushDevice(t *testing.T, s *Server, c *http.Cookie, token string) string {
	t.Helper()
	return financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "T014 " + token, "pushProvider": "fcm", "pushToken": token}, c)["id"].(string)
}

// poisonCall makes every update of one call fail, like a row the worker cannot
// process (a constraint, trigger or corrupt dependency).
func poisonCall(t *testing.T, db *gorm.DB, id string) {
	t.Helper()
	name := "t014:poison:" + id
	if e := db.Callback().Update().Before("gorm:update").Register(name, func(tx *gorm.DB) {
		if call, ok := tx.Statement.Model.(*CommunicationCall); ok && call.ID == id {
			_ = tx.AddError(errors.New("poisoned item"))
		}
	}); e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { _ = db.Callback().Update().Remove(name) })
}

func TestWorkerRetryDelayIsExponentialJitteredAndCapped(t *testing.T) {
	for attempt := 1; attempt <= 12; attempt++ {
		want := min(time.Second<<(attempt-1), time.Minute)
		seen := map[time.Duration]bool{}
		for i := 0; i < 200; i++ {
			d := workerRetryDelay(attempt, time.Second, time.Minute)
			if d < want/2 || d > want {
				t.Fatalf("attempt %d delay %v outside [%v,%v]", attempt, d, want/2, want)
			}
			seen[d] = true
		}
		if len(seen) < 2 {
			t.Fatalf("attempt %d has no jitter", attempt)
		}
	}
}

// T014.01: a poisoned outbox row no longer aborts the batch; it backs off.
// T014.03: after the attempt cap it is dead-lettered and listed for the operator.
func TestOutboxPoisonRowDoesNotBlockBatchAndDeadLetters(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	for i := 0; i < 4; i++ {
		sendMessage(t, s, c, cid, id, fmt.Sprint("poison-", i), "Confidential outbox body")
	}
	var rows []CommunicationOutbox
	s.db.Where("delivered=?", false).Order("event_id").Find(&rows)
	if len(rows) != 4 {
		t.Fatal("outbox rows", len(rows))
	}
	poisoned := []string{}
	for _, row := range rows[:3] {
		poisoned = append(poisoned, row.EventID)
	}
	healthy := rows[3].EventID
	// A call_started event whose call row is gone cannot be delivered.
	if e := s.db.Model(&CommunicationEvent{}).Where("id IN ?", poisoned).Updates(map[string]any{"kind": "call_started", "call_id": "call_missing"}).Error; e != nil {
		t.Fatal(e)
	}
	n, e := s.RunCommunicationOutbox(t.Context(), 100)
	if n != 1 || e == nil {
		t.Fatalf("poisoned rows must not block the batch: delivered %d err %v", n, e)
	}
	var healthyRow CommunicationOutbox
	s.db.First(&healthyRow, "event_id=?", healthy)
	if !healthyRow.Delivered {
		t.Fatal("healthy row behind poisoned rows was not delivered")
	}
	for _, eventID := range poisoned {
		var row CommunicationOutbox
		s.db.First(&row, "event_id=?", eventID)
		if row.Delivered || row.Attempts != 1 || row.LeaseUntil == nil || !row.LeaseUntil.After(time.Now()) || row.LastError != "missing" || row.DeadLetteredAt != nil {
			t.Fatalf("poisoned row not backed off: %+v", row)
		}
	}
	// Backing-off rows are not claimed again before their retry time.
	if n, e := s.RunCommunicationOutbox(t.Context(), 100); n != 0 || e != nil {
		t.Fatal("backing-off rows were retried early", n, e)
	}
	for i := 1; i < communicationOutboxMaxAttempts; i++ {
		s.db.Model(&CommunicationOutbox{}).Where("event_id IN ?", poisoned).Update("lease_until", time.Now().UTC().Add(-time.Second))
		_, _ = s.RunCommunicationOutbox(t.Context(), 100)
	}
	for _, eventID := range poisoned {
		var row CommunicationOutbox
		s.db.First(&row, "event_id=?", eventID)
		if row.DeadLetteredAt == nil || row.Attempts != communicationOutboxMaxAttempts || row.Delivered {
			t.Fatalf("not dead-lettered after the cap: %+v", row)
		}
	}
	s.db.Model(&CommunicationOutbox{}).Where("event_id IN ?", poisoned).Update("lease_until", time.Now().UTC().Add(-time.Second))
	if n, e := s.RunCommunicationOutbox(t.Context(), 100); n != 0 || e != nil {
		t.Fatal("dead letters were claimed again", n, e)
	}
	var row CommunicationOutbox
	s.db.First(&row, "event_id=?", poisoned[0])
	if row.Attempts != communicationOutboxMaxAttempts {
		t.Fatal("dead letter attempt counter moved", row.Attempts)
	}

	// Inspection: platform administrator only, identifiers only.
	status, body, w := req(t, s, "GET", "/api/platform/worker-dead-letters?queue=communication_outbox", nil, c)
	if status != 200 {
		t.Fatal(status, w.Body.String())
	}
	items := body["items"].([]any)
	listed := map[string]bool{}
	for _, item := range items {
		m := item.(map[string]any)
		if m["queue"] != "communication_outbox" || m["companyId"] != cid || m["errorClass"] != "missing" || m["attempts"] != float64(communicationOutboxMaxAttempts) {
			t.Fatalf("dead letter view %v", m)
		}
		listed[m["id"].(string)] = true
	}
	if len(items) != 3 || !listed[poisoned[0]] || !listed[poisoned[1]] || !listed[poisoned[2]] {
		t.Fatalf("dead letters %v", items)
	}
	if strings.Contains(w.Body.String(), "Confidential") || body["counts"].(map[string]any)["communication_outbox"] != float64(3) {
		t.Fatal("inspection leaked content or miscounted", w.Body.String())
	}
	if status, _, _ := req(t, s, "GET", "/api/platform/worker-dead-letters", nil, mc); status != 403 {
		t.Fatal("company member inspected dead letters", status)
	}
	if status, _, _ := req(t, s, "GET", "/api/platform/worker-dead-letters", nil, nil); status != 401 {
		t.Fatal("anonymous inspection", status)
	}
	if status, _, _ := req(t, s, "GET", "/api/platform/worker-dead-letters?queue=unknown", nil, c); status != 422 && status != 400 {
		t.Fatal("unknown queue accepted", status)
	}
}

// T014.02: delivery checks only the audience captured at the event, with
// set-based reads. A DM in a large company must not read every membership.
func TestOutboxDeliveryReadsOnlyTheEventAudience(t *testing.T) {
	s, c, cid, owner, uid, _ := conversationFixture(t)
	for i := 0; i < 25; i++ {
		addPerson(t, s, c, cid, fmt.Sprintf("bystander%02d@example.com", i), "member")
	}
	dm := newConversation(t, s, c, cid, []string{owner, uid}, "dm")
	sendMessage(t, s, c, cid, dm, "sparse-dm", "hello")
	var mu sync.Mutex
	rows := map[string]int64{}
	if e := s.db.Callback().Query().After("gorm:query").Register("t014:rows", func(tx *gorm.DB) {
		mu.Lock()
		rows[tx.Statement.Table] += tx.Statement.RowsAffected
		mu.Unlock()
	}); e != nil {
		t.Fatal(e)
	}
	n, e := s.RunCommunicationOutbox(t.Context(), 100)
	_ = s.db.Callback().Query().Remove("t014:rows")
	if n != 1 || e != nil {
		t.Fatal(n, e)
	}
	if rows["memberships"] > 2 || rows["users"] > 2 {
		t.Fatalf("delivery of a 2-person DM read %d memberships and %d users", rows["memberships"], rows["users"])
	}
	var inbox int64
	s.db.Model(&CommunicationInbox{}).Count(&inbox)
	if inbox != 2 {
		t.Fatal("DM inbox rows", inbox)
	}
}

// T014.04: the sender never receives a push for their own event, including
// events written before actor_id existed; recipients still do.
func TestPushNeverTargetsTheSender(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	sender := &t014Sender{}
	s.opts.PushSender = sender
	ownerDevice := pushDevice(t, s, c, "owner-token")
	memberDevice := pushDevice(t, s, mc, "member-token")
	sendMessage(t, s, c, cid, id, "own-1", "from the owner")
	var event CommunicationEvent
	s.db.Where("conversation_id=? AND kind=?", id, "message_created").First(&event)
	if event.ActorID != owner {
		t.Fatalf("event actor %q, want %q", event.ActorID, owner)
	}
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	if n, e := s.RunCommunicationPush(t.Context(), time.Now().UTC()); n != 1 || e != nil {
		t.Fatal(n, e)
	}
	var intents int64
	s.db.Model(&CommunicationPush{}).Where("device_id=?", ownerDevice).Count(&intents)
	if sender.to(ownerDevice) != 0 || intents != 0 || sender.to(memberDevice) != 1 {
		t.Fatalf("sender push: sends to sender %d, sender intents %d, member sends %d", sender.to(ownerDevice), intents, sender.to(memberDevice))
	}
	// An event from before actor_id existed falls back to the message sender.
	sendMessage(t, s, c, cid, id, "own-legacy", "older row")
	s.db.Model(&CommunicationEvent{}).Where("conversation_id=? AND kind=? AND id<>?", id, "message_created", event.ID).Update("actor_id", "")
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	if _, e := s.RunCommunicationPush(t.Context(), time.Now().UTC().Add(time.Minute)); e != nil {
		t.Fatal(e)
	}
	if sender.to(ownerDevice) != 0 || sender.to(memberDevice) != 2 {
		t.Fatalf("legacy sender push: sender %d member %d", sender.to(ownerDevice), sender.to(memberDevice))
	}
	// The sender's own inbox row stays: other devices of the sender sync from it.
	var own int64
	s.db.Model(&CommunicationInbox{}).Where("user_id=?", owner).Count(&own)
	if own != 2 {
		t.Fatal("sender inbox rows", own)
	}
}

// T014.04: every recipient is re-authorized right before its own provider
// call, not once per batch: a removal that commits during the batch stops the
// pushes that follow it.
func TestPushReauthorizesEachRecipientRightBeforeSend(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	otherID := addPerson(t, s, c, cid, "other@example.com", "member")
	other := login(t, s, "other@example.com")
	id := newConversation(t, s, c, cid, []string{owner, uid, otherID}, "group")
	memberDevice := pushDevice(t, s, mc, "member-token")
	otherDevice := pushDevice(t, s, other, "other-token")
	sendMessage(t, s, c, cid, id, "reauth", "hello both")
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	users := map[string]string{memberDevice: otherID, otherDevice: uid}
	sender := &t014Sender{}
	sender.hook = func(n int, _ context.Context, device CommunicationDevice, _ PushHint) error {
		if n == 0 {
			// The recipient still waiting in this batch leaves the company.
			financeOK(t, s, "PATCH", "/api/companies/"+cid+"/people/"+users[device.ID], map[string]any{"active": false}, c)
		}
		return nil
	}
	s.opts.PushSender = sender
	if n, e := s.RunCommunicationPush(t.Context(), time.Now().UTC()); n != 1 || e != nil {
		t.Fatal(n, e)
	}
	if got := sender.snapshot(); len(got) != 1 {
		t.Fatalf("a removed recipient was pushed: %+v", got)
	}
	var pending int64
	s.db.Model(&CommunicationPush{}).Where("done=?", false).Count(&pending)
	if pending != 0 {
		t.Fatal("removed recipient intent left pending", pending)
	}
}

// T014.01/.03: an intent that fails before its provider call (here its inbox
// row disappeared) backs off without blocking the batch, then dead-letters.
func TestPushPoisonIntentDoesNotBlockBatchAndDeadLetters(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	first := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	second := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	device := pushDevice(t, s, mc, "member-token")
	sendMessage(t, s, c, cid, first, "poison-push", "first")
	time.Sleep(5 * time.Millisecond)
	sendMessage(t, s, c, cid, second, "healthy-push", "second")
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	var poison CommunicationEvent
	s.db.Where("conversation_id=? AND kind=?", first, "message_created").First(&poison)
	if e := s.db.Create(&CommunicationPush{EventID: poison.ID, DeviceID: device, CompanyID: cid, UserID: uid}).Error; e != nil {
		t.Fatal(e)
	}
	s.db.Where("event_id=? AND user_id=?", poison.ID, uid).Delete(&CommunicationInbox{})
	sender := &t014Sender{}
	s.opts.PushSender = sender
	now := time.Now().UTC()
	if n, e := s.RunCommunicationPush(t.Context(), now); n != 1 || e == nil {
		t.Fatalf("poisoned intent blocked the batch: sent %d err %v", n, e)
	}
	var job CommunicationPush
	s.db.First(&job, "event_id=? AND device_id=?", poison.ID, device)
	if job.Done || job.Attempts != 1 || job.LeaseToken != "" || job.LeaseUntil == nil || !job.LeaseUntil.After(now) || job.LastError != "missing" {
		t.Fatalf("poisoned intent not backed off: %+v", job)
	}
	for i := 1; i <= communicationPushMaxAttempts; i++ {
		_, _ = s.RunCommunicationPush(t.Context(), now.Add(time.Duration(i)*time.Hour))
	}
	s.db.First(&job, "event_id=? AND device_id=?", poison.ID, device)
	if job.DeadLetteredAt == nil || job.Attempts != communicationPushMaxAttempts || job.Done {
		t.Fatalf("poisoned intent not dead-lettered: %+v", job)
	}
	if len(sender.snapshot()) != 1 {
		t.Fatal("poisoned intent reached the provider", sender.snapshot())
	}
	status, body, _ := req(t, s, "GET", "/api/platform/worker-dead-letters?queue=communication_push", nil, c)
	items := body["items"].([]any)
	if status != 200 || len(items) != 1 || items[0].(map[string]any)["deviceId"] != device || items[0].(map[string]any)["id"] != poison.ID {
		t.Fatal("push dead letter not listed", status, body)
	}
}

// QA-014-02: the provider accepts a send and then times out. No database
// connection or lock is held while waiting, the retry carries the same event
// and collapse key (provider/OS dedup), and the intent converges to done.
func TestPushProviderTimeoutAfterAcceptHoldsNoConnectionAndRetriesWithDedupKey(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	device := pushDevice(t, s, mc, "member-token")
	sendMessage(t, s, c, cid, id, "accepted-timeout", "hello")
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	previous := communicationPushSendTimeout
	communicationPushSendTimeout = 300 * time.Millisecond
	t.Cleanup(func() { communicationPushSendTimeout = previous })
	var probe error
	sender := &t014Sender{}
	sender.hook = func(n int, ctx context.Context, _ CommunicationDevice, _ PushHint) error {
		if n > 0 {
			return nil
		}
		// Accepted by the provider, then the response never arrives.
		probe = probeRoomLock(s.db, cid, id)
		<-ctx.Done()
		return ctx.Err()
	}
	s.opts.PushSender = sender
	now := time.Now().UTC()
	started := time.Now()
	if n, e := s.RunCommunicationPush(t.Context(), now); n != 0 || e == nil {
		t.Fatal("timeout not reported", n, e)
	}
	if time.Since(started) > 5*time.Second {
		t.Fatal("provider timeout was not bounded", time.Since(started))
	}
	if probe != nil {
		t.Fatal("room lock or connection held during the provider call", probe)
	}
	var job CommunicationPush
	s.db.First(&job, "device_id=?", device)
	if job.Done || job.Attempts != 1 || job.LastError != "timeout" || job.LeaseToken != "" || job.LeaseUntil == nil || !job.LeaseUntil.After(now) {
		t.Fatalf("timed-out intent not scheduled for retry: %+v", job)
	}
	if n, e := s.RunCommunicationPush(t.Context(), now.Add(time.Hour)); n != 1 || e != nil {
		t.Fatal("retry", n, e)
	}
	sends := sender.snapshot()
	if len(sends) != 2 || sends[0] != sends[1] {
		t.Fatalf("retry changed the dedup identity: %+v", sends)
	}
	s.db.First(&job, "device_id=?", device)
	if !job.Done || job.Attempts != 2 {
		t.Fatalf("intent did not converge: %+v", job)
	}
	if n, _ := s.RunCommunicationPush(t.Context(), now.Add(2*time.Hour)); n != 0 || len(sender.snapshot()) != 2 {
		t.Fatal("converged intent was sent again")
	}
}

// QA-014-01: a worker crashes after publishing part of a batch. After restart
// the outbox and push replay converge: every recipient gets each inbox row once
// and each push intent ends done; a resend after an unrecorded provider accept
// keeps the same event and collapse key.
func TestWorkerCrashMidBatchReplayConvergesWithoutDuplicates(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	otherID := addPerson(t, s, c, cid, "other@example.com", "member")
	other := login(t, s, "other@example.com")
	id := newConversation(t, s, c, cid, []string{owner, uid, otherID}, "group")
	memberDevice := pushDevice(t, s, mc, "member-token")
	otherDevice := pushDevice(t, s, other, "other-token")
	for i := 0; i < 3; i++ {
		sendMessage(t, s, c, cid, id, fmt.Sprint("crash-", i), "hello")
	}
	// Worker A delivers one event, then crashes holding leases on the rest.
	if n, e := s.RunCommunicationOutbox(t.Context(), 1); n != 1 || e != nil {
		t.Fatal(n, e)
	}
	held := time.Now().UTC().Add(time.Minute)
	s.db.Model(&CommunicationOutbox{}).Where("delivered=?", false).Updates(map[string]any{"lease_token": "crashed-worker", "lease_until": held, "attempts": 1})
	if n, e := s.RunCommunicationOutbox(t.Context(), 100); n != 0 || e != nil {
		t.Fatal("live lease of the crashed worker was stolen", n, e)
	}
	s.db.Model(&CommunicationOutbox{}).Where("delivered=?", false).Update("lease_until", time.Now().UTC().Add(-time.Second))
	if n, e := s.RunCommunicationOutbox(t.Context(), 100); n != 2 || e != nil {
		t.Fatal("restart did not resume", n, e)
	}
	if n, e := s.RunCommunicationOutbox(t.Context(), 100); n != 0 || e != nil {
		t.Fatal("replay delivered twice", n, e)
	}
	type pair struct {
		EventID, UserID string
		N               int64
	}
	var dup []pair
	s.db.Model(&CommunicationInbox{}).Select("event_id, user_id, count(*) AS n").Group("event_id, user_id").Having("count(*) > 1").Scan(&dup)
	var inbox int64
	s.db.Model(&CommunicationInbox{}).Count(&inbox)
	if len(dup) != 0 || inbox != 9 {
		t.Fatalf("inbox rows %d duplicates %v", inbox, dup)
	}
	sender := &t014Sender{}
	s.opts.PushSender = sender
	now := time.Now().UTC()
	if _, e := s.RunCommunicationPush(t.Context(), now); e != nil {
		t.Fatal(e)
	}
	first := sender.snapshot()
	if sender.to(memberDevice) != 1 || sender.to(otherDevice) != 1 {
		t.Fatalf("collapsed burst %+v", first)
	}
	// The push worker crashes after the provider accepted, before recording it.
	accepted := ""
	for _, send := range first {
		if send.device == memberDevice {
			accepted = send.event
		}
	}
	if e := s.db.Model(&CommunicationPush{}).Where("device_id=? AND event_id=?", memberDevice, accepted).Updates(map[string]any{"done": false, "lease_token": "crashed-worker", "lease_until": now.Add(-time.Second), "attempts": 1}).Error; e != nil {
		t.Fatal(e)
	}
	if _, e := s.RunCommunicationPush(t.Context(), now.Add(time.Minute)); e != nil {
		t.Fatal(e)
	}
	if _, e := s.RunCommunicationPush(t.Context(), now.Add(2*time.Minute)); e != nil {
		t.Fatal(e)
	}
	byKey := map[string]map[string]bool{}
	for _, send := range sender.snapshot() {
		if byKey[send.device] == nil {
			byKey[send.device] = map[string]bool{}
		}
		byKey[send.device][send.event+"|"+send.collapse] = true
	}
	if sender.to(memberDevice) != 2 || len(byKey[memberDevice]) != 1 || sender.to(otherDevice) != 1 {
		t.Fatalf("replayed push changed identity or duplicated: %+v", sender.snapshot())
	}
	var pending int64
	s.db.Model(&CommunicationPush{}).Where("done=?", false).Count(&pending)
	if pending != 0 {
		t.Fatal("push intents did not converge", pending)
	}
}

// Graceful shutdown: cancelling a run mid-batch releases the unprocessed
// claims without counting an attempt, and a restart delivers them once.
func TestOutboxShutdownMidBatchReleasesUnprocessedClaims(t *testing.T) {
	s, c, cid, owner, uid, _ := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	for i := 0; i < 3; i++ {
		sendMessage(t, s, c, cid, id, fmt.Sprint("shutdown-", i), "hello")
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var once sync.Once
	if e := s.db.Callback().Update().After("gorm:update").Register("t014:shutdown", func(tx *gorm.DB) {
		if m, ok := tx.Statement.Dest.(map[string]any); ok && tx.Statement.Table == "communication_outboxes" && m["delivered"] == true {
			once.Do(cancel)
		}
	}); e != nil {
		t.Fatal(e)
	}
	n, _ := s.RunCommunicationOutbox(ctx, 100)
	_ = s.db.Callback().Update().Remove("t014:shutdown")
	if n != 1 {
		t.Fatal("delivered before shutdown", n)
	}
	var rows []CommunicationOutbox
	s.db.Where("delivered=?", false).Find(&rows)
	if len(rows) != 2 {
		t.Fatal("undelivered", len(rows))
	}
	for _, row := range rows {
		if row.LeaseToken != "" || row.LeaseUntil != nil || row.Attempts != 0 {
			t.Fatalf("claim not released on shutdown: %+v", row)
		}
	}
	if n, e := s.RunCommunicationOutbox(t.Context(), 100); n != 2 || e != nil {
		t.Fatal("restart", n, e)
	}
	var inbox int64
	s.db.Model(&CommunicationInbox{}).Count(&inbox)
	if inbox != 6 {
		t.Fatal("inbox rows", inbox)
	}
}

// Concurrent workers: several outbox and push workers race on one backlog.
// Every event is delivered once, no (event, device) is pushed twice, and
// every intent converges.
func TestConcurrentWorkersDeliverWithoutDuplicates(t *testing.T) {
	s, c, cid, owner, _, _ := conversationFixture(t)
	members := []string{owner}
	devices := []string{}
	for i := 0; i < 4; i++ {
		email := fmt.Sprintf("racer%d@example.com", i)
		members = append(members, addPerson(t, s, c, cid, email, "member"))
		devices = append(devices, pushDevice(t, s, login(t, s, email), fmt.Sprint("racer-token-", i)))
	}
	rooms := []string{}
	for i := 0; i < 3; i++ {
		rooms = append(rooms, newConversation(t, s, c, cid, members, "group"))
	}
	for i := 0; i < 12; i++ {
		sendMessage(t, s, c, cid, rooms[i%3], fmt.Sprint("race-", i), "hello")
	}
	var delivered atomic.Int64
	var wg sync.WaitGroup
	for w := 0; w < 4; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 8; i++ {
				n, _ := s.RunCommunicationOutbox(t.Context(), 2)
				delivered.Add(int64(n))
			}
		}()
	}
	wg.Wait()
	for {
		n, e := s.RunCommunicationOutbox(t.Context(), 100)
		if e != nil {
			t.Fatal(e)
		}
		if n == 0 {
			break
		}
		delivered.Add(int64(n))
	}
	if delivered.Load() != 12 {
		t.Fatal("events delivered", delivered.Load())
	}
	var inbox int64
	s.db.Model(&CommunicationInbox{}).Count(&inbox)
	if inbox != 12*5 {
		t.Fatal("inbox rows", inbox)
	}
	sender := &t014Sender{}
	s.opts.PushSender = sender
	now := time.Now().UTC()
	for w := 0; w < 4; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 4; i++ {
				_, _ = s.RunCommunicationPush(t.Context(), now)
			}
		}()
	}
	wg.Wait()
	seen := map[string]bool{}
	for _, send := range sender.snapshot() {
		key := send.device + "|" + send.event
		if seen[key] {
			t.Fatal("duplicate push", key)
		}
		seen[key] = true
	}
	for _, device := range devices {
		if sender.to(device) == 0 {
			t.Fatal("device never notified", device)
		}
	}
	var pending int64
	s.db.Model(&CommunicationPush{}).Where("done=?", false).Count(&pending)
	if pending != 0 {
		t.Fatal("intents left pending", pending)
	}
}

// T014.01: missed-call finalization skips a poisoned call and backs it off,
// then dead-letters it, instead of aborting every later call.
func TestMissedCallsPoisonRowDoesNotBlockOthers(t *testing.T) {
	s, c, cid, owner, uid, _ := conversationFixture(t)
	configureTestLiveKit(s, "http://127.0.0.1:1")
	conv := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	root := "/api/companies/" + cid
	poisoned := financeOK(t, s, "POST", root+"/conversations/"+conv+"/calls", map[string]any{"kind": "audio", "retryKey": "poisoned"}, c)["id"].(string)
	time.Sleep(5 * time.Millisecond)
	healthy := financeOK(t, s, "POST", root+"/conversations/"+conv+"/calls", map[string]any{"kind": "audio", "retryKey": "healthy"}, c)["id"].(string)
	poisonCall(t, s.db, poisoned)
	now := time.Now().UTC().Add(61 * time.Second)
	if n, e := s.RunMissedCalls(t.Context(), now); n != 1 || e == nil {
		t.Fatalf("poisoned call blocked missed-call finalization: %d %v", n, e)
	}
	var call CommunicationCall
	s.db.First(&call, "id=?", healthy)
	if call.State != "missed" {
		t.Fatal("healthy call", call.State)
	}
	var failure CommunicationJobFailure
	if e := s.db.First(&failure, "job=? AND item_id=?", jobMissedCalls, poisoned).Error; e != nil || failure.Attempts != 1 || !failure.RetryAt.After(now) || failure.CompanyID != cid {
		t.Fatalf("failure not recorded: %+v %v", failure, e)
	}
	if n, e := s.RunMissedCalls(t.Context(), now.Add(time.Second)); n != 0 || e != nil {
		t.Fatal("backing-off call retried early", n, e)
	}
	for i := 1; i < communicationJobMaxAttempts; i++ {
		_, _ = s.RunMissedCalls(t.Context(), now.Add(time.Duration(i)*time.Hour))
	}
	s.db.First(&failure, "job=? AND item_id=?", jobMissedCalls, poisoned)
	if failure.DeadLetteredAt == nil || failure.Attempts != communicationJobMaxAttempts {
		t.Fatalf("not dead-lettered: %+v", failure)
	}
	if n, e := s.RunMissedCalls(t.Context(), now.Add(48*time.Hour)); n != 0 || e != nil {
		t.Fatal("dead-lettered call retried", n, e)
	}
	status, body, _ := req(t, s, "GET", "/api/platform/worker-dead-letters?queue=missed_calls", nil, c)
	items := body["items"].([]any)
	if status != 200 || len(items) != 1 || items[0].(map[string]any)["id"] != poisoned {
		t.Fatal("missed-call dead letter not listed", status, body)
	}
}

// T014.01: one call whose occupancy update fails does not stop the others.
func TestCallOccupancyPoisonRowDoesNotBlockOthers(t *testing.T) {
	lk := newFakeLiveKit(t)
	s, c, cid, owner, uid, mc := conversationFixture(t)
	configureTestLiveKit(s, lk.server.URL)
	conv := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	root := "/api/companies/" + cid
	device := financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Callee"}, mc)["id"].(string)
	calls := []string{}
	for _, key := range []string{"poisoned", "healthy"} {
		call := financeOK(t, s, "POST", root+"/conversations/"+conv+"/calls", map[string]any{"kind": "audio", "retryKey": key}, c)["id"].(string)
		financeOK(t, s, "POST", root+"/calls/"+call+"/token", map[string]any{"deviceId": device}, mc)
		s.db.Model(&CommunicationCallGrant{}).Where("call_id=?", call).Update("joined_at", time.Now().UTC().Add(-time.Second))
		calls = append(calls, call)
		time.Sleep(5 * time.Millisecond)
	}
	poisonCall(t, s.db, calls[0])
	base := time.Now().UTC()
	if _, e := s.RunCallOccupancy(t.Context(), base); e == nil {
		t.Fatal("poisoned call failure not reported")
	}
	if n, _ := s.RunCallOccupancy(t.Context(), base.Add(31*time.Second)); n != 1 {
		t.Fatal("healthy call was not ended behind the poisoned one", n)
	}
	var healthy CommunicationCall
	s.db.First(&healthy, "id=?", calls[1])
	if healthy.State != "ended" {
		t.Fatal("healthy call", healthy.State)
	}
	var failure CommunicationJobFailure
	if e := s.db.First(&failure, "job=? AND item_id=?", jobCallOccupancy, calls[0]).Error; e != nil || failure.Attempts < 1 {
		t.Fatalf("failure not recorded: %+v %v", failure, e)
	}
}

// Email: concurrent workers claim with a lease, so each email is sent once;
// exhausted retries are dead-lettered and listed without address or body.
func TestEmailOutboxLeasesAndDeadLetters(t *testing.T) {
	s, c, _, _, _, _ := conversationFixture(t)
	for i := 0; i < 5; i++ {
		if e := s.enqueueEmail(s.db, EmailMessage{To: fmt.Sprintf("lease%d@example.invalid", i), Subject: "Subject", Body: "Secret link body"}, time.Hour); e != nil {
			t.Fatal(e)
		}
	}
	mailer := &countingMailer{delay: 20 * time.Millisecond, sent: map[string]int{}}
	s.opts.Mailer = mailer
	var wg sync.WaitGroup
	for w := 0; w < 3; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _ = s.RunEmailOutbox(t.Context(), 20)
		}()
	}
	wg.Wait()
	_, _ = s.RunEmailOutbox(t.Context(), 20)
	mailer.mu.Lock()
	for to, n := range mailer.sent {
		if n != 1 {
			t.Fatalf("email to %s sent %d times", to, n)
		}
	}
	if len(mailer.sent) != 5 {
		t.Fatal("emails sent", len(mailer.sent))
	}
	mailer.mu.Unlock()

	if e := s.enqueueEmail(s.db, EmailMessage{To: "dead@example.invalid", Subject: "Subject", Body: "Secret link body"}, time.Hour); e != nil {
		t.Fatal(e)
	}
	mailer.fail = true
	s.db.Model(&EmailOutbox{}).Where("to_address=?", "dead@example.invalid").Update("attempts", emailMaxAttempts-1)
	if _, e := s.RunEmailOutbox(t.Context(), 20); e == nil {
		t.Fatal("failure not reported")
	}
	var row EmailOutbox
	s.db.First(&row, "to_address=?", "dead@example.invalid")
	if row.DeadLetteredAt == nil || row.Attempts != emailMaxAttempts || row.SentAt != nil {
		t.Fatalf("email not dead-lettered: attempts %d dead %v", row.Attempts, row.DeadLetteredAt)
	}
	status, body, w := req(t, s, "GET", "/api/platform/worker-dead-letters?queue=email_outbox", nil, c)
	items := body["items"].([]any)
	if status != 200 || len(items) != 1 || items[0].(map[string]any)["id"] != row.ID || strings.Contains(w.Body.String(), "dead@example") || strings.Contains(w.Body.String(), "Secret") {
		t.Fatal("email dead letter view", status, w.Body.String())
	}
}

type countingMailer struct {
	mu    sync.Mutex
	delay time.Duration
	fail  bool
	sent  map[string]int
}

func (m *countingMailer) Send(ctx context.Context, msg EmailMessage) error {
	time.Sleep(m.delay)
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.fail {
		return errors.New("smtp relay refused")
	}
	m.sent[msg.To]++
	return nil
}

// T014.01: the real worker set schedules each job independently. A provider
// that hangs inside the push job does not delay outbox delivery, and shutdown
// returns promptly.
func TestCommunicationWorkerJobsAreIndependent(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	pushDevice(t, s, mc, "member-token")
	blocked := make(chan struct{}, 1)
	sender := &t014Sender{}
	sender.hook = func(_ int, ctx context.Context, _ CommunicationDevice, _ PushHint) error {
		select {
		case blocked <- struct{}{}:
		default:
		}
		<-ctx.Done()
		return ctx.Err()
	}
	s.opts.PushSender = sender
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() {
		s.RunCommunicationWorker(ctx)
		close(done)
	}()
	defer func() {
		cancel()
		<-done
	}()
	sendMessage(t, s, c, cid, id, "first", "hello")
	select {
	case <-blocked:
	case <-time.After(10 * time.Second):
		t.Fatal("push worker never reached the provider")
	}
	sendMessage(t, s, c, cid, id, "second", "while push hangs")
	var second CommunicationEvent
	s.db.Where("conversation_id=? AND kind=?", id, "message_created").Order("sequence DESC").First(&second)
	deadline := time.Now().Add(4 * time.Second)
	for {
		var row CommunicationOutbox
		s.db.First(&row, "event_id=?", second.ID)
		if row.Delivered {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("outbox delivery waited behind a hanging push provider")
		}
		time.Sleep(50 * time.Millisecond)
	}
	cancel()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("worker did not shut down")
	}
}

func TestCommunicationBacklogReportsDepthAgeAndDeadLetters(t *testing.T) {
	s, c, cid, owner, uid, _ := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	sendMessage(t, s, c, cid, id, "lag-1", "hello")
	sendMessage(t, s, c, cid, id, "lag-2", "hello")
	var rows []CommunicationOutbox
	s.db.Order("event_id").Find(&rows)
	at := time.Now().UTC()
	s.db.Model(&CommunicationOutbox{}).Where("event_id=?", rows[0].EventID).Updates(map[string]any{"dead_lettered_at": at, "last_error": "failed"})
	backlog, e := s.communicationBacklog(t.Context(), time.Now().UTC().Add(90*time.Second))
	if e != nil {
		t.Fatal(e)
	}
	var outbox workerBacklog
	for _, b := range backlog {
		if b.Queue == "communication_outbox" {
			outbox = b
		}
	}
	if outbox.Pending != 1 || outbox.DeadLettered != 1 || outbox.OldestPendingSeconds < 89 {
		t.Fatalf("outbox backlog %+v", outbox)
	}
}

// T014.01: an attention push intent whose re-authorization fails backs off
// instead of aborting the batch for the other devices.
func TestAttentionPushAuthorizationFailureDoesNotBlockBatch(t *testing.T) {
	s, _, _, _, _, device, member, sender := attentionPushFixture(t)
	second := financeOK(t, s, "POST", "/api/devices", map[string]any{"deviceId": "second-device-id-0002", "platform": "ios", "name": "Second", "pushProvider": "apns", "pushToken": "second-device-token"}, member)["id"].(string)
	poisoned, healthy := min(device, second), max(device, second)
	if e := s.db.Callback().Query().After("gorm:query").Register("t014:poison-device", func(tx *gorm.DB) {
		if d, ok := tx.Statement.Dest.(*CommunicationDevice); ok && d.ID == poisoned {
			_ = tx.AddError(errors.New("poisoned item"))
		}
	}); e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { _ = s.db.Callback().Query().Remove("t014:poison-device") })
	now := time.Now().UTC()
	deliverAttention(t, s, now)
	n, e := s.RunAttentionPush(t.Context(), now)
	if n != 1 || e == nil || len(sender.Hints) != 1 {
		t.Fatalf("poisoned intent blocked the batch: sent %d err %v", n, e)
	}
	var job AttentionPush
	s.db.First(&job, "device_id=?", poisoned)
	if job.Done || job.LeaseToken != "" || job.LeaseUntil == nil || !job.LeaseUntil.After(now) {
		t.Fatalf("poisoned intent not backed off: %+v", job)
	}
	var done AttentionPush
	s.db.First(&done, "device_id=?", healthy)
	if !done.Done {
		t.Fatal("healthy intent not finished")
	}
}
