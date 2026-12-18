package platform

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
)

// Connect 2.0 T019: spaces, categories, channel metadata, posting policy,
// favorites and collapsed navigation. QA-019-01 / QA-019-02.

func spacesRoot(cid string) string { return "/api/companies/" + cid + "/connect/v2/spaces" }
func navPath(cid string) string    { return "/api/companies/" + cid + "/connect/v2/nav" }
func roomPath(cid, id string) string {
	return "/api/companies/" + cid + "/conversations/" + id
}

func addPersonInDepartment(t *testing.T, s *Server, c *http.Cookie, cid, email, role, department string) string {
	t.Helper()
	st, b, w := req(t, s, "POST", "/api/companies/"+cid+"/people", map[string]any{"name": role, "email": email, "password": "A-strong-password!2026", "role": role, "departmentId": department, "managerId": "", "title": "", "capacityHours": 40}, c)
	if st != 200 {
		t.Fatalf("add person %d %s", st, w.Body.String())
	}
	return b["id"].(string)
}

func createSpace(t *testing.T, s *Server, c *http.Cookie, cid string, body map[string]any) map[string]any {
	t.Helper()
	return financeOK(t, s, "POST", spacesRoot(cid), body, c)["space"].(map[string]any)
}

func createCategory(t *testing.T, s *Server, c *http.Cookie, cid, space, name string) string {
	t.Helper()
	return financeOK(t, s, "POST", spacesRoot(cid)+"/"+space+"/categories", map[string]any{"name": name}, c)["category"].(map[string]any)["id"].(string)
}

func createRoom(t *testing.T, s *Server, c *http.Cookie, cid string, body map[string]any) string {
	t.Helper()
	return financeOK(t, s, "POST", "/api/companies/"+cid+"/conversations", body, c)["id"].(string)
}

func readNav(t *testing.T, s *Server, c *http.Cookie, cid string) map[string]any {
	t.Helper()
	return financeOK(t, s, "GET", navPath(cid), nil, c)
}

func navIDs(nav map[string]any, field string) []string {
	out := []string{}
	rows, _ := nav[field].([]any)
	for _, raw := range rows {
		switch v := raw.(type) {
		case string:
			out = append(out, v)
		case map[string]any:
			out = append(out, v["id"].(string))
		}
	}
	return out
}

func roomVersion(t *testing.T, s *Server, cid, id string) int64 {
	t.Helper()
	var c Conversation
	if e := s.db.First(&c, "company_id=? AND id=?", cid, id).Error; e != nil {
		t.Fatal(e)
	}
	return c.Version
}

func listedRoom(t *testing.T, s *Server, c *http.Cookie, cid, id string) map[string]any {
	t.Helper()
	b := financeOK(t, s, "GET", "/api/companies/"+cid+"/conversations", nil, c)
	for _, raw := range b["conversations"].([]any) {
		if row := raw.(map[string]any); row["id"] == id {
			return row
		}
	}
	return nil
}

func sameStrings(a, b []string) bool {
	return strings.Join(a, ",") == strings.Join(b, ",")
}

