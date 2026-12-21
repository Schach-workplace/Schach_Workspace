package platform

import (
	"net/http"
	"regexp"
	"strings"
	"testing"
	"time"
)

const (
	selfEmailStatusPath  = "/api/auth/email"
	selfEmailRequestPath = "/api/auth/email/request"
	selfEmailConfirmPath = "/api/auth/email/confirm"
)

func expectEmailChangeResponse(t *testing.T, s *Server, method, path string, body any, cookie *http.Cookie, wantStatus int, wantCode string) map[string]any {
	t.Helper()
	status, result, _ := req(t, s, method, path, body, cookie)
	if status != wantStatus {
		t.Fatalf("%s %s returned %d, want %d: %v", method, path, status, wantStatus, result)
	}
	if wantCode != "" {
		if problem, ok := result["error"].(map[string]any); !ok || problem["code"] != wantCode {
			t.Fatalf("%s %s expected %s, got %v", method, path, wantCode, result)
		}
	}
	return result
}

var verificationCodeLine = regexp.MustCompile(`(?m)^([a-f0-9]{32})$`)

func deliveredEmailChangeCode(t *testing.T, s *Server, mailer *captureMailer, address string) string {
	t.Helper()
	if _, err := s.RunEmailOutbox(t.Context(), 20); err != nil {
		t.Fatal(err)
	}
	mailer.mu.Lock()
	defer mailer.mu.Unlock()
	if len(mailer.sent) == 0 {
		t.Fatal("no verification email was delivered")
	}
	message := mailer.sent[len(mailer.sent)-1]
	if message.To != address {
		t.Fatalf("verification was delivered to %q, want %q", message.To, address)
	}
	match := verificationCodeLine.FindStringSubmatch(message.Body)
	if match == nil {
		t.Fatal("verification email is missing its code")
	}
	return match[1]
}

