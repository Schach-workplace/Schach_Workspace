package platform

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// A final audience check alone misses the cost of inserting every member and
// then deleting non-hosts while the admission transaction holds the room lock.
func TestMeetingLobbyCapturesOnlyHostRows(t *testing.T) {
	f := newGuestFixture(t)
	token, _ := f.issue(nil)
	const hook = "test_lobby_recipients"
	create := f.s.db.Callback().Create()
	var recipients []string
	if err := create.Before("gorm:create").Register(hook, func(tx *gorm.DB) {
		if rows, ok := tx.Statement.ReflectValue.Interface().([]CommunicationAudience); ok {
			for _, row := range rows {
				recipients = append(recipients, row.UserID)
			}
		}
	}); err != nil {
		t.Fatal(err)
	}
	defer create.Remove(hook)
	f.redeem(token, "Waiting visitor")
	if len(recipients) != 1 || recipients[0] != f.owner {
		t.Fatalf("expected only the organizer at insert time, got %v", recipients)
	}
}

// Batch 3 integration: behaviour that only exists once the meeting tasks
// (T036 final, T028 final, T037, T040, T038) run together.

// A series split (T036) removes occurrences with one bulk update; the guests
// and links of each of them end in the same commit (T037), and occurrences
// the split keeps are untouched.
func TestMeetingSeriesSplitEndsRemovedOccurrenceGuests(t *testing.T) {
	f := newMeetingFixture(t)
	clock := time.Now().UTC()
	f.at(&clock)
	monday := nextMonday(clock)
	id := f.weekly(monday, []string{"MO"}, 1, 4)["id"].(string)
	rows := f.rows(id)
	if len(rows) != 4 {
		t.Fatalf("rows %d", len(rows))
	}
	guestOf := func(o ConnectMeetingOccurrence) (string, string) {
		link := financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/guest-links", map[string]any{"occurrenceId": o.ID}, f.ownerC)["link"].(map[string]any)["id"].(string)
		guest := newID("mgst")
		if e := f.s.db.Create(&ConnectMeetingGuest{ID: guest, CompanyID: o.CompanyID, MeetingID: id, OccurrenceID: o.ID, ConversationID: o.ConversationID, LinkID: link, DisplayName: "Split Guest", SessionHash: meetingGuestHash(guestSessionPrefix, newID("raw")), State: guestWaiting, Version: 1, CreatedAt: time.Now().UTC()}).Error; e != nil {
			t.Fatal(e)
		}
		return link, guest
	}
	heldLink, heldGuest := guestOf(rows[0])
	type pair struct{ link, guest string }
	var removed []pair
	for _, o := range rows[2:] {
		l, g := guestOf(o)
		removed = append(removed, pair{l, g})
	}
	clock = monday.AddDate(0, 0, 8) // two meetings are history
	edited := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1,
		"recurrence": map[string]any{"frequency": "weekly", "interval": 1, "byDay": []string{"MO", "WE"}, "count": 4}}, f.ownerC)
	if edited["id"] == id {
		t.Fatalf("no split: %v", edited)
	}
	state := func(linkID, guestID string) (bool, ConnectMeetingGuest) {
		var l ConnectMeetingGuestLink
		var g ConnectMeetingGuest
		if e := f.s.db.First(&l, "id=?", linkID).Error; e != nil {
			t.Fatal(e)
		}
		if e := f.s.db.First(&g, "id=?", guestID).Error; e != nil {
			t.Fatal(e)
		}
		return l.RevokedAt != nil, g
	}
	for _, p := range removed {
		if revoked, g := state(p.link, p.guest); !revoked || g.State != guestRemoved || g.EndReason != "occurrence_removed" {
			t.Errorf("split left a removed occurrence's guest: revoked=%v guest=%+v", revoked, g)
		}
	}
	if revoked, g := state(heldLink, heldGuest); revoked || g.State != guestWaiting {
		t.Errorf("split ended a held occurrence's guest: revoked=%v guest=%+v", revoked, g)
	}
}

