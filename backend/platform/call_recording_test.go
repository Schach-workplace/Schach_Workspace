package platform

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"
)

// fakeRecordingEgress is the test recorder: Start returns EG_<recording>,
// Stop completes the egress with the output the test staged, and Status
// reports what the test set.
type fakeRecordingEgress struct {
	mu        sync.Mutex
	started   []RecordingEgressRequest
	stopped   []string
	status    map[string]RecordingEgressStatus
	outputs   map[string][]byte
	discarded []string
	startErr  error
	// loseAnswer starts the egress but reports an error, once.
	loseAnswer bool
	// onStart runs inside Start, before the provider answers; findErr and
	// down are provider outages.
	onStart func()
	findErr error
	down    bool
	// startedAt and endedAt are the recorder's times of the output file;
	// extra are further egresses Find reports for every recording.
	startedAt, endedAt time.Time
	extra              []string
}

var errFakeEgressDown = errors.New("recorder unreachable")

func (f *fakeRecordingEgress) setDown(down bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.down = down
}

func newFakeRecordingEgress() *fakeRecordingEgress {
	return &fakeRecordingEgress{status: map[string]RecordingEgressStatus{}, outputs: map[string][]byte{}}
}

func (f *fakeRecordingEgress) Start(_ context.Context, request RecordingEgressRequest) (string, error) {
	f.mu.Lock()
	if hook := f.onStart; hook != nil {
		f.onStart = nil
		f.mu.Unlock()
		hook()
		f.mu.Lock()
	}
	defer f.mu.Unlock()
	if f.down {
		return "", errFakeEgressDown
	}
	if f.startErr != nil {
		return "", f.startErr
	}
	f.started = append(f.started, request)
	id := "EG_" + request.RecordingID
	f.status[id] = RecordingEgressStatus{State: egressActive}
	if f.loseAnswer {
		f.loseAnswer = false
		return "", errors.New("answer lost")
	}
	return id, nil
}

func (f *fakeRecordingEgress) Find(_ context.Context, request RecordingEgressRequest) ([]RecordingEgressMatch, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.down {
		return nil, errFakeEgressDown
	}
	if f.findErr != nil {
		return nil, f.findErr
	}
	var out []RecordingEgressMatch
	for _, id := range append([]string{"EG_" + request.RecordingID}, f.extra...) {
		if st, ok := f.status[id]; ok {
			out = append(out, RecordingEgressMatch{ID: id, State: st.State})
		}
	}
	return out, nil
}

func (f *fakeRecordingEgress) Stop(_ context.Context, id string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.down {
		return errFakeEgressDown
	}
	f.stopped = append(f.stopped, id)
	name := id[len("EG_"):] + ".mp4"
	if st := f.status[id]; st.State == egressActive {
		f.status[id] = RecordingEgressStatus{State: egressComplete, Output: name, Size: int64(len(f.outputs[name])), StartedAt: f.startedAt, EndedAt: f.endedAt}
	}
	return nil
}

func (f *fakeRecordingEgress) Status(_ context.Context, id string) (RecordingEgressStatus, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.down {
		return RecordingEgressStatus{}, errFakeEgressDown
	}
	st, ok := f.status[id]
	if !ok {
		return RecordingEgressStatus{State: egressMissing}, nil
	}
	return st, nil
}

func (f *fakeRecordingEgress) OpenOutput(_ context.Context, name string) (io.ReadCloser, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	data, ok := f.outputs[name]
	if !ok {
		return nil, fs.ErrNotExist
	}
	return io.NopCloser(bytes.NewReader(data)), nil
}

func (f *fakeRecordingEgress) DiscardOutput(_ context.Context, name string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.discarded = append(f.discarded, name)
	delete(f.outputs, name)
	return nil
}

func (f *fakeRecordingEgress) set(id string, st RecordingEgressStatus) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.status[id] = st
}

func (f *fakeRecordingEgress) counts() (int, int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.started), len(f.stopped)
}

type rejectingScanner struct{}

func (rejectingScanner) Scan(context.Context, io.Reader) error { return ErrMediaScanRejected }

// fakeMP4 is a minimal ISO BMFF prefix (ftyp box) with a payload.
func fakeMP4(payload string) []byte {
	return append([]byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2"), []byte(payload)...)
}

type recordingFixture struct {
	t                        *testing.T
	s                        *Server
	egress                   *fakeRecordingEgress
	store                    *FileMediaStore
	cid, room, call          string
	owner, member, peer      string
	ownerC, memberC, peerC   *http.Cookie
	eveC                     *http.Cookie
	otherCID                 string
	memberDevice, peerDevice string
	memberReservation        string
	root                     string
}

// newRecordingFixture: the owner starts a group call (the host), the member
// joins and its device is media active; the peer is a room member outside
// the call; Eve belongs to another company.
func newRecordingFixture(t *testing.T, kinds ...string) *recordingFixture {
	t.Helper()
	s, c, cid, owner, uid, mc := conversationFixture(t)
	configureTestLiveKit(s, "http://127.0.0.1:1")
	f := &recordingFixture{t: t, s: s, egress: newFakeRecordingEgress(), cid: cid, owner: owner, member: uid, ownerC: c, memberC: mc, root: "/api/companies/" + cid}
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	f.store = store
	s.opts.MediaStore, s.opts.MediaScanner, s.opts.RecordingEgress = store, cleanTestScanner{}, f.egress
	s.opts.RecordingCompanies = []string{cid}
	f.peer = addPerson(t, s, c, cid, "peer@example.com", "member")
	f.peerC = login(t, s, "peer@example.com")
	st, other, w := req(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, c)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	f.otherCID = other["id"].(string)
	addPerson(t, s, c, f.otherCID, "eve@example.com", "member")
	f.eveC = login(t, s, "eve@example.com")
	f.room = newConversation(t, s, c, cid, []string{owner, uid, f.peer}, "group")
	kind := "video"
	if len(kinds) > 0 {
		kind = kinds[0]
	}
	f.call = financeOK(t, s, "POST", f.root+"/conversations/"+f.room+"/calls", map[string]any{"kind": kind, "retryKey": "rec"}, c)["id"].(string)
	f.memberDevice = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Member"}, mc)["id"].(string)
	f.peerDevice = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Peer"}, f.peerC)["id"].(string)
	token := financeOK(t, s, "POST", f.root+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.memberDevice, "lifecycleReports": true}, mc)
	f.connected(uid)
	f.memberReservation = token["participant"].(map[string]any)["reservationId"].(string)
	financeOK(t, s, "POST", f.root+"/calls/"+f.call+"/participant", map[string]any{"deviceId": f.memberDevice, "reservationId": f.memberReservation, "seq": 1, "event": "media_active", "reason": ""}, mc)
	return f
}

// connected records what the transport gateway records on an upgrade.
func (f *recordingFixture) connected(user string) {
	f.t.Helper()
	if e := f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=? AND active=?", f.call, user, true).Update("joined_at", time.Now().UTC()).Error; e != nil {
		f.t.Fatal(e)
	}
}

