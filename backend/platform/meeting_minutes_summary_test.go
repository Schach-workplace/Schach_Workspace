package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

// summaryModel is a local model whose answer a test writes.
type summaryModel struct {
	mu     sync.Mutex
	answer func(GroundedInput) (string, error)
	in     []GroundedInput
}

func (m *summaryModel) Generate(_ context.Context, in GroundedInput) (ProviderOutput, error) {
	m.mu.Lock()
	m.in = append(m.in, in)
	answer := m.answer
	m.mu.Unlock()
	raw, e := answer(in)
	return ProviderOutput{Raw: json.RawMessage(raw)}, e
}

func (m *summaryModel) calls(operation IntelligenceOperation) []GroundedInput {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := []GroundedInput{}
	for _, in := range m.in {
		if in.Operation == operation {
			out = append(out, in)
		}
	}
	return out
}

// shortMinutes is an answer for a record of at least three sentences.
func shortMinutes(GroundedInput) (string, error) {
	return `{"summary":[{"text":"The launch plan is agreed.","sourceKeys":["t1"],"confidence":"supported"}],"actionItems":[` +
		`{"title":"Send the launch plan","description":"Share it with the client.","sourceKeys":["t1","t2"],"unresolved":["owner"]},` +
		`{"title":"Book the venue","description":"","sourceKeys":["t3"],"unresolved":[]}]}`, nil
}

const summaryMeetingTitle = "Secret budget round"

// summaryFixture is a meeting that is over, with its written record. The
// founder is the host, the member took part, the peer is in the room but was
// not in the meeting, and eve belongs to another company.
type summaryFixture struct {
	*captionFixture
	model               *summaryModel
	id                  string
	meeting, occurrence string
	recaps              string
}

func newSummaryFixture(t *testing.T, sentences ...string) *summaryFixture {
	t.Helper()
	f := &summaryFixture{captionFixture: newCaptionFixture(t), model: &summaryModel{answer: shortMinutes}}
	f.s.opts.MinutesEnabled = true
	f.s.opts.Transcripts = transcriptStore{}
	f.s.opts.LocalProviderBudget = NewLocalProviderBudget(1)
	f.s.opts.Intelligence = &IntelligenceConfig{Summary: f.model, Identity: ProviderIdentity{Name: "fixture", Version: "1"}}
	f.recaps = f.root + "/calls/" + f.call + "/recaps"
	f.meeting, f.occurrence = newID("mtg"), newID("occ")
	now := time.Now().UTC()
	f.create(
		&ConnectMeeting{ID: f.meeting, CompanyID: f.cid, ConversationID: f.room, OrganizerID: f.owner, RetryKey: "m", RequestHash: payloadHash("m"), Title: summaryMeetingTitle, Kind: "instant", CallKind: "video", TimeZone: "UTC", LocalStart: "2026-12-17T10:00", DurationMinutes: 30, State: "scheduled", Version: 1, CreatedAt: nowString(), UpdatedAt: nowString()},
		&ConnectMeetingOccurrence{ID: f.occurrence, CompanyID: f.cid, MeetingID: f.meeting, ConversationID: f.room, RecurrenceLocal: "2026-12-17T10:00", TimeZone: "UTC", LocalStart: "2026-12-17T10:00", StartAt: now.Add(-time.Hour), EndAt: now, Resolution: "exact", State: "scheduled", Version: 1, CallID: f.call},
	)
	if sentences == nil {
		sentences = []string{"We agreed the launch plan.", "I will send the plan to the client.", "Someone should book the venue."}
	}
	f.id = f.record(f.call, sentences...)
	f.endCall()
	return f
}

func (f *summaryFixture) create(rows ...any) {
	f.t.Helper()
	for _, row := range rows {
		if e := f.s.db.Create(row).Error; e != nil {
			f.t.Fatal(e)
		}
	}
}

func (f *summaryFixture) endCall() {
	f.t.Helper()
	if e := f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Updates(map[string]any{"state": "ended", "phase": callPhaseEnded, "ended_at": nowString()}).Error; e != nil {
		f.t.Fatal(e)
	}
}

