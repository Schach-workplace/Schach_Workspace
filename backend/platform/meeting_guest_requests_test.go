package platform

import (
	"bytes"
	"net/http"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"
)

func TestMigration121MirrorsAndCoversModel(t *testing.T) {
	up, e := os.ReadFile("../migrations/121_mobile_meeting_guest_requests.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"121_mobile_meeting_guest_requests.up.sql", "121_mobile_meeting_guest_requests.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	s, _ := testServer(t)
	statement := &gorm.Statement{DB: s.db}
	if e := statement.Parse(&ConnectMeetingGuestRequest{}); e != nil {
		t.Fatal(e)
	}
	for _, field := range statement.Schema.Fields {
		if field.DBName != "" && !bytes.Contains(up, []byte("\n "+field.DBName+" ")) {
			t.Errorf("%s is not created by migration 121", field.DBName)
		}
	}
}

// enter redeems a link as a browser that holds c (nil: a new browser).
func (f *guestFixture) enter(token string, extra map[string]any, c *http.Cookie) (int, map[string]any, *http.Cookie) {
	f.t.Helper()
	body := map[string]any{"token": token, "displayName": "Sam Supplier"}
	for k, v := range extra {
		body[k] = v
	}
	st, b, w := guestReq(f.t, f.s, "POST", "/api/meeting-guest/redeem", body, c)
	for _, cookie := range w.Result().Cookies() {
		if cookie.Name == guestCookieName {
			return st, b, cookie
		}
	}
	return st, b, nil
}

func (f *guestFixture) guestSessionOf(c *http.Cookie) (int, map[string]any) {
	f.t.Helper()
	st, b, _ := guestReq(f.t, f.s, "GET", "/api/meeting-guest/session", nil, c)
	return st, b
}

func (f *guestFixture) askAgain(c *http.Cookie) (int, map[string]any) {
	f.t.Helper()
	st, b, _ := guestReq(f.t, f.s, "POST", "/api/meeting-guest/ask-again", map[string]any{}, c)
	return st, b
}

func (f *guestFixture) refuse(id string) {
	f.t.Helper()
	if st, b := f.decide(id, "reject", f.ownerC); st != 200 {
		f.t.Fatalf("reject %d %v", st, b)
	}
}

func (f *guestFixture) requestRow(id string) ConnectMeetingGuestRequest {
	f.t.Helper()
	var q ConnectMeetingGuestRequest
	if e := f.s.db.First(&q, "guest_id=?", id).Error; e != nil {
		f.t.Fatal(e)
	}
	return q
}

func (f *guestFixture) lobbyEntry(id string) map[string]any {
	f.t.Helper()
	for _, raw := range asList(f.lobbyView(f.ownerC)["entries"]) {
		if entry := raw.(map[string]any); entry["id"] == id {
			return entry
		}
	}
	return nil
}

func endedOf(b map[string]any) map[string]any {
	ended, _ := b["ended"].(map[string]any)
	return ended
}

// The company a guest types reaches the host, and only the host's side and
// the guest; a client from before sends none.
func TestMeetingGuestCompany(t *testing.T) {
	f := newGuestFixture(t)
	token, _ := f.issue(map[string]any{"maxUses": 3})
	st, b, _ := f.enter(token, map[string]any{"company": "  Nordwind   Supplies "}, nil)
	if st != 200 || b["guest"].(map[string]any)["company"] != "Nordwind Supplies" {
		t.Fatalf("enter with a company %d %v", st, b)
	}
	id := f.guestID(b)
	if entry := f.lobbyEntry(id); entry["company"] != "Nordwind Supplies" || num(entry["requests"]) != 1 {
		t.Fatalf("lobby entry %v", entry)
	}
	if row := asList(financeOK(t, f.s, "GET", f.guestsPath(), nil, f.ownerC)["guests"])[0].(map[string]any); row["company"] != "Nordwind Supplies" || row["requestedAt"] == nil {
		t.Fatalf("guest list %v", row)
	}
	if admitted := f.admit(id)["guest"].(map[string]any); admitted["company"] != "Nordwind Supplies" {
		t.Fatalf("admitted %v", admitted)
	}
	view := financeOK(t, f.s, "GET", f.root+"/meetings/"+f.meeting+"/occurrences/"+f.occurrence+"/moderation", nil, f.ownerC)
	if p := moderationParticipantOf(view, id); p["company"] != "Nordwind Supplies" {
		t.Fatalf("participant %v", p)
	}
	var acts []Activity
	f.s.db.Where("company_id=? AND action=?", f.cid, "connect_meeting_guest_redeemed").Find(&acts)
	if len(acts) != 1 || strings.Contains(acts[0].Detail, "Nordwind") {
		t.Fatalf("audit %+v", acts)
	}
	for _, bad := range []string{strings.Repeat("x", 81), "bad\x00name"} {
		if st, _, _ := f.enter(token, map[string]any{"company": bad}, nil); st != 422 {
			t.Fatalf("company %q: %d", bad, st)
		}
	}
	if st, b, _ := f.enter(token, nil, nil); st != 200 || b["guest"].(map[string]any)["company"] != nil {
		t.Fatalf("old client %d %v", st, b)
	}
}

// A refused guest learns why, asks once more with the same session, and is
// blocked for this link after the second refusal.
func TestMeetingGuestAsksOnceMore(t *testing.T) {
	f := newGuestFixture(t)
	token, linkID := f.issue(map[string]any{"maxUses": 3})
	_, b, c := f.enter(token, map[string]any{"company": "Nordwind"}, nil)
	id := f.guestID(b)
	f.refuse(id)
	st, b := f.guestSessionOf(c)
	if ended := endedOf(b); st != 401 || errorCode(b) != "guest_session_ended" || ended["reason"] != "rejected" || ended["canAskAgain"] != true || ended["blocked"] != false {
		t.Fatalf("after the first no %d %v", st, b)
	}
	// Nobody else learns a reason.
	forged := &http.Cookie{Name: guestCookieName, Value: guestSessionPrefix + strings.Repeat("f", 64)}
	if st, b := f.guestSessionOf(forged); st != 401 || endedOf(b) != nil {
		t.Fatalf("forged session %d %v", st, b)
	}
	if st, b := f.askAgain(forged); st != 401 || endedOf(b) != nil {
		t.Fatalf("forged request %d %v", st, b)
	}
	if st, _ := f.askAgain(nil); st != 401 {
		t.Fatalf("request without a session %d", st)
	}
	// Twice at the same time is one request.
	var wg sync.WaitGroup
	codes := make([]int, 2)
	for i := range codes {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes[i], _ = f.askAgain(c)
		}()
	}
	wg.Wait()
	if codes[0] != 200 || codes[1] != 200 || f.requestRow(id).Requests != 2 || f.linkUses(linkID) != 1 {
		t.Fatalf("ask again %v %+v uses %d", codes, f.requestRow(id), f.linkUses(linkID))
	}
	if entry := f.lobbyEntry(id); entry["state"] != "waiting" || num(entry["requests"]) != 2 || entry["company"] != "Nordwind" {
		t.Fatalf("host sees %v", entry)
	}
	var notices int64
	f.s.db.Model(&ConnectMeetingLobbyNotice{}).Where("subject_id=?", id).Count(&notices)
	if notices != 1 || len(connectAudits(t, f.s, f.cid, "connect_meeting_guest_asked_again")) != 1 {
		t.Fatalf("%d notices for the second request", notices)
	}
	f.refuse(id)
	if _, b := f.guestSessionOf(c); endedOf(b)["canAskAgain"] != false || endedOf(b)["blocked"] != true {
		t.Fatalf("after the second no %v", b)
	}
	if st, b := f.askAgain(c); st != 403 || errorCode(b) != "guest_blocked" {
		t.Fatalf("third request %d %v", st, b)
	}
	// Nor by opening the same link again; a new link from the organizer works.
	if st, b, _ := f.enter(token, nil, c); st != 403 || errorCode(b) != "guest_blocked" || f.linkUses(linkID) != 1 {
		t.Fatalf("same link again %d %v", st, b)
	}
	fresh, _ := f.issue(nil)
	if st, b, _ := f.enter(fresh, nil, c); st != 200 {
		t.Fatalf("new link %d %v", st, b)
	}
}

