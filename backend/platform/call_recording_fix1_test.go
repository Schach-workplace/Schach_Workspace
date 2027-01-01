package platform

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

// T044 fix round 1. Each test names the review item it reproduces.

// due makes every open recording job runnable now.
func (f *recordingFixture) due() {
	f.s.db.Model(&ConnectCallRecordingJob{}).Where("done=?", false).Update("lease_until", nil)
}

// settle drives jobs and the reconciler until nothing is left to do.
func (f *recordingFixture) settle() {
	f.t.Helper()
	for i := 0; i < 4; i++ {
		f.due()
		f.jobs()
		f.s.db.Model(&ConnectCallRecording{}).Where("1=1").UpdateColumn("egress_checked_at", nil)
		f.reconcile()
	}
	f.due()
	f.jobs()
}

func (f *recordingFixture) stage(id string, content []byte) {
	f.egress.mu.Lock()
	defer f.egress.mu.Unlock()
	f.egress.outputs[id+".mp4"] = content
}

func (f *recordingFixture) staged(id string) bool {
	f.egress.mu.Lock()
	defer f.egress.mu.Unlock()
	_, ok := f.egress.outputs[id+".mp4"]
	return ok
}

func (f *recordingFixture) stopCall(id string) {
	f.t.Helper()
	financeOK(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/recording/stop", map[string]any{"recordingId": id}, f.ownerC)
}

func (f *recordingFixture) peerToken() (int, string) {
	st, b, _ := req(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.peerDevice}, f.peerC)
	return st, errorCode(b)
}

// assertDiscarded: the recording ended failed with reason, nobody can play
// it, every byte is gone, the discard is audited and the room was told.
func (f *recordingFixture) assertDiscarded(id, reason string) {
	f.t.Helper()
	rec := f.rec(id)
	if rec.State != recordingFailed || rec.Reason != reason {
		f.t.Fatalf("want failed/%s, got %s/%s", reason, rec.State, rec.Reason)
	}
	for _, c := range []*http.Cookie{f.ownerC, f.memberC} {
		if st, _, _ := req(f.t, f.s, "GET", f.root+"/recordings/"+id+"/play", nil, c); st != 404 {
			f.t.Fatalf("withheld recording answered %d", st)
		}
	}
	if f.staged(id) {
		f.t.Fatal("staged output kept")
	}
	if rec.ArtifactKey != "" {
		if _, e := f.store.Stat(f.t.Context(), rec.ArtifactKey); !errors.Is(e, os.ErrNotExist) {
			f.t.Fatalf("protected bytes kept: %v", e)
		}
	}
	if len(connectAudits(f.t, f.s, f.cid, "connect_call_recording_discarded")) == 0 {
		f.t.Fatal("discard not audited")
	}
	var told int64
	f.s.db.Model(&Message{}).Where("conversation_id=? AND client_message_id=?", f.room, "recording-discarded:"+id).Count(&told)
	if told != 1 {
		f.t.Fatalf("room notices: %d", told)
	}
	status := financeOK(f.t, f.s, "GET", f.root+"/calls/"+f.call+"/recording", nil, f.memberC)
	if shown, _ := status["recording"].(map[string]any); shown == nil || shown["reason"] != reason {
		f.t.Fatalf("people in the call are not told why: %v", status)
	}
}