func (f *recordingFixture) start() map[string]any {
	f.t.Helper()
	// Seed a recording from the previous consent-based policy to exercise
	// compatibility with recordings that were already active at upgrade.
	var view *callRecordingView
	if e := f.s.db.Transaction(func(tx *gorm.DB) error {
		a, e := conversationAccess(tx, f.owner, f.cid, f.room)
		if e != nil {
			return e
		}
		var call CommunicationCall
		if e := tx.First(&call, "id=?", f.call).Error; e != nil {
			return e
		}
		view, e = f.s.createRecordingLocked(tx, a, call, newID("rk"), time.Now().UTC(), false, false)
		return e
	}); e != nil {
		f.t.Fatal(e)
	}
	data, e := json.Marshal(view)
	if e != nil {
		f.t.Fatal(e)
	}
	var out map[string]any
	if e := json.Unmarshal(data, &out); e != nil {
		f.t.Fatal(e)
	}
	return out
}

func TestRecordingVoiceAndVideoStartWithoutConsent(t *testing.T) {
	for _, kind := range []string{"audio", "video"} {
		t.Run(kind, func(t *testing.T) {
			f := newRecordingFixture(t, kind)
			path := f.root + "/calls/" + f.call + "/recording"
			start := func() map[string]any {
				return financeOK(t, f.s, "POST", path, map[string]any{"retryKey": "notice-start"}, f.ownerC)["recording"].(map[string]any)
			}
			view := start()
			id := view["id"].(string)
			if view["state"] != recordingRequested || view["noticeOnly"] != true || view["myConsent"] != "not_required" || view["canWithdraw"] != false || view["consentRequired"] != float64(0) {
				t.Fatalf("unexpected recording state: %v", view)
			}
			if start()["id"] != id {
				t.Fatal("retry created a second recording")
			}
			var decisions int64
			f.s.db.Model(&ConnectCallRecordingConsent{}).Where("recording_id=?", id).Count(&decisions)
			if decisions != 0 {
				t.Fatal("notice-only recording fabricated consent")
			}
			f.jobs()
			if rec := f.rec(id); rec.State != recordingRecording {
				t.Fatalf("not recording: %+v", rec)
			}
			if st, b := f.consent(f.memberC, id, "declined"); st != 409 || errorCode(b) != "recording_notice_only" {
				t.Fatalf("legacy withdrawal: %d %v", st, b)
			}
			if kind == "video" {
				joined := financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.peerDevice}, f.peerC)
				if rec, _ := joined["recording"].(map[string]any); rec["noticeOnly"] != true || rec["myConsent"] != "not_required" {
					t.Fatalf("late join notice: %v", joined)
				}
				f.connected(f.peer)
				if e := markRecordingJoined(f.s.db, f.cid, f.call, f.peer, false); e != nil {
					t.Fatal(e)
				}
			}
			f.stage(id, fakeMP4("host controlled "+kind))
			if st, _, _ := req(t, f.s, "POST", path+"/stop", map[string]any{"recordingId": id}, f.memberC); st != 403 {
				t.Fatalf("participant stopped recording: %d", st)
			}
			financeOK(t, f.s, "POST", path+"/stop", map[string]any{"recordingId": id}, f.ownerC)
			f.settle()
			if rec := f.rec(id); rec.State != recordingReady || rec.AudioOnly != (kind == "audio") {
				t.Fatalf("not ready: %+v", rec)
			}
			for _, c := range []*http.Cookie{f.ownerC, f.memberC} {
				if st := playStatus(t, f.s, f.root, id, c); st != 200 {
					t.Fatalf("attendee playback: %d", st)
				}
			}
			want := 404
			if kind == "video" {
				want = 200
			}
			if st := playStatus(t, f.s, f.root, id, f.peerC); st != want {
				t.Fatalf("late/absent attendee playback: %d != %d", st, want)
			}
			if st := playStatus(t, f.s, f.root, id, f.eveC); st != 404 {
				t.Fatalf("outsider playback: %d", st)
			}
		})
	}
}

