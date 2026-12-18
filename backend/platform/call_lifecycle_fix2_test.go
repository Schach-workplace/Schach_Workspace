package platform

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

// Fix round 2, review I1: on a full provider reconnect the old session's
// leave and the new session's join can land in the same provider second, in
// either order. A leave of an older session never moves the device; a leave
// that is not after the last client report never does either; a genuine
// leave of the current session still starts the reconnect.
func TestProviderLeaveIsFencedBySessionAndClientReports(t *testing.T) {
	t.Run("same-second reorder keeps the device media_active", func(t *testing.T) {
		f := newLifecycleFixture(t, "dm")
		f.active(t)
		_, token := f.token(t, f.webC, f.web)
		identity := f.grantIdentity(t, token)
		start := time.Now().Add(-time.Minute)
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_joined", "EV_s1", identity, "PA_s1", start.UnixMilli(), start.Unix(), 2))
		// The full reconnect: the new session joins, then the old session's
		// leave arrives, both stamped with the same provider second (later
		// than any client report, so only the session fences the leave).
		at := time.Now().Unix() + 5
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_joined", "EV_s2", identity, "PA_s2", time.Now().UnixMilli()+4000, at, 2))
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_s1_left", identity, "PA_s1", start.UnixMilli(), at, 2))
		p := f.participant(t, f.member)
		if p.State != participantMediaActive || p.ProviderSID != "PA_s2" {
			t.Fatalf("an older session's leave cut the device %+v", p)
		}
		// A late join of the older session does not take the session back.
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_joined", "EV_s1_again", identity, "PA_s1", start.UnixMilli(), at, 2))
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_s1_left2", identity, "PA_s1", start.UnixMilli(), at, 2))
		if p := f.participant(t, f.member); p.State != participantMediaActive || p.ProviderSID != "PA_s2" {
			t.Fatalf("a late join of the old session %+v", p)
		}
		// A malformed (oversized) session id is ignored, not a server error.
		long := strings.Repeat("x", 81)
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_joined", "EV_long", identity, long, 0, at, 2))
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_long_left", identity, long, 0, at, 2))
		if p := f.participant(t, f.member); p.State != participantMediaActive || p.ProviderSID != "PA_s2" {
			t.Fatalf("an oversized session id %+v", p)
		}
		// Never expired: media_active is not a timed state.
		f.age(t, f.member, time.Hour)
		if n, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().UTC().Add(time.Hour)); e != nil || n != 0 {
			t.Fatal("expiry", n, e)
		}
		if p := f.participant(t, f.member); p.State != participantMediaActive {
			t.Fatal("the device was expired", p.State)
		}
		// A genuine leave of the current session still starts the reconnect.
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_s2_left", identity, "PA_s2", 0, at+1, 1))
		if p := f.participant(t, f.member); p.State != participantReconnecting || p.Reason != "provider_left" {
			t.Fatalf("a genuine leave %+v", p)
		}
	})
	t.Run("old leave before the new join is fenced by the client report", func(t *testing.T) {
		f := newLifecycleFixture(t, "dm")
		_, bob := f.active(t)
		_, token := f.token(t, f.webC, f.web)
		identity := f.grantIdentity(t, token)
		start := time.Now().Add(-time.Minute)
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_joined", "EV_s1", identity, "PA_s1", start.UnixMilli(), start.Unix(), 2))
		// The client already saw the reconnect through and reported media.
		f.mustReport(t, f.webC, f.web, bob, 2, "reconnecting", "network_lost")
		f.mustReport(t, f.webC, f.web, bob, 3, "media_active", "")
		reported := f.participant(t, f.member).ClientReportAt
		if reported == nil {
			t.Fatal("client_report_at not recorded")
		}
		// The old session's leave, stamped in the second of that report.
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_s1_left", identity, "PA_s1", start.UnixMilli(), reported.Unix(), 1))
		if p := f.participant(t, f.member); p.State != participantMediaActive {
			t.Fatalf("a leave not after the last client report cut the device %+v", p)
		}
		// A leave strictly after the report is genuine.
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_s1_left_later", identity, "PA_s1", start.UnixMilli(), reported.Unix()+1, 1))
		if p := f.participant(t, f.member); p.State != participantReconnecting {
			t.Fatalf("a leave after the last report %+v", p)
		}
	})
}

