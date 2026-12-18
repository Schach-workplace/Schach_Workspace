package platform

import (
	"testing"
	"time"
)

func TestPlannedDepartmentHeadAcrossInvitationAcceptance(t *testing.T) {
	f := newInvitationFixture(t)
	f.s.opts.PeopleBulkImportEnabled = true
	base := "/api/companies/" + f.cid
	workbook := staffWorkbook(t,
		[]string{"ID", "Name", "Department", "Email"},
		[]string{"HEAD-1", "Pending Head", "Field Services", "head@example.invalid"},
		[]string{"EARLY-1", "Early Employee", "Field Services", "early@example.invalid"},
		[]string{"LATE-1", "Late Employee", "Field Services", "late@example.invalid"},
		[]string{"OUTSIDE-1", "Outside Employee", "Other Services", "outside@example.invalid"},
	)
	files := map[string]any{"staffWorkbook": workbook}
	preview := financeOK(t, f.s, "POST", base+"/people/import/preview", files, f.founder)
	if len(preview["issues"].([]any)) != 0 {
		t.Fatal(preview)
	}
	files["previewKey"], files["retryKey"] = preview["previewKey"], "planned-reporting-import"
	financeOK(t, f.s, "POST", base+"/people/import/apply", files, f.founder)

	var department Department
	if e := f.s.db.First(&department, "company_id=? AND name=?", f.cid, "Field Services").Error; e != nil {
		t.Fatal(e)
	}
	var headInvite CompanyInvitation
	if e := f.s.db.First(&headInvite, "company_id=? AND employee_id=?", f.cid, "HEAD-1").Error; e != nil {
		t.Fatal(e)
	}
	path := base + "/departments/" + department.ID
	if status, _, _ := req(t, f.s, "PATCH", path, map[string]any{"plannedHeadEmployeeId": "OUTSIDE-1"}, f.founder); status != 422 {
		t.Fatal("cross-department invitation was assigned", status)
	}
	financeOK(t, f.s, "PATCH", path, map[string]any{"plannedHeadEmployeeId": "HEAD-1", "expectedVersion": department.Version}, f.founder)
	var prepared CompanyInvitation
	if e := f.s.db.First(&prepared, "id=?", headInvite.ID).Error; e != nil {
		t.Fatal(e)
	}
	if prepared.Role != headInvite.Role || prepared.TokenHash != headInvite.TokenHash || prepared.Status != "pending" {
		t.Fatal("pending head role or invitation link was not preserved", prepared)
	}
	if _, found := f.member(t, prepared.Email); found {
		t.Fatal("planning created a membership prematurely")
	}
	if e := f.s.db.First(&department, "id=?", department.ID).Error; e != nil || department.HeadID != "" || department.PlannedHeadEmployeeID != "HEAD-1" || department.PlannedHeadInvitationID != headInvite.ID {
		t.Fatal("pending head was not persisted", department, e)
	}
	if _, e := f.s.RunEmailOutbox(t.Context(), 20); e != nil {
		t.Fatal(e)
	}
	if len(f.mailer.sent) != 4 {
		t.Fatal("planning resent invitations", len(f.mailer.sent))
	}
	join := func(email string) Membership {
		t.Helper()
		for _, mail := range f.mailer.sent {
			if mail.To != email {
				continue
			}
			match := invitationLinkPattern.FindStringSubmatch(mail.Body)
			if len(match) != 2 {
				t.Fatal("missing invitation token", email)
			}
			status, body, _ := req(t, f.s, "POST", "/api/invitations/join", map[string]any{"token": match[1], "password": strongPassword}, nil)
			if status != 201 {
				t.Fatal(status, body)
			}
			member, found := f.member(t, email)
			if !found {
				t.Fatal("missing accepted member", email)
			}
			return member
		}
		t.Fatal("missing captured invitation", email)
		return Membership{}
	}
	early := join("early@example.invalid")
	if early.ManagerID != "" {
		t.Fatal("pending head has no user ID yet", early)
	}
	earlySession := login(t, f.s, "early@example.invalid")
	head := join("head@example.invalid")
	if head.Role != "head" || head.ManagerID != "" {
		t.Fatal("head did not join correctly", head)
	}
	if e := f.s.db.First(&department, "id=?", department.ID).Error; e != nil || department.HeadID != head.UserID || department.PlannedHeadInvitationID != "" {
		t.Fatal("department head was not materialized", department, e)
	}
	report, _ := f.member(t, "early@example.invalid")
	if report.ManagerID != head.UserID || report.AccessEpoch != early.AccessEpoch+1 || report.Version != early.Version+1 {
		t.Fatal("earlier employee did not receive the reporting manager", report)
	}
	if status, _, _ := req(t, f.s, "GET", "/api/auth/session", nil, earlySession); status == 200 {
		t.Fatal("old reporting permissions remained active")
	}
	if late := join("late@example.invalid"); late.ManagerID != head.UserID {
		t.Fatal("later employee did not inherit the reporting head", late)
	}
	if outside := join("outside@example.invalid"); outside.ManagerID != "" {
		t.Fatal("unconfigured department was affected", outside)
	}
}

