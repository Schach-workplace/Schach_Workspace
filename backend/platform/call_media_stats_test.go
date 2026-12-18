package platform

import (
	"bytes"
	"os"
	"testing"
	"time"
)

func (f *lifecycleFixture) stats(t *testing.T, device, reservation string, seq int64, stats map[string]any) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, f.s, "POST", f.path("/participant"), map[string]any{"deviceId": device, "reservationId": reservation, "seq": seq, "event": "stats", "stats": stats}, f.webC)
	return st, b
}

func (f *lifecycleFixture) media(t *testing.T, user string) CommunicationCallMedia {
	t.Helper()
	var m CommunicationCallMedia
	f.s.db.Where("call_id=? AND user_id=?", f.call, user).Limit(1).Find(&m)
	return m
}

func (f *lifecycleFixture) samples(t *testing.T, user string) []CommunicationCallStat {
	t.Helper()
	var rows []CommunicationCallStat
	f.s.db.Where("call_id=? AND user_id=?", f.call, user).Order("created_at,id").Find(&rows)
	return rows
}

// connected answers for Bob on the web device and reports signaling and
// media; it returns Bob's reservation.
func (f *lifecycleFixture) connected(t *testing.T) string {
	t.Helper()
	st, _, bob := f.answer(t, f.webC, f.web)
	if st != 200 {
		t.Fatal(st)
	}
	if st, _ := f.token(t, f.webC, f.web); st != 200 {
		t.Fatal(st)
	}
	f.mustReport(t, f.webC, f.web, bob, 1, "signaling", "")
	f.mustReport(t, f.webC, f.web, bob, 2, "media_active", "")
	return bob
}

// T029.04: decoded first frames are recorded once per reservation, apart
// from T028's subscription-level first_audio/first_video, and never change
// the participant state.
func TestDecodedFirstFramesAreRecordedOnce(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	bob := f.connected(t)
	b := f.mustReport(t, f.webC, f.web, bob, 3, "first_audio_decoded", "")
	if b["ignored"] == true {
		t.Fatal("decoded audio ignored", b)
	}
	if b := f.mustReport(t, f.webC, f.web, bob, 4, "first_audio_decoded", ""); b["ignored"] != true {
		t.Fatal("second decoded audio applied", b)
	}
	f.mustReport(t, f.webC, f.web, bob, 5, "first_video_decoded", "")
	m := f.media(t, f.member)
	if m.FirstAudioDecodedAt == nil || m.FirstVideoDecodedAt == nil || m.ReservationID != bob {
		t.Fatalf("media row %+v", m)
	}
	p := f.participant(t, f.member)
	if p.State != participantMediaActive || p.FirstAudioAt != nil {
		t.Fatalf("decoded frames changed T028 facts %+v", p)
	}
	h := f.history(t, f.member)
	if h[len(h)-2] != "first_audio_decoded:media_active:client" || h[len(h)-1] != "first_video_decoded:media_active:client" {
		t.Fatal("history", h)
	}
	// Before signaling (accepted) a decoded frame is impossible: ignored.
	t.Run("before signaling", func(t *testing.T) {
		g := newLifecycleFixture(t, "dm")
		_, _, res := g.answer(t, g.webC, g.web)
		if b := g.mustReport(t, g.webC, g.web, res, 1, "first_video_decoded", ""); b["ignored"] != true {
			t.Fatal("decoded frame before signaling", b)
		}
	})
}

