package platform

import (
	"context"
	"encoding/json"
	"errors"
	"gorm.io/gorm"
	"net/http"
	"sort"
	"testing"
	"time"
)

// attentionPushFixture binds an open task item to a non-leadership member with a
// registered native push device. The item is not yet locally delivered.
func attentionPushFixture(t *testing.T) (s *Server, founder *http.Cookie, cid, uid, task, device string, member *http.Cookie, sender *testPushSender) {
	t.Helper()
	s, founder, cid, _, uid, member = conversationFixture(t)
	task = createTask(t, s, founder, cid, taskBody(uid))
	// Assignment produces the real task "update" Inbox item; give it a stable id.
	if r := s.db.Model(&AttentionItem{}).Where("company_id=? AND recipient_id=? AND source_kind=? AND source_id=?", cid, uid, "task", task).Update("id", "attention-push"); r.Error != nil || r.RowsAffected != 1 {
		t.Fatal("assignment attention item", r.Error, r.RowsAffected)
	}
	sender = &testPushSender{}
	s.opts.PushSender = sender
	device = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Native", "pushProvider": "fcm", "pushToken": "opaque-device-token"}, member)["id"].(string)
	return
}
func runAttentionPush(t *testing.T, s *Server, now time.Time) int {
	t.Helper()
	n, e := s.RunAttentionPush(t.Context(), now)
	if e != nil {
		t.Fatal(e)
	}
	return n
}
func deliverAttention(t *testing.T, s *Server, now time.Time) {
	t.Helper()
	if _, e := s.RunAttention(t.Context(), now, 100); e != nil {
		t.Fatal(e)
	}
}

