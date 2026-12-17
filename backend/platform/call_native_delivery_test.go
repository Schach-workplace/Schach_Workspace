package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/oauth2"
	"schach.local/workspace/backend/migrations"
)

// devicePushSender records every hint with the device it was sent to.
type devicePushSender struct {
	mu   sync.Mutex
	sent []struct {
		device CommunicationDevice
		hint   PushHint
	}
}

func (p *devicePushSender) Send(_ context.Context, device CommunicationDevice, hint PushHint) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.sent = append(p.sent, struct {
		device CommunicationDevice
		hint   PushHint
	}{device, hint})
	return nil
}

// to lists "invite" or "cancel:<reason>" per device id, for one call.
func (p *devicePushSender) to(call string) map[string][]string {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := map[string][]string{}
	for _, s := range p.sent {
		if s.hint.CallID != call {
			continue
		}
		label := "invite"
		if s.hint.callCancel != "" {
			label = "cancel:" + s.hint.callCancel
		}
		out[s.device.ID] = append(out[s.device.ID], label)
	}
	return out
}

// kinds lists the call kind of each invitation hint per device, for one call.
func (p *devicePushSender) kinds(call string) map[string]string {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := map[string]string{}
	for _, s := range p.sent {
		if s.hint.CallID == call && s.hint.callCancel == "" {
			out[s.device.ID] = s.hint.callKind
		}
	}
	return out
}

func (p *devicePushSender) reset() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.sent = nil
}

// nativeCallFixture: Alice (owner) calls Bob (member). Bob has two Android
// phones with the native bridge (each under its own session), one Android
// phone of an older build (plain FCM) and a browser.
type nativeCallFixture struct {
	*lifecycleFixture
	sender                      *devicePushSender
	nativeA, nativeB, legacy    string
	nativeAC, nativeBC, legacyC *http.Cookie
}

func newNativeCallFixture(t *testing.T, kind string) *nativeCallFixture {
	t.Helper()
	s, c, cid, owner, uid, mc := conversationFixture(t)
	lk := newFakeLiveKit(t)
	configureTestLiveKit(s, lk.server.URL)
	sender := &devicePushSender{}
	s.opts.PushSender = sender
	f := &nativeCallFixture{lifecycleFixture: &lifecycleFixture{s: s, cid: cid, owner: owner, member: uid, ownerC: c, webC: mc, lk: lk, root: "/api/companies/" + cid}, sender: sender}
	f.conv = newConversation(t, s, c, cid, []string{owner, uid}, kind)
	f.ownerDevice = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Alice web"}, c)["id"].(string)
	f.web = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Bob web"}, f.webC)["id"].(string)
	register := func(name, token, delivery string) (string, *http.Cookie) {
		cookie := login(t, s, "member@example.com")
		body := map[string]any{"platform": "android", "name": name, "pushProvider": "fcm", "pushToken": token}
		if delivery != "" {
			body["callDelivery"] = delivery
		}
		return financeOK(t, s, "POST", "/api/devices", body, cookie)["id"].(string), cookie
	}
	f.nativeA, f.nativeAC = register("Bob phone A", "native-a-token", callDeliveryAndroidTelecom)
	f.nativeB, f.nativeBC = register("Bob phone B", "native-b-token", callDeliveryAndroidTelecom)
	f.legacy, f.legacyC = register("Bob old build", "legacy-token", "")
	f.phone, f.phoneC = f.nativeA, f.nativeAC
	f.call = financeOK(t, s, "POST", f.root+"/conversations/"+f.conv+"/calls", map[string]any{"kind": "video", "retryKey": "t030-" + kind}, c)["id"].(string)
	return f
}

func (f *nativeCallFixture) deliver(t *testing.T) {
	t.Helper()
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	if _, e := f.s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil {
		t.Fatal(e)
	}
}

