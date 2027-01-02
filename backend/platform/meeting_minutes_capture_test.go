package platform

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// minutesTestEngine is the fake engine with an error per amplitude. away: the
// speech service does not answer at all.
type minutesTestEngine struct {
	*fakeCaptionEngine
	mu   sync.Mutex
	errs map[int]error
	away atomic.Bool
	hold map[int]chan struct{} // an amplitude waits for its channel
}

func (e *minutesTestEngine) Ready() bool { return !e.away.Load() }

func (e *minutesTestEngine) Transcribe(ctx context.Context, audio CaptionAudio) (CaptionText, error) {
	amplitude := 0
	for _, v := range audio.PCM {
		amplitude = max(amplitude, int(v))
	}
	e.mu.Lock()
	failure, hold := e.errs[amplitude], e.hold[amplitude]
	e.mu.Unlock()
	text, e2 := e.fakeCaptionEngine.Transcribe(ctx, audio)
	if hold != nil {
		<-hold
	}
	if failure != nil {
		return CaptionText{}, failure
	}
	return text, e2
}

func (e *minutesTestEngine) answer(amplitude int, failure error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.errs[amplitude] = failure
}

// minutesFixture is the captions fixture (owner and member are connected,
// peer is in the room only) whose call belongs to a meeting of the owner, in
// a company with minutes on.
type minutesFixture struct {
	*captionFixture
	engine              *minutesTestEngine
	root, spoolRoot     string
	meeting, occurrence string
}

func offerMinutes(t *testing.T, s *Server, cid, user string) string {
	t.Helper()
	root := filepath.Join(t.TempDir(), "minutes")
	s.opts.MinutesEnabled, s.opts.MinutesSpoolRoot = true, root
	s.captions.line.certain = 0
	if e := s.db.Save(&ConnectCaptionSettings{CompanyID: cid, Enabled: true, MinutesEnabled: true, MinutesMode: minutesModePolicy, Version: 1, UpdatedBy: user, UpdatedAt: time.Now().UTC()}).Error; e != nil {
		t.Fatal(e)
	}
	return root
}

func newMinutesFixture(t *testing.T) *minutesFixture {
	t.Helper()
	f := &minutesFixture{captionFixture: newCaptionFixture(t)}
	f.engine = &minutesTestEngine{fakeCaptionEngine: f.captionFixture.engine, errs: map[int]error{}, hold: map[int]chan struct{}{}}
	f.s.opts.CaptionEngine = f.engine
	f.spoolRoot = offerMinutes(t, f.s, f.cid, f.owner)
	f.root = f.captionFixture.root + "/calls/" + f.call + "/minutes"
	f.meeting, f.occurrence = newID("mtg"), newID("occ")
	now := time.Now().UTC()
	for _, row := range []any{
		&ConnectMeeting{ID: f.meeting, CompanyID: f.cid, ConversationID: f.room, OrganizerID: f.owner, RetryKey: "m", RequestHash: "h", Title: "Plan", Kind: "instant", TimeZone: "UTC", LocalStart: "2027-01-02T10:00", DurationMinutes: 30, State: "scheduled", Version: 1, TakeMinutes: true, CreatedAt: nowString(), UpdatedAt: nowString()},
		&ConnectMeetingOccurrence{ID: f.occurrence, CompanyID: f.cid, MeetingID: f.meeting, ConversationID: f.room, RecurrenceLocal: "2027-01-02T10:00", TimeZone: "UTC", LocalStart: "2027-01-02T10:00", StartAt: now, EndAt: now.Add(time.Hour), Resolution: "exact", State: "scheduled", Version: 1, CallID: f.call},
		&ConnectMeetingLobby{OccurrenceID: f.occurrence, CompanyID: f.cid, MeetingID: f.meeting, ConversationID: f.room, CallID: f.call, LobbyMode: "guests", Capacity: 100, BoundAt: &now, Version: 1, UpdatedAt: now},
	} {
		if e := f.s.db.Create(row).Error; e != nil {
			t.Fatal(e)
		}
	}
	t.Cleanup(func() {
		f.s.captions.line.work.Wait()
		f.s.captions.line.close()
	})
	return f
}

// look runs the two workers once, as if the time of the next look had come.
func (f *minutesFixture) look() {
	f.t.Helper()
	f.lookOf(f.s.captions)
}

func (f *minutesFixture) lookOf(c *captionRuntime) {
	f.t.Helper()
	f.step(c, time.Now().UTC())
	c.mu.Lock()
	c.looked = time.Time{}
	c.mu.Unlock()
	if e := c.tick(f.t.Context(), time.Now().UTC()); e != nil {
		f.t.Fatal(e)
	}
}

func (f *minutesFixture) step(c *captionRuntime, at time.Time) {
	f.t.Helper()
	if e := c.line.step(f.t.Context(), context.Background(), at); e != nil {
		f.t.Fatal(e)
	}
}

// turn lets the engine hear what is due at a moment and settles its answers.
func (f *minutesFixture) turn(at time.Time) {
	f.t.Helper()
	l := f.s.captions.line
	f.step(f.s.captions, at)
	eventually(f.t, "engine answers", func() bool {
		l.mu.Lock()
		defer l.mu.Unlock()
		for _, heard := range l.heard {
			if !heard.done {
				return false
			}
		}
		return true
	})
	f.step(f.s.captions, at)
}

// minutes is the call's minutes session.
func (f *minutesFixture) minutes() ConnectCaptionSession {
	f.t.Helper()
	row, e := minutesSession(f.s.db, f.cid, f.call, f.occurrence, false)
	if e != nil {
		f.t.Fatal(e)
	}
	return row
}

// running starts the minutes; the session began a while ago, so what is said
// lies within it.
func (f *minutesFixture) running() string {
	f.t.Helper()
	f.look()
	id := f.minutes().ID
	if id == "" {
		f.t.Fatal("no minutes started")
	}
	f.set(id, map[string]any{"started_at": time.Now().UTC().Add(-30 * time.Second)})
	return id
}

