package platform

import (
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"fmt"
	"strconv"
	"strings"
	"testing"
	"time"
)

const testTURNSecret = "turn-shared-secret-of-at-least-32-characters"

// T029.01: the ICE route configuration comes from the environment only and a
// bad value refuses to start (fail closed) without echoing the secret.
func TestCallRTCConfigFromEnvironment(t *testing.T) {
	clear := func(t *testing.T) {
		for _, name := range []string{"CALL_TURN_URLS", "CALL_TURN_SHARED_SECRET", "CALL_TURN_CREDENTIAL_TTL_SECONDS", "CALL_STUN_URLS", "CALL_ICE_TRANSPORT_POLICY"} {
			t.Setenv(name, "")
		}
	}
	t.Run("unset keeps the provider's own ICE servers", func(t *testing.T) {
		clear(t)
		var o Options
		if e := configureCallRTC(&o); e != nil {
			t.Fatal(e)
		}
		if o.CallRTC.configured() || o.CallRTC.RelayOnly || len(o.CallRTC.STUNURLs) != 0 {
			t.Fatalf("%+v", o.CallRTC)
		}
	})
	t.Run("valid relay configuration", func(t *testing.T) {
		clear(t)
		t.Setenv("CALL_TURN_URLS", " turn:turn.example.test:3478?transport=udp, turns:turn.example.test:443?transport=tcp ")
		t.Setenv("CALL_TURN_SHARED_SECRET", testTURNSecret)
		t.Setenv("CALL_TURN_CREDENTIAL_TTL_SECONDS", "900")
		t.Setenv("CALL_STUN_URLS", "stun:turn.example.test:3478")
		t.Setenv("CALL_ICE_TRANSPORT_POLICY", "relay")
		var o Options
		if e := configureCallRTC(&o); e != nil {
			t.Fatal(e)
		}
		got := o.CallRTC
		if len(got.TURNURLs) != 2 || got.TURNURLs[1] != "turns:turn.example.test:443?transport=tcp" || got.TURNCredentialTTL != 15*time.Minute || !got.RelayOnly || len(got.STUNURLs) != 1 {
			t.Fatalf("%+v", got)
		}
	})
	t.Run("default lifetime", func(t *testing.T) {
		clear(t)
		t.Setenv("CALL_TURN_URLS", "turns:turn.example.test:443")
		t.Setenv("CALL_TURN_SHARED_SECRET", testTURNSecret)
		var o Options
		if e := configureCallRTC(&o); e != nil || o.CallRTC.TURNCredentialTTL != defaultTURNCredentialTTL {
			t.Fatal(e, o.CallRTC.TURNCredentialTTL)
		}
	})
	bad := []struct {
		name string
		env  map[string]string
		prod bool
	}{
		{"urls without secret", map[string]string{"CALL_TURN_URLS": "turns:turn.example.test:443"}, false},
		{"secret without urls", map[string]string{"CALL_TURN_SHARED_SECRET": testTURNSecret}, false},
		{"short secret", map[string]string{"CALL_TURN_URLS": "turns:turn.example.test:443", "CALL_TURN_SHARED_SECRET": "short"}, false},
		{"udp only (no route through firewalls)", map[string]string{"CALL_TURN_URLS": "turn:turn.example.test:3478?transport=udp", "CALL_TURN_SHARED_SECRET": testTURNSecret}, false},
		{"production without TLS relay", map[string]string{"CALL_TURN_URLS": "turn:turn.example.test:3478?transport=tcp", "CALL_TURN_SHARED_SECRET": testTURNSecret}, true},
		{"credentials in url", map[string]string{"CALL_TURN_URLS": "turns:user:pass@turn.example.test:443", "CALL_TURN_SHARED_SECRET": testTURNSecret}, false},
		{"wrong scheme", map[string]string{"CALL_TURN_URLS": "https://turn.example.test", "CALL_TURN_SHARED_SECRET": testTURNSecret}, false},
		{"tls over udp", map[string]string{"CALL_TURN_URLS": "turns:turn.example.test:443?transport=udp", "CALL_TURN_SHARED_SECRET": testTURNSecret}, false},
		{"bad port", map[string]string{"CALL_TURN_URLS": "turns:turn.example.test:99999", "CALL_TURN_SHARED_SECRET": testTURNSecret}, false},
		{"unknown query", map[string]string{"CALL_TURN_URLS": "turns:turn.example.test:443?x=1", "CALL_TURN_SHARED_SECRET": testTURNSecret}, false},
		{"stun as turn", map[string]string{"CALL_TURN_URLS": "stun:turn.example.test:3478", "CALL_TURN_SHARED_SECRET": testTURNSecret}, false},
		{"turn as stun", map[string]string{"CALL_STUN_URLS": "turn:turn.example.test:3478"}, false},
		{"ttl too short", map[string]string{"CALL_TURN_URLS": "turns:turn.example.test:443", "CALL_TURN_SHARED_SECRET": testTURNSecret, "CALL_TURN_CREDENTIAL_TTL_SECONDS": "30"}, false},
		{"ttl too long", map[string]string{"CALL_TURN_URLS": "turns:turn.example.test:443", "CALL_TURN_SHARED_SECRET": testTURNSecret, "CALL_TURN_CREDENTIAL_TTL_SECONDS": "86400"}, false},
		{"relay policy without relay", map[string]string{"CALL_ICE_TRANSPORT_POLICY": "relay"}, false},
		{"unknown policy", map[string]string{"CALL_ICE_TRANSPORT_POLICY": "direct"}, false},
		{"too many urls", map[string]string{"CALL_TURN_URLS": strings.Repeat("turns:turn.example.test:443,", 9), "CALL_TURN_SHARED_SECRET": testTURNSecret}, false},
	}
	for _, c := range bad {
		t.Run(c.name, func(t *testing.T) {
			clear(t)
			for k, v := range c.env {
				t.Setenv(k, v)
			}
			o := Options{Production: c.prod}
			e := configureCallRTC(&o)
			if e == nil {
				t.Fatalf("accepted %v", c.env)
			}
			if strings.Contains(e.Error(), testTURNSecret) {
				t.Fatal("error echoes the secret")
			}
		})
	}
}

