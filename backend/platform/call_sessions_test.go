package platform

import (
	"bytes"
	"context"
	"net/http"
	"os"
	"testing"
	"time"

	"gorm.io/gorm"
	"schach.local/workspace/backend/migrations"
)

// huddleFixture: Alice (owner), Bob (member) and Carol (member) share a room
// of the given kind; Eve is a company member outside it. Each person has one
// web device.
type huddleFixture struct {
	s                      *Server
	cid, conv, root        string
	alice, bob, carol, eve string
	aliceC, bobC, carolC   *http.Cookie
	eveC                   *http.Cookie
	aliceD, bobD, carolD   string
	eveD                   string
	lk                     *fakeLiveKit
	seq                    map[string]int64
	reservations           map[string]string
}

func newHuddleFixture(t *testing.T, kind string) *huddleFixture {
	t.Helper()
	s, c, cid, owner, uid, mc := conversationFixture(t)
	lk := newFakeLiveKit(t)
	configureTestLiveKit(s, lk.server.URL)
	f := &huddleFixture{s: s, cid: cid, root: "/api/companies/" + cid, alice: owner, bob: uid, aliceC: c, bobC: mc, lk: lk, seq: map[string]int64{}, reservations: map[string]string{}}
	members := []string{owner, uid}
	if kind != "dm" {
		f.carol = addPerson(t, s, c, cid, "carol@example.com", "member")
		f.carolC = login(t, s, "carol@example.com")
		members = append(members, f.carol)
	}
	f.eve = addPerson(t, s, c, cid, "eve@example.com", "member")
	f.eveC = login(t, s, "eve@example.com")
	f.conv = newConversation(t, s, c, cid, members, kind)
	f.aliceD = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Alice web"}, c)["id"].(string)
	f.bobD = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Bob phone", "pushProvider": "fcm", "pushToken": "bob-push"}, mc)["id"].(string)
	if f.carolC != nil {
		f.carolD = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Carol web"}, f.carolC)["id"].(string)
	}
	f.eveD = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Eve web"}, f.eveC)["id"].(string)
	return f
}

func (f *huddleFixture) huddlePath() string { return f.root + "/conversations/" + f.conv + "/huddle" }
func (f *huddleFixture) roomPath() string {
	return f.root + "/conversations/" + f.conv + "/voice-room"
}

// start ensures the room's session and returns its call.
func (f *huddleFixture) start(t *testing.T, c *http.Cookie, body map[string]any) (int, map[string]any) {
	t.Helper()
	if body == nil {
		body = map[string]any{}
	}
	st, b, _ := req(t, f.s, "POST", f.huddlePath(), body, c)
	return st, b
}

func (f *huddleFixture) mustStart(t *testing.T, c *http.Cookie) (string, bool) {
	t.Helper()
	st, b := f.start(t, c, nil)
	if st != 200 {
		t.Fatalf("start huddle %d %v", st, b)
	}
	return b["call"].(map[string]any)["id"].(string), b["created"] == true
}

// join answers and takes a token on the person's device (T028 path) and
// reports media, so the person is present.
func (f *huddleFixture) join(t *testing.T, call string, c *http.Cookie, device string) {
	t.Helper()
	st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+call+"/answer", map[string]any{"deviceId": device, "lifecycleReports": true}, c)
	if st != 200 {
		t.Fatalf("answer %d %v", st, b)
	}
	f.reservations[call+device] = b["participant"].(map[string]any)["reservationId"].(string)
	st, b, _ = req(t, f.s, "POST", f.root+"/calls/"+call+"/token", map[string]any{"deviceId": device, "lifecycleReports": true}, c)
	if st != 200 || b["token"] == "" {
		t.Fatalf("token %d %v", st, b)
	}
	f.report(t, call, c, device, "media_active")
}

func (f *huddleFixture) report(t *testing.T, call string, c *http.Cookie, device, event string) map[string]any {
	t.Helper()
	f.seq[call+device]++
	st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+call+"/participant", map[string]any{"deviceId": device, "reservationId": f.reservations[call+device], "seq": f.seq[call+device], "event": event, "reason": ""}, c)
	if st != 200 {
		t.Fatalf("report %s %d %v", event, st, b)
	}
	return b
}

func (f *huddleFixture) load(t *testing.T, id string) CommunicationCall {
	t.Helper()
	var call CommunicationCall
	if e := f.s.db.First(&call, "id=?", id).Error; e != nil {
		t.Fatal(e)
	}
	return call
}

// view is GET .../huddle for the cookie: status, the session (or nil) and
// the roster user ids.
func (f *huddleFixture) view(t *testing.T, c *http.Cookie) (int, map[string]any, []string) {
	t.Helper()
	st, b, _ := req(t, f.s, "GET", f.huddlePath(), nil, c)
	session, _ := b["session"].(map[string]any)
	users := []string{}
	if session != nil {
		for _, raw := range session["roster"].([]any) {
			users = append(users, raw.(map[string]any)["userId"].(string))
		}
	}
	return st, b, users
}

