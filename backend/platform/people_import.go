package platform

import (
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
)

const (
	peopleImportMaxRows  = 200
	peopleImportMaxBytes = 256 << 10
	// Persist the operation identity separately from a newly created invitation
	// so an idempotent replay reports the same assignment and email counts.
	peopleImportInvitationAssignment = "assign-invitation-id:"
)

type peopleImportFiles struct {
	DepartmentsCSV string `json:"departmentsCsv"`
	EmployeesCSV   string `json:"employeesCsv"`
	StaffWorkbook  string `json:"staffWorkbook,omitempty"`
}

type peopleImportIssue struct {
	File    string `json:"file"`
	Row     int    `json:"row"`
	Message string `json:"message"`
}

type peopleImportCSVRow struct {
	number int
	fields map[string]string
}

type peopleImportDepartment struct {
	Row         int    `json:"row"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Color       string `json:"color"`
	ExistingID  string `json:"existingId,omitempty"`
}

type peopleImportEmployee struct {
	Name               string  `json:"name,omitempty"`
	EmployeeID         string  `json:"employeeId,omitempty"`
	PreviousEmployeeID string  `json:"previousEmployeeId,omitempty"`
	MembershipID       string  `json:"membershipId,omitempty"`
	MembershipVersion  int64   `json:"membershipVersion,omitempty"`
	InvitationID       string  `json:"invitationId,omitempty"`
	Row                int     `json:"row"`
	Email              string  `json:"email"`
	Department         string  `json:"department"`
	DepartmentID       string  `json:"departmentId,omitempty"`
	Role               string  `json:"role"`
	Title              string  `json:"title"`
	Capacity           float64 `json:"capacity"`
	Action             string  `json:"action"`
}

type peopleImportPlan struct {
	Departments []peopleImportDepartment `json:"departments"`
	Employees   []peopleImportEmployee   `json:"employees"`
	Issues      []peopleImportIssue      `json:"issues"`
	PreviewKey  string                   `json:"previewKey,omitempty"`
}

func readPeopleImportCSV(raw, file, required string, optional ...string) ([]peopleImportCSVRow, []peopleImportIssue) {
	raw = strings.TrimPrefix(raw, "\ufeff")
	if strings.TrimSpace(raw) == "" {
		return nil, nil
	}
	fail := func(row int, message string) ([]peopleImportCSVRow, []peopleImportIssue) {
		return nil, []peopleImportIssue{{File: file, Row: row, Message: message}}
	}
	if !utf8.ValidString(raw) || strings.ContainsRune(raw, 0) {
		return fail(1, "Save the file as UTF-8 CSV.")
	}
	reader := csv.NewReader(strings.NewReader(raw))
	header, err := reader.Read()
	if err != nil {
		return fail(1, "The CSV header is unreadable. Download the template and try again.")
	}
	seen := map[string]bool{}
	for i, label := range header {
		label = strings.ToLower(strings.TrimSpace(label))
		if seen[label] || (label != required && !in(label, optional...)) {
			return fail(1, "The CSV has an unknown or repeated column. Use the template headers.")
		}
		seen[label] = true
		header[i] = label
	}
	if !seen[required] {
		return fail(1, "The "+required+" column is required.")
	}
	var rows []peopleImportCSVRow
	for {
		values, err := reader.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			line := 1
			var parseError *csv.ParseError
			if errors.As(err, &parseError) {
				line = parseError.StartLine
			}
			return fail(line, "Check CSV quoting and make sure this row has the expected number of columns.")
		}
		fields := make(map[string]string, len(header))
		blank := true
		for i, label := range header {
			fields[label] = strings.TrimSpace(values[i])
			blank = blank && fields[label] == ""
		}
		if blank {
			continue
		}
		line, _ := reader.FieldPos(0)
		if len(rows) == peopleImportMaxRows {
			return fail(line, "Use at most 200 rows per import.")
		}
		rows = append(rows, peopleImportCSVRow{number: line, fields: fields})
	}
	return rows, nil
}

func (s *Server) peopleImportAccess(r *http.Request) (*access, error) {
	if !s.opts.PeopleBulkImportEnabled {
		return nil, missing()
	}
	a, err := s.access(r)
	if err != nil {
		return nil, err
	}
	return a, peopleAdministration(a)
}

func (s *Server) planPeopleImport(tx *gorm.DB, a *access, files peopleImportFiles) (peopleImportPlan, error) {
	plan := peopleImportPlan{
		Departments: []peopleImportDepartment{}, Employees: []peopleImportEmployee{}, Issues: []peopleImportIssue{},
	}
	if files.StaffWorkbook != "" {
		if strings.TrimSpace(files.DepartmentsCSV+files.EmployeesCSV) != "" {
			return plan, invalid("Upload the staff workbook separately from invitation CSVs.")
		}
		if err := s.planStaffWorkbook(tx, a, files.StaffWorkbook, &plan); err != nil {
			return plan, err
		}
		if len(plan.Issues) == 0 {
			key, err := businessHash([]any{a.Company.ID, a.User.ID, plan})
			if err != nil {
				return plan, err
			}
			plan.PreviewKey = key
		}
		return plan, nil
	}
	departments, departmentIssues := readPeopleImportCSV(files.DepartmentsCSV, "departments", "department_name", "description", "color")
	employees, employeeIssues := readPeopleImportCSV(files.EmployeesCSV, "employees", "email", "department_name", "role", "title", "weekly_capacity")
	plan.Issues = append(plan.Issues, departmentIssues...)
	plan.Issues = append(plan.Issues, employeeIssues...)
	if len(plan.Issues) > 0 {
		return plan, nil
	}
	if len(departments)+len(employees) == 0 || len(departments)+len(employees) > peopleImportMaxRows {
		return plan, invalid("Upload between 1 and 200 department and employee rows combined.")
	}
	var currentDepartments []Department
	if err := tx.Where("company_id = ?", a.Company.ID).Find(&currentDepartments).Error; err != nil {
		return plan, err
	}
	byName := map[string][]Department{}
	for _, d := range currentDepartments {
		name := strings.ToLower(strings.TrimSpace(d.Name))
		byName[name] = append(byName[name], d)
	}
	newDepartments := map[string]bool{}
	seenDepartments := map[string]bool{}
	for _, row := range departments {
		name := row.fields["department_name"]
		normalized := strings.ToLower(name)
		d := peopleImportDepartment{Row: row.number, Name: name, Description: row.fields["description"], Color: row.fields["color"]}
		if d.Color == "" {
			d.Color = "#F97316"
		}
		var message string
		switch {
		case seenDepartments[normalized]:
			message = "This department is repeated in the CSV."
		case len(byName[normalized]) > 1:
			message = "Several company departments match this name. Give them distinct names in People before importing."
		default:
			if err := validateDepartmentDetails(Department{Name: d.Name, Description: d.Description, Color: d.Color}); err != nil {
				message = err.Error()
			}
		}
		seenDepartments[normalized] = true
		if message != "" {
			plan.Issues = append(plan.Issues, peopleImportIssue{"departments", row.number, message})
			continue
		}
		if len(byName[normalized]) == 1 {
			d.ExistingID = byName[normalized][0].ID
		} else {
			newDepartments[normalized] = true
		}
		plan.Departments = append(plan.Departments, d)
	}
	memberEmails := map[string]Membership{}
	for id, m := range a.Members {
		memberEmails[strings.ToLower(a.Users[id].Email)] = m
	}
	emails := make([]string, 0, len(employees))
	for _, row := range employees {
		emails = append(emails, strings.ToLower(row.fields["email"]))
	}
	var invitations []CompanyInvitation
	if len(emails) > 0 {
		if err := tx.Where("company_id = ? AND status = ? AND email IN ?", a.Company.ID, "pending", emails).Find(&invitations).Error; err != nil {
			return plan, err
		}
	}
	pending := map[string]string{}
	now := time.Now().UTC()
	for _, invitation := range invitations {
		pending[invitation.Email] = invitation.effectiveStatus(now)
	}
	seenEmails := map[string]bool{}
	for _, row := range employees {
		e := peopleImportEmployee{
			Row: row.number, Email: strings.ToLower(row.fields["email"]), Role: strings.ToLower(row.fields["role"]),
			Department: row.fields["department_name"], Title: row.fields["title"], Capacity: 40, Action: "invite",
		}
		if e.Role == "" {
			e.Role = "member"
		}
		if capacity := row.fields["weekly_capacity"]; capacity != "" {
			var err error
			e.Capacity, err = strconv.ParseFloat(capacity, 64)
			if err != nil {
				e.Capacity = -1
			}
		}
		normalized := strings.ToLower(e.Department)
		matches := byName[normalized]
		var message string
		switch {
		case !validEmail(e.Email):
			message = "Enter a valid email address."
		case seenEmails[e.Email]:
			message = "This email is repeated in the CSV."
		case !canGrantRole(a.Member, e.Role):
			message = "Use a company role that you are allowed to grant."
		case len(matches) > 1:
			message = "Several company departments match this name. Give them distinct names in People before importing."
		case normalized != "" && len(matches) == 0 && !newDepartments[normalized]:
			message = "Use an existing department name or add the department to the department CSV."
		default:
			if len(matches) == 1 {
				e.DepartmentID = matches[0].ID
			}
			// A new department is resolved to its generated ID before writing.
			if err := validateMember(tx, a, Membership{Role: e.Role, Title: e.Title, CapacityHours: e.Capacity}); err != nil {
				message = err.Error()
			}
		}
		seenEmails[e.Email] = true
		if message != "" {
			plan.Issues = append(plan.Issues, peopleImportIssue{"employees", row.number, message})
			continue
		}
		if member, ok := memberEmails[e.Email]; ok {
			e.Action = "rejoin"
			if member.Active {
				e.Action = "member"
			}
		} else if status := pending[e.Email]; status != "" {
			e.Action = status
		} else if s.opts.Mailer == nil {
			plan.Issues = append(plan.Issues, peopleImportIssue{"employees", row.number, "Email delivery is unavailable. Configure SMTP before inviting employees."})
		}
		plan.Employees = append(plan.Employees, e)
	}
	if len(plan.Issues) == 0 {
		key, err := businessHash([]any{a.Company.ID, a.User.ID, plan})
		if err != nil {
			return plan, err
		}
		plan.PreviewKey = key
	}
	return plan, nil
}

func (s *Server) previewPeopleImport(w http.ResponseWriter, r *http.Request) error {
	a, err := s.peopleImportAccess(r)
	if err != nil {
		return err
	}
	var files peopleImportFiles
	if err = decode(w, r, &files); err != nil {
		return err
	}
	if len(files.DepartmentsCSV)+len(files.EmployeesCSV) > peopleImportMaxBytes {
		return invalid("The combined CSV files must be no larger than 256 KiB.")
	}
	var plan peopleImportPlan
	err = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		if err := peopleAdministration(a); err != nil {
			return err
		}
		var err error
		plan, err = s.planPeopleImport(tx, a, files)
		return err
	})
	if err != nil {
		return err
	}
	return respond(w, http.StatusOK, plan)
}

func (s *Server) applyPeopleImport(w http.ResponseWriter, r *http.Request) error {
	a, err := s.peopleImportAccess(r)
	if err != nil {
		return err
	}
	var input struct {
		peopleImportFiles
		PreviewKey string `json:"previewKey"`
		RetryKey   string `json:"retryKey"`
	}
	if err = decode(w, r, &input); err != nil {
		return err
	}
	if len(input.DepartmentsCSV)+len(input.EmployeesCSV) > peopleImportMaxBytes {
		return invalid("The combined CSV files must be no larger than 256 KiB.")
	}
	if len(input.PreviewKey) != 64 {
		return invalid("Preview the import before confirming it.")
	}
	var result BusinessResult
	err = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		authorize := func() error { return peopleAdministration(a) }
		var err error
		result, err = businessMutation(tx, a, "people_import", input.RetryKey, input, authorize, func(BusinessResult) error { return authorize() }, func() (BusinessResult, error) {
			plan, err := s.planPeopleImport(tx, a, input.peopleImportFiles)
			if err != nil {
				return BusinessResult{}, err
			}
			if plan.PreviewKey != input.PreviewKey {
				return BusinessResult{}, &apiError{Status: http.StatusConflict, Code: "people_import_stale", Message: "The import review has changed. Preview the files again before confirming."}
			}
			return s.commitPeopleImport(tx, r, a, plan)
		})
		return err
	})
	if err != nil {
		return err
	}
	created, queued, assigned := 0, 0, 0
	for _, id := range result.IDs {
		if strings.HasPrefix(id, "dep_") {
			created++
		} else if strings.HasPrefix(id, "mem_") || strings.HasPrefix(id, peopleImportInvitationAssignment) {
			assigned++
		} else {
			queued++
		}
	}
	return respond(w, http.StatusOK, map[string]int{"departmentsCreated": created, "invitationsQueued": queued, "employeeIdsAssigned": assigned})
}

func (s *Server) commitPeopleImport(tx *gorm.DB, r *http.Request, a *access, plan peopleImportPlan) (BusinessResult, error) {
	out := BusinessResult{Kind: "people_import", IDs: []string{}, Versions: []int64{}}
	created, queued, assigned := 0, 0, 0
	var ids []string
	for _, e := range plan.Employees {
		if in(e.Action, "invite", "replace_invite") {
			queued++
		}
		if in(e.Action, "invite", "replace_invite", "assign_id", "assign_invitation_id") {
			ids = append(ids, e.EmployeeID)
		}
	}
	if err := lockEmployeeIDs(tx, ids...); err != nil {
		return out, err
	}
	if queued > 0 && !s.peopleImports.take(a.Company.ID) {
		return out, &apiError{Status: http.StatusTooManyRequests, Code: "people_import_rate_limit", Message: "This company reached its bulk invitation limit. Try again in 15 minutes."}
	}
	newDepartmentIDs := map[string]string{}
	for _, row := range plan.Departments {
		if row.ExistingID != "" {
			continue
		}
		d := Department{ID: newID("dep"), CompanyID: a.Company.ID, Name: row.Name, Description: row.Description, Color: row.Color, Version: 1}
		if err := tx.Create(&d).Error; err != nil {
			return out, err
		}
		newDepartmentIDs[strings.ToLower(row.Name)] = d.ID
		out.IDs = append(out.IDs, d.ID)
		created++
	}
	now := time.Now().UTC()
	for _, row := range plan.Employees {
		if row.Action == "assign_id" {
			var member Membership
			if err := tx.First(&member, "company_id=? AND id=? AND version=?", a.Company.ID, row.MembershipID, row.MembershipVersion).Error; err != nil {
				return out, conflict()
			}
			next := member
			next.EmployeeID = row.EmployeeID
			if err := employeeIDAvailable(tx, row.EmployeeID, member.ID, ""); err != nil {
				return out, err
			}
			if err := commitMemberPatch(tx, a, member, next, "Employee ID assigned from staff workbook.", "employee_id_updated"); err != nil {
				return out, err
			}
			out.IDs = append(out.IDs, member.ID)
			assigned++
			continue
		}
		if row.Action == "assign_invitation_id" {
			department := row.DepartmentID
			if department == "" {
				department = newDepartmentIDs[strings.ToLower(row.Department)]
			}
			if err := employeeIDAvailable(tx, row.EmployeeID, "", row.InvitationID); err != nil {
				return out, err
			}
			res := tx.Model(&CompanyInvitation{}).Where("id=? AND company_id=? AND status=? AND email=? AND employee_id='' AND expires_at>?", row.InvitationID, a.Company.ID, "pending", row.Email, now).
				Updates(map[string]any{"employee_id": row.EmployeeID, "employee_name": row.Name, "department_id": department, "title": row.Title})
			if res.Error != nil {
				return out, res.Error
			}
			if res.RowsAffected != 1 {
				return out, conflict()
			}
			out.IDs = append(out.IDs, peopleImportInvitationAssignment+row.InvitationID)
			assigned++
			continue
		}
		if !in(row.Action, "invite", "replace_invite") {
			continue
		}
		if row.Action == "replace_invite" {
			res := tx.Model(&CompanyInvitation{}).Where("id=? AND company_id=? AND status=?", row.InvitationID, a.Company.ID, "pending").Updates(map[string]any{"status": "revoked", "responded_at": now})
			if res.Error != nil {
				return out, res.Error
			}
			if res.RowsAffected != 1 {
				return out, conflict()
			}
		}
		department := row.DepartmentID
		if department == "" {
			department = newDepartmentIDs[strings.ToLower(row.Department)]
		}
		member := Membership{Role: row.Role, EmployeeID: row.EmployeeID, DepartmentID: department, Title: row.Title, CapacityHours: row.Capacity}
		invitation, err := s.persistCompanyInvitation(tx, r, a, member, row.Email, row.Name, now)
		if err != nil {
			return out, err
		}
		out.IDs = append(out.IDs, invitation.ID)
	}
	if created+queued+assigned == 0 {
		return out, invalid("The import has no new departments, invitations or employee IDs to save.")
	}
	return out, audit(tx, a.Company.ID, "", a.User.ID, "people_imported", fmt.Sprintf("Created %d departments, queued %d invitations and assigned %d employee IDs.", created, queued, assigned))
}
