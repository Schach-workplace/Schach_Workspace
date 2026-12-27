package platform

import (
	"bytes"
	"encoding/csv"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// A change that deletes content shows its effect and needs its confirmation.
func TestShorterRetentionNeedsReviewedConfirmation(t *testing.T) {
	f := newRetentionFixture(t)
	room := f.room("group")
	f.aged(room, "a", "old", 20)
	f.aged(room, "b", "old too", 15)
	f.agedFile(room, "c", 12)
	recent := f.aged(room, "d", "recent", 1)
	path := f.base() + policyPath
	body := map[string]any{"expectedVersion": 0, "messageRetentionDays": 10}
	if st, b, _ := req(t, f.s, "PATCH", path, body, f.c); st != 409 || apiCode(b) != "retention_confirmation_required" {
		t.Fatal("unconfirmed deletion accepted", st, b)
	}
	seen := financeOK(t, f.s, "POST", path+"/preview", map[string]any{"messageRetentionDays": 10}, f.c)
	if impactCount(seen, "messages") != 3 || impactCount(seen, "files") != 1 || seen["total"] != float64(4) || seen["requiresConfirmation"] != true {
		t.Fatalf("impact %v", seen)
	}
	if p, _ := companyPolicy(f.s.db, f.cid); p.Version != 0 {
		t.Fatal("a preview changed the policy")
	}
	// The confirmation belongs to exactly the reviewed values.
	body["confirmation"], body["messageRetentionDays"] = seen["confirmation"], 5
	if st, b, _ := req(t, f.s, "PATCH", path, body, f.c); st != 409 || apiCode(b) != "retention_confirmation_required" {
		t.Fatal("confirmation reused for another value", st, b)
	}
	body["messageRetentionDays"] = 10
	view := financeOK(t, f.s, "PATCH", path, body, f.c)
	if view["version"] != float64(1) || view["retention"].(map[string]any)["messages"].(map[string]any)["days"] != float64(10) {
		t.Fatalf("policy %v", view)
	}
	if st, b, _ := req(t, f.s, "PATCH", path, body, f.c); st != 409 || apiCode(b) != "version_conflict" {
		t.Fatal("stale version", st, b)
	}
	if n := f.run(); n != 3 || f.purged(recent) {
		t.Fatal("the job deleted something else than previewed", n)
	}
	// Longer needs no confirmation.
	financeOK(t, f.s, "PATCH", path, map[string]any{"expectedVersion": 1, "messageRetentionDays": 400}, f.c)
	rows := connectAudits(t, f.s, f.cid, "connect_policy_changed")
	if len(rows) != 2 || rows[0]["after"].(map[string]any)["messageRetentionDays"] != float64(10) || rows[0]["actor"] != f.owner {
		t.Fatalf("audit %v", rows)
	}
	for _, bad := range []any{0, 3651, "x"} {
		if st, _, _ := req(t, f.s, "POST", path+"/preview", map[string]any{"messageRetentionDays": bad}, f.c); st != 422 && st != 400 {
			t.Errorf("retention %v accepted: %d", bad, st)
		}
	}
}

// Role governance: who may change which policy, without self-escalation.
func TestPolicyGovernance(t *testing.T) {
	f := newRetentionFixture(t)
	addPerson(t, f.s, f.c, f.cid, "admin@example.com", "admin")
	addPerson(t, f.s, f.c, f.cid, "ceo@example.com", "ceo")
	admin, ceo := login(t, f.s, "admin@example.com"), login(t, f.s, "ceo@example.com")
	path := f.base() + policyPath
	try := func(c *http.Cookie, version int, body map[string]any) int {
		t.Helper()
		body["expectedVersion"] = version
		st, _, _ := req(t, f.s, "PATCH", path, body, c)
		return st
	}
	if st := try(admin, 0, map[string]any{"guestsAllowed": false}); st != 200 {
		t.Fatal("admin may change guest settings by default", st)
	}
	// An administrator cannot hand a policy to a role above their own.
	if st := try(admin, 1, map[string]any{"retentionEditor": "ceo"}); st != 403 {
		t.Fatal("admin raised an editor role above their own", st)
	}
	if st := try(ceo, 1, map[string]any{"retentionEditor": "ceo"}); st != 200 {
		t.Fatal("ceo takes retention", st)
	}
	// Now the admin can neither change retention nor take it back.
	for _, body := range []map[string]any{{"messageRetentionDays": 400}, {"retentionEditor": "admin"}} {
		if st := try(admin, 2, body); st != 403 {
			t.Fatalf("admin escalated with %v: %d", body, st)
		}
	}
	room := createRoom(t, f.s, admin, f.cid, map[string]any{"title": "ops", "kind": "channel", "participantIds": []string{}})
	if st, _, _ := req(t, f.s, "PATCH", f.base()+"/conversations/"+room+"/retention", map[string]any{"expectedVersion": 0, "messageRetentionDays": 400}, admin); st != 403 {
		t.Fatal("room override around the editor role", st)
	}
	if st := try(ceo, 2, map[string]any{"exportEditor": "founder"}); st != 403 {
		t.Fatal("ceo set a founder-only policy", st)
	}
	if st := try(f.c, 2, map[string]any{"exportEditor": "founder", "holdEditor": "founder"}); st != 200 {
		t.Fatal("founder", st)
	}
	if st, _, _ := req(t, f.s, "POST", path+"/holds", map[string]any{"reason": "x"}, ceo); st != 403 {
		t.Fatal("hold without its editor role", st)
	}
	if st, _, _ := req(t, f.s, "GET", path+"/audit-exports", nil, ceo); st != 403 {
		t.Fatal("exports without their editor role", st)
	}
	if st := try(f.c, 3, map[string]any{"holdEditor": "member"}); st != 422 {
		t.Fatal("unknown editor role", st)
	}
	// Members: 403 on the dashboard and every change; outsiders: 404.
	st, other, _ := req(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.c)
	if st != 200 {
		t.Fatal(st)
	}
	addPerson(t, f.s, f.c, other["id"].(string), "eve@example.com", "admin")
	eve := login(t, f.s, "eve@example.com")
	for _, probe := range []struct {
		method, path string
		body         any
	}{{"GET", "", nil}, {"POST", "/preview", map[string]any{}}, {"PATCH", "", map[string]any{"expectedVersion": 3}}, {"POST", "/holds", map[string]any{"reason": "x"}}, {"GET", "/audit-exports", nil}, {"POST", "/audit-exports", map[string]any{"scope": "connect_audit"}}} {
		if st, _, _ := req(t, f.s, probe.method, path+probe.path, probe.body, f.mc); st != 403 {
			t.Errorf("member %s %s answers %d", probe.method, probe.path, st)
		}
		if st, _, _ := req(t, f.s, probe.method, path+probe.path, probe.body, eve); st != 404 {
			t.Errorf("outsider %s %s answers %d", probe.method, probe.path, st)
		}
	}
}

func TestLastAdministratorIsProtected(t *testing.T) {
	f := newRetentionFixture(t)
	second := addPerson(t, f.s, f.c, f.cid, "founder2@example.com", "founder")
	secondC := login(t, f.s, "founder2@example.com")
	// With a second active founder the first may step down; alone they may not.
	if e := f.s.db.Model(&User{}).Where("id=?", second).Update("suspended", true).Error; e != nil {
		t.Fatal(e)
	}
	if st, _, _ := req(t, f.s, "PATCH", f.base()+"/people/"+f.owner, map[string]any{"role": "admin"}, f.c); st != 422 {
		t.Fatal("a suspended founder counted as the remaining one", st)
	}
	f.s.db.Model(&User{}).Where("id=?", second).Update("suspended", false)
	if st, _, w := req(t, f.s, "PATCH", f.base()+"/people/"+f.owner, map[string]any{"role": "admin"}, f.c); st != 200 {
		t.Fatal("second founder remains", st, w.Body.String())
	}
	if st, _, _ := req(t, f.s, "PATCH", f.base()+"/people/"+second, map[string]any{"role": "member"}, secondC); st != 422 {
		t.Fatal("last founder demoted", st)
	}
	// A company without a founder keeps its last administrator.
	f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, second).Update("role", "member")
	c := login(t, f.s, "founder@example.com")
	if st, _, _ := req(t, f.s, "PATCH", f.base()+"/people/"+f.owner, map[string]any{"role": "member"}, c); st != 422 {
		t.Fatal("last administrator demoted", st)
	}
}

