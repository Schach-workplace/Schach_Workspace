package platform

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T046 on the T045 store.

// newStoredRecapFixture moves the fixture's transcript into T045's tables.
// The founder is the host, the member consented and was in the call; another
// member of the room was not in it.
func newStoredRecapFixture(t *testing.T) (f *recapFixture, absent string) {
	t.Helper()
	f = newRecapFixture(t)
	absent = addPerson(t, f.s, f.ownerC, f.cid, "recap-absent@example.com", "member")
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": 1, "userId": absent, "role": "member", "active": true}, f.ownerC)
	device := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Member"}, f.memberC)["id"].(string)
	now := time.Now().UTC()
	started, expires := now.Add(-time.Hour), now.Add(90*24*time.Hour)
	rows := []any{
		&ConnectCaptionSession{ID: "cap_1", CompanyID: f.cid, ConversationID: f.room, CallID: f.call, OccurrenceID: "occ_1", RequestedBy: f.owner, RetryKey: "k", State: captionEnded, Version: 1, Revision: 4, HistorySequence: 1, RetentionDays: 90, StartedAt: started, EndedAt: &now, ExpiresAt: &expires, UpdatedAt: now},
		&ConnectCaptionConsent{SessionID: "cap_1", UserID: f.member, CompanyID: f.cid, Decision: transcriptConsentGranted, Source: "participant", Version: 1, DecidedAt: started, CapturedAt: &started},
		&ConnectCaptionConsent{SessionID: "cap_1", UserID: absent, CompanyID: f.cid, Decision: transcriptConsentGranted, Source: "participant", Version: 1, DecidedAt: started, CapturedAt: &started},
		&CommunicationCallGrant{ID: newID("grant"), CompanyID: f.cid, ConversationID: f.room, CallID: f.call, UserID: f.member, DeviceID: device, JoinedAt: &started, CheckedAt: now, Identity: "recap-identity"},
	}
	for i, seg := range f.src.current.Segments {
		rows = append(rows, &ConnectCaptionSegment{ID: seg.SegmentID, CompanyID: f.cid, SessionID: "cap_1", Sequence: int64(i + 1), SpeakerID: seg.SpeakerID, ConsentVersion: 1, ConsentState: transcriptConsentGranted, StartMS: seg.StartMS, EndMS: seg.EndMS, Revision: 1, Text: seg.Text, TextHash: seg.TextHash, CreatedAt: now, UpdatedAt: now},
			&ConnectCaptionRevision{SegmentID: seg.SegmentID, Revision: 1, CompanyID: f.cid, Source: "engine", Text: seg.Text, TextHash: seg.TextHash, CreatedAt: now})
	}
	for _, row := range rows {
		if e := f.s.db.Create(row).Error; e != nil {
			t.Fatal(e)
		}
	}
	f.s.opts.Transcripts = transcriptStore{}
	return f, absent
}

// The batch rule admits exactly the people T045's own rule does: the starter,
// the call's current host, and who consented, was captured and was in the
// call (integration: captured_at and the current host are T045's rule now).
func TestTranscriptParticipantsMatchTheReaderRule(t *testing.T) {
	f, absent := newStoredRecapFixture(t)
	check := func(where string, want int) {
		t.Helper()
		var people []string
		e := f.s.db.Transaction(func(tx *gorm.DB) error {
			var e error
			people, _, e = transcriptStore{}.Participants(tx, f.cid, "cap_1")
			if e != nil {
				return e
			}
			for _, id := range []string{f.owner, f.member, absent} {
				scope, e := conversationAccess(tx, id, f.cid, f.room)
				if e != nil {
					return e
				}
				_, access, e := accessibleTranscript(tx, scope, "cap_1")
				if e != nil && !isAPIError(e) {
					return e
				}
				if (access == transcriptAccessParticipant) != in(id, people...) {
					t.Errorf("%s: %s: access %q, listed %v", where, id, access, people)
				}
			}
			return nil
		})
		if e != nil || len(people) != want {
			t.Fatal(where, people, e)
		}
	}
	check("as stored", 2)
	// Consented and in the call, but never captured: not a reader.
	if e := f.s.db.Model(&ConnectCaptionConsent{}).Where("session_id=? AND user_id=?", "cap_1", f.member).Update("captured_at", nil).Error; e != nil {
		t.Fatal(e)
	}
	check("not captured", 1)
	// The member started the captions: the host (the call's creator) still
	// reads through the host rule alone.
	if e := f.s.db.Model(&ConnectCaptionSession{}).Where("id=?", "cap_1").Update("requested_by", f.member).Error; e != nil {
		t.Fatal(e)
	}
	check("host who did not start them", 2)
}

