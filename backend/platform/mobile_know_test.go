package platform

import (
	"fmt"
	"net/http"
	"testing"
	"time"

	"gorm.io/gorm"
)

func knowUpdates(t *testing.T, db *gorm.DB, uid, kind string) []Notification {
	t.Helper()
	rows := []Notification{}
	if e := db.Where("user_id=? AND kind=?", uid, kind).Order("created_at,id").Find(&rows).Error; e != nil {
		t.Fatal(e)
	}
	return rows
}

func knowGuide(reviewer, key string) map[string]any {
	return map[string]any{"retryKey": key, "title": "Pump guide", "body": "Check the pressure first.", "pilot": "field", "reviewerId": reviewer, "audience": "company", "readerIds": []string{}, "reviewDueDate": "2099-01-01"}
}

// M11-T35.1: the owner and the reviewer find archived and expired guides.
func TestMobileKnowMineList(t *testing.T) {
	s, db := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, founder)
	oid := addPerson(t, s, founder, cid, "mine-owner@example.com", "member")
	rid := addPerson(t, s, founder, cid, "mine-reviewer@example.com", "member")
	addPerson(t, s, founder, cid, "mine-reader@example.com", "member")
	owner := login(t, s, "mine-owner@example.com")
	reviewer := login(t, s, "mine-reviewer@example.com")
	reader := login(t, s, "mine-reader@example.com")
	base := "/api/companies/" + cid + "/knowledge"
	for _, key := range []string{"archived", "expired"} {
		id := financeOK(t, s, "POST", base, knowGuide(rid, key), owner)["id"].(string)
		financeOK(t, s, "POST", base+"/"+id+"/review", map[string]any{"retryKey": key, "expectedVersion": 1, "decision": "publish", "reason": "Checked"}, reviewer)
		if key == "archived" {
			financeOK(t, s, "PATCH", base+"/"+id, map[string]any{"retryKey": "archive", "expectedVersion": 2, "state": "archived"}, owner)
		} else if e := db.Model(&KnowledgeArticle{}).Where("id=?", id).Update("review_due_date", "2000-01-01").Error; e != nil {
			t.Fatal(e)
		}
	}
	count := func(query string, c *http.Cookie) int {
		t.Helper()
		return len(financeOK(t, s, "GET", base+query, nil, c)["articles"].([]any))
	}
	for name, person := range map[string]struct {
		cookie *http.Cookie
		mine   int
	}{"owner": {owner, 2}, "reviewer": {reviewer, 2}, "reader": {reader, 0}, "founder": {founder, 0}} {
		if n := count("?mine=true", person.cookie); n != person.mine {
			t.Fatalf("%s: %d own guides, want %d", name, n, person.mine)
		}
		// An app from before gets the same list as before.
		if n := count("", person.cookie); n != 0 {
			t.Fatalf("%s: old list has %d guides", name, n)
		}
	}
	page := financeOK(t, s, "GET", base+"?mine=true&limit=1", nil, owner)
	if page["hasMore"] != true {
		t.Fatal("first page", page)
	}
	cursor := page["cursor"].(string)
	if n := count("?mine=true&limit=1&cursor="+cursor, owner); n != 1 {
		t.Fatal("second page", n)
	}
	if st, _, _ := req(t, s, "GET", base+"?limit=1&cursor="+cursor, nil, owner); st != 422 {
		t.Fatal("cursor of the other list", st)
	}
	if st, _, _ := req(t, s, "GET", base+"?mine=yes", nil, owner); st != 422 {
		t.Fatal("wrong value", st)
	}
	other := otherCompany(t, s, founder)
	if st, _, _ := req(t, s, "GET", "/api/companies/"+other+"/knowledge?mine=true", nil, owner); st != 403 {
		t.Fatal("other company", st)
	}
	// A person who became a viewer may not read drafts and archived guides.
	if e := db.Model(&Membership{}).Where("company_id=? AND user_id=?", cid, oid).Update("role", "viewer").Error; e != nil {
		t.Fatal(e)
	}
	if n := count("?mine=true", owner); n != 0 {
		t.Fatal("viewer", n)
	}
}