// QA-019-01: create a project space, the three channel types and favorite one;
// the server returns one deterministic order and the same permissions to every
// client of the same user.
func TestSpaceChannelTypesFavoritesAndOrder(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	viewer := addPerson(t, s, c, cid, "viewer@example.com", "viewer")
	vc := login(t, s, "viewer@example.com")
	project := financeOK(t, s, "POST", "/api/companies/"+cid+"/projects", map[string]any{"name": "Apollo", "ownerId": owner, "memberIds": []string{uid}, "status": "active"}, c)["id"].(string)
	space := createSpace(t, s, c, cid, map[string]any{"name": "Apollo", "kind": "project", "projectId": project, "icon": "🚀", "memberIds": []string{viewer}})
	sid := space["id"].(string)
	if space["role"] != "manager" || space["canManage"] != true || space["projectId"] != project {
		t.Fatalf("creator space view %v", space)
	}
	late := createCategory(t, s, c, cid, sid, "Delivery")
	early := createCategory(t, s, c, cid, sid, "Planning")
	financeOK(t, s, "PATCH", spacesRoot(cid)+"/"+sid+"/categories/"+early, map[string]any{"expectedVersion": 1, "position": -1}, c)
	standard := createRoom(t, s, c, cid, map[string]any{"title": "general", "kind": "channel", "public": true, "spaceId": sid, "categoryId": late, "topic": "Daily coordination", "description": "Everything about Apollo", "icon": "💬"})
	private := createRoom(t, s, c, cid, map[string]any{"title": "leads", "kind": "channel", "spaceId": sid, "categoryId": late, "participantIds": []string{uid}})
	announce := createRoom(t, s, c, cid, map[string]any{"title": "news", "kind": "channel", "public": true, "spaceId": sid, "categoryId": early, "postingPolicy": "announcement"})
	legacy := newConversation(t, s, c, cid, []string{owner, uid}, "group")

	row := listedRoom(t, s, mc, cid, standard)
	if row == nil || row["spaceId"] != sid || row["categoryId"] != late || row["topic"] != "Daily coordination" || row["icon"] != "💬" || row["postingPolicy"] != "open" {
		t.Fatalf("standard channel metadata %v", row)
	}
	if row := listedRoom(t, s, mc, cid, announce); row == nil || row["postingPolicy"] != "announcement" {
		t.Fatalf("announcement row %v", row)
	}
	// An existing room keeps working with no placement (the default group).
	if row := listedRoom(t, s, mc, cid, legacy); row == nil || row["spaceId"] != nil || row["categoryId"] != nil || row["postingPolicy"] != "open" {
		t.Fatalf("legacy room %v", row)
	}

	// The project member was seeded into the space; categories are ordered by
	// position, then name, then ID.
	nav := readNav(t, s, mc, cid)
	if !sameStrings(navIDs(nav, "spaces"), []string{sid}) || !sameStrings(navIDs(nav, "categories"), []string{early, late}) {
		t.Fatalf("member nav %v", nav)
	}
	if spaces := nav["spaces"].([]any); spaces[0].(map[string]any)["role"] != "member" || spaces[0].(map[string]any)["canManage"] != false || spaces[0].(map[string]any)["canCreateChannel"] != true {
		t.Fatalf("member space view %v", spaces[0])
	}
	if nav["canCreateSpace"] != false {
		t.Fatalf("member may not create spaces: %v", nav["canCreateSpace"])
	}

	// Favorites are personal, ordered by the time they were added, and the
	// same on every session of the user.
	financeOK(t, s, "PATCH", roomPath(cid, private)+"/preferences", map[string]any{"favorite": true}, mc)
	financeOK(t, s, "PATCH", roomPath(cid, standard)+"/preferences", map[string]any{"favorite": true}, mc)
	second := login(t, s, "member@example.com")
	if got := navIDs(readNav(t, s, second, cid), "favorites"); !sameStrings(got, []string{private, standard}) {
		t.Fatalf("favorites on second session %v", got)
	}
	if got := navIDs(readNav(t, s, c, cid), "favorites"); len(got) != 0 {
		t.Fatalf("favorites leaked to another user %v", got)
	}
	financeOK(t, s, "PATCH", roomPath(cid, private)+"/preferences", map[string]any{"favorite": false}, mc)
	financeOK(t, s, "PATCH", roomPath(cid, private)+"/preferences", map[string]any{"favorite": true}, mc)
	if got := navIDs(readNav(t, s, second, cid), "favorites"); !sameStrings(got, []string{standard, private}) {
		t.Fatalf("re-favorited room goes last %v", got)
	}

	// Collapsed sections are stored per user and returned sorted.
	for _, key := range []string{"space:" + sid, "favorites", "category:" + late} {
		financeOK(t, s, "PUT", navPath(cid)+"/sections", map[string]any{"key": key, "collapsed": true}, mc)
	}
	financeOK(t, s, "PUT", navPath(cid)+"/sections", map[string]any{"key": "favorites", "collapsed": false}, mc)
	if got := navIDs(readNav(t, s, second, cid), "collapsed"); !sameStrings(got, []string{"category:" + late, "space:" + sid}) {
		t.Fatalf("collapsed %v", got)
	}
	for _, key := range []string{"", "space:", "rooms", "space:a b", strings.Repeat("x", 120)} {
		if st, _, _ := req(t, s, "PUT", navPath(cid)+"/sections", map[string]any{"key": key, "collapsed": true}, mc); st != 422 {
			t.Fatalf("section key %q accepted: %d", key, st)
		}
	}

	// Announcement: only the owner and moderators post. Members read.
	if st, _, _ := req(t, s, "POST", roomPath(cid, announce)+"/messages", map[string]any{"clientMessageId": "member-news", "body": "Hello"}, mc); st != 403 {
		t.Fatalf("member posted in announcement channel: %d", st)
	}
	sendMessage(t, s, c, cid, announce, "owner-news", "Launch on Monday")
	got := financeOK(t, s, "GET", roomPath(cid, announce), nil, mc)
	if perms := got["permissions"].(map[string]any); perms["post"] != false || perms["manage"] != false {
		t.Fatalf("member permissions in announcement %v", perms)
	}
	if perms := financeOK(t, s, "GET", roomPath(cid, announce), nil, c)["permissions"].(map[string]any); perms["post"] != true || perms["manage"] != true || perms["setPostingPolicy"] != true {
		t.Fatalf("owner permissions %v", perms)
	}
	// The company viewer is a space member but still cannot post or create.
	if st, _, _ := req(t, s, "POST", roomPath(cid, standard)+"/messages", map[string]any{"clientMessageId": "viewer", "body": "x"}, vc); st != 403 {
		t.Fatalf("viewer posted: %d", st)
	}
	if st, _, _ := req(t, s, "POST", "/api/companies/"+cid+"/conversations", map[string]any{"title": "viewer room", "kind": "channel", "public": true, "spaceId": sid}, vc); st != 403 {
		t.Fatalf("viewer created a channel: %d", st)
	}
	if spaces := readNav(t, s, vc, cid)["spaces"].([]any); len(spaces) != 1 || spaces[0].(map[string]any)["canCreateChannel"] != false {
		t.Fatalf("viewer space view %v", spaces)
	}
}