// Each change goes through T045's own writer, so its hook is exercised too.
func TestMeetingRecapOnStoredTranscripts(t *testing.T) {
	for name, change := range map[string]struct {
		reason string
		apply  func(f *recapFixture)
	}{
		"corrected": {recapSourceCorrected, func(f *recapFixture) {
			financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/transcripts/cap_1/segments/seg_1/corrections", map[string]any{"revision": 1, "text": "We did not agree."}, f.ownerC)
		}},
		"deleted": {recapSourceDeleted, func(f *recapFixture) {
			financeOK(f.t, f.s, "DELETE", "/api/companies/"+f.cid+"/transcripts/cap_1", nil, f.ownerC)
		}},
		"expired": {recapSourceExpired, func(f *recapFixture) {
			if n, e := f.s.RunRetention(f.t.Context(), time.Now().Add(91*24*time.Hour)); n < 1 || e != nil {
				f.t.Fatal(n, e)
			}
		}},
	} {
		t.Run(name, func(t *testing.T) {
			f, absent := newStoredRecapFixture(t)
			if b := financeOK(t, f.s, "GET", f.root+"/recap-sources", nil, f.memberC); b["transcriptId"] != "cap_1" || len(asList(b["segments"])) != 4 {
				t.Fatal("participant", b)
			}
			if b := financeOK(t, f.s, "GET", f.root+"/recap-sources", nil, login(t, f.s, "recap-absent@example.com")); len(asList(b["transcripts"])) != 0 {
				t.Fatal("a member who was not in the call sees the transcript", b)
			}
			v := f.draft("stored")
			if list := asList(v["eligibleUserIds"]); len(list) != 2 || containsAny(list, absent) {
				t.Fatal("eligible", list)
			}
			recap := f.approve(v, f.member)
			if st, b := f.task(recap, 0); st != 200 || b["outcome"] != "created" {
				t.Fatal("task", st, b)
			}
			change.apply(f)
			var row ConnectMeetingRecap
			f.s.db.First(&row, "id=?", recap["id"]) // the hook, before anyone reads
			if row.State != recapStateStale || row.StaleReason != change.reason || len(row.Summary) != 0 {
				t.Fatal("hook", row.State, row.StaleReason)
			}
			if st, b := f.task(recap, 1); st != 409 || recapErrorCode(b) != "recap_stale" {
				t.Fatal("published from a changed transcript", st, b)
			}
			if f.count(&Task{}, "company_id=?", f.cid) != 1 {
				t.Fatal("tasks")
			}
		})
	}
}

// Withdrawing later keeps what was said before, and the recap made from it.
// The person who withdrew loses the transcript, and so the recap.
func TestMeetingRecapStoredWithdrawal(t *testing.T) {
	f, _ := newStoredRecapFixture(t)
	recap := f.approve(f.draft("withdrawal"), f.member)
	e := f.s.db.Transaction(func(tx *gorm.DB) error {
		var session ConnectCaptionSession
		var consent ConnectCaptionConsent
		if e := tx.First(&session, "id=?", "cap_1").Error; e != nil {
			return e
		}
		if e := tx.First(&consent, "session_id=? AND user_id=?", "cap_1", f.member).Error; e != nil {
			return e
		}
		return decideCaptions(tx, &session, &consent, f.member, "declined", time.Now().UTC())
	})
	if e != nil {
		t.Fatal(e)
	}
	if v := f.get(recap["id"].(string), f.ownerC); v["state"] != "approved" {
		t.Fatal("a later withdrawal ended the recap", v["state"], v["staleReason"])
	}
	if st, _, _ := req(t, f.s, "GET", f.root+"/recaps/"+recap["id"].(string), nil, f.memberC); st != 404 {
		t.Fatal("the person who withdrew still reads it", st)
	}
}

