package platform

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"encoding/xml"
	"io"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
)

var employeeIDPattern = regexp.MustCompile(`^[A-Z0-9][A-Z0-9._/-]{0,63}$`)

func normalizeEmployeeID(value string) (string, error) {
	id := strings.ToUpper(strings.TrimSpace(value))
	if id != "" && !employeeIDPattern.MatchString(id) {
		return "", invalid("Employee ID must be at most 64 letters, numbers, dots, underscores, hyphens or slashes, starting with a letter or number.")
	}
	return id, nil
}

func invalidLoginCredentials() error {
	return &apiError{401, "invalid_credentials", "Email, employee ID or password is incorrect.", nil}
}

// Company membership writes already hold the company fence. The ID is a
// global sign-in alias, so serialize new claims across companies as well.
func lockEmployeeIDs(tx *gorm.DB, ids ...string) error {
	if tx.Dialector.Name() != "postgres" {
		return nil
	}
	ordered := append([]string(nil), ids...)
	sort.Strings(ordered)
	for i, id := range ordered {
		if id == "" || (i > 0 && ordered[i-1] == id) {
			continue
		}
		if err := tx.Exec("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", "employee-id:"+id).Error; err != nil {
			return err
		}
	}
	return nil
}

func employeeIDAvailable(tx *gorm.DB, id, membershipID, invitationID string) error {
	if id == "" {
		return nil
	}
	var count int64
	if err := tx.Model(&Membership{}).Where("employee_id=? AND id<>?", id, membershipID).Count(&count).Error; err != nil {
		return err
	}
	if count != 0 {
		return invalid("This employee ID is already assigned to another membership.")
	}
	if err := tx.Model(&CompanyInvitation{}).Where("employee_id=? AND status=? AND id<>?", id, "pending", invitationID).Count(&count).Error; err != nil {
		return err
	}
	if count != 0 {
		return invalid("This employee ID is reserved by another invitation.")
	}
	return nil
}

// Roster workbooks support existing accounts and new email invitations.
type employeeRosterRow struct {
	Row                                int
	ID, Name, Email, Department, Title string
}

type workbookText struct {
	Text string `xml:"t"`
	Runs []struct {
		Text string `xml:"t"`
	} `xml:"r"`
}

func (t workbookText) value() string {
	var result strings.Builder
	result.WriteString(t.Text)
	for _, run := range t.Runs {
		result.WriteString(run.Text)
	}
	return result.String()
}

func readRosterWorkbook(encoded string) ([]employeeRosterRow, error) {
	if base64.StdEncoding.DecodedLen(len(encoded)) > peopleImportMaxBytes+2 {
		return nil, invalid("The staff workbook must be no larger than 256 KiB.")
	}
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(data) > peopleImportMaxBytes {
		return nil, invalid("Upload a valid Excel (.xlsx) staff workbook.")
	}
	book, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, invalid("Upload a valid Excel (.xlsx) staff workbook.")
	}
	const maxXML = 4 << 20
	readXML := func(name string, target any, optional bool) error {
		for _, file := range book.File {
			if file.Name != name {
				continue
			}
			if file.UncompressedSize64 > maxXML {
				return invalid("The Excel worksheet is too large.")
			}
			r, e := file.Open()
			if e != nil {
				return invalid("The Excel workbook is unreadable.")
			}
			defer r.Close()
			content, e := io.ReadAll(io.LimitReader(r, maxXML+1))
			if e != nil || len(content) > maxXML {
				return invalid("The Excel worksheet is too large or unreadable.")
			}
			if xml.Unmarshal(content, target) != nil {
				return invalid("The Excel workbook is unreadable.")
			}
			return nil
		}
		if optional {
			return nil
		}
		return invalid("The workbook must contain a staff worksheet.")
	}
	var shared struct {
		Items []workbookText `xml:"si"`
	}
	if err := readXML("xl/sharedStrings.xml", &shared, true); err != nil {
		return nil, err
	}
	var sheet struct {
		Rows []struct {
			Number int `xml:"r,attr"`
			Cells  []struct {
				Ref    string       `xml:"r,attr"`
				Type   string       `xml:"t,attr"`
				Value  string       `xml:"v"`
				Inline workbookText `xml:"is"`
			} `xml:"c"`
		} `xml:"sheetData>row"`
	}
	if err := readXML("xl/worksheets/sheet1.xml", &sheet, false); err != nil {
		return nil, err
	}
	var columns map[string]string
	var rows []employeeRosterRow
	for _, row := range sheet.Rows {
		values := map[string]string{}
		for _, cell := range row.Cells {
			column := strings.TrimRight(cell.Ref, "0123456789")
			value := cell.Value
			switch cell.Type {
			case "s":
				i, e := strconv.Atoi(value)
				if e != nil || i < 0 || i >= len(shared.Items) {
					return nil, invalid("The workbook contains an unreadable cell.")
				}
				value = shared.Items[i].value()
			case "inlineStr":
				value = cell.Inline.value()
			}
			if value = strings.TrimSpace(value); value != "" {
				values[column] = value
			}
		}
		if len(values) == 0 {
			continue
		}
		if columns == nil {
			columns = map[string]string{}
			for column, label := range values {
				label = strings.ToLower(strings.Join(strings.Fields(strings.ReplaceAll(label, "_", " ")), " "))
				if label == "employee id" {
					label = "id"
				}
				if label == "email address" {
					label = "email"
				}
				if label == "department name" {
					label = "department"
				}
				if label == "designation" || label == "job title" {
					label = "title"
				}
				if !in(label, "id", "name", "email", "department", "title") {
					continue
				}
				if columns[label] != "" {
					return nil, invalid("The staff workbook contains repeated employee or department columns.")
				}
				columns[label] = column
			}
			if columns["id"] == "" || (columns["name"] == "" && columns["email"] == "") {
				return nil, invalid("The first worksheet must include ID and Name or Email columns.")
			}
			continue
		}
		if len(rows) >= peopleImportMaxRows {
			return nil, invalid("Use at most 200 staff rows per import.")
		}
		rows = append(rows, employeeRosterRow{Row: row.Number, ID: values[columns["id"]], Name: values[columns["name"]], Email: values[columns["email"]], Department: values[columns["department"]], Title: values[columns["title"]]})
	}
	if len(rows) == 0 {
		return nil, invalid("The staff workbook contains no employee rows.")
	}
	return rows, nil
}

