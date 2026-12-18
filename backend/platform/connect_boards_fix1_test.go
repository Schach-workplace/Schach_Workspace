package platform

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

// T048 fix round 1: exports follow the history floor, are capped per person,
// can be deleted, and an archived room takes no new ones; boards can be
// deleted and their op ledger is pruned.

func (f *boardFixture) export(t *testing.T, c *http.Cookie, board string) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, f.s, "POST", f.root+"/boards/"+board+"/exports", map[string]any{"format": "markdown"}, c)
	x, _ := b["export"].(map[string]any)
	return st, x
}

func (f *boardFixture) exportIDs(t *testing.T, c *http.Cookie, board string) (int, map[string]bool) {
	t.Helper()
	st, b, _ := req(t, f.s, "GET", f.root+"/boards/"+board+"/exports", nil, c)
	out := map[string]bool{}
	for _, raw := range asList(b["exports"]) {
		out[raw.(map[string]any)["id"].(string)] = true
	}
	return st, out
}

func (f *boardFixture) mediaOf(t *testing.T, exportID string) CommunicationMedia {
	t.Helper()
	var x ConnectBoardExport
	var m CommunicationMedia
	if e := f.s.db.First(&x, "id=?", exportID).Error; e != nil {
		t.Fatal(e)
	}
	if e := f.s.db.First(&m, "id=?", x.MediaID).Error; e != nil {
		t.Fatal(e)
	}
	return m
}

// An export is a frozen copy and part of the room's history: a member
// removed and re-added does not list or download what was exported before
// the re-add (even with no message in between), while a member whose
// history starts at the beginning reads every export.
func TestBoardExportFollowsHistoryFloor(t *testing.T) {
	f := newBoardFixture(t)
	f.useMediaStore(t)
	board := f.create(t, f.ownerC, "board", "Roadmap", "roadmap")["id"].(string)
	f.ops(t, f.ownerC, board, "o1", setOp("s1", "sticky", 0, map[string]any{"text": "public plan"}))
	_, before := f.export(t, f.ownerC, board)
	if st, ids := f.exportIDs(t, f.memberC, board); st != 200 || !ids[before["id"].(string)] {
		t.Fatal("member cannot list an export made while in the room", st, ids)
	}
	// Bob (the member) is removed; a secret is added, exported and deleted.
	f.setMember(t, f.room, f.member, false)
	st, b := f.ops(t, f.ownerC, board, "o2", setOp("secret", "sticky", 0, map[string]any{"text": "zirconledger"}))
	if st != 200 {
		t.Fatal(st, b)
	}
	st, during := f.export(t, f.ownerC, board)
	if st != 200 {
		t.Fatal("export while member is out", st)
	}
	if st, _ := f.ops(t, f.ownerC, board, "o3", map[string]any{"op": "delete", "id": "secret", "baseVersion": 1}); st != 200 {
		t.Fatal("delete secret", st)
	}
	f.setMember(t, f.room, f.member, true)
	// The live board is room state: Bob reads it again (without the secret).
	if st, _, _ := req(t, f.s, "GET", f.root+"/boards/"+board, nil, f.memberC); st != 200 {
		t.Fatal("re-added member cannot read the live board", st)
	}
	st, ids := f.exportIDs(t, f.memberC, board)
	if st != 200 || ids[during["id"].(string)] || ids[before["id"].(string)] {
		t.Fatalf("re-added member lists exports from before the re-add: %d %v", st, ids)
	}
	for _, x := range []map[string]any{during, before} {
		if st, _, w := req(t, f.s, "GET", f.root+"/boards/"+board+"/exports/"+x["id"].(string)+"/download", nil, f.memberC); st != 404 {
			t.Fatalf("re-added member downloads %v: %d %s", x["id"], st, w.Body.String())
		}
	}
	// An export made after the re-add is readable.
	_, after := f.export(t, f.ownerC, board)
	if _, ids := f.exportIDs(t, f.memberC, board); !ids[after["id"].(string)] || len(ids) != 1 {
		t.Fatalf("export after the re-add: %v", ids)
	}
	if st, _, w := req(t, f.s, "GET", f.root+"/boards/"+board+"/exports/"+after["id"].(string)+"/download", nil, f.memberC); st != 200 {
		t.Fatal("download after re-add", st, w.Body.String())
	}
	// A new member of the private group reads the full history, exports too.
	f.setMember(t, f.room, f.outsider, true)
	if _, ids := f.exportIDs(t, f.outsiderC, board); len(ids) != 3 {
		t.Fatalf("new member with full history: %v", ids)
	}
	// The owner still reads all of them.
	if _, ids := f.exportIDs(t, f.ownerC, board); len(ids) != 3 {
		t.Fatalf("owner: %v", ids)
	}
}

