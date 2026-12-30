package platform

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeVoIP records VoIP pushes per device; fail maps a device (or
// "device:environment") to an error; environments lists the APNs
// environments it can reach (none: no retry in the other environment).
type fakeVoIP struct {
	mu           sync.Mutex
	sent         map[string][]VoIPPush
	fail         map[string]error
	environments []string
	attempts     []string
}

func (f *fakeVoIP) HasVoIPEnvironment(environment string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, env := range f.environments {
		if env == environment {
			return true
		}
	}
	return false
}

func (f *fakeVoIP) SendVoIP(_ context.Context, token CommunicationVoIPToken, push VoIPPush) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.attempts = append(f.attempts, token.DeviceID+":"+token.Environment)
	if e := f.fail[token.DeviceID+":"+token.Environment]; e != nil {
		return e
	}
	if e := f.fail[token.DeviceID]; e != nil {
		return e
	}
	if f.sent == nil {
		f.sent = map[string][]VoIPPush{}
	}
	f.sent[token.DeviceID] = append(f.sent[token.DeviceID], push)
	return nil
}

func (f *fakeVoIP) pushes(device string) []VoIPPush {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]VoIPPush(nil), f.sent[device]...)
}

func voipToken(seed string) string {
	return strings.Repeat(seed, 64/len(seed))
}

// voipFixture: T028's lifecycle fixture plus an iOS phone for Bob (its own
// session) with a regular APNs token and a PushKit VoIP token.
type voipFixture struct {
	*lifecycleFixture
	voip   *fakeVoIP
	push   *matrixPush
	ios    string
	iosC   *http.Cookie
	tokens string
}

func newVoIPFixture(t *testing.T, kind string) *voipFixture {
	t.Helper()
	f := &voipFixture{lifecycleFixture: newLifecycleFixture(t, kind), voip: &fakeVoIP{}, push: &matrixPush{}}
	f.s.opts.VoIPSender, f.s.opts.PushSender = f.voip, f.push
	f.iosC = login(t, f.s, "member@example.com")
	f.tokens = voipToken("ab")
	f.ios = financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "ios", "name": "Bob iPhone", "pushProvider": "apns", "pushToken": voipToken("cd")}, f.iosC)["id"].(string)
	financeOK(t, f.s, "PUT", "/api/devices/"+f.ios+"/voip", map[string]any{"token": f.tokens, "environment": "production"}, f.iosC)
	return f
}

func (f *voipFixture) run(t *testing.T, now time.Time) {
	t.Helper()
	if _, e := f.s.RunCallVoIPPush(t.Context(), now); e != nil {
		t.Fatal(e)
	}
}

func (f *voipFixture) tokenRow(t *testing.T) CommunicationVoIPToken {
	t.Helper()
	var tok CommunicationVoIPToken
	if e := f.s.db.First(&tok, "device_id=?", f.ios).Error; e != nil {
		t.Fatal(e)
	}
	return tok
}

func (f *voipFixture) ordinaryCallAlerts() int {
	var calls int
	for _, hint := range f.push.hints(f.ios) {
		if hint.CallID == f.call {
			calls++
		}
	}
	return calls
}

func (f *voipFixture) row(t *testing.T) CommunicationCallVoIPPush {
	t.Helper()
	var row CommunicationCallVoIPPush
	if e := f.s.db.First(&row, "call_id=? AND device_id=?", f.call, f.ios).Error; e != nil {
		t.Fatal(e)
	}
	return row
}

func TestVoIPTokenRegistrationLifecycle(t *testing.T) {
	s, c, _, _, uid, mc := conversationFixture(t)
	ios := financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "ios", "name": "Bob iPhone"}, mc)["id"].(string)
	android := financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Bob Android"}, mc)["id"].(string)
	token := voipToken("ab")
	path := "/api/devices/" + ios + "/voip"
	body := map[string]any{"token": token, "environment": "production"}
	count := func(where string, args ...any) int64 {
		var n int64
		if e := s.db.Model(&CommunicationVoIPToken{}).Where(where, args...).Count(&n).Error; e != nil {
			t.Fatal(e)
		}
		return n
	}
	// Fail closed: without VoIP credentials the server refuses registrations.
	if st, b, _ := req(t, s, "PUT", path, body, mc); st != 503 || errorCode(b) != "voip_unavailable" {
		t.Fatalf("unconfigured VoIP registration %d %v", st, b)
	}
	s.opts.VoIPSender = &fakeVoIP{}
	for _, bad := range []map[string]any{
		{"token": "abc", "environment": "production"},
		{"token": strings.Repeat("zz", 32), "environment": "production"},
		{"token": token, "environment": "development"},
		{"token": token},
	} {
		if st, _, _ := req(t, s, "PUT", path, bad, mc); st != 422 {
			t.Fatalf("invalid registration %v accepted: %d", bad, st)
		}
	}
	if st, _, _ := req(t, s, "PUT", "/api/devices/"+android+"/voip", body, mc); st != 422 {
		t.Fatalf("android VoIP registration %d", st)
	}
	// Another person, and the same person's other session, cannot touch it.
	if st, _, _ := req(t, s, "PUT", path, body, c); st != 404 {
		t.Fatalf("foreign VoIP registration %d", st)
	}
	other := login(t, s, "member@example.com")
	if st, _, _ := req(t, s, "PUT", path, body, other); st != 404 {
		t.Fatalf("other session's VoIP registration %d", st)
	}
	if st, _, _ := req(t, s, "DELETE", path, nil, other); st != 404 {
		t.Fatalf("other session's VoIP removal %d", st)
	}
	// Upper-case tokens are stored canonically.
	if b := financeOK(t, s, "PUT", path, map[string]any{"token": strings.ToUpper(token), "environment": "sandbox"}, mc); b["enabled"] != true {
		t.Fatal(b)
	}
	if count("device_id=? AND token=? AND environment=? AND user_id=?", ios, token, "sandbox", uid) != 1 {
		t.Fatal("registration not stored")
	}
	// Rotation: the same token on another registration retires this one.
	phone := financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "ios", "name": "Bob iPhone again"}, other)["id"].(string)
	financeOK(t, s, "PUT", "/api/devices/"+phone+"/voip", body, other)
	if count("token=?", token) != 1 || count("device_id=?", ios) != 0 {
		t.Fatal("rotated token still held by the old registration")
	}
	// Re-registering a rotated token replaces the device's previous one.
	financeOK(t, s, "PUT", path, map[string]any{"token": voipToken("cd"), "environment": "production"}, mc)
	financeOK(t, s, "PUT", path, map[string]any{"token": voipToken("ef"), "environment": "production"}, mc)
	if count("device_id=?", ios) != 1 || count("token=?", voipToken("cd")) != 0 {
		t.Fatal("rotation kept the old token")
	}
	// Unregister is idempotent.
	financeOK(t, s, "DELETE", path, nil, mc)
	financeOK(t, s, "DELETE", path, nil, mc)
	if count("device_id=?", ios) != 0 {
		t.Fatal("unregister kept the token")
	}
	// Sign-out removes the session's VoIP registrations on the server.
	financeOK(t, s, "PUT", path, map[string]any{"token": voipToken("12"), "environment": "production"}, mc)
	financeOK(t, s, "POST", "/api/auth/logout", nil, mc)
	if count("device_id=?", ios) != 0 {
		t.Fatal("logout kept the VoIP token")
	}
	// Revoking a lost device removes its VoIP registration too.
	if count("device_id=?", phone) != 1 {
		t.Fatal("other session lost its token on an unrelated logout")
	}
	third := login(t, s, "member@example.com")
	financeOK(t, s, "POST", "/api/devices/"+phone+"/revoke", map[string]any{}, third)
	if count("device_id=?", phone) != 0 {
		t.Fatal("device revocation kept the VoIP token")
	}
}

