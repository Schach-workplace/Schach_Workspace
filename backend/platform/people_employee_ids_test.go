package platform

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"encoding/xml"
	"fmt"
	"testing"
)

func employeeWorkbook(t *testing.T, rows ...[2]string) string {
	t.Helper()
	data := [][]string{{"ID", "Name"}}
	for _, row := range rows {
		data = append(data, row[:])
	}
	return staffWorkbook(t, data...)
}

func staffWorkbook(t *testing.T, rows ...[]string) string {
	t.Helper()
	var data bytes.Buffer
	book := zip.NewWriter(&data)
	sheet, err := book.Create("xl/worksheets/sheet1.xml")
	if err != nil {
		t.Fatal(err)
	}
	fmt.Fprint(sheet, `<worksheet><sheetData>`)
	for i, row := range rows {
		fmt.Fprintf(sheet, `<row r="%d">`, i+1)
		for j, value := range row {
			fmt.Fprintf(sheet, `<c r="%c%d" t="inlineStr"><is><t>`, 'C'+j, i+1)
			if err := xml.EscapeText(sheet, []byte(value)); err != nil {
				t.Fatal(err)
			}
			fmt.Fprint(sheet, `</t></is></c>`)
		}
		fmt.Fprint(sheet, `</row>`)
	}
	fmt.Fprint(sheet, `</sheetData></worksheet>`)
	if err := book.Close(); err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(data.Bytes())
}

func TestStaffWorkbookInvitesNewEmployeeWithDepartmentAndID(t *testing.T) {
	f := newInvitationFixture(t)
	f.s.opts.PeopleBulkImportEnabled = true
	base := "/api/companies/" + f.cid
	const id, email = "EMP-A/2026/1234", "new-staff@example.invalid"
	workbook := staffWorkbook(t, []string{"ID", "Name", "Department", "Designation", "Email"}, []string{id, "New Staff", "Field Services", "Site Engineer", email})
	files := map[string]any{"staffWorkbook": workbook}
	preview := financeOK(t, f.s, "POST", base+"/people/import/preview", files, f.founder)
	if len(preview["issues"].([]any)) != 0 || len(preview["departments"].([]any)) != 1 || preview["employees"].([]any)[0].(map[string]any)["action"] != "invite" {
		t.Fatal(preview)
	}
	var count int64
	f.s.db.Model(&Department{}).Where("company_id=? AND name=?", f.cid, "Field Services").Count(&count)
	if count != 0 {
		t.Fatal("preview created department")
	}
	files["previewKey"], files["retryKey"] = preview["previewKey"], "staff-invite-retry"
	for i := 0; i < 2; i++ {
		result := financeOK(t, f.s, "POST", base+"/people/import/apply", files, f.founder)
		if result["departmentsCreated"] != float64(1) || result["invitationsQueued"] != float64(1) {
			t.Fatal(result)
		}
	}
	var department Department
	if err := f.s.db.First(&department, "company_id=? AND name=?", f.cid, "Field Services").Error; err != nil {
		t.Fatal(err)
	}
	var inv CompanyInvitation
	if err := f.s.db.First(&inv, "company_id=? AND email=? AND status=?", f.cid, email, "pending").Error; err != nil {
		t.Fatal(err)
	}
	if inv.EmployeeID != id || inv.EmployeeName != "New Staff" || inv.DepartmentID != department.ID || inv.Title != "Site Engineer" || inv.Role != "member" {
		t.Fatal(inv)
	}
	if _, found := f.member(t, email); found {
		t.Fatal("invitation created membership before acceptance")
	}
	duplicate := financeOK(t, f.s, "POST", base+"/people/import/preview", map[string]any{"staffWorkbook": workbook}, f.founder)
	if duplicate["employees"].([]any)[0].(map[string]any)["action"] != "pending" {
		t.Fatal(duplicate)
	}
	other := addPerson(t, f.s, f.founder, f.cid, "other-reservation@example.invalid", "viewer")
	if status, _, _ := req(t, f.s, "PATCH", base+"/people/"+other, map[string]any{"employeeId": id}, f.founder); status != 422 {
		t.Fatal("reserved ID was not rejected", status)
	}
	// Mail is captured by the test fixture, so the complete email-link journey
	// runs without sending a real invitation to any address.
	token := f.lastToken(t)
	if len(f.mailer.sent) != 1 {
		t.Fatal("retry duplicated email", len(f.mailer.sent))
	}
	status, _, w := req(t, f.s, "POST", "/api/invitations/join", map[string]any{"token": token, "password": strongPassword}, nil)
	if status != 201 {
		t.Fatal(status, w.Body.String())
	}
	member, found := f.member(t, email)
	if !found || member.EmployeeID != id || member.DepartmentID != department.ID || member.Title != inv.Title {
		t.Fatal(member, found)
	}
	for _, identifier := range []string{email, id} {
		c := login(t, f.s, identifier)
		_, session, _ := req(t, f.s, "GET", "/api/auth/session", nil, c)
		if session["passwordChangeRequired"] == true {
			t.Fatal("an employee who chose their own password must not see temporary-password setup")
		}
		user := session["user"].(map[string]any)
		if user["id"] != member.UserID || user["name"] != "New Staff" {
			t.Fatal(user)
		}
	}
	preview = financeOK(t, f.s, "POST", base+"/people/import/preview", map[string]any{"staffWorkbook": workbook}, f.founder)
	if preview["employees"].([]any)[0].(map[string]any)["action"] != "member" {
		t.Fatal(preview)
	}
}

