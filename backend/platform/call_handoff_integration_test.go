package platform

import (
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// Batch 2b integration of T033 with the final T028 lifecycle, T030/T031
// native answers, T032 publish sources and T034 sessions. Each test holds one
// resolution of the merge that could otherwise regress silently.

func (f *lifecycleFixture) grant(t *testing.T, answer map[string]any) CommunicationCallGrant {
	t.Helper()
	var grant CommunicationCallGrant
	if e := f.s.db.First(&grant, "id=?", f.claims(t, answer).JWTID).Error; e != nil {
		t.Fatal(e)
	}
	return grant
}

func (f *lifecycleFixture) setParticipant(t *testing.T, user string, columns map[string]any) {
	t.Helper()
	if e := f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, user).UpdateColumns(columns).Error; e != nil {
		t.Fatal(e)
	}
}

// Item 2: /token, /renew and /handoff share one grant issuer. Each grant
// carries the reservation's device epoch, so the gateway admits it, and the
// T032 publish sources, in the token and in the answer.
func TestEveryJoinAnswerCarriesTheDeviceEpochAndPublishSources(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	_, _, bob := f.answer(t, f.webC, f.web)
	st, joined := f.token(t, f.webC, f.web)
	if st != 200 {
		t.Fatal("token", st, joined)
	}
	f.mustReport(t, f.webC, f.web, bob, 1, "media_active", "")
	check := func(name string, answer map[string]any) {
		t.Helper()
		grant, p := f.grant(t, answer), f.participant(t, f.member)
		if p.DeviceEpoch < 1 || grant.DeviceEpoch != p.DeviceEpoch {
			t.Fatalf("%s: grant epoch %d, reservation epoch %d", name, grant.DeviceEpoch, p.DeviceEpoch)
		}
		claims := f.claims(t, answer)
		if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, f.call, true); e != nil {
			t.Fatal(name, "grant refused by the gateway", e)
		}
		publish, _ := answer["publish"].(map[string]any)
		if fmt.Sprint(publish["sources"]) != "[microphone]" || fmt.Sprint(claims.Video["canPublishSources"]) != "[microphone]" {
			t.Fatalf("%s: publish %v, token %v", name, answer["publish"], claims.Video["canPublishSources"])
		}
		if answer["canEnd"] != false {
			t.Fatal(name, "the callee may end the call for everyone")
		}
	}
	check("token", joined)
	st, renewed := f.renew(t, f.webC, f.web, bob, nil)
	if st != 200 {
		t.Fatal("renew", st, renewed)
	}
	check("renew", renewed)
	st, moved := f.handoff(t, f.phoneC, f.phone)
	if st != 200 || moved["handedOff"] != true {
		t.Fatal("handoff", st, moved)
	}
	check("handoff", moved)
}

// Item 3: a new reservation resets every per-reservation column, whatever the
// previous device left there. Only the identity of the row, its version and
// the (bumped) device epoch survive.
func TestAssigningAReservationResetsAllBookkeeping(t *testing.T) {
	old := time.Now().UTC().Add(-time.Hour)
	p := CommunicationCallParticipant{CallID: "c", UserID: "u", CompanyID: "co", ConversationID: "r", State: participantMediaActive, Reason: "provider_left", DeviceID: "phone", ReservationID: "rsv_old",
		ReservationEpoch: 1, ReportSeq: 9, ProviderEventAt: 99, ProviderSID: "PA_old", ProviderJoinedMs: 98, LifecycleReports: false, ProviderLeftFrom: participantMediaActive, Version: 5,
		ReservedAt: &old, SignalingAt: &old, MediaActiveAt: &old, FirstAudioAt: &old, FirstVideoAt: &old, LeftAt: &old, ClientReportAt: &old, ProviderLeftAt: &old, CreatedAt: old, UpdatedAt: old, DeviceEpoch: 3}
	now := time.Now().UTC()
	assignCallReservation(&p, CommunicationDevice{ID: "web"}, 2, "handoff", true, now)
	if p.ReservationID == "" || p.ReservationID == "rsv_old" {
		t.Fatal("reservation id", p.ReservationID)
	}
	want := CommunicationCallParticipant{CallID: "c", UserID: "u", CompanyID: "co", ConversationID: "r", State: participantAccepted, Reason: "handoff", DeviceID: "web", ReservationID: p.ReservationID,
		ReservationEpoch: 2, LifecycleReports: true, Version: 5, ReservedAt: &now, CreatedAt: old, UpdatedAt: now, DeviceEpoch: 4}
	if !reflect.DeepEqual(p, want) {
		t.Fatalf("a value of the old device survived:\n got %+v\nwant %+v", p, want)
	}
	assignCallReservation(&p, CommunicationDevice{ID: "web"}, 2, "", false, now)
	if p.LifecycleReports {
		t.Fatal("a client that declared no reports is expected to report")
	}
}

