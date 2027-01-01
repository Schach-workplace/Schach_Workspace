package platform

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/mail"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
)

const cookieName = "schach_session"
const pageCookieName = "schach_page_session"
const passwordIterations = 600000

// phoneSessionLifetime is how long the phone app stays signed in (BE-AUTH-01).
// Browsers keep Options.SessionHours. It is a longest time, never a right:
// every request still checks the session, the account and the membership.
const phoneSessionLifetime = 30 * 24 * time.Hour

func passwordHash(password string) (string, error) {
	salt := make([]byte, 24)
	if _, e := rand.Read(salt); e != nil {
		return "", e
	}
	key, e := pbkdf2.Key(sha256.New, password, salt, passwordIterations, 32)
	if e != nil {
		return "", e
	}
	return fmt.Sprintf("pbkdf2-sha256$%d$%s$%s", passwordIterations, base64.RawStdEncoding.EncodeToString(salt), base64.RawStdEncoding.EncodeToString(key)), nil
}
func passwordMatches(hash, password string) bool {
	p := strings.Split(hash, "$")
	if len(p) != 4 || p[0] != "pbkdf2-sha256" {
		return false
	}
	n, e := strconv.Atoi(p[1])
	if e != nil || n < 100000 || n > 2000000 {
		return false
	}
	salt, e := base64.RawStdEncoding.DecodeString(p[2])
	if e != nil {
		return false
	}
	want, e := base64.RawStdEncoding.DecodeString(p[3])
	if e != nil || len(want) != 32 {
		return false
	}
	key, e := pbkdf2.Key(sha256.New, password, salt, n, 32)
	return e == nil && subtle.ConstantTimeCompare(key, want) == 1
}
func validatePassword(s string) error {
	if utf8.RuneCountInString(s) < 8 || len(s) > 256 {
		return invalid("Password must contain at least 8 characters and at most 256 UTF-8 bytes.")
	}
	return nil
}
func validEmail(s string) bool {
	a, e := mail.ParseAddress(s)
	return e == nil && a.Address == s && len(s) <= 254
}
func hashToken(t string) string { v := sha256.Sum256([]byte(t)); return hex.EncodeToString(v[:]) }

// A failed storage read cannot establish that a session is absent or revoked.
// Fail closed without asking clients to discard a possibly valid credential.
func sessionLookupFailure(err error) error {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return unauthenticated()
	}
	slog.Warn("session verification unavailable", "error_class", workerErrorClass(err, "database"))
	return &apiError{http.StatusServiceUnavailable, "session_unavailable", "The server could not verify your session. Please retry when the connection recovers.", nil}
}

func (s *Server) authenticate(r *http.Request) (User, string, error) {
	var u User
	if externalRequest(r) {
		// T052: an external guest surface never acts as a member.
		return u, "", externalSessionEnded()
	}
	token, e := sessionToken(r)
	if e != nil {
		return u, "", &apiError{401, "unauthenticated", "Please sign in to continue.", nil}
	}
	hash := hashToken(token)
	var sr SessionRecord
	if e = s.db.WithContext(r.Context()).Where("token_hash = ? AND expires_at > ?", hash, time.Now().UTC()).First(&sr).Error; e != nil {
		return u, "", sessionLookupFailure(e)
	}
	if e = s.db.WithContext(r.Context()).First(&u, "id = ?", sr.UserID).Error; e != nil {
		return u, "", sessionLookupFailure(e)
	}
	if u.Suspended || u.SessionEpoch < 1 || sr.SessionEpoch != u.SessionEpoch {
		return u, "", &apiError{401, "unauthenticated", "Please sign in again.", nil}
	}
	noteRequestUser(r.Context(), u.ID)
	if u.PasswordChangeRequired && !initialPasswordRoute(r) {
		return u, "", &apiError{403, "password_change_required", "Set a new password to continue to your workspace.", nil}
	}
	return u, hash, nil
}