func TestStaffWorkbookRejectsIncompleteEmailWithoutWrites(t *testing.T) {
	f := newInvitationFixture(t)
	f.s.opts.PeopleBulkImportEnabled = true
	base := "/api/companies/" + f.cid
	workbook := staffWorkbook(t, []string{"ID", "Name", "Email", "Department"}, []string{"EMP-1", "Valid Name", "valid@example.invalid", "Site"}, []string{"EMP-2", "Invalid Name", "missing@exampleinvalid", "Site"})
	preview := financeOK(t, f.s, "POST", base+"/people/import/preview", map[string]any{"staffWorkbook": workbook}, f.founder)
	issues := preview["issues"].([]any)
	if len(issues) != 1 || issues[0].(map[string]any)["row"] != float64(3) || preview["previewKey"] != nil {
		t.Fatal(preview)
	}
	var count int64
	f.s.db.Model(&CompanyInvitation{}).Where("company_id=?", f.cid).Count(&count)
	if count != 0 {
		t.Fatal("preview wrote invitations")
	}
}

func TestStaffWorkbookAssignsIDToCSVInvitationWithoutResending(t *testing.T) {
	f := newInvitationFixture(t)
	f.s.opts.PeopleBulkImportEnabled = true
	base := "/api/companies/" + f.cid
	const email, employeeID = "csv-staff@example.invalid", "EMP-CSV/2026/01"
	// The CSV may contain two employees with the same name and distinct emails.
	uid := addPerson(t, f.s, f.founder, f.cid, "same-name@example.invalid", "member")
	var existing User
	if err := f.s.db.First(&existing, "id=?", uid).Error; err != nil {
		t.Fatal(err)
	}
	name := existing.Name
	unknown := staffWorkbook(t, []string{"ID", "Name", "Email"}, []string{"EMP-UNKNOWN", name, "uninvited@example.invalid"})
	unknownPreview := financeOK(t, f.s, "POST", base+"/people/import/preview", map[string]any{"staffWorkbook": unknown}, f.founder)
	if len(unknownPreview["issues"].([]any)) != 1 || unknownPreview["previewKey"] != nil {
		t.Fatal("unverified name collision should remain blocked", unknownPreview)
	}
	files := map[string]any{"departmentsCsv": "department_name\nSite\n", "employeesCsv": "email,department_name,title\n" + email + ",Site,Engineer\n"}
	preview := financeOK(t, f.s, "POST", base+"/people/import/preview", files, f.founder)
	files["previewKey"], files["retryKey"] = preview["previewKey"], "csv-invite"
	financeOK(t, f.s, "POST", base+"/people/import/apply", files, f.founder)
	var before CompanyInvitation
	if err := f.s.db.First(&before, "company_id=? AND email=?", f.cid, email).Error; err != nil {
		t.Fatal(err)
	}
	workbook := staffWorkbook(t, []string{"ID", "Name", "Email", "Department", "Designation"}, []string{employeeID, name, email, "Site", "Engineer"})
	files = map[string]any{"staffWorkbook": workbook}
	// Assigning the employee ID must work even while transactional mail is paused.
	f.s.opts.Mailer = nil
	preview = financeOK(t, f.s, "POST", base+"/people/import/preview", files, f.founder)
	if len(preview["issues"].([]any)) != 0 || preview["employees"].([]any)[0].(map[string]any)["action"] != "assign_invitation_id" {
		t.Fatal(preview)
	}
	files["previewKey"], files["retryKey"] = preview["previewKey"], "attach-csv-id"
	for i := 0; i < 2; i++ {
		result := financeOK(t, f.s, "POST", base+"/people/import/apply", files, f.founder)
		if result["employeeIdsAssigned"] != float64(1) || result["invitationsQueued"] != float64(0) {
			t.Fatal(result)
		}
	}
	var after CompanyInvitation
	if err := f.s.db.First(&after, "id=?", before.ID).Error; err != nil {
		t.Fatal(err)
	}
	if after.EmployeeID != employeeID || after.EmployeeName != name || after.TokenHash != before.TokenHash || after.Status != "pending" || after.DepartmentID != before.DepartmentID || !after.ExpiresAt.Equal(before.ExpiresAt) {
		t.Fatal(after)
	}
	var count int64
	if err := f.s.db.Model(&EmailOutbox{}).Where("to_address=?", email).Count(&count).Error; err != nil || count != 1 {
		t.Fatal("original invitation email was duplicated", count, err)
	}
	f.s.opts.Mailer = f.mailer
	token := f.lastToken(t)
	status, _, w := req(t, f.s, "POST", "/api/invitations/join", map[string]any{"token": token, "password": strongPassword}, nil)
	if status != 201 {
		t.Fatal(status, w.Body.String())
	}
	member, found := f.member(t, email)
	if !found || member.EmployeeID != employeeID || member.DepartmentID != before.DepartmentID {
		t.Fatal(member, found)
	}
	if me(t, f.s, login(t, f.s, employeeID)) != member.UserID {
		t.Fatal("employee ID did not resolve to invited employee")
	}
	if member.UserID == uid {
		t.Fatal("distinct employees were merged by display name")
	}
}

