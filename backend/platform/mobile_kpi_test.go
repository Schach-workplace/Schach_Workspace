package platform

import (
	"math"
	"net/http"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"
)

// kpiTask adds one task directly. A date in completed means: accepted that day.
func (f *mobileTaskCompany) kpiTask(t *testing.T, owner, status, due, completed string) {
	t.Helper()
	row := Task{ID: newID("t"), Code: newID("c"), CompanyID: f.cid, OwnerID: owner, Title: "Task", Status: status, Priority: "medium", Recurrence: "none", Version: 1, Tags: []string{}, Checklist: []ChecklistItem{}, Dependencies: []string{}, Collaborators: []string{}, DueDate: due, CreatedAt: "2026-11-01T00:00:00Z"}
	if completed != "" {
		row.CompletedAt = completed + "T12:00:00Z"
	}
	if e := f.db.Create(&row).Error; e != nil {
		t.Fatal(e)
	}
}

// kpiDecember is a month with six accepted tasks, five open ones and one that
// was cancelled.
func kpiDecember(t *testing.T) *mobileTaskCompany {
	t.Helper()
	f := newMobileTaskCompany(t)
	for _, day := range []string{"2026-12-01", "2026-12-06", "2026-12-07", "2026-12-13", "2026-12-20", "2026-12-23"} {
		f.kpiTask(t, f.memberID, "done", day, day)
	}
	f.kpiTask(t, f.memberID, "todo", "2026-12-10", "")
	f.kpiTask(t, f.memberID, "todo", "2027-02-01", "")
	f.kpiTask(t, f.memberID, "blocked", "", "")
	f.kpiTask(t, f.memberID, "cancelled", "2026-12-10", "")
	f.kpiTask(t, f.founderID, "in_review", "2026-12-10", "")
	f.kpiTask(t, f.founderID, "in_progress", "2026-10-01", "")
	return f
}

const kpiPeriod = "from=2026-12-01&to=2026-12-23"

func TestMobileKPIOpenTasks(t *testing.T) {
	f := kpiDecember(t)
	path := f.base + "/reports/tasks/summary?" + kpiPeriod
	open := func(query string, c *http.Cookie) any {
		t.Helper()
		return f.send(t, "GET", path+query, nil, c, 200)["summary"].(map[string]any)["open"]
	}
	for name, v := range map[string]struct {
		query string
		c     *http.Cookie
		want  float64
	}{
		"founder":          {"", f.founder, 5},
		"viewer":           {"", f.viewer, 5},
		"member":           {"", f.member, 3},
		"other member":     {"", f.outside, 0},
		"one owner":        {"&ownerId=" + f.memberID, f.founder, 3},
		"unknown project":  {"&projectId=none", f.founder, 0},
		"owner not my own": {"&ownerId=" + f.founderID, f.member, 0},
	} {
		if n := open(v.query, v.c); n != v.want {
			t.Errorf("%s: %v open, want %v", name, n, v.want)
		}
	}
	// The other numbers still count only the chosen time.
	summary := f.send(t, "GET", path, nil, f.founder, 200)["summary"].(map[string]any)
	if summary["cohort"] != float64(8) || summary["accepted"] != float64(6) || summary["rows"] != float64(8) {
		t.Fatal(summary)
	}
	other := "/api/companies/" + f.otherCompany(t) + "/reports/tasks/summary?" + kpiPeriod
	if n := f.send(t, "GET", other, nil, f.founder, 200)["summary"].(map[string]any)["open"]; n != float64(0) {
		t.Fatal("tasks of the first company", n)
	}
	f.send(t, "GET", other, nil, f.member, 403)
	f.send(t, "GET", path, nil, nil, 401)
}

func TestMobileKPIAcceptedByWeek(t *testing.T) {
	f := kpiDecember(t)
	base := f.base + "/reports/tasks"
	type part struct {
		start, end string
		count      float64
	}
	parts := func(summary any) []part {
		out := []part{}
		for _, v := range summary.(map[string]any)["buckets"].([]any) {
			b := v.(map[string]any)
			out = append(out, part{b["start"].(string), b["end"].(string), b["count"].(float64)})
		}
		return out
	}
	want := []part{{"2026-12-01", "2026-12-06", 2}, {"2026-12-07", "2026-12-13", 2}, {"2026-12-14", "2026-12-20", 1}, {"2026-12-21", "2026-12-23", 1}}
	same := func(name string, got []part) {
		t.Helper()
		if len(got) != len(want) {
			t.Fatal(name, got)
		}
		for i := range want {
			if got[i] != want[i] {
				t.Fatal(name, got)
			}
		}
	}
	b := f.send(t, "GET", base+"/summary?"+kpiPeriod+"&bucket=week", nil, f.founder, 200)
	summary := b["summary"].(map[string]any)
	same("company", parts(summary))
	same("department", parts(summary["departments"].(map[string]any)[""]))
	// The list behind the numbers needs no new option.
	rows := f.send(t, "GET", base+"/rows?"+kpiPeriod+"&tab=accepted&snapshot="+url.QueryEscape(b["snapshot"].(string)), nil, f.founder, 200)
	if len(rows["tasks"].([]any)) != 6 {
		t.Fatal(rows)
	}
	if got := parts(f.send(t, "GET", base+"/summary?"+kpiPeriod+"&bucket=week", nil, f.outside, 200)["summary"]); len(got) != 4 || got[0].count != 0 {
		t.Fatal("work of other people", got)
	}

	// An old app does not send the option and gets the equal parts as before.
	old := parts(f.send(t, "GET", base+"/summary?"+kpiPeriod, nil, f.founder, 200)["summary"])
	if len(old) != 12 || old[0] != (part{"2026-12-01", "2026-12-02", 1}) || old[11] != (part{"2026-12-23", "2026-12-23", 1}) {
		t.Fatal(old)
	}

	f.send(t, "GET", base+"/summary?"+kpiPeriod+"&bucket=month", nil, f.founder, 422)
	f.send(t, "GET", base+"/summary?from=2026-01-01&to=2027-01-01&bucket=week", nil, f.founder, 200)
	f.send(t, "GET", base+"/summary?from=2026-01-01&to=2027-01-02&bucket=week", nil, f.founder, 422)
	f.send(t, "GET", base+"/summary?from=2020-01-01&to=2027-01-02", nil, f.founder, 200)
}