// redoMigrations runs, on PostgreSQL, the down files of every migration from
// version on (newest first) and then their up files again (oldest first).
// Later migrations reference earlier tables, so a down/up of one version
// includes everything after it.
func redoMigrations(t *testing.T, db *gorm.DB, version int) {
	t.Helper()
	if db.Dialector.Name() != "postgres" {
		return
	}
	run := func(file string) {
		t.Helper()
		raw, e := os.ReadFile(file)
		if e != nil {
			t.Fatal(e)
		}
		if e := db.Exec(string(raw)).Error; e != nil {
			t.Fatalf("%s: %v", filepath.Base(file), e)
		}
	}
	files, e := filepath.Glob("../migrations/*.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	number := func(file string) int {
		n, e := strconv.Atoi(strings.SplitN(filepath.Base(file), "_", 2)[0])
		if e != nil {
			t.Fatalf("%s: %v", file, e)
		}
		return n
	}
	var later []string
	for _, file := range files {
		if number(file) >= version {
			later = append(later, file)
		}
	}
	if len(later) == 0 {
		t.Fatalf("no migration from %d on", version)
	}
	sort.Slice(later, func(i, j int) bool { return number(later[i]) < number(later[j]) })
	for i := len(later) - 1; i >= 0; i-- {
		run(strings.Replace(later[i], ".up.sql", ".down.sql", 1))
	}
	for _, file := range later {
		run(file)
	}
}

// TestMigration91DownUp: migration 91 goes down and up with rows in its tables,
// and guests work on the re-created schema.
func TestMigration91DownUp(t *testing.T) {
	f := newGuestFixture(t)
	if f.s.db.Dialector.Name() != "postgres" {
		t.Skip("PostgreSQL only (TEST_DATABASE_URL)")
	}
	token, _ := f.issue(nil)
	f.redeem(token, "Before")
	redoMigrations(t, f.s.db, 91)
	var left int64
	if e := f.s.db.Model(&ConnectMeetingGuestLink{}).Count(&left).Error; e != nil || left != 0 {
		t.Fatalf("down/up kept links: %d %v", left, e)
	}
	token, _ = f.issue(nil)
	f.redeem(token, "After")
	redoMigrations(t, f.s.db, 91)
}

// --- T038 on T028, T036 and T040 ----------------------------------------------

