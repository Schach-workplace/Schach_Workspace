package platform

import (
	"bytes"
	"fmt"
	"net/http"
	"os"
	"slices"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"
)

// U-CALL-15 (M8-T15): invited people, busy, voice call to video, ask to
// unmute and one presenter.

func (f *lifecycleFixture) ask(t *testing.T, c *http.Cookie, action string, body map[string]any) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, f.s, "POST", f.path("/"+action), body, c)
	return st, b
}

func (f *lifecycleFixture) view(t *testing.T, c *http.Cookie) map[string]any {
	t.Helper()
	return financeOK(t, f.s, "GET", f.path(""), nil, c)
}

// groupCall is a running group call: the owner and Bob are in it, Carol is
// invited and has a device.
func groupCall(t *testing.T) (f *lifecycleFixture, owner, bob, carol seatedPerson) {
	t.Helper()
	f = newLifecycleFixture(t, "group", "carol@example.com")
	device := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Carol web"}, f.extraC[0])["id"].(string)
	owner = seatedPerson{id: f.owner, device: f.ownerDevice, cookie: f.ownerC}
	bob = seatedPerson{id: f.member, device: f.web, cookie: f.webC}
	carol = seatedPerson{id: f.extra[0], device: device, cookie: f.extraC[0]}
	f.join(t, owner)
	f.join(t, bob)
	return f, owner, bob, carol
}

// atOnce runs the requests at the same moment and returns their statuses, in
// ascending order.
func atOnce(requests ...func() int) []int {
	out := make([]int, len(requests))
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i, run := range requests {
		wg.Add(1)
		go func(i int, run func() int) {
			defer wg.Done()
			<-start
			out[i] = run()
		}(i, run)
	}
	close(start)
	wg.Wait()
	sort.Ints(out)
	return out
}

// identityOf is the provider identity of a person's current grant.
func (f *lifecycleFixture) identityOf(t *testing.T, user string) string {
	t.Helper()
	var grant CommunicationCallGrant
	if e := f.s.db.First(&grant, "call_id=? AND user_id=? AND active=?", f.call, user, true).Error; e != nil {
		t.Fatal(e)
	}
	return grant.Identity
}

func invitedStates(view map[string]any) map[string]string {
	out := map[string]string{}
	for _, raw := range asList(view["invited"]) {
		row := raw.(map[string]any)
		out[row["userId"].(string)] = row["state"].(string)
	}
	return out
}

func publishOf(b map[string]any) []string {
	out := []string{}
	block, _ := b["publish"].(map[string]any)
	for _, raw := range asList(block["sources"]) {
		out = append(out, raw.(string))
	}
	return out
}

func TestMobileCallInvitedPeople(t *testing.T) {
	f := newLifecycleFixture(t, "group", "carol@example.com", "vera@example.com")
	carol, vera := f.extra[0], f.extra[1]
	want := map[string]string{f.member: "invited", carol: "invited", vera: "invited"}
	if got := invitedStates(f.view(t, f.ownerC)); fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("invited %v, want %v", got, want)
	}
	// Bob's app shows the call. A second look keeps the first time.
	if f.incoming(t, f.webC) != 1 {
		t.Fatal("the call does not ring")
	}
	var first, second CommunicationCallPerson
	f.s.db.First(&first, "call_id=? AND user_id=?", f.call, f.member)
	f.incoming(t, f.phoneC)
	f.s.db.First(&second, "call_id=? AND user_id=?", f.call, f.member)
	if first.RungAt == nil || second.RungAt == nil || !second.RungAt.Equal(*first.RungAt) {
		t.Fatalf("rung %v then %v", first.RungAt, second.RungAt)
	}
	if got := invitedStates(f.view(t, f.ownerC)); got[f.member] != "ringing" || got[carol] != "invited" {
		t.Fatalf("while it rings: %v", got)
	}
	// Bob answers: he is a participant now, and only that.
	f.join(t, seatedPerson{id: f.member, device: f.web, cookie: f.webC})
	if got := invitedStates(f.view(t, f.ownerC)); got[f.member] != "" || len(got) != 2 {
		t.Fatalf("after the answer: %v", got)
	}
	// After the ring minute nobody is shown as ringing any more.
	f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Update("created_at", time.Now().UTC().Add(-2*time.Minute).Format(time.RFC3339Nano))
	if got := invitedStates(f.view(t, f.ownerC)); got[carol] != "missed" || got[vera] != "missed" {
		t.Fatalf("after the ring minute: %v", got)
	}
	// A viewer takes no part in calls and is not invited.
	f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, vera).Update("role", "viewer")
	next := financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/calls", map[string]any{"kind": "audio", "retryKey": "no-viewer"}, f.ownerC)["id"].(string)
	var people []string
	f.s.db.Model(&CommunicationCallPerson{}).Where("call_id=? AND invited=?", next, true).Order("user_id").Pluck("user_id", &people)
	expected := []string{f.member, carol}
	sort.Strings(expected)
	if fmt.Sprint(people) != fmt.Sprint(expected) {
		t.Fatalf("invited %v, want %v", people, expected)
	}
	// An ended call names nobody.
	financeOK(t, f.s, "POST", f.path("/end"), map[string]any{"expectedVersion": f.load(t).Version}, f.ownerC)
	if view := f.view(t, f.ownerC); view["invited"] != nil || view["can"] != nil {
		t.Fatalf("ended call: %v", view)
	}
}