// Private rooms: an administrator outside one learns only that it exists in
// a count, and cannot change it; members read what applies.
func TestRoomRetentionAccess(t *testing.T) {
	f := newRetentionFixture(t)
	addPerson(t, f.s, f.c, f.cid, "admin@example.com", "admin")
	admin := login(t, f.s, "admin@example.com")
	room, dm := f.room("group"), newConversation(t, f.s, f.c, f.cid, []string{f.owner, f.uid}, "dm")
	path := f.base() + "/conversations/" + room + "/retention"
	f.setRoom(room, map[string]any{"messageRetentionDays": 400})
	financeOK(t, f.s, "POST", f.base()+policyPath+"/holds", map[string]any{"conversationId": room, "reason": "Secret matter"}, f.c)
	for _, probe := range []struct {
		method, path string
		body         any
	}{{"GET", path, nil}, {"POST", path + "/preview", map[string]any{}}, {"PATCH", path, map[string]any{"expectedVersion": 1, "messageRetentionDays": 500}}, {"POST", f.base() + policyPath + "/holds", map[string]any{"conversationId": room, "reason": "x"}}} {
		if st, _, _ := req(t, f.s, probe.method, probe.path, probe.body, admin); st != 404 {
			t.Errorf("admin outside the private room: %s %s answers %d", probe.method, probe.path, st)
		}
	}
	st, b, w := req(t, f.s, "GET", f.base()+policyPath, nil, admin)
	if st != 200 || b["hiddenRooms"] != float64(1) || len(asList(b["rooms"])) != 0 || strings.Contains(w.Body.String(), room) || strings.Contains(w.Body.String(), "Secret matter") || strings.Contains(w.Body.String(), "Private coordination") {
		t.Fatalf("dashboard disclosed a private room: %d %s", st, w.Body.String())
	}
	if view := financeOK(t, f.s, "GET", path, nil, f.mc); view["retention"].(map[string]any)["messages"].(map[string]any)["days"] != float64(400) || view["canEdit"] != false {
		t.Fatalf("member view %v", view)
	}
	if st, _, _ := req(t, f.s, "PATCH", path, map[string]any{"expectedVersion": 1, "messageRetentionDays": 500}, f.mc); st != 403 {
		t.Fatal("a member changed retention", st)
	}
	if st, _, _ := req(t, f.s, "PATCH", f.base()+"/conversations/"+dm+"/retention", map[string]any{"expectedVersion": 0, "messageRetentionDays": 500}, f.c); st != 422 {
		t.Fatal("direct messages follow the company", st)
	}
}

