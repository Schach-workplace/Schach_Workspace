package platform

import (
	"encoding/json"
	"net/http"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
)

// WorkRequest is a request from anyone in the company to another department
// (for example Operations asking Tech for a fix). The receiving department's
// head, or company leadership, commits a timeline that fits their pipeline:
// an assignee, a start date and a delivery date, with a reason when delivery
// is later than the requester needed. Scheduling creates an ordinary task, so
// all task controls (review, deadlines, attention) apply unchanged.
type WorkRequest struct {
	ID               string `json:"id" gorm:"primaryKey;size:80"`
	CompanyID        string `json:"-" gorm:"not null;index;uniqueIndex:work_request_retry"`
	RequestedBy      string `json:"requestedBy" gorm:"not null;uniqueIndex:work_request_retry"`
	RetryKey         string `json:"-" gorm:"not null;uniqueIndex:work_request_retry"`
	RequestHash      string `json:"-" gorm:"not null"`
	FromDepartmentID string `json:"fromDepartmentId" gorm:"not null;default:''"`
	DepartmentID     string `json:"departmentId" gorm:"not null;index"`
	Title            string `json:"title" gorm:"not null"`
	Details          string `json:"details" gorm:"not null;default:''"`
	NeededBy         string `json:"neededBy" gorm:"not null;default:''"`
	State            string `json:"state" gorm:"not null"`
	Version          int64  `json:"version" gorm:"not null;default:1"`
	AssigneeID       string `json:"assigneeId" gorm:"not null;default:''"`
	TaskID           string `json:"taskId" gorm:"not null;default:''"`
	CommittedStart   string `json:"committedStart" gorm:"not null;default:''"`
	CommittedDue     string `json:"committedDue" gorm:"not null;default:''"`
	CommitNote       string `json:"commitNote" gorm:"not null;default:''"`
	DecidedBy        string `json:"decidedBy" gorm:"not null;default:''"`
	DeclineReason    string `json:"declineReason" gorm:"not null;default:''"`
	ProjectID        string `json:"projectId,omitempty" gorm:"not null;default:''"`
	CreatedAt        string `json:"createdAt" gorm:"not null"`
	UpdatedAt        string `json:"updatedAt" gorm:"not null"`
}

func (s *Server) workRequestRoutes() {
	root := "/api/companies/{cid}/work-requests"
	s.route("GET "+root, s.listWorkRequests)
	s.route("POST "+root, s.createWorkRequest)
	s.route("POST "+root+"/{id}/schedule", s.scheduleWorkRequest)
	s.route("POST "+root+"/{id}/decline", s.declineWorkRequest)
	s.route("POST "+root+"/{id}/cancel", s.cancelWorkRequest)
}

// canTriageDepartment: leadership, or the head of the receiving department.
func (a *access) canTriageDepartment(department string) bool {
	return leadership(a.Member.Role) || a.Member.Role == "head" && a.Member.DepartmentID != "" && a.Member.DepartmentID == department
}
func (a *access) canReadWorkRequest(w WorkRequest) bool {
	return w.RequestedBy == a.User.ID || w.AssigneeID == a.User.ID || a.canTriageDepartment(w.DepartmentID)
}

type workRequestView struct {
	WorkRequest
	RequestedByName string `json:"requestedByName"`
	AssigneeName    string `json:"assigneeName"`
	DepartmentName  string `json:"departmentName"`
	FromDepartment  string `json:"fromDepartmentName"`
	TaskStatus      string `json:"taskStatus"`
	CanTriage       bool   `json:"canTriage"`
	LaterThanNeeded bool   `json:"laterThanNeeded"`
	ProjectName     string `json:"projectName,omitempty"`
}

type pipelinePerson struct {
	ID             string  `json:"id"`
	Name           string  `json:"name"`
	DepartmentID   string  `json:"departmentId"`
	OpenTasks      int     `json:"openTasks"`
	RemainingHours float64 `json:"remainingHours"`
	CapacityHours  float64 `json:"capacityHours"`
	NextDue        string  `json:"nextDue"`
	LastDue        string  `json:"lastDue"`
	Overdue        int     `json:"overdue"`
}