// M11-T35.2: ticks are saved for each step, also when an old app edits.
func TestMobileKnowStepsDone(t *testing.T) {
	s, db := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, founder)
	mid := addPerson(t, s, founder, cid, "steps-mentor@example.com", "member")
	addPerson(t, s, founder, cid, "steps-other@example.com", "member")
	mentor := login(t, s, "steps-mentor@example.com")
	stranger := login(t, s, "steps-other@example.com")
	base := "/api/companies/" + cid + "/growth/plans"
	id := financeOK(t, s, "POST", base, map[string]any{"retryKey": "plan", "pilot": "field", "title": "Quality", "careerRole": "Field specialist", "careerLevel": "foundation", "competencyIds": []string{"field.quality"}, "objective": "Learn", "learningActions": []string{"Read", "Practice", "Teach"}, "evidenceNote": "", "mentorId": mid}, founder)["id"].(string)
	path := base + "/" + id
	done := func(c *http.Cookie) string {
		t.Helper()
		return fmt.Sprint(financeOK(t, s, "GET", path, nil, c)["plan"].(map[string]any)["learningDone"])
	}
	// A plan from before has no ticks saved.
	if e := db.Exec("UPDATE development_plans SET learning_done='[]' WHERE id=?", id).Error; e != nil {
		t.Fatal(e)
	}
	if v := done(founder); v != "[false false false]" {
		t.Fatal("old plan", v)
	}
	tick := map[string]any{"retryKey": "tick", "expectedVersion": 1, "learningDone": []bool{false, true, false}}
	if st, _, _ := req(t, s, "PATCH", path, tick, mentor); st != 403 {
		t.Fatal("mentor ticked", st)
	}
	if st, _, _ := req(t, s, "PATCH", path, tick, stranger); st != 404 {
		t.Fatal("stranger ticked", st)
	}
	for range 2 { // The same request again changes nothing.
		if b := financeOK(t, s, "PATCH", path, tick, founder); b["version"] != float64(2) {
			t.Fatal("tick", b)
		}
	}
	if v := done(mentor); v != "[false true false]" {
		t.Fatal("mentor reads", v)
	}
	if st, b, _ := req(t, s, "PATCH", path, map[string]any{"retryKey": "late", "expectedVersion": 1, "learningDone": []bool{true}}, founder); st != 409 || errorCode(b) != "version_conflict" {
		t.Fatal("old version", st, b)
	}
	if st, _, _ := req(t, s, "PATCH", path, map[string]any{"retryKey": "short", "expectedVersion": 2, "learningDone": []bool{true}}, founder); st != 422 {
		t.Fatal("wrong length", st)
	}
	// An app from before moves, adds and removes steps and knows no ticks.
	financeOK(t, s, "PATCH", path, map[string]any{"retryKey": "old-app", "expectedVersion": 2, "learningActions": []string{"Practice", "Write", "Read"}}, founder)
	if v := done(founder); v != "[true false false]" {
		t.Fatal("steps moved", v)
	}
	financeOK(t, s, "PATCH", path, map[string]any{"retryKey": "title", "expectedVersion": 3, "title": "Better quality"}, founder)
	rows := financeOK(t, s, "GET", base, nil, founder)["plans"].([]any)
	if v := fmt.Sprint(rows[0].(map[string]any)["learningDone"]); v != "[true false false]" {
		t.Fatal("list", v)
	}
}

// M11-T35.3: updates for guides.
func TestMobileKnowGuideUpdates(t *testing.T) {
	s, db := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid, uid := firstCompany(t, s, founder), me(t, s, founder)
	rid := addPerson(t, s, founder, cid, "told-reviewer@example.com", "member")
	nextID := addPerson(t, s, founder, cid, "told-next@example.com", "member")
	reviewer := login(t, s, "told-reviewer@example.com")
	next := login(t, s, "told-next@example.com")
	base := "/api/companies/" + cid + "/knowledge"
	told := func(step, person, kind string, want int) []Notification {
		t.Helper()
		rows := knowUpdates(t, db, person, kind)
		if len(rows) != want {
			t.Fatalf("%s: %d updates %s, want %d", step, len(rows), kind, want)
		}
		return rows
	}
	id := financeOK(t, s, "POST", base, knowGuide(rid, "create"), founder)["id"].(string)
	financeOK(t, s, "POST", base, knowGuide(rid, "create"), founder)
	path := base + "/" + id
	if row := told("created twice", rid, "guide_review", 1)[0]; row.KnowledgeID != id || row.CompanyID != cid || row.Read {
		t.Fatalf("%+v", row)
	}
	financeOK(t, s, "PATCH", path, map[string]any{"retryKey": "edit", "expectedVersion": 1, "title": "New pump guide"}, founder)
	told("edited while unread", rid, "guide_review", 1)
	back := map[string]any{"retryKey": "back", "expectedVersion": 2, "decision": "return", "reason": "Private reason"}
	if st, _, _ := req(t, s, "POST", path+"/review", back, next); st != 404 {
		t.Fatal("not the reviewer", st)
	}
	told("refused", uid, "guide_returned", 0)
	financeOK(t, s, "POST", path+"/review", back, reviewer)
	financeOK(t, s, "POST", path+"/review", back, reviewer)
	if row := told("sent back", uid, "guide_returned", 1)[0]; row.KnowledgeID != id || row.Body != "member · New pump guide" {
		t.Fatalf("%+v", row)
	}
	if !told("answered", rid, "guide_review", 1)[0].Read {
		t.Fatal("answered request is still unread")
	}
	financeOK(t, s, "PATCH", path, map[string]any{"retryKey": "again", "expectedVersion": 3, "body": "Better text"}, founder)
	told("asked again", rid, "guide_review", 2)
	// A new reviewer is told, the one before keeps no title of a private draft.
	financeOK(t, s, "PATCH", path, map[string]any{"retryKey": "next", "expectedVersion": 4, "reviewerId": nextID}, founder)
	told("replaced", rid, "guide_review", 0)
	told("new reviewer", nextID, "guide_review", 1)
	financeOK(t, s, "POST", path+"/review", map[string]any{"retryKey": "publish", "expectedVersion": 5, "decision": "publish", "reason": "Checked"}, next)
	told("published", uid, "guide_published", 1)
	// The update is in the list of the person.
	found := false
	for _, raw := range financeOK(t, s, "GET", "/api/companies/"+cid+"/notifications", nil, founder)["items"].([]any) {
		row := raw.(map[string]any)
		found = found || row["kind"] == "guide_published" && row["knowledgeId"] == id
	}
	if !found {
		t.Fatal("update is not in the list")
	}
}