// T019.02: room metadata and placement are versioned; a change bumps the room
// version so replay cursors re-snapshot, and emits policy_changed.
func TestChannelMetadataVersioningAndCursorResnapshot(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	sid := createSpace(t, s, c, cid, map[string]any{"name": "Ops", "kind": "team"})["id"].(string)
	cat := createCategory(t, s, c, cid, sid, "Shifts")
	room := createRoom(t, s, c, cid, map[string]any{"title": "rota", "kind": "channel", "public": true, "participantIds": []string{uid}})
	_ = owner
	sendMessage(t, s, mc, cid, room, "first", "First")
	st, _, cursor, _ := syncPage(s, mc, cid, room, "")
	if st != 200 || cursor == "" {
		t.Fatalf("cursor %d", st)
	}
	v := roomVersion(t, s, cid, room)
	// A stale version is a conflict, not a silent overwrite.
	if st, _, _ := req(t, s, "PATCH", roomPath(cid, room), map[string]any{"expectedVersion": v - 1, "topic": "x"}, c); st != 409 {
		t.Fatalf("stale version %d", st)
	}
	financeOK(t, s, "PATCH", roomPath(cid, room), map[string]any{"expectedVersion": v, "topic": "Who is on call", "description": "Rota and swaps", "icon": "🗓️", "spaceId": sid, "categoryId": cat, "position": 3}, c)
	var after Conversation
	s.db.First(&after, "company_id=? AND id=?", cid, room)
	if after.Version != v+1 || after.Topic != "Who is on call" || after.SpaceID == nil || *after.SpaceID != sid || after.CategoryID == nil || *after.CategoryID != cat || after.Position != 3 {
		t.Fatalf("patched room %+v", after)
	}
	var events []CommunicationEvent
	s.db.Where("company_id=? AND conversation_id=? AND kind=?", cid, room, eventPolicyChanged).Find(&events)
	if len(events) != 1 {
		t.Fatalf("policy_changed events %d", len(events))
	}
	if st, _, _, _ := syncPage(s, mc, cid, room, cursor); st != 409 {
		t.Fatalf("old cursor after placement change: %d", st)
	}
	// Leaving the space clears the category too; an old client's title-only
	// PATCH still works and keeps the placement.
	financeOK(t, s, "PATCH", roomPath(cid, room), map[string]any{"expectedVersion": v + 1, "title": "rota-2"}, c)
	s.db.First(&after, "company_id=? AND id=?", cid, room)
	if after.SpaceID == nil || after.Title != "rota-2" {
		t.Fatalf("legacy title patch moved the room %+v", after)
	}
	financeOK(t, s, "PATCH", roomPath(cid, room), map[string]any{"expectedVersion": v + 2, "spaceId": ""}, c)
	s.db.First(&after, "company_id=? AND id=?", cid, room)
	if after.SpaceID != nil || after.CategoryID != nil {
		t.Fatalf("room left space but kept placement %+v", after)
	}
	for name, body := range map[string]map[string]any{
		"long topic":           {"topic": strings.Repeat("t", 251)},
		"multiline topic":      {"topic": "a\nb"},
		"long description":     {"description": strings.Repeat("d", 1001)},
		"icon with space":      {"icon": "a b"},
		"long icon":            {"icon": strings.Repeat("x", 33)},
		"category, no space":   {"categoryId": cat},
		"unknown policy":       {"postingPolicy": "moderated"},
		"unknown space":        {"spaceId": "spc_missing"},
		"category other space": {"spaceId": createSpace(t, s, c, cid, map[string]any{"name": "Other", "kind": "team"})["id"], "categoryId": cat},
	} {
		st, b, _ := req(t, s, "PATCH", roomPath(cid, room), merge(map[string]any{"expectedVersion": roomVersion(t, s, cid, room)}, body), c)
		if st != 422 && st != 404 {
			t.Fatalf("%s accepted: %d %v", name, st, b)
		}
	}
	// DMs and groups are never placed in a space; DMs take no channel details.
	dm := newConversation(t, s, c, cid, []string{owner, uid}, "dm")
	if st, _, _ := req(t, s, "PATCH", roomPath(cid, dm), map[string]any{"expectedVersion": roomVersion(t, s, cid, dm), "spaceId": sid}, c); st != 422 {
		t.Fatalf("dm placed in a space: %d", st)
	}
	group := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	if st, _, _ := req(t, s, "POST", "/api/companies/"+cid+"/conversations", map[string]any{"title": "g", "kind": "group", "spaceId": sid, "participantIds": []string{uid}}, c); st != 422 {
		t.Fatalf("group created in a space: %d", st)
	}
	financeOK(t, s, "PATCH", roomPath(cid, group), map[string]any{"expectedVersion": roomVersion(t, s, cid, group), "description": "Group description", "icon": "👥"}, c)
	if st, _, _ := req(t, s, "PATCH", roomPath(cid, group), map[string]any{"expectedVersion": roomVersion(t, s, cid, group), "postingPolicy": "announcement"}, c); st != 422 {
		t.Fatalf("group became an announcement room: %d", st)
	}
}

func merge(a, b map[string]any) map[string]any {
	out := map[string]any{}
	for k, v := range a {
		out[k] = v
	}
	for k, v := range b {
		out[k] = v
	}
	return out
}

// T019.03: switching a channel to announcement takes effect on the next
// request, bumps the version, and only the owner or company leadership may
// change it.
func TestAnnouncementPolicyChangesAreRestricted(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	admin := addPerson(t, s, c, cid, "admin@example.com", "admin")
	ac := login(t, s, "admin@example.com")
	_ = admin
	mod := addPerson(t, s, c, cid, "mod@example.com", "member")
	modC := login(t, s, "mod@example.com")
	room := createRoom(t, s, c, cid, map[string]any{"title": "all-hands", "kind": "channel", "public": true, "participantIds": []string{uid, mod}})
	financeOK(t, s, "POST", roomPath(cid, room)+"/members", map[string]any{"expectedVersion": roomVersion(t, s, cid, room), "userId": mod, "role": "moderator", "active": true}, c)
	sendMessage(t, s, mc, cid, room, "before", "Before")
	// A moderator may edit details but not the posting policy.
	financeOK(t, s, "PATCH", roomPath(cid, room), map[string]any{"expectedVersion": roomVersion(t, s, cid, room), "topic": "Company news"}, modC)
	if st, _, _ := req(t, s, "PATCH", roomPath(cid, room), map[string]any{"expectedVersion": roomVersion(t, s, cid, room), "postingPolicy": "announcement"}, modC); st != 403 {
		t.Fatalf("moderator changed posting policy: %d", st)
	}
	if st, _, _ := req(t, s, "PATCH", roomPath(cid, room), map[string]any{"expectedVersion": roomVersion(t, s, cid, room), "postingPolicy": "announcement"}, mc); st != 403 {
		t.Fatalf("member changed posting policy: %d", st)
	}
	// A company admin who is not a member of the public channel may.
	financeOK(t, s, "PATCH", roomPath(cid, room), map[string]any{"expectedVersion": roomVersion(t, s, cid, room), "postingPolicy": "announcement"}, ac)
	if st, _, _ := req(t, s, "POST", roomPath(cid, room)+"/messages", map[string]any{"clientMessageId": "after", "body": "After"}, mc); st != 403 {
		t.Fatalf("member posted after the switch: %d", st)
	}
	sendMessage(t, s, modC, cid, room, "mod-after", "Moderator news")
	sendMessage(t, s, c, cid, room, "owner-after", "Owner news")
	financeOK(t, s, "PATCH", roomPath(cid, room), map[string]any{"expectedVersion": roomVersion(t, s, cid, room), "postingPolicy": "open"}, c)
	sendMessage(t, s, mc, cid, room, "reopened", "Open again")
	_ = owner
	// Company leadership cannot touch a private channel it is not in.
	private := createRoom(t, s, c, cid, map[string]any{"title": "board", "kind": "channel", "participantIds": []string{uid}})
	if st, b, _ := req(t, s, "PATCH", roomPath(cid, private), map[string]any{"expectedVersion": 1, "postingPolicy": "announcement"}, ac); st != 404 || strings.Contains(fmt.Sprint(b), "board") {
		t.Fatalf("admin reached a private channel: %d %v", st, b)
	}
}

