package platform

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// Connect 2.0 T016: signed replay cursors, batch source resolution, and the
// definitive snapshot-required answer for expired, gapped or out-of-scope
// cursors.

func replayRoot(cid, id string) string {
	return "/api/companies/" + cid + "/conversations/" + id
}

// snapshotCursor reads the newest message page and returns its events cursor.
func snapshotCursor(t *testing.T, s *Server, c *http.Cookie, cid, id string) string {
	t.Helper()
	st, b, w := req(t, s, "GET", replayRoot(cid, id)+"/messages", nil, c)
	if st != 200 {
		t.Fatalf("messages %d %s", st, w.Body.String())
	}
	cursor, _ := b["eventsCursor"].(string)
	if cursor == "" {
		t.Fatal("snapshot did not return an events cursor")
	}
	return cursor
}

// expectSnapshotRequired asserts a definitive 409 refetch_required with the
// given reason and no replay data.
func expectSnapshotRequired(t *testing.T, st int, b map[string]any, reason string) {
	t.Helper()
	e, _ := b["error"].(map[string]any)
	if st != 409 || e == nil || e["code"] != "refetch_required" || e["reason"] != reason || e["snapshotRequired"] != true {
		t.Fatalf("want 409 refetch_required/%s, got %d %v", reason, st, b)
	}
	if b["events"] != nil || b["messages"] != nil || b["cursor"] != nil {
		t.Fatalf("a rejected cursor returned data: %v", b)
	}
}

func decodeReplayClaims(t *testing.T, raw string) replayCursorClaims {
	t.Helper()
	parts := strings.Split(raw, ".")
	if len(parts) != 3 || parts[0] != replayCursorPrefix {
		t.Fatalf("cursor is not in the signed format: %q", raw)
	}
	b, e := base64.RawURLEncoding.DecodeString(parts[1])
	if e != nil {
		t.Fatal(e)
	}
	var c replayCursorClaims
	if e := json.Unmarshal(b, &c); e != nil {
		t.Fatal(e)
	}
	return c
}

func TestReplayCursorIsSignedAndRejectsTampering(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	sendMessage(t, s, mc, cid, id, "one", "First")
	cursor := snapshotCursor(t, s, c, cid, id)
	claims := decodeReplayClaims(t, cursor)
	if claims.Company != cid || claims.User != owner || claims.Conversation != id || claims.Kind != "events" || claims.Session == "" || claims.Issued == 0 {
		t.Fatalf("claims are not bound to the caller: %+v", claims)
	}
	if strings.Contains(cursor, "token") || strings.Contains(string(mustJSON(claims)), c.Value) {
		t.Fatal("cursor exposes the session token")
	}
	// A valid cursor replays.
	st, b, _ := req(t, s, "GET", replayRoot(cid, id)+"/sync?cursor="+url.QueryEscape(cursor), nil, c)
	if st != 200 {
		t.Fatalf("valid cursor %d %v", st, b)
	}
	// Moving the position (or any claim) without the key breaks the signature.
	claims.Position = 0
	parts := strings.Split(cursor, ".")
	forged := parts[0] + "." + base64.RawURLEncoding.EncodeToString(mustJSON(claims)) + "." + parts[2]
	st, b, _ = req(t, s, "GET", replayRoot(cid, id)+"/sync?cursor="+url.QueryEscape(forged), nil, c)
	expectSnapshotRequired(t, st, b, "cursor_invalid")
	// The pre-T016 unsigned format (base64 JSON) is no longer accepted.
	legacy, _ := json.Marshal(map[string]any{"c": cid, "u": owner, "v": id, "e": 1, "p": 1, "a": 0, "k": "events"})
	st, b, _ = req(t, s, "GET", replayRoot(cid, id)+"/sync?cursor="+base64.RawURLEncoding.EncodeToString(legacy), nil, c)
	expectSnapshotRequired(t, st, b, "cursor_invalid")
	// Malformed and oversize values stay 422 (pre-T016 contract), with no data.
	for _, raw := range []string{"%%%", strings.Repeat("a", 5000)} {
		st, b, _ = req(t, s, "GET", replayRoot(cid, id)+"/sync?cursor="+url.QueryEscape(raw), nil, c)
		if st != 422 || b["events"] != nil {
			t.Fatalf("malformed cursor %d %v", st, b)
		}
	}
	st, b, _ = req(t, s, "GET", replayRoot(cid, id)+"/sync?cursor="+url.QueryEscape(replayCursorPrefix+".x.y"), nil, c)
	expectSnapshotRequired(t, st, b, "cursor_invalid")
	// A cursor signed with another server's key is rejected.
	foreign := &Server{}
	foreign.replayKey = deriveReplayKey([]byte(strings.Repeat("k", 32)))
	st, b, _ = req(t, s, "GET", replayRoot(cid, id)+"/sync?cursor="+url.QueryEscape(foreign.signReplayCursor(decodeReplayClaims(t, cursor))), nil, c)
	expectSnapshotRequired(t, st, b, "cursor_invalid")
}

