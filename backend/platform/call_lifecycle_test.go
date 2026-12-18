package platform

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"schach.local/workspace/backend/migrations"
)

// lifecycleFixture: Alice (owner) and Bob (member) in a DM or group. Bob has
// a web and a phone device, each registered under its own session.
type lifecycleFixture struct {
	s                     *Server
	cid, conv, call, root string
	owner, member         string
	ownerC, webC, phoneC  *http.Cookie
	ownerDevice           string
	web, phone            string
	lk                    *fakeLiveKit
	// extra room members (by email), with their user ids and cookies.
	extra  []string
	extraC []*http.Cookie
}

func newLifecycleFixture(t *testing.T, kind string, extra ...string) *lifecycleFixture {
	t.Helper()
	s, c, cid, owner, uid, mc := conversationFixture(t)
	lk := newFakeLiveKit(t)
	configureTestLiveKit(s, lk.server.URL)
	f := &lifecycleFixture{s: s, cid: cid, owner: owner, member: uid, ownerC: c, webC: mc, lk: lk, root: "/api/companies/" + cid}
	f.phoneC = login(t, s, "member@example.com")
	members := []string{owner, uid}
	for _, email := range extra {
		id := addPerson(t, s, c, cid, email, "member")
		f.extra = append(f.extra, id)
		f.extraC = append(f.extraC, login(t, s, email))
		members = append(members, id)
	}
	f.conv = newConversation(t, s, c, cid, members, kind)
	f.ownerDevice = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Alice web"}, c)["id"].(string)
	f.web = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Bob web"}, f.webC)["id"].(string)
	f.phone = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Bob phone"}, f.phoneC)["id"].(string)
	f.call = financeOK(t, s, "POST", f.root+"/conversations/"+f.conv+"/calls", map[string]any{"kind": "audio", "retryKey": "t028-" + kind}, c)["id"].(string)
	return f
}

func (f *lifecycleFixture) path(suffix string) string { return f.root + "/calls/" + f.call + suffix }

// errorCode reads the API error code ({"error":{"code":...}}).
func errorCode(b map[string]any) string {
	if e, ok := b["error"].(map[string]any); ok {
		code, _ := e["code"].(string)
		return code
	}
	return ""
}

func (f *lifecycleFixture) load(t *testing.T) CommunicationCall {
	t.Helper()
	var call CommunicationCall
	if e := f.s.db.First(&call, "id=?", f.call).Error; e != nil {
		t.Fatal(e)
	}
	return call
}

func (f *lifecycleFixture) participant(t *testing.T, user string) CommunicationCallParticipant {
	t.Helper()
	var p CommunicationCallParticipant
	if e := f.s.db.First(&p, "call_id=? AND user_id=?", f.call, user).Error; e != nil {
		t.Fatal(e)
	}
	return p
}

// answer returns the status, the error code and the reservation id.
func (f *lifecycleFixture) answer(t *testing.T, c *http.Cookie, device string) (int, string, string) {
	t.Helper()
	st, b, _ := req(t, f.s, "POST", f.path("/answer"), map[string]any{"deviceId": device}, c)
	code := errorCode(b)
	reservation := ""
	if p, ok := b["participant"].(map[string]any); ok {
		reservation, _ = p["reservationId"].(string)
	}
	return st, code, reservation
}

func (f *lifecycleFixture) token(t *testing.T, c *http.Cookie, device string) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, f.s, "POST", f.path("/token"), map[string]any{"deviceId": device}, c)
	return st, b
}

func (f *lifecycleFixture) report(t *testing.T, c *http.Cookie, device, reservation string, seq int64, event, reason string) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, f.s, "POST", f.path("/participant"), map[string]any{"deviceId": device, "reservationId": reservation, "seq": seq, "event": event, "reason": reason}, c)
	return st, b
}

func (f *lifecycleFixture) mustReport(t *testing.T, c *http.Cookie, device, reservation string, seq int64, event, reason string) map[string]any {
	t.Helper()
	st, b := f.report(t, c, device, reservation, seq, event, reason)
	if st != 200 {
		t.Fatalf("report %s seq %d: %d %v", event, seq, st, b)
	}
	return b
}

func (f *lifecycleFixture) events(t *testing.T, kinds ...string) []CommunicationEvent {
	t.Helper()
	var rows []CommunicationEvent
	f.s.db.Where("conversation_id=? AND kind IN ?", f.conv, kinds).Order("sequence").Find(&rows)
	return rows
}

// audiences lists, per event of the kind in order, the users it reaches.
func (f *lifecycleFixture) audiences(t *testing.T, kind string) [][]string {
	t.Helper()
	out := [][]string{}
	for _, event := range f.events(t, kind) {
		var rows []CommunicationAudience
		f.s.db.Where("event_id=?", event.ID).Order("user_id").Find(&rows)
		users := []string{}
		for _, r := range rows {
			users = append(users, r.UserID)
		}
		out = append(out, users)
	}
	return out
}

