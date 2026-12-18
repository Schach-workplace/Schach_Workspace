package platform

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// signallingStore reports when storage starts receiving an upload.
type signallingStore struct {
	*FileMediaStore
	started chan struct{}
	once    atomic.Bool
}

func (s *signallingStore) Put(ctx context.Context, key string, r io.Reader) error {
	if s.once.CompareAndSwap(false, true) {
		close(s.started)
	}
	return s.FileMediaStore.Put(ctx, key, r)
}

func reserveMedia(t *testing.T, s *Server, cookie *http.Cookie, root, name string, size int, content []byte) string {
	t.Helper()
	hash := sha256.Sum256(content)
	return financeOK(t, s, "POST", root+"/media", map[string]any{"fileName": name, "size": size, "sha256": hex.EncodeToString(hash[:])}, cookie)["id"].(string)
}

func uploadMediaBytes(s *Server, cookie *http.Cookie, path string, body io.Reader) *httptest.ResponseRecorder {
	request := httptest.NewRequest("POST", path+"/upload", body)
	request.AddCookie(cookie)
	response := httptest.NewRecorder()
	s.ServeHTTP(response, request)
	return response
}

// T012.02: storage receives the body while it is still arriving; the handler
// does not buffer the whole file first.
func TestMediaUploadStreamsIntoStorage(t *testing.T) {
	s, owner, cid, ownerID, uid, _ := conversationFixture(t)
	files, err := NewFileMediaStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	store := &signallingStore{FileMediaStore: files, started: make(chan struct{})}
	s.opts.MediaStore, s.opts.MediaScanner = store, cleanTestScanner{}
	root := "/api/companies/" + cid + "/conversations/" + newConversation(t, s, owner, cid, []string{ownerID, uid}, "group")
	content := bytes.Repeat([]byte("stream line\n"), 100000)
	id := reserveMedia(t, s, owner, root, "stream.txt", len(content), content)
	pipeReader, pipeWriter := io.Pipe()
	streamed := make(chan bool, 1)
	go func() {
		half := len(content) / 2
		_, _ = pipeWriter.Write(content[:half])
		select {
		case <-store.started:
			streamed <- true
		case <-time.After(5 * time.Second):
			streamed <- false
		}
		_, _ = pipeWriter.Write(content[half:])
		_ = pipeWriter.Close()
	}()
	response := uploadMediaBytes(s, owner, root+"/media/"+id, pipeReader)
	if !<-streamed {
		t.Fatal("storage did not start before the body finished arriving")
	}
	if response.Code != 200 {
		t.Fatal(response.Code, response.Body.String())
	}
	reader, err := files.Open(t.Context(), id)
	if err != nil {
		t.Fatal(err)
	}
	stored, _ := io.ReadAll(reader)
	reader.Close()
	if !bytes.Equal(stored, content) {
		t.Fatal("stored bytes differ")
	}
}

// T012.02: size, checksum and type are verified while streaming; nothing is
// committed to storage and the reservation stays retryable on any mismatch.
func TestMediaUploadVerifiesWhileStreamingAndNeverCommitsMismatches(t *testing.T) {
	s, owner, cid, ownerID, uid, _ := conversationFixture(t)
	store, err := NewFileMediaStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.opts.MediaStore, s.opts.MediaScanner = store, cleanTestScanner{}
	root := "/api/companies/" + cid + "/conversations/" + newConversation(t, s, owner, cid, []string{ownerID, uid}, "group")
	content := []byte("expected text payload")
	for _, tc := range []struct {
		name     string
		fileName string
		upload   []byte
	}{
		{"different bytes same size", "a.txt", []byte("unexpected text paylo")},
		{"longer than reservation", "b.txt", append(append([]byte{}, content...), " and more"...)},
		{"shorter than reservation", "c.txt", content[:5]},
		{"content does not match extension", "d.png", content},
	} {
		t.Run(tc.name, func(t *testing.T) {
			id := reserveMedia(t, s, owner, root, tc.fileName, len(content), content)
			response := uploadMediaBytes(s, owner, root+"/media/"+id, bytes.NewReader(tc.upload))
			if response.Code != 422 {
				t.Fatal(response.Code, response.Body.String())
			}
			if reader, err := store.Open(t.Context(), id); err == nil {
				reader.Close()
				t.Fatal("unverified bytes were committed")
			}
			var row CommunicationMedia
			if err := s.db.First(&row, "id=?", id).Error; err != nil || row.State != "reserved" {
				t.Fatal("reservation changed", row.State, err)
			}
		})
	}
	entries, _ := os.ReadDir(store.root)
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".quarantine-") {
			t.Fatal("quarantine file left behind", entry.Name())
		}
	}
	// A correct retry on the same reservation still succeeds.
	id := reserveMedia(t, s, owner, root, "retry.txt", len(content), content)
	if response := uploadMediaBytes(s, owner, root+"/media/"+id, bytes.NewReader(content[:3])); response.Code != 422 {
		t.Fatal(response.Code)
	}
	if response := uploadMediaBytes(s, owner, root+"/media/"+id, bytes.NewReader(content)); response.Code != 200 {
		t.Fatal(response.Code, response.Body.String())
	}
}

