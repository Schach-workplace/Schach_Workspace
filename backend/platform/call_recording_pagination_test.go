package platform

import (
	"fmt"
	"testing"
	"time"
)

func TestRecordingListPaginationAndHistoricalOccurrence(t *testing.T) {
	f := newRecordingFixture(t)
	now := time.Now().UTC().Truncate(time.Microsecond)
	// The call was recorded in an earlier occurrence, then rebound. Both
	// bindings are preserved even after the first occurrence stops using it.
	bind := func(title, retry, currentCall string, at time.Time) string {
		t.Helper()
		local := at.Format("2006-01-02T15:04")
		m := ConnectMeeting{ID: newID("mtg"), CompanyID: f.cid, ConversationID: f.room, OrganizerID: f.owner,
			RetryKey: retry, RequestHash: retry, Title: title, Kind: "instant", TimeZone: "UTC", LocalStart: local,
			DurationMinutes: 30, State: meetingScheduled, Version: 1, CreatedAt: nowString(), UpdatedAt: nowString()}
		if e := f.s.db.Create(&m).Error; e != nil {
			t.Fatal(e)
		}
		o := ConnectMeetingOccurrence{ID: newID("occ"), CompanyID: f.cid, ConversationID: f.room, MeetingID: m.ID,
			RecurrenceLocal: local, LocalStart: local, TimeZone: "UTC", StartAt: at, EndAt: at.Add(time.Hour),
			Resolution: "exact", State: "scheduled", Version: 1, CallID: currentCall}
		if e := f.s.db.Create(&o).Error; e != nil {
			t.Fatal(e)
		}
		if e := f.s.db.Create(&ConnectMeetingOccurrenceCall{OccurrenceID: o.ID, CallID: f.call, CompanyID: f.cid, ConversationID: f.room, BoundAt: at}).Error; e != nil {
			t.Fatal(e)
		}
		return o.ID
	}
	old := bind("Earlier meeting", "earlier", "", now.Add(-time.Hour))
	later := bind("Later meeting", "later", f.call, now.Add(time.Hour))
	// Put unauthorized rows first, then 51 authorized recordings at the
	// identical timestamp. Paging must happen after the ACL filter, and the
	// stable ID tie-breaker must advance without repeating a recording.
	var rows []ConnectCallRecording
	for i := 0; i < 53; i++ {
		owner := f.member
		if i < 2 {
			owner = f.peer
		}
		id := fmt.Sprintf("rec_page_%03d", i)
		rows = append(rows, ConnectCallRecording{ID: id, CompanyID: f.cid, ConversationID: f.room, CallID: f.call,
			RequestedBy: owner, RetryKey: id, State: recordingFailed, NoticeOnly: true, HistorySequence: 10000,
			ConsentDeadlineAt: now, RequestedAt: now, UpdatedAt: now})
	}
	if e := f.s.db.Create(&rows).Error; e != nil {
		t.Fatal(e)
	}
	roomPath := f.root + "/conversations/" + f.room + "/recordings?occurrenceId=" + old
	page := financeOK(t, f.s, "GET", roomPath, nil, f.memberC)
	first := page["recordings"].([]any)
	cursor, _ := page["nextCursor"].(string)
	if len(first) != 50 || cursor == "" {
		t.Fatalf("expected 50 authorized recordings and a cursor: %d %q", len(first), cursor)
	}
	page = financeOK(t, f.s, "GET", roomPath+"&cursor="+cursor, nil, f.memberC)
	second := page["recordings"].([]any)
	if len(second) != 1 || page["nextCursor"] != "" {
		t.Fatalf("expected last authorized recording: %+v", page)
	}
	for i, item := range append(first, second...) {
		row := item.(map[string]any)
		if row["id"] != fmt.Sprintf("rec_page_%03d", i+2) || row["meetingTitle"] != "Earlier meeting" || row["occurrenceId"] != old {
			t.Fatalf("row %d is not scoped/ordered/historical: %+v", i, row)
		}
	}
	if got := financeOK(t, f.s, "GET", f.root+"/conversations/"+f.room+"/recordings?occurrenceId="+later, nil, f.memberC)["recordings"].([]any); len(got) != 0 {
		t.Fatalf("later occurrence claimed earlier recordings: %v", got)
	}
	if got := financeOK(t, f.s, "GET", f.root+"/recordings?occurrenceId="+old, nil, f.ownerC)["recordings"].([]any); len(got) != 50 || got[0].(map[string]any)["meetingTitle"] != "Earlier meeting" {
		t.Fatalf("company history lost the occurrence: %+v", got)
	}
	if st, _, _ := req(t, f.s, "GET", roomPath+"&cursor=bad", nil, f.memberC); st != 422 {
		t.Fatalf("invalid cursor returned %d", st)
	}
}
