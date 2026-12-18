package platform

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"testing"
	"time"
)

// providerEvent is a signed-ready LiveKit participant event for one grant
// identity with an explicit provider time (unix seconds), in one provider
// session per grant.
func (f *lifecycleFixture) providerEvent(t *testing.T, event, id, identity string, at int64, participants int) []byte {
	t.Helper()
	return f.providerSessionEvent(t, event, id, identity, "PA_"+identity[len(identity)-12:], 0, at, participants)
}

// providerSessionEvent names the provider session (sid) and its join time.
func (f *lifecycleFixture) providerSessionEvent(t *testing.T, event, id, identity, sid string, joinedMs, at int64, participants int) []byte {
	t.Helper()
	var payload map[string]any
	if e := json.Unmarshal(liveKitEvent(event, id, f.load(t).Room, "RM_1", 1000, participants), &payload); e != nil {
		t.Fatal(e)
	}
	payload["createdAt"] = fmt.Sprint(at)
	participant := map[string]any{"identity": identity, "sid": sid}
	if joinedMs > 0 {
		participant["joinedAtMs"] = fmt.Sprint(joinedMs)
	}
	payload["participant"] = participant
	body, _ := json.Marshal(payload)
	return body
}

func (f *lifecycleFixture) grantIdentity(t *testing.T, token map[string]any) string {
	t.Helper()
	claims, e := parseCallToken(token["token"].(string), testLiveKitSecret, testLiveKitKey)
	if e != nil {
		t.Fatal(e)
	}
	return claims.Subject
}

// active brings the call to the active phase: Bob (web) and the caller are
// both media-active. It returns both reservations.
func (f *lifecycleFixture) active(t *testing.T) (caller, bob string) {
	t.Helper()
	_, c := f.token(t, f.ownerC, f.ownerDevice)
	caller = c["participant"].(map[string]any)["reservationId"].(string)
	if st, _, r := f.answer(t, f.webC, f.web); st != 200 {
		t.Fatal("answer", st)
	} else {
		bob = r
	}
	f.mustReport(t, f.webC, f.web, bob, 1, "media_active", "")
	f.mustReport(t, f.ownerC, f.ownerDevice, caller, 1, "media_active", "")
	if call := f.load(t); call.Phase != callPhaseActive {
		t.Fatal("call not active", call.Phase)
	}
	return caller, bob
}

// age moves a participant's last change into the past.
func (f *lifecycleFixture) age(t *testing.T, user string, by time.Duration) {
	t.Helper()
	p := f.participant(t, user)
	if e := f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, user).Update("updated_at", p.UpdatedAt.Add(-by)).Error; e != nil {
		t.Fatal(e)
	}
}

