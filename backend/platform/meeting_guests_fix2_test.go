package platform

import (
	"bytes"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T037 fix round 2: final guest denials are persisted (never revived), link
// and session validity follow the current occurrence end, and the presence
// job fails closed.

func (f *guestFixture) guestRow(id string) ConnectMeetingGuest {
	f.t.Helper()
	var g ConnectMeetingGuest
	if e := f.s.db.First(&g, "id=?", id).Error; e != nil {
		f.t.Fatal(e)
	}
	return g
}

func (f *guestFixture) sessionStatus(c *http.Cookie) int {
	f.t.Helper()
	st, _, _ := guestReq(f.t, f.s, "GET", "/api/meeting-guest/session", nil, c)
	return st
}

func (f *guestFixture) redeemStatus(token, name string) int {
	f.t.Helper()
	f.s.guestRedeems = newAttemptLimiter(guestRedeemAddressLimit)
	st, _, _ := guestReq(f.t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": token, "displayName": name}, nil)
	return st
}

// A series edit removes an occurrence (its guests and links end with it);
// editing back revives the occurrence row, never its old guests or links.
func TestMeetingGuestRevivedOccurrenceStaysEnded(t *testing.T) {
	f := newGuestFixture(t)
	startText := wallIn(5*time.Minute, "UTC")
	m := f.create(f.ownerC, map[string]any{"kind": "recurring", "localStart": startText, "durationMinutes": 60, "recurrence": map[string]any{"frequency": "daily", "interval": 1, "count": 2}})
	f.meeting, f.occurrence = m["id"].(string), occurrencesOf(m)[0]["id"].(string)
	token, linkID := f.issue(map[string]any{"maxUses": 3})
	gC, g := f.redeem(token, "Revenant")
	gid := f.guestID(g)
	f.admit(gid)
	start, _ := time.Parse(wallTimeLayout, startText)
	financeOK(t, f.s, "PATCH", f.root+"/meetings/"+f.meeting, map[string]any{"expectedVersion": 1, "localStart": start.Add(90 * time.Minute).Format(wallTimeLayout)}, f.ownerC)
	// Ended in the same commit, before any guest request.
	if row := f.guestRow(gid); row.State != guestRemoved || row.EndReason != "occurrence_removed" {
		t.Fatalf("guest after removal %+v", row)
	}
	var link ConnectMeetingGuestLink
	f.s.db.First(&link, "id=?", linkID)
	if link.RevokedAt == nil {
		t.Fatalf("link of a removed occurrence still open")
	}
	financeOK(t, f.s, "PATCH", f.root+"/meetings/"+f.meeting, map[string]any{"expectedVersion": 2, "localStart": startText}, f.ownerC)
	var o ConnectMeetingOccurrence
	f.s.db.First(&o, "id=?", f.occurrence)
	if o.State != meetingScheduled {
		t.Fatalf("occurrence not revived: %s", o.State)
	}
	if st := f.sessionStatus(gC); st != 401 {
		t.Fatalf("old guest revived: %d", st)
	}
	if st := f.redeemStatus(token, "Again"); st != 404 {
		t.Fatalf("old link revived: %d", st)
	}
	// The revived occurrence needs a fresh link, redemption and admission.
	fresh, _ := f.issue(nil)
	newC, b := f.redeem(fresh, "Fresh")
	if b["guest"].(map[string]any)["state"] != guestWaiting {
		t.Fatalf("fresh guest %v", b)
	}
	if st, body, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, newC); st != 403 || errorCode(body) != "guest_not_admitted" {
		t.Fatalf("fresh guest before admission: %d %v", st, body)
	}
}

// Cancelling an occurrence or the meeting ends its guests and links in the
// same commit; restoring the rows does not bring them back.
func TestMeetingGuestCancelEndsGuestsAndLinks(t *testing.T) {
	for _, whole := range []bool{false, true} {
		t.Run(map[bool]string{false: "occurrence", true: "meeting"}[whole], func(t *testing.T) { cancelEndsGuestsAndLinks(t, whole) })
	}
}

func cancelEndsGuestsAndLinks(t *testing.T, whole bool) {
	{
		f := newGuestFixture(t)
		token, linkID := f.issue(map[string]any{"maxUses": 2})
		gC, g := f.redeem(token, "Cancelled")
		gid := f.guestID(g)
		body := map[string]any{"expectedVersion": 1}
		reason := "meeting_cancelled"
		if !whole {
			body["occurrenceId"], reason = f.occurrence, "occurrence_cancelled"
		}
		financeOK(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/cancel", body, f.ownerC)
		if row := f.guestRow(gid); row.State != guestRemoved || row.EndReason != reason {
			t.Fatalf("whole=%v guest %+v", whole, row)
		}
		var link ConnectMeetingGuestLink
		f.s.db.First(&link, "id=?", linkID)
		if link.RevokedAt == nil {
			t.Fatalf("whole=%v link still open", whole)
		}
		f.s.db.Model(&ConnectMeeting{}).Where("id=?", f.meeting).Update("state", meetingScheduled)
		f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Update("state", meetingScheduled)
		if st := f.sessionStatus(gC); st != 401 {
			t.Fatalf("whole=%v guest revived: %d", whole, st)
		}
		if st := f.redeemStatus(token, "Again"); st != 404 {
			t.Fatalf("whole=%v link revived: %d", whole, st)
		}
	}
}

// The organizer losing the room ends current guests for good (persisted at
// the first check, request or job); once the host is back the link still
// admits new redemptions, which wait for admission again.
func TestMeetingGuestHostReaddedOldGuestStaysOut(t *testing.T) {
	f := newGuestFixture(t)
	token, _ := f.issue(map[string]any{"maxUses": 3})
	askC, a := f.redeem(token, "Asks")
	_, q := f.redeem(token, "Quiet")
	f.admit(f.guestID(a))
	f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.owner).Update("active", false)
	if st := f.sessionStatus(askC); st != 401 {
		t.Fatalf("session without host: %d", st)
	}
	if row := f.guestRow(f.guestID(a)); row.State != guestRemoved || row.EndReason != "host_unavailable" {
		t.Fatalf("requesting guest not ended: %+v", row)
	}
	// The quiet guest made no request: the revocation job's sweep ends it
	// once its last check is guestSweepInterval old.
	f.s.db.Model(&ConnectMeetingGuest{}).Where("id=?", f.guestID(q)).Update("checked_at", time.Now().UTC().Add(-guestSweepInterval))
	if _, e := f.s.RunMeetingGuestRevocations(t.Context()); e != nil {
		t.Fatal(e)
	}
	if row := f.guestRow(f.guestID(q)); row.State != guestRemoved || row.EndReason != "host_unavailable" {
		t.Fatalf("quiet guest not ended by the job: %+v", row)
	}
	f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.owner).Update("active", true)
	if st := f.sessionStatus(askC); st != 401 {
		t.Fatalf("old guest back with the host: %d", st)
	}
	newC, b := f.redeem(token, "Next")
	if b["guest"].(map[string]any)["state"] != guestWaiting {
		t.Fatalf("redeem after the host is back: %v", b)
	}
	if st, body, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, newC); st != 403 || errorCode(body) != "guest_not_admitted" {
		t.Fatalf("new guest skipped the lobby: %d %v", st, body)
	}
}

