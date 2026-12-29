package platform

import (
	"encoding/json"
	"errors"
	"gorm.io/gorm"
	"reflect"
	"testing"
)

func TestTaskPickerAcrossDepartments(t *testing.T) {
	s, db := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, founder)
	base := "/api/companies/" + cid
	sales := financeOK(t, s, "POST", base+"/departments", map[string]any{"name": "Sales"}, founder)["id"].(string)
	tech := financeOK(t, s, "POST", base+"/departments", map[string]any{"name": "Tech"}, founder)["id"].(string)
	addPersonInDepartment(t, s, founder, cid, "creator@example.com", "member", tech)
	owner := addPersonInDepartment(t, s, founder, cid, "sales@example.com", "member", sales)
	viewer := addPerson(t, s, founder, cid, "reader@example.com", "viewer")
	inactive := addPerson(t, s, founder, cid, "inactive-picker@example.com", "member")
	if err := db.Model(&Membership{}).Where("company_id = ? AND user_id = ?", cid, inactive).Update("active", false).Error; err != nil {
		t.Fatal(err)
	}
	other := financeOK(t, s, "POST", "/api/companies", map[string]any{"name": "Other company", "slug": "other-picker", "timezone": "UTC", "color": "#F97316", "industry": "Operations"}, founder)["id"].(string)
	foreign := addPerson(t, s, founder, other, "outside-picker@example.com", "member")
	member := login(t, s, "creator@example.com")
	bootstrap := financeOK(t, s, "GET", base+"/bootstrap", nil, member)
	for _, item := range bootstrap["people"].([]any) {
		if item.(map[string]any)["id"] == owner {
			t.Fatal("assignment exposed the full Sales profile")
		}
	}
	options := bootstrap["taskAssignments"].(map[string]any)
	found := false
	for _, item := range options["owners"].([]any) {
		p := item.(map[string]any)
		if p["email"] != nil || p["id"] == viewer || p["id"] == inactive || p["id"] == foreign {
			t.Fatal("unexpected assignment option", p)
		}
		if p["id"] == owner && p["departmentId"] == sales {
			found = true
		}
	}
	if !found || len(options["departments"].([]any)) < 2 {
		t.Fatal("missing cross-department assignment options")
	}
	helpers := map[string]bool{}
	for _, item := range options["collaborators"].([]any) {
		p := item.(map[string]any)
		id := p["id"].(string)
		if len(p) != 3 || p["name"] == "" || helpers[id] || id == inactive || id == foreign {
			t.Fatal("unexpected collaborator option", p)
		}
		helpers[id] = true
	}
	if !helpers[owner] || !helpers[viewer] {
		t.Fatal("expected active members from other departments, including read-only collaborators")
	}
	ownWork := taskBody(me(t, s, member))
	ownWork["departmentId"] = tech
	ownWork["collaborators"] = []string{owner}
	linked := createTask(t, s, member, cid, ownWork)
	if saved := taskState(t, s, login(t, s, "sales@example.com"), cid, linked); !reflect.DeepEqual(saved["collaborators"], []any{owner}) {
		t.Fatal("cross-department collaborator could not read their task")
	}
	for _, invalidID := range []string{inactive, foreign} {
		ownWork["collaborators"] = []string{invalidID}
		if status, _, _ := req(t, s, "POST", base+"/tasks", ownWork, member); status < 400 || status >= 500 {
			t.Fatalf("unexpected result for invalid collaborator: %d", status)
		}
	}
	body := taskBody(owner)
	body["departmentId"] = tech
	if st, _, _ := req(t, s, "POST", base+"/tasks", body, member); st != 403 {
		t.Fatalf("accepted mismatched department: %d", st)
	}
	body["departmentId"] = sales
	id := createTask(t, s, member, cid, body)
	got := taskState(t, s, login(t, s, "sales@example.com"), cid, id)
	if got["ownerId"] != owner || got["departmentId"] != sales {
		t.Fatal("assignment was not saved")
	}
	legacy := taskBody(me(t, s, founder))
	legacy["departmentId"] = tech
	self := createTask(t, s, founder, cid, legacy)
	if got := taskState(t, s, founder, cid, self); got["departmentId"] != tech {
		t.Fatal("existing assignment rules must preserve the task's department")
	}
	patch := map[string]any{"version": 1, "ownerId": owner, "departmentId": sales}
	financeOK(t, s, "PATCH", base+"/tasks/"+self, patch, founder)
	if st, _, _ := req(t, s, "GET", base+"/tasks/"+self, nil, member); st != 404 {
		t.Fatalf("picker granted unrelated task visibility: %d", st)
	}
	if st, _, _ := req(t, s, "POST", base+"/tasks", body, login(t, s, "reader@example.com")); st != 403 {
		t.Fatalf("viewer created a task: %d", st)
	}
	if st, _, _ := req(t, s, "POST", base+"/tasks", taskBody(viewer), member); st != 403 {
		t.Fatalf("assigned to read-only viewer: %d", st)
	}
	for _, id := range []string{inactive, foreign} {
		if st, _, _ := req(t, s, "POST", base+"/tasks", taskBody(id), member); st != 422 {
			t.Fatalf("accepted unavailable owner: %d", st)
		}
	}
}

