package platform

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T052 fix round 1: each test reproduces one review finding.

func needPostgres(t *testing.T, db *gorm.DB) {
	t.Helper()
	if db.Dialector.Name() != "postgres" {
		t.Skip("PostgreSQL triggers and locks")
	}
}

func migration103(t *testing.T, db *gorm.DB, kind string) {
	t.Helper()
	sql, e := os.ReadFile("../migrations/103_connect_external_channels." + kind + ".sql")
	if e != nil {
		t.Fatal(e)
	}
	if e := db.Transaction(func(tx *gorm.DB) error { return tx.Exec(string(sql)).Error }); e != nil {
		t.Fatalf("migration 103 %s: %v", kind, e)
	}
}

// I1: removing a message saves every column. The author did not change, so
// nothing about the author may be locked or checked: while a People write holds
// every membership and waits for the remover, the remover must not wait for the
// author's membership.
func TestExternalAuthorTriggerDoesNotDeadlockWithPeopleWrites(t *testing.T) {
	f := newExternalFixture(t)
	needPostgres(t, f.s.db)
	// A People write locks memberships by user id, so the author must come
	// before the remover for it to hold one and wait for the other.
	type account struct {
		id string
		c  *http.Cookie
	}
	low, high := account{f.admin, f.adminC}, account{f.member, f.memberC}
	if low.id > high.id {
		low, high = high, low
	}
	f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.channel, high.id).Update("role", "moderator")
	// The flag is off: the plain product must not have the problem either.
	f.flag(false)
	mid := sendMessage(t, f.s, low.c, f.cid, f.channel, "victim", "Remove me")["id"].(string)

	holding, resume := make(chan struct{}), make(chan struct{})
	var once sync.Once
	name := "t052:hold:" + newID("p")
	if e := f.s.db.Callback().Update().Before("gorm:update").Register(name, func(tx *gorm.DB) {
		if tx.Statement.Table == "messages" {
			once.Do(func() { close(holding); <-resume })
		}
	}); e != nil {
		t.Fatal(e)
	}
	defer func() { _ = f.s.db.Callback().Update().Remove(name) }()
	removed, people := make(chan int, 1), make(chan int, 1)
	go func() {
		st, _, _ := req(t, f.s, "PATCH", f.root+"/conversations/"+f.channel+"/messages/"+mid, map[string]any{"expectedRevision": 1, "removed": true}, high.c)
		removed <- st
	}()
	<-holding // the remover holds its own membership (share) and the room
	go func() {
		st, _, _ := req(t, f.s, "POST", f.root+"/people", map[string]any{"name": "New", "email": "deadlock@example.com", "password": "A-strong-password!2026", "role": "member", "departmentId": "", "managerId": "", "title": "", "capacityHours": 40}, f.ownerC)
		people <- st
	}()
	waiting := false
	for i := 0; i < 100 && !waiting; i++ {
		var n int64
		f.s.db.Raw("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%memberships%' AND pid<>pg_backend_pid()").Scan(&n)
		waiting = n > 0
		time.Sleep(20 * time.Millisecond)
	}
	if !waiting {
		t.Error("the People write never waited for the remover; the test proves nothing")
	}
	close(resume)
	if st := <-removed; st != 200 {
		t.Errorf("removing a message next to a People write: %d", st)
	}
	if st := <-people; st != 200 {
		t.Errorf("People write next to a removal: %d", st)
	}
}

// I1: after a rollback and a new upgrade the guest rows are gone, but the
// guests' messages are company records that members must still moderate.
func TestExternalGuestMessageIsRemovableAfterDownAndUp(t *testing.T) {
	f := newExternalFixture(t)
	needPostgres(t, f.s.db)
	guestC, _ := f.join("Vera Vendor", nil)
	mid := f.send(guestC, "g1", "Old guest note", nil)["id"].(string)
	migration103(t, f.s.db, "down")
	migration103(t, f.s.db, "up")
	if st, _, w := req(t, f.s, "PATCH", f.root+"/conversations/"+f.channel+"/messages/"+mid, map[string]any{"expectedRevision": 1, "removed": true}, f.ownerC); st != 200 {
		t.Fatalf("remove an old guest message: %d %s", st, w.Body.String())
	}
}