func (f *nativeCallFixture) cancels(t *testing.T) {
	t.Helper()
	if _, e := f.s.RunCallPushCancels(t.Context(), time.Now().UTC()); e != nil {
		t.Fatal(e)
	}
}

func (f *nativeCallFixture) cancelRows(t *testing.T) map[string]CommunicationCallPushCancel {
	t.Helper()
	var rows []CommunicationCallPushCancel
	if e := f.s.db.Where("call_id=?", f.call).Find(&rows).Error; e != nil {
		t.Fatal(e)
	}
	out := map[string]CommunicationCallPushCancel{}
	for _, r := range rows {
		out[r.DeviceID] = r
	}
	return out
}

func TestNativeCallDeliveryRegistration(t *testing.T) {
	s, _, _, _, _, mc := conversationFixture(t)
	device := func(id string) CommunicationDevice {
		var d CommunicationDevice
		if e := s.db.First(&d, "id=?", id).Error; e != nil {
			t.Fatal(e)
		}
		return d
	}
	id := financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Phone", "callDelivery": callDeliveryAndroidTelecom}, mc)["id"].(string)
	if d := device(id); d.CallDelivery != callDeliveryAndroidTelecom {
		t.Fatal("capability not stored", d.CallDelivery)
	}
	// An older build re-registers the same device without the field: kept.
	financeOK(t, s, "POST", "/api/devices", map[string]any{"deviceId": id, "platform": "android", "name": "Phone", "pushProvider": "fcm", "pushToken": "tok"}, mc)
	if d := device(id); d.CallDelivery != callDeliveryAndroidTelecom || d.PushToken != "tok" {
		t.Fatal("capability must survive a registration without it", d)
	}
	financeOK(t, s, "POST", "/api/devices", map[string]any{"deviceId": id, "platform": "android", "name": "Phone", "callDelivery": ""}, mc)
	if d := device(id); d.CallDelivery != "" || d.PushToken != "tok" {
		t.Fatal("empty capability must clear it and keep the push token", d)
	}
	for _, body := range []map[string]any{
		{"platform": "web", "name": "Browser", "callDelivery": callDeliveryAndroidTelecom},
		{"platform": "ios", "name": "iPhone", "callDelivery": callDeliveryAndroidTelecom},
		{"platform": "android", "name": "Phone", "callDelivery": "callkit"},
		{"platform": "android", "name": "Phone", "callDelivery": 7},
	} {
		if st, _, _ := req(t, s, "POST", "/api/devices", body, mc); st != 400 && st != 422 {
			t.Fatal("invalid capability accepted", body, st)
		}
	}
	// The capability is never echoed by the device list.
	st, b, _ := req(t, s, "GET", "/api/devices", nil, mc)
	if raw, _ := json.Marshal(b); st == 200 && strings.Contains(string(raw), "android_telecom") {
		t.Fatal("capability leaked in the device list", string(raw))
	}
}

