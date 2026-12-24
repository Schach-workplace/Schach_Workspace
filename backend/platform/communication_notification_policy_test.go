package platform

import (
	"context"
	"net/http"
	"testing"
	"time"
)

// T026.01: every cell of the policy table, and fail-closed defaults.
func TestNotificationPolicyTable(t *testing.T) {
	type cell struct{ push, badge, center bool }
	want := map[string]map[string]cell{
		reasonMention:           {notifyAll: {true, true, true}, notifyImplicit: {true, true, true}, notifyMentions: {true, true, true}, notifyMute: {true, true, true}},
		reasonMentionAll:        {notifyAll: {true, true, true}, notifyImplicit: {true, true, true}, notifyMentions: {true, true, true}, notifyMute: {}},
		reasonThread:            {notifyAll: {true, true, true}, notifyImplicit: {true, true, true}, notifyMentions: {true, true, true}, notifyMute: {}},
		reasonDirect:            {notifyAll: {true, true, true}, notifyImplicit: {true, true, true}, notifyMentions: {}, notifyMute: {}},
		reasonMessage:           {notifyAll: {true, true, false}, notifyImplicit: {true, false, false}, notifyMentions: {}, notifyMute: {}},
		reasonCall:              {notifyAll: {true, false, true}, notifyImplicit: {true, false, true}, notifyMentions: {true, false, true}, notifyMute: {}},
		reasonCallMissed:        {notifyAll: {true, false, true}, notifyImplicit: {true, false, true}, notifyMentions: {true, false, true}, notifyMute: {}},
		reasonActivity:          {notifyAll: {}, notifyImplicit: {}, notifyMentions: {}, notifyMute: {}},
		reasonMeetingInvitation: {notifyAll: {true, true, true}, notifyImplicit: {true, true, true}, notifyMentions: {true, true, true}, notifyMute: {true, true, true}},
	}
	for reason, levels := range want {
		for level, c := range levels {
			got := decideNotification(level, reason)
			if got.Push != c.push || got.Badge != c.badge || got.Center != c.center {
				t.Errorf("%s/%s = %+v, want %+v", reason, level, got, c)
			}
		}
	}
	if d := decideNotification("loud", reasonMention); d != notifyNothing {
		t.Fatal("unknown level must notify nothing", d)
	}
	if d := decideNotification(notifyAll, "unknown"); d != notifyNothing {
		t.Fatal("unknown reason must notify nothing", d)
	}
	if stricterNotifyLevel(notifyImplicit, notifyMentions) != notifyMentions || stricterNotifyLevel(notifyAll, notifyImplicit) != notifyImplicit || !storableNotifyLevel(notifyMute) || storableNotifyLevel(notifyImplicit) ||
		stricterNotifyLevel(notifyAll, notifyMentions) != notifyMentions || stricterNotifyLevel(notifyMute, notifyMentions) != notifyMute || stricterNotifyLevel("x", notifyAll) != notifyMute {
		t.Fatal("stricter level")
	}
	m := Message{MentionIDs: []string{"u1"}, MentionAll: true, ReplyToID: "root"}
	if classifyMessage(m, "u1", true, true) != reasonMention || classifyMessage(m, "u2", true, true) != reasonMentionAll {
		t.Fatal("mention precedence")
	}
	m.MentionAll = false
	if classifyMessage(m, "u2", true, true) != reasonThread || classifyMessage(m, "u2", true, false) != reasonDirect || classifyMessage(m, "u2", false, false) != reasonMessage {
		t.Fatal("thread/direct/message precedence")
	}
	now := time.Now().UTC()
	if (CommunicationNotificationSetting{DND: true}).dndActive(now) != true ||
		(CommunicationNotificationSetting{DND: true, DNDUntil: now.Add(-time.Minute).Format(time.RFC3339)}).dndActive(now) ||
		!(CommunicationNotificationSetting{DND: true, DNDUntil: "garbage"}).dndActive(now) ||
		(CommunicationNotificationSetting{DNDUntil: now.Add(time.Hour).Format(time.RFC3339)}).dndActive(now) {
		t.Fatal("dnd activity")
	}
}

