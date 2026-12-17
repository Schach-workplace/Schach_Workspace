package platform

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// The product owner's decisions of 2026-12-17: the part before a withdrawal
// is kept only when its end is proven, and company admins may record and play.

func ptr(t time.Time) *time.Time { return &t }

// TestRecordingCutProof: the cut never reaches the withdrawal minus the
// margin, and every unproven timing keeps nothing.
func TestRecordingCutProof(t *testing.T) {
	base := time.Date(2026, 12, 17, 10, 0, 0, 0, time.UTC)
	at := func(seconds float64) *time.Time {
		return ptr(base.Add(time.Duration(seconds * float64(time.Second))))
	}
	// Capture runs from 1 s to 101 s; the person withdraws at 61 s.
	good := func() (ConnectCallRecording, time.Duration) {
		return ConnectCallRecording{EgressRequestedAt: at(0), EgressStartedAt: at(1), EgressActiveAt: at(1.5), EgressEndedAt: at(101), WithdrawnAt: at(61)}, 100 * time.Second
	}
	rec, length := good()
	cut, e := recordingCut(rec, length)
	if e != nil || cut != 57500*time.Millisecond { // 61 - 2 (margin) - 1.5 (latest zero)
		t.Fatal(cut, e)
	}
	// True position of the withdrawal is at least 59.5 s: the cut is before it.
	for name, change := range map[string]func(*ConnectCallRecording, *time.Duration){
		"no withdrawal time":              func(r *ConnectCallRecording, _ *time.Duration) { r.WithdrawnAt = nil },
		"capture never seen running":      func(r *ConnectCallRecording, _ *time.Duration) { r.EgressActiveAt = nil },
		"no start time":                   func(r *ConnectCallRecording, _ *time.Duration) { r.EgressStartedAt = nil },
		"no end time":                     func(r *ConnectCallRecording, _ *time.Duration) { r.EgressEndedAt = nil },
		"no request time":                 func(r *ConnectCallRecording, _ *time.Duration) { r.EgressRequestedAt = nil },
		"recorder clock behind":           func(r *ConnectCallRecording, _ *time.Duration) { r.EgressStartedAt, r.EgressEndedAt = at(-5), at(95) },
		"recorder clock ahead":            func(r *ConnectCallRecording, _ *time.Duration) { r.EgressStartedAt, r.EgressEndedAt = at(8), at(108) },
		"gap in the file":                 func(_ *ConnectCallRecording, l *time.Duration) { *l = 98 * time.Second },
		"file longer than its span":       func(_ *ConnectCallRecording, l *time.Duration) { *l = 103 * time.Second },
		"ended before it started":         func(r *ConnectCallRecording, _ *time.Duration) { r.EgressEndedAt = at(0.5) },
		"captured long after":             func(r *ConnectCallRecording, l *time.Duration) { r.EgressEndedAt, *l = at(131), 130*time.Second },
		"withdrawn while starting":        func(r *ConnectCallRecording, _ *time.Duration) { r.WithdrawnAt = at(0.8) },
		"withdrawn right after the start": func(r *ConnectCallRecording, _ *time.Duration) { r.WithdrawnAt = at(4) },
		"unmeasured file":                 func(_ *ConnectCallRecording, l *time.Duration) { *l = 0 },
	} {
		t.Run(name, func(t *testing.T) {
			r, l := good()
			change(&r, &l)
			if cut, e := recordingCut(r, l); !errors.Is(e, errRecordingCutUnproven) || cut != 0 {
				t.Fatalf("kept %v (%v)", cut, e)
			}
		})
	}
	// Small disagreements inside the tolerance only shorten the kept part.
	r, l := good()
	r.EgressEndedAt, l = at(101), 99500*time.Millisecond
	if shorter, e := recordingCut(r, l); e != nil || shorter >= cut {
		t.Fatal(shorter, e)
	}
	// A capture that ended before the cut is kept whole.
	r, _ = good()
	r.EgressEndedAt = at(31)
	if whole, e := recordingCut(r, 30*time.Second); e != nil || whole != 30*time.Second {
		t.Fatal(whole, e)
	}
}

