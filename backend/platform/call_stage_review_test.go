package platform

import (
	"fmt"
	"net/http"
	"net/url"
	"os"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"
)

// Review fix round 1. Each test reproduces one finding.

// stageClock is the column the demotion deadline runs from.
const stageClock = "unconfirmed_since"

func (f *stageFixture) backdate(t *testing.T, call, user string, by time.Duration) {
	t.Helper()
	if e := f.s.db.Model(&ConnectStageParticipant{}).Where("call_id=? AND user_id=?", call, user).UpdateColumn(stageClock, time.Now().UTC().Add(-by)).Error; e != nil {
		t.Fatal(e)
	}
}

// I1: a seat stops counting 30 s after the token was made, but the token is
// valid for 120 s. Six people, three places: the first three let their seats
// lapse, three others take them, and then all six connect.
func TestStageLapsedSeatCannotConnect(t *testing.T) {
	f := newGatewayFixture(t)
	if e := f.s.db.Model(&CommunicationVoiceRoom{}).Where("conversation_id=?", f.conv).Update("audience_cap", 3).Error; e != nil {
		t.Fatal(e)
	}
	cookies, devices := f.crowd(t, 6)
	tokens := make([]string, 6)
	for i := range cookies {
		if i == 3 {
			old := time.Now().UTC().Add(-callConnectWindow - time.Second)
			f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND state=?", f.call, participantAccepted).UpdateColumns(map[string]any{"reserved_at": old, "updated_at": old})
		}
		tokens[i], _ = f.token(t, cookies[i], devices[i])
	}
	for i, token := range tokens {
		st, code := f.dial(t, token)
		if i < 3 && (st != 403 || code != "call_seat_lapsed") {
			t.Errorf("lapsed seat %d connected: %d %s", i, st, code)
		}
		if i >= 3 && st != 101 {
			t.Errorf("held seat %d refused: %d %s", i, st, code)
		}
	}
	// Asking again is a new admission: the stage is full now.
	if st, b := f.enter(t, f.call, cookies[0], devices[0]); st != 409 || errorCode(b) != "stage_full" {
		t.Fatalf("asking again %d %v", st, b)
	}
}

// A lapsed seat is free to be taken again by the same device while there is
// room, whatever state it lapsed in.
func TestStageLapsedSeatCanBeTakenAgain(t *testing.T) {
	f := newGatewayFixture(t)
	for _, state := range []string{participantAccepted, participantConnecting} {
		f.token(t, f.bobC, f.bobD)
		old := time.Now().UTC().Add(-callConnectWindow - time.Second)
		f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, f.bob).UpdateColumns(map[string]any{"state": state, "reserved_at": old, "updated_at": old})
		token, _ := f.token(t, f.bobC, f.bobD)
		if st, code := f.dial(t, token); st != 101 {
			t.Fatalf("%s: the fresh token answered %d %s", state, st, code)
		}
	}
}

// I2: while the provider does not confirm a demotion, reconnecting does not
// move the ten-second deadline.
func TestStageDemotionDeadlineSurvivesReconnects(t *testing.T) {
	f := newGatewayFixture(t)
	listener, claims := f.token(t, f.bobC, f.bobD)
	f.dial(t, listener)
	f.mustAct(t, f.call, f.bobC, "request", "", true)
	f.mustAct(t, f.call, f.aliceC, "approve", f.bob, true)
	f.drain(t)
	f.provider.fail = true
	f.mustAct(t, f.call, f.aliceC, "demote", f.bob, true)
	_, _ = f.s.RunMeetingProviderOps(t.Context())
	f.backdate(t, f.call, f.bob, stageDemotionGrace-2*time.Second)
	if st, code := f.dial(t, listener); st != 101 {
		t.Fatalf("inside the grace %d %s", st, code)
	}
	var p ConnectStageParticipant
	f.s.db.First(&p, "call_id=? AND user_id=?", f.call, f.bob)
	// The original deadline passes.
	f.backdate(t, f.call, f.bob, stageDemotionGrace+time.Second)
	if f.connects(t, f.call, claims, false) {
		t.Error("the reconnect postponed the deadline")
	}
	if st, _ := f.dial(t, listener); st != 403 {
		t.Errorf("a new connection after the deadline: %d", st)
	}
}

// publicStage is a stage in a public channel that Eve reads without joining.
func publicStage(t *testing.T, audienceCap int) *stageFixture {
	t.Helper()
	f := newStageFixture(t, 10)
	f.conv = financeOK(t, f.s, "POST", f.root+"/conversations", map[string]any{"title": "All hands", "kind": "channel", "public": true, "participantIds": []string{f.alice}}, f.aliceC)["id"].(string)
	financeOK(t, f.s, "POST", f.roomPath(), map[string]any{"name": "Town hall", "stage": true, "audienceCap": audienceCap}, f.aliceC)
	return f
}

