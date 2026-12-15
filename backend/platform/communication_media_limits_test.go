package platform

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"net/http/httptest"
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"
)

// The PostgreSQL CHECK on communication_media.size is the hard ceiling. Every
// layer (option validation, API, clients, examples) must agree with it.
func TestMediaLimitMatchesSQLCeilingAcrossLayers(t *testing.T) {
	if communicationMediaSQLCeiling != 25<<20 {
		t.Fatal("ceiling constant changed", communicationMediaSQLCeiling)
	}
	check := regexp.MustCompile(`size bigint NOT NULL CHECK\(size BETWEEN 1 AND (\d+)\)`)
	for _, path := range []string{"../migrations/8_communication_media.up.sql", "../../encore/api/migrations/8_communication_media.up.sql"} {
		raw, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		match := check.FindSubmatch(raw)
		if match == nil {
			t.Fatal("size CHECK not found in", path)
		}
		if n, _ := strconv.ParseInt(string(match[1]), 10, 64); n != communicationMediaSQLCeiling {
			t.Fatalf("%s ceiling %d differs from Go %d", path, n, communicationMediaSQLCeiling)
		}
	}
	shared, err := os.ReadFile("../../shared/communication/media.ts")
	if err != nil {
		t.Fatal(err)
	}
	if m := regexp.MustCompile(`export const chatMediaMaxBytes = (\d+);`).FindSubmatch(shared); m == nil || string(m[1]) != strconv.FormatInt(communicationMediaSQLCeiling, 10) {
		t.Fatal("shared client limit differs from SQL ceiling")
	}
	for _, path := range []string{"../../.env.example", "../../docs/deploy/SERVER_DEPLOYMENT.md"} {
		raw, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if m := regexp.MustCompile(`COMMUNICATION_MEDIA_LIMIT_BYTES=(\d+)`).FindSubmatch(raw); m == nil || string(m[1]) != strconv.FormatInt(communicationMediaSQLCeiling, 10) {
			t.Fatal("example limit differs from SQL ceiling in", path)
		}
	}
}

func TestMediaLimitAboveSQLCeilingFailsAtStartup(t *testing.T) {
	db := testDatabase(t)
	if _, err := New(db, Options{MediaLimitBytes: communicationMediaSQLCeiling}); err != nil {
		t.Fatal("limit at the SQL ceiling must be accepted", err)
	}
	_, err := New(db, Options{MediaLimitBytes: communicationMediaSQLCeiling + 1})
	if err == nil || !strings.Contains(err.Error(), "26214400") {
		t.Fatal("limit above SQL ceiling must fail with the ceiling named", err)
	}
	t.Setenv("COMMUNICATION_MEDIA_LIMIT_BYTES", strconv.FormatInt(communicationMediaSQLCeiling+1, 10))
	var options Options
	if err := ConfigureCommunication(&options); err == nil || !strings.Contains(err.Error(), "COMMUNICATION_MEDIA_LIMIT_BYTES") || !strings.Contains(err.Error(), "26214400") {
		t.Fatal("environment above SQL ceiling must fail clearly", err)
	}
	t.Setenv("COMMUNICATION_MEDIA_LIMIT_BYTES", strconv.FormatInt(communicationMediaSQLCeiling, 10))
	options = Options{}
	if err := ConfigureCommunication(&options); err != nil || options.MediaLimitBytes != communicationMediaSQLCeiling {
		t.Fatal("environment at SQL ceiling must be accepted", err, options.MediaLimitBytes)
	}
}

// QA-012-01 / QA-012-02: exact limit passes end to end with checksum match and
// authorized playback; one byte over is rejected with an actionable error and
// nothing is bound or stored.
func TestMediaBoundaryAtExactLimitAndOneByteOver(t *testing.T) {
	s, owner, cid, ownerID, uid, member := conversationFixture(t)
	store, err := NewFileMediaStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.opts.MediaStore, s.opts.MediaScanner = store, cleanTestScanner{}
	limit := s.opts.MediaLimitBytes
	if limit != communicationMediaSQLCeiling {
		t.Fatal("default limit", limit)
	}
	conversation := newConversation(t, s, owner, cid, []string{ownerID, uid}, "group")
	root := "/api/companies/" + cid + "/conversations/" + conversation
	content := bytes.Repeat([]byte("a"), int(limit))
	hash := sha256.Sum256(content)
	digest := hex.EncodeToString(hash[:])

	status, body, w := req(t, s, "POST", root+"/media", map[string]any{"fileName": "over.txt", "size": limit + 1, "sha256": digest}, owner)
	if status != 422 || !strings.Contains(w.Body.String(), "25 MiB") {
		t.Fatal("reservation one byte over the limit", status, w.Body.String())
	}
	_ = body
	var reservations int64
	s.db.Model(&CommunicationMedia{}).Count(&reservations)
	if reservations != 0 {
		t.Fatal("over-limit reservation persisted")
	}

	id := financeOK(t, s, "POST", root+"/media", map[string]any{"fileName": "exact.txt", "size": limit, "sha256": digest}, owner)["id"].(string)
	asset := root + "/media/" + id

	over := httptest.NewRequest("POST", asset+"/upload", bytes.NewReader(append(append([]byte{}, content...), 'a')))
	over.AddCookie(owner)
	overResponse := httptest.NewRecorder()
	s.ServeHTTP(overResponse, over)
	if overResponse.Code != 413 || !strings.Contains(overResponse.Body.String(), "25 MiB") {
		t.Fatal("upload one byte over the limit", overResponse.Code, overResponse.Body.String())
	}
	if reader, err := store.Open(t.Context(), id); err == nil {
		reader.Close()
		t.Fatal("over-limit bytes were stored")
	}

	exact := httptest.NewRequest("POST", asset+"/upload", bytes.NewReader(content))
	exact.AddCookie(owner)
	exactResponse := httptest.NewRecorder()
	s.ServeHTTP(exactResponse, exact)
	if exactResponse.Code != 200 {
		t.Fatal("upload at exact limit", exactResponse.Code, exactResponse.Body.String())
	}
	financeOK(t, s, "POST", asset+"/finalize", map[string]any{}, owner)
	financeOK(t, s, "POST", root+"/messages", map[string]any{"clientMessageId": "exact", "body": "exact.txt", "mediaIds": []string{id}}, owner)

	status, _, download := req(t, s, "GET", asset+"/download", nil, member)
	got := sha256.Sum256(download.Body.Bytes())
	if status != 200 || hex.EncodeToString(got[:]) != digest {
		t.Fatal("authorized download at exact limit lost checksum", status, download.Header())
	}
	if status, _, _ := req(t, s, "GET", asset+"/download", nil, nil); status != 401 {
		t.Fatal("anonymous download", status)
	}

	if s.db.Dialector.Name() == "postgres" {
		row := CommunicationMedia{ID: newID("med"), CompanyID: cid, ConversationID: conversation, UserID: ownerID, HistorySequence: 1, FileName: "x.txt", Size: communicationMediaSQLCeiling + 1, SHA256: digest, State: "reserved", CreatedAt: nowString(), ExpiresAt: time.Now().Add(time.Hour).UTC().Format(time.RFC3339Nano)}
		if err := s.db.Create(&row).Error; err == nil {
			t.Fatal("PostgreSQL accepted size above its CHECK ceiling")
		}
		row.ID, row.Size = newID("med"), communicationMediaSQLCeiling
		if err := s.db.Create(&row).Error; err != nil {
			t.Fatal("PostgreSQL rejected size at its CHECK ceiling", err)
		}
	}
}
