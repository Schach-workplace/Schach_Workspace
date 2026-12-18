package platform

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"
)

func mustB64(t *testing.T, v string) []byte {
	t.Helper()
	b, e := decodeBase64URL(v)
	if e != nil {
		t.Fatal(e)
	}
	return b
}

// RFC 8291 section 5 / appendix A: the reference encryption example.
func TestWebPushEncryptionMatchesRFC8291(t *testing.T) {
	asPrivate, e := ecdh.P256().NewPrivateKey(mustB64(t, "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"))
	if e != nil {
		t.Fatal(e)
	}
	if got := base64.RawURLEncoding.EncodeToString(asPrivate.PublicKey().Bytes()); got != "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8" {
		t.Fatalf("as_public %s", got)
	}
	ua := mustB64(t, "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4")
	body, e := encryptWebPush(ua, mustB64(t, "BTBZMqHH6r4Tts7J_aSIgg"), asPrivate, mustB64(t, "DGv6ra1nlYgDCS1FRnbzlw"), []byte("When I grow up, I want to be a watermelon"))
	if e != nil {
		t.Fatal(e)
	}
	want := "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
	if got := base64.RawURLEncoding.EncodeToString(body); got != want {
		t.Fatalf("RFC 8291 example mismatch:\n got %s\nwant %s", got, want)
	}
	// The user agent side decrypts it back.
	uaPrivate, _ := ecdh.P256().NewPrivateKey(mustB64(t, "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"))
	if plain := decryptWebPushForTest(t, uaPrivate, mustB64(t, "BTBZMqHH6r4Tts7J_aSIgg"), body); string(plain) != "When I grow up, I want to be a watermelon" {
		t.Fatalf("decrypted %q", plain)
	}
}

// decryptWebPushForTest is the user agent side of RFC 8291 (one record).
func decryptWebPushForTest(t *testing.T, uaPrivate *ecdh.PrivateKey, auth, body []byte) []byte {
	t.Helper()
	salt, rs, idlen := body[:16], binary.BigEndian.Uint32(body[16:20]), int(body[20])
	if rs != webPushRecordSize || idlen != 65 {
		t.Fatalf("header rs=%d idlen=%d", rs, idlen)
	}
	asPublicBytes := body[21 : 21+idlen]
	asPublic, e := ecdh.P256().NewPublicKey(asPublicBytes)
	if e != nil {
		t.Fatal(e)
	}
	secret, _ := uaPrivate.ECDH(asPublic)
	prkKey, _ := hkdf.Extract(sha256.New, secret, auth)
	ikm, _ := hkdf.Expand(sha256.New, prkKey, "WebPush: info\x00"+string(uaPrivate.PublicKey().Bytes())+string(asPublicBytes), 32)
	prk, _ := hkdf.Extract(sha256.New, ikm, salt)
	cek, _ := hkdf.Expand(sha256.New, prk, "Content-Encoding: aes128gcm\x00", 16)
	nonce, _ := hkdf.Expand(sha256.New, prk, "Content-Encoding: nonce\x00", 12)
	block, _ := aes.NewCipher(cek)
	gcm, _ := cipher.NewGCM(block)
	plain, e := gcm.Open(nil, nonce, body[21+idlen:], nil)
	if e != nil {
		t.Fatal(e)
	}
	if plain[len(plain)-1] != 2 {
		t.Fatal("missing last-record delimiter")
	}
	return plain[:len(plain)-1]
}

// testVAPID returns a fresh base64url VAPID key pair (never a committed key).
func testVAPID(t *testing.T) (string, string) {
	t.Helper()
	key, e := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	public, _ := key.PublicKey.Bytes()
	private, _ := key.Bytes()
	return base64.RawURLEncoding.EncodeToString(public), base64.RawURLEncoding.EncodeToString(private)
}