// Link expiry and the guest session follow the CURRENT occurrence end:
// rescheduled later, the link and session last until the new end (plus the
// grace for the session); rescheduled earlier, access ends at the new end
// plus the grace, for good.
func TestMeetingGuestRescheduleFollowsCurrentEnd(t *testing.T) {
	f := newGuestFixture(t)
	token, linkID := f.issue(map[string]any{"maxUses": 3})
	_, shortID := f.issue(map[string]any{"expiresInMinutes": 30})
	gC, g := f.redeem(token, "Moved")
	gid := f.guestID(g)
	f.admit(gid)
	move := func(start, end time.Time) {
		f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Updates(map[string]any{"start_at": start, "end_at": end})
	}
	expiry := func(id string) time.Time {
		for _, raw := range asList(financeOK(t, f.s, "GET", f.linksPath(), nil, f.ownerC)["links"]) {
			if l := raw.(map[string]any); l["id"] == id {
				at, _ := time.Parse(time.RFC3339Nano, l["expiresAt"].(string))
				return at
			}
		}
		t.Fatalf("link %s not listed", id)
		return time.Time{}
	}
	now := time.Now().UTC().Truncate(time.Second)
	// Later: the default link now expires at the new end, the explicit one
	// keeps its own 30 minutes; the refreshed cookie lasts to the new end
	// plus the grace.
	later := now.Add(3 * time.Hour)
	move(now.Add(-time.Hour), later)
	if at := expiry(linkID); !at.Equal(later) {
		t.Fatalf("default link expiry %v, want the new end %v", at, later)
	}
	if at := expiry(shortID); at.After(now.Add(31*time.Minute)) || at.Before(now.Add(28*time.Minute)) {
		t.Fatalf("explicit link expiry %v", at)
	}
	st, _, w := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, gC)
	if st != 200 {
		t.Fatalf("session after a later reschedule: %d", st)
	}
	refreshed := false
	for _, c := range w.Result().Cookies() {
		if c.Name == guestCookieName && c.Value == gC.Value && !c.Expires.Before(later.Add(meetingGuestOverrun).Add(-time.Minute)) {
			refreshed = true
		}
	}
	if !refreshed {
		t.Fatalf("guest cookie not extended to the new end: %v", w.Result().Cookies())
	}
	if st := f.redeemStatus(token, "Later"); st != 200 {
		t.Fatalf("link after a later reschedule: %d", st)
	}
	// Earlier: the explicit link now ends with the occurrence.
	move(now.Add(-time.Hour), now.Add(10*time.Minute))
	if at := expiry(shortID); !at.Equal(now.Add(10 * time.Minute)) {
		t.Fatalf("explicit link past the new end: %v", at)
	}
	// Earlier still: inside the grace the session holds, after it it ends
	// for good, even if the occurrence moves later again.
	move(now.Add(-2*time.Hour), now.Add(-14*time.Minute))
	if st := f.sessionStatus(gC); st != 200 {
		t.Fatalf("inside the grace: %d", st)
	}
	move(now.Add(-2*time.Hour), now.Add(-meetingGuestOverrun-time.Second))
	if st := f.sessionStatus(gC); st != 401 {
		t.Fatalf("after the new end plus grace: %d", st)
	}
	if row := f.guestRow(gid); row.State != guestRemoved || row.EndReason != "meeting_ended" {
		t.Fatalf("ended guest not persisted: %+v", row)
	}
	move(now.Add(-time.Hour), later)
	if st := f.sessionStatus(gC); st != 401 {
		t.Fatalf("guest revived by a later reschedule: %d", st)
	}
}