// A company admin outside the room, on the real rule.
func TestMeetingRecapStoredAdminRead(t *testing.T) {
	f, _ := newStoredRecapFixture(t)
	recap := f.approve(f.draft("admin"), f.member)
	admin := addPerson(t, f.s, f.ownerC, f.cid, "recap-admin@example.com", "admin")
	c := login(t, f.s, "recap-admin@example.com")
	if b := financeOK(t, f.s, "GET", f.root+"/recap-sources", nil, c); len(asList(b["segments"])) != 4 || b["canCreate"] != false {
		t.Fatal(b)
	}
	if v := f.get(recap["id"].(string), c); v["state"] != "approved" {
		t.Fatal(v)
	}
	// T045's audit for the sources and for the recap's text; T046's own for
	// the recap.
	byAdmin := func(action string) (n int) {
		for _, row := range connectAudits(t, f.s, f.cid, action) {
			if row["actor"] == admin {
				n++
			}
		}
		return n
	}
	if a, b := byAdmin("connect_call_transcript_read"), byAdmin("meeting_recap_read_by_admin"); a != 2 || b != 1 {
		t.Fatal("audit", a, b)
	}
}

// everyoneParticipates lists every given person as a participant: a
// Participants that drifted from T045's rule. T045's own check (AuditRead)
// must still refuse.
type everyoneParticipates struct {
	transcriptStore
	people []string
}

func (s everyoneParticipates) Participants(tx *gorm.DB, companyID, transcriptID string) ([]string, int64, error) {
	_, sequence, e := s.transcriptStore.Participants(tx, companyID, transcriptID)
	return s.people, sequence, e
}

// Integration (T046 on T045): reading a recap needs T045's reader rule. A
// person who consented but was never captured (captured_at), or was not in
// the call, reads neither the transcript nor a recap made from it, even one
// addressed to them; T045's check holds even if Participants drifts.
func TestMeetingRecapStoredReaderGate(t *testing.T) {
	f, absent := newStoredRecapFixture(t)
	draft := f.draft("gate")
	if eligible := asList(draft["eligibleUserIds"]); in(absent, stringsOf(eligible)...) || !in(f.member, stringsOf(eligible)...) {
		t.Fatal("eligible people", eligible)
	}
	recap := f.approve(draft, f.member)
	id := recap["id"].(string)
	if v := f.get(id, f.memberC); v["state"] != "approved" || len(asList(v["summary"])) == 0 {
		t.Fatal("a captured participant cannot read", v)
	}
	absentC := login(t, f.s, "recap-absent@example.com")
	if b := financeOK(t, f.s, "GET", f.root+"/recap-sources", nil, absentC); len(asList(b["segments"])) != 0 || len(asList(b["transcripts"])) != 0 {
		t.Fatal("not in the call, still offered the transcript", b)
	}
	if st, _, _ := req(t, f.s, "GET", f.root+"/recaps/"+id, nil, absentC); st != 404 {
		t.Fatal("not in the call, still reads a recap", st)
	}
	// The member's consent was never used: nobody captured them.
	if e := f.s.db.Model(&ConnectCaptionConsent{}).Where("session_id=? AND user_id=?", "cap_1", f.member).Update("captured_at", nil).Error; e != nil {
		t.Fatal(e)
	}
	check := func(where string) {
		t.Helper()
		if st, _, _ := req(t, f.s, "GET", f.root+"/recaps/"+id, nil, f.memberC); st != 404 {
			t.Fatal(where, "not captured, still reads the recap addressed to them", st)
		}
		if st, b, _ := req(t, f.s, "GET", f.root+"/recap-sources?transcript=cap_1", nil, f.memberC); st != 404 {
			t.Fatal(where, "not captured, still reads the transcript", st, b)
		}
	}
	check("T046's rule")
	f.s.opts.Transcripts = everyoneParticipates{people: []string{f.owner, f.member, absent}}
	check("T045's check alone")
}

