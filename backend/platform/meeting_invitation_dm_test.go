package platform

import "testing"

func TestMeetingInvitationDeliveredToPrivateChat(t *testing.T) {
	f := newMeetingFixture(t)
	body := f.body(map[string]any{"inviteeIds": []string{f.alice}})
	meeting := financeOK(t, f.s, "POST", f.root+"/meetings", body, f.ownerC)
	id := meeting["id"].(string)
	if retry := financeOK(t, f.s, "POST", f.root+"/meetings", body, f.ownerC); retry["id"] != id {
		t.Fatalf("retry created another meeting: %v", retry)
	}

	chats := financeOK(t, f.s, "GET", f.root+"/conversations", nil, f.aliceC)
	var dm string
	for _, row := range asList(chats["conversations"]) {
		chat := row.(map[string]any)
		if chat["kind"] == "dm" && chat["peerId"] == f.owner {
			dm = chat["id"].(string)
		}
	}
	if dm == "" {
		t.Fatal("no direct message from the organizer")
	}
	path := f.root + "/conversations/" + dm + "/messages"
	history := financeOK(t, f.s, "GET", path, nil, f.aliceC)
	messages := asList(history["messages"])
	if len(messages) != 1 {
		t.Fatalf("expected one invitation in the DM, got %v", messages)
	}
	message := messages[0].(map[string]any)
	if message["format"] != meetingInvitationMessage || message["senderId"] != f.owner {
		t.Fatalf("invitation message: %v", message)
	}
	details := path + "/" + message["id"].(string) + "/meeting-invitation"
	view := financeOK(t, f.s, "GET", details, nil, f.aliceC)
	if view["meetingId"] != id || view["id"] != occurrencesOf(meeting)[0]["id"] || view["conversationId"] != f.room || view["title"] != body["title"] {
		t.Fatalf("invitation projected a different meeting or occurrence: %v", view)
	}
	if st, _, _ := req(t, f.s, "GET", details, nil, f.bobC); st != 404 {
		t.Fatalf("another group member can resolve the private invitation: %d", st)
	}
	if st, _, _ := req(t, f.s, "POST", path, map[string]any{"body": "Fake invitation", "clientMessageId": newID("client"), "format": meetingInvitationMessage}, f.ownerC); st != 422 {
		t.Fatalf("a normal send can impersonate an invitation: %d", st)
	}

	root := f.root + "/meetings/" + id
	updated := financeOK(t, f.s, "PATCH", root, map[string]any{"expectedVersion": 1, "title": "Updated planning"}, f.ownerC)
	if current := financeOK(t, f.s, "GET", details, nil, f.aliceC); current["title"] != "Updated planning" {
		t.Fatalf("invitation did not read the updated meeting: %v", current)
	}
	financeOK(t, f.s, "POST", root+"/cancel", map[string]any{"expectedVersion": updated["version"]}, f.ownerC)
	if current := financeOK(t, f.s, "GET", details, nil, f.aliceC); current["meetingState"] != meetingCancelled {
		t.Fatalf("invitation did not show cancellation: %v", current)
	}
}
