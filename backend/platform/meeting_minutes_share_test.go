package platform

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// Everybody who took part has the minutes; nobody else of the room or of
// another company has them.
func TestMinutesReadersAndOthers(t *testing.T) {
	f := newSummaryFixture(t)
	addPerson(t, f.s, f.ownerC, f.cid, "minutes-lead@example.com", "admin")
	adminC := login(t, f.s, "minutes-lead@example.com")
	f.write(true)
	path := f.recaps + "/" + f.recapRows()[0].ID
	if st, _, _ := req(t, f.s, "GET", path, nil, f.peerC); st != 404 {
		t.Fatal("somebody who was not there", st)
	}
	if st, _, _ := req(t, f.s, "GET", path, nil, f.eveC); st != 404 {
		t.Fatal("another company", st)
	}
	for c, want := range map[*http.Cookie]int{f.ownerC: 1, f.memberC: 1, f.peerC: 0} {
		if got := asList(financeOK(t, f.s, "GET", f.recaps, nil, c)["recaps"]); len(got) != want {
			t.Fatalf("list %v, want %d", got, want)
		}
	}
	// An admin reads like every recap of the company, and it is recorded.
	financeOK(t, f.s, "GET", path, nil, adminC)
	var reads int64
	f.s.db.Model(&Activity{}).Where("company_id=? AND action LIKE ?", f.cid, "%meeting_recap_read_by_admin").Count(&reads)
	if reads != 1 {
		t.Fatal("the read of an admin is not recorded", reads)
	}
	if e := f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, f.member).Update("active", false).Error; e != nil {
		t.Fatal(e)
	}
	if st, _, _ := req(t, f.s, "GET", path, nil, f.memberC); st != 403 && st != 404 {
		t.Fatal("somebody who left the company", st)
	}
}

// A person who left the company before the minutes were ready is no reader and
// gets no update.
func TestMinutesAreNotForPeopleWhoLeft(t *testing.T) {
	f := newSummaryFixture(t)
	if e := f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, f.member).Update("active", false).Error; e != nil {
		t.Fatal(e)
	}
	f.write(true)
	if told := f.told(); len(told) != 1 || told[0].UserID != f.owner {
		t.Fatalf("told %+v", told)
	}
	var readers []ConnectMeetingRecapRecipient
	f.s.db.Where("recap_id=?", f.recapRows()[0].ID).Find(&readers)
	if len(readers) != 1 || readers[0].UserID != f.owner {
		t.Fatalf("readers %+v", readers)
	}
}