// Retention of a public channel is readable before joining, like its topic.
// That it is on hold is not, until the person can read its messages.
func TestRetentionOfDiscoverableChannelHidesHold(t *testing.T) {
	f := newRetentionFixture(t)
	for _, c := range []struct {
		visibility string
		onHold     bool
	}{{historyFull, true}, {historyFromJoin, false}} {
		room := createRoom(t, f.s, f.c, f.cid, map[string]any{"title": "public " + c.visibility, "kind": "channel", "public": true, "historyVisibility": c.visibility})
		financeOK(t, f.s, "POST", f.base()+policyPath+"/holds", map[string]any{"conversationId": room, "reason": "x"}, f.c)
		path := f.base() + "/conversations/" + room
		if view := financeOK(t, f.s, "GET", path+"/retention", nil, f.mc); view["onHold"] != c.onHold || view["canEdit"] != false {
			t.Errorf("%s before joining: %v", c.visibility, view)
		}
		financeOK(t, f.s, "POST", path+"/join", map[string]any{}, f.mc)
		if view := financeOK(t, f.s, "GET", path+"/retention", nil, f.mc); view["onHold"] != true {
			t.Errorf("%s after joining: %v", c.visibility, view)
		}
	}
}

func exportBody(key string) map[string]any {
	day := time.Now().UTC().Format("2006-01-02")
	return map[string]any{"scope": "connect_audit", "from": day, "to": day, "purpose": "Quarterly access review", "retryKey": key}
}

