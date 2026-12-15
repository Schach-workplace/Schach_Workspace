package platform

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"gorm.io/gorm"
)

// T013 transaction/authorization boundary tests. The ordering and revocation
// races run on SQLite in the default suite and on PostgreSQL (real row locks)
// when TEST_DATABASE_URL is set.

// probeRoomLock tries to take the room's write lock with a short deadline. It
// fails if the caller still holds a transaction on the room: on PostgreSQL the
// row lock blocks, on SQLite the single pooled connection is still in use.
func probeRoomLock(db *gorm.DB, cid, conversation string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var c Conversation
		return lockCommunicationRow(tx, "UPDATE").First(&c, "company_id=? AND id=?", cid, conversation).Error
	})
}

func syncPage(s *Server, c *http.Cookie, cid, conversation, cursor string) (int, []float64, string, bool) {
	path := "/api/companies/" + cid + "/conversations/" + conversation + "/sync"
	if cursor != "" {
		path += "?cursor=" + url.QueryEscape(cursor)
	}
	st, b := profileCall(s, "GET", path, nil, c)
	seqs := []float64{}
	if events, ok := b["events"].([]any); ok {
		for _, e := range events {
			seqs = append(seqs, e.(map[string]any)["sequence"].(float64))
		}
	}
	next, _ := b["cursor"].(string)
	more, _ := b["hasMore"].(bool)
	return st, seqs, next, more
}

func TestCommunicationSequencesOrderedUniqueUnderConcurrency(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	s.opts.LiveKitURL = "http://127.0.0.1:9"
	s.opts.LiveKitAPIKey = "boundary-key"
	s.opts.LiveKitAPISecret = "01234567890123456789012345678901"
	third := addPerson(t, s, c, cid, "third@example.com", "member")
	tc := login(t, s, "third@example.com")
	id := newConversation(t, s, c, cid, []string{owner, uid, third}, "group")
	if raw, _ := s.db.DB(); s.db.Dialector.Name() == "postgres" {
		raw.SetMaxOpenConns(32)
	}
	f := &profileFixture{s: s, db: s.db, cid: cid, conv: id}
	ctx, cancel := context.WithCancel(context.Background())
	var writers, readers sync.WaitGroup
	var mu sync.Mutex
	failures := []string{}
	fail := func(format string, args ...any) {
		mu.Lock()
		failures = append(failures, fmt.Sprintf(format, args...))
		mu.Unlock()
	}
	// Replaying readers must observe a strictly increasing, gap-free event
	// order: a later sequence visible before an earlier one commits would
	// make the cursor skip it permanently.
	for i, cookie := range []*http.Cookie{c, mc} {
		readers.Add(1)
		go func(i int, cookie *http.Cookie) {
			defer readers.Done()
			cursor, last := "", float64(0)
			for {
				done := ctx.Err() != nil
				st, seqs, next, more := syncPage(s, cookie, cid, id, cursor)
				if st != 200 {
					fail("reader %d sync %d", i, st)
					return
				}
				for _, q := range seqs {
					if q != last+1 {
						fail("reader %d saw event %v after %v", i, q, last)
						return
					}
					last = q
				}
				cursor = next
				if done && !more {
					return
				}
				if len(seqs) == 0 {
					time.Sleep(2 * time.Millisecond)
				}
			}
		}(i, cookie)
	}
	const rounds = 6
	for i, cookie := range []*http.Cookie{c, mc, tc} {
		writers.Add(1)
		go func(w *profileWriter) {
			defer writers.Done()
			for _, op := range []string{"post", "edit", "react", "read", "call_start", "post"} {
				for range rounds / 3 {
					if st := w.do(op); st != 200 {
						fail("%s %s %d", w.tag, op, st)
					}
				}
			}
		}(&profileWriter{f: f, c: cookie, tag: fmt.Sprintf("writer%d", i)})
	}
	writers.Wait()
	cancel()
	readers.Wait()
	if len(failures) > 0 {
		t.Fatal(failures)
	}
	var conversation Conversation
	if e := s.db.First(&conversation, "id=?", id).Error; e != nil {
		t.Fatal(e)
	}
	var messages []Message
	s.db.Where("conversation_id=?", id).Order("sequence").Find(&messages)
	if len(messages) == 0 || int64(len(messages)) != conversation.NextSequence {
		t.Fatalf("next sequence %d for %d messages", conversation.NextSequence, len(messages))
	}
	bySequence := map[int64]string{}
	for i, m := range messages {
		if m.Sequence != int64(i+1) {
			t.Fatalf("message sequence %d at position %d", m.Sequence, i)
		}
		bySequence[m.Sequence] = m.ID
	}
	var events []CommunicationEvent
	s.db.Where("conversation_id=?", id).Order("sequence").Find(&events)
	if int64(len(events)) != conversation.NextEvent {
		t.Fatalf("next event %d for %d events", conversation.NextEvent, len(events))
	}
	created := 0
	for i, e := range events {
		if e.Sequence != int64(i+1) {
			t.Fatalf("event sequence %d at position %d", e.Sequence, i)
		}
		if e.Kind == "message_created" {
			created++
			if bySequence[e.MessageSequence] != e.MessageID {
				t.Fatalf("event %s binds message %s to sequence %d", e.ID, e.MessageID, e.MessageSequence)
			}
		}
		var outbox int64
		s.db.Model(&CommunicationOutbox{}).Where("event_id=?", e.ID).Count(&outbox)
		if outbox != 1 {
			t.Fatalf("event %s has %d outbox rows", e.ID, outbox)
		}
		var audience []CommunicationAudience
		s.db.Where("event_id=?", e.ID).Find(&audience)
		if len(audience) != 3 {
			t.Fatalf("event %s (%s) captured %d recipients", e.ID, e.Kind, len(audience))
		}
	}
	if created != len(messages) {
		t.Fatalf("%d message_created events for %d messages", created, len(messages))
	}
}