func rosterName(name string) string { return strings.ToLower(strings.Join(strings.Fields(name), " ")) }

func (s *Server) planStaffWorkbook(tx *gorm.DB, a *access, encoded string, plan *peopleImportPlan) error {
	rows, err := readRosterWorkbook(encoded)
	if err != nil {
		return err
	}
	byName := map[string][]Membership{}
	byEmail := map[string]Membership{}
	for uid, member := range a.Members {
		u := a.Users[uid]
		byName[rosterName(u.Name)] = append(byName[rosterName(u.Name)], member)
		byEmail[strings.ToLower(u.Email)] = member
	}
	var departments []Department
	if err := tx.Where("company_id=?", a.Company.ID).Find(&departments).Error; err != nil {
		return err
	}
	byDepartment := map[string][]Department{}
	for _, d := range departments {
		byDepartment[rosterName(d.Name)] = append(byDepartment[rosterName(d.Name)], d)
	}
	var invitations []CompanyInvitation
	if err := tx.Where("company_id=? AND status=?", a.Company.ID, "pending").Find(&invitations).Error; err != nil {
		return err
	}
	byInvitationEmail := map[string]CompanyInvitation{}
	for _, inv := range invitations {
		byInvitationEmail[inv.Email] = inv
	}
	plannedDepartments := map[string]peopleImportDepartment{}
	seenIDs, seenMembers, seenEmails := map[string]bool{}, map[string]bool{}, map[string]bool{}
	for _, row := range rows {
		id, idErr := normalizeEmployeeID(row.ID)
		row.Email = strings.ToLower(row.Email)
		matches := byName[rosterName(row.Name)]
		if row.Email != "" {
			matches = nil
			if m, ok := byEmail[strings.ToLower(row.Email)]; ok {
				matches = []Membership{m}
			}
		}
		message := ""
		switch {
		case idErr != nil:
			message = idErr.Error()
		case id == "":
			message = "Employee ID is required."
		case seenIDs[id]:
			message = "This employee ID is repeated in the workbook."
		case row.Email != "" && !validRosterEmail(row.Email):
			message = "Enter a valid email address with a complete domain."
		case row.Email != "" && seenEmails[row.Email]:
			message = "This email is repeated in the workbook."
		case len(matches) == 0:
			pending := byInvitationEmail[row.Email]
			// An existing invitation to the exact email identifies the pending
			// employee even when a different member has the same display name.
			matchingInvitation := pending.ID != "" && pending.effectiveStatus(time.Now().UTC()) == "pending" &&
				(pending.EmployeeID == "" || pending.EmployeeID == id) &&
				(pending.EmployeeName == "" || rosterName(pending.EmployeeName) == rosterName(row.Name))
			if row.Email == "" {
				message = "No company member matches this name. Add a valid email to invite this employee."
			} else if len(byName[rosterName(row.Name)]) > 0 && !matchingInvitation {
				message = "A company member has this name but a different email. Verify the employee's email before inviting."
			} else {
				entry, e := s.planRosterInvitation(tx, a, row, id, pending, byDepartment, plannedDepartments)
				if e != nil {
					if ae, ok := e.(*apiError); ok {
						message = ae.Message
					} else {
						return e
					}
				} else {
					plan.Employees = append(plan.Employees, entry)
				}
			}
		case len(matches) > 1:
			message = "Several company members match this name. Add the employee's email to identify the correct account."
		default:
			m := matches[0]
			u := a.Users[m.UserID]
			// The confirmed email identifies an account whose display name may be
			// shorter than the staff name. Reject a supplied name identifying a
			// different existing account.
			switch {
			case seenMembers[m.ID]:
				message = "This company member is repeated in the workbook."
			case !canGrantRole(a.Member, m.Role):
				message = "You do not have permission to edit this member."
			case row.Email != "" && row.Name != "" && rosterName(row.Name) != rosterName(u.Name) && len(byName[rosterName(row.Name)]) > 0:
				message = "The supplied name and email refer to different records. Correct the workbook."
			default:
				if e := employeeIDAvailable(tx, id, m.ID, ""); e != nil {
					if ae, ok := e.(*apiError); ok {
						message = ae.Message
					} else {
						return e
					}
				} else {
					action := "assign_id"
					if m.EmployeeID == id {
						action = "member"
					}
					plan.Employees = append(plan.Employees, peopleImportEmployee{Row: row.Row, Name: u.Name, Email: u.Email, EmployeeID: id, PreviousEmployeeID: m.EmployeeID, MembershipID: m.ID, MembershipVersion: m.Version, Action: action})
				}
			}
			seenMembers[m.ID] = true
		}
		seenIDs[id] = true
		if row.Email != "" {
			seenEmails[row.Email] = true
		}
		if message != "" {
			plan.Issues = append(plan.Issues, peopleImportIssue{"employees", row.Row, message})
		}
	}
	keys := make([]string, 0, len(plannedDepartments))
	for key := range plannedDepartments {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		plan.Departments = append(plan.Departments, plannedDepartments[key])
	}
	return nil
}