// waitNextSecond: an export never reaches past the second of its request.
func waitNextSecond() {
	time.Sleep(time.Until(time.Now().Truncate(time.Second).Add(time.Second + 20*time.Millisecond)))
}

func TestAuditExportNeedsSecondAdministratorAndRedacts(t *testing.T) {
	f := newRetentionFixture(t)
	adminID := addPerson(t, f.s, f.c, f.cid, "admin@example.com", "admin")
	admin := login(t, f.s, "admin@example.com")
	private := f.room("group")
	public := createRoom(t, f.s, f.c, f.cid, map[string]any{"title": "Announcements", "kind": "channel", "public": true})
	financeOK(t, f.s, "PATCH", f.base()+"/conversations/"+public, map[string]any{"expectedVersion": 1, "postingPolicy": "announcement"}, f.c)
	createSpace(t, f.s, f.c, f.cid, map[string]any{"name": "Project Nightingale", "kind": "team", "memberIds": []string{}})
	financeOK(t, f.s, "POST", f.base()+policyPath+"/holds", map[string]any{"conversationId": private, "reason": "=HYPERLINK(matter)"}, f.c)
	f.aged(private, "x", "Confidential body text", 1)
	waitNextSecond()

	base := f.base() + policyPath + "/audit-exports"
	made := financeOK(t, f.s, "POST", base, exportBody("e1"), f.c)["export"].(map[string]any)
	id := made["id"].(string)
	if again := financeOK(t, f.s, "POST", base, exportBody("e1"), f.c)["export"].(map[string]any); again["id"] != id {
		t.Fatal("retry made a second request")
	}
	post := func(c *http.Cookie, action string) (int, string, string) {
		st, b, w := req(t, f.s, "POST", base+"/"+id+"/"+action, map[string]any{}, c)
		return st, apiCode(b), w.Body.String()
	}
	if st, code, _ := post(f.c, "download"); st != 409 || code != "export_not_approved" {
		t.Fatal("downloaded without approval", st, code)
	}
	if st, code, _ := post(f.c, "approve"); st != 403 || code != "self_approval_denied" {
		t.Fatal("self-approval", st, code)
	}
	if e := f.s.db.Model(&ConnectAuditExport{}).Where("id=?", id).Updates(map[string]any{"state": "approved", "decided_by": f.owner}).Error; e == nil {
		t.Fatal("the database accepts a self-approved export")
	}
	if st, _, _ := post(f.mc, "approve"); st != 403 {
		t.Fatal("a member approved", st)
	}
	if st, _, body := post(admin, "approve"); st != 200 {
		t.Fatal("second administrator", st, body)
	}
	if st, _, _ := post(admin, "reject"); st != 409 {
		t.Fatal("decided twice", st)
	}
	if st, _, _ := post(admin, "download"); st != 403 {
		t.Fatal("only the requester downloads", st)
	}
	st, _, file := post(f.c, "download")
	if st != 200 {
		t.Fatal(st, file)
	}
	for _, leak := range []string{"Nightingale", "HYPERLINK", "Confidential", private, "Quarterly"} {
		if strings.Contains(file, leak) {
			t.Errorf("export leaks %q:\n%s", leak, file)
		}
	}
	rows, e := csv.NewReader(strings.NewReader(file)).ReadAll()
	if e != nil || len(rows) < 4 {
		t.Fatal(e, file)
	}
	actions := map[string][]string{}
	for _, r := range rows[1:] {
		actions[r[2]] = r
	}
	if r := actions["connect_room_posting_policy"]; r == nil || r[3] != "room:"+public || r[1] != f.owner || !strings.Contains(r[4], "announcement") {
		t.Fatalf("public channel row %v", r)
	}
	if r := actions["connect_retention_hold_placed"]; r == nil || !strings.Contains(r[4], "con_ref_") || !strings.Contains(r[4], auditRedacted) {
		t.Fatalf("hold row %v", r)
	}
	for _, action := range []string{"requested", "approved", "downloaded"} {
		if got := connectAudits(t, f.s, f.cid, "connect_audit_export_"+action); len(got) != 1 {
			t.Errorf("%s audited %d times", action, len(got))
		}
	}
	denials := connectAudits(t, f.s, f.cid, "connect_audit_export_denied")
	// It is recorded even though the same person was refused a download of the
	// same export ("not approved") within the same minute.
	codes := map[string]int{}
	for _, d := range denials {
		if d["actor"] == f.owner {
			codes[d["after"].(map[string]any)["code"].(string)]++
		}
	}
	if codes["self_approval_denied"] != 1 || codes["export_not_approved"] != 1 {
		t.Fatalf("refusals of the requester audited: %v", denials)
	}
	// Expiry and the download limit.
	f.s.db.Model(&ConnectAuditExport{}).Where("id=?", id).Update("downloads", auditExportMaxDownloads)
	if st, code, _ := post(f.c, "download"); st != 409 || code != "export_download_limit" {
		t.Fatal("download limit", st, code)
	}
	f.s.db.Model(&ConnectAuditExport{}).Where("id=?", id).Updates(map[string]any{"downloads": 0, "expires_at": time.Now().UTC().Add(-time.Minute)})
	if st, code, _ := post(f.c, "download"); st != 410 || code != "export_expired" {
		t.Fatal("expired export", st, code)
	}
	// The requester loses the role: the approved file is gone for them.
	second := financeOK(t, f.s, "POST", base, exportBody("e2"), admin)["export"].(map[string]any)["id"].(string)
	financeOK(t, f.s, "POST", base+"/"+second+"/approve", map[string]any{}, f.c)
	financeOK(t, f.s, "PATCH", f.base()+"/people/"+adminID, map[string]any{"role": "member"}, f.c)
	admin = login(t, f.s, "admin@example.com")
	if st, _, _ := req(t, f.s, "POST", base+"/"+second+"/download", map[string]any{}, admin); st != 403 {
		t.Fatal("demoted requester downloaded", st)
	}
	// An undecided request expires too, and can be cancelled only by its maker.
	third := financeOK(t, f.s, "POST", base, exportBody("e3"), f.c)["export"].(map[string]any)["id"].(string)
	f.s.db.Model(&ConnectAuditExport{}).Where("id=?", third).Update("decide_by", time.Now().UTC().Add(-time.Minute))
	if st, _, _ := req(t, f.s, "POST", base+"/"+third+"/cancel", map[string]any{}, f.c); st != 410 {
		t.Fatal("expired request", st)
	}
}