func TestNativeCallPushIsADataMessageWithIdsOnly(t *testing.T) {
	var payload map[string]any
	requests := 0
	sender := NativePushProviders{
		FCMProject: "test-workspace",
		FCMToken:   oauth2.StaticTokenSource(&oauth2.Token{AccessToken: "test-token"}),
		client: &http.Client{Transport: pushTestTransport(func(req *http.Request) (*http.Response, error) {
			requests++
			payload = nil
			err := json.NewDecoder(req.Body).Decode(&payload)
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader("{}"))}, err
		})},
	}
	native := CommunicationDevice{Platform: "android", PushProvider: "fcm", PushToken: "native-token", CallDelivery: callDeliveryAndroidTelecom}
	legacy := CommunicationDevice{Platform: "android", PushProvider: "fcm", PushToken: "legacy-token"}
	expires := time.Now().Add(45 * time.Second)
	invite := PushHint{EventID: "evt", CompanyID: "co", ConversationID: "room", CallID: "call", callKind: "video", callExpires: expires, alertKind: "incoming_video_call"}

	if e := sender.Send(t.Context(), native, invite); e != nil {
		t.Fatal(e)
	}
	message := payload["message"].(map[string]any)
	if _, ok := message["notification"]; ok {
		t.Fatal("native call push must be a data message", message)
	}
	data := message["data"].(map[string]any)
	keys := []string{}
	for k := range data {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	if want := []string{"callId", "companyId", "eventId", "expiresAt", "kind", "type", "v"}; !reflect.DeepEqual(keys, want) {
		t.Fatalf("data keys %v, want %v (ids and fixed classes only)", keys, want)
	}
	if data["type"] != "call_invite" || data["v"] != "1" || data["callId"] != "call" || data["companyId"] != "co" || data["eventId"] != "evt" || data["kind"] != "video" {
		t.Fatal("invite data", data)
	}
	if ms, _ := strconv.ParseInt(data["expiresAt"].(string), 10, 64); ms != expires.UnixMilli() {
		t.Fatal("expiresAt", data["expiresAt"])
	}
	android := message["android"].(map[string]any)
	if android["priority"] != "HIGH" || android["collapse_key"] != "call" || !strings.HasSuffix(android["ttl"].(string), "s") || android["notification"] != nil {
		t.Fatal("android options", android)
	}
	if ttl, _ := strconv.Atoi(strings.TrimSuffix(android["ttl"].(string), "s")); ttl < 40 || ttl > 45 {
		t.Fatal("ttl must be the remaining ring time", android["ttl"])
	}
	raw, _ := json.Marshal(payload)
	for _, forbidden := range []string{"title", "body", "Incoming", "room"} {
		if strings.Contains(string(raw), forbidden) {
			t.Fatalf("native call payload contains %q: %s", forbidden, raw)
		}
	}

	// An older build keeps the notification message unchanged.
	if e := sender.Send(t.Context(), legacy, invite); e != nil {
		t.Fatal(e)
	}
	if message := payload["message"].(map[string]any); message["notification"] == nil || message["data"].(map[string]any)["conversationId"] != "room" {
		t.Fatal("legacy call push changed", message)
	}

	stop := PushHint{EventID: "evt", CompanyID: "co", CallID: "call", callCancel: callCancelAnsweredElsewhere, callExpires: time.Now().Add(time.Minute)}
	if e := sender.Send(t.Context(), native, stop); e != nil {
		t.Fatal(e)
	}
	message = payload["message"].(map[string]any)
	if want := (map[string]any{"type": "call_cancel", "v": "1", "companyId": "co", "callId": "call", "reason": callCancelAnsweredElsewhere}); !reflect.DeepEqual(message["data"], want) || message["notification"] != nil {
		t.Fatal("cancel message", message)
	}
	if message["android"].(map[string]any)["collapse_key"] != "call" {
		t.Fatal("a ring stop must replace a pending invitation", message)
	}
	before := requests
	if e := sender.Send(t.Context(), legacy, stop); !errors.Is(e, ErrPushExpired) || requests != before {
		t.Fatal("a ring stop must never reach a device without the bridge", e)
	}
	if e := sender.Send(t.Context(), CommunicationDevice{Platform: "ios", PushProvider: "apns", PushToken: strings.Repeat("a", 64), CallDelivery: callDeliveryAndroidTelecom}, stop); !errors.Is(e, ErrPushExpired) {
		t.Fatal("ring stop to apns", e)
	}
}

