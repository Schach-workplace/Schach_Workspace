package platform

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type mediaFixture struct {
	s         *Server
	store     *FileMediaStore
	cid, conv string
	owner     string
	root      string
}

func newMediaFixture(t *testing.T) (mediaFixture, func(state string, content []byte, write bool) string) {
	t.Helper()
	s, c, cid, owner, uid, _ := conversationFixture(t)
	store, err := NewFileMediaStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.opts.MediaStore, s.opts.MediaScanner = store, cleanTestScanner{}
	conv := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	f := mediaFixture{s: s, store: store, cid: cid, conv: conv, owner: owner, root: "/api/companies/" + cid + "/conversations/" + conv}
	add := func(state string, content []byte, write bool) string {
		t.Helper()
		id := newID("med")
		hash := sha256.Sum256(content)
		row := CommunicationMedia{ID: id, CompanyID: cid, ConversationID: conv, UserID: owner, FileName: "doc.txt", Size: int64(len(content)), SHA256: hex.EncodeToString(hash[:]), MimeType: "text/plain; charset=utf-8", State: state, HistorySequence: 1, CreatedAt: nowString(), ExpiresAt: time.Now().UTC().Add(time.Hour).Format(time.RFC3339Nano)}
		if err := s.db.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
		if write {
			if err := store.Put(t.Context(), id, bytes.NewReader(content)); err != nil {
				t.Fatal(err)
			}
		}
		return id
	}
	return f, add
}

func mediaState(t *testing.T, s *Server, id string) string {
	t.Helper()
	var row CommunicationMedia
	if err := s.db.First(&row, "id=?", id).Error; err != nil {
		t.Fatal(err)
	}
	return row.State
}

func ageFile(t *testing.T, path string, age time.Duration) {
	t.Helper()
	old := time.Now().Add(-age)
	if err := os.Chtimes(path, old, old); err != nil {
		t.Fatal(err)
	}
}