// I2: leadership alone cannot switch the pilot on. The operator's setting,
// off by default, comes first.
func TestExternalFlagNeedsTheOperatorSetting(t *testing.T) {
	s, _ := testServer(t)
	owner := login(t, s, "founder@example.com")
	path := "/api/companies/" + firstCompany(t, s, owner) + "/connect/v2/features/external_channels"
	st, b, w := req(t, s, "PUT", path, map[string]any{"enabled": true}, owner)
	if st != 403 || errorCode(b) != "external_channels_not_approved" {
		t.Fatalf("flag without the operator setting: %d %v", st, b)
	}
	for _, part := range []string{"security review", "app version", externalApprovalSetting} {
		if !strings.Contains(w.Body.String(), part) {
			t.Errorf("the refusal does not name %q: %s", part, w.Body.String())
		}
	}
	var rows int64
	s.db.Model(&ConnectTenantFeature{}).Count(&rows)
	if rows != 0 {
		t.Fatal("a refused switch stored a flag")
	}
	// Switching off never needs approval.
	if st, _, _ := req(t, s, "PUT", path, map[string]any{"enabled": false}, owner); st != 200 {
		t.Fatalf("switching off: %d", st)
	}
}

// I3: one guest cannot hold many sockets, flood the channel or the scanner,
// and the limit of one guest never touches another.
func TestExternalGuestLimits(t *testing.T) {
	f := newExternalFixture(t)
	oneC, _ := f.join("Guest One", nil)
	twoC, _ := f.join("Guest Two", nil)
	f.server = httptest.NewServer(f.s)
	defer f.server.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	sockets := []*v2Client{}
	for i := 0; i < externalMaxSockets; i++ {
		sockets = append(sockets, f.dial(ctx, oneC))
	}
	address := "ws" + strings.TrimPrefix(f.server.URL, "http") + "/api/external/stream"
	if _, response, e := dialTestSocket(t, ctx, f.server, address, oneC); e == nil || response == nil || response.StatusCode != 429 {
		t.Fatalf("one socket too many: %v %v", response, e)
	}
	f.dial(ctx, twoC)
	// A closed socket frees its place.
	_ = sockets[0].ws.CloseNow()
	freed := false
	for i := 0; i < 100 && !freed; i++ {
		_, _, e := dialTestSocket(t, ctx, f.server, address, oneC)
		freed = e == nil
		time.Sleep(20 * time.Millisecond)
	}
	if !freed {
		t.Fatal("a closed socket keeps its place")
	}
	burst := func(path string, limit int, body func(i int) map[string]any) {
		t.Helper()
		for i := 0; i <= limit; i++ {
			st, b, _ := req(t, f.s, "POST", path, body(i), oneC)
			if i < limit && st != 200 {
				t.Fatalf("%s %d of %d: %d %v", path, i+1, limit, st, b)
			}
			if i == limit && (st != 429 || errorCode(b) != "external_rate") {
				t.Fatalf("%s past its limit: %d %v", path, st, b)
			}
		}
		if st, _, _ := req(t, f.s, "POST", path, body(limit+1), twoC); st != 200 {
			t.Fatalf("%s: the other guest was limited too: %d", path, st)
		}
	}
	burst("/api/external/messages", externalPostsPerMinute, func(i int) map[string]any {
		return map[string]any{"clientMessageId": newID("c"), "body": "flood"}
	})
	burst("/api/external/media", externalUploadsPerTenMinutes, func(i int) map[string]any {
		return map[string]any{"fileName": "n.txt", "size": 1, "sha256": strings.Repeat("a", 64)}
	})
	if st, _, _ := req(t, f.s, "GET", "/api/external/messages", nil, oneC); st != 200 {
		t.Fatalf("a guest over its post limit cannot read: %d", st)
	}
}