func (f *huddleFixture) eventCount(t *testing.T, kind, call string) int64 {
	t.Helper()
	var n int64
	q := f.s.db.Model(&CommunicationEvent{}).Where("conversation_id=? AND kind=?", f.conv, kind)
	if call != "" {
		q = q.Where("call_id=?", call)
	}
	q.Count(&n)
	return n
}

func incomingCount(t *testing.T, f *huddleFixture, c *http.Cookie) int {
	t.Helper()
	return len(financeOK(t, f.s, "GET", f.root+"/calls/incoming", nil, c)["calls"].([]any))
}

func sameUsers(got []string, want ...string) bool {
	if len(got) != len(want) {
		return false
	}
	seen := map[string]bool{}
	for _, g := range got {
		seen[g] = true
	}
	for _, w := range want {
		if !seen[w] {
			return false
		}
	}
	return true
}

// T034.02 / T034.03: a huddle rings nobody. Starting and joining it append
// only call_session_changed (room audience, control only): no call_started,
// no incoming call, no inbox row and no push. The roster and the occupied
// badge follow joins and leaves; the last leave ends the session.
func TestHuddleJoinLeaveRingsNobodyAndUpdatesRoster(t *testing.T) {
	f := newHuddleFixture(t, "group")
	call, created := f.mustStart(t, f.aliceC)
	if !created {
		t.Fatal("the first joiner must create the session")
	}
	c := f.load(t, call)
	if c.Mode != callModeHuddle || c.Phase != callPhaseConnecting || c.State != "active" || c.VoiceRoomID != "" || c.ThreadRootID != "" {
		t.Fatalf("huddle row %+v", c)
	}
	f.join(t, call, f.aliceC, f.aliceD)
	// Bob joins the same session (no second session, no ring).
	again, created := f.mustStart(t, f.bobC)
	if again != call || created {
		t.Fatalf("second joiner got %s created=%v, want %s", again, created, call)
	}
	f.join(t, call, f.bobC, f.bobD)
	for _, who := range []*http.Cookie{f.bobC, f.carolC} {
		if n := incomingCount(t, f, who); n != 0 {
			t.Fatalf("a huddle rang someone: %d incoming", n)
		}
	}
	if n := f.eventCount(t, eventCallStarted, ""); n != 0 {
		t.Fatalf("huddle appended %d call_started", n)
	}
	if n := f.eventCount(t, eventCallInvitationChanged, ""); n != 0 {
		t.Fatalf("huddle appended %d call_invitation_changed", n)
	}
	// start, Alice joins, Bob joins.
	if n := f.eventCount(t, eventCallSessionChanged, call); n != 3 {
		t.Fatalf("call_session_changed events %d, want 3", n)
	}
	var audience int64
	f.s.db.Table("communication_audiences ca").Joins("JOIN communication_events e ON e.id=ca.event_id").Where("e.kind=? AND e.call_id=?", eventCallSessionChanged, call).Count(&audience)
	if audience < 3*3 {
		t.Fatalf("call_session_changed must reach the whole room, got %d audience rows", audience)
	}
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	var inbox int64
	f.s.db.Table("communication_inboxes i").Joins("JOIN communication_events e ON e.id=i.event_id").Where("e.call_id=?", call).Count(&inbox)
	if inbox != 0 {
		t.Fatalf("a huddle produced %d inbox rows", inbox)
	}
	// Carol (not in the huddle) sees the roster and the occupied badge.
	st, b, users := f.view(t, f.carolC)
	session, _ := b["session"].(map[string]any)
	if st != 200 || session == nil || session["occupied"] != float64(2) || !sameUsers(users, f.alice, f.bob) || session["joined"] != false || b["canJoin"] != true {
		t.Fatalf("carol's view %d %v", st, b)
	}
	if _, b, _ := f.view(t, f.bobC); b["session"].(map[string]any)["joined"] != true {
		t.Fatal("bob must see himself joined")
	}
	// Other people's device and reservation ids never leave the server.
	if bytes.Contains(mustJSON(b), []byte(f.aliceD)) {
		t.Fatal("roster leaks another person's device id")
	}
	// Bob leaves: roster shrinks, session stays.
	f.report(t, call, f.bobC, f.bobD, "left")
	if _, _, users := f.view(t, f.carolC); !sameUsers(users, f.alice) {
		t.Fatalf("roster after bob left %v", users)
	}
	if f.load(t, call).State != "active" {
		t.Fatal("the session ended while alice is in it")
	}
	if n := f.eventCount(t, eventCallSessionChanged, call); n != 4 {
		t.Fatalf("leave must append call_session_changed, got %d", n)
	}
	// Alice leaves last: the session ends at once (T028 last leave).
	f.report(t, call, f.aliceC, f.aliceD, "left")
	c = f.load(t, call)
	if c.State != "ended" || c.Phase != callPhaseEnded || c.EndReason != "last_leave" {
		t.Fatalf("after the last leave %+v", c)
	}
	if n := f.eventCount(t, eventCallEnded, call); n != 1 {
		t.Fatalf("call_ended %d", n)
	}
	if _, b, _ := f.view(t, f.carolC); b["session"] != nil {
		t.Fatalf("an ended session is still shown: %v", b["session"])
	}
	// Rejoining later starts a new session.
	next, created := f.mustStart(t, f.carolC)
	if next == call || !created {
		t.Fatal("a new session must be allocated after the last leave")
	}
	if len(connectAudits(t, f.s, f.cid, "connect_huddle_started")) != 2 || len(connectAudits(t, f.s, f.cid, "connect_huddle_joined")) != 2 {
		t.Fatal("huddle start and join must be audited")
	}
}

