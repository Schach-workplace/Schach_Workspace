package platform

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

// T019 review fixes: category delete disclosure, space roles across a
// departure, the announcement policy split and its call fences, audit rows,
// favorites past the first list page, position bounds and races.

func connectAudits(t *testing.T, s *Server, cid, action string) []map[string]any {
	t.Helper()
	var rows []Activity
	if e := s.db.Where("company_id = ? AND action = ?", cid, action).Order("created_at, id").Find(&rows).Error; e != nil {
		t.Fatal(e)
	}
	out := []map[string]any{}
	for _, r := range rows {
		if !strings.HasPrefix(r.TaskID, "connect:") {
			t.Fatalf("audit %s outside the connect key: %q", action, r.TaskID)
		}
		var d map[string]any
		if e := json.Unmarshal([]byte(r.Detail), &d); e != nil {
			t.Fatalf("audit detail %q: %v", r.Detail, e)
		}
		d["actor"] = r.UserID
		out = append(out, d)
	}
	return out
}

// Review item 1: deleting a category moves every room (private ones too) but
// names only the rooms the manager can see.
func TestCategoryDeleteNamesOnlyVisibleRooms(t *testing.T) {
	s, c, cid, _, uid, mc := conversationFixture(t)
	sid := createSpace(t, s, c, cid, map[string]any{"name": "Ops", "kind": "team", "memberIds": []string{uid}})["id"].(string)
	financeOK(t, s, "POST", spacesRoot(cid)+"/"+sid+"/members", map[string]any{"userId": uid, "role": "manager", "active": true}, c)
	cat := createCategory(t, s, c, cid, sid, "Incidents")
	private := createRoom(t, s, c, cid, map[string]any{"title": "postmortem", "kind": "channel", "spaceId": sid, "categoryId": cat, "participantIds": []string{}})
	public := createRoom(t, s, c, cid, map[string]any{"title": "status", "kind": "channel", "public": true, "spaceId": sid, "categoryId": cat})
	b := financeOK(t, s, "DELETE", spacesRoot(cid)+"/"+sid+"/categories/"+cat+"?expectedVersion=1", nil, mc)
	raw, _ := json.Marshal(b)
	if strings.Contains(string(raw), private) {
		t.Fatalf("category delete disclosed a private room ID: %s", raw)
	}
	if got := fmt.Sprint(b["moved"]); got != "["+public+"]" {
		t.Fatalf("moved %v, want only %s", b["moved"], public)
	}
	var row Conversation
	if e := s.db.First(&row, "id = ?", private).Error; e != nil || row.CategoryID != nil || row.SpaceID == nil {
		t.Fatalf("private room not moved to uncategorized: %+v %v", row, e)
	}
	audits := connectAudits(t, s, cid, "connect_category_deleted")
	if len(audits) != 1 || !strings.Contains(fmt.Sprint(audits[0]["before"]), private) {
		t.Fatalf("category delete audit %v", audits)
	}
}

