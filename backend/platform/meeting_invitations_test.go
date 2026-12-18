package platform

import (
	"net/http"
	"testing"
)

func TestMeetingInvitationsReachOnlyCurrentInvitees(t *testing.T) {
	f := newMeetingFixture(t)
	create := f.body(map[string]any{"inviteeIds": []string{f.alice}, "reminderMinutes": -1})
	meeting := financeOK(t, f.s, "POST", f.root+"/meetings", create, f.ownerC)
	meetingID := meeting["id"].(string)
	meetingPath := f.root + "/meetings/" + meetingID
	occurrenceID := occurrencesOf(meeting)[0]["id"]
	notifications := f.root + "/communication/notifications"
	invitations := func(cookie *http.Cookie, expected int) []map[string]any {
		t.Helper()
		center := financeOK(t, f.s, "GET", notifications, nil, cookie)
		var items []map[string]any
		for _, raw := range asList(center["items"]) {
			item := raw.(map[string]any)
			if item["reason"] == reasonMeetingInvitation {
				items = append(items, item)
			}
		}
		if len(items) != expected {
			t.Fatalf("wanted %d meeting invitations, got %v", expected, items)
		}
		return items
	}
	assertBadge := func(cookie *http.Cookie, expected int64) {
		t.Helper()
		badge := financeOK(t, f.s, "GET", notifications+"/summary", nil, cookie)
		if num(badge["badge"]) != expected {
			t.Fatalf("wanted badge %d, got %v", expected, badge)
		}
	}
	target := func(event string) string { return notifications + "/" + event + "/target" }

	// The notification is readable as soon as creation commits, even with
	// reminders turned off and before the outbox has run.
	first := invitations(f.aliceC, 1)[0]
	firstEvent := first["eventId"].(string)
	if first["meetingId"] != meetingID || first["occurrenceId"] != occurrenceID || first["read"] != false {
		t.Fatalf("unexpected invitation %v", first)
	}
	assertBadge(f.aliceC, 1)
	resolved := financeOK(t, f.s, "GET", target(firstEvent), nil, f.aliceC)
	if resolved["meetingId"] != meetingID || resolved["occurrenceId"] != occurrenceID {
		t.Fatalf("invitation target %v", resolved)
	}
	for _, cookie := range []*http.Cookie{f.ownerC, f.bobC, f.peerC} {
		invitations(cookie, 0)
		if status, _, _ := req(t, f.s, "GET", target(firstEvent), nil, cookie); status != 404 {
			t.Fatalf("non-invitee opened an invitation: %d", status)
		}
	}
	financeOK(t, f.s, "POST", f.root+"/meetings", create, f.ownerC)
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	if invitation := invitations(f.aliceC, 1)[0]; invitation["eventId"] != firstEvent {
		t.Fatalf("creation replay changed the invitation: %v", invitation)
	}
	financeOK(t, f.s, "POST", notifications+"/read", map[string]any{"eventIds": []string{firstEvent}}, f.aliceC)
	assertBadge(f.aliceC, 0)

	// Editing adds only the newly invited person and invalidates the removed
	// attendee's notification and deep link.
	edited := financeOK(t, f.s, "PATCH", meetingPath, map[string]any{"expectedVersion": meeting["version"], "inviteeIds": []string{f.bob}}, f.ownerC)
	invitations(f.aliceC, 0)
	if status, _, _ := req(t, f.s, "GET", target(firstEvent), nil, f.aliceC); status != 404 {
		t.Fatalf("removed invitee opened their old invitation: %d", status)
	}
	bobEvent := invitations(f.bobC, 1)[0]["eventId"]
	added := financeOK(t, f.s, "POST", meetingPath+"/invite", map[string]any{"expectedVersion": edited["version"], "inviteeIds": []string{f.alice, f.bob}}, f.ownerC)
	if newEvent := invitations(f.aliceC, 1)[0]["eventId"]; newEvent == firstEvent {
		t.Fatal("adding Alice again revived the stale invitation")
	}
	if unchanged := invitations(f.bobC, 1)[0]["eventId"]; unchanged != bobEvent {
		t.Fatal("inviting an existing attendee replaced their notification")
	}
	assertBadge(f.aliceC, 1)
	financeOK(t, f.s, "POST", meetingPath+"/cancel", map[string]any{"expectedVersion": added["version"]}, f.ownerC)
	invitations(f.aliceC, 0)
	assertBadge(f.aliceC, 0)
}
