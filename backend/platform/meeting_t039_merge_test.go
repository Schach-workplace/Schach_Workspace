package platform

import (
	"testing"
	"time"
)

// T039 integration (T039-MERGE-NOTES.md, "Tests to add after the merge" and
// "Extra tests"): the places where T039's host roles meet T037's guests,
// T038's lobby and T033's grants.

// A host who hands the role over keeps their call: they entered as the host
// (no lobby entry), so the demotion gives them an admitted entry instead of
// cutting their media at the next check.
func TestMeetingFormerHostStaysConnectedAfterATransfer(t *testing.T) {
	f := newModerationFixture(t)
	f.join(f.aliceC)
	host := f.join(f.ownerC)
	if e := f.entryOf(f.owner); e.ID != "" && e.State != lobbyAdmitted {
		t.Fatalf("host entry before the transfer %+v", e)
	}
	f.must(f.ownerC, "transfer_host", member(f.alice))
	if e := f.s.authorizeCallGrant(t.Context(), host, f.cid, f.call, false); e != nil {
		t.Fatalf("the former host's grant stopped: %v", e)
	}
	if e := f.entryOf(f.owner); e.State != lobbyAdmitted || e.AdmittedAt == nil {
		t.Fatalf("former host entry %+v", e)
	}
	st, fresh, b := f.token(f.ownerC)
	if st != 200 {
		t.Fatalf("former host's fresh token %d %v", st, b)
	}
	// The same for a co-host who is demoted.
	f.must(f.aliceC, "promote_cohost", member(f.owner))
	f.must(f.aliceC, "demote_cohost", member(f.owner))
	if e := f.s.authorizeCallGrant(t.Context(), fresh, f.cid, f.call, false); e != nil {
		t.Fatalf("the demoted co-host's grant stopped: %v", e)
	}
}

// The T038 lobby route follows T039's rules: a co-host removes participants
// but not the host, and only the host removes a co-host.
func TestMeetingCohostCannotRemoveTheHostThroughTheLobby(t *testing.T) {
	f := newModerationFixture(t)
	f.letIn(f.peerC, f.ownerC)
	f.join(f.peerC)
	f.join(f.bobC)
	f.join(f.aliceC)
	// Alice (an invitee, so she has an admitted lobby entry) becomes the
	// host; Bob and Peer are her co-hosts.
	f.must(f.ownerC, "transfer_host", member(f.alice))
	f.must(f.aliceC, "promote_cohost", member(f.bob))
	f.must(f.aliceC, "promote_cohost", member(f.peer))
	host := f.entryOf(f.alice)
	if host.ID == "" || host.State != lobbyAdmitted {
		t.Fatalf("host entry %+v", host)
	}
	if st, b := f.decide(host.ID, "remove", f.bobC); st != 403 || errorCode(b) != "target_is_host" {
		t.Fatalf("co-host removes the host %d %v", st, b)
	}
	if st, b := f.decide(f.entryOf(f.peer).ID, "remove", f.bobC); st != 403 || errorCode(b) != "host_only" {
		t.Fatalf("co-host removes a co-host %d %v", st, b)
	}
	if st, b := f.decide(f.entryOf(f.bob).ID, "remove", f.bobC); st == 200 {
		t.Fatalf("co-host removes themselves %d %v", st, b)
	}
	if e := f.entryOf(f.alice); e.State != lobbyAdmitted {
		t.Fatalf("host entry changed %+v", e)
	}
	if me := meOf(f.state(f.aliceC)); me["role"] != "host" || me["removed"] == true {
		t.Fatalf("host after the refused removal %v", me)
	}
	// A participant they may remove (the former host), and the removal is the
	// moderation one.
	if st, b := f.decide(f.entryOf(f.owner).ID, "remove", f.bobC); st != 200 {
		t.Fatalf("co-host removes a participant %d %v", st, b)
	}
	if me := meOf(f.state(f.ownerC)); me["removed"] != true {
		t.Fatalf("lobby removal not shown in moderation %v", me)
	}
	// Only the host removes a co-host.
	if st, b := f.decide(f.entryOf(f.peer).ID, "remove", f.aliceC); st != 200 {
		t.Fatalf("host removes a co-host %d %v", st, b)
	}
}