// Fix round 1, review I1: a late participant_left of a superseded grant must
// not move the device's live reservation; provider events are ordered by the
// provider time and duplicates are no-ops.
func TestProviderEventsOfStaleGrantsAndOrdering(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	f.active(t)
	_, first := f.token(t, f.webC, f.web)
	old := f.grantIdentity(t, first)
	// The device rejoins with a new token: the first grant is superseded.
	_, second := f.token(t, f.webC, f.web)
	current := f.grantIdentity(t, second)
	if old == current {
		t.Fatal("a new token must carry a new identity")
	}
	base := time.Now().Unix()
	deliverLiveKit(t, f.s, f.providerEvent(t, "participant_left", "EV_old_left", old, base+5, 1))
	deliverLiveKit(t, f.s, f.providerEvent(t, "participant_connection_aborted", "EV_old_abort", old, base+6, 1))
	if p := f.participant(t, f.member); p.State != participantMediaActive {
		t.Fatalf("a superseded grant's leave moved the live reservation %+v", p)
	}
	if call := f.load(t); call.Phase != callPhaseActive {
		t.Fatal("a superseded grant's leave moved the call", call.Phase)
	}
	// Ordered and idempotent on the current grant.
	deliverLiveKit(t, f.s, f.providerEvent(t, "participant_joined", "EV_j1", current, base+10, 2))
	deliverLiveKit(t, f.s, f.providerEvent(t, "participant_joined", "EV_j2", current, base+10, 2))
	before := f.history(t, f.member)
	deliverLiveKit(t, f.s, f.providerEvent(t, "participant_joined", "EV_j3", current, base+11, 2))
	if after := f.history(t, f.member); len(after) != len(before) {
		t.Fatalf("duplicate join grew the history %v -> %v", before, after)
	}
	deliverLiveKit(t, f.s, f.providerEvent(t, "participant_left", "EV_l1", current, base+20, 1))
	deliverLiveKit(t, f.s, f.providerEvent(t, "participant_left", "EV_l2", current, base+21, 1))
	p := f.participant(t, f.member)
	if p.State != participantReconnecting || p.Reason != "provider_left" || p.ProviderEventAt != base+21 {
		t.Fatalf("current grant leave %+v", p)
	}
	reconnects := 0
	for _, h := range f.history(t, f.member) {
		if h == "reconnecting:reconnecting:provider" {
			reconnects++
		}
	}
	if reconnects != 1 {
		t.Fatal("duplicate leave recorded twice", f.history(t, f.member))
	}
	// A join older than the last applied event is late: ignored.
	deliverLiveKit(t, f.s, f.providerEvent(t, "participant_joined", "EV_late", current, base+15, 2))
	if p := f.participant(t, f.member); p.State != participantReconnecting {
		t.Fatal("an older provider join overrode a newer leave", p.State)
	}
	// A newer join is a reconnect: back to connecting (signaling).
	deliverLiveKit(t, f.s, f.providerEvent(t, "participant_joined", "EV_back", current, base+30, 2))
	if p := f.participant(t, f.member); p.State != participantConnecting {
		t.Fatal("provider rejoin", p.State)
	}
	// A takeover deactivates the old device's grant: its events are ignored.
	financeOK(t, f.s, "POST", "/api/auth/logout", nil, f.webC)
	f.age(t, f.member, callConnectWindow+time.Second)
	if st, code, _ := f.answer(t, f.phoneC, f.phone); st != 200 {
		t.Fatal("takeover", st, code)
	}
	deliverLiveKit(t, f.s, f.providerEvent(t, "participant_left", "EV_taken", current, base+40, 1))
	if p := f.participant(t, f.member); p.DeviceID != f.phone || p.State != participantAccepted {
		t.Fatalf("taken-over device's event moved the new reservation %+v", p)
	}
}