func TestMobileCallBusy(t *testing.T) {
	f, _, bob, _ := groupCall(t)
	chat := newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.member}, "dm")
	path := f.root + "/conversations/" + chat + "/calls"
	call := func(key string) (int, map[string]any) {
		t.Helper()
		st, b, _ := req(t, f.s, "POST", path, map[string]any{"kind": "audio", "retryKey": key}, f.ownerC)
		return st, b
	}
	rows := func() []CommunicationCall {
		t.Helper()
		var out []CommunicationCall
		f.s.db.Where("conversation_id=?", chat).Order("created_at,id").Find(&out)
		return out
	}
	// The same tap sent twice is one busy call.
	for i := 0; i < 2; i++ {
		if st, b := call("tap"); st != 409 || errorCode(b) != "user_busy" {
			t.Fatalf("call to a busy person: %d %v", st, b)
		}
	}
	calls := rows()
	if len(calls) != 1 || calls[0].State != "missed" || calls[0].Phase != callPhaseMissed || calls[0].EndReason != callReasonBusy {
		t.Fatalf("busy call %+v", calls)
	}
	if f.incoming(t, f.webC) != 0 {
		t.Fatal("the busy person's phone rings")
	}
	var missed CommunicationEvent
	if e := f.s.db.First(&missed, "conversation_id=? AND kind=?", chat, "call_missed").Error; e != nil {
		t.Fatal(e)
	}
	var told int64
	f.s.db.Model(&CommunicationAudience{}).Where("event_id=? AND user_id=?", missed.ID, f.member).Count(&told)
	if told != 1 {
		t.Fatal("the busy person has no missed call")
	}
	if running := f.load(t); running.State != "active" || f.participant(t, f.member).State != participantMediaActive {
		t.Fatalf("the running call was disturbed: %+v", running)
	}
	// "Try again" with the same key later is a new call, and it rings.
	f.s.db.Model(&CommunicationCall{}).Where("id=?", calls[0].ID).Update("ended_at", time.Now().UTC().Add(-time.Minute).Format(time.RFC3339Nano))
	f.mustReport(t, bob.cookie, bob.device, f.participant(t, f.member).ReservationID, 2, "left", "user_left")
	st, b := call("tap")
	if st != 200 || b["id"] == calls[0].ID || f.incoming(t, f.webC) != 1 {
		t.Fatalf("try again: %d %v", st, b)
	}
	if got := rows(); len(got) != 2 {
		t.Fatalf("calls %+v", got)
	}
}