func TestWebPushConfigurationIsValidated(t *testing.T) {
	public, private := testVAPID(t)
	otherPublic, _ := testVAPID(t)
	for name, env := range map[string][3]string{
		"partial":     {public, "", "mailto:ops@example.com"},
		"mismatch":    {otherPublic, private, "mailto:ops@example.com"},
		"bad subject": {public, private, "ops@example.com"},
		"bad key":     {"short", private, "mailto:ops@example.com"},
	} {
		t.Setenv("WEB_PUSH_VAPID_PUBLIC_KEY", env[0])
		t.Setenv("WEB_PUSH_VAPID_PRIVATE_KEY", env[1])
		t.Setenv("WEB_PUSH_SUBJECT", env[2])
		if p, e := webPushFromEnvironment(); e == nil || p != nil {
			t.Fatalf("%s: accepted invalid configuration", name)
		}
	}
	for _, key := range []string{"WEB_PUSH_VAPID_PUBLIC_KEY", "WEB_PUSH_VAPID_PRIVATE_KEY", "WEB_PUSH_SUBJECT"} {
		t.Setenv(key, "")
	}
	if p, e := webPushFromEnvironment(); e != nil || p != nil {
		t.Fatal("unset configuration must disable Web Push without an error", e)
	}
	t.Setenv("WEB_PUSH_VAPID_PUBLIC_KEY", public)
	t.Setenv("WEB_PUSH_VAPID_PRIVATE_KEY", private)
	t.Setenv("WEB_PUSH_SUBJECT", "mailto:ops@example.com")
	p, e := webPushFromEnvironment()
	if e != nil || p == nil || p.PublicKey() != public {
		t.Fatal("valid configuration", e)
	}
	for raw, allowed := range map[string]bool{
		"https://fcm.googleapis.com/fcm/send/abc":            true,
		"https://updates.push.services.mozilla.com/wpush/v2": true,
		"https://web.push.apple.com/QG":                      true,
		"https://wns2-by3p.notify.windows.com/w/?token=x":    true,
		"http://fcm.googleapis.com/fcm/send/abc":             false,
		"https://fcm.googleapis.com:8443/x":                  false,
		"https://evil.example.com/fcm.googleapis.com":        false,
		"https://fcm.googleapis.com.evil.example/x":          false,
		"https://user@fcm.googleapis.com/x":                  false,
		"https://169.254.169.254/latest":                     false,
	} {
		u, _ := url.Parse(raw)
		if defaultWebPushEndpoint(u) != allowed {
			t.Errorf("%s allowed=%v", raw, !allowed)
		}
	}
}

func TestWebPushReadinessAndConfigEndpoint(t *testing.T) {
	s, _ := testServer(t)
	c := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, c)
	if got := financeOK(t, s, "GET", "/api/communication/web-push", nil, c); got["enabled"] != false || got["reason"] != readinessNotConfigured || got["publicKey"] != nil {
		t.Fatalf("disabled config %v", got)
	}
	features := financeOK(t, s, "GET", "/api/companies/"+cid+"/communication/readiness", nil, c)["features"].(map[string]any)
	if web := features["webPush"].(map[string]any); web["available"] != false || web["reason"] != readinessNotConfigured {
		t.Fatalf("readiness %v", web)
	}
	if st, _, _ := req(t, s, "GET", "/api/communication/web-push", nil, nil); st != 401 {
		t.Fatal("anonymous web push config", st)
	}
	public, private := testVAPID(t)
	s.opts.WebPush, _ = newWebPushProvider(public, private, "mailto:ops@example.com")
	s.readinessMu.Lock()
	s.readinessCache = nil
	s.readinessMu.Unlock()
	if got := financeOK(t, s, "GET", "/api/communication/web-push", nil, c); got["enabled"] != true || got["publicKey"] != public {
		t.Fatalf("enabled config %v", got)
	}
}

// fakePushService is a browser push service: it records each request and
// decrypts the body with the subscriber's private key.
type fakePushService struct {
	server   *httptest.Server
	uaKey    *ecdh.PrivateKey
	auth     []byte
	status   int
	mu       sync.Mutex
	payloads []map[string]any
	headers  []http.Header
}