// Item 3: the handoff stores that reset, and the new device's connecting state
// is bounded even before its first report.
func TestHandoffClearsTheProviderSessionOfTheOldDevice(t *testing.T) {
	f, _, _, _ := sessionFixture(t)
	if _, moved := f.handoff(t, f.phoneC, f.phone); moved["handedOff"] != true {
		t.Fatal("handoff", moved)
	}
	p := f.participant(t, f.member)
	if p.ProviderSID != "" || p.ProviderJoinedMs != 0 || p.ProviderEventAt != 0 || p.ProviderLeftFrom != "" || p.ProviderLeftAt != nil || p.ClientReportAt != nil || !p.LifecycleReports || p.ReportSeq != 0 {
		t.Fatalf("provider or report bookkeeping of the old device survived: %+v", p)
	}
}

// Items 4 and 5: an active grant of an older device epoch (the device left
// and answered again) neither signals nor touches the provider session
// bookkeeping of the reservation that holds the call now.
func TestAnOlderDeviceEpochNeverMovesTheReservation(t *testing.T) {
	f := newLifecycleFixture(t, "group")
	f.token(t, f.ownerC, f.ownerDevice) // Alice keeps the call open.
	_, _, first := f.answer(t, f.webC, f.web)
	_, joined := f.token(t, f.webC, f.web)
	f.mustReport(t, f.webC, f.web, first, 1, "left", "user_left")
	if st, _, _ := f.answer(t, f.webC, f.web); st != 200 {
		t.Fatal("answer again", st)
	}
	stale := f.grant(t, joined)
	if !stale.Active {
		t.Fatal("precondition: the old grant is still active")
	}
	before := f.participant(t, f.member)
	same := func(step string) {
		t.Helper()
		p := f.participant(t, f.member)
		if p.State != participantAccepted || p.SignalingAt != nil || p.ProviderSID != "" || p.ProviderEventAt != 0 || p.Version != before.Version {
			t.Fatalf("%s moved the fresh reservation: %+v", step, p)
		}
	}
	now := time.Now()
	deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_joined", "EV_old_join", stale.Identity, "PA_old", now.UnixMilli(), now.Unix(), 2))
	same("a provider join")
	deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_old_left", stale.Identity, "PA_old", now.UnixMilli(), now.Unix()+1, 1))
	same("a provider leave")
	signal := func(grant CommunicationCallGrant) {
		t.Helper()
		if e := f.s.db.Transaction(func(tx *gorm.DB) error {
			return markParticipantSignaling(tx, grant, "gateway", time.Now().UTC())
		}); e != nil {
			t.Fatal(e)
		}
	}
	signal(stale)
	same("a gateway upgrade")
	// A closed grant of the current epoch does not signal either; the
	// device's current grant does.
	_, fresh := f.token(t, f.webC, f.web)
	current := f.grant(t, fresh)
	closed := current
	closed.Active = false
	signal(closed)
	same("a closed grant")
	signal(current)
	if p := f.participant(t, f.member); p.State != participantConnecting {
		t.Fatalf("the current grant did not signal: %+v", p)
	}
}

// Item 9: media that comes back through a provider session handover
// (provider_rejoined) closes the open measurement like a client report does.
func TestProviderRejoinClosesTheOpenTransition(t *testing.T) {
	f, bob, identity, joinedS1 := sessionFixture(t)
	p := f.participant(t, f.member)
	open := CommunicationCallTransition{ID: "ctr_open", CompanyID: f.cid, CallID: f.call, UserID: f.member, Kind: transitionRenewal, Cause: "network_change", FromDeviceID: f.web, ToDeviceID: f.web,
		FromReservationID: bob, ReservationID: bob, DeviceEpoch: p.DeviceEpoch, StartedAt: time.Now().UTC().Add(-5 * time.Second)}
	if e := f.s.db.Create(&open).Error; e != nil {
		t.Fatal(e)
	}
	T := time.Now().Unix() + 5
	deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_s1_left", identity, "PA_s1", joinedS1, T+1, 1))
	if rows := f.transitions(t, f.member); rows[0].ResumedAt != nil {
		t.Fatal("a provider leave resumed the measurement")
	}
	deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_joined", "EV_s2", identity, "PA_s2", time.Now().UnixMilli()+2000, T, 2))
	if p := f.participant(t, f.member); p.State != participantMediaActive || p.Reason != "provider_rejoined" {
		t.Fatalf("precondition: provider handover %+v", p)
	}
	if rows := f.transitions(t, f.member); len(rows) != 1 || rows[0].ResumedAt == nil || rows[0].ResumeMs == nil || *rows[0].ResumeMs < 5000 {
		t.Fatalf("measurement still open after the rejoin: %+v", rows)
	}
}

