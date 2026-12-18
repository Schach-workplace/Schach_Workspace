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
	"strings"
	"testing"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

// T047.01 adapter tests. The filesystem backend always runs; the S3 backend
// runs against an S3-compatible store when MEDIA_S3_TEST_ENDPOINT,
// MEDIA_S3_TEST_ACCESS_KEY and MEDIA_S3_TEST_SECRET are set (a throwaway
// MinIO in the lab; credentials are generated per run and never committed).
// Each run creates and removes its own bucket.

func s3TestConfig(t *testing.T) (S3Config, *minio.Client) {
	t.Helper()
	endpoint, key, secret := os.Getenv("MEDIA_S3_TEST_ENDPOINT"), os.Getenv("MEDIA_S3_TEST_ACCESS_KEY"), os.Getenv("MEDIA_S3_TEST_SECRET")
	if endpoint == "" || key == "" || secret == "" {
		t.Skip("S3 backend tests need MEDIA_S3_TEST_ENDPOINT, MEDIA_S3_TEST_ACCESS_KEY and MEDIA_S3_TEST_SECRET")
	}
	host := strings.TrimPrefix(strings.TrimPrefix(endpoint, "https://"), "http://")
	client, e := minio.New(host, &minio.Options{Creds: credentials.NewStaticV4(key, secret, ""), Secure: strings.HasPrefix(endpoint, "https://"), BucketLookup: minio.BucketLookupPath})
	if e != nil {
		t.Fatal(e)
	}
	bucket := "t047-" + strings.ToLower(strings.TrimPrefix(newID("b"), "b_"))[:20]
	if e := client.MakeBucket(t.Context(), bucket, minio.MakeBucketOptions{}); e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() {
		ctx := context.Background()
		for upload := range client.ListIncompleteUploads(ctx, bucket, "", true) {
			_ = client.RemoveIncompleteUpload(ctx, bucket, upload.Key)
		}
		for object := range client.ListObjects(ctx, bucket, minio.ListObjectsOptions{Recursive: true}) {
			_ = client.RemoveObject(ctx, bucket, object.Key, minio.RemoveObjectOptions{})
		}
		_ = client.RemoveBucket(ctx, bucket)
	})
	return S3Config{Endpoint: endpoint, AllowHTTP: true, Bucket: bucket, AccessKeyID: key, SecretAccessKey: secret, Prefix: "connect/", PathStyle: true, SpoolDir: t.TempDir()}, client
}

func newTestS3Store(t *testing.T) (*S3MediaStore, *minio.Client, S3Config) {
	t.Helper()
	cfg, client := s3TestConfig(t)
	store, e := NewS3MediaStore(t.Context(), cfg)
	if e != nil {
		t.Fatal(e)
	}
	return store, client, cfg
}

type failingAtEnd struct {
	r io.Reader
}

func (f failingAtEnd) Read(p []byte) (int, error) {
	n, e := f.r.Read(p)
	if e == io.EOF {
		return n, errors.New("verification failed at end of stream")
	}
	return n, e
}