func TestSelfServiceEmailChangePreservesAccountAndEmployeeLogin(t *testing.T) {
	s, mailer := resetServer(t, true)
	founder := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, founder)
	const oldAddress, newAddress, employeeID = "staff@example.invalid", "updated-staff@example.invalid", "EMP-A/2026/4321"
	uid := addPerson(t, s, founder, cid, oldAddress, "member")
	if status, body, _ := req(t, s, "PATCH", "/api/companies/"+cid+"/people/"+uid, map[string]any{"employeeId": employeeID}, founder); status != 200 {
		t.Fatalf("assign employee ID: %d %v", status, body)
	}
	var beforeMembership Membership
	var beforeUser User
	if err := s.db.First(&beforeMembership, "user_id=? AND company_id=?", uid, cid).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.db.First(&beforeUser, "id=?", uid).Error; err != nil {
		t.Fatal(err)
	}
	current := login(t, s, employeeID)
	otherSession := login(t, s, oldAddress)
	requestReset(t, s, oldAddress)
	oldResetToken := deliveredToken(t, s, mailer)
	s.opts.SelfServiceEmailChangeEnabled = true
	status := expectEmailChangeResponse(t, s, "GET", selfEmailStatusPath, nil, current, 200, "")
	if status["enabled"] != true || status["mailAvailable"] != true {
		t.Fatal(status)
	}
	result := expectEmailChangeResponse(t, s, "POST", selfEmailRequestPath, map[string]any{"email": " UPDATED-STAFF@example.invalid ", "currentPassword": strongPassword, "expectedUserId": uid}, current, 202, "")
	if result["pendingEmail"] != newAddress || result["code"] != nil {
		t.Fatal("the response must report the normalized pending email without exposing the code", result)
	}
	code := deliveredEmailChangeCode(t, s, mailer, newAddress)
	var change AccountEmailChange
	if err := s.db.First(&change, "user_id=?", uid).Error; err != nil {
		t.Fatal(err)
	}
	if change.CodeHash != hashToken(code) || change.CodeHash == code || change.SessionHash != hashToken(current.Value) {
		t.Fatal("verification must be stored as a hash and tied to the requesting session")
	}
	status = expectEmailChangeResponse(t, s, "GET", selfEmailStatusPath, nil, current, 200, "")
	if status["pendingEmail"] != newAddress {
		t.Fatal(status)
	}
	session := expectEmailChangeResponse(t, s, "GET", "/api/auth/session", nil, current, 200, "")
	if session["user"].(map[string]any)["email"] != oldAddress {
		t.Fatal("new address took effect before verification")
	}
	status = expectEmailChangeResponse(t, s, "GET", selfEmailStatusPath, nil, otherSession, 200, "")
	if status["pendingEmail"] != nil {
		t.Fatal("another session must not see this pending verification")
	}
	wrongCode := "0" + code[1:]
	if wrongCode == code {
		wrongCode = "1" + code[1:]
	}
	expectEmailChangeResponse(t, s, "POST", selfEmailConfirmPath, map[string]any{"code": wrongCode}, current, 400, "email_code_invalid")
	expectEmailChangeResponse(t, s, "POST", selfEmailConfirmPath, map[string]any{"code": code}, otherSession, 400, "email_code_invalid")
	expectEmailChangeResponse(t, s, "POST", selfEmailConfirmPath, map[string]any{"code": code}, founder, 400, "email_code_invalid")
	result = expectEmailChangeResponse(t, s, "POST", selfEmailConfirmPath, map[string]any{"code": strings.ToUpper(code), "expectedUserId": uid}, current, 200, "")
	if result["email"] != newAddress {
		t.Fatal(result)
	}
	session = expectEmailChangeResponse(t, s, "GET", "/api/auth/session", nil, current, 200, "")
	if session["user"].(map[string]any)["email"] != newAddress || session["user"].(map[string]any)["id"] != uid {
		t.Fatal("requesting session must remain signed in to the original user", session)
	}
	expectEmailChangeResponse(t, s, "GET", "/api/auth/session", nil, otherSession, 401, "")
	expectEmailChangeResponse(t, s, "GET", "/api/auth/session", nil, founder, 200, "")
	expectEmailChangeResponse(t, s, "POST", selfEmailConfirmPath, map[string]any{"code": code}, current, 400, "email_code_invalid")
	expectEmailChangeResponse(t, s, "POST", "/api/auth/password-reset/confirm", map[string]any{"token": oldResetToken, "password": "Replacement123!"}, nil, 400, "reset_link_invalid")
	expectEmailChangeResponse(t, s, "POST", "/api/auth/login", map[string]any{"email": oldAddress, "password": strongPassword}, nil, 401, "")
	for _, identifier := range []string{newAddress, employeeID} {
		if me(t, s, login(t, s, identifier)) != uid {
			t.Fatalf("%q failed to resolve to the original account", identifier)
		}
	}
	var afterMembership Membership
	var afterUser User
	if err := s.db.First(&afterMembership, "id=?", beforeMembership.ID).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.db.First(&afterUser, "id=?", uid).Error; err != nil {
		t.Fatal(err)
	}
	if afterMembership != beforeMembership || afterUser.ID != beforeUser.ID || afterUser.Name != beforeUser.Name || afterUser.PasswordHash != beforeUser.PasswordHash || afterUser.Email != newAddress {
		t.Fatal("email update changed account identity, password, or membership details")
	}
	workspace := expectEmailChangeResponse(t, s, "GET", "/api/companies/"+cid+"/workspace", nil, founder, 200, "")
	var found bool
	for _, row := range workspace["people"].([]any) {
		person := row.(map[string]any)
		if person["id"] == uid {
			found = person["email"] == newAddress && person["employeeId"] == employeeID
		}
	}
	if !found {
		t.Fatal("the company roster did not show the changed email on the original employee")
	}
}