// Two registrations of one phone (account switch) sending the same token at
// once race on the unique token index: never a server error, one holder.
func TestVoIPConcurrentSameTokenRegistration(t *testing.T) {
	s, _, _, _, _, mc := conversationFixture(t)
	s.opts.VoIPSender = &fakeVoIP{}
	other := login(t, s, "member@example.com")
	a := financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "ios", "name": "A"}, mc)["id"].(string)
	b := financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "ios", "name": "B"}, other)["id"].(string)
	body := map[string]any{"token": voipToken("9a"), "environment": "production"}
	for round := 0; round < 5; round++ {
		var wg sync.WaitGroup
		statuses := make([]int, 2)
		for i, target := range []struct {
			device string
			cookie *http.Cookie
		}{{a, mc}, {b, other}} {
			wg.Add(1)
			go func() {
				defer wg.Done()
				statuses[i], _, _ = req(t, s, "PUT", "/api/devices/"+target.device+"/voip", body, target.cookie)
			}()
		}
		wg.Wait()
		for _, st := range statuses {
			if st != 200 && st != 409 {
				t.Fatalf("concurrent registration answered %v", statuses)
			}
		}
		var n int64
		s.db.Model(&CommunicationVoIPToken{}).Where("token=?", voipToken("9a")).Count(&n)
		if n != 1 {
			t.Fatalf("token held by %d registrations", n)
		}
	}
}

func TestVoIPRingReplacesOrdinaryCallAlertWithMinimalPayload(t *testing.T) {
	f := newVoIPFixture(t, "dm")
	// Bob's Android phone has an ordinary push registration.
	if e := f.s.db.Model(&CommunicationDevice{}).Where("id=?", f.phone).Updates(map[string]any{"push_provider": "fcm", "push_token": "bob-android-push"}).Error; e != nil {
		t.Fatal(e)
	}
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	now := time.Now()
	if _, e := f.s.RunCommunicationPush(t.Context(), now); e != nil {
		t.Fatal(e)
	}
	if f.ordinaryCallAlerts() != 0 {
		t.Fatal("ordinary call alert sent before the VoIP decision")
	}
	f.run(t, now)
	if _, e := f.s.RunCommunicationPush(t.Context(), now.Add(2*time.Second)); e != nil {
		t.Fatal(e)
	}
	rings := f.voip.pushes(f.ios)
	if len(rings) != 1 || rings[0].Type != "ring" {
		t.Fatalf("rings %+v", rings)
	}
	call := f.load(t)
	created, _ := time.Parse(time.RFC3339Nano, call.CreatedAt)
	var alice User
	f.s.db.First(&alice, "id=?", f.owner)
	payload := rings[0].Payload()
	keys := []string{}
	for k := range payload {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	if strings.Join(keys, ",") != "callId,callerName,companyId,conversationId,deviceId,expiresAt,kind,type,v" {
		t.Fatalf("payload keys %v", keys)
	}
	if payload["callId"] != f.call || payload["companyId"] != f.cid || payload["conversationId"] != f.conv || payload["deviceId"] != f.ios ||
		payload["kind"] != "audio" || payload["callerName"] != alice.Name || payload["expiresAt"] != created.Add(callRingWindow).UnixMilli() {
		t.Fatalf("payload %v", payload)
	}
	raw, _ := json.Marshal(payload)
	if strings.Contains(string(raw), "Private coordination") || len(raw) > 512 {
		t.Fatalf("payload carries more than ids and the caller name: %s", raw)
	}
	// The iPhone rings through CallKit only; the Android phone keeps the
	// ordinary call alert, and the caller's own devices get nothing.
	if f.ordinaryCallAlerts() != 0 {
		t.Fatal("iOS VoIP device also got an ordinary call alert")
	}
	var superseded CommunicationPush
	if e := f.s.db.Where("device_id=? AND outcome=?", f.ios, pushOutcomeSuperseded).First(&superseded).Error; e != nil {
		t.Fatal("ordinary call alert not recorded as superseded", e)
	}
	got := false
	for _, hint := range f.push.hints(f.phone) {
		got = got || hint.CallID == f.call
	}
	if !got {
		t.Fatal("android phone lost its ordinary call alert")
	}
	// PostgreSQL keeps microseconds, the call row nanoseconds.
	if row := f.row(t); row.RingOutcome != voipOutcomeAccepted || row.RungAt == nil || row.ExpiresAt.Sub(created.Add(callRingWindow)).Abs() > time.Millisecond {
		t.Fatalf("ring row %+v", row)
	}
	// Idempotent: the next tick rings nobody again.
	f.run(t, now.Add(time.Second))
	if len(f.voip.pushes(f.ios)) != 1 {
		t.Fatal("ring sent twice")
	}
}

func TestVoIPOrdinaryCallAlertFallback(t *testing.T) {
	for _, tc := range []struct {
		name      string
		rejection error
		want      int
	}{
		{"topic_rejected", errVoIPTopicRejected, 1},
		{"bad_device_token", ErrVoIPBadDeviceToken, 1},
		{"token_retired", ErrPushDeviceGone, 1},
		{"transport_uncertain", context.DeadlineExceeded, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newVoIPFixture(t, "dm")
			if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
				t.Fatal(e)
			}
			now := time.Now()
			runOrdinary := func(at time.Time) {
				t.Helper()
				if _, e := f.s.RunCommunicationPush(t.Context(), at); e != nil {
					t.Fatal(e)
				}
			}
			// Run the ordinary worker first. It must leave its intent open,
			// without racing the native worker or spending an attempt.
			runOrdinary(now)
			var intent CommunicationPush
			if e := f.s.db.First(&intent, "device_id=?", f.ios).Error; e != nil || intent.Done || intent.Attempts != 0 || f.ordinaryCallAlerts() != 0 {
				t.Fatalf("ordinary intent did not wait for VoIP: done=%t attempts=%d err=%v", intent.Done, intent.Attempts, e)
			}
			f.voip.fail = map[string]error{f.ios: tc.rejection}
			for i := range voipPushMaxAttempts {
				at := now.Add(time.Duration(i+1) * 2 * time.Second)
				if _, e := f.s.RunCallVoIPPush(t.Context(), at); e != nil && !errors.Is(e, tc.rejection) {
					t.Fatal(e)
				}
				runOrdinary(at)
			}
			runOrdinary(now.Add(10 * time.Second))
			if got := f.ordinaryCallAlerts(); got != tc.want || len(f.voip.pushes(f.ios)) != 0 {
				t.Fatalf("ordinary alerts=%d want %d, or rejected VoIP ring recorded as accepted", got, tc.want)
			}
		})
	}
}