func TestNativeCallRingStopsWhenAnsweredElsewhere(t *testing.T) {
	f := newNativeCallFixture(t, "dm")
	f.deliver(t)
	got := f.sender.to(f.call)
	for _, d := range []string{f.nativeA, f.nativeB, f.legacy} {
		if !reflect.DeepEqual(got[d], []string{"invite"}) {
			t.Fatalf("device %s pushes %v, want one invite", d, got[d])
		}
	}
	// Fix round 1 (I1): the authorized call's kind reaches the native payload.
	if kinds := f.sender.kinds(f.call); kinds[f.nativeA] != "video" || kinds[f.nativeB] != "video" {
		t.Fatal("a video call must ring as video", kinds)
	}
	// Still ringing: nothing to stop.
	f.cancels(t)
	if n := len(f.cancelRows(t)); n != 0 {
		t.Fatal("ring stop while still ringing", n)
	}
	f.sender.reset()
	if st, code, _ := f.answer(t, f.nativeAC, f.nativeA); st != 200 {
		t.Fatal("answer", st, code)
	}
	f.cancels(t)
	f.cancels(t)
	got = f.sender.to(f.call)
	if !reflect.DeepEqual(got, map[string][]string{f.nativeB: {"cancel:answered_elsewhere"}}) {
		t.Fatalf("ring stops %v: only the other native phone, once", got)
	}
	rows := f.cancelRows(t)
	if rows[f.nativeA].Reason != callCancelAnsweredHere || rows[f.nativeA].Outcome != "skipped" || !rows[f.nativeA].Done {
		t.Fatal("the answering phone is not told to stop", rows[f.nativeA])
	}
	if rows[f.nativeB].Outcome != pushOutcomeAccepted || rows[f.nativeB].SentAt == nil {
		t.Fatal("ring stop outcome", rows[f.nativeB])
	}
	if _, ok := rows[f.legacy]; ok {
		t.Fatal("older builds get no ring stop")
	}
}

func TestNativeCallRingStopsWhenCallerCancels(t *testing.T) {
	f := newNativeCallFixture(t, "dm")
	f.deliver(t)
	f.sender.reset()
	financeOK(t, f.s, "POST", f.path("/end"), map[string]any{"expectedVersion": 1}, f.ownerC)
	f.cancels(t)
	got := f.sender.to(f.call)
	want := map[string][]string{f.nativeA: {"cancel:cancelled"}, f.nativeB: {"cancel:cancelled"}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("ring stops %v, want %v", got, want)
	}
}

func TestNativeCallRingStopsAfterDeclineAndRingTimeout(t *testing.T) {
	t.Run("decline", func(t *testing.T) {
		f := newNativeCallFixture(t, "dm")
		f.deliver(t)
		f.sender.reset()
		financeOK(t, f.s, "POST", f.path("/decline"), nil, f.nativeBC)
		f.cancels(t)
		got := f.sender.to(f.call)
		if !reflect.DeepEqual(got, map[string][]string{f.nativeA: {"cancel:declined"}, f.nativeB: {"cancel:declined"}}) {
			t.Fatal("decline ring stops", got)
		}
	})
	t.Run("ring timeout", func(t *testing.T) {
		f := newNativeCallFixture(t, "dm")
		f.deliver(t)
		f.sender.reset()
		later := time.Now().UTC().Add(callRingWindow + 5*time.Second)
		if _, e := f.s.RunMissedCalls(t.Context(), later); e != nil {
			t.Fatal(e)
		}
		if _, e := f.s.RunCallPushCancels(t.Context(), later); e != nil {
			t.Fatal(e)
		}
		got := f.sender.to(f.call)
		if !reflect.DeepEqual(got, map[string][]string{f.nativeA: {"cancel:missed"}, f.nativeB: {"cancel:missed"}}) {
			t.Fatal("ring timeout stops", got)
		}
		// Past the horizon nothing new is considered.
		f.sender.reset()
		if _, e := f.s.RunCallPushCancels(t.Context(), later.Add(callPushCancelHorizon)); e != nil {
			t.Fatal(e)
		}
		if len(f.sender.to(f.call)) != 0 {
			t.Fatal("ring stop sent twice")
		}
	})
}