// QA-019-02: a viewer cannot create a channel or a space, and a non-member who
// guesses a private channel or space ID learns nothing.
func TestPrivateIDsAndSpacesLeakNothing(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	_ = owner
	addPerson(t, s, c, cid, "viewer@example.com", "viewer")
	vc := login(t, s, "viewer@example.com")
	addPerson(t, s, c, cid, "outsider@example.com", "member")
	oc := login(t, s, "outsider@example.com")
	hidden := createSpace(t, s, c, cid, map[string]any{"name": "Board secrets", "kind": "team", "memberIds": []string{uid}})["id"].(string)
	hiddenCat := createCategory(t, s, c, cid, hidden, "Acquisition target")
	private := createRoom(t, s, c, cid, map[string]any{"title": "Project Falcon", "kind": "channel", "spaceId": hidden, "categoryId": hiddenCat, "topic": "Falcon topic", "participantIds": []string{uid}})
	visible := createSpace(t, s, c, cid, map[string]any{"name": "Open space", "kind": "team"})["id"].(string)
	createCategory(t, s, c, cid, visible, "Hidden category name")
	shownCat := createCategory(t, s, c, cid, visible, "Shown category")
	public := createRoom(t, s, c, cid, map[string]any{"title": "lobby", "kind": "channel", "public": true, "spaceId": visible, "categoryId": shownCat})
	financeOK(t, s, "PATCH", roomPath(cid, private)+"/preferences", map[string]any{"favorite": true}, mc)

	for _, who := range []struct {
		name   string
		cookie *http.Cookie
	}{{"viewer", vc}, {"outsider", oc}} {
		probes := []struct {
			name, method, path string
			body               any
		}{
			{"room metadata", "GET", roomPath(cid, private), nil},
			{"room patch", "PATCH", roomPath(cid, private), map[string]any{"expectedVersion": 1, "topic": "x"}},
			{"favorite", "PATCH", roomPath(cid, private) + "/preferences", map[string]any{"favorite": true}},
			{"space read", "GET", spacesRoot(cid) + "/" + hidden, nil},
			{"space patch", "PATCH", spacesRoot(cid) + "/" + hidden, map[string]any{"expectedVersion": 1, "name": "x"}},
			{"space members", "GET", spacesRoot(cid) + "/" + hidden + "/members", nil},
			{"space join", "POST", spacesRoot(cid) + "/" + hidden + "/members", map[string]any{"userId": uid, "role": "member", "active": true}},
			{"category create", "POST", spacesRoot(cid) + "/" + hidden + "/categories", map[string]any{"name": "x"}},
			{"category patch", "PATCH", spacesRoot(cid) + "/" + hidden + "/categories/" + hiddenCat, map[string]any{"expectedVersion": 1, "name": "x"}},
			{"channel in hidden space", "POST", "/api/companies/" + cid + "/conversations", map[string]any{"title": "x", "kind": "channel", "public": true, "spaceId": hidden}},
		}
		for _, p := range probes {
			st, b, w := req(t, s, p.method, p.path, p.body, who.cookie)
			if st != 404 && !(who.name == "viewer" && st == 403 && p.name == "channel in hidden space") {
				t.Errorf("%s %s: %d %v", who.name, p.name, st, b)
			}
			for _, secret := range []string{"Project Falcon", "Falcon topic", "Board secrets", "Acquisition target"} {
				if strings.Contains(w.Body.String(), secret) {
					t.Errorf("%s %s leaked %q", who.name, p.name, secret)
				}
			}
		}
		st, _, w := req(t, s, "GET", navPath(cid), nil, who.cookie)
		body := w.Body.String()
		if st != 200 || strings.Contains(body, hidden) || strings.Contains(body, "Board secrets") || strings.Contains(body, "Hidden category name") || strings.Contains(body, private) {
			t.Errorf("%s nav leaked: %s", who.name, body)
		}
		// A public channel's space is visible to everyone who can see the
		// channel, with only the categories that hold visible rooms.
		nav := readNav(t, s, who.cookie, cid)
		if !sameStrings(navIDs(nav, "spaces"), []string{visible}) || !sameStrings(navIDs(nav, "categories"), []string{shownCat}) {
			t.Errorf("%s nav %v", who.name, nav)
		}
		if row := listedRoom(t, s, who.cookie, cid, public); row == nil {
			t.Errorf("%s cannot see the public channel", who.name)
		}
		// Seen through a room is not membership: no channel creation there.
		if st, _, _ := req(t, s, "POST", "/api/companies/"+cid+"/conversations", map[string]any{"title": "x", "kind": "channel", "public": true, "spaceId": visible}, who.cookie); st != 403 {
			t.Errorf("%s created a channel in a space it is not a member of: %d", who.name, st)
		}
	}
	// Viewers and plain members cannot create spaces.
	for _, cookie := range []*http.Cookie{vc, oc, mc} {
		if st, _, _ := req(t, s, "POST", spacesRoot(cid), map[string]any{"name": "Mine", "kind": "team"}, cookie); st != 403 {
			t.Fatalf("space created by a member or viewer: %d", st)
		}
	}
}