// QA-051-02: an administrator without authority over a private room tries to
// export its content: denied, and the attempt is audited.
func TestPrivateContentExportIsDeniedAndAudited(t *testing.T) {
	f := newRetentionFixture(t)
	adminID := addPerson(t, f.s, f.c, f.cid, "admin@example.com", "admin")
	admin := login(t, f.s, "admin@example.com")
	room := f.room("group")
	m := sendMessage(t, f.s, f.c, f.cid, room, "m", "Private")["id"].(string)
	body := map[string]any{"expectedPolicyVersion": 1, "messageIds": []string{m}, "purpose": "curious", "acknowledgedIndependentCopy": true}
	if st, _, w := req(t, f.s, "POST", f.base()+"/conversations/"+room+"/exports", body, admin); st != 404 || strings.Contains(w.Body.String(), "Private") {
		t.Fatal("admin outside the room", st)
	}
	// A member of the room without the export right.
	if st, _, _ := req(t, f.s, "POST", f.base()+"/conversations/"+room+"/exports", body, f.mc); st != 403 {
		t.Fatal("member export", st)
	}
	rows := connectAudits(t, f.s, f.cid, "connect_content_export_denied")
	if len(rows) != 2 || rows[0]["actor"] != adminID || rows[0]["subject"] != "room:"+room {
		t.Fatalf("denied content export audit %v", rows)
	}
	// A retention hold grants no reading or exporting either.
	financeOK(t, f.s, "POST", f.base()+policyPath+"/holds", map[string]any{"conversationId": room, "reason": "x"}, f.c)
	if st, _, _ := req(t, f.s, "POST", f.base()+"/conversations/"+room+"/exports", body, admin); st != 404 {
		t.Fatal("a hold opened the room", st)
	}
	export := exportBody("content")
	export["scope"] = "messages"
	if st, b, _ := req(t, f.s, "POST", f.base()+policyPath+"/audit-exports", export, admin); st != 403 || apiCode(b) != "private_content_export_denied" {
		t.Fatal("content scope", st, b)
	}
	if rows := connectAudits(t, f.s, f.cid, "connect_audit_export_denied"); len(rows) != 1 || rows[0]["after"].(map[string]any)["code"] != "private_content_export_denied" {
		t.Fatalf("content scope audit %v", rows)
	}
	// An outsider leaves no row in this company's log.
	before := int64(0)
	f.s.db.Model(&Activity{}).Where("company_id=?", f.cid).Count(&before)
	st, other, _ := req(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.c)
	if st != 200 {
		t.Fatal(st)
	}
	addPerson(t, f.s, f.c, other["id"].(string), "eve@example.com", "admin")
	eve := login(t, f.s, "eve@example.com")
	if st, _, _ := req(t, f.s, "POST", f.base()+"/conversations/"+room+"/exports", body, eve); st != 404 {
		t.Fatal("outsider", st)
	}
	after := int64(0)
	f.s.db.Model(&Activity{}).Where("company_id=?", f.cid).Count(&after)
	if after != before {
		t.Fatal("an outsider wrote to the audit log")
	}
}

