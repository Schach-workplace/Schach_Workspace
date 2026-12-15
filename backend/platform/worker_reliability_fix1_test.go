package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T014 fix round 1.

// Revocation and teardown jobs are fail-closed: a revoked participant or the
// participants of an ended call must not keep receiving media because the
// provider was unreachable for a while. They never dead-letter; past the
// threshold they are reported overdue (backlog, inspection, one Error log).
func TestCallCleanupRevocationJobsNeverDeadLetterAndReportOverdue(t *testing.T) {
	logs := captureLogs(t)
	f := newCallFixture(t, "http://127.0.0.1:1", false)
	var call CommunicationCall
	f.s.db.First(&call, "id=?", f.call)
	if e := enqueueCallJob(f.s.db, call, "RemoveParticipant", "revoked-identity"); e != nil {
		t.Fatal(e)
	}
	if e := enqueueCallJob(f.s.db, call, "DeleteRoom", ""); e != nil {
		t.Fatal(e)
	}
	var jobs int64
	f.s.db.Model(&CommunicationCallJob{}).Count(&jobs)
	rounds := communicationCallJobOverdueAttempts + 5
	for i := 0; i < rounds; i++ {
		f.s.db.Model(&CommunicationCallJob{}).Where("done=?", false).Update("lease_until", time.Now().UTC().Add(-time.Second))
		if _, e := f.s.RunCallCleanup(t.Context()); e == nil {
			t.Fatal("provider failure not reported", i)
		}
	}
	var rows []CommunicationCallJob
	f.s.db.Find(&rows)
	if int64(len(rows)) != jobs || len(rows) < 2 {
		t.Fatal("jobs", len(rows), jobs)
	}
	for _, row := range rows {
		if row.Done || row.DeadLetteredAt != nil || row.Attempts != rounds || row.LastError == "" || row.LeaseUntil == nil {
			t.Fatalf("teardown job gave up or stopped retrying: %+v", row)
		}
	}
	backlog, e := f.s.communicationBacklog(t.Context(), time.Now().UTC())
	if e != nil {
		t.Fatal(e)
	}
	for _, b := range backlog {
		if b.Queue == "call_jobs" && (b.Overdue != jobs || b.DeadLettered != 0) {
			t.Fatalf("call job backlog %+v", b)
		}
	}
	status, body, _ := req(t, f.s, "GET", "/api/platform/worker-dead-letters?queue=call_jobs_overdue", nil, f.ownerC)
	items, _ := body["items"].([]any)
	if status != 200 || int64(len(items)) != jobs {
		t.Fatal("overdue jobs not listed", status, body)
	}
	for _, item := range items {
		m := item.(map[string]any)
		if m["overdue"] != true || m["queue"] != "call_jobs_overdue" || m["id"] != f.call {
			t.Fatalf("overdue view %v", m)
		}
	}
	if status, body, _ := req(t, f.s, "GET", "/api/platform/worker-dead-letters?queue=call_jobs", nil, f.ownerC); status != 200 || len(body["items"].([]any)) != 0 {
		t.Fatal("teardown job listed as dead-lettered", body)
	}
	overdueLogs := 0
	for _, line := range strings.Split(strings.TrimSpace(logs.String()), "\n") {
		var entry map[string]any
		if json.Unmarshal([]byte(line), &entry) == nil && entry["level"] == "ERROR" && entry["msg"] == "call provider job overdue" {
			overdueLogs++
		}
	}
	if int64(overdueLogs) != jobs {
		t.Fatalf("overdue Error logs %d, want one per job (%d)", overdueLogs, jobs)
	}
}

