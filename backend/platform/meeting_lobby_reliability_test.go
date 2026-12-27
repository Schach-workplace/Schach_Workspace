package platform

import (
	"fmt"
	"testing"
	"time"
)

func TestMeetingLobbyEffectiveCapacityMatchesOccurrence(t *testing.T) {
	for _, ceiling := range []int{10, 50, 150, 500} {
		t.Run(fmt.Sprint(ceiling), func(t *testing.T) {
			f := newGuestFixture(t)
			f.s.opts.CallCapacity = ceiling
			lobby := f.lobbyView(f.ownerC)["lobby"].(map[string]any)
			if lobby["capacity"] != float64(min(ceiling, meetingCapacityDefault)) || lobby["maxCapacity"] != float64(ceiling) {
				t.Fatalf("incorrect initial capacity: %v", lobby)
			}
			if st, _, _ := req(t, f.s, "POST", f.lobbyPath()+"/settings", map[string]any{"occurrenceId": f.occurrence, "capacity": ceiling + 1}, f.ownerC); st != 422 {
				t.Fatalf("capacity above installation ceiling accepted: %d", st)
			}
			f.setLobby(map[string]any{"capacity": ceiling, "lobbyMode": "everyone"})
			detail := financeOK(t, f.s, "GET", f.root+"/meetings/"+f.meeting, nil, f.ownerC)
			if actual := occurrencesOf(detail)[0]["capacity"]; actual != float64(ceiling) {
				t.Fatalf("occurrence capacity %v, expected %d", actual, ceiling)
			}
			token, linkID := f.issue(map[string]any{"maxUses": 50})
			now := time.Now().UTC()
			for i := 0; i < ceiling-2; i++ {
				// Guests have their own live-lobby limit; leave room for the
				// new guest even on installations allowing 150 total people.
				if i%4 != 1 {
					entry := ConnectMeetingLobbyEntry{
						ID: newID("mlbe"), CompanyID: f.cid, MeetingID: f.meeting, OccurrenceID: f.occurrence, ConversationID: f.room,
						UserID: newID("u"), State: lobbyAdmitted, Version: 1, CreatedAt: now,
					}
					if e := f.s.db.Create(&entry).Error; e != nil {
						t.Fatal(e)
					}
				} else {
					row := ConnectMeetingGuest{
						ID: newID("mgst"), CompanyID: f.cid, MeetingID: f.meeting, OccurrenceID: f.occurrence, ConversationID: f.room,
						LinkID: linkID, DisplayName: "Admitted fixture guest", SessionHash: fmt.Sprintf("%064x", i+1),
						State: guestAdmitted, Version: 1, CreatedAt: now, CheckedAt: now,
					}
					if e := f.s.db.Create(&row).Error; e != nil {
						t.Fatal(e)
					}
				}
			}
			if st, body := f.join(f.aliceC); st != 200 || you(body)["state"] != "waiting" {
				t.Fatalf("member did not wait: %d %v", st, body)
			}
			_, guest := f.redeem(token, "Waiting fixture guest")
			if st, body := f.decide(f.entryOf(f.alice).ID, "admit", f.ownerC); st != 200 {
				t.Fatalf("last available seat denied: %d %v", st, body)
			}
			if st, body := f.decide(f.guestID(guest), "admit", f.ownerC); st != 409 || errorCode(body) != "meeting_full" {
				t.Fatalf("guest admitted beyond capacity: %d %v", st, body)
			}
			lobby = f.lobbyView(f.ownerC)["lobby"].(map[string]any)
			if lobby["capacity"] != float64(ceiling) || lobby["seatsTaken"] != float64(ceiling-1) {
				t.Fatalf("incorrect occupied capacity: %v", lobby)
			}
		})
	}
}

