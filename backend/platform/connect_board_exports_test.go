package platform

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

type failingTestScanner struct{}

func (failingTestScanner) Scan(context.Context, io.Reader) error { return errors.New("clamd down") }

// T048.03: a board export is a protected artifact: stored and scanned
// through the T047 object store, counted against the exporter's quota,
// readable by exactly the people who can read the board, never through the
// media endpoints, and gone for anyone who loses access.
func TestBoardExportIsProtectedArtifact(t *testing.T) {
	f := newBoardFixture(t)
	f.useMediaStore(t)
	notes := f.create(t, f.ownerC, "notes", "Launch runbook", "notes")["id"].(string)
	f.ops(t, f.ownerC, notes, "n1",
		setOp("b1", "block", 0, map[string]any{"order": "a", "style": "h1", "text": "Steps"}),
		setOp("b2", "block", 0, map[string]any{"order": "b", "style": "todo", "text": "Rotate zirconledger keys", "checked": true}),
	)
	exports := f.root + "/boards/" + notes + "/exports"
	st, b, w := req(t, f.s, "POST", exports, map[string]any{"format": "markdown"}, f.memberC)
	if st != 200 {
		t.Fatalf("export %d %s", st, w.Body.String())
	}
	x := b["export"].(map[string]any)
	if x["state"] != "clean" || x["revision"] != float64(1) || x["fileName"] != "Launch runbook.md" || x["createdBy"] != f.member {
		t.Fatalf("export view %v", x)
	}
	download := exports + "/" + x["id"].(string) + "/download"
	st, _, w = req(t, f.s, "GET", download, nil, f.ownerC)
	body := w.Body.String()
	sum := sha256.Sum256(w.Body.Bytes())
	if st != 200 || !strings.Contains(body, "# Launch runbook") || !strings.Contains(body, "- [x] Rotate zirconledger keys") || hex.EncodeToString(sum[:]) != x["sha256"] {
		t.Fatalf("download %d %q", st, body)
	}
	if w.Header().Get("Cache-Control") != "private, no-store" || !strings.HasPrefix(w.Header().Get("Content-Disposition"), "attachment") || w.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("download headers %v", w.Header())
	}
	// The JSON export carries the revision and the ordered elements.
	_, jb, _ := req(t, f.s, "POST", exports, map[string]any{"format": "json"}, f.ownerC)
	jx := jb["export"].(map[string]any)
	_, _, w = req(t, f.s, "GET", exports+"/"+jx["id"].(string)+"/download", nil, f.memberC)
	var doc struct {
		Format string `json:"format"`
		Board  struct {
			Revision int64 `json:"revision"`
		} `json:"board"`
		Elements []struct {
			ID string `json:"id"`
		} `json:"elements"`
	}
	if e := json.Unmarshal(w.Body.Bytes(), &doc); e != nil || doc.Format != "connect.board.v1" || doc.Board.Revision != 1 || len(doc.Elements) != 2 || doc.Elements[0].ID != "b1" {
		t.Fatalf("json export %v %s", e, w.Body.String())
	}
	_, list, _ := req(t, f.s, "GET", exports, nil, f.memberC)
	if len(asList(list["exports"])) != 2 {
		t.Fatalf("export list %v", list)
	}
	// It is a media row of the room, stored through the media store and
	// counted toward the exporter's quota...
	var m CommunicationMedia
	var record ConnectBoardExport
	f.s.db.First(&record, "id=?", x["id"])
	f.s.db.First(&m, "id=?", record.MediaID)
	if m.State != "clean" || m.MessageID != "" || m.UserID != f.member || m.ConversationID != f.room || m.SHA256 != x["sha256"] {
		t.Fatalf("export media row %+v", m)
	}
	reader, e := f.s.opts.MediaStore.Open(withMediaCompany(context.Background(), f.cid), m.ID)
	if e != nil {
		t.Fatal("export not in the media store", e)
	}
	_ = reader.Close()
	// ...but never reachable through the media endpoints, even by its
	// creator, and never attachable to a message.
	for _, path := range []string{"/download", "/preview", "/parts"} {
		if st, _, _ := req(t, f.s, "GET", f.root+"/media/"+m.ID+path, nil, f.memberC); st != 404 {
			t.Errorf("media endpoint %s served the export: %d", path, st)
		}
	}
	if st, _, _ := req(t, f.s, "GET", f.root+"/files/"+m.ID, nil, f.memberC); st != 404 {
		t.Error("export resolved as a file link")
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/media/"+m.ID+"/abort", map[string]any{}, f.memberC); st != 404 {
		t.Error("export cancelled through the upload endpoint")
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/messages", map[string]any{"clientMessageId": "attach-export", "body": "x", "mediaIds": []string{m.ID}}, f.memberC); st != 404 {
		t.Error("export attached to a message", st)
	}
	// Outsiders, other tenants and another room's path are refused.
	for _, c := range []*http.Cookie{f.outsiderC, f.eveC} {
		for _, p := range []struct{ method, path string }{{"GET", download}, {"GET", exports}, {"POST", exports}} {
			var body any
			if p.method == "POST" {
				body = map[string]any{"format": "json"}
			}
			if st, _, _ := req(t, f.s, p.method, p.path, body, c); st != 404 {
				t.Errorf("%s %s by outsider: %d", p.method, p.path, st)
			}
		}
	}
	other := newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.outsider}, "group")
	if st, _, _ := req(t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+other+"/boards/"+notes+"/exports/"+x["id"].(string)+"/download", nil, f.outsiderC); st != 404 {
		t.Fatal("export through another room", st)
	}
	var audits int64
	f.s.db.Model(&Activity{}).Where("company_id=? AND task_id=? AND action=?", f.cid, "connect:board:"+notes, "connect_board_exported").Count(&audits)
	if audits != 2 {
		t.Fatalf("exports audited %d times", audits)
	}
	// Access loss revokes the export, including for its creator.
	f.removeMember(t, f.room, f.member)
	if st, _, _ := req(t, f.s, "GET", download, nil, f.memberC); st != 404 {
		t.Fatal("removed member downloads the export", st)
	}
	if st, _, _ := req(t, f.s, "GET", exports, nil, f.memberC); st != 404 {
		t.Fatal("removed member lists exports", st)
	}
	// Bad format.
	if st, _, _ := req(t, f.s, "POST", exports, map[string]any{"format": "pdf"}, f.ownerC); st != 422 {
		t.Fatal("unknown format", st)
	}
}