func (f *minutesFixture) set(id string, changes map[string]any) {
	f.t.Helper()
	if e := f.s.db.Model(&ConnectCaptionSession{}).Where("id=?", id).Updates(changes).Error; e != nil {
		f.t.Fatal(e)
	}
}

// hear speaks and waits until the sentence is in the line.
func (f *minutesFixture) hear(user string, amplitude int16) {
	f.t.Helper()
	id := f.minutes().ID
	n := f.minutes().Pending
	f.say(user, amplitude)
	eventually(f.t, "a waiting sentence", func() bool {
		return f.minutes().Pending == n+1 && int64(f.s.captions.line.current().count(id)) == n+1
	})
}

// written runs the line until nothing waits.
func (f *minutesFixture) written(id string) []ConnectCaptionSegment {
	f.t.Helper()
	eventually(f.t, "an empty line", func() bool {
		f.turn(time.Now().UTC())
		return f.minutes().Pending == 0
	})
	return f.segments(id)
}

func (f *minutesFixture) texts(id string) (out []string) {
	f.t.Helper()
	for _, row := range f.segments(id) {
		out = append(out, row.Text)
	}
	return out
}

func (f *minutesFixture) endCall() {
	f.t.Helper()
	var call CommunicationCall
	if e := f.s.db.First(&call, "id=?", f.call).Error; e != nil {
		f.t.Fatal(e)
	}
	financeOK(f.t, f.s, "POST", f.captionFixture.root+"/calls/"+f.call+"/end", map[string]any{"expectedVersion": call.Version}, f.ownerC)
}

// released waits until the capture of an ended session gave its lease back.
func (f *minutesFixture) released() {
	f.t.Helper()
	f.tick()
	eventually(f.t, "a free lease", func() bool { return f.minutes().LeaseToken == "" })
}

func (f *minutesFixture) view(c *http.Cookie) map[string]any {
	f.t.Helper()
	return financeOK(f.t, f.s, "GET", f.root, nil, c)
}

func (f *minutesFixture) files() (n int) {
	f.t.Helper()
	paths, e := filepath.Glob(filepath.Join(f.spoolRoot, "*", "*"))
	if e != nil {
		f.t.Fatal(e)
	}
	return len(paths)
}

func (f *minutesFixture) switchTo(field string, on bool) {
	f.t.Helper()
	financeOK(f.t, f.s, "PUT", f.captionFixture.root+"/caption-settings", map[string]any{field: on}, f.ownerC)
}

// The server starts the minutes of a meeting by itself: one session, one
// notice, everybody of the company heard by policy, in the order they spoke.
func TestMinutesStartByThemselves(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	row := f.minutes()
	if row.State != captionActive || row.Reason != minutesReasonPolicy || row.RequestedBy != f.owner || row.RetryKey != "minutes:"+f.call+":"+f.occurrence || row.OccurrenceID != f.occurrence || row.ExpiresAt != nil || row.LeaseToken == "" {
		t.Fatalf("session %+v", row)
	}
	var consents []ConnectCaptionConsent
	if e := f.s.db.Where("session_id=?", id).Order("user_id").Find(&consents).Error; e != nil || len(consents) != 2 {
		t.Fatalf("consents %+v %v", consents, e)
	}
	for _, c := range consents {
		if !in(c.UserID, f.owner, f.member) || c.Decision != transcriptConsentGranted || c.Source != captionSourcePolicy || c.CapturedAt == nil {
			t.Fatalf("consent %+v", c)
		}
	}
	f.hear(f.member, 2000)
	f.hear(f.owner, 1000)
	rows := f.written(id)
	if len(rows) != 2 || rows[0].SpeakerID != f.member || rows[0].Text != "words 2000" || rows[1].Text != "words 1000" || rows[0].EndMS < rows[0].StartMS || rows[0].TextHash != transcriptTextHash(rows[0].Text) {
		t.Fatalf("segments %+v", rows)
	}
	if f.files() != 0 || f.minutes().LastSequence != 2 || f.minutes().Revision != 2 {
		t.Fatalf("%d files left, session %+v", f.files(), f.minutes())
	}
	for range 3 {
		f.look()
	}
	var sessions, notices int64
	f.s.db.Model(&ConnectCaptionSession{}).Where("call_id=?", f.call).Count(&sessions)
	f.s.db.Model(&Message{}).Where("conversation_id=? AND body LIKE ?", f.room, "This meeting is being written down.%kept until the host deletes it.").Count(&notices)
	if sessions != 1 || notices != 1 || f.minutes().NoticeMessageID == "" || len(connectAudits(t, f.s, f.cid, minutesAuditStarted)) != 1 {
		t.Fatalf("%d sessions, %d notices", sessions, notices)
	}
	// For the people in the call these are not live captions.
	if st := f.status(f.ownerC); st["session"] != nil || len(asList(st["captions"])) != 0 {
		t.Fatalf("captions show the minutes: %v", st)
	}
}