// T051.04: deletion removes the conversation's copy; work published from it
// is an independent record and stays, with its own access rules.
func TestDeletionKeepsIndependentPublishedCopies(t *testing.T) {
	for _, how := range []string{"retention", "removal"} {
		t.Run(how, func(t *testing.T) {
			f := newRetentionFixture(t)
			room := f.room("group")
			allowPublication(t, f.s, f.c, f.cid, room)
			root := f.base() + "/conversations/" + room
			content := []byte("%PDF-1.4\nT051 evidence\n%%EOF\n")
			media := uploadCleanTestMedia(t, f.s, f.c, f.cid, room, "evidence.pdf", content)
			m := financeOK(t, f.s, "POST", root+"/messages", map[string]any{"clientMessageId": "src", "body": "Conversation original", "mediaIds": []string{media}}, f.c)["message"].(map[string]any)
			input := conversionInput(m, taskBody(f.uid), "publish-task")
			input["publication"] = map[string]any{"excerpt": "Published excerpt", "attachmentIds": []string{media}}
			task := financeOK(t, f.s, "POST", root+"/task-conversions", input, f.c)["id"].(string)
			department := financeOK(t, f.s, "POST", f.base()+"/departments", map[string]any{"name": "Operations"}, f.c)["id"].(string)
			financeOK(t, f.s, "POST", root+"/requests", map[string]any{"retryKey": "publish-intake", "anchorMessageId": m["id"], "sourceRevision": 1, "expectedPolicyVersion": 2, "departmentId": department, "title": "Published request", "summary": "Published summary"}, f.c)
			mid := m["id"].(string)
			if how == "retention" {
				f.age(mid, 10)
				f.setRoom(room, map[string]any{"messageRetentionDays": 7})
				if n := f.run(); n != 1 {
					t.Fatal("retention", n)
				}
				if _, e := f.s.RunMediaCleanup(t.Context()); e != nil {
					t.Fatal(e)
				}
				if f.mediaState(media) != "purged" {
					t.Fatal("the conversation's file stays")
				}
			} else {
				financeOK(t, f.s, "PATCH", root+"/messages/"+mid, map[string]any{"expectedRevision": 1, "removed": true}, f.c)
			}
			// The conversation's copy is gone for everyone.
			if _, _, w := req(t, f.s, "GET", root+"/messages", nil, f.mc); strings.Contains(w.Body.String(), "Conversation original") {
				t.Fatal("conversation copy survives")
			}
			if st, _, _ := req(t, f.s, "GET", root+"/media/"+media+"/download", nil, f.mc); st != 404 {
				t.Fatal("conversation file still served", st)
			}
			// The published copies stay: the task, its evidence bytes and the
			// intake request, each with exactly what was published.
			_, _, w := req(t, f.s, "GET", f.base()+"/tasks/"+task, nil, f.mc)
			if w.Code != 200 || strings.Contains(w.Body.String(), "Conversation original") {
				t.Fatal("published task", w.Code, w.Body.String())
			}
			var attachments []Attachment
			f.s.db.Where("task_id=?", task).Find(&attachments)
			if len(attachments) != 1 || !bytes.Equal(attachments[0].Data, content) {
				t.Fatal("published evidence lost", len(attachments))
			}
			if st, _, w := req(t, f.s, "GET", f.base()+"/attachments/"+attachments[0].ID, nil, f.mc); st != 200 || !bytes.Equal(w.Body.Bytes(), content) {
				t.Fatal("published evidence not readable", st)
			}
			if _, _, w := req(t, f.s, "GET", f.base()+"/communication/requests", nil, f.c); !strings.Contains(w.Body.String(), "Published summary") {
				t.Fatal("published request lost", w.Body.String())
			}
			// The link back names no deleted source.
			if b := financeOK(t, f.s, "GET", root+"/work-links/"+task+"/sources", nil, f.mc); len(asList(b["sources"])) != 0 {
				t.Fatal("deleted source still linked", b)
			}
		})
	}
}