func mustJSON(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}

func TestReplayCursorBoundToUserSessionAndKind(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	sendMessage(t, s, mc, cid, id, "one", "First")
	cursor := snapshotCursor(t, s, c, cid, id)
	// Another member of the same room cannot use the owner's cursor.
	st, b, _ := req(t, s, "GET", replayRoot(cid, id)+"/sync?cursor="+url.QueryEscape(cursor), nil, mc)
	expectSnapshotRequired(t, st, b, "cursor_scope")
	// The same user on another session (device) cannot either.
	second := login(t, s, "founder@example.com")
	st, b, _ = req(t, s, "GET", replayRoot(cid, id)+"/sync?cursor="+url.QueryEscape(cursor), nil, second)
	expectSnapshotRequired(t, st, b, "cursor_session")
	// An events cursor is not a message-page cursor, nor valid in another room.
	st, b, _ = req(t, s, "GET", replayRoot(cid, id)+"/messages?cursor="+url.QueryEscape(cursor), nil, c)
	expectSnapshotRequired(t, st, b, "cursor_scope")
	other := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	st, b, _ = req(t, s, "GET", replayRoot(cid, other)+"/sync?cursor="+url.QueryEscape(cursor), nil, c)
	expectSnapshotRequired(t, st, b, "cursor_scope")
	// A cursor claiming another company (e.g. reused after a company switch).
	claims := decodeReplayClaims(t, cursor)
	claims.Company = "company_other"
	st, b, _ = req(t, s, "GET", replayRoot(cid, id)+"/sync?cursor="+url.QueryEscape(s.signReplayCursor(claims)), nil, c)
	expectSnapshotRequired(t, st, b, "cursor_scope")
	// After logout the session is gone: 401, no data.
	st, _, _ = req(t, s, "POST", "/api/auth/logout", nil, second)
	if st != 200 && st != 204 {
		t.Fatal("logout", st)
	}
	st, b, _ = req(t, s, "GET", replayRoot(cid, id)+"/sync?cursor="+url.QueryEscape(cursor), nil, second)
	if st != 401 || b["events"] != nil {
		t.Fatalf("logged-out session %d %v", st, b)
	}
}

func setMembership(t *testing.T, s *Server, c *http.Cookie, cid, id, user string, active bool) {
	t.Helper()
	st, meta, _ := req(t, s, "GET", replayRoot(cid, id), nil, c)
	if st != 200 {
		t.Fatal("metadata", st)
	}
	version := meta["conversation"].(map[string]any)["version"]
	st, b, _ := req(t, s, "POST", replayRoot(cid, id)+"/members", map[string]any{"userId": user, "role": "member", "active": active, "expectedVersion": version}, c)
	if st != 200 {
		t.Fatalf("membership %d %v", st, b)
	}
}