// C1: nothing captured by a recording that lost consent is ever published.
func TestRecordingWithoutConsentIsNeverPublished(t *testing.T) {
	t.Run("withdrawn", func(t *testing.T) {
		f := newRecordingFixture(t)
		id := f.running()
		f.stage(id, fakeMP4("after the withdrawal"))
		f.consent(f.memberC, id, "declined")
		f.settle()
		f.assertDiscarded(id, "consent_withdrawn")
	})
	t.Run("withdrawn while the recorder starts", func(t *testing.T) {
		f := newRecordingFixture(t)
		id := f.start()["id"].(string)
		f.consent(f.memberC, id, "granted")
		f.stage(id, fakeMP4("started anyway"))
		f.egress.onStart = func() { f.consent(f.memberC, id, "declined") }
		f.settle()
		if started, stopped := f.egress.counts(); started != 1 || stopped == 0 {
			t.Fatalf("started %d stopped %d", started, stopped)
		}
		f.assertDiscarded(id, "consent_withdrawn")
	})
	t.Run("withdrawn while the recorder is unreachable", func(t *testing.T) {
		f := newRecordingFixture(t)
		id := f.running()
		f.stage(id, fakeMP4("captured during the outage"))
		f.egress.setDown(true)
		f.consent(f.memberC, id, "declined")
		f.settle()
		if rec := f.rec(id); rec.State != recordingStopping {
			t.Fatalf("an unconfirmed stop must stay open: %+v", rec)
		}
		if st, code := f.peerToken(); st != 409 || code != "recording_consent_required" {
			t.Fatalf("join gate lifted while the recorder may run: %d %s", st, code)
		}
		f.egress.setDown(false)
		f.settle()
		f.assertDiscarded(id, "consent_withdrawn")
	})
	t.Run("withdrawn after the host stopped", func(t *testing.T) {
		f := newRecordingFixture(t)
		id := f.running()
		f.stage(id, fakeMP4("still stopping"))
		f.stopCall(id)
		f.consent(f.memberC, id, "declined")
		f.settle()
		f.assertDiscarded(id, "consent_withdrawn")
	})
	t.Run("withdrawn after leaving the call", func(t *testing.T) {
		f := newRecordingFixture(t)
		id := f.running()
		f.stage(id, fakeMP4("includes the person who left"))
		financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/participant", map[string]any{"deviceId": f.memberDevice, "reservationId": f.memberReservation, "seq": 2, "event": "left", "reason": "user_left"}, f.memberC)
		f.consent(f.memberC, id, "declined")
		f.settle()
		if rec := f.rec(id); rec.State != recordingFailed || rec.Reason != "consent_withdrawn" || f.staged(id) {
			t.Fatalf("%+v", rec)
		}
	})
	t.Run("someone was captured without consent", func(t *testing.T) {
		f := newRecordingFixture(t)
		id := f.running()
		f.stage(id, fakeMP4("an unconsented person"))
		now := time.Now().UTC()
		if e := f.s.db.Create(&CommunicationCallParticipant{CallID: f.call, UserID: f.peer, CompanyID: f.cid, ConversationID: f.room, State: participantMediaActive, DeviceID: f.peerDevice, SignalingAt: &now, Version: 1, CreatedAt: now, UpdatedAt: now}).Error; e != nil {
			t.Fatal(e)
		}
		// Even when the host happens to stop before the reconciler looks.
		f.stopCall(id)
		f.settle()
		f.assertDiscarded(id, "consent_missing")
	})
}