// A lobby notice reaches only the host. Room event reads (replay, the v1
// stream) show every reader all room events, so the audience rows alone do
// not hide it: meeting_lobby must be a personal kind. No other member sees
// the event, its kind or who waits, over any read path.
func TestMeetingLobbyNoticeHiddenFromNonHosts(t *testing.T) {
	f := newGuestFixture(t)
	f.startCall()
	f.s.useRealtime(RealtimeOptions{PollInterval: 50 * time.Millisecond, RevalidateInterval: 100 * time.Millisecond, Heartbeat: 5 * time.Second})
	server := httptest.NewServer(f.s)
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = f.s.DrainRealtime(ctx)
		server.Close()
	})
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	clients := map[string]*v2Client{}
	for name, c := range map[string]*http.Cookie{"host": f.ownerC, "alice": f.aliceC, "peer": f.peerC} {
		v := mustDialV2(t, ctx, server, f.cid, c)
		v.send(map[string]any{"type": "subscribe", "inbox": true})
		v.waitFor(func(m map[string]any) bool { return m["type"] == "subscribed" && m["inbox"] == true }, 5*time.Second)
		clients[name] = v
	}
	// One waiting member and one waiting guest.
	if st, b := f.join(f.peerC); st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("peer %d %v", st, b)
	}
	token, _ := f.issue(nil)
	f.redeem(token, "Secretive Sam")
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	var ids []string
	f.s.db.Model(&CommunicationEvent{}).Where("conversation_id=? AND kind=?", f.room, eventMeetingLobby).Order("sequence").Pluck("id", &ids)
	if len(ids) != 2 {
		t.Fatalf("notice events %v", ids)
	}
	raw := func(path string, c *http.Cookie) string {
		t.Helper()
		st, _, w := req(t, f.s, "GET", path, nil, c)
		if st != 200 {
			t.Fatalf("%s: %d %s", path, st, w.Body.String())
		}
		return w.Body.String()
	}
	sync, center := f.root+"/conversations/"+f.room+"/sync", f.root+"/communication/notifications"
	hinted := func(m map[string]any) bool { return m["type"] == "hint" && m["eventKind"] == eventMeetingLobby }
	clients["host"].waitFor(hinted, 5*time.Second)
	for _, path := range []string{sync, center} {
		if !strings.Contains(raw(path, f.ownerC), ids[0]) {
			t.Errorf("the host does not see the notice at %s", path)
		}
	}
	// A later room event proves the others' sockets have passed the notice.
	sendMessage(t, f.s, f.ownerC, f.cid, f.room, "after-the-notice", "Starting soon")
	for name, c := range map[string]*http.Cookie{"alice": f.aliceC, "peer": f.peerC, "bob": f.bobC} {
		for _, path := range []string{sync, center} {
			body := raw(path, c)
			for _, leak := range append([]string{eventMeetingLobby, "Secretive Sam"}, ids...) {
				if strings.Contains(body, leak) {
					t.Errorf("%s reads %q at %s: %s", name, leak, path, body)
				}
			}
		}
		// The v1 stream's poll, from the start of the room.
		r := httptest.NewRequest("GET", f.root+"/conversations/"+f.room+"/stream", nil)
		r.AddCookie(c)
		r.SetPathValue("cid", f.cid)
		r.SetPathValue("id", f.room)
		var fence streamFence
		if e := f.s.withCommunicationRead(r, func(_ *gorm.DB, a *conversationScope) error {
			fence = streamFence{a.Epoch, a.AccessEpoch}
			return nil
		}); e != nil {
			t.Fatal(e)
		}
		events, _, _, e := f.s.pollCommunicationHints(r, 0, fence)
		if e != nil || len(events) == 0 {
			t.Fatalf("%s stream %v %v", name, events, e)
		}
		for _, event := range events {
			if event.Kind == eventMeetingLobby {
				t.Errorf("%s streams the notice", name)
			}
		}
		var inbox int64
		f.s.db.Model(&CommunicationInbox{}).Where("user_id=? AND event_id IN ?", map[string]string{"alice": f.alice, "peer": f.peer, "bob": f.bob}[name], ids).Count(&inbox)
		if inbox != 0 {
			t.Errorf("%s has %d inbox rows for the notice", name, inbox)
		}
		if v := clients[name]; v != nil {
			v.waitFor(func(m map[string]any) bool { return m["type"] == "hint" && m["eventKind"] == "message_created" }, 5*time.Second)
			for _, frame := range v.snapshot() {
				if strings.Contains(frame.raw, eventMeetingLobby) || strings.Contains(frame.raw, "Secretive Sam") {
					t.Errorf("%s got a notice frame: %s", name, frame.raw)
				}
			}
		}
	}
}