// Attention push: an intent whose re-authorization keeps failing is capped like
// a provider failure, and the drop is logged with identifiers and a class.
func TestAttentionPushAuthorizationFailureIsCappedAndLogged(t *testing.T) {
	logs := captureLogs(t)
	s, _, _, _, _, device, _, sender := attentionPushFixture(t)
	if e := s.db.Callback().Query().After("gorm:query").Register("t014:poison-attention-device", func(tx *gorm.DB) {
		if d, ok := tx.Statement.Dest.(*CommunicationDevice); ok && d.ID == device {
			_ = tx.AddError(errors.New("poisoned item"))
		}
	}); e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { _ = s.db.Callback().Query().Remove("t014:poison-attention-device") })
	now := time.Now().UTC()
	deliverAttention(t, s, now)
	for i := 0; i < attentionPushMaxAttempts+3; i++ {
		_, _ = s.RunAttentionPush(t.Context(), now.Add(time.Duration(i)*time.Hour))
	}
	var job AttentionPush
	s.db.First(&job, "device_id=?", device)
	if !job.Done || job.Attempts != attentionPushMaxAttempts || len(sender.Hints) != 0 {
		t.Fatalf("authorization failures were not capped: %+v", job)
	}
	dropped := 0
	for _, line := range strings.Split(strings.TrimSpace(logs.String()), "\n") {
		var entry map[string]any
		if json.Unmarshal([]byte(line), &entry) == nil && entry["msg"] == "attention push intent dropped" {
			dropped++
			if entry["item"] != "attention-push" || entry["device"] != device || entry["class"] != "failed" || strings.Contains(line, "poisoned") {
				t.Fatalf("drop log %v", entry)
			}
		}
	}
	if dropped != 1 {
		t.Fatal("drop logs", dropped)
	}
}

type panickingMailer struct{}

func (panickingMailer) Send(context.Context, EmailMessage) error { panic("worker crashed mid-send") }

// Email counts the attempt when it claims a row, so a worker that crashes
// mid-send moves the row toward the dead-letter state instead of retrying it
// forever.
func TestEmailCrashMidSendCountsTheAttempt(t *testing.T) {
	s, _, _, _, _, _ := conversationFixture(t)
	if e := s.enqueueEmail(s.db, EmailMessage{To: "crash@example.invalid", Subject: "Subject", Body: "body"}, time.Hour); e != nil {
		t.Fatal(e)
	}
	s.db.Model(&EmailOutbox{}).Where("to_address=?", "crash@example.invalid").Update("attempts", emailMaxAttempts-1)
	s.opts.Mailer = panickingMailer{}
	func() {
		defer func() { _ = recover() }()
		_, _ = s.RunEmailOutbox(t.Context(), 20)
	}()
	var row EmailOutbox
	s.db.First(&row, "to_address=?", "crash@example.invalid")
	if row.Attempts != emailMaxAttempts || row.LeaseToken == "" {
		t.Fatalf("claim did not count the attempt: attempts %d lease %q", row.Attempts, row.LeaseToken)
	}
	// The crashed worker's lease expires; the next run dead-letters the row.
	s.db.Model(&EmailOutbox{}).Where("id=?", row.ID).Update("next_attempt_at", time.Now().UTC().Add(-time.Second))
	mailer := &countingMailer{sent: map[string]int{}}
	s.opts.Mailer = mailer
	_, _ = s.RunEmailOutbox(t.Context(), 20)
	var after EmailOutbox
	s.db.First(&after, "id=?", row.ID)
	if after.DeadLetteredAt == nil || after.SentAt != nil || mailer.sent["crash@example.invalid"] != 0 {
		t.Fatalf("crashed row not dead-lettered: dead %v sent %v", after.DeadLetteredAt, after.SentAt)
	}
}

// Outbox policy: inbox delivery is dropped only after at least an hour of
// continuous failures, even with the shortest jittered delays.
func TestOutboxDeadLetterWindowIsAtLeastAnHour(t *testing.T) {
	window := time.Duration(0)
	for attempt := 1; attempt < communicationOutboxMaxAttempts; attempt++ {
		d := min(communicationOutboxRetryBase<<(attempt-1), communicationOutboxRetryLimit)
		window += d / 2
	}
	if window < time.Hour {
		t.Fatalf("outbox dead-letters after %v of failures", window)
	}
}