func TestNativeCallRingStopIsFailClosedForSignedOutDevices(t *testing.T) {
	f := newNativeCallFixture(t, "dm")
	f.deliver(t)
	f.sender.reset()
	financeOK(t, f.s, "POST", "/api/auth/logout", nil, f.nativeBC)
	var signedOut CommunicationDevice
	// Sign-out (the session revocation, as before T030 for active and the
	// push token) also unregisters the native call capability.
	if e := f.s.db.First(&signedOut, "id=?", f.nativeB).Error; e != nil || signedOut.Active || signedOut.PushToken != "" || signedOut.CallDelivery != "" {
		t.Fatal("sign-out must deactivate the device and unregister the native call capability", signedOut, e)
	}
	// A phone whose session ended without sign-out (expired, revoked
	// elsewhere) keeps its capability row: the send-time check denies it.
	var other CommunicationDevice
	if e := f.s.db.First(&other, "id=?", f.nativeA).Error; e != nil {
		t.Fatal(e)
	}
	if e := f.s.db.Where("token_hash=?", other.SessionHash).Delete(&SessionRecord{}).Error; e != nil {
		t.Fatal(e)
	}
	if st, _, _ := f.answer(t, f.webC, f.web); st != 200 {
		t.Fatal("answer on web", st)
	}
	f.cancels(t)
	got := f.sender.to(f.call)
	if len(got) != 0 {
		t.Fatal("phones without a valid session must receive nothing", got)
	}
	if row := f.cancelRows(t)[f.nativeA]; row.Outcome != pushOutcomeDenied || !row.Done {
		t.Fatal("ring stop for an ended session", row)
	}
	// Sign-out cleared the capability, so the phone is not even a candidate;
	// a row created before sign-out would be denied at send time.
	if row, ok := f.cancelRows(t)[f.nativeB]; ok && (row.Outcome != pushOutcomeDenied || !row.Done) {
		t.Fatal("signed-out ring stop outcome", row)
	}
}

// T002/T020: in an announcement channel only moderators start calls, and a
// person who left the room receives no invitation, natively or otherwise.
func TestNativeCallInvitationFollowsRoomPolicy(t *testing.T) {
	f := newNativeCallFixture(t, "group")
	f.deliver(t)
	if got := f.sender.to(f.call); len(got[f.nativeA]) != 1 {
		t.Fatal("group invite", got)
	}
	f.sender.reset()
	financeOK(t, f.s, "POST", f.path("/end"), map[string]any{"expectedVersion": 1}, f.ownerC)
	f.cancels(t)
	f.sender.reset()
	// Bob leaves the group; Alice calls again: no device of Bob gets anything.
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/leave", map[string]any{}, f.webC)
	second := financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/calls", map[string]any{"kind": "audio", "retryKey": "t030-after-leave"}, f.ownerC)["id"].(string)
	f.deliver(t)
	f.cancels(t)
	if got := f.sender.to(second); len(got) != 0 {
		t.Fatal("a person who left the room was sent call pushes", got)
	}
}

// Fix round 1: invitations that still ring at the head of the scan must not
// starve newer ones (the scan walks on with a cursor and starts over).
func TestNativeCallRingStopScanDoesNotStarve(t *testing.T) {
	previous := callPushCancelScanLimit
	callPushCancelScanLimit = 1
	t.Cleanup(func() { callPushCancelScanLimit = previous })
	f := newNativeCallFixture(t, "dm")
	f.deliver(t)
	// A second, later call in another room; the first one keeps ringing.
	room := newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.member}, "group")
	later := financeOK(t, f.s, "POST", f.root+"/conversations/"+room+"/calls", map[string]any{"kind": "audio", "retryKey": "t030-later"}, f.ownerC)["id"].(string)
	f.deliver(t)
	if kinds := f.sender.kinds(later); kinds[f.nativeA] != "audio" {
		t.Fatal("audio call kind", kinds)
	}
	f.sender.reset()
	financeOK(t, f.s, "POST", f.root+"/calls/"+later+"/end", map[string]any{"expectedVersion": 1}, f.ownerC)
	for range 6 {
		f.cancels(t)
	}
	want := map[string][]string{f.nativeA: {"cancel:cancelled"}, f.nativeB: {"cancel:cancelled"}}
	if got := f.sender.to(later); !reflect.DeepEqual(got, want) {
		t.Fatalf("ring stops behind a still ringing call: %v, want %v", got, want)
	}
	if got := f.sender.to(f.call); len(got) != 0 {
		t.Fatal("the first call still rings", got)
	}
}

