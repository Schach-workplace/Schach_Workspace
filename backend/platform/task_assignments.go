package platform

import (
	"time"

	"gorm.io/gorm"
)

type TaskAssignment struct {
	Kind   string    `json:"kind"`
	ByName string    `json:"byName,omitempty"`
	At     time.Time `json:"at"`
}

type taskAssignmentFact struct {
	version    int64
	owner      string
	operation  string
	actorID    string
	actorKind  string
	source     string
	at         time.Time
	followsGap bool
}

// Read history only for tasks the list has already authorized. The version fence
// keeps assignment and owner consistent if the task changes during this read.
func loadTaskAssignments(db *gorm.DB, a *access, tasks []Task) error {
	if len(tasks) == 0 {
		return nil
	}
	type history struct {
		task      *Task
		candidate taskAssignmentFact
		finished  bool
	}
	byID := make(map[string]*history, len(tasks))
	ids := make([]string, 0, len(tasks))
	for i := range tasks {
		task := &tasks[i]
		byID[task.ID] = &history{task: task}
		ids = append(ids, task.ID)
	}
	rows, err := db.Model(&TaskFact{}).
		Select(`task_id, task_version, COALESCE(state ->> 'ownerId', ''), operation,
			actor_id, actor_kind, provenance, effective_at,
			EXISTS (SELECT 1 FROM task_history_gaps g
				WHERE g.task_id = task_facts.task_id AND g.company_id = task_facts.company_id
				AND g.after_fact_id = task_facts.id)`).
		Where("company_id = ? AND task_id IN ?", a.Company.ID, ids).
		Order("task_id, task_version DESC").Rows()
	if err != nil {
		return err
	}
	defer rows.Close()

	for rows.Next() {
		var id string
		var fact taskAssignmentFact
		if err := rows.Scan(&id, &fact.version, &fact.owner, &fact.operation, &fact.actorID,
			&fact.actorKind, &fact.source, &fact.at, &fact.followsGap); err != nil {
			return err
		}
		h := byID[id]
		if h.finished || fact.version > h.task.Version {
			continue
		}
		expected := h.task.Version
		if h.candidate.version != 0 {
			expected = h.candidate.version - 1
		}
		if fact.version != expected || fact.owner == "" || h.task.OwnerID == "" {
			h.finished = true
			continue
		}
		if fact.owner != h.task.OwnerID {
			if h.candidate.operation == "patch" && !h.candidate.followsGap {
				h.task.Assignment = assignmentFromFact(a, h.task.OwnerID, h.candidate)
			}
			h.finished = true
			continue
		}
		if fact.version == 1 && in(fact.operation, "create", "recurrence") {
			h.task.Assignment = assignmentFromFact(a, h.task.OwnerID, fact)
			h.finished = true
			continue
		}
		h.candidate = fact
		h.finished = fact.followsGap || fact.source != "native_event"
	}
	return rows.Err()
}

func assignmentFromFact(a *access, owner string, f taskAssignmentFact) *TaskAssignment {
	if f.source != "native_event" || f.at.IsZero() {
		return nil
	}
	assignment := &TaskAssignment{At: f.at.UTC()}
	switch f.actorKind {
	case "system":
		assignment.Kind = "automation"
	case "user":
		if f.actorID == "" {
			return nil
		}
		assignment.Kind = "person"
		if f.actorID == owner {
			assignment.Kind = "self_assigned"
			if f.operation == "create" {
				assignment.Kind = "self_created"
			}
		} else if _, member := a.Members[f.actorID]; member {
			assignment.ByName = a.Users[f.actorID].Name
		}
	default:
		return nil
	}
	return assignment
}