// M11-T35.3: the review date is named once to the owner and the reviewer.
func TestMobileKnowReviewDate(t *testing.T) {
	s, db := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid, uid := firstCompany(t, s, founder), me(t, s, founder)
	rid := addPerson(t, s, founder, cid, "date-reviewer@example.com", "member")
	reviewer := login(t, s, "date-reviewer@example.com")
	base := "/api/companies/" + cid + "/knowledge"
	id := knowledgePublishedFixture(t, s, base, founder, reviewer, rid, []string{}, "date", "Pressure")
	financeOK(t, s, "POST", base, knowGuide(rid, "draft"), founder)
	var company Company
	if e := db.First(&company, "id=?", cid).Error; e != nil {
		t.Fatal(e)
	}
	run := func(day string, allowed func(string) bool) int {
		t.Helper()
		now, e := time.Parse("2006-01-02", day)
		if e != nil {
			t.Fatal(e)
		}
		told := 0
		if e := db.Transaction(func(tx *gorm.DB) error {
			var e error
			told, e = remindKnowledgeReviews(tx, company, allowed, now.Add(12*time.Hour))
			return e
		}); e != nil {
			t.Fatal(e)
		}
		return told
	}
	everybody := func(string) bool { return true }
	if n := run("2098-12-20", everybody); n != 0 {
		t.Fatal("too early", n)
	}
	if n := run("2098-12-28", func(string) bool { return false }); n != 0 {
		t.Fatal("nobody may work on it", n)
	}
	if n := run("2098-12-28", everybody); n != 2 {
		t.Fatal("near", n)
	}
	if n := run("2098-12-29", everybody); n != 0 {
		t.Fatal("told again", n)
	}
	for _, person := range []string{uid, rid} {
		if rows := knowUpdates(t, db, person, "guide_review_due"); len(rows) != 1 || rows[0].KnowledgeID != id || rows[0].Title != "Review date of a guide is near" {
			t.Fatalf("%+v", rows)
		}
	}
	if e := db.Model(&KnowledgeArticle{}).Where("id=?", id).Update("review_due_date", "2098-12-01").Error; e != nil {
		t.Fatal(e)
	}
	if n := run("2098-12-29", func(person string) bool { return person == uid }); n != 1 {
		t.Fatal("passed", n)
	}
}