func TestBoardExportCapsDeleteAndArchive(t *testing.T) {
	f := newBoardFixture(t)
	f.useMediaStore(t)
	board := f.create(t, f.ownerC, "board", "Canvas", "canvas")["id"].(string)
	f.ops(t, f.ownerC, board, "o1", setOp("s1", "sticky", 0, map[string]any{"text": "x"}))
	exports := f.root + "/boards/" + board + "/exports"
	// Per person and board: five live exports.
	mine := []string{}
	for i := 0; i < boardExportMaxPerUser; i++ {
		st, x := f.export(t, f.memberC, board)
		if st != 200 {
			t.Fatal(i, st)
		}
		mine = append(mine, x["id"].(string))
	}
	st, b, _ := req(t, f.s, "POST", exports, map[string]any{"format": "json"}, f.memberC)
	if st != 422 || b["error"].(map[string]any)["code"] != "board_limit" {
		t.Fatal("per-user cap", st, b)
	}
	// Someone else still exports.
	st, ownerExport := f.export(t, f.ownerC, board)
	if st != 200 {
		t.Fatal("owner export blocked by the member's exports", st)
	}
	// The board ceiling applies across people.
	saved := boardExportMaxPerBoard
	boardExportMaxPerBoard = boardExportMaxPerUser + 2
	t.Cleanup(func() { boardExportMaxPerBoard = saved })
	if st, _ := f.export(t, f.ownerC, board); st != 200 {
		t.Fatal("owner second export", st)
	}
	if st, _ := f.export(t, f.ownerC, board); st != 422 {
		t.Fatal("board ceiling", st)
	}
	boardExportMaxPerBoard = saved

	// Delete: outsiders and other tenants get 404, another member 403.
	del := func(c *http.Cookie, id string) int {
		st, _, _ := req(t, f.s, "DELETE", exports+"/"+id, nil, c)
		return st
	}
	for _, c := range []*http.Cookie{f.outsiderC, f.eveC} {
		if st := del(c, mine[0]); st != 404 {
			t.Fatal("outsider delete", st)
		}
	}
	if st := del(f.memberC, ownerExport["id"].(string)); st != 403 {
		t.Fatal("member deletes the owner's export", st)
	}
	// The exporter deletes their own: media purged, bytes gone, audited.
	m := f.mediaOf(t, mine[0])
	if st := del(f.memberC, mine[0]); st != 200 {
		t.Fatal("exporter delete", st)
	}
	var after CommunicationMedia
	f.s.db.First(&after, "id=?", m.ID)
	if after.State != "purged" {
		t.Fatal("export media not purged", after.State)
	}
	if r, e := f.s.opts.MediaStore.Open(withMediaCompany(context.Background(), f.cid), m.ID); e == nil {
		_ = r.Close()
		t.Fatal("export bytes kept")
	}
	var rows int64
	f.s.db.Model(&ConnectBoardExport{}).Where("id=?", mine[0]).Count(&rows)
	if rows != 0 {
		t.Fatal("export row kept")
	}
	var audits int64
	f.s.db.Model(&Activity{}).Where("company_id=? AND task_id=? AND action=?", f.cid, "connect:board:"+board, "connect_board_export_deleted").Count(&audits)
	if audits != 1 {
		t.Fatal("delete audited", audits)
	}
	if st := del(f.memberC, mine[0]); st != 404 {
		t.Fatal("second delete", st)
	}
	if st, _, _ := req(t, f.s, "GET", exports+"/"+mine[0]+"/download", nil, f.ownerC); st != 404 {
		t.Fatal("deleted export downloads", st)
	}
	// The slot is free again.
	if st, _ := f.export(t, f.memberC, board); st != 200 {
		t.Fatal("export after delete", st)
	}
	// A room manager (the group owner) deletes anyone's export.
	if st := del(f.ownerC, mine[1]); st != 200 {
		t.Fatal("manager delete", st)
	}
	// Archived: no new exports, listing and the exporter's own delete still work.
	if e := f.s.db.Model(&Conversation{}).Where("id=?", f.room).Update("archived", true).Error; e != nil {
		t.Fatal(e)
	}
	_, snap, _ := req(t, f.s, "GET", f.root+"/boards/"+board, nil, f.memberC)
	if snap["permissions"].(map[string]any)["export"] != false {
		t.Fatal("archived snapshot offers export", snap["permissions"])
	}
	if st, _ := f.export(t, f.ownerC, board); st != 403 {
		t.Fatal("archived export", st)
	}
	if st, ids := f.exportIDs(t, f.memberC, board); st != 200 || len(ids) == 0 {
		t.Fatal("archived list", st)
	}
	if st := del(f.memberC, mine[2]); st != 200 {
		t.Fatal("exporter delete in archive", st)
	}
	if st := del(f.ownerC, mine[3]); st != 403 {
		t.Fatal("manager delete of another's export in archive", st)
	}
}

