package platform

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"testing"
	"time"

	"gorm.io/gorm"
)

const policyPath = "/connect/v2/policy"

type retentionFixture struct {
	t          *testing.T
	s          *Server
	c, mc      *http.Cookie
	cid        string
	owner, uid string
	store      *FileMediaStore
}

func newRetentionFixture(t *testing.T) *retentionFixture {
	t.Helper()
	s, c, cid, owner, uid, mc := conversationFixture(t)
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.MediaStore, s.opts.MediaScanner = store, cleanTestScanner{}
	return &retentionFixture{t, s, c, mc, cid, owner, uid, store}
}

func (f *retentionFixture) base() string { return "/api/companies/" + f.cid }

func (f *retentionFixture) room(kind string) string {
	return newConversation(f.t, f.s, f.c, f.cid, []string{f.owner, f.uid}, kind)
}

// aged posts a message and moves it into the past.
func (f *retentionFixture) aged(room, key, body string, days int) string {
	f.t.Helper()
	id := sendMessage(f.t, f.s, f.c, f.cid, room, key, body)["id"].(string)
	f.age(id, days)
	return id
}

func (f *retentionFixture) age(id string, days int) {
	f.t.Helper()
	if e := f.s.db.Model(&Message{}).Where("id=?", id).UpdateColumn("created_at", time.Now().UTC().AddDate(0, 0, -days).Format(time.RFC3339Nano)).Error; e != nil {
		f.t.Fatal(e)
	}
}