// T029.04: stats samples are bounded, privacy-safe (closed field set, no
// addresses), rate-limited per reservation and capped per call.
func TestCallStatsAreBoundedPrivateAndRateLimited(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	bob := f.connected(t)
	sample := map[string]any{"kind": "join", "candidateType": "relay", "protocol": "udp", "relayProtocol": "tls", "rttMs": 84, "jitterMs": 12,
		"lossPermille": 15, "inKbps": 640, "outKbps": 512, "frameRate": 24, "frameHeight": 540, "concealedPermille": 3, "quality": "good",
		"signalingMs": 420, "mediaActiveMs": 910, "firstAudioMs": 1100, "firstVideoMs": 1650}
	st, b := f.stats(t, f.web, bob, 3, sample)
	if st != 200 || b["throttled"] == true || b["ignored"] == true {
		t.Fatal("first sample", st, b)
	}
	rows := f.samples(t, f.member)
	if len(rows) != 1 || rows[0].CandidateType != "relay" || rows[0].RelayProtocol != "tls" || *rows[0].RTTMs != 84 || *rows[0].FirstVideoMs != 1650 || rows[0].Kind != "join" {
		t.Fatalf("stored sample %+v", rows)
	}
	m := f.media(t, f.member)
	if m.CandidateType != "relay" || m.StatsCount != 1 || m.SignalingMs == nil || *m.SignalingMs != 420 || m.FirstVideoMs == nil {
		t.Fatalf("summary %+v", m)
	}
	// Within the minimum interval: acknowledged, not stored.
	if st, b := f.stats(t, f.web, bob, 4, map[string]any{"kind": "interval", "rttMs": 90}); st != 200 || b["throttled"] != true {
		t.Fatal("rate limit", st, b)
	}
	if n := len(f.samples(t, f.member)); n != 1 {
		t.Fatal("throttled sample stored", n)
	}
	// Fix round 1: a throttled sample is answered by an unlocked read
	// before the call row lock, so it never advances the report sequence.
	reportSeq := func() int64 {
		var p CommunicationCallParticipant
		if e := f.s.db.First(&p, "call_id=? AND user_id=?", f.call, f.member).Error; e != nil {
			t.Fatal(e)
		}
		return p.ReportSeq
	}
	if n := reportSeq(); n != 3 {
		t.Fatal("throttled sample took the call row lock and advanced the sequence", n)
	}
	// The early answer still enforces the reservation.
	if st, b, _ := req(t, f.s, "POST", f.path("/participant"), map[string]any{"deviceId": f.phone, "reservationId": bob, "seq": 4, "event": "stats", "stats": map[string]any{"kind": "interval"}}, f.phoneC); st != 409 || errorCode(b) != "stale_reservation" {
		t.Fatal("throttled stats from another device", st, b)
	}
	past := time.Now().UTC().Add(-callStatsMinInterval - time.Second)
	f.s.db.Model(&CommunicationCallMedia{}).Where("call_id=? AND user_id=?", f.call, f.member).Update("stats_at", past)
	if st, b := f.stats(t, f.web, bob, 5, map[string]any{"kind": "interval", "candidateType": "host", "protocol": "udp", "rttMs": 30}); st != 200 || b["throttled"] == true {
		t.Fatal("after the interval", st, b)
	}
	if m := f.media(t, f.member); m.CandidateType != "host" || *m.SignalingMs != 420 || m.StatsCount != 2 {
		t.Fatalf("summary keeps the first join timings and follows the route %+v", m)
	}
	// The per-reservation cap.
	f.s.db.Model(&CommunicationCallMedia{}).Where("call_id=? AND user_id=?", f.call, f.member).Updates(map[string]any{"stats_at": past, "stats_count": callStatsMaxSamples})
	if st, b := f.stats(t, f.web, bob, 6, map[string]any{"kind": "interval"}); st != 200 || b["throttled"] != true {
		t.Fatal("cap", st, b)
	}
	if n := reportSeq(); n != 5 {
		t.Fatal("capped sample advanced the sequence", n)
	}
	// Closed vocabulary and ranges: rejected, not capped.
	for _, bad := range []map[string]any{
		{"kind": "burst"},
		{"kind": "interval", "candidateType": "lan"},
		{"kind": "interval", "protocol": "quic"},
		{"kind": "interval", "candidateType": "host", "relayProtocol": "tls"},
		{"kind": "interval", "quality": "superb"},
		{"kind": "interval", "rttMs": -1},
		{"kind": "interval", "lossPermille": 1001},
		{"kind": "interval", "frameHeight": 10000},
		{"kind": "interval", "firstVideoMs": 600001},
	} {
		if st, _ := f.stats(t, f.web, bob, 7, bad); st != 422 {
			t.Fatal("accepted", bad, st)
		}
	}
	// Addresses, ports or any field outside the closed set are refused.
	for _, field := range []string{"address", "ip", "candidateId", "port"} {
		if st, _ := f.stats(t, f.web, bob, 7, map[string]any{"kind": "interval", field: "192.0.2.10"}); st != 400 {
			t.Fatal("unknown stats field accepted", field, st)
		}
	}
	if st, _ := f.report(t, f.webC, f.web, bob, 7, "stats", ""); st != 422 {
		t.Fatal("stats event without a sample", st)
	}
	if st, _, _ := req(t, f.s, "POST", f.path("/participant"), map[string]any{"deviceId": f.web, "reservationId": bob, "seq": 7, "event": "media_active", "stats": map[string]any{"kind": "interval"}}, f.webC); st != 422 {
		t.Fatal("sample on a state report", st)
	}
	// Another device of the person cannot report for the reservation.
	if st, b, _ := req(t, f.s, "POST", f.path("/participant"), map[string]any{"deviceId": f.phone, "reservationId": bob, "seq": 8, "event": "stats", "stats": map[string]any{"kind": "interval"}}, f.phoneC); st != 409 || errorCode(b) != "stale_reservation" {
		t.Fatal("stats from another device", st, b)
	}
	// Stats never surface in the call view.
	view := financeOK(t, f.s, "GET", f.path(""), nil, f.ownerC)
	for _, raw := range view["participants"].([]any) {
		row := raw.(map[string]any)
		for _, key := range []string{"stats", "candidateType", "rttMs"} {
			if row[key] != nil {
				t.Fatal("stats exposed in the call view", row)
			}
		}
	}
}

