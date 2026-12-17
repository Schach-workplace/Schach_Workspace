package platform

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
	"github.com/minio/minio-go/v7/pkg/encrypt"
	"github.com/minio/minio-go/v7/pkg/signer"
)

// S3Config configures the S3-compatible backend (T047.01). It is read from
// MEDIA_S3_* environment variables (s3ConfigFromEnvironment); credentials are
// never stored in code or configuration files.
type S3Config struct {
	// Endpoint is an absolute https:// URL (http:// only with AllowHTTP, for a
	// private lab such as a local MinIO).
	Endpoint        string
	AllowHTTP       bool
	Bucket          string
	Region          string
	Prefix          string
	AccessKeyID     string
	SecretAccessKey string
	SessionToken    string
	// SSE is "" (bucket default), "AES256" (SSE-S3) or "aws:kms" with KMSKeyID.
	SSE      string
	KMSKeyID string
	// SpoolDir holds a single-request (legacy) upload while it is verified;
	// empty means the system temporary directory.
	SpoolDir string
	// PathStyle forces path-style bucket addressing (most S3-compatible stores).
	PathStyle bool
	// SkipPublicCheck (CONNECT_S3_SKIP_PUBLIC_CHECK=true) skips the startup
	// privacy checks for a provider that does not implement the bucket
	// policy, ACL or Public Access Block APIs. It is logged as an error on
	// every start; the operator then owns proving the bucket private.
	SkipPublicCheck bool
}

// S3MediaStore keeps every object private in one bucket under Prefix:
// committed objects at <prefix>objects/<company>/<key>, objects moved aside
// by the reconciler at <prefix>orphaned/<company>/<key>. Objects written
// before the company segment existed (<prefix>objects/<key>) are still read,
// moved and deleted. Multipart uploads are native S3
// multipart uploads; every part is sent with its declared SHA-256 as the
// signed payload hash, so the store itself rejects a body that differs.
type S3MediaStore struct {
	client *minio.Client
	core   minio.Core
	bucket string
	prefix string
	sse    encrypt.ServerSide
	spool  string
	// located remembers the company segment of keys listed by Keys, so a
	// reconcile step on a row-less object (no company known) still finds it.
	located sync.Map
	count   atomic.Int64
}