func TestAttentionPushSendsOpaqueHintOnceAfterLocalDelivery(t *testing.T) {
	s, _, cid, uid, _, _, _, sender := attentionPushFixture(t)
	now := time.Now().UTC()
	if n := runAttentionPush(t, s, now); n != 0 {
		t.Fatal("pushed before attention preferences allowed local delivery", n)
	}
	deliverAttention(t, s, now)
	if n := runAttentionPush(t, s, now); n != 1 {
		t.Fatal("eligible push", n)
	}
	hint := sender.Hints[0]
	if hint.AttentionID != "attention-push" || hint.CompanyID != cid || hint.EventID == "" || hint.ConversationID != "" {
		t.Fatalf("hint scope %+v", hint)
	}
	if title := nativePushTitle(hint); title != "Task assigned" {
		t.Fatalf("assignment alert title = %q", title)
	}
	raw, _ := json.Marshal(hint)
	var fields map[string]any
	json.Unmarshal(raw, &fields)
	keys := []string{}
	for k := range fields {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	if len(keys) != 4 || keys[0] != "attentionId" || keys[1] != "badge" || keys[2] != "companyId" || keys[3] != "eventId" {
		t.Fatal("hint carries more than opaque ids and the number", string(raw))
	}
	// The item and its update "Task assigned" are one thing.
	if fields["badge"] != float64(1) {
		t.Fatal("number for the app icon", fields["badge"])
	}
	data, collapse := nativePushData(hint)
	if len(data) != 3 || data["attentionId"] != "attention-push" || data["companyId"] != cid || data["eventId"] != hint.EventID || collapse != "attention-push" {
		t.Fatal("provider data", data, collapse)
	}
	if n := runAttentionPush(t, s, now.Add(time.Minute)); n != 0 {
		t.Fatal("duplicate push", n)
	}
	// A later delivery (another reminder window) of the same item stays deduplicated per device.
	s.db.Create(&AttentionDelivery{ID: "second-window", CompanyID: cid, ItemID: "attention-push", RecipientID: uid, Stage: "initial", CreatedAt: now})
	if n := runAttentionPush(t, s, now.Add(2*time.Minute)); n != 0 || len(sender.Hints) != 1 {
		t.Fatal("redelivery push", n)
	}
}

// newWorkAlerts runs the push worker and returns the hints that a device got
// in that run.
func newWorkAlerts(t *testing.T, s *Server, push *matrixPush, device string) []PushHint {
	t.Helper()
	before := len(push.hints(device))
	runAttentionPush(t, s, time.Now().UTC())
	return push.hints(device)[before:]
}

// U-NOTIF-03: a comment, a request for an update and a review alert the right
// person once, and never the person who acted.
func TestWorkUpdatesAlertTheRightPersonOnce(t *testing.T) {
	s, founder, cid, uid, task, device, member, _ := attentionPushFixture(t)
	push := &matrixPush{}
	s.opts.PushSender = push
	boss := pushDevice(t, s, founder, "founder-token")
	path := "/api/companies/" + cid + "/tasks/" + task
	expect := func(step, kind string, mine, theirs int) {
		t.Helper()
		before := len(push.hints(boss))
		got := newWorkAlerts(t, s, push, device)
		other := push.hints(boss)[before:]
		if len(got) != mine || len(other) != theirs {
			t.Fatalf("%s: member %+v, founder %+v", step, got, other)
		}
		for _, hint := range append(got, other...) {
			var n Notification
			if e := s.db.First(&n, "id=?", hint.AttentionID).Error; e != nil || hint.alertKind != "notice:"+kind || n.Kind != kind || hint.CompanyID != cid || hint.ConversationID != "" {
				t.Fatalf("%s: hint %+v for %+v %v", step, hint, n, e)
			}
		}
		if again := newWorkAlerts(t, s, push, device); len(again) != 0 {
			t.Fatalf("%s: sent twice %+v", step, again)
		}
	}
	expect("assignment stands in the Inbox as an item", "", 0, 0)
	financeOK(t, s, "POST", path+"/comments", map[string]any{"body": "Private words"}, founder)
	expect("comment of the founder", "comment", 1, 0)
	financeOK(t, s, "POST", path+"/comments", map[string]any{"body": "Private words"}, member)
	expect("comment of the member", "comment", 0, 1)
	financeOK(t, s, "POST", path+"/nudge", map[string]any{"message": "How is it going?"}, founder)
	expect("update requested", "nudge", 1, 0)
	financeOK(t, s, "POST", path+"/nudge", map[string]any{"message": "A note to myself"}, member)
	expect("own request", "nudge", 0, 0)
	body := taskBody(uid)
	body["reviewerId"], body["status"], body["requiresApproval"] = me(t, s, founder), "in_review", true
	review := createTask(t, s, founder, cid, body)
	expect("review requested", "", 0, 0)
	financeOK(t, s, "POST", "/api/companies/"+cid+"/tasks/"+review+"/review", map[string]any{"version": 1, "decision": "request_changes", "comment": "Please correct it"}, founder)
	expect("work sent back", "review", 1, 0)
	// Read in time: no alert.
	financeOK(t, s, "POST", path+"/comments", map[string]any{"body": "Seen at once"}, founder)
	if e := s.db.Model(&Notification{}).Where("user_id=?", uid).Update("read", true).Error; e != nil {
		t.Fatal(e)
	}
	expect("already read", "comment", 0, 0)
	// An old update does not alert a new phone.
	if e := s.db.Create(&Notification{ID: "old-update", CompanyID: cid, TaskID: task, UserID: uid, Title: "New comment", Kind: "comment", CreatedAt: time.Now().UTC().Add(-time.Hour).Format(time.RFC3339Nano)}).Error; e != nil {
		t.Fatal(e)
	}
	expect("old update", "comment", 0, 0)
	// An update about a task that the person may not read says nothing.
	if e := s.db.Create(&Notification{ID: "hidden-update", CompanyID: cid, TaskID: "no-such-task", UserID: uid, Title: "New comment", Kind: "comment", CreatedAt: nowString()}).Error; e != nil {
		t.Fatal(e)
	}
	expect("hidden task", "comment", 0, 0)
	// Work off on this phone: the updates and the items stay silent.
	financeOK(t, s, "POST", "/api/companies/"+cid+"/devices/"+device+"/preferences", map[string]any{"work": false}, member)
	financeOK(t, s, "POST", path+"/comments", map[string]any{"body": "While work is off"}, founder)
	deliverAttention(t, s, time.Now().UTC())
	if got := newWorkAlerts(t, s, push, device); len(got) != 0 {
		t.Fatalf("work off %+v", got)
	}
	financeOK(t, s, "POST", "/api/companies/"+cid+"/devices/"+device+"/preferences", map[string]any{"work": true}, member)
	expect("switched on again", "comment", 0, 0)
}

// U-NOTIF-03: the sender hears that an expense is decided.
func TestDecidedExpenseAlertsItsSender(t *testing.T) {
	f := newFinanceFixture(t)
	f.addBudget(t, 10000000, "active")
	push := &matrixPush{}
	f.s.opts.PushSender = push
	sender, _ := f.person(t, "alert-sender@example.com", "member", f.department)
	device, boss := pushDevice(t, f.s, sender, "sender-token"), pushDevice(t, f.s, f.cookie, "founder-token")
	path := f.base() + "/expenses/" + f.addExpense(t, 125000, sender) + "/transition"
	financeOK(t, f.s, "POST", path, map[string]any{"version": 1, "action": "submit"}, sender)
	if got := newWorkAlerts(t, f.s, push, device); len(got) != 0 {
		t.Fatalf("submitted %+v", got)
	}
	financeOK(t, f.s, "POST", path, map[string]any{"version": 2, "action": "approve"}, f.cookie)
	if got := newWorkAlerts(t, f.s, push, device); len(got) != 1 || got[0].alertKind != "notice:finance" {
		t.Fatalf("approved %+v", got)
	}
	financeOK(t, f.s, "POST", path, map[string]any{"version": 3, "action": "pay", "paidDate": f.today, "paymentMethod": "bank_transfer", "paymentReference": "BANK-ALERT"}, f.cookie)
	if got := newWorkAlerts(t, f.s, push, device); len(got) != 0 {
		t.Fatalf("paid %+v", got)
	}
	if got := push.hints(boss); len(got) != 0 {
		t.Fatalf("the person who decided %+v", got)
	}
}

// U-NOTIF-03: the person who asked a team gets the answer.
func TestAnsweredRequestAlertsThePersonWhoAsked(t *testing.T) {
	w := newWorkRequestFixture(t)
	push := &matrixPush{}
	w.s.opts.PushSender = push
	planner, head := pushDevice(t, w.s, w.planner, "planner-token"), pushDevice(t, w.s, w.head, "head-token")
	id, version := w.request(t, time.Now().UTC().AddDate(0, 0, 7).Format("2006-01-02"))
	if got := newWorkAlerts(t, w.s, push, planner); len(got) != 0 {
		t.Fatalf("asked %+v", got)
	}
	financeOK(t, w.s, "POST", w.path("/"+id+"/decline"), map[string]any{"expectedVersion": version, "reason": "Another team owns this."}, w.head)
	if got := newWorkAlerts(t, w.s, push, planner); len(got) != 1 || got[0].alertKind != "notice:work_request" {
		t.Fatalf("answered %+v", got)
	}
	if got := push.hints(head); len(got) != 0 {
		t.Fatalf("the person who answered %+v", got)
	}
}

// U-NOTIF-03: the number is unread chats plus unread Inbox, each thing once.
func TestAppIconNumberCountsChatsAndInbox(t *testing.T) {
	s, founder, cid, uid, task, device, member, _ := attentionPushFixture(t)
	push := &matrixPush{}
	s.opts.PushSender = push
	number := func(step string, c *http.Cookie, badge, total float64) {
		t.Helper()
		got := financeOK(t, s, "GET", "/api/companies/"+cid+"/communication/notifications/summary", nil, c)
		if got["badge"] != badge || got["total"] != total {
			t.Fatalf("%s: %v, want badge %v and total %v", step, got, badge, total)
		}
	}
	// The assigned task is an item and an update: one thing.
	number("assigned", member, 0, 1)
	financeOK(t, s, "POST", "/api/companies/"+cid+"/tasks/"+task+"/comments", map[string]any{"body": "A question"}, founder)
	number("comment", member, 0, 2)
	room := newConversation(t, s, founder, cid, []string{me(t, s, founder), uid}, "group")
	sendMessage(t, s, founder, cid, room, "number", "Hello")
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	number("message", member, 1, 3)
	number("the person who acted", founder, 0, 0)
	// The alert about work has the same number.
	if got := newWorkAlerts(t, s, push, device); len(got) != 1 || got[0].Badge == nil || *got[0].Badge != 3 {
		t.Fatalf("work alert %+v", got)
	}
	// Set to later: neither the item nor its update counts.
	if e := s.db.Model(&AttentionItem{}).Where("id=?", "attention-push").Update("snoozed_until", time.Now().UTC().Add(time.Hour)).Error; e != nil {
		t.Fatal(e)
	}
	number("later", member, 1, 2)
	if e := s.db.Model(&Notification{}).Where("user_id=?", uid).Update("read", true).Error; e != nil {
		t.Fatal(e)
	}
	number("read", member, 1, 1)
}

func TestAttentionPushConversationHintShapeUnchanged(t *testing.T) {
	data, collapse := nativePushData(PushHint{EventID: "e", CompanyID: "c", ConversationID: "conv"})
	if len(data) != 3 || data["conversationId"] != "conv" || collapse != "conv" {
		t.Fatal(data, collapse)
	}
	raw, _ := json.Marshal(PushHint{EventID: "e", CompanyID: "c", ConversationID: "conv", alertKind: "message_created"})
	if string(raw) != `{"eventId":"e","companyId":"c","conversationId":"conv"}` {
		t.Fatal(string(raw))
	}
}

func TestAttentionPushSkipsResolvedItems(t *testing.T) {
	s, _, cid, _, _, _, member, sender := attentionPushFixture(t)
	now := time.Now().UTC()
	deliverAttention(t, s, now)
	body := map[string]any{"expectedVersion": 1, "retryKey": "push-resolve", "action": "resolve", "reason": "Handled"}
	financeOK(t, s, "POST", "/api/companies/"+cid+"/attention/attention-push/transition", body, member)
	if n := runAttentionPush(t, s, now); n != 0 || len(sender.Hints) != 0 {
		t.Fatal("resolved item pushed", n)
	}
}

func TestAttentionPushReauthorizesSourceAtSendTime(t *testing.T) {
	s, founder, cid, _, task, device, _, sender := attentionPushFixture(t)
	now := time.Now().UTC()
	deliverAttention(t, s, now)
	// The intent exists before source authority changes; final send reloads it.
	var member Membership
	s.db.First(&member, "company_id=? AND user_id=?", cid, sender.uid(s, device))
	s.db.Create(&AttentionPush{ItemID: "attention-push", DeviceID: device, EventID: "pending", CompanyID: cid, UserID: member.UserID, CreatedAt: now})
	owner := me(t, s, founder)
	if e := s.db.Model(&Task{}).Where("id=?", task).Updates(map[string]any{"owner_id": owner, "collaborators": "[]"}).Error; e != nil {
		t.Fatal(e)
	}
	if n := runAttentionPush(t, s, now); n != 0 || len(sender.Hints) != 0 {
		t.Fatal("revoked source pushed", n)
	}
	var job AttentionPush
	s.db.First(&job, "item_id=? AND device_id=?", "attention-push", device)
	if !job.Done {
		t.Fatal("revoked intent remains pending")
	}
}

func TestAttentionPushStopsAfterMembershipRevocation(t *testing.T) {
	s, founder, cid, uid, _, _, _, sender := attentionPushFixture(t)
	now := time.Now().UTC()
	deliverAttention(t, s, now)
	financeOK(t, s, "PATCH", "/api/companies/"+cid+"/people/"+uid, map[string]any{"active": false}, founder)
	if n := runAttentionPush(t, s, now); n != 0 || len(sender.Hints) != 0 {
		t.Fatal("departed member pushed", n)
	}
}

func TestAttentionPushRoleChangeRevokesReviewAuthority(t *testing.T) {
	s, founder, cid, uid, task, device, _, sender := attentionPushFixture(t)
	now := time.Now().UTC()
	reviewer := addPerson(t, s, founder, cid, "push-reviewer@example.com", "manager")
	rc := login(t, s, "push-reviewer@example.com")
	rdevice := financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "ios", "name": "Reviewer", "pushProvider": "apns", "pushToken": "reviewer-token"}, rc)["id"].(string)
	s.db.Model(&Task{}).Where("id=?", task).Updates(map[string]any{"status": "in_review", "reviewer_id": reviewer})
	s.db.Model(&AttentionItem{}).Where("id=?", "attention-push").Update("state", "resolved")
	s.db.Create(&AttentionItem{ID: "attention-review", CompanyID: cid, RecipientID: reviewer, SourceKind: "task", SourceID: task, OccurrenceKey: "review", Kind: "task_review", State: "open", Version: 1, CreatedAt: now, UpdatedAt: now})
	deliverAttention(t, s, now)
	s.db.Create(&AttentionPush{ItemID: "attention-review", DeviceID: rdevice, EventID: "pending", CompanyID: cid, UserID: reviewer, CreatedAt: now})
	// Demotion to viewer removes review authority without departure.
	s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", cid, reviewer).Update("role", "viewer")
	if n := runAttentionPush(t, s, now); n != 0 || len(sender.Hints) != 0 {
		t.Fatal("viewer received review push", n)
	}
	_, _ = uid, device
}