// A new reservation (rejoin on another device) starts a new media summary.
func TestCallMediaSummaryFollowsTheReservation(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	// The caller stays in the call while Bob moves devices.
	_, caller := f.token(t, f.ownerC, f.ownerDevice)
	f.mustReport(t, f.ownerC, f.ownerDevice, caller["participant"].(map[string]any)["reservationId"].(string), 1, "media_active", "")
	bob := f.connected(t)
	f.mustReport(t, f.webC, f.web, bob, 3, "first_audio_decoded", "")
	f.mustReport(t, f.webC, f.web, bob, 4, "left", "disconnected")
	if f.load(t).State != "active" {
		t.Fatal("call ended while the caller is present")
	}
	st, _, phone := f.answer(t, f.phoneC, f.phone)
	if st != 200 || phone == bob {
		t.Fatal("rejoin", st)
	}
	f.token(t, f.phoneC, f.phone)
	f.mustReport(t, f.phoneC, f.phone, phone, 1, "signaling", "")
	f.mustReport(t, f.phoneC, f.phone, phone, 2, "first_video_decoded", "")
	m := f.media(t, f.member)
	if m.ReservationID != phone || m.FirstAudioDecodedAt != nil || m.FirstVideoDecodedAt == nil {
		t.Fatalf("summary not reset for the new reservation %+v", m)
	}
}

// T029/QA-029-02: a direct call that never connected because a device could
// not reach media (no relay route) fails as "failed" with an actionable
// reason instead of looking connected or cancelled.
func TestConnectivityFailureFailsAnUnconnectedDirectCall(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	_, caller := f.token(t, f.ownerC, f.ownerDevice)
	callerRes := caller["participant"].(map[string]any)["reservationId"].(string)
	f.mustReport(t, f.ownerC, f.ownerDevice, callerRes, 1, "media_active", "")
	st, _, bob := f.answer(t, f.webC, f.web)
	if st != 200 {
		t.Fatal(st)
	}
	f.token(t, f.webC, f.web)
	f.mustReport(t, f.webC, f.web, bob, 1, "signaling", "")
	f.mustReport(t, f.webC, f.web, bob, 2, "left", "connectivity_failed")
	call := f.load(t)
	if call.Phase != callPhaseFailed || call.EndReason != "connectivity_failed" || call.State != legacyCallState(callPhaseFailed) || call.EndedAt == "" {
		t.Fatalf("call %+v", call)
	}
	if n := len(f.events(t, "call_ended", "call_missed")); n != 1 {
		t.Fatal("terminal events", n)
	}
	if a := connectAudits(t, f.s, f.cid, "connect_call_failed"); len(a) != 1 {
		t.Fatal("failure audit", a)
	}
	if st, b := f.report(t, f.ownerC, f.ownerDevice, callerRes, 2, "left", "connectivity_failed"); st != 410 || errorCode(b) != "call_ended" {
		t.Fatal("report after failure", st, b)
	}
}

