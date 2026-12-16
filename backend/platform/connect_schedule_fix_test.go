package platform

import (
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T027 fix round 1: the edit/dispatch mention race, backoff, edit reset,
// verdict mapping, purge, the pending cap, the cross-room list and the
// forwarded-from projection after the reader loses the source.

// An edit that commits between dispatch's unlocked read and its locked
// re-read changes the mentions: dispatch must not fail the row on a stale
// lock set, nor spend an attempt; the next run sends the edited message.
func TestScheduledDispatchRechecksMentionsAfterAConcurrentEdit(t *testing.T) {
	f := newScheduleFixture(t)
	row := f.schedule(f.aliceC, f.room, "race-mention", "Ping later", 10*time.Minute, "UTC")
	id := row["id"].(string)
	at := f.row(id).SendAt
	fired := 0
	scheduledDispatchHook = func(tx *gorm.DB, target string) {
		if target != id || fired > 0 {
			return
		}
		fired++
		// The edit committed first: new mention, new version.
		current := ConnectScheduledMessage{}
		if e := tx.First(&current, "id = ?", id).Error; e != nil {
			t.Error(e)
			return
		}
		if e := tx.Model(&ConnectScheduledMessage{}).Where("id = ?", id).Select("mention_ids", "version").Updates(&ConnectScheduledMessage{MentionIDs: []string{f.bob}, Version: current.Version + 1}).Error; e != nil {
			t.Error(e)
		}
	}
	t.Cleanup(func() { scheduledDispatchHook = nil })
	if n := f.run(at); n != 0 || fired != 1 {
		t.Fatalf("first run posted %d (hook %d)", n, fired)
	}
	mid := f.row(id)
	if mid.Status != scheduleScheduled || mid.FailureReason != "" || mid.Attempts != 0 || mid.LeaseToken != "" || mid.LeaseUntil != nil {
		t.Fatalf("after the raced run %+v", mid)
	}
	if n := f.run(at.Add(time.Second)); n != 1 {
		t.Fatalf("second run posted %d", n)
	}
	final := f.row(id)
	var message Message
	if e := f.s.db.First(&message, "id = ?", final.MessageID).Error; e != nil {
		t.Fatal(e)
	}
	if final.Status != scheduleSent || len(message.MentionIDs) != 1 || message.MentionIDs[0] != f.bob || f.messagesWith(f.room, "Ping later") != 1 {
		t.Fatalf("final %+v message %+v", final, message)
	}
}

// A transient failure backs off: the row is not claimed before lease_until,
// and is claimed after it. An edit clears the backoff and the attempts.
func TestScheduledRetryBacksOffAndEditResetsIt(t *testing.T) {
	f := newScheduleFixture(t)
	row := f.schedule(f.aliceC, f.room, "backoff", "Backoff", 10*time.Minute, "UTC")
	id := row["id"].(string)
	at := f.row(id).SendAt
	f.s.db.Model(&ConnectScheduledMessage{}).Where("id = ?", id).Updates(map[string]any{"lease_token": "lease_b", "attempts": 3})
	if e := f.s.retryScheduledMessage(t.Context(), id, "lease_b", errTransientForTest, at); e == nil {
		t.Fatal("retry swallowed the failure")
	}
	backed := f.row(id)
	if backed.Status != scheduleScheduled || backed.LeaseToken != "" || backed.LeaseUntil == nil || !backed.LeaseUntil.After(at) || backed.LeaseUntil.After(at.Add(10*time.Minute+time.Second)) || backed.LastError == "" {
		t.Fatalf("backoff %+v", backed)
	}
	if n := f.run(at); n != 0 || f.row(id).Attempts != 3 {
		t.Fatal("claimed during backoff")
	}
	// Editing the text starts afresh: no backoff, no attempts.
	financeOK(t, f.s, "PATCH", f.root()+"/conversations/"+f.room+"/scheduled-messages/"+id, map[string]any{"expectedVersion": backed.Version, "body": "Backoff edited"}, f.aliceC)
	edited := f.row(id)
	if edited.LeaseUntil != nil || edited.Attempts != 0 || edited.LastError != "" {
		t.Fatalf("edit kept the backoff %+v", edited)
	}
	if n := f.run(at); n != 1 || f.messagesWith(f.room, "Backoff edited") != 1 {
		t.Fatal("edited schedule not sent on time")
	}
}

type transientForTest struct{}

func (transientForTest) Error() string { return "connection reset" }

var errTransientForTest error = transientForTest{}

func TestScheduledDispatchVerdictMapping(t *testing.T) {
	cases := []struct {
		e    error
		want string
	}{
		{invalid("Mention only current conversation participants."), scheduleReasonMention},
		{invalid("Mention recipients must be unique."), scheduleReasonMention},
		{invalid("Message text is too long."), scheduleReasonRejected},
		{&apiError{Status: 429, Code: "mention_rate", Message: "rate"}, ""},
		{denied(), scheduleReasonNotAllowed},
		{&apiError{Status: 403, Code: "room_banned", Message: "banned"}, scheduleReasonNotAllowed},
		{missing(), scheduleReasonReply},
		{conflict(), scheduleReasonConflict},
		{errTransientForTest, ""},
	}
	for _, c := range cases {
		got := ""
		if v := dispatchVerdict(c.e); v != nil {
			got = v.reason
		}
		if got != c.want {
			t.Errorf("%v: %q, want %q", c.e, got, c.want)
		}
	}
}

// Finished rows go after 30 days, or after the message retention period
// when that is shorter; pending rows stay.
func TestScheduledPurgeHonoursRetention(t *testing.T) {
	f := newScheduleFixture(t)
	now := time.Now().UTC()
	add := func(key, status string, finishedAgo time.Duration) string {
		row := f.schedule(f.aliceC, f.room, key, "Purge "+key, 10*time.Minute, "UTC")
		id := row["id"].(string)
		if status != scheduleScheduled {
			done := now.Add(-finishedAgo)
			f.s.db.Model(&ConnectScheduledMessage{}).Where("id = ?", id).Updates(map[string]any{"status": status, "finished_at": done})
		}
		return id
	}
	old := add("old", scheduleFailed, 31*24*time.Hour)
	recent := add("recent", scheduleFailed, 8*24*time.Hour)
	fresh := add("fresh", scheduleCancelled, 2*24*time.Hour)
	pending := add("pending", scheduleScheduled, 0)
	exists := func(id string) bool {
		var n int64
		f.s.db.Model(&ConnectScheduledMessage{}).Where("id = ?", id).Count(&n)
		return n == 1
	}
	if _, e := f.s.RunScheduledMessagePurge(t.Context(), now); e != nil {
		t.Fatal(e)
	}
	if exists(old) || !exists(recent) || !exists(fresh) || !exists(pending) {
		t.Fatal("30-day purge removed the wrong rows")
	}
	f.s.opts.MessageRetentionDays = 7
	if _, e := f.s.RunScheduledMessagePurge(t.Context(), now); e != nil {
		t.Fatal(e)
	}
	if exists(recent) || !exists(fresh) || !exists(pending) {
		t.Fatal("a shorter message retention did not cap the failed row")
	}
}

func TestScheduledPendingCap(t *testing.T) {
	f := newScheduleFixture(t)
	at := time.Now().UTC().Add(time.Hour)
	rows := make([]ConnectScheduledMessage, 0, scheduledMaxPending)
	for i := 0; i < scheduledMaxPending; i++ {
		rows = append(rows, ConnectScheduledMessage{ID: newID("sch"), CompanyID: f.cid, ConversationID: f.room, SenderID: f.alice, ClientMessageID: newID("cap"), Body: "Cap", MentionIDs: []string{}, SendAt: at, TimeZone: "UTC", LocalTime: at.Format("2006-01-02T15:04"), Status: scheduleScheduled, Version: 1, CreatedAt: at, UpdatedAt: at})
	}
	if e := f.s.db.CreateInBatches(rows, 50).Error; e != nil {
		t.Fatal(e)
	}
	path := f.root() + "/conversations/" + f.room + "/scheduled-messages"
	later := localIn(t, time.Now().UTC().Add(3*time.Hour), "UTC")
	if st, _, w := req(t, f.s, "POST", path, map[string]any{"clientMessageId": "over", "body": "One too many", "localTime": later, "timeZone": "UTC"}, f.aliceC); st != 422 || !strings.Contains(w.Body.String(), "at most 100") {
		t.Fatalf("over the cap %d %s", st, w.Body.String())
	}
	// Another sender is not affected; cancelling one frees a place.
	financeOK(t, f.s, "POST", path, map[string]any{"clientMessageId": "bob", "body": "Bob's", "localTime": later, "timeZone": "UTC"}, f.bobC)
	financeOK(t, f.s, "POST", f.root()+"/connect/v2/scheduled-messages/"+rows[0].ID+"/cancel", map[string]any{"expectedVersion": 1}, f.aliceC)
	financeOK(t, f.s, "POST", path, map[string]any{"clientMessageId": "over", "body": "One too many", "localTime": later, "timeZone": "UTC"}, f.aliceC)
}

// The cross-room list returns only the caller's rows, marks rooms the
// caller can no longer open, and adds nothing of those rooms beyond the
// caller's own text; such a row can still be cancelled.
func TestScheduledListAcrossRooms(t *testing.T) {
	f := newScheduleFixture(t)
	other := newConversation(t, f.s, f.founderC, f.cid, []string{f.founder, f.alice}, "group")
	sendMessage(t, f.s, f.founderC, f.cid, other, "secret", "Founder secret after removal")
	kept := f.schedule(f.aliceC, f.room, "kept", "Kept room text", 10*time.Minute, "UTC")["id"].(string)
	lost := f.schedule(f.aliceC, other, "lost", "My own words", 10*time.Minute, "UTC")["id"].(string)
	f.schedule(f.bobC, f.room, "bobs", "Bob private", 10*time.Minute, "UTC")
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+other+"/members", map[string]any{"expectedVersion": conversationVersionOf(f.t, f.s, f.cid, other), "userId": f.alice, "role": "member", "active": false}, f.founderC)
	st, b, w := req(t, f.s, "GET", f.root()+"/connect/v2/scheduled-messages", nil, f.aliceC)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	raw := w.Body.String()
	if strings.Contains(raw, "Bob private") || strings.Contains(raw, "Founder secret") {
		t.Fatalf("list leaks: %s", raw)
	}
	seen := map[string]bool{}
	for _, item := range b["scheduledMessages"].([]any) {
		row := item.(map[string]any)
		seen[row["id"].(string)] = true
		switch row["id"] {
		case kept:
			if row["roomAccessible"] != true {
				t.Fatalf("kept %v", row)
			}
		case lost:
			if row["roomAccessible"] != false || row["body"] != "My own words" {
				t.Fatalf("lost %v", row)
			}
		}
		if _, ok := row["senderId"]; ok {
			t.Fatal("sender id exposed")
		}
	}
	if !seen[kept] || !seen[lost] || len(seen) != 2 {
		t.Fatalf("list %v", seen)
	}
	financeOK(t, f.s, "POST", f.root()+"/connect/v2/scheduled-messages/"+lost+"/cancel", map[string]any{"expectedVersion": 1}, f.aliceC)
	// Bob cannot see or cancel Alice's rows.
	if st, _, _ := req(t, f.s, "POST", f.root()+"/connect/v2/scheduled-messages/"+kept+"/cancel", map[string]any{"expectedVersion": 1}, f.bobC); st != 404 {
		t.Fatalf("Bob cancelled Alice's schedule: %d", st)
	}
}

// A reader who loses the source room after the forward sees the neutral
// reference from then on (the projection is per read, not stored).
func TestForwardReferenceFailsClosedAfterTheReaderLosesTheSource(t *testing.T) {
	f := newForwardFixture(t)
	st, b, w := f.forward(f.aliceC, f.dest, "fwd-lose", f.source, f.secret["id"].(string))
	if st != 200 {
		t.Fatal(st, w)
	}
	id := b["message"].(map[string]any)["id"].(string)
	if v, _ := f.readAs(f.aliceC, f.dest, id); v["forwardedFrom"].(map[string]any)["accessible"] != true {
		t.Fatal("forwarder lacks the link")
	}
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+f.source+"/members", map[string]any{"expectedVersion": conversationVersionOf(f.t, f.s, f.cid, f.source), "userId": f.alice, "role": "member", "active": false}, f.founderC)
	v, raw := f.readAs(f.aliceC, f.dest, id)
	ref := v["forwardedFrom"].(map[string]any)
	if ref["accessible"] != false || ref["conversationId"] != nil || ref["messageId"] != nil || ref["senderId"] != nil || strings.Contains(raw, f.source) {
		t.Fatalf("reference after removal %v", ref)
	}
}