func TestAssignedTaskDefinition(t *testing.T) {
	s, _ := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, founder)
	memberID := addPerson(t, s, founder, cid, "definition-owner@example.com", "member")
	member := login(t, s, "definition-owner@example.com")
	assigned := createTask(t, s, founder, cid, taskBody(memberID))
	base := "/api/companies/" + cid + "/tasks/" + assigned
	for field, value := range map[string]string{"title": "Changed title", "description": "Changed outcome", "startDate": "2026-10-11"} {
		t.Run(field, func(t *testing.T) {
			if status, _, w := req(t, s, "PATCH", base, map[string]any{"version": 1, "progress": 50, field: value}, member); status != 403 {
				t.Fatalf("assignee changed %s: %d %s", field, status, w.Body.String())
			}
		})
	}
	row := taskState(t, s, founder, cid, assigned)
	if row["version"] != float64(1) || row["progress"] != float64(0) {
		t.Fatalf("rejected patch modified the task: %v", row)
	}
	unchanged := map[string]any{"version": 1, "progress": 50, "title": row["title"], "description": row["description"], "startDate": row["startDate"]}
	if status, _, w := req(t, s, "PATCH", base, unchanged, member); status != 200 {
		t.Fatalf("assignee could not update progress: %d %s", status, w.Body.String())
	}
	definition := map[string]any{"version": 2, "title": "Revised handover", "description": "Review the final pack", "startDate": "2026-10-11"}
	if status, _, w := req(t, s, "PATCH", base, definition, founder); status != 200 {
		t.Fatalf("creator could not edit definition: %d %s", status, w.Body.String())
	}
	self := createTask(t, s, member, cid, taskBody(memberID))
	definition["version"] = 1
	if status, _, w := req(t, s, "PATCH", "/api/companies/"+cid+"/tasks/"+self, definition, member); status != 200 {
		t.Fatalf("member could not edit a self-created task: %d %s", status, w.Body.String())
	}
}

func TestChecklistControlsTaskProgress(t *testing.T) {
	s, _ := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, founder)
	ownerID := addPerson(t, s, founder, cid, "checklist-owner@example.com", "member")
	owner := login(t, s, "checklist-owner@example.com")
	items := []ChecklistItem{
		{ID: "check-1", Text: "Check 1"},
		{ID: "check-2", Text: "Check 2"},
		{ID: "check-3", Text: "Check 3"},
		{ID: "check-4", Text: "Check 4"},
	}
	body := taskBody(ownerID)
	body["checklist"] = items
	body["reviewerId"] = me(t, s, founder)
	body["requiresApproval"] = true
	id := createTask(t, s, founder, cid, body)
	path := "/api/companies/" + cid + "/tasks/" + id
	patch := func(fields map[string]any, want int) {
		t.Helper()
		if status, _, w := req(t, s, "PATCH", path, fields, owner); status != want {
			t.Fatalf("patch returned %d, want %d: %s", status, want, w.Body.String())
		}
	}
	assertState := func(version, progress float64, status string) {
		t.Helper()
		state := taskState(t, s, owner, cid, id)
		if state["version"] != version || state["progress"] != progress || state["status"] != status {
			t.Fatalf("task state at version %.0f: got version %v, progress %v, status %v; want %.0f%% and %s",
				version, state["version"], state["progress"], state["status"], progress, status)
		}
	}

	assertState(1, 0, "todo")
	items[0].Done, items[1].Done = true, true
	patch(map[string]any{"version": 1, "checklist": items, "progress": 10}, 200)
	assertState(2, 50, "todo")
	patch(map[string]any{"version": 2, "status": "in_review"}, 422)
	items[1].Done = false
	patch(map[string]any{"version": 1, "checklist": items}, 409)
	assertState(2, 50, "todo")
	patch(map[string]any{"version": 2, "checklist": items}, 200)
	assertState(3, 25, "todo")
	items[1].Done, items[2].Done, items[3].Done = true, true, true
	patch(map[string]any{"version": 3, "checklist": items}, 200)
	assertState(4, 100, "todo")
	patch(map[string]any{"version": 4, "status": "done"}, 422)
	patch(map[string]any{"version": 4, "status": "in_review"}, 200)
	assertState(5, 100, "in_review")
	if status, _, w := req(t, s, "POST", path+"/review", map[string]any{"version": 5, "decision": "approve"}, founder); status != 200 {
		t.Fatalf("review returned %d: %s", status, w.Body.String())
	}
	assertState(6, 100, "done")

	manualID := createTask(t, s, founder, cid, taskBody(ownerID))
	manualPath := "/api/companies/" + cid + "/tasks/" + manualID
	if status, _, w := req(t, s, "PATCH", manualPath, map[string]any{"version": 1, "progress": 37}, owner); status != 200 {
		t.Fatalf("manual progress returned %d: %s", status, w.Body.String())
	}
	if state := taskState(t, s, owner, cid, manualID); state["progress"] != float64(37) {
		t.Fatalf("manual progress = %v, want 37", state["progress"])
	}
}