// Every reason not to start.
func TestMinutesDoNotStart(t *testing.T) {
	for name, change := range map[string]func(f *minutesFixture) error{
		"company switch off": func(f *minutesFixture) error {
			return f.s.db.Model(&ConnectCaptionSettings{}).Where("company_id=?", f.cid).Update("minutes_enabled", false).Error
		},
		"no settings row": func(f *minutesFixture) error {
			return f.s.db.Where("company_id=?", f.cid).Delete(&ConnectCaptionSettings{}).Error
		},
		"meeting switch off": func(f *minutesFixture) error {
			return f.s.db.Model(&ConnectMeeting{}).Where("id=?", f.meeting).Update("take_minutes", false).Error
		},
		"a call without a meeting": func(f *minutesFixture) error {
			return errors.Join(f.s.db.Where("call_id=?", f.call).Delete(&ConnectMeetingLobby{}).Error, f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Update("call_id", "").Error)
		},
		"nobody connected": func(f *minutesFixture) error {
			return f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=?", f.call).Update("state", "left").Error
		},
		"a session of a room": func(f *minutesFixture) error {
			return f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Update("mode", "huddle").Error
		},
		"server switch off":    func(f *minutesFixture) error { f.s.opts.MinutesEnabled = false; return nil },
		"no approved company":  func(f *minutesFixture) error { f.s.opts.MinutesCompanies = []string{"another"}; return nil },
		"captions not allowed": func(f *minutesFixture) error { f.s.opts.CaptionCompanies = []string{"another"}; return nil },
		"no engine":            func(f *minutesFixture) error { f.s.opts.CaptionEngine = nil; return nil },
		"no folder":            func(f *minutesFixture) error { f.s.opts.MinutesSpoolRoot = ""; return nil },
		"call over":            func(f *minutesFixture) error { f.endCall(); return nil },
	} {
		t.Run(name, func(t *testing.T) {
			f := newMinutesFixture(t)
			if e := change(f); e != nil {
				t.Fatal(e)
			}
			f.look()
			if row := f.minutes(); row.ID != "" {
				t.Fatalf("started: %+v", row)
			}
			if got := f.audio.opens(); len(got) != 0 {
				t.Fatalf("heard %v", got)
			}
		})
	}
}

// Many processes look at the same moment: one session, one notice, and one of
// them captures.
func TestMinutesOneSessionFromManyProcesses(t *testing.T) {
	f := newMinutesFixture(t)
	runtimes := []*captionRuntime{f.s.captions}
	for range 5 {
		runtimes = append(runtimes, newCaptionRuntime(f.s))
	}
	var wait sync.WaitGroup
	failures := make(chan error, 64)
	begin := make(chan struct{})
	for _, c := range runtimes {
		wait.Add(1)
		go func() {
			defer wait.Done()
			<-begin
			for range 3 {
				c.mu.Lock()
				c.looked = time.Time{}
				c.mu.Unlock()
				failures <- c.startMinutes(context.Background(), time.Now().UTC())
			}
		}()
	}
	close(begin)
	wait.Wait()
	close(failures)
	for e := range failures {
		if e != nil {
			t.Fatal(e)
		}
	}
	var sessions, notices int64
	f.s.db.Model(&ConnectCaptionSession{}).Where("call_id=? AND purpose=?", f.call, captionPurposeMinutes).Count(&sessions)
	f.s.db.Model(&Message{}).Where("conversation_id=? AND body LIKE ?", f.room, "This meeting is being written down.%").Count(&notices)
	if sessions != 1 || notices != 1 {
		t.Fatalf("%d sessions, %d notices", sessions, notices)
	}
	// The unique indexes refuse a second row even without the locks.
	twin := f.minutes()
	twin.ID, twin.LeaseToken = newID("cap"), ""
	if e := f.s.db.Create(&twin).Error; e == nil || !minutesLostRace(e) {
		t.Fatalf("a second session: %v", e)
	}
	// The process that has the folder captures; the other leaves it alone.
	f.look()
	other := runtimes[1]
	f.lookOf(other)
	if f.minutes().LeaseToken == "" || len(other.runs) != 0 || other.line.current() != nil {
		t.Fatal("two processes capture")
	}
}

// A guest joins: the minutes go on, and the guest is never heard.
func TestMinutesIgnoreGuests(t *testing.T) {
	g := newGuestFixture(t)
	audio, engine := &fakeCaptionAudio{streams: map[string]*fakeCaptionStream{}}, &fakeCaptionEngine{lang: map[int]string{}}
	g.s.opts.CaptionEngine, g.s.opts.CaptionAudio, g.s.opts.CaptionCompanies = engine, audio, []string{"*"}
	offerMinutes(t, g.s, g.cid, g.owner)
	call := g.startCall()
	host, _ := g.enterCall(call, g.owner, g.ownerC)
	look := func() ConnectCaptionSession {
		t.Helper()
		if e := g.s.captions.line.step(t.Context(), context.Background(), time.Now().UTC()); e != nil {
			t.Fatal(e)
		}
		g.s.captions.looked = time.Time{}
		if e := g.s.captions.tick(t.Context(), time.Now().UTC()); e != nil {
			t.Fatal(e)
		}
		var row ConnectCaptionSession
		if e := g.s.db.Limit(1).Find(&row, "call_id=? AND purpose=?", call, captionPurposeMinutes).Error; e != nil {
			t.Fatal(e)
		}
		return row
	}
	t.Cleanup(func() { g.s.captions.shutdown(); g.s.captions.line.close() })
	before := look()
	if before.State != captionActive || before.RequestedBy != g.owner {
		t.Fatalf("session %+v", before)
	}
	gC, _, guest := g.enterAsGuest("Visitor")
	after := look()
	if after.State != captionActive || after.LeaseToken == "" || after.ID != before.ID {
		t.Fatalf("the guest stopped the minutes: %+v", after)
	}
	var consents []string
	g.s.db.Model(&ConnectCaptionConsent{}).Where("session_id=?", after.ID).Pluck("user_id", &consents)
	if !slices.Equal(consents, []string{g.owner}) || slices.Contains(audio.opens(), guest.Subject) || !slices.Contains(audio.opens(), host.Subject) {
		t.Fatalf("consents %v, heard %v", consents, audio.opens())
	}
	// A guest has no account, so the routes do not know the guest.
	for _, path := range []string{"", "/stop", "/start"} {
		method := "POST"
		if path == "" {
			method = "GET"
		}
		if st, b, _ := guestReq(t, g.s, method, g.root+"/calls/"+call+"/minutes"+path, nil, gC); st != 401 && st != 404 {
			t.Fatalf("guest %s: %d %v", path, st, b)
		}
	}
}

