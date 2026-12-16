package platform

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"sort"

	"gorm.io/gorm"
)

// T049: Connect work integration on top of the existing task, project,
// expense, intake and record engines (no parallel work model).
//
// Every cross-object link is checked on both ends at read time: the reader
// must be able to read the room (and message) and, separately, the
// destination record now. A link whose destination the reader cannot read,
// whatever the reason (never had access, lost it, record gone), is one
// uniform {"state":"unavailable"} entry with no ID, kind or title. A reader
// outside the room (or company) gets the room's uniform 404.

const (
	linkAvailable   = "available"
	linkUnavailable = "unavailable"
	maxRoomTabs     = 20
)

var unavailableLink = map[string]any{"state": linkUnavailable}

// ConnectRoomTab pins an existing project or task to a room (T049.01).
type ConnectRoomTab struct {
	ID             string  `gorm:"primaryKey;size:80"`
	CompanyID      string  `gorm:"size:80;index:connect_room_tabs_room,priority:1;uniqueIndex:connect_room_tabs_active_project,priority:1,where:removed_at IS NULL AND project_id IS NOT NULL;uniqueIndex:connect_room_tabs_active_task,priority:1,where:removed_at IS NULL AND task_id IS NOT NULL"`
	ConversationID string  `gorm:"size:80;index:connect_room_tabs_room,priority:2;uniqueIndex:connect_room_tabs_active_project,priority:2;uniqueIndex:connect_room_tabs_active_task,priority:2"`
	Kind           string  `gorm:"size:20"`
	ProjectID      *string `gorm:"size:80;uniqueIndex:connect_room_tabs_active_project,priority:3"`
	TaskID         *string `gorm:"size:80;uniqueIndex:connect_room_tabs_active_task,priority:3"`
	Position       int64
	CreatedBy      string `gorm:"size:80"`
	CreatedAt      string
	RemovedBy      *string `gorm:"size:80"`
	RemovedAt      *string
}

// CommunicationActionItemTask is the idempotency ledger of the T046 seam
// createTaskFromApprovedActionItem (T049.03).
type CommunicationActionItemTask struct {
	CompanyID      string `gorm:"primaryKey;size:80"`
	SourceHash     string `gorm:"primaryKey;size:64"`
	CallID         string `gorm:"size:80;index:communication_action_item_tasks_call"`
	ConversationID string `gorm:"size:80"`
	TaskID         string `gorm:"size:80"`
	RequestHash    string `gorm:"size:64"`
	ApprovedBy     string `gorm:"size:80"`
	CreatedAt      string
}

func (s *Server) workIntegrationRoutes() {
	s.route("GET /api/companies/{cid}/conversations/{id}/tabs", s.listRoomTabs)
	s.route("POST /api/companies/{cid}/conversations/{id}/tabs", s.createRoomTab)
	s.route("DELETE /api/companies/{cid}/conversations/{id}/tabs/{tab}", s.removeRoomTab)
	s.route("GET /api/companies/{cid}/conversations/{id}/messages/{mid}/links", s.messageWorkLinks)
	s.route("GET /api/companies/{cid}/tasks/{id}/conversation-sources", s.taskConversationSources)
	s.route("GET /api/companies/{cid}/calls/{call}/work-links", s.callWorkLinks)
}

// --- previews -------------------------------------------------------------

func taskLinkPreview(t Task) map[string]any {
	return map[string]any{"id": t.ID, "code": t.Code, "title": t.Title, "status": t.Status, "dueDate": t.DueDate}
}

func projectLinkPreview(p Project) map[string]any {
	return map[string]any{"id": p.ID, "name": p.Name, "status": p.Status, "dueDate": p.DueDate, "color": p.Color}
}

// readableProject is scopedProject without the not-found error: whether the
// reader can read the project now.
func readableProject(tx *gorm.DB, a *access, id string) (Project, bool, error) {
	var p Project
	if e := tx.Where("id = ? AND company_id = ?", id, a.Company.ID).First(&p).Error; e != nil {
		if errors.Is(e, gorm.ErrRecordNotFound) {
			return p, false, nil
		}
		return p, false, e
	}
	visible, e := canReadProject(tx, a, p)
	return p, visible, e
}