func TestVoIPRegistrationDoesNotRingAfterOrdinaryFallback(t *testing.T) {
	f := newVoIPFixture(t, "dm")
	path := "/api/devices/" + f.ios + "/voip"
	financeOK(t, f.s, "DELETE", path, nil, f.iosC)
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	now := time.Now()
	if _, e := f.s.RunCommunicationPush(t.Context(), now); e != nil {
		t.Fatal(e)
	}
	if got := f.ordinaryCallAlerts(); got != 1 {
		t.Fatalf("ordinary alerts=%d want 1", got)
	}
	financeOK(t, f.s, "PUT", path, map[string]any{"token": f.tokens, "environment": "production"}, f.iosC)
	f.run(t, now.Add(time.Second))
	if len(f.voip.attempts) != 0 || f.row(t).RingOutcome != voipOutcomeUnavailable {
		t.Fatal("late VoIP registration started a second ring")
	}
}

// U-NOTIF-06: the ring of a group call has a general name, and the name of the
// group only when the person shows details on this iPhone.
func TestVoIPRingOfAGroup(t *testing.T) {
	for _, tc := range []struct {
		details bool
		want    string
	}{{false, "Group call"}, {true, "Private coordination"}} {
		// The test database belongs to the name of the test
		t.Run(tc.want, func(t *testing.T) {
			f := newVoIPFixture(t, "group")
			financeOK(t, f.s, "POST", f.root+"/devices/"+f.ios+"/preferences", map[string]any{"showDetails": tc.details}, f.iosC)
			if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
				t.Fatal(e)
			}
			f.run(t, time.Now())
			rings := f.voip.pushes(f.ios)
			if len(rings) != 1 || rings[0].Payload()["groupName"] != tc.want {
				t.Fatalf("details %v: %+v", tc.details, rings)
			}
		})
	}
}

// U-NOTIF-06: a missed call alerts also in a chat set to mentions and stands in
// the list with its call; the caller missed nothing.
func TestMissedCallAlertAndListLine(t *testing.T) {
	f := newVoIPFixture(t, "group")
	caller := pushDevice(t, f.s, f.ownerC, "caller-token")
	financeOK(t, f.s, "PUT", f.root+"/conversations/"+f.conv+"/notifications", map[string]any{"level": notifyMentions}, f.iosC)
	if _, e := f.s.RunMissedCalls(t.Context(), time.Now().UTC().Add(2*time.Minute)); e != nil {
		t.Fatal(e)
	}
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	if _, e := f.s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil {
		t.Fatal(e)
	}
	missed := func(device string) []PushHint {
		out := []PushHint{}
		for _, hint := range f.push.hints(device) {
			if hint.alertKind == eventCallMissed {
				out = append(out, hint)
			}
		}
		return out
	}
	alerts := missed(f.ios)
	if len(alerts) != 1 || alerts[0].missedCallID != f.call || len(missed(caller)) != 0 {
		t.Fatalf("called %+v, caller %+v", alerts, missed(caller))
	}
	center := f.root + "/communication/notifications"
	lines := func(c *http.Cookie) int {
		t.Helper()
		n := 0
		for _, raw := range asList(financeOK(t, f.s, "GET", center, nil, c)["items"]) {
			if item := raw.(map[string]any); item["reason"] == reasonCallMissed && item["callId"] == f.call {
				n++
			}
		}
		return n
	}
	if lines(f.iosC) != 1 || lines(f.ownerC) != 0 {
		t.Fatalf("lines: called %d, caller %d", lines(f.iosC), lines(f.ownerC))
	}
	event := center + "/" + alerts[0].EventID
	got := financeOK(t, f.s, "GET", event+"/preview", nil, f.iosC)
	if got["type"] != "missed_call" || got["callId"] != f.call || got["title"] != "Private coordination" || got["personId"] != f.owner || got["group"] != true {
		t.Fatalf("words %v", got)
	}
	if buttons := asList(got["actions"]); len(buttons) != 2 || buttons[0] != alertActionOpenChat || buttons[1] != alertActionClear {
		t.Fatalf("buttons %v", buttons)
	}
	if target := financeOK(t, f.s, "GET", event+"/target", nil, f.iosC); target["callId"] != f.call {
		t.Fatalf("target %v", target)
	}
	if st, _, _ := req(t, f.s, "GET", event+"/preview", nil, f.ownerC); st != 404 {
		t.Fatal("the caller got the words of a missed call", st)
	}
}