// objectStoreConformance is the adapter contract both backends satisfy.
// listsByPrefix is false for MinIO, which lists multipart uploads only for
// an exact object name (it expires stale uploads itself).
func objectStoreConformance(t *testing.T, store ObjectStore, partSize int64, listsByPrefix bool) {
	ctx := t.Context()
	key := newID("med")
	content := bytes.Repeat([]byte("0123456789abcdef"), 64)
	// A stream that fails at its end (a verifier's mismatch) commits nothing.
	if e := store.Put(ctx, key, failingAtEnd{bytes.NewReader(content)}); e == nil {
		t.Fatal("failing stream committed")
	}
	if _, e := store.Stat(ctx, key); !errors.Is(e, fs.ErrNotExist) {
		t.Fatalf("failed put left an object: %v", e)
	}
	if _, e := store.Open(ctx, key); !errors.Is(e, fs.ErrNotExist) {
		t.Fatalf("missing object open: %v", e)
	}
	if e := store.Put(ctx, key, bytes.NewReader(content)); e != nil {
		t.Fatal(e)
	}
	reader, e := store.Open(ctx, key)
	if e != nil {
		t.Fatal(e)
	}
	// Ranged reads serve authorized seeks without buffering the object.
	at, ok := reader.(io.ReaderAt)
	if !ok {
		t.Fatal("object is not seekable")
	}
	window := make([]byte, 10)
	if n, e := at.ReadAt(window, 100); n != 10 || (e != nil && e != io.EOF) || !bytes.Equal(window, content[100:110]) {
		t.Fatalf("ReadAt %d %v %q", n, e, window)
	}
	if stat, ok := reader.(interface{ Stat() (fs.FileInfo, error) }); !ok {
		t.Fatal("object reports no size")
	} else if info, e := stat.Stat(); e != nil || info.Size() != int64(len(content)) {
		t.Fatalf("stat %v %v", info, e)
	}
	_ = reader.Close()
	if keys, e := store.Keys(ctx, "", 10); e != nil || len(keys) != 1 || keys[0] != key {
		t.Fatalf("keys %v %v", keys, e)
	}
	if keys, e := store.Keys(ctx, key, 10); e != nil || len(keys) != 0 {
		t.Fatalf("keys after %v %v", keys, e)
	}
	if e := store.MoveAside(ctx, key); e != nil {
		t.Fatal(e)
	}
	if _, e := store.Stat(ctx, key); !errors.Is(e, fs.ErrNotExist) {
		t.Fatal("moved object still served")
	}
	if e := store.Delete(ctx, key); e != nil {
		t.Fatal("delete of an absent object", e)
	}
	if _, e := store.Open(ctx, "../escape"); e == nil {
		t.Fatal("unsafe key accepted")
	}
	// Multipart: verified parts, a refused wrong part, ordered assembly.
	key = newID("med")
	body := bytes.Repeat([]byte("T047"), int(partSize/4)*2+3)
	handle, e := store.BeginMultipart(ctx, key)
	if e != nil {
		t.Fatal(e)
	}
	parts := []CompletedPart{}
	for n := 1; int64(n-1)*partSize < int64(len(body)); n++ {
		chunk := body[int64(n-1)*partSize : min(int64(n)*partSize, int64(len(body)))]
		wrong := append([]byte{}, chunk...)
		wrong[0] ^= 1
		if _, e := store.PutPart(ctx, key, handle, n, int64(len(chunk)), sha256Hex(chunk), bytes.NewReader(wrong)); !errors.Is(e, ErrPartChecksum) {
			t.Fatalf("wrong part %d accepted: %v", n, e)
		}
		etag, e := store.PutPart(ctx, key, handle, n, int64(len(chunk)), sha256Hex(chunk), bytes.NewReader(chunk))
		if e != nil {
			t.Fatal(e)
		}
		parts = append(parts, CompletedPart{Number: n, Size: int64(len(chunk)), SHA256: sha256Hex(chunk), ETag: etag})
	}
	if _, e := store.Stat(ctx, key); !errors.Is(e, fs.ErrNotExist) {
		t.Fatal("parts visible before completion")
	}
	if e := store.CompleteMultipart(ctx, key, handle, parts); e != nil {
		t.Fatal(e)
	}
	if d, e := storedMediaDigest(ctx, store, key, int64(len(body))); e != nil || d != sha256Hex(body) {
		t.Fatalf("assembled digest %v", e)
	}
	// Abort discards parts; aborting twice is fine.
	key = newID("med")
	handle, e = store.BeginMultipart(ctx, key)
	if e != nil {
		t.Fatal(e)
	}
	chunk := body[:partSize]
	if _, e := store.PutPart(ctx, key, handle, 1, partSize, sha256Hex(chunk), bytes.NewReader(chunk)); e != nil {
		t.Fatal(e)
	}
	stale, e := store.StaleMultiparts(ctx, time.Now().Add(time.Minute), 100)
	if e != nil {
		t.Fatal(e)
	}
	found := false
	for _, s := range stale {
		found = found || (s.Key == key && s.Handle == handle)
	}
	if listsByPrefix && !found {
		t.Fatalf("open multipart not listed: %v", stale)
	}
	if e := store.AbortMultipart(ctx, key, handle); e != nil {
		t.Fatal(e)
	}
	if e := store.AbortMultipart(ctx, key, handle); e != nil {
		t.Fatal("second abort", e)
	}
	if stale, _ := store.StaleMultiparts(ctx, time.Now().Add(time.Minute), 100); len(stale) != 0 {
		t.Fatalf("aborted multipart still listed: %v", stale)
	}
}