func (f *lifecycleFixture) history(t *testing.T, user string) []string {
	t.Helper()
	var rows []CommunicationCallParticipantEvent
	f.s.db.Where("call_id=? AND user_id=?", f.call, user).Order("created_at,id").Find(&rows)
	out := []string{}
	for _, r := range rows {
		out = append(out, r.Event+":"+r.ToState+":"+r.Source)
	}
	return out
}

func (f *lifecycleFixture) incoming(t *testing.T, c *http.Cookie) int {
	t.Helper()
	return len(financeOK(t, f.s, "GET", f.root+"/calls/incoming", nil, c)["calls"].([]any))
}

// T028.01: the state machine is the single table every path consults.
func TestCallLifecycleStateMachine(t *testing.T) {
	allowed := [][2]string{
		{callPhaseRinging, callPhaseConnecting}, {callPhaseRinging, callPhaseMissed}, {callPhaseRinging, callPhaseCancelled},
		{callPhaseRinging, callPhaseDeclined}, {callPhaseConnecting, callPhaseActive}, {callPhaseConnecting, callPhaseFailed},
		{callPhaseConnecting, callPhaseMissed}, {callPhaseActive, callPhaseReconnecting}, {callPhaseReconnecting, callPhaseActive},
		{callPhaseReconnecting, callPhaseEnded}, {callPhaseActive, callPhaseEnded}, {callPhaseActive, callPhaseFailed},
	}
	for _, pair := range allowed {
		if !callPhaseTransitionAllowed(pair[0], pair[1]) {
			t.Errorf("%s -> %s must be allowed", pair[0], pair[1])
		}
	}
	denied := [][2]string{
		{callPhaseRinging, callPhaseActive}, {callPhaseActive, callPhaseRinging}, {callPhaseActive, callPhaseMissed},
		{callPhaseEnded, callPhaseActive}, {callPhaseMissed, callPhaseEnded}, {callPhaseCancelled, callPhaseConnecting},
		{callPhaseDeclined, callPhaseEnded}, {callPhaseFailed, callPhaseEnded}, {callPhaseActive, callPhaseDeclined},
	}
	for _, pair := range denied {
		if callPhaseTransitionAllowed(pair[0], pair[1]) {
			t.Errorf("%s -> %s must be denied", pair[0], pair[1])
		}
	}
	for phase, legacy := range map[string]string{callPhaseRinging: "active", callPhaseConnecting: "active", callPhaseActive: "active", callPhaseReconnecting: "active",
		callPhaseEnded: "ended", callPhaseMissed: "missed", callPhaseCancelled: "ended", callPhaseDeclined: "ended", callPhaseFailed: "ended"} {
		if got := legacyCallState(phase); got != legacy {
			t.Errorf("legacy projection of %s = %s, want %s", phase, got, legacy)
		}
	}
	// Calls written before T028 carry no phase: it is derived from state.
	for state, phase := range map[string]string{"active": callPhaseRinging, "ended": callPhaseEnded, "missed": callPhaseMissed} {
		if got := callPhase(CommunicationCall{State: state}); got != phase {
			t.Errorf("legacy %s derives %s, want %s", state, got, phase)
		}
	}
	participantAllowed := [][2]string{
		{"", participantAccepted}, {participantRinging, participantAccepted}, {participantRinging, participantDeclined},
		{participantAccepted, participantConnecting}, {participantAccepted, participantMediaActive}, {participantConnecting, participantMediaActive},
		{participantMediaActive, participantReconnecting}, {participantReconnecting, participantMediaActive}, {participantMediaActive, participantLeft},
		{participantLeft, participantAccepted}, {participantDeclined, participantAccepted}, {participantAccepted, participantLeft},
	}
	for _, pair := range participantAllowed {
		if !participantTransitionAllowed(pair[0], pair[1]) {
			t.Errorf("participant %q -> %s must be allowed", pair[0], pair[1])
		}
	}
	for _, pair := range [][2]string{{participantLeft, participantMediaActive}, {participantMissed, participantAccepted}, {participantDeclined, participantMediaActive}, {participantMediaActive, participantAccepted}, {participantKicked, participantAccepted}} {
		if participantTransitionAllowed(pair[0], pair[1]) {
			t.Errorf("participant %s -> %s must be denied", pair[0], pair[1])
		}
	}
}

