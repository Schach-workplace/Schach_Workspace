package platform

import (
	"encoding/json"
	"strings"
	"time"

	"gorm.io/gorm"
)

type personEmailPatch struct {
	Email         string `json:"email"`
	ExpectedEmail string `json:"expectedEmail"`
	ActorPassword string `json:"actorPassword"`
}

// Identity fields are separate from membership fields. Require a snapshot of
// the email the founder edited, since the account can change independently.
func readPersonEmailPatch(fields map[string]json.RawMessage) (*personEmailPatch, error) {
	identity := map[string]json.RawMessage{}
	for _, key := range []string{"email", "expectedEmail", "actorPassword"} {
		if raw, ok := fields[key]; ok {
			identity[key] = raw
			delete(fields, key)
		}
	}
	if len(identity) == 0 {
		return nil, nil
	}
	if len(identity) != 3 {
		return nil, invalid("Changing an email requires the new email, previous email and your current password.")
	}
	var patch personEmailPatch
	if e := applyFields(identity, &patch); e != nil {
		return nil, e
	}
	patch.Email = strings.ToLower(strings.TrimSpace(patch.Email))
	if !validEmail(patch.Email) {
		return nil, invalid("Enter a valid email address.")
	}
	return &patch, nil
}

// The caller holds the company, account and session fences. A founder's
// authority is company-scoped, so a shared global identity must be corrected
// by the account owner using the verified self-service workflow.
func (s *Server) changePersonEmail(tx *gorm.DB, a *access, uid string, patch *personEmailPatch) (bool, error) {
	if patch == nil {
		return false, nil
	}
	if a.Member.Role != "founder" {
		return false, denied()
	}
	if uid == a.User.ID {
		return false, invalid("Change your own email in Settings → My account.")
	}
	u, exists := a.Users[uid]
	if !exists {
		return false, missing()
	}
	if !s.passwordRechecks.take(a.User.ID) {
		return false, tooManyAttempts()
	}
	if len(patch.ActorPassword) > 256 || !passwordMatches(a.User.PasswordHash, patch.ActorPassword) {
		return false, &apiError{400, "invalid_password", "Your current password is incorrect.", nil}
	}
	s.passwordRechecks.reset(a.User.ID)
	if u.Email != patch.ExpectedEmail {
		return false, &apiError{409, "email_changed", "This account's email has changed. Refresh the person and try again.", nil}
	}
	if u.Email == patch.Email {
		return false, nil
	}
	if u.IsPlatformAdmin || u.Suspended {
		return false, &apiError{409, "email_change_restricted", "This account's email cannot be changed through company administration.", nil}
	}
	var otherMemberships int64
	if e := tx.Model(&Membership{}).Where("user_id=? AND company_id<>?", uid, a.Company.ID).Count(&otherMemberships).Error; e != nil {
		return false, e
	}
	if otherMemberships > 0 {
		return false, &apiError{409, "email_change_restricted", "This account belongs to another company too. Ask the employee to change their own email in Settings.", nil}
	}
	if e := checkEmailChangeAddress(tx, u, patch.Email); e != nil {
		return false, e
	}
	// A pending invitation is a separate identity reservation, including
	// expired invitations that can still be resent. A founder correction
	// cannot claim that mailbox on someone else's behalf.
	var reserved int64
	if e := tx.Model(&CompanyInvitation{}).Where("LOWER(email)=? AND status=?", patch.Email, "pending").Count(&reserved).Error; e != nil {
		return false, e
	}
	if reserved > 0 {
		return false, &apiError{409, "email_change_restricted", "This email is unavailable for a company-managed correction. Ask the employee to verify their own email.", nil}
	}
	if e := tx.Model(&User{}).Where("id=?", uid).Update("email", patch.Email).Error; e != nil {
		if isUniqueViolation(e) {
			return false, emailChangeUnavailable()
		}
		return false, e
	}
	// An old mailbox must not be able to reset the corrected account or
	// complete an earlier self-service email change.
	if e := tx.Model(&PasswordResetToken{}).Where("user_id=? AND used_at IS NULL", uid).Update("expires_at", time.Now().UTC()).Error; e != nil {
		return false, e
	}
	if e := tx.Where("user_id=?", uid).Delete(&AccountEmailChange{}).Error; e != nil {
		return false, e
	}
	u.Email = patch.Email
	a.Users[uid] = u
	if e := audit(tx, a.Company.ID, "", a.User.ID, "member_email_changed", uid+": account email corrected and sessions revoked."); e != nil {
		return false, e
	}
	return true, nil
}
