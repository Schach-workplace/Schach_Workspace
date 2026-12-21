package platform

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"
)

// Only the hash of the verification code is stored, for one signed-in session.
type AccountEmailChange struct {
	UserID        string    `gorm:"primaryKey;size:80"`
	Email         string    `gorm:"not null"`
	PreviousEmail string    `gorm:"not null"`
	SessionHash   string    `gorm:"not null;size:64"`
	SessionEpoch  int64     `gorm:"not null"`
	CodeHash      string    `gorm:"not null;size:64"`
	ExpiresAt     time.Time `gorm:"not null"`
}

const emailChangeTTL = 15 * time.Minute

func emailChangeDisabled() error {
	return &apiError{403, "email_change_disabled", "Email changes are currently disabled by your administrator.", nil}
}

func emailChangeUnavailable() error {
	return &apiError{409, "email_unavailable", "This email address is already used by another account.", nil}
}

func checkEmailChangeAddress(tx *gorm.DB, u User, email string) error {
	if strings.EqualFold(u.Email, email) {
		return invalid("Enter an email address different from your current email.")
	}
	var used int64
	if e := tx.Model(&User{}).Where("LOWER(email)=? AND id<>?", email, u.ID).Count(&used).Error; e != nil {
		return e
	}
	if used > 0 {
		return emailChangeUnavailable()
	}
	return nil
}

func (s *Server) emailChangeStatus(w http.ResponseWriter, r *http.Request) error {
	u, hash, e := s.authenticate(r)
	if e != nil {
		return e
	}
	result := map[string]any{"enabled": s.opts.SelfServiceEmailChangeEnabled, "mailAvailable": s.opts.Mailer != nil}
	if s.opts.SelfServiceEmailChangeEnabled {
		var pending AccountEmailChange
		e = s.db.WithContext(r.Context()).Where("user_id=? AND session_hash=? AND session_epoch=? AND previous_email=? AND expires_at>?", u.ID, hash, u.SessionEpoch, u.Email, time.Now().UTC()).First(&pending).Error
		if e == nil {
			result["pendingEmail"] = pending.Email
		} else if !errors.Is(e, gorm.ErrRecordNotFound) {
			return e
		}
	}
	return respond(w, 200, result)
}

func (s *Server) requestEmailChange(w http.ResponseWriter, r *http.Request) error {
	u, hash, e := s.authenticate(r)
	if e != nil {
		return e
	}
	if !s.opts.SelfServiceEmailChangeEnabled {
		return emailChangeDisabled()
	}
	if s.opts.Mailer == nil {
		return &apiError{503, "email_delivery_unavailable", "Email verification is temporarily unavailable. Contact your administrator.", nil}
	}
	var input struct {
		Email           string `json:"email"`
		CurrentPassword string `json:"currentPassword"`
		ExpectedUserID  string `json:"expectedUserId"`
	}
	if e = decode(w, r, &input); e != nil {
		return e
	}
	if input.ExpectedUserID != "" && input.ExpectedUserID != u.ID {
		return conflict()
	}
	email := strings.ToLower(strings.TrimSpace(input.Email))
	if !validEmail(email) {
		return invalid("Enter a valid email address.")
	}
	if !s.passwordRechecks.take(u.ID) {
		return tooManyAttempts()
	}
	if len(input.CurrentPassword) > 256 || !passwordMatches(u.PasswordHash, input.CurrentPassword) {
		return &apiError{403, "invalid_password", "Current password is incorrect.", nil}
	}
	s.passwordRechecks.reset(u.ID)
	var random [16]byte
	if _, e = rand.Read(random[:]); e != nil {
		return e
	}
	code := hex.EncodeToString(random[:])
	e = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		current, _, e := lockAccountWriter(tx, u.ID, hash)
		if e != nil {
			return e
		}
		if current.PasswordHash != u.PasswordHash || current.Email != u.Email || current.PasswordChangeRequired {
			return conflict()
		}
		if e = checkEmailChangeAddress(tx, current, email); e != nil {
			return e
		}
		// Use the existing mail rate limits with separate account and recipient keys.
		actorKey := "email-change:" + u.ID
		if !s.resetAddresses.take(actorKey) {
			return tooManyAttempts()
		}
		if !s.resetEmails.take("email-change:" + email) {
			s.resetAddresses.refund(actorKey)
			return tooManyAttempts()
		}
		pending := AccountEmailChange{UserID: current.ID, Email: email, PreviousEmail: current.Email, SessionHash: hash, SessionEpoch: current.SessionEpoch, CodeHash: hashToken(code), ExpiresAt: time.Now().UTC().Add(emailChangeTTL)}
		if e = tx.Save(&pending).Error; e != nil {
			return e
		}
		body := "Enter this verification code in Settings → My account to change your Schach Workspace email:\n\n" + code + "\n\nThe code expires in 15 minutes and works once. If you did not request this change, ignore this email."
		return s.enqueueEmail(tx, EmailMessage{To: email, Subject: "Verify your new Schach Workspace email", Body: body}, emailChangeTTL)
	})
	if e != nil {
		return e
	}
	return respond(w, 202, map[string]any{"pendingEmail": email})
}