func TestAttentionPushRecipientBoundReportReadyOnlyForEligibleRecipient(t *testing.T) {
	s, _, cid, uid, _, device, _, sender := attentionPushFixture(t)
	now := time.Now().UTC()
	s.db.Model(&AttentionItem{}).Where("id=?", "attention-push").Update("state", "resolved")
	// A report_ready item addressed to this member for a job they are not bound to.
	s.db.Create(&AttentionItem{ID: "attention-report", CompanyID: cid, RecipientID: uid, SourceKind: "report_export", SourceID: "someone-elses-job", OccurrenceKey: "report:x", Kind: "report_ready", State: "open", Version: 1, CreatedAt: now, UpdatedAt: now})
	s.db.Create(&AttentionDelivery{ID: "report-delivery", CompanyID: cid, ItemID: "attention-report", RecipientID: uid, Stage: "initial", CreatedAt: now})
	if n := runAttentionPush(t, s, now); n != 0 || len(sender.Hints) != 0 {
		t.Fatal("foreign report pushed", n)
	}
	_ = device
}

func TestAttentionPushDefersDuringQuietHours(t *testing.T) {
	s, _, cid, _, _, device, member, sender := attentionPushFixture(t)
	now := time.Now().UTC()
	deliverAttention(t, s, now)
	// Mute retires (TestAttentionPushRetiresMutedAndStaleIntents); quiet hours defer.
	clock := now.Add(-time.Hour).Format("15:04")
	end := now.Add(time.Hour).Format("15:04")
	financeOK(t, s, "POST", "/api/companies/"+cid+"/devices/"+device+"/preferences", map[string]any{"muted": false, "timezone": "UTC", "quietStart": clock, "quietEnd": end}, member)
	if n := runAttentionPush(t, s, now.Add(2*time.Minute)); n != 0 {
		t.Fatal("quiet device pushed", n)
	}
	financeOK(t, s, "POST", "/api/companies/"+cid+"/devices/"+device+"/preferences", map[string]any{"muted": false, "timezone": "UTC"}, member)
	// Attention quiet hours from the recipient's Inbox delivery preferences also defer.
	s.db.Create(&AttentionPreference{CompanyID: cid, UserID: sender.uid(s, device), Version: 2, WorkingDays: []int{}, QuietStart: clock, QuietEnd: end})
	if n := runAttentionPush(t, s, now.Add(4*time.Minute)); n != 0 {
		t.Fatal("attention quiet hours pushed", n)
	}
	s.db.Model(&AttentionPreference{}).Where("company_id=?", cid).Updates(map[string]any{"quiet_start": "", "quiet_end": ""})
	if n := runAttentionPush(t, s, now.Add(6*time.Minute)); n != 1 || len(sender.Hints) != 1 {
		t.Fatal("deferred push not sent after quiet hours", n)
	}
}

