package platform

import (
	"fmt"
	"testing"
	"time"
)

// sessionFixture is a media-active callee (Bob on web) whose current grant
// joined the provider in session s1 a minute ago.
func sessionFixture(t *testing.T) (f *lifecycleFixture, bob, identity string, joinedS1 int64) {
	t.Helper()
	f = newLifecycleFixture(t, "dm")
	_, bob = f.active(t)
	_, token := f.token(t, f.webC, f.web)
	identity = f.grantIdentity(t, token)
	start := time.Now().Add(-time.Minute)
	joinedS1 = start.UnixMilli()
	deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_joined", "EV_s1", identity, "PA_s1", joinedS1, start.Unix(), 2))
	if p := f.participant(t, f.member); p.State != participantMediaActive || p.ProviderSID != "PA_s1" {
		t.Fatalf("fixture %+v", p)
	}
	return f, bob, identity, joinedS1
}

// Fix round 3, review I1: provider sessions are ordered by their join time,
// event times only within one session.
func TestProviderSessionsAreOrderedByJoinTime(t *testing.T) {
	t.Run("variant A: the old leave stamped later arrives before the new join", func(t *testing.T) {
		f, _, identity, joinedS1 := sessionFixture(t)
		T := time.Now().Unix() + 5
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_s1_left", identity, "PA_s1", joinedS1, T+1, 1))
		if p := f.participant(t, f.member); p.State != participantReconnecting || p.ProviderLeftFrom != participantMediaActive {
			t.Fatalf("leave of the current session %+v", p)
		}
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_joined", "EV_s2", identity, "PA_s2", time.Now().UnixMilli()+2000, T, 2))
		p := f.participant(t, f.member)
		if p.State != participantMediaActive || p.Reason != "provider_rejoined" || p.ProviderSID != "PA_s2" || p.ProviderEventAt != T {
			t.Fatalf("the newer session's join was dropped %+v", p)
		}
		if call := f.load(t); call.State != "active" || call.Phase != callPhaseActive {
			t.Fatalf("call after the handover %+v", call)
		}
		f.age(t, f.member, time.Hour)
		if n, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().UTC().Add(time.Hour)); e != nil || n != 0 {
			t.Fatal("expiry", n, e)
		}
		if p := f.participant(t, f.member); p.State != participantMediaActive {
			t.Fatal("the device on s2 was expired", p.State)
		}
	})
	t.Run("variant B: an ignored leave does not advance the event time", func(t *testing.T) {
		f, bob, identity, joinedS1 := sessionFixture(t)
		f.mustReport(t, f.webC, f.web, bob, 2, "reconnecting", "network_lost")
		f.mustReport(t, f.webC, f.web, bob, 3, "media_active", "")
		before := f.participant(t, f.member)
		R := before.ClientReportAt.Unix()
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_s1_left", identity, "PA_s1", joinedS1, R, 1))
		p := f.participant(t, f.member)
		if p.State != participantMediaActive || p.ProviderEventAt != before.ProviderEventAt || p.ProviderLeftAt == nil {
			t.Fatalf("a held-back leave must not move or advance the event time, only arm: %+v", p)
		}
		// The new session's join, stamped a second earlier, still replaces s1
		// and disarms the check.
		joinedS2 := time.Now().UnixMilli()
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_joined", "EV_s2", identity, "PA_s2", joinedS2, R-1, 2))
		p = f.participant(t, f.member)
		if p.ProviderSID != "PA_s2" || p.ProviderLeftAt != nil || p.State != participantMediaActive {
			t.Fatalf("the earlier-stamped join of the newer session %+v", p)
		}
		// A genuine leave of s2 now moves the device.
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_s2_left", identity, "PA_s2", joinedS2, R+5, 1))
		if p := f.participant(t, f.member); p.State != participantReconnecting || p.Reason != "provider_left" {
			t.Fatalf("a genuine leave of the current session %+v", p)
		}
	})
	t.Run("a late join of an older session does not signal", func(t *testing.T) {
		f, _, identity, joinedS1 := sessionFixture(t)
		T := time.Now().Unix() + 5
		joinedS2 := time.Now().UnixMilli()
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_joined", "EV_s2", identity, "PA_s2", joinedS2, T, 2))
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_s2_left", identity, "PA_s2", joinedS2, T+1, 1))
		before := f.history(t, f.member)
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_joined", "EV_s1_late", identity, "PA_s1", joinedS1, T+5, 2))
		p := f.participant(t, f.member)
		if p.State != participantReconnecting || p.ProviderSID != "PA_s2" || p.ProviderEventAt != T+1 || fmt.Sprint(f.history(t, f.member)) != fmt.Sprint(before) {
			t.Fatalf("a late join of an older session signaled %+v", p)
		}
		// Without a session id, once a session is known: ignored too.
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_joined", "EV_nosid", identity, "", 0, T+6, 2))
		if p := f.participant(t, f.member); p.State != participantReconnecting || p.ProviderSID != "PA_s2" {
			t.Fatalf("a session-less join %+v", p)
		}
		// Without join times the session order falls back to the event time.
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_joined", "EV_s3", identity, "PA_s3", 0, T+7, 2))
		if p := f.participant(t, f.member); p.ProviderSID != "PA_s3" || p.State != participantMediaActive {
			t.Fatalf("a join without join time after the current session %+v", p)
		}
	})
}