// Opening the link again counts as the second request, whatever the guest did
// in between.
func TestMeetingGuestRedeemKeepsTheCount(t *testing.T) {
	f := newGuestFixture(t)
	token, _ := f.issue(map[string]any{"maxUses": 5})
	_, b, first := f.enter(token, nil, nil)
	old := f.guestID(b)
	f.refuse(old)
	refused := f.guestRow(old).Version
	_, b, second := f.enter(token, nil, first)
	if f.requestRow(f.guestID(b)).Requests != 2 {
		t.Fatalf("second request counts as %d", f.requestRow(f.guestID(b)).Requests)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/guests/"+old+"/undo", map[string]any{"expectedVersion": refused}, f.ownerC); st != 409 {
		t.Fatalf("undo of a request that was replaced %d", st)
	}
	_, b, third := f.enter(token, nil, second)
	id := f.guestID(b)
	if f.requestRow(id).Requests != 2 {
		t.Fatalf("a reopened page counts as %d", f.requestRow(id).Requests)
	}
	f.refuse(id)
	if st, b, _ := f.enter(token, nil, third); st != 403 || errorCode(b) != "guest_blocked" {
		t.Fatalf("after two refusals %d %v", st, b)
	}
}

// Asking again needs a meeting that takes guests; other endings are final.
func TestMeetingGuestAskAgainLimits(t *testing.T) {
	f := newGuestFixture(t)
	token, linkID := f.issue(map[string]any{"maxUses": 5})
	_, b, refused := f.enter(token, nil, nil)
	id := f.guestID(b)
	_, _, left := f.enter(token, nil, nil)
	_, _, waiting := f.enter(token, nil, nil)
	f.refuse(id)
	guestReq(t, f.s, "POST", "/api/meeting-guest/leave", map[string]any{}, left)
	if st, b := f.askAgain(left); st != 401 || endedOf(b) != nil {
		t.Fatalf("a guest who left %d %v", st, b)
	}
	f.lock(true)
	if st, b := f.askAgain(refused); st != 409 || errorCode(b) != "meeting_locked" {
		t.Fatalf("locked %d %v", st, b)
	}
	f.lock(false)
	// The reason is there for one hour.
	f.s.db.Model(&ConnectMeetingGuest{}).Where("id=?", id).Update("ended_at", time.Now().UTC().Add(-2*time.Hour))
	if st, b := f.guestSessionOf(refused); st != 401 || endedOf(b) != nil {
		t.Fatalf("two hours later %d %v", st, b)
	}
	if st, _ := f.askAgain(refused); st != 401 {
		t.Fatalf("ask two hours later %d", st)
	}
	f.s.db.Model(&ConnectMeetingGuest{}).Where("id=?", id).Update("ended_at", time.Now().UTC())
	financeOK(t, f.s, "POST", f.linksPath()+"/"+linkID+"/revoke", map[string]any{}, f.ownerC)
	if st, b := f.askAgain(refused); st != 401 || endedOf(b)["reason"] != "rejected" || endedOf(b)["canAskAgain"] != false {
		t.Fatalf("stopped link %d %v", st, b)
	}
	if st, b := f.guestSessionOf(waiting); st != 401 || endedOf(b)["reason"] != "link_stopped" || endedOf(b)["canAskAgain"] != false {
		t.Fatalf("guest of a stopped link %d %v", st, b)
	}
}

