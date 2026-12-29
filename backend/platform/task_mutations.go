package platform

import (
	"encoding/json"
	"gorm.io/gorm"
	"slices"
	"time"
)

func prepareTaskPatch(tx *gorm.DB, a *access, old Task, version int64, f map[string]json.RawMessage, graph map[string]Task) (Task, error) {
	return prepareTaskPatchWithOwner(tx, a, old, version, f, graph, a.canCreate)
}

func prepareTaskPatchWithOwner(tx *gorm.DB, a *access, old Task, version int64, f map[string]json.RawMessage, graph map[string]Task, allowed func(string, string) bool) (Task, error) {
	t := old
	var e error
	if a.Member.Role == "viewer" {
		return t, denied()
	}
	if !a.canWrite(old) {
		return t, denied()
	}
	if version < 1 {
		return t, invalid("A positive task version is required.")
	}
	if old.Version != version {
		return t, conflict()
	}
	// JSON decoding can reuse slice storage, so copy collections before applying a patch.
	t.Tags = slices.Clone(old.Tags)
	t.Checklist = slices.Clone(old.Checklist)
	t.Dependencies = slices.Clone(old.Dependencies)
	t.Collaborators = slices.Clone(old.Collaborators)
	t.CollaboratorHours = nil
	if e = applyFields(f, &t); e != nil {
		return t, e
	}
	if _, supplied := f["collaboratorHours"]; !supplied && len(old.CollaboratorHours) > 0 {
		t.CollaboratorHours = map[string]float64{}
		for id, hours := range old.CollaboratorHours {
			if id != t.OwnerID && slices.Contains(t.Collaborators, id) {
				t.CollaboratorHours[id] = hours
			}
		}
	}
	if old.Status == "done" && t.Status == "done" {
		return t, invalid("Reopen accepted work before editing task fields. Comments and time can still be added; reopen before adding evidence.")
	}
	if !a.canEditTaskDefinition(old) && (old.Title != t.Title || old.Description != t.Description || old.StartDate != t.StartDate) {
		return t, denied()
	}
	if old.RequiresApproval && (!t.RequiresApproval || (a.User.ID == old.OwnerID && t.ReviewerID != old.ReviewerID)) {
		return t, denied()
	}
	if !a.canStructure(old) && structuralChanged(old, t) {
		return t, denied()
	}
	if (old.OwnerID != t.OwnerID || old.DepartmentID != t.DepartmentID) && !allowed(t.OwnerID, t.DepartmentID) {
		return t, denied()
	}
	if e := validateDeadline(&t); e != nil {
		return t, e
	}
	if deadlineChanged(old, t) {
		if _, present := f["deadlineChangeReason"]; !present || !clean(t.DeadlineChangeReason, 4000) {
			return t, invalid("Explain why the deadline is changing. The original commitment is preserved.")
		}
	}
	if e = validateTaskWithGraph(tx, a, &t, graph); e != nil {
		return t, e
	}
	if e = setWorkflow(tx, &t, old.Status, false); e != nil {
		return t, e
	}

	if graph != nil {
		if e = validateTaskGraph(a, t, graph); e != nil {
			return t, e
		}
	}
	return t, nil
}
func commitTaskPatch(tx *gorm.DB, a *access, old, t Task, f map[string]json.RawMessage) error {
	var e error
	t.Version = old.Version + 1
	t.UpdatedAt = nowString()
	res := tx.Model(&Task{}).Where("id = ? AND company_id = ? AND version = ?", t.ID, t.CompanyID, old.Version).Select(taskColumns).Updates(&t)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return conflict()
	}
	_, authoredDueAt := f["dueAt"]
	if e := appendTaskFact(tx, &old, t, ReportFactActor{ID: a.User.ID}, "patch", time.Now().UTC(), authoredDueAt); e != nil {
		return e
	}
	if e = audit(tx, t.CompanyID, t.ID, a.User.ID, "task_updated", taskUpdateDetail(old, t)); e != nil {
		return e
	}
	if old.OwnerID != t.OwnerID {
		if e = notification(tx, t.CompanyID, t.ID, t.OwnerID, "Task assigned", t.Code+" · "+t.Title, "assignment"); e != nil {
			return e
		}
	}
	if t.Status == "in_review" && (old.Status != "in_review" || old.ReviewerID != t.ReviewerID) {
		if e = notification(tx, t.CompanyID, t.ID, t.ReviewerID, "Review requested", t.Code+" · "+t.Title, "review"); e != nil {
			return e
		}
	}
	return syncTaskAttention(tx, a, &old, t)
}