// Review item 2: a departure ends every space role in its commit; a
// reactivated person regains no manager right, and a departed manager never
// counts as "another manager".
func TestDepartureEndsSpaceRoles(t *testing.T) {
	s, c, cid, founder, uid, _ := conversationFixture(t)
	sid := createSpace(t, s, c, cid, map[string]any{"name": "Ops", "kind": "team", "memberIds": []string{uid}})["id"].(string)
	financeOK(t, s, "POST", spacesRoot(cid)+"/"+sid+"/members", map[string]any{"userId": uid, "role": "manager", "active": true}, c)
	financeOK(t, s, "PATCH", "/api/companies/"+cid+"/people/"+uid, map[string]any{"active": false}, c)
	var n int64
	s.db.Model(&ConnectSpaceMember{}).Where("company_id = ? AND user_id = ?", cid, uid).Count(&n)
	if n != 0 {
		t.Fatalf("space roles survived the departure: %d", n)
	}
	// The founder is now the only manager and cannot step down.
	if st, _, w := req(t, s, "POST", spacesRoot(cid)+"/"+sid+"/members", map[string]any{"userId": founder, "role": "member", "active": true}, c); st != 422 {
		t.Fatalf("last active manager stepped down: %d %s", st, w.Body.String())
	}
	revoked := connectAudits(t, s, cid, "connect_space_manager_revoked")
	if len(revoked) != 1 || revoked[0]["actor"] != "system:company_departure" {
		t.Fatalf("departure manager audit %v", revoked)
	}
	financeOK(t, s, "PATCH", "/api/companies/"+cid+"/people/"+uid, map[string]any{"active": true}, c)
	mc := login(t, s, "member@example.com")
	if st, _, _ := req(t, s, "PATCH", spacesRoot(cid)+"/"+sid, map[string]any{"expectedVersion": 1, "name": "Mine"}, mc); st != 404 {
		t.Fatalf("reactivated person reached the space: %d", st)
	}
	if st, _, _ := req(t, s, "POST", spacesRoot(cid)+"/"+sid+"/categories", map[string]any{"name": "Mine"}, mc); st != 404 {
		t.Fatalf("reactivated person created a category: %d", st)
	}
}