func TestReplayCursorRejectedAfterRejoinAccessEpochAndPolicyChange(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	sendMessage(t, s, c, cid, id, "one", "Before removal")
	memberCursor := snapshotCursor(t, s, mc, cid, id)
	// Removed while disconnected: the room is no longer readable at all.
	setMembership(t, s, c, cid, id, uid, false)
	st, b, _ := req(t, s, "GET", replayRoot(cid, id)+"/sync?cursor="+url.QueryEscape(memberCursor), nil, mc)
	if st != 404 || b["events"] != nil {
		t.Fatalf("removed member replay %d %v", st, b)
	}
	sendMessage(t, s, c, cid, id, "two", "While away")
	// Rejoined: a new room epoch and history window; the old cursor never
	// resumes into the gap.
	setMembership(t, s, c, cid, id, uid, true)
	st, b, _ = req(t, s, "GET", replayRoot(cid, id)+"/sync?cursor="+url.QueryEscape(memberCursor), nil, mc)
	expectSnapshotRequired(t, st, b, "membership_changed")
	// The fresh snapshot does not include history from before the rejoin.
	st, b, _ = req(t, s, "GET", replayRoot(cid, id)+"/messages", nil, mc)
	if st != 200 || len(b["messages"].([]any)) != 0 {
		t.Fatalf("rejoined snapshot leaked old history %d %v", st, b)
	}
	// Company access epoch bump (role change, departure/return).
	cursor := snapshotCursor(t, s, c, cid, id)
	if e := s.db.Model(&Membership{}).Where("company_id = ? AND user_id = ?", cid, owner).Update("access_epoch", gorm.Expr("access_epoch + 1")).Error; e != nil {
		t.Fatal(e)
	}
	st, b, _ = req(t, s, "GET", replayRoot(cid, id)+"/sync?cursor="+url.QueryEscape(cursor), nil, c)
	expectSnapshotRequired(t, st, b, "access_changed")
	// Room policy or history window changes (conversation version).
	cursor = snapshotCursor(t, s, c, cid, id)
	third := addPerson(t, s, c, cid, "third@example.com", "member")
	setMembership(t, s, c, cid, id, third, true)
	st, b, _ = req(t, s, "GET", replayRoot(cid, id)+"/sync?cursor="+url.QueryEscape(cursor), nil, c)
	expectSnapshotRequired(t, st, b, "policy_changed")
}

func TestReplayCursorExpiryAndGaps(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	sendMessage(t, s, mc, cid, id, "one", "First")
	cursor := snapshotCursor(t, s, c, cid, id)
	claims := decodeReplayClaims(t, cursor)
	sync := func(claims replayCursorClaims) (int, map[string]any) {
		st, b, _ := req(t, s, "GET", replayRoot(cid, id)+"/sync?cursor="+url.QueryEscape(s.signReplayCursor(claims)), nil, c)
		return st, b
	}
	expired := claims
	expired.Issued = time.Now().Add(-s.replayTTL() - time.Minute).Unix()
	st, b := sync(expired)
	expectSnapshotRequired(t, st, b, "cursor_expired")
	future := claims
	future.Issued = time.Now().Add(time.Hour).Unix()
	st, b = sync(future)
	expectSnapshotRequired(t, st, b, "cursor_expired")
	// A position beyond the room's head (e.g. after a database restore) is an
	// unknown gap.
	ahead := claims
	ahead.Position = claims.Position + 50
	st, b = sync(ahead)
	expectSnapshotRequired(t, st, b, "history_gap")
	negative := claims
	negative.Position = -1
	st, b = sync(negative)
	expectSnapshotRequired(t, st, b, "cursor_invalid")
	// Too far behind: a snapshot is cheaper than replaying the gap.
	if e := s.db.Model(&Conversation{}).Where("id = ?", id).Update("next_event", claims.Position+replayMaxEvents+1).Error; e != nil {
		t.Fatal(e)
	}
	st, b = sync(claims)
	expectSnapshotRequired(t, st, b, "replay_window_exceeded")
	// Message-page cursors expire the same way.
	st, page, _ := req(t, s, "GET", replayRoot(cid, id)+"/messages", nil, c)
	if st != 200 {
		t.Fatal(st)
	}
	older := decodeReplayClaims(t, page["cursor"].(string))
	older.Issued = expired.Issued
	st, b, _ = req(t, s, "GET", replayRoot(cid, id)+"/messages?cursor="+url.QueryEscape(s.signReplayCursor(older)), nil, c)
	expectSnapshotRequired(t, st, b, "cursor_expired")
}