func (s *Server) workRequestView(db *gorm.DB, a *access, w WorkRequest, departments map[string]string) workRequestView {
	v := workRequestView{WorkRequest: w, RequestedByName: a.Users[w.RequestedBy].Name, AssigneeName: a.Users[w.AssigneeID].Name, DepartmentName: departments[w.DepartmentID], FromDepartment: departments[w.FromDepartmentID], CanTriage: a.canTriageDepartment(w.DepartmentID)}
	v.LaterThanNeeded = w.NeededBy != "" && w.CommittedDue != "" && w.CommittedDue > w.NeededBy
	if w.TaskID != "" {
		if t, e := scopedTask(db, a, w.TaskID); e == nil {
			v.TaskStatus = t.Status
		} else {
			v.TaskID = ""
		}
	}
	// A reader who may not see the project is not told that there is one.
	if w.ProjectID != "" {
		if p, e := scopedProject(db, a, w.ProjectID); e == nil {
			v.ProjectName = p.Name
		} else {
			v.ProjectID = ""
		}
	}
	return v
}

func departmentNames(db *gorm.DB, cid string) (map[string]string, error) {
	var ds []Department
	if e := db.Where("company_id=?", cid).Find(&ds).Error; e != nil {
		return nil, e
	}
	out := map[string]string{}
	for _, d := range ds {
		out[d.ID] = d.Name
	}
	return out, nil
}

// departmentPipeline summarises each active member's open work so the
// receiving team can commit a realistic timeline.
func departmentPipeline(db *gorm.DB, a *access, department string) ([]pipelinePerson, error) {
	people := map[string]*pipelinePerson{}
	ids := []string{}
	for uid, m := range a.Members {
		if m.Active && m.DepartmentID == department && a.activeUser(uid) && m.Role != "viewer" {
			people[uid] = &pipelinePerson{ID: uid, Name: a.Users[uid].Name, DepartmentID: department, CapacityHours: m.CapacityHours}
			ids = append(ids, uid)
		}
	}
	if len(ids) > 0 {
		var tasks []Task
		if e := db.Select("owner_id", "status", "estimated_hours", "progress", "due_date").Where("company_id=? AND owner_id IN ? AND status NOT IN ?", a.Company.ID, ids, []string{"done", "cancelled"}).Find(&tasks).Error; e != nil {
			return nil, e
		}
		today := time.Now().UTC().Format("2006-01-02")
		for _, t := range tasks {
			p := people[t.OwnerID]
			if p == nil {
				continue
			}
			p.OpenTasks++
			left := t.EstimatedHours * (1 - min(max(t.Progress, 0), 100)/100)
			p.RemainingHours += left
			if t.DueDate != "" {
				if p.NextDue == "" || t.DueDate < p.NextDue {
					p.NextDue = t.DueDate
				}
				if t.DueDate > p.LastDue {
					p.LastDue = t.DueDate
				}
				if t.DueDate < today {
					p.Overdue++
				}
			}
		}
	}
	out := make([]pipelinePerson, 0, len(people))
	for _, p := range people {
		p.RemainingHours = float64(int(p.RemainingHours*10+0.5)) / 10
		out = append(out, *p)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].RemainingHours != out[j].RemainingHours {
			return out[i].RemainingHours < out[j].RemainingHours
		}
		return out[i].Name < out[j].Name
	})
	return out, nil
}

func workRequestReadQuery(db *gorm.DB, a *access) *gorm.DB {
	query := db.Model(&WorkRequest{}).Where("company_id=?", a.Company.ID)
	if !leadership(a.Member.Role) {
		dept := ""
		if a.Member.Role == "head" {
			dept = a.Member.DepartmentID
		}
		query = query.Where("requested_by=? OR assignee_id=? OR (department_id<>'' AND department_id=?)", a.User.ID, a.User.ID, dept)
	}
	return query
}