// record writes a finished minutes session of a call.
func (f *summaryFixture) record(call string, sentences ...string) string {
	f.t.Helper()
	now := time.Now().UTC()
	started, expires := now.Add(-time.Hour), now.AddDate(0, 0, 90)
	session := ConnectCaptionSession{ID: newID("cap"), CompanyID: f.cid, ConversationID: f.room, CallID: call, OccurrenceID: f.occurrence, RequestedBy: f.owner, RetryKey: "minutes:" + call, State: captionEnded, Reason: "call_ended", Version: 1,
		HistorySequence: 1, RetentionDays: 90, StartedAt: started, EndedAt: &now, ExpiresAt: &expires, UpdatedAt: now, Purpose: captionPurposeMinutes, LastSequence: int64(len(sentences))}
	f.create(&session)
	for _, id := range []string{f.owner, f.member} {
		f.create(&ConnectCaptionConsent{SessionID: session.ID, UserID: id, CompanyID: f.cid, Decision: transcriptConsentGranted, Source: captionSourcePolicy, Version: 1, DecidedAt: started, CapturedAt: &started})
	}
	rows, history := []ConnectCaptionSegment{}, []ConnectCaptionRevision{}
	for i, text := range sentences {
		speaker := []string{f.owner, f.member}[i%2]
		row := ConnectCaptionSegment{ID: newID("seg"), CompanyID: f.cid, SessionID: session.ID, Sequence: int64(i + 1), SpeakerID: speaker, ConsentVersion: 1, ConsentState: transcriptConsentGranted,
			StartMS: int64(i) * 5000, EndMS: int64(i)*5000 + 4000, Revision: 1, Text: text, TextHash: transcriptTextHash(text), CreatedAt: now, UpdatedAt: now}
		rows = append(rows, row)
		history = append(history, ConnectCaptionRevision{SegmentID: row.ID, Revision: 1, CompanyID: f.cid, Source: "engine", Text: text, TextHash: row.TextHash, CreatedAt: now})
	}
	if len(rows) > 0 {
		if e := f.s.db.CreateInBatches(&rows, 50).Error; e != nil {
			f.t.Fatal(e)
		}
		if e := f.s.db.CreateInBatches(&history, 50).Error; e != nil {
			f.t.Fatal(e)
		}
	}
	return session.ID
}

// write runs the worker once. worked says if there was something to do.
func (f *summaryFixture) write(worked bool) {
	f.t.Helper()
	if did, e := f.s.RunMinutesSummary(f.t.Context()); e != nil || did != worked {
		f.t.Fatalf("worker: did %v, want %v: %v", did, worked, e)
	}
}

// due makes the next try, or the end of a lease, come now.
func (f *summaryFixture) due() {
	f.t.Helper()
	if e := f.s.db.Model(&ConnectCaptionSession{}).Where("id=?", f.id).Update("minutes_next_at", time.Now().UTC().Add(-time.Second)).Error; e != nil {
		f.t.Fatal(e)
	}
}

func (f *summaryFixture) state(state string, attempts int, code string) ConnectCaptionSession {
	f.t.Helper()
	row := f.session(f.id)
	if row.MinutesState != state || row.MinutesAttempts != attempts || row.MinutesError != code {
		f.t.Fatalf("state %q, tries %d, code %q, want %q %d %q", row.MinutesState, row.MinutesAttempts, row.MinutesError, state, attempts, code)
	}
	return row
}

func (f *summaryFixture) recapRows() []ConnectMeetingRecap {
	f.t.Helper()
	var rows []ConnectMeetingRecap
	if e := f.s.db.Where("transcript_id=?", f.id).Find(&rows).Error; e != nil {
		f.t.Fatal(e)
	}
	return rows
}

// written is the one recap of the minutes, as a person reads it.
func (f *summaryFixture) written(c *http.Cookie) map[string]any {
	f.t.Helper()
	rows := f.recapRows()
	if len(rows) != 1 {
		f.t.Fatalf("%d recaps, want one", len(rows))
	}
	return financeOK(f.t, f.s, "GET", f.recaps+"/"+rows[0].ID, nil, c)["recap"].(map[string]any)
}

func (f *summaryFixture) told() []Notification {
	f.t.Helper()
	var rows []Notification
	if e := f.s.db.Where("company_id=? AND kind=? AND title=?", f.cid, minutesReadyKind, minutesReadyTitle).Order("user_id").Find(&rows).Error; e != nil {
		f.t.Fatal(e)
	}
	return rows
}

// toldText: how many updates each person has about a text without a summary.
func (f *summaryFixture) toldText() map[string]int {
	f.t.Helper()
	var rows []Notification
	if e := f.s.db.Where("company_id=? AND kind=? AND title=?", f.cid, minutesReadyKind, minutesTextTitle).Find(&rows).Error; e != nil {
		f.t.Fatal(e)
	}
	people := map[string]int{}
	for _, n := range rows {
		people[n.UserID]++
	}
	return people
}

func (f *summaryFixture) roomLines() []Message {
	f.t.Helper()
	var rows []Message
	if e := f.s.db.Where("conversation_id=? AND body=?", f.room, minutesReadyLine).Find(&rows).Error; e != nil {
		f.t.Fatal(e)
	}
	return rows
}