func TestMobileCallBusyStaysInTheCompany(t *testing.T) {
	f, _, _, _ := groupCall(t)
	other := financeOK(t, f.s, "POST", "/api/companies", map[string]any{"name": "Second company", "slug": "second", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)["id"].(string)
	if id := addPerson(t, f.s, f.ownerC, other, "member@example.com", "member"); id != f.member {
		t.Fatal("a second account was made")
	}
	chat := newConversation(t, f.s, f.ownerC, other, []string{f.owner, f.member}, "dm")
	body := map[string]any{"kind": "audio", "retryKey": "second-company"}
	if st, b, _ := req(t, f.s, "POST", "/api/companies/"+other+"/conversations/"+chat+"/calls", body, f.ownerC); st != 200 {
		t.Fatalf("the call of one company is told in another: %d %v", st, b)
	}
}

func TestMobileCallVoiceToVideo(t *testing.T) {
	f, owner, bob, carol := groupCall(t)
	provider := &fakeParticipantProvider{}
	f.s.callParticipants = provider
	if view := f.view(t, bob.cookie); view["can"].(map[string]any)["video"] != true || !slices.Equal(publishOf(view), []string{"microphone"}) {
		t.Fatalf("voice call: %v", view)
	}
	before := f.load(t)
	states := len(f.events(t, eventCallStateChanged))
	video := func(p seatedPerson) func() int {
		return func() int {
			st, _ := f.ask(t, p.cookie, "kind", map[string]any{"kind": "video"})
			return st
		}
	}
	if got := atOnce(video(owner), video(bob)); got[0] != 200 || got[1] != 200 {
		t.Fatalf("two at once: %v", got)
	}
	after := f.load(t)
	if after.Kind != "video" || after.KindChangedAt == nil || after.Version != before.Version || after.LifecycleVersion != before.LifecycleVersion+1 {
		t.Fatalf("call %+v", after)
	}
	if n := len(f.events(t, eventCallStateChanged)); n != states+1 {
		t.Fatalf("state events %d, want one more than %d", n, states)
	}
	all := []string{"microphone", "camera", "screen_share", "screen_share_audio"}
	if _, e := f.s.RunMeetingProviderOps(t.Context()); e != nil {
		t.Fatal(e)
	}
	for _, user := range []string{f.owner, f.member} {
		if op := provider.last(f.identityOf(t, user)); !slices.Equal(op.sources, all) {
			t.Fatalf("provider rights of %s: %+v", user, op)
		}
	}
	if view := f.view(t, bob.cookie); view["can"].(map[string]any)["video"] != false || !slices.Equal(publishOf(view), all) {
		t.Fatalf("video call: %v", view)
	}

	// An older app that still rings with the voice call: the answer names only
	// the microphone, so no camera opens by itself. The token has all rights.
	st, b := f.token(t, carol.cookie, carol.device)
	if st != 200 || !slices.Equal(publishOf(b), []string{"microphone"}) {
		t.Fatalf("answer of an older app: %d %v", st, b)
	}
	claims, e := parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey)
	if e != nil || !slices.Equal(sourcesOf(claims), all) {
		t.Fatalf("token %v %v", sourcesOf(claims), e)
	}
	// Who joins after the ring minute joins a video call.
	f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Update("created_at", time.Now().UTC().Add(-2*time.Minute).Format(time.RFC3339Nano))
	if _, b := f.token(t, carol.cookie, carol.device); !slices.Equal(publishOf(b), all) {
		t.Fatalf("late join %v", publishOf(b))
	}
	// The key of the voice call still names this call, and the version an
	// older app holds still ends it.
	again := financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/calls", map[string]any{"kind": "audio", "retryKey": "t028-group"}, f.ownerC)
	if again["id"] != f.call {
		t.Fatalf("retry made another call: %v", again)
	}
	financeOK(t, f.s, "POST", f.path("/end"), map[string]any{"expectedVersion": before.Version}, f.ownerC)
	if st, b := f.ask(t, bob.cookie, "kind", map[string]any{"kind": "video"}); st != 410 || errorCode(b) != "call_ended" {
		t.Fatalf("ended call: %d %v", st, b)
	}
}