var (
	s3PrefixPattern  = regexp.MustCompile(`^([A-Za-z0-9_.-]+/)*$`)
	s3CompanyPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,80}$`)
)

// s3LocatedLimit bounds the key -> company memory of one inventory walk.
const s3LocatedLimit = 200000

const s3SpoolPrefix = "schach-media-spool-"

// NewS3MediaStore validates the configuration and the bucket and fails closed:
// a missing setting, an unreachable endpoint, a missing bucket or a bucket
// policy that grants public access is an error, never a fallback.
func NewS3MediaStore(ctx context.Context, cfg S3Config) (*S3MediaStore, error) {
	endpoint, e := url.Parse(cfg.Endpoint)
	if e != nil || endpoint.Host == "" || endpoint.User != nil || (endpoint.Path != "" && endpoint.Path != "/") || endpoint.RawQuery != "" || endpoint.Fragment != "" {
		return nil, errors.New("MEDIA_S3_ENDPOINT must be an absolute URL without path, query or credentials")
	}
	switch endpoint.Scheme {
	case "https":
	case "http":
		if !cfg.AllowHTTP {
			return nil, errors.New("MEDIA_S3_ENDPOINT must use https (set MEDIA_S3_ALLOW_HTTP=true only for a private lab store)")
		}
	default:
		return nil, errors.New("MEDIA_S3_ENDPOINT must use https")
	}
	if cfg.Bucket == "" || cfg.AccessKeyID == "" || cfg.SecretAccessKey == "" {
		return nil, errors.New("MEDIA_S3_BUCKET, MEDIA_S3_ACCESS_KEY_ID and MEDIA_S3_SECRET_ACCESS_KEY are required")
	}
	if !s3PrefixPattern.MatchString(cfg.Prefix) || strings.Contains(cfg.Prefix, "..") {
		return nil, errors.New("MEDIA_S3_PREFIX must be empty or path segments ending in /")
	}
	if cfg.Region == "" {
		cfg.Region = "us-east-1"
	}
	var sse encrypt.ServerSide
	switch cfg.SSE {
	case "":
	case "AES256":
		sse = encrypt.NewSSE()
	case "aws:kms":
		if cfg.KMSKeyID == "" {
			return nil, errors.New("MEDIA_S3_KMS_KEY_ID is required with MEDIA_S3_SSE=aws:kms")
		}
		if sse, e = encrypt.NewSSEKMS(cfg.KMSKeyID, nil); e != nil {
			return nil, e
		}
	default:
		return nil, errors.New("MEDIA_S3_SSE must be empty, AES256 or aws:kms")
	}
	spool := cfg.SpoolDir
	if spool == "" {
		spool = os.TempDir()
	}
	if info, e := os.Stat(spool); e != nil || !info.IsDir() {
		return nil, errors.New("MEDIA_S3_SPOOL_DIR must be an existing directory")
	}
	lookup := minio.BucketLookupAuto
	if cfg.PathStyle {
		lookup = minio.BucketLookupPath
	}
	client, e := minio.New(endpoint.Host, &minio.Options{
		Creds:        credentials.NewStaticV4(cfg.AccessKeyID, cfg.SecretAccessKey, cfg.SessionToken),
		Secure:       endpoint.Scheme == "https",
		Region:       cfg.Region,
		BucketLookup: lookup,
	})
	if e != nil {
		return nil, e
	}
	store := &S3MediaStore{client: client, core: minio.Core{Client: client}, bucket: cfg.Bucket, prefix: cfg.Prefix, sse: sse, spool: spool}
	bounded, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	exists, e := client.BucketExists(bounded, cfg.Bucket)
	if e != nil {
		return nil, errors.New("media bucket is not reachable: " + minio.ToErrorResponse(e).Code)
	}
	if !exists {
		return nil, errors.New("media bucket does not exist")
	}
	if cfg.SkipPublicCheck {
		slog.Error("CONNECT_S3_SKIP_PUBLIC_CHECK=true: the media bucket's policy, ACL and Public Access Block were NOT verified; the operator must prove the bucket private", "bucket", cfg.Bucket)
		return store, nil
	}
	if e := verifyS3BucketPrivate(bounded, client, cfg); e != nil {
		return nil, e
	}
	return store, nil
}

// verifyS3BucketPrivate fails closed unless the bucket is provably private:
// the policy must be readable and grant nothing to every principal; where
// the provider implements them, the bucket ACL must grant nothing to the
// AllUsers or AuthenticatedUsers groups and the bucket's Public Access Block
// must have all four settings on. A provider that answers NotImplemented
// for the ACL or Public Access Block API is logged and accepted (the policy
// check still applies); any other failure to read refuses to start.
func verifyS3BucketPrivate(ctx context.Context, client *minio.Client, cfg S3Config) error {
	policy, e := client.GetBucketPolicy(ctx, cfg.Bucket)
	if e != nil {
		return errors.New("media bucket policy could not be read (" + minio.ToErrorResponse(e).Code + "); grant s3:GetBucketPolicy or set CONNECT_S3_SKIP_PUBLIC_CHECK=true for a provider without it")
	}
	if bucketPolicyIsPublic(policy) {
		return errors.New("media bucket policy grants public access; Connect media must stay private")
	}
	status, code, body, e := s3BucketSubresource(ctx, client, cfg, "acl")
	switch {
	case e != nil:
		return errors.New("media bucket ACL could not be read: " + e.Error())
	case status == http.StatusOK:
		public, e := bucketACLIsPublic(body)
		if e != nil {
			return errors.New("media bucket ACL could not be parsed")
		}
		if public {
			return errors.New("media bucket ACL grants access to AllUsers or AuthenticatedUsers; Connect media must stay private")
		}
	case s3NotImplemented(status, code):
		slog.Warn("media bucket ACL API not implemented by this provider; ACL check skipped", "code", code)
	default:
		return errors.New("media bucket ACL could not be read (" + code + "); grant s3:GetBucketAcl or set CONNECT_S3_SKIP_PUBLIC_CHECK=true for a provider without it")
	}
	status, code, body, e = s3BucketSubresource(ctx, client, cfg, "publicAccessBlock")
	switch {
	case e != nil:
		return errors.New("media bucket Public Access Block could not be read: " + e.Error())
	case status == http.StatusOK:
		on, e := publicAccessBlockOn(body)
		if e != nil {
			return errors.New("media bucket Public Access Block could not be parsed")
		}
		if !on {
			return errors.New("media bucket Public Access Block must have BlockPublicAcls, IgnorePublicAcls, BlockPublicPolicy and RestrictPublicBuckets on")
		}
	case code == "NoSuchPublicAccessBlockConfiguration":
		return errors.New("media bucket has no Public Access Block; turn on all four Block Public Access settings for the bucket")
	case s3NotImplemented(status, code):
		slog.Warn("media bucket Public Access Block API not implemented by this provider; check skipped", "code", code)
	default:
		return errors.New("media bucket Public Access Block could not be read (" + code + "); grant s3:GetBucketPublicAccessBlock or set CONNECT_S3_SKIP_PUBLIC_CHECK=true for a provider without it")
	}
	return nil
}

func s3NotImplemented(status int, code string) bool {
	return code == "NotImplemented" || code == "XNotImplemented" || status == http.StatusNotImplemented
}

// s3BucketSubresource sends a signed GET for a bucket subresource that
// minio-go does not expose (?acl, ?publicAccessBlock) and returns the HTTP
// status, the S3 error code (if any) and the body (at most 1 MiB).
func s3BucketSubresource(ctx context.Context, client *minio.Client, cfg S3Config, subresource string) (int, string, []byte, error) {
	endpoint := client.EndpointURL()
	target := url.URL{Scheme: endpoint.Scheme, Host: endpoint.Host, Path: "/" + cfg.Bucket + "/", RawQuery: subresource + "="}
	if !cfg.PathStyle && strings.HasSuffix(endpoint.Hostname(), "amazonaws.com") {
		target.Host, target.Path = cfg.Bucket+"."+endpoint.Host, "/"
	}
	request, e := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
	if e != nil {
		return 0, "", nil, e
	}
	request.Header.Set("X-Amz-Content-Sha256", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
	region := cfg.Region
	if region == "" {
		region = "us-east-1"
	}
	signed := signer.SignV4(*request, cfg.AccessKeyID, cfg.SecretAccessKey, cfg.SessionToken, region)
	response, e := http.DefaultClient.Do(signed)
	if e != nil {
		return 0, "", nil, errors.New("request failed")
	}
	defer response.Body.Close()
	body, e := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if e != nil {
		return 0, "", nil, e
	}
	code := ""
	if response.StatusCode != http.StatusOK {
		var failure struct{ Code string }
		_ = xml.Unmarshal(body, &failure)
		code = failure.Code
		if code == "" {
			code = strconv.Itoa(response.StatusCode)
		}
	}
	return response.StatusCode, code, body, nil
}

// bucketACLIsPublic reports a grant to the AllUsers or AuthenticatedUsers
// group.
func bucketACLIsPublic(body []byte) (bool, error) {
	var acl struct {
		Grants []struct {
			Grantee struct {
				URI string `xml:"URI"`
			} `xml:"Grantee"`
		} `xml:"AccessControlList>Grant"`
	}
	if e := xml.Unmarshal(body, &acl); e != nil {
		return false, e
	}
	for _, grant := range acl.Grants {
		uri := strings.TrimSpace(grant.Grantee.URI)
		if strings.HasSuffix(uri, "/global/AllUsers") || strings.HasSuffix(uri, "/global/AuthenticatedUsers") {
			return true, nil
		}
	}
	return false, nil
}

// publicAccessBlockOn reports all four Block Public Access settings on.
func publicAccessBlockOn(body []byte) (bool, error) {
	var block struct {
		BlockPublicAcls       bool
		IgnorePublicAcls      bool
		BlockPublicPolicy     bool
		RestrictPublicBuckets bool
	}
	if e := xml.Unmarshal(body, &block); e != nil {
		return false, e
	}
	return block.BlockPublicAcls && block.IgnorePublicAcls && block.BlockPublicPolicy && block.RestrictPublicBuckets, nil
}

// bucketPolicyIsPublic reports an Allow statement for every principal.
func bucketPolicyIsPublic(policy string) bool {
	if strings.TrimSpace(policy) == "" {
		return false
	}
	var document struct {
		Statement []struct {
			Effect    string
			Principal any
		}
	}
	if json.Unmarshal([]byte(policy), &document) != nil {
		return true // unreadable policy: fail closed
	}
	for _, statement := range document.Statement {
		if !strings.EqualFold(statement.Effect, "Allow") {
			continue
		}
		switch p := statement.Principal.(type) {
		case string:
			if p == "*" {
				return true
			}
		case map[string]any:
			for _, v := range p {
				if v == "*" {
					return true
				}
				if list, ok := v.([]any); ok {
					for _, item := range list {
						if item == "*" {
							return true
						}
					}
				}
			}
		}
	}
	return false
}

func (s *S3MediaStore) Backend() string { return "s3" }

// MaxObjectBytes is the S3 limit of one PUT, which Put uses.
func (s *S3MediaStore) MaxObjectBytes() int64 { return 5 << 30 }

// names returns the object name for key and, when it differs, the name the
// key had before company segments (read, move and delete fall back to it).
func (s *S3MediaStore) names(ctx context.Context, key string) (string, string, error) {
	if !mediaKeyPattern.MatchString(key) {
		return "", "", errors.New("invalid media key")
	}
	legacy := s.prefix + "objects/" + key
	company := mediaCompanyFrom(ctx)
	if company == "" {
		if found, ok := s.located.Load(key); ok {
			company = found.(string)
		}
	}
	if company == "" {
		return legacy, "", nil
	}
	if !s3CompanyPattern.MatchString(company) {
		return "", "", errors.New("invalid media company")
	}
	return s.prefix + "objects/" + company + "/" + key, legacy, nil
}

// object is the name new bytes are written under.
func (s *S3MediaStore) object(ctx context.Context, key string) (string, error) {
	name, _, e := s.names(ctx, key)
	return name, e
}

// remember records where Keys found a key (bounded).
func (s *S3MediaStore) remember(key, company string) {
	if _, loaded := s.located.Swap(key, company); !loaded && s.count.Add(1) > s3LocatedLimit {
		s.located.Clear()
		s.count.Store(0)
		s.located.Store(key, company)
		s.count.Store(1)
	}
}

func s3Missing(e error) bool {
	code := minio.ToErrorResponse(e).Code
	return code == minio.NoSuchKey || code == "NoSuchUpload" || code == "NotFound"
}

// Put spools the stream to a private temporary file while hashing it; only a
// stream that ended without error (a verifying reader reports a mismatch
// instead of EOF) is sent, with its SHA-256 as the signed payload hash, so
// the object becomes visible atomically and only with verified bytes.
func (s *S3MediaStore) Put(ctx context.Context, key string, reader io.Reader) error {
	name, e := s.object(ctx, key)
	if e != nil {
		return e
	}
	file, e := os.CreateTemp(s.spool, s3SpoolPrefix)
	if e != nil {
		return e
	}
	defer os.Remove(file.Name())
	defer file.Close()
	digest := sha256.New()
	size, e := io.Copy(io.MultiWriter(file, digest), reader)
	if e != nil {
		return e
	}
	if e = ctx.Err(); e != nil {
		return e
	}
	if _, e = file.Seek(0, io.SeekStart); e != nil {
		return e
	}
	_, e = s.core.PutObject(ctx, s.bucket, name, file, size, "", hex.EncodeToString(digest.Sum(nil)), minio.PutObjectOptions{
		ContentType: "application/octet-stream", ServerSideEncryption: s.sse, DisableContentSha256: true,
	})
	return e
}

// s3Object is an open object: sequential reads, ranged ReadAt/Seek (so the
// authorized preview handler serves HTTP range requests without buffering)
// and the size recorded by the store.
type s3Object struct {
	*minio.Object
	info minio.ObjectInfo
}

type s3FileInfo struct{ info minio.ObjectInfo }

func (i s3FileInfo) Name() string       { return filepath.Base(i.info.Key) }
func (i s3FileInfo) Size() int64        { return i.info.Size }
func (i s3FileInfo) Mode() fs.FileMode  { return 0o400 }
func (i s3FileInfo) ModTime() time.Time { return i.info.LastModified }
func (i s3FileInfo) IsDir() bool        { return false }
func (i s3FileInfo) Sys() any           { return nil }

// Stat matches *os.File, which the download handler uses to refuse a
// response that cannot deliver the recorded size.
func (o *s3Object) Stat() (fs.FileInfo, error) { return s3FileInfo{o.info}, nil }

func (s *S3MediaStore) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	name, legacy, e := s.names(ctx, key)
	if e != nil {
		return nil, e
	}
	reader, e := s.open(ctx, name)
	if errors.Is(e, fs.ErrNotExist) && legacy != "" {
		return s.open(ctx, legacy)
	}
	return reader, e
}

func (s *S3MediaStore) open(ctx context.Context, name string) (io.ReadCloser, error) {
	object, e := s.client.GetObject(ctx, s.bucket, name, minio.GetObjectOptions{})
	if e != nil {
		return nil, e
	}
	info, e := object.Stat()
	if e != nil {
		_ = object.Close()
		if s3Missing(e) {
			return nil, fs.ErrNotExist
		}
		return nil, e
	}
	return &s3Object{Object: object, info: info}, nil
}

// Delete removes the key under both layouts.
func (s *S3MediaStore) Delete(ctx context.Context, key string) error {
	name, legacy, e := s.names(ctx, key)
	if e != nil {
		return e
	}
	for _, object := range []string{name, legacy} {
		if object == "" {
			continue
		}
		if e := s.client.RemoveObject(ctx, s.bucket, object, minio.RemoveObjectOptions{}); e != nil && !s3Missing(e) {
			return e
		}
	}
	return nil
}

func (s *S3MediaStore) Keys(ctx context.Context, after string, limit int) ([]string, error) {
	listing, cancel := context.WithCancel(ctx)
	defer cancel()
	prefix := s.prefix + "objects/"
	options := minio.ListObjectsOptions{Prefix: prefix, Recursive: true, MaxKeys: limit}
	if after != "" {
		// Keys are listed in object-name order; resume after the name the
		// previous page ended on.
		if name, _, e := s.names(ctx, after); e == nil {
			options.StartAfter = name
		}
	}
	keys := []string{}
	for object := range s.client.ListObjects(listing, s.bucket, options) {
		if object.Err != nil {
			return nil, object.Err
		}
		relative := strings.TrimPrefix(object.Key, prefix)
		key, company := relative, ""
		if i := strings.IndexByte(relative, '/'); i >= 0 {
			key, company = relative[i+1:], relative[:i]
			if !s3CompanyPattern.MatchString(company) {
				continue
			}
		}
		if !mediaKeyPattern.MatchString(key) || key == after {
			continue
		}
		if company != "" {
			s.remember(key, company)
		}
		keys = append(keys, key)
		if len(keys) >= limit {
			break
		}
	}
	return keys, ctx.Err()
}

func (s *S3MediaStore) Stat(ctx context.Context, key string) (MediaObjectInfo, error) {
	name, legacy, e := s.names(ctx, key)
	if e != nil {
		return MediaObjectInfo{}, e
	}
	info, e := s.stat(ctx, name)
	if errors.Is(e, fs.ErrNotExist) && legacy != "" {
		return s.stat(ctx, legacy)
	}
	return info, e
}

func (s *S3MediaStore) stat(ctx context.Context, name string) (MediaObjectInfo, error) {
	info, e := s.client.StatObject(ctx, s.bucket, name, minio.StatObjectOptions{})
	if e != nil {
		if s3Missing(e) {
			return MediaObjectInfo{}, fs.ErrNotExist
		}
		return MediaObjectInfo{}, e
	}
	return MediaObjectInfo{Size: info.Size, ModTime: info.LastModified}, nil
}

// MoveAside copies the object under orphaned/ and then removes it, so an
// interrupted move leaves a copy, never nothing.
func (s *S3MediaStore) MoveAside(ctx context.Context, key string) error {
	name, legacy, e := s.names(ctx, key)
	if e != nil {
		return e
	}
	e = s.moveAside(ctx, name)
	if errors.Is(e, fs.ErrNotExist) && legacy != "" {
		return s.moveAside(ctx, legacy)
	}
	return e
}

func (s *S3MediaStore) moveAside(ctx context.Context, name string) error {
	destination := s.prefix + "orphaned/" + strings.TrimPrefix(name, s.prefix+"objects/")
	_, e := s.client.CopyObject(ctx, minio.CopyDestOptions{Bucket: s.bucket, Object: destination}, minio.CopySrcOptions{Bucket: s.bucket, Object: name})
	if e != nil {
		if s3Missing(e) {
			return fs.ErrNotExist
		}
		return e
	}
	return s.client.RemoveObject(ctx, s.bucket, name, minio.RemoveObjectOptions{})
}

// RemoveStaleQuarantine removes spool files a crashed process left behind.
// Incomplete multipart uploads are handled through StaleMultiparts.
func (s *S3MediaStore) RemoveStaleQuarantine(ctx context.Context, cutoff time.Time, limit int) (int, error) {
	entries, e := os.ReadDir(s.spool)
	if e != nil {
		return 0, e
	}
	removed := 0
	for _, entry := range entries {
		if removed >= limit || ctx.Err() != nil {
			break
		}
		if !entry.Type().IsRegular() || !strings.HasPrefix(entry.Name(), s3SpoolPrefix) {
			continue
		}
		if info, e := entry.Info(); e == nil && info.ModTime().Before(cutoff) {
			if os.Remove(filepath.Join(s.spool, entry.Name())) == nil {
				removed++
			}
		}
	}
	return removed, ctx.Err()
}

// BeginMultipart starts a native multipart upload. The returned handle
// names the layout it was begun under: "c/<company>/<uploadId>" for the
// company layout, a bare upload ID for the earlier flat layout (sessions
// stored before the company segment keep working).
func (s *S3MediaStore) BeginMultipart(ctx context.Context, key string) (string, error) {
	name, legacy, e := s.names(ctx, key)
	if e != nil {
		return "", e
	}
	id, e := s.core.NewMultipartUpload(ctx, s.bucket, name, minio.PutObjectOptions{ContentType: "application/octet-stream", ServerSideEncryption: s.sse})
	if e != nil || legacy == "" {
		return id, e
	}
	company := strings.TrimSuffix(strings.TrimPrefix(name, s.prefix+"objects/"), "/"+key)
	return "c/" + company + "/" + id, nil
}

// upload resolves a handle to the object name and the store's upload ID.
func (s *S3MediaStore) upload(key, handle string) (string, string, error) {
	if !mediaKeyPattern.MatchString(key) || handle == "" {
		return "", "", errors.New("invalid media upload")
	}
	if rest, ok := strings.CutPrefix(handle, "c/"); ok {
		company, id, found := strings.Cut(rest, "/")
		if !found || id == "" || !s3CompanyPattern.MatchString(company) {
			return "", "", errors.New("invalid media upload")
		}
		return s.prefix + "objects/" + company + "/" + key, id, nil
	}
	return s.prefix + "objects/" + key, handle, nil
}

func (s *S3MediaStore) PutPart(ctx context.Context, key, handle string, number int, size int64, sha256Hex string, body io.Reader) (string, error) {
	name, id, e := s.upload(key, handle)
	if e != nil {
		return "", e
	}
	if number < 1 || size < 1 {
		return "", errors.New("invalid media part")
	}
	// The declared digest is the signed payload hash: the store recomputes it
	// and rejects the part (XAmzContentSHA256Mismatch) if the bytes differ.
	// The local verifier stops a wrong body before it is fully sent.
	part, e := s.core.PutObjectPart(ctx, s.bucket, name, id, number, newPartVerifier(body, size, sha256Hex), size, minio.PutObjectPartOptions{Sha256Hex: sha256Hex, DisableContentSha256: true})
	if e != nil {
		if errors.Is(e, ErrPartChecksum) || minio.ToErrorResponse(e).Code == "XAmzContentSHA256Mismatch" || strings.Contains(e.Error(), ErrPartChecksum.Error()) {
			return "", ErrPartChecksum
		}
		return "", e
	}
	return part.ETag, nil
}

func (s *S3MediaStore) CompleteMultipart(ctx context.Context, key, handle string, parts []CompletedPart) error {
	name, id, e := s.upload(key, handle)
	if e != nil {
		return e
	}
	complete := make([]minio.CompletePart, len(parts))
	for i, p := range parts {
		if p.Number != i+1 || p.ETag == "" {
			return errors.New("media parts out of order")
		}
		complete[i] = minio.CompletePart{PartNumber: p.Number, ETag: p.ETag}
	}
	_, e = s.core.CompleteMultipartUpload(ctx, s.bucket, name, id, complete, minio.PutObjectOptions{})
	return e
}

func (s *S3MediaStore) AbortMultipart(ctx context.Context, key, handle string) error {
	if handle == "" {
		return nil
	}
	name, id, e := s.upload(key, handle)
	if e != nil {
		return e
	}
	e = s.core.AbortMultipartUpload(ctx, s.bucket, name, id)
	if e != nil && s3Missing(e) {
		return nil
	}
	return e
}

func (s *S3MediaStore) StaleMultiparts(ctx context.Context, cutoff time.Time, limit int) ([]StaleMultipart, error) {
	listing, cancel := context.WithCancel(ctx)
	defer cancel()
	prefix := s.prefix + "objects/"
	out := []StaleMultipart{}
	for upload := range s.client.ListIncompleteUploads(listing, s.bucket, prefix, true) {
		if upload.Err != nil {
			return nil, upload.Err
		}
		key, handle := strings.TrimPrefix(upload.Key, prefix), upload.UploadID
		if i := strings.IndexByte(key, '/'); i >= 0 {
			company := key[:i]
			if key = key[i+1:]; !s3CompanyPattern.MatchString(company) {
				continue
			}
			handle = "c/" + company + "/" + upload.UploadID
		}
		if !mediaKeyPattern.MatchString(key) || !upload.Initiated.Before(cutoff) {
			continue
		}
		out = append(out, StaleMultipart{Key: key, Handle: handle})
		if len(out) >= limit {
			break
		}
	}
	return out, ctx.Err()
}

// s3ConfigFromEnvironment reads MEDIA_S3_* settings.
func s3ConfigFromEnvironment() S3Config {
	return S3Config{
		Endpoint:        os.Getenv("MEDIA_S3_ENDPOINT"),
		AllowHTTP:       strings.EqualFold(os.Getenv("MEDIA_S3_ALLOW_HTTP"), "true"),
		Bucket:          os.Getenv("MEDIA_S3_BUCKET"),
		Region:          os.Getenv("MEDIA_S3_REGION"),
		Prefix:          os.Getenv("MEDIA_S3_PREFIX"),
		AccessKeyID:     os.Getenv("MEDIA_S3_ACCESS_KEY_ID"),
		SecretAccessKey: os.Getenv("MEDIA_S3_SECRET_ACCESS_KEY"),
		SessionToken:    os.Getenv("MEDIA_S3_SESSION_TOKEN"),
		SSE:             os.Getenv("MEDIA_S3_SSE"),
		KMSKeyID:        os.Getenv("MEDIA_S3_KMS_KEY_ID"),
		SpoolDir:        os.Getenv("MEDIA_S3_SPOOL_DIR"),
		PathStyle:       strings.EqualFold(os.Getenv("MEDIA_S3_PATH_STYLE"), "true"),
		SkipPublicCheck: strings.EqualFold(os.Getenv("CONNECT_S3_SKIP_PUBLIC_CHECK"), "true"),
	}
}

// configureMediaStore selects the Connect object store (T047.01).
// MEDIA_STORAGE=file (or unset with MEDIA_ROOT) keeps the filesystem store;
// MEDIA_STORAGE=s3 requires a complete, reachable, private bucket
// configuration and otherwise stops startup (fail closed).
func configureMediaStore(ctx context.Context, options *Options) error {
	switch kind := strings.ToLower(strings.TrimSpace(os.Getenv("MEDIA_STORAGE"))); kind {
	case "", "file":
		root := os.Getenv("MEDIA_ROOT")
		if root == "" {
			if kind == "file" {
				return invalid("MEDIA_STORAGE=file requires MEDIA_ROOT")
			}
			return nil
		}
		store, e := NewFileMediaStore(root)
		if e != nil {
			return e
		}
		options.MediaStore = store
	case "s3":
		store, e := NewS3MediaStore(ctx, s3ConfigFromEnvironment())
		if e != nil {
			return invalid("Media object storage is misconfigured: " + e.Error())
		}
		options.MediaStore = store
	default:
		return invalid("MEDIA_STORAGE must be file or s3")
	}
	return nil
}

// MediaStoreFromEnvironment builds the configured Connect object store for
// operator tools, from the same MEDIA_STORAGE, MEDIA_ROOT and MEDIA_S3_*
// settings as the server.
func MediaStoreFromEnvironment(ctx context.Context) (MediaStore, error) {
	var options Options
	if e := configureMediaStore(ctx, &options); e != nil {
		return nil, e
	}
	if options.MediaStore == nil {
		return nil, errors.New("configure MEDIA_ROOT, or MEDIA_STORAGE=s3 with MEDIA_S3_* settings")
	}
	return options.MediaStore, nil
}

// Compile-time adapter conformance.
var (
	_ ObjectStore = (*FileMediaStore)(nil)
	_ ObjectStore = (*S3MediaStore)(nil)
)