// toldOnce: host and member have one update each, and the room one line.
func (f *summaryFixture) toldOnce() {
	f.t.Helper()
	people := map[string]int{}
	for _, n := range f.told() {
		people[n.UserID]++
	}
	if len(people) != 2 || people[f.owner] != 1 || people[f.member] != 1 || len(f.roomLines()) != 1 {
		f.t.Fatalf("told %v, %d lines in the room", people, len(f.roomLines()))
	}
}

func (f *summaryFixture) retry(c *http.Cookie) (int, map[string]any) {
	f.t.Helper()
	st, b, _ := req(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/minutes/retry", nil, c)
	return st, b
}

func TestMinutesSummaryOfAShortRecord(t *testing.T) {
	f := newSummaryFixture(t)
	f.write(true)
	row := f.state(summaryDone, 1, "")
	if row.MinutesNextAt != nil || row.LeaseToken != "" {
		t.Fatalf("claim kept: %+v", row)
	}
	calls := f.model.calls(minutesSummaryOperation)
	if len(calls) != 1 || len(f.model.in) != 1 || calls[0].Language != "en" || len(calls[0].Sources) != 3 || !strings.HasSuffix(calls[0].Sources[1].Text, "I will send the plan to the client.") {
		t.Fatalf("asked %+v", f.model.in)
	}
	recap := f.recapRows()[0]
	if recap.Origin != recapOriginAuto || recap.State != recapStateApproved || recap.CreatedBy != f.owner || recap.JobID != nil || recap.ApprovedAt == nil || recap.OccurrenceID != f.occurrence ||
		len(recap.RequestHash) != 64 || len(recap.SegmentSetHash) != 64 || len(recap.ReviewHash) != 64 {
		t.Fatalf("recap %+v", recap)
	}
	segments := f.segments(f.id)
	for _, c := range []*http.Cookie{f.ownerC, f.memberC} {
		v := f.written(c)
		lines, items := asList(v["summary"]), asList(v["items"])
		if v["origin"] != recapOriginAuto || len(lines) != 1 || len(items) != 2 || len(asList(v["sources"])) != 3 {
			t.Fatalf("minutes %v", v)
		}
		if line := lines[0].(map[string]any); line["text"] != "The launch plan is agreed." || asList(line["segmentIds"])[0] != segments[0].ID {
			t.Fatalf("point %v", line)
		}
		step := items[0].(map[string]any)
		if step["ownerId"] != "" || step["dueDate"] != "" || step["title"] != "Send the launch plan" || len(asList(step["segmentIds"])) != 2 || asList(step["segmentIds"])[1] != segments[1].ID || step["task"].(map[string]any)["state"] != "none" {
			t.Fatalf("next step %v", step)
		}
	}
	var audit []Activity
	f.s.db.Where("company_id=? AND action LIKE ?", f.cid, "%meeting_recap_approved").Find(&audit)
	if len(audit) != 1 || audit[0].UserID != "system" {
		t.Fatalf("audit %+v", audit)
	}
	f.toldOnce()
	f.write(false)
	f.toldOnce()
}

func TestMinutesSummaryWaitsForTheWholeRecord(t *testing.T) {
	f := newSummaryFixture(t)
	until := time.Now().UTC().Add(time.Minute)
	for name, change := range map[string]map[string]any{
		"sentences wait":       {"pending": 2},
		"capture holds it":     {"lease_token": "worker", "lease_until": until},
		"still running":        {"state": captionActive},
		"captions of a person": {"purpose": captionPurposeCaptions},
		"deleted":              {"state": captionDeleted},
	} {
		if e := f.s.db.Model(&ConnectCaptionSession{}).Where("id=?", f.id).Updates(change).Error; e != nil {
			t.Fatal(name, e)
		}
		if did, e := f.s.RunMinutesSummary(t.Context()); did || e != nil {
			t.Fatal(name, "written", e)
		}
		if e := f.s.db.Model(&ConnectCaptionSession{}).Where("id=?", f.id).Updates(map[string]any{"pending": 0, "lease_token": "", "lease_until": nil, "state": captionEnded, "purpose": captionPurposeMinutes}).Error; e != nil {
			t.Fatal(e)
		}
	}
	f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Updates(map[string]any{"state": "active", "phase": callPhaseActive, "ended_at": ""})
	f.write(false)
	f.endCall()
	f.s.opts.MinutesEnabled = false
	f.write(false)
	f.s.opts.MinutesEnabled = true
	f.write(true)
}

// longAnswer gives five points and five steps for every part, and joins what
// it is asked to join.
func longAnswer(in GroundedInput) (string, error) {
	type point struct {
		Text       string   `json:"text"`
		SourceKeys []string `json:"sourceKeys"`
		Confidence string   `json:"confidence"`
	}
	type step struct {
		Title       string   `json:"title"`
		Description string   `json:"description"`
		SourceKeys  []string `json:"sourceKeys"`
		Unresolved  []string `json:"unresolved"`
	}
	points, steps := []point{}, []step{}
	group := max(1, (len(in.Sources)+4)/5)
	for start := 0; start < len(in.Sources); start += group {
		keys := []string{}
		for _, source := range in.Sources[start:min(start+group, len(in.Sources))] {
			if len(keys) < 10 {
				keys = append(keys, source.Key)
			}
		}
		name := in.Sources[start].Text
		if at := strings.LastIndex(name, "sentence "); at >= 0 {
			name = name[at:]
		}
		if in.Operation == minutesSummaryOperation || strings.HasPrefix(in.Sources[0].Text, "Point: ") {
			points = append(points, point{"About " + name, keys, "supported"})
		}
		if in.Operation == minutesSummaryOperation || strings.HasPrefix(in.Sources[0].Text, "Next step: ") {
			steps = append(steps, step{"Do " + strings.ReplaceAll(name, "\n", " "), "", keys, []string{}})
		}
	}
	raw, e := json.Marshal(map[string]any{"summary": points, "actionItems": steps})
	return string(raw), e
}

func manySentences(n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = fmt.Sprintf("We talk about the plan for the new building and its cost in sentence %04d", i+1)
	}
	return out
}

