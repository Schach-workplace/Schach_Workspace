package platform

import (
	"bytes"
	"context"
	"encoding/hex"
	"fmt"
	"io"
	"log"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"
)

// T018.04: credentials never appear in logs, stored records (audit and
// otherwise), error bodies or client-visible diagnostics. The test drives
// every credential through its success and failure paths, then scans:
//   - everything written through slog and the standard logger;
//   - every response body of an error, diagnostic or listing request;
//   - every frame of the v2 gateway and v1 stream;
//   - every column of every table, except the columns whose job is to hold
//     a credential: communication_devices.push_token (the scan's control)
//     and email_outbox.body (an invitation or reset mail must carry its
//     link until it is sent; purging sent bodies is a recorded follow-up).
//
// Each credential is matched whole, URL-encoded, and by a 16-character
// prefix (of the random part: for dotted tokens such as JWTs and replay
// cursors, the last segment), so a truncated or escaped copy is caught too.
//
// Responses that exist to hand a credential to its owner (the call token
// response, the sync page that issues a replay cursor, the MFA setup and
// confirm answers, the login cookie) are not scanned: the credential is
// their payload.

type lockedLog struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (l *lockedLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

func (l *lockedLog) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.String()
}

// leakyPush is a provider that fails with an error quoting the device's push
// token, as real providers do for rejected registrations.
type leakyPush struct{}

func (leakyPush) Send(_ context.Context, d CommunicationDevice, _ PushHint) error {
	return fmt.Errorf("provider rejected registration %s", d.PushToken)
}

