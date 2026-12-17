package platform

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"

	"gorm.io/gorm"
)

// T048: shared boards and notes. Fixture: owner and member share a private
// group; an outsider is in the company but not the room; Eve is another
// tenant.
type boardFixture struct {
	s                          *Server
	cid, otherCID              string
	owner, member, outsider    string
	ownerC, memberC, outsiderC *http.Cookie
	eveC                       *http.Cookie
	room                       string
	root                       string
}

func newBoardFixture(t *testing.T) *boardFixture {
	t.Helper()
	s, c, cid, owner, uid, mc := conversationFixture(t)
	f := &boardFixture{s: s, cid: cid, owner: owner, member: uid, ownerC: c, memberC: mc}
	f.outsider = addPerson(t, s, c, cid, "outsider@example.com", "member")
	f.outsiderC = login(t, s, "outsider@example.com")
	st, other, w := req(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, c)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	f.otherCID = other["id"].(string)
	addPerson(t, s, c, f.otherCID, "eve@example.com", "member")
	f.eveC = login(t, s, "eve@example.com")
	f.room = newConversation(t, s, c, cid, []string{owner, uid}, "group")
	f.root = "/api/companies/" + cid + "/conversations/" + f.room
	return f
}

func (f *boardFixture) removeMember(t *testing.T, room, user string) {
	t.Helper()
	var c Conversation
	if e := f.s.db.First(&c, "company_id=? AND id=?", f.cid, room).Error; e != nil {
		t.Fatal(e)
	}
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+room+"/members", map[string]any{"expectedVersion": c.Version, "userId": user, "role": "member", "active": false}, f.ownerC)
}

func (f *boardFixture) setMember(t *testing.T, room, user string, active bool) {
	t.Helper()
	var c Conversation
	if e := f.s.db.First(&c, "company_id=? AND id=?", f.cid, room).Error; e != nil {
		t.Fatal(e)
	}
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+room+"/members", map[string]any{"expectedVersion": c.Version, "userId": user, "role": "member", "active": active}, f.ownerC)
}

func (f *boardFixture) create(t *testing.T, c *http.Cookie, kind, title, key string) map[string]any {
	t.Helper()
	return financeOK(t, f.s, "POST", f.root+"/boards", map[string]any{"clientBoardId": key, "kind": kind, "title": title}, c)["board"].(map[string]any)
}

func (f *boardFixture) ops(t *testing.T, c *http.Cookie, board, key string, ops ...map[string]any) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, f.s, "POST", f.root+"/boards/"+board+"/ops", map[string]any{"clientOpId": key, "ops": ops}, c)
	return st, b
}

func setOp(id, kind string, base int64, data map[string]any) map[string]any {
	op := map[string]any{"op": "set", "id": id, "baseVersion": base, "data": data}
	if kind != "" {
		op["kind"] = kind
	}
	return op
}

func boardElements(b map[string]any) map[string]map[string]any {
	out := map[string]map[string]any{}
	for _, raw := range asList(b["elements"]) {
		e := raw.(map[string]any)
		out[e["id"].(string)] = e
	}
	return out
}