func (f *recordingFixture) consent(c *http.Cookie, id, decision string) (int, map[string]any) {
	f.t.Helper()
	st, b, _ := req(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/recording/consent", map[string]any{"recordingId": id, "decision": decision}, c)
	return st, b
}

func (f *recordingFixture) rec(id string) ConnectCallRecording {
	f.t.Helper()
	var rec ConnectCallRecording
	if e := f.s.db.First(&rec, "id=?", id).Error; e != nil {
		f.t.Fatal(e)
	}
	return rec
}

func (f *recordingFixture) jobs() {
	f.t.Helper()
	if _, e := f.s.RunRecordingJobs(f.t.Context()); e != nil {
		f.t.Logf("recording jobs: %v", e)
	}
}

func (f *recordingFixture) reconcile() {
	f.t.Helper()
	if _, e := f.s.RunRecordingReconcile(f.t.Context(), time.Now()); e != nil {
		f.t.Logf("recording reconcile: %v", e)
	}
}

// running brings a recording to "recording": start, the member consents and
// the start job reaches the provider.
func (f *recordingFixture) running() string {
	f.t.Helper()
	id := f.start()["id"].(string)
	if st, b := f.consent(f.memberC, id, "granted"); st != 200 {
		f.t.Fatal(st, b)
	}
	f.jobs()
	if rec := f.rec(id); rec.State != recordingRecording || rec.EgressID != "EG_"+id {
		f.t.Fatalf("not recording: %+v", rec)
	}
	return id
}

// ready stops a running recording and drives it to a stored artifact.
func (f *recordingFixture) ready(content []byte) string {
	f.t.Helper()
	id := f.running()
	f.egress.mu.Lock()
	f.egress.outputs[id+".mp4"] = content
	f.egress.mu.Unlock()
	financeOK(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/recording/stop", map[string]any{"recordingId": id}, f.ownerC)
	f.jobs()      // stop reaches the provider
	f.reconcile() // the provider reports complete: processing + ingest job
	f.jobs()      // ingest: verify, scan, store
	return id
}

func transitionsOf(t *testing.T, s *Server, id string) []string {
	t.Helper()
	var rows []ConnectCallRecordingTransition
	if e := s.db.Where("recording_id=?", id).Order("created_at,id").Find(&rows).Error; e != nil {
		t.Fatal(e)
	}
	out := []string{}
	for _, row := range rows {
		out = append(out, row.FromState+">"+row.ToState+":"+row.Reason)
	}
	return out
}

// QA-044-01 / E023: consented recording is playable from protected storage
// with the right bytes, authorization, consent audit and job state.
func TestRecordingConsentedArtifactIsPlayableFromProtectedStorage(t *testing.T) {
	f := newRecordingFixture(t)
	status := financeOK(t, f.s, "GET", f.root+"/calls/"+f.call+"/recording", nil, f.ownerC)
	if status["canRecord"] != true || status["available"] != true || status["recording"] != nil {
		t.Fatalf("host status %v", status)
	}
	if st := financeOK(t, f.s, "GET", f.root+"/calls/"+f.call+"/recording", nil, f.memberC); st["canRecord"] != false {
		t.Fatalf("member may not record: %v", st)
	}
	view := f.start()
	id := view["id"].(string)
	if view["state"] != recordingConsentPending || view["capturing"] != false || view["consentRequired"] != float64(2) || view["consentGranted"] != float64(1) {
		t.Fatalf("request %v", view)
	}
	// Nothing is captured before everyone consented.
	f.jobs()
	if started, _ := f.egress.counts(); started != 0 {
		t.Fatal("egress started before consent")
	}
	// Every client is told: the realtime hint, the call view and the notice.
	var hints int64
	f.s.db.Model(&CommunicationEvent{}).Where("conversation_id=? AND kind=? AND call_id=?", f.room, eventCallRecordingChanged, f.call).Count(&hints)
	if hints == 0 {
		t.Fatal("no call_recording_changed hint")
	}
	call := financeOK(t, f.s, "GET", f.root+"/calls/"+f.call, nil, f.memberC)
	if rec, _ := call["recording"].(map[string]any); rec == nil || rec["myConsent"] != "pending" {
		t.Fatalf("call view lacks the recording: %v", call["recording"])
	}
	var notice Message
	if e := f.s.db.First(&notice, "id=?", f.rec(id).NoticeMessageID).Error; e != nil || notice.Body != recordingNoticeText(recordingNoticeBody, 10) || !bytes.Contains([]byte(notice.Body), []byte("deleted after 10 days")) {
		t.Fatalf("notice %v %v", notice, e)
	}
	if st, b := f.consent(f.memberC, id, "granted"); st != 200 || b["recording"].(map[string]any)["state"] != recordingRequested {
		t.Fatal(st, b)
	}
	f.jobs()
	if rec := f.rec(id); rec.State != recordingRecording {
		t.Fatalf("state %s", rec.State)
	}
	content := fakeMP4("consented call media")
	f.egress.mu.Lock()
	f.egress.outputs[id+".mp4"] = content
	f.egress.mu.Unlock()
	financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording/stop", map[string]any{"recordingId": id}, f.ownerC)
	f.jobs()
	f.reconcile()
	f.jobs()
	rec := f.rec(id)
	sum := sha256.Sum256(content)
	if rec.State != recordingReady || rec.ArtifactSHA256 != hex.EncodeToString(sum[:]) || rec.ArtifactSize != int64(len(content)) || rec.ArtifactMime != "video/mp4" {
		t.Fatalf("artifact %+v", rec)
	}
	if rec.ExpiresAt == nil || rec.ExpiresAt.Sub(*rec.ReadyAt) != 10*24*time.Hour {
		t.Fatalf("retention %v %v", rec.ReadyAt, rec.ExpiresAt)
	}
	if want := []string{">consent_pending:requested", "consent_pending>requested:consented", "requested>recording:egress_started", "recording>stopping:host_stopped", "stopping>processing:host_stopped", "processing>ready:verified"}; !equalStrings(transitionsOf(t, f.s, id), want) {
		t.Fatalf("transitions %v", transitionsOf(t, f.s, id))
	}
	var jobs []ConnectCallRecordingJob
	f.s.db.Where("recording_id=?", id).Order("operation").Find(&jobs)
	if len(jobs) != 4 {
		t.Fatalf("jobs %+v", jobs)
	}
	for _, job := range jobs {
		if !job.Done || job.DeadLetteredAt != nil {
			t.Fatalf("job not terminal %+v", job)
		}
	}
	if len(connectAudits(t, f.s, f.cid, "connect_call_recording_consent")) != 2 {
		t.Fatal("consent ledger incomplete")
	}
	// The staged output is gone, the protected copy holds the bytes.
	stored, e := storedMediaDigest(t.Context(), f.store, rec.ArtifactKey, rec.ArtifactSize)
	if e != nil || stored != rec.ArtifactSHA256 {
		t.Fatal("stored copy", e)
	}
	// Playback: host and consenting member get the exact bytes.
	for _, c := range []*http.Cookie{f.ownerC, f.memberC} {
		st, _, w := req(t, f.s, "GET", f.root+"/recordings/"+id+"/play", nil, c)
		if st != 200 || !bytes.Equal(w.Body.Bytes(), content) || w.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatalf("play %d %q", st, w.Header())
		}
	}
	list := financeOK(t, f.s, "GET", f.root+"/conversations/"+f.room+"/recordings", nil, f.memberC)["recordings"].([]any)
	if len(list) != 1 || list[0].(map[string]any)["canPlay"] != true {
		t.Fatalf("list %v", list)
	}
	// A room member who was not in the call, and another tenant, get nothing.
	if st, _, _ := req(t, f.s, "GET", f.root+"/recordings/"+id+"/play", nil, f.peerC); st != 404 {
		t.Fatalf("peer play %d", st)
	}
	if list := financeOK(t, f.s, "GET", f.root+"/conversations/"+f.room+"/recordings", nil, f.peerC)["recordings"].([]any); len(list) != 0 {
		t.Fatalf("peer list %v", list)
	}
	for _, path := range []string{f.root + "/recordings/" + id + "/play", "/api/companies/" + f.otherCID + "/recordings/" + id + "/play", f.root + "/calls/" + f.call + "/recording"} {
		if st, _, _ := req(t, f.s, "GET", path, nil, f.eveC); st != 404 {
			t.Fatalf("cross tenant %s %d", path, st)
		}
	}
	// Ranged reads re-check access too.
	r, _ := http.NewRequest("GET", f.root+"/recordings/"+id+"/play", nil)
	r.Header.Set("Range", "bytes=4-7")
	r.AddCookie(f.memberC)
	w := httptest.NewRecorder()
	f.s.ServeHTTP(w, r)
	if w.Code != 206 || w.Body.String() != "ftyp" {
		t.Fatalf("range %d %q", w.Code, w.Body.String())
	}
}

func equalStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// QA-044-02: a decline by a person in the call cancels the request for
// everyone; nothing reaches the provider and no artifact exists.
func TestRecordingDeclineBlocksCapture(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.start()["id"].(string)
	st, b := f.consent(f.memberC, id, "declined")
	if st != 200 || b["recording"].(map[string]any)["state"] != recordingFailed {
		t.Fatal(st, b)
	}
	f.jobs()
	f.reconcile()
	if started, _ := f.egress.counts(); started != 0 {
		t.Fatal("egress started after a decline")
	}
	if rec := f.rec(id); rec.Reason != "consent_declined" || rec.ArtifactKey != "" {
		t.Fatalf("%+v", rec)
	}
	if st, _, _ := req(t, f.s, "GET", f.root+"/recordings/"+id+"/play", nil, f.ownerC); st != 404 {
		t.Fatalf("failed recording playable: %d", st)
	}
	// A new request is possible afterwards.
	if again := f.start(); again["state"] != recordingConsentPending {
		t.Fatal(again)
	}
}

// QA-044-02 (late arrival): a person joining a running recording gets no
// token before consenting; declining keeps only that person out.
func TestRecordingLateJoinerMustConsentBeforeMedia(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.running()
	st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.peerDevice}, f.peerC)
	if st != 409 || errorCode(b) != "recording_consent_required" {
		t.Fatalf("late joiner token %d %v", st, b)
	}
	status := financeOK(t, f.s, "GET", f.root+"/calls/"+f.call+"/recording", nil, f.peerC)
	if rec := status["recording"].(map[string]any); rec["myConsent"] != "pending" || rec["capturing"] != true {
		t.Fatalf("late joiner status %v", status)
	}
	if st, b := f.consent(f.peerC, id, "declined"); st != 200 || b["recording"].(map[string]any)["state"] != recordingRecording {
		t.Fatalf("an outsider's decline must not stop the recording: %d %v", st, b)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.peerDevice}, f.peerC); st != 409 {
		t.Fatalf("declined joiner got a token: %d", st)
	}
	if st, _ := f.consent(f.peerC, id, "granted"); st != 200 {
		t.Fatal(st)
	}
	token := financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.peerDevice}, f.peerC)
	if rec, _ := token["recording"].(map[string]any); rec == nil || rec["myConsent"] != "granted" {
		t.Fatalf("token recording %v", token["recording"])
	}
}