// T028's answer path has the same gate as the token path: someone in the
// lobby takes no reservation (and so never moves the call to connecting);
// removal ends the participation in the lifecycle with the grant.
func TestMeetingAnswerNeedsAdmission(t *testing.T) {
	f := newGuestFixture(t)
	call := f.startCall()
	f.setLobby(map[string]any{"lobbyMode": "everyone"})
	device := f.device(f.aliceC, "Alice web")
	answer := func() (int, map[string]any) {
		st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+call+"/answer", map[string]any{"deviceId": device, "lifecycleReports": true}, f.aliceC)
		return st, b
	}
	participant := func() CommunicationCallParticipant {
		var p CommunicationCallParticipant
		f.s.db.Where("call_id=? AND user_id=?", call, f.alice).Limit(1).Find(&p)
		return p
	}
	for _, step := range []func() (int, map[string]any){answer, func() (int, map[string]any) { return f.callToken(call, device, f.aliceC) }} {
		if st, b := step(); st != 409 || errorCode(b) != "meeting_lobby_waiting" {
			t.Fatalf("from the lobby: %d %v", st, b)
		}
		if p := participant(); in(p.State, liveParticipantStates...) || f.activeGrants(call, f.alice) != 0 {
			t.Fatalf("reservation or grant from the lobby: %+v", p)
		}
	}
	var row CommunicationCall
	if f.s.db.First(&row, "id=?", call); callPhase(row) != callPhaseRinging {
		t.Fatalf("a waiting member moved the call to %s", callPhase(row))
	}
	entry := f.entryOf(f.alice)
	if entry.State != lobbyWaiting || entry.Requests != 1 {
		t.Fatalf("the request was not recorded once: %+v", entry)
	}
	if st, b := f.decide(entry.ID, "admit", f.ownerC); st != 200 {
		t.Fatalf("admit %d %v", st, b)
	}
	if st, b := answer(); st != 200 {
		t.Fatalf("answer after admission %d %v", st, b)
	}
	if st, b := f.callToken(call, device, f.aliceC); st != 200 {
		t.Fatalf("token after admission %d %v", st, b)
	}
	if st, b := f.decide(entry.ID, "remove", f.ownerC); st != 200 {
		t.Fatalf("remove %d %v", st, b)
	}
	if p := participant(); p.State != participantLeft || f.activeGrants(call, f.alice) != 0 {
		t.Fatalf("after removal: %+v", p)
	}
}

// One call is bound to one occurrence. A room call that outlives its
// occurrence and is reused by the next one moves there: the next lobby alone
// decides, and the first occurrence's people (its guests too) lose the call.
func TestMeetingCallMovesToOneOccurrence(t *testing.T) {
	f := newGuestFixture(t)
	gC, _, call, guestClaims := f.admittedWithGrant("First Guest")
	if st, b := f.join(f.peerC); st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("peer %d %v", st, b)
	}
	if st, b := f.decide(f.entryOf(f.peer).ID, "admit", f.ownerC); st != 200 {
		t.Fatalf("admit %d %v", st, b)
	}
	device := f.device(f.peerC, "Peer web")
	st, b := f.callToken(call, device, f.peerC)
	if st != 200 {
		t.Fatalf("peer token %d %v", st, b)
	}
	claims, e := parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey)
	if e != nil {
		t.Fatal(e)
	}
	if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, call, false); e != nil {
		t.Fatal(e)
	}
	// The first occurrence just ended (its guests are inside the grace).
	now := time.Now().UTC()
	f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Updates(map[string]any{"start_at": now.Add(-time.Hour), "end_at": now.Add(-time.Minute)})
	next := f.create(f.ownerC, map[string]any{"localStart": wallIn(5*time.Minute, "UTC"), "durationMinutes": 30})
	nextID := occurrencesOf(next)[0]["id"].(string)
	if got := financeOK(t, f.s, "POST", f.root+"/meetings/"+next["id"].(string)+"/start", map[string]any{"occurrenceId": nextID, "callKind": "video"}, f.ownerC)["callId"]; got != call {
		t.Fatalf("the running call was not reused: %v", got)
	}
	var bound []ConnectMeetingLobby
	f.s.db.Where("call_id=?", call).Find(&bound)
	if len(bound) != 1 || bound[0].OccurrenceID != nextID {
		t.Fatalf("bound occurrences %+v", bound)
	}
	// The live binding is singular, but both occurrences retain this session
	// in their recap history after the call moves.
	for _, meetingID := range []string{f.meeting, next["id"].(string)} {
		view := financeOK(t, f.s, "GET", f.root+"/meetings/"+meetingID, nil, f.aliceC)
		ids := asList(occurrencesOf(view)[0]["callIds"])
		if len(ids) != 1 || ids[0] != call {
			t.Fatalf("occurrence lost moved call history: %v", view)
		}
	}
	// Members admitted to the first occurrence and in the call come along
	// (product owner, 2026-12-17): the move cuts nobody.
	if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, call, false); e != nil {
		t.Errorf("an admitted member lost media when the call moved: %v", e)
	}
	if e := f.entryOfOccurrence(nextID, f.peer); e.State != lobbyAdmitted {
		t.Errorf("peer not admitted to the next occurrence %+v", e)
	}
	if st, b := f.callToken(call, device, f.peerC); st != 200 {
		t.Errorf("peer in the next occurrence %d %v", st, b)
	}
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), guestClaims, call, false); e == nil {
		t.Error("the first occurrence's guest is in the next meeting")
	}
	if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gC); st != 409 || errorCode(b) != "meeting_not_started" {
		t.Errorf("first guest's new grant %d %v", st, b)
	}
	// The database refuses a second binding.
	if e := f.s.db.Model(&ConnectMeetingLobby{}).Where("occurrence_id=?", f.occurrence).Update("call_id", call).Error; e == nil {
		t.Error("two occurrences bound to one call")
	}
	// Only a live call is bound.
	f.s.db.Model(&CommunicationCall{}).Where("id=?", call).Update("phase", callPhaseEnded)
	var m ConnectMeeting
	var o ConnectMeetingOccurrence
	f.s.db.First(&m, "id=?", f.meeting)
	f.s.db.First(&o, "id=?", f.occurrence)
	if e := bindMeetingLobbyCall(f.s.db, m, o, call, now); e == nil {
		t.Error("an ended call was bound")
	}
}