// Fix round 2: bookkeeping writes (provider event time, report sequence) do
// not touch updated_at, so duplicates cannot extend the reconnect grace.
func TestBookkeepingDoesNotRestartTheGrace(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	_, bob := f.active(t)
	_, token := f.token(t, f.webC, f.web)
	identity := f.grantIdentity(t, token)
	at := time.Now().Unix() + 5
	deliverLiveKit(t, f.s, f.providerEvent(t, "participant_left", "EV_l1", identity, at, 1))
	if p := f.participant(t, f.member); p.State != participantReconnecting {
		t.Fatal("leave", p.State)
	}
	f.age(t, f.member, callReconnectGrace-2*time.Second)
	aged := f.participant(t, f.member).UpdatedAt
	deliverLiveKit(t, f.s, f.providerEvent(t, "participant_left", "EV_l2", identity, at+1, 1))
	f.mustReport(t, f.webC, f.web, bob, 2, "reconnecting", "network_lost") // same state: no change
	p := f.participant(t, f.member)
	if !p.UpdatedAt.Equal(aged) || p.ProviderEventAt != at+1 || p.ReportSeq != 2 {
		t.Fatalf("bookkeeping refreshed the state age: %v -> %v (%+v)", aged, p.UpdatedAt, p)
	}
	if n, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().UTC().Add(3*time.Second)); e != nil || n != 1 {
		t.Fatal("expiry after the original grace", n, e)
	}
	if p := f.participant(t, f.member); p.State != participantLeft || p.Reason != "reconnect_timeout" {
		t.Fatalf("expired %+v", p)
	}
}

// Fix round 2: the expiry sweeper has its own failure key and clears it.
func TestParticipantExpiryHasItsOwnJobFailures(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	_, bob := f.active(t)
	f.mustReport(t, f.webC, f.web, bob, 2, "reconnecting", "network_lost")
	f.age(t, f.member, callReconnectGrace+time.Second)
	now := time.Now().UTC()
	// A missed-calls backoff of the call does not hold the expiry sweeper,
	// and an expired backoff of the sweeper itself is cleared on success.
	for _, row := range []CommunicationJobFailure{
		{Job: jobMissedCalls, ItemID: f.call, CompanyID: f.cid, Attempts: 3, RetryAt: now.Add(time.Hour), LastError: "failed"},
		{Job: jobParticipantExpiry, ItemID: f.call, CompanyID: f.cid, Attempts: 2, RetryAt: now.Add(-time.Second), LastError: "failed"},
	} {
		if e := f.s.db.Create(&row).Error; e != nil {
			t.Fatal(e)
		}
	}
	if n, e := f.s.RunCallParticipantExpiry(t.Context(), now); e != nil || n != 1 {
		t.Fatal("expiry", n, e)
	}
	var left []CommunicationJobFailure
	f.s.db.Where("item_id=?", f.call).Order("job").Find(&left)
	if len(left) != 1 || left[0].Job != jobMissedCalls {
		t.Fatalf("job failures after a successful sweep %+v", left)
	}
	// A pending backoff of the sweeper holds only the sweeper.
	t.Run("backoff", func(t *testing.T) { expiryBackoff(t, now) })
}

func expiryBackoff(t *testing.T, now time.Time) {
	g := newLifecycleFixture(t, "dm")
	_, gb := g.active(t)
	g.mustReport(t, g.webC, g.web, gb, 2, "reconnecting", "network_lost")
	g.age(t, g.member, callReconnectGrace+time.Second)
	if e := g.s.db.Create(&CommunicationJobFailure{Job: jobParticipantExpiry, ItemID: g.call, CompanyID: g.cid, Attempts: 1, RetryAt: now.Add(time.Hour)}).Error; e != nil {
		t.Fatal(e)
	}
	if n, _ := g.s.RunCallParticipantExpiry(t.Context(), now); n != 0 {
		t.Fatal("a call in backoff was swept", n)
	}
}