// QA-013-02: a member removed while racing sends never commits a post after
// the removal, and no delivery to them is captured for later events.
func TestRemovedMemberRacingSendCommitsNothingAfterRevocation(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	if raw, _ := s.db.DB(); s.db.Dialector.Name() == "postgres" {
		raw.SetMaxOpenConns(32)
	}
	root := "/api/companies/" + cid + "/conversations/" + id
	for round := 0; round < 4; round++ {
		var conversation Conversation
		s.db.First(&conversation, "id=?", id)
		// Force an interleaving: the removal fires only after a racing send
		// has committed, and senders keep sending until they are refused, so
		// every round has accepted posts before and refused posts after it.
		start := make(chan struct{})
		committed := make(chan struct{})
		var once sync.Once
		var wg sync.WaitGroup
		statuses := make(chan int, 3*200)
		for k := 0; k < 3; k++ {
			wg.Add(1)
			go func(k int) {
				defer wg.Done()
				<-start
				for n := 0; n < 200; n++ {
					st, _ := profileCall(s, "POST", root+"/messages", map[string]any{"clientMessageId": fmt.Sprintf("race-%d-%d-%d", round, k, n), "body": "racing"}, mc)
					statuses <- st
					if st == 200 {
						once.Do(func() { close(committed) })
					}
					if st != 200 {
						return
					}
				}
			}(k)
		}
		var removal int
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-committed
			removal, _ = profileCall(s, "POST", root+"/members", map[string]any{"expectedVersion": conversation.Version, "userId": uid, "role": "member", "active": false}, c)
		}()
		close(start)
		wg.Wait()
		close(statuses)
		if removal != 200 {
			t.Fatal("removal", removal)
		}
		accepted, refused := 0, 0
		for st := range statuses {
			switch st {
			case 200:
				accepted++
			case 404:
				refused++
			default:
				t.Fatal("racing send status", st)
			}
		}
		if accepted == 0 || refused == 0 {
			t.Fatalf("round %d did not interleave: %d accepted, %d refused", round, accepted, refused)
		}
		t.Logf("round %d: %d sends accepted before removal, %d refused after", round, accepted, refused)
		var interval ConversationInterval
		if e := s.db.Where("conversation_id=? AND user_id=? AND through_sequence IS NOT NULL", id, uid).Order("through_sequence DESC").First(&interval).Error; e != nil {
			t.Fatal(e)
		}
		var late int64
		s.db.Model(&Message{}).Where("conversation_id=? AND sender_id=? AND sequence>?", id, uid, *interval.ThroughSequence).Count(&late)
		if late != 0 {
			t.Fatalf("round %d: %d posts committed after removal at %d", round, late, *interval.ThroughSequence)
		}
		var removed CommunicationEvent
		if e := s.db.Where("conversation_id=? AND kind=?", id, "membership_changed").Order("sequence DESC").First(&removed).Error; e != nil {
			t.Fatal(e)
		}
		// Later events in the room never name the removed member as audience.
		if st, _ := profileCall(s, "POST", root+"/messages", map[string]any{"clientMessageId": fmt.Sprintf("after-%d", round), "body": "after"}, c); st != 200 {
			t.Fatal("owner send", st)
		}
		if _, e := s.RunCommunicationOutbox(t.Context(), 1000); e != nil {
			t.Fatal(e)
		}
		var leaked int64
		s.db.Table("communication_audiences a").Joins("JOIN communication_events e ON e.id=a.event_id").Where("e.conversation_id=? AND e.sequence>? AND a.user_id=?", id, removed.Sequence, uid).Count(&leaked)
		var delivered int64
		s.db.Table("communication_inboxes i").Joins("JOIN communication_events e ON e.id=i.event_id").Where("e.conversation_id=? AND e.sequence>? AND i.user_id=?", id, removed.Sequence, uid).Count(&delivered)
		if leaked != 0 || delivered != 0 {
			t.Fatalf("round %d: removed member captured %d / delivered %d later events", round, leaked, delivered)
		}
		s.db.First(&conversation, "id=?", id)
		financeOK(t, s, "POST", root+"/members", map[string]any{"expectedVersion": conversation.Version, "userId": uid, "role": "member", "active": true}, c)
	}
}