// Review items 3 and 6: open -> announcement. Readers may react and remove
// their own earlier messages; they may not send, edit, start, join or keep
// calls. Their grants end in the switching commit (RemoveParticipant queued),
// moderators keep theirs, and the old replay cursor re-snapshots.
func TestAnnouncementSwitchFencesReadersAndKeepsParticipation(t *testing.T) {
	s, c, cid, _, uid, mc := conversationFixture(t)
	lk := newMatrixLiveKit(t)
	configureTestLiveKit(s, lk.server.URL)
	mod := addPerson(t, s, c, cid, "mod@example.com", "member")
	modC := login(t, s, "mod@example.com")
	room := createRoom(t, s, c, cid, map[string]any{"title": "news", "kind": "channel", "participantIds": []string{uid, mod}})
	financeOK(t, s, "POST", roomPath(cid, room)+"/members", map[string]any{"expectedVersion": roomVersion(t, s, cid, room), "userId": mod, "role": "moderator", "active": true}, c)
	earlier := financeOK(t, s, "POST", roomPath(cid, room)+"/messages", map[string]any{"clientMessageId": "earlier", "body": "Before the switch"}, mc)["message"].(map[string]any)
	call := financeOK(t, s, "POST", roomPath(cid, room)+"/calls", map[string]any{"kind": "audio", "retryKey": "news"}, c)["id"].(string)
	device := func(cookie *http.Cookie, name string) string {
		return financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "web", "name": name}, cookie)["id"].(string)
	}
	readerDevice, modDevice := device(mc, "reader"), device(modC, "moderator")
	financeOK(t, s, "POST", "/api/companies/"+cid+"/calls/"+call+"/token", map[string]any{"deviceId": readerDevice}, mc)
	financeOK(t, s, "POST", "/api/companies/"+cid+"/calls/"+call+"/token", map[string]any{"deviceId": modDevice}, modC)
	st, _, cursor, _ := syncPage(s, mc, cid, room, "")
	if st != 200 || cursor == "" {
		t.Fatalf("cursor %d %q", st, cursor)
	}
	financeOK(t, s, "PATCH", roomPath(cid, room), map[string]any{"expectedVersion": roomVersion(t, s, cid, room), "postingPolicy": "announcement"}, c)

	// Same commit, no sweep run: the reader's grant is off and its provider
	// removal is queued; the moderator's grant stays.
	grant := func(user string) CommunicationCallGrant {
		var g CommunicationCallGrant
		if e := s.db.Where("call_id = ? AND user_id = ?", call, user).Order("id DESC").First(&g).Error; e != nil {
			t.Fatal(e)
		}
		return g
	}
	reader, moderator := grant(uid), grant(mod)
	if reader.Active || !moderator.Active {
		t.Fatalf("grants after the switch: reader %v moderator %v", reader.Active, moderator.Active)
	}
	var jobs int64
	s.db.Model(&CommunicationCallJob{}).Where("call_id = ? AND operation = ? AND identity = ?", call, "RemoveParticipant", reader.Identity).Count(&jobs)
	if jobs != 1 {
		t.Fatalf("RemoveParticipant for the reader queued %d times", jobs)
	}
	s.db.Model(&CommunicationCallJob{}).Where("call_id = ? AND operation = ? AND identity = ?", call, "RemoveParticipant", moderator.Identity).Count(&jobs)
	if jobs != 0 {
		t.Fatal("moderator removed from the call")
	}

	type check struct {
		name   string
		cookie *http.Cookie
		method string
		path   string
		body   map[string]any
		want   int
	}
	mid := earlier["id"].(string)
	checks := []check{
		{"reader call_join", mc, "POST", "/api/companies/" + cid + "/calls/" + call + "/token", map[string]any{"deviceId": readerDevice}, 403},
		{"moderator call_join", modC, "POST", "/api/companies/" + cid + "/calls/" + call + "/token", map[string]any{"deviceId": modDevice}, 200},
		{"reader call_start", mc, "POST", roomPath(cid, room) + "/calls", map[string]any{"kind": "audio", "retryKey": "reader"}, 403},
		{"reader rest_write", mc, "POST", roomPath(cid, room) + "/messages", map[string]any{"clientMessageId": "after", "body": "x"}, 403},
		{"reader edit_own", mc, "PATCH", roomPath(cid, room) + "/messages/" + mid, map[string]any{"expectedRevision": 1, "body": "edited"}, 403},
		{"reader react", mc, "POST", roomPath(cid, room) + "/messages/" + mid + "/reactions", map[string]any{"emoji": communicationReactionEmoji[0], "active": true}, 200},
		{"reader remove_own", mc, "PATCH", roomPath(cid, room) + "/messages/" + mid, map[string]any{"expectedRevision": 1, "removed": true}, 200},
		{"moderator rest_write", modC, "POST", roomPath(cid, room) + "/messages", map[string]any{"clientMessageId": "mod", "body": "Announcement"}, 200},
	}
	for _, ch := range checks {
		if st, _, w := req(t, s, ch.method, ch.path, ch.body, ch.cookie); st != ch.want {
			t.Errorf("%s: %d, want %d (%s)", ch.name, st, ch.want, w.Body.String())
		}
	}
	if st, _, _, _ := syncPage(s, mc, cid, room, cursor); st != 409 {
		t.Fatalf("replay cursor after the switch: %d, want 409", st)
	}
	perms := financeOK(t, s, "GET", roomPath(cid, room), nil, mc)["permissions"].(map[string]any)
	if perms["post"] != false || perms["react"] != true || perms["removeOwn"] != true || perms["call"] != false {
		t.Fatalf("reader permissions %v", perms)
	}
	audits := connectAudits(t, s, cid, "connect_room_posting_policy")
	if len(audits) != 1 || audits[0]["before"] != "open" || audits[0]["after"] != "announcement" {
		t.Fatalf("posting policy audit %v", audits)
	}
}