func TestMobileKPIWeekEdges(t *testing.T) {
	for _, v := range []struct {
		from, to, firstEnd string
		parts              int
	}{
		{"2026-12-06", "2026-12-06", "2026-12-06", 1}, // only a Sunday
		{"2026-12-06", "2026-12-07", "2026-12-06", 2},
		{"2026-12-07", "2026-12-13", "2026-12-13", 1},
		{"2026-12-28", "2027-01-04", "2027-01-03", 2},
	} {
		got := summarizeReportBy("week", nil, v.from, v.to, "UTC", time.Now())["buckets"].([]map[string]any)
		if len(got) != v.parts || got[0]["start"] != v.from || got[0]["end"] != v.firstEnd || got[len(got)-1]["end"] != v.to {
			t.Fatal(v.from, v.to, got)
		}
	}
}

func TestMobileKPIGoalListProgress(t *testing.T) {
	f := newMobileTaskCompany(t)
	id := createMeasuredGoal(t, f.s, f.founder, f.cid, f.memberID)
	want, empty := 5, []string{"same", "huge"}
	for name, v := range map[string][3]float64{"same": {5, 5, 5}, "huge": {-1e308, 1e308, 1e308}, "over": {0, 10, 25}, "under": {0, 10, -3}} {
		if v[0] == v[1] && f.db.Dialector.Name() == "postgres" {
			want, empty = 4, []string{"huge"}
			continue // PostgreSQL refuses such a goal itself (goals_check)
		}
		if e := f.db.Create(&Goal{ID: name, CompanyID: f.cid, Name: name, OwnerID: f.founderID, Unit: "items", Baseline: v[0], Target: v[1], Current: v[2], TaskIDs: []string{}}).Error; e != nil {
			t.Fatal(e)
		}
	}
	list := func(base string, c *http.Cookie) map[string]map[string]any {
		t.Helper()
		out := map[string]map[string]any{}
		for _, v := range f.send(t, "GET", base+"/goals", nil, c, 200)["goals"].([]any) {
			out[v.(map[string]any)["id"].(string)] = v.(map[string]any)
		}
		return out
	}
	goals := list(f.base, f.founder)
	if len(goals) != want {
		t.Fatal(goals)
	}
	if n, ok := goals[id]["attainment"].(float64); !ok || math.Abs(n-64) > 1e-9 {
		t.Fatal(goals[id])
	}
	if goals["over"]["attainment"] != float64(100) || goals["under"]["attainment"] != float64(0) {
		t.Fatal(goals["over"], goals["under"])
	}
	for _, name := range empty {
		if n, found := goals[name]["attainment"]; !found || n != nil {
			t.Fatal(name, goals[name])
		}
	}
	// The list and the page of the goal say the same.
	for id, row := range goals {
		if n := f.send(t, "GET", f.base+"/goals/"+id, nil, f.founder, 200)["attainment"]; n != row["attainment"] {
			t.Fatal(id, n, row["attainment"])
		}
	}
	// The old fields are still there and an unused name adds nothing.
	for _, field := range []string{"name", "ownerId", "unit", "baseline", "target", "current", "dueDate", "taskIds", "version"} {
		if _, found := goals[id][field]; !found {
			t.Fatal("missing old field", field)
		}
	}
	if _, found := goals[id]["measureName"]; found {
		t.Fatal(goals[id])
	}
	if mine := list(f.base, f.member); len(mine) != 1 || mine[id] == nil {
		t.Fatal(mine)
	}
	if none := list(f.base, f.outside); len(none) != 0 {
		t.Fatal(none)
	}
	other := "/api/companies/" + f.otherCompany(t)
	if none := list(other, f.founder); len(none) != 0 {
		t.Fatal(none)
	}
	f.send(t, "GET", other+"/goals", nil, f.member, 403)
	f.send(t, "GET", f.base+"/goals", nil, nil, 401)
}