type probeCommunicationSender struct {
	db           *gorm.DB
	cid, room    string
	probes       []error
	hints        []PushHint
	providerSays error
}

func (p *probeCommunicationSender) Send(_ context.Context, _ CommunicationDevice, hint PushHint) error {
	p.probes = append(p.probes, probeRoomLock(p.db, p.cid, p.room))
	p.hints = append(p.hints, hint)
	return p.providerSays
}

func TestCommunicationPushSendsAfterCommit(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	device := financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Probe", "pushProvider": "fcm", "pushToken": "probe-token"}, mc)["id"].(string)
	sendMessage(t, s, c, cid, id, "push-probe", "private")
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	probe := &probeCommunicationSender{db: s.db, cid: cid, room: id}
	s.opts.PushSender = probe
	sent, e := s.RunCommunicationPush(t.Context(), time.Now())
	if e != nil || sent != 1 || len(probe.probes) != 1 || probe.probes[0] != nil {
		t.Fatal("push provider IO ran inside a room transaction", sent, e, probe.probes)
	}
	if probe.hints[0].ConversationID != id || probe.hints[0].EventID == "" {
		t.Fatal("hint", probe.hints[0])
	}
	var job CommunicationPush
	if e := s.db.First(&job, "device_id=?", device).Error; e != nil || !job.Done || job.Attempts != 1 || job.LeaseToken != "" {
		t.Fatal("push intent not finished after send", job, e)
	}
	// A device the provider reports gone is retired after commit, not inside it.
	sendMessage(t, s, c, cid, id, "push-gone", "private")
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	probe.providerSays = ErrPushDeviceGone
	if sent, e := s.RunCommunicationPush(t.Context(), time.Now().Add(time.Minute)); e != nil || sent != 0 {
		t.Fatal(sent, e)
	}
	var registration CommunicationDevice
	s.db.First(&registration, "id=?", device)
	if registration.PushToken != "" || probe.probes[len(probe.probes)-1] != nil {
		t.Fatal("gone registration kept or probed under lock", registration.PushToken, probe.probes)
	}
}