func (s *Server) confirmEmailChange(w http.ResponseWriter, r *http.Request) error {
	u, hash, e := s.authenticate(r)
	if e != nil {
		return e
	}
	if !s.opts.SelfServiceEmailChangeEnabled {
		return emailChangeDisabled()
	}
	var input struct {
		Code           string `json:"code"`
		ExpectedUserID string `json:"expectedUserId"`
	}
	if e = decode(w, r, &input); e != nil {
		return e
	}
	if input.ExpectedUserID != "" && input.ExpectedUserID != u.ID {
		return conflict()
	}
	invalidCode := &apiError{400, "email_code_invalid", "The verification code is incorrect, expired, or already used. Request a new code if needed.", nil}
	code := strings.ToLower(strings.TrimSpace(input.Code))
	if len(code) != 32 {
		return invalidCode
	}
	if _, e = hex.DecodeString(code); e != nil {
		return invalidCode
	}
	if !s.resetAddresses.take("email-change-confirm:" + u.ID) {
		return tooManyAttempts()
	}
	var email string
	e = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		current, sessions, e := lockAccountWriter(tx, u.ID, hash)
		if e != nil {
			return e
		}
		if current.PasswordChangeRequired {
			return conflict()
		}
		var pending AccountEmailChange
		now := time.Now().UTC()
		e = tx.Where("user_id=? AND session_hash=? AND session_epoch=? AND previous_email=? AND code_hash=? AND expires_at>?", current.ID, hash, current.SessionEpoch, current.Email, hashToken(code), now).First(&pending).Error
		if errors.Is(e, gorm.ErrRecordNotFound) {
			return invalidCode
		}
		if e != nil {
			return e
		}
		if e = checkEmailChangeAddress(tx, current, pending.Email); e != nil {
			return e
		}
		if e = tx.Model(&User{}).Where("id=?", current.ID).Update("email", pending.Email).Error; e != nil {
			if isUniqueViolation(e) {
				return emailChangeUnavailable()
			}
			return e
		}
		// Old mailbox reset links must stop working once the login address changes.
		if e = tx.Model(&PasswordResetToken{}).Where("user_id=? AND used_at IS NULL", current.ID).Update("expires_at", now).Error; e != nil {
			return e
		}
		if e = revokePrincipalSessionsLocked(tx, current.ID, current.SessionEpoch, SessionRevocationScope{Sessions: sessions, PreserveHash: hash}); e != nil {
			return e
		}
		if e = tx.Delete(&pending).Error; e != nil {
			return e
		}
		var memberships []Membership
		if e = tx.Where("user_id=? AND active=?", current.ID, true).Find(&memberships).Error; e != nil {
			return e
		}
		for _, m := range memberships {
			if e = audit(tx, m.CompanyID, "", current.ID, "email_changed", "Account email changed and other sessions signed out."); e != nil {
				return e
			}
		}
		email = pending.Email
		return nil
	})
	if e != nil {
		return e
	}
	s.resetAddresses.reset("email-change-confirm:" + u.ID)
	return respond(w, 200, map[string]any{"email": email})
}