// Review item 4: every administration change writes an audit row with
// before and after values.
func TestSpaceAdministrationIsAudited(t *testing.T) {
	s, c, cid, founder, uid, _ := conversationFixture(t)
	sid := createSpace(t, s, c, cid, map[string]any{"name": "Ops", "kind": "team"})["id"].(string)
	financeOK(t, s, "PATCH", spacesRoot(cid)+"/"+sid, map[string]any{"expectedVersion": 1, "name": "Operations"}, c)
	financeOK(t, s, "PATCH", spacesRoot(cid)+"/"+sid, map[string]any{"expectedVersion": 2, "archived": true}, c)
	financeOK(t, s, "PATCH", spacesRoot(cid)+"/"+sid, map[string]any{"expectedVersion": 3, "archived": false}, c)
	financeOK(t, s, "POST", spacesRoot(cid)+"/"+sid+"/members", map[string]any{"userId": uid, "role": "manager", "active": true}, c)
	financeOK(t, s, "POST", spacesRoot(cid)+"/"+sid+"/members", map[string]any{"userId": uid, "role": "member", "active": true}, c)
	cat := createCategory(t, s, c, cid, sid, "Desk")
	financeOK(t, s, "PATCH", spacesRoot(cid)+"/"+sid+"/categories/"+cat, map[string]any{"expectedVersion": 1, "name": "Help desk"}, c)
	room := createRoom(t, s, c, cid, map[string]any{"title": "desk", "kind": "channel", "public": true})
	financeOK(t, s, "PATCH", roomPath(cid, room), map[string]any{"expectedVersion": roomVersion(t, s, cid, room), "spaceId": sid, "categoryId": cat}, c)
	financeOK(t, s, "DELETE", spacesRoot(cid)+"/"+sid+"/categories/"+cat+"?expectedVersion=2", nil, c)

	created := connectAudits(t, s, cid, "connect_space_created")
	if len(created) != 1 || created[0]["actor"] != founder || created[0]["before"] != nil || created[0]["after"].(map[string]any)["name"] != "Ops" {
		t.Fatalf("space created audit %v", created)
	}
	updates := connectAudits(t, s, cid, "connect_space_updated")
	if len(updates) != 3 {
		t.Fatalf("space updates audited %d times", len(updates))
	}
	if b, a := updates[0]["before"].(map[string]any), updates[0]["after"].(map[string]any); b["name"] != "Ops" || a["name"] != "Operations" {
		t.Fatalf("rename audit %v", updates[0])
	}
	if b, a := updates[1]["before"].(map[string]any), updates[1]["after"].(map[string]any); b["archived"] != false || a["archived"] != true {
		t.Fatalf("archive audit %v", updates[1])
	}
	granted, revoked := connectAudits(t, s, cid, "connect_space_manager_granted"), connectAudits(t, s, cid, "connect_space_manager_revoked")
	if len(granted) != 1 || len(revoked) != 1 || granted[0]["after"].(map[string]any)["userId"] != uid || revoked[0]["after"].(map[string]any)["role"] != "member" {
		t.Fatalf("manager audits %v %v", granted, revoked)
	}
	catCreated, catUpdated := connectAudits(t, s, cid, "connect_category_created"), connectAudits(t, s, cid, "connect_category_updated")
	if len(catCreated) != 1 || len(catUpdated) != 1 || catUpdated[0]["before"].(map[string]any)["name"] != "Desk" || catUpdated[0]["after"].(map[string]any)["name"] != "Help desk" {
		t.Fatalf("category audits %v %v", catCreated, catUpdated)
	}
	placed := connectAudits(t, s, cid, "connect_room_placed")
	if len(placed) != 1 || placed[0]["before"].(map[string]any)["spaceId"] != nil || placed[0]["after"].(map[string]any)["categoryId"] != cat {
		t.Fatalf("placement audit %v", placed)
	}
	if deleted := connectAudits(t, s, cid, "connect_category_deleted"); len(deleted) != 1 {
		t.Fatalf("category delete audit %v", deleted)
	}
	// None of them reaches the workspace activity feed.
	feed := financeOK(t, s, "GET", "/api/companies/"+cid+"/workspace", nil, c)
	if raw, _ := json.Marshal(feed["activities"]); strings.Contains(string(raw), "connect_") {
		t.Fatalf("connect audits leaked into the activity feed: %s", raw)
	}
}