type notifyFixture struct {
	t                 *testing.T
	s                 *Server
	owner, member     *http.Cookie
	cid, room         string
	ownerID, memberID string
	sender            *testPushSender
	device            string
}

func newNotifyFixture(t *testing.T) *notifyFixture {
	s, c, cid, ownerID, memberID, mc := conversationFixture(t)
	f := &notifyFixture{t: t, s: s, owner: c, member: mc, cid: cid, ownerID: ownerID, memberID: memberID, sender: &testPushSender{}}
	f.room = newConversation(t, s, c, cid, []string{ownerID, memberID}, "group")
	s.opts.PushSender = f.sender
	f.device = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Policy device", "pushProvider": "fcm", "pushToken": "policy-token"}, mc)["id"].(string)
	return f
}

func (f *notifyFixture) post(body map[string]any) string {
	f.t.Helper()
	return financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.room+"/messages", body, f.owner)["message"].(map[string]any)["id"].(string)
}

// deliver runs the outbox and push workers and returns the hints sent now.
func (f *notifyFixture) deliver() []PushHint {
	f.t.Helper()
	before := len(f.sender.Hints)
	if _, e := f.s.RunCommunicationOutbox(f.t.Context(), 100); e != nil {
		f.t.Fatal(e)
	}
	if _, e := f.s.RunCommunicationPush(f.t.Context(), time.Now().UTC()); e != nil {
		f.t.Fatal(e)
	}
	return append([]PushHint(nil), f.sender.Hints[before:]...)
}

func (f *notifyFixture) level(level string) {
	f.t.Helper()
	financeOK(f.t, f.s, "PUT", "/api/companies/"+f.cid+"/conversations/"+f.room+"/notifications", map[string]any{"level": level}, f.member)
}

func (f *notifyFixture) outcome(messageID string) CommunicationPush {
	f.t.Helper()
	var event CommunicationEvent
	if e := f.s.db.First(&event, "company_id=? AND message_id=? AND kind=?", f.cid, messageID, "message_created").Error; e != nil {
		f.t.Fatal(e)
	}
	var p CommunicationPush
	if e := f.s.db.First(&p, "event_id=? AND device_id=?", event.ID, f.device).Error; e != nil {
		f.t.Fatal(e)
	}
	return p
}