func TestVoIPRingFollowsPolicy(t *testing.T) {
	cases := []struct {
		name    string
		kind    string
		apply   func(t *testing.T, f *voipFixture)
		outcome string
	}{
		{"dnd", "dm", func(t *testing.T, f *voipFixture) {
			f.s.db.Save(&CommunicationNotificationSetting{CompanyID: f.cid, UserID: f.member, DND: true, UpdatedAt: nowString()})
		}, voipOutcomeDND},
		{"room_muted", "group", func(t *testing.T, f *voipFixture) {
			f.s.db.Save(&CommunicationNotificationRule{CompanyID: f.cid, UserID: f.member, ConversationID: f.conv, Level: notifyMute, UpdatedAt: nowString()})
		}, voipOutcomePolicy},
		{"device_quiet", "dm", func(t *testing.T, f *voipFixture) {
			f.s.db.Save(&CommunicationPreference{CompanyID: f.cid, DeviceID: f.ios, Muted: true, Timezone: "UTC"})
		}, voipOutcomeQuiet},
		{"removed_from_room", "group", func(t *testing.T, f *voipFixture) {
			var c Conversation
			f.s.db.First(&c, "id=?", f.conv)
			financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/members", map[string]any{"expectedVersion": c.Version, "userId": f.member, "role": "member", "active": false}, f.ownerC)
		}, voipOutcomeDenied},
		{"answered_on_web_first", "dm", func(t *testing.T, f *voipFixture) {
			if st, code, _ := f.answer(t, f.webC, f.web); st != 200 {
				t.Fatal(st, code)
			}
		}, voipOutcomeDenied},
		{"signed_out", "dm", func(t *testing.T, f *voipFixture) {
			// The row is queued while signed in, then the session ends.
			if e := f.s.queueVoIPRings(t.Context(), time.Now().UTC()); e != nil {
				t.Fatal(e)
			}
			financeOK(t, f.s, "POST", "/api/auth/logout", nil, f.iosC)
		}, voipOutcomeDenied},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newVoIPFixture(t, c.kind)
			c.apply(t, f)
			f.run(t, time.Now())
			if n := len(f.voip.pushes(f.ios)); n != 0 {
				t.Fatalf("%s: %d VoIP pushes sent", c.name, n)
			}
			var row CommunicationCallVoIPPush
			e := f.s.db.First(&row, "call_id=? AND device_id=?", f.call, f.ios).Error
			if c.name == "signed_out" && e != nil {
				t.Fatal(e)
			}
			if e == nil && row.RingOutcome != c.outcome {
				t.Fatalf("%s: outcome %q, want %q", c.name, row.RingOutcome, c.outcome)
			}
		})
	}
	// T002/T020: in an announcement channel only moderators join calls, so a
	// plain member is never rung.
	t.Run("announcement_member", func(t *testing.T) {
		s, c, cid, owner, uid, _ := conversationFixture(t)
		lk := newFakeLiveKit(t)
		configureTestLiveKit(s, lk.server.URL)
		voip := &fakeVoIP{}
		s.opts.VoIPSender = voip
		phoneC := login(t, s, "member@example.com")
		ios := financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "ios", "name": "Bob iPhone"}, phoneC)["id"].(string)
		financeOK(t, s, "PUT", "/api/devices/"+ios+"/voip", map[string]any{"token": voipToken("ab"), "environment": "production"}, phoneC)
		room := newConversation(t, s, c, cid, []string{owner, uid}, "group")
		s.db.Model(&Conversation{}).Where("id=?", room).Update("kind", "channel")
		var conv Conversation
		s.db.First(&conv, "id=?", room)
		financeOK(t, s, "PATCH", "/api/companies/"+cid+"/conversations/"+room, map[string]any{"expectedVersion": conv.Version, "postingPolicy": "announcement"}, c)
		financeOK(t, s, "POST", "/api/companies/"+cid+"/conversations/"+room+"/calls", map[string]any{"kind": "audio", "retryKey": "announce"}, c)
		if _, e := s.RunCallVoIPPush(t.Context(), time.Now()); e != nil {
			t.Fatal(e)
		}
		if len(voip.pushes(ios)) != 0 {
			t.Fatal("announcement channel member rung")
		}
	})
}