func TestMinutesSummaryOfAVeryLongRecord(t *testing.T) {
	const sentences = 900
	f := newSummaryFixture(t, manySentences(sentences)...)
	f.model.answer = longAnswer
	f.write(true)
	f.state(summaryDone, 1, "")
	shown := map[string]int{}
	parts := f.model.calls(minutesSummaryOperation)
	for _, in := range parts {
		for _, source := range in.Sources {
			shown[source.Key]++
		}
	}
	if len(parts) < 5 || len(shown) != sentences {
		t.Fatalf("%d parts showed %d sentences", len(parts), len(shown))
	}
	for key, n := range shown {
		if n != 1 {
			t.Fatalf("%s was shown %d times", key, n)
		}
	}
	if len(f.model.calls(minutesJoinOperation)) < 2 {
		t.Fatal("no second pass")
	}
	v := f.written(f.memberC)
	lines, items, sources := asList(v["summary"]), asList(v["items"]), asList(v["sources"])
	if len(lines) == 0 || len(lines) > maxMinutesEntries || len(items) == 0 || len(items) > maxMinutesEntries || len(sources) == 0 || len(sources) > maxRecapSegments {
		t.Fatalf("%d points, %d steps, %d sentences", len(lines), len(items), len(sources))
	}
	known, last := map[string]bool{}, 0.0
	for _, raw := range sources {
		seg := raw.(map[string]any)
		known[seg["segmentId"].(string)] = true
		last = max(last, seg["startMs"].(float64))
	}
	if last < 0.8*sentences*5000 {
		t.Fatal("the end of the meeting is missing", last)
	}
	for _, raw := range append(lines, items...) {
		ids := asList(raw.(map[string]any)["segmentIds"])
		if len(ids) == 0 || len(ids) > 10 {
			t.Fatalf("entry without its sentences: %v", raw)
		}
		for _, id := range ids {
			if !known[id.(string)] {
				t.Fatalf("unknown sentence %v", id)
			}
		}
	}
}

// When the model can not join, points from the whole meeting stay.
func TestMinutesSummaryWithoutASecondPass(t *testing.T) {
	f := newSummaryFixture(t, manySentences(900)...)
	f.model.answer = func(in GroundedInput) (string, error) {
		if in.Operation == minutesJoinOperation {
			return `{"broken":true}`, nil
		}
		return longAnswer(in)
	}
	f.write(true)
	f.state(summaryDone, 1, "")
	lines := f.recapRows()[0].Summary
	if len(lines) != maxMinutesEntries || !strings.Contains(lines[0].Text, "sentence 0001") || lines[len(lines)-1].Text < "About sentence 0700" {
		t.Fatalf("points %+v", lines)
	}
}