func TestEmployeeIDWorkbookAndLogin(t *testing.T) {
	f := newInvitationFixture(t)
	f.s.opts.PeopleBulkImportEnabled = true
	base := "/api/companies/" + f.cid
	uid := addPerson(t, f.s, f.founder, f.cid, "employee@example.invalid", "member")
	var original Membership
	if err := f.s.db.First(&original, "company_id=? AND user_id=?", f.cid, uid).Error; err != nil {
		t.Fatal(err)
	}
	const id = "EMP-A/2026/0001"
	files := map[string]any{"staffWorkbook": employeeWorkbook(t, [2]string{id, " MEMBER "})}
	preview := financeOK(t, f.s, "POST", base+"/people/import/preview", files, f.founder)
	row := preview["employees"].([]any)[0].(map[string]any)
	if row["employeeId"] != id || row["action"] != "assign_id" || row["membershipId"] != original.ID {
		t.Fatal(row)
	}
	files["previewKey"], files["retryKey"] = preview["previewKey"], "employee-id-roster-retry"
	for i := 0; i < 2; i++ {
		result := financeOK(t, f.s, "POST", base+"/people/import/apply", files, f.founder)
		if result["employeeIdsAssigned"] != float64(1) {
			t.Fatal(result)
		}
	}
	var member Membership
	if err := f.s.db.First(&member, "id=?", original.ID).Error; err != nil {
		t.Fatal(err)
	}
	if member.EmployeeID != id || member.UserID != original.UserID || member.Role != original.Role || member.Version != original.Version+1 || member.AccessEpoch != original.AccessEpoch {
		t.Fatal(member)
	}
	for _, identifier := range []string{"employee@example.invalid", " emp-a/2026/0001 "} {
		cookie := login(t, f.s, identifier)
		if me(t, f.s, cookie) != uid {
			t.Fatal("wrong account")
		}
		_, workspace, _ := req(t, f.s, "GET", base+"/workspace", nil, cookie)
		if workspace["me"].(map[string]any)["employeeId"] != id {
			t.Fatal("missing employee ID in workspace")
		}
	}
	if status, _, _ := req(t, f.s, "POST", "/api/auth/login", map[string]any{"email": id, "password": "invalid-password"}, nil); status != 401 {
		t.Fatal(status)
	}
	other := addPerson(t, f.s, f.founder, f.cid, "other@example.invalid", "viewer")
	if status, _, _ := req(t, f.s, "PATCH", base+"/people/"+other, map[string]any{"employeeId": "emp-a/2026/0001"}, f.founder); status != 422 {
		t.Fatal(status)
	}
	if status, _, _ := req(t, f.s, "PATCH", base+"/people/"+uid, map[string]any{"employeeId": "EMP-NEW"}, f.founder); status != 200 {
		t.Fatal(status)
	}
	if status, _, _ := req(t, f.s, "POST", "/api/auth/login", map[string]any{"email": id, "password": strongPassword}, nil); status != 401 {
		t.Fatal(status)
	}
	if me(t, f.s, login(t, f.s, "emp-new")) != uid {
		t.Fatal("updated ID didn't resolve")
	}
}