func TestFileObjectStoreConformance(t *testing.T) {
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	objectStoreConformance(t, store, 64, true)
}

func TestS3ObjectStoreConformance(t *testing.T) {
	store, _, _ := newTestS3Store(t)
	objectStoreConformance(t, store, mediaMinPartBytes, os.Getenv("MEDIA_S3_TEST_LISTS_UPLOADS") == "true")
}

// Objects are laid out per company (objects/<company>/<key>); objects of the
// earlier flat layout are still read, listed, moved and deleted, and a key
// found by Keys is reachable without its company (row-less reconcile steps).
func TestS3CompanyLayoutAndFlatLayoutCompatibility(t *testing.T) {
	store, client, cfg := newTestS3Store(t)
	ctx := t.Context()
	tenant := withMediaCompany(ctx, "cmp_alpha")
	content := []byte("company scoped bytes")
	key := newID("med")
	if e := store.Put(tenant, key, bytes.NewReader(content)); e != nil {
		t.Fatal(e)
	}
	if _, e := client.StatObject(ctx, cfg.Bucket, "connect/objects/cmp_alpha/"+key, minio.StatObjectOptions{}); e != nil {
		t.Fatalf("not under the company segment: %v", e)
	}
	if d, e := storedMediaDigest(tenant, store, key, int64(len(content))); e != nil || d != sha256Hex(content) {
		t.Fatalf("tenant read %v", e)
	}
	// Written before company segments: read through a company context.
	flat := newID("med")
	if e := store.Put(ctx, flat, bytes.NewReader(content)); e != nil {
		t.Fatal(e)
	}
	if _, e := client.StatObject(ctx, cfg.Bucket, "connect/objects/"+flat, minio.StatObjectOptions{}); e != nil {
		t.Fatalf("flat object %v", e)
	}
	if d, e := storedMediaDigest(withMediaCompany(ctx, "cmp_alpha"), store, flat, int64(len(content))); e != nil || d != sha256Hex(content) {
		t.Fatalf("flat object not read through the company context: %v", e)
	}
	if info, e := store.Stat(withMediaCompany(ctx, "cmp_alpha"), flat); e != nil || info.Size != int64(len(content)) {
		t.Fatalf("flat stat %v", e)
	}
	// Listing finds both, and a listed company key is reachable without
	// its company afterwards.
	fresh, e := NewS3MediaStore(ctx, cfg)
	if e != nil {
		t.Fatal(e)
	}
	keys, e := fresh.Keys(ctx, "", 10)
	if e != nil || len(keys) != 2 {
		t.Fatalf("keys %v %v", keys, e)
	}
	paged, e := fresh.Keys(ctx, keys[0], 10)
	if e != nil || len(paged) != 1 || paged[0] != keys[1] {
		t.Fatalf("paged keys %v after %s: %v", paged, keys[0], e)
	}
	if _, e := fresh.Stat(ctx, key); e != nil {
		t.Fatalf("listed company key not found without its company: %v", e)
	}
	if e := fresh.MoveAside(ctx, key); e != nil {
		t.Fatal(e)
	}
	if _, e := client.StatObject(ctx, cfg.Bucket, "connect/orphaned/cmp_alpha/"+key, minio.StatObjectOptions{}); e != nil {
		t.Fatalf("moved aside under the company segment: %v", e)
	}
	if e := store.Delete(withMediaCompany(ctx, "cmp_alpha"), flat); e != nil {
		t.Fatal(e)
	}
	if _, e := store.Stat(ctx, flat); !errors.Is(e, fs.ErrNotExist) {
		t.Fatal("flat object not deleted through the company context")
	}
	// Multipart: the handle records the layout it began under, so a flat
	// session stored before the upgrade still completes.
	for _, c := range []context.Context{tenant, ctx} {
		mkey := newID("med")
		handle, e := store.BeginMultipart(c, mkey)
		if e != nil {
			t.Fatal(e)
		}
		if (c == tenant) != strings.HasPrefix(handle, "c/cmp_alpha/") {
			t.Fatalf("handle %q", handle)
		}
		etag, e := store.PutPart(ctx, mkey, handle, 1, int64(len(content)), sha256Hex(content), bytes.NewReader(content))
		if e != nil {
			t.Fatal(e)
		}
		if e := store.CompleteMultipart(ctx, mkey, handle, []CompletedPart{{Number: 1, Size: int64(len(content)), SHA256: sha256Hex(content), ETag: etag}}); e != nil {
			t.Fatal(e)
		}
		if d, e := storedMediaDigest(c, store, mkey, int64(len(content))); e != nil || d != sha256Hex(content) {
			t.Fatalf("assembled %v", e)
		}
	}
	if _, e := store.Open(withMediaCompany(ctx, "../x"), key); e == nil {
		t.Fatal("unsafe company segment accepted")
	}
}

