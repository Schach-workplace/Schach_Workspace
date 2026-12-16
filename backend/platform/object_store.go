package platform

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"hash"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

// mediaCompanyKey carries the owning company of the media key a store call
// touches (withMediaCompany). A tenant-aware backend (S3) uses it to keep
// each company's objects under their own key segment; the filesystem store
// ignores it. Callers that know the row always pass it.
type mediaCompanyKey struct{}

// withMediaCompany marks ctx with the company that owns the media keys used
// with it.
func withMediaCompany(ctx context.Context, companyID string) context.Context {
	if companyID == "" {
		return ctx
	}
	return context.WithValue(ctx, mediaCompanyKey{}, companyID)
}

func mediaCompanyFrom(ctx context.Context) string {
	company, _ := ctx.Value(mediaCompanyKey{}).(string)
	return company
}

// T047: private object storage. Every Connect file byte moves through one
// adapter, MediaStore (Put/Open/Delete), which a backend extends with
// MediaInventory (reconciliation) and MultipartStore (resumable uploads).
// Two backends exist: the local filesystem (the default, used by tests and
// the demo) and any S3-compatible bucket (object_store_s3.go). Neither ever
// hands out a public or presigned URL: bytes reach a client only through the
// authorized download/preview handlers, which re-check access on every
// request, every range (seek) request included.

// MultipartStore stores a resumable upload as numbered parts and assembles
// them into the committed object only on completion. Parts are never served.
type MultipartStore interface {
	// BeginMultipart opens a private multipart upload for key and returns the
	// backend's handle for it.
	BeginMultipart(ctx context.Context, key string) (string, error)
	// PutPart stores part number (1-based) of size bytes. sha256Hex is the
	// part's declared digest: a backend must refuse a body whose bytes do not
	// hash to it, and must never keep a partial or unverified part.
	PutPart(ctx context.Context, key, handle string, number int, size int64, sha256Hex string, body io.Reader) (string, error)
	// CompleteMultipart assembles the parts, in order, into the object key.
	CompleteMultipart(ctx context.Context, key, handle string, parts []CompletedPart) error
	// AbortMultipart discards every stored part; aborting twice is not an error.
	AbortMultipart(ctx context.Context, key, handle string) error
}

// CompletedPart is one verified part of a multipart upload.
type CompletedPart struct {
	Number int
	Size   int64
	SHA256 string
	ETag   string
}

// StaleMultipart is a backend multipart upload begun before a cutoff.
type StaleMultipart struct {
	Key, Handle string
}

// MultipartInventory lists multipart uploads begun before cutoff, so the
// reconciler can abort the ones no open upload session owns.
type MultipartInventory interface {
	StaleMultiparts(ctx context.Context, cutoff time.Time, limit int) ([]StaleMultipart, error)
}

// ObjectStore is the full adapter a Connect deployment configures.
type ObjectStore interface {
	MediaStore
	MediaInventory
	MultipartStore
	MultipartInventory
	// Backend names the storage kind ("file" or "s3"); it is recorded on
	// every upload session so a handle is never sent to another backend.
	Backend() string
}

// ErrPartChecksum reports a part whose bytes do not match its declared size
// or SHA-256. Nothing of the part is kept.
var ErrPartChecksum = errors.New("media part checksum mismatch")

// mediaBackend names the backend of a store, or "" for a store without
// multipart support (an older custom MediaStore keeps the legacy flow).
func mediaBackend(store MediaStore) string {
	if o, ok := store.(ObjectStore); ok {
		return o.Backend()
	}
	return ""
}

// ---- Filesystem backend multipart ----

const mediaPartsDirectory = ".parts"
const fileMultipartHandle = "file"

func (s *FileMediaStore) Backend() string { return "file" }

func (s *FileMediaStore) partsDir(key string) (string, error) {
	if !mediaKeyPattern.MatchString(key) {
		return "", errors.New("invalid media key")
	}
	return filepath.Join(s.root, mediaPartsDirectory, key), nil
}

func (s *FileMediaStore) BeginMultipart(ctx context.Context, key string) (string, error) {
	dir, e := s.partsDir(key)
	if e != nil {
		return "", e
	}
	if e := os.MkdirAll(dir, 0700); e != nil {
		return "", e
	}
	return fileMultipartHandle, ctx.Err()
}