// QA-044-02 (withdrawal): a participant who withdraws stops the capture.
func TestRecordingWithdrawalStopsCapture(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.running()
	if st, b := f.consent(f.memberC, id, "declined"); st != 200 || b["recording"].(map[string]any)["state"] != recordingStopping {
		t.Fatal(st, b)
	}
	f.jobs()
	if _, stopped := f.egress.counts(); stopped != 1 {
		t.Fatal("egress not stopped after withdrawal")
	}
	if rec := f.rec(id); rec.Reason != "consent_withdrawn" {
		t.Fatalf("%+v", rec)
	}
}

// Host-only start and stop; outsiders get the uniform 404.
func TestRecordingIsHostOnly(t *testing.T) {
	f := newRecordingFixture(t)
	if st, _, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "m"}, f.memberC); st != 403 {
		t.Fatalf("member start %d", st)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "e"}, f.eveC); st != 404 {
		t.Fatalf("outsider start %d", st)
	}
	if st, _, _ := req(t, f.s, "POST", "/api/companies/"+f.otherCID+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "e"}, f.eveC); st != 404 {
		t.Fatalf("outsider start under own company %d", st)
	}
	id := f.start()["id"].(string)
	if st, _, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording/stop", map[string]any{"recordingId": id}, f.memberC); st != 403 {
		t.Fatalf("member stop %d", st)
	}
	if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "second"}, f.ownerC); st != 409 || errorCode(b) != "recording_active" {
		t.Fatalf("second request %d %v", st, b)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording/consent", map[string]any{"recordingId": id, "decision": "granted"}, f.eveC); st != 404 {
		t.Fatalf("outsider consent %d", st)
	}
}

// A meeting call's host is the occurrence's CURRENT host (T039: the
// organizer, or whoever the host role was transferred to), not the person who
// happened to start the call; meetingCanRecord, callRecordingHost and
// recordingHostSQL agree.
func TestMeetingCanRecordIsTheOrganizer(t *testing.T) {
	f := newRecordingFixture(t)
	meeting := ConnectMeeting{ID: newID("mtg"), CompanyID: f.cid, ConversationID: f.room, OrganizerID: f.member}
	recID := newID("rec")
	hostReads := func(tx *gorm.DB, user string) bool {
		t.Helper()
		var n int64
		if e := tx.Model(&ConnectCallRecording{}).Where("id=?", recID).Where(recordingHostSQL, user).Count(&n).Error; e != nil {
			t.Fatal(e)
		}
		return n > 0
	}
	if e := f.s.db.Transaction(func(tx *gorm.DB) error {
		var call CommunicationCall
		if e := tx.First(&call, "id=?", f.call).Error; e != nil {
			return e
		}
		now := time.Now().UTC()
		if e := tx.Create(&ConnectCallRecording{ID: recID, CompanyID: f.cid, ConversationID: f.room, CallID: f.call, RequestedBy: f.peer, RetryKey: "host-sql", State: recordingFailed, ConsentDeadlineAt: now, RequestedAt: now, UpdatedAt: now}).Error; e != nil {
			return e
		}
		owner, e := conversationAccess(tx, f.owner, f.cid, f.room)
		if e != nil {
			return e
		}
		member, e := conversationAccess(tx, f.member, f.cid, f.room)
		if e != nil {
			return e
		}
		if ok, e := meetingCanRecord(tx, owner, call); e != nil || !ok {
			t.Fatalf("starter is host of a room call: %v %v", ok, e)
		}
		if host, e := callRecordingHost(tx, f.cid, call); e != nil || host != f.owner || !hostReads(tx, f.owner) || hostReads(tx, f.member) {
			t.Fatalf("room call host %q %v", host, e)
		}
		if e := tx.Create(&ConnectMeeting{ID: meeting.ID, CompanyID: f.cid, ConversationID: f.room, OrganizerID: f.member, RetryKey: "m", RequestHash: "h", Title: "M", Kind: "instant", TimeZone: "UTC", LocalStart: "2026-12-17T10:00", DurationMinutes: 30, State: "scheduled", Version: 1, Sequence: 0, CreatedAt: nowString(), UpdatedAt: nowString()}).Error; e != nil {
			return e
		}
		occurrence := ConnectMeetingOccurrence{ID: newID("occ"), CompanyID: f.cid, MeetingID: meeting.ID, ConversationID: f.room, RecurrenceLocal: "2026-12-17T10:00", TimeZone: "UTC", LocalStart: "2026-12-17T10:00", StartAt: time.Now(), EndAt: time.Now().Add(time.Hour), Resolution: "exact", State: "scheduled", Version: 1, CallID: f.call}
		if e := tx.Create(&occurrence).Error; e != nil {
			return e
		}
		// T038/T039: the call is the occurrence's through the lobby binding.
		if e := tx.Create(&ConnectMeetingLobby{OccurrenceID: occurrence.ID, CompanyID: f.cid, MeetingID: meeting.ID, ConversationID: f.room, CallID: f.call, LobbyMode: "guests", Capacity: 100, BoundAt: &now, Version: 1, UpdatedAt: now}).Error; e != nil {
			return e
		}
		if ok, e := meetingCanRecord(tx, owner, call); e != nil || ok {
			t.Fatalf("starter is not the meeting host: %v %v", ok, e)
		}
		if ok, e := meetingCanRecord(tx, member, call); e != nil || !ok {
			t.Fatalf("organizer is host: %v %v", ok, e)
		}
		if host, e := callRecordingHost(tx, f.cid, call); e != nil || host != f.member || !hostReads(tx, f.member) || hostReads(tx, f.owner) {
			t.Fatalf("meeting host %q %v", host, e)
		}
		// T039: the host role moves to the owner; the organizer is no
		// longer the host for recording, playback or control.
		if e := tx.Create(&ConnectMeetingControl{OccurrenceID: occurrence.ID, CompanyID: f.cid, MeetingID: meeting.ID, ConversationID: f.room, HostID: f.owner, Version: 1, UpdatedAt: now}).Error; e != nil {
			return e
		}
		if ok, e := meetingCanRecord(tx, owner, call); e != nil || !ok {
			t.Fatalf("current host after a transfer: %v %v", ok, e)
		}
		if ok, e := meetingCanRecord(tx, member, call); e != nil || ok {
			t.Fatalf("organizer after the transfer: %v %v", ok, e)
		}
		if host, e := callRecordingHost(tx, f.cid, call); e != nil || host != f.owner || !hostReads(tx, f.owner) || hostReads(tx, f.member) {
			t.Fatalf("transferred host %q %v", host, e)
		}
		return nil
	}); e != nil {
		t.Fatal(e)
	}
}

