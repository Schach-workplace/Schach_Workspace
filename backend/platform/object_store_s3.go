package platform

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
	"github.com/minio/minio-go/v7/pkg/encrypt"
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
}

// S3MediaStore keeps every object private in one bucket under Prefix:
// committed objects at <prefix>objects/<key>, objects moved aside by the
// reconciler at <prefix>orphaned/<key>. Multipart uploads are native S3
// multipart uploads; every part is sent with its declared SHA-256 as the
// signed payload hash, so the store itself rejects a body that differs.
type S3MediaStore struct {
	client *minio.Client
	core   minio.Core
	bucket string
	prefix string
	sse    encrypt.ServerSide
	spool  string
}

var s3PrefixPattern = regexp.MustCompile(`^([A-Za-z0-9_.-]+/)*$`)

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
	policy, e := client.GetBucketPolicy(bounded, cfg.Bucket)
	switch {
	case e != nil:
		// Reading the policy may itself be denied to a least-privilege key;
		// the bucket must then be verified private by the operator (lab item).
		slog.Warn("media bucket policy could not be read; verify the bucket blocks public access", "code", minio.ToErrorResponse(e).Code)
	case bucketPolicyIsPublic(policy):
		return nil, errors.New("media bucket policy grants public access; Connect media must stay private")
	}
	return store, nil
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

func (s *S3MediaStore) object(key string) (string, error) {
	if !mediaKeyPattern.MatchString(key) {
		return "", errors.New("invalid media key")
	}
	return s.prefix + "objects/" + key, nil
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
	name, e := s.object(key)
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
	name, e := s.object(key)
	if e != nil {
		return nil, e
	}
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

func (s *S3MediaStore) Delete(ctx context.Context, key string) error {
	name, e := s.object(key)
	if e != nil {
		return e
	}
	e = s.client.RemoveObject(ctx, s.bucket, name, minio.RemoveObjectOptions{})
	if e != nil && s3Missing(e) {
		return nil
	}
	return e
}

func (s *S3MediaStore) Keys(ctx context.Context, after string, limit int) ([]string, error) {
	listing, cancel := context.WithCancel(ctx)
	defer cancel()
	prefix := s.prefix + "objects/"
	options := minio.ListObjectsOptions{Prefix: prefix, Recursive: true, MaxKeys: limit}
	if after != "" {
		options.StartAfter = prefix + after
	}
	keys := []string{}
	for object := range s.client.ListObjects(listing, s.bucket, options) {
		if object.Err != nil {
			return nil, object.Err
		}
		key := strings.TrimPrefix(object.Key, prefix)
		if !mediaKeyPattern.MatchString(key) || key <= after {
			continue
		}
		keys = append(keys, key)
		if len(keys) >= limit {
			break
		}
	}
	return keys, ctx.Err()
}

func (s *S3MediaStore) Stat(ctx context.Context, key string) (MediaObjectInfo, error) {
	name, e := s.object(key)
	if e != nil {
		return MediaObjectInfo{}, e
	}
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
	name, e := s.object(key)
	if e != nil {
		return e
	}
	_, e = s.client.CopyObject(ctx, minio.CopyDestOptions{Bucket: s.bucket, Object: s.prefix + "orphaned/" + key}, minio.CopySrcOptions{Bucket: s.bucket, Object: name})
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

func (s *S3MediaStore) BeginMultipart(ctx context.Context, key string) (string, error) {
	name, e := s.object(key)
	if e != nil {
		return "", e
	}
	return s.core.NewMultipartUpload(ctx, s.bucket, name, minio.PutObjectOptions{ContentType: "application/octet-stream", ServerSideEncryption: s.sse})
}

func (s *S3MediaStore) PutPart(ctx context.Context, key, handle string, number int, size int64, sha256Hex string, body io.Reader) (string, error) {
	name, e := s.object(key)
	if e != nil {
		return "", e
	}
	if handle == "" || number < 1 || size < 1 {
		return "", errors.New("invalid media part")
	}
	// The declared digest is the signed payload hash: the store recomputes it
	// and rejects the part (XAmzContentSHA256Mismatch) if the bytes differ.
	// The local verifier stops a wrong body before it is fully sent.
	part, e := s.core.PutObjectPart(ctx, s.bucket, name, handle, number, newPartVerifier(body, size, sha256Hex), size, minio.PutObjectPartOptions{Sha256Hex: sha256Hex, DisableContentSha256: true})
	if e != nil {
		if errors.Is(e, ErrPartChecksum) || minio.ToErrorResponse(e).Code == "XAmzContentSHA256Mismatch" || strings.Contains(e.Error(), ErrPartChecksum.Error()) {
			return "", ErrPartChecksum
		}
		return "", e
	}
	return part.ETag, nil
}

func (s *S3MediaStore) CompleteMultipart(ctx context.Context, key, handle string, parts []CompletedPart) error {
	name, e := s.object(key)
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
	_, e = s.core.CompleteMultipartUpload(ctx, s.bucket, name, handle, complete, minio.PutObjectOptions{})
	return e
}

func (s *S3MediaStore) AbortMultipart(ctx context.Context, key, handle string) error {
	name, e := s.object(key)
	if e != nil {
		return e
	}
	if handle == "" {
		return nil
	}
	e = s.core.AbortMultipartUpload(ctx, s.bucket, name, handle)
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
		key := strings.TrimPrefix(upload.Key, prefix)
		if !mediaKeyPattern.MatchString(key) || !upload.Initiated.Before(cutoff) {
			continue
		}
		out = append(out, StaleMultipart{Key: key, Handle: upload.UploadID})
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
