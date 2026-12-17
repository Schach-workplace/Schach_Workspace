package platform

import (
	"net/http"
	"testing"
	"time"
)

// Integration of T041's participant cap with T033 (renewal, handoff), T037
// (guests), T038 (lobby seats) and the stage hook left for T043.

// A person already in the call is never refused by the cap: not on /renew,
// not on /handoff to their other device, not on a token refresh, even when
// the call is above a cap that was lowered meanwhile.
func TestCallCapacityNeverRefusesRenewalOrHandoff(t *testing.T) {
	f, people := capacityFixture(t, 2)
	f.s.opts.CallCapacity = 3
	f.join(t, people[0])
	f.join(t, people[2])
	bobPhone := seatedPerson{f.member, f.phone, f.phoneC}
	reservation := f.join(t, bobPhone)
	if st, b := f.token(t, people[3].cookie, people[3].device); st != 409 || errorCode(b) != "call_full" {
		t.Fatal("the cap does not hold", st, b)
	}
	// Above the cap: three people in, two seats.
	f.s.opts.CallCapacity = 2
	if st, b := f.renew(t, f.phoneC, f.phone, reservation, map[string]any{"cause": "network_change"}); st != 200 || b["renewed"] != true {
		t.Fatal("renewal refused at the cap", st, b)
	}
	if st, b := f.handoff(t, f.webC, f.web); st != 200 || b["handedOff"] != true {
		t.Fatal("handoff refused at the cap", st, b)
	}
	if st, b := f.token(t, f.webC, f.web); st != 200 {
		t.Fatal("token refresh after the handoff refused at the cap", st, b)
	}
	if st, b := f.token(t, people[0].cookie, people[0].device); st != 200 {
		t.Fatal("token refresh of a seated person refused at the cap", st, b)
	}
	if st, b := f.token(t, people[3].cookie, people[3].device); st != 409 || errorCode(b) != "call_full" {
		t.Fatal("a new person joined above the cap", st, b)
	}
}

// T043's hook: an exempt seat (a stage listener) is neither refused nor
// counted against the capped seats.
func TestCallSeatExemptHookSkipsAndDoesNotCount(t *testing.T) {
	f, people := capacityFixture(t, 3)
	f.s.opts.CallCapacity = 2
	listener := people[0].id
	f.s.callSeatExempt = func(call CommunicationCall, seat callSeat) bool {
		return call.ID == f.call && seat.UserID == listener
	}
	f.join(t, people[1])
	f.join(t, people[2])
	f.join(t, people[0]) // at the cap, exempt
	if st, b := f.token(t, people[3].cookie, people[3].device); st != 409 || errorCode(b) != "call_full" {
		t.Fatal("the capped seats are not limited", st, b)
	}
	// Without the hook the listener counts: the call is above its cap.
	f.s.callSeatExempt = nil
	if st, b := f.token(t, people[4].cookie, people[4].device); st != 409 || errorCode(b) != "call_full" {
		t.Fatal("without the hook", st, b)
	}
}