// agedFile posts a message with one file and moves the message into the past.
func (f *retentionFixture) agedFile(room, key string, days int) (message, media string) {
	f.t.Helper()
	media = uploadCleanTestMedia(f.t, f.s, f.c, f.cid, room, key+".txt", []byte("file of "+key))
	m := financeOK(f.t, f.s, "POST", f.base()+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": key, "body": "file " + key, "mediaIds": []string{media}}, f.c)["message"].(map[string]any)
	message = m["id"].(string)
	f.age(message, days)
	return message, media
}

func (f *retentionFixture) purged(id string) bool {
	f.t.Helper()
	var m Message
	if e := f.s.db.First(&m, "id=?", id).Error; e != nil {
		f.t.Fatal(e)
	}
	if m.ContentPurged != (m.Body == "") {
		f.t.Fatalf("half purged message %+v", m)
	}
	return m.ContentPurged
}

func (f *retentionFixture) mediaState(id string) string {
	f.t.Helper()
	var m CommunicationMedia
	if e := f.s.db.First(&m, "id=?", id).Error; e != nil {
		f.t.Fatal(e)
	}
	return m.State
}

func (f *retentionFixture) run() int {
	f.t.Helper()
	n, e := f.s.RunRetention(f.t.Context(), time.Now())
	if e != nil {
		f.t.Fatal(e)
	}
	return n
}

// set changes the company policy through the API, confirming its preview.
func (f *retentionFixture) set(body map[string]any) map[string]any {
	f.t.Helper()
	return f.confirmed(f.base()+policyPath, body)
}

func (f *retentionFixture) setRoom(room string, body map[string]any) map[string]any {
	f.t.Helper()
	return f.confirmed(f.base()+"/conversations/"+room+"/retention", body)
}

func (f *retentionFixture) confirmed(path string, body map[string]any) map[string]any {
	f.t.Helper()
	seen := financeOK(f.t, f.s, "POST", path+"/preview", body, f.c)
	change := map[string]any{"expectedVersion": seen["version"], "confirmation": seen["confirmation"]}
	for k, v := range body {
		change[k] = v
	}
	return financeOK(f.t, f.s, "PATCH", path, change, f.c)
}

func impactCount(b map[string]any, kind string) float64 {
	for _, raw := range asList(b["impact"]) {
		if line := raw.(map[string]any); line["kind"] == kind {
			return line["count"].(float64)
		}
	}
	return -1
}

func TestRetentionPerRoomOverrideAndCompanyDefault(t *testing.T) {
	f := newRetentionFixture(t)
	short, normal, long := f.room("group"), f.room("group"), f.room("group")
	a := f.aged(short, "a", "Old secret in short room", 10)
	b := f.aged(normal, "b", "Old secret in normal room", 10)
	keep := f.aged(short, "c", "Recent in short room", 3)
	ancient := f.aged(long, "d", "Kept by override", 100)

	// Nothing is set: nothing is deleted (kept forever).
	if n := f.run(); n != 0 || f.purged(a) || f.purged(b) {
		t.Fatal("the default behaviour changed", n)
	}
	f.setRoom(short, map[string]any{"messageRetentionDays": 7})
	if n := f.run(); n != 1 || !f.purged(a) || f.purged(b) || f.purged(keep) {
		t.Fatal("only the short room's old message goes", n)
	}
	// The company default reaches every room without an override; a longer
	// override keeps its room.
	f.setRoom(long, map[string]any{"messageRetentionDays": 200})
	f.set(map[string]any{"messageRetentionDays": 9})
	if n := f.run(); n != 1 || !f.purged(b) || f.purged(keep) || f.purged(ancient) {
		t.Fatal("company default", n)
	}
	// Back to the company's value: the room follows it again.
	f.setRoom(long, map[string]any{"messageRetentionDays": nil})
	if n := f.run(); n != 1 || !f.purged(ancient) {
		t.Fatal("reset override", n)
	}
	var ledger []ConnectRetentionLedger
	f.s.db.Where("company_id=? AND kind=?", f.cid, "messages").Find(&ledger)
	total := int64(0)
	for _, l := range ledger {
		total += l.Purged
	}
	if total != 3 {
		t.Fatalf("ledger counts %d, want 3", total)
	}
}

// Purged content leaves search, pins, saved messages, reactions, the thread,
// forwards and derived text; everyone gets a tombstone.
func TestRetentionPurgeLeavesEverySurface(t *testing.T) {
	f := newRetentionFixture(t)
	room := f.room("group")
	root := f.base() + "/conversations/" + room
	mid, media := f.agedFile(room, "zirconold", 0)
	for _, call := range []struct {
		path string
		body map[string]any
	}{{"/pin", map[string]any{"pinned": true, "expectedRevision": 1}}, {"/save", map[string]any{"saved": true}}, {"/reactions", map[string]any{"emoji": communicationReactionEmoji[0], "active": true}}} {
		financeOK(t, f.s, "POST", root+"/messages/"+mid+call.path, call.body, f.c)
	}
	search := func() bool {
		b := financeOK(t, f.s, "GET", f.base()+"/connect/v2/search/messages?q=zirconold", nil, f.c)
		legacy := financeOK(t, f.s, "GET", f.base()+"/communication/search?q=zirconold", nil, f.c)
		return matrixSearchHits(b, mid) || matrixMessagesContain(legacy, mid)
	}
	download := func() int {
		st, _, _ := req(t, f.s, "GET", root+"/media/"+media+"/download", nil, f.c)
		return st
	}
	if !search() || download() != 200 {
		t.Fatal("the fixture is not readable before the purge")
	}
	f.age(mid, 10)
	f.setRoom(room, map[string]any{"messageRetentionDays": 7})
	f.run()
	if search() {
		t.Error("purged message is still found by search")
	}
	if st := download(); st != 404 {
		t.Errorf("file of a purged message answers %d", st)
	}
	if b := financeOK(t, f.s, "GET", root+"/pins", nil, f.c); matrixMessagesContain(b, mid) {
		t.Error("purged message is still pinned")
	}
	for _, model := range []any{&CommunicationPin{}, &CommunicationBookmark{}, &CommunicationReaction{}} {
		var n int64
		f.s.db.Model(model).Where("message_id=?", mid).Count(&n)
		if n != 0 {
			t.Errorf("%T survives the purge", model)
		}
	}
	for _, raw := range asList(financeOK(t, f.s, "GET", root+"/messages", nil, f.c)["messages"]) {
		if m := raw.(map[string]any); m["id"] == mid && (m["removed"] != true || m["body"] != "") {
			t.Errorf("no tombstone: %v", m)
		}
	}
	if n, e := f.s.RunMediaCleanup(t.Context()); e != nil || n != 1 || f.mediaState(media) != "purged" {
		t.Fatal("the file's bytes were not cleaned", n, e)
	}
	if _, e := f.store.Stat(t.Context(), media); !errors.Is(e, fs.ErrNotExist) {
		t.Fatal("stored bytes survive", e)
	}
}

// A backlog in one room does not keep others waiting, a failing item backs
// off alone, and the position survives the process.
func TestRetentionIsFairBoundedAndResumable(t *testing.T) {
	f := newRetentionFixture(t)
	f.set(map[string]any{"messageRetentionDays": 30})
	rooms := []string{}
	for range 6 {
		rooms = append(rooms, f.room("group"))
	}
	// The first room in key order has the backlog.
	var ordered []Conversation
	f.s.db.Select("id").Where("id IN ?", rooms).Order("id").Find(&ordered)
	backlog := ordered[0].ID
	for i := range 9 {
		f.aged(backlog, fmt.Sprintf("backlog-%d", i), "old", 40+i)
	}
	others := []string{}
	for i, r := range ordered[1:] {
		others = append(others, f.aged(r.ID, fmt.Sprintf("other-%d", i), "old", 40))
	}
	f.s.retentionBounds = &retentionBounds{rooms: 2, batch: 2, items: 3, pages: 10}
	first := f.run()
	if first != 3 {
		t.Fatalf("first run deleted %d rows, want its bound of 3", first)
	}
	var cursor ConnectRetentionCursor
	if e := f.s.db.First(&cursor, "id=?", "retention").Error; e != nil || cursor.Position == "" || cursor.LeaseToken != "" {
		t.Fatalf("position not stored: %+v %v", cursor, e)
	}
	// A new process continues from the stored position.
	fresh, e := New(f.s.db, f.s.opts)
	if e != nil {
		t.Fatal(e)
	}
	fresh.retentionBounds = f.s.retentionBounds
	f.s = fresh
	total := first + f.run() + f.run()
	for _, id := range others {
		if !f.purged(id) {
			t.Fatal("a room waited behind the backlog of another")
		}
	}
	for range 10 {
		total += f.run()
	}
	var left int64
	f.s.db.Model(&Message{}).Where("company_id=? AND NOT content_purged AND conversation_id=?", f.cid, backlog).Count(&left)
	if left != 0 || total != 14 {
		t.Fatalf("backlog left %d after %d deletions", left, total)
	}
	if e := f.s.db.First(&cursor, "id=?", "retention").Error; e != nil || cursor.SweptAt == nil {
		t.Fatalf("finished sweep not recorded: %+v %v", cursor, e)
	}
}

// retentionProbe is a synthetic recording table: later content types plug in
// with one source (QA-051-01 "synthetic retained media").
type retentionProbe struct {
	ID             string `gorm:"primaryKey;size:80"`
	CompanyID      string
	ConversationID string
	ReadyAt        time.Time
	State          string
}

func (retentionProbe) TableName() string { return "retention_probes" }

func TestRetentionRegistryFailureBackoffAndRecordingCeiling(t *testing.T) {
	f := newRetentionFixture(t)
	room := f.room("group")
	if e := f.s.db.AutoMigrate(&retentionProbe{}); e != nil {
		t.Fatal(e)
	}
	add := func(id string, days int) {
		if e := f.s.db.Create(&retentionProbe{ID: id, CompanyID: f.cid, ConversationID: room, ReadyAt: time.Now().UTC().AddDate(0, 0, -days), State: "ready"}).Error; e != nil {
			t.Fatal(e)
		}
	}
	f.s.opts.RecordingRetentionDays = 90
	add("rec_bad", 95)
	add("rec_old", 91)
	add("rec_mid", 40)
	add("rec_new", 5)
	failing := true
	deleted := []string{}
	// The probe stands for recordings (the real source is registered too, so
	// it carries its own kind).
	f.s.extraRetention = []retentionSource{{Kind: "recording_probes", Label: "Recordings", Class: retainRecordings, Table: "retention_probes", Age: "retention_probes.ready_at",
		Live: func(db *gorm.DB) *gorm.DB {
			return db.Model(&retentionProbe{}).Where("retention_probes.state=?", "ready")
		},
		Purge: func(tx *gorm.DB, item retentionItem, _ Conversation) error {
			if item.ID == "rec_bad" && failing {
				return errors.New("provider refused")
			}
			return tx.Model(&retentionProbe{}).Where("id=?", item.ID).Update("state", "expired").Error
		},
		After: func(_ context.Context, item retentionItem) error { deleted = append(deleted, item.ID); return nil },
	}}
	state := func(id string) string {
		var p retentionProbe
		f.s.db.First(&p, "id=?", id)
		return p.State
	}
	// 90 days in this deployment; the failing recording does not stop the other.
	if n, e := f.s.RunRetention(t.Context(), time.Now()); e == nil || n != 1 || state("rec_old") != "expired" || state("rec_bad") != "ready" {
		t.Fatal("90 days", n, e)
	}
	var failure CommunicationJobFailure
	if e := f.s.db.First(&failure, "job=? AND item_id=?", "retention_recording_probes", "rec_bad").Error; e != nil || failure.Attempts != 1 {
		t.Fatalf("failure not recorded: %+v %v", failure, e)
	}
	if n, e := f.s.RunRetention(t.Context(), time.Now()); e != nil || n != 0 {
		t.Fatal("the failing item must back off", n, e)
	}
	// Dead-lettered items are reported but still retried: deletion is owed.
	now := time.Now().UTC()
	f.s.db.Model(&CommunicationJobFailure{}).Where("item_id=?", "rec_bad").Updates(map[string]any{"dead_lettered_at": now, "retry_at": now.Add(-time.Minute)})
	failing = false
	if n := f.run(); n != 1 || state("rec_bad") != "expired" {
		t.Fatal("dead-lettered deletion was given up", n)
	}
	var rows int64
	f.s.db.Model(&CommunicationJobFailure{}).Where("item_id=?", "rec_bad").Count(&rows)
	if rows != 0 || len(deleted) != 2 {
		t.Fatal("failure kept after success", rows, deleted)
	}
	// Never above 90 days.
	if st, _, w := req(t, f.s, "POST", f.base()+policyPath+"/preview", map[string]any{"recordingRetentionDays": 91}, f.c); st != 422 {
		t.Fatal("recordings above 90 days accepted", st, w.Body.String())
	}
	b := financeOK(t, f.s, "POST", f.base()+"/conversations/"+room+"/retention/preview", map[string]any{"recordingRetentionDays": 30}, f.c)
	if impactCount(b, "recording_probes") != 1 || b["requiresConfirmation"] != true {
		t.Fatalf("recording impact %v", b)
	}
	f.setRoom(room, map[string]any{"recordingRetentionDays": 30})
	if n := f.run(); n != 1 || state("rec_mid") != "expired" || state("rec_new") != "ready" {
		t.Fatal("room override for recordings", n)
	}
}

func TestRetentionLeaseAllowsOneRunner(t *testing.T) {
	f := newRetentionFixture(t)
	f.s.opts.MessageRetentionDays = 365
	room := f.room("group")
	id := f.aged(room, "old", "old", 400)
	if _, claimed, e := f.s.claimRetention(t.Context(), "retention", "other-replica"); e != nil || !claimed {
		t.Fatal(claimed, e)
	}
	if n := f.run(); n != 0 || f.purged(id) {
		t.Fatal("a second runner worked under the first one's lease", n)
	}
	f.s.db.Model(&ConnectRetentionCursor{}).Where("id=?", "retention").Update("lease_until", time.Now().UTC().Add(-time.Second))
	if n := f.run(); n != 1 || !f.purged(id) {
		t.Fatal("an expired lease must be taken over", n)
	}
}

func TestRetentionHoldsKeepContentUntilConfirmedRelease(t *testing.T) {
	f := newRetentionFixture(t)
	f.s.opts.MessageRetentionDays = 365
	held, free := f.room("group"), f.room("group")
	a, media := f.agedFile(held, "held", 400)
	b := f.aged(free, "free", "free", 400)
	hold := financeOK(t, f.s, "POST", f.base()+policyPath+"/holds", map[string]any{"conversationId": held, "reason": "Case 12 Alpha"}, f.c)["hold"].(map[string]any)["id"].(string)
	if st, _, _ := req(t, f.s, "POST", f.base()+policyPath+"/holds", map[string]any{"conversationId": held, "reason": "again"}, f.c); st != 409 {
		t.Fatal("duplicate hold", st)
	}
	if n := f.run(); n != 1 || f.purged(a) || !f.purged(b) {
		t.Fatal("the hold did not keep its room", n)
	}
	// The decision is taken again under the room lock: a purge picked before
	// the hold does nothing.
	if purged, e := f.s.purgeRetentionItem(t.Context(), messageRetentionSource(), retentionItem{ID: a, CompanyID: f.cid, ConversationID: held}, time.Now()); e != nil || purged {
		t.Fatal("a purge overtook the hold", purged, e)
	}
	// The hold also keeps the file's bytes past its own expiry stamp.
	f.s.db.Model(&CommunicationMedia{}).Where("id=?", media).Update("expires_at", time.Now().UTC().Add(-time.Hour).Format(time.RFC3339Nano))
	if n, e := f.s.RunMediaCleanup(t.Context()); e != nil || n != 0 || f.mediaState(media) != "clean" {
		t.Fatal("held file deleted", n, e)
	}
	if view := financeOK(t, f.s, "GET", f.base()+"/conversations/"+held+"/retention", nil, f.mc); view["onHold"] != true || view["canEdit"] != false {
		t.Fatalf("member view %v", view)
	}
	release := f.base() + policyPath + "/holds/" + hold + "/release"
	if st, b, _ := req(t, f.s, "POST", release, map[string]any{}, f.c); st != 409 || apiCode(b) != "retention_confirmation_required" {
		t.Fatal("release without seeing its effect", st, b)
	}
	seen := financeOK(t, f.s, "POST", release+"/preview", map[string]any{}, f.c)
	if impactCount(seen, "messages") != 1 || impactCount(seen, "files") != 1 {
		t.Fatalf("release impact %v", seen)
	}
	financeOK(t, f.s, "POST", release, map[string]any{"confirmation": seen["confirmation"]}, f.c)
	if n := f.run(); n != 1 || !f.purged(a) {
		t.Fatal("released content stays", n)
	}
	if len(connectAudits(t, f.s, f.cid, "connect_retention_hold_placed")) != 1 || len(connectAudits(t, f.s, f.cid, "connect_retention_hold_released")) != 1 {
		t.Fatal("holds are not audited")
	}
	// A company-wide hold pauses everything.
	last := f.aged(free, "later", "later", 400)
	financeOK(t, f.s, "POST", f.base()+policyPath+"/holds", map[string]any{"reason": "Everything"}, f.c)
	if n := f.run(); n != 0 || f.purged(last) {
		t.Fatal("company hold", n)
	}
}

func TestFileRetentionShorterAndLonger(t *testing.T) {
	f := newRetentionFixture(t)
	room, other := f.room("group"), f.room("group")
	old, oldFile := f.agedFile(room, "old", 20)
	_, newFile := f.agedFile(room, "new", 2)
	_, otherFile := f.agedFile(other, "other", 20)
	if n := f.run(); n != 0 {
		t.Fatal("files follow their stamp until a file retention is set", n)
	}
	f.setRoom(room, map[string]any{"fileRetentionDays": 10})
	if n := f.run(); n != 1 || f.mediaState(oldFile) != "purged" || f.mediaState(newFile) != "clean" || f.mediaState(otherFile) != "clean" || f.purged(old) {
		t.Fatal("shorter file retention", n)
	}
	if _, e := f.store.Stat(t.Context(), oldFile); !errors.Is(e, fs.ErrNotExist) {
		t.Fatal("bytes of the purged file survive", e)
	}
	// Longer: a file past its old stamp is kept, with a new stamp.
	f.setRoom(other, map[string]any{"fileRetentionDays": 200})
	f.s.db.Model(&CommunicationMedia{}).Where("id=?", otherFile).Update("expires_at", time.Now().UTC().Add(-time.Minute).Format(time.RFC3339Nano))
	if n, e := f.s.RunMediaCleanup(t.Context()); e != nil || n != 0 || f.mediaState(otherFile) != "clean" {
		t.Fatal("longer file retention not honoured", n, e)
	}
	if st, _, _ := req(t, f.s, "GET", f.base()+"/conversations/"+other+"/media/"+otherFile+"/download", nil, f.c); st != 200 {
		t.Fatal("restamped file not readable", st)
	}
	// New files are stamped with the room's retention.
	_, stamped := f.agedFile(other, "stamped", 0)
	var m CommunicationMedia
	f.s.db.First(&m, "id=?", stamped)
	expires, _ := time.Parse(time.RFC3339Nano, m.ExpiresAt)
	if days := time.Until(expires).Hours() / 24; days < 199 || days > 201 {
		t.Fatalf("new file expires in %.1f days", days)
	}
}

// A finished schedule's text does not outlive the room's messages.
func TestRetentionDeletesFinishedSchedules(t *testing.T) {
	f := newRetentionFixture(t)
	room := f.room("group")
	done := time.Now().UTC().AddDate(0, 0, -10)
	row := ConnectScheduledMessage{ID: newID("sch"), CompanyID: f.cid, ConversationID: room, SenderID: f.owner, ClientMessageID: "s1", Body: "Failed text", SendAt: done, TimeZone: "UTC", LocalTime: "2026-01-01T10:00", Status: scheduleFailed, FailureReason: "room_access", Version: 1, FinishedAt: &done, CreatedAt: done, UpdatedAt: done}
	if e := f.s.db.Create(&row).Error; e != nil {
		t.Fatal(e)
	}
	if n := f.run(); n != 0 {
		t.Fatal("default retention touched it", n)
	}
	// A hold also stops the older 30-day housekeeping of schedules.
	hold := ConnectRetentionHold{ID: newID("hold"), CompanyID: f.cid, ConversationID: room, Reason: "x", PlacedBy: f.owner, PlacedAt: done}
	if e := f.s.db.Create(&hold).Error; e != nil {
		t.Fatal(e)
	}
	later := time.Now().UTC().AddDate(0, 0, 60)
	if n, e := f.s.RunScheduledMessagePurge(t.Context(), later); e != nil || n != 0 {
		t.Fatal("held schedule deleted", n, e)
	}
	f.s.db.Delete(&hold)
	f.setRoom(room, map[string]any{"messageRetentionDays": 7})
	if n := f.run(); n != 1 {
		t.Fatal("finished schedule kept", n)
	}
}
