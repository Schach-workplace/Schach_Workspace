package platform

import (
	"errors"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"
)

func storageView(t *testing.T, s *Server, cid, query string, c *http.Cookie) (map[string]any, []map[string]any) {
	t.Helper()
	v := financeOK(t, s, "GET", "/api/companies/"+cid+"/storage"+query, nil, c)
	items := []map[string]any{}
	for _, one := range asList(v["items"]) {
		items = append(items, one.(map[string]any))
	}
	return v, items
}

func storageKindSum(t *testing.T, v map[string]any, kind string) (int, int) {
	t.Helper()
	for _, one := range asList(v["kinds"]) {
		if sum := one.(map[string]any); sum["kind"] == kind {
			return int(sum["count"].(float64)), int(sum["bytes"].(float64))
		}
	}
	t.Fatalf("no kind %s in %v", kind, v)
	return 0, 0
}

// A person sees what they stored, and only that. Deleting gives the space back,
// removes the one copy for everybody, and the message says so.
func TestPersonalStorageListsAndDeletesOwnFiles(t *testing.T) {
	s, ownerC, cid, owner, uid, memberC := conversationFixture(t)
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.MediaStore, s.opts.MediaScanner = store, cleanTestScanner{}
	room := newConversation(t, s, ownerC, cid, []string{owner, uid}, "group")
	private := newConversation(t, s, ownerC, cid, []string{owner, uid}, "dm")
	root := "/api/companies/" + cid
	send := func(c *http.Cookie, conversation, name, content string) (string, string) {
		t.Helper()
		mid := uploadCleanTestMedia(t, s, c, cid, conversation, name, []byte(content))
		m := financeOK(t, s, "POST", root+"/conversations/"+conversation+"/messages", map[string]any{"clientMessageId": newID("c"), "body": name, "mediaIds": []string{mid}}, c)["message"].(map[string]any)
		return mid, m["id"].(string)
	}
	small, smallMessage := send(memberC, room, "plan.pdf", "%PDF-1.4\nsmall\n%%EOF\n")
	large, _ := send(memberC, private, "notes.txt", strings.Repeat("The panels are on site. ", 40))
	foreign, _ := send(ownerC, room, "owner.txt", "Only of the owner")

	v, items := storageView(t, s, cid, "", memberC)
	if len(items) != 2 || items[0]["id"] != large || items[1]["id"] != small || v["limitBytes"].(float64) != 5<<30 {
		t.Fatalf("list: %v", v)
	}
	if items[0]["roomKind"] != "dm" || items[0]["roomTitle"] == "" || items[1]["canOpen"] != true || items[1]["messageId"] != smallMessage {
		t.Fatalf("names: %v", items)
	}
	count, bytes := storageKindSum(t, v, "document")
	if count != 2 || float64(bytes) != v["usedBytes"] {
		t.Fatalf("statistics: %v", v)
	}
	if _, items := storageView(t, s, cid, "?kind=image", memberC); len(items) != 0 {
		t.Fatalf("filter: %v", items)
	}
	if _, items := storageView(t, s, cid, "?kind=document&sort=large", memberC); len(items) != 2 || items[0]["id"] != large {
		t.Fatalf("sort: %v", items)
	}
	for _, bad := range []string{"?kind=secret", "?sort=name", "?offset=-1", "?offset=x"} {
		if st, _, _ := req(t, s, "GET", root+"/storage"+bad, nil, memberC); st != 422 {
			t.Fatal(bad, st)
		}
	}

	// Somebody else's file does not exist here, also not for the founder
	if st, _, _ := req(t, s, "DELETE", root+"/storage/file/"+foreign, nil, memberC); st != 404 {
		t.Fatal("foreign file", st)
	}
	if st, _, _ := req(t, s, "DELETE", root+"/storage/file/"+small, nil, ownerC); st != 404 {
		t.Fatal("file of another person", st)
	}
	// A hold of the company keeps it
	hold := ConnectRetentionHold{ID: newID("hold"), CompanyID: cid, Kind: "files", Reason: "x", PlacedBy: owner, PlacedAt: time.Now().UTC()}
	if e := s.db.Create(&hold).Error; e != nil {
		t.Fatal(e)
	}
	if st, b, _ := req(t, s, "DELETE", root+"/storage/file/"+small, nil, memberC); st != 409 || storeCode(b) != "on_hold" {
		t.Fatal("held file", st, b)
	}
	now := time.Now().UTC()
	if e := s.db.Model(&hold).Update("released_at", &now).Error; e != nil {
		t.Fatal(e)
	}

	financeOK(t, s, "DELETE", root+"/storage/file/"+small, nil, memberC)
	after, items := storageView(t, s, cid, "", memberC)
	if len(items) != 1 || after["usedBytes"].(float64) >= v["usedBytes"].(float64) {
		t.Fatalf("after: %v", after)
	}
	if st, _, _ := req(t, s, "GET", root+"/conversations/"+room+"/media/"+small+"/download", nil, ownerC); st != 404 {
		t.Fatal("the other person still has the file", st)
	}
	if _, e := store.Stat(t.Context(), small); !errors.Is(e, os.ErrNotExist) {
		t.Fatalf("bytes kept: %v", e)
	}
	history := financeOK(t, s, "GET", root+"/conversations/"+room+"/messages", nil, ownerC)
	found := false
	for _, one := range asList(history["messages"]) {
		m := one.(map[string]any)
		if m["id"] != smallMessage {
			continue
		}
		found = true
		if m["removed"] == true || m["body"] != "plan.pdf" || len(asList(m["deletedMediaIds"])) != 1 || asList(m["deletedMediaIds"])[0] != small || m["documents"] != nil {
			t.Fatalf("message: %v", m)
		}
	}
	if !found {
		t.Fatal("message gone")
	}
	if st, _, _ := req(t, s, "DELETE", root+"/storage/file/"+small, nil, memberC); st != 404 {
		t.Fatal("deleted twice", st)
	}
}