// QA-044-02 (egress crash): a killed egress fails the recording explicitly
// and leaves nothing playable.
func TestRecordingEgressCrashFailsExplicitly(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.running()
	f.egress.mu.Lock()
	delete(f.egress.status, "EG_"+id)
	f.egress.mu.Unlock()
	f.settle()
	rec := f.rec(id)
	if rec.State != recordingFailed || rec.Reason != "egress_failed" {
		t.Fatalf("%+v", rec)
	}
	status := financeOK(t, f.s, "GET", f.root+"/calls/"+f.call+"/recording", nil, f.ownerC)
	if shown, _ := status["recording"].(map[string]any); shown == nil || shown["state"] != recordingFailed || shown["reason"] != "egress_failed" || status["canRecord"] != true {
		t.Fatalf("status after failure %v", status)
	}
	list := financeOK(t, f.s, "GET", f.root+"/conversations/"+f.room+"/recordings", nil, f.ownerC)["recordings"].([]any)
	if len(list) != 1 || list[0].(map[string]any)["state"] != recordingFailed || list[0].(map[string]any)["canPlay"] != false {
		t.Fatalf("list %v", list)
	}
}

// Without a configured provider recording is unavailable (fail closed).
func TestRecordingUnavailableWithoutEgress(t *testing.T) {
	f := newRecordingFixture(t)
	f.s.opts.RecordingEgress = nil
	if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "x"}, f.ownerC); st != 503 || errorCode(b) != "recording_unavailable" {
		t.Fatalf("%d %v", st, b)
	}
	status := financeOK(t, f.s, "GET", f.root+"/calls/"+f.call+"/recording", nil, f.ownerC)
	if status["available"] != false || status["canRecord"] != false {
		t.Fatal(status)
	}
}

// Ending the call stops its recording in the terminal commit.
func TestRecordingStopsWhenTheCallEnds(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.running()
	var call CommunicationCall
	f.s.db.First(&call, "id=?", f.call)
	financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/end", map[string]any{"expectedVersion": call.Version}, f.ownerC)
	if rec := f.rec(id); rec.State != recordingStopping || rec.Reason != "call_ended" {
		t.Fatalf("%+v", rec)
	}
	f.jobs()
	if _, stopped := f.egress.counts(); stopped != 1 {
		t.Fatal("egress not stopped at call end")
	}
}

// An unanswered request fails after the consent window.
func TestRecordingConsentTimeout(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.start()["id"].(string)
	if _, e := f.s.RunRecordingReconcile(t.Context(), time.Now().Add(3*time.Minute)); e != nil {
		t.Fatal(e)
	}
	if rec := f.rec(id); rec.State != recordingFailed || rec.Reason != "consent_timeout" {
		t.Fatalf("%+v", rec)
	}
}

// A host removed from the room stops the recording (reconciler).
func TestRecordingStopsWhenTheHostLosesPermission(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.running()
	if e := f.s.db.Model(&ConversationMember{}).Where("company_id=? AND conversation_id=? AND user_id=?", f.cid, f.room, f.owner).Update("active", false).Error; e != nil {
		t.Fatal(e)
	}
	f.reconcile()
	if rec := f.rec(id); rec.State != recordingStopping || rec.Reason != "host_lost_permission" {
		t.Fatalf("%+v", rec)
	}
}

// Retention: an expired artifact is deleted by the cleanup job, audited,
// and no longer playable; the bytes are gone.
func TestRecordingRetentionDeletesArtifact(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.ready(fakeMP4("to expire"))
	rec := f.rec(id)
	if rec.State != recordingReady {
		t.Fatalf("%+v", rec)
	}
	// The people are told three days before the end.
	if n, e := f.s.RunRecordingExpiryNotices(t.Context(), rec.ExpiresAt.Add(-recordingExpiryNotice)); e != nil || n != 1 {
		t.Fatal("not told", n, e)
	}
	if n, e := runRetentionKinds(t, f.s, rec.ExpiresAt.Add(-time.Minute), "recordings"); e != nil || n != 0 {
		t.Fatal("expired early", n, e)
	}
	if n, e := runRetentionKinds(t, f.s, rec.ExpiresAt.Add(time.Minute), "recordings"); e != nil || n != 1 {
		t.Fatal(n, e)
	}
	if rec := f.rec(id); rec.State != recordingExpired || rec.Reason != "retention" {
		t.Fatalf("%+v", rec)
	}
	if _, e := f.store.Stat(t.Context(), rec.ArtifactKey); !errors.Is(e, os.ErrNotExist) {
		t.Fatalf("bytes kept: %v", e)
	}
	if st, _, _ := req(t, f.s, "GET", f.root+"/recordings/"+id+"/play", nil, f.ownerC); st != 404 {
		t.Fatalf("expired playable %d", st)
	}
}

// A scanner rejection discards the artifact; an unreadable file is invalid.
func TestRecordingArtifactVerification(t *testing.T) {
	f := newRecordingFixture(t)
	f.s.opts.MediaScanner = rejectingScanner{}
	id := f.ready(fakeMP4("infected"))
	rec := f.rec(id)
	if rec.State != recordingFailed || rec.Reason != "artifact_rejected" {
		t.Fatalf("%+v", rec)
	}
	if _, e := f.store.Stat(t.Context(), rec.ArtifactKey); !errors.Is(e, os.ErrNotExist) {
		t.Fatalf("rejected bytes kept: %v", e)
	}
	f.s.opts.MediaScanner = cleanTestScanner{}
	id = f.ready([]byte("not an mp4 at all"))
	if rec := f.rec(id); rec.State != recordingFailed || rec.Reason != "artifact_invalid" {
		t.Fatalf("%+v", rec)
	}
	// A recording that began is kept, also when it fills the storage of the
	// person: a meeting cannot be recorded again.
	f.s.opts.MediaUserQuotaBytes = 10
	id = f.ready(fakeMP4("over quota"))
	if rec := f.rec(id); rec.State != recordingReady || rec.ArtifactSize <= 10 {
		t.Fatalf("%+v", rec)
	}
}

