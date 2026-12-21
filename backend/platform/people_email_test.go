package platform

import (
	"testing"
	"time"
)

func TestFounderCorrectsEmployeeEmail(t *testing.T) {
	s, db := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, founder)
	const oldEmail = "employee@example.com"
	const newEmail = "corrected@example.com"
	uid := addPerson(t, s, founder, cid, oldEmail, "member")
	path := "/api/companies/" + cid + "/people/" + uid
	if status, body, _ := req(t, s, "PATCH", path, map[string]any{"employeeId": "SCH-P/2025/1934"}, founder); status != 200 {
		t.Fatalf("assign employee ID: %d %v", status, body)
	}
	oldSession := login(t, s, oldEmail)
	var before User
	if e := db.First(&before, "id=?", uid).Error; e != nil {
		t.Fatal(e)
	}
	var membership Membership
	if e := db.First(&membership, "company_id=? AND user_id=?", cid, uid).Error; e != nil {
		t.Fatal(e)
	}
	now := time.Now().UTC()
	reset := PasswordResetToken{UserID: uid, TokenHash: resetTokenHash("old-password-reset"), CreatedAt: now, ExpiresAt: now.Add(time.Hour)}
	if e := db.Create(&reset).Error; e != nil {
		t.Fatal(e)
	}
	challenge := AccountEmailChange{UserID: uid, Email: "pending@example.com", PreviousEmail: oldEmail, SessionHash: hashToken(oldSession.Value), SessionEpoch: before.SessionEpoch, CodeHash: hashToken("pending-email-change"), ExpiresAt: now.Add(time.Hour)}
	if e := db.Create(&challenge).Error; e != nil {
		t.Fatal(e)
	}
	// The self-service flag defaults off. A founder can still correct an
	// employee's address and membership in one transaction.
	status, body, _ := req(t, s, "PATCH", path, map[string]any{
		"email": " Corrected@Example.com ", "expectedEmail": oldEmail,
		"actorPassword": "A-strong-password!2026", "expectedVersion": membership.Version,
		"role": "manager", "title": "Production manager",
	}, founder)
	if status != 200 {
		t.Fatalf("correct email and role: %d %v", status, body)
	}
	if effect := body["sessionEffect"].(map[string]any); effect["reauthenticate"] != true {
		t.Fatalf("expected session revocation: %v", effect)
	}
	var changed User
	if e := db.First(&changed, "id=?", uid).Error; e != nil {
		t.Fatal(e)
	}
	if changed.Email != newEmail || changed.PasswordHash != before.PasswordHash || changed.SessionEpoch != before.SessionEpoch+1 {
		t.Fatal("email correction changed credentials or did not revoke the session once")
	}
	var updated Membership
	if e := db.First(&updated, "company_id=? AND user_id=?", cid, uid).Error; e != nil {
		t.Fatal(e)
	}
	if updated.ID != membership.ID || updated.EmployeeID != membership.EmployeeID || updated.Role != "manager" || updated.Title != "Production manager" {
		t.Fatalf("membership identity or updates lost: %+v", updated)
	}
	if e := db.First(&reset, "token_hash=?", reset.TokenHash).Error; e != nil || reset.ExpiresAt.After(time.Now().UTC()) {
		t.Fatalf("old password reset remained valid: %v", e)
	}
	var pending int64
	if e := db.Model(&AccountEmailChange{}).Where("user_id=?", uid).Count(&pending).Error; e != nil || pending != 0 {
		t.Fatalf("previous email request remained valid: %v (%d)", e, pending)
	}
	if status, _, _ := req(t, s, "GET", "/api/auth/session", nil, oldSession); status != 401 {
		t.Fatalf("old employee session remained active: %d", status)
	}
	if status, _, _ := req(t, s, "POST", "/api/auth/login", map[string]any{"email": oldEmail, "password": "A-strong-password!2026"}, nil); status != 401 {
		t.Fatalf("old email still signs in: %d", status)
	}
	newSession := login(t, s, newEmail)
	if me(t, s, newSession) != uid || me(t, s, login(t, s, membership.EmployeeID)) != uid {
		t.Fatal("updated email or employee ID did not sign into original account")
	}
	if status, workspace, _ := req(t, s, "GET", "/api/companies/"+cid+"/bootstrap", nil, founder); status != 200 {
		t.Fatalf("founder session or workspace failed: %d", status)
	} else {
		found := false
		for _, entry := range workspace["people"].([]any) {
			person := entry.(map[string]any)
			if person["id"] == uid {
				found = person["email"] == newEmail && person["employeeId"] == membership.EmployeeID
			}
		}
		if !found {
			t.Fatal("people workspace did not reflect the email correction")
		}
	}
	// A subsequent email-only patch has the same security effects.
	if e := db.Model(&User{}).Where("id=?", uid).Update("password_change_required", true).Error; e != nil {
		t.Fatal(e)
	}
	status, body, _ = req(t, s, "PATCH", path, map[string]any{"email": "employee-final@example.com", "expectedEmail": newEmail, "actorPassword": "A-strong-password!2026"}, founder)
	if status != 200 || body["sessionEffect"].(map[string]any)["reauthenticate"] != true {
		t.Fatalf("email-only correction: %d %v", status, body)
	}
	if status, _, _ := req(t, s, "GET", "/api/auth/session", nil, newSession); status != 401 {
		t.Fatalf("email-only correction left the old session active: %d", status)
	}
	if status, session, _ := req(t, s, "POST", "/api/auth/login", map[string]any{"email": "employee-final@example.com", "password": "A-strong-password!2026"}, nil); status != 200 || session["passwordChangeRequired"] != true {
		t.Fatalf("email correction bypassed initial password setup: %d %v", status, session)
	}
	var audits int64
	if e := db.Model(&Activity{}).Where("company_id=? AND user_id=? AND action=?", cid, me(t, s, founder), "member_email_changed").Count(&audits).Error; e != nil || audits != 2 {
		t.Fatalf("email changes were not audited: %v (%d)", e, audits)
	}
}

