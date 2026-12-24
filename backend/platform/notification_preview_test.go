package platform

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"golang.org/x/oauth2"
)

// wireRecorder keeps the complete bodies that go to Google and Apple.
type wireRecorder struct{ fcm, apns []string }

func (w *wireRecorder) sender(t *testing.T) *NativePushProviders {
	t.Helper()
	return &NativePushProviders{
		FCMProject:   "test-workspace",
		FCMToken:     oauth2.StaticTokenSource(&oauth2.Token{AccessToken: "test-token"}),
		APNSKey:      testAPNSKey(t),
		APNSBundleID: "test.bundle",
		client: &http.Client{Transport: pushTestTransport(func(req *http.Request) (*http.Response, error) {
			raw, e := io.ReadAll(req.Body)
			if strings.Contains(req.URL.Host, "googleapis") {
				w.fcm = append(w.fcm, string(raw))
			} else {
				w.apns = append(w.apns, string(raw))
			}
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader("{}"))}, e
		})},
	}
}

func lastBody(t *testing.T, bodies []string) map[string]any {
	t.Helper()
	if len(bodies) == 0 {
		t.Fatal("nothing was sent")
	}
	out := map[string]any{}
	if e := json.Unmarshal([]byte(bodies[len(bodies)-1]), &out); e != nil {
		t.Fatal(e)
	}
	return out
}

func messageEvent(t *testing.T, s *Server, cid, message string) string {
	t.Helper()
	var event CommunicationEvent
	if e := s.db.First(&event, "company_id=? AND message_id=? AND kind=?", cid, message, "message_created").Error; e != nil {
		t.Fatal(e)
	}
	return event.ID
}

func userName(t *testing.T, s *Server, id string) string {
	t.Helper()
	var u User
	if e := s.db.First(&u, "id=?", id).Error; e != nil || u.Name == "" {
		t.Fatal("no name", e)
	}
	return u.Name
}

func previewPath(cid, event string) string {
	return "/api/companies/" + cid + "/communication/notifications/" + event + "/preview"
}