// I3: the recheck of open sockets costs the same for one and for many.
func TestExternalSocketRecheckIsBatched(t *testing.T) {
	f := newExternalFixture(t)
	f.server = httptest.NewServer(f.s)
	defer f.server.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 60*time.Second)
	defer cancel()
	statements := &atomic.Int64{}
	name := "t052:count:" + newID("p")
	count := func(*gorm.DB) { statements.Add(1) }
	_ = f.s.db.Callback().Query().Before("gorm:query").Register(name, count)
	_ = f.s.db.Callback().Row().Before("gorm:row").Register(name, count)
	defer func() {
		_ = f.s.db.Callback().Query().Remove(name)
		_ = f.s.db.Callback().Row().Remove(name)
	}()
	measure := func() float64 {
		time.Sleep(300 * time.Millisecond) // the first, full checks are over
		before := statements.Load()
		time.Sleep(time.Second)
		return float64(statements.Load()-before) / float64(time.Second/f.s.opts.MediaStreamRecheck)
	}
	sockets := []*v2Client{}
	for i := 0; i < 5; i++ {
		c, _ := f.join("Guest "+string(rune('A'+i)), nil)
		sockets = append(sockets, f.dial(ctx, c))
		if i == 0 {
			continue
		}
		sockets = append(sockets, f.dial(ctx, c))
	}
	perTick := measure()
	t.Logf("%d idle sockets: %.1f queries per recheck", len(sockets), perTick)
	if perTick > 3 {
		t.Errorf("%d idle sockets cost %.1f queries per recheck, want at most 3 whatever their number", len(sockets), perTick)
	}
}

// Minor: switching the flag off ends every grant in that commit, and nothing
// made under the old switch works under a new one.
func TestExternalFlagOffEndsGrantsInItsCommit(t *testing.T) {
	f := newExternalFixture(t)
	guestC, active := f.join("Active Guest", nil)
	token, invited := f.invite("Invited Guest", nil)
	draft := f.upload(guestC, "draft.txt", []byte("never posted"))
	f.flag(false)
	for _, id := range []string{active, invited} {
		if g := f.row(id); g.State != externalEnded || g.EndReason != "feature_off" || g.EndedBy != f.owner {
			t.Errorf("grant right after the switch: %s %q by %q", g.State, g.EndReason, g.EndedBy)
		}
	}
	var m CommunicationMedia
	if f.s.db.First(&m, "id=?", draft); m.State != "purged" {
		t.Errorf("unposted upload right after the switch: %s", m.State)
	}
	f.flag(true)
	if st, _, _ := req(t, f.s, "GET", "/api/external/session", nil, guestC); st != 401 {
		t.Errorf("session revived by off and on: %d", st)
	}
	if st, _, _ := req(t, f.s, "POST", "/api/external/invitation", map[string]any{"token": token}, nil); st != 404 {
		t.Errorf("invitation revived by off and on: %d", st)
	}
}

// Minor: an expired file leaves neither its name nor its id behind.
func TestExternalExpiredFileShowsNoName(t *testing.T) {
	f := newExternalFixture(t)
	guestC, _ := f.join("Vera Vendor", nil)
	post := func(key, body string, ids ...string) {
		t.Helper()
		financeOK(t, f.s, "POST", f.root+"/conversations/"+f.channel+"/messages", map[string]any{"clientMessageId": key, "body": body, "mediaIds": ids}, f.ownerC)
	}
	upload := func(name string) string {
		return uploadCleanTestMedia(t, f.s, f.ownerC, f.cid, f.channel, name, []byte("content of "+name))
	}
	byName, byID, first, second, captioned := upload("salary-2026.txt"), upload("by-id.txt"), upload("one.txt"), upload("two.txt"), upload("plan.txt")
	post("name", "salary-2026.txt", byName)
	post("id", byID, byID)
	post("both", "one.txt, two.txt", first, second)
	post("caption", "The plan we discussed", captioned)
	if e := f.s.db.Model(&CommunicationMedia{}).Where("company_id=?", f.cid).Update("expires_at", "2026-01-01T00:00:00Z").Error; e != nil {
		t.Fatal(e)
	}
	_, page, w := req(t, f.s, "GET", "/api/external/messages", nil, guestC)
	for _, secret := range []string{"salary", "by-id", byID, "one.txt", "two.txt", "plan.txt"} {
		if strings.Contains(w.Body.String(), secret) {
			t.Errorf("an expired file still shows %q", secret)
		}
	}
	if got := externalBodies(page); len(got) != 4 || got[3] != "The plan we discussed" {
		t.Errorf("bodies %v", got)
	}
}