// replayState is a minimal client model mirroring shared supersedes(): merge
// by ID and revision; a tombstone always beats a live row and is never
// resurrected.
type replayState map[string]map[string]any

func (r replayState) merge(rows []any) {
	for _, raw := range rows {
		m := raw.(map[string]any)
		id := m["id"].(string)
		prior, ok := r[id]
		newer := ok && m["revision"].(float64) >= prior["revision"].(float64)
		switch {
		case !ok:
			r[id] = m
		case prior["removed"] == true:
			if m["removed"] == true && newer {
				r[id] = m
			}
		case m["removed"] == true || newer:
			r[id] = m
		}
	}
}

func replayAll(t *testing.T, s *Server, c *http.Cookie, cid, id, cursor string, state replayState) (string, int) {
	t.Helper()
	pages := 0
	for {
		st, b, w := req(t, s, "GET", replayRoot(cid, id)+"/sync?include=messages&cursor="+url.QueryEscape(cursor), nil, c)
		if st != 200 {
			t.Fatalf("replay %d %s", st, w.Body.String())
		}
		pages++
		events := b["events"].([]any)
		messages, _ := b["messages"].([]any)
		referenced := map[string]bool{}
		for _, raw := range events {
			e := raw.(map[string]any)
			if in(e["kind"].(string), replaySourceKinds...) && e["messageId"] != "" {
				referenced[e["messageId"].(string)] = true
			}
		}
		for _, raw := range messages {
			delete(referenced, raw.(map[string]any)["id"].(string))
		}
		if len(referenced) > 0 {
			t.Fatalf("replay page did not resolve every changed source: %v", referenced)
		}
		state.merge(messages)
		cursor = b["cursor"].(string)
		if b["hasMore"] != true {
			return cursor, pages
		}
		if pages > 20 {
			t.Fatal("replay did not converge")
		}
	}
}

func canonicalMessages(t *testing.T, s *Server, c *http.Cookie, cid, id string) replayState {
	t.Helper()
	out := replayState{}
	cursor := ""
	for {
		path := replayRoot(cid, id) + "/messages"
		if cursor != "" {
			path += "?cursor=" + url.QueryEscape(cursor)
		}
		st, b, w := req(t, s, "GET", path, nil, c)
		if st != 200 {
			t.Fatalf("canonical %d %s", st, w.Body.String())
		}
		for _, raw := range b["messages"].([]any) {
			m := raw.(map[string]any)
			out[m["id"].(string)] = m
		}
		cursor = b["cursor"].(string)
		if b["hasMore"] != true {
			return out
		}
	}
}

// QA-016-01: disconnect after seq 20, edit/delete/send to seq 140, resume.
func TestReplayConvergesAfterDisconnectQA01601(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	ids := map[int64]string{}
	for i := 1; i <= 20; i++ {
		m := sendMessage(t, s, mc, cid, id, fmt.Sprint("k", i), fmt.Sprint("message ", i))
		ids[int64(m["sequence"].(float64))] = m["id"].(string)
	}
	// Owner's client state at disconnect.
	st, head, _ := req(t, s, "GET", replayRoot(cid, id)+"/messages", nil, c)
	if st != 200 {
		t.Fatal(st)
	}
	state := replayState{}
	state.merge(head["messages"].([]any))
	cursor := head["eventsCursor"].(string)
	patch := func(seq int64, body map[string]any) {
		st, b, _ := req(t, s, "PATCH", replayRoot(cid, id)+"/messages/"+ids[seq], body, mc)
		if st != 200 {
			t.Fatalf("patch %d: %d %v", seq, st, b)
		}
	}
	for i := 21; i <= 140; i++ {
		m := sendMessage(t, s, mc, cid, id, fmt.Sprint("k", i), fmt.Sprint("message ", i))
		ids[int64(m["sequence"].(float64))] = m["id"].(string)
		switch i {
		case 40:
			patch(5, map[string]any{"expectedRevision": 1, "body": "edited five"})
		case 60:
			patch(5, map[string]any{"expectedRevision": 2, "body": "edited five again"})
		case 80:
			patch(7, map[string]any{"expectedRevision": 1, "removed": true})
		case 100:
			patch(30, map[string]any{"expectedRevision": 1, "body": "edited thirty"})
		case 120:
			patch(30, map[string]any{"expectedRevision": 2, "removed": true})
		}
	}
	_, pages := replayAll(t, s, c, cid, id, cursor, state)
	if pages < 2 {
		t.Fatalf("expected a multi-page replay, got %d", pages)
	}
	canonical := canonicalMessages(t, s, c, cid, id)
	if len(canonical) != 140 || len(state) != 140 {
		t.Fatalf("replayed %d, canonical %d", len(state), len(canonical))
	}
	for id, want := range canonical {
		got := state[id]
		if got == nil || got["revision"] != want["revision"] || got["removed"] != want["removed"] || got["body"] != want["body"] {
			t.Fatalf("message %s diverged: replay %v canonical %v", id, got, want)
		}
	}
	if state[ids[7]]["removed"] != true || state[ids[7]]["body"] != "" || state[ids[30]]["removed"] != true || state[ids[5]]["body"] != "edited five again" {
		t.Fatal("tombstones or revisions did not converge")
	}
	// Replaying the same pages again is idempotent.
	again := replayState{}
	for k, v := range state {
		again[k] = v
	}
	replayAll(t, s, c, cid, id, cursor, again)
	if fmt.Sprint(again) != fmt.Sprint(state) {
		t.Fatal("replay is not idempotent")
	}
}