func TestMeetingLobbyActiveQueueBeyondHistoryAndTerminalReason(t *testing.T) {
	f := newGuestFixture(t)
	f.setLobby(map[string]any{"lobbyMode": "everyone"})
	token, linkID := f.issue(map[string]any{"maxUses": 50})
	old := time.Now().UTC().Add(-time.Hour)
	// A long-running occurrence accumulates many departed principals.
	members := make([]ConnectMeetingLobbyEntry, 205)
	guests := make([]ConnectMeetingGuest, 205)
	for i := range members {
		members[i] = ConnectMeetingLobbyEntry{
			ID: newID("mlbe"), CompanyID: f.cid, MeetingID: f.meeting, OccurrenceID: f.occurrence, ConversationID: f.room,
			UserID: newID("u"), State: lobbyLeft, Version: 1, CreatedAt: old,
		}
		guests[i] = ConnectMeetingGuest{
			ID: newID("mgst"), CompanyID: f.cid, MeetingID: f.meeting, OccurrenceID: f.occurrence, ConversationID: f.room,
			LinkID: linkID, DisplayName: "Departed fixture guest", SessionHash: fmt.Sprintf("%064x", i+1),
			State: guestLeft, Version: 1, CreatedAt: old, CheckedAt: old,
		}
	}
	if e := f.s.db.CreateInBatches(members, 50).Error; e != nil {
		t.Fatal(e)
	}
	if e := f.s.db.CreateInBatches(guests, 50).Error; e != nil {
		t.Fatal(e)
	}
	if st, body := f.join(f.aliceC); st != 200 || you(body)["state"] != "waiting" {
		t.Fatalf("viewer hidden by old member entries: %d %v", st, body)
	}
	_, g := f.redeem(token, "New arrival")
	memberID, guestID := f.entryOf(f.alice).ID, f.guestID(g)
	entries := asList(f.lobbyView(f.ownerC)["entries"])
	if len(entries) != 2 || entries[0].(map[string]any)["id"] != memberID || entries[1].(map[string]any)["id"] != guestID {
		t.Fatalf("new arrivals not both in host queue: %v", entries)
	}
	page := financeOK(t, f.s, "GET", f.guestsPath(), nil, f.ownerC)
	first := asList(page["guests"])
	cursor, _ := page["nextHistoryCursor"].(string)
	if len(first) != 201 || first[0].(map[string]any)["id"] != guestID || cursor == "" {
		t.Fatalf("first page did not reserve room for live arrivals: %d, cursor %q", len(first), cursor)
	}
	next := financeOK(t, f.s, "GET", f.guestsPath()+"&historyCursor="+cursor, nil, f.ownerC)
	if len(asList(next["guests"])) != 5 || next["nextHistoryCursor"] != "" {
		t.Fatalf("old history page: %v", next)
	}
	seen := map[string]bool{}
	for _, rows := range [][]any{first, asList(next["guests"])} {
		for _, v := range rows {
			id := v.(map[string]any)["id"].(string)
			if seen[id] {
				t.Fatalf("duplicate history record %s", id)
			}
			seen[id] = true
		}
	}
	// The member remains identifiable even after withdrawing their request.
	financeOK(t, f.s, "POST", f.lobbyPath()+"/leave", map[string]any{"occurrenceId": f.occurrence}, f.aliceC)
	if y := you(f.lobbyView(f.aliceC)); y["state"] != "left" || y["entryId"] != memberID {
		t.Fatalf("own withdrawn state lost: %v", y)
	}
	f.s.db.Model(&ConnectMeetingLobbyEntry{}).Where("id=?", memberID).Update("state", lobbyWaiting)
	callID := f.startCall()
	var call CommunicationCall
	if e := f.s.db.First(&call, "id=?", callID).Error; e != nil {
		t.Fatal(e)
	}
	financeOK(t, f.s, "POST", f.root+"/calls/"+callID+"/end", map[string]any{"expectedVersion": call.Version}, f.ownerC)
	closed := f.lobbyView(f.aliceC)
	if y := you(closed); y["canRequest"] != false || y["endReason"] != "ended" || closed["pollAfterMs"] != float64(0) {
		t.Fatalf("closed occurrence did not communicate terminal state: %v", closed)
	}
}