// T012.02 / QA-012-01: downloads stream with an exact length; missing or
// truncated bytes produce a clear unavailable state instead of a broken file.
func TestMediaDownloadDeclaresLengthAndReportsMissingBytes(t *testing.T) {
	s, owner, cid, ownerID, uid, member := conversationFixture(t)
	store, err := NewFileMediaStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.opts.MediaStore, s.opts.MediaScanner = store, cleanTestScanner{}
	root := "/api/companies/" + cid + "/conversations/" + newConversation(t, s, owner, cid, []string{ownerID, uid}, "group")
	content := []byte("bounded download payload")
	id := reserveMedia(t, s, owner, root, "doc.txt", len(content), content)
	asset := root + "/media/" + id
	if response := uploadMediaBytes(s, owner, asset, bytes.NewReader(content)); response.Code != 200 {
		t.Fatal(response.Code, response.Body.String())
	}
	financeOK(t, s, "POST", asset+"/finalize", map[string]any{}, owner)
	financeOK(t, s, "POST", root+"/messages", map[string]any{"clientMessageId": "doc", "body": "doc.txt", "mediaIds": []string{id}}, owner)
	status, _, w := req(t, s, "GET", asset+"/download", nil, member)
	if status != 200 || w.Header().Get("Content-Length") != strconv.Itoa(len(content)) || !bytes.Equal(w.Body.Bytes(), content) {
		t.Fatal("download", status, w.Header())
	}
	if err := os.WriteFile(filepath.Join(store.root, id), content[:4], 0600); err != nil {
		t.Fatal(err)
	}
	if status, _, w := req(t, s, "GET", asset+"/download", nil, member); status != 410 || !strings.Contains(w.Body.String(), "media_unavailable") {
		t.Fatal("truncated bytes served", status, w.Body.String())
	}
	if err := os.Remove(filepath.Join(store.root, id)); err != nil {
		t.Fatal(err)
	}
	if status, _, w := req(t, s, "GET", asset+"/download", nil, member); status != 410 || !strings.Contains(w.Body.String(), "media_unavailable") {
		t.Fatal("missing bytes", status, w.Body.String())
	}
	if status, _, _ := req(t, s, "GET", asset+"/download", nil, nil); status != 401 {
		t.Fatal("anonymous caller learned availability", status)
	}
}

// interruptedBody delivers a prefix and then fails like a dropped connection.
type interruptedBody struct {
	prefix []byte
	sent   bool
}

func (b *interruptedBody) Read(p []byte) (int, error) {
	if !b.sent {
		b.sent = true
		return copy(p, b.prefix), nil
	}
	return 0, errors.New("connection reset by peer")
}

// T012.02: a client that disconnects mid-upload gets an actionable 400 and
// leaves nothing stored; the reservation stays retryable.
func TestMediaUploadInterruptedByClientIsIncomplete(t *testing.T) {
	s, owner, cid, ownerID, uid, _ := conversationFixture(t)
	store, err := NewFileMediaStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.opts.MediaStore, s.opts.MediaScanner = store, cleanTestScanner{}
	root := "/api/companies/" + cid + "/conversations/" + newConversation(t, s, owner, cid, []string{ownerID, uid}, "group")
	content := []byte("interrupted text payload")
	id := reserveMedia(t, s, owner, root, "cut.txt", len(content), content)
	response := uploadMediaBytes(s, owner, root+"/media/"+id, &interruptedBody{prefix: content[:6]})
	if response.Code != 400 || !strings.Contains(response.Body.String(), "media_upload_incomplete") {
		t.Fatal("interrupted upload", response.Code, response.Body.String())
	}
	if reader, err := store.Open(t.Context(), id); err == nil {
		reader.Close()
		t.Fatal("partial bytes committed")
	}
	if response := uploadMediaBytes(s, owner, root+"/media/"+id, bytes.NewReader(content)); response.Code != 200 {
		t.Fatal("retry after interruption", response.Code, response.Body.String())
	}
}