func TestReplaySourcesRespectHistoryWindow(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	third := addPerson(t, s, c, cid, "late@example.com", "member")
	lc := login(t, s, "late@example.com")
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	first := sendMessage(t, s, mc, cid, id, "first", "Before the late member was added")
	// T002.01: a new group member reads the group's full history.
	setMembership(t, s, c, cid, id, third, true)
	st, b, _ := req(t, s, "GET", replayRoot(cid, id)+"/messages", nil, lc)
	if st != 200 || len(b["messages"].([]any)) != 1 || b["messages"].([]any)[0].(map[string]any)["id"] != first["id"] {
		t.Fatalf("new group member does not read the full history: %d %v", st, b)
	}
	// Removed, then re-added: the rejoin starts a new window, so what was
	// posted while the member was out stays hidden.
	setMembership(t, s, c, cid, id, third, false)
	early := sendMessage(t, s, mc, cid, id, "early", "While the late member was out")
	setMembership(t, s, c, cid, id, third, true)
	cursor := snapshotCursor(t, s, lc, cid, id)
	// An edit and a reply to history before the window produce events, but
	// replay must not reveal the old message.
	st, b, _ = req(t, s, "PATCH", replayRoot(cid, id)+"/messages/"+early["id"].(string), map[string]any{"expectedRevision": 1, "body": "Edited before window"}, mc)
	if st != 200 {
		t.Fatal(st, b)
	}
	sendMessage(t, s, mc, cid, id, "late", "After join")
	st, b, _ = req(t, s, "GET", replayRoot(cid, id)+"/sync?include=messages&cursor="+url.QueryEscape(cursor), nil, lc)
	if st != 200 {
		t.Fatal(st, b)
	}
	for _, raw := range b["messages"].([]any) {
		if raw.(map[string]any)["id"] == early["id"] {
			t.Fatal("replay resolved a source before the history window")
		}
	}
	for _, raw := range b["events"].([]any) {
		if raw.(map[string]any)["messageId"] == early["id"] {
			t.Fatal("replay leaked an event before the history window")
		}
	}
	if len(b["messages"].([]any)) != 1 {
		t.Fatalf("want only the post-join message, got %v", b["messages"])
	}
}

