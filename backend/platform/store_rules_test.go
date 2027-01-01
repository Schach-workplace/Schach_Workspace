package platform

import (
	"net/http"
	"strings"
	"testing"
	"time"
)

func deleteAccount(t *testing.T, s *Server, c *http.Cookie, uid, password string) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, s, "POST", "/api/auth/account/delete", map[string]any{"password": password, "expectedUserId": uid}, c)
	return st, b
}

func storeCode(b map[string]any) string {
	e, _ := b["error"].(map[string]any)
	code, _ := e["code"].(string)
	return code
}

func storeUser(t *testing.T, s *Server, uid string) User {
	t.Helper()
	var u User
	if e := s.db.First(&u, "id=?", uid).Error; e != nil {
		t.Fatal(e)
	}
	return u
}

func storeMember(t *testing.T, s *Server, cid, uid string) Membership {
	t.Helper()
	var m Membership
	if e := s.db.First(&m, "company_id=? AND user_id=?", cid, uid).Error; e != nil {
		t.Fatal(e)
	}
	return m
}

func sendStoreMessage(t *testing.T, s *Server, c *http.Cookie, cid, room, body string) string {
	t.Helper()
	st, b, w := req(t, s, "POST", "/api/companies/"+cid+"/conversations/"+room+"/messages", map[string]any{"body": body, "clientMessageId": newID("client")}, c)
	if st != 200 && st != 201 {
		t.Fatalf("message %d %s", st, w.Body.String())
	}
	m, _ := b["message"].(map[string]any)
	return m["id"].(string)
}

func TestDeleteOwnAccountErasesThePersonAndKeepsTheWork(t *testing.T) {
	s, owner, cid, ownerID, uid, mc := conversationFixture(t)
	room := newConversation(t, s, mc, cid, []string{ownerID, uid}, "group")
	alone := newConversation(t, s, mc, cid, []string{uid}, "group")
	private := newConversation(t, s, mc, cid, []string{ownerID, uid}, "dm")
	message := sendStoreMessage(t, s, mc, cid, room, "The formwork arrives on Monday.")
	now := time.Now().UTC()
	for _, row := range []any{
		&UserMFA{UserID: uid, SecretCipher: []byte("x"), CreatedAt: nowString()},
		&CommunicationDevice{ID: newID("dev"), UserID: uid, Platform: "android", Name: "Phone of Member", PushToken: "token", Active: true, CreatedAt: nowString(), LastSeenAt: nowString()},
		&Notification{ID: newID("not"), CompanyID: cid, UserID: uid, Title: "New comment", Kind: "comment", CreatedAt: nowString()},
		&EmailOutbox{ID: newID("mail"), ToAddress: "member@example.com", Subject: "Hello", Body: []byte("x"), NextAttemptAt: now, ExpiresAt: now.Add(time.Hour), CreatedAt: now},
	} {
		if e := s.db.Create(row).Error; e != nil {
			t.Fatal(e)
		}
	}

	if st, b := deleteAccount(t, s, mc, uid, "wrong-password"); st != 403 || storeCode(b) != "invalid_password" {
		t.Fatalf("wrong password: %d %v", st, b)
	}
	if st, _ := deleteAccount(t, s, mc, ownerID, "A-strong-password!2026"); st != 409 {
		t.Fatalf("a session of another person deleted this account: %d", st)
	}
	if u := storeUser(t, s, uid); u.DeletedAccount != nil || u.Suspended {
		t.Fatal("a refused deletion changed the account")
	}
	if st, b := deleteAccount(t, s, mc, uid, "A-strong-password!2026"); st != 200 {
		t.Fatalf("delete: %d %v", st, b)
	}

	u := storeUser(t, s, uid)
	if u.Name != formerMemberName || strings.Contains(u.Email, "member@example.com") || u.PasswordHash != "" || !u.Suspended || u.DeletedAccount == nil {
		t.Fatalf("personal data left: %+v", u)
	}
	if st, _, _ := req(t, s, "GET", "/api/auth/session", nil, mc); st != 401 {
		t.Fatalf("the session survived: %d", st)
	}
	if st, _, _ := req(t, s, "POST", "/api/auth/login", map[string]any{"email": "member@example.com", "password": "A-strong-password!2026"}, nil); st == 200 {
		t.Fatal("a deleted account signed in")
	}
	if m := storeMember(t, s, cid, uid); m.Active || m.Avatar != "" || m.EmployeeID != "" {
		t.Fatalf("membership: %+v", m)
	}
	for name, count := range map[string]func() int64{
		"mfa":     func() (n int64) { s.db.Model(&UserMFA{}).Where("user_id=?", uid).Count(&n); return },
		"notices": func() (n int64) { s.db.Model(&Notification{}).Where("user_id=?", uid).Count(&n); return },
		"mail": func() (n int64) {
			s.db.Model(&EmailOutbox{}).Where("to_address=?", "member@example.com").Count(&n)
			return
		},
		"device": func() (n int64) {
			s.db.Model(&CommunicationDevice{}).Where("user_id=? AND (name<>'' OR push_token<>'' OR active=?)", uid, true).Count(&n)
			return
		},
	} {
		if n := count(); n != 0 {
			t.Errorf("%s: %d rows left", name, n)
		}
	}

	var kept Message
	if e := s.db.First(&kept, "id=?", message).Error; e != nil || kept.Body == "" {
		t.Fatalf("the message of the company is gone: %v", e)
	}
	var next ConversationMember
	if e := s.db.First(&next, "conversation_id=? AND user_id=?", room, ownerID).Error; e != nil || next.Role != "owner" {
		t.Fatalf("the room has no new owner: %+v %v", next, e)
	}
	var closed Conversation
	if e := s.db.First(&closed, "id=?", alone).Error; e != nil || !closed.Archived {
		t.Fatalf("a room without people stays open: %v", e)
	}
	// The private chat that the deleted person began is closed, and the other person still reads it
	var direct Conversation
	if e := s.db.First(&direct, "id=?", private).Error; e != nil || !direct.Archived {
		t.Fatalf("the private chat stays open: %v", e)
	}
	if st, _, _ := req(t, s, "GET", "/api/companies/"+cid+"/conversations/"+private+"/messages", nil, owner); st != 200 {
		t.Fatalf("the other person cannot read the private chat: %d", st)
	}
	var notices int64
	s.db.Model(&Notification{}).Where("user_id=? AND kind=?", ownerID, "account_deleted").Count(&notices)
	if notices != 1 {
		t.Fatalf("the founder got %d notices", notices)
	}
	if st, _, w := req(t, s, "GET", "/api/companies/"+cid+"/conversations/"+room, nil, owner); st != 200 || strings.Contains(w.Body.String(), "member@example.com") {
		t.Fatalf("room after the deletion: %d", st)
	}
	// The address is free: the same person can be invited again, as a new account.
	if again := addPerson(t, s, owner, cid, "member@example.com", "member"); again == uid {
		t.Fatal("the deleted account came back")
	}
}

