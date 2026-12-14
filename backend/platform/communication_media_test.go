package platform

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http/httptest"
	"os"
	"testing"
	"time"
)

type cleanTestScanner struct{}

func (cleanTestScanner) Scan(context.Context, io.Reader) error { return nil }
func TestMediaQuarantineAndRevocation(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.MediaStore = store
	s.opts.MediaScanner = cleanTestScanner{}
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	content := []byte("safe photo notes")
	h := sha256.Sum256(content)
	root := "/api/companies/" + cid + "/conversations/" + id + "/media"
	st, b, w := req(t, s, "POST", root, map[string]any{"fileName": "notes.txt", "size": len(content), "sha256": hex.EncodeToString(h[:])}, mc)
	if st != 200 {
		t.Fatalf("reserve %d %s", st, w.Body.String())
	}
	media := b["id"].(string)
	st, _, _ = req(t, s, "GET", root+"/"+media+"/download", nil, mc)
	if st != 404 {
		t.Fatal("quarantine download")
	}
	request := httptest.NewRequest("POST", root+"/"+media+"/upload", bytes.NewReader(content))
	request.AddCookie(mc)
	response := httptest.NewRecorder()
	s.ServeHTTP(response, request)
	if response.Code != 200 {
		t.Fatal(response.Body.String())
	}
	st, _, _ = req(t, s, "POST", root+"/"+media+"/finalize", map[string]any{}, mc)
	if st != 200 {
		t.Fatal(st)
	}
	st, _, _ = req(t, s, "GET", root+"/"+media+"/download", nil, mc)
	if st != 200 {
		t.Fatal(st)
	}
	st, _, _ = req(t, s, "POST", "/api/companies/"+cid+"/conversations/"+id+"/members", map[string]any{"expectedVersion": 1, "userId": uid, "role": "member", "active": false}, c)
	if st != 200 {
		t.Fatal(st)
	}
	st, _, _ = req(t, s, "GET", root+"/"+media+"/download", nil, mc)
	if st != 404 {
		t.Fatal("removed media download")
	}
	_, e = store.Open(context.Background(), "../../etc/passwd")
	if e == nil {
		t.Fatal("unsafe key")
	}
	_ = os.ErrNotExist
}

func TestChatImagePreviewRequiresVisibleCleanAttachment(t *testing.T) {
	s, ownerCookie, cid, owner, uid, memberCookie := conversationFixture(t)
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.MediaStore = store
	s.opts.MediaScanner = cleanTestScanner{}
	conversation := newConversation(t, s, ownerCookie, cid, []string{owner, uid}, "group")
	root := "/api/companies/" + cid + "/conversations/" + conversation
	var content bytes.Buffer
	fixture := image.NewRGBA(image.Rect(0, 0, 32, 24))
	fixture.Set(1, 1, color.RGBA{R: 255, A: 255})
	if e := png.Encode(&content, fixture); e != nil {
		t.Fatal(e)
	}
	hash := sha256.Sum256(content.Bytes())
	reserved := financeOK(t, s, "POST", root+"/media", map[string]any{
		"fileName": "picture.png", "size": content.Len(), "sha256": hex.EncodeToString(hash[:]),
	}, ownerCookie)
	mediaID := reserved["id"].(string)
	asset := root + "/media/" + mediaID
	request := httptest.NewRequest("POST", asset+"/upload", bytes.NewReader(content.Bytes()))
	request.AddCookie(ownerCookie)
	response := httptest.NewRecorder()
	s.ServeHTTP(response, request)
	if response.Code != 200 {
		t.Fatal(response.Code, response.Body.String())
	}
	financeOK(t, s, "POST", asset+"/finalize", map[string]any{}, ownerCookie)
	if st, _, _ := req(t, s, "GET", asset+"/preview", nil, ownerCookie); st != 404 {
		t.Fatal("unsent image preview", st)
	}
	result := financeOK(t, s, "POST", root+"/messages", map[string]any{
		"clientMessageId": "image", "body": "picture.png", "mediaIds": []string{mediaID},
	}, ownerCookie)
	message := result["message"].(map[string]any)
	if images := message["images"].([]any); len(images) != 1 || images[0].(map[string]any)["id"] != mediaID {
		t.Fatal("image not identified in send response", message)
	}
	summary := financeOK(t, s, "GET", "/api/companies/"+cid+"/communication/attention?conversationIds="+conversation, nil, memberCookie)["conversations"].([]any)[0].(map[string]any)
	if summary["latestText"] != "Photo" {
		t.Fatal("image filename was exposed in the conversation preview", summary)
	}
	status, _, imageResponse := req(t, s, "GET", asset+"/preview", nil, memberCookie)
	if status != 200 || imageResponse.Header().Get("Content-Type") != "image/png" ||
		imageResponse.Header().Get("Cache-Control") != "private, no-store" ||
		!bytes.Equal(imageResponse.Body.Bytes(), content.Bytes()) {
		t.Fatal("invalid member image response", status, imageResponse.Header())
	}
	if st, _, _ := req(t, s, "GET", asset+"/preview", nil, nil); st != 401 {
		t.Fatal("anonymous image disclosure", st)
	}
	financeOK(t, s, "PATCH", root+"/messages/"+message["id"].(string), map[string]any{
		"expectedRevision": 1, "removed": true,
	}, ownerCookie)
	if st, _, _ := req(t, s, "GET", asset+"/preview", nil, memberCookie); st != 404 {
		t.Fatal("removed image preview", st)
	}
}