func TestVoIPCancelStopsRingingOnlyWhereNeeded(t *testing.T) {
	cases := []struct {
		name   string
		kind   string
		act    func(t *testing.T, f *voipFixture)
		reason string // "" means no cancel is sent
		final  string
	}{
		{"answered_elsewhere", "dm", func(t *testing.T, f *voipFixture) {
			if st, code, _ := f.answer(t, f.webC, f.web); st != 200 {
				t.Fatal(st, code)
			}
		}, voipCancelAnsweredElsewhere, voipOutcomeAccepted},
		{"answered_here", "dm", func(t *testing.T, f *voipFixture) {
			if st, code, _ := f.answer(t, f.iosC, f.ios); st != 200 {
				t.Fatal(st, code)
			}
		}, "", voipOutcomeSkipped},
		{"answered_here_then_left", "dm", func(t *testing.T, f *voipFixture) {
			_, _, reservation := f.answer(t, f.iosC, f.ios)
			f.mustReport(t, f.iosC, f.ios, reservation, 1, "left", "user_left")
		}, "", voipOutcomeSkipped},
		{"caller_cancelled", "dm", func(t *testing.T, f *voipFixture) {
			financeOK(t, f.s, "POST", f.path("/end"), map[string]any{"expectedVersion": f.load(t).Version}, f.ownerC)
		}, voipCancelEnded, voipOutcomeAccepted},
		{"declined_on_web_group", "group", func(t *testing.T, f *voipFixture) {
			financeOK(t, f.s, "POST", f.path("/decline"), map[string]any{}, f.webC)
		}, voipCancelDeclinedElsewhere, voipOutcomeAccepted},
		{"declined_on_web_dm", "dm", func(t *testing.T, f *voipFixture) {
			financeOK(t, f.s, "POST", f.path("/decline"), map[string]any{}, f.webC)
		}, voipCancelDeclinedElsewhere, voipOutcomeAccepted},
		{"removed_while_ringing", "group", func(t *testing.T, f *voipFixture) {
			var c Conversation
			f.s.db.First(&c, "id=?", f.conv)
			financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/members", map[string]any{"expectedVersion": c.Version, "userId": f.member, "role": "member", "active": false}, f.ownerC)
		}, voipCancelEnded, voipOutcomeAccepted},
		{"still_ringing", "dm", func(t *testing.T, f *voipFixture) {}, "", ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newVoIPFixture(t, c.kind)
			f.run(t, time.Now())
			if len(f.voip.pushes(f.ios)) != 1 {
				t.Fatal("no ring")
			}
			c.act(t, f)
			f.run(t, time.Now())
			f.run(t, time.Now())
			pushes := f.voip.pushes(f.ios)
			if c.reason == "" {
				if len(pushes) != 1 {
					t.Fatalf("unexpected cancel %+v", pushes[1:])
				}
			} else if len(pushes) != 2 || pushes[1].Type != "cancel" || pushes[1].Reason != c.reason || pushes[1].CallID != f.call {
				t.Fatalf("cancel %+v", pushes)
			} else if keys := pushes[1].Payload(); len(keys) != 7 || keys["reason"] != c.reason {
				t.Fatalf("cancel payload %v", keys)
			}
			if row := f.row(t); row.CancelOutcome != c.final || row.CancelReason != c.reason {
				t.Fatalf("row %+v", row)
			}
		})
	}
	t.Run("ring_expired", func(t *testing.T) {
		f := newVoIPFixture(t, "dm")
		f.run(t, time.Now())
		// The device ends the ring by itself; nothing is sent after expiry.
		f.run(t, time.Now().Add(2*callRingWindow))
		if len(f.voip.pushes(f.ios)) != 1 || f.row(t).CancelOutcome != voipOutcomeExpired {
			t.Fatalf("expired ring %+v %+v", f.voip.pushes(f.ios), f.row(t))
		}
	})
}