// QA-028-01 / E013: Bob's web and phone answer at once. Exactly one device
// holds the reservation; the other is refused and stops ringing.
func TestAnswerReservationExactlyOneDeviceWins(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	if f.incoming(t, f.webC) != 1 || f.incoming(t, f.phoneC) != 1 {
		t.Fatal("both of Bob's devices must ring")
	}
	type result struct {
		device string
		status int
		code   string
	}
	results := make(chan result, 16)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := 0; i < 8; i++ {
		for _, pair := range []struct {
			c      *http.Cookie
			device string
		}{{f.webC, f.web}, {f.phoneC, f.phone}} {
			wg.Add(1)
			go func(c *http.Cookie, device string) {
				defer wg.Done()
				<-start
				st, code, _ := f.answer(t, c, device)
				results <- result{device, st, code}
			}(pair.c, pair.device)
		}
	}
	close(start)
	wg.Wait()
	close(results)
	won := map[string]int{}
	for r := range results {
		switch {
		case r.status == 200:
			won[r.device]++
		case r.status == 409 && r.code == "answered_elsewhere":
		default:
			t.Fatalf("unexpected answer outcome %+v", r)
		}
	}
	if len(won) != 1 {
		t.Fatalf("reservation not exclusive: %v", won)
	}
	winner, winnerC, loser, loserC := f.web, f.webC, f.phone, f.phoneC
	if won[f.phone] > 0 {
		winner, winnerC, loser, loserC = f.phone, f.phoneC, f.web, f.webC
	}
	p := f.participant(t, f.member)
	if p.DeviceID != winner || p.State != participantAccepted || p.ReservationID == "" || p.ReservedAt == nil {
		t.Fatalf("reservation %+v", p)
	}
	if st, code, _ := f.answer(t, winnerC, winner); st != 200 || code != "" {
		t.Fatal("repeated answer on the winning device must be idempotent", st, code)
	}
	if again := f.participant(t, f.member); again.ReservationID != p.ReservationID || again.Version != p.Version {
		t.Fatal("idempotent answer changed the reservation")
	}
	if st, b := f.token(t, loserC, loser); st != 409 || errorCode(b) != "answered_elsewhere" {
		t.Fatal("losing device obtained a join token", st, b)
	}
	st, b := f.token(t, winnerC, winner)
	if st != 200 || b["token"] == "" {
		t.Fatal("winning device cannot join", st, b)
	}
	if part, ok := b["participant"].(map[string]any); !ok || part["reservationId"] != p.ReservationID || part["state"] != participantAccepted {
		t.Fatalf("token response participant %v", b["participant"])
	}
	if f.incoming(t, f.webC) != 0 || f.incoming(t, f.phoneC) != 0 {
		t.Fatal("other device keeps ringing after the reservation")
	}
	call := f.load(t)
	if call.Phase != callPhaseConnecting || call.State != "active" || call.AnsweredAt == nil || call.Version != 1 || call.LifecycleVersion != 2 {
		t.Fatalf("call after answer %+v", call)
	}
	// The answer tells only Bob's own devices (they stop ringing); the room
	// hears nothing until the call is active.
	if n := len(f.events(t, eventCallStateChanged)); n != 0 {
		t.Fatal("an answer is not a room-wide state change", n)
	}
	if got := f.audiences(t, eventCallInvitationChanged); fmt.Sprint(got) != fmt.Sprint([][]string{{f.member}}) {
		t.Fatal("call_invitation_changed audience", got)
	}
	// Answer and decline from the other device after the reservation are no-ops.
	financeOK(t, f.s, "POST", f.path("/decline"), nil, loserC)
	if f.load(t).Phase != callPhaseConnecting {
		t.Fatal("late decline ended an answered call")
	}
	if audits := connectAudits(t, f.s, f.cid, "connect_call_answered"); len(audits) != 1 {
		t.Fatalf("answer audit %v", audits)
	}
}

// QA-028-02: answers after expiry, after cancel and after end are refused;
// nothing changes.
func TestAnswerAfterExpiryCancelOrEndIsRefused(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Update("created_at", time.Now().UTC().Add(-2*time.Minute).Format(time.RFC3339Nano))
	if st, code, _ := f.answer(t, f.webC, f.web); st != 410 || code != "call_expired" {
		t.Fatal("answer after ring expiry", st, code)
	}
	if st, b := f.token(t, f.webC, f.web); st != 410 || errorCode(b) != "call_expired" {
		t.Fatal("token after ring expiry", st, b)
	}
	var rows int64
	f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, f.member).Count(&rows)
	if rows != 0 {
		t.Fatal("refused answer left a participant row")
	}

	t.Run("cancel", func(t *testing.T) { answerAfterCancel(t) })
	t.Run("end", func(t *testing.T) { answerAfterEnd(t) })
}

// An answered call ended for everyone refuses every later answer and join.
func answerAfterEnd(t *testing.T) {
	g := newLifecycleFixture(t, "dm")
	g.token(t, g.ownerC, g.ownerDevice)
	if st, _, _ := g.answer(t, g.webC, g.web); st != 200 {
		t.Fatal("answer", st)
	}
	financeOK(t, g.s, "POST", g.path("/end"), map[string]any{"expectedVersion": 1}, g.ownerC)
	call := g.load(t)
	if call.Phase != callPhaseEnded || call.EndReason != "ended_for_everyone" {
		t.Fatalf("end after answer %+v", call)
	}
	for _, d := range []struct {
		c      *http.Cookie
		device string
	}{{g.phoneC, g.phone}, {g.webC, g.web}} {
		if st, code, _ := g.answer(t, d.c, d.device); st != 410 || code != "call_ended" {
			t.Fatal("answer after end", d.device, st, code)
		}
		if st, b := g.token(t, d.c, d.device); st == 200 {
			t.Fatal("join token after end", d.device, b)
		}
	}
	if again := g.load(t); again.Version != call.Version || again.LifecycleVersion != call.LifecycleVersion {
		t.Fatal("a refused answer changed the ended call")
	}
	if n := len(g.events(t, "call_ended")); n != 1 {
		t.Fatal("terminal events after end", n)
	}
}