// The presence job fails closed: a guest already alone past the window is
// evicted even when the provider cannot answer, and three failed checks in a
// row evict too. Grant issue refuses when the provider cannot answer.
func TestMeetingGuestPresenceFailsClosed(t *testing.T) {
	f := newGuestFixture(t)
	gC, gid, callID, claims := f.admittedWithGrant("Unknown")
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("guest_id=? AND active=?", gid, true).Update("joined_at", time.Now().UTC())
	now := time.Now().UTC()
	f.lk.fail.Store(true)
	var grants int64
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Count(&grants)
	if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gC); st != 503 || errorCode(b) != "call_provider_unavailable" {
		t.Fatalf("grant with the provider down: %d %v", st, b)
	}
	var after int64
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Count(&after)
	if after != grants {
		t.Fatalf("a grant was made with the provider down")
	}
	for i := 1; i <= 3; i++ {
		n, _ := f.s.RunMeetingGuestPresence(t.Context(), now.Add(time.Duration(i)*guestPresenceInterval))
		if want := map[bool]int{true: 1, false: 0}[i == 3]; n != want {
			t.Fatalf("failed check %d evicted %d, want %d", i, n, want)
		}
	}
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), claims, callID, false); e == nil {
		t.Fatalf("guest kept media through three failed checks")
	}

	// Alone past the window, then the provider fails: evicted at once.
	f.lk.fail.Store(false)
	_, gid2, _, claims2 := f.admittedWithGrant("Alone Then Unknown")
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("guest_id=? AND active=?", gid2, true).Update("joined_at", time.Now().UTC())
	f.lk.listOnly(claims2.Subject)
	base := now.Add(time.Hour)
	if n, e := f.s.RunMeetingGuestPresence(t.Context(), base); e != nil || n != 0 {
		t.Fatalf("first alone check: %d %v", n, e)
	}
	f.lk.fail.Store(true)
	if n, _ := f.s.RunMeetingGuestPresence(t.Context(), base.Add(guestAloneWindow+guestPresenceInterval)); n != 1 {
		t.Fatalf("alone past the window with the provider down: evicted %d", n)
	}
}