// A waiting guest reminds the host a few times, with a pause between.
func TestMeetingGuestRemindsTheHost(t *testing.T) {
	f := newGuestFixture(t)
	token, _ := f.issue(nil)
	c, b := f.redeem(token, "Patient")
	id := f.guestID(b)
	remind := func() (int, map[string]any) {
		t.Helper()
		st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/remind", map[string]any{}, c)
		return st, b
	}
	notice := func() ConnectMeetingLobbyNotice {
		t.Helper()
		var rows []ConnectMeetingLobbyNotice
		f.s.db.Where("subject_id=?", id).Find(&rows)
		if len(rows) != 1 {
			t.Fatalf("%d notices for one guest", len(rows))
		}
		return rows[0]
	}
	if num(b["reminder"].(map[string]any)["left"]) != guestMaxReminders {
		t.Fatalf("reminders at the start %v", b["reminder"])
	}
	if st, b := remind(); st != 429 || errorCode(b) != "remind_too_soon" {
		t.Fatalf("remind at once %d %v", st, b)
	}
	before := notice().EventID
	f.s.db.Model(&ConnectMeetingGuestRequest{}).Where("guest_id=?", id).Update("requested_at", time.Now().UTC().Add(-time.Hour))
	for left := guestMaxReminders - 1; left >= 0; left-- {
		st, b := remind()
		if st != 200 || int(num(b["reminder"].(map[string]any)["left"])) != left {
			t.Fatalf("reminder %d %v", st, b)
		}
		if left > 0 {
			if st, b := remind(); st != 429 || errorCode(b) != "remind_too_soon" {
				t.Fatalf("two reminders in a row %d %v", st, b)
			}
		}
		f.s.db.Model(&ConnectMeetingGuestRequest{}).Where("guest_id=?", id).Update("reminded_at", time.Now().UTC().Add(-time.Hour))
	}
	if notice().EventID == before {
		t.Fatal("the reminder is not a new notice")
	}
	if st, b := remind(); st != 429 || errorCode(b) != "remind_limit" {
		t.Fatalf("fourth reminder %d %v", st, b)
	}
	f.admit(id)
	if st, b := remind(); st != 409 || errorCode(b) != "guest_not_waiting" {
		t.Fatalf("remind from inside %d %v", st, b)
	}
}

