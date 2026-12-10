package platform

import (
	"testing"
	"time"
)

func TestReportSnapshotCreationIsCappedPerHour(t *testing.T) {
	s, _ := testServer(t)
	c := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, c)
	uid := me(t, s, c)
	base := "/api/companies/" + cid
	for i := 0; i < reportSnapshotsPerHour; i++ {
		if e := s.db.Create(&HistoricalReportSnapshot{ID: newID("hs"), CompanyID: cid, RequesterID: uid, SchemaVersion: 1, MetricVersion: 1, RequestHash: newID("h"), Membership: map[string]HistoricalReportMetric{}, GeneratedAt: time.Now().UTC()}).Error; e != nil {
			t.Fatal(e)
		}
	}
	if st, b, _ := req(t, s, "POST", base+"/reports/history/snapshots", map[string]any{"retryKey": "over-cap", "request": historyRequest()}, c); st != 429 {
		t.Fatal("snapshot creation beyond the hourly cap must be refused", st, b)
	}
	s.db.Model(&HistoricalReportSnapshot{}).Where("requester_id=?", uid).Update("generated_at", time.Now().UTC().Add(-2*time.Hour))
	if st, b, _ := req(t, s, "POST", base+"/reports/history/snapshots", map[string]any{"retryKey": "after-window", "request": historyRequest()}, c); st >= 300 {
		t.Fatal("older snapshots do not count", st, b)
	}
}

func TestDirectMessageReopensAfterReactivationWithoutOldHistory(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	root := "/api/companies/" + cid
	id := newConversation(t, s, c, cid, []string{owner, uid}, "dm")
	if st, _, _ := req(t, s, "POST", root+"/conversations/"+id+"/messages", map[string]any{"clientMessageId": "before", "body": "Before you left"}, mc); st != 200 && st != 201 {
		t.Fatal("first message", st)
	}
	for _, active := range []bool{false, true} {
		if st, _, w := req(t, s, "PATCH", root+"/people/"+uid, map[string]any{"active": active}, c); st != 200 {
			t.Fatal(st, w.Body.String())
		}
	}
	mc = login(t, s, "member@example.com")
	// Either side opening the DM finds the same conversation, reopened.
	if again := newConversation(t, s, mc, cid, []string{owner, uid}, "dm"); again != id {
		t.Fatal("reactivated member should get the same DM back", again, id)
	}
	if st, _, w := req(t, s, "POST", root+"/conversations/"+id+"/messages", map[string]any{"clientMessageId": "after", "body": "Back again"}, mc); st != 200 && st != 201 {
		t.Fatal("reactivated member must be able to post", st, w.Body.String())
	}
	if st, _, w := req(t, s, "POST", root+"/conversations/"+id+"/messages", map[string]any{"clientMessageId": "reply", "body": "Welcome back"}, c); st != 200 && st != 201 {
		t.Fatal("the other side must be able to reply", st, w.Body.String())
	}
	scope, e := conversationAccess(s.db, uid, cid, id)
	if e != nil || scope.HistoryFromSequence < 2 {
		t.Fatal("history before the departure must stay closed", scope.HistoryFromSequence, e)
	}
}

func TestPushBurstSendsOnlyTheNewestMessage(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	sender := &testPushSender{}
	s.opts.PushSender = sender
	financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Native", "pushProvider": "fcm", "pushToken": "opaque-device-token"}, mc)
	for _, k := range []string{"one", "two", "three"} {
		sendMessage(t, s, c, cid, id, k, "Message "+k)
	}
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	if n, e := s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil || n != 1 {
		t.Fatal("a burst should produce one push", n, e)
	}
	var newest CommunicationEvent
	s.db.Where("conversation_id=?", id).Order("sequence DESC").First(&newest)
	if len(sender.Hints) != 1 || sender.Hints[0].EventID != newest.ID {
		t.Fatal("the push must be about the newest event", sender.Hints, newest.ID)
	}
	if n, _ := s.RunCommunicationPush(t.Context(), time.Now().UTC()); n != 0 {
		t.Fatal("older events must not be pushed afterwards", n)
	}
}

func TestLeadersCannotChangePeersOfEqualRank(t *testing.T) {
	s, _ := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, founder)
	base := "/api/companies/" + cid
	ids := map[string]string{}
	for _, email := range []string{"admin.one@example.com", "admin.two@example.com"} {
		if st, b, _ := req(t, s, "POST", base+"/people", map[string]any{"name": email, "email": email, "password": strongPassword, "role": "admin", "departmentId": "", "capacityHours": 40}, founder); st != 200 && st != 201 {
			t.Fatal(st, b)
		}
		var u User
		s.db.First(&u, "email=?", email)
		ids[email] = u.ID
	}
	admin := login(t, s, "admin.one@example.com")
	other := ids["admin.two@example.com"]
	if st, _, _ := req(t, s, "PATCH", base+"/people/"+other, map[string]any{"role": "member"}, admin); st != 403 {
		t.Fatal("an admin must not demote another admin", st)
	}
	if st, _, _ := req(t, s, "PATCH", base+"/people/"+other, map[string]any{"active": false}, admin); st != 403 {
		t.Fatal("an admin must not deactivate another admin", st)
	}
	if st, b, _ := req(t, s, "PATCH", base+"/people/"+other, map[string]any{"title": "Operations lead"}, admin); st != 200 {
		t.Fatal("other fields of a peer stay editable", st, b)
	}
	if st, b, _ := req(t, s, "PATCH", base+"/people/"+other, map[string]any{"role": "member"}, founder); st != 200 {
		t.Fatal("a founder can still change an admin", st, b)
	}
}
