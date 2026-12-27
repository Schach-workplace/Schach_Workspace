package platform

import (
	"fmt"
	"net/http"
	"strings"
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

// QA-041-01/02 and E020, server side, at the product limit: 49 people join,
// four more race for the 50th seat and exactly one gets it. The refused are
// refused on every path, the roster has 50 people, and a seat frees only when
// someone leaves. Run with TEST_DATABASE_URL for real concurrency.
func TestCallCapacityFiftyPeopleAndNotOneMore(t *testing.T) {
	f, people := capacityFixture(t, 51)
	if len(people) != 53 || callCapacityDefault != 50 {
		t.Fatal("fixture", len(people), callCapacityDefault)
	}
	reservations := map[string]string{}
	for _, p := range people[:49] {
		reservations[p.id] = f.join(t, p)
	}
	winner, refused := f.raceForSeat(t, people[49:])
	if len(winner) != 1 || len(refused) != 3 {
		t.Fatalf("50th seat: %d joined, %d refused", len(winner), len(refused))
	}
	last := refused[0]
	for name, path := range map[string]string{"token": "/token", "answer": "/answer"} {
		st, b, _ := req(t, f.s, "POST", f.path(path), map[string]any{"deviceId": last.device}, last.cookie)
		if st != 409 || errorCode(b) != "call_full" || !strings.Contains(fmt.Sprint(b), "50 people") {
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
	if roster := financeOK(t, f.s, "GET", f.path(""), nil, f.ownerC)["participants"].([]any); len(roster) != 50 {
		t.Fatal("roster", len(roster))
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
		t.Fatal("the leaver came back over the cap", st, b)
	}
	// An ended call says so, whatever its size was.
	financeOK(t, f.s, "POST", f.path("/end"), map[string]any{"expectedVersion": f.load(t).Version}, f.ownerC)
	if st, b, _ := req(t, f.s, "POST", f.path("/answer"), map[string]any{"deviceId": gone.device}, gone.cookie); st != 410 || errorCode(b) != "call_ended" {
		t.Fatal("answer after the end", st, b)
	}
}

// raceForSeat lets everyone ask for a token at once.
func (f *lifecycleFixture) raceForSeat(t *testing.T, racers []seatedPerson) (joined, refused []seatedPerson) {
	t.Helper()
	status, code := make([]int, len(racers)), make([]string, len(racers))
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i, p := range racers {
		wg.Add(1)
		go func(i int, p seatedPerson) {
			defer wg.Done()
			<-start
			st, b := f.token(t, p.cookie, p.device)
			status[i], code[i] = st, errorCode(b)
		}(i, p)
	}
	close(start)
	wg.Wait()
	for i, p := range racers {
		switch {
		case status[i] == 200:
			joined = append(joined, p)
		case status[i] == 409 && code[i] == "call_full":
			refused = append(refused, p)
		default:
			t.Fatalf("unexpected outcome %d %s", status[i], code[i])
		}
	}
	return joined, refused
}

// E020 "cap enforced atomically": concurrent joins for the last seat. Run
// with TEST_DATABASE_URL for real concurrency.
func TestCallCapacityLastSeatRace(t *testing.T) {
	f, people := capacityFixture(t, 6)
	f.s.opts.CallCapacity = 3
	f.join(t, people[0])
	f.join(t, people[1])
	joined, refused := f.raceForSeat(t, people[2:])
	if len(joined) != 1 || len(refused) != len(people)-3 {
		t.Fatalf("last seat: %d joined, %d refused", len(joined), len(refused))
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

// Review fix 1: a client that crashed and whose provider "left" webhook was
// lost does not keep its seat until the call ends. The provider's own
// participant list arms the existing expiry; anyone it lists, or who still
// reports, keeps the seat.
func TestCallSeatOfAVanishedClientIsFreed(t *testing.T) {
	f, people := capacityFixture(t, 2)
	f.s.opts.CallCapacity = 3
	identities := []string{}
	for _, p := range people[:3] {
		st, b := f.token(t, p.cookie, p.device)
		if st != 200 {
			t.Fatal("join", st, b)
		}
		identities = append(identities, f.grantIdentity(t, b))
		f.mustReport(t, p.cookie, p.device, b["participant"].(map[string]any)["reservationId"].(string), 1, "media_active", "")
	}
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=?", f.call).Update("joined_at", time.Now().UTC())
	last := people[3]
	sweep := func(at time.Time) {
		if _, e := f.s.RunCallOccupancy(t.Context(), at); e != nil {
			t.Fatal(e)
		}
		if _, e := f.s.RunCallParticipantExpiry(t.Context(), at); e != nil {
			t.Fatal(e)
		}
	}
	now := time.Now().UTC()
	// Everyone listed: nobody expires, however long the call runs.
	f.lk.identities.Store(&identities)
	sweep(now)
	sweep(now.Add(5 * time.Minute))
	if p := f.participant(t, people[2].id); p.State != participantMediaActive || p.ProviderLeftAt != nil {
		t.Fatalf("listed participant %+v", p)
	}
	// The third person's device is gone and no webhook came. One answer of the
	// provider arms the grace; the next listing with the person disarms it.
	gone := append([]string{}, identities[:2]...)
	f.lk.identities.Store(&gone)
	now = now.Add(6 * time.Minute)
	sweep(now)
	if p := f.participant(t, people[2].id); p.State != participantMediaActive || p.ProviderLeftAt == nil {
		t.Fatalf("absent participant not armed %+v", p)
	}
	f.lk.identities.Store(&identities)
	sweep(now.Add(15 * time.Second))
	if p := f.participant(t, people[2].id); p.ProviderLeftAt != nil {
		t.Fatal("a listed participant stays armed")
	}
	f.lk.identities.Store(&gone)
	now = now.Add(time.Minute)
	sweep(now)
	if st, b := f.token(t, last.cookie, last.device); st != 409 || errorCode(b) != "call_full" {
		t.Fatal("seat given away before the grace", st, b)
	}
	// An unreachable provider proves nothing.
	f.lk.fail.Store(true)
	if _, e := f.s.RunCallOccupancy(t.Context(), now.Add(11*time.Second)); e == nil {
		t.Fatal("expected the provider failure")
	}
	f.lk.fail.Store(false)
	sweep(now.Add(callReconnectGrace + time.Second))
	if p := f.participant(t, people[2].id); p.State != participantLeft || p.Reason != "reconnect_timeout" {
		t.Fatalf("vanished participant %+v", p)
	}
	for _, p := range people[:2] {
		if row := f.participant(t, p.id); row.State != participantMediaActive {
			t.Fatalf("present participant %+v", row)
		}
	}
	f.join(t, last)
}

func TestCallCapacityConfiguration(t *testing.T) {
	for raw, want := range map[string]int{"": 0, "2": 2, "40": 40, "150": 150, "500": 500} {
		t.Setenv("CALL_MAX_PARTICIPANTS", raw)
		var o Options
		if e := configureCallCapacity(&o); e != nil || o.CallCapacity != want {
			t.Fatalf("%q: %v %d", raw, e, o.CallCapacity)
		}
	}
	for _, raw := range []string{"1", "0", "-3", "501", "many", "25.5"} {
		t.Setenv("CALL_MAX_PARTICIPANTS", raw)
		if e := configureCallCapacity(&Options{}); e == nil {
			t.Fatalf("%q accepted", raw)
		}
	}
}

func TestMeetingFreeSpeakersConfiguration(t *testing.T) {
	for raw, want := range map[string]int{"": 0, "1": 1, "100": 100, "500": 500} {
		t.Setenv("MEETING_FREE_SPEAKERS", raw)
		var o Options
		if e := configureCallCapacity(&o); e != nil || o.MeetingFreeSpeakers != want {
			t.Fatalf("%q: %v %d", raw, e, o.MeetingFreeSpeakers)
		}
	}
	for _, raw := range []string{"0", "-3", "501", "many"} {
		t.Setenv("MEETING_FREE_SPEAKERS", raw)
		if e := configureCallCapacity(&Options{}); e == nil {
			t.Fatalf("%q accepted", raw)
		}
	}
}
