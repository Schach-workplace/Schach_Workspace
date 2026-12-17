package platform

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeCalendarProvider stands in for a real OAuth provider in tests. It
// enforces PKCE (S256) and returns obviously synthetic tokens.
type fakeCalendarProvider struct {
	mu         sync.Mutex
	challenges map[string]string // code -> challenge
	revoked    []string
	// singleGrant: revoking a token ends only the grant it belongs to.
	singleGrant bool
}

func newFakeCalendarProvider() *fakeCalendarProvider {
	return &fakeCalendarProvider{challenges: map[string]string{}}
}

func (p *fakeCalendarProvider) Name() string { return "fake" }

func (p *fakeCalendarProvider) RevokesSingleGrant() bool { return p.singleGrant }

func (p *fakeCalendarProvider) AuthCodeURL(state, challenge string) string {
	p.mu.Lock()
	p.challenges["code-for-"+state] = challenge
	p.mu.Unlock()
	return "https://calendar.invalid/authorize?" + url.Values{"state": {state}, "code_challenge": {challenge}, "code_challenge_method": {"S256"}}.Encode()
}

func (p *fakeCalendarProvider) Exchange(_ context.Context, code, verifier string) (CalendarTokens, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	challenge, ok := p.challenges[code]
	sum := sha256.Sum256([]byte(verifier))
	if !ok || base64.RawURLEncoding.EncodeToString(sum[:]) != challenge {
		return CalendarTokens{}, errors.New("pkce mismatch")
	}
	delete(p.challenges, code)
	return CalendarTokens{RefreshToken: "fake-refresh-" + code, AccountHint: "user@calendar.invalid"}, nil
}

func (p *fakeCalendarProvider) Revoke(_ context.Context, refresh string) error {
	p.mu.Lock()
	p.revoked = append(p.revoked, refresh)
	p.mu.Unlock()
	return nil
}

// T050.04: the calendar connector is a provider interface behind its own
// tenant flag and environment configuration; the OAuth skeleton uses PKCE
// (S256) and a single-use state bound to the user and company; refresh
// tokens are stored encrypted.
func TestCalendarConnectorPKCEStateAndEncryptedTokens(t *testing.T) {
	f := newAutomationFixture(t)
	f.enable("calendar_connector")
	base := f.base + "/connect/v2/calendar"
	// The flag alone is not enough: without provider configuration the
	// connector is disabled (uniform 404).
	if st, _, _ := req(t, f.s, "GET", base, nil, f.memberC); st != 404 {
		t.Fatal("connector without configuration", st)
	}
	if features := financeOK(t, f.s, "GET", f.base+"/connect/v2/features", nil, f.memberC)["features"].(map[string]any); features["calendarConnector"] != false {
		t.Fatal("unconfigured connector advertised", features)
	}
	provider := newFakeCalendarProvider()
	f.s.opts.CalendarProvider = provider
	if features := financeOK(t, f.s, "GET", f.base+"/connect/v2/features", nil, f.memberC)["features"].(map[string]any); features["calendarConnector"] != true {
		t.Fatal("configured connector", features)
	}
	status := financeOK(t, f.s, "GET", base, nil, f.memberC)
	if status["provider"] != "fake" || status["connection"] != nil {
		t.Fatal("status", status)
	}
	authorize := func(c any) (string, string) {
		t.Helper()
		b := financeOK(t, f.s, "POST", base+"/authorize", map[string]any{}, f.memberC)
		u, e := url.Parse(b["authorizeUrl"].(string))
		if e != nil {
			t.Fatal(e)
		}
		q := u.Query()
		if q.Get("code_challenge_method") != "S256" || len(q.Get("code_challenge")) != 43 || len(q.Get("state")) < 40 {
			t.Fatal("pkce parameters", u)
		}
		return q.Get("state"), "code-for-" + q.Get("state")
	}
	state, code := authorize(nil)
	var row ConnectOAuthState
	if e := f.s.db.First(&row, "company_id=? AND user_id=?", f.cid, f.uid).Error; e != nil {
		t.Fatal(e)
	}
	if row.StateHash != hashToken(state) || bytes.Contains(row.VerifierCipher, []byte(state)) {
		t.Fatal("state stored in the clear")
	}
	// Another user cannot complete it; a wrong state is the same answer.
	if st, _, _ := req(t, f.s, "POST", base+"/callback", map[string]any{"state": state, "code": code}, f.ownerC); st != 404 {
		t.Fatal("state used by another user", st)
	}
	if st, _, _ := req(t, f.s, "POST", base+"/callback", map[string]any{"state": "wrong", "code": code}, f.memberC); st != 404 {
		t.Fatal("wrong state", st)
	}
	connected := financeOK(t, f.s, "POST", base+"/callback", map[string]any{"state": state, "code": code}, f.memberC)["connection"].(map[string]any)
	if connected["status"] != "connected" || connected["accountHint"] != "user@calendar.invalid" {
		t.Fatal("connection", connected)
	}
	if st, _, _ := req(t, f.s, "POST", base+"/callback", map[string]any{"state": state, "code": code}, f.memberC); st != 404 {
		t.Fatal("state reused", st)
	}
	var conn ConnectCalendarConnection
	if e := f.s.db.First(&conn, "company_id=? AND user_id=?", f.cid, f.uid).Error; e != nil {
		t.Fatal(e)
	}
	refresh := "fake-refresh-" + code
	if raw, _ := json.Marshal(conn); bytes.Contains(raw, []byte(refresh)) || bytes.Contains(conn.RefreshTokenCipher, []byte(refresh)) {
		t.Fatal("refresh token stored in the clear")
	}
	if plain, e := f.s.openIntegrationSecret(conn.RefreshTokenCipher, calendarSecretAAD(conn)); e != nil || string(plain) != refresh {
		t.Fatal("refresh token does not decrypt", e)
	}
	// An expired state is refused.
	state2, code2 := authorize(nil)
	if e := f.s.db.Model(&ConnectOAuthState{}).Where("state_hash=?", hashToken(state2)).Update("expires_at", time.Now().UTC().Add(-time.Second)).Error; e != nil {
		t.Fatal(e)
	}
	if st, _, _ := req(t, f.s, "POST", base+"/callback", map[string]any{"state": state2, "code": code2}, f.memberC); st != 404 {
		t.Fatal("expired state", st)
	}
	// Disconnect revokes at the provider and erases the token.
	financeOK(t, f.s, "DELETE", base, nil, f.memberC)
	if len(provider.revoked) != 1 || provider.revoked[0] != refresh {
		t.Fatal("provider revoke", provider.revoked)
	}
	if n := countRows(t, f.s.db, &ConnectCalendarConnection{}, "company_id=? AND user_id=?", f.cid, f.uid); n != 0 {
		t.Fatal("connection kept", n)
	}
	if len(connectAudits(t, f.s, f.cid, "calendar_connected")) != 1 || len(connectAudits(t, f.s, f.cid, "calendar_disconnected")) != 1 {
		t.Fatal("calendar audits")
	}
}

