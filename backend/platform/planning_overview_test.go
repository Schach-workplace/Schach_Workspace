package platform

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"
)

func TestOverviewProjection(t *testing.T) {
	s, a := planningFixture(t)
	c := login(t, s, "founder@example.com")
	r := httptest.NewRequest("GET", "/api/companies/"+a.Company.ID+"/planning/overview", nil)
	r.AddCookie(c)
	r.SetPathValue("cid", a.Company.ID)
	w := httptest.NewRecorder()
	if err := s.planningOverview(w, r); err != nil {
		t.Fatal(err)
	}
	var got struct {
		Weeks     []PlanningWeek
		Decisions []overviewDecision
		History   map[string]overviewHistory
	}
	if e := json.Unmarshal(w.Body.Bytes(), &got); e != nil {
		t.Fatal(e)
	}
	if len(got.Weeks) != 2 || got.History == nil || got.Decisions == nil {
		t.Fatal(w.Body.String())
	}
}
func TestOverviewQueueClock(t *testing.T) {
	s, a := planningFixture(t)
	now := time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)
	x := Task{ID: newID("t"), CompanyID: a.Company.ID, OwnerID: a.User.ID, CreatedBy: a.User.ID, Code: newID("code"), Title: "Wait", Status: "blocked", Priority: "medium", Recurrence: "none", Version: 4}
	normalizeTask(&x)
	if err := s.db.Create(&x).Error; err != nil {
		t.Fatal(err)
	}
	for i, state := range []string{"done", "todo", "blocked", "blocked"} {
		at := now.Add(time.Duration(i-4) * time.Hour)
		snapshot := ReportTaskState{
			Status:  state,
			Current: ReportDeadline{Mode: "all_day", Date: now.AddDate(0, 0, i).Format(time.DateOnly)},
		}
		f := TaskFact{
			ID:             newID("tf"),
			TaskID:         x.ID,
			CompanyID:      a.Company.ID,
			TaskVersion:    int64(i + 1),
			RecordedAt:     at,
			EffectiveAt:    at,
			EffectiveAtRaw: at.Format(time.RFC3339Nano),
			Operation:      "patch",
			ActorID:        a.User.ID,
			ActorKind:      "user",
			Provenance:     "native_event",
			KnownFrom:      now.Add(-4 * time.Hour),
			StateHash:      reportStateHash(snapshot),
			State:          snapshot,
		}
		if err := s.db.Create(&f).Error; err != nil {
			t.Fatal(err)
		}
	}
	h, e := overviewTimings(s.db, a, now)
	if e != nil {
		t.Fatal(e)
	}
	row := h[x.ID]
	if row.Since == nil || !row.Since.Equal(now.Add(-2*time.Hour)) || !row.Reopened || row.Extensions != 3 {
		t.Fatal(row)
	}
}