func TestMobileKPIMeasureName(t *testing.T) {
	f := newMobileTaskCompany(t)
	id := createMeasuredGoal(t, f.s, f.founder, f.cid, f.memberID)
	path := f.base + "/goals/" + id
	change := func(key string, version int, name any) map[string]any {
		return map[string]any{"retryKey": key, "version": version, "reason": "Clear words", "measureName": name}
	}
	shown := func() any {
		t.Helper()
		return f.send(t, "GET", path, nil, f.member, 200)["goal"].(map[string]any)["measureName"]
	}
	f.send(t, "PATCH", path, change("viewer", 1, "x"), f.viewer, 403)
	f.send(t, "PATCH", path, change("owner", 1, "x"), f.member, 403) // a member only adds results
	f.send(t, "PATCH", path, change("outside", 1, "x"), f.outside, 404)
	f.send(t, "PATCH", "/api/companies/"+f.otherCompany(t)+"/goals/"+id, change("other", 1, "x"), f.founder, 404)
	for _, name := range []any{nil, 7, strings.Repeat("a", 61)} {
		f.send(t, "PATCH", path, change("wrong", 1, name), f.founder, 422)
	}
	if shown() != nil {
		t.Fatal("a refused change was saved")
	}

	f.send(t, "PATCH", path, change("name", 1, "  Rework now  "), f.founder, 200)
	if shown() != "Rework now" {
		t.Fatal(shown())
	}
	// The same request again changes nothing, another one with the old version is refused.
	if b := f.send(t, "PATCH", path, change("name", 1, "  Rework now  "), f.founder, 200); b["goalVersion"] != float64(2) {
		t.Fatal(b)
	}
	f.send(t, "PATCH", path, change("stale", 1, "Other"), f.founder, 409)
	// An old app changes the goal and adds a result without knowing the name.
	f.send(t, "PATCH", path, map[string]any{"retryKey": "old", "version": 2, "reason": "New target", "target": 2}, f.founder, 200)
	f.send(t, "POST", path+"/measurements", map[string]any{"retryKey": "result", "expectedVersion": 3, "value": 4, "effectiveAt": "2026-10-02T00:00:00Z", "reason": "Observed"}, f.member, 200)
	if shown() != "Rework now" {
		t.Fatal(shown())
	}
	// The limit counts characters, not bytes. An empty text removes the name.
	f.send(t, "PATCH", path, change("long", 4, strings.Repeat("ठ", 60)), f.founder, 200)
	f.send(t, "PATCH", path, change("empty", 5, " "), f.founder, 200)
	if shown() != nil {
		t.Fatal(shown())
	}

	b := f.send(t, "POST", f.base+"/goals", map[string]any{"retryKey": "create-named", "name": "Drawings", "measureName": "Delivered on time", "ownerId": f.founderID, "unit": "%", "baseline": 70, "target": 95, "initialMeasurement": map[string]any{"value": 84, "effectiveAt": "2026-10-01T00:00:00Z", "reason": "First result"}}, f.founder, 200)
	if g := f.send(t, "GET", f.base+"/goals/"+b["id"].(string), nil, f.founder, 200)["goal"].(map[string]any); g["measureName"] != "Delivered on time" {
		t.Fatal(g)
	}
}

func TestMobileKPIMeasureNameTogether(t *testing.T) {
	f := newMobileTaskCompany(t)
	id := createMeasuredGoal(t, f.s, f.founder, f.cid, f.founderID)
	path := f.base + "/goals/" + id
	body := map[string]any{"retryKey": "twice", "version": 1, "reason": "Clear words", "measureName": "Rework now"}
	codes := make(chan int, 2)
	run := func() {
		st, _, _ := req(t, f.s, "PATCH", path, body, f.founder)
		codes <- st
	}
	if f.db.Dialector.Name() == "postgres" {
		go run()
		go run()
	} else {
		run()
		run()
	}
	if a, b := <-codes, <-codes; a != 200 || b != 200 {
		t.Fatal(a, b)
	}
	var g Goal
	if e := f.db.First(&g, "id = ?", id).Error; e != nil || g.Version != 2 || g.MeasureName != "Rework now" {
		t.Fatal(g.Version, g.MeasureName, e)
	}
}

// Migration 122 is the same file for both migration owners, and goes down and
// up on PostgreSQL.
func TestMobileKPIMigration122(t *testing.T) {
	for _, direction := range []string{"up", "down"} {
		name := "122_mobile_kpi." + direction + ".sql"
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || string(a) != string(b) {
			t.Fatal(name, "differs", e1, e2)
		}
	}
	f := newMobileTaskCompany(t)
	id := createMeasuredGoal(t, f.s, f.founder, f.cid, f.founderID)
	redoMigrations(t, f.db, 122)
	var g Goal
	if e := f.db.First(&g, "id = ?", id).Error; e != nil || g.MeasureName != "" || g.Current != 4.8 {
		t.Fatal(g.MeasureName, g.Current, e)
	}
}