func TestTheLastFounderCannotLeaveACompanyWithoutAFounder(t *testing.T) {
	s, owner, cid, ownerID, uid, _ := conversationFixture(t)
	s.db.Model(&User{}).Where("id=?", ownerID).Update("is_platform_admin", false)
	st, b := deleteAccount(t, s, owner, ownerID, "A-strong-password!2026")
	if st != 409 || storeCode(b) != "last_founder" {
		t.Fatalf("%d %v", st, b)
	}
	if u := storeUser(t, s, ownerID); u.Suspended || u.DeletedAccount != nil || !storeMember(t, s, cid, ownerID).Active {
		t.Fatal("a refused deletion changed the founder")
	}
	s.db.Model(&Membership{}).Where("user_id=?", uid).Update("role", "founder")
	if st, b := deleteAccount(t, s, owner, ownerID, "A-strong-password!2026"); st != 200 {
		t.Fatalf("with a second founder: %d %v", st, b)
	}
}

func TestTheLastPlatformAdministratorStays(t *testing.T) {
	s, owner, _, ownerID, uid, _ := conversationFixture(t)
	s.db.Model(&Membership{}).Where("user_id=?", uid).Update("role", "founder")
	s.db.Model(&User{}).Where("id=?", ownerID).Update("is_platform_admin", true)
	if st, b := deleteAccount(t, s, owner, ownerID, "A-strong-password!2026"); st != 409 || storeCode(b) != "last_platform_admin" {
		t.Fatalf("%d %v", st, b)
	}
	if u := storeUser(t, s, ownerID); u.Suspended || u.DeletedAccount != nil {
		t.Fatal("a refused deletion changed the administrator")
	}
}