// The provider's egress webhook settles a stopping recording.
func TestRecordingEgressWebhook(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.running()
	content := fakeMP4("webhook")
	f.egress.mu.Lock()
	f.egress.outputs[id+".mp4"] = content
	f.egress.mu.Unlock()
	body, _ := json.Marshal(map[string]any{"event": "egress_ended", "id": "EV_egress_" + id, "createdAt": "1", "egressInfo": map[string]any{
		"egressId": "EG_" + id, "status": "EGRESS_COMPLETE", "fileResults": []map[string]any{{"filename": "/out/" + id + ".mp4", "size": strconv.Itoa(len(content))}}}})
	deliverLiveKit(t, f.s, body)
	// The output waits until the stop job confirmed that nothing runs.
	if rec := f.rec(id); rec.State != recordingStopping || rec.Reason != "egress_complete" {
		t.Fatalf("%+v", rec)
	}
	f.jobs()
	f.reconcile()
	if rec := f.rec(id); rec.State != recordingProcessing || rec.EgressOutput != id+".mp4" {
		t.Fatalf("%+v", rec)
	}
	deliverLiveKit(t, f.s, body) // redelivery is a no-op
	f.jobs()
	if rec := f.rec(id); rec.State != recordingReady {
		t.Fatalf("%+v", rec)
	}
}

// A start that keeps failing dead-letters and fails the recording.
func TestRecordingStartJobDeadLetters(t *testing.T) {
	f := newRecordingFixture(t)
	f.egress.startErr = errors.New("provider down")
	id := f.start()["id"].(string)
	f.consent(f.memberC, id, "granted")
	for i := 0; i < communicationJobMaxAttempts; i++ {
		f.s.db.Model(&ConnectCallRecordingJob{}).Where("recording_id=?", id).Update("lease_until", nil)
		f.jobs()
	}
	if rec := f.rec(id); rec.State != recordingStopping {
		t.Fatalf("a start that gave up must be stopped first: %+v", rec)
	}
	f.egress.mu.Lock()
	f.egress.startErr = nil
	f.egress.mu.Unlock()
	f.settle()
	rec := f.rec(id)
	if rec.State != recordingFailed || rec.Reason != "egress_failed" {
		t.Fatalf("%+v", rec)
	}
	var job ConnectCallRecordingJob
	f.s.db.First(&job, "recording_id=? AND operation=?", id, "start")
	if job.DeadLetteredAt == nil || job.LastError != "provider" {
		t.Fatalf("%+v", job)
	}
}

// The transport upgrade (join or full reconnect) needs consent too.
func TestRecordingGatesTheTransportJoin(t *testing.T) {
	f := newRecordingFixture(t)
	var grant CommunicationCallGrant
	if e := f.s.db.First(&grant, "call_id=? AND user_id=? AND active=?", f.call, f.member, true).Error; e != nil {
		t.Fatal(e)
	}
	var call CommunicationCall
	f.s.db.First(&call, "id=?", f.call)
	claims := liveKitClaims{Issuer: testLiveKitKey, Subject: grant.Identity, NotBefore: time.Now().Unix() - 1, Expires: time.Now().Unix() + 60, Metadata: `{"schachGrant":"` + grant.ID + `"}`, Video: map[string]any{"room": call.Room}}
	if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, f.call, true); e != nil {
		t.Fatal("join before recording", e)
	}
	id := f.start()["id"].(string)
	if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, f.call, true); e == nil {
		t.Fatal("join without consent allowed")
	}
	if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, f.call, false); e != nil {
		t.Fatal("presence check must not cut a connected person", e)
	}
	f.consent(f.memberC, id, "granted")
	if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, f.call, true); e != nil {
		t.Fatal("join after consent", e)
	}
}

// Migration 96 is mirrored byte for byte for Encore and declares every
// column the GORM models write.
func TestMigration96MirrorsAndCoversModels(t *testing.T) {
	up, e := os.ReadFile("../migrations/96_call_recordings.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	noticeUp, e := os.ReadFile("../migrations/110_meeting_recording_notice.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	expiryUp, e := os.ReadFile("../migrations/128_recording_expiry_notice.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"96_call_recordings.up.sql", "96_call_recordings.down.sql", "110_meeting_recording_notice.up.sql", "110_meeting_recording_notice.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	s, _ := testServer(t)
	for _, model := range []any{&ConnectCallRecording{}, &ConnectCallRecordingConsent{}, &ConnectCallRecordingParticipant{}, &ConnectCallRecordingTransition{}, &ConnectCallRecordingJob{}, &ConnectCallStrayEgress{}} {
		statement := &gorm.Statement{DB: s.db}
		if e := statement.Parse(model); e != nil {
			t.Fatal(e)
		}
		modelSQL := up
		if statement.Schema.Table == "connect_call_recording_participants" {
			modelSQL = noticeUp
		}
		if !bytes.Contains(modelSQL, []byte("CREATE TABLE "+statement.Schema.Table+" (")) {
			t.Fatalf("table %s missing", statement.Schema.Table)
		}
		for _, field := range statement.Schema.Fields {
			if field.DBName == "notice_only" && statement.Schema.Table == "connect_call_recordings" {
				if !bytes.Contains(noticeUp, []byte("ADD COLUMN notice_only ")) {
					t.Fatal("missing recording policy column")
				}
				continue
			}
			if field.DBName == "expiry_warned_at" && statement.Schema.Table == "connect_call_recordings" {
				if !bytes.Contains(expiryUp, []byte("ADD COLUMN expiry_warned_at ")) {
					t.Fatal("missing expiry notice column")
				}
				continue
			}
			if field.DBName != "" && !bytes.Contains(modelSQL, []byte("\n "+field.DBName+" ")) {
				t.Errorf("%s.%s is not created by migration 96", statement.Schema.Table, field.DBName)
			}
		}
	}
}

// Consenting alone never buys playback: a room member who was not in the
// call may answer the request, but only people who connected may play.
func TestRecordingConsentWithoutJoiningGivesNoPlayback(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.running()
	if st, b := f.consent(f.peerC, id, "granted"); st != 200 {
		t.Fatal(st, b)
	}
	f.egress.outputs[id+".mp4"] = fakeMP4("private")
	financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording/stop", map[string]any{"recordingId": id}, f.ownerC)
	f.jobs()
	f.reconcile()
	f.jobs()
	if rec := f.rec(id); rec.State != recordingReady {
		t.Fatalf("%+v", rec)
	}
	if st, _, _ := req(t, f.s, "GET", f.root+"/recordings/"+id+"/play", nil, f.peerC); st != 404 {
		t.Fatalf("absent person played: %d", st)
	}
	if _, left := f.egress.outputs[id+".mp4"]; left {
		t.Fatal("staged output kept after storage")
	}
}

// E023: recording is enabled only for approved companies.
func TestRecordingOnlyForApprovedCompanies(t *testing.T) {
	f := newRecordingFixture(t)
	f.s.opts.RecordingCompanies = []string{f.otherCID}
	if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "x"}, f.ownerC); st != 503 || errorCode(b) != "recording_unavailable" {
		t.Fatalf("%d %v", st, b)
	}
}