// Minor: favorites appear whatever page of the room list they are on.
func TestNavCarriesFavoriteRoomsBeyondTheFirstPage(t *testing.T) {
	s, c, cid, _, uid, mc := conversationFixture(t)
	var last string
	for i := 0; i < 101; i++ {
		last = createRoom(t, s, c, cid, map[string]any{"title": fmt.Sprintf("room %03d", i), "kind": "group", "participantIds": []string{uid}})
	}
	first := financeOK(t, s, "GET", "/api/companies/"+cid+"/conversations", nil, mc)
	for _, raw := range first["conversations"].([]any) {
		if raw.(map[string]any)["id"] == last {
			t.Fatal("fixture: the last room is on the first page")
		}
	}
	financeOK(t, s, "PATCH", roomPath(cid, last)+"/preferences", map[string]any{"favorite": true}, mc)
	nav := readNav(t, s, mc, cid)
	if got := navIDs(nav, "favoriteRooms"); !sameStrings(got, []string{last}) {
		t.Fatalf("favorite rooms %v, want %s", got, last)
	}
	// Removal from the room hides it again.
	financeOK(t, s, "POST", roomPath(cid, last)+"/members", map[string]any{"expectedVersion": roomVersion(t, s, cid, last), "userId": uid, "role": "member", "active": false}, c)
	if got := navIDs(readNav(t, s, mc, cid), "favoriteRooms"); len(got) != 0 {
		t.Fatalf("favorite of a removed room still carried: %v", got)
	}
}

// Minor: positions are bounded to 32 bits everywhere.
func TestPositionsAreBounded(t *testing.T) {
	s, c, cid, _, _, _ := conversationFixture(t)
	sid := createSpace(t, s, c, cid, map[string]any{"name": "Ops", "kind": "team"})["id"].(string)
	cat := createCategory(t, s, c, cid, sid, "Desk")
	room := createRoom(t, s, c, cid, map[string]any{"title": "desk", "kind": "channel", "public": true, "spaceId": sid})
	tooBig := int64(1) << 31
	for name, call := range map[string]func() int{
		"space": func() int {
			st, _, _ := req(t, s, "PATCH", spacesRoot(cid)+"/"+sid, map[string]any{"expectedVersion": 1, "position": tooBig}, c)
			return st
		},
		"category": func() int {
			st, _, _ := req(t, s, "PATCH", spacesRoot(cid)+"/"+sid+"/categories/"+cat, map[string]any{"expectedVersion": 1, "position": -tooBig - 1}, c)
			return st
		},
		"new category": func() int {
			st, _, _ := req(t, s, "POST", spacesRoot(cid)+"/"+sid+"/categories", map[string]any{"name": "x", "position": tooBig}, c)
			return st
		},
		"room": func() int {
			st, _, _ := req(t, s, "PATCH", roomPath(cid, room), map[string]any{"expectedVersion": roomVersion(t, s, cid, room), "position": tooBig}, c)
			return st
		},
	} {
		if st := call(); st != 422 {
			t.Errorf("%s position 2^31: %d, want 422", name, st)
		}
	}
	// The largest position is accepted; the next automatic one is refused.
	financeOK(t, s, "PATCH", spacesRoot(cid)+"/"+sid+"/categories/"+cat, map[string]any{"expectedVersion": 1, "position": tooBig - 1}, c)
	if st, _, _ := req(t, s, "POST", spacesRoot(cid)+"/"+sid+"/categories", map[string]any{"name": "next"}, c); st != 422 {
		t.Fatalf("automatic position past the bound: %d", st)
	}
}