func TestAttentionPushRequiresActiveDeviceAndSession(t *testing.T) {
	s, _, cid, uid, _, device, _, sender := attentionPushFixture(t)
	now := time.Now().UTC()
	deliverAttention(t, s, now)
	s.db.Model(&CommunicationDevice{}).Where("id=?", device).Update("active", false)
	if n := runAttentionPush(t, s, now); n != 0 {
		t.Fatal("inactive device pushed", n)
	}
	s.db.Model(&CommunicationDevice{}).Where("id=?", device).Update("active", true)
	s.db.Model(&SessionRecord{}).Where("user_id=?", uid).Update("expires_at", now.Add(-time.Minute))
	if n := runAttentionPush(t, s, now); n != 0 || len(sender.Hints) != 0 {
		t.Fatal("expired session pushed", n)
	}
	// A pending intent for an expired session is retired at send time.
	s.db.Create(&AttentionPush{ItemID: "attention-push", DeviceID: device, EventID: "pending", CompanyID: cid, UserID: uid, CreatedAt: now})
	if n := runAttentionPush(t, s, now); n != 0 || len(sender.Hints) != 0 {
		t.Fatal("expired session intent pushed", n)
	}
}

func (p *testPushSender) uid(s *Server, device string) string {
	var d CommunicationDevice
	s.db.First(&d, "id=?", device)
	return d.UserID
}

