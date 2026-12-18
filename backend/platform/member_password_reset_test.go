package platform

import (
	"strings"
	"testing"
	"time"
)

func TestMemberPasswordResetEmailAndSignIn(t *testing.T) {
	s, mailer := resetServer(t, false)
	admin := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, admin)
	base := "/api/companies/" + cid + "/people/"
	const email, employeeID, newPassword = "reset-employee@example.invalid", "RESET-EMP-001", "New-employee-password!2026"
	uid := addPerson(t, s, admin, cid, email, "member")
	if st, _, _ := req(t, s, "PATCH", base+uid, map[string]any{"employeeId": employeeID}, admin); st != 200 {
		t.Fatal(st)
	}
	oldSession := login(t, s, email)
	path := base + uid + "/password-reset"
	if st, _, _ := req(t, s, "POST", path, map[string]any{}, oldSession); st != 403 {
		t.Fatalf("member reset request: %d", st)
	}
	if st, _, _ := req(t, s, "POST", base+"missing-user/password-reset", map[string]any{}, admin); st != 404 {
		t.Fatalf("missing user: %d", st)
	}
	for i := 0; i < 2; i++ {
		if st, _, _ := req(t, s, "POST", path, map[string]any{}, admin); st != 202 {
			t.Fatalf("admin reset: %d", st)
		}
	}
	// Requesting the link must leave the existing session and password usable.
	if st, _, _ := req(t, s, "GET", "/api/auth/session", nil, oldSession); st != 200 {
		t.Fatal(st)
	}
	if st, _ := loginFrom(t, s, "192.0.2.11:1", "", employeeID, strongPassword); st != 200 {
		t.Fatal(st)
	}
	latest := deliveredToken(t, s, mailer)
	if len(mailer.sent) != 2 || mailer.sent[1].To != email || !strings.Contains(mailer.sent[1].Body, employeeID) {
		t.Fatal("incorrect reset email")
	}
	first := resetLink.FindStringSubmatch(mailer.sent[0].Body)[1]
	if st, _, _ := req(t, s, "POST", "/api/auth/password-reset/confirm", map[string]any{"token": first, "password": newPassword}, nil); st != 400 {
		t.Fatal("superseded link was usable", st)
	}
	if st, _, _ := req(t, s, "POST", "/api/auth/password-reset/confirm", map[string]any{"token": latest, "password": newPassword}, nil); st != 200 {
		t.Fatal(st)
	}
	if st, _, _ := req(t, s, "GET", "/api/auth/session", nil, oldSession); st != 401 {
		t.Fatal("old session was not revoked", st)
	}
	if st, _ := loginFrom(t, s, "192.0.2.11:1", "", email, strongPassword); st != 401 {
		t.Fatal("old password still works", st)
	}
	for _, identifier := range []string{email, employeeID} {
		st, result := loginFrom(t, s, "192.0.2.12:1", "", identifier, newPassword)
		if st != 200 || result["user"].(map[string]any)["id"] != uid {
			t.Fatal(st, result)
		}
	}
	if st, _, _ := req(t, s, "POST", "/api/auth/password-reset/confirm", map[string]any{"token": latest, "password": strongPassword}, nil); st != 400 {
		t.Fatal("reset link was reusable", st)
	}
	var member Membership
	if err := s.db.First(&member, "company_id=? AND user_id=?", cid, uid).Error; err != nil || !member.Active || member.EmployeeID != employeeID || member.Role != "member" {
		t.Fatal("membership changed", err)
	}
	var activity Activity
	if err := s.db.Where("company_id=? AND action=?", cid, "member_password_reset_requested").First(&activity).Error; err != nil {
		t.Fatal(err)
	}
	if strings.Contains(activity.Detail, latest) || strings.Contains(activity.Detail, newPassword) {
		t.Fatal("audit contained reset credentials")
	}
}

func TestMemberPasswordResetRoleStatusAndEmailAvailability(t *testing.T) {
	s, _ := resetServer(t, false)
	owner := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, owner)
	base := "/api/companies/" + cid + "/people/"
	adminID := addPerson(t, s, owner, cid, "company-admin@example.invalid", "admin")
	admin := login(t, s, "company-admin@example.invalid")
	ownerID := me(t, s, owner)
	if st, _, _ := req(t, s, "POST", base+ownerID+"/password-reset", nil, admin); st != 403 {
		t.Fatal(st)
	}
	uid := addPerson(t, s, owner, cid, "inactive@example.invalid", "member")
	if st, _, _ := req(t, s, "PATCH", base+uid, map[string]any{"active": false}, owner); st != 200 {
		t.Fatal(st)
	}
	if st, _, _ := req(t, s, "POST", base+uid+"/password-reset", nil, owner); st != 422 {
		t.Fatal(st)
	}
	s.opts.Mailer = nil
	if st, _, _ := req(t, s, "POST", base+adminID+"/password-reset", nil, owner); st != 503 {
		t.Fatal(st)
	}
	var count int64
	s.db.Model(&PasswordResetToken{}).Count(&count)
	if count != 0 {
		t.Fatal("unauthorized or unavailable request issued a token")
	}
}

func TestMemberPasswordResetRequestsSerializeWithSelfService(t *testing.T) {
	s, _ := resetServer(t, false)
	admin := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, admin)
	const email = "concurrent-reset@example.invalid"
	uid := addPerson(t, s, admin, cid, email, "member")
	start := make(chan struct{})
	results := make(chan int, 2)
	go func() {
		<-start
		st, _, _ := req(t, s, "POST", "/api/companies/"+cid+"/people/"+uid+"/password-reset", map[string]any{}, admin)
		results <- st
	}()
	go func() {
		<-start
		st, _, _ := req(t, s, "POST", "/api/auth/password-reset/request", map[string]any{"email": email}, nil)
		results <- st
	}()
	close(start)
	for i := 0; i < 2; i++ {
		if st := <-results; st != 202 {
			t.Fatal(st)
		}
	}
	var count int64
	if err := s.db.Model(&PasswordResetToken{}).Where("user_id=? AND used_at IS NULL AND expires_at>?", uid, time.Now().UTC()).Count(&count).Error; err != nil || count != 1 {
		t.Fatal(count, err)
	}
}