// Removal belongs to the occurrence, not to the call: when the next
// occurrence takes the running call over, a person removed from the earlier
// one is not removed from this one.
func TestMeetingReusedCallIgnoresEarlierRemovals(t *testing.T) {
	f := newModerationFixture(t)
	f.join(f.aliceC)
	f.must(f.ownerC, "remove", member(f.alice))
	if removed, e := meetingGrantRemoved(f.s.db, f.cid, f.call, f.alice); e != nil || !removed {
		t.Fatalf("removal not seen on the call: %v %v", removed, e)
	}
	// The call moves to the next occurrence (as takeRunningCall does).
	var o ConnectMeetingOccurrence
	f.s.db.First(&o, "id=?", f.occurrence)
	next := o
	next.ID = newID("mocc")
	next.StartAt = o.StartAt.Add(time.Minute)
	next.EndAt = o.EndAt.Add(time.Minute)
	next.RecurrenceLocal = "2099-01-01T00:00"
	if e := f.s.db.Create(&next).Error; e != nil {
		t.Fatal(e)
	}
	var l ConnectMeetingLobby
	f.s.db.First(&l, "occurrence_id=?", f.occurrence)
	moved := l
	moved.OccurrenceID = next.ID
	if e := f.s.db.Model(&ConnectMeetingLobby{}).Where("occurrence_id=?", l.OccurrenceID).Update("call_id", "").Error; e != nil {
		t.Fatal(e)
	}
	if e := f.s.db.Create(&moved).Error; e != nil {
		t.Fatal(e)
	}
	if bound, ok, e := meetingCallBinding(f.s.db, f.cid, f.call); e != nil || !ok || bound.OccurrenceID != next.ID {
		t.Fatalf("binding %+v %v %v", bound, ok, e)
	}
	if removed, e := meetingGrantRemoved(f.s.db, f.cid, f.call, f.alice); e != nil || removed {
		t.Fatalf("an earlier removal applies to the reused call: %v %v", removed, e)
	}
	var call CommunicationCall
	f.s.db.First(&call, "id=?", f.call)
	scope, e := conversationAccess(f.s.db, f.alice, f.cid, f.room)
	if e != nil {
		t.Fatal(e)
	}
	if sources, e := callGrantSources(f.s.db, scope, call, f.alice); e != nil || len(sources) == 0 {
		t.Fatalf("sources on the reused call %v %v", sources, e)
	}
	if p, e := meetingCallParticipant(f.s.db, f.cid, f.call, f.alice); e != nil || p.Removed {
		t.Fatalf("participant row of the reused call %+v %v", p, e)
	}
}

// T037 guests need a host of their occurrence; after a host transfer the
// organizer may leave and the guests keep the meeting.
func TestMeetingGuestsSurviveTheOrganizerLeavingAfterATransfer(t *testing.T) {
	f := newModerationFixture(t)
	gC, _, _, _ := f.admittedWithGrant("Supplier Sam")
	f.join(f.aliceC)
	f.must(f.ownerC, "transfer_host", member(f.alice))
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/leave", map[string]any{"transferTo": f.peer}, f.ownerC)
	if st, _, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, gC); st != 200 {
		t.Fatalf("guest lost the meeting with a host present: %d", st)
	}
	// The sweep agrees.
	f.outcomes(time.Now().UTC())
	if st, _, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, gC); st != 200 {
		t.Fatalf("guest ended by the sweep: %d", st)
	}
	// Without the transfer (the organizer hosting) the guest ends with them;
	// TestMeetingOrganizerTakeover covers that side.
}