// Fix round 1, review I2: reconnecting and connecting are bounded; the
// sweeper ends participations that stopped progressing and settles the call.
func TestParticipantExpiryEndsStalledParticipations(t *testing.T) {
	t.Run("reconnecting past grace then the other disconnects", func(t *testing.T) {
		f := newLifecycleFixture(t, "dm")
		caller, bob := f.active(t)
		f.mustReport(t, f.webC, f.web, bob, 2, "reconnecting", "network_lost")
		f.age(t, f.member, callReconnectGrace+time.Second)
		f.mustReport(t, f.ownerC, f.ownerDevice, caller, 2, "left", "disconnected")
		call := f.load(t)
		if call.State != "ended" || call.Phase != callPhaseEnded || call.EndReason != "last_leave" {
			t.Fatalf("a stalled reconnect kept the call open %+v", call)
		}
		if n := len(f.events(t, "call_ended")); n != 1 {
			t.Fatal("terminal events", n)
		}
	})
	t.Run("reconnecting within grace keeps the call", func(t *testing.T) {
		f := newLifecycleFixture(t, "dm")
		caller, bob := f.active(t)
		f.mustReport(t, f.webC, f.web, bob, 2, "reconnecting", "network_lost")
		if n, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().UTC().Add(callReconnectGrace/2)); e != nil || n != 0 {
			t.Fatal("expiry inside the grace", n, e)
		}
		f.mustReport(t, f.ownerC, f.ownerDevice, caller, 2, "left", "disconnected")
		if call := f.load(t); call.State != "active" {
			t.Fatalf("disconnect ended a call with a reconnecting participant inside grace %+v", call)
		}
		if p := f.participant(t, f.member); p.State != participantReconnecting {
			t.Fatal("participant changed inside grace", p.State)
		}
		f.mustReport(t, f.webC, f.web, bob, 3, "media_active", "")
		if p := f.participant(t, f.member); p.State != participantMediaActive {
			t.Fatal("return within grace", p.State)
		}
	})
	t.Run("connecting past the window is marked left", func(t *testing.T) {
		f := newLifecycleFixture(t, "group")
		_, c := f.token(t, f.ownerC, f.ownerDevice)
		caller := c["participant"].(map[string]any)["reservationId"].(string)
		f.mustReport(t, f.ownerC, f.ownerDevice, caller, 1, "media_active", "")
		_, _, bob := f.answer(t, f.webC, f.web)
		f.mustReport(t, f.webC, f.web, bob, 1, "signaling", "")
		f.age(t, f.member, callConnectWindow+time.Second)
		if n, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().UTC()); e != nil || n != 1 {
			t.Fatal("expiry", n, e)
		}
		if p := f.participant(t, f.member); p.State != participantLeft || p.Reason != "connect_timeout" {
			t.Fatalf("stalled connect %+v", p)
		}
		if call := f.load(t); call.State != "active" {
			t.Fatal("the caller is still in the call", call.Phase)
		}
		if n, _ := f.s.RunCallParticipantExpiry(t.Context(), time.Now().UTC()); n != 0 {
			t.Fatal("expiry is not idempotent", n)
		}
	})
	t.Run("everyone stalled ends the call through finishCall", func(t *testing.T) {
		f := newLifecycleFixture(t, "dm")
		caller, bob := f.active(t)
		f.mustReport(t, f.webC, f.web, bob, 2, "reconnecting", "network_lost")
		f.mustReport(t, f.ownerC, f.ownerDevice, caller, 2, "reconnecting", "network_lost")
		f.age(t, f.member, callReconnectGrace+time.Second)
		f.age(t, f.owner, callReconnectGrace+time.Second)
		if n, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().UTC()); e != nil || n != 2 {
			t.Fatal("expiry", n, e)
		}
		call := f.load(t)
		if call.State != "ended" || call.EndReason != "last_leave" {
			t.Fatalf("nobody left in the call %+v", call)
		}
		for _, user := range []string{f.owner, f.member} {
			if p := f.participant(t, user); p.State != participantLeft || p.Reason != "reconnect_timeout" {
				t.Fatalf("participant %s %+v", user, p)
			}
		}
		var grants int64
		f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND active=?", f.call, true).Count(&grants)
		if grants != 0 || len(f.events(t, "call_ended")) != 1 {
			t.Fatal("finishCall did not run once", grants)
		}
	})
	t.Run("a device that never reported is left to the provider", func(t *testing.T) {
		f := newLifecycleFixture(t, "dm")
		f.token(t, f.ownerC, f.ownerDevice)
		f.answer(t, f.webC, f.web)
		_, joined := f.token(t, f.webC, f.web)
		claims, _ := parseCallToken(joined["token"].(string), testLiveKitSecret, testLiveKitKey)
		if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, f.call, true); e != nil {
			t.Fatal(e)
		}
		// T033: only the active grant of the current device epoch moves the
		// reservation, so the gateway's own grant row is used here.
		var grant CommunicationCallGrant
		if e := f.s.db.First(&grant, "call_id=? AND user_id=? AND device_id=? AND active=?", f.call, f.member, f.web, true).Error; e != nil {
			t.Fatal(e)
		}
		if e := markParticipantSignaling(f.s.db, grant, "gateway", time.Now().UTC()); e != nil {
			t.Fatal(e)
		}
		f.age(t, f.member, time.Hour)
		if n, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().UTC()); e != nil || n != 0 {
			t.Fatal("an older client's connecting device was expired", n, e)
		}
		if p := f.participant(t, f.member); p.State != participantConnecting {
			t.Fatal("older client", p.State)
		}
	})
}