func TestMinutesReadyUpdateAndPush(t *testing.T) {
	f := newSummaryFixture(t)
	push := &matrixPush{}
	f.s.opts.PushSender = push
	host, member, peer := pushDevice(t, f.s, f.ownerC, "host"), pushDevice(t, f.s, f.memberC, "member"), pushDevice(t, f.s, f.peerC, "peer")
	f.write(true)
	f.toldOnce()
	for _, n := range f.told() {
		if n.Title != "Minutes are ready" || n.Body != summaryMeetingTitle || n.MeetingID != f.meeting || n.OccurrenceID != f.occurrence || n.ConversationID != f.room {
			t.Fatalf("update %+v", n)
		}
	}
	line := f.roomLines()[0]
	if line.SenderID != f.owner || strings.Contains(line.Body, summaryMeetingTitle) {
		t.Fatalf("line %+v", line)
	}
	if marked, e := noticeIDs(f.s.db, []string{line.ID}); e != nil || !marked[line.ID] {
		t.Fatal("a guest would see the line", e)
	}
	// The line in the room sends nothing: the update is the one alert.
	messages := func() {
		t.Helper()
		if _, e := f.s.RunCommunicationOutbox(t.Context(), 1000); e != nil {
			t.Fatal(e)
		}
		if _, e := f.s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil {
			t.Fatal(e)
		}
	}
	messages()
	var silent int64
	f.s.db.Table("communication_pushes p").Joins("JOIN communication_events ev ON ev.id=p.event_id").Where("ev.message_id=? AND p.done=? AND p.outcome=?", line.ID, true, pushOutcomePolicy).Count(&silent)
	if silent != 2 {
		t.Fatal("the line was not handled for the two other people", silent)
	}
	for _, device := range []string{host, member, peer} {
		for _, hint := range push.hints(device) {
			if strings.HasPrefix(hint.alertKind, "message") {
				t.Fatalf("the line in the room alerted %+v", hint)
			}
		}
	}
	for range 2 {
		runAttentionPush(t, f.s, time.Now().UTC())
	}
	for device, want := range map[string]int{host: 1, member: 1, peer: 0} {
		got := 0
		for _, hint := range push.hints(device) {
			if hint.alertKind == "notice:"+minutesReadyKind {
				got++
				if generalAlertTitle(hint.alertKind, 0) != minutesReadyTitle || nativePushTitle(hint) != minutesReadyTitle {
					t.Fatalf("words of the alert %+v", hint)
				}
			}
		}
		if got != want {
			t.Fatalf("device got %d alerts, want %d", got, want)
		}
	}
	// A message that only borrows the client id of the line still alerts.
	before := len(push.hints(member))
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/messages", map[string]any{"clientMessageId": minutesReadyPrefix + "fake", "body": "Hello"}, f.ownerC)
	messages()
	if len(push.hints(member)) != before+1 {
		t.Fatal("an ordinary message was kept silent")
	}
}

func TestMinutesReadyPushWaitsForQuietHours(t *testing.T) {
	f := newSummaryFixture(t)
	push := &matrixPush{}
	f.s.opts.PushSender = push
	device := pushDevice(t, f.s, f.memberC, "quiet")
	now := time.Now().UTC()
	settings := f.root + "/devices/" + device + "/preferences"
	financeOK(t, f.s, "POST", settings, map[string]any{"muted": false, "timezone": "UTC", "quietStart": now.Add(-time.Hour).Format("15:04"), "quietEnd": now.Add(time.Hour).Format("15:04")}, f.memberC)
	f.write(true)
	if runAttentionPush(t, f.s, time.Now().UTC()); len(push.hints(device)) != 0 {
		t.Fatal("pushed in quiet hours")
	}
	financeOK(t, f.s, "POST", settings, map[string]any{"muted": false, "timezone": "UTC"}, f.memberC)
	if runAttentionPush(t, f.s, time.Now().UTC().Add(3*time.Minute)); len(push.hints(device)) != 1 {
		t.Fatal("not pushed after quiet hours", len(push.hints(device)))
	}
}

// Nothing is told when the minutes could not be stored: both are one
// transaction.
func TestMinutesAreStoredAndToldTogether(t *testing.T) {
	f := newSummaryFixture(t)
	if e := f.s.db.Callback().Create().Before("gorm:create").Register("minutes:crash", func(tx *gorm.DB) {
		if m, ok := tx.Statement.Model.(*Message); ok && m.Body == minutesReadyLine {
			_ = tx.AddError(gorm.ErrInvalidDB)
		}
	}); e != nil {
		t.Fatal(e)
	}
	f.write(true)
	f.state(summaryWriting, 1, "internal")
	if len(f.recapRows())+len(f.told())+len(f.roomLines()) != 0 {
		t.Fatal("half of the result stayed")
	}
	if e := f.s.db.Callback().Create().Remove("minutes:crash"); e != nil {
		t.Fatal(e)
	}
	f.due()
	f.write(true)
	f.state(summaryDone, 2, "")
	f.toldOnce()
}

// --- the host checks -------------------------------------------------------

