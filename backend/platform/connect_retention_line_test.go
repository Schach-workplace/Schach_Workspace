package platform

import (
	"errors"
	"os"
	"strings"
	"testing"
	"time"
)

// T051 integration: the Connect 2.0 line's content types under the one
// retention job, with holds.

// runRetentionKinds runs the registered retention sources of these kinds
// only (their own sweep position), at now.
func runRetentionKinds(t *testing.T, s *Server, now time.Time, kinds ...string) (int, error) {
	t.Helper()
	sources := []retentionSource{}
	for _, src := range s.retentionSources() {
		if in(src.Kind, kinds...) {
			sources = append(sources, src)
		}
	}
	if len(sources) != len(kinds) {
		t.Fatalf("registered %d of %v", len(sources), kinds)
	}
	return s.sweepRetention(t.Context(), now, "test_"+strings.Join(kinds, "_"), sources)
}

// holdOn places an active hold directly (the hold API and its audit are
// T051's own tests); release ends it.
func holdOn(t *testing.T, s *Server, cid, room, kind, item string) string {
	t.Helper()
	h := ConnectRetentionHold{ID: newID("hold"), CompanyID: cid, ConversationID: room, Kind: kind, ItemID: item, Reason: "legal", PlacedBy: "test", PlacedAt: time.Now().UTC()}
	if e := s.db.Create(&h).Error; e != nil {
		t.Fatal(e)
	}
	return h.ID
}

func releaseHold(t *testing.T, s *Server, id string) {
	t.Helper()
	if e := s.db.Model(&ConnectRetentionHold{}).Where("id=?", id).Updates(map[string]any{"released_at": time.Now().UTC(), "released_by": "test"}).Error; e != nil {
		t.Fatal(e)
	}
}

func mustRetention(t *testing.T, s *Server) {
	t.Helper()
	if _, e := s.RunRetention(t.Context(), time.Now()); e != nil {
		t.Fatal(e)
	}
}

// Every content type of the line is registered once; the hold kinds a
// company admin can name include them.
func TestRetentionRegistryCoversTheLine(t *testing.T) {
	s, _, _, _, _, _ := conversationFixture(t)
	seen := map[string]int{}
	for _, src := range s.retentionSources() {
		seen[src.Kind]++
		if len(src.job()) > 40 || src.Purge == nil || src.Live == nil {
			t.Fatalf("source %s is incomplete", src.Kind)
		}
	}
	for _, kind := range []string{"messages", "files", "meeting_chat", "meeting_polls", "meeting_hands", "guest_names", "webinars", "recordings", "transcripts", "board_exports", "workflow_runs", "external_guests"} {
		if seen[kind] != 1 {
			t.Errorf("%s registered %d times", kind, seen[kind])
		}
	}
	if seen["boards"] != 0 {
		t.Error("live boards must not expire (decision of 2026-12-17)")
	}
	kinds := map[string]bool{}
	for _, src := range s.retentionKinds() {
		kinds[src.Kind] = true
	}
	for _, kind := range []string{"meeting_chat", "guest_names", "webinars", "recordings", "transcripts", "board_exports", "workflow_runs", "external_guests"} {
		if !kinds[kind] {
			t.Errorf("no hold can name %s", kind)
		}
	}
}