func (s *Server) listWorkRequests(w http.ResponseWriter, r *http.Request) error {
	a, e := s.access(r)
	if e != nil {
		return e
	}
	db := s.db.WithContext(r.Context())
	query := workRequestReadQuery(db, a)
	params := r.URL.Query()
	paged := params.Has("limit") || params.Has("cursor")
	limit, queryLimit := 200, 200
	var basis string
	if paged {
		limit, e = pageLimit(r)
		if e != nil {
			return e
		}
		queryLimit = limit + 1
		basis = payloadHash([]string{accessBasis(a), "work_requests"})
		if raw := params.Get("cursor"); raw != "" {
			cursor, err := decodeReadCursor(raw, basis)
			if err != nil {
				return err
			}
			query = query.Where("(created_at < ? OR (created_at = ? AND id > ?))", cursor.Created, cursor.Created, cursor.ID)
		}
	}
	var rows []WorkRequest
	if e := query.Order("created_at DESC, id").Limit(queryLimit).Find(&rows).Error; e != nil {
		return e
	}
	var nextCursor string
	if len(rows) > limit {
		rows = rows[:limit]
		last := rows[len(rows)-1]
		nextCursor = encodeReadCursor(readCursor{Basis: basis, Created: last.CreatedAt, ID: last.ID})
	}
	names, e := departmentNames(db, a.Company.ID)
	if e != nil {
		return e
	}
	incoming, mine := []workRequestView{}, []workRequestView{}
	for _, row := range rows {
		if !a.canReadWorkRequest(row) {
			continue
		}
		v := s.workRequestView(db, a, row, names)
		if row.RequestedBy == a.User.ID {
			mine = append(mine, v)
		}
		if v.CanTriage || row.AssigneeID == a.User.ID && row.RequestedBy != a.User.ID {
			incoming = append(incoming, v)
		}
	}
	pipelines := map[string][]pipelinePerson{}
	for id := range names {
		if a.canTriageDepartment(id) {
			p, e := departmentPipeline(db, a, id)
			if e != nil {
				return e
			}
			pipelines[id] = p
		}
	}
	// Every department is a possible destination, even for members whose
	// workspace view only includes their own department. Only id and name leave.
	targets := []map[string]string{}
	for id, name := range names {
		targets = append(targets, map[string]string{"id": id, "name": name})
	}
	sort.Slice(targets, func(i, j int) bool { return targets[i]["name"] < targets[j]["name"] })
	out := map[string]any{"incoming": incoming, "mine": mine, "pipelines": pipelines, "departments": targets}
	if paged {
		out["hasMore"] = nextCursor != ""
		out["nextCursor"] = nextCursor
	}
	return respond(w, 200, out)
}