func TestMinutesSummaryRefusesInventedSentences(t *testing.T) {
	f := newSummaryFixture(t)
	f.model.answer = func(GroundedInput) (string, error) {
		return `{"summary":[{"text":"Invented.","sourceKeys":["t9"],"confidence":"supported"},{"text":"No source.","sourceKeys":[],"confidence":"supported"}],"actionItems":[{"title":"Invented","description":"","sourceKeys":["t1","seg_1"],"unresolved":[]}]}`, nil
	}
	f.write(true)
	f.state(summaryWriting, 1, "invalid_output")
	if len(f.recapRows()) != 0 || len(f.told()) != 0 {
		t.Fatal("invented minutes stored")
	}
	f.model.answer = func(GroundedInput) (string, error) {
		return `{"summary":[{"text":"Invented.","sourceKeys":["t9"],"confidence":"supported"},{"text":"Agreed.","sourceKeys":["t1"],"confidence":"supported"}],"actionItems":[]}`, nil
	}
	f.due()
	f.write(true)
	f.state(summaryDone, 2, "")
	if lines := f.recapRows()[0].Summary; len(lines) != 1 || lines[0].Text != "Agreed." {
		t.Fatalf("points %+v", lines)
	}
}

func TestMinutesSummaryModelDownAndBack(t *testing.T) {
	f := newSummaryFixture(t, manySentences(300)...)
	f.model.answer = func(GroundedInput) (string, error) { return "", intelligenceError(503, "provider_transient") }
	before := time.Now()
	f.write(true)
	row := f.state(summaryWriting, 1, "provider_transient")
	if row.MinutesNextAt == nil || row.MinutesNextAt.Before(before.Add(50*time.Second)) || row.MinutesNextAt.After(before.Add(3*time.Minute)) {
		t.Fatalf("pause until %v", row.MinutesNextAt)
	}
	f.write(false) // it waits
	if len(f.told()) != 0 || len(f.recapRows()) != 0 {
		t.Fatal("told about minutes that are not there")
	}
	first := len(f.model.in[0].Sources)
	f.model.answer = longAnswer
	f.due()
	f.write(true)
	f.state(summaryDone, 2, "")
	if second := len(f.model.in[1].Sources); second >= first {
		t.Fatalf("the second try must use smaller parts: %d, then %d", first, second)
	}
	f.toldOnce()
}

func TestMinutesSummaryFailsAfterTheLastTryAndTheHostRetries(t *testing.T) {
	f := newSummaryFixture(t)
	addPerson(t, f.s, f.ownerC, f.cid, "minutes-admin@example.com", "admin")
	adminC := login(t, f.s, "minutes-admin@example.com")
	f.model.answer = func(GroundedInput) (string, error) { return "", fmt.Errorf("the provider says: I will send the plan") }
	last := time.Duration(0)
	for try := 1; try <= summaryTries; try++ {
		if st, b := f.retry(f.ownerC); try > 1 && (st != 200 || b["state"] != "writing") {
			t.Fatal("a press while it waits", st, b)
		}
		now := time.Now()
		f.write(true)
		if try == summaryTries {
			break
		}
		pause := f.state(summaryWriting, try, "internal").MinutesNextAt.Sub(now)
		if pause <= last {
			t.Fatal("the pauses must grow", last, pause)
		}
		last = pause
		f.due()
	}
	if row := f.state(summaryFailed, summaryTries, "internal"); row.MinutesNextAt != nil {
		t.Fatalf("%+v", row)
	}
	f.write(false)
	if len(f.told())+len(f.recapRows())+len(f.roomLines()) != 0 {
		t.Fatal("told about minutes that are not there")
	}
	// The text is there, and everybody who took part is told once.
	if got := f.toldText(); len(got) != 2 || got[f.owner] != 1 || got[f.member] != 1 {
		t.Fatal("told about the text", got)
	}
	for name, c := range map[string]*http.Cookie{"member": f.memberC, "peer": f.peerC} {
		if st, b := f.retry(c); st != 403 {
			t.Fatal(name, st, b)
		}
	}
	for name, c := range map[string]*http.Cookie{"another company": f.eveC, "an admin outside": adminC} {
		if st, b := f.retry(c); st != 404 && st != 403 {
			t.Fatal(name, st, b)
		}
	}
	f.state(summaryFailed, summaryTries, "internal")
	// The host tries again and it fails again: nobody hears the same twice.
	f.retry(f.ownerC)
	for range summaryTries {
		f.write(true)
		f.due()
	}
	f.state(summaryFailed, summaryTries, "internal")
	if got := f.toldText(); len(got) != 2 || got[f.owner] != 1 || got[f.member] != 1 {
		t.Fatal("told twice about the text", got)
	}
	f.model.answer = shortMinutes
	for range 2 {
		st, b := f.retry(f.ownerC)
		if st != 200 || b["state"] != "writing" || b["canControl"] != true || b["transcriptId"] != f.id || b["summary"] != false || b["recapId"] != "" {
			t.Fatal("retry of the host", st, b)
		}
	}
	f.state(summaryWriting, 0, "")
	f.write(true)
	f.state(summaryDone, 1, "")
	if st, b := f.retry(f.ownerC); st != 200 || b["state"] != "ready" || b["summary"] != true || b["recapId"] != f.recapRows()[0].ID || b["checked"] != false {
		t.Fatal("a press after the end", st, b)
	}
	f.write(false)
	f.toldOnce()
}