// Minor: a guest row with messages or files cannot disappear, and a delete
// that could not see a concurrent message is refused instead of trusted.
func TestExternalGuestRowsKeepTheirMessages(t *testing.T) {
	f := newExternalFixture(t)
	db := f.s.db
	needPostgres(t, db)
	guestC, id := f.join("Vera Vendor", nil)
	_, silent := f.join("Silent Guest", nil)
	// A member nothing else refers to: no other foreign key answers first.
	quiet := addPerson(t, f.s, f.ownerC, f.cid, "quiet@example.com", "member")
	f.send(guestC, "g1", "Keep my author", nil)
	for _, sql := range []string{"DELETE FROM connect_external_guests WHERE id='" + id + "'", "UPDATE connect_external_guests SET id='xguest_other' WHERE id='" + id + "'"} {
		if db.Exec(sql).Error == nil {
			t.Errorf("orphaned a guest's message: %s", sql)
		}
	}
	for _, level := range []string{"REPEATABLE READ", "SERIALIZABLE"} {
		for _, sql := range []string{"DELETE FROM connect_external_guests WHERE id='" + silent + "'", "DELETE FROM memberships WHERE company_id='" + f.cid + "' AND user_id='" + quiet + "'"} {
			e := db.Transaction(func(tx *gorm.DB) error {
				if e := tx.Exec("SET TRANSACTION ISOLATION LEVEL " + level).Error; e != nil {
					return e
				}
				return tx.Exec(sql).Error
			})
			if e == nil || !strings.Contains(e.Error(), "READ COMMITTED") {
				t.Errorf("%s in %s: %v", sql, level, e)
			}
		}
	}
	if e := db.Exec("DELETE FROM connect_external_guests WHERE id='" + silent + "'").Error; e != nil {
		t.Errorf("a guest without content cannot be deleted: %v", e)
	}
	if e := db.Exec("DELETE FROM memberships WHERE company_id=? AND user_id=?", f.cid, quiet).Error; e != nil {
		t.Errorf("a member without content cannot be deleted: %v", e)
	}
}

// The race the triggers must win in READ COMMITTED: a delete of an author that
// waits for a concurrent message of that author sees the message afterwards.
func TestExternalGuestDeleteRacingAMessage(t *testing.T) {
	f := newExternalFixture(t)
	db := f.s.db
	needPostgres(t, db)
	_, id := f.join("Racing Guest", nil)
	writer := db.Begin()
	if e := writer.Create(&Message{ID: "msg_race", CompanyID: f.cid, ConversationID: f.channel, SenderID: id, ClientMessageID: "race", RequestHash: "h", Body: "b", Sequence: 900001, Revision: 1, MentionIDs: []string{}, MediaIDs: []string{}, CreatedAt: nowString(), UpdatedAt: nowString()}).Error; e != nil {
		t.Fatal(e)
	}
	deleted := make(chan error, 1)
	go func() { deleted <- db.Exec("DELETE FROM connect_external_guests WHERE id='" + id + "'").Error }()
	select {
	case e := <-deleted:
		t.Fatalf("the delete did not wait for the writer: %v", e)
	case <-time.After(500 * time.Millisecond):
	}
	if e := writer.Commit().Error; e != nil {
		t.Fatal(e)
	}
	if e := <-deleted; e == nil || !strings.Contains(e.Error(), "still owns messages") {
		t.Fatalf("a delete orphaned a message committed while it waited: %v", e)
	}
}