func TestPlannedHeadDoesNotPromoteClearedOrReplacedInvitation(t *testing.T) {
	f := newInvitationFixture(t)
	base := "/api/companies/" + f.cid
	var founder Membership
	if e := f.s.db.First(&founder, "company_id=? AND role=?", f.cid, "founder").Error; e != nil {
		t.Fatal(e)
	}
	department := Department{ID: newID("dep"), CompanyID: f.cid, Name: "Planning", Color: "#6366F1", Version: 1}
	if e := f.s.db.Create(&department).Error; e != nil {
		t.Fatal(e)
	}
	createInvite := func(email, employeeID string) CompanyInvitation {
		t.Helper()
		inv := CompanyInvitation{ID: newID("inv"), CompanyID: f.cid, Email: email, EmployeeID: employeeID,
			Role: "member", DepartmentID: department.ID, CapacityHours: 40, InvitedBy: founder.UserID,
			Status: "pending", CreatedAt: time.Now().UTC(), ExpiresAt: time.Now().UTC().Add(time.Hour)}
		inv.TokenHash = hashToken(inv.ID)
		if e := f.s.db.Create(&inv).Error; e != nil {
			t.Fatal(e)
		}
		return inv
	}
	accept := func(inv CompanyInvitation) Membership {
		t.Helper()
		u := User{ID: newID("usr"), Name: "Invited Person", Email: inv.Email, PasswordHash: "unused", SessionEpoch: 1}
		if e := f.s.acceptInvitation(t.Context(), inv.ID, u.ID, "", &u); e != nil {
			t.Fatal(e)
		}
		m, ok := f.member(t, inv.Email)
		if !ok {
			t.Fatal("missing accepted member")
		}
		return m
	}
	path := base + "/departments/" + department.ID
	cleared := createInvite("cleared-head@example.invalid", "CLEAR-1")
	financeOK(t, f.s, "PATCH", path, map[string]any{"plannedHeadEmployeeId": cleared.EmployeeID, "plannedHeadInvitationId": cleared.ID}, f.founder)
	financeOK(t, f.s, "PATCH", path, map[string]any{"plannedHeadEmployeeId": "", "plannedHeadInvitationId": ""}, f.founder)
	if got := accept(cleared); got.Role != "member" {
		t.Fatal("cleared plan promoted former candidate", got)
	}
	original := createInvite("original-head@example.invalid", "REUSED-1")
	financeOK(t, f.s, "PATCH", path, map[string]any{"plannedHeadEmployeeId": original.EmployeeID, "plannedHeadInvitationId": original.ID}, f.founder)
	financeOK(t, f.s, "POST", base+"/invitations/"+original.ID+"/revoke", nil, f.founder)
	replacement := createInvite("replacement@example.invalid", original.EmployeeID)
	if got := accept(replacement); got.Role != "member" || got.ManagerID != "" {
		t.Fatal("reused employee ID inherited revoked invitation's planned role", got)
	}
	if e := f.s.db.First(&department, "id=?", department.ID).Error; e != nil || department.HeadID != "" {
		t.Fatal("revoked invitation appointed a different person", department, e)
	}
}
