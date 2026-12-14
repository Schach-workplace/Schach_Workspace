package platform

import (
	"errors"
	"testing"

	"gorm.io/gorm"
)

func TestPeopleImportFeatureAndRoleGate(t *testing.T) {
	f := newInvitationFixture(t)
	base := "/api/companies/" + f.cid
	body := map[string]any{"departmentsCsv": "department_name\nEngineering\n"}
	_, disabled, _ := req(t, f.s, "GET", base+"/bootstrap", nil, f.founder)
	if disabled["peopleBulkImportEnabled"] != nil {
		t.Fatal("disabled capability was published")
	}
	for _, route := range []string{"preview", "apply"} {
		if status, _, _ := req(t, f.s, "POST", base+"/people/import/"+route, body, f.founder); status != 404 {
			t.Fatalf("disabled %s status = %d", route, status)
		}
	}
	f.s.opts.PeopleBulkImportEnabled = true
	addPerson(t, f.s, f.founder, f.cid, "bulk-member@example.invalid", "member")
	member := login(t, f.s, "bulk-member@example.invalid")
	_, restricted, _ := req(t, f.s, "GET", base+"/bootstrap", nil, member)
	if restricted["peopleBulkImportEnabled"] != nil {
		t.Fatal("member received leadership capability")
	}
	for _, route := range []string{"preview", "apply"} {
		if status, _, _ := req(t, f.s, "POST", base+"/people/import/"+route, body, member); status != 403 {
			t.Fatalf("member %s status = %d", route, status)
		}
	}
	_, enabled, _ := req(t, f.s, "GET", base+"/bootstrap", nil, f.founder)
	if enabled["peopleBulkImportEnabled"] != true {
		t.Fatal("enabled capability missing")
	}
}

func TestPeopleImportPreviewApplyAndRetry(t *testing.T) {
	f := newInvitationFixture(t)
	f.s.opts.PeopleBulkImportEnabled = true
	base := "/api/companies/" + f.cid
	financeOK(t, f.s, "POST", base+"/departments", map[string]any{"name": "Existing"}, f.founder)
	status, _ := f.invite(t, f.founder, "pending@example.invalid", "member")
	if status != 201 {
		t.Fatal("could not create pending fixture", status)
	}
	body := map[string]any{
		"departmentsCsv": "\ufeffdepartment_name,description\r\nExisting,Reuse\r\nDesign,\"Design, research and delivery\"\r\n",
		"employeesCsv":   "email,department_name,role,title,weekly_capacity\nPending@example.invalid,EXISTING,,,\nNew@example.invalid,design,manager,Team lead,32\n",
	}
	preview := financeOK(t, f.s, "POST", base+"/people/import/preview", body, f.founder)
	rows := preview["employees"].([]any)
	if rows[0].(map[string]any)["action"] != "pending" || rows[1].(map[string]any)["action"] != "invite" {
		t.Fatal("incorrect preview actions", rows)
	}
	var count int64
	f.s.db.Model(&Department{}).Where("company_id = ? AND name = ?", f.cid, "Design").Count(&count)
	if count != 0 {
		t.Fatal("preview created a department")
	}
	body["previewKey"], body["retryKey"] = preview["previewKey"], "people-import-retry"
	for i := 0; i < 2; i++ {
		result := financeOK(t, f.s, "POST", base+"/people/import/apply", body, f.founder)
		if result["departmentsCreated"] != float64(1) || result["invitationsQueued"] != float64(1) {
			t.Fatal("unexpected import result", result)
		}
	}
	f.s.db.Model(&CompanyInvitation{}).Where("company_id = ? AND email = ?", f.cid, "pending@example.invalid").Count(&count)
	if count != 1 {
		t.Fatal("existing invitation was replaced")
	}
	f.s.db.Model(&EmailOutbox{}).Where("to_address = ?", "new@example.invalid").Count(&count)
	if count != 1 {
		t.Fatal("retry duplicated queued mail")
	}
	if _, joined := f.member(t, "new@example.invalid"); joined {
		t.Fatal("membership created before invite acceptance")
	}
	var department Department
	if err := f.s.db.Where("company_id = ? AND name = ?", f.cid, "Design").First(&department).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.s.db.Model(&EmailOutbox{}).Where("to_address = ?", "pending@example.invalid").Update("next_attempt_at", gorm.Expr("expires_at")).Error; err != nil {
		t.Fatal(err)
	}
	token := f.lastToken(t)
	status, _, _ = req(t, f.s, "POST", "/api/invitations/join", map[string]any{"token": token, "name": "New Team Lead", "password": strongPassword}, nil)
	if status != 201 {
		t.Fatal("bulk invitation failed to create membership", status)
	}
	m, joined := f.member(t, "new@example.invalid")
	if !joined || m.DepartmentID != department.ID || m.Role != "manager" || m.CapacityHours != 32 || m.Title != "Team lead" {
		t.Fatal("reviewed membership did not persist", m)
	}
}

func TestPeopleImportInvalidStaleAndRollback(t *testing.T) {
	f := newInvitationFixture(t)
	f.s.opts.PeopleBulkImportEnabled = true
	base := "/api/companies/" + f.cid
	body := map[string]any{
		"departmentsCsv": "department_name\nDesign\n",
		"employeesCsv":   "email,department_name\nwrong,Design\nnew@example.invalid,Missing\n",
	}
	invalid := financeOK(t, f.s, "POST", base+"/people/import/preview", body, f.founder)
	if invalid["previewKey"] != nil || len(invalid["issues"].([]any)) != 2 {
		t.Fatal("expected two invalid rows and no preview key", invalid)
	}
	body["employeesCsv"] = "email,department_name\nnew@example.invalid,Design\n"
	preview := financeOK(t, f.s, "POST", base+"/people/import/preview", body, f.founder)
	body["previewKey"], body["retryKey"] = preview["previewKey"], "people-import-stale"
	financeOK(t, f.s, "POST", base+"/departments", map[string]any{"name": "Design"}, f.founder)
	if status, response, _ := req(t, f.s, "POST", base+"/people/import/apply", body, f.founder); status != 409 {
		t.Fatal("stale review was not refused", status, response)
	}
	body["departmentsCsv"] = "department_name\nResearch\n"
	body["employeesCsv"] = "email,department_name\nnew@example.invalid,Research\n"
	delete(body, "previewKey")
	delete(body, "retryKey")
	preview = financeOK(t, f.s, "POST", base+"/people/import/preview", body, f.founder)
	body["previewKey"], body["retryKey"] = preview["previewKey"], "people-import-rollback"
	const hook = "people_import_fail_outbox"
	callbacks := f.s.db.Callback().Create()
	if err := callbacks.Before("gorm:create").Register(hook, func(tx *gorm.DB) {
		if tx.Statement.Table == "email_outbox" {
			tx.AddError(errors.New("injected outbox error"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	defer callbacks.Remove(hook)
	if status, _, _ := req(t, f.s, "POST", base+"/people/import/apply", body, f.founder); status != 500 {
		t.Fatal("outbox failure was not surfaced", status)
	}
	var count int64
	f.s.db.Model(&Department{}).Where("company_id = ? AND name = ?", f.cid, "Research").Count(&count)
	if count != 0 {
		t.Fatal("department escaped rollback")
	}
	f.s.db.Model(&CompanyInvitation{}).Where("company_id = ?", f.cid).Count(&count)
	if count != 0 {
		t.Fatal("invitation escaped rollback")
	}
}