// readable reports a scoped lookup's verdict: a not-found (which is also the
// answer for "not allowed") is false, anything else is a real error.
func readable(e error) (bool, error) {
	if e == nil {
		return true, nil
	}
	var api *apiError
	if errors.As(e, &api) && api.Status == 404 {
		return false, nil
	}
	return false, e
}

func isAPIError(e error) bool {
	var api *apiError
	return errors.As(e, &api)
}

// --- room tabs (T049.01) --------------------------------------------------

type roomTabInput struct {
	Kind     string `json:"kind"`
	TargetID string `json:"targetId"`
}

func roomTabView(tx *gorm.DB, a *access, scope *conversationScope, tab ConnectRoomTab) (map[string]any, error) {
	// The same rule as removeRoomTab: a contribution by the creator or a
	// room owner/moderator (an archived room keeps its tabs as they are).
	canRemove := scope.canPost() && (tab.CreatedBy == scope.UserID || scope.canManage())
	view := map[string]any{"id": tab.ID, "position": tab.Position, "implicit": false, "canRemove": canRemove}
	switch {
	case tab.TaskID != nil:
		t, e := scopedTask(tx, a, *tab.TaskID)
		if ok, e := readable(e); e != nil || !ok {
			view["state"] = linkUnavailable
			return view, e
		}
		view["kind"], view["targetId"], view["task"] = "task", t.ID, taskLinkPreview(t)
	case tab.ProjectID != nil:
		p, ok, e := readableProject(tx, a, *tab.ProjectID)
		if e != nil || !ok {
			view["state"] = linkUnavailable
			return view, e
		}
		view["kind"], view["targetId"], view["project"] = "project", p.ID, projectLinkPreview(p)
	}
	view["state"] = linkAvailable
	return view, nil
}

// spaceProject is the project of the room's project space, if any.
func spaceProject(tx *gorm.DB, scope *conversationScope) (string, string, error) {
	if scope.Conversation.SpaceID == nil {
		return "", "", nil
	}
	var space ConnectSpace
	if e := tx.Where("company_id=? AND id=?", scope.CompanyID, *scope.Conversation.SpaceID).First(&space).Error; e != nil {
		if errors.Is(e, gorm.ErrRecordNotFound) {
			return "", "", nil
		}
		return "", "", e
	}
	if space.Kind != "project" || space.ProjectID == nil || space.Archived {
		return "", "", nil
	}
	return space.ID, *space.ProjectID, nil
}

func (s *Server) listRoomTabs(w http.ResponseWriter, r *http.Request) error {
	views := []map[string]any{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, scope *conversationScope) error {
		a, e := communicationWorkAccess(tx, scope)
		if e != nil {
			return e
		}
		sid, project, e := spaceProject(tx, scope)
		if e != nil {
			return e
		}
		if project != "" {
			view := map[string]any{"id": "space:" + sid, "position": -1, "implicit": true, "canRemove": false, "state": linkUnavailable}
			p, ok, e := readableProject(tx, a, project)
			if e != nil {
				return e
			}
			if ok {
				view["state"], view["kind"], view["targetId"], view["project"] = linkAvailable, "project", p.ID, projectLinkPreview(p)
			}
			views = append(views, view)
		}
		var tabs []ConnectRoomTab
		if e := tx.Where("company_id=? AND conversation_id=? AND removed_at IS NULL", scope.CompanyID, scope.Conversation.ID).Order("position, created_at, id").Find(&tabs).Error; e != nil {
			return e
		}
		for _, tab := range tabs {
			if project != "" && tab.ProjectID != nil && *tab.ProjectID == project {
				continue // already the implicit space tab
			}
			view, e := roomTabView(tx, a, scope, tab)
			if e != nil {
				return e
			}
			views = append(views, view)
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"tabs": views})
}