func TestMinutesAreCheckedByTheHost(t *testing.T) {
	f := newSummaryFixture(t)
	segments := f.segments(f.id)
	f.write(true)
	checked := func() bool {
		t.Helper()
		_, checked, e := minutesOutcome(f.s.db, f.session(f.id))
		if e != nil {
			t.Fatal(e)
		}
		return checked
	}
	before := f.recapRows()[0]
	f.correct(f.memberC, segments[1], "I will send the new plan to the client.")
	if checked() {
		t.Fatal("a speaker who corrects their own words is not the host")
	}
	f.correct(f.ownerC, segments[2], "Someone should book the big venue.")
	if !checked() {
		t.Fatal("the host corrected the minutes")
	}
	if st, b := f.retry(f.ownerC); st != 200 || b["checked"] != true || b["recapId"] != before.ID {
		t.Fatal(st, b)
	}
	// The minutes stay, with the corrected sentences behind them.
	v := f.written(f.memberC)
	if v["state"] != recapStateApproved || v["segmentSetHash"] == before.SegmentSetHash {
		t.Fatalf("minutes after a correction %v", v)
	}
	texts := []string{}
	for _, raw := range asList(v["sources"]) {
		texts = append(texts, raw.(map[string]any)["text"].(string))
	}
	if strings.Join(texts, "|") != "We agreed the launch plan.|I will send the new plan to the client.|Someone should book the big venue." {
		t.Fatal(texts)
	}
	if n, e := f.s.RunMeetingRecapMaintenance(t.Context(), 100); n != 0 || e != nil {
		t.Fatal("the sweep ended the minutes", n, e)
	}
}

// --- next steps ------------------------------------------------------------

func TestMinutesStepBecomesATaskOnlyByAPress(t *testing.T) {
	f := newSummaryFixture(t)
	f.write(true)
	tasks := func() (n int64) { f.s.db.Model(&Task{}).Where("company_id=?", f.cid).Count(&n); return n }
	if tasks() != 0 {
		t.Fatal("a task without a person")
	}
	v := f.written(f.ownerC)
	if v["canCreateTasks"] != true || f.written(f.memberC)["canCreateTasks"] != nil {
		t.Fatal("who may make tasks", v["canCreateTasks"])
	}
	path := f.recaps + "/" + v["id"].(string) + "/items/" + asList(v["items"])[0].(map[string]any)["id"].(string)
	if st, _, _ := req(t, f.s, "POST", path+"/task-preview", nil, f.memberC); st != 403 {
		t.Fatal("a reader makes a task", st)
	}
	preview := financeOK(t, f.s, "POST", path+"/task-preview", nil, f.ownerC)
	fields := preview["fields"].(map[string]any)
	if preview["outcome"] != "created" || fields["ownerId"] != f.owner || !strings.Contains(fields["description"].(string), "written by the computer") || strings.Contains(fields["description"].(string), "approved") {
		t.Fatalf("preview %v", preview)
	}
	hash := preview["reviewHash"].(string)
	for name, body := range map[string]map[string]any{"another hash": {"reviewHash": strings.Repeat("0", 64), "confirmAudience": true}, "no hash": {"confirmAudience": true}} {
		if st, _, _ := req(t, f.s, "POST", path+"/task", body, f.ownerC); st != 409 {
			t.Fatal(name, st)
		}
	}
	// The preview shows an older sentence once it is corrected.
	f.correct(f.ownerC, f.segments(f.id)[0], "We agreed the new launch plan.")
	if st, _, _ := req(t, f.s, "POST", path+"/task", map[string]any{"reviewHash": hash, "confirmAudience": true}, f.ownerC); st != 409 || tasks() != 0 {
		t.Fatal("an old preview", st)
	}
	hash = financeOK(t, f.s, "POST", path+"/task-preview", nil, f.ownerC)["reviewHash"].(string)
	for _, outcome := range []string{"created", "existing"} {
		if b := financeOK(t, f.s, "POST", path+"/task", map[string]any{"reviewHash": hash, "confirmAudience": true}, f.ownerC); b["outcome"] != outcome {
			t.Fatal(b)
		}
	}
	if tasks() != 1 {
		t.Fatal("tasks", tasks())
	}
	item := asList(f.written(f.ownerC)["items"])[0].(map[string]any)
	if item["ownerId"] != f.owner || item["task"].(map[string]any)["state"] != linkAvailable {
		t.Fatalf("step %v", item)
	}
}