// One lock: the T038 lobby route and the T039 moderation action set the
// same flag, and each view shows what the other set.
func TestMeetingLockIsOneFlagForBothViews(t *testing.T) {
	f := newModerationFixture(t)
	f.lock(true)
	if f.state(f.ownerC)["locked"] != true {
		t.Fatal("lobby lock not shown in the moderation view")
	}
	f.must(f.ownerC, "lock", map[string]any{"locked": false})
	if lobby, _ := f.lobbyView(f.ownerC)["lobby"].(map[string]any); lobby["locked"] != false {
		t.Fatalf("moderation unlock not shown in the lobby view: %v", lobby)
	}
	f.must(f.ownerC, "lock", map[string]any{"locked": true})
	if lobby, _ := f.lobbyView(f.ownerC)["lobby"].(map[string]any); lobby["locked"] != true {
		t.Fatalf("moderation lock not shown in the lobby view: %v", lobby)
	}
	if n := len(connectAudits(t, f.s, f.cid, "connect_meeting_locked")); n != 2 {
		t.Fatalf("lock audits %d", n)
	}
}

// Extra: a host already in an ordinary call that the meeting adopts has a
// participant row from the bind and is not "away", so nobody claims.
func TestMeetingHostInAnAdoptedCallIsNotAway(t *testing.T) {
	f := newGuestFixture(t)
	f.s.callParticipants = &fakeParticipantProvider{}
	call := financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/calls", map[string]any{"kind": "audio", "retryKey": "ordinary"}, f.ownerC)["id"].(string)
	f.enterCall(call, f.owner, f.ownerC)
	f.enterCall(call, f.bob, f.bobC)
	f.ageCall(call, 10*time.Minute)
	if st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/start", map[string]any{"occurrenceId": f.occurrence, "callKind": "video"}, f.ownerC); st != 200 || b["callId"] != call {
		t.Fatalf("adopt %d %v", st, b)
	}
	var p ConnectMeetingParticipant
	if f.s.db.Where("occurrence_id=? AND principal_id=?", f.occurrence, f.owner).Limit(1).Find(&p); p.InCallAt == nil {
		t.Fatalf("host in the adopted call has no presence %+v", p)
	}
	var m ConnectMeeting
	var o ConnectMeetingOccurrence
	f.s.db.First(&m, "id=?", f.meeting)
	f.s.db.First(&o, "id=?", f.occurrence)
	row := f.loadCall(call)
	if away, e := meetingHostAway(f.s.db, m, o, row, f.owner, time.Now().UTC()); e != nil || away {
		t.Fatalf("host in the adopted call is away: %v %v", away, e)
	}
	financeOK(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/occurrences/"+f.occurrence+"/moderation", map[string]any{"action": "promote_cohost", "targetKind": "member", "targetId": f.bob}, f.ownerC)
	st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/occurrences/"+f.occurrence+"/moderation", map[string]any{"action": "claim_host"}, f.bobC)
	if st != 409 || errorCode(b) != "host_present" {
		t.Fatalf("claim from a present host %d %v", st, b)
	}
}

// Extra: a company admin who was removed from the occurrence and then takes
// the series over gains nothing in this occurrence through the T037 and T038
// routes either (lobby decisions, lock, guest links of the occurrence).
func TestMeetingRemovedAdminGainsNothingAsOrganizer(t *testing.T) {
	f := newModerationFixture(t)
	f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, f.alice).Update("role", "admin")
	f.join(f.aliceC)
	f.join(f.bobC)
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	if st, b := f.guestFixture.join(f.peerC); st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("peer waits %d %v", st, b)
	}
	f.must(f.ownerC, "remove", member(f.alice))
	_, linkID := f.issue(nil)
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/leave", map[string]any{"transferTo": f.peer}, f.ownerC)
	var m ConnectMeeting
	f.s.db.First(&m, "id=?", f.meeting)
	financeOK(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/organizer", map[string]any{"userId": f.alice, "expectedVersion": m.Version}, f.aliceC)
	if st, b := f.decide(f.entryOf(f.peer).ID, "admit", f.aliceC); st != 403 {
		t.Errorf("removed organizer admits through the lobby: %d %v", st, b)
	}
	if st, b, _ := req(t, f.s, "POST", f.lobbyPath()+"/lock", map[string]any{"occurrenceId": f.occurrence, "locked": true}, f.aliceC); st != 403 {
		t.Errorf("removed organizer locks through the lobby: %d %v", st, b)
	}
	if lobby, _ := f.lobbyView(f.aliceC)["lobby"].(map[string]any); lobby["canManage"] == true {
		t.Errorf("removed organizer is offered lobby management: %v", lobby)
	}
	if st, b, _ := req(t, f.s, "POST", f.linksPath(), map[string]any{"occurrenceId": f.occurrence, "maxUses": 1}, f.aliceC); st == 200 || st == 201 {
		t.Errorf("removed organizer issues a guest link for the occurrence: %d %v", st, b)
	}
	// Product owner (2026-12-17): the removed organizer still sees and
	// revokes the occurrence's links, which only takes access away.
	if st, b, _ := req(t, f.s, "GET", f.linksPath()+"?occurrenceId="+f.occurrence, nil, f.aliceC); st != 200 {
		t.Errorf("removed organizer cannot list the links: %d %v", st, b)
	}
	if st, b, _ := req(t, f.s, "POST", f.linksPath()+"/"+linkID+"/revoke", map[string]any{}, f.aliceC); st != 200 {
		t.Errorf("removed organizer cannot revoke a link: %d %v", st, b)
	}
	// The co-host still decides.
	if st, b := f.decide(f.entryOf(f.peer).ID, "admit", f.bobC); st != 200 {
		t.Errorf("co-host admits %d %v", st, b)
	}
}

