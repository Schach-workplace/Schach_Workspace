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
	var data bytes.Buffer
	book := zip.NewWriter(&data)
	sheet, err := book.Create("xl/worksheets/sheet1.xml")
	if err != nil {
		t.Fatal(err)
	}
	fmt.Fprint(sheet, `<worksheet><sheetData>`)
	for i, row := range append([][2]string{{"ID", "Name"}}, rows...) {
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