// M11-T35.3: updates for mentors and for the person with the plan.
func TestMobileKnowMentorUpdates(t *testing.T) {
	s, db := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid, uid := firstCompany(t, s, founder), me(t, s, founder)
	mid := addPerson(t, s, founder, cid, "chosen-mentor@example.com", "member")
	nextID := addPerson(t, s, founder, cid, "chosen-next@example.com", "member")
	mentor := login(t, s, "chosen-mentor@example.com")
	base := "/api/companies/" + cid + "/growth/plans"
	input := map[string]any{"retryKey": "plan", "pilot": "field", "title": "Quality", "careerRole": "Field specialist", "careerLevel": "foundation", "competencyIds": []string{"field.quality"}, "objective": "Learn", "learningActions": []string{}, "evidenceNote": "", "mentorId": mid}
	id := financeOK(t, s, "POST", base, input, founder)["id"].(string)
	financeOK(t, s, "POST", base, input, founder)
	path := base + "/" + id
	if rows := knowUpdates(t, db, mid, "mentor_chosen"); len(rows) != 1 || rows[0].DevelopmentPlanID != id || rows[0].Body != "Founder · Quality" {
		t.Fatalf("%+v", rows)
	}
	review := map[string]any{"retryKey": "review", "expectedVersion": 1, "feedback": "Private feedback", "nextStep": "Private step"}
	financeOK(t, s, "POST", path+"/reviews", review, mentor)
	financeOK(t, s, "POST", path+"/reviews", review, mentor)
	if rows := knowUpdates(t, db, uid, "mentor_feedback"); len(rows) != 1 || rows[0].DevelopmentPlanID != id || rows[0].Body != "member · Quality" {
		t.Fatalf("%+v", rows)
	}
	financeOK(t, s, "PATCH", path, map[string]any{"retryKey": "title", "expectedVersion": 2, "title": "Better quality"}, founder)
	if rows := knowUpdates(t, db, mid, "mentor_chosen"); len(rows) != 1 {
		t.Fatal("told again after an edit", len(rows))
	}
	financeOK(t, s, "PATCH", path, map[string]any{"retryKey": "next", "expectedVersion": 3, "mentorId": nextID}, founder)
	if rows := knowUpdates(t, db, mid, "mentor_chosen"); len(rows) != 0 {
		t.Fatal("mentor from before keeps the update", len(rows))
	}
	if rows := knowUpdates(t, db, nextID, "mentor_chosen"); len(rows) != 1 {
		t.Fatal("new mentor", len(rows))
	}
}

// M11-T35.4: the second of two people gets a warning, an old app saves as before.
func TestMobileKnowCompanyVersion(t *testing.T) {
	s, db := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, founder)
	addPerson(t, s, founder, cid, "company-member@example.com", "member")
	member := login(t, s, "company-member@example.com")
	path := "/api/companies/" + cid
	company := func() map[string]any {
		t.Helper()
		return financeOK(t, s, "GET", "/api/companies", nil, founder)["companies"].([]any)[0].(map[string]any)
	}
	if v := company()["version"]; v != float64(1) {
		t.Fatal("first version", v)
	}
	financeOK(t, s, "PATCH", path, map[string]any{"expectedVersion": 1, "industry": "Formwork"}, founder)
	st, b, _ := req(t, s, "PATCH", path, map[string]any{"expectedVersion": 1, "industry": "Scaffolding"}, founder)
	if st != 409 || errorCode(b) != "version_conflict" {
		t.Fatal("second save", st, b)
	}
	if c := company(); c["industry"] != "Formwork" || c["version"] != float64(2) {
		t.Fatal("overwritten", c)
	}
	financeOK(t, s, "PATCH", path, map[string]any{"industry": "Safety screens"}, founder)
	if c := company(); c["industry"] != "Safety screens" || c["version"] != float64(3) {
		t.Fatal("old app", c)
	}
	if st, _, _ := req(t, s, "PATCH", path, map[string]any{"expectedVersion": 1, "industry": "Wrong"}, member); st != 403 {
		t.Fatal("member learns only that it is not allowed", st)
	}
	for _, body := range []map[string]any{{"expectedVersion": 3}, {"expectedVersion": 0, "industry": "X"}, {"expectedVersion": "3", "industry": "X"}} {
		if st, _, _ := req(t, s, "PATCH", path, body, founder); st != 422 {
			t.Fatal("wrong body", body, st)
		}
	}
	// Other work in the company does not count as a change of its details.
	if e := db.Model(&Company{}).Where("id=?", cid).Update("permission_epoch", gorm.Expr("permission_epoch + 1")).Error; e != nil {
		t.Fatal(e)
	}
	financeOK(t, s, "PATCH", path, map[string]any{"expectedVersion": 3, "industry": "Formwork"}, founder)
}

// M11-T35.5: a wrong own password has its own code, and the limit stays.
func TestMobileKnowWrongPassword(t *testing.T) {
	for _, path := range []string{"/api/auth/mfa/setup", "/api/auth/mfa/disable"} {
		t.Run(path, func(t *testing.T) {
			s, _ := testServer(t)
			s.opts.MFAEncryptionKey = make([]byte, 32)
			founder := login(t, s, "founder@example.com")
			body := map[string]any{"password": "wrong-password"}
			if st, b, _ := req(t, s, "POST", path, body, nil); st != 401 || errorCode(b) == "invalid_password" {
				t.Fatal("not signed in", st, b)
			}
			st, b, _ := req(t, s, "POST", path, body, founder)
			if st != 403 || errorCode(b) != "invalid_password" {
				t.Fatal("wrong password", st, b)
			}
			for range 30 {
				if st, b, _ = req(t, s, "POST", path, body, founder); st != 403 {
					break
				}
			}
			if st != 429 || errorCode(b) != "too_many_attempts" {
				t.Fatal("no limit", st, b)
			}
		})
	}
}
