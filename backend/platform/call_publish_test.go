package platform

import (
	"reflect"
	"testing"
)

// T032: the publishable sources follow the call kind and the room policy.
func TestCallPublishSourcesFollowRoomPolicy(t *testing.T) {
	open := &conversationScope{Role: "member", Conversation: Conversation{PostingPolicy: "open"}}
	moderator := &conversationScope{Role: "moderator", Conversation: Conversation{PostingPolicy: postingAnnouncement}}
	reader := &conversationScope{Role: "member", Conversation: Conversation{PostingPolicy: postingAnnouncement}}
	viewer := &conversationScope{Role: "viewer", Conversation: Conversation{PostingPolicy: "open"}}
	archived := &conversationScope{Role: "owner", Conversation: Conversation{PostingPolicy: "open", Archived: true}}
	all := []string{"microphone", "camera", "screen_share", "screen_share_audio"}
	cases := []struct {
		name  string
		kind  string
		scope *conversationScope
		want  []string
	}{
		{"audio call: microphone only", "audio", open, []string{"microphone"}},
		{"video call: camera and screen", "video", open, all},
		{"announcement moderator shares", "video", moderator, all},
		{"announcement member never shares", "video", reader, []string{"microphone", "camera"}},
		{"viewer never shares", "video", viewer, []string{"microphone", "camera"}},
		{"archived room never shares", "video", archived, []string{"microphone", "camera"}},
		{"no scope never shares", "video", nil, []string{"microphone", "camera"}},
	}
	for _, c := range cases {
		if got := callPublishSources(c.kind, c.scope); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: got %v want %v", c.name, got, c.want)
		}
	}
}

// T032: the join answer names the sources, and the LiveKit grant carries the
// same list, so the media server refuses anything else.
func TestCallTokenNamesPublishSources(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	check := func(callID string, want []string) {
		t.Helper()
		st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+callID+"/token", map[string]any{"deviceId": f.ownerDevice}, f.ownerC)
		if st != 200 {
			t.Fatal(st, b)
		}
		publish, _ := b["publish"].(map[string]any)
		raw, _ := publish["sources"].([]any)
		var got []string
		for _, v := range raw {
			got = append(got, v.(string))
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("answer sources %v want %v", got, want)
		}
		claims, e := parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey)
		if e != nil {
			t.Fatal(e)
		}
		var granted []string
		switch v := claims.Video["canPublishSources"].(type) {
		case []any:
			for _, s := range v {
				granted = append(granted, s.(string))
			}
		case []string:
			granted = v
		}
		if !reflect.DeepEqual(granted, want) {
			t.Fatalf("grant sources %v want %v", granted, want)
		}
	}
	check(f.call, []string{"microphone"})
	video := financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/calls", map[string]any{"kind": "video", "retryKey": "t032-video"}, f.ownerC)["id"].(string)
	check(video, []string{"microphone", "camera", "screen_share", "screen_share_audio"})
}