// The orphan checks of the runbook (and of T055's rehearsal after the merge)
// find exactly the rows whose author is gone.
func TestExternalOrphanQueriesOfTheRunbook(t *testing.T) {
	f := newExternalFixture(t)
	db := f.s.db
	guestC, _ := f.join("Vera Vendor", nil)
	f.send(guestC, "g1", "With a file", map[string]any{"mediaIds": []string{f.upload(guestC, "a.txt", []byte("a"))}})
	doc, e := os.ReadFile("../../docs/connect-2.0/runbooks/EXTERNAL_CHANNELS.md")
	if e != nil {
		t.Fatal(e)
	}
	queries := regexp.MustCompile(`(?s)SELECT count\(\*\) FROM (messages|communication_media) x.*?;`).FindAllString(string(doc), -1)
	if len(queries) != 2 {
		t.Fatalf("the runbook has %d orphan queries", len(queries))
	}
	counts := func() (out [2]int64) {
		t.Helper()
		for i, q := range queries {
			if e := db.Raw(q).Scan(&out[i]).Error; e != nil {
				t.Fatal(e)
			}
		}
		return
	}
	if got := counts(); got != [2]int64{0, 0} {
		t.Fatalf("orphans in a healthy database: %v", got)
	}
	if db.Dialector.Name() != "postgres" {
		return
	}
	migration103(t, db, "down")
	migration103(t, db, "up")
	if got := counts(); got != [2]int64{1, 1} {
		t.Fatalf("orphans after a rollback and an upgrade: %v", got)
	}
}

// Minor: the upgrade gives up quickly instead of queueing every request of the
// product behind it, and the rollback scans nothing under its locks.
func TestMigration103IsShortLocking(t *testing.T) {
	f := newExternalFixture(t)
	db := f.s.db
	needPostgres(t, db)
	migration103(t, db, "down")
	holder := db.Begin()
	if e := holder.Exec("SELECT 1 FROM messages LIMIT 1").Error; e != nil {
		t.Fatal(e)
	}
	up, _ := os.ReadFile("../migrations/103_connect_external_channels.up.sql")
	done := make(chan error, 1)
	go func() { done <- db.Transaction(func(tx *gorm.DB) error { return tx.Exec(string(up)).Error }) }()
	select {
	case e := <-done:
		if e == nil || !strings.Contains(e.Error(), "lock timeout") {
			t.Errorf("upgrade next to a long read: %v", e)
		}
		holder.Rollback()
	case <-time.After(15 * time.Second):
		t.Error("the upgrade waits for a long read without a limit")
		holder.Rollback()
		<-done
		migration103(t, db, "down")
	}
	migration103(t, db, "up")
	var after string
	db.Raw("SELECT current_setting('lock_timeout')").Scan(&after)
	if after != "0" {
		t.Errorf("the upgrade leaves lock_timeout at %s", after)
	}
	down, _ := os.ReadFile("../migrations/103_connect_external_channels.down.sql")
	if bytes.Contains(down, []byte("VALIDATE CONSTRAINT messages")) {
		t.Error("the rollback validates a foreign key while it holds write-blocking locks")
	}
	// After a rollback the operator validates online; both keys are listed.
	migration103(t, db, "down")
	var open []string
	db.Raw("SELECT conname FROM pg_constraint WHERE NOT convalidated AND connamespace=current_schema()::regnamespace ORDER BY conname").Scan(&open)
	for _, key := range []string{"messages_company_id_sender_id_fkey", "communication_media_company_id_user_id_fkey"} {
		if !in(key, open...) {
			t.Errorf("%s is not left for online validation: %v", key, open)
		}
	}
	migration103(t, db, "up")
}

// --- I4: content that leaves the company by forwarding or scheduling ------------