// I1: the join gate holds, and a stop is sent, until the recorder is known
// to have ended.
func TestRecordingKeepsTheGateUntilTheRecorderEnded(t *testing.T) {
	gated := func(f *recordingFixture) {
		f.t.Helper()
		if st, _ := f.peerToken(); st != 409 {
			f.t.Fatalf("join gate lifted while an egress may still run: %d", st)
		}
	}
	t.Run("egress missing", func(t *testing.T) {
		f := newRecordingFixture(t)
		id := f.running()
		f.egress.mu.Lock()
		delete(f.egress.status, "EG_"+id)
		f.egress.mu.Unlock()
		f.reconcile()
		gated(f)
		f.jobs()
		if _, stopped := f.egress.counts(); stopped == 0 {
			t.Fatal("no stop was sent for the missing egress")
		}
		f.settle()
		if rec := f.rec(id); rec.State != recordingFailed || rec.Reason != "egress_failed" {
			t.Fatalf("%+v", rec)
		}
	})
	t.Run("start gave up after a lost answer", func(t *testing.T) {
		f := newRecordingFixture(t)
		id := f.start()["id"].(string)
		f.consent(f.memberC, id, "granted")
		f.egress.mu.Lock()
		f.egress.startErr = errors.New("provider down")
		// An earlier attempt reached the provider all the same.
		f.egress.status["EG_"+id] = RecordingEgressStatus{State: egressActive}
		f.egress.findErr = errors.New("provider down")
		f.egress.mu.Unlock()
		for i := 0; i < communicationJobMaxAttempts; i++ {
			f.due()
			if _, e := f.s.runRecordingOperations(t.Context(), []string{"start"}); e == nil {
				t.Fatal("start must fail")
			}
		}
		gated(f)
		f.egress.mu.Lock()
		f.egress.findErr = nil
		f.egress.mu.Unlock()
		f.settle()
		if _, stopped := f.egress.counts(); stopped == 0 {
			t.Fatal("orphaned egress never stopped")
		}
		if rec := f.rec(id); in(rec.State, recordingActiveStates...) {
			t.Fatalf("not settled: %+v", rec)
		}
	})
	t.Run("unknown egress in one of our rooms", func(t *testing.T) {
		f := newRecordingFixture(t)
		var call CommunicationCall
		f.s.db.First(&call, "id=?", f.call)
		f.egress.set("EG_stray", RecordingEgressStatus{State: egressActive})
		body, _ := json.Marshal(map[string]any{"event": "egress_started", "id": "EV_stray", "createdAt": "1", "egressInfo": map[string]any{"egressId": "EG_stray", "roomName": call.Room, "status": "EGRESS_ACTIVE"}})
		deliverLiveKit(t, f.s, body)
		gated(f)
		f.jobs()
		f.egress.mu.Lock()
		stopped := append([]string{}, f.egress.stopped...)
		f.egress.mu.Unlock()
		if !in("EG_stray", stopped...) {
			t.Fatalf("stray egress not stopped: %v", stopped)
		}
		if st, _ := f.peerToken(); st != 200 {
			t.Fatalf("gate stuck after the stray ended: %d", st)
		}
	})
	t.Run("our own listening for captions and minutes", func(t *testing.T) {
		f := newRecordingFixture(t)
		var call CommunicationCall
		f.s.db.First(&call, "id=?", f.call)
		f.s.opts.CaptionAudio = newLiveKitCaptionAudio(f.s.opts, "ws://app:8080", 48000, 2)
		ours := "ws://app:8080" + captionAudioPath + strings.Repeat("ab", captionStreamSecret)
		strays := func(id string, track map[string]any, event string) int64 {
			t.Helper()
			f.egress.set(id, RecordingEgressStatus{State: egressActive})
			info := map[string]any{"egressId": id, "roomName": call.Room, "status": "EGRESS_ACTIVE"}
			if track != nil {
				info["track"] = track
			}
			body, _ := json.Marshal(map[string]any{"event": event, "id": "EV_" + id + event, "createdAt": "1", "egressInfo": info})
			deliverLiveKit(t, f.s, body)
			var n int64
			f.s.db.Model(&ConnectCallStrayEgress{}).Where("egress_id=?", id).Count(&n)
			return n
		}
		for _, key := range []string{"websocketUrl", "websocket_url"} {
			for _, event := range []string{"egress_started", "egress_updated"} {
				if n := strays("EG_ours"+key, map[string]any{"trackId": "TR_a", key: ours}, event); n != 0 {
					t.Fatalf("our own listening is treated as a stray (%s, %s)", key, event)
				}
			}
		}
		if st, _ := f.peerToken(); st != 200 {
			t.Fatalf("nobody may join while the meeting is written down: %d", st)
		}
		f.jobs()
		if _, stopped := f.egress.counts(); stopped != 0 {
			t.Fatalf("our own listening was stopped %d times", stopped)
		}
		// Everything else is still a stray.
		for id, track := range map[string]map[string]any{
			"EG_file":      {"trackId": "TR_a", "file": map[string]any{"filepath": "x"}},
			"EG_elsewhere": {"trackId": "TR_a", "websocketUrl": "ws://other:8080" + captionAudioPath + strings.Repeat("ab", captionStreamSecret)},
			"EG_lookalike": {"trackId": "TR_a", "websocketUrl": "ws://app:8080.other.example" + captionAudioPath + strings.Repeat("ab", captionStreamSecret)},
			"EG_path":      {"trackId": "TR_a", "websocketUrl": ours + "/../../elsewhere"},
			"EG_short":     {"trackId": "TR_a", "websocketUrl": "ws://app:8080" + captionAudioPath + "abab"},
			"EG_room":      nil,
		} {
			if n := strays(id, track, "egress_started"); n != 1 {
				t.Errorf("%s is not stopped", id)
			}
		}
		f.s.opts.CaptionAudio = nil
		if n := strays("EG_off", map[string]any{"trackId": "TR_a", "websocketUrl": ours}, "egress_started"); n != 1 {
			t.Error("without captions in this process the line is a stray")
		}
	})
	t.Run("a finished recording's egress runs again", func(t *testing.T) {
		f := newRecordingFixture(t)
		id := f.ready(fakeMP4("done"))
		_, before := f.egress.counts()
		f.egress.set("EG_"+id, RecordingEgressStatus{State: egressActive})
		body, _ := json.Marshal(map[string]any{"event": "egress_updated", "id": "EV_again", "createdAt": "1", "egressInfo": map[string]any{"egressId": "EG_" + id, "status": "EGRESS_ACTIVE"}})
		deliverLiveKit(t, f.s, body)
		f.jobs()
		if _, after := f.egress.counts(); after == before {
			t.Fatal("running egress of a finished recording not stopped")
		}
	})
}