type probingMediaStore struct {
	MediaStore
	probe     func() error
	probes    []error
	openErr   map[string]error  // injected store failure per key
	openBytes map[string][]byte // injected (changed) bytes per key
}

func (p *probingMediaStore) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	if p.probe != nil {
		p.probes = append(p.probes, p.probe())
	}
	if e := p.openErr[key]; e != nil {
		return nil, e
	}
	if b, ok := p.openBytes[key]; ok {
		return io.NopCloser(bytes.NewReader(b)), nil
	}
	return p.MediaStore.Open(ctx, key)
}

func (p *probingMediaStore) Delete(ctx context.Context, key string) error {
	if p.probe != nil {
		p.probes = append(p.probes, p.probe())
	}
	return p.MediaStore.Delete(ctx, key)
}

func TestCommunicationMediaBytesMoveOutsideRoomTransaction(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	files, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	store := &probingMediaStore{MediaStore: files}
	s.opts.MediaStore = store
	s.opts.MediaScanner = cleanTestScanner{}
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	content := []byte("protected notes")
	h := sha256.Sum256(content)
	root := "/api/companies/" + cid + "/conversations/" + id + "/media"
	media := financeOK(t, s, "POST", root, map[string]any{"fileName": "notes.txt", "size": len(content), "sha256": hex.EncodeToString(h[:])}, mc)["id"].(string)
	upload := httptest.NewRequest("POST", root+"/"+media+"/upload", bytes.NewReader(content))
	upload.AddCookie(mc)
	w := httptest.NewRecorder()
	s.ServeHTTP(w, upload)
	if w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	financeOK(t, s, "POST", root+"/"+media+"/finalize", map[string]any{}, mc)
	store.probe = func() error { return probeRoomLock(s.db, cid, id) }
	st, _, body := req(t, s, "GET", root+"/"+media+"/download", nil, mc)
	if st != 200 || body.Body.String() != string(content) || len(store.probes) != 1 || store.probes[0] != nil {
		t.Fatal("media bytes served inside the room transaction", st, store.probes)
	}
	// Access is still checked: a removed member is refused before any byte moves.
	financeOK(t, s, "POST", "/api/companies/"+cid+"/conversations/"+id+"/members", map[string]any{"expectedVersion": 1, "userId": uid, "role": "member", "active": false}, c)
	if st, _, _ := req(t, s, "GET", root+"/"+media+"/download", nil, mc); st != 404 || len(store.probes) != 1 {
		t.Fatal("removed member reached the media store", st, len(store.probes))
	}
	// Expiry cleanup commits the purge before deleting bytes.
	s.db.Model(&CommunicationMedia{}).Where("id=?", media).Update("expires_at", time.Now().UTC().Add(-time.Minute).Format(time.RFC3339Nano))
	if n, e := s.RunMediaCleanup(t.Context()); e != nil || n != 1 {
		t.Fatal(n, e)
	}
	if len(store.probes) != 2 || store.probes[1] != nil {
		t.Fatal("media delete ran inside the room transaction", store.probes)
	}
	var row CommunicationMedia
	s.db.First(&row, "id=?", media)
	if row.State != "purged" {
		t.Fatal(row.State)
	}
	if _, e := files.Open(t.Context(), media); e == nil {
		t.Fatal("purged bytes retained")
	}
}