// Real client IDs and secrets come only from the environment; without them
// (or with a partial set) the connector is disabled.
func TestCalendarProviderConfiguredOnlyFromEnvironment(t *testing.T) {
	empty := func(string) string { return "" }
	if p, _ := calendarProviderFromEnv(empty); p != nil {
		t.Fatal("provider without configuration")
	}
	partial := map[string]string{"CONNECT_CALENDAR_CLIENT_ID": "id"}
	if p, warn := calendarProviderFromEnv(func(k string) string { return partial[k] }); p != nil || warn == "" {
		t.Fatal("partial configuration enabled the connector")
	}
	full := map[string]string{
		"CONNECT_CALENDAR_PROVIDER":      "oauth",
		"CONNECT_CALENDAR_CLIENT_ID":     "client-id-from-env",
		"CONNECT_CALENDAR_CLIENT_SECRET": "client-secret-from-env",
		"CONNECT_CALENDAR_AUTH_URL":      "https://accounts.invalid/authorize",
		"CONNECT_CALENDAR_TOKEN_URL":     "https://accounts.invalid/token",
		"CONNECT_CALENDAR_REDIRECT_URL":  "https://app.invalid/connect/calendar/callback",
		"CONNECT_CALENDAR_SCOPES":        "calendar.readonly",
	}
	p, warn := calendarProviderFromEnv(func(k string) string { return full[k] })
	if p == nil || warn != "" || p.Name() != "oauth" {
		t.Fatal("full configuration", warn)
	}
	u, e := url.Parse(p.AuthCodeURL("state-1", "challenge-1"))
	if e != nil || u.Query().Get("code_challenge_method") != "S256" || u.Query().Get("code_challenge") != "challenge-1" || u.Query().Get("state") != "state-1" || !strings.HasPrefix(u.String(), "https://accounts.invalid/authorize") {
		t.Fatal("auth URL", u)
	}
	if p.RevokesSingleGrant() {
		t.Fatal("grant-wide revocation must be the default")
	}
	full["CONNECT_CALENDAR_REVOKE_SINGLE_GRANT"] = "true"
	if p, warn := calendarProviderFromEnv(func(k string) string { return full[k] }); p == nil || warn != "" || !p.RevokesSingleGrant() {
		t.Fatal("single-grant setting", warn)
	}
	full["CONNECT_CALENDAR_REVOKE_SINGLE_GRANT"] = "maybe"
	if p, warn := calendarProviderFromEnv(func(k string) string { return full[k] }); p != nil || warn == "" {
		t.Fatal("unclear single-grant setting accepted")
	}
	delete(full, "CONNECT_CALENDAR_REVOKE_SINGLE_GRANT")
	insecure := map[string]string{}
	for k, v := range full {
		insecure[k] = v
	}
	insecure["CONNECT_CALENDAR_TOKEN_URL"] = "http://accounts.invalid/token"
	if p, warn := calendarProviderFromEnv(func(k string) string { return insecure[k] }); p != nil || warn == "" {
		t.Fatal("plain-HTTP token endpoint accepted")
	}
}