// T019.01: who may create which kind of space.
func TestSpaceCreationRolesAndReferences(t *testing.T) {
	s, c, cid, owner, uid, _ := conversationFixture(t)
	base := "/api/companies/" + cid
	eng := financeOK(t, s, "POST", base+"/departments", map[string]any{"name": "Engineering", "headId": "", "color": "#6366F1", "description": ""}, c)["id"].(string)
	sales := financeOK(t, s, "POST", base+"/departments", map[string]any{"name": "Sales", "headId": "", "color": "#6366F1", "description": ""}, c)["id"].(string)
	head := addPersonInDepartment(t, s, c, cid, "head@example.com", "head", eng)
	hc := login(t, s, "head@example.com")
	engineer := addPersonInDepartment(t, s, c, cid, "engineer@example.com", "member", eng)
	manager := addPerson(t, s, c, cid, "manager@example.com", "manager")
	mgc := login(t, s, "manager@example.com")
	managed := financeOK(t, s, "POST", base+"/projects", map[string]any{"name": "Managed", "ownerId": manager, "status": "active"}, c)["id"].(string)
	foreign := financeOK(t, s, "POST", base+"/projects", map[string]any{"name": "Foreign", "ownerId": owner, "status": "active"}, c)["id"].(string)

	// A head creates the own department's space; its members are seeded.
	dept := createSpace(t, s, hc, cid, map[string]any{"name": "Engineering", "kind": "department", "departmentId": eng})
	members := financeOK(t, s, "GET", spacesRoot(cid)+"/"+dept["id"].(string)+"/members", nil, hc)["members"].([]any)
	seen := map[string]string{}
	for _, raw := range members {
		m := raw.(map[string]any)
		seen[m["userId"].(string)] = m["role"].(string)
	}
	if seen[head] != "manager" || seen[engineer] != "member" || seen[uid] != "" {
		t.Fatalf("department seed %v", seen)
	}
	if st, _, _ := req(t, s, "POST", spacesRoot(cid), map[string]any{"name": "Sales", "kind": "department", "departmentId": sales}, hc); st != 403 {
		t.Fatalf("head created another department's space: %d", st)
	}
	// One active space per project or department.
	if st, _, _ := req(t, s, "POST", spacesRoot(cid), map[string]any{"name": "Engineering 2", "kind": "department", "departmentId": eng}, c); st != 409 {
		t.Fatalf("duplicate department space: %d", st)
	}
	createSpace(t, s, mgc, cid, map[string]any{"name": "Managed", "kind": "project", "projectId": managed})
	if st, _, _ := req(t, s, "POST", spacesRoot(cid), map[string]any{"name": "Foreign", "kind": "project", "projectId": foreign}, mgc); st != 403 {
		t.Fatalf("manager created a space for a project it does not own: %d", st)
	}
	if st, _, _ := req(t, s, "POST", spacesRoot(cid), map[string]any{"name": "Dept", "kind": "department", "departmentId": eng}, mgc); st != 403 {
		t.Fatalf("manager created a department space: %d", st)
	}
	createSpace(t, s, mgc, cid, map[string]any{"name": "Tiger team", "kind": "team"})
	// References must name a project or department of this company.
	st, other, w := req(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, c)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	otherProject := financeOK(t, s, "POST", "/api/companies/"+other["id"].(string)+"/projects", map[string]any{"name": "B project", "ownerId": owner, "status": "active"}, c)["id"].(string)
	for name, body := range map[string]map[string]any{
		"other tenant project": {"name": "x", "kind": "project", "projectId": otherProject},
		"missing project":      {"name": "x", "kind": "project"},
		"team with project":    {"name": "x", "kind": "team", "projectId": foreign},
		"blank name":           {"name": "  ", "kind": "team"},
		"long name":            {"name": strings.Repeat("n", 81), "kind": "team"},
		"unknown kind":         {"name": "x", "kind": "guild"},
		"inactive member":      {"name": "x", "kind": "team", "memberIds": []string{"usr_missing"}},
	} {
		if st, b, _ := req(t, s, "POST", spacesRoot(cid), body, c); st != 422 {
			t.Fatalf("%s accepted: %d %v", name, st, b)
		}
	}
	// Archiving frees the project for a new space.
	space := createSpace(t, s, c, cid, map[string]any{"name": "Foreign", "kind": "project", "projectId": foreign})
	financeOK(t, s, "PATCH", spacesRoot(cid)+"/"+space["id"].(string), map[string]any{"expectedVersion": 1, "archived": true}, c)
	createSpace(t, s, c, cid, map[string]any{"name": "Foreign again", "kind": "project", "projectId": foreign})
}