func TestMobileCallKindRefusals(t *testing.T) {
	t.Run("nobody answered yet", func(t *testing.T) {
		f := newLifecycleFixture(t, "dm")
		if st, _ := f.token(t, f.ownerC, f.ownerDevice); st != 200 {
			t.Fatal("the caller cannot join")
		}
		if st, b := f.ask(t, f.ownerC, "kind", map[string]any{"kind": "video"}); st != 409 || errorCode(b) != "call_not_answered" {
			t.Fatalf("ringing call: %d %v", st, b)
		}
		if st, _ := f.ask(t, f.ownerC, "kind", map[string]any{"kind": "audio"}); st != 422 {
			t.Fatalf("back to voice: %d", st)
		}
	})
	t.Run("a voice meeting keeps its kind", func(t *testing.T) {
		f := newGuestFixture(t)
		// The kind comes from the meeting, not from the request that starts it
		if e := f.s.db.Model(&ConnectMeeting{}).Where("id=?", f.meeting).Update("call_kind", "audio").Error; e != nil {
			t.Fatal(e)
		}
		call := financeOK(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/start", map[string]any{"occurrenceId": f.occurrence}, f.ownerC)["callId"].(string)
		device := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Owner"}, f.ownerC)["id"].(string)
		financeOK(t, f.s, "POST", f.root+"/calls/"+call+"/token", map[string]any{"deviceId": device}, f.ownerC)
		if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+call+"/kind", map[string]any{"kind": "video"}, f.ownerC); st != 409 || errorCode(b) != "call_kind_fixed" {
			t.Fatalf("voice meeting: %d %v", st, b)
		}
	})
}

// Every new route refuses a viewer, people outside the chat and a person who
// is not in the call.
func TestMobileCallRequestRights(t *testing.T) {
	f, _, _, carol := groupCall(t)
	addPerson(t, f.s, f.ownerC, f.cid, "outside@example.com", "admin")
	outside := login(t, f.s, "outside@example.com")
	other := financeOK(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)["id"].(string)
	addPerson(t, f.s, f.ownerC, other, "eve@example.com", "member")
	eve := login(t, f.s, "eve@example.com")
	requests := map[string]map[string]any{
		"kind":       {"kind": "video"},
		"ask-unmute": {"userId": f.member},
		"present":    {"action": "start"},
	}
	check := func(name string, c *http.Cookie, status int, code string) {
		t.Helper()
		for action, body := range requests {
			if st, b := f.ask(t, c, action, body); st != status || errorCode(b) != code {
				t.Errorf("%s, %s: %d %v", name, action, st, b)
			}
		}
	}
	check("outside the chat", outside, 404, "not_found")
	check("another company", eve, 404, "not_found")
	check("not in the call", carol.cookie, 409, "not_in_call")
	// Bob's phone is not the device he is in the call with.
	check("another device", f.phoneC, 409, "not_in_call")
	f.join(t, carol)
	f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, carol.id).Update("role", "viewer")
	check("viewer", carol.cookie, 403, "forbidden")
	if call := f.load(t); call.Kind != "audio" || call.PresenterID != "" {
		t.Fatalf("a refused request changed the call: %+v", call)
	}
}