// A DM huddle works the same way and also rings nobody; the optional thread
// message is posted only when asked for.
func TestHuddleInDMWithOptionalThreadMessage(t *testing.T) {
	f := newHuddleFixture(t, "dm")
	st, b := f.start(t, f.aliceC, map[string]any{"startThread": true, "kind": "video"})
	if st != 200 {
		t.Fatal(st, b)
	}
	call := b["call"].(map[string]any)
	if call["kind"] != "video" || call["threadRootId"] == nil || call["threadRootId"] == "" {
		t.Fatalf("dm huddle %v", call)
	}
	var m Message
	if e := f.s.db.First(&m, "id=?", call["threadRootId"]).Error; e != nil || m.ConversationID != f.conv || m.SenderID != f.alice {
		t.Fatalf("thread message %+v %v", m, e)
	}
	// Replies to the thread message are ordinary thread replies.
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/messages", map[string]any{"clientMessageId": "notes-1", "body": "agenda", "replyToId": m.ID}, f.bobC)
	if n := incomingCount(t, f, f.bobC); n != 0 {
		t.Fatalf("dm huddle rang the peer: %d", n)
	}
	if st, _ := f.start(t, f.aliceC, map[string]any{"kind": "screen"}); st != 422 {
		t.Fatal("unknown huddle kind accepted", st)
	}
}

// T034.01, QA-034-01, E017: the voice room definition persists; each session
// is a new generation created by the first joiner and ended when everyone
// left; notes in the room's thread persist; Eve (outside the channel) is
// denied everything and learns nothing.
func TestVoiceRoomDefinitionPersistsAcrossGenerations(t *testing.T) {
	f := newHuddleFixture(t, "channel")
	// Only owners and moderators define voice rooms.
	if st, _, _ := req(t, f.s, "POST", f.roomPath(), map[string]any{"name": "Team voice"}, f.bobC); st != 403 {
		t.Fatal("a member defined a voice room", st)
	}
	b := financeOK(t, f.s, "POST", f.roomPath(), map[string]any{"name": "Team voice"}, f.aliceC)
	room := b["voiceRoom"].(map[string]any)
	roomID, thread := room["id"].(string), room["threadRootId"].(string)
	if room["state"] != voiceRoomOpen || room["generation"] != float64(0) || thread == "" {
		t.Fatalf("definition %v", room)
	}
	if st, b, _ := req(t, f.s, "POST", f.roomPath(), map[string]any{"name": "Second"}, f.aliceC); st != 409 || errorCode(b) != "voice_room_exists" {
		t.Fatal("a second definition in one channel", st, b)
	}
	// E017: Alice starts, Bob joins without ring-all.
	first, _ := f.mustStart(t, f.aliceC)
	f.join(t, first, f.aliceC, f.aliceD)
	if again, _ := f.mustStart(t, f.bobC); again != first {
		t.Fatal("bob got another session")
	}
	f.join(t, first, f.bobC, f.bobD)
	c := f.load(t, first)
	if c.Mode != callModeVoiceRoom || c.VoiceRoomID != roomID || c.SessionGeneration != 1 || c.Phase != callPhaseActive {
		t.Fatalf("generation 1 %+v", c)
	}
	if n := incomingCount(t, f, f.carolC); n != 0 {
		t.Fatal("voice room join rang carol")
	}
	// Notes in the room's thread.
	note := financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/messages", map[string]any{"clientMessageId": "voice-note", "body": "decisions", "replyToId": thread}, f.bobC)["message"].(map[string]any)["id"].(string)
	// Both leave: the generation ends, the definition persists.
	f.report(t, first, f.bobC, f.bobD, "left")
	f.report(t, first, f.aliceC, f.aliceD, "left")
	if c := f.load(t, first); c.State != "ended" || c.EndReason != "last_leave" {
		t.Fatalf("generation 1 not ended %+v", c)
	}
	_, b, _ = f.view(t, f.carolC)
	if b["session"] != nil || b["voiceRoom"] == nil || b["voiceRoom"].(map[string]any)["generation"] != float64(1) {
		t.Fatalf("after both left %v", b)
	}
	var notes []Message
	f.s.db.Where("id IN ?", []string{thread, note}).Find(&notes)
	if len(notes) != 2 {
		t.Fatal("the thread root and notes must persist")
	}
	// Rejoin later: a new generation of the same definition.
	second, created := f.mustStart(t, f.carolC)
	if second == first || !created {
		t.Fatal("rejoin must allocate a new session")
	}
	if c := f.load(t, second); c.SessionGeneration != 2 || c.VoiceRoomID != roomID || c.Room == f.load(t, first).Room {
		t.Fatalf("generation 2 %+v", c)
	}
	// QA-034-02 / E017: Eve (a company member outside the private channel)
	// gets the same 404 everywhere and no roster, token or occupancy.
	device := map[string]any{"deviceId": f.eveD}
	for _, probe := range []struct {
		method, path string
		body         any
	}{
		{"GET", f.huddlePath(), nil}, {"POST", f.huddlePath(), map[string]any{}}, {"POST", f.roomPath(), map[string]any{"name": "x"}},
		{"PATCH", f.roomPath(), map[string]any{"expectedVersion": 1, "archived": true}}, {"DELETE", f.roomPath(), map[string]any{"expectedVersion": 1}},
		{"GET", f.root + "/calls/" + second, nil}, {"POST", f.root + "/calls/" + second + "/answer", device}, {"POST", f.root + "/calls/" + second + "/token", device},
	} {
		st, b, w := req(t, f.s, probe.method, probe.path, probe.body, f.eveC)
		if st != 404 || b["session"] != nil || b["token"] != nil || b["voiceRoom"] != nil || bytes.Contains(w.Body.Bytes(), []byte(second)) {
			t.Fatalf("eve %s %s: %d %s", probe.method, probe.path, st, w.Body.String())
		}
	}
	var grants int64
	f.s.db.Model(&CommunicationCallGrant{}).Where("user_id=?", f.eve).Count(&grants)
	if grants != 0 {
		t.Fatal("eve holds a grant")
	}
	if len(connectAudits(t, f.s, f.cid, "connect_voice_room_created")) != 1 {
		t.Fatal("definition creation must be audited")
	}
}