func (s *Server) createRoomTab(w http.ResponseWriter, r *http.Request) error {
	var input roomTabInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var view map[string]any
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, scope *conversationScope) error {
		if !scope.canPost() {
			return denied()
		}
		if !in(input.Kind, "project", "task") || !clean(input.TargetID, 80) {
			return invalid("Choose a project or task to pin as a tab.")
		}
		a, e := communicationWorkAccess(tx, scope)
		if e != nil {
			return e
		}
		tab := ConnectRoomTab{ID: newID("rtb"), CompanyID: scope.CompanyID, ConversationID: scope.Conversation.ID, Kind: input.Kind, CreatedBy: scope.UserID, CreatedAt: nowString()}
		existing := tx.Where("company_id=? AND conversation_id=? AND removed_at IS NULL", scope.CompanyID, scope.Conversation.ID)
		if input.Kind == "task" {
			if _, e := scopedTask(tx, a, input.TargetID); e != nil {
				return e
			}
			tab.TaskID = &input.TargetID
			existing = existing.Where("task_id=?", input.TargetID)
		} else {
			if _, e := scopedProject(tx, a, input.TargetID); e != nil {
				return e
			}
			tab.ProjectID = &input.TargetID
			existing = existing.Where("project_id=?", input.TargetID)
		}
		var current ConnectRoomTab
		err := existing.First(&current).Error
		if err == nil {
			view, e = roomTabView(tx, a, scope, current)
			return e
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		var count int64
		if e := tx.Model(&ConnectRoomTab{}).Where("company_id=? AND conversation_id=? AND removed_at IS NULL", scope.CompanyID, scope.Conversation.ID).Count(&count).Error; e != nil {
			return e
		}
		if count >= maxRoomTabs {
			return invalid("A room has at most 20 tabs. Remove one first.")
		}
		var last struct{ Position sql.NullInt64 }
		if e := tx.Model(&ConnectRoomTab{}).Select("MAX(position) AS position").Where("company_id=? AND conversation_id=? AND removed_at IS NULL", scope.CompanyID, scope.Conversation.ID).Scan(&last).Error; e != nil {
			return e
		}
		if last.Position.Valid {
			tab.Position = last.Position.Int64 + 1
		}
		if e := tx.Create(&tab).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, scope.CompanyID, scope.UserID, "room_tab:"+tab.ID, "room_tab_added", nil, map[string]any{"conversationId": tab.ConversationID, "kind": tab.Kind, "projectId": tab.ProjectID, "taskId": tab.TaskID}); e != nil {
			return e
		}
		view, e = roomTabView(tx, a, scope, tab)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"tab": view})
}

func (s *Server) removeRoomTab(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("tab")
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, scope *conversationScope) error {
		var tab ConnectRoomTab
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND conversation_id=? AND id=? AND removed_at IS NULL", scope.CompanyID, scope.Conversation.ID, id).First(&tab).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return missing()
			}
			return e
		}
		if !scope.canPost() || (tab.CreatedBy != scope.UserID && !scope.canManage()) {
			return denied()
		}
		now := nowString()
		if e := tx.Model(&ConnectRoomTab{}).Where("id=?", tab.ID).Updates(map[string]any{"removed_by": scope.UserID, "removed_at": now}).Error; e != nil {
			return e
		}
		return connectAudit(tx, scope.CompanyID, scope.UserID, "room_tab:"+tab.ID, "room_tab_removed", map[string]any{"conversationId": tab.ConversationID, "kind": tab.Kind, "projectId": tab.ProjectID, "taskId": tab.TaskID}, nil)
	})
	if e != nil {
		return e
	}
	return ok(w, id)
}

// --- message -> work previews (T049.02, T049.04) -------------------------

