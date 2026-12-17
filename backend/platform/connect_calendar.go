package platform

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"golang.org/x/oauth2"
	"gorm.io/gorm"
)

// T050.04: optional calendar connector, built behind a provider interface,
// its own tenant flag (calendar_connector, default off) and environment-only
// configuration. Without configuration the connector is disabled (uniform
// 404). OAuth uses the authorization-code flow with PKCE (S256) and a
// single-use state bound to the company, the user and the provider; the
// refresh token is stored encrypted. Product decision (T002, 2026-12-16): an
// admin may switch it on only after the security review and the OAuth review.

// CalendarTokens is what a provider returns from a code exchange.
type CalendarTokens struct {
	RefreshToken string
	AccountHint  string
}

// CalendarProvider is one OAuth calendar provider.
type CalendarProvider interface {
	Name() string
	// AuthCodeURL is the authorization URL for state and an S256 challenge.
	AuthCodeURL(state, codeChallenge string) string
	// Exchange trades a code and its PKCE verifier for tokens.
	Exchange(ctx context.Context, code, codeVerifier string) (CalendarTokens, error)
	// Revoke revokes a refresh token at the provider (best effort).
	Revoke(ctx context.Context, refreshToken string) error
	// RevokesSingleGrant reports that revoking a token ends only the grant it
	// belongs to. When false (the default), it may end every grant the person
	// gave this app, so nothing is revoked while a connection is in use.
	RevokesSingleGrant() bool
}

const (
	calendarStateTTL     = 10 * time.Minute
	calendarPendingLimit = 5
	calendarConnected    = "connected"
)

var calendarProviderName = regexp.MustCompile(`^[a-z0-9_-]{1,40}$`)

// oauthCalendarProvider is a generic OAuth 2.0 provider configured only from
// the environment (no client IDs or secrets in the code or the repository).
type oauthCalendarProvider struct {
	name        string
	config      oauth2.Config
	revokeURL   string
	singleGrant bool
}

func (p *oauthCalendarProvider) Name() string { return p.name }

func (p *oauthCalendarProvider) RevokesSingleGrant() bool { return p.singleGrant }

func (p *oauthCalendarProvider) AuthCodeURL(state, challenge string) string {
	return p.config.AuthCodeURL(state, oauth2.AccessTypeOffline, oauth2.SetAuthURLParam("code_challenge", challenge), oauth2.SetAuthURLParam("code_challenge_method", "S256"))
}

func (p *oauthCalendarProvider) Exchange(ctx context.Context, code, verifier string) (CalendarTokens, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	ctx = context.WithValue(ctx, oauth2.HTTPClient, &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }})
	token, e := p.config.Exchange(ctx, code, oauth2.VerifierOption(verifier))
	if e != nil {
		return CalendarTokens{}, e
	}
	if token.RefreshToken == "" {
		return CalendarTokens{}, errors.New("provider returned no refresh token")
	}
	return CalendarTokens{RefreshToken: token.RefreshToken}, nil
}

func (p *oauthCalendarProvider) Revoke(ctx context.Context, refresh string) error {
	if p.revokeURL == "" {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	request, e := http.NewRequestWithContext(ctx, "POST", p.revokeURL, strings.NewReader(url.Values{"token": {refresh}}.Encode()))
	if e != nil {
		return e
	}
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	// The token is a credential: it goes to the configured address only.
	response, e := (&http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}).Do(request)
	if e != nil {
		return e
	}
	_ = response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode > 299 {
		return errors.New("calendar revocation was not accepted")
	}
	return nil
}

func httpsURL(raw string) bool {
	u, e := url.Parse(raw)
	return e == nil && u.Scheme == "https" && u.Host != "" && u.User == nil
}

