package platform

import (
	"fmt"
	"net/http"
	"sync"
	"testing"
	"time"
)

type seatedPerson struct {
	id, device string
	cookie     *http.Cookie
}

// capacityFixture is a group call with n people beside Alice and Bob, each
// signed in on one registered device; platforms are mixed (web, Android, iOS).
func capacityFixture(t *testing.T, n int) (*lifecycleFixture, []seatedPerson) {
	t.Helper()
	emails := make([]string, n)
	for i := range emails {
		emails[i] = fmt.Sprintf("seat%02d@example.com", i)
	}
	f := newLifecycleFixture(t, "group", emails...)
	people := []seatedPerson{{f.owner, f.ownerDevice, f.ownerC}, {f.member, f.web, f.webC}}
	for i, c := range f.extraC {
		platform := []string{"web", "android", "ios"}[i%3]
		device := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": platform, "name": "Seat"}, c)["id"].(string)
		people = append(people, seatedPerson{f.extra[i], device, c})
	}
	return f, people
}

// join takes the token and reports media, like a client that entered.
func (f *lifecycleFixture) join(t *testing.T, p seatedPerson) string {
	t.Helper()
	st, b := f.token(t, p.cookie, p.device)
	if st != 200 || b["token"] == "" {
		t.Fatalf("join %s: %d %v", p.id, st, b)
	}
	reservation := b["participant"].(map[string]any)["reservationId"].(string)
	f.mustReport(t, p.cookie, p.device, reservation, 1, "media_active", "")
	return reservation
}

// QA-041-01/02 and E020, server side: 25 people join at the default cap, the
// 26th is refused on every path, and a seat frees only when someone leaves.
func TestCallCapacityTwentySixthSeatIsRefused(t *testing.T) {
	f, people := capacityFixture(t, 24)
	if len(people) != 26 || f.s.callCapacity() != 25 {
		t.Fatal("fixture", len(people), f.s.callCapacity())
	}
	reservations := map[string]string{}
	for _, p := range people[:25] {
		reservations[p.id] = f.join(t, p)
	}
	last := people[25]
	for name, path := range map[string]string{"token": "/token", "answer": "/answer"} {
		st, b, _ := req(t, f.s, "POST", f.path(path), map[string]any{"deviceId": last.device}, last.cookie)
		if st != 409 || errorCode(b) != "call_full" {
			t.Fatalf("%s at the cap: %d %v", name, st, b)
		}
		if b["token"] != nil {
			t.Fatal("a refused join got a token")
		}
	}
	var rows, grants int64
	f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, last.id).Count(&rows)
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=?", f.call, last.id).Count(&grants)
	if rows != 0 || grants != 0 {
		t.Fatal("the refused join left a reservation or grant", rows, grants)
	}
	// People inside are not affected: a token refresh keeps the seat.
	if st, b := f.token(t, people[7].cookie, people[7].device); st != 200 {
		t.Fatal("refresh of a seated person", st, b)
	}
	// Reconnecting keeps the seat too.
	f.mustReport(t, people[8].cookie, people[8].device, reservations[people[8].id], 2, "reconnecting", "network_lost")
	if st, b := f.token(t, last.cookie, last.device); st != 409 || errorCode(b) != "call_full" {
		t.Fatal("a reconnecting person's seat was given away", st, b)
	}
	// Someone leaves: the seat is free once, and the leaver is refused now.
	gone := people[9]
	f.mustReport(t, gone.cookie, gone.device, reservations[gone.id], 2, "left", "user_left")
	f.join(t, last)
	if st, b := f.token(t, gone.cookie, gone.device); st != 409 || errorCode(b) != "call_full" {
		t.Fatal("the leaver came back as the 26th", st, b)
	}
	// An ended call says so, whatever its size was.
	financeOK(t, f.s, "POST", f.path("/end"), map[string]any{"expectedVersion": f.load(t).Version}, f.ownerC)
	if st, b, _ := req(t, f.s, "POST", f.path("/answer"), map[string]any{"deviceId": gone.device}, gone.cookie); st != 410 || errorCode(b) != "call_ended" {
		t.Fatal("answer after the end", st, b)
	}
}

