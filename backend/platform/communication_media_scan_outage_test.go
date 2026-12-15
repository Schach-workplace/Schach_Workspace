package platform

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

// switchScanner returns a configurable error so a test can model a verdict, an
// outage, and the scanner coming back.
type switchScanner struct {
	mu    sync.Mutex
	err   error
	calls int
}

func (f *switchScanner) Scan(_ context.Context, r io.Reader) error {
	_, _ = io.Copy(io.Discard, r)
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	return f.err
}
func (f *switchScanner) set(e error) { f.mu.Lock(); f.err = e; f.mu.Unlock() }

func TestMediaFinalizeScanVerdictRejectsButOutageStaysRetryable(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	_ = c
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	scanner := &switchScanner{}
	s.opts.MediaStore, s.opts.MediaScanner = store, scanner
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	root := "/api/companies/" + cid + "/conversations/" + id + "/media"
	upload := func(name string) string {
		content := []byte("scan outage " + name)
		h := sha256.Sum256(content)
		st, b, w := req(t, s, "POST", root, map[string]any{"fileName": name + ".txt", "size": len(content), "sha256": hex.EncodeToString(h[:])}, mc)
		if st != 200 {
			t.Fatalf("reserve %d %s", st, w.Body.String())
		}
		media := b["id"].(string)
		r := httptest.NewRequest("POST", root+"/"+media+"/upload", bytes.NewReader(content))
		r.AddCookie(mc)
		w = httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != 200 {
			t.Fatal(w.Body.String())
		}
		return media
	}
	stateOf := func(media string) string {
		var m CommunicationMedia
		if e := s.db.First(&m, "id = ?", media).Error; e != nil {
			t.Fatal(e)
		}
		return m.State
	}

	t.Run("infected verdict rejects permanently", func(t *testing.T) {
		media := upload("verdict")
		scanner.set(ErrMediaScanRejected)
		st, _, _ := req(t, s, "POST", root+"/"+media+"/finalize", map[string]any{}, mc)
		if st != 422 {
			t.Fatalf("verdict status %d", st)
		}
		if got := stateOf(media); got != "rejected" {
			t.Fatalf("verdict state %q", got)
		}
		if st, _, _ = req(t, s, "GET", root+"/"+media+"/download", nil, mc); st == 200 {
			t.Fatal("rejected media served")
		}
	})

	t.Run("outage returns retryable 503 and finalize can be retried", func(t *testing.T) {
		media := upload("outage")
		scanner.set(errors.New("dial tcp: connection refused"))
		st, b, w := req(t, s, "POST", root+"/"+media+"/finalize", map[string]any{}, mc)
		if st != 503 {
			t.Fatalf("outage status %d %s", st, w.Body.String())
		}
		if !strings.Contains(w.Body.String(), "media_scanner_unavailable") {
			t.Fatalf("outage code missing: %s %v", w.Body.String(), b)
		}
		if got := stateOf(media); got == "rejected" || got == "clean" {
			t.Fatalf("outage state %q", got)
		}
		if st, _, _ = req(t, s, "GET", root+"/"+media+"/download", nil, mc); st == 200 {
			t.Fatal("unscanned media served")
		}
		// Same request, no re-upload, once the scanner is back.
		scanner.set(nil)
		if st, _, w = req(t, s, "POST", root+"/"+media+"/finalize", map[string]any{}, mc); st != 200 {
			t.Fatalf("retry status %d %s", st, w.Body.String())
		}
		if got := stateOf(media); got != "clean" {
			t.Fatalf("retry state %q", got)
		}
		if st, _, _ = req(t, s, "GET", root+"/"+media+"/download", nil, mc); st != 200 {
			t.Fatalf("clean download %d", st)
		}
		// A repeated finalize stays idempotent.
		if st, _, _ = req(t, s, "POST", root+"/"+media+"/finalize", map[string]any{}, mc); st != 200 {
			t.Fatalf("idempotent finalize %d", st)
		}
	})
}