// --- delete and keep -------------------------------------------------------

// gone: neither the minutes nor the record can be read by anybody.
func (f *summaryFixture) gone() {
	f.t.Helper()
	if n := len(f.segments(f.id)); n != 0 {
		f.t.Fatalf("%d sentences stayed", n)
	}
	for _, recap := range f.recapRows() {
		if len(recap.Summary) != 0 || in(recap.State, recapStateApproved, recapStateDraft) {
			f.t.Fatalf("minutes stayed %+v", recap)
		}
	}
	var words int64
	f.s.db.Model(&ConnectMeetingRecapItem{}).Where("company_id=? AND (title<>'' OR description<>'')", f.cid).Count(&words)
	if words != 0 {
		f.t.Fatal("next steps stayed")
	}
	for _, c := range []*http.Cookie{f.ownerC, f.memberC} {
		if st, _ := f.transcript(f.id, c); st != 404 {
			f.t.Fatal("the record can be read", st)
		}
	}
}

func TestDeletingMinutesDeletesBoth(t *testing.T) {
	ways := map[string]func(f *summaryFixture, recap string) (int, map[string]any){
		"the minutes": func(f *summaryFixture, recap string) (int, map[string]any) {
			st, b, _ := req(f.t, f.s, "POST", f.recaps+"/"+recap+"/discard", nil, f.ownerC)
			return st, b
		},
		"the record": func(f *summaryFixture, _ string) (int, map[string]any) {
			st, b, _ := req(f.t, f.s, "DELETE", f.root+"/transcripts/"+f.id, nil, f.ownerC)
			return st, b
		},
		"the minutes in My storage": func(f *summaryFixture, recap string) (int, map[string]any) {
			st, b, _ := req(f.t, f.s, "DELETE", f.root+"/storage/recap/"+recap, nil, f.ownerC)
			return st, b
		},
		"the record in My storage": func(f *summaryFixture, _ string) (int, map[string]any) {
			st, b, _ := req(f.t, f.s, "DELETE", f.root+"/storage/transcript/"+f.id, nil, f.ownerC)
			return st, b
		},
	}
	for name, remove := range ways {
		t.Run(name, func(t *testing.T) {
			f := newSummaryFixture(t)
			f.write(true)
			recap := f.recapRows()[0].ID
			if st, _, _ := req(t, f.s, "POST", f.recaps+"/"+recap+"/discard", nil, f.memberC); st != 403 {
				t.Fatal("a reader deletes", st)
			}
			hold := holdOn(t, f.s, f.cid, f.room, "recordings", "")
			if st, b := remove(f, recap); st != 409 || len(f.segments(f.id)) == 0 {
				t.Fatal("deleted on hold", st, b)
			}
			releaseHold(t, f.s, hold)
			if st, b := remove(f, recap); st != 200 {
				t.Fatal(st, b)
			}
			f.gone()
			if n := len(asList(financeOK(t, f.s, "GET", f.root+"/storage", nil, f.ownerC)["items"])); n != 0 {
				t.Fatal("still counted for the host", n)
			}
			f.write(false)
		})
	}
}

func TestWrittenMinutesCountForTheHost(t *testing.T) {
	f := newSummaryFixture(t)
	f.write(true)
	_, items := storageView(t, f.s, f.cid, "?kind=notes", f.ownerC)
	kinds := map[string]bool{}
	for _, item := range items {
		kinds[item["type"].(string)] = true
	}
	if len(items) != 2 || !kinds["recap"] || !kinds["transcript"] {
		t.Fatalf("storage of the host %v", items)
	}
	if _, items := storageView(t, f.s, f.cid, "?kind=notes", f.memberC); len(items) != 0 {
		t.Fatalf("storage of a reader %v", items)
	}
}

