package platform

import (
	"bytes"
	"context"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// T047 fix round 1 tests.

// A cross-origin web client sends X-Part-SHA256 with every part, so the
// preflight from an allowed origin must allow it; other origins get nothing.
func TestMultipartPreflightAllowsPartChecksumHeader(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	allowed := "http://localhost:5173"
	r.s.opts.AllowedOrigins = []string{allowed}
	mid, _ := r.reserve(r.ownerC, "notes.txt", multipartFixture)
	preflight := func(origin string) *httptest.ResponseRecorder {
		request := httptest.NewRequest("OPTIONS", r.root+"/"+mid+"/parts/1", nil)
		request.Header.Set("Origin", origin)
		request.Header.Set("Access-Control-Request-Method", "PUT")
		request.Header.Set("Access-Control-Request-Headers", "x-part-sha256")
		w := httptest.NewRecorder()
		r.s.ServeHTTP(w, request)
		return w
	}
	w := preflight(allowed)
	if w.Code != 204 || w.Header().Get("Access-Control-Allow-Origin") != allowed || w.Header().Get("Access-Control-Allow-Credentials") != "true" {
		t.Fatalf("preflight %d %v", w.Code, w.Header())
	}
	headers := strings.ToLower(w.Header().Get("Access-Control-Allow-Headers"))
	if !strings.Contains(headers, "x-part-sha256") || !strings.Contains(headers, "content-type") || !strings.Contains(w.Header().Get("Access-Control-Allow-Methods"), "PUT") {
		t.Fatalf("preflight allows %q / %q", headers, w.Header().Get("Access-Control-Allow-Methods"))
	}
	if w := preflight("https://evil.example"); w.Code == 204 || w.Header().Get("Access-Control-Allow-Origin") != "" || w.Header().Get("Access-Control-Allow-Headers") != "" {
		t.Fatalf("disallowed origin preflight %d %v", w.Code, w.Header())
	}
	// The real cross-origin part PUT then succeeds and is readable.
	p := r.part(multipartFixture, 16, 1)
	request := httptest.NewRequest("PUT", r.root+"/"+mid+"/parts/1", bytes.NewReader(p))
	request.Header.Set("Origin", allowed)
	request.Header.Set("X-Part-SHA256", sha256Hex(p))
	request.AddCookie(r.ownerC)
	put := httptest.NewRecorder()
	r.s.ServeHTTP(put, request)
	if put.Code != 200 || put.Header().Get("Access-Control-Allow-Origin") != allowed {
		t.Fatalf("cross-origin part %d %v %s", put.Code, put.Header(), put.Body.String())
	}
}

type brokenBody struct {
	data []byte
	sent bool
}

func (b *brokenBody) Read(p []byte) (int, error) {
	if b.sent {
		return 0, io.ErrUnexpectedEOF
	}
	b.sent = true
	return copy(p, b.data), nil
}

// An interrupted part is retryable (408) and audited as aborted, never as a
// checksum refusal; a full body with other bytes is a checksum refusal.
func TestMultipartInterruptedPartIsRetryableNotChecksum(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	mid, _ := r.reserve(r.ownerC, "notes.txt", multipartFixture)
	p := r.part(multipartFixture, 16, 1)
	send := func(body io.Reader) (int, string) {
		request := httptest.NewRequest("PUT", r.root+"/"+mid+"/parts/1", body)
		request.ContentLength = int64(len(p))
		request.Header.Set("X-Part-SHA256", sha256Hex(p))
		request.AddCookie(r.ownerC)
		w := httptest.NewRecorder()
		r.s.ServeHTTP(w, request)
		return w.Code, w.Body.String()
	}
	// The body ends early (the connection dropped).
	if st, body := send(io.LimitReader(bytes.NewReader(p), 5)); st != 408 || !strings.Contains(body, "media_upload_incomplete") {
		t.Fatalf("short body %d %s", st, body)
	}
	// The body fails while reading (a reset connection).
	if st, body := send(&brokenBody{data: p[:6]}); st != 408 || !strings.Contains(body, "media_upload_incomplete") {
		t.Fatalf("broken body %d %s", st, body)
	}
	if r.audits(mid, "connect_media_part_aborted") != 2 || r.audits(mid, "connect_media_part_rejected") != 0 || r.partRows(mid) != 0 {
		t.Fatalf("audits aborted %d rejected %d parts %d", r.audits(mid, "connect_media_part_aborted"), r.audits(mid, "connect_media_part_rejected"), r.partRows(mid))
	}
	wrong := append([]byte{}, p...)
	wrong[3] ^= 1
	if st, body := send(bytes.NewReader(wrong)); st != 422 || !strings.Contains(body, "media_part_checksum") {
		t.Fatalf("wrong bytes %d %s", st, body)
	}
	if r.audits(mid, "connect_media_part_rejected") != 1 {
		t.Fatal("checksum refusal not audited")
	}
	if st, b := r.putPart(r.ownerC, mid, 1, p, sha256Hex(p)); st != 200 {
		t.Fatalf("resent part %d %v", st, b)
	}
}

// quotaDuringScan lowers the quota while the scan runs.
type quotaDuringScan struct{ lower func() }

func (s quotaDuringScan) Scan(context.Context, io.Reader) error { s.lower(); return nil }

// T047.02: the quota is checked again when the clean verdict is committed.
func TestMultipartQuotaRecheckedBeforeCleanVerdict(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	r.s.opts.MediaScanner = quotaDuringScan{lower: func() { r.s.opts.MediaUserQuotaBytes = 10 }}
	mid, _ := r.reserve(r.ownerC, "notes.txt", multipartFixture)
	for n := 1; n <= 5; n++ {
		p := r.part(multipartFixture, 16, n)
		if st, b := r.putPart(r.ownerC, mid, n, p, sha256Hex(p)); st != 200 {
			t.Fatal(st, b)
		}
	}
	if st, b, _ := req(t, r.s, "POST", r.root+"/"+mid+"/complete", map[string]any{}, r.ownerC); st != 422 {
		t.Fatalf("over-quota verdict committed %d %v", st, b)
	}
	if r.state(mid) != "uploaded" || r.audits(mid, "connect_media_scanned") != 0 {
		t.Fatalf("state %s scanned audits %d", r.state(mid), r.audits(mid, "connect_media_scanned"))
	}
	if st, _, _ := req(t, r.s, "POST", "/api/companies/"+r.cid+"/conversations/"+r.conv+"/messages", map[string]any{"clientMessageId": "quota", "body": "x", "mediaIds": []string{mid}}, r.ownerC); st == 200 {
		t.Fatal("over-quota file bound")
	}
}

func serve(s *Server, method, path string, c *http.Cookie) int {
	request := httptest.NewRequest(method, path, strings.NewReader("{}"))
	request.Header.Set("Content-Type", "application/json")
	request.AddCookie(c)
	w := httptest.NewRecorder()
	s.ServeHTTP(w, request)
	return w.Code
}

// Concurrent completes of one upload assemble, verify, scan and audit once.
func TestMultipartConcurrentCompleteIsSingle(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	mid, _ := r.reserve(r.ownerC, "notes.txt", multipartFixture)
	for n := 1; n <= 5; n++ {
		p := r.part(multipartFixture, 16, n)
		r.putPart(r.ownerC, mid, n, p, sha256Hex(p))
	}
	var wg sync.WaitGroup
	codes := make([]int, 6)
	for i := range codes {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes[i] = serve(r.s, "POST", r.root+"/"+mid+"/complete", r.ownerC)
		}()
	}
	wg.Wait()
	ok := 0
	for _, code := range codes {
		if code == 200 {
			ok++
		} else if code != 409 && code != 503 {
			t.Fatalf("complete answered %d (%v)", code, codes)
		}
	}
	if ok == 0 || r.state(mid) != "clean" {
		t.Fatalf("codes %v state %s", codes, r.state(mid))
	}
	if r.audits(mid, "connect_media_upload_completed") != 1 || r.audits(mid, "connect_media_scanned") != 1 {
		t.Fatalf("audits completed %d scanned %d", r.audits(mid, "connect_media_upload_completed"), r.audits(mid, "connect_media_scanned"))
	}
	if d, e := storedMediaDigest(t.Context(), r.store, mid, int64(len(multipartFixture))); e != nil || d != sha256Hex(multipartFixture) {
		t.Fatalf("stored digest %v", e)
	}
}