// T040 and T037: a hold on meeting chat keeps chat, polls, hands and guest
// names; released, they go by the room's message retention. The hands purge
// cuts by time: a newer hand of the same occurrence stays.
func TestMeetingRetentionHoldsAndCutsByTime(t *testing.T) {
	f := newLiveFixture(t)
	f.s.opts.MessageRetentionDays = 365
	f.say(f.aliceC, "old", "Old line")
	poll := financeOK(t, f.s, "POST", f.base+"/polls", map[string]any{"retryKey": "p1", "question": "Lunch?", "options": []string{"Yes", "No"}}, f.ownerC)["poll"].(map[string]any)
	financeOK(t, f.s, "POST", f.base+"/hands/raise", map[string]any{}, f.aliceC)
	financeOK(t, f.s, "POST", f.base+"/hands/raise", map[string]any{}, f.bobC)
	past := time.Now().UTC().AddDate(0, 0, -400)
	f.s.db.Model(&ConnectMeetingChatMessage{}).Where("client_message_id=?", "old").Update("created_at", past)
	f.s.db.Model(&ConnectMeetingPoll{}).Where("id=?", poll["id"]).Update("created_at", past)
	f.s.db.Model(&ConnectMeetingHand{}).Where("occurrence_id=? AND participant_id=?", f.occurrence, f.alice).Update("raised_at", past)
	f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Updates(map[string]any{"start_at": past.Add(-time.Hour), "end_at": past})
	hands := func() int64 { return countRows(t, f.s.db, &ConnectMeetingHand{}, "occurrence_id=?", f.occurrence) }
	var line ConnectMeetingChatMessage
	var p ConnectMeetingPoll
	var g ConnectMeetingGuest

	hold := holdOn(t, f.s, f.cid, f.room, "meeting_chat", "")
	mustRetention(t, f.s)
	f.s.db.First(&line, "client_message_id=?", "old")
	f.s.db.First(&p, "id=?", poll["id"])
	f.s.db.First(&g, "id=?", f.guest)
	if line.ContentPurged || line.Body == "" || p.ContentPurged || hands() != 2 || g.DisplayName == "" {
		t.Fatalf("held meeting content purged: line %+v poll %+v hands %d guest %q", line, p, hands(), g.DisplayName)
	}

	releaseHold(t, f.s, hold)
	mustRetention(t, f.s)
	line, p, g = ConnectMeetingChatMessage{}, ConnectMeetingPoll{}, ConnectMeetingGuest{}
	f.s.db.First(&line, "client_message_id=?", "old")
	f.s.db.First(&p, "id=?", poll["id"])
	f.s.db.First(&g, "id=?", f.guest)
	if !line.ContentPurged || line.Body != "" || !p.ContentPurged || p.Question != "Expired poll" {
		t.Fatalf("expired meeting content kept: line %+v poll %+v", line, p)
	}
	if hands() != 1 || countRows(t, f.s.db, &ConnectMeetingHand{}, "occurrence_id=? AND participant_id=?", f.occurrence, f.bob) != 1 {
		t.Fatalf("the hands purge must cut by time: %d rows left", hands())
	}
	if g.DisplayName != "" || g.ID == "" {
		t.Fatalf("guest name kept %+v", g)
	}
	if v := viewMeetingGuest(g, ""); v.DisplayName != formerGuestName {
		t.Fatalf("an expired guest name shows %q", v.DisplayName)
	}
}