// The host leaves, loses the account, or the captions switch goes off: the
// minutes do not depend on any of them.
func TestMinutesGoOnWithoutTheHost(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	if e := f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, f.owner).Update("state", "left").Error; e != nil {
		t.Fatal(e)
	}
	f.switchTo("enabled", false)
	f.look()
	f.hear(f.member, 2000)
	if got := f.written(id); len(got) != 1 || f.minutes().State != captionActive {
		t.Fatalf("captions off: %v, %+v", got, f.minutes())
	}
	if e := f.s.db.Model(&User{}).Where("id=?", f.owner).Update("suspended", true).Error; e != nil {
		t.Fatal(e)
	}
	f.look()
	if row := f.minutes(); row.State != captionActive || row.LeaseToken == "" {
		t.Fatalf("host gone: %+v", row)
	}
}

// On a stage only speakers are heard; a listener may still read the text. No
// meeting has a stage today (a stage is a voice room), so the call becomes one
// between the start of the minutes and the capture.
func TestMinutesOnAStage(t *testing.T) {
	f := newMinutesFixture(t)
	now := time.Now().UTC()
	if e := f.s.captions.startMinutes(t.Context(), now); e != nil {
		t.Fatal(e)
	}
	stage := map[string]any{"stage": true, "mode": "voice_room", "voice_room_id": "vr_1", "session_generation": 1}
	if e := errors.Join(f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Updates(stage).Error,
		f.s.db.Create(&ConnectStageParticipant{CallID: f.call, UserID: f.owner, CompanyID: f.cid, ConversationID: f.room, Role: stageSpeaker, Revision: 1, UnconfirmedSince: now, UpdatedAt: now}).Error); e != nil {
		t.Fatal(e)
	}
	id := f.running()
	eventually(t, "the speaker's stream", func() bool { return len(f.audio.opens()) > 0 })
	f.look()
	if got := f.audio.opens(); !slices.Equal(got, []string{f.identity(f.owner)}) {
		t.Fatalf("heard %v", got)
	}
	f.hear(f.owner, 1000)
	f.written(id)
	f.endCall()
	f.released()
	if st, b := f.transcript(id, f.memberC); st != 200 || len(asList(b["segments"])) != 1 {
		t.Fatalf("the listener reads: %d %v", st, b)
	}
	if st, _ := f.transcript(id, f.peerC); st != 404 {
		t.Fatalf("a person who was not there reads: %d", st)
	}
}

// Stop and start by the host use the same session, and the words from before
// the stop are kept.
func TestMinutesStopAndStart(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	f.hear(f.member, 2000)
	b := financeOK(t, f.s, "POST", f.root+"/stop", nil, f.ownerC)
	if b["state"] != minutesOff || b["reason"] != "" || b["canControl"] != true {
		t.Fatalf("stopped view %v", b)
	}
	row := f.minutes()
	if row.ID != id || row.State != captionEnded || row.Reason != minutesReasonStopped || row.EndedAt == nil || row.ExpiresAt != nil {
		t.Fatalf("stopped %+v", row)
	}
	// Again: the same answer, and nothing happens.
	if again := financeOK(t, f.s, "POST", f.root+"/stop", nil, f.ownerC); fmt.Sprint(again) != fmt.Sprint(b) || f.minutes().Version != row.Version {
		t.Fatalf("second stop %v", again)
	}
	f.released()
	if got := f.written(id); len(got) != 1 {
		t.Fatalf("words from before the stop: %v", got)
	}
	f.look()
	if f.minutes().State != captionEnded {
		t.Fatal("the worker started stopped minutes again")
	}
	if b := financeOK(t, f.s, "POST", f.root+"/start", nil, f.ownerC); b["state"] != minutesListening {
		t.Fatalf("started view %v", b)
	}
	version := f.minutes().Version
	if b := financeOK(t, f.s, "POST", f.root+"/start", nil, f.ownerC); b["state"] != minutesListening || f.minutes().Version != version {
		t.Fatalf("second start %v", b)
	}
	f.look()
	f.hear(f.owner, 1000)
	f.written(id)
	if got := f.texts(id); !slices.Equal(got, []string{"words 2000", "words 1000"}) {
		t.Fatalf("texts %v", got)
	}
	row = f.minutes()
	if row.ID != id || row.State != captionActive || row.EndedAt != nil || row.ExpiresAt != nil || row.Reason != minutesReasonStarted {
		t.Fatalf("restarted %+v", row)
	}
	var notices int64
	f.s.db.Model(&Message{}).Where("conversation_id=? AND body LIKE ?", f.room, "This meeting is being written down.%").Count(&notices)
	started, ended := connectAudits(t, f.s, f.cid, minutesAuditStarted), connectAudits(t, f.s, f.cid, minutesAuditEnded)
	if notices != 1 || len(started) != 2 || len(ended) != 1 || started[1]["actor"] != f.owner || ended[0]["actor"] != f.owner {
		t.Fatalf("%d notices, started %v, ended %v", notices, started, ended)
	}
}

// A stop before the worker came is kept, and a start works in a meeting whose
// switch is off.
func TestMinutesStopBeforeTheStart(t *testing.T) {
	f := newMinutesFixture(t)
	if b := financeOK(t, f.s, "POST", f.root+"/stop", nil, f.ownerC); b["state"] != minutesOff {
		t.Fatalf("view %v", b)
	}
	f.look()
	if row := f.minutes(); row.State != captionEnded || row.Reason != minutesReasonStopped || row.NoticeMessageID != "" {
		t.Fatalf("session %+v", row)
	}
	if e := f.s.db.Model(&ConnectMeeting{}).Where("id=?", f.meeting).Update("take_minutes", false).Error; e != nil {
		t.Fatal(e)
	}
	if b := financeOK(t, f.s, "POST", f.root+"/start", nil, f.ownerC); b["state"] != minutesListening {
		t.Fatalf("view %v", b)
	}
	f.look()
	if row := f.minutes(); row.State != captionActive || row.LeaseToken == "" || row.NoticeMessageID == "" {
		t.Fatalf("session %+v", row)
	}
}