func TestFounderEmailCorrectionGuards(t *testing.T) {
	s, db := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, founder)
	const employeeEmail = "employee@example.com"
	uid := addPerson(t, s, founder, cid, employeeEmail, "member")
	addPerson(t, s, founder, cid, "leadership@example.com", "admin")
	admin := login(t, s, "leadership@example.com")
	path := "/api/companies/" + cid + "/people/" + uid
	patch := func(email, expected, password string) map[string]any {
		return map[string]any{"email": email, "expectedEmail": expected, "actorPassword": password}
	}
	const password = "A-strong-password!2026"
	if status, _, _ := req(t, s, "PATCH", path, patch("other@example.com", employeeEmail, password), admin); status != 403 {
		t.Fatalf("nonfounder corrected an employee email: %d", status)
	}
	if status, _, _ := req(t, s, "PATCH", path, patch("other@example.com", employeeEmail, "wrong"), founder); status != 400 {
		t.Fatalf("incorrect founder password accepted: %d", status)
	}
	if status, _, _ := req(t, s, "PATCH", path, patch("other@example.com", "stale@example.com", password), founder); status != 409 {
		t.Fatalf("stale email accepted: %d", status)
	}
	if status, _, _ := req(t, s, "PATCH", path, patch("LEADERSHIP@example.com", employeeEmail, password), founder); status != 409 {
		t.Fatalf("duplicate email accepted: %d", status)
	}
	if status, _, _ := req(t, s, "PATCH", path, map[string]any{"email": "other@example.com", "title": "changed"}, founder); status != 422 {
		t.Fatalf("missing password and email snapshot accepted: %d", status)
	}
	selfPath := "/api/companies/" + cid + "/people/" + me(t, s, founder)
	if status, _, _ := req(t, s, "PATCH", selfPath, patch("other@example.com", "founder@example.com", password), founder); status != 422 {
		t.Fatalf("self-service flag bypassed through People: %d", status)
	}
	if e := db.Model(&User{}).Where("id=?", uid).Update("is_platform_admin", true).Error; e != nil {
		t.Fatal(e)
	}
	if status, _, _ := req(t, s, "PATCH", path, patch("other@example.com", employeeEmail, password), founder); status != 409 {
		t.Fatalf("platform administrator email correction accepted: %d", status)
	}
	if e := db.Model(&User{}).Where("id=?", uid).Update("is_platform_admin", false).Error; e != nil {
		t.Fatal(e)
	}
	cofounderEmail := "cofounder@example.com"
	cofounderID := addPerson(t, s, founder, cid, cofounderEmail, "founder")
	cofounderPath := "/api/companies/" + cid + "/people/" + cofounderID
	if status, body, _ := req(t, s, "PATCH", cofounderPath, patch("cofounder-corrected@example.com", cofounderEmail, password), founder); status != 200 {
		t.Fatalf("company-scoped cofounder correction failed: %d %v", status, body)
	}
	status, company, _ := req(t, s, "POST", "/api/companies", map[string]any{"name": "Second tenant", "slug": "second-tenant"}, founder)
	if status != 200 {
		t.Fatalf("create second tenant: %d %v", status, company)
	}
	secondCID := company["id"].(string)
	foreignUID := addPerson(t, s, founder, secondCID, "foreign@example.com", "member")
	if status, _, _ := req(t, s, "PATCH", "/api/companies/"+cid+"/people/"+foreignUID, patch("other@example.com", "foreign@example.com", password), founder); status != 404 {
		t.Fatalf("foreign company employee target accepted: %d", status)
	}
	// Even an expired pending invitation can be resent, so its address
	// cannot be claimed by another employee through a founder correction.
	now := time.Now().UTC()
	invitation := CompanyInvitation{ID: newID("inv"), CompanyID: secondCID, Email: "invited@example.com", Role: "member", CapacityHours: 40, InvitedBy: me(t, s, founder), TokenHash: hashToken("invitation"), Status: "pending", CreatedAt: now.Add(-2 * time.Hour), ExpiresAt: now.Add(-time.Hour)}
	if e := db.Create(&invitation).Error; e != nil {
		t.Fatal(e)
	}
	if status, _, _ := req(t, s, "PATCH", path, patch(invitation.Email, employeeEmail, password), founder); status != 409 {
		t.Fatalf("pending invitation email was claimed: %d", status)
	}
	if sharedUID := addPerson(t, s, founder, secondCID, employeeEmail, "member"); sharedUID != uid {
		t.Fatal("expected shared identity")
	}
	proposed := patch("other@example.com", employeeEmail, password)
	proposed["title"] = "changed"
	if status, _, _ := req(t, s, "PATCH", path, proposed, founder); status != 409 {
		t.Fatalf("shared identity correction accepted: %d", status)
	}
	var member Membership
	if e := db.First(&member, "company_id=? AND user_id=?", cid, uid).Error; e != nil || member.Title != "" {
		t.Fatalf("rejected identity update partially saved the membership: %v (%s)", e, member.Title)
	}
	if me(t, s, login(t, s, employeeEmail)) != uid {
		t.Fatal("a rejected patch changed the employee login")
	}
}