// lockProbeSender proves Send runs outside any transaction: it performs the same
// company-fence write HTTP access uses, which blocks (and times out) if the
// worker still holds a write/row lock or the single SQLite connection.
type lockProbeSender struct {
	s      *Server
	cid    string
	probes []error
	fail   map[string]bool
	hints  []PushHint
}

func (p *lockProbeSender) Send(ctx context.Context, device CommunicationDevice, hint PushHint) error {
	probe, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	p.probes = append(p.probes, p.s.db.WithContext(probe).Transaction(func(tx *gorm.DB) error { return lockCompany(tx, p.cid) }))
	if p.fail[device.ID] {
		return errors.New("provider unavailable")
	}
	p.hints = append(p.hints, hint)
	return nil
}

func TestAttentionPushSendsOutsideAnyTransaction(t *testing.T) {
	s, _, cid, _, _, _, _, _ := attentionPushFixture(t)
	probe := &lockProbeSender{s: s, cid: cid}
	s.opts.PushSender = probe
	now := time.Now().UTC()
	deliverAttention(t, s, now)
	if n := runAttentionPush(t, s, now); n != 1 || len(probe.probes) != 1 || probe.probes[0] != nil {
		t.Fatal("send held a transaction or lock", n, probe.probes)
	}
}

func TestAttentionPushProviderFailureIsCappedAndDoesNotBlockBatch(t *testing.T) {
	s, _, cid, uid, _, device, member, _ := attentionPushFixture(t)
	second := financeOK(t, s, "POST", "/api/devices", map[string]any{"deviceId": "second-device-id-0001", "platform": "ios", "name": "Second", "pushProvider": "apns", "pushToken": "second-device-token"}, member)["id"].(string)
	if second == device {
		t.Fatal("expected a second registration")
	}
	probe := &lockProbeSender{s: s, cid: cid, fail: map[string]bool{device: true}}
	s.opts.PushSender = probe
	now := time.Now().UTC()
	deliverAttention(t, s, now)
	n, e := s.RunAttentionPush(t.Context(), now)
	if e == nil || n != 1 || len(probe.hints) != 1 {
		t.Fatal("poisoned device blocked the healthy device", n, e, len(probe.hints))
	}
	// Retries back off exponentially with jitter (T014.03): space them hours apart.
	for i := 1; i < attentionPushMaxAttempts+2; i++ {
		s.RunAttentionPush(t.Context(), now.Add(time.Duration(i)*time.Hour))
	}
	var job AttentionPush
	s.db.First(&job, "item_id=? AND device_id=?", "attention-push", device)
	if !job.Done || job.Attempts != attentionPushMaxAttempts {
		t.Fatal("failing intent not capped", job.Done, job.Attempts)
	}
	_ = uid
}