// The real "members left" case: the room still lists the guests themselves.
func TestMeetingGuestOnlyGuestsInRoomIsAlone(t *testing.T) {
	f := newGuestFixture(t)
	gC, gid, callID, claims := f.admittedWithGrant("Left Behind")
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("guest_id=? AND active=?", gid, true).Update("joined_at", time.Now().UTC())
	f.lk.listOnly(claims.Subject, "guest.other.grant")
	now := time.Now().UTC()
	if n, e := f.s.RunMeetingGuestPresence(t.Context(), now); e != nil || n != 0 {
		t.Fatalf("first check: %d %v", n, e)
	}
	if n, e := f.s.RunMeetingGuestPresence(t.Context(), now.Add(guestAloneWindow+guestPresenceInterval)); e != nil || n != 1 {
		t.Fatalf("guests-only room: evicted %d %v", n, e)
	}
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), claims, callID, false); e == nil {
		t.Fatalf("guest kept media in a guests-only room")
	}
	if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gC); st != 409 || errorCode(b) != "meeting_host_absent" {
		t.Fatalf("rejoin into a guests-only room: %d %v", st, b)
	}
}

// Migration 91 is mirrored byte for byte for Encore and declares every
// column the GORM models write.
func TestMigration91MirrorsAndCoversModels(t *testing.T) {
	up, e := os.ReadFile("../migrations/91_connect_meeting_guests.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"91_connect_meeting_guests.up.sql", "91_connect_meeting_guests.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	// Columns added later by their own migrations (T042: migration 97).
	later, e := os.ReadFile("../migrations/97_connect_breakouts.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	s, _ := testServer(t)
	for _, model := range []any{&ConnectMeetingGuestLink{}, &ConnectMeetingGuest{}, &ConnectMeetingGuestGrant{}} {
		statement := &gorm.Statement{DB: s.db}
		if e := statement.Parse(model); e != nil {
			t.Fatal(e)
		}
		if !bytes.Contains(up, []byte("CREATE TABLE "+statement.Schema.Table+" (")) {
			t.Fatalf("table %s missing", statement.Schema.Table)
		}
		for _, field := range statement.Schema.Fields {
			if field.DBName != "" && !strings.Contains(strings.ReplaceAll(string(up), "\r\n", "\n"), "\n "+field.DBName+" ") &&
				!bytes.Contains(later, []byte("ALTER TABLE "+statement.Schema.Table+" ADD COLUMN "+field.DBName+" ")) {
				t.Errorf("%s.%s is not created by migration 91", statement.Schema.Table, field.DBName)
			}
		}
	}
}

// Follow-up: the sweep re-checks a live guest at most every
// guestSweepInterval and writes checked_at only for the guests it checks.
func TestMeetingGuestSweepIsThrottled(t *testing.T) {
	f := newGuestFixture(t)
	token, _ := f.issue(map[string]any{"maxUses": 2})
	_, a := f.redeem(token, "Due")
	_, b := f.redeem(token, "Fresh")
	t0 := time.Now().UTC().Truncate(time.Second)
	f.s.db.Model(&ConnectMeetingGuest{}).Where("id=?", f.guestID(a)).Update("checked_at", t0.Add(-guestSweepInterval))
	f.s.db.Model(&ConnectMeetingGuest{}).Where("id=?", f.guestID(b)).Update("checked_at", t0.Add(-time.Second))
	if _, e := f.s.sweepMeetingGuests(t.Context(), t0); e != nil {
		t.Fatal(e)
	}
	checked := func(id string) time.Time { return f.guestRow(id).CheckedAt.UTC() }
	if !checked(f.guestID(a)).Equal(t0) {
		t.Fatalf("due guest not checked: %v", checked(f.guestID(a)))
	}
	if !checked(f.guestID(b)).Equal(t0.Add(-time.Second)) {
		t.Fatalf("guest checked a second ago was checked again: %v", checked(f.guestID(b)))
	}
	// The host goes; a tick under guestSweepInterval later checks neither.
	f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.owner).Update("active", false)
	if n, e := f.s.sweepMeetingGuests(t.Context(), t0.Add(5*time.Second)); e != nil || n != 0 {
		t.Fatalf("second tick within the interval: %d %v", n, e)
	}
	if !checked(f.guestID(a)).Equal(t0) || f.guestRow(f.guestID(a)).State != guestWaiting {
		t.Fatalf("guest re-checked within the interval: %+v", f.guestRow(f.guestID(a)))
	}
	// Once due (the fresh one first), both are ended.
	if n, e := f.s.sweepMeetingGuests(t.Context(), t0.Add(guestSweepInterval)); e != nil || n != 2 {
		t.Fatalf("tick after the interval: %d %v", n, e)
	}
	for _, id := range []string{f.guestID(a), f.guestID(b)} {
		if row := f.guestRow(id); row.State != guestRemoved || row.EndReason != "host_unavailable" {
			t.Fatalf("guest not ended: %+v", row)
		}
	}
}

// Follow-up: an admitted guest in the call that makes no request is ended
// for good by the revocation job's grant path alone (its sweep is not due):
// grant ended, RemoveParticipant queued, guest removed with the reason.
func TestMeetingGuestJobEndsQuietJoinedGuest(t *testing.T) {
	cases := []struct {
		name, reason string
		apply        func(f *guestFixture, linkID string)
	}{
		{"occurrence_cancelled", "meeting_cancelled", func(f *guestFixture, _ string) {
			f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Update("state", meetingCancelled)
		}},
		{"link_revoked", "link_revoked", func(f *guestFixture, linkID string) {
			f.s.db.Model(&ConnectMeetingGuestLink{}).Where("id=?", linkID).Update("revoked_at", time.Now().UTC())
		}},
		{"host_unavailable", "host_unavailable", func(f *guestFixture, _ string) {
			f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.owner).Update("active", false)
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newGuestFixture(t)
			_, gid, callID, claims := f.admittedWithGrant("Quiet")
			var link ConnectMeetingGuestLink
			f.s.db.Model(&ConnectMeetingGuest{}).Select("link_id").Where("id=?", gid).Scan(&link.ID)
			f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("guest_id=? AND active=?", gid, true).Updates(map[string]any{"joined_at": time.Now().UTC(), "checked_at": time.Now().UTC().Add(-time.Minute)})
			c.apply(f, link.ID)
			if _, e := f.s.RunMeetingGuestRevocations(t.Context()); e != nil {
				t.Fatal(e)
			}
			if row := f.guestRow(gid); row.State != guestRemoved || row.EndReason != c.reason {
				t.Fatalf("quiet guest after the job: %+v", row)
			}
			var live int64
			f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("guest_id=? AND active=?", gid, true).Count(&live)
			if live != 0 {
				t.Fatalf("grant still active")
			}
			var job CommunicationCallJob
			if e := f.s.db.First(&job, "call_id=? AND operation=? AND identity=?", callID, "RemoveParticipant", claims.Subject).Error; e != nil {
				t.Fatalf("no provider removal queued: %v", e)
			}
		})
	}
}