// QA-026-01 / E010: mention muted and unmuted users; room levels, followed
// threads and DND decide the push.
func TestNotificationPolicyDrivesPush(t *testing.T) {
	f := newNotifyFixture(t)
	// Default (room member): every message alerts.
	plain := f.post(map[string]any{"clientMessageId": "n1", "body": "ordinary private text"})
	if hints := f.deliver(); len(hints) != 1 || nativePushTitle(hints[0]) != "New chat message" || hints[0].Badge == nil || *hints[0].Badge != 1 {
		t.Fatalf("default level hints %+v", hints)
	}
	if p := f.outcome(plain); p.Outcome != pushOutcomeAccepted || p.AcceptedAt == nil || p.DisplayedAt != nil {
		t.Fatalf("accepted state %+v", p)
	}

	// Mute: ordinary and @all stay silent, a personal mention still alerts.
	f.level(notifyMute)
	quiet := f.post(map[string]any{"clientMessageId": "n2", "body": "muted text"})
	if hints := f.deliver(); len(hints) != 0 {
		t.Fatalf("muted ordinary push %+v", hints)
	}
	if p := f.outcome(quiet); p.Outcome != pushOutcomePolicy || p.AcceptedAt != nil {
		t.Fatalf("muted outcome %+v", p)
	}
	f.post(map[string]any{"clientMessageId": "n3", "body": "everyone", "mentionAll": true})
	if hints := f.deliver(); len(hints) != 0 {
		t.Fatalf("muted @all push %+v", hints)
	}
	f.post(map[string]any{"clientMessageId": "n4", "body": "@member", "mentionIds": []string{f.memberID}})
	if hints := f.deliver(); len(hints) != 1 || nativePushTitle(hints[0]) != "Mentioned in chat" {
		t.Fatalf("muted personal mention %+v", hints)
	}

	// Mentions only: @all and followed thread replies alert, others do not.
	f.level(notifyMentions)
	f.post(map[string]any{"clientMessageId": "n5", "body": "plain again"})
	if hints := f.deliver(); len(hints) != 0 {
		t.Fatalf("mentions-level ordinary push %+v", hints)
	}
	// Group-wide mentions are rate limited per room: age the earlier one.
	f.s.db.Model(&Message{}).Where("mention_all=?", true).Update("created_at", time.Now().UTC().Add(-time.Hour).Format(time.RFC3339Nano))
	f.post(map[string]any{"clientMessageId": "n6", "body": "all hands", "mentionAll": true})
	if hints := f.deliver(); len(hints) != 1 || nativePushTitle(hints[0]) != "Mentioned in chat" {
		t.Fatalf("mentions-level @all %+v", hints)
	}
	followedRoot := financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.room+"/messages", map[string]any{"clientMessageId": "root-member", "body": "member root"}, f.member)["message"].(map[string]any)["id"].(string)
	otherRoot := f.post(map[string]any{"clientMessageId": "root-owner", "body": "owner root"})
	f.deliver()
	f.post(map[string]any{"clientMessageId": "r1", "body": "reply to member", "replyToId": followedRoot})
	if hints := f.deliver(); len(hints) != 1 || nativePushTitle(hints[0]) != "New reply in a thread you follow" {
		t.Fatalf("followed thread reply %+v", hints)
	}
	f.post(map[string]any{"clientMessageId": "r2", "body": "reply elsewhere", "replyToId": otherRoot})
	if hints := f.deliver(); len(hints) != 0 {
		t.Fatalf("unfollowed thread reply %+v", hints)
	}

	// DND silences even a personal mention; the inbox row remains.
	f.level("default")
	financeOK(t, f.s, "PUT", "/api/companies/"+f.cid+"/communication/notifications/dnd", map[string]any{"enabled": true}, f.member)
	dnd := f.post(map[string]any{"clientMessageId": "n7", "body": "@member while dnd", "mentionIds": []string{f.memberID}})
	if hints := f.deliver(); len(hints) != 0 {
		t.Fatalf("dnd push %+v", hints)
	}
	if p := f.outcome(dnd); p.Outcome != pushOutcomeDND {
		t.Fatalf("dnd outcome %q", p.Outcome)
	}
	until := time.Now().UTC().Add(time.Hour).Format(time.RFC3339)
	got := financeOK(t, f.s, "PUT", "/api/companies/"+f.cid+"/communication/notifications/dnd", map[string]any{"enabled": true, "until": until}, f.member)["dnd"].(map[string]any)
	if got["active"] != true || got["until"] != until {
		t.Fatalf("timed dnd %v", got)
	}
	if st, _, _ := req(t, f.s, "PUT", "/api/companies/"+f.cid+"/communication/notifications/dnd", map[string]any{"enabled": true, "until": "2000-01-01T00:00:00Z"}, f.member); st != 422 {
		t.Fatal("past dnd end accepted", st)
	}
	financeOK(t, f.s, "PUT", "/api/companies/"+f.cid+"/communication/notifications/dnd", map[string]any{"enabled": false}, f.member)
	f.post(map[string]any{"clientMessageId": "n8", "body": "after dnd"})
	if hints := f.deliver(); len(hints) != 1 {
		t.Fatalf("push after dnd %+v", hints)
	}

	// The device-level mentions-only preference narrows the room level.
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/devices/"+f.device+"/preferences", map[string]any{"mentionsOnly": true, "timezone": "UTC"}, f.member)
	f.post(map[string]any{"clientMessageId": "n9", "body": "device says mentions only"})
	if hints := f.deliver(); len(hints) != 0 {
		t.Fatalf("device mentions-only push %+v", hints)
	}
	for _, hint := range f.sender.Hints {
		if hint.CompanyID != f.cid || hint.ConversationID != f.room {
			t.Fatalf("hint scope %+v", hint)
		}
	}
}