func TestRecordingPublicationRule(t *testing.T) {
	now := time.Now().UTC()
	for name, c := range map[string]struct {
		rec  ConnectCallRecording
		want string
	}{
		"everyone agreed":                 {ConnectCallRecording{Reason: "host_stopped"}, recordingKeepAll},
		"withdrawn":                       {ConnectCallRecording{Reason: "consent_withdrawn", EgressActiveAt: ptr(now.Add(-time.Minute)), WithdrawnAt: &now}, recordingKeepBefore},
		"withdrawn, other stop reason":    {ConnectCallRecording{Reason: "call_ended", EgressActiveAt: ptr(now.Add(-time.Minute)), WithdrawnAt: &now}, recordingKeepBefore},
		"withdrawn before capture ran":    {ConnectCallRecording{Reason: "consent_withdrawn", WithdrawnAt: &now}, recordingKeepNone},
		"withdrawn without a time":        {ConnectCallRecording{Reason: "consent_withdrawn"}, recordingKeepNone},
		"captured without consent":        {ConnectCallRecording{Reason: "consent_missing"}, recordingKeepNone},
		"captured without, and withdrawn": {ConnectCallRecording{Reason: "consent_missing", EgressActiveAt: ptr(now.Add(-time.Minute)), WithdrawnAt: &now}, recordingKeepNone},
	} {
		if got := recordingPublication(c.rec); got != c.want {
			t.Errorf("%s: %s, want %s", name, got, c.want)
		}
	}
}

// lineTrimmer is a fake trimmer: after the MP4 prefix every second of media
// is one ten-byte line. overrun makes Trim write too much.
type lineTrimmer struct {
	overrun int
	fail    bool
}

const lineBytes = 10

var linePrefix = len(fakeMP4(""))

func lineMedia(seconds int) []byte {
	var b strings.Builder
	for i := 0; i < seconds; i++ {
		fmt.Fprintf(&b, "%09d\n", i)
	}
	return fakeMP4(b.String())
}

func (l lineTrimmer) Length(_ context.Context, path string) (time.Duration, error) {
	data, e := os.ReadFile(path)
	if e != nil {
		return 0, e
	}
	return time.Duration(len(data)-linePrefix) * time.Second / lineBytes, nil
}

func (l lineTrimmer) Trim(_ context.Context, source, target string, length time.Duration) error {
	if l.fail {
		return errors.New("no trim")
	}
	data, e := os.ReadFile(source)
	if e != nil {
		return e
	}
	n := linePrefix + (int(length/time.Second)+l.overrun)*lineBytes
	return os.WriteFile(target, data[:min(n, len(data))], 0600)
}

// withdrawnAfter records for 100 seconds (by the records), then the member
// withdraws; the recorder goes on for two more seconds.
func withdrawnAfter(t *testing.T, change func(*recordingFixture, string)) (*recordingFixture, string) {
	t.Helper()
	f := newRecordingFixture(t)
	f.s.opts.RecordingKeepPart, f.s.opts.RecordingTrimmer, f.s.opts.RecordingWorkDir = true, lineTrimmer{}, t.TempDir()
	id := f.running()
	now := time.Now().UTC()
	zero := now.Add(-100 * time.Second)
	f.s.db.Model(&ConnectCallRecording{}).Where("id=?", id).UpdateColumns(map[string]any{"egress_requested_at": zero.Add(-time.Second), "egress_active_at": zero.Add(500 * time.Millisecond)})
	f.stage(id, lineMedia(102))
	f.egress.mu.Lock()
	f.egress.startedAt, f.egress.endedAt = zero, zero.Add(102*time.Second)
	f.egress.mu.Unlock()
	if change != nil {
		change(f, id)
	}
	if st, b := f.consent(f.memberC, id, "declined"); st != 200 {
		t.Fatal(st, b)
	}
	f.settle()
	return f, id
}