// U-NOTIF-04 and U-NOTIF-05: the complete messages to Google and Apple have no
// name and no word; the phone gets them from this server.
func TestAlertCarriesNoWordsAndTheServerGivesThem(t *testing.T) {
	f := newNotifyFixture(t)
	wire := &wireRecorder{}
	f.s.opts.PushSender = wire.sender(t)
	financeOK(t, f.s, "POST", "/api/devices", map[string]any{"deviceId": f.device, "platform": "android", "name": "Phone", "pushProvider": "fcm", "pushToken": "policy-token", "alertDelivery": alertDeliveryPreview}, f.member)
	iosC := login(t, f.s, "member@example.com")
	ios := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "ios", "name": "iPhone", "pushProvider": "apns", "pushToken": strings.Repeat("ab", 32), "alertDelivery": alertDeliveryPreview}, iosC)["id"].(string)

	last := ""
	for i := 1; i <= 3; i++ {
		last = f.post(map[string]any{"clientMessageId": fmt.Sprint("w", i), "body": fmt.Sprint("Secret words ", i)})
		f.deliver()
	}
	if len(wire.fcm) != 3 || len(wire.apns) != 3 {
		t.Fatalf("sent %d and %d", len(wire.fcm), len(wire.apns))
	}
	author := userName(t, f.s, f.ownerID)
	for _, raw := range append(append([]string{}, wire.fcm...), wire.apns...) {
		for _, private := range []string{"Secret", "Private coordination", author} {
			if strings.Contains(raw, private) {
				t.Fatalf("%q travels through a push service: %s", private, raw)
			}
		}
	}
	message := lastBody(t, wire.fcm)["message"].(map[string]any)
	data := message["data"].(map[string]any)
	if _, finished := message["notification"]; finished || data["alertType"] != "message" || data["count"] != "3" || data["title"] != "3 new messages" || data["conversationId"] != f.room {
		t.Fatalf("Android message %v", message)
	}
	aps := lastBody(t, wire.apns)["aps"].(map[string]any)
	if aps["category"] != "message" || aps["thread-id"] != f.room || aps["sound"] != "default" || aps["alert"].(map[string]any)["title"] != "3 new messages" {
		t.Fatalf("iPhone message %v", aps)
	}
	if _, marked := aps["mutable-content"]; marked {
		t.Fatal("hidden details, but the app may add the words")
	}

	path := previewPath(f.cid, messageEvent(t, f.s, f.cid, last))
	got := financeOK(t, f.s, "GET", path, nil, f.member)
	for key, want := range map[string]any{"type": "message", "general": "3 new messages", "title": "Private coordination", "text": "Secret words 3", "personName": author, "count": float64(3), "showDetails": false, "conversationId": f.room, "messageId": last} {
		if got[key] != want {
			t.Fatalf("%s = %v, want %v in %v", key, got[key], want, got)
		}
	}
	if fmt.Sprint(got["actions"]) != "[reply mark_read]" {
		t.Fatalf("buttons %v", got["actions"])
	}
	_, _, w := req(t, f.s, "GET", path, nil, f.member)
	if w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("the words may be stored on the way")
	}

	// Details on and sound off count for this phone only.
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/devices/"+ios+"/preferences", map[string]any{"showDetails": true, "sound": false}, iosC)
	last = f.post(map[string]any{"clientMessageId": "w4", "body": "Secret words 4"})
	f.deliver()
	aps = lastBody(t, wire.apns)["aps"].(map[string]any)
	if _, sounds := aps["sound"]; sounds || aps["mutable-content"] != float64(1) || strings.Contains(wire.apns[len(wire.apns)-1], "Secret") {
		t.Fatalf("iPhone with details and without sound %v", aps)
	}
	path = previewPath(f.cid, messageEvent(t, f.s, f.cid, last))
	if financeOK(t, f.s, "GET", path, nil, iosC)["showDetails"] != true || financeOK(t, f.s, "GET", path, nil, f.member)["showDetails"] != false {
		t.Fatal("the setting of another phone was used")
	}
}

// U-NOTIF-05: everybody but the receiver gets the same answer, and so does the
// receiver once the alert is no longer true.
func TestAlertPreviewOnlyForItsReceiver(t *testing.T) {
	f := newNotifyFixture(t)
	first := f.post(map[string]any{"clientMessageId": "p1", "body": "Secret words"})
	f.deliver()
	path := previewPath(f.cid, messageEvent(t, f.s, f.cid, first))
	financeOK(t, f.s, "GET", path, nil, f.member)

	addPerson(t, f.s, f.owner, f.cid, "colleague@example.com", "admin")
	other := otherCompany(t, f.s, f.owner)
	addPerson(t, f.s, f.owner, other, "stranger@example.com", "member")
	_, unknown, _ := req(t, f.s, "GET", previewPath(f.cid, "evt_unknown"), nil, f.member)
	denied := func(step, path string, c *http.Cookie) {
		t.Helper()
		if st, b, _ := req(t, f.s, "GET", path, nil, c); st != 404 || fmt.Sprint(b) != fmt.Sprint(unknown) {
			t.Fatalf("%s: %d %v, want the answer %v", step, st, b, unknown)
		}
	}
	denied("sender", path, f.owner)
	denied("not in the chat", path, login(t, f.s, "colleague@example.com"))
	denied("other company", path, login(t, f.s, "stranger@example.com"))
	denied("event under another company", previewPath(other, messageEvent(t, f.s, f.cid, first)), f.owner)
	if st, _, _ := req(t, f.s, "GET", path, nil, nil); st != 401 {
		t.Fatal("signed out", st)
	}

	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.room+"/read", map[string]any{"sequence": 1}, f.member)
	denied("read on another phone", path, f.member)
	second := f.post(map[string]any{"clientMessageId": "p2", "body": "More secret words"})
	f.deliver()
	path = previewPath(f.cid, messageEvent(t, f.s, f.cid, second))
	financeOK(t, f.s, "GET", path, nil, f.member)
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": conversationVersionOf(t, f.s, f.cid, f.room), "userId": f.memberID, "role": "member", "active": false}, f.owner)
	denied("left the chat", path, f.member)
}