// I3: a reader registers, then joins the channel. The registration goes with
// them, and their own row never counts against them.
func TestWebinarRegistrationSurvivesJoiningTheChannel(t *testing.T) {
	f := publicStage(t, 1)
	f.webinar(t, true)
	if st, b := f.register(t, f.eveC, "before joining"); st != 200 {
		t.Fatalf("a reader registers %d %v", st, b)
	}
	channel := f.root + "/conversations/" + f.conv
	financeOK(t, f.s, "POST", channel+"/join", map[string]any{}, f.eveC)
	if b := financeOK(t, f.s, "GET", f.webinarPath(), nil, f.eveC); b["registered"] != true {
		t.Errorf("joining the channel lost the registration: %v", b)
	}
	if st, b := f.register(t, f.eveC, "changed"); st != 200 {
		t.Errorf("their own place counts against them: %d %v", st, b)
	}
	call := f.open(t)
	if st, b := f.enter(t, call, f.eveC, f.eveD); st != 200 {
		t.Errorf("the registered person is refused: %d %v", st, b)
	}
	// Leaving is a loss of access: the registration ends and stays ended.
	financeOK(t, f.s, "POST", channel+"/leave", map[string]any{}, f.eveC)
	financeOK(t, f.s, "POST", channel+"/join", map[string]any{}, f.eveC)
	if b := financeOK(t, f.s, "GET", f.webinarPath(), nil, f.eveC); b["registered"] != false {
		t.Errorf("a registration came back after leaving: %v", b)
	}
	var rows int64
	f.s.db.Model(&ConnectWebinarRegistration{}).Count(&rows)
	if rows != 0 {
		t.Errorf("%d rows left after leaving", rows)
	}
}

// I4: joins of one busy room never hold the whole connection pool (8 in this
// test database, 20 in the server). PostgreSQL only: SQLite has no row locks.
func TestStageJoinStormLeavesConnectionsForOthers(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("needs PostgreSQL row locks")
	}
	f := newStageFixture(t, 30)
	call := f.open(t)
	cookies, devices := f.crowd(t, 12)
	locked, release := make(chan struct{}), make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(1)
	go func() { // a slow writer holds the room
		defer wg.Done()
		_ = f.s.db.Transaction(func(tx *gorm.DB) error {
			var c Conversation
			e := lockCommunicationRow(tx, "UPDATE").First(&c, "id=?", f.conv).Error
			close(locked)
			<-release
			return e
		})
	}()
	<-locked
	codes := make([]int, len(cookies))
	for i := range cookies {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes[i], _, _ = req(t, f.s, "POST", f.root+"/calls/"+call+"/token", map[string]any{"deviceId": devices[i], "lifecycleReports": true, "stage": true}, cookies[i])
		}()
	}
	time.Sleep(time.Second)
	answered := make(chan int, 1)
	go func() {
		st, _, _ := req(t, f.s, "GET", f.root+"/conversations", nil, f.carolC)
		answered <- st
	}()
	select {
	case st := <-answered:
		if st != 200 {
			t.Errorf("an unrelated request answered %d", st)
		}
	case <-time.After(3 * time.Second):
		t.Error("an unrelated request waits behind the joins of one room")
	}
	close(release)
	wg.Wait()
	joined, busy := 0, 0
	for _, code := range codes {
		switch code {
		case 200:
			joined++
		case 503:
			busy++
		default:
			t.Errorf("a join answered %d", code)
		}
	}
	if joined == 0 || busy == 0 {
		t.Errorf("%d joined, %d told to retry", joined, busy)
	}
}

// Minor: two tabs of one browser are one device. The tab that lost its place
// rejoins by itself; it must not take the place back.
func TestStageRejoinDoesNotEvictAnotherTab(t *testing.T) {
	f := newGatewayFixture(t)
	path := f.root + "/calls/" + f.call + "/token"
	ask := func(rejoinOf string) (int, map[string]any) {
		body := map[string]any{"deviceId": f.bobD, "lifecycleReports": true, "stage": true}
		if rejoinOf != "" {
			body["rejoinOf"] = rejoinOf
		}
		st, b, _ := req(t, f.s, "POST", path, body, f.bobC)
		return st, b
	}
	_, first := ask("")
	tabA, _ := first["grantId"].(string)
	if st, b := ask(tabA); st != 200 {
		t.Fatalf("a tab rejoins its own place: %d %v", st, b)
	} else {
		tabA, _ = b["grantId"].(string)
	}
	_, second := ask("")
	tabB, _ := second["grantId"].(string)
	if st, b := ask(tabA); st != 409 || errorCode(b) != "joined_in_another_tab" {
		t.Fatalf("the first tab took the place back: %d %v", st, b)
	}
	if st, code := f.dial(t, second["token"].(string)); tabB == "" || st != 101 {
		t.Fatalf("the second tab was evicted: %d %s", st, code)
	}
}

// fillerMember gives a row-only test participant the company membership its
// participant row needs (communication_call_participants references
// memberships on PostgreSQL). withUser: the user row already exists.
func (f *stageFixture) fillerMember(t *testing.T, id string, withUser bool) {
	t.Helper()
	if !withUser {
		if e := f.s.db.Create(&User{ID: id, Name: id, Email: id + "@example.com", SessionEpoch: 1}).Error; e != nil {
			t.Fatal(e)
		}
	}
	if e := f.s.db.Create(&Membership{ID: "mem_" + id, CompanyID: f.cid, UserID: id, Role: "member", Active: true}).Error; e != nil {
		t.Fatal(e)
	}
}