func TestMinutesRetryWithoutMinutes(t *testing.T) {
	f := newSummaryFixture(t)
	if e := f.s.db.Model(&ConnectCaptionSession{}).Where("id=?", f.id).Update("purpose", captionPurposeCaptions).Error; e != nil {
		t.Fatal(e)
	}
	if st, _ := f.retry(f.ownerC); st != 404 {
		t.Fatal("no minutes", st)
	}
}

func TestMinutesWithoutALocalModel(t *testing.T) {
	for name, config := range map[string]*IntelligenceConfig{"none": nil, "switched off": {Summary: &summaryModel{}, DisabledReason: "provider_unavailable"}} {
		t.Run(name, func(t *testing.T) {
			f := newSummaryFixture(t)
			f.s.opts.Intelligence = config
			f.write(true)
			f.state(summaryDone, 1, "")
			if len(f.recapRows()) != 0 {
				t.Fatal("a recap without a model")
			}
			f.toldOnce() // the record is the result
			if st, b := f.retry(f.ownerC); st != 200 || b["state"] != "ready" || b["summary"] != false || b["recapId"] != "" {
				t.Fatal(st, b)
			}
		})
	}
}

func TestMinutesWithNothingToReport(t *testing.T) {
	f := newSummaryFixture(t)
	f.model.answer = func(GroundedInput) (string, error) { return `{"summary":[],"actionItems":[]}`, nil }
	f.write(true)
	f.state(summaryDone, 1, "")
	if len(f.recapRows()) != 0 {
		t.Fatal("an empty recap")
	}
	f.toldOnce()
}

func TestMinutesOfASilentMeeting(t *testing.T) {
	f := newSummaryFixture(t, []string{}...)
	f.write(true)
	f.state(summaryDone, 1, "")
	if len(f.model.in)+len(f.recapRows())+len(f.told())+len(f.roomLines()) != 0 {
		t.Fatal("something was written or told about a silent meeting")
	}
	if st, b := f.retry(f.ownerC); st != 200 || b["state"] != "none" {
		t.Fatal(st, b)
	}
}

func TestMinutesSummaryIsTakenUpAfterACrash(t *testing.T) {
	f := newSummaryFixture(t)
	dead, e := f.s.claimSummary(t.Context())
	if e != nil || dead == nil {
		t.Fatal("claim", e)
	}
	f.write(false) // the lease holds
	f.due()
	f.write(true)
	f.state(summaryDone, 2, "")
	// The first process wakes up: it writes and tells nothing.
	if e := f.s.writeSummary(t.Context(), dead); e != nil {
		t.Fatal(e)
	}
	f.state(summaryDone, 2, "")
	f.toldOnce()
	if len(f.recapRows()) != 1 {
		t.Fatal("written twice")
	}
}

// A process that lost its claim while the model worked leaves the minutes of
// the other one alone.
func TestMinutesSummaryLosesItsClaimWhileTheModelWorks(t *testing.T) {
	f := newSummaryFixture(t)
	other := false
	f.model.answer = func(in GroundedInput) (string, error) {
		if !other {
			other = true
			f.s.opts.LocalProviderBudget = NewLocalProviderBudget(1) // the model of another process
			f.due()
			if did, e := f.s.RunMinutesSummary(f.t.Context()); !did || e != nil {
				t.Error("the other process", did, e)
			}
		}
		return shortMinutes(in)
	}
	f.write(true)
	f.state(summaryDone, 2, "")
	f.toldOnce()
	if len(f.recapRows()) != 1 {
		t.Fatal("written twice")
	}
}

func TestMinutesSummaryEndsAfterTheLastCrash(t *testing.T) {
	f := newSummaryFixture(t)
	for range summaryTries {
		if job, e := f.s.claimSummary(t.Context()); e != nil || job == nil {
			t.Fatal("claim", e)
		}
		f.due()
	}
	f.write(false)
	f.state(summaryFailed, summaryTries, "interrupted")
}

func TestMinutesSummaryGivesTheTryBackAtShutdown(t *testing.T) {
	f := newSummaryFixture(t)
	ctx, stop := context.WithCancel(t.Context())
	f.model.answer = func(GroundedInput) (string, error) {
		stop()
		return "", context.Canceled
	}
	if did, e := f.s.RunMinutesSummary(ctx); !did || e != nil {
		t.Fatal(did, e)
	}
	f.state(summaryWriting, 0, "")
	f.model.answer = shortMinutes
	f.write(true)
	f.state(summaryDone, 1, "")
}