func answerAfterCancel(t *testing.T) {
	g := newLifecycleFixture(t, "dm")
	if st, _ := g.token(t, g.ownerC, g.ownerDevice); st != 200 {
		t.Fatal("caller token", st)
	}
	financeOK(t, g.s, "POST", g.path("/end"), map[string]any{"expectedVersion": 1}, g.ownerC)
	call := g.load(t)
	if call.Phase != callPhaseCancelled || call.State != "ended" || call.EndReason != "caller_cancelled" {
		t.Fatalf("cancel before answer %+v", call)
	}
	if st, code, _ := g.answer(t, g.webC, g.web); st != 410 || code != "call_ended" {
		t.Fatal("answer after cancel", st, code)
	}
	if audits := connectAudits(t, g.s, g.cid, "connect_call_cancelled"); len(audits) != 1 {
		t.Fatalf("cancel audit %v", audits)
	}
	if n := len(g.events(t, "call_ended")); n != 1 {
		t.Fatal("cancel must produce one terminal event", n)
	}
	if st, _, _ := req(t, g.s, "POST", g.path("/answer"), map[string]any{"deviceId": g.web}, nil); st != 401 {
		t.Fatal("anonymous answer", st)
	}
}

// T028.02/.03: signaling, media-active and first audio/video are separate,
// persisted with reasons and history; the call is active only once both
// humans are media-active.
func TestParticipantStatesSeparateSignalingMediaAndFirstFrame(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	_, caller := f.token(t, f.ownerC, f.ownerDevice)
	callerRes := caller["participant"].(map[string]any)["reservationId"].(string)
	st, _, bob := f.answer(t, f.webC, f.web)
	if st != 200 {
		t.Fatal(st)
	}
	if st, _ := f.token(t, f.webC, f.web); st != 200 {
		t.Fatal(st)
	}
	f.mustReport(t, f.webC, f.web, bob, 1, "signaling", "")
	p := f.participant(t, f.member)
	if p.State != participantConnecting || p.SignalingAt == nil || p.MediaActiveAt != nil {
		t.Fatalf("signaling only %+v", p)
	}
	f.mustReport(t, f.webC, f.web, bob, 2, "media_active", "")
	if f.load(t).Phase != callPhaseConnecting {
		t.Fatal("call active with one media-active human")
	}
	f.mustReport(t, f.ownerC, f.ownerDevice, callerRes, 1, "media_active", "")
	call := f.load(t)
	if call.Phase != callPhaseActive || call.ConnectedAt == nil || call.State != "active" {
		t.Fatalf("both media-active %+v", call)
	}
	f.mustReport(t, f.webC, f.web, bob, 3, "first_audio", "")
	p = f.participant(t, f.member)
	if p.FirstAudioAt == nil || p.FirstVideoAt != nil || p.MediaActiveAt == nil || p.State != participantMediaActive {
		t.Fatalf("first audio %+v", p)
	}
	// Duplicate (same seq) and stale (lower seq) reports change nothing.
	before := f.history(t, f.member)
	if b := f.mustReport(t, f.webC, f.web, bob, 3, "first_audio", ""); b["duplicate"] != true {
		t.Fatal("duplicate report not flagged", b)
	}
	if b := f.mustReport(t, f.webC, f.web, bob, 2, "reconnecting", "network_lost"); b["duplicate"] != true {
		t.Fatal("out-of-order report applied", b)
	}
	if after := f.history(t, f.member); len(after) != len(before) {
		t.Fatalf("history grew on duplicates %v -> %v", before, after)
	}
	f.mustReport(t, f.webC, f.web, bob, 4, "first_video", "")
	f.mustReport(t, f.webC, f.web, bob, 5, "reconnecting", "network_lost")
	if call := f.load(t); call.Phase != callPhaseReconnecting {
		t.Fatal("reconnecting participant must move the call to reconnecting", call.Phase)
	}
	f.mustReport(t, f.webC, f.web, bob, 6, "media_active", "")
	if call := f.load(t); call.Phase != callPhaseActive {
		t.Fatal("return within grace must restore active", call.Phase)
	}
	want := []string{"accepted:accepted:server", "signaling:connecting:client", "media_active:media_active:client", "first_audio:media_active:client",
		"first_video:media_active:client", "reconnecting:reconnecting:client", "media_active:media_active:client"}
	if got := f.history(t, f.member); fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("history\n got %v\nwant %v", got, want)
	}
	// Reports name the current reservation: another device or an old id is refused.
	if st, b := f.report(t, f.phoneC, f.phone, bob, 7, "media_active", ""); st != 409 || errorCode(b) != "stale_reservation" {
		t.Fatal("report from a device without the reservation", st, b)
	}
	if st, _ := f.report(t, f.webC, f.web, bob, 7, "dancing", ""); st != 422 {
		t.Fatal("unknown report event", st)
	}
	if st, _ := f.report(t, f.webC, f.web, bob, 7, "left", "free text reason"); st != 422 {
		t.Fatal("reason outside the fixed classes", st)
	}
	// The call view lists every participant without other people's devices.
	view := financeOK(t, f.s, "GET", f.path(""), nil, f.ownerC)
	if view["call"].(map[string]any)["phase"] != callPhaseActive {
		t.Fatal("call view", view)
	}
	for _, raw := range view["participants"].([]any) {
		row := raw.(map[string]any)
		if row["userId"] == f.member && (row["deviceId"] != nil || row["reservationId"] != nil) {
			t.Fatal("other participant's device exposed", row)
		}
		if row["userId"] == f.owner && row["reservationId"] != callerRes {
			t.Fatal("own reservation missing from the view", row)
		}
	}
}