// Minor: lost races answer 409, not 500.
func TestSpaceRacesAnswerConflict(t *testing.T) {
	if e := constraintConflict(fmt.Errorf("ERROR: duplicate key value violates unique constraint \"connect_space_project\" (SQLSTATE 23505)")); !isStatus(e, 409) {
		t.Fatalf("unique violation: %v", e)
	}
	if e := constraintConflict(fmt.Errorf("ERROR: update or delete on table \"connect_categories\" violates foreign key constraint \"conversation_category\" (SQLSTATE 23503)")); !isStatus(e, 409) {
		t.Fatalf("foreign key violation: %v", e)
	}
	if e := spaceExistsOnRace(fmt.Errorf("UNIQUE constraint failed: connect_spaces.project_id")); !isStatus(e, 409) || e.(*apiError).Code != "space_exists" {
		t.Fatalf("space create race: %v", e)
	}
	if e := constraintConflict(fmt.Errorf("connection reset")); isStatus(e, 409) {
		t.Fatal("an unrelated error became a conflict")
	}
}

// Minor, on PostgreSQL: the real races. A second create for one project that
// passed the count check, and a category delete against a placement holding
// the category share lock, both answer 409 (never 500 or a deadlock).
func TestSpaceRacesOnPostgres(t *testing.T) {
	s, c, cid, owner, _, _ := conversationFixture(t)
	if s.db.Dialector.Name() != "postgres" {
		t.Skip("row locks and partial unique indexes are PostgreSQL-only")
	}
	base := "/api/companies/" + cid
	project := financeOK(t, s, "POST", base+"/projects", map[string]any{"name": "Raced", "ownerId": owner, "status": "active"}, c)["id"].(string)

	// Race 1: an uncommitted space for the project exists when the request
	// counts; the request's insert waits on the unique index, then fails.
	tx := s.db.Begin()
	if e := tx.Exec("INSERT INTO connect_spaces (id,company_id,name,kind,project_id,position,version,archived,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)", "spc_race", cid, "First", "project", project, 1, 1, false, owner, nowString()).Error; e != nil {
		t.Fatal(e)
	}
	done := make(chan int, 1)
	go func() {
		st, _, _ := req(t, s, "POST", spacesRoot(cid), map[string]any{"name": "Second", "kind": "project", "projectId": project}, c)
		done <- st
	}()
	time.Sleep(300 * time.Millisecond)
	if e := tx.Commit().Error; e != nil {
		t.Fatal(e)
	}
	if st := <-done; st != 409 {
		t.Fatalf("racing space create: %d, want 409", st)
	}

	// Race 2: a placement holds the category share lock and moves a room in;
	// the delete waits on the category and then meets the new reference.
	sid := createSpace(t, s, c, cid, map[string]any{"name": "Ops", "kind": "team"})["id"].(string)
	cat := createCategory(t, s, c, cid, sid, "Desk")
	room := createRoom(t, s, c, cid, map[string]any{"title": "desk", "kind": "channel", "public": true, "spaceId": sid})
	tx = s.db.Begin()
	if e := tx.Exec("SELECT id FROM connect_categories WHERE id = ? FOR SHARE", cat).Error; e != nil {
		t.Fatal(e)
	}
	if e := tx.Exec("UPDATE conversations SET category_id = ? WHERE id = ?", cat, room).Error; e != nil {
		t.Fatal(e)
	}
	go func() {
		st, _, _ := req(t, s, "DELETE", spacesRoot(cid)+"/"+sid+"/categories/"+cat+"?expectedVersion=1", nil, c)
		done <- st
	}()
	time.Sleep(300 * time.Millisecond)
	if e := tx.Commit().Error; e != nil {
		t.Fatal(e)
	}
	if st := <-done; st != 409 {
		t.Fatalf("category delete racing a placement: %d, want 409", st)
	}
	// Retrying now moves the room and deletes the category.
	b := financeOK(t, s, "DELETE", spacesRoot(cid)+"/"+sid+"/categories/"+cat+"?expectedVersion=1", nil, c)
	if fmt.Sprint(b["moved"]) != "["+room+"]" {
		t.Fatalf("retry moved %v", b["moved"])
	}
}

func isStatus(e error, status int) bool {
	api, ok := e.(*apiError)
	return ok && api.Status == status
}