// The bucket itself verifies the declared part SHA-256 (signed payload
// hash), so a body that differs is refused even without the local verifier.
func TestS3RejectsPartWhoseBytesDifferFromDeclaredHash(t *testing.T) {
	store, _, _ := newTestS3Store(t)
	key := newID("med")
	handle, e := store.BeginMultipart(t.Context(), key)
	if e != nil {
		t.Fatal(e)
	}
	declared := bytes.Repeat([]byte{'a'}, 1024)
	sent := bytes.Repeat([]byte{'b'}, 1024)
	name, id, e := store.upload(key, handle)
	if e != nil {
		t.Fatal(e)
	}
	_, e = store.core.PutObjectPart(t.Context(), store.bucket, name, id, 1, bytes.NewReader(sent), int64(len(sent)), minio.PutObjectPartOptions{Sha256Hex: sha256Hex(declared), DisableContentSha256: true})
	if code := minio.ToErrorResponse(e).Code; code != "XAmzContentSHA256Mismatch" {
		t.Fatalf("store verdict %q (%v), want XAmzContentSHA256Mismatch", code, e)
	}
	t.Logf("store verdict: %s", minio.ToErrorResponse(e).Code)
}

// Fail closed: a public bucket, a missing bucket, an unreachable endpoint or
// an incomplete configuration never yields a store.
func TestS3ConfigurationFailsClosed(t *testing.T) {
	base := S3Config{Endpoint: "https://s3.invalid", Bucket: "b", AccessKeyID: "k", SecretAccessKey: "s"}
	cases := map[string]func(c *S3Config){
		"http without opt-in": func(c *S3Config) { c.Endpoint = "http://minio.local:9000" },
		"endpoint path":       func(c *S3Config) { c.Endpoint = "https://s3.invalid/bucket" },
		"endpoint userinfo":   func(c *S3Config) { c.Endpoint = "https://user:pw@s3.invalid" },
		"no bucket":           func(c *S3Config) { c.Bucket = "" },
		"no key":              func(c *S3Config) { c.AccessKeyID = "" },
		"no secret":           func(c *S3Config) { c.SecretAccessKey = "" },
		"bad prefix":          func(c *S3Config) { c.Prefix = "../up" },
		"kms without key":     func(c *S3Config) { c.SSE = "aws:kms" },
		"unknown sse":         func(c *S3Config) { c.SSE = "rot13" },
		"unreachable":         func(c *S3Config) { c.Endpoint = "https://127.0.0.1:1" },
	}
	for name, mutate := range cases {
		cfg := base
		mutate(&cfg)
		ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
		if store, e := NewS3MediaStore(ctx, cfg); e == nil || store != nil {
			t.Errorf("%s: store created", name)
		}
		cancel()
	}
	t.Setenv("MEDIA_STORAGE", "s3")
	t.Setenv("MEDIA_S3_ENDPOINT", "")
	if e := ConfigureCommunication(&Options{}); e == nil {
		t.Fatal("MEDIA_STORAGE=s3 without settings started")
	}
	t.Setenv("MEDIA_STORAGE", "ftp")
	if e := ConfigureCommunication(&Options{}); e == nil {
		t.Fatal("unknown MEDIA_STORAGE accepted")
	}
	t.Setenv("MEDIA_STORAGE", "file")
	t.Setenv("MEDIA_ROOT", "")
	if e := ConfigureCommunication(&Options{}); e == nil {
		t.Fatal("MEDIA_STORAGE=file without MEDIA_ROOT accepted")
	}
	t.Setenv("MEDIA_STORAGE", "")
	t.Setenv("COMMUNICATION_MEDIA_PART_BYTES", "1024")
	if e := ConfigureCommunication(&Options{}); e == nil {
		t.Fatal("part size below the S3 minimum accepted")
	}
	if !bucketPolicyIsPublic(`{"Statement":[{"Effect":"Allow","Principal":{"AWS":["*"]},"Action":["s3:GetObject"]}]}`) || !bucketPolicyIsPublic(`{"Statement":[{"Effect":"Allow","Principal":"*"}]}`) || bucketPolicyIsPublic(`{"Statement":[{"Effect":"Allow","Principal":{"AWS":["arn:aws:iam::1:role/app"]}}]}`) || bucketPolicyIsPublic("") {
		t.Fatal("public policy detection")
	}
}