func TestMobileCallAskUnmute(t *testing.T) {
	f, owner, bob, carol := groupCall(t)
	ask := func(c *http.Cookie, user string) (int, string) {
		t.Helper()
		st, b := f.ask(t, c, "ask-unmute", map[string]any{"userId": user})
		return st, errorCode(b)
	}
	if st, _ := ask(owner.cookie, owner.id); st != 422 {
		t.Fatalf("asked oneself: %d", st)
	}
	if st, code := ask(owner.cookie, carol.id); st != 409 || code != "person_not_in_call" {
		t.Fatalf("asked a person outside the call: %d %s", st, code)
	}
	if st, code := ask(owner.cookie, "nobody"); st != 409 || code != "person_not_in_call" {
		t.Fatalf("asked an unknown person: %d %s", st, code)
	}
	f.join(t, carol)
	// Two people ask Bob at the same time: he is asked once.
	got := atOnce(
		func() int { st, _ := ask(owner.cookie, bob.id); return st },
		func() int { st, _ := ask(carol.cookie, bob.id); return st },
	)
	if fmt.Sprint(got) != fmt.Sprint([]int{200, 429}) {
		t.Fatalf("two at once: %v", got)
	}
	audiences := f.audiences(t, eventCallInvitationChanged)
	if last := audiences[len(audiences)-1]; fmt.Sprint(last) != fmt.Sprint([]string{bob.id}) {
		t.Fatalf("the question reached %v", last)
	}
	asked, _ := f.view(t, bob.cookie)["unmuteRequest"].(map[string]any)
	if asked == nil || !in(asked["userId"].(string), owner.id, carol.id) || asked["at"] == nil {
		t.Fatalf("Bob's view: %v", asked)
	}
	if f.view(t, owner.cookie)["unmuteRequest"] != nil {
		t.Fatal("someone else sees the question")
	}
	ago := func(d time.Duration) {
		t.Helper()
		f.s.db.Model(&CommunicationCallPerson{}).Where("call_id=? AND user_id=?", f.call, bob.id).Update("unmute_asked_at", time.Now().UTC().Add(-d))
	}
	ago(callAskUnmuteEvery + time.Second)
	if st, code := ask(owner.cookie, bob.id); st != 200 {
		t.Fatalf("asked again after the pause: %d %s", st, code)
	}
	ago(callAskUnmuteShown + time.Second)
	if f.view(t, bob.cookie)["unmuteRequest"] != nil {
		t.Fatal("an old question is still shown")
	}
}

func TestMobileCallOnePresenter(t *testing.T) {
	f, owner, bob, carol := groupCall(t)
	f.join(t, carol)
	provider := &fakeParticipantProvider{}
	f.s.callParticipants = provider
	present := func(p seatedPerson, action, replaces string) (int, map[string]any) {
		t.Helper()
		return f.ask(t, p.cookie, "present", map[string]any{"action": action, "replaces": replaces})
	}
	rights := func(user string) []string {
		t.Helper()
		if _, e := f.s.RunMeetingProviderOps(t.Context()); e != nil {
			t.Fatal(e)
		}
		return provider.last(f.identityOf(t, user)).sources
	}
	// Presenting in a voice call makes it a video call.
	if st, b := present(owner, "start", ""); st != 200 || b["presenterId"] != owner.id || b["call"].(map[string]any)["kind"] != "video" {
		t.Fatalf("start: %d %v", st, b)
	}
	if st, b := present(bob, "start", ""); st != 409 || errorCode(b) != "already_presenting" {
		t.Fatalf("a second presenter: %d %v", st, b)
	}
	// Stop of someone who does not present changes nothing.
	if st, b := present(bob, "stop", ""); st != 200 || b["presenterId"] != owner.id {
		t.Fatalf("stop of another: %d %v", st, b)
	}
	// Take over: the first screen stops at the provider, not only on screen.
	if st, b := present(bob, "start", owner.id); st != 200 || b["presenterId"] != bob.id {
		t.Fatalf("take over: %d %v", st, b)
	}
	if got := rights(owner.id); !slices.Equal(got, []string{"microphone", "camera"}) {
		t.Fatalf("the replaced presenter may publish %v", got)
	}
	if got := rights(bob.id); !slices.Contains(got, "screen_share") {
		t.Fatalf("the presenter may publish %v", got)
	}
	// Two take over at the same time: one wins, the other learns it.
	if got := atOnce(
		func() int { st, _ := present(owner, "start", bob.id); return st },
		func() int { st, _ := present(carol, "start", bob.id); return st },
	); fmt.Sprint(got) != fmt.Sprint([]int{200, 409}) {
		t.Fatalf("two at once: %v", got)
	}
	winner := f.view(t, bob.cookie)["presenterId"].(string)
	if !in(winner, owner.id, carol.id) || !slices.Contains(rights(winner), "screen_share") {
		t.Fatalf("presenter %s", winner)
	}
	// Someone replaced gets the right back when they present again.
	if st, b := present(bob, "start", winner); st != 200 || !slices.Contains(rights(bob.id), "screen_share") {
		t.Fatalf("present again: %d %v", st, b)
	}
	// Leaving ends it; coming back does not bring it back.
	f.mustReport(t, bob.cookie, bob.device, f.participant(t, bob.id).ReservationID, 2, "left", "user_left")
	if got := f.view(t, owner.cookie)["presenterId"]; got != "" {
		t.Fatalf("a person who left presents: %v", got)
	}
	// Nobody presents: whoever was replaced may share again without asking.
	if got := rights(winner); !slices.Contains(got, "screen_share") {
		t.Fatalf("after the presenter left %s may publish %v", winner, got)
	}
	f.join(t, bob)
	if got := f.view(t, owner.cookie)["presenterId"]; got != "" {
		t.Fatalf("a person who came back presents: %v", got)
	}
	if st, _ := present(carol, "start", ""); st != 200 {
		t.Fatalf("nobody presents, but start is refused: %d", st)
	}
	if st, b := present(carol, "stop", ""); st != 200 || b["presenterId"] != "" {
		t.Fatalf("stop: %d %v", st, b)
	}
}