func TestReplaySourceResolutionIsBatched(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	root := sendMessage(t, s, mc, cid, id, "root", "Root")
	measure := func(n int, prefix string) int {
		cursor := snapshotCursor(t, s, c, cid, id)
		for i := 0; i < n; i++ {
			st, b, _ := req(t, s, "POST", replayRoot(cid, id)+"/messages", map[string]any{"clientMessageId": fmt.Sprint(prefix, i), "body": fmt.Sprint("reply ", i), "replyToId": root["id"]}, mc)
			if st != 200 {
				t.Fatal(st, b)
			}
		}
		var metric RequestMetric
		s.opts.MetricSink = func(m RequestMetric) { metric = m }
		st, b, _ := req(t, s, "GET", replayRoot(cid, id)+"/sync?include=messages&cursor="+url.QueryEscape(cursor), nil, c)
		s.opts.MetricSink = nil
		if st != 200 || len(b["messages"].([]any)) != n {
			t.Fatalf("sources %d %d", st, len(b["messages"].([]any)))
		}
		for _, raw := range b["messages"].([]any) {
			if raw.(map[string]any)["replyToId"] != root["id"] {
				t.Fatal("reply projection lost its visible parent")
			}
		}
		return metric.Queries
	}
	small, large := measure(2, "a"), measure(90, "b")
	t.Logf("replay page queries: %d with 2 sources, %d with 90 sources", small, large)
	if large > small+2 || large > 25 {
		t.Fatalf("source resolution is not batched: %d queries for 2 sources, %d for 90", small, large)
	}
	// The snapshot page is batched too.
	var metric RequestMetric
	s.opts.MetricSink = func(m RequestMetric) { metric = m }
	st, _, _ := req(t, s, "GET", replayRoot(cid, id)+"/messages", nil, c)
	s.opts.MetricSink = nil
	if st != 200 || metric.Queries > 25 {
		t.Fatalf("message page used %d queries", metric.Queries)
	}
}

func TestReplayBatchEndpoint(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	a := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	b := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	private := newConversation(t, s, mc, cid, []string{uid}, "group")
	ca, cb := snapshotCursor(t, s, c, cid, a), snapshotCursor(t, s, c, cid, b)
	sendMessage(t, s, mc, cid, a, "a1", "Room A")
	sendMessage(t, s, mc, cid, b, "b1", "Room B")
	sendMessage(t, s, mc, cid, private, "p1", "Private")
	path := "/api/companies/" + cid + "/connect/v2/sync/batch"
	st, body, w := req(t, s, "POST", path, map[string]any{"include": "messages", "rooms": []map[string]any{
		{"id": a, "cursor": ca},
		{"id": b, "cursor": cb},
		{"id": private, "cursor": ca},
		{"id": a, "cursor": cb},
		{"id": b},
	}}, c)
	if st != 200 {
		t.Fatalf("batch %d %s", st, w.Body.String())
	}
	rooms := body["rooms"].([]any)
	if len(rooms) != 5 {
		t.Fatalf("rooms %v", rooms)
	}
	for i, want := range []string{a, b} {
		r := rooms[i].(map[string]any)
		if r["id"] != want || r["error"] != nil || len(r["events"].([]any)) != 1 || len(r["messages"].([]any)) != 1 || r["cursor"] == "" {
			t.Fatalf("room %d %v", i, r)
		}
	}
	denied := rooms[2].(map[string]any)
	if denied["error"].(map[string]any)["code"] != "not_found" || denied["events"] != nil || denied["messages"] != nil {
		t.Fatalf("private room leaked through batch %v", denied)
	}
	wrong := rooms[3].(map[string]any)
	if e := wrong["error"].(map[string]any); e["code"] != "refetch_required" || e["reason"] != "cursor_scope" || wrong["events"] != nil {
		t.Fatalf("cursor for another room %v", wrong)
	}
	empty := rooms[4].(map[string]any)
	if e := empty["error"].(map[string]any); e["code"] != "refetch_required" || e["reason"] != "cursor_missing" {
		t.Fatalf("missing cursor %v", empty)
	}
	// Review fix 4: a room of another company, even one the caller belongs to
	// there and with that company's own valid cursor, answers not_found on
	// this company's path and leaks nothing.
	st, other, w := req(t, s, "POST", "/api/companies", map[string]any{"name": "Other tenant", "slug": "other-replay", "timezone": "UTC", "color": "#6366F1"}, c)
	if st != 200 {
		t.Fatalf("other company %d %s", st, w.Body.String())
	}
	ocid := other["id"].(string)
	foreign := newConversation(t, s, c, ocid, []string{owner}, "group")
	fc := snapshotCursor(t, s, c, ocid, foreign)
	sendMessage(t, s, c, ocid, foreign, "f1", "Foreign tenant secret")
	st, body, w = req(t, s, "POST", path, map[string]any{"include": "messages", "rooms": []map[string]any{
		{"id": foreign, "cursor": fc},
		{"id": foreign, "cursor": ca},
	}}, c)
	if st != 200 {
		t.Fatalf("foreign batch %d %s", st, w.Body.String())
	}
	for i, raw := range body["rooms"].([]any) {
		r := raw.(map[string]any)
		e, _ := r["error"].(map[string]any)
		if e == nil || e["code"] != "not_found" || r["events"] != nil || r["messages"] != nil || r["cursor"] != nil {
			t.Fatalf("foreign room %d leaked through batch %v", i, r)
		}
	}
	if strings.Contains(w.Body.String(), "Foreign tenant secret") || strings.Contains(w.Body.String(), "Private coordination\"") {
		t.Fatalf("foreign room content leaked: %s", w.Body.String())
	}
	// Bounded: too many rooms is rejected outright.
	many := []map[string]any{}
	for i := 0; i <= replayBatchRooms; i++ {
		many = append(many, map[string]any{"id": fmt.Sprint("room", i), "cursor": ca})
	}
	st, _, _ = req(t, s, "POST", path, map[string]any{"rooms": many}, c)
	if st != 422 {
		t.Fatal("unbounded batch accepted", st)
	}
	st, _, _ = req(t, s, "POST", path, map[string]any{"rooms": []map[string]any{{"id": a, "cursor": ca}}}, nil)
	if st != 401 {
		t.Fatal("unauthenticated batch", st)
	}
}

