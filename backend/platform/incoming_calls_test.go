package platform

import (
	"net/http"
	"testing"
	"time"
)

func TestIncomingCallIsRecipientBoundAndDeclinePersistsInChat(t *testing.T) {
	s, caller, cid, owner, member, recipient := conversationFixture(t)
	s.opts.LiveKitURL = "http://127.0.0.1:7880"
	s.opts.LiveKitAPIKey = "test-key"
	s.opts.LiveKitAPISecret = "test-secret-at-least-32-characters"
	sender := &testPushSender{}
	s.opts.PushSender = sender
	addPerson(t, s, caller, cid, "call-outsider@example.com", "member")
	outsider := login(t, s, "call-outsider@example.com")
	base := "/api/companies/" + cid
	chat := newConversation(t, s, caller, cid, []string{owner, member}, "dm")
	for role, cookie := range map[string]*http.Cookie{"caller": caller, "recipient": recipient} {
		financeOK(t, s, "POST", "/api/devices", map[string]any{
			"platform": "android", "name": role, "pushProvider": "fcm", "pushToken": role + "-token",
		}, cookie)
	}
	chatCalls := base + "/conversations/" + chat + "/calls"
	callID := financeOK(t, s, "POST", chatCalls, map[string]any{"kind": "video", "retryKey": "video-1"}, caller)["id"].(string)
	incoming := base + "/calls/incoming"
	rows := financeOK(t, s, "GET", incoming, nil, recipient)["calls"].([]any)
	if len(rows) != 1 || rows[0].(map[string]any)["id"] != callID || rows[0].(map[string]any)["callerName"] == "" {
		t.Fatal("incoming call missing", rows)
	}
	if rows := financeOK(t, s, "GET", incoming, nil, caller)["calls"].([]any); len(rows) != 0 {
		t.Fatal("caller received own incoming call", rows)
	}
	if rows := financeOK(t, s, "GET", incoming, nil, outsider)["calls"].([]any); len(rows) != 0 {
		t.Fatal("uninvited company member received a call", rows)
	}
	if _, err := s.RunCommunicationOutbox(t.Context(), 100); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RunCommunicationPush(t.Context(), time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	pushed := 0
	for _, hint := range sender.Hints {
		if hint.CallID == callID {
			pushed++
			if hint.alertKind != "incoming_video_call" || hint.ConversationID != chat {
				t.Fatal("wrong push", hint)
			}
		}
	}
	if pushed != 1 {
		t.Fatal("call push should go to the recipient exactly once", pushed)
	}
	decline := base + "/calls/" + callID + "/decline"
	financeOK(t, s, "POST", decline, nil, recipient)
	financeOK(t, s, "POST", decline, nil, recipient)
	if rows := financeOK(t, s, "GET", incoming, nil, recipient)["calls"].([]any); len(rows) != 0 {
		t.Fatal("declined call still ringing", rows)
	}
	history := financeOK(t, s, "GET", chatCalls+"?history=1", nil, recipient)["calls"].([]any)
	if len(history) != 1 || history[0].(map[string]any)["declined"] != true {
		t.Fatal("declined call missing from history", history)
	}
}