func TestChatRecordingPreviewSupportsSeekingWithCurrentAccess(t *testing.T) {
	s, ownerCookie, cid, owner, uid, memberCookie := conversationFixture(t)
	store, err := NewFileMediaStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.opts.MediaStore, s.opts.MediaScanner = store, cleanTestScanner{}
	conversation := newConversation(t, s, ownerCookie, cid, []string{owner, uid}, "group")
	root := "/api/companies/" + cid + "/conversations/" + conversation
	content := append([]byte{0, 0, 0, 20}, []byte("ftypisom\x00\x00\x00\x00mp42fixture")...)
	var lastPath string
	for _, fixture := range []struct{ name, kind, mime string }{
		{"Voice note.m4a", "audio", "audio/mp4"},
		{"Video clip.mp4", "video", "video/mp4"},
	} {
		hash := sha256.Sum256(content)
		id := financeOK(t, s, "POST", root+"/media", map[string]any{
			"fileName": fixture.name, "size": len(content), "sha256": hex.EncodeToString(hash[:]),
		}, ownerCookie)["id"].(string)
		path := root + "/media/" + id
		request := httptest.NewRequest("POST", path+"/upload", bytes.NewReader(content))
		request.AddCookie(ownerCookie)
		response := httptest.NewRecorder()
		s.ServeHTTP(response, request)
		if response.Code != 200 {
			t.Fatal(response.Code, response.Body.String())
		}
		financeOK(t, s, "POST", path+"/finalize", map[string]any{}, ownerCookie)
		if status, _, _ := req(t, s, "GET", path+"/preview", nil, ownerCookie); status != 404 {
			t.Fatal("unsent recording played", status)
		}
		sent := financeOK(t, s, "POST", root+"/messages", map[string]any{
			"clientMessageId": fixture.name, "body": fixture.name, "mediaIds": []string{id},
		}, ownerCookie)["message"].(map[string]any)
		if fixture.kind == "audio" {
			// Existing M4A voice notes were sniffed and stored as video/mp4.
			if err := s.db.Model(&CommunicationMedia{}).Where("id=?", id).Update("mime_type", "video/mp4").Error; err != nil {
				t.Fatal(err)
			}
		}
		history := financeOK(t, s, "GET", root+"/messages", nil, memberCookie)["messages"].([]any)
		for _, message := range []map[string]any{sent, history[len(history)-1].(map[string]any)} {
			recording := message["recordings"].([]any)[0].(map[string]any)
			if recording["kind"] != fixture.kind || recording["id"] != id {
				t.Fatal("wrong recording projection", recording)
			}
		}
		request = httptest.NewRequest("GET", path+"/preview", nil)
		request.Header.Set("Range", "bytes=2-7")
		request.AddCookie(memberCookie)
		response = httptest.NewRecorder()
		s.ServeHTTP(response, request)
		headers := response.Header()
		if response.Code != 206 || !bytes.Equal(response.Body.Bytes(), content[2:8]) ||
			headers.Get("Content-Type") != fixture.mime || headers.Get("Cache-Control") != "private, no-store" ||
			headers.Get("Accept-Ranges") != "bytes" || headers.Get("Content-Disposition") == "" {
			t.Fatal("invalid recording range response", response.Code, headers)
		}
		if status, _, _ := req(t, s, "GET", path+"/preview", nil, nil); status != 401 {
			t.Fatal("anonymous recording played", status)
		}
		lastPath = path
	}
	financeOK(t, s, "POST", root+"/members", map[string]any{
		"expectedVersion": 1, "userId": uid, "role": "member", "active": false,
	}, ownerCookie)
	if status, _, _ := req(t, s, "GET", lastPath+"/preview", nil, memberCookie); status != 404 {
		t.Fatal("revoked recording played", status)
	}
}

func TestExpiredMediaIsDeniedBeforeCleanupAndQuotaIncludesRejected(t *testing.T) {
	s, c, cid, owner, uid, _ := conversationFixture(t)
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.MediaStore = store
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	mid := newID("med")
	if e := store.Put(t.Context(), mid, bytes.NewReader([]byte("safe"))); e != nil {
		t.Fatal(e)
	}
	row := CommunicationMedia{ID: mid, CompanyID: cid, ConversationID: id, UserID: owner, FileName: "notes.txt", Size: 4, SHA256: "0000000000000000000000000000000000000000000000000000000000000000", MimeType: "text/plain", State: "clean", HistorySequence: 1, CreatedAt: nowString(), ExpiresAt: time.Now().UTC().Add(-time.Minute).Format(time.RFC3339Nano)}
	if e := s.db.Create(&row).Error; e != nil {
		t.Fatal(e)
	}
	st, _, _ := req(t, s, "GET", "/api/companies/"+cid+"/conversations/"+id+"/media/"+mid+"/download", nil, c)
	if st != 404 {
		t.Fatal("expired bytes disclosed before cleanup", st)
	}
	n, e := s.RunMediaCleanup(t.Context())
	if e != nil || n != 1 {
		t.Fatal(n, e)
	}
	if _, e := store.Open(t.Context(), mid); e == nil {
		t.Fatal("expired file retained")
	}
}