func reportsOf(t *testing.T, s *Server, c *http.Cookie, cid, state string) []any {
	t.Helper()
	b := financeOK(t, s, "GET", "/api/companies/"+cid+"/reports?state="+state, nil, c)
	rows, _ := b["reports"].([]any)
	return rows
}

func TestReportAMessage(t *testing.T) {
	s, owner, cid, ownerID, uid, mc := conversationFixture(t)
	other := addPerson(t, s, owner, cid, "other@example.com", "member")
	oc := login(t, s, "other@example.com")
	addPerson(t, s, owner, cid, "admin@example.com", "admin")
	ac := login(t, s, "admin@example.com")
	room := newConversation(t, s, mc, cid, []string{uid, other}, "group")
	message := sendStoreMessage(t, s, oc, cid, room, "An insult.")
	path := "/api/companies/" + cid + "/conversations/" + room + "/messages/" + message + "/report"

	if st, _, _ := req(t, s, "POST", path, map[string]any{"reason": "harassment"}, owner); st != 404 {
		t.Fatalf("somebody outside the room reported: %d", st)
	}
	if st, _, _ := req(t, s, "POST", path, map[string]any{"reason": "harassment"}, oc); st != 422 {
		t.Fatalf("own message: %d", st)
	}
	for _, body := range []map[string]any{{"reason": "nonsense"}, {"reason": "other"}} {
		if st, _, _ := req(t, s, "POST", path, body, mc); st != 422 {
			t.Fatalf("%v: %d", body, st)
		}
	}
	st, first, w := req(t, s, "POST", path, map[string]any{"reason": "harassment", "details": "In front of everybody."}, mc)
	if st != 201 {
		t.Fatalf("report: %d %s", st, w.Body.String())
	}
	if _, second, _ := req(t, s, "POST", path, map[string]any{"reason": "harassment"}, mc); second["id"] != first["id"] {
		t.Fatal("the same report was saved twice")
	}
	var told []string
	s.db.Model(&Notification{}).Where("kind=?", contentReportKind).Pluck("user_id", &told)
	if len(told) != 2 || !in(ownerID, told...) || in(other, told...) {
		t.Fatalf("told: %v", told)
	}
	if st, _, _ := req(t, s, "GET", "/api/companies/"+cid+"/reports", nil, mc); st != 403 {
		t.Fatalf("a member read the reports: %d", st)
	}
	rows := reportsOf(t, s, ac, cid, "open")
	if len(rows) != 1 {
		t.Fatalf("open reports: %v", rows)
	}
	row := rows[0].(map[string]any)
	if row["excerpt"] != "An insult." || row["targetUserId"] != other || row["details"] != "In front of everybody." {
		t.Fatalf("report: %v", row)
	}
	decide := "/api/companies/" + cid + "/reports/" + first["id"].(string) + "/decide"
	if st, _, _ := req(t, s, "POST", decide, map[string]any{"expectedVersion": 1, "action": "remove_message"}, mc); st != 403 {
		t.Fatalf("a member decided: %d", st)
	}
	financeOK(t, s, "POST", decide, map[string]any{"expectedVersion": 1, "action": "remove_message", "note": "Talked to both."}, ac)
	if st, _, _ := req(t, s, "POST", decide, map[string]any{"expectedVersion": 1, "action": "dismiss"}, owner); st != 409 {
		t.Fatalf("decided twice: %d", st)
	}
	var m Message
	s.db.First(&m, "id=?", message)
	if !m.Removed || m.Body != "" {
		t.Fatalf("the message is still there: %+v", m)
	}
	closed := reportsOf(t, s, owner, cid, "closed")
	if len(closed) != 1 || closed[0].(map[string]any)["excerpt"] != "" || closed[0].(map[string]any)["messageRemoved"] != true {
		t.Fatalf("closed reports: %v", closed)
	}
	var answers int64
	s.db.Model(&Notification{}).Where("user_id=? AND kind=?", uid, contentReportAnswer).Count(&answers)
	if answers != 1 || len(reportsOf(t, s, owner, cid, "open")) != 0 {
		t.Fatalf("%d answers", answers)
	}
}

