package platform

import (
	"context"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

type MediaStore interface {
	Put(context.Context, string, io.Reader) error
	Open(context.Context, string) (io.ReadCloser, error)
	Delete(context.Context, string) error
}

// ErrMediaScanRejected distinguishes a positive scanner rejection from unavailable assessment.
var ErrMediaScanRejected = errors.New("media scan rejected")

type MediaScanner interface {
	Scan(context.Context, io.Reader) error
}
type FileMediaStore struct{ root string }

var mediaKeyPattern = regexp.MustCompile(`^med_[0-9a-f]{32}$`)

func NewFileMediaStore(root string) (*FileMediaStore, error) {
	abs, e := filepath.Abs(root)
	if e != nil {
		return nil, e
	}
	if e = os.MkdirAll(abs, 0700); e != nil {
		return nil, e
	}
	resolved, e := filepath.EvalSymlinks(abs)
	if e != nil {
		return nil, e
	}
	if e = os.Chmod(resolved, 0700); e != nil {
		return nil, e
	}
	return &FileMediaStore{resolved}, nil
}
func (s *FileMediaStore) path(key string) (string, error) {
	if !mediaKeyPattern.MatchString(key) {
		return "", errors.New("invalid media key")
	}
	return filepath.Join(s.root, key), nil
}
func (s *FileMediaStore) Put(ctx context.Context, key string, reader io.Reader) error {
	target, e := s.path(key)
	if e != nil {
		return e
	}
	file, e := os.CreateTemp(s.root, mediaQuarantinePrefix)
	if e != nil {
		return e
	}
	defer os.Remove(file.Name())
	defer file.Close()
	if _, e = io.Copy(file, reader); e != nil {
		return e
	}
	if e = ctx.Err(); e != nil {
		return e
	}
	if e = file.Sync(); e != nil {
		return e
	}
	if e = file.Close(); e != nil {
		return e
	}
	if e := os.Rename(file.Name(), target); e != nil {
		return e
	}
	directory, e := os.Open(s.root)
	if e != nil {
		return e
	}
	defer directory.Close()
	return directory.Sync()
}
func (s *FileMediaStore) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	path, e := s.path(key)
	if e != nil {
		return nil, e
	}
	info, e := os.Lstat(path)
	if e != nil {
		return nil, e
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("invalid media object")
	}
	return os.Open(path)
}
func (s *FileMediaStore) Delete(ctx context.Context, key string) error {
	path, e := s.path(key)
	if e != nil {
		return e
	}
	e = os.Remove(path)
	if errors.Is(e, os.ErrNotExist) {
		return nil
	}
	return e
}

// MediaInventory is implemented by stores that can enumerate and inspect their
// objects, for reconciliation and paired backup/restore verification.
type MediaInventory interface {
	// Keys returns committed object keys greater than after, ascending, at most limit.
	Keys(ctx context.Context, after string, limit int) ([]string, error)
	// Stat reports a committed object's size and age; fs.ErrNotExist when absent.
	Stat(ctx context.Context, key string) (MediaObjectInfo, error)
	// MoveAside relocates a committed object out of the served namespace.
	MoveAside(ctx context.Context, key string) error
	// RemoveStaleQuarantine deletes abandoned partial uploads last written before cutoff.
	RemoveStaleQuarantine(ctx context.Context, cutoff time.Time, limit int) (int, error)
}

type MediaObjectInfo struct {
	Size    int64
	ModTime time.Time
}

const mediaQuarantinePrefix = ".quarantine-"
const mediaOrphanDirectory = ".orphaned"

// sameRoot reports whether two file-backed stores share one directory.
func (s *FileMediaStore) sameRoot(other any) bool {
	o, ok := other.(*FileMediaStore)
	return ok && o != nil && s != nil && o.root == s.root
}

func (s *FileMediaStore) Keys(ctx context.Context, after string, limit int) ([]string, error) {
	entries, e := os.ReadDir(s.root) // sorted by name
	if e != nil {
		return nil, e
	}
	keys := []string{}
	for _, entry := range entries {
		if len(keys) >= limit {
			break
		}
		if entry.Type().IsRegular() && mediaKeyPattern.MatchString(entry.Name()) && entry.Name() > after {
			keys = append(keys, entry.Name())
		}
	}
	return keys, ctx.Err()
}