func newFakePushService(t *testing.T) *fakePushService {
	t.Helper()
	f := &fakePushService{status: 201, auth: make([]byte, 16)}
	f.uaKey, _ = ecdh.P256().GenerateKey(rand.Reader)
	_, _ = rand.Read(f.auth)
	f.server = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		plain := decryptWebPushForTest(t, f.uaKey, f.auth, body)
		payload := map[string]any{}
		if e := json.Unmarshal(plain, &payload); e != nil {
			t.Errorf("payload is not JSON: %v", e)
		}
		f.mu.Lock()
		f.payloads = append(f.payloads, payload)
		f.headers = append(f.headers, r.Header.Clone())
		status := f.status
		f.mu.Unlock()
		w.WriteHeader(status)
	}))
	t.Cleanup(f.server.Close)
	return f
}

func (f *fakePushService) subscription() string {
	b, _ := json.Marshal(map[string]any{"endpoint": f.server.URL + "/push/abc", "keys": map[string]string{
		"p256dh": base64.RawURLEncoding.EncodeToString(f.uaKey.PublicKey().Bytes()),
		"auth":   base64.RawURLEncoding.EncodeToString(f.auth),
	}})
	return string(b)
}

// verifyVAPID checks the VAPID JWT signature and claims of one request.
func verifyVAPID(t *testing.T, header http.Header, public string, audience string) {
	t.Helper()
	value := header.Get("Authorization")
	if !strings.HasPrefix(value, "vapid t=") || !strings.HasSuffix(value, ", k="+public) {
		t.Fatalf("authorization %q", value)
	}
	jwt := strings.TrimSuffix(strings.TrimPrefix(value, "vapid t="), ", k="+public)
	parts := strings.Split(jwt, ".")
	if len(parts) != 3 {
		t.Fatal("jwt shape")
	}
	claims := map[string]any{}
	raw, _ := base64.RawURLEncoding.DecodeString(parts[1])
	_ = json.Unmarshal(raw, &claims)
	if claims["aud"] != audience || claims["sub"] != "mailto:ops@example.com" || claims["exp"].(float64) < float64(time.Now().Unix()) {
		t.Fatalf("claims %v", claims)
	}
	sig, _ := base64.RawURLEncoding.DecodeString(parts[2])
	keyBytes, _ := base64.RawURLEncoding.DecodeString(public)
	key, e := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), keyBytes)
	if e != nil {
		t.Fatal(e)
	}
	hash := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if !ecdsa.Verify(key, hash[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
		t.Fatal("VAPID signature does not verify")
	}
}