// Inspection pages with an opaque cursor per queue and a bounded limit.
func TestDeadLetterInspectionPaginates(t *testing.T) {
	s, c, cid, owner, uid, _ := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	for i := 0; i < 5; i++ {
		sendMessage(t, s, c, cid, id, fmt.Sprint("page-", i), "hello")
	}
	s.db.Model(&CommunicationOutbox{}).Where("delivered=?", false).Updates(map[string]any{"dead_lettered_at": time.Now().UTC(), "last_error": "failed", "attempts": communicationOutboxMaxAttempts})
	seen := map[string]bool{}
	cursor := ""
	pages := 0
	for {
		path := "/api/platform/worker-dead-letters?queue=communication_outbox&limit=2"
		if cursor != "" {
			path += "&cursor=" + cursor
		}
		status, body, w := req(t, s, "GET", path, nil, c)
		if status != 200 {
			t.Fatal(status, w.Body.String())
		}
		pages++
		items := body["items"].([]any)
		if len(items) > 2 {
			t.Fatal("limit ignored", len(items))
		}
		for _, item := range items {
			key := item.(map[string]any)["id"].(string)
			if seen[key] {
				t.Fatal("page repeated", key)
			}
			seen[key] = true
		}
		cursor, _ = body["nextCursor"].(string)
		if cursor == "" || pages > 5 {
			break
		}
	}
	if len(seen) != 5 || pages != 3 {
		t.Fatalf("paged %d items in %d pages", len(seen), pages)
	}
	status, body, _ := req(t, s, "GET", "/api/platform/worker-dead-letters?limit=2", nil, c)
	if cursors, _ := body["cursors"].(map[string]any); status != 200 || cursors["communication_outbox"] == nil || len(body["items"].([]any)) != 2 {
		t.Fatal("all-queue page", status, body)
	}
	for _, bad := range []string{"?queue=communication_outbox&cursor=%25%25", "?cursor=abc", "?limit=501"} {
		if status, _, _ := req(t, s, "GET", "/api/platform/worker-dead-letters"+bad, nil, c); status != 422 {
			t.Fatal("bad request accepted", bad, status)
		}
	}
}

// failingMediaStore fails Delete and MoveAside for chosen keys.
type failingMediaStore struct {
	*FileMediaStore
	fail map[string]bool
}

func (f failingMediaStore) Delete(ctx context.Context, key string) error {
	if f.fail[key] {
		return errors.New("store unavailable")
	}
	return f.FileMediaStore.Delete(ctx, key)
}

func (f failingMediaStore) MoveAside(ctx context.Context, key string) error {
	if f.fail[key] {
		return errors.New("store unavailable")
	}
	return f.FileMediaStore.MoveAside(ctx, key)
}

// One failing byte delete skips that object; the pass continues.
func TestMediaReconcileItemFailureDoesNotEndThePass(t *testing.T) {
	f, add := newMediaFixture(t)
	first := add("purged", []byte("purged one"), true)
	second := add("purged", []byte("purged two"), true)
	lost := add("clean", []byte("lost bytes"), false)
	failing := min(first, second)
	f.s.opts.MediaStore = failingMediaStore{FileMediaStore: f.store, fail: map[string]bool{failing: true}}
	result, _ := f.s.RunMediaReconcile(t.Context(), time.Now())
	if result.PurgedBytesRemoved != 1 || result.ItemErrors != 1 || result.MarkedUnavailable != 1 {
		t.Fatalf("pass stopped at the failing object: %+v", result)
	}
	if mediaState(t, f.s, lost) != "unavailable" {
		t.Fatal("later reconcile steps skipped")
	}
}

