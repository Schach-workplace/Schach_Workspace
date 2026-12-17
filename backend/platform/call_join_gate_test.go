package platform

import (
	"context"
	"os"
	"regexp"
	"strconv"
	"testing"
	"time"
)

// The gate bounds each room and the total, forgets idle rooms and lets a
// waiting request in when a slot comes free.
func TestCallJoinGate(t *testing.T) {
	g := newCallJoinGate()
	hold := func(room string, n int) []func() {
		out := []func(){}
		for i := 0; i < n; i++ {
			release, ok := g.enter(t.Context(), room, 0)
			if !ok {
				t.Fatalf("%s: slot %d refused", room, i)
			}
			out = append(out, release)
		}
		return out
	}
	a := hold("a", callRoomSlots)
	if _, ok := g.enter(t.Context(), "a", 10*time.Millisecond); ok {
		t.Fatal("a room got more than its slots")
	}
	b := hold("b", callRoomSlots)
	c := hold("c", callTotalSlots-2*callRoomSlots)
	if _, ok := g.enter(t.Context(), "d", 10*time.Millisecond); ok {
		t.Fatal("the total was passed")
	}
	if len(g.rooms) != 3 {
		t.Fatalf("refused rooms are kept: %d", len(g.rooms))
	}
	cancelled, cancel := context.WithCancel(t.Context())
	cancel()
	if _, ok := g.enter(cancelled, "a", time.Minute); ok {
		t.Fatal("an ended request entered")
	}
	waited := make(chan bool, 1)
	go func() {
		release, ok := g.enter(context.Background(), "a", 10*time.Second)
		if ok {
			release()
		}
		waited <- ok
	}()
	a[0]()
	if !<-waited {
		t.Fatal("a free slot was not given to the waiting request")
	}
	for _, release := range append(append(a[1:], b...), c...) {
		release()
	}
	if len(g.rooms) != 0 || len(g.total) != 0 {
		t.Fatalf("after release: %d rooms, %d slots", len(g.rooms), len(g.total))
	}
}

// A stage join is turned away quickly with a retry hint while its room is
// busy; another room is not affected.
func TestStageBusyAnswersQuickly(t *testing.T) {
	f := newStageFixture(t, 10)
	call := f.open(t)
	for i := 0; i < callRoomSlots; i++ {
		release, ok := f.s.callJoins.enter(t.Context(), f.cid+"/"+f.conv, 0)
		if !ok {
			t.Fatal("slot")
		}
		defer release()
	}
	started := time.Now()
	st, b, w := req(t, f.s, "POST", f.root+"/calls/"+call+"/token", map[string]any{"deviceId": f.bobD, "lifecycleReports": true, "stage": true}, f.bobC)
	if st != 503 || errorCode(b) != "stage_busy" || w.Header().Get("Retry-After") == "" || time.Since(started) > 5*time.Second {
		t.Fatalf("busy join %d %v after %s", st, b, time.Since(started))
	}
	group := newConversation(t, f.s, f.aliceC, f.cid, []string{f.alice, f.bob}, "group")
	if st, b, _ := req(t, f.s, "POST", f.root+"/conversations/"+group+"/huddle", map[string]any{}, f.bobC); st != 200 {
		t.Fatalf("another room is held up: %d %v", st, b)
	}
}

// The clients offer the same audience ceiling as the server accepts.
func TestStageAudienceCeilingMatchesClients(t *testing.T) {
	raw, e := os.ReadFile("../../shared/communication/stage.ts")
	if e != nil {
		t.Fatal(e)
	}
	m := regexp.MustCompile(`STAGE_MAX_AUDIENCE = (\d+)`).FindSubmatch(raw)
	if m == nil || string(m[1]) != strconv.Itoa(maxStageAudienceCap) {
		t.Fatalf("ceiling drift: shared %s, server %d", m, maxStageAudienceCap)
	}
}
