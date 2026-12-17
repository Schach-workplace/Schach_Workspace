package platform

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T052 integration into the Connect 2.0 line (T034, T037, T044, T045, T050,
// T051). See docs/connect-2.0/handoff/reports/integration-t052-report.md.

// externalGuestMessages lists what the guest reads, by body.
func externalGuestMessages(t *testing.T, s *Server, c *http.Cookie) map[string]map[string]any {
	t.Helper()
	out := map[string]map[string]any{}
	for _, raw := range asList(financeOK(t, s, "GET", "/api/external/messages", nil, c)["messages"]) {
		m := raw.(map[string]any)
		out[m["body"].(string)] = m
	}
	return out
}

// inviteAndAccept makes an external guest of room as the company's leader c.
func inviteAndAccept(t *testing.T, s *Server, root, room string, c *http.Cookie, name string) (*http.Cookie, string) {
	t.Helper()
	b := financeOK(t, s, "POST", root+"/conversations/"+room+"/external-guests", map[string]any{"name": name, "organization": "Vendor Ltd", "expiresInDays": 30}, c)
	st, _, w := req(t, s, "POST", "/api/external/accept", map[string]any{"token": b["token"], "accept": true, "noticeVersion": 1}, nil)
	if st != 200 {
		t.Fatalf("accept %d %s", st, w.Body.String())
	}
	for _, cookie := range w.Result().Cookies() {
		if cookie.Name == externalCookieName {
			return cookie, b["guest"].(map[string]any)["id"].(string)
		}
	}
	t.Fatal("no external cookie")
	return nil, ""
}

func noticeKind(t *testing.T, s *Server, messageID string) string {
	t.Helper()
	var rows []ConnectMessageNotice
	if e := s.db.Where("message_id=?", messageID).Find(&rows).Error; e != nil {
		t.Fatal(e)
	}
	if len(rows) == 0 {
		return ""
	}
	return rows[0].Kind
}

// T034: huddle and voice room notices are server notices, hidden from an
// external guest; replies in their threads stay, without the hidden parent.
// A member's message that copies a notice's client id is not hidden.
func TestExternalGuestsDoNotReadHuddleOrVoiceRoomNotices(t *testing.T) {
	f := newHuddleFixture(t, "channel")
	f.s.opts.ExternalChannelsApproved = true
	financeOK(t, f.s, "PUT", f.root+"/connect/v2/features/external_channels", map[string]any{"enabled": true}, f.aliceC)
	guestC, _ := inviteAndAccept(t, f.s, f.root, f.conv, f.aliceC, "Vera Vendor")

	st, b := f.start(t, f.aliceC, map[string]any{"startThread": true})
	if st != 200 {
		t.Fatalf("huddle %d %v", st, b)
	}
	huddle := f.load(t, b["call"].(map[string]any)["id"].(string))
	if huddle.ThreadRootID == "" || noticeKind(t, f.s, huddle.ThreadRootID) != noticeHuddle {
		t.Fatalf("huddle notice not marked: %+v", huddle)
	}
	room := financeOK(t, f.s, "POST", f.roomPath(), map[string]any{"name": "Standup", "kind": "audio"}, f.aliceC)
	var voice CommunicationVoiceRoom
	if e := f.s.db.First(&voice, "company_id=? AND conversation_id=?", f.cid, f.conv).Error; e != nil || voice.ThreadRootID == "" {
		t.Fatalf("voice room %v %v %+v", room, e, voice)
	}
	if noticeKind(t, f.s, voice.ThreadRootID) != noticeVoiceRoom {
		t.Fatal("voice room notice not marked")
	}
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/messages", map[string]any{"clientMessageId": "reply-1", "body": "Thread reply", "replyToId": huddle.ThreadRootID, "mentionIds": []string{}, "mediaIds": []string{}}, f.bobC)
	forged := sendMessage(t, f.s, f.bobC, f.cid, f.conv, "recording:rec_forged", "Ordinary words")["id"].(string)
	if noticeKind(t, f.s, forged) != "" {
		t.Fatal("a client id made a member's message a notice")
	}

	seen := externalGuestMessages(t, f.s, guestC)
	for body := range seen {
		if strings.Contains(body, "huddle") || strings.Contains(body, "Voice room") {
			t.Errorf("guest reads a notice: %q", body)
		}
	}
	reply, ok := seen["Thread reply"]
	if !ok || seen["Ordinary words"] == nil {
		t.Fatalf("guest misses member messages: %v", seen)
	}
	if reply["replyToId"] != nil {
		t.Errorf("reply names the hidden notice: %v", reply)
	}
	// Members still read the notices.
	var count int64
	f.s.db.Model(&Message{}).Where("id IN ?", []string{huddle.ThreadRootID, voice.ThreadRootID}).Count(&count)
	if count != 2 {
		t.Fatal("notices missing for members")
	}
}

// T044 and T045: recording notices, recording outcomes and caption notices
// are marked in the commit that posts them.
func TestRecordingAndCaptionNoticesAreMarked(t *testing.T) {
	f := newCaptionFixture(t)
	rec := f.start()
	stored := f.rec(rec["id"].(string))
	if noticeKind(t, f.s, stored.NoticeMessageID) != noticeRecording {
		t.Fatal("recording notice not marked")
	}
	if e := f.s.db.Transaction(func(tx *gorm.DB) error {
		return f.s.tellRoom(tx, stored, "recording-discarded", recordingDiscardedBody)
	}); e != nil {
		t.Fatal(e)
	}
	var outcome Message
	if e := f.s.db.First(&outcome, "conversation_id=? AND body=?", f.room, recordingDiscardedBody).Error; e != nil {
		t.Fatal(e)
	}
	if noticeKind(t, f.s, outcome.ID) != noticeRecordingOutcome {
		t.Fatal("recording outcome not marked")
	}
	// Captions refuse while a recording runs; end it first.
	f.s.db.Model(&ConnectCallRecording{}).Where("id=?", stored.ID).Update("state", "discarded")
	id := f.startCaptions()
	if noticeKind(t, f.s, f.session(id).NoticeMessageID) != noticeCaptions {
		t.Fatal("caption notice not marked")
	}
}

// The socket of an external guest is not woken by a server notice.
func TestExternalSocketIgnoresNotices(t *testing.T) {
	f := newExternalFixture(t)
	head := func() int64 {
		var c Conversation
		f.s.db.First(&c, "id=?", f.channel)
		return c.NextEvent
	}
	socket := func() *externalSocket {
		return &externalSocket{conversation: f.channel, after: head(), changed: make(chan struct{}, 1), ended: make(chan struct{})}
	}
	k := socket()
	if e := f.s.db.Transaction(func(tx *gorm.DB) error {
		a, e := conversationAccess(tx, f.owner, f.cid, f.channel)
		if e != nil {
			return e
		}
		m, e := postRoomMessage(tx, a, "huddle:test", "Started a huddle.")
		if e != nil {
			return e
		}
		return markNotice(tx, f.cid, m.ID, noticeHuddle)
	}); e != nil {
		t.Fatal(e)
	}
	f.s.hintExternalSockets(t.Context(), f.channel, head(), []*externalSocket{k})
	select {
	case <-k.changed:
		t.Fatal("a notice woke the guest's socket")
	default:
	}
	k = socket()
	sendMessage(t, f.s, f.ownerC, f.cid, f.channel, "plain", "Plain words")
	f.s.hintExternalSockets(t.Context(), f.channel, head(), []*externalSocket{k})
	select {
	case <-k.changed:
	default:
		t.Fatal("an ordinary message did not wake the socket")
	}
}

// T044/T045: an external guest is never recorded or captioned. No call route
// serves its credential, and a call grant held by one (which no route can
// give) keeps recording and captions from starting.
func TestExternalGuestsAreNeverRecordedOrCaptioned(t *testing.T) {
	f := newCaptionFixture(t)
	f.s.opts.ExternalChannelsApproved = true
	cookie := &http.Cookie{Name: externalCookieName, Value: externalSessionPrefix + "anything"}
	for _, p := range [][2]string{
		{"POST", f.root + "/calls/" + f.call + "/token"},
		{"POST", f.root + "/calls/" + f.call + "/answer"},
		{"POST", f.root + "/calls/" + f.call + "/recording"},
		{"POST", f.root + "/calls/" + f.call + "/recording/consent"},
		{"POST", f.root + "/calls/" + f.call + "/captions"},
		{"GET", f.root + "/calls/" + f.call + "/captions"},
		{"GET", f.root + "/conversations/" + f.room + "/transcripts"},
		{"GET", f.root + "/conversations/" + f.room + "/recordings"},
	} {
		if st, b, _ := req(t, f.s, p[0], p[1], map[string]any{}, cookie); st != 401 || errorCode(b) != "external_not_allowed" {
			t.Errorf("%s %s with an external credential: %d %v", p[0], p[1], st, b)
		}
	}
	grant := CommunicationCallGrant{ID: newID("grant"), CompanyID: f.cid, ConversationID: f.room, CallID: f.call, UserID: externalGuestPrefix + "intruder", CheckedAt: time.Now().UTC()}
	if e := f.s.db.Create(&grant).Error; e != nil {
		// PostgreSQL's foreign keys (device, membership) already refuse a
		// call grant for an id that is no member's; the refusal below is
		// checked where such a row can exist (SQLite).
		if f.s.db.Dialector.Name() == "postgres" && strings.Contains(e.Error(), "foreign key") {
			f.start()
			return
		}
		t.Fatal(e)
	}
	if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "x1"}, f.ownerC); st != 409 {
		t.Fatalf("recording with an external guest in the call: %d %v", st, b)
	}
	if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/captions", map[string]any{"retryKey": "x2"}, f.ownerC); st != 409 {
		t.Fatalf("captions with an external guest in the call: %d %v", st, b)
	}
	f.s.db.Delete(&grant)
	f.start()
}