// E020 "cap enforced atomically": concurrent joins for the last seat. Run
// with TEST_DATABASE_URL for real concurrency.
func TestCallCapacityLastSeatRace(t *testing.T) {
	f, people := capacityFixture(t, 6)
	f.s.opts.CallCapacity = 3
	f.join(t, people[0])
	f.join(t, people[1])
	racers := people[2:]
	type outcome struct {
		status int
		code   string
	}
	results := make(chan outcome, len(racers))
	start := make(chan struct{})
	var wg sync.WaitGroup
	for _, p := range racers {
		wg.Add(1)
		go func(p seatedPerson) {
			defer wg.Done()
			<-start
			st, b := f.token(t, p.cookie, p.device)
			results <- outcome{st, errorCode(b)}
		}(p)
	}
	close(start)
	wg.Wait()
	close(results)
	won, full := 0, 0
	for r := range results {
		switch {
		case r.status == 200:
			won++
		case r.status == 409 && r.code == "call_full":
			full++
		default:
			t.Fatalf("unexpected outcome %+v", r)
		}
	}
	if won != 1 || full != len(racers)-1 {
		t.Fatalf("last seat: %d joined, %d refused", won, full)
	}
	var live int64
	f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND device_id<>'' AND state IN ?", f.call, liveParticipantStates).Count(&live)
	if live != 3 {
		t.Fatal("seats taken", live)
	}
}

// A person, not a device, takes a seat, and an issued token holds it as long
// as the token works.
func TestCallSeatHoldAndDeviceTakeover(t *testing.T) {
	f, people := capacityFixture(t, 1)
	f.s.opts.CallCapacity = 2
	f.join(t, people[0])
	if st, _, _ := f.answer(t, f.webC, f.web); st != 200 {
		t.Fatal("answer", st)
	}
	// Bob's phone is refused for the reservation, not for the size.
	if st, b := f.token(t, f.phoneC, f.phone); st != 409 || errorCode(b) != "answered_elsewhere" {
		t.Fatal("own second device", st, b)
	}
	third := people[2]
	reserved := func(ago time.Duration) {
		at := time.Now().UTC().Add(-ago)
		if e := f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, f.member).UpdateColumns(map[string]any{"reserved_at": at, "updated_at": at}).Error; e != nil {
			t.Fatal(e)
		}
	}
	// Past the connect window the token still works, so the seat is held...
	reserved(callConnectWindow + time.Second)
	if st, b := f.token(t, third.cookie, third.device); st != 409 || errorCode(b) != "call_full" {
		t.Fatal("seat of a usable token", st, b)
	}
	// ... but Bob's own phone may take it over.
	if st, b := f.token(t, f.phoneC, f.phone); st != 200 {
		t.Fatal("takeover at the cap", st, b)
	}
	// Once the token is dead the seat is free, and Bob needs a new one.
	reserved(callSeatHold + time.Second)
	f.join(t, third)
	if st, b := f.token(t, f.phoneC, f.phone); st != 409 || errorCode(b) != "call_full" {
		t.Fatal("expired reservation came back over the cap", st, b)
	}
}

func TestCallCapacityConfiguration(t *testing.T) {
	for raw, want := range map[string]int{"": 0, "2": 2, "40": 40, "150": 150} {
		t.Setenv("CALL_MAX_PARTICIPANTS", raw)
		var o Options
		if e := configureCallCapacity(&o); e != nil || o.CallCapacity != want {
			t.Fatalf("%q: %v %d", raw, e, o.CallCapacity)
		}
	}
	for _, raw := range []string{"1", "0", "-3", "151", "many", "25.5"} {
		t.Setenv("CALL_MAX_PARTICIPANTS", raw)
		if e := configureCallCapacity(&Options{}); e == nil {
			t.Fatalf("%q accepted", raw)
		}
	}
}