// Item 10: renewing replaces the provider session, so its leave bookkeeping
// goes. Otherwise the next join would read as a handover and restore media
// the client never reported, or the held-back leave would expire the device.
func TestRenewalClearsTheProviderLeaveBookkeeping(t *testing.T) {
	t.Run("already reconnecting", func(t *testing.T) {
		f, bob, identity, joinedS1 := sessionFixture(t)
		T := time.Now().Unix() + 5
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_s1_left", identity, "PA_s1", joinedS1, T, 1))
		left := f.participant(t, f.member)
		if left.State != participantReconnecting || left.Reason != "provider_left" || left.ProviderLeftFrom != participantMediaActive {
			t.Fatalf("precondition %+v", left)
		}
		st, renewed := f.renew(t, f.webC, f.web, bob, map[string]any{"cause": "signal_lost"})
		if st != 200 {
			t.Fatal("renew", st, renewed)
		}
		p := f.participant(t, f.member)
		if p.State != participantReconnecting || p.Reason != "grant_renewal" || p.ProviderLeftFrom != "" || p.ProviderLeftAt != nil {
			t.Fatalf("stale provider bookkeeping after the renewal: %+v", p)
		}
		if !p.UpdatedAt.Equal(left.UpdatedAt) {
			t.Fatalf("the renewal extended the reconnect grace: %s -> %s", left.UpdatedAt, p.UpdatedAt)
		}
		// The join of the renewed grant is signaling, never media.
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_joined", "EV_new", f.claims(t, renewed).Subject, "PA_new", time.Now().UnixMilli()+2000, T+1, 2))
		if p := f.participant(t, f.member); p.State != participantConnecting {
			t.Fatalf("the renewed session's join restored media: %+v", p)
		}
	})
	t.Run("media active with a held-back leave", func(t *testing.T) {
		f, bob, _, _ := sessionFixture(t)
		held := time.Now().UTC().Add(-callReconnectGrace + 5*time.Second)
		f.setParticipant(t, f.member, map[string]any{"provider_left_at": held, "provider_left_from": participantMediaActive})
		if st, b := f.renew(t, f.webC, f.web, bob, nil); st != 200 {
			t.Fatal("renew", st, b)
		}
		p := f.participant(t, f.member)
		if p.State != participantReconnecting || p.Reason != "grant_renewal" || p.ProviderLeftAt != nil || p.ProviderLeftFrom != "" {
			t.Fatalf("renewed device keeps the held-back leave: %+v", p)
		}
	})
}

// Item 11: one drop is bounded by the grace from its first renewal, however
// often the device reaches the gateway in between (each upgrade moves it to
// connecting with a new updated_at). Media resets the bound.
func TestRenewalIsBoundedFromTheFirstUnresumedTransition(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	f.token(t, f.ownerC, f.ownerDevice)
	bob := f.connected(t)
	st, renewed := f.renew(t, f.webC, f.web, bob, nil)
	if st != 200 {
		t.Fatal("first renewal", st)
	}
	upgrade := func(answer map[string]any) {
		t.Helper()
		grant := f.grant(t, answer)
		if e := f.s.db.Transaction(func(tx *gorm.DB) error {
			return markParticipantSignaling(tx, grant, "gateway", time.Now().UTC())
		}); e != nil {
			t.Fatal(e)
		}
		if p := f.participant(t, f.member); p.State != participantConnecting {
			t.Fatalf("precondition: flapping device %+v", p)
		}
	}
	upgrade(renewed)
	// Inside the grace another renewal is fine.
	if st, renewed = f.renew(t, f.webC, f.web, bob, nil); st != 200 {
		t.Fatal("renewal inside the grace", st, renewed)
	}
	upgrade(renewed)
	// The first one started a grace ago; the newer one does not extend it.
	first := f.transitions(t, f.member)[0]
	f.s.db.Model(&CommunicationCallTransition{}).Where("id=?", first.ID).Update("started_at", time.Now().UTC().Add(-callReconnectGrace))
	if st, b := f.renew(t, f.webC, f.web, bob, nil); st != 410 || errorCode(b) != "reconnect_expired" {
		t.Fatal("a flapping device renewed past the grace", st, b)
	}
	// The device still holds the reservation; once media is back, the next
	// drop gets its own grace.
	f.mustReport(t, f.webC, f.web, bob, 3, "media_active", "")
	if st, b := f.renew(t, f.webC, f.web, bob, nil); st != 200 {
		t.Fatal("a resumed device cannot renew", st, b)
	}
}