func TestBoardDeleteAndRevisionPrune(t *testing.T) {
	f := newBoardFixture(t)
	f.useMediaStore(t)
	// The op ledger keeps the last revisions only.
	savedKeep, savedEvery := boardKeepRevisions, boardPruneEvery
	boardKeepRevisions, boardPruneEvery = 10, 5
	t.Cleanup(func() { boardKeepRevisions, boardPruneEvery = savedKeep, savedEvery })
	board := f.create(t, f.ownerC, "board", "Busy", "busy")["id"].(string)
	version := int64(0)
	for i := 1; i <= 32; i++ {
		kind := ""
		if i == 1 {
			kind = "sticky"
		}
		if st, b := f.ops(t, f.ownerC, board, "k"+strconv.Itoa(i), setOp("s1", kind, version, map[string]any{"x": i})); st != 200 {
			t.Fatal(i, st, b)
		}
		version++
	}
	var kept, oldest int64
	f.s.db.Model(&ConnectBoardRevision{}).Where("board_id=?", board).Count(&kept)
	f.s.db.Model(&ConnectBoardRevision{}).Where("board_id=?", board).Select("MIN(revision)").Scan(&oldest)
	if kept > boardKeepRevisions+boardPruneEvery || oldest <= 30-boardKeepRevisions-boardPruneEvery {
		t.Fatalf("ledger kept %d rows from %d", kept, oldest)
	}
	// A recent key still replays.
	if st, b := f.ops(t, f.ownerC, board, "k32", setOp("s1", "", 31, map[string]any{"x": 32})); st != 200 || b["replayed"] != true {
		t.Fatal("recent replay", st, b)
	}

	// Delete: the creator (while they can edit) or a room manager.
	saved := boardMaxPerRoom
	boardMaxPerRoom = 3
	t.Cleanup(func() { boardMaxPerRoom = saved })
	mine := f.create(t, f.memberC, "notes", "Member notes", "member-notes")["id"].(string)
	f.ops(t, f.memberC, mine, "m1", setOp("b1", "block", 0, map[string]any{"order": "a", "text": "zirconledger"}))
	st, x := f.export(t, f.memberC, mine)
	if st != 200 {
		t.Fatal("export", st)
	}
	f.create(t, f.memberC, "board", "Third", "third")
	if st, _, _ := req(t, f.s, "POST", f.root+"/boards", map[string]any{"clientBoardId": "fourth", "kind": "board", "title": "Fourth"}, f.memberC); st != 422 {
		t.Fatal("room board cap", st)
	}
	for _, c := range []*http.Cookie{f.outsiderC, f.eveC} {
		if st, _, _ := req(t, f.s, "DELETE", f.root+"/boards/"+mine, nil, c); st != 404 {
			t.Fatal("outsider delete", st)
		}
	}
	if st, _, _ := req(t, f.s, "DELETE", f.root+"/boards/"+board, nil, f.memberC); st != 403 {
		t.Fatal("member deletes the owner's board", st)
	}
	m := f.mediaOf(t, x["id"].(string))
	if st, _, w := req(t, f.s, "DELETE", f.root+"/boards/"+mine, nil, f.memberC); st != 200 {
		t.Fatal("creator delete", st, w.Body.String())
	}
	for _, model := range []any{&ConnectBoard{}, &ConnectBoardElement{}, &ConnectBoardRevision{}, &ConnectBoardExport{}} {
		var n int64
		column := "board_id"
		if _, ok := model.(*ConnectBoard); ok {
			column = "id"
		}
		f.s.db.Model(model).Where(column+"=?", mine).Count(&n)
		if n != 0 {
			t.Fatalf("%T rows kept: %d", model, n)
		}
	}
	var purged CommunicationMedia
	f.s.db.First(&purged, "id=?", m.ID)
	if purged.State != "purged" {
		t.Fatal("export media of a deleted board", purged.State)
	}
	if r, e := f.s.opts.MediaStore.Open(withMediaCompany(context.Background(), f.cid), m.ID); e == nil {
		_ = r.Close()
		t.Fatal("export bytes of a deleted board kept")
	}
	var audits int64
	f.s.db.Model(&Activity{}).Where("company_id=? AND task_id=? AND action=?", f.cid, "connect:board:"+mine, "connect_board_deleted").Count(&audits)
	if audits != 1 {
		t.Fatal("board delete audited", audits)
	}
	if st, _, _ := req(t, f.s, "GET", f.root+"/boards/"+mine, nil, f.memberC); st != 404 {
		t.Fatal("deleted board readable", st)
	}
	// The slot is free again; a manager deletes a board of someone else.
	other := f.create(t, f.memberC, "board", "Fourth", "fourth")["id"].(string)
	if st, _, _ := req(t, f.s, "DELETE", f.root+"/boards/"+other, nil, f.ownerC); st != 200 {
		t.Fatal("manager delete", st)
	}
	// A creator who can no longer edit cannot delete.
	if e := f.s.db.Model(&Conversation{}).Where("id=?", f.room).Update("archived", true).Error; e != nil {
		t.Fatal(e)
	}
	third := ""
	_, list, _ := req(t, f.s, "GET", f.root+"/boards", nil, f.memberC)
	for _, raw := range asList(list["boards"]) {
		if raw.(map[string]any)["title"] == "Third" {
			third = raw.(map[string]any)["id"].(string)
		}
	}
	if st, _, _ := req(t, f.s, "DELETE", f.root+"/boards/"+third, nil, f.memberC); st != 403 {
		t.Fatal("archived delete", st)
	}
}