// Fix round 2: only a client that never declared lifecycle reports is exempt
// from the connect window; a declaring client that crashed before its first
// report is bounded.
func TestConnectWindowExemptionNeedsAnOldClient(t *testing.T) {
	f := newLifecycleFixture(t, "group")
	_, c := f.token(t, f.ownerC, f.ownerDevice)
	caller := c["participant"].(map[string]any)["reservationId"].(string)
	f.mustReport(t, f.ownerC, f.ownerDevice, caller, 1, "media_active", "")
	st, b, _ := req(t, f.s, "POST", f.path("/token"), map[string]any{"deviceId": f.web, "lifecycleReports": true}, f.webC)
	if st != 200 {
		t.Fatal("token", st, b)
	}
	deliverLiveKit(t, f.s, f.providerEvent(t, "participant_joined", "EV_j", f.grantIdentity(t, b), time.Now().Unix(), 2))
	p := f.participant(t, f.member)
	if p.State != participantConnecting || !p.LifecycleReports || p.ReportSeq != 0 {
		t.Fatalf("declared client %+v", p)
	}
	f.age(t, f.member, callConnectWindow+time.Second)
	if participantPresent(f.participant(t, f.member), time.Now()) {
		t.Fatal("a declared client stuck connecting still counts as present")
	}
	if n, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().UTC()); e != nil || n != 1 {
		t.Fatal("expiry", n, e)
	}
	if p := f.participant(t, f.member); p.State != participantLeft || p.Reason != "connect_timeout" {
		t.Fatalf("crashed declared client %+v", p)
	}
	// The same flag on /answer, kept by the idempotent /token after it.
	t.Run("answer", func(t *testing.T) {
		g := newLifecycleFixture(t, "dm")
		if st, b, _ := req(t, g.s, "POST", g.path("/answer"), map[string]any{"deviceId": g.web, "lifecycleReports": true}, g.webC); st != 200 {
			t.Fatal("answer", st, b)
		}
		g.token(t, g.webC, g.web)
		if p := g.participant(t, g.member); !p.LifecycleReports {
			t.Fatal("the declaration was lost", p)
		}
	})
}

// Fix round 2: a listen-only media_active is told apart, and real media
// clears the mark.
func TestListenOnlyMediaActiveIsMarked(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	_, c := f.token(t, f.ownerC, f.ownerDevice)
	caller := c["participant"].(map[string]any)["reservationId"].(string)
	f.mustReport(t, f.ownerC, f.ownerDevice, caller, 1, "media_active", "")
	_, _, bob := f.answer(t, f.webC, f.web)
	f.mustReport(t, f.webC, f.web, bob, 1, "media_active", "listen_only")
	if p := f.participant(t, f.member); p.State != participantMediaActive || p.Reason != "listen_only" {
		t.Fatalf("listen-only %+v", p)
	}
	if call := f.load(t); call.Phase != callPhaseActive {
		t.Fatal("a listening callee takes part", call.Phase)
	}
	f.mustReport(t, f.webC, f.web, bob, 2, "media_active", "listen_only") // repeat: nothing
	f.mustReport(t, f.webC, f.web, bob, 3, "media_active", "")
	if p := f.participant(t, f.member); p.Reason != "" || p.State != participantMediaActive {
		t.Fatalf("real media %+v", p)
	}
	got := f.history(t, f.member)
	if fmt.Sprint(got) != fmt.Sprint([]string{"accepted:accepted:server", "media_active:media_active:client", "media_active:media_active:client"}) {
		t.Fatal("history", got)
	}
	t.Run("first_audio clears it too", func(t *testing.T) {
		g := newLifecycleFixture(t, "dm")
		_, _, gb := g.answer(t, g.webC, g.web)
		g.mustReport(t, g.webC, g.web, gb, 1, "media_active", "listen_only")
		g.mustReport(t, g.webC, g.web, gb, 2, "first_audio", "")
		if p := g.participant(t, g.member); p.Reason != "" || p.FirstAudioAt == nil {
			t.Fatalf("first audio %+v", p)
		}
	})
}

// Fix round 2: reservations and leaves are bounded too; the history keeps
// how the person first joined and the most recent changes.
func TestParticipantHistoryExemptRowsAreBounded(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	f.active(t)
	for i := 0; i < callParticipantHistoryMax/2+10; i++ {
		st, _, r := f.answer(t, f.webC, f.web)
		if st != 200 {
			t.Fatal("answer", i, st)
		}
		f.mustReport(t, f.webC, f.web, r, 10, "left", "disconnected") // above the first reservation's reports
	}
	rows := f.history(t, f.member)
	if len(rows) != callParticipantHistoryMax {
		t.Fatalf("history holds %d rows, want the bound %d", len(rows), callParticipantHistoryMax)
	}
	if rows[0] != "accepted:accepted:server" || rows[1] != "media_active:media_active:client" || rows[len(rows)-1] != "left:left:client" {
		t.Fatalf("history lost its head or tail (%d rows): %v", len(rows), rows)
	}
}