// The kept artifact holds only the part before the withdrawal, and every
// later byte is gone.
func TestRecordingKeepsOnlyThePartBeforeAWithdrawal(t *testing.T) {
	f, id := withdrawnAfter(t, nil)
	rec := f.rec(id)
	if rec.State != recordingReady || rec.Reason != "kept_before_withdrawal" || rec.WithdrawnAt == nil || rec.KeptUntil == nil || rec.WithdrawnAt.Sub(*rec.KeptUntil) != recordingCutMargin {
		t.Fatalf("%+v", rec)
	}
	st, _, w := req(t, f.s, "GET", f.root+"/recordings/"+id+"/play", nil, f.ownerC)
	kept := w.Body.Bytes()
	if st != 200 || int64(len(kept)) != rec.ArtifactSize || rec.ArtifactDurationMs <= 0 {
		t.Fatal(st, len(kept), rec.ArtifactSize)
	}
	// Nothing at or after 98 seconds (the withdrawal at 100 minus 2).
	for second := 97; second < 102; second++ {
		if bytes.Contains(kept, []byte(fmt.Sprintf("%09d", second))) {
			t.Fatalf("second %d is in the kept recording", second)
		}
	}
	if !bytes.Contains(kept, []byte(fmt.Sprintf("%09d", 90))) {
		t.Fatal("the consented part is missing")
	}
	// Hash and size are those of the kept file; no other copy remains.
	digest, e := storedMediaDigest(t.Context(), f.store, rec.ArtifactKey, rec.ArtifactSize)
	if e != nil || digest != rec.ArtifactSHA256 {
		t.Fatal(e)
	}
	if f.staged(id) {
		t.Fatal("the full staged output still exists")
	}
	if left, _ := filepath.Glob(filepath.Join(f.s.opts.RecordingWorkDir, "*")); len(left) != 0 {
		t.Fatalf("working copies left: %v", left)
	}
	stored := connectAudits(t, f.s, f.cid, "connect_call_recording_stored")
	if len(stored) != 1 || stored[0]["after"].(map[string]any)["keptUntil"] == nil || stored[0]["after"].(map[string]any)["withdrawnAt"] == nil {
		t.Fatalf("cut not audited: %v", stored)
	}
	if len(connectAudits(t, f.s, f.cid, "connect_call_recording_discarded")) != 1 {
		t.Fatal("removal of the rest not audited")
	}
	var told Message
	if e := f.s.db.First(&told, "client_message_id=?", "recording-kept-part:"+id).Error; e != nil || told.Body != recordingKeptPartBody {
		t.Fatal("the room was not told what was kept", e)
	}
	list := financeOK(t, f.s, "GET", f.root+"/conversations/"+f.room+"/recordings", nil, f.ownerC)["recordings"].([]any)
	if row := list[0].(map[string]any); row["keptUntil"] == nil || row["durationMs"] != float64(rec.ArtifactDurationMs) {
		t.Fatalf("%v", row)
	}
	// The person who withdrew does not play it.
	if st, _, _ := req(t, f.s, "GET", f.root+"/recordings/"+id+"/play", nil, f.memberC); st != 404 {
		t.Fatalf("withdrawn person played: %d", st)
	}
}

// A withdrawal does not excuse somebody else who never agreed.
func TestRecordingWithdrawalBesideAnUnconsentedPersonKeepsNothing(t *testing.T) {
	f, id := withdrawnAfter(t, func(f *recordingFixture, _ string) {
		now := time.Now().UTC()
		if e := f.s.db.Create(&CommunicationCallParticipant{CallID: f.call, UserID: f.peer, CompanyID: f.cid, ConversationID: f.room, State: participantMediaActive, DeviceID: f.peerDevice, SignalingAt: &now, Version: 1, CreatedAt: now, UpdatedAt: now}).Error; e != nil {
			f.t.Fatal(e)
		}
	})
	f.assertDiscarded(id, "consent_missing")
}

