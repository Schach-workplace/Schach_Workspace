package platform

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/json"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"golang.org/x/oauth2"
)

type pushTestTransport func(*http.Request) (*http.Response, error)

func (send pushTestTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	return send(request)
}

// U-NOTIF-04: every kind has a short general text, and the name of the app is
// the same everywhere.
func TestGeneralAlertTexts(t *testing.T) {
	kinds := []string{"message_created", "message_automated", "thread_reply", "message_mention", eventCallMissed, "incoming_audio_call", "incoming_video_call", "meeting_reminder", "meeting_lobby", "meeting_invitation",
		"task:assignment", "task:update", "task:task_review", "task:deadline", "task:blocker", "expense:expense_review", "expense:expense_payment", "report_export:report_ready", "goal:update", "record:decision",
		"notice:comment", "notice:nudge", "notice:review", "notice:finance", "notice:work_request", "notice:guide_review", "Unexpected private text"}
	for _, kind := range kinds {
		title := generalAlertTitle(kind, 0)
		if title == "" || len(title) > 40 || strings.Contains(title, "Workspace") || strings.Contains(title, "private") {
			t.Errorf("%s = %q", kind, title)
		}
	}
	if generalAlertTitle("message_created", 1) != "New message" || generalAlertTitle("message_created", 3) != "3 new messages" || generalAlertBody() != "Open Workplace for details." {
		t.Error("number or name of the app")
	}
	for kind, want := range map[string]bool{"message_created": true, "message_mention": true, "meeting_invitation": true, eventCallMissed: false} {
		if alertSounds(PushHint{ConversationID: "chat", alertKind: kind}) != want || alertSounds(PushHint{ConversationID: "chat", alertKind: kind, silent: true}) {
			t.Errorf("sound of %s", kind)
		}
	}
	// An invitation and a missed call stand next to the messages of the chat.
	if _, collapse := nativePushData(PushHint{EventID: "event", ConversationID: "chat", alertKind: "meeting_invitation"}); collapse != "event" {
		t.Error("invitation collapses with", collapse)
	}
	if data, collapse := previewPushData(PushHint{EventID: "event", ConversationID: "chat", alertKind: eventCallMissed, missedCallID: "call"}); collapse != "event" || data["missedCallId"] != "call" || data["callId"] != "" {
		t.Error("missed call", data, collapse)
	}
}

func TestNativePushProviderDisplaysSafeCategories(t *testing.T) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name  string
		hint  PushHint
		title string
		key   string
		id    string
	}{
		{"chat", PushHint{EventID: "event", CompanyID: "company", ConversationID: "chat", alertKind: "message_created"}, "New chat message", "conversationId", "chat"},
		{"assignment", PushHint{EventID: "event", CompanyID: "company", AttentionID: "item", alertKind: "task:assignment"}, "Task assigned", "attentionId", "item"},
		{"review", PushHint{EventID: "event", CompanyID: "company", AttentionID: "item", alertKind: "task:task_review"}, "Task review requested", "attentionId", "item"},
		{"fallback", PushHint{EventID: "event", CompanyID: "company", AttentionID: "item", alertKind: "Unexpected private text"}, "Inbox update", "attentionId", "item"},
	}
	for _, provider := range []string{"fcm", "apns"} {
		for _, tc := range cases {
			t.Run(provider+"/"+tc.name, func(t *testing.T) {
				var payload map[string]any
				sender := NativePushProviders{
					FCMProject: "test-workspace",
					FCMToken:   oauth2.StaticTokenSource(&oauth2.Token{AccessToken: "test-token"}),
					APNSKey:    key,
					client: &http.Client{Transport: pushTestTransport(func(req *http.Request) (*http.Response, error) {
						err := json.NewDecoder(req.Body).Decode(&payload)
						return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader("{}"))}, err
					})},
				}
				device := CommunicationDevice{PushProvider: provider, PushToken: strings.Repeat("a", 64)}
				if err := sender.Send(t.Context(), device, tc.hint); err != nil {
					t.Fatal(err)
				}
				var alert, route any
				if provider == "fcm" {
					message, _ := payload["message"].(map[string]any)
					alert, route = message["notification"], message["data"]
				} else {
					aps, _ := payload["aps"].(map[string]any)
					alert = aps["alert"]
					delete(payload, "aps")
					route = payload
				}
				if want := (map[string]any{"title": tc.title, "body": "Open Workspace for details."}); !reflect.DeepEqual(alert, want) {
					t.Fatalf("alert = %#v, want %#v", alert, want)
				}
				if want := (map[string]any{"eventId": "event", "companyId": "company", tc.key: tc.id}); !reflect.DeepEqual(route, want) {
					t.Fatalf("routing data = %#v, want %#v", route, want)
				}
			})
		}
	}
}