func TestS3RefusesPublicOrMissingBucket(t *testing.T) {
	cfg, client := s3TestConfig(t)
	public := `{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"AWS":["*"]},"Action":["s3:GetObject"],"Resource":["arn:aws:s3:::` + cfg.Bucket + `/*"]}]}`
	if e := client.SetBucketPolicy(t.Context(), cfg.Bucket, public); e != nil {
		t.Fatal(e)
	}
	if _, e := NewS3MediaStore(t.Context(), cfg); e == nil || !strings.Contains(e.Error(), "public") {
		t.Fatalf("public bucket accepted: %v", e)
	}
	_ = client.SetBucketPolicy(t.Context(), cfg.Bucket, "")
	missing := cfg
	missing.Bucket = cfg.Bucket + "-absent"
	if _, e := NewS3MediaStore(t.Context(), missing); e == nil {
		t.Fatal("missing bucket accepted")
	}
	wrong := cfg
	wrong.SecretAccessKey = "not-the-secret"
	if _, e := NewS3MediaStore(t.Context(), wrong); e == nil {
		t.Fatal("wrong credentials accepted")
	}
}

// QA-047-01 / QA-047-02 / E025 against the S3 backend with real 5 MiB parts:
// an exact 25 MiB fixture is interrupted after half, resumed and verified,
// scanned and bound; download and range seek are authorized per request; a
// removed recipient's old URL is denied; an unsafe fixture is never bound;
// the reconcile dry run then finds no orphans and no drift.
func TestS3ResumableUpload25MiBEndToEnd(t *testing.T) {
	store, client, cfg := newTestS3Store(t)
	r := newMultipartRig(t, store, mediaMinPartBytes)
	content := bytes.Repeat([]byte("Exact 25 MiB synthetic fixture line for T047.\n"), (25<<20)/40+1)[:25<<20]
	mid, offer := r.reserve(r.ownerC, "fixture.txt", content)
	if offer["partCount"] != float64(5) {
		t.Fatalf("offer %v", offer)
	}
	// Upload half, then the connection drops.
	for _, n := range []int{1, 2} {
		p := r.part(content, mediaMinPartBytes, n)
		if st, b := r.putPart(r.ownerC, mid, n, p, sha256Hex(p)); st != 200 {
			t.Fatalf("part %d %d %v", n, st, b)
		}
	}
	p3 := r.part(content, mediaMinPartBytes, 3)
	interrupted := httptest.NewRequest("PUT", r.root+"/"+mid+"/parts/3", io.LimitReader(bytes.NewReader(p3), int64(len(p3)/2)))
	interrupted.ContentLength = int64(len(p3))
	interrupted.Header.Set("X-Part-SHA256", sha256Hex(p3))
	interrupted.AddCookie(r.ownerC)
	w := httptest.NewRecorder()
	r.s.ServeHTTP(w, interrupted)
	if w.Code == 200 {
		t.Fatal("interrupted part accepted")
	}
	// Resume from the server's list.
	have := map[int]bool{}
	for _, n := range r.parts(r.ownerC, mid) {
		have[n] = true
	}
	if len(have) != 2 || !have[1] || !have[2] {
		t.Fatalf("resume list %v", have)
	}
	for n := 1; n <= 5; n++ {
		if have[n] {
			continue
		}
		p := r.part(content, mediaMinPartBytes, n)
		if st, b := r.putPart(r.ownerC, mid, n, p, sha256Hex(p)); st != 200 {
			t.Fatalf("resume part %d %d %v", n, st, b)
		}
	}
	if st, _, w := req(t, r.s, "POST", r.root+"/"+mid+"/complete", map[string]any{}, r.ownerC); st != 200 {
		t.Fatalf("complete %d %s", st, w.Body.String())
	}
	if r.state(mid) != "clean" {
		t.Fatal("not clean")
	}
	// The object lives only in the private bucket under the prefix.
	info, e := client.StatObject(t.Context(), cfg.Bucket, "connect/objects/"+r.cid+"/"+mid, minio.StatObjectOptions{})
	if e != nil || info.Size != int64(len(content)) {
		t.Fatalf("bucket object %v %v", info.Size, e)
	}
	financeOK(t, r.s, "POST", "/api/companies/"+r.cid+"/conversations/"+r.conv+"/messages", map[string]any{"clientMessageId": "e025", "body": "fixture.txt", "mediaIds": []string{mid}}, r.ownerC)
	st, _, dl := req(t, r.s, "GET", r.root+"/"+mid+"/download", nil, r.memC)
	if st != 200 || sha256Hex(dl.Body.Bytes()) != sha256Hex(content) {
		t.Fatalf("authorized download %d", st)
	}
	t.Logf("E025 checksum %s (%d bytes) verified after resume", sha256Hex(content), len(content))
	// Remove the recipient: the old URL is denied.
	if st, _, _ := req(t, r.s, "POST", "/api/companies/"+r.cid+"/conversations/"+r.conv+"/members", map[string]any{"expectedVersion": 1, "userId": r.member, "role": "member", "active": false}, r.ownerC); st != 200 {
		t.Fatal("remove recipient", st)
	}
	if st, _, _ := req(t, r.s, "GET", r.root+"/"+mid+"/download", nil, r.memC); st != 404 {
		t.Fatalf("revoked download %d", st)
	}
	// Unsafe fixture: rejected, not bound.
	r.s.opts.MediaScanner = rejectingTestScanner{}
	unsafe := []byte("synthetic unsafe fixture (scanner stub verdict)\n")
	unsafeID, _ := r.reserve(r.ownerC, "unsafe.txt", unsafe)
	if st, b := r.putPart(r.ownerC, unsafeID, 1, unsafe, sha256Hex(unsafe)); st != 200 {
		t.Fatal(st, b)
	}
	if st, _, _ := req(t, r.s, "POST", r.root+"/"+unsafeID+"/complete", map[string]any{}, r.ownerC); st != 422 || r.state(unsafeID) != "rejected" {
		t.Fatalf("unsafe completed %d %s", st, r.state(unsafeID))
	}
	if st, _, _ := req(t, r.s, "POST", "/api/companies/"+r.cid+"/conversations/"+r.conv+"/messages", map[string]any{"clientMessageId": "e025-unsafe", "body": "x", "mediaIds": []string{unsafeID}}, r.ownerC); st == 200 {
		t.Fatal("unsafe bound")
	}
	// Exactly one clean asset; no orphans or drift.
	var clean int64
	r.s.db.Model(&CommunicationMedia{}).Where("company_id=? AND state=?", r.cid, "clean").Count(&clean)
	plan, e := r.s.ReconcileMediaStore(t.Context(), time.Now(), false, 0)
	if e != nil || clean != 1 || plan.Changes() != 0 || plan.RecentOrphans.Count != 0 {
		t.Fatalf("clean %d plan %+v %v", clean, plan, e)
	}
	t.Logf("E025 clean assets %d, orphans %d, objects %d, rows %d", clean, plan.MoveAside.Count+plan.RecentOrphans.Count, plan.ObjectsChecked, plan.RowsChecked)
}