// Archiving or deleting the definition ends the active session for everyone
// (grants end, provider room deletion queued); an archived room cannot be
// joined until restored; a deleted one frees the channel.
func TestVoiceRoomArchiveAndDeleteEndTheSession(t *testing.T) {
	f := newHuddleFixture(t, "channel")
	room := financeOK(t, f.s, "POST", f.roomPath(), map[string]any{"name": "Standup", "kind": "audio"}, f.aliceC)["voiceRoom"].(map[string]any)
	call, _ := f.mustStart(t, f.bobC)
	f.join(t, call, f.bobC, f.bobD)
	if st, _, _ := req(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": 1, "archived": true}, f.bobC); st != 403 {
		t.Fatal("a member archived the voice room", st)
	}
	if st, _, _ := req(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": 9, "archived": true}, f.aliceC); st != 409 {
		t.Fatal("stale version accepted", st)
	}
	b := financeOK(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": room["version"], "archived": true}, f.aliceC)
	if b["endedCallId"] != call || b["voiceRoom"].(map[string]any)["state"] != voiceRoomArchived {
		t.Fatalf("archive %v", b)
	}
	c := f.load(t, call)
	if c.State != "ended" || c.EndReason != "voice_room_closed" {
		t.Fatalf("archive did not end the session %+v", c)
	}
	var active int64
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND active=?", call, true).Count(&active)
	var jobs int64
	f.s.db.Model(&CommunicationCallJob{}).Where("call_id=? AND operation=?", call, "DeleteRoom").Count(&jobs)
	if active != 0 || jobs != 1 {
		t.Fatalf("archive left %d grants, %d DeleteRoom jobs", active, jobs)
	}
	if st, b := f.start(t, f.bobC, nil); st != 410 || errorCode(b) != "voice_room_closed" {
		t.Fatal("an archived voice room was joinable", st, b)
	}
	if _, b, _ := f.view(t, f.bobC); b["canJoin"] != false {
		t.Fatal("archived room offers join")
	}
	b = financeOK(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": 2, "archived": false, "name": "Daily standup"}, f.aliceC)
	if r := b["voiceRoom"].(map[string]any); r["state"] != voiceRoomOpen || r["name"] != "Daily standup" {
		t.Fatalf("restore %v", b)
	}
	next, _ := f.mustStart(t, f.bobC)
	f.join(t, next, f.bobC, f.bobD)
	if g := f.load(t, next).SessionGeneration; g != 2 {
		t.Fatal("generation after restore", g)
	}
	b = financeOK(t, f.s, "DELETE", f.roomPath(), map[string]any{"expectedVersion": 3}, f.aliceC)
	if b["endedCallId"] != next || f.load(t, next).State != "ended" {
		t.Fatalf("delete %v", b)
	}
	if _, b, _ := f.view(t, f.bobC); b["voiceRoom"] != nil || b["session"] != nil {
		t.Fatalf("deleted room still shown %v", b)
	}
	// The channel is free again; the old definition stays for audit.
	financeOK(t, f.s, "POST", f.roomPath(), map[string]any{"name": "New room"}, f.aliceC)
	var rows int64
	f.s.db.Model(&CommunicationVoiceRoom{}).Where("conversation_id=?", f.conv).Count(&rows)
	if rows != 2 {
		t.Fatal("definitions", rows)
	}
	for _, action := range []string{"connect_voice_room_archived", "connect_voice_room_restored", "connect_voice_room_deleted"} {
		if len(connectAudits(t, f.s, f.cid, action)) != 1 {
			t.Fatal("missing audit", action)
		}
	}
	// Voice rooms belong to channels.
	group := newConversation(t, f.s, f.aliceC, f.cid, []string{f.alice, f.bob}, "group")
	if st, _, _ := req(t, f.s, "POST", f.root+"/conversations/"+group+"/voice-room", map[string]any{"name": "x"}, f.aliceC); st != 403 {
		t.Fatal("voice room in a group", st)
	}
}

// Losing channel access removes the participant through T028 grant
// revocation; when nobody is left the session ends after the grace through
// the participant expiry sweeper. Archiving the room ends everyone's grants.
func TestHuddleAccessLossRemovesParticipantAndEndsEmptySession(t *testing.T) {
	f := newHuddleFixture(t, "group")
	call, _ := f.mustStart(t, f.aliceC)
	f.join(t, call, f.aliceC, f.aliceD)
	f.join(t, call, f.bobC, f.bobD)
	version := conversationVersionOf(t, f.s, f.cid, f.conv)
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/members", map[string]any{"expectedVersion": version, "userId": f.bob, "role": "member", "active": false}, f.aliceC)
	var p CommunicationCallParticipant
	f.s.db.First(&p, "call_id=? AND user_id=?", call, f.bob)
	if p.State != participantLeft || p.Reason != "access_revoked" {
		t.Fatalf("removed participant %+v", p)
	}
	var active int64
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=? AND active=?", call, f.bob, true).Count(&active)
	if active != 0 {
		t.Fatal("removed person's grant still active")
	}
	if _, _, users := f.view(t, f.aliceC); !sameUsers(users, f.alice) {
		t.Fatalf("roster after removal %v", users)
	}
	if st, _, _ := req(t, f.s, "GET", f.huddlePath(), nil, f.bobC); st != 404 {
		t.Fatal("a removed member still reads the roster", st)
	}
	if st, _ := f.start(t, f.bobC, nil); st != 404 {
		t.Fatal("a removed member started a huddle", st)
	}
	// Archive the room: Alice's grant ends in the commit; the session, now
	// empty, ends at the next sweep (after the connect window).
	financeOK(t, f.s, "PATCH", f.root+"/conversations/"+f.conv, map[string]any{"expectedVersion": conversationVersionOf(t, f.s, f.cid, f.conv), "archived": true}, f.aliceC)
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND active=?", call, true).Count(&active)
	if active != 0 {
		t.Fatal("archive left grants active")
	}
	if _, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().Add(callConnectWindow+time.Second)); e != nil {
		t.Fatal(e)
	}
	if c := f.load(t, call); c.State != "ended" || c.EndReason != "last_leave" {
		t.Fatalf("empty session after archive %+v", c)
	}
}

// The session ends after a short grace through T028 participant expiry when
// the last device dropped (reconnecting) or never connected, and a session
// nobody joined ends too. A lone participant is never swept as missed.
func TestHuddleEndsThroughParticipantExpiry(t *testing.T) {
	t.Run("reconnecting", func(t *testing.T) {
		f := newHuddleFixture(t, "group")
		call, _ := f.mustStart(t, f.aliceC)
		f.join(t, call, f.aliceC, f.aliceD)
		// Alone in the room for long: never missed, never connect_timeout.
		if _, e := f.s.RunMissedCalls(t.Context(), time.Now().Add(5*time.Minute)); e != nil {
			t.Fatal(e)
		}
		if c := f.load(t, call); c.State != "active" {
			t.Fatalf("the missed sweeper ended a huddle %+v", c)
		}
		f.report(t, call, f.aliceC, f.aliceD, "reconnecting")
		if _, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().Add(callReconnectGrace/2)); e != nil {
			t.Fatal(e)
		}
		if c := f.load(t, call); c.State != "active" {
			t.Fatal("ended inside the grace")
		}
		if _, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().Add(callReconnectGrace+time.Second)); e != nil {
			t.Fatal(e)
		}
		if c := f.load(t, call); c.State != "ended" || c.EndReason != "last_leave" {
			t.Fatalf("after the grace %+v", c)
		}
	})
	t.Run("never_connected", func(t *testing.T) {
		f := newHuddleFixture(t, "group")
		call, _ := f.mustStart(t, f.aliceC)
		financeOK(t, f.s, "POST", f.root+"/calls/"+call+"/answer", map[string]any{"deviceId": f.aliceD, "lifecycleReports": true}, f.aliceC)
		if _, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().Add(callConnectWindow+time.Second)); e != nil {
			t.Fatal(e)
		}
		var p CommunicationCallParticipant
		f.s.db.First(&p, "call_id=? AND user_id=?", call, f.alice)
		if c := f.load(t, call); c.State != "ended" || p.State != participantLeft || p.Reason != "connect_timeout" {
			t.Fatalf("never connected %+v %+v", c, p)
		}
	})
	t.Run("nobody_joined", func(t *testing.T) {
		f := newHuddleFixture(t, "group")
		call, _ := f.mustStart(t, f.aliceC)
		if _, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().Add(callConnectWindow/2)); e != nil {
			t.Fatal(e)
		}
		if f.load(t, call).State != "active" {
			t.Fatal("a fresh session ended before its starter could join")
		}
		if _, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().Add(callConnectWindow+time.Second)); e != nil {
			t.Fatal(e)
		}
		if c := f.load(t, call); c.State != "ended" || c.EndReason != "empty_after_grace" {
			t.Fatalf("unused session %+v", c)
		}
	})
	t.Run("one_leaves_one_stays", func(t *testing.T) {
		f := newHuddleFixture(t, "group")
		call, _ := f.mustStart(t, f.aliceC)
		f.join(t, call, f.aliceC, f.aliceD)
		f.join(t, call, f.bobC, f.bobD)
		f.report(t, call, f.bobC, f.bobD, "reconnecting")
		before := f.eventCount(t, eventCallSessionChanged, call)
		if _, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().Add(callReconnectGrace+time.Second)); e != nil {
			t.Fatal(e)
		}
		if c := f.load(t, call); c.State != "active" {
			t.Fatal("ended while alice is present")
		}
		if f.eventCount(t, eventCallSessionChanged, call) != before+1 {
			t.Fatal("expiry must update the roster")
		}
	})
}