// T044: recordings follow the room's recording retention at read time and
// expire through the registry; a hold keeps them (and their bytes); the
// bytes go with the key read again after the commit.
func TestRecordingRetentionHoldAndBytes(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.ready(fakeMP4("held"))
	rec := f.rec(id)
	if rec.ReadyAt == nil || rec.ArtifactKey == "" || !rec.ExpiresAt.Equal(rec.ReadyAt.Add(10*24*time.Hour)) {
		t.Fatalf("%+v", rec)
	}
	if e := f.s.db.Create(&ConnectRoomPolicy{CompanyID: f.cid, ConversationID: rec.ConversationID, RecordingRetentionDays: policyInt(7), Version: 1, UpdatedBy: f.owner, UpdatedAt: time.Now().UTC()}).Error; e != nil {
		t.Fatal(e)
	}
	if at, e := recordingExpiry(f.s.db, rec); e != nil || !at.Equal(rec.ReadyAt.AddDate(0, 0, 7)) {
		t.Fatalf("playback must follow the current policy: %v %v", at, e)
	}
	due := rec.ReadyAt.AddDate(0, 0, 8)
	if n, e := f.s.RunRecordingExpiryNotices(t.Context(), rec.ReadyAt.AddDate(0, 0, 4)); e != nil || n != 1 {
		t.Fatal("not told", n, e)
	}
	if n, e := runRetentionKinds(t, f.s, rec.ReadyAt.AddDate(0, 0, 6), "recordings"); e != nil || n != 0 {
		t.Fatal("expired early", n, e)
	}
	hold := holdOn(t, f.s, f.cid, rec.ConversationID, "recordings", id)
	if n, e := runRetentionKinds(t, f.s, due, "recordings"); e != nil || n != 0 {
		t.Fatal("a held recording expired", n, e)
	}
	if got := f.rec(id); got.State != recordingReady {
		t.Fatalf("held recording %+v", got)
	}
	if _, e := f.store.Stat(t.Context(), rec.ArtifactKey); e != nil {
		t.Fatalf("held bytes gone: %v", e)
	}
	releaseHold(t, f.s, hold)
	if n, e := runRetentionKinds(t, f.s, due, "recordings"); e != nil || n != 1 {
		t.Fatal(n, e)
	}
	if got := f.rec(id); got.State != recordingExpired || got.Reason != "retention" {
		t.Fatalf("%+v", got)
	}
	if _, e := f.store.Stat(t.Context(), rec.ArtifactKey); !errors.Is(e, os.ErrNotExist) {
		t.Fatalf("bytes kept after retention: %v", e)
	}
	if !in("ready>expired:retention", transitionsOf(t, f.s, id)...) {
		t.Fatalf("expiry not audited: %v", transitionsOf(t, f.s, id))
	}
}

// T048: an export's file has no message. An "Everything" hold keeps it past
// its stamp (RunMediaCleanup); a hold on board exports keeps it from the
// registry once a file retention was chosen; released, the export, its file
// and its bytes go.
func TestBoardExportRetentionHoldsAndBytes(t *testing.T) {
	f := newBoardFixture(t)
	f.useMediaStore(t)
	store := f.s.opts.MediaStore.(*FileMediaStore)
	f.s.opts.MediaRetentionDays = 90 // a deployment that does not keep files forever
	notes := f.create(t, f.ownerC, "notes", "Runbook", "notes")["id"].(string)
	exports := f.root + "/boards/" + notes + "/exports"
	export := func() (string, string) {
		x := financeOK(t, f.s, "POST", exports, map[string]any{"format": "markdown"}, f.ownerC)["export"].(map[string]any)
		var row ConnectBoardExport
		if e := f.s.db.First(&row, "id=?", x["id"]).Error; e != nil {
			t.Fatal(e)
		}
		return row.ID, row.MediaID
	}
	state := func(media string) string {
		var m CommunicationMedia
		f.s.db.First(&m, "id=?", media)
		return m.State
	}
	stored := func(media string) bool {
		_, e := store.Stat(withMediaCompany(t.Context(), f.cid), media)
		return e == nil
	}

	// By its stamp, under an "Everything" hold.
	_, media := export()
	f.s.db.Model(&CommunicationMedia{}).Where("id=?", media).Update("expires_at", time.Now().UTC().Add(-time.Hour).Format(time.RFC3339Nano))
	everything := holdOn(t, f.s, f.cid, "", "", "")
	if _, e := f.s.RunMediaCleanup(t.Context()); e != nil {
		t.Fatal(e)
	}
	if state(media) != "clean" || !stored(media) {
		t.Fatalf("an Everything hold lost an export: %s", state(media))
	}
	releaseHold(t, f.s, everything)
	if _, e := f.s.RunMediaCleanup(t.Context()); e != nil {
		t.Fatal(e)
	}
	if state(media) != "purged" || stored(media) {
		t.Fatalf("expired export kept after release: %s", state(media))
	}

	// By age, once a file retention was chosen.
	policy := defaultCompanyPolicy(f.cid)
	policy.FilesManaged, policy.FileRetentionDays, policy.Version = true, policyInt(1), 1
	if e := f.s.db.Save(&policy).Error; e != nil {
		t.Fatal(e)
	}
	exportID, media := export()
	f.s.db.Model(&ConnectBoardExport{}).Where("id=?", exportID).Update("created_at", time.Now().UTC().AddDate(0, 0, -2).Format(time.RFC3339Nano))
	hold := holdOn(t, f.s, f.cid, f.room, "board_exports", exportID)
	if n, e := runRetentionKinds(t, f.s, time.Now(), "board_exports"); e != nil || n != 0 {
		t.Fatal("a held export was purged", n, e)
	}
	if countRows(t, f.s.db, &ConnectBoardExport{}, "id=?", exportID) != 1 || state(media) != "clean" || !stored(media) {
		t.Fatal("held export lost")
	}
	releaseHold(t, f.s, hold)
	if n, e := runRetentionKinds(t, f.s, time.Now(), "board_exports"); e != nil || n != 1 {
		t.Fatal(n, e)
	}
	if countRows(t, f.s.db, &ConnectBoardExport{}, "id=?", exportID) != 0 || state(media) != "purged" || stored(media) {
		t.Fatalf("expired export kept: %s stored %v", state(media), stored(media))
	}
}