// T019.01/.04: space and category management, and deleting a category moves
// its channels to the space's uncategorized group without losing them.
func TestSpaceManagementAndCategoryDelete(t *testing.T) {
	s, c, cid, _, uid, mc := conversationFixture(t)
	sid := createSpace(t, s, c, cid, map[string]any{"name": "Design", "kind": "team", "memberIds": []string{uid}})["id"].(string)
	cat := createCategory(t, s, c, cid, sid, "Reviews")
	// A space member creates a channel in the space, but cannot manage it.
	room := createRoom(t, s, mc, cid, map[string]any{"title": "crit", "kind": "channel", "public": true, "spaceId": sid, "categoryId": cat})
	if st, _, _ := req(t, s, "POST", spacesRoot(cid)+"/"+sid+"/categories", map[string]any{"name": "Mine"}, mc); st != 403 {
		t.Fatalf("member created a category: %d", st)
	}
	if st, _, _ := req(t, s, "PATCH", spacesRoot(cid)+"/"+sid, map[string]any{"expectedVersion": 1, "name": "Mine"}, mc); st != 403 {
		t.Fatalf("member renamed the space: %d", st)
	}
	// The room owner (a space member) may not reorder inside the space.
	if st, _, _ := req(t, s, "PATCH", roomPath(cid, room), map[string]any{"expectedVersion": roomVersion(t, s, cid, room), "position": 9}, mc); st != 403 {
		t.Fatalf("room owner reordered the space: %d", st)
	}
	// Promote to manager: now allowed; the last manager cannot leave.
	financeOK(t, s, "POST", spacesRoot(cid)+"/"+sid+"/members", map[string]any{"userId": uid, "role": "manager", "active": true}, c)
	financeOK(t, s, "PATCH", roomPath(cid, room), map[string]any{"expectedVersion": roomVersion(t, s, cid, room), "position": 9}, mc)
	founder := me(t, s, c)
	financeOK(t, s, "POST", spacesRoot(cid)+"/"+sid+"/members", map[string]any{"userId": founder, "role": "member", "active": false}, mc)
	if st, _, _ := req(t, s, "POST", spacesRoot(cid)+"/"+sid+"/members", map[string]any{"userId": uid, "role": "manager", "active": false}, mc); st != 422 {
		t.Fatalf("last manager removed: %d", st)
	}
	if st, _, _ := req(t, s, "PATCH", spacesRoot(cid)+"/"+sid+"/categories/"+cat, map[string]any{"expectedVersion": 7, "name": "x"}, mc); st != 409 {
		t.Fatalf("stale category version: %d", st)
	}
	v := roomVersion(t, s, cid, room)
	financeOK(t, s, "DELETE", spacesRoot(cid)+"/"+sid+"/categories/"+cat+"?expectedVersion=1", nil, mc)
	row := listedRoom(t, s, mc, cid, room)
	if row == nil || row["spaceId"] != sid || row["categoryId"] != nil {
		t.Fatalf("room after category delete %v", row)
	}
	if roomVersion(t, s, cid, room) != v+1 {
		t.Fatal("category delete did not bump the room version")
	}
	if got := navIDs(readNav(t, s, mc, cid), "categories"); len(got) != 0 {
		t.Fatalf("deleted category still listed %v", got)
	}
	// Leadership sees and manages every space without being a member.
	financeOK(t, s, "PATCH", spacesRoot(cid)+"/"+sid, map[string]any{"expectedVersion": 1, "name": "Design studio", "position": 2}, c)
	if st, _, _ := req(t, s, "PATCH", spacesRoot(cid)+"/"+sid, map[string]any{"expectedVersion": 2, "position": 1}, mc); st != 403 {
		t.Fatalf("space manager reordered company spaces: %d", st)
	}
	// An archived space disappears for members; its rooms stay reachable.
	financeOK(t, s, "PATCH", spacesRoot(cid)+"/"+sid, map[string]any{"expectedVersion": 2, "archived": true}, c)
	addPerson(t, s, c, cid, "plain@example.com", "member")
	pc := login(t, s, "plain@example.com")
	if got := navIDs(readNav(t, s, pc, cid), "spaces"); len(got) != 0 {
		t.Fatalf("archived space listed %v", got)
	}
	if row := listedRoom(t, s, pc, cid, room); row == nil {
		t.Fatal("room of an archived space vanished")
	}
	if st, _, _ := req(t, s, "POST", "/api/companies/"+cid+"/conversations", map[string]any{"title": "x", "kind": "channel", "public": true, "spaceId": sid}, mc); st != 422 {
		t.Fatalf("channel created in an archived space: %d", st)
	}
}