func TestMigration89MirrorsAndCoversModels(t *testing.T) {
	up, e := os.ReadFile("../migrations/89_connect_shared_boards.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"89_connect_shared_boards.up.sql", "89_connect_shared_boards.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	// Line endings may differ in a checkout; compare columns line by line.
	text := strings.ReplaceAll(string(up), "\r\n", "\n")
	s, _ := testServer(t)
	for _, model := range []any{&ConnectBoard{}, &ConnectBoardElement{}, &ConnectBoardRevision{}, &ConnectBoardExport{}} {
		statement := &gorm.Statement{DB: s.db}
		if e := statement.Parse(model); e != nil {
			t.Fatal(e)
		}
		if !strings.Contains(text, "CREATE TABLE "+statement.Schema.Table+" (") {
			t.Fatalf("table %s missing", statement.Schema.Table)
		}
		for _, field := range statement.Schema.Fields {
			if field.DBName != "" && !strings.Contains(text, "\n "+field.DBName+" ") {
				t.Errorf("%s.%s is not created by migration 89", statement.Schema.Table, field.DBName)
			}
		}
		// Every model index has the name migration 89 gives it, so AutoMigrate
		// never adds a second, differently named copy on PostgreSQL.
		indexes := statement.Schema.ParseIndexes()
		for _, index := range indexes {
			columns := []string{}
			for _, option := range index.Fields {
				columns = append(columns, option.DBName)
			}
			unique := ""
			if index.Class == "UNIQUE" {
				unique = "UNIQUE "
			}
			want := "CREATE " + unique + "INDEX " + index.Name + " ON " + statement.Schema.Table + "(" + strings.Join(columns, ",") + ");"
			if !strings.Contains(text, want) {
				t.Errorf("migration 89 lacks %q", want)
			}
		}
		if statement.Schema.Table != "connect_boards" && len(indexes) == 0 {
			t.Errorf("%s has no indexes", statement.Schema.Table)
		}
	}
	for _, name := range []string{"connect_board_elements_company", "connect_board_revisions_company"} {
		if !strings.Contains(text, "INDEX "+name+" ON ") {
			t.Errorf("index %s missing", name)
		}
	}
	down, _ := os.ReadFile("../migrations/89_connect_shared_boards.down.sql")
	for _, table := range []string{"connect_boards", "connect_board_elements", "connect_board_revisions", "connect_board_exports"} {
		if !bytes.Contains(down, []byte("DROP TABLE "+table+";")) {
			t.Errorf("down migration keeps %s", table)
		}
	}
}

// QA-048-01: two clients edit the same board. Ops on different elements
// merge whatever revision they were based on; an op on an element changed
// since the client saw it is refused with the current element, and the
// rebased op is then accepted. Both clients read the same final state.
func TestBoardConvergesWithServerOrderedRevisions(t *testing.T) {
	f := newBoardFixture(t)
	board := f.create(t, f.ownerC, "board", "Sprint plan", "board-1")
	if again := f.create(t, f.ownerC, "board", "Sprint plan", "board-1"); again["id"] != board["id"] {
		t.Fatalf("create is not idempotent: %v %v", board["id"], again["id"])
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/boards", map[string]any{"clientBoardId": "board-1", "kind": "notes", "title": "Other"}, f.ownerC); st != 409 {
		t.Fatalf("reused create key with another payload: %d", st)
	}
	id := board["id"].(string)
	if board["revision"] != float64(0) || board["kind"] != "board" {
		t.Fatalf("new board %v", board)
	}
	// Both clients start from revision 0.
	st, b := f.ops(t, f.ownerC, id, "o1", setOp("s1", "sticky", 0, map[string]any{"x": 10, "y": 20, "text": "Owner idea", "color": "yellow"}))
	if st != 200 || b["revision"] != float64(1) {
		t.Fatalf("owner op %d %v", st, b)
	}
	st, b = f.ops(t, f.memberC, id, "m1", setOp("s2", "sticky", 0, map[string]any{"x": 50, "y": 60, "text": "Member idea"}))
	if st != 200 || b["revision"] != float64(2) {
		t.Fatalf("member op on another element (stale base) must merge: %d %v", st, b)
	}
	// Concurrent edits of s1: the owner wins the race, the member's op
	// (still based on version 1) is refused with the current element.
	st, b = f.ops(t, f.ownerC, id, "o2", setOp("s1", "", 1, map[string]any{"text": "Owner idea v2"}))
	if st != 200 {
		t.Fatalf("owner edit %d %v", st, b)
	}
	st, b = f.ops(t, f.memberC, id, "m2", setOp("s1", "", 1, map[string]any{"color": "blue"}), setOp("s3", "text", 0, map[string]any{"text": "Batch is atomic"}))
	if st != 409 || b["error"].(map[string]any)["code"] != "board_conflict" {
		t.Fatalf("stale edit %d %v", st, b)
	}
	conflicts := asList(b["conflicts"])
	if len(conflicts) != 1 || conflicts[0].(map[string]any)["id"] != "s1" || b["revision"] != float64(3) {
		t.Fatalf("conflict detail %v", b)
	}
	current := conflicts[0].(map[string]any)["element"].(map[string]any)
	if current["version"] != float64(2) || current["data"].(map[string]any)["text"] != "Owner idea v2" {
		t.Fatalf("conflict current element %v", current)
	}
	// Nothing of the refused batch was applied (s3 does not exist).
	_, snap, _ := req(t, f.s, "GET", f.root+"/boards/"+id, nil, f.memberC)
	if _, ok := boardElements(snap)["s3"]; ok {
		t.Fatal("a refused batch was partly applied")
	}
	// Rebased on version 2, the member's field change merges with the
	// owner's text.
	st, b = f.ops(t, f.memberC, id, "m3", setOp("s1", "", 2, map[string]any{"color": "blue"}), setOp("s3", "text", 0, map[string]any{"text": "Batch is atomic"}))
	if st != 200 || b["revision"] != float64(4) {
		t.Fatalf("rebased edit %d %v", st, b)
	}
	// A delete of an element and a repeated delete of it converge (the
	// second is a no-op, never a conflict).
	st, _ = f.ops(t, f.ownerC, id, "o3", map[string]any{"op": "delete", "id": "s2", "baseVersion": 1})
	if st != 200 {
		t.Fatal("delete", st)
	}
	st, b = f.ops(t, f.memberC, id, "m4", map[string]any{"op": "delete", "id": "s2", "baseVersion": 1})
	if st != 200 {
		t.Fatalf("repeated delete %d %v", st, b)
	}
	// An edit of a deleted element is a conflict (delete wins).
	st, b = f.ops(t, f.memberC, id, "m5", setOp("s2", "", 2, map[string]any{"text": "revive"}))
	if st != 409 {
		t.Fatalf("edit after delete %d %v", st, b)
	}
	// A retried batch is idempotent; the key with another payload is refused.
	st, b = f.ops(t, f.memberC, id, "m3", setOp("s1", "", 2, map[string]any{"color": "blue"}), setOp("s3", "text", 0, map[string]any{"text": "Batch is atomic"}))
	if st != 200 || b["replayed"] != true || b["revision"] != float64(4) {
		t.Fatalf("retried batch %d %v", st, b)
	}
	if st, _ = f.ops(t, f.memberC, id, "m3", setOp("s1", "", 2, map[string]any{"color": "red"})); st != 409 {
		t.Fatalf("reused op key with another payload: %d", st)
	}
	// Both clients converge on one state.
	_, a, _ := req(t, f.s, "GET", f.root+"/boards/"+id, nil, f.ownerC)
	_, m, _ := req(t, f.s, "GET", f.root+"/boards/"+id, nil, f.memberC)
	ja, _ := json.Marshal(a["elements"])
	jm, _ := json.Marshal(m["elements"])
	if string(ja) != string(jm) {
		t.Fatalf("clients diverge:\n%s\n%s", ja, jm)
	}
	els := boardElements(a)
	if len(els) != 2 || els["s1"]["data"].(map[string]any)["color"] != "blue" || els["s1"]["data"].(map[string]any)["text"] != "Owner idea v2" || els["s3"] == nil {
		t.Fatalf("final state %s", ja)
	}
	if a["board"].(map[string]any)["elementCount"] != float64(2) || a["permissions"].(map[string]any)["edit"] != true {
		t.Fatalf("snapshot header %v", a)
	}
	// Changes since revision 4 carry the tombstone of s2 only.
	_, ch, _ := req(t, f.s, "GET", f.root+"/boards/"+id+"/changes?since=4", nil, f.memberC)
	changed := boardElements(ch)
	if len(changed) != 1 || changed["s2"]["deleted"] != true || ch["revision"] != float64(5) {
		t.Fatalf("changes since 4: %v", ch)
	}
	if _, ok := changed["s2"]["data"].(map[string]any)["text"]; ok {
		t.Fatal("a tombstone keeps content")
	}
	_, ch, _ = req(t, f.s, "GET", f.root+"/boards/"+id+"/changes?since=0", nil, f.memberC)
	if len(boardElements(ch)) != 3 {
		t.Fatalf("changes since 0: %v", ch)
	}
	// The board list shows it to both members.
	_, list, _ := req(t, f.s, "GET", f.root+"/boards", nil, f.memberC)
	if boards := asList(list["boards"]); len(boards) != 1 || boards[0].(map[string]any)["revision"] != float64(5) {
		t.Fatalf("board list %v", list)
	}
	var activity int64
	f.s.db.Model(&Activity{}).Where("company_id=? AND task_id=? AND action=?", f.cid, "connect:board:"+id, "connect_board_created").Count(&activity)
	if activity != 1 {
		t.Fatalf("board creation audited %d times", activity)
	}
}

// Notes are ordered blocks; concurrent inserts at the same place converge
// by (order, id) on every client.
func TestNotesBlocksAndKindRules(t *testing.T) {
	f := newBoardFixture(t)
	notes := f.create(t, f.ownerC, "notes", "Runbook", "notes-1")["id"].(string)
	st, b := f.ops(t, f.ownerC, notes, "n1", setOp("b1", "block", 0, map[string]any{"order": "m", "style": "h1", "text": "Runbook"}))
	if st != 200 {
		t.Fatal(st, b)
	}
	st, _ = f.ops(t, f.memberC, notes, "n2", setOp("b2", "block", 0, map[string]any{"order": "t", "style": "todo", "text": "Rotate keys", "checked": false}))
	st2, _ := f.ops(t, f.ownerC, notes, "n3", setOp("b3", "block", 0, map[string]any{"order": "t", "style": "bullet", "text": "Same place"}))
	if st != 200 || st2 != 200 {
		t.Fatal(st, st2)
	}
	// A board element is refused on notes and a block on a board.
	if st, b = f.ops(t, f.ownerC, notes, "n4", setOp("x1", "sticky", 0, map[string]any{"text": "no"})); st != 422 {
		t.Fatalf("sticky on notes %d %v", st, b)
	}
	board := f.create(t, f.ownerC, "board", "Canvas", "board-2")["id"].(string)
	if st, b = f.ops(t, f.ownerC, board, "n5", setOp("x1", "block", 0, map[string]any{"text": "no"})); st != 422 {
		t.Fatalf("block on board %d %v", st, b)
	}
	// Removing a key with null, and a style outside the list.
	if st, _ = f.ops(t, f.memberC, notes, "n6", setOp("b2", "", 1, map[string]any{"checked": nil})); st != 200 {
		t.Fatal("null removes a key", st)
	}
	if st, _ = f.ops(t, f.memberC, notes, "n7", setOp("b2", "", 2, map[string]any{"style": "marquee"})); st != 422 {
		t.Fatal("unknown style accepted", st)
	}
	_, snap, _ := req(t, f.s, "GET", f.root+"/boards/"+notes, nil, f.memberC)
	ids := []string{}
	for _, raw := range asList(snap["elements"]) {
		ids = append(ids, raw.(map[string]any)["id"].(string))
	}
	if strings.Join(ids, ",") != "b1,b2,b3" {
		t.Fatalf("snapshot order %v", ids)
	}
	if _, ok := boardElements(snap)["b2"]["data"].(map[string]any)["checked"]; ok {
		t.Fatal("null did not remove the key")
	}
}

// Size bounds: batch size, request bytes, element bytes, element count and
// board payload. Oversized input is refused with 413 or 422 and changes
// nothing.
func TestBoardBoundsRejectOversizedInput(t *testing.T) {
	f := newBoardFixture(t)
	id := f.create(t, f.ownerC, "board", "Bounds", "bounds")["id"].(string)
	ops := []map[string]any{}
	for i := 0; i <= boardMaxOpsPerBatch; i++ {
		ops = append(ops, setOp(fmt.Sprintf("e%d", i), "rect", 0, map[string]any{"x": i}))
	}
	if st, b := f.ops(t, f.ownerC, id, "too-many", ops...); st != 422 || b["error"].(map[string]any)["code"] != "board_limit" {
		t.Fatalf("101 ops: %d %v", st, b)
	}
	big := strings.Repeat("x", boardMaxRequestBytes)
	if st, b := f.ops(t, f.ownerC, id, "too-big", setOp("e1", "text", 0, map[string]any{"text": big})); st != 413 || b["error"].(map[string]any)["code"] != "board_payload_too_large" {
		t.Fatalf("oversized request: %d %v", st, b)
	}
	if st, _ := f.ops(t, f.ownerC, id, "long-text", setOp("e1", "text", 0, map[string]any{"text": strings.Repeat("y", boardMaxTextRunes+1)})); st != 422 {
		t.Fatal("text over the limit", st)
	}
	for name, data := range map[string]map[string]any{
		"unknown key":   {"script": "x"},
		"bad color":     {"color": "url(x)"},
		"far x":         {"x": 1e9},
		"many points":   {"points": make([]int, boardMaxPoints+1)},
		"string number": {"x": "1"},
		"bad order":     {"order": "A B"},
	} {
		if st, _ := f.ops(t, f.ownerC, id, "bad-"+strings.ReplaceAll(name, " ", "-"), setOp("e1", "line", 0, data)); st != 422 {
			t.Errorf("%s accepted: %d", name, st)
		}
	}
	for name, op := range map[string]map[string]any{
		"bad id":      setOp("has space", "rect", 0, map[string]any{}),
		"bad op":      {"op": "move", "id": "e1", "baseVersion": 0},
		"no kind":     setOp("e1", "", 0, map[string]any{}),
		"bad kind":    setOp("e1", "iframe", 0, map[string]any{}),
		"neg version": setOp("e1", "rect", -1, map[string]any{}),
	} {
		if st, _ := f.ops(t, f.ownerC, id, "op-"+strings.ReplaceAll(name, " ", "-"), op); st != 422 {
			t.Errorf("%s accepted: %d", name, st)
		}
	}
	if st, _ := f.ops(t, f.ownerC, id, ""); st != 422 {
		t.Fatal("empty batch / missing op key accepted", st)
	}
	// Element count and payload bounds (lowered for the test).
	defer func(n, p int) { boardMaxElements, boardMaxPayloadBytes = n, p }(boardMaxElements, boardMaxPayloadBytes)
	boardMaxElements = 3
	if st, _ := f.ops(t, f.ownerC, id, "fill", setOp("a", "rect", 0, nil), setOp("b", "rect", 0, nil), setOp("c", "rect", 0, nil)); st != 200 {
		t.Fatal("fill", st)
	}
	if st, b := f.ops(t, f.ownerC, id, "overflow", setOp("d", "rect", 0, nil)); st != 422 || b["error"].(map[string]any)["code"] != "board_limit" {
		t.Fatalf("element limit %d %v", st, b)
	}
	boardMaxElements, boardMaxPayloadBytes = 100, 200
	if st, b := f.ops(t, f.ownerC, id, "heavy", setOp("a", "", 1, map[string]any{"text": strings.Repeat("z", 300)})); st != 413 || b["error"].(map[string]any)["code"] != "board_payload_too_large" {
		t.Fatalf("payload limit %d %v", st, b)
	}
	var board ConnectBoard
	f.s.db.First(&board, "id=?", id)
	if board.Revision != 1 || board.ElementCount != 3 {
		t.Fatalf("refused input changed the board: %+v", board)
	}
	// Board count per room.
	defer func(n int) { boardMaxPerRoom = n }(boardMaxPerRoom)
	boardMaxPerRoom = 1
	if st, _, _ := req(t, f.s, "POST", f.root+"/boards", map[string]any{"clientBoardId": "second", "kind": "notes", "title": "Second"}, f.ownerC); st != 422 {
		t.Fatal("board limit per room", st)
	}
	for _, title := range []string{"", "   ", strings.Repeat("t", 121), "bad\x00title"} {
		if st, _, _ := req(t, f.s, "POST", f.root+"/boards", map[string]any{"clientBoardId": "t-" + fmt.Sprint(len(title)), "kind": "board", "title": title}, f.ownerC); st != 422 {
			t.Errorf("title %q accepted: %d", title, st)
		}
	}
}

// Access fails closed: an outsider, another tenant and an unauthenticated
// caller get the uniform 404/401; a reader who may not post (archived room)
// reads with edit=false and every write is refused.
func TestBoardAccessFailsClosed(t *testing.T) {
	f := newBoardFixture(t)
	id := f.create(t, f.ownerC, "board", "Private plan", "private")["id"].(string)
	f.ops(t, f.ownerC, id, "o1", setOp("s1", "sticky", 0, map[string]any{"text": "zirconledger"}))
	paths := []struct{ method, path string }{
		{"GET", f.root + "/boards"},
		{"GET", f.root + "/boards/" + id},
		{"GET", f.root + "/boards/" + id + "/changes?since=0"},
		{"POST", f.root + "/boards/" + id + "/ops"},
		{"POST", f.root + "/boards"},
		{"GET", "/api/companies/" + f.otherCID + "/conversations/" + f.room + "/boards/" + id},
	}
	body := map[string]any{"clientOpId": "x", "ops": []any{setOp("s9", "sticky", 0, nil)}}
	for _, c := range []*http.Cookie{f.outsiderC, f.eveC} {
		for _, p := range paths {
			var b any
			if p.method == "POST" {
				b = body
				if strings.HasSuffix(p.path, "/boards") {
					b = map[string]any{"clientBoardId": "x", "kind": "board", "title": "x"}
				}
			}
			if st, out, _ := req(t, f.s, p.method, p.path, b, c); st != 404 || strings.Contains(fmt.Sprint(out), "zirconledger") {
				t.Errorf("%s %s answered %d %v", p.method, p.path, st, out)
			}
		}
	}
	if st, _, _ := req(t, f.s, "GET", f.root+"/boards/"+id, nil, nil); st != 401 {
		t.Fatal("anonymous read", st)
	}
	// A board of another room is not reachable through this room.
	other := newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.outsider}, "group")
	if st, _, _ := req(t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+other+"/boards/"+id, nil, f.outsiderC); st != 404 {
		t.Fatal("board read through another room", st)
	}
	// Archived: read-only.
	if e := f.s.db.Model(&Conversation{}).Where("id=?", f.room).Update("archived", true).Error; e != nil {
		t.Fatal(e)
	}
	st, snap, _ := req(t, f.s, "GET", f.root+"/boards/"+id, nil, f.memberC)
	if st != 200 || snap["permissions"].(map[string]any)["edit"] != false {
		t.Fatalf("archived read %d %v", st, snap)
	}
	if st, _ := f.ops(t, f.memberC, id, "m1", setOp("s1", "", 1, map[string]any{"text": "edit"})); st != 403 {
		t.Fatal("archived edit", st)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/boards", map[string]any{"clientBoardId": "y", "kind": "board", "title": "y"}, f.memberC); st != 403 {
		t.Fatal("archived create", st)
	}
	if e := f.s.db.Model(&Conversation{}).Where("id=?", f.room).Update("archived", false).Error; e != nil {
		t.Fatal(e)
	}
	// Removal ends access at the next request.
	f.removeMember(t, f.room, f.member)
	if st, _, _ := req(t, f.s, "GET", f.root+"/boards/"+id, nil, f.memberC); st != 404 {
		t.Fatal("removed member reads the board", st)
	}
	if st, _ := f.ops(t, f.memberC, id, "m2", setOp("s1", "", 1, map[string]any{"text": "edit"})); st != 404 {
		t.Fatal("removed member edits the board", st)
	}
}