// Fix round 3, minor 1: the client-report fence is bounded by the clock skew
// allowance and a held-back leave arms the reconnect check, so a genuine leave
// of the current session is never ignored for good.
func TestHeldBackProviderLeaveArmsTheReconnectCheck(t *testing.T) {
	t.Run("no report and no join: the device is expired after the grace", func(t *testing.T) {
		f, bob, identity, joinedS1 := sessionFixture(t)
		f.mustReport(t, f.webC, f.web, bob, 2, "first_audio", "")
		R := f.participant(t, f.member).ClientReportAt.Unix()
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_left", identity, "PA_s1", joinedS1, R, 1))
		p := f.participant(t, f.member)
		if p.State != participantMediaActive || p.ProviderLeftAt == nil {
			t.Fatalf("held back %+v", p)
		}
		later := time.Now().UTC().Add(callReconnectGrace + time.Second)
		if participantPresent(p, later) {
			t.Fatal("an armed device past the grace still counts as present")
		}
		if n, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().UTC().Add(callReconnectGrace/2)); e != nil || n != 0 {
			t.Fatal("expiry inside the grace", n, e)
		}
		if n, e := f.s.RunCallParticipantExpiry(t.Context(), later); e != nil || n != 1 {
			t.Fatal("expiry after the grace", n, e)
		}
		if p := f.participant(t, f.member); p.State != participantLeft || p.Reason != "reconnect_timeout" {
			t.Fatalf("armed device %+v", p)
		}
	})
	t.Run("a client report since disarms", func(t *testing.T) {
		f, bob, identity, joinedS1 := sessionFixture(t)
		f.mustReport(t, f.webC, f.web, bob, 2, "first_audio", "")
		R := f.participant(t, f.member).ClientReportAt.Unix()
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_left", identity, "PA_s1", joinedS1, R, 1))
		f.mustReport(t, f.webC, f.web, bob, 3, "first_video", "")
		if p := f.participant(t, f.member); p.ProviderLeftAt != nil {
			t.Fatal("a client report must disarm", p.ProviderLeftAt)
		}
		if n, _ := f.s.RunCallParticipantExpiry(t.Context(), time.Now().UTC().Add(time.Hour)); n != 0 {
			t.Fatal("a reporting device was expired", n)
		}
	})
	t.Run("outside the skew bound the leave applies at once", func(t *testing.T) {
		f, bob, identity, joinedS1 := sessionFixture(t)
		f.mustReport(t, f.webC, f.web, bob, 2, "first_audio", "")
		R := f.participant(t, f.member).ClientReportAt.Unix()
		deliverLiveKit(t, f.s, f.providerSessionEvent(t, "participant_left", "EV_left", identity, "PA_s1", joinedS1, R-int64(callProviderClockSkew/time.Second)-1, 1))
		if p := f.participant(t, f.member); p.State != participantReconnecting || p.ProviderLeftAt != nil {
			t.Fatalf("a leave older than the skew bound %+v", p)
		}
	})
}