func TestMinutesAreNotSwept(t *testing.T) {
	for name, model := range map[string]bool{"with a summary": true, "only the record": false} {
		t.Run(name, func(t *testing.T) {
			f := newSummaryFixture(t)
			if !model {
				f.s.opts.Intelligence = nil
			}
			f.write(true)
			if n, e := runRetentionKinds(t, f.s, time.Now().AddDate(20, 0, 0), "transcripts"); n != 0 || e != nil {
				t.Fatal("swept", n, e)
			}
			if row := f.session(f.id); row.State != captionEnded || len(f.segments(f.id)) == 0 {
				t.Fatalf("%+v", row)
			}
			if recaps := f.recapRows(); model && (len(recaps) != 1 || recaps[0].State != recapStateApproved || len(recaps[0].Summary) == 0) {
				t.Fatalf("the summary is gone %+v", recaps)
			}
		})
	}
}

// A record deleted while the model works: nothing of it comes back.
func TestMinutesDeletedWhileTheyAreWritten(t *testing.T) {
	f := newSummaryFixture(t)
	f.model.answer = func(in GroundedInput) (string, error) {
		financeOK(f.t, f.s, "DELETE", f.root+"/transcripts/"+f.id, nil, f.ownerC)
		return shortMinutes(in)
	}
	f.write(true)
	f.gone()
	if len(f.recapRows())+len(f.told())+len(f.roomLines()) != 0 {
		t.Fatal("deleted minutes came back")
	}
	f.write(false)
	if st, _ := f.retry(f.ownerC); st != 404 {
		t.Fatal("retry of deleted minutes", st)
	}
}

// The recap of a person from the same record works as before: it has its own
// job, goes stale with a correction and leaves the record alone.
func TestARecapOfAPersonBesideTheMinutes(t *testing.T) {
	f := newSummaryFixture(t)
	f.write(true)
	segments := f.segments(f.id)
	refs := []map[string]any{}
	for _, seg := range segments {
		refs = append(refs, map[string]any{"segmentId": seg.ID, "revision": seg.Revision, "textHash": seg.TextHash})
	}
	st, b, w := req(t, f.s, "POST", f.recaps, map[string]any{"retryKey": "mine", "transcriptId": f.id, "segments": refs, "optIn": map[string]any{"accepted": true, "policyVersion": intelligencePolicy}}, f.memberC)
	if st != 202 {
		t.Fatal(st, w.Body.String())
	}
	id := b["recap"].(map[string]any)["id"].(string)
	lease, e := f.s.claimIntelligence(t.Context())
	if e != nil || lease == nil {
		t.Fatal("no job", e)
	}
	_ = f.s.runIntelligenceLease(t.Context(), *lease)
	if v := financeOK(t, f.s, "GET", f.recaps+"/"+id, nil, f.memberC)["recap"].(map[string]any); v["state"] != "draft" || v["origin"] != recapOriginPerson {
		t.Fatalf("draft of a person %v", v)
	}
	if calls := f.model.calls(meetingRecapOperation); len(calls) != 1 {
		t.Fatal("asked", len(calls))
	}
	f.correct(f.ownerC, segments[0], "We agreed another plan.")
	var states []string
	f.s.db.Model(&ConnectMeetingRecap{}).Where("transcript_id=?", f.id).Order("origin").Pluck("state", &states)
	if strings.Join(states, ",") != recapStateApproved+","+recapStateStale {
		t.Fatal("after a correction", states)
	}
	financeOK(t, f.s, "POST", f.recaps+"/"+id+"/discard", nil, f.memberC)
	if len(f.segments(f.id)) != 3 {
		t.Fatal("the record went with the recap of a person")
	}
}
