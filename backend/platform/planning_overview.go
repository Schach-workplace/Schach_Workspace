package platform

import (
	"database/sql"
	"gorm.io/gorm"
	"net/http"
	"time"
)

type overviewDecision struct {
	Title  string    `json:"title"`
	Kind   string    `json:"kind"`
	Source string    `json:"source"`
	ID     string    `json:"id"`
	Since  time.Time `json:"since"`
}

// Never use updated_at for queue age. Edits and time logs create versions
// without starting a new review. A gap makes the start of a wait unknown.
type overviewEvent struct {
	TaskID        string
	TaskVersion   int64
	EffectiveAt   time.Time
	Status        string
	UnknownBefore bool
	Due           string
	Instant       string
}
type overviewHistory struct {
	Since      *time.Time `json:"since,omitempty"`
	Extensions int        `json:"extensions"`
	Reopened   bool       `json:"reopened"`
}

func overviewTimings(tx *gorm.DB, a *access, now time.Time) (map[string]overviewHistory, error) {
	out := map[string]overviewHistory{}
	ids := taskReadQuery(tx, a).Select("id").Where("status IN ? OR updated_at >= ?", []string{"blocked", "in_review"}, now.AddDate(0, 0, -56).UTC().Format(time.RFC3339Nano))
	var events []overviewEvent
	status := "json_extract(state,'$.status') AS status, json_extract(state,'$.current.date') AS due, json_extract(state,'$.current.at') AS instant"
	if tx.Dialector.Name() == "postgres" {
		status = "state->>'status' AS status, state->'current'->>'date' AS due, state->'current'->>'at' AS instant"
	}
	err := tx.Model(&TaskFact{}).Select("task_id, task_version, effective_at, unknown_before, "+status).
		Where("company_id=? AND task_id IN (?)", a.Company.ID, ids).Order("task_id,task_version").Limit(100001).Scan(&events).Error
	if err != nil {
		return nil, err
	}
	if len(events) > 100000 {
		return nil, nil
	}
	var previous overviewEvent
	for _, event := range events {
		h := out[event.TaskID]
		consecutive := previous.TaskID == event.TaskID && previous.TaskVersion+1 == event.TaskVersion
		if !consecutive || previous.Status != event.Status {
			h.Since = nil
			if (event.Status == "blocked" || event.Status == "in_review") && (consecutive || event.TaskVersion == 1 && !event.UnknownBefore) {
				at := event.EffectiveAt
				h.Since = &at
			}
		}
		if consecutive && previous.Status == "done" && event.Status != "done" && event.Status != "cancelled" && !event.EffectiveAt.Before(now.AddDate(0, 0, -30)) {
			h.Reopened = true
		}
		if consecutive && !event.EffectiveAt.Before(now.AddDate(0, 0, -30)) {
			old, oldErr := time.Parse(time.RFC3339Nano, previous.Instant)
			next, newErr := time.Parse(time.RFC3339Nano, event.Instant)
			if (oldErr == nil && newErr == nil && next.After(old)) || (previous.Due != "" && event.Due > previous.Due) {
				h.Extensions++
			}
		}
		if h.Since != nil || h.Reopened || h.Extensions > 0 {
			out[event.TaskID] = h
		} else {
			delete(out, event.TaskID)
		}
		previous = event
	}
	return out, nil
}

type overviewProjection struct {
	Weeks       []PlanningWeek             `json:"weeks"`
	History     map[string]overviewHistory `json:"history"`
	Decisions   []overviewDecision         `json:"decisions"`
	Goals       []Goal                     `json:"goals"`
	GeneratedAt string                     `json:"generatedAt"`
}

func readOverviewProjection(tx *gorm.DB, a *access, now time.Time) (overviewProjection, error) {
	decisions := []overviewDecision{}
	goals := []Goal{}
	monday := now.AddDate(0, 0, -(int(now.Weekday())+6)%7)
	f := PlanningFilters{From: monday.Format(time.DateOnly), To: monday.AddDate(0, 0, 13).Format(time.DateOnly)}
	switch a.Member.Role {
	case "member":
		f.OwnerID = a.User.ID
	case "head":
		f.DepartmentID = a.Member.DepartmentID
	}
	plan, err := loadPlanning(tx, a, f, now)
	if err != nil {
		return overviewProjection{}, err
	}
	history, err := overviewTimings(tx, a, now)
	if err != nil {
		return overviewProjection{}, err
	}
	if a.Member.Role == "founder" || a.Member.Role == "ceo" {
		if err = goalReadQuery(tx, a).Select("id,name,target,baseline,current,unit,due_date,owner_id,department_id").Order("due_date,id").Find(&goals).Error; err != nil {
			return overviewProjection{}, err
		}
	}
	if a.Member.Role == "founder" || a.Member.Role == "ceo" || a.Member.Role == "head" {
		var items []AttentionItem
		if err = attentionCandidates(tx, a).Where("state=?", "open").Order("created_at,id").Limit(1001).Find(&items).Error; err != nil {
			return overviewProjection{}, err
		}
		if len(items) > 1000 {
			return overviewProjection{}, rangeTooLarge()
		}
		for _, item := range items {
			source, err := attentionSource(tx, a, item)
			if err != nil {
				if attentionMissing(err) {
					continue
				}
				return overviewProjection{}, err
			}
			if source.CanDecide {
				decisions = append(decisions, overviewDecision{source.Title, source.Kind, source.SourceKind, source.SourceID, item.CreatedAt})
			}
		}
	}
	return overviewProjection{Weeks: plan.Weeks, History: history, Decisions: decisions, Goals: goals, GeneratedAt: plan.GeneratedAt}, nil
}

func (s *Server) planningOverview(w http.ResponseWriter, r *http.Request) error {
	a, err := s.access(r)
	if err != nil {
		return err
	}
	var projection overviewProjection
	err = s.withReportAccessTransaction(r, a, func(tx *gorm.DB) error {
		loc, err := time.LoadLocation(a.Company.Timezone)
		if err != nil {
			return err
		}
		projection, err = readOverviewProjection(tx, a, time.Now().In(loc))
		return err
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead})
	if err != nil {
		return err
	}
	return respond(w, 200, projection)
}
