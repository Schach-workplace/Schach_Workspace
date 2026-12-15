package platform

import (
	"context"
	"errors"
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

type retryingCommunicationSender struct {
	calls int
}

func (p *retryingCommunicationSender) Send(context.Context, CommunicationDevice, PushHint) error {
	p.calls++
	return errors.New("simulated provider outage")
}

func TestCommunicationPushBoundsProviderRetries(t *testing.T) {
	s, owner, cid, ownerID, memberID, member := conversationFixture(t)
	conversation := newConversation(t, s, owner, cid, []string{ownerID, memberID}, "group")
	sender := &retryingCommunicationSender{}
	s.opts.PushSender = sender
	device := financeOK(t, s, "POST", "/api/devices", map[string]any{
		"platform": "android", "name": "Retry fixture", "pushProvider": "fcm", "pushToken": "test-registration",
	}, member)["id"].(string)
	sendMessage(t, s, owner, cid, conversation, "retry-fixture", "private fixture text")
	if _, err := s.RunCommunicationOutbox(t.Context(), 100); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	// Retries back off exponentially with jitter (T014.03), so attempts are
	// spaced an hour apart here.
	for i := 0; i < communicationPushMaxAttempts; i++ {
		if sent, err := s.RunCommunicationPush(t.Context(), now.Add(time.Duration(i)*time.Hour)); sent != 0 || err == nil {
			t.Fatal("provider failure not reported", i, sent, err)
		}
	}
	if sent, err := s.RunCommunicationPush(t.Context(), now.Add(10*time.Hour)); sent != 0 || err != nil {
		t.Fatal("exhausted intent should not retry", sent, err)
	}
	// An exhausted intent is dead-lettered for inspection, not silently done.
	var job CommunicationPush
	if err := s.db.First(&job, "device_id = ?", device).Error; err != nil || job.Done || job.DeadLetteredAt == nil || job.LastError != "provider" || job.Attempts != communicationPushMaxAttempts || sender.calls != communicationPushMaxAttempts {
		t.Fatal("unexpected retry state", job.Attempts, job.Done, job.DeadLetteredAt, job.LastError, sender.calls, err)
	}
}

func TestPushRejectionPreservesRegistrationBoundToNewSession(t *testing.T) {
	s, _, _, _, _, member := conversationFixture(t)
	body := map[string]any{"platform": "android", "name": "Rotation fixture", "pushProvider": "fcm", "pushToken": "same-token"}
	id := financeOK(t, s, "POST", "/api/devices", body, member)["id"].(string)
	var sentRegistration CommunicationDevice
	if err := s.db.First(&sentRegistration, "id = ?", id).Error; err != nil {
		t.Fatal(err)
	}
	body["deviceId"] = id
	newSession := login(t, s, "member@example.com")
	financeOK(t, s, "POST", "/api/devices", body, newSession)
	if err := retirePushRegistration(s.db, sentRegistration); err != nil {
		t.Fatal(err)
	}
	var current CommunicationDevice
	if err := s.db.First(&current, "id = ?", id).Error; err != nil || current.PushToken != "same-token" || current.SessionHash == sentRegistration.SessionHash {
		t.Fatal("a late provider response cleared the new session's registration", err)
	}
	if err := retirePushRegistration(s.db, current); err != nil {
		t.Fatal(err)
	}
	if err := s.db.First(&current, "id = ?", id).Error; err != nil || current.PushToken != "" {
		t.Fatal("a rejection of the current registration should clear its token", err)
	}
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