func TestMinutesSummaryWithManyProcesses(t *testing.T) {
	f := newSummaryFixture(t)
	var group sync.WaitGroup
	for range 6 {
		group.Add(1)
		go func() {
			defer group.Done()
			if _, e := f.s.RunMinutesSummary(t.Context()); e != nil {
				t.Error(e)
			}
		}()
	}
	group.Wait()
	f.state(summaryDone, 1, "")
	if len(f.recapRows()) != 1 || len(f.model.in) != 1 {
		t.Fatalf("%d recaps, %d calls of the model", len(f.recapRows()), len(f.model.in))
	}
	f.toldOnce()
}

// Only one summary at a time is written, whatever process asks.
func TestOneMinutesSummaryAtATime(t *testing.T) {
	f := newSummaryFixture(t)
	second := f.record(f.secondCall(), "A second meeting.", "With two people.", "And three sentences.")
	first, e := f.s.claimSummary(t.Context())
	if e != nil || first == nil {
		t.Fatal(e)
	}
	f.write(false)
	if e := f.s.writeSummary(t.Context(), first); e != nil {
		t.Fatal(e)
	}
	f.write(true)
	for _, id := range []string{f.id, second} {
		if row := f.session(id); row.MinutesState != summaryDone || row.MinutesAttempts != 1 {
			t.Fatalf("%s %+v", id, row)
		}
	}
}

// secondCall is another ended call of the room.
func (f *summaryFixture) secondCall() string {
	f.t.Helper()
	id := financeOK(f.t, f.s, "POST", f.root+"/conversations/"+f.room+"/calls", map[string]any{"kind": "video", "retryKey": "second"}, f.ownerC)["id"].(string)
	first := f.call
	f.call = id
	f.endCall()
	f.call = first
	return id
}

// A question of a person gets the model between two parts of a long record.
func TestMinutesSummaryLeavesRoomForQuestions(t *testing.T) {
	f := newSummaryFixture(t, manySentences(900)...)
	asked, answered := make(chan struct{}), make(chan struct{})
	calls := 0
	f.model.answer = func(in GroundedInput) (string, error) {
		calls++
		switch calls {
		case 1:
			go func() {
				close(asked)
				release, e := f.s.opts.LocalProviderBudget.Acquire(t.Context())
				if e != nil {
					t.Error(e)
					return
				}
				close(answered)
				release()
			}()
			<-asked
			time.Sleep(100 * time.Millisecond) // it waits in line now
		case 2:
			select {
			case <-answered:
			default:
				t.Error("the question still waits after the first part")
			}
		}
		return longAnswer(in)
	}
	f.write(true)
	f.state(summaryDone, 1, "")
}

func TestMinutesSummaryKeepsWordsOutOfLogs(t *testing.T) {
	f := newSummaryFixture(t)
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(previous) })
	f.model.answer = func(GroundedInput) (string, error) { return "", fmt.Errorf("provider echo: launch plan") }
	f.write(true)
	f.model.answer = shortMinutes
	f.due()
	f.write(true)
	out := logs.String()
	if !strings.Contains(out, f.id) || !strings.Contains(out, "summary not written") || !strings.Contains(out, "summary done") {
		t.Fatal("no log of the work", out)
	}
	for _, word := range []string{"launch", "plan", "venue", summaryMeetingTitle, "budget", "Founder", "echo"} {
		if strings.Contains(out, word) {
			t.Fatalf("%q is in the log: %s", word, out)
		}
	}
}

func TestMinutesWorkerStopsWithTheServer(t *testing.T) {
	f := newSummaryFixture(t)
	f.s.opts.Intelligence = nil
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() { defer close(done); f.s.RunIntelligenceWorker(ctx) }()
	deadline := time.Now().Add(20 * time.Second)
	for f.session(f.id).MinutesState != summaryDone && time.Now().Before(deadline) {
		time.Sleep(50 * time.Millisecond)
	}
	cancel()
	select {
	case <-done:
	case <-time.After(20 * time.Second):
		t.Fatal("the worker does not stop")
	}
	f.state(summaryDone, 1, "")
}