// U-NOTIF-02: a reaction, a pin and an edit never alert, and they do not take
// the place of a message that does.
func TestRoomActivityNeverAlerts(t *testing.T) {
	f := newNotifyFixture(t)
	room := "/api/companies/" + f.cid + "/conversations/" + f.room + "/messages/"
	first := f.post(map[string]any{"clientMessageId": "a1", "body": "first"})
	if hints := f.deliver(); len(hints) != 1 {
		t.Fatalf("message %+v", hints)
	}
	activity := func(id string) {
		t.Helper()
		financeOK(t, f.s, "POST", room+id+"/reactions", map[string]any{"emoji": communicationReactionEmoji[0], "active": true}, f.owner)
		financeOK(t, f.s, "POST", room+id+"/pin", map[string]any{"pinned": true, "expectedRevision": 1}, f.owner)
		financeOK(t, f.s, "PATCH", room+id, map[string]any{"expectedRevision": 1, "body": "edited"}, f.owner)
	}
	activity(first)
	if hints := f.deliver(); len(hints) != 0 {
		t.Fatalf("activity alerted %+v", hints)
	}
	second := f.post(map[string]any{"clientMessageId": "a2", "body": "second"})
	activity(second)
	if hints := f.deliver(); len(hints) != 1 || nativePushTitle(hints[0]) != "New chat message" {
		t.Fatalf("message before activity %+v", hints)
	}
	if p := f.outcome(second); p.Outcome != pushOutcomeAccepted {
		t.Fatalf("outcome %q", p.Outcome)
	}
}

// U-NOTIF-02: without alerts for mentions the ordinary messages still alert,
// also when a mention comes in the same moment.
func TestMentionsSwitchStopsOnlyMentions(t *testing.T) {
	f := newNotifyFixture(t)
	path := "/api/companies/" + f.cid + "/devices/" + f.device + "/preferences"
	financeOK(t, f.s, "POST", path, map[string]any{"mentions": false}, f.member)
	mention := f.post(map[string]any{"clientMessageId": "s1", "body": "@member", "mentionIds": []string{f.memberID}})
	if hints := f.deliver(); len(hints) != 0 {
		t.Fatalf("mention %+v", hints)
	}
	if p := f.outcome(mention); p.Outcome != pushOutcomePolicy {
		t.Fatalf("outcome %q", p.Outcome)
	}
	plain := f.post(map[string]any{"clientMessageId": "s2", "body": "plain"})
	f.post(map[string]any{"clientMessageId": "s3", "body": "@member", "mentionIds": []string{f.memberID}})
	if hints := f.deliver(); len(hints) != 1 || nativePushTitle(hints[0]) != "New chat message" {
		t.Fatalf("plain message %+v", hints)
	}
	if p := f.outcome(plain); p.Outcome != pushOutcomeAccepted {
		t.Fatalf("outcome %q", p.Outcome)
	}
	// The other switches do not touch the chat.
	financeOK(t, f.s, "POST", path, map[string]any{"mentions": true, "calls": false, "meetings": false, "work": false}, f.member)
	f.post(map[string]any{"clientMessageId": "s4", "body": "@member", "mentionIds": []string{f.memberID}})
	if hints := f.deliver(); len(hints) != 1 || nativePushTitle(hints[0]) != "Mentioned in chat" {
		t.Fatalf("mention switched on %+v", hints)
	}
}

// U-NOTIF-02: with calls off neither the iPhone nor the Android phone rings,
// and both still hear of the missed call.
func TestCallsSwitchStopsTheRingButNotTheMissedCall(t *testing.T) {
	f := newVoIPFixture(t, "dm")
	if e := f.s.db.Model(&CommunicationDevice{}).Where("id=?", f.phone).Updates(map[string]any{"push_provider": "fcm", "push_token": "bob-android-push"}).Error; e != nil {
		t.Fatal(e)
	}
	financeOK(t, f.s, "POST", f.root+"/devices/"+f.ios+"/preferences", map[string]any{"calls": false}, f.iosC)
	financeOK(t, f.s, "POST", f.root+"/devices/"+f.phone+"/preferences", map[string]any{"calls": false}, f.phoneC)
	deliver := func() {
		t.Helper()
		if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
			t.Fatal(e)
		}
		if _, e := f.s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil {
			t.Fatal(e)
		}
	}
	deliver()
	f.run(t, time.Now())
	if row := f.row(t); len(f.voip.pushes(f.ios)) != 0 || row.RingOutcome != voipOutcomePolicy {
		t.Fatalf("iPhone ring %+v", row)
	}
	for _, device := range []string{f.ios, f.phone} {
		if hints := f.push.hints(device); len(hints) != 0 {
			t.Fatalf("ring alert %+v", hints)
		}
	}
	if _, e := f.s.RunMissedCalls(t.Context(), time.Now().UTC().Add(2*time.Minute)); e != nil {
		t.Fatal(e)
	}
	deliver()
	for _, device := range []string{f.ios, f.phone} {
		if hints := f.push.hints(device); len(hints) != 1 || nativePushTitle(hints[0]) != "Missed Workspace call" {
			t.Fatalf("missed call %+v", hints)
		}
	}
}