func (s *Server) createWorkRequest(w http.ResponseWriter, r *http.Request) error {
	a, e := s.access(r)
	if e != nil {
		return e
	}
	var input struct {
		RetryKey     string `json:"retryKey"`
		DepartmentID string `json:"departmentId"`
		Title        string `json:"title"`
		Details      string `json:"details"`
		NeededBy     string `json:"neededBy"`
		ProjectID    string `json:"projectId"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	input.Title, input.Details = strings.TrimSpace(input.Title), strings.TrimSpace(input.Details)
	if !clean(input.RetryKey, 100) {
		return invalid("A retry key is required.")
	}
	if !clean(input.Title, 160) {
		return invalid("Describe the work in a title of up to 160 characters.")
	}
	if len(input.Details) > 4000 {
		return invalid("Details must be at most 4,000 characters.")
	}
	if !validDate(input.NeededBy) {
		return invalid("Needed-by must be a date (YYYY-MM-DD).")
	}
	if input.NeededBy != "" && input.NeededBy < time.Now().UTC().AddDate(0, 0, -1).Format("2006-01-02") {
		return invalid("Needed-by cannot be in the past.")
	}
	intent := []any{input.DepartmentID, input.Title, input.Details, input.NeededBy}
	if input.ProjectID != "" {
		// Without a project the hash is the one from before, so a retry of an
		// older request still matches.
		intent = append(intent, input.ProjectID)
	}
	hash := payloadHash(intent)
	id := ""
	e = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		if a.Member.Role == "viewer" {
			return denied()
		}
		if input.DepartmentID == "" || !departmentExists(tx, a.Company.ID, input.DepartmentID) {
			return invalid("Choose the department that should do the work.")
		}
		var prior WorkRequest
		if e := tx.First(&prior, "company_id=? AND requested_by=? AND retry_key=?", a.Company.ID, a.User.ID, input.RetryKey).Error; e == nil {
			if prior.RequestHash != hash {
				return conflict()
			}
			id = prior.ID
			return nil
		} else if e != gorm.ErrRecordNotFound {
			return e
		}
		if input.ProjectID != "" {
			// The same answer for a hidden, a foreign and an unknown project.
			if _, e := scopedProject(tx, a, input.ProjectID); e != nil {
				if api, ok := e.(*apiError); ok && api.Status == 404 {
					return invalid("Choose a project that you can open.")
				}
				return e
			}
		}
		now := nowString()
		item := WorkRequest{ID: newID("wreq"), CompanyID: a.Company.ID, RequestedBy: a.User.ID, RetryKey: input.RetryKey, RequestHash: hash, FromDepartmentID: a.Member.DepartmentID, DepartmentID: input.DepartmentID, ProjectID: input.ProjectID, Title: input.Title, Details: input.Details, NeededBy: input.NeededBy, State: "open", Version: 1, CreatedAt: now, UpdatedAt: now}
		if e := tx.Create(&item).Error; e != nil {
			return e
		}
		id = item.ID
		body := auditName(a.User) + " asks: " + item.Title
		if item.NeededBy != "" {
			body += " (needed by " + item.NeededBy + ")"
		}
		for _, uid := range workRequestTriagers(a, item.DepartmentID) {
			if uid == a.User.ID {
				continue
			}
			if e := notification(tx, a.Company.ID, "", uid, "New work request for your team", body+". Set a timeline from your pipeline.", "work_request"); e != nil {
				return e
			}
		}
		return audit(tx, a.Company.ID, "", a.User.ID, "work_request_created", "Work requested: "+item.Title+".")
	})
	if e != nil {
		return e
	}
	return respond(w, 201, map[string]any{"ok": true, "id": id})
}

// workRequestTriagers: heads of the receiving department, or leadership when
// the department has no active head.
func workRequestTriagers(a *access, department string) []string {
	heads, leaders := []string{}, []string{}
	for uid, m := range a.Members {
		if !m.Active || !a.activeUser(uid) {
			continue
		}
		if m.Role == "head" && m.DepartmentID == department {
			heads = append(heads, uid)
		}
		if leadership(m.Role) {
			leaders = append(leaders, uid)
		}
	}
	if len(heads) == 0 {
		heads = leaders
	}
	sort.Strings(heads)
	return heads
}

func (s *Server) lockedWorkRequest(tx *gorm.DB, a *access, id string, expected int64) (WorkRequest, error) {
	var item WorkRequest
	if e := lockCommunicationRow(tx, "UPDATE").First(&item, "company_id=? AND id=?", a.Company.ID, id).Error; e != nil {
		return item, missing()
	}
	if !a.canReadWorkRequest(item) {
		return item, missing()
	}
	if item.Version != expected {
		return item, conflict()
	}
	return item, nil
}

func (s *Server) scheduleWorkRequest(w http.ResponseWriter, r *http.Request) error {
	a, e := s.access(r)
	if e != nil {
		return e
	}
	var input struct {
		ExpectedVersion  int64   `json:"expectedVersion"`
		AssigneeID       string  `json:"assigneeId"`
		StartDate        string  `json:"startDate"`
		DueDate          string  `json:"dueDate"`
		EstimatedHours   float64 `json:"estimatedHours"`
		Reason           string  `json:"reason"`
		RequesterReviews bool    `json:"requesterReviews"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	input.Reason = strings.TrimSpace(input.Reason)
	if input.StartDate == "" || input.DueDate == "" || !validDate(input.StartDate) || !validDate(input.DueDate) {
		return invalid("Set a start date and a delivery date.")
	}
	if input.DueDate < input.StartDate {
		return invalid("Delivery cannot be before the start date.")
	}
	if !finite(input.EstimatedHours) || input.EstimatedHours < 0 || input.EstimatedHours > 10000 {
		return invalid("Estimated effort must be between 0 and 10,000 hours.")
	}
	if len(input.Reason) > 1000 {
		return invalid("The reason must be at most 1,000 characters.")
	}
	taskID := ""
	e = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		item, e := s.lockedWorkRequest(tx, a, r.PathValue("id"), input.ExpectedVersion)
		if e != nil {
			return e
		}
		if !a.canTriageDepartment(item.DepartmentID) {
			return denied()
		}
		if item.State != "open" {
			return conflict()
		}
		assignee, ok := a.Members[input.AssigneeID]
		if !ok || !a.activeUser(input.AssigneeID) || assignee.DepartmentID != item.DepartmentID || assignee.Role == "viewer" {
			return invalid("Choose an active member of " + "the receiving department to do the work.")
		}
		if item.NeededBy != "" && input.DueDate > item.NeededBy && input.Reason == "" {
			return invalid("Delivery is later than the requester needs; explain why (for example the current pipeline).")
		}
		description := item.Details
		if description != "" {
			description += "\n\n"
		}
		description += "Requested by " + auditName(a.Users[item.RequestedBy])
		if item.NeededBy != "" {
			description += ", needed by " + item.NeededBy
		}
		description += "."
		if input.Reason != "" {
			description += " Timeline note: " + input.Reason
		}
		fields := map[string]any{"title": item.Title, "description": description, "ownerId": input.AssigneeID, "departmentId": item.DepartmentID, "startDate": input.StartDate, "dueDate": input.DueDate, "estimatedHours": input.EstimatedHours}
		if input.RequesterReviews && item.RequestedBy != input.AssigneeID && a.activeUser(item.RequestedBy) && a.Members[item.RequestedBy].Role != "viewer" {
			fields["reviewerId"] = item.RequestedBy
		}
		raw := map[string]json.RawMessage{}
		for k, v := range fields {
			b, _ := json.Marshal(v)
			raw[k] = b
		}
		task, e := makeTask(a, raw)
		if e != nil {
			return e
		}
		if e := validateTask(tx, a, &task); e != nil {
			return e
		}
		if !a.canCreate(task.OwnerID, task.DepartmentID) {
			return denied()
		}
		if e := setWorkflow(tx, &task, "", false); e != nil {
			return e
		}
		if e := insertTask(tx, a, &task); e != nil {
			return e
		}
		taskID = task.ID
		now := nowString()
		res := tx.Model(&WorkRequest{}).Where("id=? AND version=?", item.ID, item.Version).Updates(map[string]any{"state": "scheduled", "version": item.Version + 1, "assignee_id": input.AssigneeID, "task_id": task.ID, "committed_start": input.StartDate, "committed_due": input.DueDate, "commit_note": input.Reason, "decided_by": a.User.ID, "updated_at": now})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return conflict()
		}
		msg := item.Title + ": " + auditName(a.Users[input.AssigneeID]) + " starts " + input.StartDate + " and delivers by " + input.DueDate + "."
		if input.Reason != "" {
			msg += " " + input.Reason
		}
		if e := notification(tx, a.Company.ID, task.ID, item.RequestedBy, "Your work request has a timeline", msg, "work_request"); e != nil {
			return e
		}
		if input.AssigneeID != a.User.ID {
			if e := notification(tx, a.Company.ID, task.ID, input.AssigneeID, "New requested work assigned to you", msg, "work_request"); e != nil {
				return e
			}
		}
		return audit(tx, a.Company.ID, task.ID, a.User.ID, "work_request_scheduled", "Work request scheduled: "+msg)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true, "taskId": taskID})
}

