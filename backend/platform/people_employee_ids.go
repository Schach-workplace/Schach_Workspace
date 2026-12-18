package platform

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"encoding/xml"
	"io"
	"regexp"
	"strconv"
	"strings"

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

func employeeIDAvailable(tx *gorm.DB, id, membershipID string) error {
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
	return nil
}

// Roster workbooks update existing accounts. The original staff sheet has ID
// and Name columns, with Email optionally identifying a member explicitly.
type employeeRosterRow struct {
	Row             int
	ID, Name, Email string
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
				if !in(label, "id", "name", "email") {
					continue
				}
				if columns[label] != "" {
					return nil, invalid("The staff workbook contains repeated ID, Name or Email columns.")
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
		rows = append(rows, employeeRosterRow{Row: row.Number, ID: values[columns["id"]], Name: values[columns["name"]], Email: values[columns["email"]]})
	}
	if len(rows) == 0 {
		return nil, invalid("The staff workbook contains no employee rows.")
	}
	return rows, nil
}

func rosterName(name string) string { return strings.ToLower(strings.Join(strings.Fields(name), " ")) }

func planEmployeeIDs(tx *gorm.DB, a *access, encoded string, plan *peopleImportPlan) error {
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
	seenIDs, seenMembers := map[string]bool{}, map[string]bool{}
	for _, row := range rows {
		id, idErr := normalizeEmployeeID(row.ID)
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
		case len(matches) == 0:
			message = "No company member matches this name or email. Invite the employee or correct the workbook."
		case len(matches) > 1:
			message = "Several company members match this name. Add the employee's email to identify the correct account."
		default:
			m := matches[0]
			u := a.Users[m.UserID]
			switch {
			case seenMembers[m.ID]:
				message = "This company member is repeated in the workbook."
			case !canGrantRole(a.Member, m.Role):
				message = "You do not have permission to edit this member."
			case row.Email != "" && row.Name != "" && rosterName(row.Name) != rosterName(u.Name):
				message = "The supplied name and email refer to different records. Correct the workbook."
			default:
				if e := employeeIDAvailable(tx, id, m.ID); e != nil {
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
		if message != "" {
			plan.Issues = append(plan.Issues, peopleImportIssue{"employees", row.Row, message})
		}
	}
	return nil
}