// U-NOTIF-02 and U-NOTIF-03: a meeting invitation alerts the invited people
// once, not the organizer, and not a phone with meetings off.
func TestMeetingInvitationAlertAndSwitch(t *testing.T) {
	f := newMeetingFixture(t)
	push := &matrixPush{}
	f.s.opts.PushSender = push
	owner, alice, bob, peer := pushDevice(t, f.s, f.ownerC, "owner-token"), pushDevice(t, f.s, f.aliceC, "alice-token"), pushDevice(t, f.s, f.bobC, "bob-token"), pushDevice(t, f.s, f.peerC, "peer-token")
	financeOK(t, f.s, "POST", f.root+"/devices/"+bob+"/preferences", map[string]any{"meetings": false}, f.bobC)
	deliver := func() {
		t.Helper()
		if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
			t.Fatal(e)
		}
		if _, e := f.s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil {
			t.Fatal(e)
		}
	}
	f.create(f.ownerC, nil)
	deliver()
	deliver()
	if hints := push.hints(alice); len(hints) != 1 || hints[0].alertKind != "meeting_invitation" || hints[0].ConversationID != f.room {
		t.Fatalf("invited person %+v", hints)
	}
	for name, device := range map[string]string{"organizer": owner, "meetings off": bob, "not invited": peer} {
		if hints := push.hints(device); len(hints) != 0 {
			t.Fatalf("%s %+v", name, hints)
		}
	}
	sendMessage(t, f.s, f.ownerC, f.cid, f.room, "after-invitation", "A message")
	deliver()
	if hints := push.hints(bob); len(hints) != 1 || nativePushTitle(hints[0]) != "New chat message" {
		t.Fatalf("chat with meetings off %+v", hints)
	}
	// A cancelled meeting invites nobody any more.
	cancelled := f.create(f.ownerC, nil)
	financeOK(t, f.s, "POST", f.root+"/meetings/"+cancelled["id"].(string)+"/cancel", map[string]any{"expectedVersion": 1}, f.ownerC)
	before := len(push.hints(alice))
	deliver()
	if hints := push.hints(alice); len(hints) != before {
		t.Fatalf("cancelled meeting %+v", hints[before:])
	}
}

// Room levels are per user and per readable room; an outsider gets the uniform 404.
func TestRoomNotificationLevelAccess(t *testing.T) {
	f := newNotifyFixture(t)
	base := "/api/companies/" + f.cid + "/conversations/" + f.room + "/notifications"
	got := financeOK(t, f.s, "GET", base, nil, f.member)
	if got["level"] != notifyAll || got["explicit"] != false || got["default"] != notifyAll {
		t.Fatalf("default level %v", got)
	}
	f.level(notifyMute)
	if got = financeOK(t, f.s, "GET", base, nil, f.member); got["level"] != notifyMute || got["explicit"] != true {
		t.Fatalf("muted level %v", got)
	}
	if owner := financeOK(t, f.s, "GET", base, nil, f.owner); owner["level"] != notifyAll {
		t.Fatalf("another user's level leaked %v", owner)
	}
	if st, _, _ := req(t, f.s, "PUT", base, map[string]any{"level": "loud"}, f.member); st != 422 {
		t.Fatal("invalid level accepted", st)
	}
	addPerson(t, f.s, f.owner, f.cid, "outsider@example.com", "member")
	outsider := login(t, f.s, "outsider@example.com")
	for _, method := range []string{"GET", "PUT"} {
		st, b, _ := req(t, f.s, method, base, map[string]any{"level": notifyMute}, outsider)
		if st != 404 {
			t.Fatalf("outsider %s level: %d %v", method, st, b)
		}
	}
	settings := financeOK(t, f.s, "GET", "/api/companies/"+f.cid+"/communication/notifications/settings", nil, f.member)
	rooms := settings["rooms"].([]any)
	if len(rooms) != 1 || rooms[0].(map[string]any)["level"] != notifyMute {
		t.Fatalf("settings rooms %v", rooms)
	}
	// After leaving the room the rule is no longer listed.
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": conversationVersionOf(t, f.s, f.cid, f.room), "userId": f.memberID, "role": "member", "active": false}, f.owner)
	settings = financeOK(t, f.s, "GET", "/api/companies/"+f.cid+"/communication/notifications/settings", nil, f.member)
	if rooms := settings["rooms"].([]any); len(rooms) != 0 {
		t.Fatalf("rule for a room the caller left is listed: %v", rooms)
	}
}