// Authorized seek on the S3 backend: ranged reads come from the bucket per
// request, and each range request is authorized on its own.
func TestS3RangeSeekIsReauthorizedPerRequest(t *testing.T) {
	store, _, _ := newTestS3Store(t)
	rangeSeekScenario(t, store, mediaMinPartBytes)
}

// fakeS3Bucket answers the startup privacy probes of one bucket like an
// S3-compatible provider would; each probe returns status and body.
type fakeS3Bucket struct {
	policy, acl, block func() (int, string)
}

func s3ErrorBody(code string) string {
	return `<?xml version="1.0" encoding="UTF-8"?><Error><Code>` + code + `</Code><Message>fake</Message></Error>`
}

func (f fakeS3Bucket) serve(t *testing.T) string {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		query := r.URL.Query()
		var status int
		var body string
		switch {
		case r.Method == http.MethodHead:
			w.WriteHeader(http.StatusOK)
			return
		case query.Has("policy"):
			status, body = f.policy()
		case query.Has("acl"):
			status, body = f.acl()
		case query.Has("publicAccessBlock"):
			status, body = f.block()
		default:
			status, body = http.StatusNotImplemented, s3ErrorBody("NotImplemented")
		}
		w.Header().Set("Content-Type", "application/xml")
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}))
	t.Cleanup(server.Close)
	return server.URL
}