// "Meet now" (an instant meeting) starts its call at creation: that call is
// gated by the lobby like one started by POST /start.
func TestInstantMeetingCallIsGated(t *testing.T) {
	f := newGuestFixture(t)
	m := financeOK(t, f.s, "POST", f.root+"/meetings", map[string]any{"conversationId": f.room, "retryKey": "instant-gate", "title": "Quick sync", "kind": "instant", "timeZone": "UTC", "durationMinutes": 30, "inviteeIds": []string{f.alice}, "callKind": "video"}, f.ownerC)
	id := occurrencesOf(m)[0]["id"].(string)
	var o ConnectMeetingOccurrence
	if e := f.s.db.First(&o, "id=?", id).Error; e != nil || o.CallID == "" {
		t.Fatalf("instant occurrence %+v %v", o, e)
	}
	device := f.device(f.peerC, "Peer web")
	if st, b := f.callToken(o.CallID, device, f.peerC); st != 409 || errorCode(b) != "meeting_lobby_waiting" {
		t.Fatalf("uninvited member %d %v", st, b)
	}
	if st, b := f.callToken(o.CallID, f.device(f.aliceC, "Alice web"), f.aliceC); st != 200 {
		t.Fatalf("invitee %d %v", st, b)
	}
}

// The live meeting (T040) follows the lobby (T038): nobody who waits or was
// turned away reads or writes its chat, hands and polls.
func TestMeetingLiveFollowsTheLobby(t *testing.T) {
	f := newLiveFixture(t)
	f.say(f.ownerC, "o1", "For people in the meeting")
	poll := func(key string) float64 {
		return financeOK(t, f.s, "POST", f.base+"/polls", map[string]any{"retryKey": key, "question": "Go?", "options": []string{"Yes", "No"}}, f.ownerC)["poll"].(map[string]any)["audience"].(float64)
	}
	if n := poll("all"); n != 5 {
		t.Fatalf("audience %v", n)
	}
	blocked := func(step string, c *http.Cookie) {
		t.Helper()
		if st, b := f.say(c, newID("say"), "Let me in"); st != 403 || errorCode(b) != "meeting_not_admitted" {
			t.Errorf("%s: chat %d %v", step, st, b)
		}
		if got := chatBodies(f.live(c)); len(got) != 0 {
			t.Errorf("%s reads %v", step, got)
		}
	}
	if st, _, _ := req(t, f.s, "POST", f.base+"/hands/raise", map[string]any{}, f.peerC); st != 200 {
		t.Fatalf("raise %d", st)
	}
	if st, _ := f.decide(f.entryOf(f.peer).ID, "remove", f.ownerC); st != 200 {
		t.Fatal("remove", st)
	}
	blocked("removed", f.peerC)
	if names := handNames(f.live(f.ownerC)); len(names) != 0 {
		t.Errorf("a removed member's hand still counts: %v", names)
	}
	f.ageDecision(f.peer)
	if st, b := f.join(f.peerC); st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("ask again %d %v", st, b)
	}
	blocked("waiting", f.peerC)
	if n := poll("without-peer"); n != 4 {
		t.Errorf("audience with a waiting member %v", n)
	}
	if st, _ := f.decide(f.entryOf(f.peer).ID, "admit", f.ownerC); st != 200 {
		t.Fatal("admit", st)
	}
	if st, b := f.say(f.peerC, "p1", "Back"); st != 200 {
		t.Errorf("admitted again %d %v", st, b)
	}
	// Bob is invited but never asked to enter: the lock and "everyone waits"
	// keep him out.
	f.lock(true)
	blocked("locked", f.bobC)
	f.lock(false)
	f.setLobby(map[string]any{"lobbyMode": "everyone"})
	blocked("everyone waits", f.bobC)
	f.setLobby(map[string]any{"lobbyMode": "guests"})
	if st, b := f.say(f.bobC, "b1", "Hello"); st != 200 {
		t.Errorf("invited member %d %v", st, b)
	}
}