func validRosterEmail(email string) bool {
	if !validEmail(email) {
		return false
	}
	_, domain, ok := strings.Cut(email, "@")
	return ok && strings.Contains(domain, ".") && !strings.HasPrefix(domain, ".") && !strings.HasSuffix(domain, ".")
}

func (s *Server) planRosterInvitation(tx *gorm.DB, a *access, row employeeRosterRow, id string, pending CompanyInvitation, departments map[string][]Department, planned map[string]peopleImportDepartment) (peopleImportEmployee, error) {
	e := peopleImportEmployee{Row: row.Row, Name: row.Name, Email: row.Email, EmployeeID: id, Department: row.Department, Title: row.Title, Role: "member", Capacity: 40, Action: "invite"}
	if !clean(e.Name, 120) {
		return e, invalid("Enter the new employee's name (up to 120 characters).")
	}
	if err := employeeIDAvailable(tx, id, "", pending.ID); err != nil {
		return e, err
	}
	if pending.ID != "" {
		if !canGrantRole(a.Member, pending.Role) {
			return e, denied()
		}
		e.Role, e.Capacity = pending.Role, pending.CapacityHours
		e.InvitationID = pending.ID
		e.PreviousEmployeeID = pending.EmployeeID
		if e.Title == "" {
			e.Title = pending.Title
		}
	}
	var department peopleImportDepartment
	key := rosterName(row.Department)
	if key != "" {
		if len(departments[key]) > 1 {
			return e, invalid("Several company departments match this name. Give them distinct names before importing.")
		}
		if existing, ok := planned[key]; ok {
			department = existing
		} else {
			department = peopleImportDepartment{Row: row.Row, Name: row.Department, Color: "#F97316"}
			if len(departments[key]) == 1 {
				department.ExistingID, department.Name = departments[key][0].ID, departments[key][0].Name
			}
			if err := validateDepartmentDetails(Department{Name: department.Name, Color: department.Color}); err != nil {
				return e, err
			}
		}
		e.DepartmentID, e.Department = department.ExistingID, department.Name
	} else if pending.ID != "" {
		e.DepartmentID = pending.DepartmentID
	}
	if !canGrantRole(a.Member, e.Role) {
		return e, denied()
	}
	if err := validateMember(tx, a, Membership{Role: e.Role, DepartmentID: e.DepartmentID, Title: e.Title, CapacityHours: e.Capacity}); err != nil {
		return e, err
	}
	if pending.ID != "" {
		if pending.EmployeeID == id && pending.EmployeeName == e.Name && pending.DepartmentID == e.DepartmentID && !(key != "" && department.ExistingID == "") && pending.Title == e.Title && pending.effectiveStatus(time.Now().UTC()) == "pending" {
			e.Action = "pending"
		} else if pending.EmployeeID == "" && pending.effectiveStatus(time.Now().UTC()) == "pending" && (pending.EmployeeName == "" || rosterName(pending.EmployeeName) == rosterName(e.Name)) {
			// A CSV invitation has no employee ID in its email. Attach the roster
			// details to the live invitation so its original link remains usable.
			e.Action = "assign_invitation_id"
		} else {
			e.Action = "replace_invite"
		}
	}
	if in(e.Action, "invite", "replace_invite") && s.opts.Mailer == nil {
		return e, invalid("Email delivery is unavailable. Configure SMTP before inviting employees.")
	}
	if key != "" {
		planned[key] = department
	}
	return e, nil
}