// Review fix 1(a)/5: without a configured replay key, a multi-replica or
// production server refuses to start instead of signing with a per-process
// key that every other replica rejects.
func TestReplayKeyRequiredForBrokerOrProduction(t *testing.T) {
	db := testDatabase(t)
	key := []byte(strings.Repeat("r", 32))
	for _, tc := range []struct {
		name string
		opts Options
		fail bool
	}{
		{"dev single node", Options{}, false},
		{"redis broker", Options{Realtime: RealtimeOptions{Broker: realtimeBrokerRedis, RedisAddr: "127.0.0.1:1"}}, true},
		{"redis publishing", Options{Realtime: RealtimeOptions{RedisAddr: "127.0.0.1:1"}}, true},
		{"production", Options{Production: true}, true},
		{"production with replay key", Options{Production: true, ReplayCursorKey: key}, false},
		{"production with mfa key", Options{Production: true, MFAEncryptionKey: key}, false},
		{"short replay key", Options{ReplayCursorKey: key[:16]}, true},
	} {
		s, e := New(db, tc.opts)
		if tc.fail {
			if e == nil || !strings.Contains(e.Error(), "CONNECT_REPLAY_CURSOR_KEY") || !strings.Contains(e.Error(), "64 hexadecimal characters") {
				t.Fatalf("%s: want a startup error naming the key, got %v", tc.name, e)
			}
			continue
		}
		if e != nil || len(s.replayKey) == 0 {
			t.Fatalf("%s: %v", tc.name, e)
		}
		_ = s.realtime.drain(t.Context())
	}
}

func TestReplayKeyEnvironmentValidation(t *testing.T) {
	for _, raw := range []string{"replace-with-64-hex-characters", "abcd", strings.Repeat("z", 64)} {
		t.Setenv("CONNECT_REPLAY_CURSOR_KEY", raw)
		var o Options
		e := configureReplayCursor(&o)
		if e == nil || !strings.Contains(e.Error(), "CONNECT_REPLAY_CURSOR_KEY") || !strings.Contains(e.Error(), "64 hexadecimal characters") {
			t.Fatalf("%q: want a clear error, got %v", raw, e)
		}
	}
	t.Setenv("CONNECT_REPLAY_CURSOR_KEY", strings.Repeat("ab", 32))
	var o Options
	if e := configureReplayCursor(&o); e != nil || len(o.ReplayCursorKey) != 32 {
		t.Fatal(e, len(o.ReplayCursorKey))
	}
}