// In a meeting the host's "stop presenting" ends the presenter too.
func TestMobileMeetingPresenterStoppedByHost(t *testing.T) {
	f := newModerationFixture(t)
	f.join(f.ownerC)
	f.join(f.aliceC)
	path := f.root + "/calls/" + f.call
	if b := financeOK(t, f.s, "POST", path+"/present", map[string]any{"action": "start"}, f.aliceC); b["presenterId"] != f.alice {
		t.Fatalf("present in a meeting: %v", b)
	}
	view := financeOK(t, f.s, "GET", path, nil, f.ownerC)
	if can := view["can"].(map[string]any); view["presenterId"] != f.alice || can["askUnmute"] != false || can["video"] != false {
		t.Fatalf("meeting view: %v", view)
	}
	f.must(f.ownerC, "stop_share", member(f.alice))
	if got := financeOK(t, f.s, "GET", path, nil, f.ownerC)["presenterId"]; got != "" {
		t.Fatalf("a stopped presenter presents: %v", got)
	}
	if st, _, _ := req(t, f.s, "POST", path+"/present", map[string]any{"action": "start"}, f.aliceC); st != 403 {
		t.Fatalf("a stopped presenter started again: %d", st)
	}
	if st, b, _ := req(t, f.s, "POST", path+"/ask-unmute", map[string]any{"userId": f.alice}, f.ownerC); st != 409 || errorCode(b) != "ask_unmute_unavailable" {
		t.Fatalf("ask in a meeting: %d %v", st, b)
	}
}

func TestMobileCallsMigration120(t *testing.T) {
	for _, name := range []string{"120_mobile_calls.up.sql", "120_mobile_calls.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	raw, e := os.ReadFile("../migrations/120_mobile_calls.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	up := string(raw)
	f, _, bob, _ := groupCall(t)
	statement := &gorm.Statement{DB: f.s.db}
	if e := statement.Parse(&CommunicationCallPerson{}); e != nil {
		t.Fatal(e)
	}
	if !strings.Contains(up, "CREATE TABLE "+statement.Schema.Table+" (") {
		t.Fatalf("table %s missing", statement.Schema.Table)
	}
	for _, field := range statement.Schema.Fields {
		if field.DBName != "" && !strings.Contains(up, "\n "+field.DBName+" ") {
			t.Errorf("%s is not created by migration 120", field.DBName)
		}
	}
	for _, column := range []string{"presenter_id", "presenter_reservation", "kind_changed_at"} {
		if !strings.Contains(up, "ADD COLUMN "+column+" ") {
			t.Errorf("%s is not added by migration 120", column)
		}
	}
	redoMigrations(t, f.s.db, 120)
	if st, b := f.ask(t, bob.cookie, "present", map[string]any{"action": "start"}); st != 200 || b["presenterId"] != bob.id {
		t.Fatalf("after down and up: %d %v", st, b)
	}
}
