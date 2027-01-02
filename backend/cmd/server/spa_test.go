package main

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Only the page of the recorder may talk to the call server.
func TestOnlyTheRecordingPageReachesTheCallServer(t *testing.T) {
	root := t.TempDir()
	for _, page := range []string{"index.html", "recording.html"} {
		if e := os.WriteFile(filepath.Join(root, page), []byte("<p>"+page), 0600); e != nil {
			t.Fatal(e)
		}
	}
	site := spa(root, false, "http://livekit:7880")
	for path, reaches := range map[string]bool{"/": false, "/w/recording": false, "/recording.html": true} {
		w := httptest.NewRecorder()
		site.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		policy := w.Header().Get("Content-Security-Policy")
		if w.Code != 200 || strings.Contains(policy, "connect-src 'self' ws://livekit:7880 ") != reaches || !strings.Contains(policy, "frame-ancestors 'none'") {
			t.Fatalf("%s: %d %s", path, w.Code, policy)
		}
	}
}