// The space belongs to the person: another person who uses much does not stop
// them, and a full storage says what to do. A removed message gives space back.
func TestPersonalStorageLimitIsForEachPerson(t *testing.T) {
	s, ownerC, cid, owner, uid, memberC := conversationFixture(t)
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.MediaStore, s.opts.MediaScanner = store, cleanTestScanner{}
	room := newConversation(t, s, ownerC, cid, []string{owner, uid}, "group")
	root := "/api/companies/" + cid + "/conversations/" + room
	content := []byte(strings.Repeat("x", 600))
	s.opts.MediaUserQuotaBytes = 1000
	mid := uploadCleanTestMedia(t, s, ownerC, cid, room, "a.txt", content)
	m := financeOK(t, s, "POST", root+"/messages", map[string]any{"clientMessageId": "a", "body": "a", "mediaIds": []string{mid}}, ownerC)["message"].(map[string]any)
	reserve := func(c *http.Cookie) (int, map[string]any) {
		st, b, _ := req(t, s, "POST", root+"/media", map[string]any{"fileName": "b.txt", "size": len(content), "sha256": sha256Hex(content)}, c)
		return st, b
	}
	if st, b := reserve(ownerC); st != 422 || storeCode(b) != "storage_full" {
		t.Fatal("full storage", st, b)
	}
	if st, b := reserve(memberC); st != 200 {
		t.Fatal("another person was stopped", st, b)
	}
	financeOK(t, s, "PATCH", root+"/messages/"+m["id"].(string), map[string]any{"expectedRevision": m["revision"], "removed": true}, ownerC)
	if st, b := reserve(ownerC); st != 200 {
		t.Fatal("space of a removed message", st, b)
	}
}