// T028.04 / E015: the last explicit leave ends an answered call once;
// duplicate leaves and later provider events change nothing.
func TestLastLeaveEndsCallOnceAndDuplicatesAreIdempotent(t *testing.T) {
	f := newLifecycleFixture(t, "group")
	_, caller := f.token(t, f.ownerC, f.ownerDevice)
	callerRes := caller["participant"].(map[string]any)["reservationId"].(string)
	_, _, bob := f.answer(t, f.webC, f.web)
	f.mustReport(t, f.webC, f.web, bob, 1, "media_active", "")
	f.mustReport(t, f.ownerC, f.ownerDevice, callerRes, 1, "media_active", "")
	f.mustReport(t, f.webC, f.web, bob, 2, "left", "user_left")
	if call := f.load(t); call.State != "active" || call.Phase != callPhaseActive {
		t.Fatalf("one leave ended the call %+v", call)
	}
	if b := f.mustReport(t, f.webC, f.web, bob, 2, "left", "user_left"); b["duplicate"] != true {
		t.Fatal("duplicate leave", b)
	}
	f.mustReport(t, f.ownerC, f.ownerDevice, callerRes, 2, "left", "user_left")
	call := f.load(t)
	if call.State != "ended" || call.Phase != callPhaseEnded || call.EndReason != "last_leave" || call.Version != 2 {
		t.Fatalf("last leave %+v", call)
	}
	if n := len(f.events(t, "call_ended", "call_missed")); n != 1 {
		t.Fatal("terminal events", n)
	}
	if st, b := f.report(t, f.ownerC, f.ownerDevice, callerRes, 3, "left", "user_left"); st != 410 || errorCode(b) != "call_ended" {
		t.Fatal("report after end", st, b)
	}
	var grants, jobs int64
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND active=?", f.call, true).Count(&grants)
	f.s.db.Model(&CommunicationCallJob{}).Where("call_id=? AND operation=?", f.call, "DeleteRoom").Count(&jobs)
	if grants != 0 || jobs != 1 {
		t.Fatal("grants or room cleanup", grants, jobs)
	}
	if n, _ := f.s.RunCallOccupancy(t.Context(), time.Now().UTC().Add(time.Minute)); n != 0 {
		t.Fatal("occupancy ended a terminal call again")
	}
	if n, _ := f.s.RunMissedCalls(t.Context(), time.Now().UTC().Add(2*time.Minute)); n != 0 || len(f.events(t, "call_ended", "call_missed")) != 1 {
		t.Fatal("sweeper produced a second outcome")
	}
}

// The caller hanging up while it still rings cancels it for everyone.
func TestCallerLeavingWhileRingingCancels(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	_, caller := f.token(t, f.ownerC, f.ownerDevice)
	res := caller["participant"].(map[string]any)["reservationId"].(string)
	f.mustReport(t, f.ownerC, f.ownerDevice, res, 1, "left", "user_left")
	call := f.load(t)
	if call.Phase != callPhaseCancelled || call.EndReason != "caller_left" || call.State != "ended" {
		t.Fatalf("caller left while ringing %+v", call)
	}
	if f.incoming(t, f.webC) != 0 {
		t.Fatal("callee still rings after the caller left")
	}
}