// Media cleanup: a row whose purge fails is recorded and backed off; the
// others are purged, and a failing byte delete does not stop the batch.
func TestMediaCleanupFailuresAreIsolated(t *testing.T) {
	f, add := newMediaFixture(t)
	a := add("clean", []byte("expired a"), true)
	b := add("clean", []byte("expired b"), true)
	c := add("clean", []byte("expired c"), true)
	f.s.db.Model(&CommunicationMedia{}).Where("id IN ?", []string{a, b, c}).Update("expires_at", time.Now().UTC().Add(-time.Minute).Format(time.RFC3339Nano))
	var rows []CommunicationMedia
	f.s.db.Where("id IN ?", []string{a, b, c}).Order("company_id,conversation_id,id").Find(&rows)
	poisoned, deleteFails := rows[0].ID, rows[1].ID
	if e := f.s.db.Callback().Update().Before("gorm:update").Register("t014:poison-media", func(tx *gorm.DB) {
		if m, ok := tx.Statement.Model.(*CommunicationMedia); ok && m.ID == poisoned {
			_ = tx.AddError(errors.New("poisoned item"))
		}
	}); e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { _ = f.s.db.Callback().Update().Remove("t014:poison-media") })
	f.s.opts.MediaStore = failingMediaStore{FileMediaStore: f.store, fail: map[string]bool{deleteFails: true}}
	n, e := f.s.RunMediaCleanup(t.Context())
	if n != 2 || e == nil {
		t.Fatalf("cleanup %d %v", n, e)
	}
	if mediaState(t, f.s, poisoned) != "clean" || mediaState(t, f.s, rows[1].ID) != "purged" || mediaState(t, f.s, rows[2].ID) != "purged" {
		t.Fatal("states", mediaState(t, f.s, poisoned), mediaState(t, f.s, rows[1].ID), mediaState(t, f.s, rows[2].ID))
	}
	var failure CommunicationJobFailure
	if e := f.s.db.First(&failure, "job=? AND item_id=?", jobMediaCleanup, poisoned).Error; e != nil || failure.Attempts != 1 || failure.CompanyID != f.cid {
		t.Fatalf("failure %+v %v", failure, e)
	}
	if n, e := f.s.RunMediaCleanup(t.Context()); n != 0 || e != nil {
		t.Fatal("backing-off row retried early", n, e)
	}
}

// Migration 70 backfills email rows that exhausted their retries before the
// dead-letter column existed, and only those.
func TestMigration70BackfillsExhaustedEmailAsDeadLetters(t *testing.T) {
	s, _, _, _, _, _ := conversationFixture(t)
	up, e := os.ReadFile("../migrations/70_communication_worker_reliability.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	mirror, e := os.ReadFile("../../encore/api/migrations/70_communication_worker_reliability.up.sql")
	if e != nil || !bytes.Equal(bytes.ReplaceAll(up, []byte("\r\n"), []byte("\n")), bytes.ReplaceAll(mirror, []byte("\r\n"), []byte("\n"))) {
		t.Fatal("encore migration 70 differs", e)
	}
	backfill := ""
	for _, line := range strings.Split(strings.ReplaceAll(string(up), "\r\n", "\n"), "\n") {
		if strings.HasPrefix(line, "UPDATE email_outbox") {
			backfill = line
		}
	}
	if backfill == "" {
		t.Fatal("backfill statement missing")
	}
	now := time.Now().UTC()
	rows := map[string]EmailOutbox{
		"exhausted": {Attempts: emailMaxAttempts},
		"retrying":  {Attempts: emailMaxAttempts - 1},
		"sent":      {Attempts: emailMaxAttempts, SentAt: &now},
		"expired":   {Attempts: emailMaxAttempts, Body: []byte{}},
	}
	ids := map[string]string{}
	for name, row := range rows {
		row.ID, row.ToAddress, row.Subject, row.NextAttemptAt, row.ExpiresAt, row.CreatedAt = newID("mail"), name+"@example.invalid", "Subject", now, now.Add(time.Hour), now
		if row.Body == nil {
			row.Body = []byte("body")
		}
		if e := s.db.Create(&row).Error; e != nil {
			t.Fatal(e)
		}
		ids[name] = row.ID
	}
	if e := s.db.Exec(backfill).Error; e != nil {
		t.Fatal(e)
	}
	for name, id := range ids {
		var row EmailOutbox
		s.db.First(&row, "id=?", id)
		if want := name == "exhausted"; (row.DeadLetteredAt != nil) != want {
			t.Fatalf("%s dead-lettered=%v", name, row.DeadLetteredAt != nil)
		}
	}
}