func TestForwardToExternalChannelNeedsConfirmation(t *testing.T) {
	f := newExternalFixture(t)
	s := f.s
	s.db.Model(&Conversation{}).Where("id IN ?", []string{f.channel, f.other}).Update("forwarding", "selected")
	secret := sendMessage(t, s, f.ownerC, f.cid, f.other, "src", "Internal only")["id"].(string)
	preview := func() map[string]any {
		return financeOK(t, s, "GET", f.root+"/conversations/"+f.channel+"/forwards/preview?sourceConversationId="+f.other+"&sourceMessageId="+secret, nil, f.memberC)
	}
	forward := func(key string, extra map[string]any) (int, map[string]any) {
		body := map[string]any{"clientMessageId": key, "sourceConversationId": f.other, "sourceMessageId": secret}
		for k, v := range extra {
			body[k] = v
		}
		st, b, _ := req(t, s, "POST", f.root+"/conversations/"+f.channel+"/forwards", body, f.memberC)
		return st, b
	}
	if preview()["destinationExternal"] != nil {
		t.Error("an ordinary destination is marked external")
	}
	if st, _ := forward("plain", nil); st != 200 {
		t.Fatalf("ordinary forward %d", st)
	}
	guestC, _ := f.join("Vera Vendor", nil)
	if preview()["destinationExternal"] != true {
		t.Error("the preview does not say the destination is shared externally")
	}
	if st, b := forward("unconfirmed", nil); st != 409 || errorCode(b) != "external_confirmation_required" {
		t.Errorf("unconfirmed forward to outsiders: %d %v", st, b)
	}
	if st, b := forward("unconfirmed", map[string]any{"confirmExternal": true}); st != 200 {
		t.Errorf("confirmed forward: %d %v", st, b)
	}
	// Retrying a confirmed forward is still the same forward.
	if st, _ := forward("unconfirmed", map[string]any{"confirmExternal": true}); st != 200 {
		t.Errorf("retry of a confirmed forward: %d", st)
	}
	_, page, _ := req(t, s, "GET", "/api/external/messages", nil, guestC)
	if got := externalBodies(page); len(got) != 1 {
		t.Errorf("the guest reads %v, want one forwarded copy", got)
	}
}

// A message scheduled while only members read the channel is not posted to
// outsiders; one written after the channel was shared is.
func TestScheduledMessageStopsWhenTheChannelBecameExternal(t *testing.T) {
	f := newExternalFixture(t)
	s := f.s
	schedule := func(key, body string) string {
		t.Helper()
		due := time.Now().UTC().Add(5 * time.Minute).Format("2006-01-02T15:04")
		return financeOK(t, s, "POST", f.root+"/conversations/"+f.channel+"/scheduled-messages", map[string]any{"clientMessageId": key, "body": body, "localTime": due, "timeZone": "UTC"}, f.memberC)["scheduledMessage"].(map[string]any)["id"].(string)
	}
	before := schedule("before", "Written for members")
	reviewed := schedule("reviewed", "Written for members, then reviewed")
	guestC, _ := f.join("Vera Vendor", nil)
	after := schedule("after", "Written for everyone")
	financeOK(t, s, "PATCH", f.root+"/conversations/"+f.channel+"/scheduled-messages/"+reviewed, map[string]any{"expectedVersion": 1, "body": "Reviewed"}, f.memberC)
	if _, e := s.RunScheduledMessages(t.Context(), time.Now().UTC().Add(10*time.Minute), 10); e != nil {
		t.Fatal(e)
	}
	row := func(id string) ConnectScheduledMessage {
		var r ConnectScheduledMessage
		s.db.First(&r, "id=?", id)
		return r
	}
	if r := row(reviewed); !r.ExternalSeen {
		t.Error("an edit in a shared channel does not count as seen")
	}
	if r := row(before); r.Status != scheduleFailed || r.FailureReason != "external_shared" || r.Body == "" {
		t.Errorf("scheduled before sharing: %s %q", r.Status, r.FailureReason)
	}
	for name, id := range map[string]string{"after": after, "reviewed": reviewed} {
		if r := row(id); r.Status != scheduleSent {
			t.Errorf("scheduled %s sharing: %s %q", name, r.Status, r.FailureReason)
		}
	}
	_, page, _ := req(t, s, "GET", "/api/external/messages", nil, guestC)
	for _, body := range externalBodies(page) {
		if body == "Written for members" {
			t.Error("the guest reads a message written before anyone outside was invited")
		}
	}
}