func TestAttentionPushRetiresMutedAndStaleIntents(t *testing.T) {
	s, _, cid, uid, _, device, member, sender := attentionPushFixture(t)
	now := time.Now().UTC()
	deliverAttention(t, s, now)
	financeOK(t, s, "POST", "/api/companies/"+cid+"/devices/"+device+"/preferences", map[string]any{"muted": true, "timezone": "UTC"}, member)
	runAttentionPush(t, s, now)
	var job AttentionPush
	s.db.First(&job, "item_id=? AND device_id=?", "attention-push", device)
	if !job.Done || len(sender.Hints) != 0 {
		t.Fatal("muted intent kept rescheduling", job)
	}
	// Quiet hours defer; once the intent outlives the freshness window it retires.
	s.db.Model(&AttentionPush{}).Where("item_id=?", "attention-push").Updates(map[string]any{"done": false, "lease_until": nil})
	financeOK(t, s, "POST", "/api/companies/"+cid+"/devices/"+device+"/preferences", map[string]any{"muted": false, "timezone": "UTC", "quietStart": now.Add(-time.Hour).Format("15:04"), "quietEnd": now.Add(time.Hour).Format("15:04")}, member)
	runAttentionPush(t, s, now)
	s.db.First(&job, "item_id=? AND device_id=?", "attention-push", device)
	if job.Done {
		t.Fatal("quiet hours retired a fresh intent")
	}
	s.db.Model(&AttentionPush{}).Where("item_id=?", "attention-push").Updates(map[string]any{"lease_until": nil, "created_at": now.Add(-attentionPushFreshness - time.Minute)})
	runAttentionPush(t, s, now)
	s.db.First(&job, "item_id=? AND device_id=?", "attention-push", device)
	if !job.Done || len(sender.Hints) != 0 {
		t.Fatal("stale intent not retired", job)
	}
	_ = uid
}