func turnFixture(t *testing.T, kind string) *lifecycleFixture {
	t.Helper()
	f := newLifecycleFixture(t, kind)
	f.s.opts.CallRTC = CallRTCOptions{
		TURNURLs:          []string{"turn:turn.example.test:3478?transport=udp", "turns:turn.example.test:443?transport=tcp"},
		TURNSecret:        testTURNSecret,
		TURNCredentialTTL: 10 * time.Minute,
		STUNURLs:          []string{"stun:turn.example.test:3478"},
	}
	return f
}

// T029.01: the join grant carries the ICE server list; TURN credentials are
// minted only after the call access check, expire, name only the opaque
// grant and are audited without the credential.
func TestCallTokenDeliversShortLivedRelayCredentials(t *testing.T) {
	f := turnFixture(t, "dm")
	before := time.Now().Unix()
	st, b := f.token(t, f.ownerC, f.ownerDevice)
	if st != 200 {
		t.Fatal(st, b)
	}
	rtc, _ := b["rtc"].(map[string]any)
	if rtc == nil || rtc["iceTransportPolicy"] != "all" {
		t.Fatal("rtc block", b)
	}
	servers := rtc["iceServers"].([]any)
	if len(servers) != 2 {
		t.Fatal("ice servers", servers)
	}
	stun := servers[0].(map[string]any)
	if stun["username"] != nil || stun["credential"] != nil || stun["urls"].([]any)[0] != "stun:turn.example.test:3478" {
		t.Fatal("stun entry", stun)
	}
	turn := servers[1].(map[string]any)
	username, _ := turn["username"].(string)
	credential, _ := turn["credential"].(string)
	parts := strings.SplitN(username, ":", 2)
	if len(parts) != 2 || !strings.HasPrefix(parts[1], "grant_") {
		t.Fatal("username must be <expiry>:<grant id>", username)
	}
	if strings.Contains(username, f.owner) || strings.Contains(username, f.ownerDevice) {
		t.Fatal("username names the person or device", username)
	}
	expiry, _ := strconv.ParseInt(parts[0], 10, 64)
	if expiry < before+600-2 || expiry > time.Now().Unix()+600 {
		t.Fatal("credential lifetime", expiry-before)
	}
	mac := hmac.New(sha1.New, []byte(testTURNSecret))
	mac.Write([]byte(username))
	if credential != base64.StdEncoding.EncodeToString(mac.Sum(nil)) {
		t.Fatal("credential is not the TURN REST HMAC of the username")
	}
	if rtc["relayExpiresAt"] == nil {
		t.Fatal("relay expiry missing", rtc)
	}
	_, _, w := req(t, f.s, "POST", f.path("/token"), map[string]any{"deviceId": f.ownerDevice}, f.ownerC)
	if strings.Contains(w.Body.String(), testTURNSecret) {
		t.Fatal("shared secret leaked")
	}
	audits := connectAudits(t, f.s, f.cid, "connect_call_relay_issued")
	if len(audits) != 2 {
		t.Fatal("relay issuance audits", len(audits))
	}
	if strings.Contains(fmt.Sprint(audits), credential) || strings.Contains(fmt.Sprint(audits), testTURNSecret) {
		t.Fatal("audit carries the credential")
	}
	f.s.opts.CallRTC.RelayOnly = true
	st, b = f.token(t, f.ownerC, f.ownerDevice)
	if st != 200 || b["rtc"].(map[string]any)["iceTransportPolicy"] != "relay" {
		t.Fatal("relay-only policy", b)
	}
}

func TestCallTokenWithoutRelayKeepsProviderICE(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	st, b := f.token(t, f.ownerC, f.ownerDevice)
	if st != 200 {
		t.Fatal(st)
	}
	rtc := b["rtc"].(map[string]any)
	if len(rtc["iceServers"].([]any)) != 0 || rtc["iceTransportPolicy"] != "all" || rtc["relayExpiresAt"] != nil {
		t.Fatal("unconfigured rtc block", rtc)
	}
	if n := len(connectAudits(t, f.s, f.cid, "connect_call_relay_issued")); n != 0 {
		t.Fatal("audited relay issuance without relay", n)
	}
}

// A person who lost access, or never had it, receives no relay credentials
// (fail closed): the credential is minted after the access check.
func TestRelayCredentialsRequireCallAccess(t *testing.T) {
	f := turnFixture(t, "group")
	addPerson(t, f.s, f.ownerC, f.cid, "outsider@example.com", "member")
	outsider := login(t, f.s, "outsider@example.com")
	outsiderDevice := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Outsider"}, outsider)["id"].(string)
	if st, b, _ := req(t, f.s, "POST", f.path("/token"), map[string]any{"deviceId": outsiderDevice}, outsider); st != 404 || b["rtc"] != nil {
		t.Fatal("outsider got a grant", st, b)
	}
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/members", map[string]any{"expectedVersion": 1, "userId": f.member, "role": "member", "active": false}, f.ownerC)
	st, b := f.token(t, f.webC, f.web)
	if st == 200 || b["rtc"] != nil {
		t.Fatal("removed member got a grant", st, b)
	}
	if n := len(connectAudits(t, f.s, f.cid, "connect_call_relay_issued")); n != 0 {
		t.Fatal("relay issued to a removed member", n)
	}
}