func (s *FileMediaStore) Stat(ctx context.Context, key string) (MediaObjectInfo, error) {
	path, e := s.path(key)
	if e != nil {
		return MediaObjectInfo{}, e
	}
	info, e := os.Lstat(path)
	if e != nil {
		return MediaObjectInfo{}, e
	}
	if !info.Mode().IsRegular() {
		return MediaObjectInfo{}, errors.New("invalid media object")
	}
	return MediaObjectInfo{Size: info.Size(), ModTime: info.ModTime()}, nil
}

func (s *FileMediaStore) MoveAside(ctx context.Context, key string) error {
	path, e := s.path(key)
	if e != nil {
		return e
	}
	aside := filepath.Join(s.root, mediaOrphanDirectory)
	if e = os.MkdirAll(aside, 0700); e != nil {
		return e
	}
	return os.Rename(path, filepath.Join(aside, key))
}

func (s *FileMediaStore) RemoveStaleQuarantine(ctx context.Context, cutoff time.Time, limit int) (int, error) {
	entries, e := os.ReadDir(s.root)
	if e != nil {
		return 0, e
	}
	removed := 0
	for _, entry := range entries {
		if removed >= limit || ctx.Err() != nil {
			break
		}
		if !entry.Type().IsRegular() || !strings.HasPrefix(entry.Name(), mediaQuarantinePrefix) {
			continue
		}
		info, e := entry.Info()
		if e != nil || !info.ModTime().Before(cutoff) {
			continue
		}
		if e := os.Remove(filepath.Join(s.root, entry.Name())); e == nil {
			removed++
		} else if !errors.Is(e, os.ErrNotExist) {
			return removed, e
		}
	}
	return removed, ctx.Err()
}

// ClamAV INSTREAM scans bytes, so the scanner never needs filesystem privileges.
type ClamAVScanner struct {
	Address string
	// Timeout bounds one scan; zero means 30 seconds (attachments).
	Timeout time.Duration
}

// Ping checks that clamd answers without submitting any content.
func (s ClamAVScanner) Ping(ctx context.Context) error {
	conn, e := (&net.Dialer{}).DialContext(ctx, "tcp", s.Address)
	if e != nil {
		return e
	}
	defer conn.Close()
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	}
	if _, e = conn.Write([]byte("zPING\x00")); e != nil {
		return e
	}
	reply, e := io.ReadAll(io.LimitReader(conn, 64))
	if e != nil {
		return e
	}
	if strings.TrimRight(string(reply), "\x00\n") != "PONG" {
		return errors.New("media scanner did not answer")
	}
	return nil
}

func (s ClamAVScanner) Scan(ctx context.Context, reader io.Reader) error {
	limit := s.Timeout
	if limit <= 0 {
		limit = 30 * time.Second
	}
	bounded, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	conn, e := (&net.Dialer{}).DialContext(bounded, "tcp", s.Address)
	if e != nil {
		return e
	}
	defer conn.Close()
	deadline, _ := bounded.Deadline()
	_ = conn.SetDeadline(deadline)
	if _, e = conn.Write([]byte("zINSTREAM\x00")); e != nil {
		return e
	}
	buffer := make([]byte, 64*1024)
	header := make([]byte, 4)
	for {
		n, e := reader.Read(buffer)
		if n > 0 {
			binary.BigEndian.PutUint32(header, uint32(n))
			if _, e := conn.Write(header); e != nil {
				return e
			}
			if _, e := conn.Write(buffer[:n]); e != nil {
				return e
			}
		}
		if e == io.EOF {
			break
		}
		if e != nil {
			return e
		}
	}
	binary.BigEndian.PutUint32(header, 0)
	if _, e = conn.Write(header); e != nil {
		return e
	}
	result, e := io.ReadAll(io.LimitReader(conn, 4096))
	if e != nil {
		return e
	}
	verdict := strings.TrimRight(string(result), "\x00\n")
	if strings.HasSuffix(verdict, " FOUND") {
		return ErrMediaScanRejected
	}
	if !strings.HasSuffix(verdict, ": OK") {
		return errors.New("media scan unavailable")
	}
	return nil
}