// The scanner gates an export like an upload: a reject is never readable,
// an outage leaves nothing behind, no scanner means no export.
func TestBoardExportIsScanGatedAndBounded(t *testing.T) {
	f := newBoardFixture(t)
	f.useMediaStore(t)
	board := f.create(t, f.ownerC, "board", "Canvas", "canvas")["id"].(string)
	f.ops(t, f.ownerC, board, "o1", setOp("s1", "sticky", 0, map[string]any{"text": "X5O!P%@AP"}))
	exports := f.root + "/boards/" + board + "/exports"
	count := func(state string) int64 {
		var n int64
		f.s.db.Model(&CommunicationMedia{}).Where("company_id=? AND conversation_id=? AND state=?", f.cid, f.room, state).Count(&n)
		return n
	}
	f.s.opts.MediaScanner = rejectingTestScanner{}
	if st, _, _ := req(t, f.s, "POST", exports, map[string]any{"format": "json"}, f.ownerC); st != 422 {
		t.Fatal("rejected export", st)
	}
	f.s.opts.MediaScanner = failingTestScanner{}
	if st, b, _ := req(t, f.s, "POST", exports, map[string]any{"format": "json"}, f.ownerC); st != 503 || b["error"].(map[string]any)["code"] != "media_scanner_unavailable" {
		t.Fatal("scanner outage", st, b)
	}
	f.s.opts.MediaScanner = nil
	if st, _, _ := req(t, f.s, "POST", exports, map[string]any{"format": "json"}, f.ownerC); st != 503 {
		t.Fatal("no scanner", st)
	}
	if count("clean") != 0 || count("reserved") != 0 || count("purged") != 2 {
		t.Fatalf("leftovers: clean %d reserved %d purged %d", count("clean"), count("reserved"), count("purged"))
	}
	_, list, _ := req(t, f.s, "GET", exports, nil, f.ownerC)
	if len(asList(list["exports"])) != 0 {
		t.Fatalf("failed exports listed: %v", list)
	}
	// Quota: the exporter's media quota bounds exports.
	f.s.opts.MediaScanner = cleanTestScanner{}
	f.s.opts.MediaUserQuotaBytes = 10
	if st, _, _ := req(t, f.s, "POST", exports, map[string]any{"format": "json"}, f.ownerC); st != 422 {
		t.Fatal("quota not applied", st)
	}
	f.s.opts.MediaUserQuotaBytes = 500 << 20
	// A person keeps a bounded number of exports of a board (the board
	// ceiling across people is covered in TestBoardExportCapsDeleteAndArchive).
	for i := 0; i < boardExportMaxPerUser; i++ {
		if st, _, w := req(t, f.s, "POST", exports, map[string]any{"format": "markdown"}, f.ownerC); st != 200 {
			t.Fatal(i, st, w.Body.String())
		}
	}
	if st, b, _ := req(t, f.s, "POST", exports, map[string]any{"format": "markdown"}, f.ownerC); st != 422 || b["error"].(map[string]any)["code"] != "board_limit" {
		t.Fatal("export bound", st, b)
	}
}