// Announcement channels: calls are for moderators only, so readers see the
// voice room and its roster but cannot start or join a session. Only owners
// and moderators end a session for everyone; a member leaves it.
func TestHuddlePolicyAnnouncementAndEnd(t *testing.T) {
	t.Run("announcement", testHuddleAnnouncement)
	t.Run("end", testHuddleEndNeedsManager)
}

func testHuddleAnnouncement(t *testing.T) {
	f := newHuddleFixture(t, "channel")
	financeOK(t, f.s, "PATCH", f.root+"/conversations/"+f.conv, map[string]any{"expectedVersion": conversationVersionOf(t, f.s, f.cid, f.conv), "postingPolicy": postingAnnouncement}, f.aliceC)
	if st, _ := f.start(t, f.bobC, nil); st != 403 {
		t.Fatal("an announcement reader started a huddle", st)
	}
	call, _ := f.mustStart(t, f.aliceC)
	f.join(t, call, f.aliceC, f.aliceD)
	st, b, users := f.view(t, f.bobC)
	if st != 200 || b["canJoin"] != false || !sameUsers(users, f.alice) {
		t.Fatalf("reader view %d %v", st, b)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/calls/"+call+"/answer", map[string]any{"deviceId": f.bobD}, f.bobC); st != 403 {
		t.Fatal("an announcement reader answered", st)
	}
}