func TestMigration99MirrorsCoversModelsAndDownUp(t *testing.T) {
	names := []string{"99_connect_admin_policy.up.sql", "99_connect_admin_policy.down.sql"}
	files := map[string][]byte{}
	for _, name := range names {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
		files[name] = a
	}
	f := newRetentionFixture(t)
	for _, model := range connectPolicyModels() {
		statement := &gorm.Statement{DB: f.s.db}
		if e := statement.Parse(model); e != nil {
			t.Fatal(e)
		}
		if !bytes.Contains(files[names[0]], []byte("CREATE TABLE "+statement.Schema.Table+" (")) {
			t.Fatalf("table %s missing", statement.Schema.Table)
		}
		for _, field := range statement.Schema.Fields {
			if field.DBName != "" && !bytes.Contains(files[names[0]], []byte("\n "+field.DBName+" ")) {
				t.Errorf("%s.%s is not created by migration 99", statement.Schema.Table, field.DBName)
			}
		}
	}
	if os.Getenv("TEST_DATABASE_URL") == "" {
		return
	}
	room := f.room("group")
	f.setRoom(room, map[string]any{"messageRetentionDays": 7})
	for range 2 {
		for _, name := range []string{names[1], names[0]} {
			if e := f.s.db.Exec(string(files[name])).Error; e != nil {
				t.Fatal(name, e)
			}
		}
		if days, e := f.s.messageRetentionDays(f.s.db, f.cid, room); e != nil || days != keepForeverDays {
			t.Fatal("down must return to the deployment default", days, e)
		}
		f.setRoom(room, map[string]any{"messageRetentionDays": 7})
	}
	for _, sql := range []string{
		"UPDATE connect_room_policies SET recording_retention_days=91",
		"INSERT INTO communication_job_failures(job,item_id,retry_at) VALUES('Bad Job','x',now())",
		"INSERT INTO connect_room_policies(company_id,conversation_id,updated_at) VALUES('cmp_other','" + room + "',now())",
	} {
		if e := f.s.db.Exec(sql).Error; e == nil {
			t.Errorf("accepted: %s", sql)
		}
	}
}
