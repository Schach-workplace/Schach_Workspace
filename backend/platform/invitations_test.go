package platform

import (
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"testing"
	"time"
)

func TestCompanyInvitationRosterIncludesAllOutstandingInvitations(t *testing.T) {
	f := newInvitationFixture(t)
	if status, body := f.invite(t, f.founder, "first@example.invalid", "member"); status != 201 {
		t.Fatal(status, body)
	}
	var first CompanyInvitation
	if err := f.s.db.First(&first, "company_id=? AND email=?", f.cid, "first@example.invalid").Error; err != nil {
		t.Fatal(err)
	}
	rows := make([]CompanyInvitation, 201)
	for index := range rows {
		row := first
		row.ID = newID("inv")
		row.Email = fmt.Sprintf("roster-%d@example.invalid", index)
		row.TokenHash = hashToken(row.ID)
		if index == 200 {
			row.Status = "revoked"
		}
		rows[index] = row
	}
	if err := f.s.db.CreateInBatches(&rows, 50).Error; err != nil {
		t.Fatal(err)
	}
	base := "/api/companies/" + f.cid + "/invitations"
	status, body, _ := req(t, f.s, "GET", base+"?status=pending", nil, f.founder)
	if status != 200 || len(body["invitations"].([]any)) != 201 {
		t.Fatal(status, "expected all 201 outstanding invitations")
	}
	status, body, _ = req(t, f.s, "GET", base, nil, f.founder)
	if status != 200 || len(body["invitations"].([]any)) != 200 {
		t.Fatal(status, "expected historical list limit")
	}
}

var invitationLinkPattern = regexp.MustCompile(`/#/invitation\?token=([0-9a-f]{64})`)

type invitationFixture struct {
	s       *Server
	mailer  *captureMailer
	founder *http.Cookie
	cid     string
}

func newInvitationFixture(t *testing.T) invitationFixture {
	t.Helper()
	s, mailer := resetServer(t, false)
	founder := login(t, s, "founder@example.com")
	return invitationFixture{s: s, mailer: mailer, founder: founder, cid: firstCompany(t, s, founder)}
}

func (f invitationFixture) invite(t *testing.T, cookie *http.Cookie, email, role string) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, f.s, "POST", "/api/companies/"+f.cid+"/invitations", map[string]any{"email": email, "role": role, "capacityHours": 32}, cookie)
	return st, b
}

func (f invitationFixture) lastToken(t *testing.T) string {
	t.Helper()
	if _, err := f.s.RunEmailOutbox(t.Context(), 20); err != nil {
		t.Fatal(err)
	}
	if len(f.mailer.sent) == 0 {
		t.Fatal("no email")
	}
	m := invitationLinkPattern.FindStringSubmatch(f.mailer.sent[len(f.mailer.sent)-1].Body)
	if m == nil {
		t.Fatal("no invitation link")
	}
	return m[1]
}

func (f invitationFixture) member(t *testing.T, email string) (Membership, bool) {
	t.Helper()
	var u User
	if f.s.db.First(&u, "email=?", email).Error != nil {
		return Membership{}, false
	}
	var m Membership
	err := f.s.db.First(&m, "company_id=? AND user_id=?", f.cid, u.ID).Error
	return m, err == nil
}

// existingAccount creates an account with no company, like a person who left
// another workspace.
func (f invitationFixture) existingAccount(t *testing.T, email string) {
	t.Helper()
	hash, err := passwordHash(strongPassword)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.s.db.Create(&User{ID: newID("usr"), Name: "Existing Person", Email: email, PasswordHash: hash, SessionEpoch: 1}).Error; err != nil {
		t.Fatal(err)
	}
}

func TestInvitationResponseDoesNotRevealExistingAccounts(t *testing.T) {
	f := newInvitationFixture(t)
	f.existingAccount(t, "known@example.com")
	st1, known := f.invite(t, f.founder, "known@example.com", "member")
	st2, unknown := f.invite(t, f.founder, "new@example.com", "member")
	if st1 != 201 || st2 != 201 {
		t.Fatal(st1, known, st2, unknown)
	}
	keys := func(m map[string]any) []string {
		out := []string{}
		for k := range m["invitation"].(map[string]any) {
			out = append(out, k)
		}
		sort.Strings(out)
		return out
	}
	if len(keys(known)) != len(keys(unknown)) {
		t.Fatal("responses differ", known, unknown)
	}
	if _, ok := f.member(t, "known@example.com"); ok {
		t.Fatal("an existing account must not join before accepting")
	}
}

