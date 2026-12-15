package platform

import (
	"net/http"
	"testing"
	"time"
)

func TestUnansweredCallsBecomeMissedAndJoinedCalleePreventsTimeout(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	s.opts.LiveKitURL = "http://127.0.0.1:1"
	s.opts.LiveKitAPIKey = "test"
	s.opts.LiveKitAPISecret = "01234567890123456789012345678901"
	conv := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	root := "/api/companies/" + cid
	makeCall := func(key string) string {
		return financeOK(t, s, "POST", root+"/conversations/"+conv+"/calls", map[string]any{"kind": "audio", "retryKey": key}, c)["id"].(string)
	}
	first := makeCall("missed")
	second := makeCall("answered")
	device := financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Callee"}, mc)["id"].(string)
	financeOK(t, s, "POST", root+"/calls/"+second+"/token", map[string]any{"deviceId": device}, mc)
	now := time.Now().UTC()
	s.db.Model(&CommunicationCallGrant{}).Where("call_id=?", second).Update("joined_at", now)
	if n, e := s.RunMissedCalls(t.Context(), now.Add(61*time.Second)); e != nil || n != 1 {
		t.Fatal(n, e)
	}
	var a, b CommunicationCall
	s.db.First(&a, "id=?", first)
	s.db.First(&b, "id=?", second)
	if a.State != "missed" || a.Version != 2 || b.State != "active" {
		t.Fatal(a.State, a.Version, b.State)
	}
	if n, e := s.RunMissedCalls(t.Context(), now.Add(62*time.Second)); e != nil || n != 0 {
		t.Fatal("duplicate missed outcome", n, e)
	}
	var jobs int64
	s.db.Model(&CommunicationCallJob{}).Where("call_id=? AND operation=?", first, "DeleteRoom").Count(&jobs)
	if jobs != 1 {
		t.Fatal("room cleanup not durable")
	}
}

// T007.04: call_missed is produced once, names its call and projects into the
// legacy history rows that native and web clients read (state missed, not answered).
func TestMissedCallEventProjectsIntoLegacyHistory(t *testing.T) {
	f := newCallFixture(t, "http://127.0.0.1:1", false)
	if n, e := f.s.RunMissedCalls(t.Context(), time.Now().UTC().Add(61*time.Second)); e != nil || n != 1 {
		t.Fatal(n, e)
	}
	var events []CommunicationEvent
	f.s.db.Where("conversation_id=? AND kind IN ?", f.conv, []string{"call_ended", "call_missed"}).Find(&events)
	if len(events) != 1 || events[0].Kind != "call_missed" || events[0].CallID != f.call {
		t.Fatalf("terminal events %+v", events)
	}
	var inbox int64
	f.s.RunCommunicationOutbox(t.Context(), 100)
	f.s.db.Model(&CommunicationInbox{}).Where("event_id=? AND user_id=?", events[0].ID, f.member).Count(&inbox)
	if inbox != 1 {
		t.Fatal("call_missed not delivered to the callee", inbox)
	}
	for _, viewer := range []*http.Cookie{f.ownerC, f.memberC} {
		history := financeOK(t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.conv+"/calls?history=1", nil, viewer)["calls"].([]any)
		row := history[0].(map[string]any)
		if len(history) != 1 || row["state"] != "missed" || row["answered"] != false || row["id"] != f.call {
			t.Fatalf("legacy history %v", history)
		}
	}
	if n, _ := f.s.RunCallOccupancy(t.Context(), time.Now().UTC().Add(2*time.Minute)); n != 0 || f.terminalEvents(t) != 1 {
		t.Fatal("missed call received a second terminal record")
	}
}