// A switch that goes off ends the minutes, keeps the words from before, and
// they go on when it is on again. The captions switch is another one.
func TestMinutesFollowTheSwitches(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	f.hear(f.member, 2000)
	f.switchTo("minutesEnabled", false)
	if row := f.minutes(); row.State != captionEnded || row.Reason != minutesReasonCompany {
		t.Fatalf("company switch: %+v", row)
	}
	if b := f.view(f.memberC); b["state"] != minutesOff || b["reason"] != minutesWhyCompany {
		t.Fatalf("view %v", b)
	}
	if st, b, _ := req(t, f.s, "POST", f.root+"/start", nil, f.ownerC); st != 409 {
		t.Fatalf("start with the company switch off: %d %v", st, b)
	}
	f.released()
	f.written(id)
	f.look()
	if f.minutes().State != captionEnded {
		t.Fatal("started with the company switch off")
	}
	f.switchTo("minutesEnabled", true)
	f.look()
	if row := f.minutes(); row.ID != id || row.State != captionActive {
		t.Fatalf("switch on again: %+v", row)
	}
	// The switch of the meeting works the same; the worker sees it.
	take := func(on bool) {
		t.Helper()
		if e := f.s.db.Model(&ConnectMeeting{}).Where("id=?", f.meeting).Update("take_minutes", on).Error; e != nil {
			t.Fatal(e)
		}
		f.look()
	}
	take(false)
	if row := f.minutes(); row.State != captionEnded || row.Reason != minutesReasonMeeting {
		t.Fatalf("meeting switch: %+v", row)
	}
	if b := f.view(f.ownerC); b["state"] != minutesOff || b["reason"] != minutesWhyMeeting {
		t.Fatalf("view %v", b)
	}
	f.released()
	take(true)
	if row := f.minutes(); row.State != captionActive {
		t.Fatalf("meeting switch on again: %+v", row)
	}
	if got := f.texts(id); !slices.Equal(got, []string{"words 2000"}) {
		t.Fatalf("texts %v", got)
	}
}

// The end of the call ends captions and minutes, and the line goes on.
func TestMinutesEndWithTheCall(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	captions := f.startCaptions()
	f.look()
	f.hear(f.member, 2000)
	f.endCall()
	if row := f.minutes(); row.State != captionEnded || row.Reason != "call_ended" || row.Pending != 1 {
		t.Fatalf("minutes %+v", row)
	}
	if row := f.session(captions); row.State != captionEnded || row.Reason != "call_ended" {
		t.Fatalf("captions %+v", row)
	}
	f.released()
	finished := func() bool {
		t.Helper()
		ok, e := minutesFinished(f.s.db, f.minutes())
		if e != nil {
			t.Fatal(e)
		}
		return ok
	}
	if finished() || transcriptComplete(f.minutes()) {
		t.Fatal("finished while a sentence waits")
	}
	f.written(id)
	if !finished() || !transcriptComplete(f.minutes()) || !slices.Equal(f.texts(id), []string{"words 2000"}) {
		t.Fatalf("not finished: %+v %v", f.minutes(), f.texts(id))
	}
}

// Only the first four hours are written down.
func TestMinutesTooLong(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	f.hear(f.member, 2000)
	f.set(id, map[string]any{"started_at": time.Now().UTC().Add(-minutesLimit)})
	f.look()
	if row := f.minutes(); row.State != captionEnded || row.Reason != minutesReasonTooLong {
		t.Fatalf("after four hours %+v", row)
	}
	if b := f.view(f.ownerC); b["state"] != minutesListening || b["reason"] != minutesReasonTooLong {
		t.Fatalf("view %v", b)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/start", nil, f.ownerC); st != 409 {
		t.Fatalf("start after four hours: %d", st)
	}
	f.released()
	f.look()
	f.written(id)
	f.endCall()
	if b := f.view(f.ownerC); b["state"] != minutesWriting || b["reason"] != minutesReasonTooLong {
		t.Fatalf("view after the end %v", b)
	}
}

// An engine that is busy or away loses nothing: the sentence waits, and being
// away is no try.
func TestMinutesWaitForTheEngine(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	f.engine.answer(2000, fmt.Errorf("%w: busy", errSpeechBusy))
	f.hear(f.member, 2000)
	now := time.Now().UTC()
	f.turn(now)
	line := f.s.captions.line.current()
	waiting := line.oldest(id, -1)
	if len(waiting) != 1 || waiting[0].Tries != 1 || !waiting[0].Next.After(now) || f.minutes().Pending != 1 || f.minutes().Gaps != 0 {
		t.Fatalf("busy: %+v %+v", waiting, f.minutes())
	}
	// Not before its time.
	heard := len(f.engine.amplitudes())
	f.turn(now)
	f.engine.away.Store(true)
	f.turn(now.Add(time.Hour))
	if got := line.oldest(id, -1); len(f.engine.amplitudes()) != heard || got[0].Tries != 1 {
		t.Fatalf("tried too early or while away: %+v", got)
	}
	f.engine.away.Store(false)
	f.engine.answer(2000, nil)
	f.turn(now.Add(time.Hour))
	if got := f.texts(id); !slices.Equal(got, []string{"words 2000"}) || f.minutes().Pending != 0 || f.minutes().Gaps != 0 || f.files() != 0 {
		t.Fatalf("after recovery %v %+v", got, f.minutes())
	}
}