// Migration 84 (numbered 85 on c2/t030; renumbered at the batch 2 merge).
func TestNativeCallDeliveryMigration84DownUp(t *testing.T) {
	for _, name := range []string{"84_native_call_delivery.up.sql", "84_native_call_delivery.down.sql"} {
		a, e := os.ReadFile("../migrations/" + name)
		if e != nil {
			t.Fatal(e)
		}
		b, e := os.ReadFile("../../encore/api/migrations/" + name)
		if e != nil || !bytes.Equal(a, b) {
			t.Fatal("migration 84 mirror differs", name, e)
		}
	}
	if os.Getenv("TEST_DATABASE_URL") == "" {
		return
	}
	f := newNativeCallFixture(t, "dm")
	f.deliver(t)
	down, _ := os.ReadFile("../migrations/84_native_call_delivery.down.sql")
	up, _ := os.ReadFile("../migrations/84_native_call_delivery.up.sql")
	for _, sql := range []string{string(down), string(up)} {
		if e := f.s.db.Exec(sql).Error; e != nil {
			t.Fatal(e)
		}
	}
	if e := f.s.db.Exec("UPDATE communication_devices SET call_delivery='callkit' WHERE id=?", f.nativeA).Error; e == nil {
		t.Fatal("unknown call delivery accepted")
	}
	var valid bool
	if e := f.s.db.Raw("SELECT convalidated FROM pg_constraint WHERE conname='communication_devices_call_delivery_check' AND connamespace=current_schema()::regnamespace").Scan(&valid).Error; e != nil || valid {
		t.Fatal("call delivery check must be NOT VALID", valid, e)
	}
	// The capability was dropped by down: re-register, answer, stop the ring.
	financeOK(t, f.s, "POST", "/api/devices", map[string]any{"deviceId": f.nativeB, "platform": "android", "name": "Bob phone B", "callDelivery": callDeliveryAndroidTelecom}, f.nativeBC)
	if st, _, _ := f.answer(t, f.webC, f.web); st != 200 {
		t.Fatal("answer after down/up", st)
	}
	f.sender.reset()
	f.cancels(t)
	if got := f.sender.to(f.call); !reflect.DeepEqual(got[f.nativeB], []string{"cancel:answered_elsewhere"}) {
		t.Fatal("ring stop after down/up", got)
	}
	if e := f.s.db.Exec("INSERT INTO communication_call_push_cancels(event_id,device_id,company_id,user_id,call_id,reason,created_at) SELECT event_id,device_id,company_id,user_id,'x','because',now() FROM communication_pushes LIMIT 1").Error; e == nil {
		t.Fatal("unbounded ring stop reason accepted")
	}
	for _, sql := range []string{string(down), string(up)} {
		if e := f.s.db.Exec(sql).Error; e != nil {
			t.Fatal(e)
		}
	}
	// The online runner validates the NOT VALID check (registered in
	// migrations.OnlineConstraints at version 84) without rewriting a row.
	if _, e := migrations.ApplyOnline(context.Background(), f.s.db); e != nil {
		t.Fatal("online validation", e)
	}
	var validated []bool
	if e := f.s.db.Raw("SELECT convalidated FROM pg_constraint WHERE conname='communication_devices_call_delivery_check' AND connamespace=current_schema()::regnamespace").Scan(&validated).Error; e != nil || len(validated) != 1 || !validated[0] {
		t.Fatal("call delivery check not validated online", validated, e)
	}
}