// Ring timeout: a fresh reservation holds the call open for the connect
// window; an answer that never signals ends as missed (connect_timeout).
func TestMissedSweeperRespectsFreshReservationAndConnectTimeout(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Update("created_at", time.Now().UTC().Add(-59*time.Second).Format(time.RFC3339Nano))
	if st, _, _ := f.answer(t, f.webC, f.web); st != 200 {
		t.Fatal(st)
	}
	now := time.Now().UTC()
	if n, e := f.s.RunMissedCalls(t.Context(), now.Add(5*time.Second)); e != nil || n != 0 {
		t.Fatal("call with a fresh reservation marked missed", n, e)
	}
	if n, e := f.s.RunMissedCalls(t.Context(), now.Add(callConnectWindow+time.Second)); e != nil || n != 1 {
		t.Fatal("unconnected answer not closed", n, e)
	}
	call := f.load(t)
	if call.Phase != callPhaseMissed || call.State != "missed" || call.EndReason != "connect_timeout" {
		t.Fatalf("connect timeout %+v", call)
	}
	if p := f.participant(t, f.member); p.State != participantLeft || p.Reason != "connect_timeout" {
		t.Fatalf("participant after connect timeout %+v", p)
	}
	t.Run("ring_timeout", func(t *testing.T) {
		g := newLifecycleFixture(t, "dm")
		if n, e := g.s.RunMissedCalls(t.Context(), time.Now().UTC().Add(61*time.Second)); e != nil || n != 1 {
			t.Fatal(n, e)
		}
		if call := g.load(t); call.Phase != callPhaseMissed || call.EndReason != "ring_timeout" {
			t.Fatalf("ring timeout %+v", call)
		}
	})
}

// The reservation is a transport fence. A device whose session ended loses
// it to the person's other device; the old grant stops authorizing.
func TestReservationFenceAndStaleTakeover(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	if st, _, _ := f.answer(t, f.phoneC, f.phone); st != 200 {
		t.Fatal(st)
	}
	_, joined := f.token(t, f.phoneC, f.phone)
	claims, e := parseCallToken(joined["token"].(string), testLiveKitSecret, testLiveKitKey)
	if e != nil {
		t.Fatal(e)
	}
	if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, f.call, true); e != nil {
		t.Fatal("reserved device cannot connect", e)
	}
	if st, code, _ := f.answer(t, f.webC, f.web); st != 409 || code != "answered_elsewhere" {
		t.Fatal("live reservation taken over", st, code)
	}
	financeOK(t, f.s, "POST", "/api/auth/logout", nil, f.phoneC)
	if st, _, _ := f.answer(t, f.webC, f.web); st != 200 {
		t.Fatal("stale reservation (session ended) not released to the other device", st)
	}
	if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, f.call, false); e == nil {
		t.Fatal("old device's grant still authorizes after takeover")
	}
	var active int64
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND device_id=? AND active=?", f.call, f.phone, true).Count(&active)
	if active != 0 {
		t.Fatal("old device grant still active")
	}
	audits := connectAudits(t, f.s, f.cid, "connect_call_answered")
	takeovers := 0
	for _, a := range audits {
		if a["before"].(map[string]any)["takeover"] == true {
			takeovers++
		}
	}
	if len(audits) != 2 || takeovers != 1 {
		t.Fatalf("takeover audit %v", audits)
	}
}

// Provider events: participant_joined is signaling only, participant_left is
// a reconnect (never an end); egress bots are not counted as humans.
func TestProviderParticipantEventsAndBotOccupancy(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	f.answer(t, f.webC, f.web)
	_, joined := f.token(t, f.webC, f.web)
	claims, _ := parseCallToken(joined["token"].(string), testLiveKitSecret, testLiveKitKey)
	room := f.load(t).Room
	identity := func(event, id, who string, participants int) []byte {
		body := liveKitEvent(event, id, room, "RM_1", 1000, participants)
		return []byte(strings.Replace(string(body), `"identity":"someone"`, `"identity":"`+who+`"`, 1))
	}
	deliverLiveKit(t, f.s, identity("participant_joined", "EV_j", claims.Subject, 1))
	p := f.participant(t, f.member)
	if p.State != participantConnecting || p.SignalingAt == nil || p.MediaActiveAt != nil {
		t.Fatalf("provider join %+v", p)
	}
	deliverLiveKit(t, f.s, identity("participant_joined", "EV_j", claims.Subject, 1)) // redelivery
	deliverLiveKit(t, f.s, identity("participant_left", "EV_l", claims.Subject, 0))
	p = f.participant(t, f.member)
	if p.State != participantReconnecting || p.Reason != "provider_left" {
		t.Fatalf("provider leave %+v", p)
	}
	if call := f.load(t); call.State != "active" {
		t.Fatal("a provider event ended the call")
	}
	deliverLiveKit(t, f.s, identity("participant_joined", "EV_x", "intruder.device.grant", 1))
	if p := f.participant(t, f.member); p.State != participantReconnecting {
		t.Fatal("unknown identity changed a participant")
	}
	if got := f.history(t, f.member); fmt.Sprint(got) != fmt.Sprint([]string{"accepted:accepted:server", "signaling:connecting:provider", "reconnecting:reconnecting:provider"}) {
		t.Fatalf("history %v", got)
	}
	humans := liveKitHumanCount([]liveKitParticipant{{Identity: "a"}, {Identity: "rec", Kind: "EGRESS"}, {Identity: "ai", Kind: float64(4)}, {Identity: "sip", Kind: "SIP"}})
	if humans != 2 {
		t.Fatal("humans", humans)
	}
}

