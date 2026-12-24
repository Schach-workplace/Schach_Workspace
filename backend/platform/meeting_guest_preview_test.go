package platform

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func (f *guestFixture) preview(token string) (int, map[string]any, *httptest.ResponseRecorder) {
	f.t.Helper()
	return guestReq(f.t, f.s, "POST", "/api/meeting-guest/preview", map[string]any{"token": token}, nil)
}

func (f *guestFixture) linkUses(id string) int {
	f.t.Helper()
	var link ConnectMeetingGuestLink
	if e := f.s.db.First(&link, "id=?", id).Error; e != nil {
		f.t.Fatal(e)
	}
	return link.UseCount
}

// A usable link shows the meeting before the person enters: nothing more than
// a guest may see, no use taken and nobody in the lobby.
func TestMeetingGuestPreview(t *testing.T) {
	f := newGuestFixture(t)
	token, linkID := f.issue(map[string]any{"maxUses": 2})
	st, b, w := f.preview(token)
	if st != 200 || b["state"] != guestPreviewOpen || len(w.Result().Cookies()) != 0 {
		t.Fatalf("preview %d %s", st, w.Body.String())
	}
	if m := b["meeting"].(map[string]any); m["title"] != "Weekly planning" || m["organizerName"] == "" || m["companyName"] == "" || m["startAt"] == nil || m["endAt"] == nil {
		t.Fatalf("preview meeting %v", m)
	}
	for _, secret := range []string{f.owner, f.alice, f.bob, f.room, f.cid, f.meeting, f.occurrence, linkID, "@example.com", "Internal margin notes", "founder"} {
		if strings.Contains(w.Body.String(), secret) {
			t.Fatalf("preview shows %q: %s", secret, w.Body.String())
		}
	}
	var guests int64
	f.s.db.Model(&ConnectMeetingGuest{}).Count(&guests)
	if guests != 0 || f.linkUses(linkID) != 0 {
		t.Fatalf("a preview made %d guests and took %d uses", guests, f.linkUses(linkID))
	}
	// Locked, full and too early are said, each before a use is lost.
	f.lock(true)
	if _, b, _ := f.preview(token); b["state"] != guestPreviewLocked {
		t.Fatalf("locked %v", b)
	}
	f.lock(false)
	var m ConnectMeeting
	f.s.db.First(&m, "id=?", f.meeting)
	for range maxGuestsPerOccurrence {
		if e := f.s.db.Create(&ConnectMeetingGuest{ID: newID("mgst"), CompanyID: f.cid, MeetingID: f.meeting, OccurrenceID: f.occurrence, ConversationID: m.ConversationID, LinkID: linkID, DisplayName: "Filler", SessionHash: meetingGuestHash("filler", newID("h")), State: guestWaiting, Version: 1, CreatedAt: time.Now().UTC()}).Error; e != nil {
			t.Fatal(e)
		}
	}
	if _, b, _ := f.preview(token); b["state"] != guestPreviewFull {
		t.Fatalf("full %v", b)
	}
	start := time.Now().UTC().Add(2 * time.Hour)
	f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Updates(map[string]any{"start_at": start, "end_at": start.Add(time.Hour)})
	_, b, _ = f.preview(token)
	opens, e := time.Parse(time.RFC3339Nano, b["opensAt"].(string))
	if b["state"] != guestPreviewTooEarly || e != nil || !opens.Before(start) {
		t.Fatalf("too early %v", b)
	}
}

// A link that cannot be used gets one answer, the same from the preview and
// the redemption, so nobody can find out what is behind it.
func TestMeetingGuestPreviewUniformRefusals(t *testing.T) {
	f := newGuestFixture(t)
	refusal := func(token string) string {
		t.Helper()
		st, _, w := f.preview(token)
		f.s.guestRedeems = newAttemptLimiter(guestRedeemAddressLimit)
		redeemed, _, other := guestReq(t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": token, "displayName": "Mallory"}, nil)
		if st != 404 || redeemed != 404 || w.Body.String() != other.Body.String() {
			t.Fatalf("preview %d %s, redeem %d %s", st, w.Body.String(), redeemed, other.Body.String())
		}
		return w.Body.String()
	}
	want := refusal(guestInvitePrefix + strings.Repeat("0", 64))
	used, _ := f.issue(nil)
	f.redeem(used, "First")
	revoked, revokedID := f.issue(nil)
	financeOK(t, f.s, "POST", f.linksPath()+"/"+revokedID+"/revoke", map[string]any{}, f.ownerC)
	expired, expiredID := f.issue(nil)
	f.s.db.Model(&ConnectMeetingGuestLink{}).Where("id=?", expiredID).Update("expires_at", time.Now().UTC().Add(-time.Second))
	live, _ := f.issue(map[string]any{"maxUses": 5})
	for name, token := range map[string]string{"empty": "", "malformed": "not-a-token", "guessed meeting": f.meeting, "used up": used, "revoked": revoked, "expired": expired} {
		if got := refusal(token); got != want {
			t.Fatalf("%s answered %s, want %s", name, got, want)
		}
	}
	f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.owner).Update("active", false)
	if got := refusal(live); got != want {
		t.Fatalf("host gone: %s", got)
	}
	f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.owner).Update("active", true)
	f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Update("state", meetingCancelled)
	if got := refusal(live); got != want {
		t.Fatalf("cancelled: %s", got)
	}
}

// Previews are limited per address; the limit does not stop a redemption.
func TestMeetingGuestPreviewLimit(t *testing.T) {
	f := newGuestFixture(t)
	token, _ := f.issue(nil)
	f.s.guestCalls = newAttemptLimiter(2)
	for range 2 {
		if st, _, _ := f.preview(guestInvitePrefix + strings.Repeat("1", 64)); st != http.StatusNotFound {
			t.Fatalf("guess %d", st)
		}
	}
	if st, b, _ := f.preview(token); st != 429 || errorCode(b) != "too_many_attempts" {
		t.Fatalf("after the limit %d %v", st, b)
	}
	f.redeem(token, "Patient")
}