const privateACL = `<AccessControlPolicy><Owner><ID>o</ID></Owner><AccessControlList><Grant><Grantee xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="CanonicalUser"><ID>o</ID></Grantee><Permission>FULL_CONTROL</Permission></Grant></AccessControlList></AccessControlPolicy>`

func groupACL(group string) string {
	return `<AccessControlPolicy><AccessControlList><Grant><Grantee xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="Group"><URI>http://acs.amazonaws.com/groups/global/` + group + `</URI></Grantee><Permission>READ</Permission></Grant></AccessControlList></AccessControlPolicy>`
}

func blockXML(all bool) string {
	last := "true"
	if !all {
		last = "false"
	}
	return `<PublicAccessBlockConfiguration><BlockPublicAcls>true</BlockPublicAcls><IgnorePublicAcls>true</IgnorePublicAcls><BlockPublicPolicy>true</BlockPublicPolicy><RestrictPublicBuckets>` + last + `</RestrictPublicBuckets></PublicAccessBlockConfiguration>`
}

func answer(status int, body string) func() (int, string) {
	return func() (int, string) { return status, body }
}

// Fix round 1: the bucket must be provably private, or startup refuses.
func TestS3PrivacyChecksFailClosed(t *testing.T) {
	noPolicy := answer(http.StatusNotFound, s3ErrorBody("NoSuchBucketPolicy"))
	private := answer(http.StatusOK, privateACL)
	blocked := answer(http.StatusOK, blockXML(true))
	notImplemented := answer(http.StatusNotImplemented, s3ErrorBody("NotImplemented"))
	denied := answer(http.StatusForbidden, s3ErrorBody("AccessDenied"))
	cases := []struct {
		name   string
		bucket fakeS3Bucket
		skip   bool
		refuse string
	}{
		{"private bucket", fakeS3Bucket{noPolicy, private, blocked}, false, ""},
		{"private policy", fakeS3Bucket{answer(200, `{"Statement":[{"Effect":"Allow","Principal":{"AWS":["arn:aws:iam::1:role/app"]}}]}`), private, blocked}, false, ""},
		{"provider without ACL and Public Access Block APIs", fakeS3Bucket{noPolicy, notImplemented, notImplemented}, false, ""},
		{"unreadable policy", fakeS3Bucket{denied, private, blocked}, false, "policy could not be read"},
		{"public policy", fakeS3Bucket{answer(200, `{"Statement":[{"Effect":"Allow","Principal":"*"}]}`), private, blocked}, false, "policy grants public access"},
		{"ACL grants AllUsers", fakeS3Bucket{noPolicy, answer(200, groupACL("AllUsers")), blocked}, false, "AllUsers or AuthenticatedUsers"},
		{"ACL grants AuthenticatedUsers", fakeS3Bucket{noPolicy, answer(200, groupACL("AuthenticatedUsers")), blocked}, false, "AllUsers or AuthenticatedUsers"},
		{"unreadable ACL", fakeS3Bucket{noPolicy, denied, blocked}, false, "ACL could not be read"},
		{"unparsable ACL", fakeS3Bucket{noPolicy, answer(200, "<not-xml"), blocked}, false, "ACL could not be parsed"},
		{"no Public Access Block", fakeS3Bucket{noPolicy, private, answer(404, s3ErrorBody("NoSuchPublicAccessBlockConfiguration"))}, false, "no Public Access Block"},
		{"Public Access Block partly off", fakeS3Bucket{noPolicy, private, answer(200, blockXML(false))}, false, "must have BlockPublicAcls"},
		{"unreadable Public Access Block", fakeS3Bucket{noPolicy, private, denied}, false, "Public Access Block could not be read"},
		{"opt-out with an unreadable policy", fakeS3Bucket{denied, denied, denied}, true, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			cfg := S3Config{Endpoint: c.bucket.serve(t), AllowHTTP: true, Bucket: "media", AccessKeyID: "k", SecretAccessKey: "s", PathStyle: true, SkipPublicCheck: c.skip}
			store, e := NewS3MediaStore(t.Context(), cfg)
			if c.refuse == "" {
				if e != nil || store == nil {
					t.Fatalf("refused: %v", e)
				}
				return
			}
			if e == nil || store != nil || !strings.Contains(e.Error(), c.refuse) {
				t.Fatalf("got %v, want a refusal containing %q", e, c.refuse)
			}
		})
	}
	// The opt-out is read from CONNECT_S3_SKIP_PUBLIC_CHECK only when it is
	// exactly true.
	t.Setenv("CONNECT_S3_SKIP_PUBLIC_CHECK", "yes")
	if s3ConfigFromEnvironment().SkipPublicCheck {
		t.Fatal("opt-out accepted a value other than true")
	}
	t.Setenv("CONNECT_S3_SKIP_PUBLIC_CHECK", "true")
	if !s3ConfigFromEnvironment().SkipPublicCheck {
		t.Fatal("opt-out not read")
	}
}