// partVerifier counts and hashes a part body; at its end it reports a
// mismatch instead of io.EOF, so no writer ever commits unverified bytes.
type partVerifier struct {
	source   io.Reader
	hash     hash.Hash
	read     int64
	size     int64
	expected string
}

func newPartVerifier(source io.Reader, size int64, sha256Hex string) *partVerifier {
	return &partVerifier{source: source, hash: sha256.New(), size: size, expected: sha256Hex}
}

func (v *partVerifier) Read(p []byte) (int, error) {
	n, err := v.source.Read(p)
	if n > 0 {
		v.read += int64(n)
		if v.read > v.size {
			return 0, ErrPartChecksum
		}
		v.hash.Write(p[:n])
	}
	if err == io.EOF && (v.read != v.size || hex.EncodeToString(v.hash.Sum(nil)) != v.expected) {
		return n, ErrPartChecksum
	}
	return n, err
}

func (s *FileMediaStore) PutPart(ctx context.Context, key, handle string, number int, size int64, sha256Hex string, body io.Reader) (string, error) {
	dir, e := s.partsDir(key)
	if e != nil {
		return "", e
	}
	if handle != fileMultipartHandle || number < 1 || size < 1 {
		return "", errors.New("invalid media part")
	}
	if _, e := os.Stat(dir); e != nil {
		return "", e
	}
	file, e := os.CreateTemp(dir, mediaQuarantinePrefix)
	if e != nil {
		return "", e
	}
	defer os.Remove(file.Name())
	defer file.Close()
	if _, e = io.Copy(file, newPartVerifier(body, size, sha256Hex)); e != nil {
		return "", e
	}
	if e = ctx.Err(); e != nil {
		return "", e
	}
	if e = file.Sync(); e != nil {
		return "", e
	}
	if e = file.Close(); e != nil {
		return "", e
	}
	if e = os.Rename(file.Name(), filepath.Join(dir, strconv.Itoa(number))); e != nil {
		return "", e
	}
	return sha256Hex, nil
}

// CompleteMultipart streams the parts, each re-verified against its recorded
// size and SHA-256, through Put, so the object is committed atomically and
// only from verified bytes. The parts are removed afterwards.
func (s *FileMediaStore) CompleteMultipart(ctx context.Context, key, handle string, parts []CompletedPart) error {
	dir, e := s.partsDir(key)
	if e != nil {
		return e
	}
	if handle != fileMultipartHandle || len(parts) == 0 {
		return errors.New("invalid media multipart")
	}
	readers := make([]io.Reader, 0, len(parts))
	files := make([]*os.File, 0, len(parts))
	defer func() {
		for _, f := range files {
			_ = f.Close()
		}
	}()
	for i, part := range parts {
		if part.Number != i+1 {
			return errors.New("media parts out of order")
		}
		path := filepath.Join(dir, strconv.Itoa(part.Number))
		info, e := os.Lstat(path)
		if e != nil {
			return e
		}
		if !info.Mode().IsRegular() {
			return errors.New("invalid media part")
		}
		f, e := os.Open(path)
		if e != nil {
			return e
		}
		files = append(files, f)
		readers = append(readers, newPartVerifier(f, part.Size, part.SHA256))
	}
	if e := s.Put(ctx, key, io.MultiReader(readers...)); e != nil {
		return e
	}
	return s.AbortMultipart(ctx, key, handle)
}

func (s *FileMediaStore) AbortMultipart(ctx context.Context, key, handle string) error {
	dir, e := s.partsDir(key)
	if e != nil {
		return e
	}
	return os.RemoveAll(dir)
}

func (s *FileMediaStore) StaleMultiparts(ctx context.Context, cutoff time.Time, limit int) ([]StaleMultipart, error) {
	entries, e := os.ReadDir(filepath.Join(s.root, mediaPartsDirectory))
	if errors.Is(e, fs.ErrNotExist) {
		return nil, nil
	}
	if e != nil {
		return nil, e
	}
	out := []StaleMultipart{}
	for _, entry := range entries {
		if len(out) >= limit || ctx.Err() != nil {
			break
		}
		if !entry.IsDir() || !mediaKeyPattern.MatchString(entry.Name()) {
			continue
		}
		info, e := entry.Info()
		if e != nil || !info.ModTime().Before(cutoff) {
			continue
		}
		out = append(out, StaleMultipart{Key: entry.Name(), Handle: fileMultipartHandle})
	}
	return out, ctx.Err()
}