// memberCallToken asks for a meeting call token as a member on a new device.
func (f *guestFixture) memberDevice(c *http.Cookie) string {
	f.t.Helper()
	return financeOK(f.t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Seat"}, c)["id"].(string)
}

func (f *guestFixture) memberToken(c *http.Cookie, device, call string) (int, map[string]any) {
	f.t.Helper()
	st, b, _ := req(f.t, f.s, "POST", f.root+"/calls/"+call+"/token", map[string]any{"deviceId": device}, c)
	return st, b
}

func (f *guestFixture) guestToken(c *http.Cookie) (int, map[string]any) {
	f.t.Helper()
	st, b, _ := guestReq(f.t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, c)
	return st, b
}

func (f *guestFixture) admittedGuest(name string) *http.Cookie {
	f.t.Helper()
	token, _ := f.issue(nil)
	c, b := f.redeem(token, name)
	f.admit(f.guestID(b))
	return c
}

// Guests take seats like members. Everyone is admitted to the meeting first
// (under the default cap), then the call's cap is lowered: with the host, one
// guest and one member inside, the next member and the next guest are both
// refused; the guest inside renews its grant; a guest who leaves frees a seat.
func TestCallCapacityCountsMeetingGuests(t *testing.T) {
	f := newGuestFixture(t)
	call := f.startCall()
	for _, c := range []*http.Cookie{f.aliceC, f.bobC} {
		view := financeOK(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/lobby/join", map[string]any{"occurrenceId": f.occurrence}, c)
		if view["you"].(map[string]any)["state"] != lobbyAdmitted {
			t.Fatal("invited member not admitted", view)
		}
	}
	first, second := f.admittedGuest("First"), f.admittedGuest("Second")
	owner, alice, bob := f.memberDevice(f.ownerC), f.memberDevice(f.aliceC), f.memberDevice(f.bobC)
	f.s.opts.CallCapacity = 3
	if st, b := f.memberToken(f.ownerC, owner, call); st != 200 {
		t.Fatal("host", st, b)
	}
	if st, b := f.guestToken(first); st != 200 {
		t.Fatal("first guest", st, b)
	}
	if st, b := f.memberToken(f.aliceC, alice, call); st != 200 {
		t.Fatal("alice", st, b)
	}
	if st, b := f.memberToken(f.bobC, bob, call); st != 409 || errorCode(b) != "call_full" {
		t.Fatal("a member joined a call full with a guest", st, b)
	}
	if st, b := f.guestToken(second); st != 409 || errorCode(b) != "call_full" {
		t.Fatal("a guest joined a full call", st, b)
	}
	var grants int64
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("call_id=? AND active=?", call, true).Count(&grants)
	if grants != 1 {
		t.Fatal("a refused guest holds a grant", grants)
	}
	// The guest inside renews its grant at the cap, and so do members.
	if st, b := f.guestToken(first); st != 200 {
		t.Fatal("guest renewal refused at the cap", st, b)
	}
	if st, b := f.memberToken(f.aliceC, alice, call); st != 200 {
		t.Fatal("member refresh refused at the cap", st, b)
	}
	// The guest leaves: its seat goes to the next guest, not to two people.
	if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/leave", map[string]any{}, first); st != 200 {
		t.Fatal("guest leave", st, b)
	}
	if st, b := f.guestToken(second); st != 200 {
		t.Fatal("second guest after a seat freed", st, b)
	}
	if st, b := f.memberToken(f.bobC, bob, call); st != 409 || errorCode(b) != "call_full" {
		t.Fatal("two people took one seat", st, b)
	}
}

// T038 x T041: the lobby never admits more people than the call can hold, so
// people are refused in the lobby and not after admission. The meeting's own
// limit (default 100) applies when it is the lower one.
func TestMeetingLobbyFollowsTheCallCap(t *testing.T) {
	f := newGuestFixture(t)
	f.startCall()
	f.s.opts.CallCapacity = 3
	join := func(c *http.Cookie) (int, map[string]any) {
		st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/lobby/join", map[string]any{"occurrenceId": f.occurrence}, c)
		return st, b
	}
	if st, b := join(f.aliceC); st != 200 {
		t.Fatal("alice", st, b)
	}
	f.admittedGuest("First") // the host plus two: the call's cap
	if st, b := join(f.bobC); st != 409 || errorCode(b) != "meeting_full" {
		t.Fatal("the lobby admitted past the call cap", st, b)
	}
	token, _ := f.issue(nil)
	_, g := f.redeem(token, "Second")
	var guest ConnectMeetingGuest
	if e := f.s.db.First(&guest, "id=?", f.guestID(g)).Error; e != nil {
		t.Fatal(e)
	}
	if st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/guests/"+guest.ID+"/admit", map[string]any{"expectedVersion": guest.Version}, f.ownerC); st != 409 || errorCode(b) != "meeting_full" {
		t.Fatal("a guest was admitted past the call cap", st, b)
	}
	// The call cap, not the meeting's limit, refused: with room in the call
	// the same request passes.
	f.s.opts.CallCapacity = 0
	if st, b := join(f.bobC); st != 200 {
		t.Fatal("bob under the default cap", st, b)
	}
}

// Review of the T041 merge: a guest whose tab closed without leaving frees
// its seat once the provider no longer lists it and its token has lapsed;
// a guest the provider still lists keeps it.
func TestCallSeatOfAVanishedGuestIsFreed(t *testing.T) {
	f := newGuestFixture(t)
	call := f.startCall()
	first, second := f.admittedGuest("First"), f.admittedGuest("Second")
	owner := f.memberDevice(f.ownerC)
	f.s.opts.CallCapacity = 2
	if st, b := f.memberToken(f.ownerC, owner, call); st != 200 {
		t.Fatal("host", st, b)
	}
	if st, b := f.guestToken(first); st != 200 {
		t.Fatal("first guest", st, b)
	}
	var grant ConnectMeetingGuestGrant
	f.s.db.First(&grant, "call_id=? AND active=?", call, true)
	old := time.Now().UTC().Add(-time.Hour)
	f.s.db.Model(&grant).Updates(map[string]any{"joined_at": old, "expires_at": old})
	var c CommunicationCall
	f.s.db.First(&c, "id=?", call)
	// Still listed by the provider: the seat stays taken.
	if e := markListedParticipants(f.s.db, c, []liveKitParticipant{{Identity: grant.Identity}}, time.Now().UTC()); e != nil {
		t.Fatal(e)
	}
	if st, b := f.guestToken(second); st != 409 || errorCode(b) != "call_full" {
		t.Fatal("a listed guest lost its seat", st, b)
	}
	// Gone from the provider's list: the seat is free.
	if e := markListedParticipants(f.s.db, c, nil, time.Now().UTC()); e != nil {
		t.Fatal(e)
	}
	if st, b := f.guestToken(second); st != 200 {
		t.Fatal("a vanished guest still holds its seat", st, b)
	}
}