// U-NOTIF-05: the host sees who waits, with what the approve route needs.
func TestAlertPreviewNamesTheWaitingGuest(t *testing.T) {
	f := newGuestFixture(t)
	token, _ := f.issue(nil)
	_, redeemed := f.redeem(token, "Rahul Guest")
	guest := f.guestID(redeemed)
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	var notice ConnectMeetingLobbyNotice
	if e := f.s.db.First(&notice, "subject_id=?", guest).Error; e != nil {
		t.Fatal(e)
	}
	path := previewPath(f.cid, notice.EventID)
	got := financeOK(t, f.s, "GET", path, nil, f.ownerC)
	for key, want := range map[string]any{"type": "meeting_lobby", "general": "Someone is waiting to join", "title": "Weekly planning", "waitingName": "Rahul Guest", "waitingGuest": true, "waitingId": guest, "waitingVersion": float64(notice.SubjectVersion), "meetingId": f.meeting, "occurrenceId": f.occurrence} {
		if got[key] != want {
			t.Fatalf("%s = %v, want %v in %v", key, got[key], want, got)
		}
	}
	if fmt.Sprint(got["actions"]) != "[reject approve]" || got["startAt"] == nil {
		t.Fatalf("buttons and time %v", got)
	}
	if st, _, _ := req(t, f.s, "GET", path, nil, f.aliceC); st != 404 {
		t.Fatal("not the host", st)
	}
	f.admit(guest)
	if st, _, _ := req(t, f.s, "GET", path, nil, f.ownerC); st != 404 {
		t.Fatal("already decided", st)
	}
}

// The alerts about work: an update and an item of the Inbox.
func TestWorkAlertPreviewAndTarget(t *testing.T) {
	s, founder, cid, uid, task, device, member, _ := attentionPushFixture(t)
	push := &matrixPush{}
	s.opts.PushSender = push
	addPerson(t, s, founder, cid, "colleague@example.com", "member")
	colleague := login(t, s, "colleague@example.com")
	base := "/api/companies/" + cid + "/communication/notifications/"
	check := func(hint PushHint, want map[string]any) {
		t.Helper()
		got := financeOK(t, s, "GET", base+hint.EventID+"/preview", nil, member)
		for key, value := range want {
			if got[key] != value {
				t.Fatalf("%s = %v, want %v in %v", key, got[key], value, got)
			}
		}
		for _, c := range []*http.Cookie{founder, colleague} {
			for _, route := range []string{"/preview", "/target"} {
				if st, _, _ := req(t, s, "GET", base+hint.EventID+route, nil, c); st != 404 {
					t.Fatalf("%s for somebody else: %d", route, st)
				}
			}
		}
	}

	financeOK(t, s, "POST", "/api/companies/"+cid+"/tasks/"+task+"/comments", map[string]any{"body": "Private words"}, founder)
	hints := newWorkAlerts(t, s, push, device)
	if len(hints) != 1 {
		t.Fatalf("comment %+v", hints)
	}
	comment := hints[0]
	check(comment, map[string]any{"type": "work", "kind": "notice:comment", "general": "New comment", "notificationId": comment.AttentionID, "taskId": task})
	if e := s.db.Model(&Notification{}).Where("user_id=?", uid).Update("read", true).Error; e != nil {
		t.Fatal(e)
	}
	if st, _, _ := req(t, s, "GET", base+comment.EventID+"/preview", nil, member); st != 404 {
		t.Fatal("words of an update that was read", st)
	}
	// A late tap still opens the task.
	if got := financeOK(t, s, "GET", base+comment.EventID+"/target", nil, member); got["taskId"] != task || got["notificationId"] != comment.AttentionID {
		t.Fatalf("target of the update %v", got)
	}

	deliverAttention(t, s, time.Now().UTC())
	hints = newWorkAlerts(t, s, push, device)
	if len(hints) != 1 || hints[0].AttentionID != "attention-push" {
		t.Fatalf("item %+v", hints)
	}
	check(hints[0], map[string]any{"type": "work", "kind": "task:assignment", "general": "Task for you", "text": "A concrete delivery", "attentionId": "attention-push", "taskId": task})
	if got := financeOK(t, s, "GET", base+hints[0].EventID+"/target", nil, member); got["attentionId"] != "attention-push" || got["taskId"] != task {
		t.Fatalf("target of the item %v", got)
	}
}