func TestExistingAccountSignsInAcceptsAndKeepsItsSession(t *testing.T) {
	f := newInvitationFixture(t)
	f.existingAccount(t, "known@example.com")
	if st, _ := loginFrom(t, f.s, "192.0.2.5:1", "", "known@example.com", strongPassword); st != 403 {
		t.Fatalf("an account with no company and no invitation stays blocked: %d", st)
	}
	f.invite(t, f.founder, "known@example.com", "manager")
	cookie := login(t, f.s, "known@example.com")
	otherSession := login(t, f.s, "known@example.com")
	st, b, _ := req(t, f.s, "GET", "/api/invitations", nil, cookie)
	list := b["invitations"].([]any)
	if st != 200 || len(list) != 1 || list[0].(map[string]any)["companyName"] == "" {
		t.Fatal(st, b)
	}
	id := list[0].(map[string]any)["id"].(string)
	if st, b, _ := req(t, f.s, "POST", "/api/invitations/"+id+"/accept", nil, cookie); st != 200 {
		t.Fatal(st, b)
	}
	m, ok := f.member(t, "known@example.com")
	if !ok || m.Role != "manager" || m.CapacityHours != 32 || !m.Active {
		t.Fatalf("membership not created as invited: %+v", m)
	}
	st, b, _ = req(t, f.s, "GET", "/api/auth/session", nil, cookie)
	if st != 200 || len(b["companies"].([]any)) != 1 {
		t.Fatalf("accepting session must stay signed in and see the company: %d %v", st, b)
	}
	st, b, _ = req(t, f.s, "GET", "/api/auth/session", nil, otherSession)
	if st != 200 || len(b["companies"].([]any)) != 1 {
		t.Fatalf("other sessions must stay signed in and see the company: %d %v", st, b)
	}
	if st, _, _ := req(t, f.s, "POST", "/api/invitations/"+id+"/accept", nil, cookie); st != 400 {
		t.Fatalf("an answered invitation cannot be accepted twice: %d", st)
	}
}

func TestNewPersonCreatesAccountFromLink(t *testing.T) {
	f := newInvitationFixture(t)
	f.invite(t, f.founder, "New.Person@Example.com", "member")
	token := f.lastToken(t)
	st, b, _ := req(t, f.s, "POST", "/api/invitations/preview", map[string]any{"token": token}, nil)
	if st != 200 || b["accountExists"] != false || b["invitation"].(map[string]any)["email"] != "new.person@example.com" {
		t.Fatal(st, b)
	}
	if st, b, _ := req(t, f.s, "POST", "/api/invitations/join", map[string]any{"token": token, "name": "New Person", "password": "Join123"}, nil); st != 422 {
		t.Fatal("weak password must be refused", st, b)
	}
	if st, b, _ := req(t, f.s, "POST", "/api/invitations/join", map[string]any{"token": token, "name": "New Person", "password": "Join1234"}, nil); st != 201 {
		t.Fatal(st, b)
	}
	if m, ok := f.member(t, "new.person@example.com"); !ok || m.Role != "member" {
		t.Fatal("membership missing", m)
	}
	if st, _ := loginFrom(t, f.s, "192.0.2.5:1", "", "new.person@example.com", "Join1234"); st != 200 {
		t.Fatalf("new password rejected: %d", st)
	}
	if st, _, _ := req(t, f.s, "POST", "/api/invitations/join", map[string]any{"token": token, "name": "Again", "password": strongPassword}, nil); st != 400 {
		t.Fatalf("link must be single use: %d", st)
	}
}