func TestConnectivityFailureDoesNotFailAConnectedOrGroupCall(t *testing.T) {
	// Connected DM: a later connectivity loss is a leave, not a failed call.
	t.Run("connected direct call", func(t *testing.T) {
		f := newLifecycleFixture(t, "dm")
		_, caller := f.token(t, f.ownerC, f.ownerDevice)
		callerRes := caller["participant"].(map[string]any)["reservationId"].(string)
		f.mustReport(t, f.ownerC, f.ownerDevice, callerRes, 1, "media_active", "")
		bob := f.connected(t)
		if f.load(t).Phase != callPhaseActive {
			t.Fatal("not active")
		}
		f.mustReport(t, f.webC, f.web, bob, 3, "left", "connectivity_failed")
		if call := f.load(t); call.Phase == callPhaseFailed {
			t.Fatal("a connected call was marked failed")
		}
	})
	t.Run("group", func(t *testing.T) {
		// Group, never connected: one person failing while another holds a
		// reservation keeps the call ringing for the others.
		g := newLifecycleFixture(t, "group")
		_, caller := g.token(t, g.ownerC, g.ownerDevice)
		callerRes := caller["participant"].(map[string]any)["reservationId"].(string)
		_, _, res := g.answer(t, g.webC, g.web)
		g.token(t, g.webC, g.web)
		g.mustReport(t, g.webC, g.web, res, 1, "signaling", "")
		g.mustReport(t, g.webC, g.web, res, 2, "left", "connectivity_failed")
		if call := g.load(t); callPhaseTerminal(callPhase(call)) {
			t.Fatal("group call ended by one failure", call.Phase)
		}
		// The last present person failing in a never-connected group call fails it.
		g.mustReport(t, g.ownerC, g.ownerDevice, callerRes, 1, "left", "connectivity_failed")
		if call := g.load(t); call.Phase != callPhaseFailed || call.EndReason != "connectivity_failed" {
			t.Fatal("never-connected group call", call.Phase, call.EndReason)
		}
	})
}

// Stats samples expire after the retention window.
func TestCallStatsRetention(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	bob := f.connected(t)
	if st, _ := f.stats(t, f.web, bob, 3, map[string]any{"kind": "join", "rttMs": 40}); st != 200 {
		t.Fatal(st)
	}
	old := time.Now().UTC().Add(-callStatsRetention - time.Hour)
	f.s.db.Model(&CommunicationCallStat{}).Where("call_id=?", f.call).Update("created_at", old)
	n, e := f.s.RunCallStatsRetention(t.Context(), time.Now().UTC())
	if e != nil || n != 1 {
		t.Fatal("retention", n, e)
	}
	if rows := f.samples(t, f.member); len(rows) != 0 {
		t.Fatal("expired sample kept", rows)
	}
}

// Migration 82 is mirrored byte for byte and goes down and up on PostgreSQL.
func TestCallMediaMigration82DownUp(t *testing.T) {
	for _, name := range []string{"82_call_media_stats.up.sql", "82_call_media_stats.down.sql"} {
		a, e := os.ReadFile("../migrations/" + name)
		if e != nil {
			t.Fatal(e)
		}
		b, e := os.ReadFile("../../encore/api/migrations/" + name)
		if e != nil || !bytes.Equal(a, b) {
			t.Fatal("migration 82 mirror differs", name, e)
		}
	}
	if os.Getenv("TEST_DATABASE_URL") == "" {
		return
	}
	f := newLifecycleFixture(t, "dm")
	bob := f.connected(t)
	down, _ := os.ReadFile("../migrations/82_call_media_stats.down.sql")
	up, _ := os.ReadFile("../migrations/82_call_media_stats.up.sql")
	for _, sql := range []string{string(down), string(up)} {
		if e := f.s.db.Exec(sql).Error; e != nil {
			t.Fatal(e)
		}
	}
	if e := f.s.db.Exec("INSERT INTO communication_call_stats(id,company_id,call_id,user_id,kind,candidate_type,created_at) VALUES('x',?,?,?,'interval','lan',now())", f.cid, f.call, f.member).Error; e == nil {
		t.Fatal("unbounded candidate type accepted")
	}
	if e := f.s.db.Exec("INSERT INTO communication_call_stats(id,company_id,call_id,user_id,kind,rtt_ms,created_at) VALUES('y',?,?,?,'interval',-5,now())", f.cid, f.call, f.member).Error; e == nil {
		t.Fatal("negative rtt accepted")
	}
	if st, b := f.stats(t, f.web, bob, 3, map[string]any{"kind": "join", "candidateType": "srflx", "protocol": "udp", "rttMs": 40}); st != 200 || b["throttled"] == true {
		t.Fatal("stats after down/up", st, b)
	}
	f.mustReport(t, f.webC, f.web, bob, 4, "first_audio_decoded", "")
	for _, sql := range []string{string(down), string(up)} {
		if e := f.s.db.Exec(sql).Error; e != nil {
			t.Fatal(e)
		}
	}
}