// T037 and T052: each guest credential is refused on the other's routes.
func TestMeetingAndExternalCredentialsAreSeparate(t *testing.T) {
	f := newExternalFixture(t)
	meeting := []func(*http.Request){
		func(r *http.Request) {
			r.AddCookie(&http.Cookie{Name: guestCookieName, Value: guestSessionPrefix + "x"})
		},
		func(r *http.Request) { r.Header.Set("Authorization", "Guest "+guestSessionPrefix+"x") },
	}
	external := []func(*http.Request){
		func(r *http.Request) {
			r.AddCookie(&http.Cookie{Name: externalCookieName, Value: externalSessionPrefix + "x"})
		},
		func(r *http.Request) { r.Header.Set("Authorization", "External "+externalSessionPrefix+"x") },
	}
	probe := func(method, path string, apply func(*http.Request)) (int, string) {
		body := "{}"
		if method == "GET" {
			body = ""
		}
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		apply(r)
		w := httptest.NewRecorder()
		f.s.ServeHTTP(w, r)
		var b map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &b)
		return w.Code, errorCode(b)
	}
	meetingRoutes, externalRoutes := 0, 0
	for _, rt := range f.s.routeTable {
		method, path, _ := strings.Cut(rt.pattern, " ")
		path = strings.NewReplacer("{mid}", "m1", "{gid}", "g1", "{oid}", "o1", "{call}", "c1", "{path...}", "x").Replace(path)
		switch {
		case rt.guest && rt.external:
			t.Fatalf("%s carries both markers", rt.pattern)
		case rt.external:
			externalRoutes++
			for _, apply := range meeting {
				if st, code := probe(method, path, apply); st != 401 || code != "guest_not_allowed" {
					t.Errorf("meeting guest at %s: %d %s", rt.pattern, st, code)
				}
			}
		case rt.guest:
			meetingRoutes++
			for _, apply := range external {
				if st, code := probe(method, path, apply); st != 401 || code != "external_not_allowed" {
					t.Errorf("external guest at %s: %d %s", rt.pattern, st, code)
				}
			}
		}
	}
	if meetingRoutes < 5 || externalRoutes != len(externalRouteAllowList) {
		t.Fatalf("routes: %d meeting guest, %d external", meetingRoutes, externalRoutes)
	}
	// A real external session still works on its own surface.
	guestC, _ := f.join("Vera Vendor", nil)
	if st, _, _ := req(t, f.s, "GET", "/api/external/session", nil, guestC); st != 200 {
		t.Fatal("external session", st)
	}
}