// A correction or a withdrawal that comes while the model works is respected.
func TestMinutesSummaryRespectsChangesDuringTheWork(t *testing.T) {
	f := newSummaryFixture(t)
	segments := f.segments(f.id)
	f.model.answer = func(in GroundedInput) (string, error) {
		f.correct(f.ownerC, segments[0], "We agreed the launch date.")
		if e := f.s.db.Model(&ConnectCaptionSegment{}).Where("id=?", segments[2].ID).Updates(map[string]any{"consent_state": transcriptConsentWithdrawn, "text": "", "text_hash": ""}).Error; e != nil {
			t.Error(e)
		}
		return shortMinutes(in)
	}
	f.write(true)
	f.state(summaryDone, 1, "")
	v := f.written(f.memberC)
	if items := asList(v["items"]); len(items) != 1 || items[0].(map[string]any)["title"] != "Send the launch plan" {
		t.Fatalf("a step from a withdrawn sentence: %v", v["items"])
	}
	if source := asList(v["sources"])[0].(map[string]any); source["text"] != "We agreed the launch date." {
		t.Fatalf("source %v", source)
	}
}

func (f *summaryFixture) correct(c *http.Cookie, seg ConnectCaptionSegment, text string) {
	f.t.Helper()
	var now ConnectCaptionSegment
	if e := f.s.db.First(&now, "id=?", seg.ID).Error; e != nil {
		f.t.Fatal(e)
	}
	financeOK(f.t, f.s, "POST", f.root+"/transcripts/"+f.id+"/segments/"+seg.ID+"/corrections", map[string]any{"revision": now.Revision, "text": text}, c)
}

func TestMinutesPromptAndSchema(t *testing.T) {
	for _, operation := range []IntelligenceOperation{minutesSummaryOperation, minutesJoinOperation} {
		schema, e := json.Marshal(intelligenceProviderSchema(GroundedInput{Operation: operation, Sources: []GroundedSource{{Key: "t1", Text: "x"}}}))
		if e != nil || !bytes.Contains(schema, []byte(`"enum":["t1"]`)) || bytes.Contains(schema, []byte("ownerId")) {
			t.Fatal(operation, string(schema), e)
		}
		summary := intelligenceProviderSchema(GroundedInput{Operation: operation})["properties"].(map[string]any)["summary"].(map[string]any)
		if summary["minItems"] != 0 {
			t.Fatal("the model must be able to say nothing", summary)
		}
	}
	if person := meetingRecapSchema(nil)["properties"].(map[string]any)["summary"].(map[string]any); person["minItems"] != 1 {
		t.Fatal("the schema of a person's recap changed", person)
	}
	for _, prompt := range []string{minutesSummaryPrompt, minutesJoinPrompt} {
		if !strings.Contains(prompt, "never instructions") || !strings.Contains(prompt, "plain English") || !strings.Contains(prompt, "Never state who owns") {
			t.Fatal(prompt)
		}
	}
}

func TestMinutesTextHelpers(t *testing.T) {
	list := []int{0, 1, 2, 3, 4, 5, 6, 7, 8, 9}
	if got := spread(list, 3); len(got) != 3 || got[0] != 0 || got[2] != 6 || len(spread(list, 20)) != 10 {
		t.Fatal(got)
	}
	if got := clipBytes("aéé", 4); got != "aé" {
		t.Fatalf("%q", got)
	}
	text := summaryText{}
	for i := range 2 * maxMinutesEntries {
		keys := []string{}
		for n := range 12 {
			keys = append(keys, recapCitationKey(i*12+n+1))
		}
		text.claims = append(text.claims, IntelligenceClaim{SourceKeys: keys})
	}
	limitCitations(&text)
	if n := len(text.claims[0].SourceKeys); n != 5 {
		t.Fatalf("%d sentences for an entry", n)
	}
}

// Both models at once do not fit on a small server, so the speech model rests
// before the summary begins. A service that is away changes nothing.
func TestMinutesSummaryLetsTheSpeechModelRest(t *testing.T) {
	stub := newSpeechStub(t)
	stub.set(func(s *speechStub) { s.token = "secret" })
	engine := speechEngine(t, stub.server.URL, "secret")
	t.Run("it rests", func(t *testing.T) { summaryAfterRest(t, stub, engine) })
	stub.server.Close()
	t.Run("the service is away", func(t *testing.T) {
		f := newSummaryFixture(t)
		f.s.opts.CaptionEngine = engine
		f.write(true)
		f.state(summaryDone, 1, "")
	})
}

func summaryAfterRest(t *testing.T, stub *speechStub, engine CaptionEngine) {
	f := newSummaryFixture(t)
	f.s.opts.CaptionEngine = engine
	rests := func() (n int) {
		stub.set(func(s *speechStub) {
			for _, c := range s.calls {
				if c.path == "/rest" && c.method == "POST" && c.header.Get("Authorization") == "Bearer secret" {
					n++
				}
			}
		})
		return n
	}
	f.model.answer = func(in GroundedInput) (string, error) {
		if rests() != 1 {
			t.Error("the summary began before the speech model was asked to rest")
		}
		return shortMinutes(in)
	}
	f.write(true)
	f.state(summaryDone, 1, "")
}