// T050: finished runs go after 90 days, or with the room's messages when
// those are kept for less (trigger_context can hold form text); effects go
// first; a hold keeps both.
func TestWorkflowRunRetention(t *testing.T) {
	f := newAutomationFixture(t)
	f.setFlag("workflow_automation", true)
	sa := f.serviceAccount([]string{f.room}, []string{"message.post"})
	financeOK(t, f.s, "POST", f.base+"/conversations/"+f.room+"/automation/workflows", map[string]any{"name": "Echo", "serviceAccountId": sa, "trigger": "message.posted", "actions": postAction("echo")}, f.ownerC)
	sendMessage(t, f.s, f.ownerC, f.cid, f.room, "m1", "first")
	f.runAll()
	sendMessage(t, f.s, f.ownerC, f.cid, f.room, "m2", "second")
	f.runAll()
	var runs []ConnectWorkflowRun
	f.s.db.Where("company_id=? AND finished_at IS NOT NULL AND id IN (SELECT run_id FROM connect_workflow_effects)", f.cid).Order("created_at,id").Find(&runs)
	if len(runs) < 2 {
		t.Fatalf("runs with effects %d", len(runs))
	}
	old, younger := runs[0].ID, runs[1].ID
	f.s.db.Model(&ConnectWorkflowRun{}).Where("id=?", old).Update("finished_at", time.Now().UTC().AddDate(0, 0, -91))
	f.s.db.Model(&ConnectWorkflowRun{}).Where("id=?", younger).Update("finished_at", time.Now().UTC().AddDate(0, 0, -31))
	alive := func(id string) bool { return countRows(t, f.s.db, &ConnectWorkflowRun{}, "id=?", id) == 1 }

	hold := holdOn(t, f.s, f.cid, f.room, "workflow_runs", "")
	mustRetention(t, f.s)
	if !alive(old) || !alive(younger) {
		t.Fatal("held runs deleted")
	}
	releaseHold(t, f.s, hold)
	mustRetention(t, f.s)
	if alive(old) || !alive(younger) || countRows(t, f.s.db, &ConnectWorkflowEffect{}, "run_id=?", old) != 0 {
		t.Fatal("runs must go after 90 days, effects first")
	}
	if e := f.s.db.Create(&ConnectRoomPolicy{CompanyID: f.cid, ConversationID: f.room, MessageRetentionDays: policyInt(30), Version: 1, UpdatedBy: f.owner, UpdatedAt: time.Now().UTC()}).Error; e != nil {
		t.Fatal(e)
	}
	mustRetention(t, f.s)
	if alive(younger) {
		t.Fatal("a run outlived the room's message retention")
	}
}