func TestDeclineRevokeExpiryAndReinvite(t *testing.T) {
	f := newInvitationFixture(t)
	f.existingAccount(t, "known@example.com")
	f.invite(t, f.founder, "known@example.com", "member")
	cookie := login(t, f.s, "known@example.com")
	_, b, _ := req(t, f.s, "GET", "/api/invitations", nil, cookie)
	id := b["invitations"].([]any)[0].(map[string]any)["id"].(string)
	if st, _, _ := req(t, f.s, "POST", "/api/invitations/"+id+"/decline", nil, cookie); st != 200 {
		t.Fatal(st)
	}
	if _, ok := f.member(t, "known@example.com"); ok {
		t.Fatal("decline must not join")
	}

	f.invite(t, f.founder, "later@example.com", "member")
	first := f.lastToken(t)
	f.invite(t, f.founder, "later@example.com", "member")
	second := f.lastToken(t)
	if st, _, _ := req(t, f.s, "POST", "/api/invitations/preview", map[string]any{"token": first}, nil); st != 400 {
		t.Fatalf("re-inviting replaces the earlier link: %d", st)
	}
	var inv CompanyInvitation
	f.s.db.First(&inv, "token_hash=?", resetTokenHash(second))
	if st, b, _ := req(t, f.s, "POST", "/api/companies/"+f.cid+"/invitations/"+inv.ID+"/revoke", nil, f.founder); st != 200 {
		t.Fatal(st, b)
	}
	if st, _, _ := req(t, f.s, "POST", "/api/invitations/join", map[string]any{"token": second, "name": "Later", "password": strongPassword}, nil); st != 400 {
		t.Fatalf("withdrawn invitation must not work: %d", st)
	}

	f.invite(t, f.founder, "expired@example.com", "member")
	token := f.lastToken(t)
	f.s.db.Model(&CompanyInvitation{}).Where("token_hash=?", resetTokenHash(token)).Update("expires_at", time.Now().UTC().Add(-time.Minute))
	if st, _, _ := req(t, f.s, "POST", "/api/invitations/join", map[string]any{"token": token, "name": "Late", "password": strongPassword}, nil); st != 400 {
		t.Fatalf("expired invitation must not work: %d", st)
	}
	_, b, _ = req(t, f.s, "GET", "/api/companies/"+f.cid+"/invitations", nil, f.founder)
	statuses := map[string]bool{}
	for _, row := range b["invitations"].([]any) {
		statuses[row.(map[string]any)["status"].(string)] = true
	}
	for _, want := range []string{"declined", "revoked", "expired"} {
		if !statuses[want] {
			t.Fatal("admin list missing status", want, statuses)
		}
	}
}

func TestInvitationAuthorityIsRecheckedAtAcceptance(t *testing.T) {
	f := newInvitationFixture(t)
	st, b, _ := req(t, f.s, "POST", "/api/companies/"+f.cid+"/people", map[string]any{"name": "Admin Person", "email": "admin@example.com", "password": strongPassword, "role": "admin", "capacityHours": 40}, f.founder)
	if st != 200 && st != 201 {
		t.Fatal(st, b)
	}
	admin := login(t, f.s, "admin@example.com")
	if st, _ := f.invite(t, admin, "ceo@example.com", "ceo"); st != 403 {
		t.Fatalf("admin must not invite above its rank: %d", st)
	}
	if st, _ := f.invite(t, admin, "admin@example.com", "member"); st != 422 {
		t.Fatalf("existing member must be edited, not invited: %d", st)
	}
	if st, b := f.invite(t, admin, "pending@example.com", "admin"); st != 201 {
		t.Fatal(st, b)
	}
	token := f.lastToken(t)
	var adminMember Membership
	var adminUser User
	f.s.db.First(&adminUser, "email=?", "admin@example.com")
	f.s.db.First(&adminMember, "company_id=? AND user_id=?", f.cid, adminUser.ID)
	if st, b, _ := req(t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+adminUser.ID, map[string]any{"role": "member", "expectedVersion": adminMember.Version}, f.founder); st != 200 {
		t.Fatal(st, b)
	}
	st, b, _ = req(t, f.s, "POST", "/api/invitations/join", map[string]any{"token": token, "name": "Pending", "password": strongPassword}, nil)
	if st != 409 || b["error"].(map[string]any)["code"] != "invitation_authority_changed" {
		t.Fatalf("demoted inviter must no longer grant admin: %d %v", st, b)
	}
	var count int64
	f.s.db.Model(&User{}).Where("email=?", "pending@example.com").Count(&count)
	if count != 0 {
		t.Fatal("refused join must not leave an account behind")
	}
}

func TestInvitationsRequireEmailDelivery(t *testing.T) {
	s, _ := testServer(t)
	c := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, c)
	st, b, _ := req(t, s, "POST", "/api/companies/"+cid+"/invitations", map[string]any{"email": "x@example.com", "role": "member"}, c)
	if st != 503 {
		t.Fatal(st, b)
	}
}