// A cancel racing a completion ends in exactly one consistent outcome: a
// clean file with its exact bytes, or a purged row with no bytes or parts.
func TestMultipartCancelRacingCompleteIsConsistent(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	outcomes := map[string]int{}
	for i := 0; i < 12; i++ {
		mid, _ := r.reserve(r.ownerC, "notes.txt", multipartFixture)
		for n := 1; n <= 5; n++ {
			p := r.part(multipartFixture, 16, n)
			r.putPart(r.ownerC, mid, n, p, sha256Hex(p))
		}
		var wg sync.WaitGroup
		var complete, abort int
		wg.Add(2)
		go func() { defer wg.Done(); complete = serve(r.s, "POST", r.root+"/"+mid+"/complete", r.ownerC) }()
		go func() { defer wg.Done(); abort = serve(r.s, "POST", r.root+"/"+mid+"/abort", r.ownerC) }()
		wg.Wait()
		if abort != 200 {
			t.Fatalf("abort %d", abort)
		}
		state := r.state(mid)
		outcomes[state]++
		_, statErr := r.store.Stat(t.Context(), mid)
		switch state {
		case "purged":
			if !errors.Is(statErr, fs.ErrNotExist) || r.partRows(mid) != 0 {
				t.Fatalf("purged upload kept bytes (%v) or parts (%d); complete %d", statErr, r.partRows(mid), complete)
			}
			if _, e := os.Stat(filepath.Join(r.store.(*FileMediaStore).root, mediaPartsDirectory, mid)); !os.IsNotExist(e) {
				t.Fatal("purged upload kept part files")
			}
			if r.audits(mid, "connect_media_upload_cancelled") != 1 {
				t.Fatal("cancel not audited")
			}
		default:
			t.Fatalf("outcome %s (complete %d, abort %d)", state, complete, abort)
		}
	}
	t.Logf("outcomes %v", outcomes)
}