// The personal cap counts the exports a person can see: after a removal and
// re-add their earlier exports are hidden (and cannot be deleted by them),
// so those must not block new ones. They still fill the board's ceiling.
func TestBoardExportCapCountsVisibleExports(t *testing.T) {
	f := newBoardFixture(t)
	f.useMediaStore(t)
	board := f.create(t, f.ownerC, "board", "Canvas", "canvas")["id"].(string)
	fill := func() {
		t.Helper()
		for i := 0; i < boardExportMaxPerUser; i++ {
			if st, _ := f.export(t, f.memberC, board); st != 200 {
				t.Fatal("export", i, st)
			}
		}
		if st, _ := f.export(t, f.memberC, board); st != 422 {
			t.Fatal("personal cap", st)
		}
	}
	fill()
	f.setMember(t, f.room, f.member, false)
	f.setMember(t, f.room, f.member, true)
	if st, ids := f.exportIDs(t, f.memberC, board); st != 200 || len(ids) != 0 {
		t.Fatal("re-added member sees earlier exports", st, ids)
	}
	// A whole new allowance, capped again, and every export now visible.
	fill()
	if _, ids := f.exportIDs(t, f.memberC, board); len(ids) != boardExportMaxPerUser {
		t.Fatal("visible exports at the cap", ids)
	}
	// The ceiling counts the hidden ones too.
	saved := boardExportMaxPerBoard
	boardExportMaxPerBoard = 2 * boardExportMaxPerUser
	t.Cleanup(func() { boardExportMaxPerBoard = saved })
	if st, _ := f.export(t, f.ownerC, board); st != 422 {
		t.Fatal("board ceiling ignores hidden exports", st)
	}
}

// An export belongs to the moment its content was read. A member re-added
// between that read and the reservation does not read the older content,
// whether or not a message was posted in between.
func TestBoardExportKeepsReadTimeHistory(t *testing.T) {
	for _, message := range []bool{false, true} {
		t.Run("message="+strconv.FormatBool(message), func(t *testing.T) {
			f := newBoardFixture(t)
			f.useMediaStore(t)
			board := f.create(t, f.ownerC, "board", "Canvas", "canvas")["id"].(string)
			f.setMember(t, f.room, f.member, false)
			if st, b := f.ops(t, f.ownerC, board, "o1", setOp("secret", "sticky", 0, map[string]any{"text": "zirconledger"})); st != 200 {
				t.Fatal(st, b)
			}
			r := httptest.NewRequest("POST", f.root+"/boards/"+board+"/exports", nil)
			r.SetPathValue("cid", f.cid)
			r.SetPathValue("id", f.room)
			r.SetPathValue("bid", board)
			r.AddCookie(f.ownerC)
			snap, e := f.s.readBoardExport(r, "markdown")
			if e != nil || !strings.Contains(string(snap.content), "zirconledger") {
				t.Fatal("read", e, string(snap.content))
			}
			// Before the reservation the secret goes and the member returns.
			if st, _ := f.ops(t, f.ownerC, board, "o2", map[string]any{"op": "delete", "id": "secret", "baseVersion": 1}); st != 200 {
				t.Fatal("delete", st)
			}
			if message {
				financeOK(t, f.s, "POST", f.root+"/messages", map[string]any{"clientMessageId": "between", "body": "between"}, f.ownerC)
			}
			f.setMember(t, f.room, f.member, true)
			view, e := f.s.saveBoardExport(r, snap)
			if e != nil {
				t.Fatal("save", e)
			}
			if _, ids := f.exportIDs(t, f.memberC, board); len(ids) != 0 {
				t.Fatal("re-added member lists the older snapshot", ids)
			}
			path := f.root + "/boards/" + board + "/exports/" + view.ID + "/download"
			if st, _, _ := req(t, f.s, "GET", path, nil, f.memberC); st != 404 {
				t.Fatal("re-added member downloads the older snapshot", st)
			}
			if st, _, w := req(t, f.s, "GET", path, nil, f.ownerC); st != 200 || !strings.Contains(w.Body.String(), "zirconledger") {
				t.Fatal("owner download", st)
			}
		})
	}
}

