package platform

import (
	"maps"
	"net/http"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

// minutesFields are the names that shared/communication/meetingMinutes.ts
// reads (minutesAnswer in meetingMinutes.cases.ts).
var minutesFields = []string{"canControl", "checked", "endedAt", "gaps", "pending", "reason", "recapId", "retentionDays", "startedAt", "state", "summary", "transcriptId"}

func checkMinutesFields(t *testing.T, view map[string]any) {
	t.Helper()
	if got := slices.Sorted(maps.Keys(view)); !slices.Equal(got, minutesFields) {
		t.Fatalf("fields %v, want %v", got, minutesFields)
	}
	for _, name := range []string{"state", "reason", "transcriptId", "recapId", "startedAt", "endedAt"} {
		if _, text := view[name].(string); !text {
			t.Fatalf("%s is %v, not a text", name, view[name])
		}
	}
	for _, name := range []string{"pending", "gaps", "retentionDays"} {
		if _, number := view[name].(float64); !number {
			t.Fatalf("%s is %v, not a number", name, view[name])
		}
	}
}

// Who may see, and who may change. A person who may not see the call never
// learns that it exists: 404 on all three routes, and never 403.
func TestMinutesRights(t *testing.T) {
	f := newMinutesFixture(t)
	f.running()
	addPerson(t, f.s, f.ownerC, f.cid, "stranger@example.com", "member")
	strangerC := login(t, f.s, "stranger@example.com")
	routes := []struct{ method, path string }{{"GET", f.root}, {"POST", f.root + "/stop"}, {"POST", f.root + "/start"}}
	for _, route := range routes {
		for name, c := range map[string]*http.Cookie{"not in the room": strangerC, "another company": f.eveC} {
			if st, b, _ := req(t, f.s, route.method, route.path, nil, c); st != 404 {
				t.Errorf("%s: %s %s: %d %v", name, route.method, route.path, st, b)
			}
		}
		if st, _, _ := req(t, f.s, route.method, route.path, nil, nil); st != 401 {
			t.Errorf("signed out: %s: %d", route.path, st)
		}
		// The other company's own path does not lead to this call.
		if st, _, _ := req(t, f.s, route.method, "/api/companies/"+f.otherCID+"/calls/"+f.call+"/minutes"+route.path[len(f.root):], nil, f.eveC); st != 404 {
			t.Errorf("through another company: %s: %d", route.path, st)
		}
		if st, _, _ := req(t, f.s, route.method, f.captionFixture.root+"/calls/call_missing/minutes"+route.path[len(f.root):], nil, f.ownerC); st != 404 {
			t.Errorf("a call that does not exist: %d", st)
		}
	}
	// People of the meeting who are not the host see it and change nothing.
	before := f.minutes()
	for _, c := range []*http.Cookie{f.memberC, f.peerC} {
		if b := f.view(c); b["state"] != minutesListening || b["canControl"] != false {
			t.Errorf("view %v", b)
		}
		for _, path := range []string{"/stop", "/start"} {
			if st, b, _ := req(t, f.s, "POST", f.root+path, nil, c); st != 403 {
				t.Errorf("not the host: %s %d %v", path, st, b)
			}
		}
	}
	// A person whom the room was closed to sees nothing more.
	var room Conversation
	if e := f.s.db.First(&room, "id=?", f.room).Error; e != nil {
		t.Fatal(e)
	}
	financeOK(t, f.s, "POST", f.captionFixture.root+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": room.Version, "userId": f.peer, "role": "member", "active": false}, f.ownerC)
	for _, route := range routes {
		if st, _, _ := req(t, f.s, route.method, route.path, nil, f.peerC); st != 404 {
			t.Errorf("removed from the room: %s %s: %d", route.method, route.path, st)
		}
	}
	// The role of the host moves: the new host decides, the old one not.
	control := ConnectMeetingControl{OccurrenceID: f.occurrence, CompanyID: f.cid, MeetingID: f.meeting, ConversationID: f.room, HostID: f.member, Version: 1, UpdatedAt: time.Now().UTC()}
	if e := f.s.db.Save(&control).Error; e != nil {
		t.Fatal(e)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/stop", nil, f.ownerC); st != 403 {
		t.Errorf("the host from before: %d", st)
	}
	if got := f.minutes(); got.State != captionActive || got.Version != before.Version {
		t.Fatalf("a refused request changed %+v", got)
	}
	// The stop answers like GET, without a wrapper.
	st, b, _ := req(t, f.s, "POST", f.root+"/stop", nil, f.memberC)
	if st != 200 || b["state"] != minutesOff {
		t.Fatalf("the new host: %d %v", st, b)
	}
	checkMinutesFields(t, b)
	if get := f.view(f.memberC); !maps.Equal(get, b) {
		t.Fatalf("stop answers %v, GET %v", b, get)
	}
	b = financeOK(t, f.s, "POST", f.root+"/start", nil, f.memberC)
	checkMinutesFields(t, b)
	if get := f.view(f.memberC); !maps.Equal(get, b) || b["state"] != minutesListening {
		t.Fatalf("start answers %v, GET %v", b, get)
	}
}

// The read model in every state.
func TestMinutesReadModel(t *testing.T) {
	f := newMinutesFixture(t)
	want := func(what, state, reason string, more map[string]any) {
		t.Helper()
		b := f.view(f.ownerC)
		checkMinutesFields(t, b)
		if b["state"] != state || b["reason"] != reason {
			t.Fatalf("%s: %v (%v), want %s (%s)", what, b["state"], b["reason"], state, reason)
		}
		for name, value := range more {
			if b[name] != value {
				t.Fatalf("%s: %s is %v, want %v", what, name, b[name], value)
			}
		}
	}
	company := func(on bool) {
		t.Helper()
		if e := f.s.db.Model(&ConnectCaptionSettings{}).Where("company_id=?", f.cid).Update("minutes_enabled", on).Error; e != nil {
			t.Fatal(e)
		}
	}
	meeting := func(on bool) {
		t.Helper()
		if e := f.s.db.Model(&ConnectMeeting{}).Where("id=?", f.meeting).Update("take_minutes", on).Error; e != nil {
			t.Fatal(e)
		}
	}
	none := map[string]any{"transcriptId": "", "recapId": "", "summary": false, "checked": false, "startedAt": "", "endedAt": "", "pending": float64(0), "gaps": float64(0), "retentionDays": float64(10)}
	// Before the worker came.
	want("about to start", minutesListening, "", none)
	company(false)
	want("company off", minutesOff, minutesWhyCompany, none)
	company(true)
	meeting(false)
	want("meeting off", minutesOff, minutesWhyMeeting, map[string]any{"canControl": true})
	meeting(true)
	f.s.opts.MinutesEnabled = false
	want("server off", minutesUnavailable, "", map[string]any{"canControl": false})
	f.s.opts.MinutesEnabled = true

	id := f.running()
	want("running", minutesListening, "", map[string]any{"transcriptId": "", "endedAt": "", "canControl": true})
	if b := f.view(f.ownerC); b["startedAt"] == "" {
		t.Fatalf("no start %v", b)
	}
	f.hear(f.member, 2000)
	f.endCall()
	want("the last words", minutesWriting, "", map[string]any{"pending": float64(1), "transcriptId": id, "recapId": "", "canControl": true})
	f.released()
	f.written(id)
	want("the summary is not written", minutesWriting, "", map[string]any{"pending": float64(0)})
	f.set(id, map[string]any{"minutes_state": "writing"})
	want("the summary is being written", minutesWriting, "", nil)
	f.set(id, map[string]any{"minutes_state": "failed", "minutes_error": "summary"})
	want("no summary", minutesFailed, minutesWhySummary, map[string]any{"canControl": true})
	f.set(id, map[string]any{"minutes_error": "speech"})
	want("no speech", minutesFailed, minutesWhySpeech, nil)
	f.set(id, map[string]any{"minutes_error": "model_timeout"})
	want("an unknown error", minutesFailed, minutesWhySummary, nil)
	f.set(id, map[string]any{"minutes_state": "done", "minutes_error": "", "gaps": 2})
	want("only the record", minutesDone, "", map[string]any{"summary": false, "gaps": float64(2), "transcriptId": id})
	if b := f.view(f.ownerC); b["endedAt"] == "" {
		t.Fatalf("no end %v", b)
	}
	now := time.Now().UTC()
	hash := transcriptTextHash("recap")
	recap := ConnectMeetingRecap{ID: newID("rcp"), CompanyID: f.cid, ConversationID: f.room, CallID: f.call, OccurrenceID: f.occurrence, TranscriptID: id, CreatedBy: f.owner, RetryKey: "auto", RequestHash: hash, SegmentSetHash: hash, ReviewHash: hash,
		State: recapStateApproved, Origin: recapOriginAuto, CreatedAt: now, UpdatedAt: now, CheckedAt: now, ApprovedAt: &now}
	if e := f.s.db.Create(&recap).Error; e != nil {
		t.Fatal(e)
	}
	want("with a summary", minutesDone, "", map[string]any{"summary": true, "checked": false, "recapId": recap.ID})
	if b := f.view(f.memberC); b["transcriptId"] != id || b["recapId"] != recap.ID || b["canControl"] != false {
		t.Fatalf("a person who took part %v", b)
	}
	// In the room, but not in the meeting: the state, never the text.
	if b := f.view(f.peerC); b["state"] != minutesDone || b["transcriptId"] != "" || b["recapId"] != "" || b["summary"] != true {
		t.Fatalf("a person who was not there %v", b)
	}
	f.set(id, map[string]any{"reason": minutesReasonTooLong})
	want("too long", minutesDone, minutesReasonTooLong, nil)
	f.set(id, map[string]any{"reason": "call_ended", "last_sequence": 0})
	want("nothing could be written down", minutesFailed, minutesWhySpeech, nil)
	f.set(id, map[string]any{"gaps": 0})
	want("nobody spoke", minutesNone, minutesWhySilence, nil)
	f.set(id, map[string]any{"expires_at": now.Add(-time.Minute)})
	want("expired", minutesUnavailable, "", map[string]any{"transcriptId": "", "canControl": false})
}

// A meeting that was over before minutes existed.
func TestMinutesOfAnOldMeeting(t *testing.T) {
	f := newMinutesFixture(t)
	f.endCall()
	if b := f.view(f.ownerC); b["state"] != minutesOff || b["reason"] != "" {
		t.Fatalf("an old meeting %v", b)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/start", nil, f.ownerC); st < 400 {
		t.Fatalf("start after the end: %d", st)
	}
}

// A call of a room has no minutes.
func TestMinutesOfARoomCall(t *testing.T) {
	g := newMinutesFixture(t)
	if e := g.s.db.Where("call_id=?", g.call).Delete(&ConnectMeetingLobby{}).Error; e != nil {
		t.Fatal(e)
	}
	if e := g.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", g.occurrence).Update("call_id", "").Error; e != nil {
		t.Fatal(e)
	}
	if b := g.view(g.ownerC); b["state"] != minutesUnavailable {
		t.Fatalf("a call of a room %v", b)
	}
	if st, _, _ := req(t, g.s, "POST", g.root+"/stop", nil, g.ownerC); st != 409 {
		t.Fatalf("stop in a call of a room: %d", st)
	}
}

// Transcripts say what they are.
func TestTranscriptPurpose(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	captions := f.startCaptions()
	f.hear(f.member, 2000)
	f.written(id)
	f.stopCaptions(captions)
	f.endCall()
	f.released()
	want := map[string]string{id: captionPurposeMinutes, captions: captionPurposeCaptions}
	for _, path := range []string{"/conversations/" + f.room + "/transcripts", "/transcripts"} {
		got := map[string]string{}
		for _, raw := range asList(financeOK(t, f.s, "GET", f.captionFixture.root+path, nil, f.ownerC)["transcripts"]) {
			row := raw.(map[string]any)
			got[row["id"].(string)], _ = row["purpose"].(string)
		}
		if !maps.Equal(got, want) {
			t.Fatalf("%s: %v, want %v", path, got, want)
		}
	}
	for transcript, purpose := range want {
		if st, b := f.transcript(transcript, f.ownerC); st != 200 || b["transcript"].(map[string]any)["purpose"] != purpose {
			t.Fatalf("one transcript: %d %v", st, b)
		}
	}
}

// A guest reads before the meeting whether it is written down.
func TestMinutesInTheGuestPreview(t *testing.T) {
	g := newGuestFixture(t)
	g.s.opts.CaptionEngine, g.s.opts.CaptionAudio, g.s.opts.CaptionCompanies = &fakeCaptionEngine{}, &fakeCaptionAudio{}, []string{"*"}
	token, _ := g.issue(nil)
	check := func(what string, on bool) {
		t.Helper()
		st, b, _ := g.preview(token)
		days, told := b["retentionDays"]
		if st != 200 || b["minutes"] != on || told != on || on && days != float64(10) {
			t.Fatalf("%s: %d %v", what, st, b)
		}
	}
	check("not offered", false)
	offerMinutes(t, g.s, g.cid, g.owner)
	check("on", true)
	// Also when the link opens later.
	start := time.Now().UTC().Add(2 * time.Hour)
	g.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", g.occurrence).Updates(map[string]any{"start_at": start, "end_at": start.Add(time.Hour)})
	check("too early", true)
	g.s.db.Model(&ConnectMeeting{}).Where("id=?", g.meeting).Update("take_minutes", false)
	check("meeting off", false)
	g.s.db.Model(&ConnectMeeting{}).Where("id=?", g.meeting).Update("take_minutes", true)
	g.s.db.Model(&ConnectCaptionSettings{}).Where("company_id=?", g.cid).Update("minutes_enabled", false)
	check("company off", false)
}

// The settings answer names minutes only where the server offers them.
func TestMinutesSettingOnlyWhereOffered(t *testing.T) {
	f := newMinutesFixture(t)
	path := f.captionFixture.root + "/caption-settings"
	offered := func() bool {
		t.Helper()
		b := financeOK(t, f.s, "GET", path, nil, f.ownerC)
		_, enabled := b["minutesEnabled"]
		_, mode := b["minutesMode"]
		if enabled != mode {
			t.Fatalf("half an answer %v", b)
		}
		return enabled
	}
	if !offered() {
		t.Fatal("offered, but not named")
	}
	f.s.opts.MinutesCompanies = []string{"another"}
	if offered() {
		t.Fatal("named for a company that may not use them")
	}
	f.s.opts.MinutesCompanies, f.s.opts.MinutesEnabled = nil, false
	if offered() {
		t.Fatal("named on a server without minutes")
	}
}

func TestConfigureMinutesSpool(t *testing.T) {
	for _, c := range []struct {
		root, scratch, limit string
		want                 string
		bytes                int64
		ok                   bool
	}{
		{"/app/minutes-spool", "/scratch", "", "/app/minutes-spool", 0, true},
		{"", "/scratch", "16777216", filepath.Join("/scratch", "minutes"), 16 << 20, true},
		{"", "", "", "", 0, true},
		{"minutes", "", "", "", 0, false},
		{"/x", "", "16777215", "", 0, false},
		{"/x", "", "4 GiB", "", 0, false},
	} {
		t.Setenv("MINUTES_SPOOL_ROOT", c.root)
		t.Setenv("INTELLIGENCE_SCRATCH_ROOT", c.scratch)
		t.Setenv("MINUTES_SPOOL_MAX_BYTES", c.limit)
		options := Options{}
		if e := configureMinutesSpool(&options); (e == nil) != c.ok || c.ok && (options.MinutesSpoolRoot != c.want || options.MinutesSpoolMaxBytes != c.bytes) {
			t.Errorf("%+v: %q %d %v", c, options.MinutesSpoolRoot, options.MinutesSpoolMaxBytes, e)
		}
	}
}
