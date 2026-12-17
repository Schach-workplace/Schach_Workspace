package platform

import (
	"net/http"
	"net/url"
	"testing"
)

func (f *boardFixture) useMediaStore(t *testing.T) {
	t.Helper()
	files, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	f.s.opts.MediaStore, f.s.opts.MediaScanner = files, cleanTestScanner{}
}

func fileIDs(b map[string]any) []string {
	ids := []string{}
	for _, raw := range asList(b["files"]) {
		ids = append(ids, raw.(map[string]any)["id"].(string))
	}
	return ids
}

// T048.01: the files tab lists the attachments of the messages the reader
// can read, newest first, in pages; pending uploads, removed messages and
// other rooms never appear.
func TestChannelFilesListing(t *testing.T) {
	f := newBoardFixture(t)
	f.useMediaStore(t)
	ids := []string{}
	for i, name := range []string{"one.txt", "two.txt", "three.txt"} {
		m := uploadCleanTestMedia(t, f.s, f.ownerC, f.cid, f.room, name, []byte("file "+name))
		financeOK(t, f.s, "POST", f.root+"/messages", map[string]any{"clientMessageId": "files-" + name, "body": "Attached " + name, "mediaIds": []string{m}}, f.ownerC)
		ids = append(ids, m)
		_ = i
	}
	// A pending upload of the member and a file on a removed message.
	pending := financeOK(t, f.s, "POST", f.root+"/media", map[string]any{"fileName": "pending.txt", "size": 4, "sha256": sha256Hex([]byte("pend"))}, f.memberC)["id"].(string)
	gone := uploadCleanTestMedia(t, f.s, f.memberC, f.cid, f.room, "gone.txt", []byte("gone file"))
	msg := financeOK(t, f.s, "POST", f.root+"/messages", map[string]any{"clientMessageId": "files-gone", "body": "Soon removed", "mediaIds": []string{gone}}, f.memberC)["message"].(map[string]any)["id"].(string)
	financeOK(t, f.s, "PATCH", f.root+"/messages/"+msg, map[string]any{"expectedRevision": 1, "removed": true}, f.memberC)
	st, b, w := req(t, f.s, "GET", f.root+"/files?limit=2", nil, f.memberC)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	page := fileIDs(b)
	if len(page) != 2 || page[0] != ids[2] || page[1] != ids[1] || b["nextCursor"] == nil {
		t.Fatalf("first page %v (want %v %v) %v", page, ids[2], ids[1], b)
	}
	first := asList(b["files"])[0].(map[string]any)
	if first["fileName"] != "three.txt" || first["kind"] != "document" || first["messageId"] == "" || first["state"] != "clean" {
		t.Fatalf("file view %v", first)
	}
	_, b, _ = req(t, f.s, "GET", f.root+"/files?limit=2&before="+url.QueryEscape(b["nextCursor"].(string)), nil, f.memberC)
	if rest := fileIDs(b); len(rest) != 1 || rest[0] != ids[0] || b["nextCursor"] != nil {
		t.Fatalf("second page %v %v", rest, b)
	}
	_, b, _ = req(t, f.s, "GET", f.root+"/files", nil, f.memberC)
	for _, id := range fileIDs(b) {
		if id == pending || id == gone {
			t.Fatalf("listed %s: %v", id, fileIDs(b))
		}
	}
	for _, bad := range []string{"?limit=0", "?limit=101", "?before=x", "?before=1:bad%20id"} {
		if st, _, _ := req(t, f.s, "GET", f.root+"/files"+bad, nil, f.memberC); st != 422 {
			t.Errorf("%s accepted: %d", bad, st)
		}
	}
	for _, c := range []*http.Cookie{f.outsiderC, f.eveC} {
		if st, _, _ := req(t, f.s, "GET", f.root+"/files", nil, c); st != 404 {
			t.Fatal("outsider lists files", st)
		}
	}
	if st, _, _ := req(t, f.s, "GET", "/api/companies/"+f.otherCID+"/conversations/"+f.room+"/files", nil, f.eveC); st != 404 {
		t.Fatal("other tenant path", st)
	}
}

// QA-048-02 and E027 "restricted file denied": a link to a file is resolved
// in the file's source room with the reader's own access. A person who can
// read the room where the link was posted, but not the source room, is
// denied; losing access to the source ends the link.
func TestFileLinksAreIndependentlyScoped(t *testing.T) {
	f := newBoardFixture(t)
	f.useMediaStore(t)
	// The private source room holds the owner and member; the shared room
	// also holds the outsider (the "guest" of the shared channel).
	file := uploadCleanTestMedia(t, f.s, f.ownerC, f.cid, f.room, "restricted.txt", []byte("restricted plan"))
	financeOK(t, f.s, "POST", f.root+"/messages", map[string]any{"clientMessageId": "restricted", "body": "Plan", "mediaIds": []string{file}}, f.ownerC)
	shared := newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.member, f.outsider}, "group")
	link := "http://localhost:5173/#connect?company=" + f.cid + "&conversation=" + f.room + "&file=" + file
	sendMessage(t, f.s, f.ownerC, f.cid, shared, "link", "See "+link)
	resolve := f.root + "/files/" + file
	st, b, _ := req(t, f.s, "GET", resolve, nil, f.memberC)
	if st != 200 || b["file"].(map[string]any)["fileName"] != "restricted.txt" {
		t.Fatalf("member opens the link: %d %v", st, b)
	}
	// The guest reads the shared room, but has no access to the source.
	if st, _, _ := req(t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+shared+"/messages", nil, f.outsiderC); st != 200 {
		t.Fatal("guest cannot read the shared room", st)
	}
	for _, path := range []string{resolve, f.root + "/media/" + file + "/download", "/api/companies/" + f.cid + "/conversations/" + shared + "/files/" + file, "/api/companies/" + f.cid + "/conversations/" + shared + "/media/" + file + "/download"} {
		if st, out, _ := req(t, f.s, "GET", path, nil, f.outsiderC); st != 404 || out["file"] != nil {
			t.Errorf("guest opened %s: %d %v", path, st, out)
		}
	}
	if st, _, _ := req(t, f.s, "GET", "/api/companies/"+f.otherCID+"/conversations/"+f.room+"/files/"+file, nil, f.eveC); st != 404 {
		t.Fatal("other tenant opens the link", st)
	}
	// An unbound (pending) upload is not linkable, even for its owner.
	pending := financeOK(t, f.s, "POST", f.root+"/media", map[string]any{"fileName": "pending.txt", "size": 4, "sha256": sha256Hex([]byte("pend"))}, f.memberC)["id"].(string)
	if st, _, _ := req(t, f.s, "GET", f.root+"/files/"+pending, nil, f.memberC); st != 404 {
		t.Fatal("pending upload resolved as a link", st)
	}
	// Access loss revokes the link.
	f.removeMember(t, f.room, f.member)
	if st, _, _ := req(t, f.s, "GET", resolve, nil, f.memberC); st != 404 {
		t.Fatal("removed member still opens the link", st)
	}
}