func stringsOf(list []any) []string {
	out := make([]string, len(list))
	for i, v := range list {
		out[i], _ = v.(string)
	}
	return out
}

// Product owner, 2026-12-17: a task made from a recap item loses the
// recap's text when the transcript is deleted or expires, or a withdrawal
// ends the recap, unless a person edited it. The task itself stays. A
// correction leaves tasks alone.
func TestMeetingRecapStaleScrubsUneditedTasks(t *testing.T) {
	for name, c := range map[string]struct {
		scrubs bool
		apply  func(f *recapFixture)
	}{
		"deleted": {true, func(f *recapFixture) {
			financeOK(f.t, f.s, "DELETE", "/api/companies/"+f.cid+"/transcripts/cap_1", nil, f.ownerC)
		}},
		"expired": {true, func(f *recapFixture) {
			if n, e := f.s.RunRetention(f.t.Context(), time.Now().Add(91*24*time.Hour)); n < 1 || e != nil {
				f.t.Fatal(n, e)
			}
		}},
		"corrected": {false, func(f *recapFixture) {
			financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/transcripts/cap_1/segments/seg_1/corrections", map[string]any{"revision": 1, "text": "We did not agree."}, f.ownerC)
		}},
	} {
		t.Run(name, func(t *testing.T) {
			f, _ := newStoredRecapFixture(t)
			recap := f.approve(f.draft("scrub-" + name))
			ids := []string{}
			for n := range 2 {
				st, b := f.task(recap, n)
				if st != 200 || b["outcome"] != "created" {
					t.Fatal(st, b)
				}
				ids = append(ids, b["id"].(string))
			}
			load := func(id string) Task {
				var task Task
				if e := f.s.db.First(&task, "id=?", id).Error; e != nil {
					t.Fatal(e)
				}
				return task
			}
			// A person rewrites the second task's description.
			edited := load(ids[1])
			financeOK(t, f.s, "PATCH", "/api/companies/"+f.cid+"/tasks/"+ids[1], map[string]any{"version": edited.Version, "description": "Venue booked by phone."}, f.ownerC)
			before := []Task{load(ids[0]), load(ids[1])}
			c.apply(f)
			var row ConnectMeetingRecap
			if f.s.db.First(&row, "id=?", recap["id"]); row.State != recapStateStale {
				t.Fatal("recap not ended", row.State)
			}
			first, second := load(ids[0]), load(ids[1])
			if second.Title != before[1].Title || second.Description != "Venue booked by phone." || second.Version != before[1].Version {
				t.Fatal("an edited task was changed", second.Title, second.Description)
			}
			audits := connectAudits(t, f.s, f.cid, "meeting_recap_task_scrubbed")
			if !c.scrubs {
				if first.Title != before[0].Title || first.Description != before[0].Description || len(audits) != 0 {
					t.Fatal("a correction changed a task", first.Title, len(audits))
				}
				return
			}
			if first.Title != recapTaskScrubbedTitle || first.Description != "" || first.Version != before[0].Version+1 {
				t.Fatal("unedited task kept the recap text", first.Title, first.Description, first.Version)
			}
			if first.OwnerID != before[0].OwnerID || first.Status != before[0].Status || first.DueDate != before[0].DueDate {
				t.Fatal("the work record changed", first)
			}
			if len(audits) != 1 || strings.Contains(fmt.Sprint(audits), before[0].Title) {
				t.Fatal("audit", audits)
			}
			var updates int64
			f.s.db.Model(&Activity{}).Where("task_id=? AND action=?", ids[0], "task_updated").Count(&updates)
			if updates != 1 {
				t.Fatal("no task_updated activity", updates)
			}
		})
	}
}

