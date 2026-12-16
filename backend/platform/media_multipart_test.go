package platform

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T047 multipart test harness. The part size is shrunk so a short text
// fixture spans several parts; the S3 suite (object_store_s3_test.go) runs
// the same flow with real 5 MiB parts against MinIO.

func sha256Hex(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

type multipartRig struct {
	t             *testing.T
	s             *Server
	store         ObjectStore
	ownerC, memC  *http.Cookie
	cid, conv     string
	owner, member string
	root          string
}

func newMultipartRig(t *testing.T, store ObjectStore, partSize int64) *multipartRig {
	t.Helper()
	s, c, cid, owner, uid, mc := conversationFixture(t)
	if store == nil {
		files, e := NewFileMediaStore(t.TempDir())
		if e != nil {
			t.Fatal(e)
		}
		store = files
	}
	s.opts.MediaStore, s.opts.MediaScanner, s.opts.MediaPartBytes = store, cleanTestScanner{}, partSize
	conv := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	return &multipartRig{t: t, s: s, store: store, ownerC: c, memC: mc, cid: cid, conv: conv, owner: owner, member: uid, root: "/api/companies/" + cid + "/conversations/" + conv + "/media"}
}

func (r *multipartRig) reserve(c *http.Cookie, name string, content []byte) (string, map[string]any) {
	r.t.Helper()
	st, b, w := req(r.t, r.s, "POST", r.root, map[string]any{"fileName": name, "size": len(content), "sha256": sha256Hex(content)}, c)
	if st != 200 {
		r.t.Fatalf("reserve %d %s", st, w.Body.String())
	}
	offer, _ := b["multipart"].(map[string]any)
	return b["id"].(string), offer
}

func (r *multipartRig) putPart(c *http.Cookie, mid string, number int, body []byte, digest string) (int, map[string]any) {
	r.t.Helper()
	request := httptest.NewRequest("PUT", r.root+"/"+mid+"/parts/"+strconv.Itoa(number), bytes.NewReader(body))
	if digest != "" {
		request.Header.Set("X-Part-SHA256", digest)
	}
	if c != nil {
		request.AddCookie(c)
	}
	w := httptest.NewRecorder()
	r.s.ServeHTTP(w, request)
	out := map[string]any{}
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	return w.Code, out
}

func (r *multipartRig) part(content []byte, partSize int64, number int) []byte {
	start := int64(number-1) * partSize
	end := min(start+partSize, int64(len(content)))
	return content[start:end]
}

func (r *multipartRig) parts(c *http.Cookie, mid string) []int {
	r.t.Helper()
	st, b, w := req(r.t, r.s, "GET", r.root+"/"+mid+"/parts", nil, c)
	if st != 200 {
		r.t.Fatalf("parts %d %s", st, w.Body.String())
	}
	out := []int{}
	for _, raw := range b["parts"].([]any) {
		out = append(out, int(raw.(map[string]any)["number"].(float64)))
	}
	return out
}

// upload sends every part and completes; it returns the media ID.
func (r *multipartRig) upload(c *http.Cookie, name string, content []byte) string {
	r.t.Helper()
	mid, offer := r.reserve(c, name, content)
	partSize := int64(offer["partSize"].(float64))
	for n := 1; n <= int(offer["partCount"].(float64)); n++ {
		p := r.part(content, partSize, n)
		if st, b := r.putPart(c, mid, n, p, sha256Hex(p)); st != 200 {
			r.t.Fatalf("part %d: %d %v", n, st, b)
		}
	}
	if st, _, w := req(r.t, r.s, "POST", r.root+"/"+mid+"/complete", map[string]any{}, c); st != 200 {
		r.t.Fatalf("complete %d %s", st, w.Body.String())
	}
	return mid
}

func (r *multipartRig) state(mid string) string {
	var m CommunicationMedia
	if e := r.s.db.First(&m, "id=?", mid).Error; e != nil {
		r.t.Fatal(e)
	}
	return m.State
}

func (r *multipartRig) audits(mid, action string) int {
	var n int64
	r.s.db.Model(&Activity{}).Where("company_id=? AND task_id=? AND action=?", r.cid, "connect:media:"+mid, action).Count(&n)
	return int(n)
}

func (r *multipartRig) sessionState(mid string) string {
	var u CommunicationMediaUpload
	if e := r.s.db.First(&u, "media_id=?", mid).Error; e != nil {
		return ""
	}
	return u.State
}

func (r *multipartRig) partRows(mid string) int {
	var n int64
	r.s.db.Model(&CommunicationMediaPart{}).Where("media_id=?", mid).Count(&n)
	return int(n)
}

var multipartFixture = []byte("T047 resumable fixture: exact hash, clean bind, authorized seek.\n")

// QA-047-01 / E025 steps 1-4 on the filesystem backend: interrupt, resume
// from the server's part list, verify the exact hash, scan, bind, download
// and seek.
func TestMultipartUploadResumesWithExactHashCleanBindAndSeek(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	content := multipartFixture
	mid, offer := r.reserve(r.ownerC, "notes.txt", content)
	if offer == nil || offer["partSize"] != float64(16) || offer["partCount"] != float64(5) {
		t.Fatalf("reservation offers no multipart layout: %v", offer)
	}
	// First half, out of order.
	for _, n := range []int{1, 3} {
		p := r.part(content, 16, n)
		if st, b := r.putPart(r.ownerC, mid, n, p, sha256Hex(p)); st != 200 || b["sha256"] != sha256Hex(p) {
			t.Fatalf("part %d %d %v", n, st, b)
		}
	}
	// An interrupted part (short body) is refused and nothing of it is kept.
	p2 := r.part(content, 16, 2)
	if st, _ := r.putPart(r.ownerC, mid, 2, p2[:7], sha256Hex(p2)); st == 200 {
		t.Fatal("short part accepted")
	}
	if got := r.parts(r.ownerC, mid); len(got) != 2 || got[0] != 1 || got[1] != 3 {
		t.Fatalf("resume state %v, want [1 3]", got)
	}
	// Completing early is refused; the upload stays resumable.
	if st, b, _ := req(t, r.s, "POST", r.root+"/"+mid+"/complete", map[string]any{}, r.ownerC); st != 409 || b["error"].(map[string]any)["code"] != "media_parts_missing" {
		t.Fatalf("early complete %d %v", st, b)
	}
	// Resume: send only what the server lacks; a resent part is idempotent.
	for _, n := range []int{2, 3, 4, 5} {
		p := r.part(content, 16, n)
		if st, b := r.putPart(r.ownerC, mid, n, p, sha256Hex(p)); st != 200 {
			t.Fatalf("resume part %d %d %v", n, st, b)
		}
	}
	if st, _, w := req(t, r.s, "POST", r.root+"/"+mid+"/complete", map[string]any{}, r.ownerC); st != 200 {
		t.Fatalf("complete %d %s", st, w.Body.String())
	}
	if r.state(mid) != "clean" || r.sessionState(mid) != "completed" {
		t.Fatalf("state %s session %s", r.state(mid), r.sessionState(mid))
	}
	// Completing again is idempotent.
	if st, _, _ := req(t, r.s, "POST", r.root+"/"+mid+"/complete", map[string]any{}, r.ownerC); st != 200 {
		t.Fatal("repeat complete", st)
	}
	// Parts are gone after assembly; the object is the exact bytes.
	if _, e := os.Stat(filepath.Join(r.store.(*FileMediaStore).root, mediaPartsDirectory, mid)); !os.IsNotExist(e) {
		t.Fatalf("parts remain after completion: %v", e)
	}
	if d, e := storedMediaDigest(t.Context(), r.store, mid, int64(len(content))); e != nil || d != sha256Hex(content) {
		t.Fatalf("stored digest %s %v", d, e)
	}
	for _, action := range []string{"connect_media_upload_started", "connect_media_upload_completed", "connect_media_scanned"} {
		if r.audits(mid, action) != 1 {
			t.Fatalf("audit %s missing", action)
		}
	}
	// Clean bind and authorized download/seek by the other member.
	financeOK(t, r.s, "POST", "/api/companies/"+r.cid+"/conversations/"+r.conv+"/messages", map[string]any{"clientMessageId": "t047", "body": "notes.txt", "mediaIds": []string{mid}}, r.ownerC)
	st, _, w := req(t, r.s, "GET", r.root+"/"+mid+"/download", nil, r.memC)
	if st != 200 || !bytes.Equal(w.Body.Bytes(), content) {
		t.Fatalf("download %d", st)
	}
}

// T047 authorized seek: every range request is authorized on its own, and a
// removed member's next range request is denied.
func TestMediaRangeSeekIsReauthorizedPerRequest(t *testing.T) {
	rangeSeekScenario(t, nil, 16)
}

func rangeSeekScenario(t *testing.T, store ObjectStore, partSize int64) {
	r := newMultipartRig(t, store, partSize)
	var wav bytes.Buffer
	wav.WriteString("RIFF")
	wav.Write([]byte{36, 0, 0, 0})
	wav.WriteString("WAVEfmt ")
	wav.Write(bytes.Repeat([]byte{1}, 60))
	content := wav.Bytes()
	mid := r.upload(r.ownerC, "Voice.wav", content)
	financeOK(t, r.s, "POST", "/api/companies/"+r.cid+"/conversations/"+r.conv+"/messages", map[string]any{"clientMessageId": "t047-seek", "body": "Voice.wav", "mediaIds": []string{mid}}, r.ownerC)
	seek := func() (int, []byte) {
		request := httptest.NewRequest("GET", r.root+"/"+mid+"/preview", nil)
		request.Header.Set("Range", "bytes=8-15")
		request.AddCookie(r.memC)
		w := httptest.NewRecorder()
		r.s.ServeHTTP(w, request)
		return w.Code, w.Body.Bytes()
	}
	if st, body := seek(); st != 206 || !bytes.Equal(body, content[8:16]) {
		t.Fatalf("seek %d %q", st, body)
	}
	st, _, _ := req(t, r.s, "POST", "/api/companies/"+r.cid+"/conversations/"+r.conv+"/members", map[string]any{"expectedVersion": 1, "userId": r.member, "role": "member", "active": false}, r.ownerC)
	if st != 200 {
		t.Fatal("remove member", st)
	}
	if st, _ := seek(); st != 404 {
		t.Fatalf("seek after removal %d", st)
	}
}

// T047.02: a part whose bytes differ from its declared SHA-256 or size is
// refused, audited, and never stored.
func TestMultipartRejectsPartChecksumAndSizeMismatch(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	content := multipartFixture
	mid, _ := r.reserve(r.ownerC, "notes.txt", content)
	p := r.part(content, 16, 1)
	other := append([]byte{}, p...)
	other[0] ^= 1
	cases := []struct {
		name   string
		number int
		body   []byte
		digest string
		status int
	}{
		{"wrong hash", 1, other, sha256Hex(p), 422},
		{"missing hash", 1, p, "", 422},
		{"uppercase hash", 1, p, "AB" + sha256Hex(p)[2:], 422},
		{"too long", 1, append(append([]byte{}, p...), 'x'), sha256Hex(p), 422},
		{"too short", 1, p[:10], sha256Hex(p[:10]), 422},
		{"beyond last part", 6, p, sha256Hex(p), 422},
		{"part zero", 0, p, sha256Hex(p), 422},
	}
	for _, c := range cases {
		if st, b := r.putPart(r.ownerC, mid, c.number, c.body, c.digest); st != c.status {
			t.Fatalf("%s: %d %v", c.name, st, b)
		}
	}
	if r.partRows(mid) != 0 {
		t.Fatal("rejected part recorded")
	}
	entries, _ := os.ReadDir(filepath.Join(r.store.(*FileMediaStore).root, mediaPartsDirectory, mid))
	if len(entries) != 0 {
		t.Fatalf("rejected part bytes kept: %d entries", len(entries))
	}
	if r.audits(mid, "connect_media_part_rejected") < 3 {
		t.Fatal("part rejections not audited")
	}
}

// T047.02: parts that each verify but assemble into bytes that differ from
// the reservation hash are refused at completion; nothing is kept and the
// upload restarts.
func TestMultipartCompleteRejectsWholeObjectHashMismatch(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	content := multipartFixture
	reserved := append([]byte{}, content...)
	reserved[len(reserved)-2] = '!'
	mid, _ := r.reserve(r.ownerC, "notes.txt", reserved)
	for n := 1; n <= 5; n++ {
		p := r.part(content, 16, n)
		if st, b := r.putPart(r.ownerC, mid, n, p, sha256Hex(p)); st != 200 {
			t.Fatalf("part %d %d %v", n, st, b)
		}
	}
	if st, _, _ := req(t, r.s, "POST", r.root+"/"+mid+"/complete", map[string]any{}, r.ownerC); st != 422 {
		t.Fatalf("mismatched object completed: %d", st)
	}
	if r.state(mid) != "reserved" || r.partRows(mid) != 0 || r.sessionState(mid) != "" {
		t.Fatalf("after mismatch: state %s parts %d session %q", r.state(mid), r.partRows(mid), r.sessionState(mid))
	}
	if _, e := r.store.Stat(t.Context(), mid); e == nil {
		t.Fatal("mismatched object kept")
	}
	if r.audits(mid, "connect_media_upload_rejected") != 1 {
		t.Fatal("rejection not audited")
	}
	// The correct bytes can be sent again under the same reservation.
	for n := 1; n <= 5; n++ {
		p := r.part(reserved, 16, n)
		if st, b := r.putPart(r.ownerC, mid, n, p, sha256Hex(p)); st != 200 {
			t.Fatalf("retry part %d %d %v", n, st, b)
		}
	}
	if st, _, w := req(t, r.s, "POST", r.root+"/"+mid+"/complete", map[string]any{}, r.ownerC); st != 200 {
		t.Fatalf("retry complete %d %s", st, w.Body.String())
	}
}

type rejectingTestScanner struct{}

func (rejectingTestScanner) Scan(context.Context, io.Reader) error { return ErrMediaScanRejected }

// QA-047-02 (scanner reject): an unsafe file is never clean, never bound and
// never downloadable; the verdict is audited.
func TestMultipartScannerRejectNeverBinds(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	r.s.opts.MediaScanner = rejectingTestScanner{}
	mid, offer := r.reserve(r.ownerC, "notes.txt", multipartFixture)
	for n := 1; n <= int(offer["partCount"].(float64)); n++ {
		p := r.part(multipartFixture, 16, n)
		r.putPart(r.ownerC, mid, n, p, sha256Hex(p))
	}
	if st, _, _ := req(t, r.s, "POST", r.root+"/"+mid+"/complete", map[string]any{}, r.ownerC); st != 422 {
		t.Fatal("rejected file completed", st)
	}
	if r.state(mid) != "rejected" || r.audits(mid, "connect_media_scanned") != 1 {
		t.Fatalf("state %s", r.state(mid))
	}
	if st, _, _ := req(t, r.s, "POST", "/api/companies/"+r.cid+"/conversations/"+r.conv+"/messages", map[string]any{"clientMessageId": "unsafe", "body": "x", "mediaIds": []string{mid}}, r.ownerC); st == 200 {
		t.Fatal("rejected file bound")
	}
	if st, _, _ := req(t, r.s, "GET", r.root+"/"+mid+"/download", nil, r.ownerC); st == 200 {
		t.Fatal("rejected file downloadable")
	}
}

// revokingScanner removes the uploader from the room while the scan runs.
type revokingScanner struct{ revoke func() }

func (s revokingScanner) Scan(context.Context, io.Reader) error { s.revoke(); return nil }

// QA-047-02 (revocation during finalize): the verdict is not committed, the
// upload is purged at once with its bytes and parts, and access is denied.
func TestMultipartRevocationDuringFinalizePurges(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	r.s.opts.MediaScanner = revokingScanner{revoke: func() {
		if st, _, w := req(t, r.s, "POST", "/api/companies/"+r.cid+"/conversations/"+r.conv+"/members", map[string]any{"expectedVersion": 1, "userId": r.member, "role": "member", "active": false}, r.ownerC); st != 200 {
			t.Errorf("remove during scan %d %s", st, w.Body.String())
		}
	}}
	mid, _ := r.reserve(r.memC, "notes.txt", multipartFixture)
	for n := 1; n <= 5; n++ {
		p := r.part(multipartFixture, 16, n)
		if st, b := r.putPart(r.memC, mid, n, p, sha256Hex(p)); st != 200 {
			t.Fatalf("part %d %v", st, b)
		}
	}
	if st, _, _ := req(t, r.s, "POST", r.root+"/"+mid+"/complete", map[string]any{}, r.memC); st == 200 {
		t.Fatal("finalize committed after revocation")
	}
	if r.state(mid) != "purged" || r.audits(mid, "connect_media_upload_revoked") != 1 {
		t.Fatalf("state %s", r.state(mid))
	}
	if _, e := r.store.Stat(t.Context(), mid); e == nil {
		t.Fatal("revoked upload bytes kept")
	}
	if st, _, _ := req(t, r.s, "GET", r.root+"/"+mid+"/download", nil, r.ownerC); st == 200 {
		t.Fatal("revoked upload downloadable")
	}
}

// T047.03: cancelling purges the reservation (releasing quota), aborts the
// session, removes stored parts and refuses further parts.
func TestMultipartCancelReleasesQuotaAndParts(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	r.s.opts.MediaUserQuotaBytes = int64(len(multipartFixture)) + 10
	mid, _ := r.reserve(r.ownerC, "notes.txt", multipartFixture)
	p := r.part(multipartFixture, 16, 1)
	r.putPart(r.ownerC, mid, 1, p, sha256Hex(p))
	if st, _, _ := req(t, r.s, "POST", r.root, map[string]any{"fileName": "b.txt", "size": len(multipartFixture), "sha256": sha256Hex(multipartFixture)}, r.ownerC); st != 422 {
		t.Fatal("quota not enforced", st)
	}
	// Another member cannot cancel it.
	if st, _, _ := req(t, r.s, "POST", r.root+"/"+mid+"/abort", map[string]any{}, r.memC); st == 200 {
		t.Fatal("foreign cancel")
	}
	financeOK(t, r.s, "POST", r.root+"/"+mid+"/abort", map[string]any{}, r.ownerC)
	financeOK(t, r.s, "POST", r.root+"/"+mid+"/abort", map[string]any{}, r.ownerC)
	if r.state(mid) != "purged" || r.sessionState(mid) != "aborted" || r.partRows(mid) != 0 || r.audits(mid, "connect_media_upload_cancelled") != 1 {
		t.Fatalf("after cancel: %s %s %d", r.state(mid), r.sessionState(mid), r.partRows(mid))
	}
	if _, e := os.Stat(filepath.Join(r.store.(*FileMediaStore).root, mediaPartsDirectory, mid)); !os.IsNotExist(e) {
		t.Fatal("parts kept after cancel")
	}
	if st, _ := r.putPart(r.ownerC, mid, 2, r.part(multipartFixture, 16, 2), sha256Hex(r.part(multipartFixture, 16, 2))); st == 200 {
		t.Fatal("part accepted after cancel")
	}
	r.reserve(r.ownerC, "b.txt", multipartFixture)
}

// T047.02: quotas are checked again before finalize, so a quota lowered after
// the reservation stops the file from becoming attachable.
func TestMultipartQuotaRecheckedBeforeFinalize(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	mid, _ := r.reserve(r.ownerC, "notes.txt", multipartFixture)
	for n := 1; n <= 5; n++ {
		p := r.part(multipartFixture, 16, n)
		r.putPart(r.ownerC, mid, n, p, sha256Hex(p))
	}
	r.s.opts.MediaUserQuotaBytes = 10
	if st, _, _ := req(t, r.s, "POST", r.root+"/"+mid+"/complete", map[string]any{}, r.ownerC); st != 422 {
		t.Fatal("over-quota complete", st)
	}
	if st := r.state(mid); st == "clean" {
		t.Fatal("over-quota file became clean")
	}
}

// Only the uploader, in its own company and room, touches an upload.
func TestMultipartIsOwnerAndTenantScoped(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	mid, _ := r.reserve(r.ownerC, "notes.txt", multipartFixture)
	p := r.part(multipartFixture, 16, 1)
	// Another member's unbound upload does not exist for them (404).
	if st, _ := r.putPart(r.memC, mid, 1, p, sha256Hex(p)); st != 404 {
		t.Fatal("member wrote another's part", st)
	}
	if st, _, _ := req(t, r.s, "GET", r.root+"/"+mid+"/parts", nil, r.memC); st != 404 {
		t.Fatal("member read another's upload state", st)
	}
	if st, _, _ := req(t, r.s, "POST", r.root+"/"+mid+"/complete", map[string]any{}, r.memC); st != 404 {
		t.Fatal("member completed another's upload", st)
	}
	if st, _ := r.putPart(nil, mid, 1, p, sha256Hex(p)); st != 401 {
		t.Fatal("anonymous part", st)
	}
	st, other, _ := req(t, r.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, r.ownerC)
	if st != 200 {
		t.Fatal(st)
	}
	foreign := "/api/companies/" + other["id"].(string) + "/conversations/" + r.conv + "/media/" + mid
	if st, _, _ := req(t, r.s, "GET", foreign+"/parts", nil, r.ownerC); st != 404 {
		t.Fatal("cross-tenant path", st)
	}
}

// The expiry cleanup purges an abandoned resumable upload with its session
// and parts.
func TestMediaCleanupAbortsExpiredMultipart(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	mid, _ := r.reserve(r.ownerC, "notes.txt", multipartFixture)
	p := r.part(multipartFixture, 16, 1)
	r.putPart(r.ownerC, mid, 1, p, sha256Hex(p))
	r.s.db.Model(&CommunicationMedia{}).Where("id=?", mid).Update("expires_at", time.Now().Add(-time.Hour).UTC().Format(time.RFC3339Nano))
	if _, e := r.s.RunMediaCleanup(t.Context()); e != nil {
		t.Fatal(e)
	}
	if r.state(mid) != "purged" || r.sessionState(mid) != "aborted" || r.partRows(mid) != 0 {
		t.Fatalf("after cleanup %s %s %d", r.state(mid), r.sessionState(mid), r.partRows(mid))
	}
	if _, e := os.Stat(filepath.Join(r.store.(*FileMediaStore).root, mediaPartsDirectory, mid)); !os.IsNotExist(e) {
		t.Fatal("parts kept after expiry")
	}
}

// Older clients keep the single-request flow, and a store without multipart
// support offers none.
func TestLegacyUploadStillWorksAndPlainStoreOffersNoMultipart(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	mid := uploadCleanTestMedia(t, r.s, r.ownerC, r.cid, r.conv, "notes.txt", multipartFixture)
	if r.state(mid) != "clean" {
		t.Fatal("legacy upload not clean")
	}
	r.s.opts.MediaStore = plainMediaStore{r.store}
	_, offer := r.reserve(r.ownerC, "other.txt", multipartFixture)
	if offer != nil {
		t.Fatalf("plain store offered multipart: %v", offer)
	}
}

type plainMediaStore struct{ MediaStore }

// Migration 81 is mirrored byte for byte for Encore and declares every
// column the GORM models write.
func TestMigration81MirrorsAndCoversModels(t *testing.T) {
	up, e := os.ReadFile("../migrations/81_communication_media_uploads.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"81_communication_media_uploads.up.sql", "81_communication_media_uploads.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	s, _ := testServer(t)
	for _, model := range []any{&CommunicationMediaUpload{}, &CommunicationMediaPart{}} {
		statement := &gorm.Statement{DB: s.db}
		if e := statement.Parse(model); e != nil {
			t.Fatal(e)
		}
		if !bytes.Contains(up, []byte("CREATE TABLE "+statement.Schema.Table+" (")) {
			t.Fatalf("table %s missing", statement.Schema.Table)
		}
		for _, field := range statement.Schema.Fields {
			if field.DBName != "" && !bytes.Contains(up, []byte("\n "+field.DBName+" ")) {
				t.Errorf("%s.%s is not created by migration 81", statement.Schema.Table, field.DBName)
			}
		}
	}
}