// Follow-up: leaving after a final denial answers 401 and still clears the
// guest cookie.
func TestMeetingGuestLeaveAfterDenialClearsCookie(t *testing.T) {
	f := newGuestFixture(t)
	token, _ := f.issue(nil)
	gC, _ := f.redeem(token, "Leaver")
	f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.owner).Update("active", false)
	st, b, w := guestReq(t, f.s, "POST", "/api/meeting-guest/leave", map[string]any{}, gC)
	if st != 401 || errorCode(b) != "guest_session_ended" {
		t.Fatalf("leave after the denial: %d %v", st, b)
	}
	cleared := false
	for _, c := range w.Result().Cookies() {
		if c.Name == guestCookieName && c.Value == "" && c.MaxAge < 0 {
			cleared = true
		}
	}
	if !cleared {
		t.Fatalf("guest cookie not cleared: %v", w.Result().Cookies())
	}
}

// Follow-up: a guest alone past the window is not evicted when the provider
// answers that a member is back.
func TestMeetingGuestAloneButMemberBackIsKept(t *testing.T) {
	f := newGuestFixture(t)
	_, gid, callID, claims := f.admittedWithGrant("Kept")
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("guest_id=? AND active=?", gid, true).Update("joined_at", time.Now().UTC())
	f.lk.listOnly(claims.Subject)
	now := time.Now().UTC()
	if n, e := f.s.RunMeetingGuestPresence(t.Context(), now); e != nil || n != 0 {
		t.Fatalf("first check: %d %v", n, e)
	}
	f.lk.only.Store(nil) // a member is in the room again
	if n, e := f.s.RunMeetingGuestPresence(t.Context(), now.Add(guestAloneWindow+guestPresenceInterval)); e != nil || n != 0 {
		t.Fatalf("member back: evicted %d %v", n, e)
	}
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), claims, callID, false); e != nil {
		t.Fatalf("guest lost media with a member in the room: %v", e)
	}
	var g ConnectMeetingGuestGrant
	f.s.db.First(&g, "guest_id=? AND active=?", gid, true)
	if g.AloneSince != nil {
		t.Fatalf("alone mark not cleared")
	}
}