// Somebody who left the chat can delete their file there, but not open it, and
// does not learn the name of the chat.
func TestPersonalStorageAfterLeavingTheChat(t *testing.T) {
	s, ownerC, cid, owner, uid, memberC := conversationFixture(t)
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.MediaStore, s.opts.MediaScanner = store, cleanTestScanner{}
	room := newConversation(t, s, ownerC, cid, []string{owner, uid}, "group")
	root := "/api/companies/" + cid
	mid := uploadCleanTestMedia(t, s, memberC, cid, room, "a.txt", []byte("left behind"))
	financeOK(t, s, "POST", root+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": "a", "body": "a", "mediaIds": []string{mid}}, memberC)
	if e := s.db.Model(&ConversationMember{}).Where("company_id=? AND conversation_id=? AND user_id=?", cid, room, uid).Update("active", false).Error; e != nil {
		t.Fatal(e)
	}
	_, items := storageView(t, s, cid, "", memberC)
	if len(items) != 1 || items[0]["canOpen"] != false || items[0]["roomTitle"] != nil {
		t.Fatalf("%v", items)
	}
	financeOK(t, s, "DELETE", root+"/storage/file/"+mid, nil, memberC)
}

func TestPersonalStorageCountsRecordings(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.ready(fakeMP4("a meeting"))
	rec := f.rec(id)
	v, items := storageView(t, f.s, f.cid, "?kind=recording", f.ownerC)
	count, bytes := storageKindSum(t, v, "recording")
	if count != 1 || int64(bytes) != rec.ArtifactSize || len(items) != 1 || items[0]["type"] != "recording" || items[0]["expiresAt"] == nil {
		t.Fatalf("%v", v)
	}
	// The others of the call did not store it
	if v, _ := storageView(t, f.s, f.cid, "", f.memberC); v["usedBytes"].(float64) != 0 {
		t.Fatalf("member: %v", v)
	}
	if st, _, _ := req(t, f.s, "DELETE", f.root+"/storage/recording/"+id, nil, f.memberC); st != 404 {
		t.Fatal("deleted by another person", st)
	}
	financeOK(t, f.s, "DELETE", f.root+"/storage/recording/"+id, nil, f.ownerC)
	if rec := f.rec(id); rec.State != recordingDeleted {
		t.Fatalf("%+v", rec)
	}
	if _, e := f.store.Stat(t.Context(), rec.ArtifactKey); !errors.Is(e, os.ErrNotExist) {
		t.Fatalf("bytes kept: %v", e)
	}
	// Full storage: no new recording starts
	f.s.opts.MediaUserQuotaBytes = 0
	st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "full"}, f.ownerC)
	if st != 422 || storeCode(b) != "storage_full" {
		t.Fatal("recording started", st, b)
	}
}

func TestPersonalStorageCountsMeetingNotes(t *testing.T) {
	f := newRecapFixture(t)
	recap := f.approve(f.draft("storage"))
	// The fixture reads its words from a pretended source, so the stored ones come here
	now := time.Now().UTC()
	expires := now.Add(time.Hour)
	session := ConnectCaptionSession{ID: newID("cap"), CompanyID: f.cid, ConversationID: f.room, CallID: f.call, OccurrenceID: newID("occ"), RequestedBy: f.owner, RetryKey: "storage", State: captionEnded, RetentionDays: 30, StartedAt: now, EndedAt: &now, ExpiresAt: &expires, UpdatedAt: now}
	if e := f.s.db.Create(&session).Error; e != nil {
		t.Fatal(e)
	}
	words := ConnectCaptionSegment{ID: newID("seg"), CompanyID: f.cid, SessionID: session.ID, Sequence: 1, SpeakerID: f.owner, ConsentVersion: 1, ConsentState: "granted", TextHash: "x", CreatedAt: now, UpdatedAt: now, Text: "We agreed the plan."}
	if e := f.s.db.Create(&words).Error; e != nil {
		t.Fatal(e)
	}
	v, items := storageView(t, f.s, f.cid, "?kind=notes", f.ownerC)
	count, bytes := storageKindSum(t, v, "notes")
	types := map[string]string{}
	for _, item := range items {
		types[item["type"].(string)] = item["id"].(string)
	}
	if count != 2 || bytes < 20 || types["recap"] != recap["id"] || types["transcript"] == "" {
		t.Fatalf("%v", v)
	}
	financeOK(t, f.s, "DELETE", "/api/companies/"+f.cid+"/storage/recap/"+types["recap"], nil, f.ownerC)
	if f.count(&ConnectMeetingRecap{}, "id=? AND state=?", types["recap"], recapStateDiscarded) != 1 {
		t.Fatal("recap kept")
	}
	financeOK(t, f.s, "DELETE", "/api/companies/"+f.cid+"/storage/transcript/"+types["transcript"], nil, f.ownerC)
	if f.count(&ConnectCaptionSegment{}, "session_id=?", types["transcript"]) != 0 {
		t.Fatal("transcript kept")
	}
	if v, _ := storageView(t, f.s, f.cid, "", f.ownerC); v["usedBytes"].(float64) != 0 {
		t.Fatalf("%v", v)
	}
}