// U-NOTIF-06: the answer of the registration says what is set up, and an older
// app that registers again gets the finished alert again.
func TestRegistrationSaysWhatIsSetUp(t *testing.T) {
	s, _, _, _, _, member := conversationFixture(t)
	s.opts.PushSender, s.opts.VoIPSender = nil, nil
	register := func(body map[string]any) map[string]any {
		t.Helper()
		body["name"] = "Phone"
		return financeOK(t, s, "POST", "/api/devices", body, member)
	}
	expect := func(platform string, push, voip bool) {
		t.Helper()
		if got := register(map[string]any{"platform": platform}); got["push"] != push || got["voip"] != voip || got["ok"] != true {
			t.Fatalf("%s: %v", platform, got)
		}
	}
	expect("android", false, false)
	expect("ios", false, false)
	s.opts.PushSender = &NativePushProviders{FCMToken: oauth2.StaticTokenSource(&oauth2.Token{AccessToken: "x"})}
	expect("android", true, false)
	expect("ios", false, false)
	s.opts.PushSender, s.opts.VoIPSender = &NativePushProviders{APNSKey: testAPNSKey(t)}, &fakeVoIP{}
	expect("android", false, false)
	expect("ios", true, true)

	for _, bad := range []map[string]any{
		{"platform": "android", "name": "Phone", "alertDelivery": "preview_v9"},
		{"platform": "web", "name": "Browser", "alertDelivery": alertDeliveryPreview},
	} {
		if st, _, _ := req(t, s, "POST", "/api/devices", bad, member); st != 422 {
			t.Fatalf("%v accepted: %d", bad, st)
		}
	}
	id := register(map[string]any{"platform": "android", "pushProvider": "fcm", "pushToken": "a", "alertDelivery": alertDeliveryPreview})["id"].(string)
	stored := func() string {
		t.Helper()
		var d CommunicationDevice
		if e := s.db.First(&d, "id=?", id).Error; e != nil {
			t.Fatal(e)
		}
		return d.AlertDelivery
	}
	register(map[string]any{"deviceId": id, "platform": "android"})
	if stored() != alertDeliveryPreview {
		t.Fatal("a registration without a token cleared the capability")
	}
	register(map[string]any{"deviceId": id, "platform": "android", "pushProvider": "fcm", "pushToken": "b"})
	if stored() != "" {
		t.Fatal("an older app would get an alert that it cannot show")
	}
}

func TestAlertDeliveryMigration125(t *testing.T) {
	for _, direction := range []string{"up", "down"} {
		name := "125_mobile_alert_delivery." + direction + ".sql"
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || string(a) != string(b) {
			t.Fatal(name, "differs", e1, e2)
		}
	}
	f := newNotifyFixture(t)
	redoMigrations(t, f.s.db, 125)
	financeOK(t, f.s, "POST", "/api/devices", map[string]any{"deviceId": f.device, "platform": "android", "name": "Phone", "pushProvider": "fcm", "pushToken": "policy-token", "alertDelivery": alertDeliveryPreview}, f.member)
}