// A withdrawal before the recorder started captures nothing at all.
func TestRecordingWithdrawalBeforeStartNeverCaptures(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.start()["id"].(string)
	f.consent(f.memberC, id, "granted")
	f.consent(f.memberC, id, "declined")
	f.jobs()
	f.jobs()
	if started, _ := f.egress.counts(); started != 0 {
		t.Fatal("captured after a withdrawal")
	}
	if rec := f.rec(id); rec.State != recordingFailed || rec.Reason != "consent_withdrawn" {
		t.Fatalf("%+v", rec)
	}
}

// A start whose answer was lost is adopted, never started twice; and when
// the recording is stopped first, the orphaned egress is found and stopped.
func TestRecordingLostStartAnswerLeavesNoOrphanCapture(t *testing.T) {
	due := func(f *recordingFixture) {
		f.s.db.Model(&ConnectCallRecordingJob{}).Where("done=?", false).Update("lease_until", nil)
	}
	t.Run("retried", func(t *testing.T) {
		f := newRecordingFixture(t)
		f.egress.loseAnswer = true
		id := f.start()["id"].(string)
		f.consent(f.memberC, id, "granted")
		f.jobs()
		due(f)
		f.jobs()
		if started, _ := f.egress.counts(); started != 1 {
			t.Fatalf("egress started %d times", started)
		}
		if rec := f.rec(id); rec.State != recordingRecording || rec.EgressID != "EG_"+id {
			t.Fatalf("%+v", rec)
		}
	})
	t.Run("stopped", func(t *testing.T) {
		f := newRecordingFixture(t)
		f.egress.loseAnswer = true
		id := f.start()["id"].(string)
		f.consent(f.memberC, id, "granted")
		f.jobs()
		f.consent(f.memberC, id, "declined")
		f.jobs()
		if _, stopped := f.egress.counts(); stopped != 1 {
			t.Fatal("orphaned egress keeps capturing")
		}
	})
}

// dripStore serves objects slowly and without seeking.
type dripStore struct{ MediaStore }
type dripReader struct{ io.ReadCloser }

func (d dripReader) Read(p []byte) (int, error) {
	time.Sleep(5 * time.Millisecond)
	return d.ReadCloser.Read(p[:min(len(p), 64)])
}
func (d dripStore) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	r, e := d.MediaStore.Open(ctx, key)
	if e != nil {
		return nil, e
	}
	return dripReader{r}, nil
}

// Access is re-checked while a recording streams: removing the viewer cuts
// the response short.
func TestRecordingPlaybackStopsWhenAccessEnds(t *testing.T) {
	f := newRecordingFixture(t)
	content := fakeMP4(string(bytes.Repeat([]byte("x"), 64<<10)))
	id := f.ready(content)
	f.s.opts.MediaStore, f.s.opts.MediaStreamRecheck = dripStore{f.store}, 20*time.Millisecond
	go func() {
		time.Sleep(300 * time.Millisecond)
		f.s.db.Model(&ConversationMember{}).Where("company_id=? AND conversation_id=? AND user_id=?", f.cid, f.room, f.member).Update("active", false)
	}()
	_, _, w := req(t, f.s, "GET", f.root+"/recordings/"+id+"/play", nil, f.memberC)
	if w.Body.Len() == 0 || w.Body.Len() >= len(content) {
		t.Fatalf("streamed %d of %d bytes", w.Body.Len(), len(content))
	}
}

// The host may delete; nobody else. Deleting ends access and the bytes.
func TestRecordingHostDelete(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.ready(fakeMP4("delete me"))
	key := f.rec(id).ArtifactKey
	if st, _, _ := req(t, f.s, "DELETE", f.root+"/recordings/"+id, nil, f.memberC); st != 403 {
		t.Fatalf("participant delete %d", st)
	}
	if st, _, _ := req(t, f.s, "DELETE", f.root+"/recordings/"+id, nil, f.peerC); st != 404 {
		t.Fatalf("absent member delete %d", st)
	}
	financeOK(t, f.s, "DELETE", f.root+"/recordings/"+id, nil, f.ownerC)
	if _, e := f.store.Stat(t.Context(), key); !errors.Is(e, os.ErrNotExist) {
		t.Fatalf("bytes kept: %v", e)
	}
	if st, _, _ := req(t, f.s, "GET", f.root+"/recordings/"+id+"/play", nil, f.ownerC); st != 404 {
		t.Fatalf("deleted playable %d", st)
	}
}

// The LiveKit adapter speaks the Egress Twirp API (shape only; a real
// egress run is lab evidence) and keeps file names inside the staging root.
func TestLiveKitRecordingEgressContract(t *testing.T) {
	recording := "rec_" + hex.EncodeToString(bytes.Repeat([]byte{7}, 16))
	calls := map[string]map[string]any{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" {
			if r.URL.Path != "/recording.html" {
				http.NotFound(w, r)
			}
			return
		}
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		calls[r.URL.Path] = body
		if _, ok := verifyHS256(r.Header.Get("Authorization")[len("Bearer "):], testLiveKitSecret); !ok {
			t.Error("unsigned provider call")
		}
		switch r.URL.Path {
		case "/twirp/livekit.Egress/StartRoomCompositeEgress":
			_, _ = w.Write([]byte(`{"egress_id":"EG_1","status":"EGRESS_STARTING"}`))
		case "/twirp/livekit.Egress/ListEgress":
			_, _ = w.Write([]byte(`{"items":[{"egress_id":"EG_1","status":"EGRESS_COMPLETE","file_results":[{"filename":"/out/` + recording + `.mp4","size":"42","started_at":"1766000000000000001","endedAt":"1766000042000000001"}]}]}`))
		default:
			_, _ = w.Write([]byte(`{}`))
		}
	}))
	defer server.Close()
	l := &LiveKitRecordingEgress{URL: server.URL, APIKey: testLiveKitKey, APISecret: testLiveKitSecret, OutputDir: "/out", StagingRoot: t.TempDir()}
	request := RecordingEgressRequest{Room: "room_1", RecordingID: recording, AudioOnly: true}
	if id, e := l.Start(t.Context(), request); e != nil || id != "EG_1" {
		t.Fatal(id, e)
	}
	start := calls["/twirp/livekit.Egress/StartRoomCompositeEgress"]
	output := start["file_outputs"].([]any)[0].(map[string]any)
	if start["room_name"] != "room_1" || start["audio_only"] != true || output["filepath"] != "/out/"+recording+".mp4" {
		t.Fatalf("%v", start)
	}
	if start["custom_base_url"] != nil {
		t.Fatalf("a voice recording needs no page: %v", start)
	}
	// A video recording uses our own page, and LiveKit's page when ours does not answer.
	request.AudioOnly, l.ViewURL = false, server.URL+"/recording.html"
	for _, view := range []any{l.ViewURL, nil} {
		if _, e := l.Start(t.Context(), request); e != nil {
			t.Fatal(e)
		}
		if got := calls["/twirp/livekit.Egress/StartRoomCompositeEgress"]["custom_base_url"]; got != view {
			t.Fatalf("page %v, want %v", got, view)
		}
		l.ViewURL = server.URL + "/gone.html"
	}
	if found, e := l.Find(t.Context(), request); e != nil || len(found) != 1 || found[0] != (RecordingEgressMatch{ID: "EG_1", State: egressComplete}) {
		t.Fatal(found, e)
	}
	if st, e := l.Status(t.Context(), "EG_1"); e != nil || st != (RecordingEgressStatus{State: egressComplete, Output: recording + ".mp4", Size: 42, StartedAt: time.Unix(0, 1766000000000000001).UTC(), EndedAt: time.Unix(0, 1766000042000000001).UTC()}) {
		t.Fatal(st, e)
	}
	if st, e := l.Status(t.Context(), "EG_other"); e != nil || st.State != egressMissing {
		t.Fatal(st, e)
	}
	if e := l.Stop(t.Context(), "EG_1"); e != nil {
		t.Fatal(e)
	}
	if _, e := l.OpenOutput(t.Context(), "../secret"); !errors.Is(e, fs.ErrNotExist) {
		t.Fatal("path escape", e)
	}
}