// T026.02 end to end: a browser registers its subscription, a message is
// sent, the push service receives an encrypted body with identifiers and fixed
// copy only; a 410 retires the subscription.
func TestWebPushDeliversOpaqueEncryptedHints(t *testing.T) {
	s, owner, cid, ownerID, memberID, member := conversationFixture(t)
	room := newConversation(t, s, owner, cid, []string{ownerID, memberID}, "group")
	service := newFakePushService(t)
	public, private := testVAPID(t)
	provider, e := newWebPushProvider(public, private, "mailto:ops@example.com")
	if e != nil {
		t.Fatal(e)
	}
	provider.client = service.server.Client()
	serviceHost, _ := url.Parse(service.server.URL)
	provider.allowEndpoint = func(u *url.URL) bool { return u.Scheme == "https" && u.Host == serviceHost.Host }

	register := map[string]any{"platform": "web", "name": "Browser", "pushProvider": "webpush", "pushToken": service.subscription()}
	if st, b, _ := req(t, s, "POST", "/api/devices", register, member); st != 503 {
		t.Fatalf("registration without Web Push configured: %d %v", st, b)
	}
	s.opts.WebPush = provider
	bad := map[string]any{"platform": "web", "name": "Browser", "pushProvider": "webpush", "pushToken": `{"endpoint":"https://evil.example/x","keys":{"p256dh":"x","auth":"y"}}`}
	if st, _, _ := req(t, s, "POST", "/api/devices", bad, member); st != 422 {
		t.Fatal("foreign push endpoint accepted", st)
	}
	if st, _, _ := req(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "x", "pushProvider": "webpush", "pushToken": service.subscription()}, member); st != 422 {
		t.Fatal("web push on a native platform accepted", st)
	}
	device := financeOK(t, s, "POST", "/api/devices", register, member)["id"].(string)
	var stored CommunicationDevice
	s.db.First(&stored, "id=?", device)
	if stored.PushProvider != "webpush" || !strings.Contains(stored.PushToken, `"endpoint"`) {
		t.Fatalf("stored registration %+v", stored.PushProvider)
	}
	sendMessage(t, s, owner, cid, room, "web-1", "Private zirconledger text")
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	if n, e := s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil || n != 1 {
		t.Fatal(n, e)
	}
	if len(service.payloads) != 1 {
		t.Fatalf("push service received %d", len(service.payloads))
	}
	payload := service.payloads[0]
	if payload["companyId"] != cid || payload["conversationId"] != room || payload["deviceId"] != device || payload["title"] != "New chat message" || payload["badge"] != float64(1) {
		t.Fatalf("payload %v", payload)
	}
	raw, _ := json.Marshal(payload)
	if bytes.Contains(raw, []byte("zirconledger")) {
		t.Fatal("message content reached the push service")
	}
	h := service.headers[0]
	if h.Get("Content-Encoding") != "aes128gcm" || h.Get("TTL") != "60" || len(h.Get("Topic")) != 32 || h.Get("Urgency") != "normal" {
		t.Fatalf("headers %v", h)
	}
	verifyVAPID(t, h, public, service.server.URL)
	var row CommunicationPush
	s.db.First(&row, "device_id=?", device)
	if row.Outcome != pushOutcomeAccepted || row.AcceptedAt == nil || row.DisplayedAt != nil {
		t.Fatalf("a 201 must record acceptance only: %+v", row)
	}

	// The service reports the subscription expired: it is retired.
	service.status = http.StatusGone
	sendMessage(t, s, owner, cid, room, "web-2", "Second")
	s.RunCommunicationOutbox(t.Context(), 100)
	if n, e := s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil || n != 0 {
		t.Fatal(n, e)
	}
	s.db.First(&stored, "id=?", device)
	if stored.PushToken != "" {
		t.Fatal("expired subscription not retired")
	}
}

// Inbox attention updates use the same browser provider as chat messages.
// Exercise a real task assignment through the attention delivery worker and
// decrypt the actual request sent to a local test push service.
func TestWebPushDeliversInboxAttention(t *testing.T) {
	s, founder, cid, _, memberID, member := conversationFixture(t)
	service := newFakePushService(t)
	public, private := testVAPID(t)
	provider, err := newWebPushProvider(public, private, "mailto:ops@example.com")
	if err != nil {
		t.Fatal(err)
	}
	provider.client = service.server.Client()
	serviceHost, _ := url.Parse(service.server.URL)
	provider.allowEndpoint = func(u *url.URL) bool { return u.Scheme == "https" && u.Host == serviceHost.Host }
	s.opts.WebPush = provider
	device := financeOK(t, s, "POST", "/api/devices", map[string]any{
		"platform": "web", "name": "Browser", "pushProvider": "webpush", "pushToken": service.subscription(),
	}, member)["id"].(string)
	task := createTask(t, s, founder, cid, taskBody(memberID))
	now := time.Now().UTC()
	deliverAttention(t, s, now)
	if n := runAttentionPush(t, s, now); n != 1 {
		t.Fatalf("browser Inbox pushes: %d", n)
	}
	if len(service.payloads) != 1 {
		t.Fatalf("push requests: %d", len(service.payloads))
	}
	payload := service.payloads[0]
	var item AttentionItem
	if err := s.db.Where("company_id=? AND recipient_id=? AND source_kind=? AND source_id=?", cid, memberID, "task", task).First(&item).Error; err != nil {
		t.Fatal(err)
	}
	if payload["title"] != "Task assigned" || payload["companyId"] != cid || payload["attentionId"] != item.ID || payload["deviceId"] != device || payload["conversationId"] != nil {
		t.Fatalf("unexpected Inbox push payload: %v", payload)
	}
	if n := runAttentionPush(t, s, now.Add(time.Minute)); n != 0 {
		t.Fatalf("duplicate browser Inbox push: %d", n)
	}
}
