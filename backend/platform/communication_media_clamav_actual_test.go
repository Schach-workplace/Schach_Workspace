package platform

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"net/http/httptest"
	"os"
	"testing"
)

// TestActualClamAVConnectMediaFinalize (T006.04) drives the Connect media
// route (reserve, upload, finalize, download) against a real clamd. It is
// opt-in through TEST_CLAMAV_ADDRESS, like TestActualClamAV.
func TestActualClamAVConnectMediaFinalize(t *testing.T) {
	address := os.Getenv("TEST_CLAMAV_ADDRESS")
	if address == "" {
		t.Skip("opt in to a private real scanner")
	}
	s, c, cid, owner, uid, mc := conversationFixture(t)
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.MediaStore, s.opts.MediaScanner = store, ClamAVScanner{Address: address}
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	root := "/api/companies/" + cid + "/conversations/" + id + "/media"
	send := func(name string, content []byte) (string, int) {
		h := sha256.Sum256(content)
		st, b, w := req(t, s, "POST", root, map[string]any{"fileName": name, "size": len(content), "sha256": hex.EncodeToString(h[:])}, mc)
		if st != 200 {
			t.Fatalf("reserve %d %s", st, w.Body.String())
		}
		media := b["id"].(string)
		request := httptest.NewRequest("POST", root+"/"+media+"/upload", bytes.NewReader(content))
		request.AddCookie(mc)
		response := httptest.NewRecorder()
		s.ServeHTTP(response, request)
		if response.Code != 200 {
			t.Fatalf("upload %d %s", response.Code, response.Body.String())
		}
		st, _, _ = req(t, s, "POST", root+"/"+media+"/finalize", map[string]any{}, mc)
		return media, st
	}
	state := func(media string) string {
		var m CommunicationMedia
		if e := s.db.First(&m, "id=?", media).Error; e != nil {
			t.Fatal(e)
		}
		return m.State
	}

	clean, st := send("notes.txt", []byte("ordinary clean communication evidence"))
	if st != 200 || state(clean) != "clean" {
		t.Fatalf("clean file: finalize %d state %s", st, state(clean))
	}
	if st, _, _ := req(t, s, "GET", root+"/"+clean+"/download", nil, mc); st != 200 {
		t.Fatal("clean download", st)
	}

	// EICAR is the harmless standard antivirus test string, never an executable.
	eicar := []byte(`X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*`)
	infected, st := send("eicar.txt", eicar)
	if st == 200 || state(infected) != "rejected" {
		t.Fatalf("EICAR: finalize %d state %s", st, state(infected))
	}
	if st, _, _ := req(t, s, "GET", root+"/"+infected+"/download", nil, mc); st == 200 {
		t.Fatal("rejected media must stay inaccessible")
	}
	t.Logf("clean finalize 200 state clean; EICAR finalize %d state rejected", st)
}