func TestVoIPProviderFailures(t *testing.T) {
	t.Run("gone_token_retired", func(t *testing.T) {
		f := newVoIPFixture(t, "dm")
		f.voip.fail = map[string]error{f.ios: ErrPushDeviceGone}
		f.run(t, time.Now())
		if tok := f.tokenRow(t); tok.Status != voipTokenRetired || f.row(t).RingOutcome != voipOutcomeGone {
			t.Fatalf("unregistered token not retired %+v %+v", tok, f.row(t))
		}
		// The dead token cannot be registered again; the app asks PushKit for
		// its current token, which registers normally.
		if st, b, _ := req(t, f.s, "PUT", "/api/devices/"+f.ios+"/voip", map[string]any{"token": f.tokens, "environment": "production"}, f.iosC); st != 410 || errorCode(b) != "voip_token_retired" {
			t.Fatalf("retired token re-registered: %d %v", st, b)
		}
		// Unregistering (PushKit invalidation during a refresh) keeps the
		// tombstone: delete-then-put cannot reactivate the dead token.
		financeOK(t, f.s, "DELETE", "/api/devices/"+f.ios+"/voip", nil, f.iosC)
		if tok := f.tokenRow(t); tok.Status != voipTokenRetired {
			t.Fatalf("DELETE removed the tombstone %+v", tok)
		}
		if st, b, _ := req(t, f.s, "PUT", "/api/devices/"+f.ios+"/voip", map[string]any{"token": f.tokens, "environment": "sandbox"}, f.iosC); st != 410 || errorCode(b) != "voip_token_retired" {
			t.Fatalf("retired token reactivated by delete-then-put: %d %v", st, b)
		}
		financeOK(t, f.s, "PUT", "/api/devices/"+f.ios+"/voip", map[string]any{"token": voipToken("ef"), "environment": "production"}, f.iosC)
		if tok := f.tokenRow(t); tok.Status != voipTokenActive || tok.Token != voipToken("ef") {
			t.Fatalf("new token not active %+v", tok)
		}
	})
	t.Run("bad_device_token_suspect_then_retired", func(t *testing.T) {
		f := newVoIPFixture(t, "dm")
		f.voip.fail = map[string]error{f.ios: ErrVoIPBadDeviceToken}
		f.run(t, time.Now())
		// First BadDeviceToken: kept, suspect, and definitely unavailable for
		// this ring.
		if tok := f.tokenRow(t); tok.Status != voipTokenSuspect || tok.BadTokenCount != 1 || f.row(t).RingOutcome != voipOutcomeUnavailable {
			t.Fatalf("first BadDeviceToken %+v %+v", tok, f.row(t))
		}
		// Re-registering the same token does not wash the mark out.
		financeOK(t, f.s, "PUT", "/api/devices/"+f.ios+"/voip", map[string]any{"token": f.tokens, "environment": "production"}, f.iosC)
		if f.tokenRow(t).Status != voipTokenSuspect {
			t.Fatal("re-registration cleared the suspect mark")
		}
		// The next push: still rung (suspect), a second consecutive
		// BadDeviceToken retires it.
		f.s.db.Where("device_id=?", f.ios).Delete(&CommunicationCallVoIPPush{})
		f.run(t, time.Now())
		if tok := f.tokenRow(t); tok.Status != voipTokenRetired || f.row(t).RingOutcome != voipOutcomeGone {
			t.Fatalf("second BadDeviceToken %+v %+v", tok, f.row(t))
		}
		if n := len(f.voip.attempts); n != 2 {
			t.Fatalf("attempts %v", f.voip.attempts)
		}
	})
	t.Run("stale_bad_result_ignored", func(t *testing.T) {
		f := newVoIPFixture(t, "dm")
		attempt := f.tokenRow(t)
		// The device re-registered in the other environment after the push
		// was sent: the late BadDeviceToken belongs to the old registration.
		financeOK(t, f.s, "PUT", "/api/devices/"+f.ios+"/voip", map[string]any{"token": f.tokens, "environment": "sandbox"}, f.iosC)
		if retired, e := f.s.markVoIPTokenBad(t.Context(), attempt); e != nil || retired {
			t.Fatal(retired, e)
		}
		if tok := f.tokenRow(t); tok.Status != voipTokenActive || tok.BadTokenCount != 0 {
			t.Fatalf("stale result applied %+v", tok)
		}
		// A bad result for the current registration moves exactly one step,
		// and one taken while it was still active never retires it.
		current := f.tokenRow(t)
		if retired, e := f.s.markVoIPTokenBad(t.Context(), current); e != nil || retired {
			t.Fatal(retired, e)
		}
		if retired, e := f.s.markVoIPTokenBad(t.Context(), current); e != nil || retired {
			t.Fatal("a result from the active state retired the token", retired, e)
		}
		if retired, e := f.s.markVoIPTokenBad(t.Context(), f.tokenRow(t)); e != nil || !retired || f.tokenRow(t).Status != voipTokenRetired {
			t.Fatal("suspect token not retired", retired, e)
		}
	})
	t.Run("success_clears_suspect", func(t *testing.T) {
		f := newVoIPFixture(t, "dm")
		f.voip.fail = map[string]error{f.ios: ErrVoIPBadDeviceToken}
		f.run(t, time.Now())
		f.voip.fail = nil
		f.s.db.Where("device_id=?", f.ios).Delete(&CommunicationCallVoIPPush{})
		f.run(t, time.Now())
		if tok := f.tokenRow(t); tok.Status != voipTokenActive || tok.BadTokenCount != 0 || f.row(t).RingOutcome != voipOutcomeAccepted {
			t.Fatalf("success did not clear the mark %+v %+v", tok, f.row(t))
		}
	})
	t.Run("bad_device_token_retries_other_environment", func(t *testing.T) {
		f := newVoIPFixture(t, "dm")
		f.voip.environments = []string{"sandbox", "production"}
		// A development build registered as production: only sandbox works.
		f.voip.fail = map[string]error{f.ios + ":production": ErrVoIPBadDeviceToken}
		f.run(t, time.Now())
		tok := f.tokenRow(t)
		if f.row(t).RingOutcome != voipOutcomeAccepted || tok.Environment != "sandbox" || tok.Status != voipTokenActive {
			t.Fatalf("other environment not used %+v %+v", tok, f.row(t))
		}
		if strings.Join(f.voip.attempts, ",") != f.ios+":production,"+f.ios+":sandbox" || len(f.voip.pushes(f.ios)) != 1 {
			t.Fatalf("attempts %v", f.voip.attempts)
		}
	})
	t.Run("bad_device_token_in_both_environments", func(t *testing.T) {
		f := newVoIPFixture(t, "dm")
		f.voip.environments = []string{"sandbox", "production"}
		f.voip.fail = map[string]error{f.ios: ErrVoIPBadDeviceToken}
		f.run(t, time.Now())
		if tok := f.tokenRow(t); tok.Status != voipTokenSuspect || tok.Environment != "production" || len(f.voip.attempts) != 2 {
			t.Fatalf("both environments %+v %v", tok, f.voip.attempts)
		}
	})
	t.Run("expired_before_send", func(t *testing.T) {
		f := newVoIPFixture(t, "dm")
		f.voip.fail = map[string]error{f.ios: ErrPushExpired}
		f.run(t, time.Now())
		if f.row(t).RingOutcome != voipOutcomeExpired {
			t.Fatal(f.row(t))
		}
	})
	t.Run("transient_then_failed", func(t *testing.T) {
		f := newVoIPFixture(t, "dm")
		f.voip.fail = map[string]error{f.ios: errors.New("provider down")}
		for i := 0; i < voipPushMaxAttempts; i++ {
			if _, e := f.s.RunCallVoIPPush(t.Context(), time.Now()); e == nil {
				t.Fatal("provider failure not reported")
			}
		}
		if row := f.row(t); row.RingOutcome != voipOutcomeFailed || row.RingAttempts != voipPushMaxAttempts {
			t.Fatalf("row %+v", row)
		}
		f.voip.fail = nil
		f.run(t, time.Now())
		if len(f.voip.pushes(f.ios)) != 0 {
			t.Fatal("failed ring retried past the cap")
		}
	})
	t.Run("unconfigured_sends_nothing", func(t *testing.T) {
		f := newVoIPFixture(t, "dm")
		f.s.opts.VoIPSender = nil
		if n, e := f.s.RunCallVoIPPush(t.Context(), time.Now()); n != 0 || e != nil {
			t.Fatal(n, e)
		}
		// Without VoIP sending the iPhone keeps its ordinary call alert.
		f.s.opts.PushSender = f.push
		if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
			t.Fatal(e)
		}
		if _, e := f.s.RunCommunicationPush(t.Context(), time.Now()); e != nil {
			t.Fatal(e)
		}
		got := false
		for _, hint := range f.push.hints(f.ios) {
			got = got || hint.CallID == f.call
		}
		if !got {
			t.Fatal("iPhone lost its ordinary call alert while VoIP is off")
		}
	})
}