// T012.03: orphan bytes, abandoned quarantine files and rows without bytes
// are reconciled idempotently, within a bounded batch, logging only counts.
func TestMediaReconcileOrphansQuarantineAndMissingBytes(t *testing.T) {
	f, add := newMediaFixture(t)
	s, store := f.s, f.store
	now := time.Now()

	healthy := add("clean", []byte("healthy bytes"), true)
	lost := add("clean", []byte("lost bytes"), false)
	purgedWithBytes := add("purged", []byte("purged bytes"), true)
	reserved := add("reserved", []byte("not yet uploaded"), false)

	oldOrphan, youngOrphan := newID("med"), newID("med")
	for _, key := range []string{oldOrphan, youngOrphan} {
		if err := store.Put(t.Context(), key, bytes.NewReader([]byte("orphan"))); err != nil {
			t.Fatal(err)
		}
	}
	ageFile(t, filepath.Join(store.root, oldOrphan), 48*time.Hour)
	oldTemp := filepath.Join(store.root, ".quarantine-abandoned")
	youngTemp := filepath.Join(store.root, ".quarantine-inflight")
	for _, p := range []string{oldTemp, youngTemp} {
		if err := os.WriteFile(p, []byte("partial"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	ageFile(t, oldTemp, 48*time.Hour)

	result, err := s.RunMediaReconcile(t.Context(), now)
	if err != nil {
		t.Fatal(err)
	}
	if result.OrphansMovedAside != 1 || result.PurgedBytesRemoved != 1 || result.QuarantineRemoved != 1 || result.MarkedUnavailable != 1 || result.Restored != 0 {
		t.Fatalf("first pass %+v", result)
	}
	if _, err := os.Stat(filepath.Join(store.root, ".orphaned", oldOrphan)); err != nil {
		t.Fatal("old orphan not moved aside", err)
	}
	if reader, err := store.Open(t.Context(), oldOrphan); err == nil {
		reader.Close()
		t.Fatal("orphan still served from the media namespace")
	}
	for _, key := range []string{youngOrphan, healthy} {
		if reader, err := store.Open(t.Context(), key); err != nil {
			t.Fatal("bytes removed too early", key, err)
		} else {
			reader.Close()
		}
	}
	if reader, err := store.Open(t.Context(), purgedWithBytes); err == nil {
		reader.Close()
		t.Fatal("purged bytes kept")
	}
	if _, err := os.Stat(oldTemp); err == nil {
		t.Fatal("abandoned quarantine kept")
	}
	if _, err := os.Stat(youngTemp); err != nil {
		t.Fatal("in-flight quarantine removed")
	}
	if mediaState(t, s, lost) != "unavailable" || mediaState(t, s, healthy) != "clean" || mediaState(t, s, reserved) != "reserved" {
		t.Fatal("row states", mediaState(t, s, lost), mediaState(t, s, healthy), mediaState(t, s, reserved))
	}

	again, err := s.RunMediaReconcile(t.Context(), now)
	if err != nil || again != (MediaReconcileResult{}) {
		t.Fatalf("second pass must be a no-op: %+v %v", again, err)
	}
}

// T012.03: a client sees a clear unavailable state; restored bytes that
// verify against the recorded checksum return the file to service.
func TestMediaReconcileUnavailableIsVisibleAndRecoversAfterRestore(t *testing.T) {
	f, add := newMediaFixture(t)
	s, store := f.s, f.store
	content := []byte("restorable payload")
	add("clean", []byte("keeps store non-empty"), true)
	id := add("clean", content, false)
	if _, err := s.RunMediaReconcile(t.Context(), time.Now()); err != nil {
		t.Fatal(err)
	}
	if mediaState(t, s, id) != "unavailable" {
		t.Fatal("missing bytes not marked")
	}
	cookie := login(t, s, "founder@example.com")
	status, _, w := req(t, s, "GET", f.root+"/media/"+id+"/download", nil, cookie)
	if status != 410 || !strings.Contains(w.Body.String(), "no longer available") {
		t.Fatal("unavailable download", status, w.Body.String())
	}
	sent := financeOK(t, s, "POST", f.root+"/messages", map[string]any{"clientMessageId": "m", "body": "doc.txt"}, cookie)["message"].(map[string]any)
	if err := s.db.Model(&CommunicationMedia{}).Where("id=?", id).Update("message_id", sent["id"]).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.db.Model(&Message{}).Where("id=?", sent["id"]).Update("media_ids", `["`+id+`"]`).Error; err != nil {
		t.Fatal(err)
	}
	messages := financeOK(t, s, "GET", f.root+"/messages", nil, cookie)["messages"].([]any)
	last := messages[len(messages)-1].(map[string]any)
	if ids, _ := last["unavailableMediaIds"].([]any); len(ids) != 1 || ids[0] != id {
		t.Fatal("message does not expose the unavailable attachment", last)
	}

	// A restore that brings back different bytes must not re-enable the file.
	if err := store.Put(t.Context(), id, bytes.NewReader([]byte("tampered payload!!"))); err != nil {
		t.Fatal(err)
	}
	if r, err := s.RunMediaReconcile(t.Context(), time.Now()); err != nil || r.Restored != 0 || mediaState(t, s, id) != "unavailable" {
		t.Fatal("mismatched bytes restored", r, err)
	}
	if err := store.Put(t.Context(), id, bytes.NewReader(content)); err != nil {
		t.Fatal(err)
	}
	if r, err := s.RunMediaReconcile(t.Context(), time.Now()); err != nil || r.Restored != 1 || mediaState(t, s, id) != "clean" {
		t.Fatal("verified bytes not restored", r, err)
	}
	status, _, w = req(t, s, "GET", f.root+"/media/"+id+"/download", nil, cookie)
	if status != 200 || !bytes.Equal(w.Body.Bytes(), content) {
		t.Fatal("restored download", status)
	}
}

// T012.03: one unreadable object (here a symlink where a file belongs) is
// skipped and counted; it does not abort marking or the restore step.
func TestMediaReconcileSkipsUnreadableObjectAndContinues(t *testing.T) {
	f, add := newMediaFixture(t)
	s, store := f.s, f.store
	odd := add("clean", []byte("replaced by a symlink"), false)
	if err := os.Symlink(filepath.Join(store.root, "elsewhere"), filepath.Join(store.root, odd)); err != nil {
		t.Fatal(err)
	}
	lost := add("clean", []byte("lost bytes"), false)
	content := []byte("restorable bytes")
	restorable := add("unavailable", content, true)
	result, err := s.RunMediaReconcile(t.Context(), time.Now())
	if err != nil {
		t.Fatal("pass aborted on one unreadable object", err)
	}
	if result.StatErrors != 1 || result.MarkedUnavailable != 1 || result.Restored != 1 {
		t.Fatalf("result %+v", result)
	}
	if mediaState(t, s, odd) != "clean" || mediaState(t, s, lost) != "unavailable" || mediaState(t, s, restorable) != "clean" {
		t.Fatal("states", mediaState(t, s, odd), mediaState(t, s, lost), mediaState(t, s, restorable))
	}
}

// T012.03: each pass handles a bounded batch and resumes where it stopped.
func TestMediaReconcileIsBoundedPerRun(t *testing.T) {
	f, add := newMediaFixture(t)
	s, store := f.s, f.store
	add("clean", []byte("anchor"), true)
	for i := 0; i < mediaReconcileBatch+5; i++ {
		key := newID("med")
		if err := store.Put(t.Context(), key, bytes.NewReader([]byte("orphan"))); err != nil {
			t.Fatal(err)
		}
		ageFile(t, filepath.Join(store.root, key), 48*time.Hour)
	}
	first, err := s.RunMediaReconcile(t.Context(), time.Now())
	if err != nil || first.OrphansMovedAside > mediaReconcileBatch || first.OrphansMovedAside == 0 {
		t.Fatal("first batch", first, err)
	}
	total := first.OrphansMovedAside
	for i := 0; i < 3 && total < mediaReconcileBatch+5; i++ {
		next, err := s.RunMediaReconcile(t.Context(), time.Now())
		if err != nil {
			t.Fatal(err)
		}
		total += next.OrphansMovedAside
	}
	if total != mediaReconcileBatch+5 {
		t.Fatal("orphans not fully reconciled across bounded runs", total)
	}
}

// T012.03: an empty or unmounted store never mass-marks rows unavailable, and a
// media root shared with finance intakes never has its objects moved aside.
func TestMediaReconcileFailsSafeOnEmptyOrSharedStore(t *testing.T) {
	f, add := newMediaFixture(t)
	s, store := f.s, f.store
	id := add("clean", []byte("bytes on an unmounted volume"), false)
	if r, err := s.RunMediaReconcile(t.Context(), time.Now()); err != nil || r.MarkedUnavailable != 0 || mediaState(t, s, id) != "clean" {
		t.Fatal("empty store mass-marked rows", r, err)
	}
	foreign := newID("med")
	if err := store.Put(t.Context(), foreign, bytes.NewReader([]byte("finance intake"))); err != nil {
		t.Fatal(err)
	}
	ageFile(t, filepath.Join(store.root, foreign), 48*time.Hour)
	shared, err := NewFileMediaStore(store.root)
	if err != nil {
		t.Fatal(err)
	}
	s.opts.FinanceIntakeStore = shared
	if r, err := s.RunMediaReconcile(t.Context(), time.Now()); err != nil || r.OrphansMovedAside != 0 {
		t.Fatal("shared root objects moved", r, err)
	}
	if reader, err := store.Open(t.Context(), foreign); err != nil {
		t.Fatal("finance object lost", err)
	} else {
		reader.Close()
	}
}