// A sentence that can never be written down is a gap: at once on a final
// error, else after 20 tries over at least 10 minutes. The next one goes on.
func TestMinutesGiveUp(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	f.engine.answer(2000, fmt.Errorf("%w: bad_audio", errSpeechRefused))
	f.hear(f.member, 2000)
	f.hear(f.owner, 1000)
	now := time.Now().UTC()
	f.turn(now)
	f.turn(now)
	if row := f.minutes(); row.Gaps != 1 || row.Pending != 0 || !slices.Equal(f.texts(id), []string{"words 1000"}) || f.files() != 0 {
		t.Fatalf("final error: %+v %v", row, f.texts(id))
	}
	// Twenty quick tries are not enough, and ten minutes alone neither.
	f.engine.answer(3000, fmt.Errorf("%w: busy", errSpeechBusy))
	f.hear(f.member, 3000)
	line := f.s.captions.line.current()
	stay := func(tries int, first time.Time) minutesSentence {
		t.Helper()
		m := line.oldest(id, 1)[0]
		for m.Tries < tries {
			if e := line.retry(m, first, first); e != nil {
				t.Fatal(e)
			}
			m = line.oldest(id, 1)[0]
		}
		return m
	}
	stay(minutesTries-2, now)
	f.turn(now.Add(minutesTrying))
	if row := f.minutes(); row.Gaps != 1 || row.Pending != 1 || line.oldest(id, 1)[0].Tries != minutesTries-1 {
		t.Fatalf("19 tries over ten minutes: %+v", row)
	}
	f.turn(now.Add(2 * minutesTrying))
	if row := f.minutes(); row.Gaps != 2 || row.Pending != 0 || f.files() != 0 {
		t.Fatalf("20 tries: %+v", row)
	}
	f.hear(f.member, 3000)
	stay(minutesTries+3, time.Now().UTC())
	f.turn(time.Now().UTC().Add(time.Minute))
	if row := f.minutes(); row.Gaps != 2 || row.Pending != 1 {
		t.Fatalf("many tries in a minute: %+v", row)
	}
	// A service that is away costs no sentence, unless it never ends.
	f.engine.answer(3000, fmt.Errorf("%w (%w): unreachable", errSpeechBusy, errSpeechAway))
	f.turn(time.Now().UTC().Add(3 * minutesTrying))
	if row := f.minutes(); row.Gaps != 2 || row.Pending != 1 {
		t.Fatalf("the service was away: %+v", row)
	}
	stay(minutesAwayTries-1, time.Now().UTC())
	f.turn(time.Now().UTC().Add(5 * minutesTrying))
	if row := f.minutes(); row.Gaps != 3 || row.Pending != 0 {
		t.Fatalf("it breaks the service again and again: %+v", row)
	}
}

// The line goes on after a restart, and a crash between storing a sentence
// and deleting its file never stores it twice.
func TestMinutesAfterARestart(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	f.hear(f.member, 1000)
	old := f.s.captions
	for i := range 2 {
		at := time.Now().UTC().Add(time.Duration(i+1) * 2 * time.Second)
		draft, e := old.line.current().write(minutesSentence{Session: id, User: f.owner, Version: 1, At: at, End: at.Add(time.Second)}, tone(int16(2000+1000*i), time.Second))
		if e != nil {
			t.Fatal(e)
		}
		if e := draft.commit(); e != nil {
			t.Fatal(e)
		}
	}
	waiting := old.line.current().oldest(id, -1)
	// The first is stored, but its file is still there. The count of another
	// one got lost.
	if e := old.line.store(t.Context(), waiting[0], CaptionText{Text: "words 1000", Language: "en", EndMS: 900}, len(tone(1, time.Second)), time.Now().UTC()); e != nil {
		t.Fatal(e)
	}
	f.set(id, map[string]any{"pending": 7})
	f.endCall()
	f.released()
	old.line.close()
	f.s.captions = newCaptionRuntime(f.s)
	f.s.captions.line.certain = 0
	if f.files() != 3 {
		t.Fatalf("%d files wait", f.files())
	}
	f.step(f.s.captions, time.Now().UTC())
	if row := f.minutes(); row.Gaps != 5 {
		t.Fatalf("lost sentences are not counted: %+v", row)
	}
	f.written(id)
	if got := f.texts(id); !slices.Equal(got, []string{"words 1000", "words 2000", "words 3000"}) || f.files() != 0 || f.minutes().LastSequence != 3 {
		t.Fatalf("after the restart %v %+v", got, f.minutes())
	}
	// Storing the same sentence again, whoever does it, changes nothing.
	before := f.minutes()
	if e := f.s.captions.line.store(t.Context(), waiting[1], CaptionText{Text: "other", Language: "en"}, 16, time.Now().UTC()); e != nil {
		t.Fatal(e)
	}
	if after := f.minutes(); after.LastSequence != before.LastSequence || after.Pending != 0 || len(f.texts(id)) != 3 {
		t.Fatalf("stored twice: %+v", after)
	}
}

// A process that died holds its lease for a while. Nothing is counted before
// that, and capture waits for the count.
func TestMinutesAfterACrash(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	f.hear(f.member, 1000)
	f.s.captions.line.close() // The process is gone; its lease is not.
	next := newCaptionRuntime(f.s)
	next.line.certain = 0
	t.Cleanup(func() { next.shutdown(); next.line.work.Wait(); next.line.close() })
	now := time.Now().UTC()
	f.set(id, map[string]any{"lease_token": "dead", "lease_until": now.Add(captionLease)})
	f.step(next, now)
	if next.line.mayHear(id) || f.minutes().Pending != 1 {
		t.Fatal("counted while the old lease runs")
	}
	f.step(next, now.Add(captionLease+time.Second))
	if !next.line.mayHear(id) || f.minutes().Pending != 1 || f.minutes().Gaps != 0 {
		t.Fatalf("after the lease %+v", f.minutes())
	}
}