// PostgreSQL-only: scoped reads must not queue behind a writer holding the
// room row lock (R01). Writes still serialize on it.
func TestCommunicationReadsDoNotWaitForRoomWriteLock(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("PostgreSQL row-lock semantics")
	}
	s, c, cid, owner, uid, mc := conversationFixture(t)
	s.opts.LiveKitURL = "http://127.0.0.1:9"
	s.opts.LiveKitAPIKey = "boundary-key"
	s.opts.LiveKitAPISecret = "01234567890123456789012345678901"
	raw, _ := s.db.DB()
	raw.SetMaxOpenConns(16)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	sendMessage(t, s, c, cid, id, "before-lock", "visible")
	device := financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Call"}, mc)["id"].(string)
	call := financeOK(t, s, "POST", "/api/companies/"+cid+"/conversations/"+id+"/calls", map[string]any{"kind": "audio", "retryKey": "lock-call"}, c)["id"].(string)
	token := financeOK(t, s, "POST", "/api/companies/"+cid+"/calls/"+call+"/token", map[string]any{"deviceId": device}, mc)["token"].(string)
	claims, e := parseCallToken(token, s.opts.LiveKitAPISecret, s.opts.LiveKitAPIKey)
	if e != nil {
		t.Fatal(e)
	}
	origin := httptest.NewServer(s)
	defer origin.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	ws, _, e := websocket.Dial(ctx, "ws"+strings.TrimPrefix(origin.URL, "http")+"/api/companies/"+cid+"/conversations/"+id+"/stream", &websocket.DialOptions{HTTPHeader: http.Header{"Cookie": {mc.String()}}})
	if e != nil {
		t.Fatal(e)
	}
	defer ws.CloseNow()
	if _, _, e := ws.Read(ctx); e != nil {
		t.Fatal(e)
	}
	sendMessage(t, s, c, cid, id, "pending-hint", "visible")

	holder := s.db.Begin()
	defer holder.Rollback()
	var locked Conversation
	if e := lockCommunicationRow(holder, "UPDATE").First(&locked, "company_id=? AND id=?", cid, id).Error; e != nil {
		t.Fatal(e)
	}
	within := func(name string, fn func() int) {
		t.Helper()
		done := make(chan int, 1)
		go func() { done <- fn() }()
		select {
		case st := <-done:
			if st != 200 {
				t.Fatalf("%s returned %d", name, st)
			}
		case <-time.After(3 * time.Second):
			t.Fatalf("%s waited for the room write lock", name)
		}
	}
	root := "/api/companies/" + cid + "/conversations/" + id
	within("sync", func() int { st, _ := profileCall(s, "GET", root+"/sync", nil, mc); return st })
	within("history", func() int { st, _ := profileCall(s, "GET", root+"/messages", nil, mc); return st })
	within("stream poll", func() int {
		readCtx, stop := context.WithTimeout(ctx, 3*time.Second)
		defer stop()
		_, body, e := ws.Read(readCtx)
		var hint map[string]any
		if e != nil || json.Unmarshal(body, &hint) != nil || hint["kind"] != "changed" {
			return 0
		}
		return 200
	})
	within("call grant check", func() int {
		if e := s.authorizeCallGrant(ctx, claims, cid, call, false); e != nil {
			return 0
		}
		return 200
	})
	blocked := make(chan int, 1)
	go func() {
		st, _ := profileCall(s, "POST", root+"/messages", map[string]any{"clientMessageId": "behind-lock", "body": "waits"}, c)
		blocked <- st
	}()
	select {
	case st := <-blocked:
		t.Fatal("a write allocated a sequence while the room lock was held", st)
	case <-time.After(500 * time.Millisecond):
	}
	holder.Rollback()
	if st := <-blocked; st != 200 {
		t.Fatal("queued write", st)
	}
}

