package platform

import (
	"context"
	"testing"
	"time"
)

type testPushSender struct {
	Hints []PushHint
	Fail  bool
}

func (p *testPushSender) Send(ctx context.Context, device CommunicationDevice, hint PushHint) error {
	p.Hints = append(p.Hints, hint)
	return nil
}
func TestPushHintsReauthorizeDeduplicateAndHonorAttention(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	sender := &testPushSender{}
	s.opts.PushSender = sender
	device := financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Native", "pushProvider": "fcm", "pushToken": "opaque-device-token"}, mc)["id"].(string)
	sendMessage(t, s, c, cid, id, "hint", "Private text must never enter push")
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	if n, e := s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil || n != 1 {
		t.Fatal(n, e)
	}
	if len(sender.Hints) != 1 || sender.Hints[0].CompanyID != cid || sender.Hints[0].ConversationID != id {
		t.Fatal("hint scope")
	}
	if title := nativePushTitle(sender.Hints[0]); title != "New chat message" {
		t.Fatalf("chat alert title = %q", title)
	}
	if n, e := s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil || n != 0 {
		t.Fatal("duplicate push", n, e)
	}
	financeOK(t, s, "POST", "/api/companies/"+cid+"/devices/"+device+"/preferences", map[string]any{"muted": true, "timezone": "Asia/Kolkata"}, mc)
	sendMessage(t, s, c, cid, id, "muted", "Muted message")
	s.RunCommunicationOutbox(t.Context(), 100)
	if n, e := s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil || n != 0 {
		t.Fatal("muted push", n, e)
	}
	financeOK(t, s, "PATCH", "/api/companies/"+cid+"/people/"+uid, map[string]any{"active": false}, c)
	if n, e := s.RunCommunicationPush(t.Context(), time.Now().UTC().Add(time.Hour)); e != nil || n != 0 {
		t.Fatal("departed push", n, e)
	}
}

func TestGroupMentionInboxAndPushArePersonalized(t *testing.T) {
	s, c, cid, owner, targetID, target := conversationFixture(t)
	otherID := addPerson(t, s, c, cid, "other@example.com", "member")
	other := login(t, s, "other@example.com")
	id := newConversation(t, s, c, cid, []string{owner, targetID, otherID}, "group")
	sender := &testPushSender{}
	s.opts.PushSender = sender
	financeOK(t, s, "POST", "/api/devices", map[string]any{
		"platform": "android", "name": "Target device", "pushProvider": "fcm", "pushToken": "target-opaque-token",
	}, target)
	financeOK(t, s, "POST", "/api/devices", map[string]any{
		"platform": "android", "name": "Other device", "pushProvider": "fcm", "pushToken": "other-opaque-token",
	}, other)
	base := "/api/companies/" + cid
	messageID := financeOK(t, s, "POST", base+"/conversations/"+id+"/messages", map[string]any{
		"clientMessageId": "specific-mention", "body": "@Member a private message", "mentionIds": []string{targetID},
	}, c)["message"].(map[string]any)["id"]
	sendMessage(t, s, c, cid, id, "after-mention", "Newer ordinary message")
	if _, err := s.RunCommunicationOutbox(t.Context(), 100); err != nil {
		t.Fatal(err)
	}
	targetRows := financeOK(t, s, "GET", base+"/communication/inbox", nil, target)["events"].([]any)
	otherRows := financeOK(t, s, "GET", base+"/communication/inbox", nil, other)["events"].([]any)
	var count int
	for _, row := range targetRows {
		event := row.(map[string]any)
		if event["kind"] == "message_mention" {
			count++
			if event["messageId"] != messageID || event["body"] != nil {
				t.Fatal("invalid mention projection", event)
			}
		}
	}
	if count != 1 || len(otherRows) != 2 {
		t.Fatal("incorrect mention delivery", targetRows, otherRows)
	}
	for _, row := range otherRows {
		event := row.(map[string]any)
		if event["kind"] != "message_created" || event["messageId"] != nil {
			t.Fatal("mention metadata leaked to another recipient", event)
		}
	}
	if n, err := s.RunCommunicationPush(t.Context(), time.Now().UTC()); n != 2 || err != nil {
		t.Fatal(n, err)
	}
	titles := map[string]int{}
	for _, hint := range sender.Hints {
		titles[nativePushTitle(hint)]++
	}
	if titles["Mentioned in chat"] != 1 || titles["New chat message"] != 1 {
		t.Fatal("incorrect or suppressed mention alert", titles)
	}
}