// Item 12: handoffs stay in the history past its cap; renewals do not.
func TestHandoffIsRecordedPastTheHistoryCap(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	f.token(t, f.ownerC, f.ownerDevice)
	bob := f.connected(t)
	old := time.Now().UTC().Add(-time.Minute)
	for i := len(f.history(t, f.member)); i < callParticipantHistoryCap; i++ {
		if e := f.s.db.Create(&CommunicationCallParticipantEvent{ID: fmt.Sprintf("cpe_fill_%d", i), CompanyID: f.cid, CallID: f.call, UserID: f.member, Event: participantReconnecting, Source: "client", CreatedAt: old}).Error; e != nil {
			t.Fatal(e)
		}
	}
	if st, b := f.renew(t, f.webC, f.web, bob, nil); st != 200 {
		t.Fatal("renew", st, b)
	}
	if _, moved := f.handoff(t, f.phoneC, f.phone); moved["handedOff"] != true {
		t.Fatal("handoff", moved)
	}
	history := strings.Join(f.history(t, f.member), ",")
	if strings.Contains(history, "grant_renewed") || !strings.Contains(history, "handoff:accepted:server") {
		t.Fatal("history past the cap", history)
	}
}

// Item 6: the revocation sweep read a grant that a renewal then replaced. The
// renewal keeps the reservation and its device epoch, so the sweep's late
// verdict on the closed grant must not release the renewed device.
func TestRevocationSweepIgnoresAGrantReplacedByARenewal(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	_, _, bob := f.answer(t, f.webC, f.web)
	_, joined := f.token(t, f.webC, f.web)
	f.mustReport(t, f.webC, f.web, bob, 1, "media_active", "")
	scanned := f.grant(t, joined)
	st, renewed := f.renew(t, f.webC, f.web, bob, nil)
	if st != 200 {
		t.Fatal("renew", st)
	}
	if revoked, e := f.s.revokeCallGrantIfDenied(t.Context(), scanned); e != nil || revoked {
		t.Fatal("the replaced grant counted as revoked", revoked, e)
	}
	if p := f.participant(t, f.member); p.State != participantReconnecting || p.ReservationID != bob {
		t.Fatalf("the replaced grant released the renewed device: %+v", p)
	}
	if e := f.s.authorizeCallGrant(t.Context(), f.claims(t, renewed), f.cid, f.call, true); e != nil {
		t.Fatal("renewed grant refused", e)
	}
}

// T030/T031: an answer taken by the native layer (Telecom, CallKit) holds an
// ordinary reservation. A CallKit release always sends seq 1: it ends its own
// reservation, also after a renewal, but never the one a handoff moved away.
func TestNativeAnswerReleaseAfterRenewalAndHandoff(t *testing.T) {
	answer := func(t *testing.T, f *lifecycleFixture) string {
		t.Helper()
		f.token(t, f.ownerC, f.ownerDevice) // Alice keeps the call open.
		st, b, _ := req(t, f.s, "POST", f.path("/answer"), map[string]any{"deviceId": f.phone, "lifecycleReports": true}, f.phoneC)
		if st != 200 {
			t.Fatal("native answer", st, b)
		}
		if st, b := f.token(t, f.phoneC, f.phone); st != 200 {
			t.Fatal("native token", st, b)
		}
		reservation, _ := reservationOf(b)
		return reservation
	}
	t.Run("renewed", func(t *testing.T) {
		f := newLifecycleFixture(t, "dm")
		reservation := answer(t, f)
		rings := f.ringEvents(t)
		if st, b := f.renew(t, f.phoneC, f.phone, reservation, map[string]any{"cause": "signal_lost"}); st != 200 {
			t.Fatal("renewal of a native answer", st, b)
		}
		if f.ringEvents(t) != rings {
			t.Fatal("the renewal rang")
		}
		f.mustReport(t, f.phoneC, f.phone, reservation, 1, "left", "user_left")
		if p := f.participant(t, f.member); p.State != participantLeft {
			t.Fatalf("release ignored %+v", p)
		}
	})
	t.Run("handed off", func(t *testing.T) {
		f := newLifecycleFixture(t, "dm")
		reservation := answer(t, f)
		rings := f.ringEvents(t)
		if _, moved := f.handoff(t, f.webC, f.web); moved["handedOff"] != true {
			t.Fatal("handoff", moved)
		}
		if st, b := f.report(t, f.phoneC, f.phone, reservation, 1, "left", "user_left"); st != 410 || errorCode(b) != "handed_off" {
			t.Fatal("release of the moved reservation", st, b)
		}
		if p := f.participant(t, f.member); p.DeviceID != f.web || p.State != participantAccepted || p.ReportSeq != 0 {
			t.Fatalf("the phone's release ended the web's call: %+v", p)
		}
		if f.ringEvents(t) != rings || f.incoming(t, f.phoneC) != 0 || f.incoming(t, f.webC) != 0 {
			t.Fatal("the handoff rang")
		}
		var pushes int64
		f.s.db.Model(&CommunicationCallVoIPPush{}).Where("call_id=?", f.call).Count(&pushes)
		if pushes != 0 {
			t.Fatal("the handoff queued a VoIP push", pushes)
		}
	})
}