// T018-style table for the T019 surfaces: actors and transitions against
// space listing, space and category writes, channel metadata, posting policy,
// favorites and cross-tenant IDs. Verdicts: allow, deny (403), hidden (404),
// unauth (401).
func TestSpacePermissionMatrix(t *testing.T) {
	type fixture struct {
		s                                *Server
		cid, otherCID, sid, cat, private string
		public, announce                 string
		owner, actor                     string
		ownerC, actorC                   *http.Cookie
	}
	setup := func(t *testing.T, role string, spaceRole string) *fixture {
		s, _ := testServer(t)
		f := &fixture{s: s}
		f.ownerC = login(t, s, "founder@example.com")
		f.cid = firstCompany(t, s, f.ownerC)
		f.owner = me(t, s, f.ownerC)
		f.actor = addPerson(t, s, f.ownerC, f.cid, "actor@example.com", role)
		f.actorC = login(t, s, "actor@example.com")
		st, other, w := req(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)
		if st != 200 {
			t.Fatal(st, w.Body.String())
		}
		f.otherCID = other["id"].(string)
		members := []string{}
		if spaceRole != "" {
			members = append(members, f.actor)
		}
		f.sid = createSpace(t, s, f.ownerC, f.cid, map[string]any{"name": "Matrix space", "kind": "team", "memberIds": members})["id"].(string)
		if spaceRole == "manager" {
			financeOK(t, s, "POST", spacesRoot(f.cid)+"/"+f.sid+"/members", map[string]any{"userId": f.actor, "role": "manager", "active": true}, f.ownerC)
		}
		f.cat = createCategory(t, s, f.ownerC, f.cid, f.sid, "Matrix category")
		f.private = createRoom(t, s, f.ownerC, f.cid, map[string]any{"title": "Matrix private", "kind": "channel", "spaceId": f.sid, "categoryId": f.cat, "participantIds": []string{f.actor}})
		f.public = createRoom(t, s, f.ownerC, f.cid, map[string]any{"title": "Matrix public", "kind": "channel", "public": true, "spaceId": f.sid})
		f.announce = createRoom(t, s, f.ownerC, f.cid, map[string]any{"title": "Matrix news", "kind": "channel", "public": true, "spaceId": f.sid, "postingPolicy": "announcement", "participantIds": []string{f.actor}})
		financeOK(t, s, "PATCH", roomPath(f.cid, f.private)+"/preferences", map[string]any{"favorite": true}, f.actorC)
		return f
	}
	verdict := func(st int) string {
		switch st {
		case 200:
			return "allow"
		case 401:
			return "unauth"
		case 403:
			return "deny"
		case 404:
			return "hidden"
		}
		return fmt.Sprintf("status_%d", st)
	}
	type probe struct {
		name string
		run  func(t *testing.T, f *fixture) int
	}
	probes := []probe{
		{"nav", func(t *testing.T, f *fixture) int {
			st, _, _ := req(t, f.s, "GET", navPath(f.cid), nil, f.actorC)
			return st
		}},
		{"favorite_visible", func(t *testing.T, f *fixture) int {
			st, b, _ := req(t, f.s, "GET", navPath(f.cid), nil, f.actorC)
			if st != 200 {
				return st
			}
			if sameStrings(navIDs(b, "favorites"), []string{f.private}) {
				return 200
			}
			return 404
		}},
		{"space_read", func(t *testing.T, f *fixture) int {
			st, _, _ := req(t, f.s, "GET", spacesRoot(f.cid)+"/"+f.sid, nil, f.actorC)
			return st
		}},
		{"space_write", func(t *testing.T, f *fixture) int {
			var sp ConnectSpace
			f.s.db.First(&sp, "id=?", f.sid)
			st, _, _ := req(t, f.s, "PATCH", spacesRoot(f.cid)+"/"+f.sid, map[string]any{"expectedVersion": sp.Version, "description": "changed"}, f.actorC)
			return st
		}},
		{"category_create", func(t *testing.T, f *fixture) int {
			st, _, _ := req(t, f.s, "POST", spacesRoot(f.cid)+"/"+f.sid+"/categories", map[string]any{"name": "New"}, f.actorC)
			return st
		}},
		{"channel_create", func(t *testing.T, f *fixture) int {
			st, _, _ := req(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations", map[string]any{"title": "new", "kind": "channel", "public": true, "spaceId": f.sid}, f.actorC)
			return st
		}},
		{"private_metadata_read", func(t *testing.T, f *fixture) int {
			st, _, _ := req(t, f.s, "GET", roomPath(f.cid, f.private), nil, f.actorC)
			return st
		}},
		{"public_details_write", func(t *testing.T, f *fixture) int {
			st, _, _ := req(t, f.s, "PATCH", roomPath(f.cid, f.public), map[string]any{"expectedVersion": roomVersion(t, f.s, f.cid, f.public), "topic": "new topic"}, f.actorC)
			return st
		}},
		{"posting_policy_write", func(t *testing.T, f *fixture) int {
			st, _, _ := req(t, f.s, "PATCH", roomPath(f.cid, f.public), map[string]any{"expectedVersion": roomVersion(t, f.s, f.cid, f.public), "postingPolicy": "announcement"}, f.actorC)
			return st
		}},
		{"announcement_post", func(t *testing.T, f *fixture) int {
			st, _, _ := req(t, f.s, "POST", roomPath(f.cid, f.announce)+"/messages", map[string]any{"clientMessageId": newID("m"), "body": "x"}, f.actorC)
			return st
		}},
		{"favorite_write", func(t *testing.T, f *fixture) int {
			st, _, _ := req(t, f.s, "PATCH", roomPath(f.cid, f.private)+"/preferences", map[string]any{"favorite": true}, f.actorC)
			return st
		}},
		{"cross_tenant_nav", func(t *testing.T, f *fixture) int {
			st, b, _ := req(t, f.s, "GET", navPath(f.otherCID), nil, f.actorC)
			if st == 200 && len(navIDs(b, "spaces")) == 0 {
				return 404
			}
			return st
		}},
		{"cross_tenant_space", func(t *testing.T, f *fixture) int {
			st, _, _ := req(t, f.s, "GET", spacesRoot(f.otherCID)+"/"+f.sid, nil, f.actorC)
			return st
		}},
		{"cross_tenant_room", func(t *testing.T, f *fixture) int {
			st, _, _ := req(t, f.s, "PATCH", roomPath(f.otherCID, f.private)+"/preferences", map[string]any{"favorite": true}, f.actorC)
			return st
		}},
	}
	type row struct {
		actor, spaceRole, transition string
		apply                        func(t *testing.T, f *fixture)
		want                         map[string]string
	}
	same := func(base map[string]string, changes map[string]string) map[string]string {
		out := map[string]string{}
		for k, v := range base {
			out[k] = v
		}
		for k, v := range changes {
			out[k] = v
		}
		return out
	}
	member := map[string]string{"nav": "allow", "favorite_visible": "allow", "space_read": "allow", "space_write": "deny", "category_create": "deny", "channel_create": "allow", "private_metadata_read": "allow", "public_details_write": "deny", "posting_policy_write": "deny", "announcement_post": "deny", "favorite_write": "allow", "cross_tenant_nav": "hidden", "cross_tenant_space": "hidden", "cross_tenant_room": "hidden"}
	manager := same(member, map[string]string{"space_write": "allow", "category_create": "allow"})
	admin := same(manager, map[string]string{"public_details_write": "allow", "posting_policy_write": "allow"})
	outsider := same(member, map[string]string{"space_read": "deny", "channel_create": "deny"})
	viewer := same(member, map[string]string{"channel_create": "deny"})
	none := func(v string) map[string]string {
		out := map[string]string{}
		for _, p := range probes {
			out[p.name] = v
		}
		return out
	}
	relogin := func(t *testing.T, f *fixture) { f.actorC = login(t, f.s, "actor@example.com") }
	rows := []row{
		{"member", "member", "none", func(*testing.T, *fixture) {}, member},
		{"member", "manager", "none", func(*testing.T, *fixture) {}, manager},
		{"admin", "", "none", func(*testing.T, *fixture) {}, admin},
		// Seen through the public channel: the space is listed but not readable
		// as a member, and no channel may be created in it.
		{"member", "", "none", func(*testing.T, *fixture) {}, outsider},
		{"viewer", "member", "none", func(*testing.T, *fixture) {}, viewer},
		// Removal from the private channel: its ID is hidden and the favorite
		// disappears from the navigation, everything else is unchanged.
		{"member", "member", "private_removal", func(t *testing.T, f *fixture) {
			financeOK(t, f.s, "POST", roomPath(f.cid, f.private)+"/members", map[string]any{"expectedVersion": roomVersion(t, f.s, f.cid, f.private), "userId": f.actor, "role": "member", "active": false}, f.ownerC)
		}, same(member, map[string]string{"favorite_visible": "hidden", "private_metadata_read": "hidden", "favorite_write": "hidden"})},
		{"member", "member", "space_removal", func(t *testing.T, f *fixture) {
			financeOK(t, f.s, "POST", spacesRoot(f.cid)+"/"+f.sid+"/members", map[string]any{"userId": f.actor, "role": "member", "active": false}, f.ownerC)
		}, outsider},
		{"member", "manager", "space_demotion", func(t *testing.T, f *fixture) {
			financeOK(t, f.s, "POST", spacesRoot(f.cid)+"/"+f.sid+"/members", map[string]any{"userId": f.actor, "role": "member", "active": true}, f.ownerC)
		}, member},
		// A company role change revokes every session (T013); after signing in
		// again only the new role's rights apply.
		{"member", "member", "role_change", func(t *testing.T, f *fixture) {
			financeOK(t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.actor, map[string]any{"role": "viewer"}, f.ownerC)
		}, none("unauth")},
		{"member", "member", "role_change_relogin", func(t *testing.T, f *fixture) {
			financeOK(t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.actor, map[string]any{"role": "viewer"}, f.ownerC)
			relogin(t, f)
		}, viewer},
		{"admin", "", "role_change_relogin", func(t *testing.T, f *fixture) {
			financeOK(t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.actor, map[string]any{"role": "member"}, f.ownerC)
			relogin(t, f)
		}, outsider},
		{"member", "member", "company_departure", func(t *testing.T, f *fixture) {
			financeOK(t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.actor, map[string]any{"active": false}, f.ownerC)
		}, none("unauth")},
		// Review item 2: deactivate, reactivate and sign in again. No space
		// role comes back (the manager row ended with the departure), and
		// private room access needs a new invitation.
		{"member", "manager", "departure_reactivation", func(t *testing.T, f *fixture) {
			financeOK(t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.actor, map[string]any{"active": false}, f.ownerC)
			financeOK(t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.actor, map[string]any{"active": true}, f.ownerC)
			relogin(t, f)
		}, same(outsider, map[string]string{"favorite_visible": "hidden", "private_metadata_read": "hidden", "favorite_write": "hidden"})},
		{"member", "member", "logout", func(t *testing.T, f *fixture) {
			financeOK(t, f.s, "POST", "/api/auth/logout", nil, f.actorC)
		}, none("unauth")},
	}
	failures := 0
	table := []string{"| actor / space role / transition | " + strings.Join(func() []string {
		names := []string{}
		for _, p := range probes {
			names = append(names, p.name)
		}
		return names
	}(), " | ") + " |"}
	for i, r := range rows {
		// Each row gets its own server and database (a subtest name).
		t.Run(fmt.Sprintf("%02d_%s_%s_%s", i, r.actor, r.spaceRole, r.transition), func(t *testing.T) {
			f := setup(t, r.actor, r.spaceRole)
			r.apply(t, f)
			cells := []string{}
			for _, p := range probes {
				got := verdict(p.run(t, f))
				want := r.want[p.name]
				if got != want {
					failures++
					t.Errorf("%s %s: got %s, want %s", r.transition, p.name, got, want)
					got += " UNEXPECTED"
				}
				cells = append(cells, got)
			}
			table = append(table, fmt.Sprintf("| %s / %s / %s | %s |", r.actor, r.spaceRole, r.transition, strings.Join(cells, " | ")))
		})
	}
	t.Logf("T019 permission matrix (%d unexpected cells)\n%s", failures, strings.Join(table, "\n"))
}

// T019 on PostgreSQL: the schema itself refuses a category from another space,
// a placed DM or group, an announcement group and a cross-company space.
func TestSpacePlacementConstraintsOnPostgres(t *testing.T) {
	s, c, cid, owner, uid, _ := conversationFixture(t)
	if s.db.Dialector.Name() != "postgres" {
		t.Skip("schema constraints are PostgreSQL-only")
	}
	one := createSpace(t, s, c, cid, map[string]any{"name": "One", "kind": "team"})["id"].(string)
	two := createSpace(t, s, c, cid, map[string]any{"name": "Two", "kind": "team"})["id"].(string)
	catOne := createCategory(t, s, c, cid, one, "One category")
	room := createRoom(t, s, c, cid, map[string]any{"title": "placed", "kind": "channel", "public": true})
	group := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	st, other, w := req(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, c)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	foreign := createSpace(t, s, c, other["id"].(string), map[string]any{"name": "Foreign", "kind": "team"})["id"].(string)
	project := financeOK(t, s, "POST", "/api/companies/"+cid+"/projects", map[string]any{"name": "Constraint project", "ownerId": owner, "status": "active"}, c)["id"].(string)
	for name, stmt := range map[string][]any{
		"category of another space": {"UPDATE conversations SET space_id = ?, category_id = ? WHERE id = ?", two, catOne, room},
		"category without space":    {"UPDATE conversations SET space_id = NULL, category_id = ? WHERE id = ?", catOne, room},
		"group in a space":          {"UPDATE conversations SET space_id = ? WHERE id = ?", one, group},
		"announcement group":        {"UPDATE conversations SET posting_policy = 'announcement' WHERE id = ?", group},
		"unknown posting policy":    {"UPDATE conversations SET posting_policy = 'moderated' WHERE id = ?", room},
		"cross-company space":       {"UPDATE conversations SET space_id = ? WHERE id = ?", foreign, room},
		"long topic":                {"UPDATE conversations SET topic = repeat('t', 251) WHERE id = ?", room},
		"team space with project":   {"UPDATE connect_spaces SET project_id = ? WHERE id = ?", project, one},
	} {
		if e := s.db.Exec(stmt[0].(string), stmt[1:]...).Error; e == nil {
			t.Errorf("%s accepted by the schema", name)
		}
	}
	if e := s.db.Exec("UPDATE conversations SET space_id = ?, category_id = ? WHERE id = ?", one, catOne, room).Error; e != nil {
		t.Fatalf("valid placement refused: %v", e)
	}
}