// Group decline is local and stops the decliner's other devices; a DM
// decline ends the call as declined.
func TestDeclineGroupLocalAndDirectEnds(t *testing.T) {
	f := newLifecycleFixture(t, "group")
	financeOK(t, f.s, "POST", f.path("/decline"), nil, f.phoneC)
	if call := f.load(t); call.Phase != callPhaseRinging || call.State != "active" {
		t.Fatalf("group decline ended the call %+v", call)
	}
	if f.incoming(t, f.webC) != 0 {
		t.Fatal("decliner's web keeps ringing")
	}
	if p := f.participant(t, f.member); p.State != participantDeclined {
		t.Fatalf("decline state %+v", p)
	}
	if got := f.audiences(t, eventCallInvitationChanged); fmt.Sprint(got) != fmt.Sprint([][]string{{f.member}}) {
		t.Fatal("decline must tell only the decliner's devices", got)
	}
	// A group decliner may still join the call later.
	if st, _, _ := f.answer(t, f.webC, f.web); st != 200 {
		t.Fatal("group decliner cannot join", st)
	}
	t.Run("dm", func(t *testing.T) {
		g := newLifecycleFixture(t, "dm")
		financeOK(t, g.s, "POST", g.path("/decline"), nil, g.webC)
		call := g.load(t)
		if call.Phase != callPhaseDeclined || call.State != "ended" || call.EndReason != "declined" {
			t.Fatalf("dm decline %+v", call)
		}
		if audits := connectAudits(t, g.s, g.cid, "connect_call_declined"); len(audits) != 1 {
			t.Fatalf("decline audit %v", audits)
		}
	})
}

// Access is rechecked at the moment of each action; removal ends the
// participant with a fixed reason.
func TestCallLifecycleAccessIsFailClosed(t *testing.T) {
	f := newLifecycleFixture(t, "group")
	addPerson(t, f.s, f.ownerC, f.cid, "outsider@example.com", "member")
	outsider := login(t, f.s, "outsider@example.com")
	outsiderDevice := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Outsider"}, outsider)["id"].(string)
	for _, probe := range []struct {
		method, path string
		body         any
	}{{"GET", f.path(""), nil}, {"POST", f.path("/answer"), map[string]any{"deviceId": outsiderDevice}},
		{"POST", f.path("/participant"), map[string]any{"deviceId": outsiderDevice, "reservationId": "x", "seq": 1, "event": "left"}}} {
		if st, _, _ := req(t, f.s, probe.method, probe.path, probe.body, outsider); st != 404 {
			t.Fatal("outsider", probe.path, st)
		}
	}
	_, _, bob := f.answer(t, f.webC, f.web)
	f.token(t, f.webC, f.web)
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/members", map[string]any{"expectedVersion": 1, "userId": f.member, "role": "member", "active": false}, f.ownerC)
	if p := f.participant(t, f.member); p.State != participantLeft || p.Reason != "access_revoked" {
		t.Fatalf("removed participant %+v", p)
	}
	if st, _ := f.report(t, f.webC, f.web, bob, 1, "media_active", ""); st != 404 {
		t.Fatal("removed member reported", st)
	}
	if st, _, _ := f.answer(t, f.webC, f.web); st != 404 {
		t.Fatal("removed member answered", st)
	}
}