func testVoIPKey(t *testing.T) (*ecdsa.PrivateKey, []byte) {
	t.Helper()
	key, e := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	der, e := x509.MarshalPKCS8PrivateKey(key)
	if e != nil {
		t.Fatal(e)
	}
	return key, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})
}

func TestAPNSVoIPSender(t *testing.T) {
	key, _ := testVoIPKey(t)
	type seen struct {
		path   string
		header http.Header
		body   map[string]any
	}
	var mu sync.Mutex
	var requests []seen
	status, reply := 200, ""
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body map[string]any
		_ = json.Unmarshal(raw, &body)
		mu.Lock()
		requests = append(requests, seen{r.URL.Path, r.Header.Clone(), body})
		mu.Unlock()
		w.WriteHeader(status)
		_, _ = w.Write([]byte(reply))
	}))
	defer server.Close()
	sender := newAPNSVoIPSender(key, "KEY123", "TEAM123", "com.example.workspace", map[string]string{"production": server.URL, "sandbox": server.URL + "/sandbox"})
	token := CommunicationVoIPToken{DeviceID: "dev_1", Token: voipToken("ab"), Environment: "production"}
	push := VoIPPush{Type: "ring", CallID: "call_1", CompanyID: "co_1", ConversationID: "cv_1", DeviceID: "dev_1", Kind: "video", CallerName: "Alice", ExpiresAt: time.Now().Add(time.Minute)}
	if e := sender.SendVoIP(t.Context(), token, push); e != nil {
		t.Fatal(e)
	}
	got := requests[0]
	if got.path != "/3/device/"+token.Token || got.header.Get("apns-push-type") != "voip" || got.header.Get("apns-topic") != "com.example.workspace.voip" ||
		got.header.Get("apns-priority") != "10" || got.header.Get("apns-collapse-id") != "call-call_1" || got.header.Get("apns-expiration") != strconv.FormatInt(push.ExpiresAt.Unix(), 10) {
		t.Fatalf("request %+v", got)
	}
	if got.body["type"] != "ring" || got.body["callerName"] != "Alice" || got.body["kind"] != "video" {
		t.Fatalf("body %v", got.body)
	}
	// ES256 provider token signed with the key, issued by the team.
	bearer := strings.TrimPrefix(got.header.Get("Authorization"), "bearer ")
	parts := strings.Split(bearer, ".")
	if len(parts) != 3 {
		t.Fatal(bearer)
	}
	header, _ := base64.RawURLEncoding.DecodeString(parts[0])
	claims, _ := base64.RawURLEncoding.DecodeString(parts[1])
	signature, _ := base64.RawURLEncoding.DecodeString(parts[2])
	hash := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if !ecdsa.Verify(&key.PublicKey, hash[:], new(big.Int).SetBytes(signature[:32]), new(big.Int).SetBytes(signature[32:])) ||
		!bytes.Contains(header, []byte(`"kid":"KEY123"`)) || !bytes.Contains(claims, []byte(`"iss":"TEAM123"`)) {
		t.Fatalf("provider token %s %s", header, claims)
	}
	// The provider token is reused, not re-signed per push.
	if e := sender.SendVoIP(t.Context(), token, push); e != nil {
		t.Fatal(e)
	}
	if requests[1].header.Get("Authorization") != got.header.Get("Authorization") {
		t.Fatal("provider token re-signed per push")
	}
	// Sandbox tokens go to the sandbox endpoint.
	sandbox := token
	sandbox.Environment = "sandbox"
	_ = sender.SendVoIP(t.Context(), sandbox, push)
	if !strings.HasPrefix(requests[2].path, "/sandbox/3/device/") {
		t.Fatal(requests[2].path)
	}
	for _, c := range []struct {
		status int
		reply  string
		want   error
	}{
		{410, `{"reason":"Unregistered"}`, ErrPushDeviceGone},
		{410, `{}`, ErrPushDeviceGone},
		{400, `{"reason":"BadDeviceToken"}`, ErrVoIPBadDeviceToken},
		{400, `{"reason":"DeviceTokenNotForTopic"}`, errVoIPTopicRejected},
		{400, `{"reason":"TopicDisallowed"}`, errVoIPTopicRejected},
		{500, `{"reason":"InternalServerError"}`, nil},
	} {
		status, reply = c.status, c.reply
		e := sender.SendVoIP(t.Context(), token, push)
		if c.want != nil && !errors.Is(e, c.want) {
			t.Fatalf("%d %s: %v", c.status, c.reply, e)
		}
		// Server-side problems are never held against the token.
		if c.want == nil && (e == nil || errors.Is(e, ErrPushDeviceGone) || errors.Is(e, ErrVoIPBadDeviceToken)) {
			t.Fatalf("%d %s: %v", c.status, c.reply, e)
		}
	}
	if !sender.HasVoIPEnvironment("sandbox") || !sender.HasVoIPEnvironment("production") || sender.HasVoIPEnvironment("other") {
		t.Fatal("environments")
	}
	status, reply = 403, `{"reason":"ExpiredProviderToken"}`
	if e := sender.SendVoIP(t.Context(), token, push); e == nil || errors.Is(e, ErrPushDeviceGone) {
		t.Fatal("expired provider token", e)
	}
	if sender.bearer != "" {
		t.Fatal("expired provider token kept")
	}
	before := len(requests)
	if e := sender.SendVoIP(t.Context(), token, VoIPPush{Type: "ring", CallID: "c", ExpiresAt: time.Now().Add(-time.Second)}); !errors.Is(e, ErrPushExpired) {
		t.Fatal("expired ring sent", e)
	}
	bad := token
	bad.Environment = "staging"
	if e := sender.SendVoIP(t.Context(), bad, push); !errors.Is(e, ErrPushDeviceGone) {
		t.Fatal("unknown environment", e)
	}
	bad = token
	bad.Token = "short"
	if e := sender.SendVoIP(t.Context(), bad, push); !errors.Is(e, ErrPushDeviceGone) {
		t.Fatal("malformed token", e)
	}
	if len(requests) != before {
		t.Fatal("invalid pushes reached the provider")
	}
	var unconfigured *APNSVoIPSender
	if e := unconfigured.SendVoIP(t.Context(), token, push); e == nil {
		t.Fatal("unconfigured sender sent")
	}
	if voipCollapseID(strings.Repeat("x", 100)) == "" || len(voipCollapseID(strings.Repeat("x", 100))) > 64 {
		t.Fatal("collapse id too long")
	}
}