func TestSelfServiceEmailChangeFlagAndVerificationGuards(t *testing.T) {
	s, mailer := resetServer(t, false)
	const oldAddress, newAddress = "founder@example.com", "new@example.invalid"
	current := login(t, s, oldAddress)
	uid := me(t, s, current)
	cid := firstCompany(t, s, current)
	other := addPerson(t, s, current, cid, "occupied@example.invalid", "member")
	input := map[string]any{"email": newAddress, "currentPassword": strongPassword, "expectedUserId": uid}
	status := expectEmailChangeResponse(t, s, "GET", selfEmailStatusPath, nil, current, 200, "")
	if status["enabled"] != false {
		t.Fatal("self-service email changes must default to disabled", status)
	}
	expectEmailChangeResponse(t, s, "POST", selfEmailRequestPath, input, current, 403, "email_change_disabled")
	expectEmailChangeResponse(t, s, "POST", selfEmailConfirmPath, map[string]any{"code": strings.Repeat("a", 32)}, current, 403, "email_change_disabled")
	s.opts.SelfServiceEmailChangeEnabled = true
	expectEmailChangeResponse(t, s, "GET", selfEmailStatusPath, nil, nil, 401, "")
	expectEmailChangeResponse(t, s, "POST", selfEmailRequestPath, input, nil, 401, "")
	expectEmailChangeResponse(t, s, "POST", selfEmailConfirmPath, map[string]any{"code": strings.Repeat("a", 32)}, nil, 401, "")
	for _, test := range []struct {
		email, password, expectedUserID string
		status                          int
		code                            string
	}{
		{"not-an-email", strongPassword, uid, 422, ""},
		{oldAddress, strongPassword, uid, 422, ""},
		{"Occupied@Example.Invalid", strongPassword, uid, 409, "email_unavailable"},
		{newAddress, "wrong-password", uid, 403, "invalid_password"},
		{newAddress, strongPassword, other, 409, ""},
	} {
		expectEmailChangeResponse(t, s, "POST", selfEmailRequestPath, map[string]any{"email": test.email, "currentPassword": test.password, "expectedUserId": test.expectedUserID}, current, test.status, test.code)
	}
	var count int64
	if err := s.db.Model(&AccountEmailChange{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatal("invalid requests created a pending verification", count, err)
	}
	if err := s.db.Model(&EmailOutbox{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatal("invalid requests queued verification email", count, err)
	}
	s.opts.Mailer = nil
	status = expectEmailChangeResponse(t, s, "GET", selfEmailStatusPath, nil, current, 200, "")
	if status["mailAvailable"] != false {
		t.Fatal(status)
	}
	expectEmailChangeResponse(t, s, "POST", selfEmailRequestPath, input, current, 503, "email_delivery_unavailable")
	s.opts.Mailer = mailer
	expectEmailChangeResponse(t, s, "POST", selfEmailRequestPath, input, current, 202, "")
	firstCode := deliveredEmailChangeCode(t, s, mailer, newAddress)
	s.opts.SelfServiceEmailChangeEnabled = false
	status = expectEmailChangeResponse(t, s, "GET", selfEmailStatusPath, nil, current, 200, "")
	if status["enabled"] != false || status["pendingEmail"] != nil {
		t.Fatal(status)
	}
	expectEmailChangeResponse(t, s, "POST", selfEmailConfirmPath, map[string]any{"code": firstCode}, current, 403, "email_change_disabled")
	s.opts.SelfServiceEmailChangeEnabled = true
	expectEmailChangeResponse(t, s, "POST", selfEmailRequestPath, input, current, 202, "")
	secondCode := deliveredEmailChangeCode(t, s, mailer, newAddress)
	if firstCode == secondCode {
		t.Fatal("resending must generate a new verification code")
	}
	expectEmailChangeResponse(t, s, "POST", selfEmailConfirmPath, map[string]any{"code": firstCode}, current, 400, "email_code_invalid")
	if err := s.db.Model(&AccountEmailChange{}).Where("user_id=?", uid).Update("expires_at", time.Now().UTC().Add(-time.Minute)).Error; err != nil {
		t.Fatal(err)
	}
	status = expectEmailChangeResponse(t, s, "GET", selfEmailStatusPath, nil, current, 200, "")
	if status["pendingEmail"] != nil {
		t.Fatal("expired verification must not be shown as pending", status)
	}
	expectEmailChangeResponse(t, s, "POST", selfEmailConfirmPath, map[string]any{"code": secondCode}, current, 400, "email_code_invalid")
	expectEmailChangeResponse(t, s, "POST", selfEmailRequestPath, input, current, 202, "")
	thirdCode := deliveredEmailChangeCode(t, s, mailer, newAddress)
	// Another account may claim an address between the request and confirmation.
	addPerson(t, s, current, cid, newAddress, "member")
	expectEmailChangeResponse(t, s, "POST", selfEmailConfirmPath, map[string]any{"code": thirdCode, "expectedUserId": uid}, current, 409, "email_unavailable")
	session := expectEmailChangeResponse(t, s, "GET", "/api/auth/session", nil, current, 200, "")
	if session["user"].(map[string]any)["email"] != oldAddress {
		t.Fatal("invalid or incomplete verification modified the account")
	}
}