// T037: guests off refuses new links and ends admitted guests; the policy
// caps uses and lifetime of new links; the audit row carries no label.
func TestGuestLinksFollowCompanyPolicy(t *testing.T) {
	f := newLiveFixture(t)
	policy := defaultCompanyPolicy(f.cid)
	policy.GuestLinkMaxMinutes, policy.GuestLinkMaxUses, policy.Version = policyInt(10), policyInt(2), 1
	if e := f.s.db.Create(&policy).Error; e != nil {
		t.Fatal(e)
	}
	out := financeOK(t, f.s, "POST", f.linksPath(), map[string]any{"occurrenceId": f.occurrence, "maxUses": 5, "expiresInMinutes": 60, "label": "Jane Roe"}, f.ownerC)
	link := out["link"].(map[string]any)
	created, _ := time.Parse(time.RFC3339Nano, link["createdAt"].(string))
	expires, _ := time.Parse(time.RFC3339Nano, link["expiresAt"].(string))
	if link["maxUses"] != float64(2) || !expires.Equal(created.Add(10*time.Minute)) {
		t.Fatalf("policy not applied to the link: %v", link)
	}
	var issued []Activity
	f.s.db.Where("company_id=? AND action=?", f.cid, "connect_meeting_guest_link_issued").Find(&issued)
	if len(issued) == 0 {
		t.Fatal("link issue not audited")
	}
	for _, a := range issued {
		if strings.Contains(strings.ToLower(a.Detail), "jane") {
			t.Fatalf("the audit row keeps the link label: %s", a.Detail)
		}
	}
	listed := financeOK(t, f.s, "GET", f.linksPath(), nil, f.ownerC)["links"].([]any)
	if len(listed) == 0 {
		t.Fatal("no links listed")
	}

	f.s.db.Model(&ConnectCompanyPolicy{}).Where("company_id=?", f.cid).Update("guests_allowed", false)
	st, b, _ := req(t, f.s, "POST", f.linksPath(), map[string]any{"occurrenceId": f.occurrence}, f.ownerC)
	if st != 403 || errorCode(b) != "guests_off" {
		t.Fatalf("guests off issued a link: %d %v", st, b)
	}
	var g ConnectMeetingGuest
	f.s.db.First(&g, "id=?", f.guest)
	gc, e := loadGuestContext(f.s.db, g)
	if e != nil {
		t.Fatal(e)
	}
	if denial, e := guestDenial(f.s.db, gc, time.Now().UTC()); e != nil || denial != "guests_off" {
		t.Fatalf("an admitted guest stays with guests off: %q %v", denial, e)
	}
	for _, raw := range financeOK(t, f.s, "GET", f.linksPath(), nil, f.ownerC)["links"].([]any) {
		if state := raw.(map[string]any)["state"]; state != "expired" && state != "revoked" {
			t.Fatalf("a link stays active with guests off: %v", raw)
		}
	}
}