// Minor: a speaker who left does not come back over the speaker limit.
func TestStageReturningSpeakerRespectsTheLimit(t *testing.T) {
	f := newStageFixture(t, 10)
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.mustEnter(t, call, f.bobC, f.bobD)
	f.mustAct(t, call, f.bobC, "request", "", true)
	f.mustAct(t, call, f.aliceC, "approve", f.bob, true)
	f.report(t, call, f.bobC, f.bobD, "left")
	now := time.Now().UTC()
	for i := 0; i < maxStageSpeakers-1; i++ { // with Alice, the stage is full
		id := fmt.Sprint("filler", i)
		f.fillerMember(t, id, false)
		f.s.db.Create(&CommunicationCallParticipant{CallID: call, UserID: id, CompanyID: f.cid, ConversationID: f.conv, State: participantMediaActive, DeviceID: id, Version: 1, CreatedAt: now, UpdatedAt: now})
		f.s.db.Create(&ConnectStageParticipant{CallID: call, UserID: id, CompanyID: f.cid, ConversationID: f.conv, Role: stageSpeaker, Revision: 1, UpdatedAt: now})
	}
	if claims := f.mustEnter(t, call, f.bobC, f.bobD); claims.Video["canPublish"] != false {
		t.Fatal("a returning speaker joined over the speaker limit")
	}
	if n := len(stageUsers(f.stage(t, call, f.aliceC), "speakers")); n != maxStageSpeakers {
		t.Fatalf("%d speakers", n)
	}
}

// Minor: moderation may move someone to a full audience, and moderators are
// told that it is over its limit.
func TestStageAudienceOverTheLimitIsShown(t *testing.T) {
	f := newStageFixture(t, 1)
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.mustEnter(t, call, f.bobC, f.bobD)
	f.mustAct(t, call, f.bobC, "request", "", true)
	f.mustAct(t, call, f.aliceC, "approve", f.bob, true)
	f.mustEnter(t, call, f.carolC, f.carolD)
	view := f.mustAct(t, call, f.aliceC, "demote", f.bob, true)
	if view["audience"] != float64(2) || view["overLimit"] != float64(1) {
		t.Fatalf("over the limit unnoticed: %v", view)
	}
	if carol := f.stage(t, call, f.carolC); carol["overLimit"] != nil {
		t.Fatalf("a listener sees the moderators' notice: %v", carol)
	}
}

// Minor: moderators reach every listener, by page and by name.
func TestStageListenerSearchAndPages(t *testing.T) {
	f := newStageFixture(t, 10)
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	now := time.Now().UTC()
	for i := 0; i < 60; i++ {
		id := fmt.Sprintf("usr_filler%02d", i)
		if e := f.s.db.Create(&User{ID: id, Name: fmt.Sprintf("Filler %02d%%", i), Email: id + "@example.com", SessionEpoch: 1}).Error; e != nil {
			t.Fatal(e)
		}
		f.fillerMember(t, id, true)
		f.s.db.Create(&CommunicationCallParticipant{CallID: call, UserID: id, CompanyID: f.cid, ConversationID: f.conv, State: participantMediaActive, DeviceID: id, Version: 1, CreatedAt: now, UpdatedAt: now})
	}
	list := func(c *http.Cookie, query string) (int, []any, string) {
		st, b, _ := req(t, f.s, "GET", f.root+"/calls/"+call+"/stage/listeners?"+query, nil, c)
		next, _ := b["next"].(string)
		return st, asList(b["listeners"]), next
	}
	seen, after := map[string]bool{}, ""
	for page := 0; page < 5; page++ {
		st, rows, next := list(f.aliceC, "after="+after)
		if st != 200 {
			t.Fatalf("page %d: %d", page, st)
		}
		for _, raw := range rows {
			seen[raw.(map[string]any)["userId"].(string)] = true
		}
		if after = next; next == "" {
			break
		}
	}
	if len(seen) != 60 || after != "" {
		t.Fatalf("%d listeners over the pages", len(seen))
	}
	if _, rows, _ := list(f.aliceC, "q="+url.QueryEscape("FILLER 42")); len(rows) != 1 || rows[0].(map[string]any)["name"] != "Filler 42%" {
		t.Fatalf("search %v", rows)
	}
	if _, rows, _ := list(f.aliceC, "q="+url.QueryEscape("_iller")); len(rows) != 0 {
		t.Fatalf("a wildcard was not taken literally: %v", rows)
	}
	for who, c := range map[string]*http.Cookie{"member": f.bobC, "outsider": f.eveC} {
		if st, rows, _ := list(c, ""); len(rows) != 0 || (who == "member" && st != 403) || (who == "outsider" && st != 404) {
			t.Fatalf("%s reads the listeners: %d", who, st)
		}
	}
}