// Temporary-password accounts can recover their session, set a personal password,
// or complete their pending invitation (including operator-run bulk activation).
func initialPasswordRoute(r *http.Request) bool {
	return (r.Method == http.MethodGet && r.URL.Path == "/api/auth/session") ||
		(r.Method == http.MethodPost && r.URL.Path == "/api/auth/password") ||
		(r.Method == http.MethodPost && r.Pattern == "POST /api/invitations/{id}/accept")
}

func (s *Server) sessionFor(db *gorm.DB, u User) (Session, error) {
	companies := []Company{}
	err := db.Joins("JOIN memberships ON memberships.company_id = companies.id").Where("memberships.user_id = ? AND memberships.active = ?", u.ID, true).Order("companies.created_at ASC, companies.name ASC").Find(&companies).Error
	return Session{User: u, Companies: companies, PasswordChangeRequired: u.PasswordChangeRequired, TermsVersion: termsVersion, TermsAccepted: u.TermsVersion == termsVersion}, err
}

// sessionLifetime gives the phone lifetime only to the native sign-in route,
// called by a build that names itself android or ios, and never to a browser:
// browsers add Origin to every POST, and scripts cannot remove it or
// Sec-Fetch-Site. The client name is a statement, not proof, so a program that
// already knows the password can claim it; it gains time, not access.
func (s *Server) sessionLifetime(r *http.Request) time.Duration {
	client := r.Header.Get("X-Schach-Client")
	if r.Pattern == "POST /api/auth/mobile-login" && r.Header.Get("Origin") == "" && r.Header.Get("Sec-Fetch-Site") == "" &&
		releaseClientPattern.MatchString(client) && !strings.HasPrefix(client, "web/") {
		return phoneSessionLifetime
	}
	return time.Duration(s.opts.SessionHours) * time.Hour
}
func (s *Server) login(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Email        string `json:"email"`
		Password     string `json:"password"`
		Code         string `json:"code"`
		RecoveryCode string `json:"recoveryCode"`
	}
	if err := decode(w, r, &input); err != nil {
		return err
	}
	input.Email = strings.ToLower(strings.TrimSpace(input.Email))
	if len(input.Email) > 254 || len(input.Password) > 256 {
		return invalidLoginCredentials()
	}
	address := s.clientAddress(r)
	if !s.loginAddresses.take(address) {
		return tooManyAttempts()
	}
	var u User
	var alias Membership
	db := s.db.WithContext(r.Context())
	var err error
	if strings.Contains(input.Email, "@") {
		err = db.Where("email = ?", input.Email).First(&u).Error
	} else if id, e := normalizeEmployeeID(input.Email); e == nil && id != "" {
		err = db.Where("employee_id = ? AND active = ?", id, true).First(&alias).Error
		if err == nil {
			err = db.First(&u, "id = ?", alias.UserID).Error
		}
	} else {
		err = gorm.ErrRecordNotFound
	}
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		s.loginAddresses.refund(address)
		return sessionLookupFailure(err)
	}
	// Both identifiers share the same account/address attempt budget.
	key := address + ":" + input.Email
	if err == nil {
		key = address + ":" + u.Email
	}
	if !s.loginPairs.take(key) {
		s.loginAddresses.refund(address)
		return tooManyAttempts()
	}
	now := time.Now()
	if err != nil {
		_, _ = pbkdf2.Key(sha256.New, input.Password, []byte("unregistered-account-timing-salt"), passwordIterations, 32)
		return invalidLoginCredentials()
	}
	if u.Suspended || !passwordMatches(u.PasswordHash, input.Password) {
		return invalidLoginCredentials()
	}
	var membershipCount int64
	if err = s.db.Model(&Membership{}).Where("user_id = ? AND active = ?", u.ID, true).Count(&membershipCount).Error; err != nil {
		return err
	}
	if membershipCount == 0 && !u.IsPlatformAdmin {
		// An account with a pending invitation may sign in to answer it.
		if invited, e := hasPendingInvitation(s.db, u.Email); e != nil {
			return e
		} else if !invited {
			return &apiError{403, "inactive_account", "This account has no active company membership.", nil}
		}
	}
	var random [32]byte
	if _, err = rand.Read(random[:]); err != nil {
		return err
	}
	token := hex.EncodeToString(random[:])
	lifetime := s.sessionLifetime(r)
	expires := now.Add(lifetime)
	sr := SessionRecord{TokenHash: hashToken(token), UserID: u.ID, CreatedAt: now.UTC(), ExpiresAt: expires.UTC()}
	if err = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		if alias.ID != "" {
			var currentAlias Membership
			if e := lockCommunicationRow(tx, "SHARE").First(&currentAlias, "id=? AND user_id=? AND employee_id=? AND active=?", alias.ID, u.ID, alias.EmployeeID, true).Error; e != nil {
				if errors.Is(e, gorm.ErrRecordNotFound) {
					return invalidLoginCredentials()
				}
				return sessionLookupFailure(e)
			}
		}
		var current User
		if e := lockCommunicationRow(tx, "UPDATE").First(&current, "id=?", u.ID).Error; e != nil {
			return e
		}
		if current.Suspended || current.PasswordHash != u.PasswordHash || (alias.ID == "" && current.Email != u.Email) {
			return invalidLoginCredentials()
		}
		var count int64
		if e := tx.Model(&Membership{}).Where("user_id=? AND active=?", u.ID, true).Count(&count).Error; e != nil {
			return e
		}
		if count == 0 && !current.IsPlatformAdmin {
			if invited, e := hasPendingInvitation(tx, current.Email); e != nil {
				return e
			} else if !invited {
				return &apiError{403, "inactive_account", "This account has no active company membership.", nil}
			}
		}
		var mfa UserMFA
		e := tx.First(&mfa, "user_id=? AND enabled=?", u.ID, true).Error
		if e == nil {
			if s.mfaFailures.blocked(u.ID) {
				return tooManyAttempts()
			}
			if e := s.consumeMFACode(tx, &mfa, input.Code, input.RecoveryCode); e != nil {
				if ae, ok := e.(*apiError); ok && ae.Code == "invalid_mfa" {
					s.mfaFailures.take(u.ID)
				}
				return e
			}
		} else if e != gorm.ErrRecordNotFound {
			return e
		}
		u = current
		sr.SessionEpoch = current.SessionEpoch
		return tx.Create(&sr).Error
	}); err != nil {
		return err
	}
	s.loginPairs.reset(key)
	s.loginAddresses.refund(address)
	s.mfaFailures.reset(u.ID)
	name, path := cookieName, "/api"
	if s.opts.PageSessions && r.Pattern == "POST /api/auth/login" {
		name, path = pageCookieName, "/"
	}
	http.SetCookie(w, &http.Cookie{Name: name, Value: token, Path: path, HttpOnly: true, Secure: s.opts.SecureCookies, SameSite: http.SameSiteLaxMode, Expires: expires, MaxAge: int(lifetime / time.Second)})
	if name == pageCookieName {
		s.clearWebSessionCookie(w, cookieName, "/api")
	} else if _, err := r.Cookie(pageCookieName); err == nil && r.Pattern == "POST /api/auth/login" {
		s.clearWebSessionCookie(w, pageCookieName, "/")
	}
	session, err := s.sessionFor(s.db, u)
	if err != nil {
		return err
	}
	return respond(w, 200, session)
}
func (s *Server) session(w http.ResponseWriter, r *http.Request) error {
	_, hash, e := s.authenticate(r)
	if e != nil {
		return e
	}
	return s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		var session SessionRecord
		if e := lockCommunicationRow(tx, "SHARE").First(&session, "token_hash=?", hash).Error; e != nil {
			return sessionLookupFailure(e)
		}
		var members []Membership
		if e := lockCommunicationRow(tx, "SHARE").Where("user_id=?", session.UserID).Order("company_id,user_id").Find(&members).Error; e != nil {
			return e
		}
		u, e := fenceSessionUser(tx, session, "SHARE")
		if e != nil {
			return e
		}
		v, e := s.sessionFor(tx, u)
		if e != nil {
			return e
		}
		return respond(w, 200, v)
	})
}
func (s *Server) logout(w http.ResponseWriter, r *http.Request) error {
	if token, e := sessionToken(r); e == nil {
		hash := hashToken(token)
		if e := s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
			var session SessionRecord
			e := lockCommunicationRow(tx, "UPDATE").First(&session, "token_hash=?", hash).Error
			if e == gorm.ErrRecordNotFound {
				return nil
			}
			if e != nil {
				return e
			}
			if _, e := fenceSessionUser(tx, session, "UPDATE"); e != nil {
				return e
			}
			if e := revokeSessionCapabilitiesLocked(tx, session.UserID, []string{hash}, SessionRevocationScope{}); e != nil {
				return e
			}
			if e := tx.Model(&CommunicationDevice{}).Where("session_hash=?", hash).Update("active", false).Error; e != nil {
				return e
			}
			return tx.Where("token_hash=?", hash).Delete(&SessionRecord{}).Error
		}); e != nil {
			return e
		}
	}

	s.clearWebSessionCookie(w, cookieName, "/api")
	s.clearWebSessionCookie(w, pageCookieName, "/")
	return ok(w, "")
}
func (s *Server) clearWebSessionCookie(w http.ResponseWriter, name, path string) {
	http.SetCookie(w, &http.Cookie{Name: name, Path: path, HttpOnly: true, Secure: s.opts.SecureCookies, SameSite: http.SameSiteLaxMode, MaxAge: -1, Expires: time.Unix(1, 0)})
}
func (s *Server) changePassword(w http.ResponseWriter, r *http.Request) error {
	u, token, e := s.authenticate(r)
	if e != nil {
		return e
	}
	var v struct {
		Current        string `json:"currentPassword"`
		New            string `json:"newPassword"`
		ExpectedUserID string `json:"expectedUserId"`
	}
	if e = decode(w, r, &v); e != nil {
		return e
	}
	if v.ExpectedUserID != "" && v.ExpectedUserID != u.ID {
		return conflict()
	}
	if !s.passwordRechecks.take(u.ID) {
		return tooManyAttempts()
	}
	if !passwordMatches(u.PasswordHash, v.Current) {
		return &apiError{403, "invalid_password", "Current password is incorrect.", nil}
	}
	s.passwordRechecks.reset(u.ID)
	if e = validatePassword(v.New); e != nil {
		return e
	}
	hash, e := passwordHash(v.New)
	if e != nil {
		return e
	}
	e = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		if e := lockAccountCompanies(tx, u.ID); e != nil {
			return e
		}
		current, sessions, e := lockAccountWriter(tx, u.ID, token)
		if e != nil {
			return e
		}
		if current.PasswordHash != u.PasswordHash {
			return conflict()
		}
		if current.PasswordChangeRequired && v.Current == v.New {
			return invalid("Choose a password different from your temporary password.")
		}
		result := tx.Model(&User{}).Where("id = ? AND password_hash = ?", u.ID, u.PasswordHash).Updates(map[string]any{"password_hash": hash, "password_change_required": false})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return &apiError{409, "account_changed", "Account credentials changed during this request. Sign in again before retrying.", nil}
		}
		if e := revokePrincipalSessionsLocked(tx, u.ID, current.SessionEpoch, SessionRevocationScope{Sessions: sessions, PreserveHash: token}); e != nil {
			return e
		}
		var ms []Membership
		if e := tx.Where("user_id = ? AND active = ?", u.ID, true).Find(&ms).Error; e != nil {
			return e
		}
		for _, m := range ms {
			if e := audit(tx, m.CompanyID, "", u.ID, "password_changed", "Account password changed; other sessions revoked."); e != nil {
				return e
			}
		}
		return nil
	})
	if e != nil {
		return e
	}
	return ok(w, "")
}
func Bootstrap(db *gorm.DB, email, password, name string) error {
	email = strings.ToLower(strings.TrimSpace(email))
	if !validEmail(email) {
		return invalid("Bootstrap requires a valid email address.")
	}
	if e := validatePassword(password); e != nil {
		return e
	}
	if !clean(name, 120) {
		return invalid("Bootstrap requires a display name.")
	}
	hash, e := passwordHash(password)
	if e != nil {
		return e
	}
	return db.Transaction(func(tx *gorm.DB) error {
		var n int64
		if e := tx.Model(&User{}).Count(&n).Error; e != nil {
			return e
		}
		if n > 0 {
			return fmt.Errorf("bootstrap refused: users already exist")
		}
		u := User{ID: newID("usr"), Name: name, Email: email, PasswordHash: hash, IsPlatformAdmin: true}
		if e := tx.Create(&u).Error; e != nil {
			return e
		}
		c := Company{ID: newID("cmp"), Name: "My company", Slug: "workspace", Timezone: "UTC", Color: "#F97316", Currency: "INR", FiscalYearStartMonth: 4, CreatedAt: nowString()}
		if e := tx.Create(&c).Error; e != nil {
			return e
		}
		if e := tx.Create(&Membership{ID: newID("mem"), CompanyID: c.ID, UserID: u.ID, Role: "founder", CapacityHours: 40, Active: true}).Error; e != nil {
			return e
		}
		if e := defaultExpenseCategories(tx, c.ID); e != nil {
			return e
		}
		return audit(tx, c.ID, "", u.ID, "company_created", "Initial company and founder account created.")
	})
}