// flakyStore fails reads (not stats) with a transient error.
type flakyStore struct{ *FileMediaStore }

func (f flakyStore) Open(context.Context, string) (io.ReadCloser, error) {
	return nil, errors.New("transient read error")
}

// A transient read error after a good stat leaves the row unverified: the
// applying reconcile never marks a healthy file unavailable.
func TestReconcileTransientReadErrorNeverMarksUnavailable(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	mid := r.upload(r.ownerC, "notes.txt", multipartFixture)
	r.s.opts.MediaStore = flakyStore{r.store.(*FileMediaStore)}
	plan, e := r.s.ReconcileMediaStore(t.Context(), time.Now(), true, 0)
	if e != nil || !plan.Applied {
		t.Fatalf("plan %+v %v", plan, e)
	}
	if plan.MarkUnavailable.Count != 0 || plan.Unverified.Count != 1 || plan.Unverified.Sample[0] != mid {
		t.Fatalf("plan %+v", plan)
	}
	if r.state(mid) != "clean" {
		t.Fatal("healthy file marked unavailable on a transient error")
	}
}

// Reconcile's aborts of stale sessions and of unowned multipart uploads
// with a media row are audited (actor system).
func TestReconcileAbortsAreAudited(t *testing.T) {
	r := newReconcileRig(t)
	// A multipart upload whose session row was lost.
	lost, _ := r.reserve(r.ownerC, "lost-session.txt", multipartFixture)
	p := r.part(multipartFixture, 16, 1)
	r.putPart(r.ownerC, lost, 1, p, sha256Hex(p))
	r.s.db.Where("media_id=?", lost).Delete(&CommunicationMediaPart{})
	r.s.db.Where("media_id=?", lost).Delete(&CommunicationMediaUpload{})
	old := time.Now().Add(-2 * mediaOrphanSafeAge)
	_ = os.Chtimes(filepath.Join(r.files.root, mediaPartsDirectory, lost), old, old)
	result, e := r.s.RunMediaReconcile(t.Context(), time.Now())
	if e != nil {
		t.Fatal(e)
	}
	if result.UploadsAborted != 1 || result.MultipartsAborted != 2 {
		t.Fatalf("result %+v", result)
	}
	if r.audits(r.stale, "connect_media_reconciled") != 1 || r.audits(lost, "connect_media_reconciled") != 1 {
		t.Fatalf("audits stale %d lost %d", r.audits(r.stale, "connect_media_reconciled"), r.audits(lost, "connect_media_reconciled"))
	}
	if exists(filepath.Join(r.files.root, mediaPartsDirectory, lost)) {
		t.Fatal("unowned parts kept")
	}
}

// Issue lists stay bounded however large the drift.
func TestMediaInventoryIssueIsBounded(t *testing.T) {
	var issue MediaInventoryIssue
	for i := 0; i < mediaInventoryHeld+7; i++ {
		issue.add(newID("med"))
	}
	if issue.Count != mediaInventoryHeld+7 || len(issue.all) != mediaInventoryHeld || issue.Omitted != 7 || len(issue.Sample) != mediaInventorySample {
		t.Fatalf("count %d held %d omitted %d sample %d", issue.Count, len(issue.all), issue.Omitted, len(issue.Sample))
	}
}