// Fix round 1, review I3: call events reach only the people they concern.
// An answer and a group decline reach only that person's devices; the room
// hears call_state_changed once, when the call first becomes active, and
// reconnect flips are silent. Readers outside the audience never see a
// person-scoped event in live hints or replay.
func TestCallEventAudiencesAndCounts(t *testing.T) {
	f := newLifecycleFixture(t, "group", "carol@example.com")
	carol, carolC := f.extra[0], f.extraC[0]
	financeOK(t, f.s, "POST", f.path("/decline"), nil, carolC)
	_, c := f.token(t, f.ownerC, f.ownerDevice)
	caller := c["participant"].(map[string]any)["reservationId"].(string)
	_, _, bob := f.answer(t, f.webC, f.web)
	if got := f.audiences(t, eventCallInvitationChanged); fmt.Sprint(got) != fmt.Sprint([][]string{{carol}, {f.member}}) {
		t.Fatal("call_invitation_changed audiences", got)
	}
	if n := len(f.events(t, eventCallStateChanged)); n != 0 {
		t.Fatal("room state events before active", n)
	}
	f.mustReport(t, f.webC, f.web, bob, 1, "media_active", "")
	f.mustReport(t, f.ownerC, f.ownerDevice, caller, 1, "media_active", "")
	for seq := int64(2); seq < 8; seq += 2 {
		f.mustReport(t, f.webC, f.web, bob, seq, "reconnecting", "network_lost")
		f.mustReport(t, f.webC, f.web, bob, seq+1, "media_active", "")
	}
	if call := f.load(t); call.Phase != callPhaseActive {
		t.Fatal(call.Phase)
	}
	everyone := []string{f.owner, f.member, carol}
	sort.Strings(everyone)
	if got := f.audiences(t, eventCallStateChanged); fmt.Sprint(got) != fmt.Sprint([][]string{everyone}) {
		t.Fatal("call_state_changed: once, to the room", got)
	}
	// Replay: Carol sees her own decline, never Bob's answer; Bob the reverse.
	kinds := func(cookie *http.Cookie) map[string]int {
		b := financeOK(t, f.s, "GET", f.root+"/conversations/"+f.conv+"/sync", nil, cookie)
		out := map[string]int{}
		for _, raw := range b["events"].([]any) {
			out[raw.(map[string]any)["kind"].(string)]++
		}
		return out
	}
	if k := kinds(carolC); k[eventCallInvitationChanged] != 1 || k[eventCallStateChanged] != 1 {
		t.Fatal("carol replay", k)
	}
	if k := kinds(f.ownerC); k[eventCallInvitationChanged] != 0 || k[eventCallStateChanged] != 1 {
		t.Fatal("caller replay", k)
	}
}

// Fix round 1: participant history is bounded per person and call; a
// reservation and the final leave are always recorded.
func TestParticipantHistoryIsBounded(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	_, bob := f.active(t)
	seq := int64(2)
	for i := 0; i < callParticipantHistoryCap; i++ {
		f.mustReport(t, f.webC, f.web, bob, seq, "reconnecting", "network_lost")
		f.mustReport(t, f.webC, f.web, bob, seq+1, "media_active", "")
		seq += 2
	}
	if p := f.participant(t, f.member); p.State != participantMediaActive {
		t.Fatal("state must keep moving past the cap", p.State)
	}
	f.mustReport(t, f.webC, f.web, bob, seq, "left", "user_left")
	rows := f.history(t, f.member)
	if len(rows) != callParticipantHistoryCap+1 || rows[len(rows)-1] != "left:left:client" || rows[0] != "accepted:accepted:server" {
		t.Fatalf("history %d rows, last %v", len(rows), rows[len(rows)-1])
	}
}