func conversationVersionOf(t *testing.T, s *Server, cid, id string) int64 {
	t.Helper()
	var c Conversation
	if e := s.db.First(&c, "company_id=? AND id=?", cid, id).Error; e != nil {
		t.Fatal(e)
	}
	return c.Version
}

// Badge and center follow the same table; reading the room on one device
// clears the badge and marks center items read everywhere (E010 unread sync).
func TestNotificationBadgeCenterAndReadSync(t *testing.T) {
	f := newNotifyFixture(t)
	center := "/api/companies/" + f.cid + "/communication/notifications"
	f.post(map[string]any{"clientMessageId": "b1", "body": "one"})
	mention := f.post(map[string]any{"clientMessageId": "b2", "body": "@member", "mentionIds": []string{f.memberID}})
	f.deliver()
	got := financeOK(t, f.s, "GET", center, nil, f.member)
	summary := got["summary"].(map[string]any)
	if summary["badge"] != float64(2) || summary["mentions"] != float64(1) {
		t.Fatalf("summary %v", summary)
	}
	items := got["items"].([]any)
	if len(items) != 1 || items[0].(map[string]any)["reason"] != reasonMention || items[0].(map[string]any)["messageId"] != mention || items[0].(map[string]any)["read"] != false {
		t.Fatalf("center items %v", items)
	}
	for _, raw := range items {
		for _, field := range []string{"body", "text", "title"} {
			if _, present := raw.(map[string]any)[field]; present {
				t.Fatalf("center item carries content field %s", field)
			}
		}
	}
	// Mute: only the personal mention still counts.
	f.level(notifyMute)
	if s := financeOK(t, f.s, "GET", center+"/summary", nil, f.member); s["badge"] != float64(1) || s["mentions"] != float64(1) {
		t.Fatalf("muted summary %v", s)
	}
	// The sender's own messages never count for them.
	if s := financeOK(t, f.s, "GET", center+"/summary", nil, f.owner); s["badge"] != float64(0) {
		t.Fatalf("sender badge %v", s)
	}
	var c Conversation
	f.s.db.First(&c, "company_id=? AND id=?", f.cid, f.room)
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.room+"/read", map[string]any{"sequence": c.NextSequence}, f.member)
	got = financeOK(t, f.s, "GET", center, nil, f.member)
	if got["summary"].(map[string]any)["badge"] != float64(0) || got["items"].([]any)[0].(map[string]any)["read"] != true {
		t.Fatalf("after room read %v", got)
	}
	if marked := financeOK(t, f.s, "POST", center+"/read", map[string]any{"all": true}, f.member)["marked"]; marked == float64(0) {
		t.Fatal("mark all read marked nothing")
	}
	if st, _, _ := req(t, f.s, "POST", center+"/read", map[string]any{}, f.member); st != 422 {
		t.Fatal("empty mark read accepted", st)
	}
}