func testHuddleEndNeedsManager(t *testing.T) {
	g := newHuddleFixture(t, "group")
	call, _ := g.mustStart(t, g.bobC)
	g.join(t, call, g.bobC, g.bobD)
	g.join(t, call, g.carolC, g.carolD)
	version := g.load(t, call).Version
	// Bob started it but does not own it.
	if st, _, _ := req(t, g.s, "POST", g.root+"/calls/"+call+"/end", map[string]any{"expectedVersion": version}, g.bobC); st != 403 {
		t.Fatal("the starter ended the huddle for everyone", st)
	}
	st, b, _ := req(t, g.s, "POST", g.root+"/calls/"+call+"/token", map[string]any{"deviceId": g.bobD}, g.bobC)
	if st != 200 || b["canEnd"] != false {
		t.Fatal("a member is offered End", st, b["canEnd"])
	}
	financeOK(t, g.s, "POST", g.root+"/calls/"+call+"/end", map[string]any{"expectedVersion": version}, g.aliceC)
	if c := g.load(t, call); c.State != "ended" || c.EndReason != "ended_for_everyone" {
		t.Fatalf("owner end %+v", c)
	}
}

// Concurrent first joiners create exactly one session.
func TestHuddleConcurrentStartCreatesOneSession(t *testing.T) {
	f := newHuddleFixture(t, "group")
	ids := make(chan string, 9)
	done := make(chan struct{})
	for _, c := range []*http.Cookie{f.aliceC, f.bobC, f.carolC} {
		for i := 0; i < 3; i++ {
			go func(c *http.Cookie) {
				defer func() { done <- struct{}{} }()
				st, b, _ := req(t, f.s, "POST", f.huddlePath(), map[string]any{}, c)
				if st == 200 {
					ids <- b["call"].(map[string]any)["id"].(string)
				}
			}(c)
		}
	}
	for i := 0; i < 9; i++ {
		<-done
	}
	close(ids)
	seen := map[string]bool{}
	for id := range ids {
		seen[id] = true
	}
	var sessions int64
	f.s.db.Model(&CommunicationCall{}).Where("conversation_id=? AND mode<>'' AND state='active'", f.conv).Count(&sessions)
	if len(seen) != 1 || sessions != 1 {
		t.Fatalf("concurrent starts made %d sessions (%v)", sessions, seen)
	}
}

