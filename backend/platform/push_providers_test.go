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