func (s *Server) declineWorkRequest(w http.ResponseWriter, r *http.Request) error {
	return s.closeWorkRequest(w, r, "declined")
}
func (s *Server) cancelWorkRequest(w http.ResponseWriter, r *http.Request) error {
	return s.closeWorkRequest(w, r, "cancelled")
}

// closeWorkRequest: the receiving team declines (reason required), or the
// requester withdraws an unscheduled request.
func (s *Server) closeWorkRequest(w http.ResponseWriter, r *http.Request, state string) error {
	a, e := s.access(r)
	if e != nil {
		return e
	}
	var input struct {
		ExpectedVersion int64  `json:"expectedVersion"`
		Reason          string `json:"reason"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	input.Reason = strings.TrimSpace(input.Reason)
	if state == "declined" && !clean(input.Reason, 1000) {
		return invalid("Explain why the team cannot take this on.")
	}
	if len(input.Reason) > 1000 {
		return invalid("The reason must be at most 1,000 characters.")
	}
	e = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		item, e := s.lockedWorkRequest(tx, a, r.PathValue("id"), input.ExpectedVersion)
		if e != nil {
			return e
		}
		if state == "declined" && !a.canTriageDepartment(item.DepartmentID) || state == "cancelled" && item.RequestedBy != a.User.ID {
			return denied()
		}
		if item.State != "open" {
			return conflict()
		}
		res := tx.Model(&WorkRequest{}).Where("id=? AND version=?", item.ID, item.Version).Updates(map[string]any{"state": state, "version": item.Version + 1, "decline_reason": input.Reason, "decided_by": a.User.ID, "updated_at": nowString()})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return conflict()
		}
		if state == "declined" {
			if e := notification(tx, a.Company.ID, "", item.RequestedBy, "Your work request was declined", item.Title+": "+input.Reason, "work_request"); e != nil {
				return e
			}
		}
		return audit(tx, a.Company.ID, "", a.User.ID, "work_request_"+state, "Work request "+state+": "+item.Title+".")
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true})
}