// Migration 85 (numbered 89 on c2/t034; renumbered at the batch 2 merge):
// mirrored byte for byte; on PostgreSQL the CHECK on the
// existing calls table is NOT VALID, and down/up/down/up round-trips with a
// live session (down ends it, fail closed).
func TestCallSessionsMigration85DownUp(t *testing.T) {
	for _, name := range []string{"85_call_sessions.up.sql", "85_call_sessions.down.sql"} {
		a, e := os.ReadFile("../migrations/" + name)
		if e != nil {
			t.Fatal(e)
		}
		b, e := os.ReadFile("../../encore/api/migrations/" + name)
		if e != nil || !bytes.Equal(a, b) {
			t.Fatal("migration 85 mirror differs", name, e)
		}
	}
	if os.Getenv("TEST_DATABASE_URL") == "" {
		return
	}
	f := newHuddleFixture(t, "channel")
	var validated []bool
	if e := f.s.db.Raw("SELECT convalidated FROM pg_constraint WHERE conname='communication_calls_mode_check' AND conrelid='communication_calls'::regclass").Scan(&validated).Error; e != nil || len(validated) != 1 || validated[0] {
		t.Fatal("mode check must exist and be NOT VALID", validated, e)
	}
	financeOK(t, f.s, "POST", f.roomPath(), map[string]any{"name": "Ops"}, f.aliceC)
	call, _ := f.mustStart(t, f.aliceC)
	f.join(t, call, f.aliceC, f.aliceD)
	// Rolled back in version order: migration 99 (T043 stages and webinars)
	// builds on the voice rooms, so it goes first and comes back last.
	script := func(names ...string) string {
		out := ""
		for _, name := range names {
			b, e := os.ReadFile("../migrations/" + name)
			if e != nil {
				t.Fatal(e)
			}
			out += string(b) + "\n"
		}
		return out
	}
	down := script("99_connect_stage_webinar.down.sql", "85_call_sessions.down.sql")
	up := script("85_call_sessions.up.sql", "99_connect_stage_webinar.up.sql")
	if e := f.s.db.Exec(down).Error; e != nil {
		t.Fatal(e)
	}
	var state string
	var active int64
	f.s.db.Raw("SELECT state FROM communication_calls WHERE id=?", call).Scan(&state)
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND active=?", call, true).Count(&active)
	if state != "ended" || active != 0 {
		t.Fatal("down must end live sessions", state, active)
	}
	if e := f.s.db.Exec(up).Error; e != nil {
		t.Fatal(e)
	}
	if e := f.s.db.Exec("UPDATE communication_calls SET mode='bogus' WHERE id=?", call).Error; e == nil {
		t.Fatal("unbounded mode accepted")
	}
	if e := f.s.db.Exec("UPDATE communication_calls SET mode='voice_room' WHERE id=?", call).Error; e == nil {
		t.Fatal("voice_room session without a definition accepted")
	}
	// The feature works on the re-created schema.
	financeOK(t, f.s, "POST", f.roomPath(), map[string]any{"name": "Ops again"}, f.aliceC)
	next, created := f.mustStart(t, f.bobC)
	if !created || f.load(t, next).SessionGeneration != 1 {
		t.Fatal("voice room after down/up")
	}
	f.join(t, next, f.bobC, f.bobD)
	if e := f.s.db.Exec(down).Error; e != nil {
		t.Fatal(e)
	}
	if e := f.s.db.Exec(up).Error; e != nil {
		t.Fatal(e)
	}
	// The online runner validates the NOT VALID mode check (OnlineConstraints,
	// version 85) and builds the active-session index (OnlineIndexes) that
	// down dropped, without rewriting a row.
	if _, e := migrations.ApplyOnline(context.Background(), f.s.db); e != nil {
		t.Fatal("online validation", e)
	}
	validated = nil
	if e := f.s.db.Raw("SELECT convalidated FROM pg_constraint WHERE conname='communication_calls_mode_check' AND connamespace=current_schema()::regnamespace").Scan(&validated).Error; e != nil || len(validated) != 1 || !validated[0] {
		t.Fatal("mode check not validated online", validated, e)
	}
	var indexes int64
	if e := f.s.db.Raw("SELECT count(*) FROM pg_indexes WHERE schemaname=current_schema() AND indexname='communication_calls_active_session'").Scan(&indexes).Error; e != nil || indexes != 1 {
		t.Fatal("active session index not built online", indexes, e)
	}
}

// Signing out ends the device's session grants and its participation at
// once (T018 session revocation), so the person leaves the roster.
func TestHuddleSignOutLeavesTheRoster(t *testing.T) {
	f := newHuddleFixture(t, "group")
	call, _ := f.mustStart(t, f.aliceC)
	f.join(t, call, f.aliceC, f.aliceD)
	f.join(t, call, f.bobC, f.bobD)
	financeOK(t, f.s, "POST", "/api/auth/logout", nil, f.bobC)
	var p CommunicationCallParticipant
	f.s.db.First(&p, "call_id=? AND user_id=?", call, f.bob)
	if p.State != participantLeft || p.Reason != "access_revoked" {
		t.Fatalf("signed-out participant %+v", p)
	}
	if _, _, users := f.view(t, f.aliceC); !sameUsers(users, f.alice) {
		t.Fatalf("roster after sign-out %v", users)
	}
}