// T050: an external guest's message never starts a company workflow, and an
// automated message is shown to a guest as automated, without the workflow.
func TestExternalGuestsAndWorkflows(t *testing.T) {
	f := newExternalFixture(t)
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i + 1)
	}
	f.s.opts.MFAEncryptionKey = key
	financeOK(t, f.s, "PUT", f.root+"/connect/v2/features/workflow_automation", map[string]any{"enabled": true}, f.ownerC)
	sa := financeOK(t, f.s, "POST", f.root+"/connect/v2/automation/service-accounts", map[string]any{"name": "Ops bot", "roomIds": []string{f.channel}, "actions": []string{"message.post"}}, f.ownerC)["serviceAccount"].(map[string]any)["id"].(string)
	wf := financeOK(t, f.s, "POST", f.root+"/conversations/"+f.channel+"/automation/workflows", map[string]any{"name": "Zircon Secret Flow", "serviceAccountId": sa, "trigger": "message.posted", "triggerConfig": map[string]any{"keyword": "deploy"}, "actions": postAction("Change noted")}, f.ownerC)["workflow"].(map[string]any)["id"].(string)
	guestC, _ := f.join("Vera Vendor", nil)
	runAll := func() {
		now := time.Now().UTC()
		for range 10 {
			if _, e := f.s.RunWorkflowTriggers(t.Context(), now, 100); e != nil {
				t.Fatal(e)
			}
			n, e := f.s.RunWorkflowRuns(t.Context(), now, 100)
			if e != nil {
				t.Fatal(e)
			}
			if n == 0 {
				return
			}
		}
	}
	runs := func() int64 {
		return countRows(t, f.s.db, &ConnectWorkflowRun{}, "company_id=? AND workflow_id=?", f.cid, wf)
	}
	f.send(guestC, "g-deploy", "please deploy now", nil)
	runAll()
	if n := runs(); n != 0 {
		t.Fatalf("a guest's message started %d runs", n)
	}
	sendMessage(t, f.s, f.memberC, f.cid, f.channel, "m-deploy", "deploy please")
	runAll()
	if n := runs(); n != 1 {
		t.Fatalf("a member's message started %d runs", n)
	}
	_, _, w := req(t, f.s, "GET", "/api/external/messages", nil, guestC)
	if strings.Contains(w.Body.String(), "Zircon") || strings.Contains(w.Body.String(), wf) {
		t.Fatal("the guest learns the workflow")
	}
	seen := externalGuestMessages(t, f.s, guestC)
	if seen["Change noted"]["automated"] != true {
		t.Fatalf("automated message not labelled: %v", seen["Change noted"])
	}
	if seen["deploy please"]["automated"] != nil || seen["please deploy now"]["automated"] != nil {
		t.Fatal("a person's message is labelled automated")
	}
}