func (s *Server) messageWorkLinks(w http.ResponseWriter, r *http.Request) error {
	links := []map[string]any{}
	unavailable := 0
	e := s.withCommunicationRead(r, func(tx *gorm.DB, scope *conversationScope) error {
		m, e := scopedMessage(tx, scope, r.PathValue("mid"))
		if e != nil {
			return e
		}
		if m.Removed {
			return missing()
		}
		a, e := communicationWorkAccess(tx, scope)
		if e != nil {
			return e
		}
		// Tasks: the claimed action(s) anchored here and every task that
		// published this message as an exact source revision.
		revisions := map[string]int64{}
		order := []string{}
		var sources []CommunicationWorkSource
		if e := tx.Where("company_id=? AND conversation_id=? AND message_id=?", scope.CompanyID, scope.Conversation.ID, m.ID).Order("task_id").Find(&sources).Error; e != nil {
			return e
		}
		for _, src := range sources {
			if _, seen := revisions[src.TaskID]; !seen {
				order = append(order, src.TaskID)
			}
			revisions[src.TaskID] = src.Revision
		}
		var claims []CommunicationAction
		if e := tx.Where("company_id=? AND conversation_id=? AND anchor_message_id=?", scope.CompanyID, scope.Conversation.ID, m.ID).Order("action_id").Find(&claims).Error; e != nil {
			return e
		}
		for _, claim := range claims {
			if _, seen := revisions[claim.TaskID]; !seen {
				revisions[claim.TaskID] = 0
				order = append(order, claim.TaskID)
			}
		}
		for _, id := range order {
			t, e := scopedTask(tx, a, id)
			if ok, e := readable(e); e != nil {
				return e
			} else if !ok {
				unavailable++
				continue
			}
			view := taskLinkPreview(t)
			view["kind"], view["state"] = "task", linkAvailable
			if rev := revisions[id]; rev > 0 {
				view["sourceRevision"], view["currentRevision"], view["outOfDate"] = rev, m.Revision, rev != m.Revision
			}
			links = append(links, view)
		}
		// Expense drafts (independent finance visibility).
		var expenseLinks []CommunicationExpenseLink
		if e := tx.Where("company_id=? AND conversation_id=? AND anchor_message_id=?", scope.CompanyID, scope.Conversation.ID, m.ID).Find(&expenseLinks).Error; e != nil {
			return e
		}
		for _, link := range expenseLinks {
			x, e := scopedExpense(tx, a, link.ExpenseID)
			if ok, e := readable(e); e != nil {
				return e
			} else if !ok {
				unavailable++
				continue
			}
			links = append(links, map[string]any{"kind": "expense", "state": linkAvailable, "id": x.ID, "title": x.Title, "status": x.Status, "amountMinor": x.AmountMinor, "currency": x.Currency, "sourceRevision": link.SourceRevision, "currentRevision": m.Revision, "outOfDate": link.SourceRevision != m.Revision})
		}
		// Published intake (independent intake audience).
		var requests []CommunicationRequest
		if e := tx.Where("company_id=? AND conversation_id=? AND anchor_message_id=?", scope.CompanyID, scope.Conversation.ID, m.ID).Order("created_at, id").Find(&requests).Error; e != nil {
			return e
		}
		for _, item := range requests {
			if !a.canReadIntake(item) {
				unavailable++
				continue
			}
			links = append(links, map[string]any{"kind": "intake", "state": linkAvailable, "id": item.ID, "title": item.Title, "status": item.State, "sourceRevision": item.SourceRevision, "currentRevision": m.Revision, "outOfDate": item.SourceRevision != m.Revision})
		}
		// Structured records: the creator and the current revision's fixed
		// recipients, as in the record list.
		var records []CommunicationRecord
		if e := tx.Where("company_id=? AND conversation_id=? AND anchor_message_id=?", scope.CompanyID, scope.Conversation.ID, m.ID).Order("created_at, id").Find(&records).Error; e != nil {
			return e
		}
		for _, rec := range records {
			visible := rec.CreatedBy == scope.UserID
			if !visible {
				var n int64
				if e := tx.Model(&CommunicationRecipient{}).Where("company_id=? AND record_id=? AND revision=? AND user_id=?", scope.CompanyID, rec.ID, rec.Revision, scope.UserID).Count(&n).Error; e != nil {
					return e
				}
				visible = n > 0
			}
			if !visible {
				unavailable++
				continue
			}
			links = append(links, map[string]any{"kind": "record", "state": linkAvailable, "id": rec.ID, "recordKind": rec.Kind, "title": rec.Title, "status": rec.State, "revision": rec.Revision})
		}
		return nil
	})
	if e != nil {
		return e
	}
	for range unavailable {
		links = append(links, unavailableLink)
	}
	return respond(w, 200, map[string]any{"links": links})
}