// I3: without storage or scanning nothing is recorded that could not be kept.
func TestRecordingNeedsStorageAndScanner(t *testing.T) {
	for name, drop := range map[string]func(*Server){
		"store":   func(s *Server) { s.opts.MediaStore = nil },
		"scanner": func(s *Server) { s.opts.MediaScanner = nil },
	} {
		t.Run(name, func(t *testing.T) {
			f := newRecordingFixture(t)
			drop(f.s)
			if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "x"}, f.ownerC); st != 503 || errorCode(b) != "recording_unavailable" {
				t.Fatalf("%d %v", st, b)
			}
			if status := financeOK(t, f.s, "GET", f.root+"/calls/"+f.call+"/recording", nil, f.ownerC); status["available"] != false || status["canRecord"] != false {
				t.Fatal(status)
			}
		})
	}
}

// Minor: other people's recordings never push a reader's own off the list.
func TestRecordingListFiltersBeforeItsLimit(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.ready(fakeMP4("mine"))
	mine := f.rec(id)
	for i := 0; i < 55; i++ {
		other := mine
		other.ID, other.RetryKey = newID("rec"), newID("rk")
		other.RequestedBy, other.EgressID = f.peer, ""
		other.RequestedAt = mine.RequestedAt.Add(time.Duration(i+1) * time.Minute)
		if e := f.s.db.Create(&other).Error; e != nil {
			t.Fatal(e)
		}
	}
	list := financeOK(t, f.s, "GET", f.root+"/conversations/"+f.room+"/recordings", nil, f.memberC)["recordings"].([]any)
	if len(list) != 1 || list[0].(map[string]any)["id"] != id {
		t.Fatalf("own recording hidden behind others: %d rows", len(list))
	}
}

// Minor: no range skips the playback audit.
func TestRecordingPlaybackAuditCoversEveryRange(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.ready(fakeMP4("audited"))
	r, _ := http.NewRequest("GET", f.root+"/recordings/"+id+"/play", nil)
	r.Header.Set("Range", "bytes=1-")
	r.AddCookie(f.memberC)
	w := httptest.NewRecorder()
	f.s.ServeHTTP(w, r)
	if w.Code != 206 {
		t.Fatal(w.Code)
	}
	if len(connectAudits(t, f.s, f.cid, "connect_call_recording_played")) != 1 {
		t.Fatal("bytes=1- skipped the playback audit")
	}
}

// Minor: the default limit fits one S3 upload (5 GiB).
func TestRecordingSizeLimitFitsTheStore(t *testing.T) {
	f := newRecordingFixture(t)
	if limit := f.s.recordingMaxBytes(); limit > 5<<30 {
		t.Fatalf("default limit %d cannot be stored in one upload", limit)
	}
}