func TestTaskPatchHelperParity(t *testing.T) {
	cases := []struct {
		name   string
		status int
	}{
		{"edit", 200}, {"viewer", 403}, {"hidden", 404}, {"reviewer_cannot_write", 403}, {"owner_structure", 403}, {"reviewer_protection", 403}, {"accepted_edit", 422}, {"explicit_reopen", 200}, {"deadline_reason", 422}, {"deadline_change", 200}, {"timed_deadline", 200}, {"dst_gap", 422}, {"dag_cycle", 422}, {"incomplete_checklist", 422}, {"stale_time", 409}, {"stale_evidence", 409}, {"stale_cas", 409},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			s, db := testServer(t)
			founder := login(t, s, "founder@example.com")
			cid := firstCompany(t, s, founder)
			uid := me(t, s, founder)
			member := addPerson(t, s, founder, cid, "parity-owner@example.com", "member")
			viewer := addPerson(t, s, founder, cid, "parity-viewer@example.com", "viewer")
			_ = viewer
			actor := founder
			body := taskBody(uid)
			fields := map[string]any{"title": "Edited identically"}
			version := int64(1)
			switch tc.name {
			case "viewer":
				actor = login(t, s, "parity-viewer@example.com")
			case "hidden":
				actor = login(t, s, "parity-owner@example.com")
			case "reviewer_cannot_write":
				body["reviewerId"] = member
				actor = login(t, s, "parity-owner@example.com")
			case "owner_structure":
				body["ownerId"] = member
				actor = login(t, s, "parity-owner@example.com")
				fields = map[string]any{"ownerId": uid}
			case "reviewer_protection":
				body["ownerId"] = member
				body["reviewerId"] = uid
				body["requiresApproval"] = true
				actor = login(t, s, "parity-owner@example.com")
				fields = map[string]any{"requiresApproval": false}
			case "accepted_edit":
				body["status"] = "done"
			case "explicit_reopen":
				body["status"] = "done"
				fields = map[string]any{"status": "todo"}
			case "deadline_reason":
				fields = map[string]any{"dueDate": "2026-10-22"}
			case "deadline_change":
				fields = map[string]any{"dueDate": "2026-10-22", "deadlineChangeReason": "Human reviewed date"}
			case "timed_deadline":
				fields = map[string]any{"dueDate": "2026-10-22", "deadlineMode": "timed", "dueAt": "2026-10-22T10:30:00Z", "dueTimezone": "Asia/Kolkata", "deadlineChangeReason": "Human reviewed time"}
			case "dst_gap":
				fields = map[string]any{"startDate": "", "dueDate": "2026-03-08", "deadlineMode": "timed", "dueAt": "2026-03-08T02:30:00", "dueTimezone": "America/New_York", "deadlineChangeReason": "Review invalid wall date"}
			case "incomplete_checklist":
				body["ownerId"] = member
				body["reviewerId"] = uid
				body["checklist"] = []any{map[string]any{"id": "check", "text": "Required", "done": false}}
				fields = map[string]any{"status": "in_review"}
			}
			direct := createTask(t, s, founder, cid, body)
			helper := createTask(t, s, founder, cid, body)
			base := "/api/companies/" + cid
			if tc.name == "dag_cycle" {
				common := createTask(t, s, founder, cid, taskBody(uid))
				raw, _ := json.Marshal([]string{direct, helper})
				db.Model(&Task{}).Where("id = ?", common).Update("dependencies", string(raw))
				fields = map[string]any{"dependencies": []string{common}}
			}
			for _, id := range []string{direct, helper} {
				switch tc.name {
				case "stale_time":
					if st, _, w := req(t, s, "POST", base+"/tasks/"+id+"/time", map[string]any{"hours": 1, "date": "2026-10-10", "note": "Actual time"}, founder); st != 200 {
						t.Fatal(st, w.Body.String())
					}
				case "stale_evidence":
					r := requestForAccess(base+"/tasks/"+id, founder, cid)
					a, e := s.access(r)
					if e != nil {
						t.Fatal(e)
					}
					if e = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
						return appendTaskEvidence(tx, a, id, Attachment{FileName: "proof.txt", Data: []byte("proof")})
					}); e != nil {
						t.Fatal(e)
					}
				case "stale_cas":
					if st, _, w := req(t, s, "PATCH", base+"/tasks/"+id, map[string]any{"version": 1, "description": "Newer update"}, founder); st != 200 {
						t.Fatal(st, w.Body.String())
					}
				}
			}
			var old Task
			db.First(&old, "id = ?", helper)
			original, _ := json.Marshal(originalCommitment(old))
			var auditsBefore int64
			db.Model(&Activity{}).Where("task_id = ? AND action = ?", helper, "task_updated").Count(&auditsBefore)
			r := requestForAccess(base+"/tasks/"+helper, actor, cid)
			a, e := s.access(r)
			if e != nil {
				t.Fatal(e)
			}
			helperStatus := 200
			e = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
				prior, e := scopedTask(tx, a, helper)
				if e != nil {
					return e
				}
				f := map[string]json.RawMessage{}
				for k, v := range fields {
					f[k], _ = json.Marshal(v)
				}
				var all []Task
				if e = tx.Where("company_id = ?", cid).Find(&all).Error; e != nil {
					return e
				}
				graph := map[string]Task{}
				for _, row := range all {
					graph[row.ID] = row
				}
				next, e := prepareTaskPatch(tx, a, prior, version, f, graph)
				if e != nil {
					return e
				}
				return commitTaskPatch(tx, a, prior, next, f)
			})
			if e != nil {
				var api *apiError
				if errors.As(e, &api) {
					helperStatus = api.Status
				} else if errors.Is(e, gorm.ErrRecordNotFound) {
					helperStatus = 404
				} else {
					t.Fatal(e)
				}
			}
			payload := map[string]any{"version": version}
			for k, v := range fields {
				payload[k] = v
			}
			directStatus, _, w := req(t, s, "PATCH", base+"/tasks/"+direct, payload, actor)
			if directStatus != helperStatus || helperStatus != tc.status {
				t.Fatal("direct/helper status drift", directStatus, helperStatus, tc.status, w.Body.String())
			}
			var got, other Task
			db.First(&got, "id = ?", helper)
			db.First(&other, "id = ?", direct)
			after, _ := json.Marshal(originalCommitment(got))
			if string(after) != string(original) {
				t.Fatal("original commitment changed", string(after), string(original))
			}
			if got.Version != other.Version || got.Status != other.Status || got.Title != other.Title || got.Progress != other.Progress || got.DueDate != other.DueDate || got.DueAt != other.DueAt || got.DueTimezone != other.DueTimezone || !reflect.DeepEqual(got.Checklist, other.Checklist) {
				t.Fatal("direct/helper resulting state drift", got, other)
			}
			var auditsAfter int64
			db.Model(&Activity{}).Where("task_id = ? AND action = ?", helper, "task_updated").Count(&auditsAfter)
			expected := auditsBefore
			if tc.status == 200 {
				expected++
			}
			if auditsAfter != expected {
				t.Fatal("helper repeated/omitted audit", auditsBefore, auditsAfter)
			}
		})
	}
}