// Batch 2 integration: the abandoned-session scan (sessionAbandonedSQL) is the
// SQL form of the final T028 participantPresent. For each participant shape
// the scan selects the session exactly when the Go predicate says the person
// is not present (including the held-back provider leave of T028's fix round).
func TestSessionAbandonedSQLMatchesParticipantPresent(t *testing.T) {
	f := newHuddleFixture(t, "group")
	call, _ := f.mustStart(t, f.aliceC)
	f.join(t, call, f.aliceC, f.aliceD)
	// Past the connect window after the session's creation.
	now := time.Now().UTC().Add(callConnectWindow + time.Minute)
	recent, old := now.Add(-time.Second), now.Add(-callConnectWindow-callReconnectGrace-time.Minute)
	type shape struct {
		name     string
		state    string
		updated  time.Time
		left     *time.Time
		reports  bool
		seq      int64
		device   string
		reserved *time.Time
	}
	cases := []shape{
		{name: "media_active", state: participantMediaActive, updated: old, device: f.aliceD, reserved: &old},
		{name: "media_active_left_recently", state: participantMediaActive, updated: old, left: &recent, device: f.aliceD, reserved: &old},
		{name: "media_active_left_long_ago", state: participantMediaActive, updated: old, left: &old, device: f.aliceD, reserved: &old},
		{name: "admitted", state: participantAdmitted, updated: old, device: f.aliceD, reserved: &old},
		{name: "reconnecting_recent", state: participantReconnecting, updated: recent, device: f.aliceD, reserved: &old},
		{name: "reconnecting_old", state: participantReconnecting, updated: old, device: f.aliceD, reserved: &old},
		{name: "connecting_legacy_client", state: participantConnecting, updated: old, device: f.aliceD, reserved: &old},
		{name: "connecting_reports_recent", state: participantConnecting, updated: recent, reports: true, device: f.aliceD, reserved: &old},
		{name: "connecting_reports_old", state: participantConnecting, updated: old, reports: true, device: f.aliceD, reserved: &old},
		{name: "connecting_seq_old", state: participantConnecting, updated: old, seq: 2, device: f.aliceD, reserved: &old},
		{name: "accepted_recent", state: participantAccepted, updated: old, device: f.aliceD, reserved: &recent},
		{name: "accepted_old", state: participantAccepted, updated: old, device: f.aliceD, reserved: &old},
		{name: "accepted_no_device", state: participantAccepted, updated: old, device: "", reserved: &recent},
		{name: "left", state: participantLeft, updated: recent, device: f.aliceD, reserved: &recent},
	}
	abandoned, args := sessionAbandonedSQL(now)
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if e := f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", call, f.alice).UpdateColumns(map[string]any{
				"state": c.state, "updated_at": c.updated, "provider_left_at": c.left, "lifecycle_reports": c.reports,
				"report_seq": c.seq, "device_id": c.device, "reserved_at": c.reserved,
			}).Error; e != nil {
				t.Fatal(e)
			}
			var p CommunicationCallParticipant
			if e := f.s.db.First(&p, "call_id=? AND user_id=?", call, f.alice).Error; e != nil {
				t.Fatal(e)
			}
			var n int64
			if e := f.s.db.Model(&CommunicationCall{}).Where("id=? AND "+abandoned, append([]any{call}, args...)...).Count(&n).Error; e != nil {
				t.Fatal(e)
			}
			if want := !participantPresent(p, now); (n == 1) != want {
				t.Fatalf("SQL abandoned=%v, Go not present=%v for %+v", n == 1, want, p)
			}
		})
	}
}

// Batch 2 integration (epoch fence): revoking an older grant never releases a
// fresh reservation the same device took at a newer room epoch (the person
// was re-added and joined again); the grant's own reservation is released.
func TestRevokingAnOldGrantKeepsAFreshReservation(t *testing.T) {
	f := newHuddleFixture(t, "group")
	call, _ := f.mustStart(t, f.aliceC)
	f.join(t, call, f.aliceC, f.aliceD)
	f.join(t, call, f.bobC, f.bobD)
	var grant CommunicationCallGrant
	if e := f.s.db.First(&grant, "call_id=? AND user_id=? AND active=?", call, f.bob, true).Error; e != nil {
		t.Fatal(e)
	}
	// A fresh reservation on the same device at a newer epoch.
	if e := f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", call, f.bob).UpdateColumn("reservation_epoch", grant.MemberEpoch+1).Error; e != nil {
		t.Fatal(e)
	}
	release := func() CommunicationCallParticipant {
		t.Helper()
		if e := f.s.db.Transaction(func(tx *gorm.DB) error {
			return releaseParticipantForGrant(tx, grant, "access_revoked", time.Now().UTC())
		}); e != nil {
			t.Fatal(e)
		}
		var p CommunicationCallParticipant
		if e := f.s.db.First(&p, "call_id=? AND user_id=?", call, f.bob).Error; e != nil {
			t.Fatal(e)
		}
		return p
	}
	if p := release(); p.State != participantMediaActive {
		t.Fatalf("the old grant released a fresh reservation: %+v", p)
	}
	// The grant's own reservation (same device, same epoch) is released.
	if e := f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", call, f.bob).UpdateColumn("reservation_epoch", grant.MemberEpoch).Error; e != nil {
		t.Fatal(e)
	}
	if p := release(); p.State != participantLeft || p.Reason != "access_revoked" {
		t.Fatalf("the grant's own reservation was kept: %+v", p)
	}
}
