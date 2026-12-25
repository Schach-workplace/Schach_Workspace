package platform

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"
)

// PasswordResetToken is a single-use, short-lived credential delivered by
// email. Only its SHA-256 hash is stored.
type PasswordResetToken struct {
	TokenHash string    `gorm:"primaryKey;size:64"`
	UserID    string    `gorm:"not null;index"`
	CreatedAt time.Time `gorm:"not null"`
	ExpiresAt time.Time `gorm:"not null"`
	UsedAt    *time.Time
}

const (
	passwordResetTTL          = 30 * time.Minute
	passwordResetAddressLimit = 10
	passwordResetEmailLimit   = 3
)

func (s *Server) passwordResetRoutes() {
	// Lets sign-in screens offer "Forgot password?" only when email works.
	s.route("GET /api/auth/password-reset", func(w http.ResponseWriter, r *http.Request) error {
		return respond(w, 200, map[string]any{"available": s.opts.Mailer != nil})
	})
	s.route("POST /api/auth/password-reset/request", s.requestPasswordReset)
	s.route("POST /api/auth/password-reset/confirm", s.confirmPasswordReset)
	s.route("POST /api/companies/{cid}/people/{id}/password-reset", s.requestMemberPasswordReset)
}

func resetTokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// The account row is locked by the caller so self-service and administrator
// requests replace earlier links consistently, even across companies.
func (s *Server) queuePasswordReset(tx *gorm.DB, base string, u User, companyName, introduction string) error {
	var random [32]byte
	if _, e := rand.Read(random[:]); e != nil {
		return e
	}
	token := hex.EncodeToString(random[:])
	now := time.Now().UTC()
	if e := tx.Model(&PasswordResetToken{}).Where("user_id=? AND used_at IS NULL", u.ID).Update("expires_at", now).Error; e != nil {
		return e
	}
	if e := tx.Create(&PasswordResetToken{TokenHash: resetTokenHash(token), UserID: u.ID, CreatedAt: now, ExpiresAt: now.Add(passwordResetTTL)}).Error; e != nil {
		return e
	}
	// The token travels in the fragment so it never reaches server or proxy logs.
	link := base + "/#/reset-password?token=" + token
	greeting := "Hello"
	if name := strings.TrimSpace(u.Name); name != "" {
		greeting += " " + name
	}
	body := greeting + ",\n\n" + introduction + "\n\n" + resetActionPrompt + "\n\n" + link + "\n\nThe link works once. Resetting signs you out on every device; if your account uses an authenticator, you will still need it to sign in.\n\nIf you did not ask for this, ignore this email; your password stays the same.\n"
	return s.enqueueEmail(tx, EmailMessage{To: u.Email, Subject: emailSubject(emailKindPasswordReset, workspaceEmailName(companyName)), Body: body, CompanyName: companyName, Kind: emailKindPasswordReset}, passwordResetTTL)
}

