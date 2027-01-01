package platform

import (
	"net/http"
	"time"

	"gorm.io/gorm"
)

// Delete my account (migration 131). Google Play and the App Store ask that a
// person can delete an account that was made in the app. The person and the
// personal data go; the work (tasks, expenses, messages) belongs to the company
// and stays under formerMemberName.

const formerMemberName = "Former member"

// termsVersion names the terms of use that a person accepts. A new text that
// people have to accept again gets a new version.
const termsVersion = "2027-01"

func (s *Server) accountRulesRoutes() {
	s.route("POST /api/auth/account/delete", s.deleteOwnAccount)
	s.route("POST /api/auth/terms", s.acceptTerms)
}

// lastLeader stops a deletion that would leave a company without anybody who
// can manage it, and says what to do first.
func lastLeader(tx *gorm.DB, cid, code, role string) error {
	var c Company
	if e := tx.Select("name").First(&c, "id=?", cid).Error; e != nil {
		return e
	}
	return &apiError{Status: 409, Code: code, Message: "You are the only " + role + " of " + c.Name + ". Give another person this role first. Then you can delete your account."}
}

// handOverOwnedRooms gives each room of the person to the next one in it: first
// a moderator, then company leadership, then anybody who may own a room. A room
// without such a person is archived. The caller holds the rooms.
func handOverOwnedRooms(tx *gorm.DB, cid, uid string, members []Membership, users map[string]User) error {
	var rooms []Conversation
	if e := tx.Where("company_id=? AND archived=? AND kind<>? AND EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.company_id=conversations.company_id AND cm.conversation_id=conversations.id AND cm.user_id=? AND cm.active=? AND cm.role=?)", cid, false, "dm", uid, true, "owner").Order("id").Find(&rooms).Error; e != nil {
		return e
	}
	roles := map[string]string{}
	for _, m := range members {
		if m.CompanyID == cid && m.Active && m.Role != "viewer" && m.UserID != uid && !users[m.UserID].Suspended {
			roles[m.UserID] = m.Role
		}
	}
	for _, room := range rooms {
		var people []ConversationMember
		if e := tx.Where("company_id=? AND conversation_id=? AND active=? AND user_id<>?", cid, room.ID, true, uid).Order("user_id").Find(&people).Error; e != nil {
			return e
		}
		next, best := "", 0
		shared := false
		for _, p := range people {
			role, ok := roles[p.UserID]
			if !ok {
				continue
			}
			score := 1
			switch {
			case p.Role == "owner":
				shared = true
			case p.Role == "moderator":
				score = 3
			case leadership(role):
				score = 2
			}
			if score > best {
				next, best = p.UserID, score
			}
		}
		if next == "" {
			if e := tx.Model(&Conversation{}).Where("company_id=? AND id=?", cid, room.ID).Update("archived", true).Error; e != nil {
				return e
			}
		} else if !shared {
			if e := tx.Model(&ConversationMember{}).Where("company_id=? AND conversation_id=? AND user_id=?", cid, room.ID, next).Update("role", "owner").Error; e != nil {
				return e
			}
			if e := connectAudit(tx, cid, uid, "room:"+room.ID, "connect_room_owner_transferred", map[string]any{"owner": uid}, map[string]any{"owner": next}); e != nil {
				return e
			}
		}
		if e := tx.Model(&ConversationMember{}).Where("company_id=? AND conversation_id=? AND user_id=?", cid, room.ID, uid).Update("role", "member").Error; e != nil {
			return e
		}
	}
	return nil
}