// T026.03 deep link: resolves only for a current recipient, and points at the
// thread when the message is a reply.
func TestNotificationTargetReauthorizes(t *testing.T) {
	f := newNotifyFixture(t)
	root := f.post(map[string]any{"clientMessageId": "t1", "body": "root"})
	reply := f.post(map[string]any{"clientMessageId": "t2", "body": "@member reply", "replyToId": root, "mentionIds": []string{f.memberID}})
	hints := f.deliver()
	if len(hints) == 0 {
		t.Fatal("no hint")
	}
	var event CommunicationEvent
	f.s.db.First(&event, "company_id=? AND message_id=?", f.cid, reply)
	target := "/api/companies/" + f.cid + "/communication/notifications/" + event.ID + "/target"
	got := financeOK(t, f.s, "GET", target, nil, f.member)
	if got["conversationId"] != f.room || got["messageId"] != reply || got["threadRootId"] != root || got["companyId"] != f.cid {
		t.Fatalf("target %v", got)
	}
	// The sender holds no inbox row for their own event: same 404 as a stranger.
	if st, _, _ := req(t, f.s, "GET", target, nil, f.owner); st != 404 {
		t.Fatal("sender resolved a notification not addressed to them", st)
	}
	if st, _, _ := req(t, f.s, "GET", "/api/companies/"+f.cid+"/communication/notifications/evt_missing/target", nil, f.member); st != 404 {
		t.Fatal("unknown event", st)
	}
	// Removed from the room: nothing resolves any more.
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": conversationVersionOf(t, f.s, f.cid, f.room), "userId": f.memberID, "role": "member", "active": false}, f.owner)
	if st, _, _ := req(t, f.s, "GET", target, nil, f.member); st != 404 {
		t.Fatal("removed member resolved a deep link", st)
	}
	// Re-added: a new room epoch, the old notification stays dead.
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": conversationVersionOf(t, f.s, f.cid, f.room), "userId": f.memberID, "role": "member", "active": true}, f.owner)
	if st, _, _ := req(t, f.s, "GET", target, nil, f.member); st != 404 {
		t.Fatal("old-epoch deep link resolved after rejoin", st)
	}
	if items := financeOK(t, f.s, "GET", "/api/companies/"+f.cid+"/communication/notifications", nil, f.member)["items"].([]any); len(items) != 0 {
		t.Fatalf("center lists pre-rejoin items %v", items)
	}
}

// QA-026-02: after offboarding, an expired push opens nothing, reports
// nothing, and no further hint is sent.
func TestNotificationOffboardingDeniesEverything(t *testing.T) {
	f := newNotifyFixture(t)
	msg := f.post(map[string]any{"clientMessageId": "o1", "body": "@member before exit", "mentionIds": []string{f.memberID}})
	f.deliver()
	var event CommunicationEvent
	f.s.db.First(&event, "company_id=? AND message_id=?", f.cid, msg)
	base := "/api/companies/" + f.cid + "/communication/notifications/" + event.ID
	financeOK(t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.memberID, map[string]any{"active": false}, f.owner)
	f.post(map[string]any{"clientMessageId": "o2", "body": "after exit"})
	if hints := f.deliver(); len(hints) != 0 {
		t.Fatalf("offboarded member got hints %+v", hints)
	}
	// The member's existing session tries every surface (signing in again is
	// refused without an active membership).
	member := f.member
	for _, probe := range []struct{ method, path string }{{"GET", base + "/target"}, {"GET", base + "/delivery"}, {"POST", base + "/receipt"}, {"GET", "/api/companies/" + f.cid + "/communication/notifications"}} {
		st, b, _ := req(t, f.s, probe.method, probe.path, map[string]any{"deviceId": f.device, "state": "opened"}, member)
		if st != 404 && st != 401 && st != 403 {
			t.Fatalf("%s %s after offboarding: %d %v", probe.method, probe.path, st, b)
		}
	}
}