// ResetPassword is an operator recovery action, not an HTTP endpoint. The caller
// must already hold direct database access. It never creates an account and
// revokes every session after resetting the password.
func ResetPassword(db *gorm.DB, email, newPassword string) error {
	return RecoverAccount(db, email, newPassword, false, "")
}

// RecoverAccount requires direct operator database access and verified identity.
// Password-only recovery preserves MFA. MFA recovery requires an explicit reason.
func RecoverAccount(db *gorm.DB, email, newPassword string, resetMFA bool, reason string) error {
	if resetMFA && !clean(reason, 1000) {
		return invalid("A verified recovery reason is required for resetting MFA.")
	}
	email = strings.ToLower(strings.TrimSpace(email))
	if !validEmail(email) {
		return invalid("A valid existing account email is required.")
	}
	if e := validatePassword(newPassword); e != nil {
		return e
	}
	hash, e := passwordHash(newPassword)
	if e != nil {
		return e
	}
	return db.Transaction(func(tx *gorm.DB) error {
		var candidate User
		if e := tx.Where("email=?", email).First(&candidate).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return invalid("No account exists with this email. No account was created.")
			}
			return e
		}
		if e := lockAccountCompanies(tx, candidate.ID); e != nil {
			return e
		}
		u, sessions, e := lockAccountWriter(tx, candidate.ID, "")
		if e != nil {
			return e
		}
		if e := tx.Model(&User{}).Where("id=?", u.ID).Update("password_hash", hash).Error; e != nil {
			return e
		}
		if e := revokePrincipalSessionsLocked(tx, u.ID, u.SessionEpoch, SessionRevocationScope{Sessions: sessions}); e != nil {
			return e
		}
		if resetMFA {
			if e := tx.Where("user_id=?", u.ID).Delete(&MFARecovery{}).Error; e != nil {
				return e
			}
			if e := tx.Where("user_id=?", u.ID).Delete(&UserMFA{}).Error; e != nil {
				return e
			}
		}
		var memberships []Membership
		if e := tx.Where("user_id = ?", u.ID).Find(&memberships).Error; e != nil {
			return e
		}
		for _, m := range memberships {
			if resetMFA {
				if e := audit(tx, m.CompanyID, "", "", "operator_mfa_recovery", "Operator recovered MFA for "+auditName(u)+" after identity verification; the verification reason is kept in the operator's records."); e != nil {
					return e
				}
			}
			if e := audit(tx, m.CompanyID, "", "", "operator_password_reset", "Operator reset password for "+auditName(u)+" and revoked all account sessions."); e != nil {
				return e
			}
		}
		return nil
	})
}

// auditName is the human label written into company activity; internal ids
// are not meaningful to readers of the activity feed.
func auditName(u User) string {
	if name := strings.TrimSpace(u.Name); name != "" {
		return name
	}
	return "a company member"
}