func (s *Server) deleteOwnAccount(w http.ResponseWriter, r *http.Request) error {
	u, hash, e := s.authenticate(r)
	if e != nil {
		return e
	}
	var input struct {
		Password       string `json:"password"`
		ExpectedUserID string `json:"expectedUserId"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.ExpectedUserID != u.ID {
		return conflict()
	}
	if !s.passwordRechecks.take(u.ID) {
		return tooManyAttempts()
	}
	if !passwordMatches(u.PasswordHash, input.Password) {
		return &apiError{403, "invalid_password", "The password is not correct.", nil}
	}
	s.passwordRechecks.reset(u.ID)
	e = s.endAccount(r.Context(), accountEnd{UserID: u.ID, ActorID: u.ID, SessionHash: hash, Self: true}, func(tx *gorm.DB, current User, memberships, members []Membership, users map[string]User) error {
		if current.PasswordHash != u.PasswordHash || current.Email != u.Email {
			return conflict()
		}
		if current.IsPlatformAdmin {
			var others int64
			if e := tx.Model(&User{}).Where("is_platform_admin=? AND suspended=? AND id<>?", true, false, u.ID).Count(&others).Error; e != nil {
				return e
			}
			if others == 0 {
				return &apiError{Status: 409, Code: "last_platform_admin", Message: "You are the only administrator of this server. Give another person this role first. Then you can delete your account."}
			}
		}
		for _, own := range memberships {
			if !own.Active {
				continue
			}
			for _, m := range members {
				if m.CompanyID != own.CompanyID || m.UserID == u.ID || !m.Active || !leadership(m.Role) || users[m.UserID].Suspended {
					continue
				}
				if e := notification(tx, m.CompanyID, "", m.UserID, "An account was deleted", auditName(current)+" deleted their account. Give their open work to somebody else.", "account_deleted"); e != nil {
					return e
				}
			}
		}
		return erasePersonalData(tx, current)
	})
	if e != nil {
		return e
	}
	s.clearWebSessionCookie(w, cookieName, "/api")
	s.clearWebSessionCookie(w, pageCookieName, "/")
	return respond(w, 200, map[string]any{"ok": true})
}

// erasePersonalData removes what belongs to the person and not to the company.
// Rows that other rows point to stay, without the personal part.
func erasePersonalData(tx *gorm.DB, u User) error {
	now := time.Now().UTC()
	gone := u.ID + "@deleted.invalid"
	own := []any{
		&UserMFA{}, &MFARecovery{}, &PasswordResetToken{}, &AccountEmailChange{}, &ChatHistoryEntry{},
		&CommunicationBookmark{}, &ConnectCalendarConnection{}, &ConnectOAuthState{}, &CommunicationVoIPToken{},
		&Notification{}, &AttentionPreference{}, &GoalReminderPreference{}, &CommunicationPresenceSetting{},
		&CommunicationNotificationRule{}, &CommunicationNotificationSetting{}, &CommunicationBlock{},
	}
	for _, row := range own {
		if e := tx.Where("user_id=?", u.ID).Delete(row).Error; e != nil {
			return e
		}
	}
	if e := tx.Where("sender_id=? AND message_id=''", u.ID).Delete(&ConnectScheduledMessage{}).Error; e != nil {
		return e
	}
	if e := tx.Model(&CommunicationDevice{}).Where("user_id=?", u.ID).Updates(map[string]any{"name": "", "push_token": "", "active": false}).Error; e != nil {
		return e
	}
	if e := tx.Where("to_address=?", u.Email).Delete(&EmailOutbox{}).Error; e != nil {
		return e
	}
	if e := tx.Model(&CompanyInvitation{}).Where("email=? AND status=?", u.Email, "pending").Updates(map[string]any{"status": "revoked", "responded_at": now}).Error; e != nil {
		return e
	}
	if e := tx.Model(&CompanyInvitation{}).Where("email=? OR user_id=?", u.Email, u.ID).Updates(map[string]any{"email": gone, "employee_name": "", "employee_id": ""}).Error; e != nil {
		return e
	}
	if e := tx.Model(&Membership{}).Where("user_id=?", u.ID).Updates(map[string]any{"avatar": "", "employee_id": "", "title": ""}).Error; e != nil {
		return e
	}
	// An empty hash matches no password.
	return tx.Model(&User{}).Where("id=?", u.ID).Updates(map[string]any{"name": formerMemberName, "email": gone, "password_hash": "", "is_platform_admin": false, "deleted_at": now}).Error
}

// acceptTerms keeps which terms of use the person accepted, and when.
func (s *Server) acceptTerms(w http.ResponseWriter, r *http.Request) error {
	u, _, e := s.authenticate(r)
	if e != nil {
		return e
	}
	var input struct {
		Version string `json:"version"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.Version != termsVersion {
		return &apiError{Status: 409, Code: "terms_changed", Message: "The terms of use changed. Read them again."}
	}
	if e := s.db.WithContext(r.Context()).Model(&User{}).Where("id=? AND terms_version<>?", u.ID, termsVersion).Updates(map[string]any{"terms_version": termsVersion, "terms_accepted_at": time.Now().UTC()}).Error; e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true})
}
