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
		for _, name := range []string{"CALL_TURN_URLS", "CALL_TURN_SHARED_SECRET", "CALL_TURN_CREDENTIAL_TTL_SECONDS", "CALL_STUN_URLS", "CALL_ICE_TRANSPORT_POLICY", "CALL_MEDIA_DYNACAST", "CALL_MEDIA_CODEC_PREFERENCE"} {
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
		// Fix round 1: dynacast and the codec preference ship off until the
		// compatibility lab test (L029-COMPAT) passes.
		if o.CallRTC.Dynacast || o.CallRTC.CodecPreference {
			t.Fatalf("media flags must default off: %+v", o.CallRTC)
		}
	})
	t.Run("media flags are explicit", func(t *testing.T) {
		clear(t)
		t.Setenv("CALL_MEDIA_DYNACAST", "true")
		t.Setenv("CALL_MEDIA_CODEC_PREFERENCE", "false")
		var o Options
		if e := configureCallRTC(&o); e != nil || !o.CallRTC.Dynacast || o.CallRTC.CodecPreference {
			t.Fatal(e, o.CallRTC)
		}
		t.Setenv("CALL_MEDIA_DYNACAST", "")
		t.Setenv("CALL_MEDIA_CODEC_PREFERENCE", "true")
		o = Options{}
		if e := configureCallRTC(&o); e != nil || o.CallRTC.Dynacast || !o.CallRTC.CodecPreference {
			t.Fatal(e, o.CallRTC)
		}
	})
	t.Run("IPv6 literals", func(t *testing.T) {
		clear(t)
		t.Setenv("CALL_TURN_URLS", "turns:[2001:db8::1]:443?transport=tcp,turn:[2001:db8::1]?transport=tcp")
		t.Setenv("CALL_TURN_SHARED_SECRET", testTURNSecret)
		t.Setenv("CALL_STUN_URLS", "stun:[2001:db8::1]")
		var o Options
		if e := configureCallRTC(&o); e != nil || len(o.CallRTC.TURNURLs) != 2 || len(o.CallRTC.STUNURLs) != 1 {
			t.Fatal(e, o.CallRTC)
		}
	})
	t.Run("valid relay configuration", func(t *testing.T) {
		clear(t)
		t.Setenv("CALL_TURN_URLS", " turn:turn.example.test:3478?transport=udp, turns:turn.example.test:443?transport=tcp ")
		t.Setenv("CALL_TURN_SHARED_SECRET", testTURNSecret)
		t.Setenv("CALL_TURN_CREDENTIAL_TTL_SECONDS", "7200")
		t.Setenv("CALL_STUN_URLS", "stun:turn.example.test:3478")
		t.Setenv("CALL_ICE_TRANSPORT_POLICY", "relay")
		var o Options
		if e := configureCallRTC(&o); e != nil {
			t.Fatal(e)
		}
		got := o.CallRTC
		if len(got.TURNURLs) != 2 || got.TURNURLs[1] != "turns:turn.example.test:443?transport=tcp" || got.TURNCredentialTTL != 2*time.Hour || !got.RelayOnly || len(got.STUNURLs) != 1 {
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
		// Fix round 1: coturn re-authenticates every allocation refresh, so
		// the credential lifetime bounds a relayed call: it must outlast
		// any realistic call.
		if defaultTURNCredentialTTL != 12*time.Hour || minTURNCredentialTTL != time.Hour || maxTURNCredentialTTL != 24*time.Hour {
			t.Fatal("credential lifetime bounds", defaultTURNCredentialTTL, minTURNCredentialTTL, maxTURNCredentialTTL)
		}
	})
	for _, ttl := range []string{"3600", "86400"} {
		t.Run("ttl bound "+ttl, func(t *testing.T) {
			clear(t)
			t.Setenv("CALL_TURN_URLS", "turns:turn.example.test:443")
			t.Setenv("CALL_TURN_SHARED_SECRET", testTURNSecret)
			t.Setenv("CALL_TURN_CREDENTIAL_TTL_SECONDS", ttl)
			var o Options
			if e := configureCallRTC(&o); e != nil || strconv.Itoa(int(o.CallRTC.TURNCredentialTTL.Seconds())) != ttl {
				t.Fatal(e, o.CallRTC.TURNCredentialTTL)
			}
		})
	}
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
		{"ttl too short", map[string]string{"CALL_TURN_URLS": "turns:turn.example.test:443", "CALL_TURN_SHARED_SECRET": testTURNSecret, "CALL_TURN_CREDENTIAL_TTL_SECONDS": "3599"}, false},
		{"ttl too long", map[string]string{"CALL_TURN_URLS": "turns:turn.example.test:443", "CALL_TURN_SHARED_SECRET": testTURNSecret, "CALL_TURN_CREDENTIAL_TTL_SECONDS": "86401"}, false},
		{"ttl not a number", map[string]string{"CALL_TURN_URLS": "turns:turn.example.test:443", "CALL_TURN_SHARED_SECRET": testTURNSecret, "CALL_TURN_CREDENTIAL_TTL_SECONDS": "12h"}, false},
		// 18446751274 s * 1e9 wraps int64 to about 7200 s: the range is
		// checked on the number of seconds, before multiplying.
		{"ttl overflow", map[string]string{"CALL_TURN_URLS": "turns:turn.example.test:443", "CALL_TURN_SHARED_SECRET": testTURNSecret, "CALL_TURN_CREDENTIAL_TTL_SECONDS": "18446751274"}, false},
		// STUN alone would replace LiveKit's own ICE servers (its embedded
		// TURN relay) in the client: refused.
		{"stun without turn", map[string]string{"CALL_STUN_URLS": "stun:stun.example.test:3478"}, false},
		{"bare IPv6", map[string]string{"CALL_TURN_URLS": "turns:2001:db8::1", "CALL_TURN_SHARED_SECRET": testTURNSecret}, false},
		{"bracketed name", map[string]string{"CALL_TURN_URLS": "turns:[turn.example.test]:443", "CALL_TURN_SHARED_SECRET": testTURNSecret}, false},
		{"unclosed bracket", map[string]string{"CALL_TURN_URLS": "turns:[2001:db8::1:443", "CALL_TURN_SHARED_SECRET": testTURNSecret}, false},
		{"IPv4 in brackets", map[string]string{"CALL_TURN_URLS": "turns:[192.0.2.1]:443", "CALL_TURN_SHARED_SECRET": testTURNSecret}, false},
		{"dynacast not a boolean", map[string]string{"CALL_MEDIA_DYNACAST": "yes"}, false},
		{"codec preference not a boolean", map[string]string{"CALL_MEDIA_CODEC_PREFERENCE": "1"}, false},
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
	// The gated media features are delivered explicitly off by default.
	if media, _ := rtc["media"].(map[string]any); media == nil || media["dynacast"] != false || media["codecPreference"] != false {
		t.Fatal("media flags", rtc)
	}
	f.s.opts.CallRTC.Dynacast, f.s.opts.CallRTC.CodecPreference = true, true
	if _, b = f.token(t, f.ownerC, f.ownerDevice); b["rtc"].(map[string]any)["media"].(map[string]any)["dynacast"] != true {
		t.Fatal("dynacast flag not delivered", b["rtc"])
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
