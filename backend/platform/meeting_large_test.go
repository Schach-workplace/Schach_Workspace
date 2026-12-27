package platform

import (
	"bytes"
	"fmt"
	"net/http"
	"os"
	"slices"
	"testing"
	"time"

	"gorm.io/gorm"
)

// largeFixture: a running meeting in which only the first person comes in
// with a microphone and a camera; everybody after them is one too many.
func largeFixture(t *testing.T) *moderationFixture {
	t.Helper()
	f := newModerationFixture(t)
	f.s.opts.MeetingFreeSpeakers = 1
	return f
}

func (f *moderationFixture) myself(c *http.Cookie) map[string]any {
	f.t.Helper()
	return f.state(c)["me"].(map[string]any)
}

func TestLargeMeetingPeopleAfterTheFirstOnesListen(t *testing.T) {
	f := largeFixture(t)
	if got := sourcesOf(f.join(f.ownerC)); !slices.Contains(got, "microphone") {
		t.Fatalf("host %v", got)
	}
	if got := sourcesOf(f.join(f.aliceC)); len(got) != 0 {
		t.Fatalf("a listener may publish %v", got)
	}
	if me := f.myself(f.aliceC); me["listener"] != true || me["audioMuted"] != true || me["videoStopped"] != true || me["shareStopped"] != true || me["canUnmute"] != false {
		t.Fatalf("listener state %v", me)
	}
	// Neither the microphone nor the camera comes back without the host, and
	// the host's general "people may unmute" is not meant for listeners.
	f.must(f.ownerC, "mute_all", map[string]any{"allowUnmute": true})
	for _, action := range []string{"unmute_self", "start_video_self"} {
		if st, b := f.moderate(f.aliceC, action, nil); st != 409 && st != 403 || errorCode(b) != "listener" {
			t.Fatalf("%s: %d %v", action, st, b)
		}
	}
	// A new token for somebody inside changes nothing.
	if _, again, _ := f.token(f.aliceC); len(sourcesOf(again)) != 0 {
		t.Fatalf("renewed %v", sourcesOf(again))
	}

	// The host lets Alice speak: she turns on the microphone and the camera
	// herself, and presents only when the host allows that too.
	f.must(f.ownerC, "request_unmute", member(f.alice))
	if me := f.myself(f.aliceC); me["listener"] != false || me["canUnmute"] != true || me["audioMuted"] != true {
		t.Fatalf("invited to speak %v", me)
	}
	f.must(f.aliceC, "unmute_self", nil)
	f.must(f.aliceC, "start_video_self", nil)
	if _, now, _ := f.token(f.aliceC); !slices.Equal(sourcesOf(now), []string{"microphone", "camera"}) {
		t.Fatalf("speaker %v", sourcesOf(now))
	}
	f.must(f.ownerC, "allow_share", member(f.alice))
	if _, now, _ := f.token(f.aliceC); !slices.Contains(sourcesOf(now), "screen_share") {
		t.Fatalf("presenter %v", sourcesOf(now))
	}
}

func TestLargeMeetingCohostIsNoListener(t *testing.T) {
	f := largeFixture(t)
	f.join(f.ownerC)
	f.join(f.bobC)
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	if me := f.myself(f.bobC); me["listener"] != false || me["shareStopped"] != false || me["canUnmute"] != true {
		t.Fatalf("co-host %v", me)
	}
	f.must(f.bobC, "unmute_self", nil)
	f.must(f.bobC, "start_video_self", nil)
	if _, now, _ := f.token(f.bobC); len(sourcesOf(now)) != 4 {
		t.Fatalf("co-host may publish %v", sourcesOf(now))
	}
}

func TestLargeMeetingListenerComesBackWhenThereIsRoom(t *testing.T) {
	f := largeFixture(t)
	f.join(f.ownerC)
	f.join(f.aliceC)
	leave := func(user string) { // and stays away for longer than a short reconnect
		if e := f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, user).Update("state", participantLeft).Error; e != nil {
			t.Fatal(e)
		}
		if e := f.s.db.Model(&ConnectMeetingParticipant{}).Where("occurrence_id=? AND principal_id=?", f.occurrence, user).Update("in_call_at", time.Now().UTC().Add(-time.Minute)).Error; e != nil {
			t.Fatal(e)
		}
	}
	leave(f.alice)
	f.s.opts.MeetingFreeSpeakers = 0 // everybody
	if got := sourcesOf(f.join(f.aliceC)); len(got) != 4 {
		t.Fatalf("with room again %v", got)
	}
	if me := f.myself(f.aliceC); me["listener"] != false || me["audioMuted"] != false {
		t.Fatalf("still a listener %v", me)
	}
	// Once a speaker, always a speaker: a lost network does not make her listen.
	leave(f.alice)
	f.s.opts.MeetingFreeSpeakers = 1
	if got := sourcesOf(f.join(f.aliceC)); len(got) != 4 {
		t.Fatalf("a speaker came back as a listener %v", got)
	}
	// The audio lock of the host holds a listener who comes back with room.
	f.join(f.bobC)
	f.must(f.ownerC, "mute_all", map[string]any{"allowUnmute": false})
	leave(f.bob)
	f.s.opts.MeetingFreeSpeakers = 0
	if got := sourcesOf(f.join(f.bobC)); slices.Contains(got, "microphone") || !slices.Contains(got, "camera") {
		t.Fatalf("with the audio lock %v", got)
	}
}