func TestAReportedAdministratorNeverSeesTheReport(t *testing.T) {
	s, owner, cid, ownerID, _, mc := conversationFixture(t)
	path := "/api/companies/" + cid + "/reports"
	body := map[string]any{"kind": "person", "userId": ownerID, "reason": "harassment"}
	if st, b, _ := req(t, s, "POST", path, body, mc); st != 409 || storeCode(b) != "no_report_reader" {
		t.Fatalf("a report that nobody can read was taken: %d %v", st, b)
	}
	addPerson(t, s, owner, cid, "admin@example.com", "admin")
	ac := login(t, s, "admin@example.com")
	st, made, w := req(t, s, "POST", path, body, mc)
	if st != 201 {
		t.Fatalf("report: %d %s", st, w.Body.String())
	}
	if rows := reportsOf(t, s, owner, cid, "open"); len(rows) != 0 {
		t.Fatalf("the reported founder sees it: %v", rows)
	}
	var told int64
	s.db.Model(&Notification{}).Where("user_id=? AND kind=?", ownerID, contentReportKind).Count(&told)
	if told != 0 {
		t.Fatal("the reported founder was told")
	}
	decide := path + "/" + made["id"].(string) + "/decide"
	if st, _, _ := req(t, s, "POST", decide, map[string]any{"expectedVersion": 1, "action": "dismiss"}, owner); st != 404 {
		t.Fatalf("the reported founder decided: %d", st)
	}
	if len(reportsOf(t, s, ac, cid, "open")) != 1 {
		t.Fatal("the other administrator does not see the report")
	}
	financeOK(t, s, "POST", decide, map[string]any{"expectedVersion": 1, "action": "handled"}, ac)
}

func TestReportAnAIAnswerAndTheLimits(t *testing.T) {
	s, owner, cid, _, uid, mc := conversationFixture(t)
	path := "/api/companies/" + cid + "/reports"
	for _, body := range []map[string]any{
		{"kind": "ai_answer", "reason": "false"},
		{"kind": "person", "userId": uid, "reason": "spam"},
		{"kind": "person", "userId": "nobody", "reason": "spam"},
		{"kind": "other", "reason": "spam"},
	} {
		if st, _, _ := req(t, s, "POST", path, body, mc); st != 422 {
			t.Fatalf("%v: %d", body, st)
		}
	}
	for i := 0; i < contentReportsPerDay; i++ {
		if st, _, w := req(t, s, "POST", path, map[string]any{"kind": "ai_answer", "text": "A wrong answer.", "reason": "false"}, mc); st != 201 {
			t.Fatalf("report %d: %d %s", i, st, w.Body.String())
		}
	}
	if st, _, _ := req(t, s, "POST", path, map[string]any{"kind": "ai_answer", "text": "One more.", "reason": "false"}, mc); st != 429 {
		t.Fatalf("no limit: %d", st)
	}
	// Pages meet without a gap.
	for i := 0; i < contentReportPage; i++ {
		s.db.Create(&ContentReport{ID: newID("rep"), CompanyID: cid, ReporterID: uid, Kind: "ai_answer", Reason: "false", Excerpt: "x", State: "open", Version: 1, CreatedAt: time.Now().UTC().Add(-48 * time.Hour)})
	}
	first := financeOK(t, s, "GET", path, nil, owner)
	second := financeOK(t, s, "GET", path+"?after="+first["next"].(string), nil, owner)
	if a, b := len(first["reports"].([]any)), len(second["reports"].([]any)); a != contentReportPage || b != contentReportsPerDay || second["next"] != "" {
		t.Fatalf("pages %d and %d", a, b)
	}
}

func TestTermsAreAcceptedOnce(t *testing.T) {
	s, _, _, _, uid, mc := conversationFixture(t)
	if b := financeOK(t, s, "GET", "/api/auth/session", nil, mc); b["termsAccepted"] != false || b["termsVersion"] != termsVersion {
		t.Fatalf("session: %v", b)
	}
	if st, _, _ := req(t, s, "POST", "/api/auth/terms", map[string]any{"version": "2020-01"}, mc); st != 409 {
		t.Fatalf("old terms: %d", st)
	}
	financeOK(t, s, "POST", "/api/auth/terms", map[string]any{"version": termsVersion}, mc)
	before := storeUser(t, s, uid)
	financeOK(t, s, "POST", "/api/auth/terms", map[string]any{"version": termsVersion}, mc)
	if after := storeUser(t, s, uid); after.TermsAcceptedAt == nil || !after.TermsAcceptedAt.Equal(*before.TermsAcceptedAt) {
		t.Fatal("the time of the acceptance moved")
	}
	if b := financeOK(t, s, "GET", "/api/auth/session", nil, mc); b["termsAccepted"] != true {
		t.Fatalf("session: %v", b)
	}
}