// TestMigration92And93DownUp: 92 and 93 go down and up with rows, and the
// lobby and live meeting work on the re-created schema.
func TestMigration92And93DownUp(t *testing.T) {
	f := newLiveFixture(t)
	if f.s.db.Dialector.Name() != "postgres" {
		t.Skip("PostgreSQL only (TEST_DATABASE_URL)")
	}
	f.say(f.aliceC, "a1", "Before")
	for _, version := range []int{93, 92} {
		redoMigrations(t, f.s.db, version)
		var left int64
		if e := f.s.db.Model(&ConnectMeetingLobbyEntry{}).Count(&left).Error; e != nil || left != 0 {
			t.Fatalf("%d down/up kept lobby entries: %d %v", version, left, e)
		}
		if st, b := f.join(f.aliceC); st != 200 || you(b)["state"] != "admitted" {
			t.Fatalf("lobby after %d: %d %v", version, st, b)
		}
	}
	if st, b := f.say(f.aliceC, "a2", "After"); st != 200 {
		t.Fatalf("chat after down/up: %d %v", st, b)
	}
	if got := chatBodies(f.live(f.aliceC)); len(got) != 1 || got[0] != "After" {
		t.Fatalf("chat after down/up %v", got)
	}
}

// Every path that ends a guest lowers its hand in that commit and sends the
// members' sockets a hands frame after it: the guest's own denied request
// (T037's read and write boundaries), the revocation job (the grant path and
// the sweep), the lobby's remove, and T036's cancel. The T038 removal and
// leave of a member do the same.
func TestMeetingHandFramesFollowEveryEnding(t *testing.T) {
	revokeQuietly := func(f *liveFixture) {
		f.s.db.Model(&ConnectMeetingGuestLink{}).Where("occurrence_id=?", f.occurrence).Update("revoked_at", time.Now().UTC())
	}
	job := func(f *liveFixture) {
		if _, e := f.s.RunMeetingGuestRevocations(f.t.Context()); e != nil {
			f.t.Fatal(e)
		}
	}
	cases := []struct {
		name   string
		member bool
		before func(f *liveFixture)
		end    func(f *liveFixture)
	}{
		{name: "denied read", end: func(f *liveFixture) {
			revokeQuietly(f)
			if st := f.sessionStatus(f.guestC); st != 401 {
				f.t.Fatalf("session %d", st)
			}
		}},
		{name: "denied write", end: func(f *liveFixture) {
			revokeQuietly(f)
			if st, b := f.guestSay(f.guestC, "late", "Still here"); st != 401 {
				f.t.Fatalf("chat %d %v", st, b)
			}
		}},
		{name: "job sweep", end: func(f *liveFixture) {
			revokeQuietly(f)
			f.s.db.Model(&ConnectMeetingGuest{}).Where("id=?", f.guest).Update("checked_at", time.Now().UTC().Add(-2*guestSweepInterval))
			job(f)
		}},
		{name: "job grant", before: func(f *liveFixture) {
			f.startCall()
			if st, b, _ := guestReq(f.t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, f.guestC); st != 200 {
				f.t.Fatalf("guest token %d %v", st, b)
			}
		}, end: func(f *liveFixture) {
			revokeQuietly(f)
			f.s.db.Model(&ConnectMeetingGuest{}).Where("id=?", f.guest).Update("checked_at", time.Now().UTC())
			job(f)
		}},
		{name: "lobby remove", end: func(f *liveFixture) {
			if st, b := f.decide(f.guest, "remove", f.ownerC); st != 200 {
				f.t.Fatalf("remove %d %v", st, b)
			}
		}},
		{name: "occurrence cancelled", end: func(f *liveFixture) {
			financeOK(f.t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/cancel", map[string]any{"occurrenceId": f.occurrence, "expectedVersion": 1}, f.ownerC)
		}},
		{name: "member removed", member: true, end: func(f *liveFixture) {
			if st, b := f.decide(f.entryOf(f.peer).ID, "remove", f.ownerC); st != 200 {
				f.t.Fatalf("remove %d %v", st, b)
			}
		}},
		{name: "member left", member: true, end: func(f *liveFixture) { f.leave(f.peerC) }},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newLiveFixture(t)
			if c.before != nil {
				c.before(f)
			}
			alice := f.liveSocket(f.aliceC)
			key := "g:" + f.guest
			if c.member {
				key = "m:" + f.peer
				financeOK(t, f.s, "POST", f.base+"/hands/raise", map[string]any{}, f.peerC)
			} else if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/hands/raise", map[string]any{}, f.guestC); st != 200 {
				t.Fatalf("raise %d %v", st, b)
			}
			waitHandFrames(t, alice, 1, "raise")
			c.end(f)
			// Lowered by the ending itself, not by a later sweep.
			var hand ConnectMeetingHand
			if e := f.s.db.First(&hand, "occurrence_id=? AND participant_key=?", f.occurrence, key).Error; e != nil || hand.Raised {
				t.Fatalf("hand after the ending %+v %v", hand, e)
			}
			waitHandFrames(t, alice, 2, c.name)
		})
	}
}