// T034: renewal and handoff work for a huddle participant. They ring nobody,
// keep one roster entry, never make the first joiner its owner, and the
// session still ends with the last leave.
func TestHuddleRenewalAndHandoff(t *testing.T) {
	f := newHuddleFixture(t, "group")
	call, _ := f.mustStart(t, f.bobC) // Bob (a plain member) is the first joiner.
	f.join(t, call, f.bobC, f.bobD)
	f.join(t, call, f.aliceC, f.aliceD)
	webC := login(t, f.s, "member@example.com")
	web := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Bob web"}, webC)["id"].(string)
	post := func(c *http.Cookie, path string, body map[string]any) (int, map[string]any) {
		t.Helper()
		st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+call+path, body, c)
		return st, b
	}
	quiet := func(step string) {
		t.Helper()
		if n := f.eventCount(t, eventCallStarted, "") + f.eventCount(t, eventCallInvitationChanged, ""); n != 0 {
			t.Fatal(step, "rang", n)
		}
		for _, c := range []*http.Cookie{f.aliceC, f.bobC, webC, f.carolC} {
			if n := incomingCount(t, f, c); n != 0 {
				t.Fatal(step, "shows an incoming call")
			}
		}
		if _, _, users := f.view(t, f.carolC); !sameUsers(users, f.alice, f.bob) {
			t.Fatal(step, "roster", users)
		}
	}
	phone := f.reservations[call+f.bobD]
	st, b := post(f.bobC, "/renew", map[string]any{"deviceId": f.bobD, "reservationId": phone, "cause": "network_change"})
	if st != 200 || b["renewed"] != true || b["canEnd"] != false {
		t.Fatal("huddle renewal", st, b)
	}
	quiet("renewal")
	f.report(t, call, f.bobC, f.bobD, "media_active")
	st, b = post(webC, "/handoff", map[string]any{"deviceId": web})
	if st != 200 || b["handedOff"] != true || b["canEnd"] != false {
		t.Fatal("huddle handoff", st, b)
	}
	quiet("handoff")
	f.reservations[call+web], _ = reservationOf(b)
	if st, b := post(f.bobC, "/participant", map[string]any{"deviceId": f.bobD, "reservationId": phone, "seq": 9, "event": "left", "reason": ""}); st != 410 || errorCode(b) != "handed_off" {
		t.Fatal("old device after the handoff", st, b)
	}
	// Signing the old device out ends its own part only (T034 releases a
	// session participant with its grant; the moved reservation is not its).
	financeOK(t, f.s, "POST", "/api/auth/logout", nil, f.bobC)
	var p CommunicationCallParticipant
	if e := f.s.db.First(&p, "call_id=? AND user_id=?", call, f.bob).Error; e != nil || p.DeviceID != web || p.State != participantAccepted {
		t.Fatalf("signing the old device out released the moved reservation: %+v %v", p, e)
	}
	f.report(t, call, webC, web, "media_active")
	f.report(t, call, webC, web, "left")
	if c := f.load(t, call); c.State != "active" {
		t.Fatal("the huddle ended while Alice is in it", c.EndReason)
	}
	f.report(t, call, f.aliceC, f.aliceD, "left")
	if c := f.load(t, call); c.State != "ended" || c.EndReason != "last_leave" {
		t.Fatalf("huddle after the last leave %+v", c)
	}
}