func TestEmployeeIDWorkbookAmbiguousAndMissingMembers(t *testing.T) {
	f := newInvitationFixture(t)
	f.s.opts.PeopleBulkImportEnabled = true
	base := "/api/companies/" + f.cid
	addPerson(t, f.s, f.founder, f.cid, "one@example.invalid", "member")
	addPerson(t, f.s, f.founder, f.cid, "two@example.invalid", "member")
	files := map[string]any{"staffWorkbook": employeeWorkbook(t, [2]string{"EMP-1", "member"}, [2]string{"EMP-2", "Missing"})}
	preview := financeOK(t, f.s, "POST", base+"/people/import/preview", files, f.founder)
	if len(preview["issues"].([]any)) != 2 || preview["previewKey"] != nil {
		t.Fatal(preview)
	}
}

func TestEmployeeIDWorkbookAcceptsAlternateDisplayNameButRejectsConflictingAccount(t *testing.T) {
	f := newInvitationFixture(t)
	f.s.opts.PeopleBulkImportEnabled = true
	base := "/api/companies/" + f.cid
	const email = "display-name@example.invalid"
	uid := addPerson(t, f.s, f.founder, f.cid, email, "member")
	otherID := addPerson(t, f.s, f.founder, f.cid, "different-account@example.invalid", "member")
	if err := f.s.db.Model(&User{}).Where("id=?", uid).Update("name", "Short Account Name").Error; err != nil {
		t.Fatal(err)
	}
	if err := f.s.db.Model(&User{}).Where("id=?", otherID).Update("name", "Another Person").Error; err != nil {
		t.Fatal(err)
	}
	workbook := staffWorkbook(t, []string{"ID", "Name", "Email"}, []string{"EMP-DISPLAY", "Full Legal Name", email})
	files := map[string]any{"staffWorkbook": workbook}
	preview := financeOK(t, f.s, "POST", base+"/people/import/preview", files, f.founder)
	row := preview["employees"].([]any)[0].(map[string]any)
	if row["action"] != "assign_id" || row["name"] != "Short Account Name" || len(preview["issues"].([]any)) != 0 {
		t.Fatal(preview)
	}
	files["previewKey"], files["retryKey"] = preview["previewKey"], "alternate-display-name"
	result := financeOK(t, f.s, "POST", base+"/people/import/apply", files, f.founder)
	if result["employeeIdsAssigned"] != float64(1) || result["invitationsQueued"] != float64(0) || me(t, f.s, login(t, f.s, "EMP-DISPLAY")) != uid {
		t.Fatal(result)
	}
	conflicting := staffWorkbook(t, []string{"ID", "Name", "Email"}, []string{"EMP-DIFFERENT", "Another Person", email})
	preview = financeOK(t, f.s, "POST", base+"/people/import/preview", map[string]any{"staffWorkbook": conflicting}, f.founder)
	if len(preview["issues"].([]any)) != 1 || preview["previewKey"] != nil {
		t.Fatal("conflicting account should remain blocked", preview)
	}
}