func rawRequest(t *testing.T, s *Server, method, path string, body io.Reader, headers map[string]string, cookie *http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(method, path, body)
	for k, v := range headers {
		r.Header.Set(k, v)
	}
	if cookie != nil {
		r.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	return w
}

func TestCredentialsNeverReachLogsRecordsOrErrorBodies(t *testing.T) {
	logs := &lockedLog{}
	previous, previousStd := slog.Default(), log.Writer()
	slog.SetDefault(slog.New(slog.NewJSONHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	log.SetOutput(logs)
	t.Cleanup(func() {
		slog.SetDefault(previous)
		log.SetOutput(previousStd)
	})

	f := newMatrixFixture(t, "member", false)
	s, root := f.s, "/api/companies/"+f.cid
	visible := map[string]string{} // client-visible bodies by probe name
	see := func(name string, w *httptest.ResponseRecorder) { visible[name] = w.Body.String() }
	json := map[string]string{"Content-Type": "application/json"}

	// Session tokens: wrong password, a forged bearer, a revoked cookie.
	see("login_wrong_password", rawRequest(t, s, "POST", "/api/auth/login", strings.NewReader(`{"email":"actor@example.com","password":"not-the-password-2026"}`), json, nil))
	forged := strings.Repeat("f", 64)
	see("forged_bearer", rawRequest(t, s, "GET", "/api/auth/session", nil, map[string]string{"Authorization": "Bearer " + forged}, nil))
	see("forged_cookie", rawRequest(t, s, "GET", root+"/conversations", nil, nil, &http.Cookie{Name: cookieName, Value: forged}))

	// Replay cursors: tampered, foreign user, foreign company.
	see("cursor_tampered", rawRequest(t, s, "GET", root+"/conversations/"+f.target+"/sync?cursor="+url.QueryEscape(f.cursor+"A"), nil, nil, f.actorC))
	see("cursor_other_user", rawRequest(t, s, "GET", root+"/conversations/"+f.target+"/sync?cursor="+url.QueryEscape(f.cursor), nil, nil, f.peerC))
	see("cursor_batch_other_user", rawRequest(t, s, "POST", root+"/connect/v2/sync/batch", strings.NewReader(`{"rooms":[{"id":"`+f.target+`","cursor":"`+f.cursor+`"}]}`), json, f.peerC))

	// LiveKit grants: the transport gateway with a foreign origin, the wrong
	// call, a tampered token, and through to the provider; the webhook with a
	// participant token instead of a provider signature.
	transport := root + "/calls/" + f.call + "/transport/rtc?access_token="
	see("gateway_foreign_origin", rawRequest(t, s, "GET", transport+url.QueryEscape(f.token), nil, map[string]string{"Origin": "https://evil.example"}, f.actorC))
	see("gateway_tampered_token", rawRequest(t, s, "GET", transport+url.QueryEscape(f.token+"x"), nil, nil, f.actorC))
	see("gateway_wrong_call", rawRequest(t, s, "GET", root+"/calls/call_missing/transport/rtc?access_token="+url.QueryEscape(f.token), nil, nil, f.actorC))
	// Authorized: proxied to the provider, which cuts the body short, so the
	// reverse proxy logs through callProxyLog. Then an unreachable provider
	// (the proxy's error handler).
	see("gateway_proxied", rawRequest(t, s, "GET", transport+url.QueryEscape(f.token), nil, nil, f.actorC))
	if f.lk.transports.Load() == 0 {
		t.Fatal("the transport request never reached the provider")
	}
	providerURL := s.opts.LiveKitURL
	s.opts.LiveKitURL = "http://127.0.0.1:1"
	see("gateway_unreachable", rawRequest(t, s, "GET", transport+url.QueryEscape(f.token), nil, nil, f.actorC))
	s.opts.LiveKitURL = providerURL
	see("webhook_participant_token", rawRequest(t, s, "POST", liveKitWebhookPath, strings.NewReader(`{"event":"room_finished"}`), map[string]string{"Authorization": f.token, "Content-Type": "application/webhook+json"}, nil))

	// Push tokens: registration and listing never echo them.
	see("device_register", rawRequest(t, s, "POST", "/api/devices", strings.NewReader(`{"platform":"ios","name":"Second","pushProvider":"apns","pushToken":"matrix-actor-second-push"}`), json, f.actorC))
	see("device_list", rawRequest(t, s, "GET", "/api/devices", nil, nil, f.actorC))

	// Media: no signed URLs exist; downloads need the session. Failures.
	see("media_no_session", rawRequest(t, s, "GET", root+"/conversations/"+f.target+"/media/"+f.mediaID+"/download", nil, nil, nil))
	see("media_foreign", rawRequest(t, s, "GET", root+"/conversations/"+f.target+"/media/"+f.mediaID+"/download", nil, nil, f.eveC))

	// Provider failures: the push provider quotes the token in its error;
	// the LiveKit fake echoes the admin bearer in its 500 body.
	s.opts.PushSender = leakyPush{}
	sendMessage(t, s, f.ownerC, f.cid, f.target, "redaction-push", "Push me")
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	for i := 0; i < 12; i++ { // through every retry to the dead letter
		_, _ = s.RunCommunicationPush(t.Context(), time.Now().Add(time.Duration(i)*time.Hour))
	}
	f.lk.fail.Store(true)
	f.setRoomMember(false) // queues RemoveParticipant for the actor's grant
	for i := 0; i < 3; i++ {
		_, _ = s.RunCallCleanup(t.Context())
		s.db.Model(&CommunicationCallJob{}).Where("done=?", false).Update("lease_until", nil)
	}
	_, _ = s.RunCallOccupancy(t.Context(), time.Now())

	// Logout: the old cookie and the live sockets.
	financeOK(t, s, "POST", "/api/auth/logout", nil, f.actorC)
	see("revoked_cookie", rawRequest(t, s, "GET", root+"/conversations", nil, nil, f.actorC))
	f.v2.waitClosed(3 * time.Second)

	// Operator and company diagnostics.
	see("worker_dead_letters", rawRequest(t, s, "GET", "/api/platform/worker-dead-letters", nil, nil, f.ownerC))
	see("realtime_gateway_admin", rawRequest(t, s, "GET", "/api/platform/realtime-gateway", nil, nil, f.ownerC))
	see("communication_readiness", rawRequest(t, s, "GET", root+"/communication/readiness", nil, nil, f.ownerC))
	if e := s.logCommunicationBacklog(t.Context()); e != nil {
		t.Fatal(e)
	}
	s.logRealtimeStats()

	// Account credentials: an MFA secret and recovery codes (the peer), a
	// password-reset token (Eve) and an invitation token, each through its
	// failure paths.
	mailer := &captureMailer{}
	s.opts.Mailer, s.opts.PublicBaseURL = mailer, "https://work.example.test"
	s.opts.MFAEncryptionKey = []byte("0123456789abcdef0123456789abcdef")
	setup := financeOK(t, s, "POST", "/api/auth/mfa/setup", map[string]any{"password": strongPassword}, f.peerC)
	mfaSecret := setup["secret"].(string)
	decoded, e := mfaSecretEncoding.DecodeString(mfaSecret)
	if e != nil {
		t.Fatal(e)
	}
	counter := time.Now().Unix() / 30
	confirmed := financeOK(t, s, "POST", "/api/auth/mfa/confirm", map[string]any{"code": totpCode(decoded, counter-1, 6)}, f.peerC)
	recovery := []string{}
	for _, code := range confirmed["recoveryCodes"].([]any) {
		recovery = append(recovery, code.(string))
	}
	see("mfa_wrong_code", rawRequest(t, s, "POST", "/api/auth/login", strings.NewReader(`{"email":"peer@example.com","password":"`+strongPassword+`","code":"000000"}`), json, nil))
	see("mfa_wrong_recovery", rawRequest(t, s, "POST", "/api/auth/login", strings.NewReader(`{"email":"peer@example.com","password":"`+strongPassword+`","recoveryCode":"`+recovery[0]+`x"}`), json, nil))
	see("mfa_recovery_login", rawRequest(t, s, "POST", "/api/auth/login", strings.NewReader(`{"email":"peer@example.com","password":"`+strongPassword+`","recoveryCode":"`+recovery[1]+`"}`), json, nil))
	see("mfa_recovery_replay", rawRequest(t, s, "POST", "/api/auth/login", strings.NewReader(`{"email":"peer@example.com","password":"`+strongPassword+`","recoveryCode":"`+recovery[1]+`"}`), json, nil))
	if st, _, w := req(t, s, "POST", "/api/auth/password-reset/request", map[string]any{"email": "eve@example.com"}, nil); st != 202 {
		t.Fatal(st, w.Body.String())
	}
	resetToken := deliveredToken(t, s, mailer)
	see("reset_weak_password", rawRequest(t, s, "POST", "/api/auth/password-reset/confirm", strings.NewReader(`{"token":"`+resetToken+`","password":"short"}`), json, nil))
	see("reset_tampered", rawRequest(t, s, "POST", "/api/auth/password-reset/confirm", strings.NewReader(`{"token":"`+resetToken+`0","password":"`+strongPassword+`"}`), json, nil))
	if st, _, w := req(t, s, "POST", root+"/invitations", map[string]any{"email": "invitee@example.com", "role": "member"}, f.ownerC); st != 200 && st != 201 {
		t.Fatal(st, w.Body.String())
	}
	if _, e := s.RunEmailOutbox(t.Context(), 20); e != nil {
		t.Fatal(e)
	}
	mailer.mu.Lock()
	invite := invitationLinkPattern.FindStringSubmatch(mailer.sent[len(mailer.sent)-1].Body)
	mailer.mu.Unlock()
	if invite == nil {
		t.Fatal("no invitation link")
	}
	inviteToken := invite[1]
	see("invite_preview", rawRequest(t, s, "POST", "/api/invitations/preview", strings.NewReader(`{"token":"`+inviteToken+`"}`), json, nil))
	see("invite_join_weak", rawRequest(t, s, "POST", "/api/invitations/join", strings.NewReader(`{"token":"`+inviteToken+`","name":"Invitee","password":"short"}`), json, nil))
	see("invite_tampered", rawRequest(t, s, "POST", "/api/invitations/preview", strings.NewReader(`{"token":"`+inviteToken+`0"}`), json, nil))
	see("invitation_list", rawRequest(t, s, "GET", root+"/invitations", nil, nil, f.ownerC))
	// T020: a room invitation token (the actor was removed above). Its create
	// response is the token's hand-over and is not scanned; everything else is.
	actorAgain := login(t, s, "actor@example.com")
	roomInvite := financeOK(t, s, "POST", root+"/conversations/"+f.target+"/invitations", map[string]any{"userId": f.actor}, f.ownerC)["token"].(string)
	accept := root + "/connect/v2/room-invitations/accept"
	see("room_invite_wrong_user", rawRequest(t, s, "POST", accept, strings.NewReader(`{"token":"`+roomInvite+`"}`), json, f.peerC))
	see("room_invite_tampered", rawRequest(t, s, "POST", accept, strings.NewReader(`{"token":"`+roomInvite+`0"}`), json, actorAgain))
	see("room_invite_other_company", rawRequest(t, s, "POST", "/api/companies/"+f.otherCID+"/connect/v2/room-invitations/accept", strings.NewReader(`{"token":"`+roomInvite+`"}`), json, f.eveC))
	see("room_invite_list", rawRequest(t, s, "GET", root+"/conversations/"+f.target+"/invitations", nil, nil, f.ownerC))
	see("room_invite_mine", rawRequest(t, s, "GET", root+"/connect/v2/room-invitations", nil, nil, actorAgain))
	see("room_invite_accept", rawRequest(t, s, "POST", accept, strings.NewReader(`{"token":"`+roomInvite+`"}`), json, actorAgain))
	see("room_invite_replay", rawRequest(t, s, "POST", accept, strings.NewReader(`{"token":"`+roomInvite+`"}`), json, actorAgain))
	if !strings.Contains(visible["room_invite_replay"], "invitation_unavailable") {
		t.Fatalf("room invitation replay: %s", visible["room_invite_replay"])
	}
	time.Sleep(200 * time.Millisecond) // let background log lines land

	// The credentials, whole and by JWT signature (a partial log would
	// usually keep the last segment).
	secrets := map[string]string{
		"actor session token": f.actorC.Value, "owner session token": f.ownerC.Value,
		"peer session token": f.peerC.Value, "eve session token": f.eveC.Value,
		"password": "A-strong-password!2026", "forged bearer": forged,
		"participant JWT": f.token, "LiveKit API secret": testLiveKitSecret,
		"replay cursor": f.cursor, "replay cursor key": hex.EncodeToString(s.replayKey),
		"actor push token": "matrix-actor-push", "eve push token": "matrix-eve-push",
		"second push token": "matrix-actor-second-push",
	}
	if parts := strings.Split(f.token, "."); len(parts) == 3 {
		secrets["participant JWT signature"] = parts[2]
	}
	secrets["MFA secret"], secrets["reset token"], secrets["invitation token"] = mfaSecret, resetToken, inviteToken
	secrets["room invitation token"] = roomInvite
	secrets["room invitation token (random part)"] = strings.TrimPrefix(roomInvite, "cri_")
	for i, code := range recovery {
		secrets[fmt.Sprint("recovery code ", i)] = code
	}
	f.lk.mu.Lock()
	for i, bearer := range f.lk.bearers {
		secrets[fmt.Sprint("provider admin JWT ", i)] = bearer
	}
	f.lk.mu.Unlock()
	if len(f.lk.bearers) == 0 {
		t.Fatal("the provider was never called; the scenario did not exercise admin tokens")
	}
	// Variants: whole, URL-encoded, and a 16-character prefix of the random
	// part (the last segment of a dotted token, whose header or claims
	// prefix is shared by every token of its kind).
	variants := map[string]map[string]bool{}
	for name, secret := range secrets {
		if secret == "" {
			continue
		}
		set := map[string]bool{secret: true, url.QueryEscape(secret): true, url.PathEscape(secret): true}
		random := secret
		if parts := strings.Split(secret, "."); len(parts) > 1 {
			random = parts[len(parts)-1]
		}
		if len(random) > 16 {
			set[random[:16]] = true
		}
		variants[name] = set
	}
	scan := func(where, text string) {
		t.Helper()
		for name, set := range variants {
			for variant := range set {
				if strings.Contains(text, variant) {
					t.Errorf("%s contains the %s (%d of %d characters)", where, name, len(variant), len(secrets[name]))
					break
				}
			}
		}
	}
	logged := logs.String()
	for _, line := range []string{"communication push intent dead-lettered", "communication worker backlog", "call transport proxy error"} {
		if !strings.Contains(logged, line) {
			t.Fatalf("expected log line %q was not captured:\n%s", line, logged)
		}
	}
	scan("the log", logged)
	for name, body := range visible {
		scan("response "+name, body)
	}
	for _, c := range []*v2Client{f.v2, f.v1} {
		for _, frame := range c.raw() {
			scan("socket frame", frame)
		}
	}
	tables, e := s.db.Migrator().GetTables()
	if e != nil {
		t.Fatal(e)
	}
	scanned, control := 0, 0
	for _, table := range tables {
		var rows []map[string]any
		if e := s.db.Table(table).Find(&rows).Error; e != nil {
			t.Fatalf("read %s: %v", table, e)
		}
		for _, row := range rows {
			for column, value := range row {
				if table == "email_outbox" && column == "body" {
					// Mail bodies carry their link until sent (see above).
					continue
				}
				if table == "communication_devices" && column == "push_token" {
					// The one column whose job is to hold the push token. It
					// is the scan's control: the dump must see it there.
					if fmt.Sprint(value) == "matrix-eve-push" {
						control++
					}
					continue
				}
				text := fmt.Sprint(value)
				if b, ok := value.([]byte); ok {
					text = string(b)
				}
				scan("table "+table+"."+column, text)
				scanned++
			}
		}
	}
	if control != 1 {
		t.Fatalf("table scan control: the stored push token was seen %d times, want 1", control)
	}
	t.Logf("scanned %d log bytes, %d responses, %d values in %d tables against %d credentials", len(logged), len(visible), scanned, len(tables), len(secrets))
	// The provider failure paths really ran.
	var job CommunicationCallJob
	if e := s.db.First(&job, "operation=? AND done=?", "RemoveParticipant", false).Error; e != nil || job.LastError == "" {
		t.Errorf("provider failure not recorded: %+v %v", job, e)
	}
	var push CommunicationPush
	if e := s.db.First(&push, "device_id=? AND last_error<>?", f.pushDevice, "").Error; e != nil {
		t.Errorf("push failure not recorded: %+v %v", push, e)
	}
}