// Several sentences are heard at once, and stored in the order of their time.
// A sentence waits until no earlier one can come.
func TestMinutesKeepTheOrder(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	first := make(chan struct{})
	f.engine.hold[1000] = first
	f.hear(f.member, 1000)
	f.hear(f.owner, 2000)
	f.step(f.s.captions, time.Now().UTC())
	eventually(t, "both heard", func() bool {
		f.step(f.s.captions, time.Now().UTC())
		l := f.s.captions.line
		l.mu.Lock()
		defer l.mu.Unlock()
		done := 0
		for _, heard := range l.heard {
			if heard.done {
				done++
			}
		}
		return len(l.heard) == 2 && done == 1
	})
	if got := f.texts(id); len(got) != 0 {
		t.Fatalf("the second sentence overtook the first: %v", got)
	}
	close(first)
	f.written(id)
	if got := f.texts(id); !slices.Equal(got, []string{"words 1000", "words 2000"}) {
		t.Fatalf("order %v", got)
	}
	f.s.captions.line.certain = minutesCertain
	f.hear(f.member, 3000)
	f.turn(time.Now().UTC())
	if len(f.texts(id)) != 2 {
		t.Fatal("stored while an earlier sentence could still come")
	}
	f.turn(time.Now().UTC().Add(minutesCertain))
	if len(f.texts(id)) != 3 {
		t.Fatal("not stored after the wait")
	}
}

// Live captions go first: minutes take no engine run that they need.
func TestMinutesLetCaptionsGoFirst(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	c := f.s.captions
	f.hear(f.member, 2000)
	for range cap(c.slots) {
		c.slots <- struct{}{}
	}
	f.turn(time.Now().UTC())
	if len(f.engine.amplitudes()) != 0 {
		t.Fatal("heard although every engine run is taken")
	}
	<-c.slots
	f.startCaptions()
	f.look()
	if len(c.runs) != 2 || c.slotForMinutes() {
		t.Fatal("the run that is kept for live captions was taken")
	}
	for len(c.slots) > 0 {
		<-c.slots
	}
	if got := f.written(id); len(got) != 1 {
		t.Fatalf("afterwards %v", got)
	}
}

// Nothing waits longer than 24 hours, and sentences of a process that never
// comes back do not hold the minutes up for ever.
func TestMinutesSweep(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	f.engine.away.Store(true)
	f.hear(f.member, 2000)
	f.endCall()
	f.released()
	now := time.Now().UTC()
	f.step(f.s.captions, now.Add(minutesKept-time.Minute))
	if f.minutes().Pending != 1 {
		t.Fatal("deleted too early")
	}
	f.step(f.s.captions, now.Add(minutesKept+time.Minute))
	if row := f.minutes(); row.Pending != 0 || row.Gaps != 1 || f.files() != 0 {
		t.Fatalf("after 24 hours %+v, %d files", row, f.files())
	}
	if ok, e := minutesFinished(f.s.db, f.minutes()); e != nil || !ok {
		t.Fatalf("not finished: %v", e)
	}
	f.set(id, map[string]any{"pending": 4, "updated_at": now})
	f.s.captions.line.cleaned = time.Time{}
	f.step(f.s.captions, now.Add(minutesLost-time.Minute))
	if f.minutes().Pending != 4 {
		t.Fatal("another process was given up too early")
	}
	f.s.captions.line.cleaned = time.Time{}
	f.step(f.s.captions, now.Add(minutesLost+time.Minute))
	if row := f.minutes(); row.Pending != 0 || row.Gaps != 5 {
		t.Fatalf("lost sentences %+v", row)
	}
}

// Deleting the record deletes what still waits for it, and nothing of it is
// written down afterwards.
func TestMinutesDeleted(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	hold := make(chan struct{})
	f.engine.hold[2000] = hold
	f.hear(f.member, 2000)
	f.hear(f.owner, 1000)
	f.step(f.s.captions, time.Now().UTC())
	financeOK(t, f.s, "POST", f.root+"/stop", nil, f.ownerC)
	f.released()
	financeOK(t, f.s, "DELETE", f.captionFixture.root+"/transcripts/"+id, nil, f.ownerC)
	if f.files() != 0 {
		t.Fatalf("%d files after the deletion", f.files())
	}
	close(hold)
	f.turn(time.Now().UTC())
	f.look()
	if row := f.minutes(); row.State != captionDeleted || row.Pending != 0 || len(f.texts(id)) != 0 {
		t.Fatalf("after the deletion %+v %v", row, f.texts(id))
	}
	// The host cannot bring it back, and no other session is made.
	if b := f.view(f.ownerC); b["state"] != minutesOff || b["canControl"] != false || b["transcriptId"] != "" {
		t.Fatalf("view %v", b)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/start", nil, f.ownerC); st != 409 {
		t.Fatalf("start after the deletion: %d", st)
	}
}

// The text has no end date (owner, 2 January 2027), also when the company or
// the chat deletes recordings early. Other transcripts still go by their age.
func TestMinutesNeverExpire(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	f.hear(f.member, 2000)
	f.written(id)
	f.endCall()
	f.released()
	row := f.minutes()
	if row.State != captionEnded || row.EndedAt == nil || row.ExpiresAt != nil {
		t.Fatalf("ended %+v", row)
	}
	other := row
	other.ID, other.RetryKey, other.Purpose, other.ExpiresAt = newID("cap"), "captions", "captions", new(row.EndedAt.AddDate(0, 0, 90))
	days := 1
	for _, e := range []error{f.s.db.Create(&other).Error, f.s.db.Create(&ConnectCompanyPolicy{CompanyID: f.cid, RecordingRetentionDays: &days, UpdatedAt: *row.EndedAt}).Error} {
		if e != nil {
			t.Fatal(e)
		}
	}
	if n, e := runRetentionKinds(t, f.s, row.EndedAt.AddDate(20, 0, 0), "transcripts"); n != 1 || e != nil {
		t.Fatal("swept", n, e)
	}
	if row := f.minutes(); row.State != captionEnded || len(f.texts(id)) != 1 {
		t.Fatalf("after twenty years %+v", row)
	}
	// An end date from before the decision does not hide them either.
	f.s.db.Model(&ConnectCaptionSession{}).Where("id=?", id).Update("expires_at", time.Now().Add(-time.Hour))
	if b := f.view(f.ownerC); b["transcriptId"] != id || b["retentionDays"] != float64(0) {
		t.Fatalf("view %v", b)
	}
	list := asList(financeOK(t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.room+"/transcripts", nil, f.ownerC)["transcripts"])
	if len(list) != 1 || list[0].(map[string]any)["id"] != id || list[0].(map[string]any)["expiresAt"] != nil {
		t.Fatalf("list %v", list)
	}
}

