package platform

import (
	"bytes"
	"net/http"
	"os"
	"testing"
)

func TestBulkInvitedEmployeeSetsPersonalPasswordOnce(t *testing.T) {
	f := newInvitationFixture(t)
	f.s.opts.PeopleBulkImportEnabled = true
	const email = "provisioned-employee@example.invalid"
	const employeeID = "EMP-ONBOARD/001"
	const personalPassword = "Fictional-personal-password!2026"
	root := "/api/companies/" + f.cid
	workbook := staffWorkbook(t, []string{"ID", "Name", "Department", "Designation", "Email"}, []string{employeeID, "Provisioned Employee", "Field Operations", "Engineer", email})
	files := map[string]any{"staffWorkbook": workbook}
	preview := financeOK(t, f.s, "POST", root+"/people/import/preview", files, f.founder)
	files["previewKey"], files["retryKey"] = preview["previewKey"], "initial-password-invite"
	financeOK(t, f.s, "POST", root+"/people/import/apply", files, f.founder)
	var invitation CompanyInvitation
	if e := f.s.db.First(&invitation, "company_id=? AND email=?", f.cid, email).Error; e != nil {
		t.Fatal(e)
	}
	// The production activation script first creates a user with the temporary
	// password, then signs in and accepts the employee invitation on their behalf.
	f.existingAccount(t, email)
	operatorSession := login(t, f.s, email)
	if st, body, _ := req(t, f.s, "POST", "/api/invitations/"+invitation.ID+"/accept", nil, operatorSession); st != 200 {
		t.Fatal(st, body)
	}
	if st, _, _ := req(t, f.s, "POST", "/api/auth/logout", nil, operatorSession); st != 200 {
		t.Fatal("operator session logout failed", st)
	}
	member, exists := f.member(t, email)
	if !exists || !member.Active || member.EmployeeID != employeeID || member.DepartmentID != invitation.DepartmentID || member.Title != invitation.Title {
		t.Fatalf("activated employee does not match invitation: %+v", member)
	}
	if e := f.s.db.First(&invitation, "id=?", invitation.ID).Error; e != nil || invitation.Status != "accepted" {
		t.Fatal("invitation was not completed", e, invitation.Status)
	}
	// The employee ID is now usable immediately with the temporary password.
	cookie := login(t, f.s, employeeID)
	other := login(t, f.s, email)
	assertRequired := func(c *http.Cookie) {
		t.Helper()
		st, body, _ := req(t, f.s, "GET", "/api/auth/session", nil, c)
		if st != 200 || body["passwordChangeRequired"] != true || len(body["companies"].([]any)) != 1 {
			t.Fatal("initial-password session missing", st, body)
		}
	}
	assertRequired(cookie)
	assertRequired(other)
	if st, body, _ := req(t, f.s, "GET", root+"/bootstrap", nil, cookie); st != 403 || body["error"].(map[string]any)["code"] != "password_change_required" {
		t.Fatal("temporary password session has workspace access", st, body)
	}
	change := func(current, next, expected string) int {
		st, _, _ := req(t, f.s, "POST", "/api/auth/password", map[string]any{"currentPassword": current, "newPassword": next, "expectedUserId": expected}, cookie)
		return st
	}
	if st := change(strongPassword, personalPassword, "another-account"); st != 409 {
		t.Fatal("wrong account was not rejected", st)
	}
	if st := change("incorrect-current-password", personalPassword, member.UserID); st != 403 {
		t.Fatal("incorrect current password was not rejected", st)
	}
	if st := change(strongPassword, strongPassword, member.UserID); st != 422 {
		t.Fatal("temporary password could be reused", st)
	}
	assertRequired(cookie)
	if st := change(strongPassword, personalPassword, member.UserID); st != 200 {
		t.Fatal("personal password was not saved", st)
	}
	if st, body, _ := req(t, f.s, "GET", "/api/auth/session", nil, cookie); st != 200 || body["passwordChangeRequired"] == true {
		t.Fatal("completed password setup did not persist", st, body)
	}
	if st, _, _ := req(t, f.s, "GET", root+"/bootstrap", nil, cookie); st != 200 {
		t.Fatal("active employee cannot open workspace", st)
	}
	if st, _, _ := req(t, f.s, "GET", "/api/auth/session", nil, other); st != 401 {
		t.Fatal("other temporary password session was not revoked", st)
	}
	if st, _, _ := req(t, f.s, "POST", "/api/auth/login", map[string]any{"email": employeeID, "password": strongPassword}, nil); st != 401 {
		t.Fatal("temporary password still works", st)
	}
	for _, identifier := range []string{employeeID, email} {
		st, body, _ := req(t, f.s, "POST", "/api/auth/login", map[string]any{"email": identifier, "password": personalPassword}, nil)
		if st != 200 || body["passwordChangeRequired"] == true {
			t.Fatal("personal password login requires setup again", identifier, st, body)
		}
	}
}

func TestExplicitTemporaryPasswordAccountCanAcceptInvitation(t *testing.T) {
	f := newInvitationFixture(t)
	const email = "explicit-provisioned@example.invalid"
	f.existingAccount(t, email)
	if st, body := f.invite(t, f.founder, email, "member"); st != 201 {
		t.Fatal(st, body)
	}
	if e := f.s.db.Model(&User{}).Where("email=?", email).Update("password_change_required", true).Error; e != nil {
		t.Fatal(e)
	}
	var invitation CompanyInvitation
	if e := f.s.db.First(&invitation, "company_id=? AND email=?", f.cid, email).Error; e != nil {
		t.Fatal(e)
	}
	cookie := login(t, f.s, email)
	if st, body, _ := req(t, f.s, "POST", "/api/invitations/"+invitation.ID+"/accept", nil, cookie); st != 200 {
		t.Fatal(st, body)
	}
	if member, ok := f.member(t, email); !ok || !member.Active {
		t.Fatal("employee is not active", member)
	}
}

func TestMigration111PreservesExistingPasswords(t *testing.T) {
	for _, direction := range []string{"up", "down"} {
		name := "111_initial_password_change." + direction + ".sql"
		standalone, e := os.ReadFile("../migrations/" + name)
		if e != nil {
			t.Fatal(e)
		}
		encore, e := os.ReadFile("../../encore/api/migrations/" + name)
		if e != nil || !bytes.Equal(standalone, encore) {
			t.Fatal("migration mirror differs", direction, e)
		}
	}
	s, db := testServer(t)
	if db.Dialector.Name() != "postgres" {
		t.Skip("versioned SQL migration upgrade requires PostgreSQL")
	}
	for _, direction := range []string{"down", "up"} {
		sql, e := os.ReadFile("../migrations/111_initial_password_change." + direction + ".sql")
		if e != nil {
			t.Fatal(e)
		}
		if e := db.Exec(string(sql)).Error; e != nil {
			t.Fatal("migration", direction, e)
		}
	}
	status, body, _ := req(t, s, "POST", "/api/auth/login", map[string]any{"email": "founder@example.com", "password": strongPassword}, nil)
	if status != 200 || body["passwordChangeRequired"] == true {
		t.Fatal("existing user must retain normal password login", status, body)
	}
}