func TestVoIPFromEnvironmentFailsClosed(t *testing.T) {
	_, pemKey := testVoIPKey(t)
	file := filepath.Join(t.TempDir(), "key.p8")
	if e := os.WriteFile(file, pemKey, 0o600); e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"APNS_VOIP_ENABLED", "APNS_AUTH_KEY_FILE", "APNS_KEY_ID", "APNS_TEAM_ID", "APNS_BUNDLE_ID"} {
		t.Setenv(name, "")
	}
	if sender, e := voipFromEnvironment(); sender != nil || e != nil {
		t.Fatal("disabled VoIP configured", sender, e)
	}
	t.Setenv("APNS_VOIP_ENABLED", "yes")
	if _, e := voipFromEnvironment(); e == nil {
		t.Fatal("unknown APNS_VOIP_ENABLED accepted")
	}
	t.Setenv("APNS_VOIP_ENABLED", "true")
	if _, e := voipFromEnvironment(); e == nil {
		t.Fatal("enabled without credentials accepted")
	}
	t.Setenv("APNS_AUTH_KEY_FILE", file)
	t.Setenv("APNS_KEY_ID", "KEY123")
	t.Setenv("APNS_TEAM_ID", "TEAM123")
	if _, e := voipFromEnvironment(); e == nil {
		t.Fatal("enabled without a bundle id accepted")
	}
	t.Setenv("APNS_BUNDLE_ID", "com.example.workspace")
	sender, e := voipFromEnvironment()
	if e != nil {
		t.Fatal(e)
	}
	if apns, ok := sender.(*APNSVoIPSender); !ok || apns.topic != "com.example.workspace.voip" || apns.hosts["production"] != "https://api.push.apple.com" || apns.hosts["sandbox"] != "https://api.sandbox.push.apple.com" {
		t.Fatalf("sender %+v", sender)
	}
	if e := os.WriteFile(file, []byte("not a key"), 0o600); e != nil {
		t.Fatal(e)
	}
	if _, e := voipFromEnvironment(); e == nil {
		t.Fatal("invalid key accepted")
	}
}

func TestCallVoIPMigration86DownUp(t *testing.T) {
	for _, name := range []string{"86_call_voip_push.up.sql", "86_call_voip_push.down.sql"} {
		a, e := os.ReadFile("../migrations/" + name)
		if e != nil {
			t.Fatal(e)
		}
		b, e := os.ReadFile("../../encore/api/migrations/" + name)
		if e != nil || !bytes.Equal(a, b) {
			t.Fatal("migration 86 mirror differs", name, e)
		}
	}
	if os.Getenv("TEST_DATABASE_URL") == "" {
		return
	}
	f := newVoIPFixture(t, "dm")
	f.run(t, time.Now())
	down, _ := os.ReadFile("../migrations/86_call_voip_push.down.sql")
	up, _ := os.ReadFile("../migrations/86_call_voip_push.up.sql")
	for _, sql := range []string{string(down), string(up)} {
		if e := f.s.db.Exec(sql).Error; e != nil {
			t.Fatal(e)
		}
	}
	if e := f.s.db.Exec("INSERT INTO communication_voip_tokens(device_id,user_id,session_hash,token,environment,created_at,updated_at) VALUES(?,?,'h','NOT-HEX','production',now(),now())", f.ios, f.member).Error; e == nil {
		t.Fatal("malformed VoIP token accepted")
	}
	if e := f.s.db.Exec("INSERT INTO communication_voip_tokens(device_id,user_id,session_hash,token,environment,status,created_at,updated_at) VALUES(?,?,'h',?,'production','lost',now(),now())", f.ios, f.member, voipToken("77")).Error; e == nil {
		t.Fatal("unknown VoIP token status accepted")
	}
	if e := f.s.db.Exec("INSERT INTO communication_call_voip_pushes(call_id,device_id,company_id,user_id,expires_at,ring_outcome,created_at) VALUES(?,?,?,?,now(),'sent',now())", f.call, f.ios, f.cid, f.member).Error; e == nil {
		t.Fatal("unknown ring outcome accepted")
	}
	financeOK(t, f.s, "PUT", "/api/devices/"+f.ios+"/voip", map[string]any{"token": f.tokens, "environment": "production"}, f.iosC)
	f.run(t, time.Now())
	if len(f.voip.pushes(f.ios)) != 2 {
		t.Fatal("ring after down/up", len(f.voip.pushes(f.ios)))
	}
	for _, sql := range []string{string(down), string(up)} {
		if e := f.s.db.Exec(sql).Error; e != nil {
			t.Fatal(e)
		}
	}
	// Rows written without the fix-round columns (older code paths) default
	// to an active, never-rejected token.
	if e := f.s.db.Exec("INSERT INTO communication_voip_tokens(device_id,user_id,session_hash,token,environment,created_at,updated_at) VALUES(?,?,'h',?,'production',now(),now())", f.ios, f.member, voipToken("78")).Error; e != nil {
		t.Fatal(e)
	}
	if tok := f.tokenRow(t); tok.Status != voipTokenActive || tok.BadTokenCount != 0 {
		t.Fatalf("defaults after down/up/down/up %+v", tok)
	}
}