// A full line costs a sentence, not the meeting: the gap is counted and said
// once in the log. No log names a file, a path or a word.
func TestMinutesFullLineAndQuietLogs(t *testing.T) {
	var logs bytes.Buffer
	var logMu sync.Mutex
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(lockedWriter{&logMu, &logs}, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	f := newMinutesFixture(t)
	f.s.opts.MinutesSpoolMaxBytes = 60_000 // one sentence
	id := f.running()
	f.hear(f.member, 2000)
	for n := range 2 {
		f.say(f.owner, 1000)
		eventually(t, "a gap", func() bool { return f.minutes().Gaps == int64(n+1) })
	}
	if f.minutes().Pending != 1 || f.minutes().State != captionActive {
		t.Fatalf("session %+v", f.minutes())
	}
	f.engine.answer(2000, fmt.Errorf("%w: bad_audio words 2000", errSpeechRefused))
	f.turn(time.Now().UTC())
	f.engine.answer(4000, errors.New("words 4000"))
	f.hear(f.owner, 4000)
	f.turn(time.Now().UTC())
	if f.minutes().Pending != 1 || f.minutes().Gaps != 3 || len(f.texts(id)) != 0 {
		t.Fatalf("session %+v", f.minutes())
	}
	logMu.Lock()
	text := logs.String()
	logMu.Unlock()
	if strings.Count(text, "error_class=full") != 1 {
		t.Fatalf("the full line is not said once:\n%s", text)
	}
	for _, secret := range []string{"words", f.spoolRoot, minutesFileSuffix, f.member, f.owner} {
		if strings.Contains(text, secret) {
			t.Fatalf("the log names %q:\n%s", secret, text)
		}
	}
}

type lockedWriter struct {
	mu *sync.Mutex
	w  *bytes.Buffer
}

func (w lockedWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.w.Write(p)
}

// Without a usable folder minutes are unavailable, everything else works, and
// they start when the folder is there.
func TestMinutesWithoutAFolder(t *testing.T) {
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(lockedWriter{&sync.Mutex{}, &logs}, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	f := newMinutesFixture(t)
	parent := filepath.Join(t.TempDir(), "later")
	f.s.opts.MinutesSpoolRoot = filepath.Join(parent, "minutes")
	for range 3 {
		f.look()
	}
	if f.minutes().ID != "" {
		t.Fatal("started without a folder")
	}
	if b := f.view(f.ownerC); b["state"] != minutesUnavailable || b["canControl"] != false {
		t.Fatalf("view %v", b)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/start", nil, f.ownerC); st != 409 {
		t.Fatalf("start: %d", st)
	}
	if n := strings.Count(logs.String(), "meeting minutes unavailable"); n != 1 || strings.Contains(logs.String(), parent) {
		t.Fatalf("%d lines:\n%s", n, logs.String())
	}
	f.startCaptions()
	if e := os.Mkdir(parent, 0700); e != nil {
		t.Fatal(e)
	}
	f.look()
	if f.minutes().State != captionActive {
		t.Fatal("not started when the folder is there")
	}
}

// What the server writes down counts for the host's storage, and the host
// can delete it there.
func TestMinutesCountForTheHost(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	f.hear(f.member, 2000)
	f.written(id)
	f.endCall()
	f.released()
	listed := func(c *http.Cookie) bool {
		t.Helper()
		return strings.Contains(fmt.Sprint(financeOK(t, f.s, "GET", f.captionFixture.root+"/storage", nil, c)), id)
	}
	if !listed(f.ownerC) || listed(f.memberC) {
		t.Fatal("the text does not count for the host alone")
	}
	financeOK(t, f.s, "DELETE", f.captionFixture.root+"/storage/transcript/"+id, nil, f.ownerC)
	if f.minutes().State != captionDeleted || len(f.texts(id)) != 0 {
		t.Fatalf("after the deletion %+v", f.minutes())
	}
}

// The worker as it runs in the server: it starts, writes down and stops, and
// what was said at the end of its life is on disk.
func TestMinutesWorker(t *testing.T) {
	f := newMinutesFixture(t)
	f.s.captions = newCaptionRuntime(f.s)
	f.s.captions.line.certain = 0
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); f.s.runCaptionWorker(ctx) }()
	eventually(t, "minutes start", func() bool { return f.minutes().LeaseToken != "" })
	id := f.minutes().ID
	f.set(id, map[string]any{"started_at": time.Now().UTC().Add(-30 * time.Second)})
	f.say(f.member, 2000)
	eventually(t, "the sentence", func() bool { return len(f.texts(id)) == 1 })
	f.engine.away.Store(true)
	identity := f.identity(f.member)
	f.audio.stream(identity).chunks <- heardNow(tone(1000, time.Second)) // not finished yet
	eventually(t, "the sound is read", func() bool { return len(f.audio.stream(identity).chunks) == 0 })
	time.Sleep(50 * time.Millisecond)
	cancel()
	<-done
	if row := f.minutes(); row.State != captionActive || row.LeaseToken != "" || row.Pending != 1 || f.files() != 1 {
		t.Fatalf("after the stop %+v, %d files", row, f.files())
	}
}
