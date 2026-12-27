package platform

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func (f *recordingFixture) expiryNotices() []Notification {
	f.t.Helper()
	var rows []Notification
	if e := f.s.db.Where("company_id=? AND kind=?", f.cid, recordingExpiringKind).Order("user_id").Find(&rows).Error; e != nil {
		f.t.Fatal(e)
	}
	return rows
}

// The people of a recording are told once, three days before it is deleted;
// a person of the room who was not in the call is not told.
func TestRecordingExpiryIsAnnouncedOnce(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.ready(fakeMP4("soon"))
	rec := f.rec(id)
	ends := rec.ReadyAt.AddDate(0, 0, 10)
	if n, e := f.s.RunRecordingExpiryNotices(t.Context(), ends.Add(-recordingExpiryNotice-time.Minute)); e != nil || n != 0 || len(f.expiryNotices()) != 0 {
		t.Fatal("told too early", n, e)
	}
	for i, want := range []int{1, 0} {
		if n, e := f.s.RunRecordingExpiryNotices(t.Context(), ends.Add(-recordingExpiryNotice+time.Duration(i)*time.Minute)); e != nil || n != want {
			t.Fatalf("run %d told %d %v", i, n, e)
		}
	}
	told := map[string]Notification{}
	for _, n := range f.expiryNotices() {
		told[n.UserID] = n
	}
	if len(told) != 2 || told[f.owner].ID == "" || told[f.member].ID == "" {
		t.Fatalf("told %v", told)
	}
	n := told[f.member]
	if n.ConversationID != f.room || n.Title != "A recording will be deleted soon" || !strings.Contains(n.Body, "Deleted on "+ends.UTC().Format("2 January 2006")) || !strings.Contains(n.Body, "Download it before.") {
		t.Fatalf("notice %+v", n)
	}
	if got := f.rec(id); got.ExpiryWarnedAt == nil || got.ExpiresAt == nil || got.ExpiresAt.Sub(ends).Abs() > time.Second {
		t.Fatalf("the notice must keep the time: %+v", got)
	}
}

// A recording that is overdue already is not deleted without a notice, and
// then not before the time of the notice, whatever is chosen meanwhile.
func TestOverdueRecordingIsAnnouncedBeforeItIsDeleted(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.ready(fakeMP4("late"))
	late := f.rec(id).ReadyAt.AddDate(0, 0, 60)
	if n, e := runRetentionKinds(t, f.s, late, "recordings"); e != nil || n != 0 || f.rec(id).State != recordingReady {
		t.Fatal("deleted without a notice", n, e)
	}
	if n, e := f.s.RunRecordingExpiryNotices(t.Context(), late); e != nil || n != 1 {
		t.Fatal("not told", n, e)
	}
	if e := f.s.db.Create(&ConnectRoomPolicy{CompanyID: f.cid, ConversationID: f.room, RecordingRetentionDays: policyInt(1), Version: 1, UpdatedBy: f.owner, UpdatedAt: time.Now().UTC()}).Error; e != nil {
		t.Fatal(e)
	}
	if n, e := runRetentionKinds(t, f.s, late.Add(recordingExpiryNotice-time.Minute), "recordings"); e != nil || n != 0 {
		t.Fatal("deleted before the time of the notice", n, e)
	}
	if n, e := runRetentionKinds(t, f.s, late.Add(recordingExpiryNotice+time.Minute), "recordings"); e != nil || n != 1 || f.rec(id).State != recordingExpired {
		t.Fatal("kept after the time of the notice", n, e)
	}
}

// A held recording is not announced: it is not deleted.
func TestHeldRecordingIsNotAnnounced(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.ready(fakeMP4("held"))
	late := f.rec(id).ReadyAt.AddDate(0, 0, 60)
	hold := holdOn(t, f.s, f.cid, f.room, "recordings", id)
	if n, e := f.s.RunRecordingExpiryNotices(t.Context(), late); e != nil || n != 0 || len(f.expiryNotices()) != 0 {
		t.Fatal("a held recording was announced", n, e)
	}
	releaseHold(t, f.s, hold)
	if n, e := f.s.RunRecordingExpiryNotices(t.Context(), late); e != nil || n != 1 {
		t.Fatal("not told after the hold", n, e)
	}
}

// ?download=1 answers a file with the name of the room and the day, under the
// same rule as playing.
func TestRecordingDownload(t *testing.T) {
	f := newRecordingFixture(t)
	content := fakeMP4("take it home")
	id := f.ready(content)
	get := func(query string, c *http.Cookie) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", f.root+"/recordings/"+id+"/play"+query, nil)
		r.AddCookie(c)
		w := httptest.NewRecorder()
		f.s.ServeHTTP(w, r)
		return w
	}
	w := get("?download=1", f.memberC)
	name := w.Header().Get("Content-Disposition")
	if w.Code != 200 || w.Body.String() != string(content) || !strings.HasPrefix(name, "attachment;") || !strings.Contains(name, f.rec(id).RequestedAt.UTC().Format("2006-01-02")+".mp4") {
		t.Fatalf("download %d %q", w.Code, name)
	}
	if w := get("", f.memberC); w.Code != 200 || !strings.HasPrefix(w.Header().Get("Content-Disposition"), "inline;") {
		t.Fatalf("play %d %q", w.Code, w.Header().Get("Content-Disposition"))
	}
	if w := get("?download=1", f.peerC); w.Code != 404 {
		t.Fatalf("a person who was not in the call downloaded it: %d", w.Code)
	}
}

// Files that were shared before with a stamp of 90 days stay when files are
// kept forever.
func TestForeverKeepsFilesWithAnOldStamp(t *testing.T) {
	if (effectiveRetention{Files: retentionRule{Days: 90}}).keepsFilesLonger() {
		t.Fatal("a deployment that keeps files 90 days must follow the stamp")
	}
	if !(effectiveRetention{Files: retentionRule{Days: keepForeverDays}}).keepsFilesLonger() {
		t.Fatal("forever must pass over the stamp")
	}
}

// Ten days are the default; an administrator may choose more, up to 90.
func TestRecordingDefaultIsNotTheLimit(t *testing.T) {
	s := &Server{}
	if d, l := s.recordingRetentionDefault(), s.recordingRetentionLimit(); d != 10 || l != 90 {
		t.Fatalf("default %d limit %d", d, l)
	}
	if r := s.resolveRetention(ConnectCompanyPolicy{RecordingRetentionDays: policyInt(30)}, ConnectRoomPolicy{}); r.Recordings.Days != 30 {
		t.Fatalf("the company's 30 days became %d", r.Recordings.Days)
	}
	s.opts.RecordingRetentionDays = 5
	if r := s.resolveRetention(ConnectCompanyPolicy{RecordingRetentionDays: policyInt(30)}, ConnectRoomPolicy{}); r.Recordings.Days != 5 {
		t.Fatalf("the deployment's 5 days became %d", r.Recordings.Days)
	}
}

func TestRecordingExpiryMigration128(t *testing.T) {
	for _, name := range []string{"128_recording_expiry_notice.up.sql", "128_recording_expiry_notice.down.sql"} {
		a, e := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e != nil || e2 != nil || string(a) != string(b) {
			t.Fatalf("%s differs %v %v", name, e, e2)
		}
	}
}