// Quiet-hours/snooze deferrals are not provider attempts. A push deferred
// through a long quiet period must survive one transient provider error.
func TestAttentionPushDeferralsDoNotConsumeRetryBudget(t *testing.T) {
	s, _, cid, _, _, device, member, _ := attentionPushFixture(t)
	now := time.Now().UTC()
	deliverAttention(t, s, now)
	clock := now.Add(-time.Hour).Format("15:04")
	end := now.Add(3 * time.Hour).Format("15:04")
	financeOK(t, s, "POST", "/api/companies/"+cid+"/devices/"+device+"/preferences", map[string]any{"muted": false, "timezone": "UTC", "quietStart": clock, "quietEnd": end}, member)
	for i := 1; i <= attentionPushMaxAttempts*3; i++ {
		runAttentionPush(t, s, now.Add(time.Duration(i*2)*time.Minute))
	}
	financeOK(t, s, "POST", "/api/companies/"+cid+"/devices/"+device+"/preferences", map[string]any{"muted": false, "timezone": "UTC"}, member)
	probe := &lockProbeSender{s: s, cid: cid, fail: map[string]bool{device: true}}
	s.opts.PushSender = probe
	at := now.Add(time.Hour)
	if _, e := s.RunAttentionPush(t.Context(), at); e == nil {
		t.Fatal("expected transient provider failure")
	}
	var job AttentionPush
	if e := s.db.First(&job, "item_id=? AND device_id=?", "attention-push", device).Error; e != nil {
		t.Fatal(e)
	}
	if job.Done {
		t.Fatalf("push dropped after one real failure; attempts=%d", job.Attempts)
	}
	probe.fail = nil
	if n := runAttentionPush(t, s, at.Add(2*time.Minute)); n != 1 {
		t.Fatal("deferred push not delivered after recovery", n)
	}
}