func uploadCleanTestMedia(t *testing.T, s *Server, c *http.Cookie, cid, conversation, name string, content []byte) string {
	t.Helper()
	h := sha256.Sum256(content)
	root := "/api/companies/" + cid + "/conversations/" + conversation + "/media"
	media := financeOK(t, s, "POST", root, map[string]any{"fileName": name, "size": len(content), "sha256": hex.EncodeToString(h[:])}, c)["id"].(string)
	upload := httptest.NewRequest("POST", root+"/"+media+"/upload", bytes.NewReader(content))
	upload.AddCookie(c)
	w := httptest.NewRecorder()
	s.ServeHTTP(w, upload)
	if w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	financeOK(t, s, "POST", root+"/"+media+"/finalize", map[string]any{}, c)
	return media
}

// Chat evidence published to a task or expense is read from the media store
// before the conversion transaction, then bound only if it still matches.
func TestConversionEvidenceReadsMediaOutsideTransaction(t *testing.T) {
	f := newFinanceFixture(t)
	conv := newConversation(t, f.s, f.cookie, f.cid, []string{f.uid}, "group")
	allowPublication(t, f.s, f.cookie, f.cid, conv)
	files, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	store := &probingMediaStore{MediaStore: files}
	f.s.opts.MediaStore = store
	f.s.opts.MediaScanner = cleanTestScanner{}
	content := []byte("%PDF-1.4\nT013 evidence\n%%EOF\n")
	mid := uploadCleanTestMedia(t, f.s, f.cookie, f.cid, conv, "evidence.pdf", content)
	root := f.base() + "/conversations/" + conv
	st, b, w := req(t, f.s, "POST", root+"/messages", map[string]any{"clientMessageId": "evidence-source", "body": "Receipt attached", "mediaIds": []string{mid}}, f.cookie)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	m := b["message"].(map[string]any)
	store.probe = func() error { return probeRoomLock(f.s.db, f.cid, conv) }
	input := conversionInput(m, taskBody(f.uid), "evidence-work")
	input["publication"] = map[string]any{"excerpt": "", "attachmentIds": []string{mid}}
	task := financeOK(t, f.s, "POST", root+"/task-conversions", input, f.cookie)["id"].(string)
	var attachments []Attachment
	f.db.Where("task_id=?", task).Find(&attachments)
	if len(attachments) != 1 || !bytes.Equal(attachments[0].Data, content) {
		t.Fatal("task evidence not bound", len(attachments))
	}
	delete(input, "task")
	input["retryKey"] = "evidence-expense"
	input["expense"] = f.expense(1200)
	expense := financeOK(t, f.s, "POST", root+"/expense-conversions", input, f.cookie)["id"].(string)
	var receipts []ExpenseReceipt
	f.db.Where("expense_id=?", expense).Find(&receipts)
	if len(receipts) != 1 || !bytes.Equal(receipts[0].Data, content) {
		t.Fatal("expense receipt not bound", len(receipts))
	}
	if len(store.probes) != 2 || store.probes[0] != nil || store.probes[1] != nil {
		t.Fatal("evidence read inside the conversion transaction", store.probes)
	}
	// Bytes that no longer match the immutable reservation, or that could not
	// be read before the transaction, are refused rather than bound.
	var row CommunicationMedia
	f.db.First(&row, "id=?", mid)
	if _, e := evidenceBytes(map[string]evidenceRead{mid: {data: []byte("%PDF-1.4\nchanged\n%%EOF\n")}}, row); e == nil {
		t.Fatal("changed evidence bytes accepted")
	}
	if _, e := evidenceBytes(map[string]evidenceRead{}, row); e == nil {
		t.Fatal("unread evidence accepted")
	}
	if data, e := evidenceBytes(map[string]evidenceRead{mid: {data: content}}, row); e != nil || !bytes.Equal(data, content) {
		t.Fatal("matching evidence refused", e)
	}
}