func TestLargeMeetingGuestListens(t *testing.T) {
	f := largeFixture(t)
	f.join(f.ownerC)
	guest := f.admittedGuest("Suresh")
	st, b := f.guestToken(guest)
	if st != 200 {
		t.Fatal(st, b)
	}
	claims, e := parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey)
	if e != nil || len(sourcesOf(claims)) != 0 {
		t.Fatalf("guest may publish %v %v", sourcesOf(claims), e)
	}
	for _, action := range []string{"unmute", "start_video"} {
		if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/media", map[string]any{"action": action}, guest); st == 200 || errorCode(b) != "listener" {
			t.Fatalf("%s: %d %v", action, st, b)
		}
	}
}

// A call without a meeting has no host who could keep hundreds quiet.
func TestCallWithoutMeetingStaysAtFifty(t *testing.T) {
	f, _ := capacityFixture(t, 1)
	var call CommunicationCall
	if e := f.s.db.First(&call, "id=?", f.call).Error; e != nil {
		t.Fatal(e)
	}
	if n, e := f.s.callCapacityOf(f.s.db, call); e != nil || n != 50 || f.s.callCapacity() != 500 {
		t.Fatal(n, f.s.callCapacity(), e)
	}
	f.s.opts.CallCapacity = 20
	if n, e := f.s.callCapacityOf(f.s.db, call); e != nil || n != 20 {
		t.Fatal(n, e)
	}
}

func TestCallOfMeetingHoldsFiveHundred(t *testing.T) {
	m := newModerationFixture(t)
	var call CommunicationCall
	if e := m.s.db.First(&call, "id=?", m.call).Error; e != nil {
		t.Fatal(e)
	}
	if n, e := m.s.callCapacityOf(m.s.db, call); e != nil || n != 500 {
		t.Fatal(n, e)
	}
}

func TestMigration129MirrorsAndCoversModels(t *testing.T) {
	var up []byte
	for _, name := range []string{"129_large_meetings.up.sql", "129_large_meetings.down.sql"} {
		a, e := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e, e2)
		}
		if up == nil {
			up = a
		}
	}
	s, _ := testServer(t)
	statement := &gorm.Statement{DB: s.db}
	if e := statement.Parse(&ConnectMeetingParticipant{}); e != nil || statement.Schema.LookUpField("listener") == nil {
		t.Fatal("no listener column in the model", e)
	}
	if !bytes.Contains(up, []byte("ADD COLUMN listener boolean NOT NULL DEFAULT false;")) {
		t.Fatal("migration 129 does not add listener")
	}
}

// The real numbers: 499 people are inside, one more fits and may speak, and the
// next one is refused by name of the limit. The host can still read the list.
func TestLargeMeetingFiveHundredAndNotOneMore(t *testing.T) {
	f := newModerationFixture(t)
	f.join(f.ownerC)
	now := time.Now().UTC()
	users, members, seats, entries, people := []User{}, []Membership{}, []CommunicationCallParticipant{}, []ConnectMeetingLobbyEntry{}, []ConnectMeetingParticipant{}
	for i := range 498 {
		id := fmt.Sprintf("u-many-%03d", i)
		users = append(users, User{ID: id, Name: fmt.Sprintf("Person %03d", i), Email: id + "@example.com"})
		members = append(members, Membership{ID: newID("mem"), CompanyID: f.cid, UserID: id, EmployeeID: id, Role: "member", Active: true, Version: 1, AccessEpoch: 1})
		seats = append(seats, CommunicationCallParticipant{CallID: f.call, UserID: id, CompanyID: f.cid, ConversationID: f.room, Version: 1, DeviceID: "d-" + id, State: participantMediaActive, CreatedAt: now, UpdatedAt: now})
		entries = append(entries, ConnectMeetingLobbyEntry{ID: newID("mlbe"), CompanyID: f.cid, MeetingID: f.meeting, OccurrenceID: f.occurrence, ConversationID: f.room, UserID: id, State: lobbyAdmitted, Version: 1, CreatedAt: now})
		people = append(people, ConnectMeetingParticipant{OccurrenceID: f.occurrence, PrincipalID: id, CompanyID: f.cid, MeetingID: f.meeting, ConversationID: f.room, PrincipalKind: principalMember, Role: meetingRoleParticipant, CallID: f.call, JoinedAt: &now, InCallAt: &now, Version: 1, UpdatedAt: now})
	}
	for _, rows := range []any{&users, &members, &seats, &entries, &people} {
		if e := f.s.db.Session(&gorm.Session{SkipHooks: true}).CreateInBatches(rows, 40).Error; e != nil {
			t.Fatal(e)
		}
	}
	started := time.Now()
	if got := sourcesOf(f.join(f.aliceC)); len(got) != 4 {
		t.Fatalf("person 500 may publish only %v", got)
	}
	joined := time.Since(started)
	if st, _, b := f.token(f.bobC); st != 409 || errorCode(b) != "meeting_full" && errorCode(b) != "call_full" {
		t.Fatalf("person 501: %d %v", st, b)
	}
	started = time.Now()
	view := f.state(f.ownerC)
	if n := len(view["participants"].([]any)); n < 500 {
		t.Fatalf("the host sees %d people", n)
	}
	t.Logf("person 500 came in after %s, the list of the host took %s", joined, time.Since(started))
}