// Whatever leaves the cut unproven discards everything.
func TestRecordingWithdrawalWithoutProofKeepsNothing(t *testing.T) {
	for name, change := range map[string]func(*recordingFixture, string){
		"switched off (the default)": func(f *recordingFixture, _ string) { f.s.opts.RecordingKeepPart = false },
		"no trimmer":                 func(f *recordingFixture, _ string) { f.s.opts.RecordingTrimmer = nil },
		"trim failed":                func(f *recordingFixture, _ string) { f.s.opts.RecordingTrimmer = lineTrimmer{fail: true} },
		"trim reached past the cut":  func(f *recordingFixture, _ string) { f.s.opts.RecordingTrimmer = lineTrimmer{overrun: 3} },
		"recorder sent no times":     func(f *recordingFixture, _ string) { f.egress.startedAt, f.egress.endedAt = time.Time{}, time.Time{} },
		"recorder clock differs": func(f *recordingFixture, _ string) {
			f.egress.startedAt, f.egress.endedAt = f.egress.startedAt.Add(-time.Minute), f.egress.endedAt.Add(-time.Minute)
		},
		"capture never seen running": func(f *recordingFixture, id string) {
			f.s.db.Model(&ConnectCallRecording{}).Where("id=?", id).UpdateColumn("egress_active_at", nil)
		},
		"file does not match its span": func(f *recordingFixture, id string) { f.stage(id, lineMedia(90)) },
	} {
		t.Run(name, func(t *testing.T) {
			f, id := withdrawnAfter(t, change)
			f.assertDiscarded(id, "consent_withdrawn")
			if left, _ := filepath.Glob(filepath.Join(f.s.opts.RecordingWorkDir, "*")); len(left) != 0 {
				t.Fatalf("working copies left: %v", left)
			}
		})
	}
}

// The real tools on a real file: no packet at or after the cut survives.
func TestFFmpegTrimmerOnRealMedia(t *testing.T) {
	trimmer, _ := newFFmpegTrimmer().(*FFmpegTrimmer)
	if trimmer == nil {
		t.Skip("ffmpeg and ffprobe are not installed here")
	}
	dir := t.TempDir()
	source, kept := filepath.Join(dir, "source.mp4"), filepath.Join(dir, "kept.mp4")
	if out, e := exec.Command(trimmer.FFmpeg, "-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=160x120:rate=25:duration=12", "-f", "lavfi", "-i", "sine=frequency=440:duration=12",
		"-c:v", "mpeg4", "-bf", "2", "-g", "50", "-c:a", "aac", "-y", source).CombinedOutput(); e != nil {
		t.Fatalf("make media: %v %s", e, out)
	}
	length, e := trimmer.Length(t.Context(), source)
	if e != nil || length < 11900*time.Millisecond || length > 12200*time.Millisecond {
		t.Fatal(length, e)
	}
	cut := 7 * time.Second
	if e := trimmer.Trim(t.Context(), source, kept, cut-recordingTrimAllowance); e != nil {
		t.Fatal(e)
	}
	end, e := trimmer.Length(t.Context(), kept)
	if e != nil || end > cut || end < 6*time.Second {
		t.Fatalf("kept file ends at %v, cut %v (%v)", end, cut, e)
	}
	// The video packets of the kept file are exactly the first ones of the
	// source: nothing later, and nothing rewritten.
	hashes := func(path string) []string {
		out, e := exec.Command(trimmer.FFmpeg, "-nostdin", "-v", "error", "-i", path, "-map", "0:v", "-c", "copy", "-f", "framemd5", "-").Output()
		if e != nil {
			t.Fatal(e)
		}
		var list []string
		for _, line := range strings.Split(string(out), "\n") {
			if fields := strings.Split(line, ","); len(fields) == 6 && !strings.HasPrefix(line, "#") {
				list = append(list, strings.TrimSpace(fields[5]))
			}
		}
		return list
	}
	all, some := hashes(source), hashes(kept)
	if len(some) == 0 || len(some) >= len(all) {
		t.Fatalf("packets %d of %d", len(some), len(all))
	}
	for i := range some {
		if some[i] != all[i] {
			t.Fatalf("packet %d differs", i)
		}
	}
	if _, e := trimmer.Length(t.Context(), filepath.Join(dir, "missing.mp4")); e == nil {
		t.Fatal("a missing file was measured")
	}
	broken := filepath.Join(dir, "broken.mp4")
	_ = os.WriteFile(broken, fakeMP4("not media"), 0600)
	if _, e := trimmer.Length(t.Context(), broken); e == nil {
		t.Fatal("a broken file was measured")
	}
}