// calendarProviderFromEnv builds the provider from CONNECT_CALENDAR_*. All
// absent: disabled, no warning. Partial or invalid: disabled with a warning
// (startup continues; the connector simply stays off).
func calendarProviderFromEnv(getenv func(string) string) (CalendarProvider, string) {
	names := []string{"CONNECT_CALENDAR_PROVIDER", "CONNECT_CALENDAR_CLIENT_ID", "CONNECT_CALENDAR_CLIENT_SECRET", "CONNECT_CALENDAR_AUTH_URL", "CONNECT_CALENDAR_TOKEN_URL", "CONNECT_CALENDAR_REDIRECT_URL", "CONNECT_CALENDAR_SCOPES"}
	values := map[string]string{}
	set := 0
	for _, name := range names {
		values[name] = strings.TrimSpace(getenv(name))
		if values[name] != "" {
			set++
		}
	}
	revoke := strings.TrimSpace(getenv("CONNECT_CALENDAR_REVOKE_URL"))
	single := strings.TrimSpace(getenv("CONNECT_CALENDAR_REVOKE_SINGLE_GRANT"))
	if set == 0 && revoke == "" && single == "" {
		return nil, ""
	}
	const disabled = "calendar connector disabled: set CONNECT_CALENDAR_PROVIDER, _CLIENT_ID, _CLIENT_SECRET, _AUTH_URL, _TOKEN_URL, _REDIRECT_URL and _SCOPES (https URLs; optional _REVOKE_URL, and _REVOKE_SINGLE_GRANT true or false)"
	if set != len(names) || !calendarProviderName.MatchString(values["CONNECT_CALENDAR_PROVIDER"]) {
		return nil, disabled
	}
	for _, name := range []string{"CONNECT_CALENDAR_AUTH_URL", "CONNECT_CALENDAR_TOKEN_URL", "CONNECT_CALENDAR_REDIRECT_URL"} {
		if !httpsURL(values[name]) {
			return nil, disabled
		}
	}
	if revoke != "" && !httpsURL(revoke) || !in(single, "", "true", "false") {
		return nil, disabled
	}
	return &oauthCalendarProvider{name: values["CONNECT_CALENDAR_PROVIDER"], revokeURL: revoke, singleGrant: single == "true", config: oauth2.Config{
		ClientID:     values["CONNECT_CALENDAR_CLIENT_ID"],
		ClientSecret: values["CONNECT_CALENDAR_CLIENT_SECRET"],
		Endpoint:     oauth2.Endpoint{AuthURL: values["CONNECT_CALENDAR_AUTH_URL"], TokenURL: values["CONNECT_CALENDAR_TOKEN_URL"]},
		RedirectURL:  values["CONNECT_CALENDAR_REDIRECT_URL"],
		Scopes:       strings.Fields(strings.ReplaceAll(values["CONNECT_CALENDAR_SCOPES"], ",", " ")),
	}}, ""
}

func (s *Server) calendarRoutes() {
	s.route("GET /api/companies/{cid}/connect/v2/calendar", s.calendarStatus)
	s.route("DELETE /api/companies/{cid}/connect/v2/calendar", s.calendarDisconnect)
	s.route("POST /api/companies/{cid}/connect/v2/calendar/authorize", s.calendarAuthorize)
	s.route("POST /api/companies/{cid}/connect/v2/calendar/callback", s.calendarCallback)
}

// calendarAccess: outsiders, flag off and an unconfigured provider all get
// the uniform 404. The connection is the caller's own, in this company.
func (s *Server) calendarAccess(r *http.Request) (*access, CalendarProvider, error) {
	a, e := s.workReadAccess(r)
	if e != nil {
		return nil, nil, e
	}
	e = s.workRead(r, func(tx *gorm.DB) error { return requireFeature(tx, a.Company.ID, featureCalendarConnector) })
	if e != nil {
		return nil, nil, e
	}
	if s.opts.CalendarProvider == nil {
		return nil, nil, missing()
	}
	return a, s.opts.CalendarProvider, nil
}

// calendarWrite re-checks session, membership and the flag inside the
// company access fence.
func (s *Server) calendarWrite(r *http.Request, a *access, fn func(*gorm.DB) error) error {
	return s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		if e := requireFeature(tx, a.Company.ID, featureCalendarConnector); e != nil {
			return e
		}
		return fn(tx)
	})
}

// calendarSession identifies the caller's server session for an OAuth state.
func calendarSession(r *http.Request) (string, error) {
	raw, e := sessionToken(r)
	if e != nil {
		return "", e
	}
	return hashToken("calendar_state|" + hashToken(raw)), nil
}

