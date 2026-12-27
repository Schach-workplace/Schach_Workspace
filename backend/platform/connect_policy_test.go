package platform

import (
	"testing"
	"time"
)

func policyInt(v int) *int { return &v }

// No policy row: every helper answers the deployment defaults, so nothing
// changes for a company until someone sets a policy.
func TestPolicyDefaultsAreTheDeploymentBehaviour(t *testing.T) {
	s, c, cid, owner, uid, _ := conversationFixture(t)
	room := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	p, e := companyPolicy(s.db, cid)
	if e != nil || p.Version != 0 || !p.GuestsAllowed || p.RetentionEditor != "admin" {
		t.Fatalf("default policy %+v %v", p, e)
	}
	r, e := s.roomRetention(s.db, cid, room)
	if e != nil || r.Messages != (retentionRule{keepForeverDays, "deployment"}) || r.Files != (retentionRule{keepForeverDays, "deployment"}) || r.Recordings != (retentionRule{10, "deployment"}) || r.Transcripts != (retentionRule{90, "deployment"}) || r.filesManaged {
		t.Fatalf("default retention %+v %v", r, e)
	}
}

func TestPolicyResolutionRoomThenCompanyThenDeployment(t *testing.T) {
	s, c, cid, owner, uid, _ := conversationFixture(t)
	room := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	other := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	company := defaultCompanyPolicy(cid)
	company.MessageRetentionDays, company.FileRetentionDays, company.GuestsAllowed = policyInt(100), policyInt(50), false
	if e := s.db.Create(&company).Error; e != nil {
		t.Fatal(e)
	}
	if e := s.db.Create(&ConnectRoomPolicy{CompanyID: cid, ConversationID: room, MessageRetentionDays: policyInt(7), RecordingRetentionDays: policyInt(30), UpdatedAt: time.Now().UTC()}).Error; e != nil {
		t.Fatal(e)
	}
	r, e := s.roomRetention(s.db, cid, room)
	if e != nil || r.Messages != (retentionRule{7, "room"}) || r.Files != (retentionRule{50, "company"}) || r.Recordings != (retentionRule{30, "room"}) {
		t.Fatalf("override %+v %v", r, e)
	}
	if days, e := s.messageRetentionDays(s.db, cid, other); e != nil || days != 100 {
		t.Fatalf("company default %d %v", days, e)
	}
	// Another company sees none of it.
	if days, e := s.messageRetentionDays(s.db, "cmp_other", room); e != nil || days != keepForeverDays {
		t.Fatalf("cross-company %d %v", days, e)
	}
	// An explicit false is stored as false.
	if p, e := companyPolicy(s.db, cid); e != nil || p.GuestsAllowed {
		t.Fatalf("guests switched off was not stored: %+v %v", p, e)
	}
}

func TestGuestLinkDeadlineFollowsPolicy(t *testing.T) {
	created := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	end := created.Add(48 * time.Hour)
	p := defaultCompanyPolicy("c")
	if got := p.guestLinkDeadline(created, end); !got.Equal(end) {
		t.Fatal("default must keep the meeting end", got)
	}
	p.GuestLinkMaxMinutes = policyInt(60)
	if got := p.guestLinkDeadline(created, end); !got.Equal(created.Add(time.Hour)) {
		t.Fatal("policy limit", got)
	}
	if got := p.guestLinkDeadline(created, created.Add(time.Minute)); !got.Equal(created.Add(time.Minute)) {
		t.Fatal("never past the meeting", got)
	}
	p.GuestsAllowed = false
	if got := p.guestLinkDeadline(created, end); !got.IsZero() {
		t.Fatal("guests off must end every link", got)
	}
}

func TestPolicyEditorRoles(t *testing.T) {
	for _, c := range []struct {
		role, editor string
		want         bool
	}{{"admin", "admin", true}, {"ceo", "admin", true}, {"admin", "ceo", false}, {"ceo", "founder", false}, {"founder", "founder", true}, {"head", "admin", false}, {"viewer", "admin", false}, {"founder", "", false}} {
		if got := canEditPolicy(c.role, c.editor); got != c.want {
			t.Errorf("canEditPolicy(%s,%s)=%v", c.role, c.editor, got)
		}
	}
}