// The host takes a "no" back for a short time; nobody else can.
func TestMeetingGuestUndo(t *testing.T) {
	f := newGuestFixture(t)
	token, _ := f.issue(map[string]any{"maxUses": 2})
	c, b := f.redeem(token, "Sam Supplier")
	id := f.guestID(b)
	undo := func(who *http.Cookie, version int64) (int, map[string]any) {
		t.Helper()
		st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/guests/"+id+"/undo", map[string]any{"expectedVersion": version}, who)
		return st, b
	}
	f.refuse(id)
	version := f.guestRow(id).Version
	if st, _ := undo(f.aliceC, version); st != 403 {
		t.Fatalf("a participant undoes %d", st)
	}
	st, other, _ := req(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)
	if st != 200 {
		t.Fatal(st)
	}
	addPerson(t, f.s, f.ownerC, other["id"].(string), "eve@example.com", "member")
	if st, _ := undo(login(t, f.s, "eve@example.com"), version); st != 404 {
		t.Fatalf("another company undoes %d", st)
	}
	if st, _ := undo(f.ownerC, version-1); st != 409 {
		t.Fatalf("stale undo %d", st)
	}
	if st, b := undo(f.ownerC, version); st != 200 || b["guest"].(map[string]any)["state"] != "waiting" || num(b["guest"].(map[string]any)["requests"]) != 1 {
		t.Fatalf("undo %d %v", st, b)
	}
	if st, b := f.guestSessionOf(c); st != 200 || b["guest"].(map[string]any)["state"] != "waiting" {
		t.Fatalf("guest after the undo %d %v", st, b)
	}
	if st, _ := undo(f.ownerC, version); st != 409 {
		t.Fatalf("second undo %d", st)
	}
	f.refuse(id)
	f.s.db.Model(&ConnectMeetingGuest{}).Where("id=?", id).Update("ended_at", time.Now().UTC().Add(-guestUndoWindow-time.Second))
	if st, b := undo(f.ownerC, f.guestRow(id).Version); st != 409 || errorCode(b) != "guest_undo_expired" {
		t.Fatalf("late undo %d %v", st, b)
	}
	// Taking someone out of the meeting is not a "no" at the door.
	fresh, _ := f.issue(nil)
	_, b = f.redeem(fresh, "Inside")
	id = f.guestID(b)
	f.admit(id)
	if st, _ := f.decide(id, "remove", f.ownerC); st != 200 {
		t.Fatalf("remove %d", st)
	}
	if st, b := undo(f.ownerC, f.guestRow(id).Version); st != 409 || errorCode(b) != "guest_undo_expired" {
		t.Fatalf("undo of a removal %d %v", st, b)
	}
}