// Migration 81 is mirrored byte for byte into encore/api/migrations and, on
// PostgreSQL, goes down and up again without losing a call: rows written
// before it keep their legacy state and read with an empty phase (derived in code).
func TestCallLifecycleMigration81DownUp(t *testing.T) {
	for _, name := range []string{"81_call_lifecycle.up.sql", "81_call_lifecycle.down.sql"} {
		a, e := os.ReadFile("../migrations/" + name)
		if e != nil {
			t.Fatal(e)
		}
		b, e := os.ReadFile("../../encore/api/migrations/" + name)
		if e != nil || !bytes.Equal(a, b) {
			t.Fatal("migration 81 mirror differs", name, e)
		}
	}
	if os.Getenv("TEST_DATABASE_URL") == "" {
		return
	}
	f := newLifecycleFixture(t, "dm")
	// The checks on the existing calls table are added NOT VALID (no scan
	// under ACCESS EXCLUSIVE); the online runner validates them (below).
	for _, name := range []string{"communication_calls_phase_check", "communication_calls_lifecycle_version_check"} {
		var validated []bool
		if e := f.s.db.Raw("SELECT convalidated FROM pg_constraint WHERE conname=? AND conrelid='communication_calls'::regclass", name).Scan(&validated).Error; e != nil || len(validated) != 1 || validated[0] {
			t.Fatal("constraint must exist and be NOT VALID", name, validated, e)
		}
	}
	// Fix round 2: the job CHECK of communication_job_failures allows the
	// participant expiry sweeper (replaced NOT VALID) and still bounds jobs.
	var jobCheck []bool
	if e := f.s.db.Raw("SELECT convalidated FROM pg_constraint WHERE conname='communication_job_failures_job_check' AND conrelid='communication_job_failures'::regclass").Scan(&jobCheck).Error; e != nil || len(jobCheck) != 1 || jobCheck[0] {
		t.Fatal("job check must exist and be NOT VALID", jobCheck, e)
	}
	jobFailure := func(job, item string) error {
		return f.s.db.Exec("INSERT INTO communication_job_failures(job,item_id,retry_at) VALUES(?,?,now())", job, item).Error
	}
	if e := jobFailure(jobParticipantExpiry, "expiry-1"); e != nil {
		t.Fatal("participant_expiry job refused", e)
	}
	// Migration 99 expanded the allowlist to well-formed worker names.
	if e := jobFailure("bad job", "bogus-1"); e == nil {
		t.Fatal("malformed job accepted by the current schema")
	}
	down, _ := os.ReadFile("../migrations/81_call_lifecycle.down.sql")
	up, _ := os.ReadFile("../migrations/81_call_lifecycle.up.sql")
	// Later migrations that extend 81's tables go down first and up last, as a
	// real rollback and re-apply would run them (T033: migration 88).
	if e := f.s.db.Exec(migration88(t, "down")).Error; e != nil {
		t.Fatal(e)
	}
	if e := f.s.db.Exec(string(down)).Error; e != nil {
		t.Fatal(e)
	}
	var state string
	if e := f.s.db.Raw("SELECT state FROM communication_calls WHERE id=?", f.call).Scan(&state).Error; e != nil || state != "active" {
		t.Fatal("call lost by down migration", state, e)
	}
	if e := jobFailure(jobParticipantExpiry, "expiry-2"); e == nil {
		t.Fatal("participant_expiry job accepted after down")
	}
	if e := jobFailure(jobMissedCalls, "missed-1"); e != nil {
		t.Fatal("down migration lost the old jobs", e)
	}
	if e := f.s.db.Exec(string(up)).Error; e != nil {
		t.Fatal(e)
	}
	if e := f.s.db.Exec(migration88(t, "up")).Error; e != nil {
		t.Fatal(e)
	}
	call := f.load(t)
	if call.Phase != "" || callPhase(call) != callPhaseRinging || call.State != "active" {
		t.Fatalf("legacy row after up: phase %q derived %s state %s", call.Phase, callPhase(call), call.State)
	}
	if e := f.s.db.Exec("UPDATE communication_calls SET phase='bogus' WHERE id=?", f.call).Error; e == nil {
		t.Fatal("unbounded phase accepted")
	}
	if e := f.s.db.Exec("INSERT INTO communication_call_participants(call_id,user_id,company_id,conversation_id,state) VALUES(?,?,?,?,'bogus')", f.call, f.member, f.cid, f.conv).Error; e == nil {
		t.Fatal("unbounded participant state accepted")
	}
	if e := jobFailure(jobParticipantExpiry, "expiry-3"); e != nil {
		t.Fatal("participant_expiry job refused after down/up", e)
	}
	if e := jobFailure("bogus", "bogus-2"); e == nil {
		t.Fatal("unlisted job accepted by migration 81")
	}
	// The lifecycle works on the re-created schema.
	if st, _, _ := f.answer(t, f.webC, f.web); st != 200 {
		t.Fatal("answer after down/up", st)
	}
	for _, sql := range []string{migration88(t, "down"), string(down), string(up), migration88(t, "up")} {
		if e := f.s.db.Exec(sql).Error; e != nil {
			t.Fatal(e)
		}
	}
	// The online runner validates the three NOT VALID checks (registered in
	// migrations.OnlineConstraints) without rewriting a row.
	if _, e := migrations.ApplyOnline(context.Background(), f.s.db); e != nil {
		t.Fatal("online validation", e)
	}
	for _, name := range []string{"communication_calls_phase_check", "communication_calls_lifecycle_version_check", "communication_job_failures_job_check"} {
		var validated []bool
		if e := f.s.db.Raw("SELECT convalidated FROM pg_constraint WHERE conname=? AND connamespace=current_schema()::regnamespace", name).Scan(&validated).Error; e != nil || len(validated) != 1 || !validated[0] {
			t.Fatal("constraint not validated online", name, validated, e)
		}
	}
}

// A call written before migration 81 (empty phase, no participant rows) is
// still ringing at upgrade time: it can be answered, joined and ended.
func TestLegacyRingingCallIsAnsweredThroughTheLifecycle(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	if e := f.s.db.Exec("UPDATE communication_calls SET phase='', lifecycle_version=0 WHERE id=?", f.call).Error; e != nil {
		t.Fatal(e)
	}
	if e := f.s.db.Where("call_id=?", f.call).Delete(&CommunicationCallParticipant{}).Error; e != nil {
		t.Fatal(e)
	}
	if st, code, reservation := f.answer(t, f.webC, f.web); st != 200 || reservation == "" {
		t.Fatal("legacy ringing call not answerable", st, code)
	}
	call := f.load(t)
	if call.Phase != callPhaseConnecting || call.AnsweredAt == nil || call.State != "active" {
		t.Fatalf("legacy call after answer %+v", call)
	}
	if st, b := f.token(t, f.webC, f.web); st != 200 || b["token"] == "" {
		t.Fatal("legacy call join", st, b)
	}
}