// Once an export is deleted (itself or with its board), its purged media row
// answers like a missing file on every generic media route, also to its
// creator: no state, no successful cancel, no conflict that confirms it.
func TestDeletedBoardExportMediaIsHidden(t *testing.T) {
	f := newBoardFixture(t)
	f.useMediaStore(t)
	board := f.create(t, f.memberC, "board", "Canvas", "canvas")["id"].(string)
	f.ops(t, f.memberC, board, "o1", setOp("s1", "sticky", 0, map[string]any{"text": "x"}))
	export := func() (string, string) {
		st, x := f.export(t, f.memberC, board)
		if st != 200 {
			t.Fatal("export", st)
		}
		id := x["id"].(string)
		return id, f.mediaOf(t, id).ID
	}
	one, oneMedia := export()
	_, twoMedia := export()
	// An export whose scan was refused is purged already when its board goes.
	f.s.opts.MediaScanner = rejectingTestScanner{}
	if st, _ := f.export(t, f.memberC, board); st != 422 {
		t.Fatal("refused export", st)
	}
	f.s.opts.MediaScanner = cleanTestScanner{}
	var refused CommunicationMedia
	if e := f.s.db.First(&refused, "company_id=? AND conversation_id=? AND state=?", f.cid, f.room, "purged").Error; e != nil {
		t.Fatal(e)
	}
	hidden := func(when, id string) {
		t.Helper()
		for _, p := range []struct{ method, path string }{
			{"GET", "/parts"}, {"GET", "/download"}, {"GET", "/preview"},
			{"POST", "/upload"}, {"POST", "/finalize"}, {"POST", "/complete"}, {"POST", "/abort"},
		} {
			var body any
			if p.method == "POST" {
				body = map[string]any{}
			}
			if st, b, _ := req(t, f.s, p.method, f.root+"/media/"+id+p.path, body, f.memberC); st != 404 {
				t.Errorf("%s: %s %s answered its creator %d %v", when, p.method, p.path, st, b)
			}
		}
		if st, _, _ := req(t, f.s, "GET", f.root+"/files/"+id, nil, f.memberC); st != 404 {
			t.Errorf("%s: file link answered %d", when, st)
		}
	}
	// A legal hold keeps the export from its creator too (T051 review).
	hold := ConnectRetentionHold{ID: newID("hold"), CompanyID: f.cid, Kind: "board_exports", Reason: "x", PlacedBy: f.owner, PlacedAt: time.Now().UTC()}
	if e := f.s.db.Create(&hold).Error; e != nil {
		t.Fatal(e)
	}
	if st, b, _ := req(t, f.s, "DELETE", f.root+"/boards/"+board+"/exports/"+one, nil, f.memberC); st != 409 || errorCode(b) != "on_hold" {
		t.Fatalf("an export on hold was deleted: %d %v", st, b)
	}
	if e := f.s.db.Model(&hold).Updates(map[string]any{"released_at": time.Now().UTC(), "released_by": f.owner}).Error; e != nil {
		t.Fatal(e)
	}
	if st, _, _ := req(t, f.s, "DELETE", f.root+"/boards/"+board+"/exports/"+one, nil, f.memberC); st != 200 {
		t.Fatal("delete export", st)
	}
	hidden("export deleted", oneMedia)
	if st, _, _ := req(t, f.s, "DELETE", f.root+"/boards/"+board, nil, f.memberC); st != 200 {
		t.Fatal("delete board", st)
	}
	hidden("board deleted", twoMedia)
	hidden("refused export, board deleted", refused.ID)
}
