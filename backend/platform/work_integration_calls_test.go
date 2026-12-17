package platform

import "testing"

// Batch 2 integration (T049 x T028): a call's work links follow the T028 call
// read rule. An announcement reader sees the room but reads neither the call
// nor its work links; somebody outside the room finds neither.
func TestCallWorkLinksFollowTheCallReadRule(t *testing.T) {
	f := newHuddleFixture(t, "channel")
	financeOK(t, f.s, "PATCH", f.root+"/conversations/"+f.conv, map[string]any{"expectedVersion": conversationVersionOf(t, f.s, f.cid, f.conv), "postingPolicy": postingAnnouncement}, f.aliceC)
	call, _ := f.mustStart(t, f.aliceC)
	path := f.root + "/calls/" + call
	for _, p := range []string{path, path + "/work-links"} {
		financeOK(t, f.s, "GET", p, nil, f.aliceC)
		if st, _, _ := req(t, f.s, "GET", p, nil, f.bobC); st != 403 {
			t.Fatalf("announcement reader: GET %s answered %d", p, st)
		}
	}
	if st, _, _ := req(t, f.s, "GET", path+"/work-links", nil, f.carolC); st != 403 {
		t.Fatal("second announcement reader", st)
	}
	dm := newConversation(t, f.s, f.aliceC, f.cid, []string{f.alice, f.bob}, "dm")
	other := financeOK(t, f.s, "POST", f.root+"/conversations/"+dm+"/huddle", map[string]any{}, f.aliceC)["call"].(map[string]any)["id"].(string)
	if st, _, _ := req(t, f.s, "GET", f.root+"/calls/"+other+"/work-links", nil, f.eveC); st != 404 {
		t.Fatal("work links of a call outside the room", st)
	}
}