// revokeCalendarGrant revokes a refresh token of the person at the provider
// (best effort), also when the request that led to it has been canceled.
// Unless the provider revokes single grants, the token is only dropped while
// the person still has a stored connection, in any company: revoking could
// end that one too.
func (s *Server) revokeCalendarGrant(r *http.Request, p CalendarProvider, user, refresh string) {
	if p == nil || refresh == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 10*time.Second)
	defer cancel()
	if !p.RevokesSingleGrant() {
		var inUse int64
		if e := s.db.WithContext(ctx).Model(&ConnectCalendarConnection{}).Where("user_id=? AND provider=?", user, p.Name()).Count(&inUse).Error; e != nil || inUse > 0 {
			return
		}
	}
	_ = p.Revoke(ctx, refresh)
}

func calendarConnectionView(c ConnectCalendarConnection) map[string]any {
	return map[string]any{"provider": c.Provider, "status": c.Status, "accountHint": c.AccountHint, "connectedAt": c.ConnectedAt}
}

func (s *Server) calendarStatus(w http.ResponseWriter, r *http.Request) error {
	a, p, e := s.calendarAccess(r)
	if e != nil {
		return e
	}
	var connection any
	e = s.workRead(r, func(tx *gorm.DB) error {
		var row ConnectCalendarConnection
		e := tx.Where("company_id=? AND user_id=?", a.Company.ID, a.User.ID).First(&row).Error
		if errors.Is(e, gorm.ErrRecordNotFound) {
			return nil
		}
		if e == nil {
			connection = calendarConnectionView(row)
		}
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"provider": p.Name(), "connection": connection})
}

func (s *Server) calendarAuthorize(w http.ResponseWriter, r *http.Request) error {
	var input struct{}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	a, p, e := s.calendarAccess(r)
	if e != nil {
		return e
	}
	session, e := calendarSession(r)
	if e != nil {
		return e
	}
	var raw [32]byte
	if _, e := rand.Read(raw[:]); e != nil {
		return e
	}
	state := base64.RawURLEncoding.EncodeToString(raw[:])
	verifier := oauth2.GenerateVerifier()
	now := time.Now().UTC()
	row := ConnectOAuthState{StateHash: hashToken(state), CompanyID: a.Company.ID, UserID: a.User.ID, SessionHash: session, Provider: p.Name(), ExpiresAt: now.Add(calendarStateTTL), CreatedAt: now}
	if row.VerifierCipher, e = s.sealIntegrationSecret([]byte(verifier), oauthStateAAD(row)); e != nil {
		return e
	}
	e = s.calendarWrite(r, a, func(tx *gorm.DB) error {
		if e := tx.Where("company_id=? AND user_id=? AND expires_at<?", a.Company.ID, a.User.ID, now).Delete(&ConnectOAuthState{}).Error; e != nil {
			return e
		}
		var pending int64
		if e := tx.Model(&ConnectOAuthState{}).Where("company_id=? AND user_id=?", a.Company.ID, a.User.ID).Count(&pending).Error; e != nil {
			return e
		}
		if pending >= calendarPendingLimit {
			return &apiError{429, "too_many_pending", "Finish or wait for the pending calendar sign-ins first.", nil}
		}
		return tx.Create(&row).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"authorizeUrl": p.AuthCodeURL(state, oauth2.S256ChallengeFromVerifier(verifier)), "expiresAt": row.ExpiresAt})
}