// T026.04: provider acceptance, device display and open are separate states.
func TestNotificationDeliveryStatesAreSeparate(t *testing.T) {
	f := newNotifyFixture(t)
	second := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "ios", "name": "Second", "pushProvider": "apns", "pushToken": "ab" + "cd"}, login(t, f.s, "member@example.com"))["id"].(string)
	msg := f.post(map[string]any{"clientMessageId": "d1", "body": "delivery"})
	if hints := f.deliver(); len(hints) != 2 {
		t.Fatalf("two devices expected two hints, got %d", len(hints))
	}
	var event CommunicationEvent
	f.s.db.First(&event, "company_id=? AND message_id=?", f.cid, msg)
	base := "/api/companies/" + f.cid + "/communication/notifications/" + event.ID
	states := func() map[string]string {
		out := map[string]string{}
		for _, raw := range financeOK(t, f.s, "GET", base+"/delivery", nil, f.member)["devices"].([]any) {
			d := raw.(map[string]any)
			out[d["deviceId"].(string)] = d["state"].(string)
		}
		return out
	}
	if got := states(); got[f.device] != "accepted" || got[second] != "accepted" {
		t.Fatalf("provider acceptance must not read as displayed: %v", got)
	}
	financeOK(t, f.s, "POST", base+"/receipt", map[string]any{"deviceId": f.device, "state": "displayed"}, f.member)
	if got := states(); got[f.device] != "displayed" || got[second] != "accepted" {
		t.Fatalf("after display %v", got)
	}
	// Another session's device cannot report for this session.
	if st, _, _ := req(t, f.s, "POST", base+"/receipt", map[string]any{"deviceId": second, "state": "displayed"}, f.member); st != 404 {
		t.Fatal("receipt for a device bound to another session", st)
	}
	if st, _, _ := req(t, f.s, "POST", base+"/receipt", map[string]any{"deviceId": f.device, "state": "delivered"}, f.member); st != 422 {
		t.Fatal("unknown state accepted", st)
	}
	financeOK(t, f.s, "POST", base+"/receipt", map[string]any{"deviceId": f.device, "state": "opened"}, f.member)
	got := financeOK(t, f.s, "GET", base+"/delivery", nil, f.member)
	if got["read"] != true || states()[f.device] != "opened" {
		t.Fatalf("open must acknowledge the inbox row: %v", got)
	}
	var row CommunicationPush
	f.s.db.First(&row, "event_id=? AND device_id=?", event.ID, f.device)
	if row.AcceptedAt == nil || row.DisplayedAt == nil || row.OpenedAt == nil || row.Outcome != pushOutcomeAccepted {
		t.Fatalf("stored states %+v", row)
	}
	// The owner (sender) has no delivery view of the member's devices.
	if st, _, _ := req(t, f.s, "GET", base+"/delivery", nil, f.owner); st != 404 {
		t.Fatal("sender read a recipient's delivery states", st)
	}
}

// T026.03 / E010: a rotated or transferred push token is retired from every
// other registration; pending hints go to the new token only.
func TestPushTokenRotationRetiresOldToken(t *testing.T) {
	f := newNotifyFixture(t)
	register := func(c *http.Cookie, id, token string) string {
		body := map[string]any{"platform": "android", "name": "Rotating", "pushProvider": "fcm", "pushToken": token}
		if id != "" {
			body["deviceId"] = id
		}
		return financeOK(t, f.s, "POST", "/api/devices", body, c)["id"].(string)
	}
	// Rotation on the same device: the stored token is replaced.
	register(f.member, f.device, "policy-token-2")
	f.post(map[string]any{"clientMessageId": "k1", "body": "after rotation"})
	sent := &tokenRecorder{}
	f.s.opts.PushSender = sent
	f.deliver()
	if len(sent.tokens) != 1 || sent.tokens[0] != "policy-token-2" {
		t.Fatalf("hint went to %v", sent.tokens)
	}
	// The same token registered by the owner on this phone retires the member's copy.
	ownerDevice := register(f.owner, "", "policy-token-2")
	var old, current CommunicationDevice
	f.s.db.First(&old, "id=?", f.device)
	f.s.db.First(&current, "id=?", ownerDevice)
	if old.PushToken != "" || current.PushToken != "policy-token-2" {
		t.Fatalf("old registration kept the transferred token: %q / %q", old.PushToken, current.PushToken)
	}
	f.post(map[string]any{"clientMessageId": "k2", "body": "after transfer"})
	sent.tokens = nil
	f.deliver()
	if len(sent.tokens) != 0 {
		t.Fatalf("retired registration still received hints: %v", sent.tokens)
	}
}

type tokenRecorder struct{ tokens []string }

func (r *tokenRecorder) Send(_ context.Context, d CommunicationDevice, _ PushHint) error {
	r.tokens = append(r.tokens, d.PushToken)
	return nil
}