func TestLastPacketEnd(t *testing.T) {
	if end, e := lastPacketEnd(strings.NewReader("0.000000,0.040000\n2.500000,0.500000\n1.000000,0.040000\n")); e != nil || end != 3*time.Second {
		t.Fatal(end, e)
	}
	for _, bad := range []string{"", "N/A,0.04\n", "1.0\n", "1.0,N/A\n"} {
		if _, e := lastPacketEnd(strings.NewReader(bad)); e == nil {
			t.Fatalf("%q measured", bad)
		}
	}
}

// admin adds a company admin and puts them into the room and, when joined,
// into the call with consent-relevant media.
func (f *recordingFixture) admin(inRoom, inCall bool) (string, *http.Cookie) {
	f.t.Helper()
	id := addPerson(f.t, f.s, f.ownerC, f.cid, "admin@example.com", "admin")
	c := login(f.t, f.s, "admin@example.com")
	if inRoom {
		f.room2(id)
	}
	if inCall {
		device := financeOK(f.t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Admin"}, c)["id"].(string)
		token := financeOK(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/token", map[string]any{"deviceId": device, "lifecycleReports": true}, c)
		f.connected(id)
		financeOK(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/participant", map[string]any{"deviceId": device, "reservationId": token["participant"].(map[string]any)["reservationId"], "seq": 1, "event": "media_active", "reason": ""}, c)
	}
	return id, c
}

// room2 adds a person to the fixture's room with its full history.
func (f *recordingFixture) room2(user string) {
	f.t.Helper()
	var owner ConversationMember
	if e := f.s.db.First(&owner, "conversation_id=? AND user_id=?", f.room, f.peer).Error; e != nil {
		f.t.Fatal(e)
	}
	owner.UserID = user
	if e := f.s.db.Create(&owner).Error; e != nil {
		f.t.Fatal(e)
	}
	var interval ConversationInterval
	if e := f.s.db.First(&interval, "conversation_id=? AND user_id=?", f.room, f.peer).Error; e == nil {
		interval.ID, interval.UserID = newID("civ"), user
		if e := f.s.db.Create(&interval).Error; e != nil {
			f.t.Fatal(e)
		}
	}
}

// An admin in the call may start and stop; from outside nobody but the host
// may, and consent applies to everyone as before.
func TestRecordingByACompanyAdmin(t *testing.T) {
	start := func(f *recordingFixture, c *http.Cookie) (int, map[string]any) {
		st, b, _ := req(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": newID("rk")}, c)
		return st, b
	}
	t.Run("outside the call", func(t *testing.T) {
		f := newRecordingFixture(t)
		_, c := f.admin(true, false)
		if st, _ := start(f, c); st != 403 {
			t.Fatalf("an admin outside the call started a recording: %d", st)
		}
		id := f.running()
		if st, _, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording/stop", map[string]any{"recordingId": id}, c); st != 403 {
			t.Fatalf("an admin outside the call stopped a recording: %d", st)
		}
	})
	t.Run("in the call", func(t *testing.T) {
		f := newRecordingFixture(t)
		admin, c := f.admin(true, true)
		if status := financeOK(t, f.s, "GET", f.root+"/calls/"+f.call+"/recording", nil, c); status["canRecord"] != true {
			t.Fatal(status)
		}
		st, b := start(f, c)
		view, _ := b["recording"].(map[string]any)
		if st != 200 || view["state"] != recordingConsentPending || view["requestedBy"] != admin || view["canStop"] != true {
			t.Fatalf("%d %v", st, b)
		}
		id := view["id"].(string)
		f.jobs()
		if started, _ := f.egress.counts(); started != 0 {
			t.Fatal("captured before the others consented")
		}
		f.consent(f.memberC, id, "granted")
		f.due()
		f.jobs()
		if rec := f.rec(id); rec.State != recordingRecording {
			t.Fatalf("%+v", rec)
		}
		f.reconcile()
		if rec := f.rec(id); rec.State != recordingRecording {
			t.Fatalf("the reconciler stopped an admin's recording: %+v", rec)
		}
		// Losing the admin role ends it.
		f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, admin).Update("role", "member")
		f.reconcile()
		if rec := f.rec(id); rec.State != recordingStopping || rec.Reason != "host_lost_permission" {
			t.Fatalf("%+v", rec)
		}
	})
}

// A company admin plays any recording of the company, also without being in
// the room; it is audited as admin access and ends with the role.
func TestRecordingPlaybackByACompanyAdmin(t *testing.T) {
	f := newRecordingFixture(t)
	content := fakeMP4(string(bytes.Repeat([]byte("a"), 64<<10)))
	id := f.ready(content)
	admin, c := f.admin(false, false)
	st, _, w := req(t, f.s, "GET", f.root+"/recordings/"+id+"/play", nil, c)
	if st != 200 || !bytes.Equal(w.Body.Bytes(), content) {
		t.Fatalf("admin play %d", st)
	}
	audits := connectAudits(t, f.s, f.cid, "connect_call_recording_played_by_admin")
	if len(audits) != 1 || audits[0]["actor"] != admin || audits[0]["after"].(map[string]any)["recordingId"] != id {
		t.Fatalf("admin playback not audited: %v", audits)
	}
	list := financeOK(t, f.s, "GET", f.root+"/recordings", nil, c)
	rows := list["recordings"].([]any)
	if len(rows) != 1 || list["adminsCanPlay"] != true {
		t.Fatalf("%v", list)
	}
	if row := rows[0].(map[string]any); row["access"] != "admin" || row["canPlay"] != true || row["roomTitle"] != "Private coordination" {
		t.Fatalf("%v", row)
	}
	// Everyone sees in the room's list that admins have access.
	if room := financeOK(t, f.s, "GET", f.root+"/conversations/"+f.room+"/recordings", nil, f.memberC); room["adminsCanPlay"] != true {
		t.Fatal(room)
	}
	// Members, and admins of another company, get nothing company-wide.
	if st, _, _ := req(t, f.s, "GET", f.root+"/recordings", nil, f.memberC); st != 403 {
		t.Fatalf("member company list %d", st)
	}
	addPerson(t, f.s, f.ownerC, f.otherCID, "other-admin@example.com", "admin")
	other := login(t, f.s, "other-admin@example.com")
	for _, path := range []string{f.root + "/recordings", f.root + "/recordings/" + id + "/play", "/api/companies/" + f.otherCID + "/recordings/" + id + "/play"} {
		if st, _, _ := req(t, f.s, "GET", path, nil, other); st != 404 {
			t.Fatalf("other company's admin %s: %d", path, st)
		}
	}
	if rows := financeOK(t, f.s, "GET", "/api/companies/"+f.otherCID+"/recordings", nil, other)["recordings"].([]any); len(rows) != 0 {
		t.Fatal("recordings leaked into another company", rows)
	}
	// An admin may look, not delete.
	if st, _, _ := req(t, f.s, "DELETE", f.root+"/recordings/"+id, nil, c); st == 200 {
		t.Fatal("admin deleted the recording")
	}
	// Losing the role mid-stream cuts the running response.
	f.s.opts.MediaStore, f.s.opts.MediaStreamRecheck = dripStore{f.store}, 20*time.Millisecond
	go func() {
		time.Sleep(300 * time.Millisecond)
		f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, admin).Update("role", "member")
	}()
	_, _, w = req(t, f.s, "GET", f.root+"/recordings/"+id+"/play", nil, c)
	if w.Body.Len() == 0 || w.Body.Len() >= len(content) {
		t.Fatalf("streamed %d of %d bytes after losing the role", w.Body.Len(), len(content))
	}
	if st, _, _ := req(t, f.s, "GET", f.root+"/recordings/"+id+"/play", nil, c); st != 404 {
		t.Fatalf("former admin played: %d", st)
	}
}

// Both admin rights are one switch each.
func TestRecordingAdminSwitches(t *testing.T) {
	record, play := companyAdminsMayRecord, companyAdminsMayPlayRecordings
	t.Cleanup(func() { companyAdminsMayRecord, companyAdminsMayPlayRecordings = record, play })
	companyAdminsMayRecord, companyAdminsMayPlayRecordings = false, false
	f := newRecordingFixture(t)
	_, c := f.admin(true, true)
	if st, _, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "a"}, c); st != 403 {
		t.Fatalf("admin start with the switch off: %d", st)
	}
	id := f.start()["id"].(string)
	f.consent(f.memberC, id, "granted")
	f.consent(c, id, "declined")
	f.settle()
	for path, want := range map[string]int{"/recordings": 403, "/recordings/" + id + "/play": 404} {
		if st, _, _ := req(t, f.s, "GET", f.root+path, nil, c); st != want {
			t.Fatalf("%s with the switch off: %d", path, st)
		}
	}
}