// T045: transcripts follow the recording retention through the registry. A
// hold on transcripts (or recordings) keeps the session, its segments and
// their revisions; released, expiry deletes them, fires the T046 change hook
// and audits. The policy applies at read time.
func TestTranscriptRetentionHoldAndHook(t *testing.T) {
	f := newCaptionFixture(t)
	id, rows := f.captioned()
	financeOK(t, f.s, "POST", f.root+"/transcripts/"+id+"/segments/"+rows[1].ID+"/corrections", map[string]any{"revision": 1, "text": "Corrected line"}, f.memberC)
	revisions := func() int64 {
		return countRows(t, f.s.db, &ConnectCaptionRevision{}, "segment_id IN (?)", f.s.db.Model(&ConnectCaptionSegment{}).Select("id").Where("session_id=?", id))
	}
	before, segments := revisions(), len(f.segments(id))
	row := f.session(id)
	if before == 0 || segments == 0 || row.EndedAt == nil {
		t.Fatalf("fixture: %d revisions, %d segments", before, segments)
	}
	if e := f.s.db.Create(&ConnectRoomPolicy{CompanyID: f.cid, ConversationID: row.ConversationID, RecordingRetentionDays: policyInt(7), Version: 1, UpdatedBy: f.owner, UpdatedAt: time.Now().UTC()}).Error; e != nil {
		t.Fatal(e)
	}
	if got, e := withTranscriptExpiry(f.s.db, row); e != nil || !got.ExpiresAt.Equal(row.EndedAt.AddDate(0, 0, 7)) {
		t.Fatalf("transcript expiry must follow the current policy: %v %v", got.ExpiresAt, e)
	}
	changes := recordTranscriptChanges(t)
	due := row.EndedAt.AddDate(0, 0, 8)
	for _, kind := range []string{"transcripts", "recordings"} {
		hold := holdOn(t, f.s, f.cid, row.ConversationID, kind, "")
		if n, e := runRetentionKinds(t, f.s, due, "transcripts"); e != nil || n != 0 {
			t.Fatalf("a transcript held by %s expired: %d %v", kind, n, e)
		}
		if f.session(id).State != captionEnded || len(f.segments(id)) != segments || revisions() != before || len(*changes) != 0 {
			t.Fatalf("held by %s: text lost", kind)
		}
		releaseHold(t, f.s, hold)
	}
	if n, e := runRetentionKinds(t, f.s, due, "transcripts"); e != nil || n != 1 {
		t.Fatal(n, e)
	}
	if f.session(id).State != captionExpired || len(f.segments(id)) != 0 || revisions() != 0 {
		t.Fatal("expired transcript text kept")
	}
	if len(*changes) != 1 || (*changes)[0] != transcriptExpired+":" {
		t.Fatalf("change hook %v", *changes)
	}
	if len(connectAudits(t, f.s, f.cid, "connect_call_transcript_deleted")) != 1 {
		t.Fatal("expiry not audited")
	}
}

// T042: breakout announcements (host text) are pruned after 7 days unless a
// hold on the room's meeting chat keeps them.
func TestBreakoutAnnouncementPruneHonoursHolds(t *testing.T) {
	f := newGuestFixture(t)
	s, cid := f.s, f.cid
	room := Conversation{ID: f.room}
	now := time.Now().UTC()
	set := ConnectBreakoutSet{ID: newID("bks"), OccurrenceID: f.occurrence, CompanyID: cid, MeetingID: f.meeting, ConversationID: f.room, State: "planned", Version: 1, CreatedBy: f.owner, CreatedAt: now, UpdatedAt: now}
	if e := s.db.Create(&set).Error; e != nil {
		t.Fatal(e)
	}
	old := time.Now().UTC().AddDate(0, 0, -8)
	note := ConnectBreakoutAnnouncement{ID: newID("bka"), CompanyID: cid, SetID: set.ID, AuthorID: f.owner, RetryKey: "r", Text: "Back in five", CreatedAt: old}
	if e := s.db.Create(&note).Error; e != nil {
		t.Fatal(e)
	}
	hold := holdOn(t, s, cid, room.ID, "meeting_chat", "")
	if _, e := s.pruneMeetingBreakouts(t.Context(), time.Now()); e != nil {
		t.Fatal(e)
	}
	if countRows(t, s.db, &ConnectBreakoutAnnouncement{}, "id=?", note.ID) != 1 {
		t.Fatal("a held announcement was pruned")
	}
	releaseHold(t, s, hold)
	if _, e := s.pruneMeetingBreakouts(t.Context(), time.Now()); e != nil {
		t.Fatal(e)
	}
	if countRows(t, s.db, &ConnectBreakoutAnnouncement{}, "id=?", note.ID) != 0 {
		t.Fatal("an old announcement was kept after release")
	}
}