// T051: the real company policy, not a stand-in, governs external guests.
func TestExternalGuestsFollowTheCompanyPolicy(t *testing.T) {
	f := newExternalFixture(t)
	guestC, active := f.join("Active Guest", nil)
	token, _ := f.invite("Early Guest", nil)
	policy := func(version int, body map[string]any) {
		t.Helper()
		body["expectedVersion"] = version
		financeOK(t, f.s, "PATCH", f.root+"/connect/v2/policy", body, f.ownerC)
	}
	// Links may live 5 minutes: an invitation made an hour ago is past it.
	f.s.db.Model(&ConnectExternalGuest{}).Where("state=?", externalInvited).Update("created_at", time.Now().UTC().Add(-time.Hour))
	policy(0, map[string]any{"guestLinkMaxMinutes": 5})
	if st, _, _ := req(t, f.s, "POST", "/api/external/invitation", map[string]any{"token": token}, nil); st != 404 {
		t.Fatalf("invitation past the policy's link lifetime %d", st)
	}
	if st, _, _ := req(t, f.s, "GET", "/api/external/session", nil, guestC); st != 200 {
		t.Fatalf("link lifetime ended an accepted guest: %d", st)
	}
	policy(1, map[string]any{"guestsAllowed": false})
	if st, b, _ := req(t, f.s, "POST", f.guestsPath(), map[string]any{"name": "N", "organization": "O"}, f.adminC); st != 403 || errorCode(b) != "guests_not_allowed" {
		t.Fatalf("invite against the policy %d %v", st, b)
	}
	if st, _, _ := req(t, f.s, "GET", "/api/external/session", nil, guestC); st != 401 {
		t.Fatalf("session against the policy %d", st)
	}
	if g := f.row(active); g.State != externalEnded || g.EndReason != "guests_not_allowed" {
		t.Fatalf("grant against the policy %+v", g)
	}
}

// T051: a guest's posted messages are company records under the channel's
// retention, and holds keep them like any other message.
func TestExternalGuestMessagesFollowRetentionHolds(t *testing.T) {
	f := newExternalFixture(t)
	guestC, id := f.join("Vera Vendor", nil)
	m := f.send(guestC, "held", "Guest words on hold", nil)["id"].(string)
	f.revoke(id)
	f.s.db.Model(&Message{}).Where("id=?", m).UpdateColumn("created_at", time.Now().UTC().AddDate(0, 0, -4000).Format(time.RFC3339Nano))
	purged := func() bool {
		var row Message
		f.s.db.First(&row, "id=?", m)
		return row.ContentPurged
	}
	hold := holdOn(t, f.s, f.cid, f.channel, "messages", "")
	if _, e := runRetentionKinds(t, f.s, time.Now(), "messages"); e != nil {
		t.Fatal(e)
	}
	if purged() {
		t.Fatal("a hold did not keep a guest's message")
	}
	releaseHold(t, f.s, hold)
	if _, e := runRetentionKinds(t, f.s, time.Now(), "messages"); e != nil {
		t.Fatal(e)
	}
	if !purged() {
		t.Fatal("a guest's message outlived the retention")
	}
}