// Extra: meetingCanRecord stays with the occurrence's host: a company admin,
// in the call or not, and a co-host are not the host. T044's wider rule
// (recordingMayControl: the host, or a company admin who is in the call)
// feeds the moderation view's canRecord.
func TestMeetingAdminOutsideTheCallCannotRecord(t *testing.T) {
	f := newModerationFixture(t)
	f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, f.alice).Update("role", "admin")
	call := CommunicationCall{ID: f.call, CompanyID: f.cid}
	may := func(user string) bool {
		t.Helper()
		scope, e := conversationAccess(f.s.db, user, f.cid, f.room)
		if e != nil {
			t.Fatal(e)
		}
		ok, e := meetingCanRecord(f.s.db, scope, call)
		if e != nil {
			t.Fatal(e)
		}
		return ok
	}
	if !may(f.owner) {
		t.Fatal("the host may not record")
	}
	if may(f.alice) {
		t.Error("an admin outside the call may record")
	}
	if me := meOf(f.state(f.aliceC)); me["canRecord"] != false {
		t.Errorf("an admin outside the call is offered recording: %v", me)
	}
	f.join(f.aliceC)
	f.join(f.bobC)
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	if may(f.bob) || may(f.alice) {
		t.Error("a co-host or an admin in the call is the host")
	}
	// T044 integration: once the admin's device is connected, the admin may
	// control a recording (and is offered it); the co-host who is no admin
	// still may not.
	f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id IN ?", f.call, []string{f.alice, f.bob}).Update("state", participantMediaActive)
	control := func(user string) bool {
		t.Helper()
		scope, e := conversationAccess(f.s.db, user, f.cid, f.room)
		if e != nil {
			t.Fatal(e)
		}
		var full CommunicationCall
		f.s.db.First(&full, "id=?", f.call)
		ok, e := recordingMayControl(f.s.db, scope, full)
		if e != nil {
			t.Fatal(e)
		}
		return ok
	}
	if !control(f.alice) || control(f.bob) {
		t.Errorf("recordingMayControl: admin in the call %v, co-host %v", control(f.alice), control(f.bob))
	}
	if me := meOf(f.state(f.aliceC)); me["canRecord"] != true {
		t.Errorf("an admin in the call is not offered recording: %v", me)
	}
	if me := meOf(f.state(f.bobC)); me["canRecord"] != false {
		t.Errorf("a co-host is offered recording: %v", me)
	}
}

// Extra: a guest token from before a host restricted the guest is refused at
// the guest transport, and so is one from before the guest was removed.
func TestMeetingOutdatedGuestTokenIsRefused(t *testing.T) {
	f := newModerationFixture(t)
	_, gid, _, claims := f.admittedWithGrant("Supplier Sam")
	jwt, e := signCallToken(claims, testLiveKitSecret)
	if e != nil {
		t.Fatal(e)
	}
	f.must(f.ownerC, "mute", guestTarget(gid))
	if st, code, reached := f.gate(true, jwt); reached || st != 403 || code != "call_token_outdated" {
		t.Fatalf("outdated guest token reached the provider=%v (%d %s)", reached, st, code)
	}
	f.must(f.ownerC, "remove", guestTarget(gid))
	if _, _, reached := f.gate(true, jwt); reached {
		t.Fatal("a removed guest's token reached the provider")
	}
}