// Guests (T037) and recordings exclude each other until guest consent is
// built: T037's own grant rows decide (an active grant, or one that ended
// less than callReconnectGrace ago).
func TestRecordingAndGuestsExcludeEachOther(t *testing.T) {
	f := newRecordingFixture(t)
	// A real T037 guest of a meeting in the room (the grant rows below need
	// it on PostgreSQL); its grant on the fixture's call is written directly.
	meeting := financeOK(t, f.s, "POST", f.root+"/meetings", map[string]any{"conversationId": f.room, "retryKey": "rec-guest", "title": "Recorded review", "kind": "one_time",
		"timeZone": "UTC", "localStart": wallIn(5*time.Minute, "UTC"), "durationMinutes": 60, "inviteeIds": []string{f.member}}, f.ownerC)
	occurrence := occurrencesOf(meeting)[0]["id"].(string)
	link := financeOK(t, f.s, "POST", f.root+"/meetings/"+meeting["id"].(string)+"/guest-links", map[string]any{"occurrenceId": occurrence}, f.ownerC)["token"].(string)
	_, redeemed, _ := req(t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": link, "displayName": "Recorded guest"}, nil)
	guestID := redeemed["guest"].(map[string]any)["id"].(string)
	guest := func(active bool, ago time.Duration) {
		t.Helper()
		at := time.Now().UTC().Add(-ago)
		f.s.db.Exec("DELETE FROM connect_meeting_guest_grants")
		if e := f.s.db.Create(&ConnectMeetingGuestGrant{ID: "g1", CompanyID: f.cid, GuestID: guestID, OccurrenceID: occurrence, ConversationID: f.room, CallID: f.call, Identity: guestIdentityPrefix + guestID + ".g1", Active: active, ExpiresAt: at.Add(time.Minute), CheckedAt: at, CreatedAt: at}).Error; e != nil {
			t.Fatal(e)
		}
	}
	start := func() (int, string) {
		st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": newID("rk")}, f.ownerC)
		return st, errorCode(b)
	}
	guest(true, time.Hour)
	if st, code := start(); st != 409 || code != "recording_guests_present" {
		t.Fatalf("guest in the call: %d %s", st, code)
	}
	guest(false, 10*time.Second)
	if st, _ := start(); st != 409 {
		t.Fatalf("guest left 10 s ago: %d", st)
	}
	guest(false, time.Minute)
	if e := recordingGuestRefusal(f.s.db, f.cid, f.call); e != nil {
		t.Fatal("no recording, yet guests are refused", e)
	}
	id := f.start()["id"].(string)
	if e := recordingGuestRefusal(f.s.db, f.cid, f.call); e == nil {
		t.Fatal("a guest may join a call that is about to be recorded")
	}
	// A guest who slips in all the same: nothing starts, and a running
	// recording stops and is discarded.
	f.consent(f.memberC, id, "granted")
	f.jobs()
	guest(true, 0)
	f.stage(id, fakeMP4("with a guest"))
	f.reconcile()
	f.settle()
	if rec := f.rec(id); rec.State != recordingFailed || rec.Reason != "consent_missing" || f.staged(id) {
		t.Fatalf("%+v", rec)
	}
}

// A retried start that finds several egresses adopts one and stops the rest.
func TestRecordingStopsEveryMatchingEgress(t *testing.T) {
	f := newRecordingFixture(t)
	f.egress.loseAnswer = true
	id := f.start()["id"].(string)
	f.consent(f.memberC, id, "granted")
	f.jobs()
	f.egress.mu.Lock()
	f.egress.extra = []string{"EG_second", "EG_third"}
	f.egress.status["EG_second"] = RecordingEgressStatus{State: egressActive}
	f.egress.status["EG_third"] = RecordingEgressStatus{State: egressActive}
	f.egress.mu.Unlock()
	f.stopCall(id)
	f.settle()
	f.egress.mu.Lock()
	defer f.egress.mu.Unlock()
	for _, want := range []string{"EG_" + id, "EG_second", "EG_third"} {
		if !in(want, f.egress.stopped...) {
			t.Fatalf("%s never stopped: %v", want, f.egress.stopped)
		}
	}
}

// The store's own upload limit bounds a recording.
type smallObjects struct{ MediaStore }

func (smallObjects) MaxObjectBytes() int64 { return 1 << 20 }

func TestRecordingLimitFollowsTheStore(t *testing.T) {
	f := newRecordingFixture(t)
	f.s.opts.MediaStore = smallObjects{f.store}
	f.s.opts.RecordingMaxBytes = 8 << 30
	if got := f.s.recordingMaxBytes(); got != 1<<20 {
		t.Fatal(got)
	}
	if (&S3MediaStore{}).MaxObjectBytes() != 5<<30 {
		t.Fatal("S3 takes at most 5 GiB in one PUT")
	}
}

// A withdrawal that is late in the queue still counts from its arrival, and
// a ready recording with a withdrawal but no proven cut cannot exist.
func TestRecordingReadyNeedsAProvenCut(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("needs PostgreSQL")
	}
	f := newRecordingFixture(t)
	id := f.ready(fakeMP4("whole"))
	if e := f.s.db.Exec("UPDATE connect_call_recordings SET withdrawn_at=now() WHERE id=?", id).Error; e == nil {
		t.Fatal("a ready recording with an uncut withdrawal was accepted")
	}
	if e := f.s.db.Exec("UPDATE connect_call_recordings SET withdrawn_at=now(), kept_until=now() WHERE id=?", id).Error; e == nil {
		t.Fatal("a cut at the withdrawal itself was accepted")
	}
}