// Concurrent batches from several clients are serialized on the board row:
// revisions are gapless, every element ends at one version and every client
// reads the same state.
func TestBoardConcurrentBatchesConverge(t *testing.T) {
	f := newBoardFixture(t)
	id := f.create(t, f.ownerC, "board", "Race", "race")["id"].(string)
	f.ops(t, f.ownerC, id, "seed", setOp("shared", "sticky", 0, map[string]any{"text": "start"}))
	var wg sync.WaitGroup
	var mu sync.Mutex
	accepted, conflicts := 0, 0
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			c := f.ownerC
			if i%2 == 1 {
				c = f.memberC
			}
			payload, _ := json.Marshal(map[string]any{"clientOpId": fmt.Sprintf("race-%d", i), "ops": []any{
				setOp(fmt.Sprintf("own-%d", i), "rect", 0, map[string]any{"x": i}),
				setOp("shared", "", 1, map[string]any{"text": fmt.Sprintf("writer %d", i)}),
			}})
			r := httptest.NewRequest("POST", f.root+"/boards/"+id+"/ops", bytes.NewReader(payload))
			r.Header.Set("Content-Type", "application/json")
			r.AddCookie(c)
			w := httptest.NewRecorder()
			f.s.ServeHTTP(w, r)
			mu.Lock()
			defer mu.Unlock()
			switch w.Code {
			case 200:
				accepted++
			case 409:
				conflicts++
			default:
				t.Errorf("race %d: %d %s", i, w.Code, w.Body.String())
			}
		}(i)
	}
	wg.Wait()
	// Exactly one writer based on version 1 of the shared element wins.
	if accepted != 1 || conflicts != 7 {
		t.Fatalf("accepted %d, conflicts %d", accepted, conflicts)
	}
	var board ConnectBoard
	f.s.db.First(&board, "id=?", id)
	var revisions int64
	f.s.db.Model(&ConnectBoardRevision{}).Where("board_id=?", id).Count(&revisions)
	if board.Revision != 2 || revisions != 2 {
		t.Fatalf("revision %d, ledger %d", board.Revision, revisions)
	}
	_, a, _ := req(t, f.s, "GET", f.root+"/boards/"+id, nil, f.ownerC)
	_, m, _ := req(t, f.s, "GET", f.root+"/boards/"+id, nil, f.memberC)
	ja, _ := json.Marshal(a["elements"])
	jm, _ := json.Marshal(m["elements"])
	if string(ja) != string(jm) || len(boardElements(a)) != 2 {
		t.Fatalf("diverged or partial: %s / %s", ja, jm)
	}
}