// Review of the T039 merge: an organizer who hosts a running call by default
// and hands the meeting over stays in the call as an admitted participant.
func TestMeetingOrganizerTransferKeepsTheFormerOrganizerInTheCall(t *testing.T) {
	f := newModerationFixture(t)
	f.join(f.aliceC)
	host := f.join(f.ownerC)
	var m ConnectMeeting
	f.s.db.First(&m, "id=?", f.meeting)
	financeOK(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/organizer", map[string]any{"userId": f.alice, "expectedVersion": m.Version}, f.ownerC)
	if e := f.s.authorizeCallGrant(t.Context(), host, f.cid, f.call, false); e != nil {
		t.Fatalf("the former organizer's grant stopped: %v", e)
	}
	if e := f.entryOf(f.owner); e.State != lobbyAdmitted {
		t.Fatalf("former organizer entry %+v", e)
	}
}

// Review of the T039 merge: "end for everyone" also ends the meeting for
// guests: live sessions end and a link no longer redeems.
func TestMeetingEndForAllEndsGuestsAndLinks(t *testing.T) {
	f := newModerationFixture(t)
	gC, _, _, _ := f.admittedWithGrant("Supplier Sam")
	token, _ := f.issue(nil)
	now := f.s.meetingNow()
	path := f.root + "/meetings?timeZone=UTC&from=" + now.AddDate(0, 0, -1).Format("2006-01-02") + "&to=" + now.AddDate(0, 0, 1).Format("2006-01-02")
	calendarOccurrence := func() map[string]any {
		t.Helper()
		for _, occurrence := range occurrencesOf(financeOK(t, f.s, "GET", path, nil, f.aliceC)) {
			if occurrence["id"] == f.occurrence {
				return occurrence
			}
		}
		t.Fatal("meeting occurrence missing from invitee calendar")
		return nil
	}
	if occurrence := calendarOccurrence(); occurrence["endedAt"] != nil {
		t.Fatalf("ongoing calendar occurrence reported ended: %v", occurrence)
	}
	f.must(f.ownerC, "end_for_all", nil)
	if occurrence := calendarOccurrence(); occurrence["endedAt"] == nil || occurrence["state"] != meetingScheduled {
		t.Fatalf("expected early end on the calendar without cancelling the occurrence: %v", occurrence)
	}
	if status, _, _ := req(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/guest-links", map[string]any{"occurrenceId": f.occurrence}, f.ownerC); status != 409 {
		t.Fatalf("issuing a link after end for everyone returned %d, want 409", status)
	}
	if st, _, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, gC); st == 200 {
		t.Fatal("guest session survived end for everyone")
	}
	if st := f.redeemStatus(token, "Late Larry"); st == 200 {
		t.Fatal("a link redeemed after end for everyone")
	}
}

// Product owner (2026-12-17): only the host acts on a co-host. A co-host
// cannot mute or stop the camera or screen share of another co-host; the
// host can, and a co-host still can for ordinary participants.
func TestMeetingCohostCannotModerateAnotherCohost(t *testing.T) {
	f := newModerationFixture(t)
	f.join(f.aliceC)
	f.join(f.bobC)
	f.guestFixture.join(f.peerC)
	if st, b := f.decide(f.entryOf(f.peer).ID, "admit", f.ownerC); st != 200 {
		t.Fatalf("admit peer %d %v", st, b)
	}
	f.join(f.peerC)
	f.must(f.ownerC, "promote_cohost", member(f.alice))
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	for _, action := range []string{"mute", "stop_video", "stop_share"} {
		if st, b := f.moderate(f.aliceC, action, member(f.bob)); st != 403 || errorCode(b) != "host_only" {
			t.Errorf("a co-host may %s another co-host: %d %v", action, st, b)
		}
	}
	f.must(f.ownerC, "mute", member(f.bob))
	f.must(f.aliceC, "mute", member(f.peer))
}