// calendarCallback completes the sign-in the client was redirected back
// from. The state is consumed (deleted) before the exchange, so it can never
// be replayed; another user's or session's, an expired or an unknown state is
// the same 404. A grant that cannot be stored, and one that a new grant
// replaces, is revoked at the provider when that is safe
// (revokeCalendarGrant).
func (s *Server) calendarCallback(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		State string `json:"state"`
		Code  string `json:"code"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	a, p, e := s.calendarAccess(r)
	if e != nil {
		return e
	}
	session, e := calendarSession(r)
	if e != nil {
		return e
	}
	if !clean(input.State, 200) || !clean(input.Code, 2048) {
		return missing()
	}
	now := time.Now().UTC()
	var pending ConnectOAuthState
	e = s.calendarWrite(r, a, func(tx *gorm.DB) error {
		if e := lockCommunicationRow(tx, "UPDATE").Where("state_hash=? AND company_id=? AND user_id=? AND session_hash=? AND provider=? AND expires_at>?", hashToken(input.State), a.Company.ID, a.User.ID, session, p.Name(), now).First(&pending).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return missing()
			}
			return e
		}
		return tx.Where("state_hash=?", pending.StateHash).Delete(&ConnectOAuthState{}).Error
	})
	if e != nil {
		return e
	}
	verifier, e := s.openIntegrationSecret(pending.VerifierCipher, oauthStateAAD(pending))
	if e != nil {
		return missing()
	}
	tokens, e := p.Exchange(r.Context(), input.Code, string(verifier))
	if e != nil {
		return &apiError{502, "calendar_exchange_failed", "The calendar provider did not accept the sign-in. Try again.", nil}
	}
	connection := ConnectCalendarConnection{ID: newID("cal"), CompanyID: a.Company.ID, UserID: a.User.ID, Provider: p.Name(), Status: calendarConnected, AccountHint: truncateRunes(tokens.AccountHint, 200), ConnectedAt: now, UpdatedAt: now}
	if connection.RefreshTokenCipher, e = s.sealIntegrationSecret([]byte(tokens.RefreshToken), calendarSecretAAD(connection)); e != nil {
		s.revokeCalendarGrant(r, p, a.User.ID, tokens.RefreshToken)
		return e
	}
	replaced := ""
	e = s.calendarWrite(r, a, func(tx *gorm.DB) error {
		var old ConnectCalendarConnection
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND user_id=?", a.Company.ID, a.User.ID).First(&old).Error; e != nil && !errors.Is(e, gorm.ErrRecordNotFound) {
			return e
		}
		if old.Provider == p.Name() {
			plain, _ := s.openIntegrationSecret(old.RefreshTokenCipher, calendarSecretAAD(old))
			replaced = string(plain)
		}
		if e := tx.Where("company_id=? AND user_id=?", a.Company.ID, a.User.ID).Delete(&ConnectCalendarConnection{}).Error; e != nil {
			return e
		}
		if e := tx.Create(&connection).Error; e != nil {
			return e
		}
		return connectAudit(tx, a.Company.ID, a.User.ID, "calendar:"+connection.ID, "calendar_connected", nil, map[string]any{"provider": connection.Provider})
	})
	if e != nil {
		s.revokeCalendarGrant(r, p, a.User.ID, tokens.RefreshToken)
		return e
	}
	if replaced != tokens.RefreshToken {
		s.revokeCalendarGrant(r, p, a.User.ID, replaced)
	}
	return respond(w, 200, map[string]any{"connection": calendarConnectionView(connection)})
}

// calendarDisconnect erases the caller's own connection. It works with the
// flag off or the provider unconfigured: people can always take back a grant.
func (s *Server) calendarDisconnect(w http.ResponseWriter, r *http.Request) error {
	a, e := s.workReadAccess(r)
	if e != nil {
		return e
	}
	p := s.opts.CalendarProvider
	var refresh []byte
	e = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		var row ConnectCalendarConnection
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND user_id=?", a.Company.ID, a.User.ID).First(&row).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return missing()
			}
			return e
		}
		if p != nil && p.Name() == row.Provider {
			refresh, _ = s.openIntegrationSecret(row.RefreshTokenCipher, calendarSecretAAD(row))
		}
		if e := tx.Where("id=?", row.ID).Delete(&ConnectCalendarConnection{}).Error; e != nil {
			return e
		}
		return connectAudit(tx, a.Company.ID, a.User.ID, "calendar:"+row.ID, "calendar_disconnected", map[string]any{"provider": row.Provider}, nil)
	})
	if e != nil {
		return e
	}
	// Best effort, after the local erase has committed.
	s.revokeCalendarGrant(r, p, a.User.ID, string(refresh))
	return ok(w, "")
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) > max {
		return string(r[:max])
	}
	return s
}