// requestPasswordReset always answers the same way, whether or not the email
// belongs to an account, so it cannot be used to discover accounts.
func (s *Server) requestPasswordReset(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Email string `json:"email"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	email := strings.ToLower(strings.TrimSpace(input.Email))
	accepted := map[string]any{"ok": true, "message": "If an account uses this email, a reset link is on its way. It expires in 30 minutes."}
	if !validEmail(email) {
		return invalid("Enter a valid email address.")
	}
	address := s.clientAddress(r)
	if !s.resetAddresses.take(address) {
		return tooManyAttempts()
	}
	// Per-email limit is silent: answering differently would reveal accounts.
	if !s.resetEmails.take(email) {
		return respond(w, 202, accepted)
	}
	// Checked before the account lookup so the answer is the same for every
	// address (review of T054).
	base, e := s.emailLinkBase(r)
	if e != nil {
		return e
	}
	e = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		var u User
		if e := lockCommunicationRow(tx, "UPDATE").Where("email=?", email).First(&u).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return nil
			}
			return e
		}
		if u.Suspended {
			return nil
		}
		companyName, e := s.accountEmailCompany(tx, u, "")
		if e != nil {
			return e
		}
		return s.queuePasswordReset(tx, base, u, companyName, "Someone asked to reset the password for your "+workspaceEmailName(companyName)+" account.")
	})
	if e != nil {
		return e
	}
	return respond(w, 202, accepted)
}

// A company administrator may request a new link for an active member. Only
// the employee can set the password using the link sent to their own mailbox.
func (s *Server) requestMemberPasswordReset(w http.ResponseWriter, r *http.Request) error {
	a, err := s.access(r)
	if err != nil {
		return err
	}
	if err := peopleAdministration(a); err != nil {
		return err
	}
	if s.opts.Mailer == nil {
		return &apiError{Status: 503, Code: "email_unavailable", Message: "Email delivery is unavailable. Configure SMTP before sending password reset links."}
	}
	base, err := s.emailLinkBase(r)
	if err != nil {
		return err
	}
	uid := r.PathValue("id")
	if _, exists := a.Members[uid]; !exists {
		return missing()
	}
	err = s.withPeopleAccessTransaction(r, a, []string{uid}, func(tx *gorm.DB) error {
		if err := peopleAdministration(a); err != nil {
			return err
		}
		member, exists := a.Members[uid]
		u, known := a.Users[uid]
		if !exists || !known {
			return missing()
		}
		if !canGrantRole(a.Member, member.Role) {
			return denied()
		}
		if !member.Active || u.Suspended {
			return invalid("Password reset links can only be sent to active company members.")
		}
		if !validEmail(u.Email) {
			return invalid("This employee needs a valid email address to reset their password.")
		}
		actorKey := "people-reset:" + a.User.ID
		if !s.resetAddresses.take(actorKey) {
			return tooManyAttempts()
		}
		if !s.resetEmails.take(strings.ToLower(u.Email)) {
			s.resetAddresses.refund(actorKey)
			return tooManyAttempts()
		}
		intro := "Your company administrator at " + a.Company.Name + " requested that you choose a new password to sign in to " + workspaceEmailName(a.Company.Name) + " again."
		if member.EmployeeID != "" {
			intro += " After changing your password, you can sign in with your employee ID " + member.EmployeeID + " or your email address."
		}
		if err := s.queuePasswordReset(tx, base, u, a.Company.Name, intro); err != nil {
			return err
		}
		return audit(tx, a.Company.ID, "", a.User.ID, "member_password_reset_requested", "Password reset link requested for "+auditName(u)+".")
	})
	if err != nil {
		return err
	}
	return respond(w, 202, map[string]any{"ok": true, "message": "Password reset and sign-in link queued. It expires in 30 minutes."})
}

func (s *Server) confirmPasswordReset(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Token    string `json:"token"`
		Password string `json:"password"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	expired := &apiError{Status: 400, Code: "reset_link_invalid", Message: "This reset link has expired or was already used. Request a new one."}
	token := strings.TrimSpace(input.Token)
	if len(token) != 64 {
		return expired
	}
	if !s.resetAddresses.take(s.clientAddress(r)) {
		return tooManyAttempts()
	}
	if e := validatePassword(input.Password); e != nil {
		return e
	}
	hash, e := passwordHash(input.Password)
	if e != nil {
		return e
	}
	e = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		now := time.Now().UTC()
		var t PasswordResetToken
		if e := tx.Where("token_hash=? AND used_at IS NULL AND expires_at > ?", resetTokenHash(token), now).First(&t).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return expired
			}
			return e
		}
		if e := lockAccountCompanies(tx, t.UserID); e != nil {
			return e
		}
		u, sessions, e := lockAccountWriter(tx, t.UserID, "")
		if e != nil {
			return e
		}
		if u.Suspended {
			return expired
		}
		// Acquire the account lock before the token lock, just as link requests
		// do. Recheck expiry and replacement after waiting on an account writer.
		now = time.Now().UTC()
		if e := lockCommunicationRow(tx, "UPDATE").Where("token_hash=? AND user_id=? AND used_at IS NULL AND expires_at > ?", resetTokenHash(token), u.ID, now).First(&t).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return expired
			}
			return e
		}
		claimed := tx.Model(&PasswordResetToken{}).Where("token_hash=? AND used_at IS NULL", t.TokenHash).Update("used_at", now)
		if claimed.Error != nil {
			return claimed.Error
		}
		if claimed.RowsAffected != 1 {
			return expired
		}
		if e := tx.Model(&PasswordResetToken{}).Where("user_id=? AND used_at IS NULL", u.ID).Update("expires_at", now).Error; e != nil {
			return e
		}
		if e := tx.Model(&User{}).Where("id=?", u.ID).Updates(map[string]any{"password_hash": hash, "password_change_required": false}).Error; e != nil {
			return e
		}
		if e := revokePrincipalSessionsLocked(tx, u.ID, u.SessionEpoch, SessionRevocationScope{Sessions: sessions}); e != nil {
			return e
		}
		var memberships []Membership
		if e := tx.Where("user_id=?", u.ID).Find(&memberships).Error; e != nil {
			return e
		}
		for _, m := range memberships {
			if e := audit(tx, m.CompanyID, "", u.ID, "password_reset_by_email", auditName(u)+" reset their password with an emailed link; all sessions were signed out."); e != nil {
				return e
			}
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true, "message": "Password changed. Sign in with your new password."})
}