// Evidence read failures keep their meaning: a missing object is 410, a store
// failure is a logged, retryable 503 and bytes that changed since upload are
// 409 with an accurate code. A transient failure must never read as "gone".
func TestConversionEvidenceReadFailuresAreClassified(t *testing.T) {
	f := newFinanceFixture(t)
	conv := newConversation(t, f.s, f.cookie, f.cid, []string{f.uid}, "group")
	allowPublication(t, f.s, f.cookie, f.cid, conv)
	files, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	store := &probingMediaStore{MediaStore: files, openErr: map[string]error{}, openBytes: map[string][]byte{}}
	f.s.opts.MediaStore = store
	f.s.opts.MediaScanner = cleanTestScanner{}
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	root := f.base() + "/conversations/" + conv
	convert := func(name string, prepare func(mid string)) (int, map[string]any, string) {
		content := []byte("%PDF-1.4\n" + name + "\n%%EOF\n")
		mid := uploadCleanTestMedia(t, f.s, f.cookie, f.cid, conv, name+".pdf", content)
		st, b, w := req(t, f.s, "POST", root+"/messages", map[string]any{"clientMessageId": "evidence-" + name, "body": "Evidence " + name, "mediaIds": []string{mid}}, f.cookie)
		if st != 200 {
			t.Fatal(st, w.Body.String())
		}
		prepare(mid)
		input := conversionInput(b["message"].(map[string]any), taskBody(f.uid), "evidence-"+name)
		input["publication"] = map[string]any{"excerpt": "", "attachmentIds": []string{mid}}
		st, out, _ := req(t, f.s, "POST", root+"/task-conversions", input, f.cookie)
		return st, out, mid
	}
	if st, out, _ := convert("missing", func(mid string) { _ = files.Delete(t.Context(), mid) }); st != 410 || apiCode(out) != "media_unavailable" {
		t.Fatal("missing evidence object", st, out)
	}
	st, out, mid := convert("flaky", func(mid string) { store.openErr[mid] = errors.New("store timeout at /private/path") })
	if st != 503 || apiCode(out) != "media_store_unavailable" {
		t.Fatal("transient store failure must be retryable", st, out)
	}
	if line := logs.String(); !strings.Contains(line, mid) || strings.Contains(line, "/private/path") {
		t.Fatal("store failure must be logged with ids only", line)
	}
	if st, out, _ := convert("changed", func(mid string) { store.openBytes[mid] = []byte("%PDF-1.4\ntampered after upload\n%%EOF\n") }); st != 409 || apiCode(out) != "media_changed" {
		t.Fatal("changed evidence bytes", st, out)
	}
	var tasks int64
	f.db.Model(&Attachment{}).Count(&tasks)
	if tasks != 0 {
		t.Fatal("refused evidence was bound", tasks)
	}
}

func apiCode(out map[string]any) string {
	if e, ok := out["error"].(map[string]any); ok {
		code, _ := e["code"].(string)
		return code
	}
	return ""
}

type leaseProbeSender struct {
	db     *gorm.DB
	leases []time.Time
}

func (p *leaseProbeSender) Send(_ context.Context, device CommunicationDevice, _ PushHint) error {
	var job CommunicationPush
	p.db.First(&job, "device_id=?", device.ID)
	if job.LeaseUntil != nil {
		p.leases = append(p.leases, *job.LeaseUntil)
	}
	return nil
}

// A long batch must not let a claimed intent's lease lapse before its send:
// the lease is renewed right before each provider call.
func TestCommunicationPushRenewsLeaseBeforeEachSend(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Lease", "pushProvider": "fcm", "pushToken": "lease-token"}, mc)
	sendMessage(t, s, c, cid, id, "lease-probe", "private")
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	probe := &leaseProbeSender{db: s.db}
	s.opts.PushSender = probe
	// The batch clock started 55 s ago: the claim lease has 5 s left.
	if sent, e := s.RunCommunicationPush(t.Context(), time.Now().Add(-55*time.Second)); e != nil || sent != 1 {
		t.Fatal(sent, e)
	}
	if len(probe.leases) != 1 || time.Until(probe.leases[0]) < communicationPushSendTimeout+10*time.Second {
		t.Fatal("lease would lapse during the provider call", probe.leases)
	}
}