// Recording configuration is off by default and refuses partial setups.
func TestRecordingConfiguration(t *testing.T) {
	base := Options{LiveKitURL: "http://livekit:7880", LiveKitAPIKey: testLiveKitKey, LiveKitAPISecret: testLiveKitSecret, MediaStore: smallObjects{}, MediaScanner: cleanTestScanner{}}
	set := func(t *testing.T, env map[string]string) (Options, error) {
		for _, name := range []string{"RECORDING_EGRESS", "RECORDING_STAGING_ROOT", "RECORDING_EGRESS_OUTPUT_DIR", "RECORDING_COMPANY_IDS", "RECORDING_RETENTION_DAYS", "RECORDING_MAX_BYTES", "RECORDING_KEEP_PART_BEFORE_WITHDRAWAL", "RECORDING_VIEW_URL"} {
			t.Setenv(name, env[name])
		}
		o := base
		return o, configureRecording(&o)
	}
	t.Run("off", func(t *testing.T) {
		if o, e := set(t, nil); e != nil || o.RecordingEgress != nil {
			t.Fatal(o.RecordingEgress, e)
		}
	})
	root := t.TempDir()
	for name, env := range map[string]map[string]string{
		"no staging":     {"RECORDING_EGRESS": "livekit", "RECORDING_COMPANY_IDS": "*"},
		"no companies":   {"RECORDING_EGRESS": "livekit", "RECORDING_STAGING_ROOT": root},
		"unknown":        {"RECORDING_EGRESS": "cloud"},
		"public page":    {"RECORDING_EGRESS": "livekit", "RECORDING_STAGING_ROOT": root, "RECORDING_COMPANY_IDS": "*", "RECORDING_VIEW_URL": "https://example.com/recording.html"},
		"long retention": {"RECORDING_RETENTION_DAYS": "91"},
	} {
		t.Run(name, func(t *testing.T) {
			if _, e := set(t, env); e == nil {
				t.Fatal("accepted")
			}
		})
	}
	t.Run("no scanner", func(t *testing.T) {
		t.Setenv("RECORDING_EGRESS", "livekit")
		t.Setenv("RECORDING_STAGING_ROOT", root)
		t.Setenv("RECORDING_COMPANY_IDS", "*")
		o := base
		o.MediaScanner = nil
		if e := configureRecording(&o); e == nil {
			t.Fatal("accepted without a scanner")
		}
	})
	t.Run("livekit", func(t *testing.T) {
		t.Setenv("RECORDING_EGRESS", "livekit")
		t.Setenv("RECORDING_STAGING_ROOT", root)
		t.Setenv("RECORDING_COMPANY_IDS", "cmp_1, cmp_2")
		o := base
		if e := configureRecording(&o); e != nil || o.RecordingEgress == nil || len(o.RecordingCompanies) != 2 || o.RecordingKeepPart {
			t.Fatal(o.RecordingCompanies, e)
		}
	})
}

// PostgreSQL: the checks, the single active recording and the composite
// company keys hold, and the migration goes down and up again.
func TestMigration96ConstraintsAndDownUp(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("needs PostgreSQL")
	}
	f := newRecordingFixture(t)
	id := f.start()["id"].(string)
	refuse := func(what, sql string, args ...any) {
		t.Helper()
		if e := f.s.db.Exec(sql, args...).Error; e == nil {
			t.Fatal("accepted:", what)
		}
	}
	refuse("unknown state", "UPDATE connect_call_recordings SET state='bogus' WHERE id=?", id)
	refuse("unknown decision", "UPDATE connect_call_recording_consents SET decision='maybe' WHERE recording_id=?", id)
	refuse("foreign company consent", "UPDATE connect_call_recording_consents SET company_id=? WHERE recording_id=?", f.otherCID, id)
	refuse("unknown job", "INSERT INTO connect_call_recording_jobs(recording_id,operation,company_id,created_at) VALUES(?,'bogus',?,now())", id, f.cid)
	refuse("second active recording", `INSERT INTO connect_call_recordings(id,company_id,conversation_id,call_id,requested_by,retry_key,state,consent_deadline_at,requested_at,updated_at)
		VALUES('rec_second',?,?,?,?,'other','recording',now(),now(),now())`, f.cid, f.room, f.call, f.owner)
	down, _ := os.ReadFile("../migrations/96_call_recordings.down.sql")
	up, _ := os.ReadFile("../migrations/96_call_recordings.up.sql")
	noticeDown, _ := os.ReadFile("../migrations/110_meeting_recording_notice.down.sql")
	noticeUp, _ := os.ReadFile("../migrations/110_meeting_recording_notice.up.sql")
	expiryDown, _ := os.ReadFile("../migrations/128_recording_expiry_notice.down.sql")
	expiryUp, _ := os.ReadFile("../migrations/128_recording_expiry_notice.up.sql")
	for _, sql := range [][]byte{expiryDown, noticeDown, down, up, down, up, noticeUp, expiryUp} {
		if e := f.s.db.Exec(string(sql)).Error; e != nil {
			t.Fatal(e)
		}
	}
	if view := f.start(); view["state"] != recordingConsentPending {
		t.Fatal(view)
	}
}