// T034 sessions and the lobby: a huddle or voice room in a room with a
// meeting is never gated. Starting the meeting, by POST /start or "Meet now",
// gives it its own gated call next to the session; people in the session
// keep their media, and room members the meeting does not admit still join it.
func TestMeetingNeverGatesAHuddleOrVoiceRoom(t *testing.T) {
	for _, mode := range []string{callModeHuddle, callModeVoiceRoom} {
		t.Run(mode, func(t *testing.T) {
			f := newGuestFixture(t)
			room, peer, peerC := f.room, f.peer, f.peerC
			if mode == callModeVoiceRoom {
				// Voice rooms belong to channels: the meeting moves to one.
				room = newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.alice, f.bob, f.peer}, "channel")
				financeOK(t, f.s, "POST", f.root+"/conversations/"+room+"/voice-room", map[string]any{"name": "Standup", "kind": "audio"}, f.ownerC)
				m := f.create(f.ownerC, map[string]any{"conversationId": room, "retryKey": "voice-meeting", "localStart": wallIn(5*time.Minute, "UTC")})
				f.meeting, f.occurrence = m["id"].(string), occurrencesOf(m)[0]["id"].(string)
			}
			session := financeOK(t, f.s, "POST", f.root+"/conversations/"+room+"/huddle", map[string]any{}, peerC)["call"].(map[string]any)
			id := session["id"].(string)
			if session["mode"] != mode {
				t.Fatalf("session %v", session)
			}
			device := f.device(peerC, "Peer web")
			st, b := f.callToken(id, device, peerC)
			if st != 200 {
				t.Fatalf("session token before the meeting %d %v", st, b)
			}
			claims, e := parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey)
			if e != nil {
				t.Fatal(e)
			}
			// "Everyone waits" and the lock are the strictest lobby.
			f.setLobby(map[string]any{"lobbyMode": "everyone"})
			f.lock(true)
			ungated := func(step string) {
				t.Helper()
				if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, id, false); e != nil {
					t.Errorf("%s: media of someone in the session: %v", step, e)
				}
				bob := f.device(f.bobC, "Bob web "+step)
				if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+id+"/answer", map[string]any{"deviceId": bob, "lifecycleReports": true}, f.bobC); st != 200 {
					t.Errorf("%s: answer %d %v", step, st, b)
				}
				if st, b := f.callToken(id, bob, f.bobC); st != 200 {
					t.Errorf("%s: token %d %v", step, st, b)
				}
				financeOK(t, f.s, "POST", f.root+"/calls/"+id+"/participant", map[string]any{"deviceId": bob, "reservationId": participantOf(t, f.s, id, f.bob).ReservationID, "seq": 1, "event": "left", "reason": "user_left"}, f.bobC)
				var bound int64
				f.s.db.Model(&ConnectMeetingLobby{}).Where("call_id=?", id).Count(&bound)
				if bound != 0 {
					t.Errorf("%s: the session is bound to a meeting", step)
				}
			}
			ungated("before")
			call := f.startCall()
			if call == id {
				t.Fatal("the meeting took over the session")
			}
			ungated("started")
			if again := f.startCall(); again != call {
				t.Errorf("a second start made another call: %s %s", call, again)
			}
			if st, b := f.callToken(call, device, peerC); st != 409 || errorCode(b) != "meeting_locked" {
				t.Errorf("the meeting's own call is not gated: %d %v", st, b)
			}
			var entries int64
			if f.s.db.Model(&ConnectMeetingLobbyEntry{}).Where("user_id=?", peer).Count(&entries); entries != 0 {
				t.Errorf("joining the session asked the lobby %d times", entries)
			}
			var m ConnectMeeting
			var o ConnectMeetingOccurrence
			f.s.db.First(&m, "id=?", f.meeting)
			f.s.db.First(&o, "id=?", f.occurrence)
			if e := bindMeetingLobbyCall(f.s.db, m, o, id, time.Now().UTC()); e == nil {
				t.Error("a session was bound to a meeting")
			}
			// "Meet now" next to the session, once the first meeting call is over.
			var row CommunicationCall
			f.s.db.First(&row, "id=?", call)
			financeOK(t, f.s, "POST", f.root+"/calls/"+call+"/end", map[string]any{"expectedVersion": row.Version}, f.ownerC)
			now := financeOK(t, f.s, "POST", f.root+"/meetings", map[string]any{"conversationId": room, "retryKey": "now", "title": "Now", "kind": "instant", "timeZone": "UTC", "durationMinutes": 30, "inviteeIds": []string{f.alice}, "callKind": "audio"}, f.ownerC)
			var instant ConnectMeetingOccurrence
			if e := f.s.db.First(&instant, "id=?", occurrencesOf(now)[0]["id"]).Error; e != nil || instant.CallID == "" || instant.CallID == id {
				t.Errorf("instant meeting call %q next to session %q: %v", instant.CallID, id, e)
			}
			ungated("meet now")
		})
	}
}

func participantOf(t *testing.T, s *Server, call, user string) CommunicationCallParticipant {
	t.Helper()
	var p CommunicationCallParticipant
	if e := s.db.First(&p, "call_id=? AND user_id=?", call, user).Error; e != nil {
		t.Fatal(e)
	}
	return p
}