// --- task -> conversation sources (T049.02) ------------------------------

// workReadAccess is s.access with the uniform 404 for a caller outside the
// company (s.access answers 403 there).
func (s *Server) workReadAccess(r *http.Request) (*access, error) {
	a, e := s.access(r)
	var api *apiError
	if errors.As(e, &api) && api.Status == 403 {
		return nil, missing()
	}
	return a, e
}

func (s *Server) workRead(r *http.Request, fn func(*gorm.DB) error) error {
	var options []*sql.TxOptions
	if s.db.Dialector.Name() == "postgres" {
		options = append(options, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	}
	return s.db.WithContext(r.Context()).Transaction(fn, options...)
}

func (s *Server) taskConversationSources(w http.ResponseWriter, r *http.Request) error {
	a, e := s.workReadAccess(r)
	if e != nil {
		return e
	}
	out := []map[string]any{}
	e = s.workRead(r, func(tx *gorm.DB) error {
		t, e := scopedTask(tx, a, r.PathValue("id"))
		if e != nil {
			return e
		}
		var rows []CommunicationWorkSource
		if e := tx.Where("company_id=? AND task_id=?", a.Company.ID, t.ID).Order("conversation_id, message_id").Find(&rows).Error; e != nil {
			return e
		}
		unavailable := 0
		for _, row := range rows {
			scope, e := conversationAccess(tx, a.User.ID, a.Company.ID, row.ConversationID)
			if e != nil {
				// Not in the room (404) or banned from a public channel.
				if !isAPIError(e) {
					return e
				}
				unavailable++
				continue
			}
			m, e := scopedMessage(tx, scope, row.MessageID)
			if ok, e := readable(e); e != nil {
				return e
			} else if !ok || m.Removed {
				unavailable++
				continue
			}
			out = append(out, map[string]any{"state": linkAvailable, "conversationId": row.ConversationID, "conversationKind": scope.Conversation.Kind, "conversationTitle": scope.Conversation.Title, "messageId": row.MessageID, "revision": row.Revision, "currentRevision": m.Revision, "outOfDate": m.Revision != row.Revision})
		}
		for range unavailable {
			out = append(out, unavailableLink)
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"sources": out})
}

// --- meeting -> task links and the T046 seam (T049.03) -------------------

func (s *Server) callWorkLinks(w http.ResponseWriter, r *http.Request) error {
	a, e := s.workReadAccess(r)
	if e != nil {
		return e
	}
	out := []map[string]any{}
	e = s.workRead(r, func(tx *gorm.DB) error {
		var call CommunicationCall
		if e := tx.Where("company_id=? AND id=?", a.Company.ID, r.PathValue("call")).First(&call).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return missing()
			}
			return e
		}
		if _, e := conversationAccess(tx, a.User.ID, a.Company.ID, call.ConversationID); e != nil {
			if isAPIError(e) {
				return missing()
			}
			return e
		}
		var rows []CommunicationActionItemTask
		if e := tx.Where("company_id=? AND call_id=?", a.Company.ID, call.ID).Order("created_at, source_hash").Find(&rows).Error; e != nil {
			return e
		}
		unavailable := 0
		for _, row := range rows {
			t, e := scopedTask(tx, a, row.TaskID)
			if ok, e := readable(e); e != nil {
				return e
			} else if !ok {
				unavailable++
				continue
			}
			view := taskLinkPreview(t)
			view["state"] = linkAvailable
			out = append(out, view)
		}
		for range unavailable {
			out = append(out, unavailableLink)
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"tasks": out})
}

// ApprovedActionItem is one meeting action item after human review (T046).
// SourceHash is T046's SHA-256 (64 lowercase hex) of the exact approved
// transcript segments and action text; Task holds reviewed task fields
// (createTaskFields), with ownerId always explicit.
type ApprovedActionItem struct {
	CallID     string
	SourceHash string
	Approved   bool
	ApprovedBy string
	Task       map[string]json.RawMessage
}

// ActionItemTaskResult: Outcome is "created" or "existing".
type ActionItemTaskResult struct {
	TaskID  string `json:"id"`
	Outcome string `json:"outcome"`
}

var sourceHashPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

// createTaskFromApprovedActionItem is the seam T046 calls inside its own
// fenced transaction (tx, with a from s.access) to turn one approved action
// item into one task through the existing task engine. It is idempotent by
// (company, source hash): the same item returns the same task ("existing");
// a different item under the same hash is a conflict. Fail-closed: explicit
// approval by the actor, an active post-capable member of the meeting's
// room (others: uniform 404), the task engine's own create rights and field
// validation. Meeting attendance is never read: nothing is inferred about
// owners, collaborators, time, presence or HR records, and the task's
// audience is the task's own.
func (s *Server) createTaskFromApprovedActionItem(tx *gorm.DB, a *access, item ApprovedActionItem) (ActionItemTaskResult, error) {
	var out ActionItemTaskResult
	if !sourceHashPattern.MatchString(item.SourceHash) {
		return out, invalid("An action item needs its approved source hash.")
	}
	if !item.Approved || item.ApprovedBy != a.User.ID {
		return out, invalid("An action item becomes work only after you approve it.")
	}
	if a.Member.Role == "viewer" {
		return out, denied()
	}
	var call CommunicationCall
	if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND id=?", a.Company.ID, item.CallID).First(&call).Error; e != nil {
		if errors.Is(e, gorm.ErrRecordNotFound) {
			return out, missing()
		}
		return out, e
	}
	scope, e := conversationAccess(tx, a.User.ID, a.Company.ID, call.ConversationID)
	if e != nil {
		if isAPIError(e) {
			return out, missing()
		}
		return out, e
	}
	if !scope.canPost() {
		return out, denied()
	}
	for key := range item.Task {
		if !in(key, createTaskFields...) {
			return out, invalid("Unknown task field: " + key)
		}
	}
	if owner, ok := item.Task["ownerId"]; !ok || string(owner) == `""` || string(owner) == "null" {
		return out, invalid("Choose the task owner explicitly; meeting attendance never assigns work.")
	}
	keys := make([]string, 0, len(item.Task))
	for k := range item.Task {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	canonical := make([][2]string, 0, len(keys))
	for _, k := range keys {
		canonical = append(canonical, [2]string{k, string(item.Task[k])})
	}
	requestHash := payloadHash(map[string]any{"callId": call.ID, "sourceHash": item.SourceHash, "task": canonical})
	var prior CommunicationActionItemTask
	err := tx.Where("company_id=? AND source_hash=?", a.Company.ID, item.SourceHash).First(&prior).Error
	if err == nil {
		if prior.CallID != call.ID || prior.RequestHash != requestHash {
			return out, conflict()
		}
		if _, e := scopedTask(tx, a, prior.TaskID); e != nil {
			return out, e
		}
		return ActionItemTaskResult{TaskID: prior.TaskID, Outcome: "existing"}, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return out, err
	}
	task, e := makeTask(a, item.Task)
	if e != nil {
		return out, e
	}
	if e = validateTask(tx, a, &task); e != nil {
		return out, e
	}
	if !a.canCreate(task.OwnerID, task.DepartmentID) {
		return out, denied()
	}
	if e = setWorkflow(tx, &task, "", false); e != nil {
		return out, e
	}
	if e = insertTask(tx, a, &task); e != nil {
		return out, e
	}
	// The call row lock serializes one meeting; the same hash raced through
	// another meeting meets the primary key and answers 409.
	if e = tx.Create(&CommunicationActionItemTask{CompanyID: a.Company.ID, SourceHash: item.SourceHash, CallID: call.ID, ConversationID: call.ConversationID, TaskID: task.ID, RequestHash: requestHash, ApprovedBy: a.User.ID, CreatedAt: nowString()}).Error; e != nil {
		return out, constraintConflict(e)
	}
	if e = connectAudit(tx, a.Company.ID, a.User.ID, "meeting:"+call.ID, "action_item_task_created", nil, map[string]any{"taskId": task.ID, "sourceHash": item.SourceHash}); e != nil {
		return out, e
	}
	return ActionItemTaskResult{TaskID: task.ID, Outcome: "created"}, nil
}
