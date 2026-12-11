package platform

import (
	"fmt"
	"slices"
	"strings"
	"time"
)

func taskUpdateDetail(before, after Task) string {
	var sentences []string
	if before.Status != after.Status {
		sentences = append(sentences, "Status changed from "+taskAuditStatus(before.Status)+" to "+taskAuditStatus(after.Status)+".")
	}
	deadlineUpdated := deadlineChanged(before, after)
	if deadlineUpdated {
		from, to := taskAuditDeadline(before), taskAuditDeadline(after)
		if from == to {
			sentences = append(sentences, "Deadline details updated.")
		} else {
			sentences = append(sentences, "Deadline changed from "+from+" to "+to+".")
		}
	}
	if before.Progress != after.Progress {
		sentences = append(sentences, fmt.Sprintf("Progress changed from %g%% to %g%%.", before.Progress, after.Progress))
	}

	fields := []struct {
		label   string
		changed bool
	}{
		{"title", before.Title != after.Title},
		{"outcome and context", before.Description != after.Description},
		{"accountable owner", before.OwnerID != after.OwnerID},
		{"reviewer", before.ReviewerID != after.ReviewerID},
		{"department", before.DepartmentID != after.DepartmentID},
		{"project", before.ProjectID != after.ProjectID},
		{"parent task", before.ParentID != after.ParentID},
		{"priority", before.Priority != after.Priority},
		{"start date", before.StartDate != after.StartDate},
		{"estimated effort", before.EstimatedHours != after.EstimatedHours},
		{"tags", !slices.Equal(before.Tags, after.Tags)},
		{"acceptance checklist", !slices.Equal(before.Checklist, after.Checklist)},
		{"dependencies", !slices.Equal(before.Dependencies, after.Dependencies)},
		{"collaborators", !slices.Equal(before.Collaborators, after.Collaborators)},
		{"repeat schedule", before.Recurrence != after.Recurrence},
		{"independent approval requirement", before.RequiresApproval != after.RequiresApproval},
		{"blocker reason", before.BlockerReason != after.BlockerReason},
		{"deadline change reason", !deadlineUpdated && before.DeadlineChangeReason != after.DeadlineChangeReason},
	}
	var changed []string
	for _, field := range fields {
		if field.changed {
			changed = append(changed, field.label)
		}
	}
	if len(changed) > 0 {
		sentences = append(sentences, "Updated "+strings.Join(changed, ", ")+".")
	}
	if reason := strings.TrimSpace(after.DeadlineChangeReason); deadlineUpdated && reason != "" {
		sentences = append(sentences, "Deadline change reason — "+reason)
	}
	if len(sentences) == 0 {
		return "Saved with no field changes."
	}
	return strings.Join(sentences, " ")
}

func taskAuditStatus(status string) string {
	labels := map[string]string{
		"backlog": "Backlog", "todo": "To do", "in_progress": "In progress", "blocked": "Blocked",
		"in_review": "In review", "done": "Done", "cancelled": "Cancelled",
	}
	if label, ok := labels[status]; ok {
		return label
	}
	return strings.ReplaceAll(status, "_", " ")
}

func taskAuditDeadline(task Task) string {
	if task.DeadlineMode == "timed" {
		instant, instantErr := time.Parse(time.RFC3339Nano, string(task.DueAt))
		zone, zoneErr := time.LoadLocation(task.DueTimezone)
		if instantErr == nil && zoneErr == nil {
			return instant.In(zone).Format("2 Jan 2006, 3:04 pm MST")
		}
	}
	if date, err := time.Parse("2006-01-02", task.DueDate); err == nil {
		return date.Format("2 Jan 2006") + " (all day)"
	}
	return "No deadline"
}