func TestTaskPatchHelperBatchConsumersParity(t *testing.T) {
	for _, consumer := range []string{"checklist", "schedule"} {
		t.Run(consumer, func(t *testing.T) {
			s, db := testServer(t)
			c := login(t, s, "founder@example.com")
			cid := firstCompany(t, s, c)
			uid := me(t, s, c)
			reviewer := addPerson(t, s, c, cid, "batch-reviewer@example.com", "member")
			body := taskBody(uid)
			body["reviewerId"] = reviewer
			body["requiresApproval"] = true
			body["checklist"] = []any{map[string]any{"id": "original", "text": "Kept", "done": true}}
			direct := createTask(t, s, c, cid, body)
			consumerID := createTask(t, s, c, cid, body)
			base := "/api/companies/" + cid
			for _, id := range []string{direct, consumerID} {
				if st, _, w := req(t, s, "POST", base+"/tasks/"+id+"/time", map[string]any{"hours": 1, "date": "2026-10-10", "note": "Preserve accepted evidence"}, c); st != 200 {
					t.Fatal(st, w.Body.String())
				}
			}
			switch consumer {
			case "checklist":
				_, created, _ := req(t, s, "POST", base+"/task-templates", templateBody(uid, "checklist"), c)
				tpl := created["id"].(string)
				if st, _, w := req(t, s, "PATCH", base+"/tasks/"+direct, map[string]any{"version": 2, "checklist": []any{map[string]any{"id": "original", "text": "Kept", "done": true}, map[string]any{"id": "fresh", "text": "Check delivery", "done": false}}}, c); st != 200 {
					t.Fatal(st, w.Body.String())
				}
				input := map[string]any{"retryKey": "parity-check", "version": 2, "templateId": tpl, "expectedTemplateVersion": 1}
				for i := 0; i < 2; i++ {
					if st, _, w := req(t, s, "POST", base+"/tasks/"+consumerID+"/checklists/apply", input, c); st != 200 {
						t.Fatal(st, w.Body.String())
					}
				}
			case "schedule":
				fields := map[string]any{"version": 2, "startDate": "2026-10-12", "dueDate": "2026-10-22", "deadlineMode": "all_day", "dueAt": "", "dueTimezone": "", "deadlineChangeReason": "Reviewed delivery adjustment"}
				if st, _, w := req(t, s, "PATCH", base+"/tasks/"+direct, fields, c); st != 200 {
					t.Fatal(st, w.Body.String())
				}
				st, result, w := req(t, s, "POST", base+"/task-schedule/preview", scheduleBody(consumerID, 2), c)
				if st != 200 {
					t.Fatal(st, w.Body.String())
				}
				proposal := result["proposal"].(map[string]any)["id"].(string)
				input := map[string]any{"retryKey": "parity-apply", "proposalId": proposal, "expectedProposalVersion": 1}
				for i := 0; i < 2; i++ {
					if st, _, w := req(t, s, "POST", base+"/task-schedule/apply", input, c); st != 200 {
						t.Fatal(st, w.Body.String())
					}
				}
			}
			var directRow, consumerRow Task
			db.First(&directRow, "id = ?", direct)
			db.First(&consumerRow, "id = ?", consumerID)
			if directRow.Version != 3 || consumerRow.Version != 3 || directRow.ActualHours != consumerRow.ActualHours || directRow.ReviewerID != consumerRow.ReviewerID || directRow.RequiresApproval != consumerRow.RequiresApproval || directRow.Status != consumerRow.Status || !reflect.DeepEqual(currentCommitment(directRow), currentCommitment(consumerRow)) || !reflect.DeepEqual(originalCommitment(directRow), originalCommitment(consumerRow)) {
				t.Fatal("consumer helper drift", directRow, consumerRow)
			}
			if len(directRow.Checklist) != len(consumerRow.Checklist) {
				t.Fatal("checklist count drift")
			}
			for i, v := range directRow.Checklist {
				if v.Text != consumerRow.Checklist[i].Text || v.Done != consumerRow.Checklist[i].Done {
					t.Fatal("checklist content drift")
				}
			}
			for _, id := range []string{direct, consumerID} {
				var n int64
				db.Model(&Activity{}).Where("task_id = ? AND action = ?", id, "task_updated").Count(&n)
				if n != 1 {
					t.Fatal("duplicate/missing task update", consumer, id, n)
				}
			}
		})
	}
}