// Product owner, 2026-12-17: company admins never read direct-message call
// transcripts, so not the recaps made from them either.
func TestMeetingRecapAdminOutsideADirectMessageCall(t *testing.T) {
	f, _ := newStoredRecapFixture(t)
	recap := f.approve(f.draft("dm"), f.member)
	id := recap["id"].(string)
	addPerson(t, f.s, f.ownerC, f.cid, "recap-dm-admin@example.com", "admin")
	c := login(t, f.s, "recap-dm-admin@example.com")
	if v := f.get(id, c); v["state"] != "approved" {
		t.Fatal("control: an admin reads a group call's recap", v)
	}
	if e := f.s.db.Model(&Conversation{}).Where("id=?", f.room).Updates(map[string]any{"kind": "dm", "pair_key": "recap-dm-pair", "public": false}).Error; e != nil {
		t.Fatal(e)
	}
	for _, p := range []string{"/recaps/" + id, "/recaps", "/recap-sources", "/recap-sources?transcript=cap_1"} {
		if st, b, _ := req(t, f.s, "GET", f.root+p, nil, c); st != 404 {
			t.Fatal("admin outside a DM call", p, st, b)
		}
	}
}

// T051: a hold that keeps the transcript keeps its recaps (and the tasks'
// text), unread; the recap ends only when the released transcript expires.
func TestMeetingRecapFollowsTranscriptHolds(t *testing.T) {
	f, _ := newStoredRecapFixture(t)
	recap := f.approve(f.draft("hold"))
	id := recap["id"].(string)
	st, b := f.task(recap, 0)
	if st != 200 {
		t.Fatal(st, b)
	}
	taskID := b["id"].(string)
	hold := holdOn(t, f.s, f.cid, f.room, "recordings", "")
	// Past its retention at read time: unreadable, but kept.
	past := time.Now().Add(-time.Minute)
	if e := f.s.db.Model(&ConnectCaptionSession{}).Where("id=?", "cap_1").Update("expires_at", past).Error; e != nil {
		t.Fatal(e)
	}
	if st, _, _ := req(t, f.s, "GET", f.root+"/recaps/"+id, nil, f.ownerC); st != 404 {
		t.Fatal("a held, expired transcript's recap is still readable", st)
	}
	if _, e := f.s.RunMeetingRecapMaintenance(t.Context(), 10); e != nil {
		t.Fatal(e)
	}
	if _, e := f.s.RunRetention(t.Context(), time.Now().Add(91*24*time.Hour)); e != nil {
		t.Fatal(e)
	}
	var row ConnectMeetingRecap
	var task Task
	f.s.db.First(&row, "id=?", id)
	f.s.db.First(&task, "id=?", taskID)
	if row.State != recapStateApproved || len(row.Summary) == 0 || task.Title == recapTaskScrubbedTitle || f.count(&ConnectMeetingRecapItem{}, "recap_id=? AND title<>''", id) == 0 {
		t.Fatal("the hold did not keep the recap", row.State, row.StaleReason, task.Title)
	}
	releaseHold(t, f.s, hold)
	if _, e := f.s.RunRetention(t.Context(), time.Now().Add(91*24*time.Hour)); e != nil {
		t.Fatal(e)
	}
	f.s.db.First(&row, "id=?", id)
	f.s.db.First(&task, "id=?", taskID)
	if row.State != recapStateStale || row.StaleReason != recapSourceExpired || task.Title != recapTaskScrubbedTitle {
		t.Fatal("released and expired, the recap stayed", row.State, row.StaleReason, task.Title)
	}
}
