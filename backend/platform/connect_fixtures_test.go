package platform

import (
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"gorm.io/gorm"
)

// connectFixtureTestPassword is a test-only credential; the production
// package exports no fixture password.
const connectFixtureTestPassword = "Test-fixture-only-2026!"

func connectFixtureTestOptions() ConnectFixtureOptions {
	return ConnectFixtureOptions{Companies: 2, UsersPerCompany: 7, MessagesPerConversation: 5, Environment: "test", Password: connectFixtureTestPassword}
}

// connectFixtureSnapshot is the canonical, deterministic projection of the
// generated dataset. Event/outbox IDs and password salts come from the
// production code paths and are intentionally excluded.
func connectFixtureSnapshot(t *testing.T, db *gorm.DB) []string {
	t.Helper()
	out := []string{}
	var companies []Company
	if e := db.Where("id LIKE ?", connectFixturePrefix+"%").Order("id").Find(&companies).Error; e != nil {
		t.Fatal(e)
	}
	for _, c := range companies {
		out = append(out, fmt.Sprintf("company %s %s %s", c.ID, c.Slug, c.Name))
	}
	var users []User
	if e := db.Where("email LIKE ?", "%@"+ConnectFixtureEmailDomain).Order("id").Find(&users).Error; e != nil {
		t.Fatal(e)
	}
	for _, u := range users {
		out = append(out, fmt.Sprintf("user %s %s %s", u.ID, u.Email, u.Name))
	}
	var memberships []Membership
	if e := db.Where("company_id LIKE ?", connectFixturePrefix+"%").Order("id").Find(&memberships).Error; e != nil {
		t.Fatal(e)
	}
	for _, m := range memberships {
		out = append(out, fmt.Sprintf("membership %s %s %s %s %s", m.ID, m.CompanyID, m.UserID, m.Role, m.DepartmentID))
	}
	var departments []Department
	if e := db.Where("company_id LIKE ?", connectFixturePrefix+"%").Order("id").Find(&departments).Error; e != nil {
		t.Fatal(e)
	}
	for _, d := range departments {
		out = append(out, fmt.Sprintf("department %s %s %s %s", d.ID, d.CompanyID, d.Name, d.HeadID))
	}
	var conversations []Conversation
	if e := db.Where("company_id LIKE ?", connectFixturePrefix+"%").Order("id").Find(&conversations).Error; e != nil {
		t.Fatal(e)
	}
	for _, c := range conversations {
		out = append(out, fmt.Sprintf("conversation %s %s %s %t %q %s %d %d %s", c.ID, c.CompanyID, c.Kind, c.Public, c.Title, c.PairKey, c.NextSequence, c.NextEvent, c.CreatedAt))
	}
	var members []ConversationMember
	if e := db.Where("company_id LIKE ?", connectFixturePrefix+"%").Order("conversation_id, user_id").Find(&members).Error; e != nil {
		t.Fatal(e)
	}
	for _, m := range members {
		out = append(out, fmt.Sprintf("member %s %s %s %t", m.ConversationID, m.UserID, m.Role, m.Active))
	}
	var messages []Message
	if e := db.Where("company_id LIKE ?", connectFixturePrefix+"%").Order("conversation_id, sequence").Find(&messages).Error; e != nil {
		t.Fatal(e)
	}
	for _, m := range messages {
		out = append(out, fmt.Sprintf("message %s %s %s %d %q %s %s %s", m.ID, m.ConversationID, m.SenderID, m.Sequence, m.Body, m.ReplyToID, m.ClientMessageID, m.CreatedAt))
	}
	return out
}

func TestConnectFixturesRefuseUnsafeTargets(t *testing.T) {
	db := testDatabase(t)
	for _, env := range []string{"", "production", "Production", "staging"} {
		options := connectFixtureTestOptions()
		options.Environment = env
		if _, e := GenerateConnectFixtures(db, options); e == nil || !strings.Contains(e.Error(), "refusing") {
			t.Fatalf("environment %q: expected refusal, got %v", env, e)
		}
		var n int64
		db.Model(&Company{}).Count(&n)
		if n != 0 {
			t.Fatalf("environment %q: refused run still wrote %d companies", env, n)
		}
	}
	t.Run("existing non-synthetic accounts", func(t *testing.T) {
		db := testDatabase(t)
		if e := Bootstrap(db, "founder@example.com", "A-strong-password!2026", "Founder"); e != nil {
			t.Fatal(e)
		}
		if _, e := GenerateConnectFixtures(db, connectFixtureTestOptions()); e == nil || !strings.Contains(e.Error(), "non-synthetic") {
			t.Fatalf("expected refusal beside a real-looking account, got %v", e)
		}
		var n int64
		db.Model(&Company{}).Where("id LIKE ?", connectFixturePrefix+"%").Count(&n)
		if n != 0 {
			t.Fatalf("refused run wrote %d fixture companies", n)
		}
		options := connectFixtureTestOptions()
		options.AllowExistingData = true
		if _, e := GenerateConnectFixtures(db, options); e != nil {
			t.Fatalf("explicit dev/test override should be honoured: %v", e)
		}
	})
	t.Run("database name", func(t *testing.T) {
		for name, allowed := range map[string]bool{
			// Lab names: a whole test/dev/lab/fixture/local token.
			"schach_test": true, "connect-lab": true, "connect_lab": true, "schach_dev": true, "fixture_db": true, "local": true, "schach_connect_lab": true,
			// Accidental substring matches and production markers are refused.
			"latest_prod": false, "slab": false, "devices": false, "prod_local": false, "test_production": false, "live-lab": false, "contest": false,
			"schach_workspace": false, "prod": false, "": false,
		} {
			if got := connectFixtureDatabaseNameAllowed(name); got != allowed {
				t.Fatalf("database %q allowed=%t, want %t", name, got, allowed)
			}
		}
	})
	t.Run("postgres target decision", func(t *testing.T) {
		// The name guard applies to PostgreSQL regardless of AllowExistingData:
		// the decision function does not take that option at all.
		for _, name := range []string{"latest_prod", "slab", "devices", "prod_local", "schach_workspace"} {
			if e := checkConnectFixtureDatabase("postgres", name); e == nil || !strings.Contains(e.Error(), "refusing") {
				t.Fatalf("postgres %q: expected refusal, got %v", name, e)
			}
		}
		for _, name := range []string{"schach_test", "connect-lab", "fixture_db"} {
			if e := checkConnectFixtureDatabase("postgres", name); e != nil {
				t.Fatalf("postgres %q: expected acceptance, got %v", name, e)
			}
		}
		// SQLite files are local by construction; the foreign-account check guards them.
		if e := checkConnectFixtureDatabase("sqlite", ""); e != nil {
			t.Fatalf("sqlite target refused: %v", e)
		}
		if e := checkConnectFixtureDatabase("mysql", "schach_test"); e == nil {
			t.Fatal("unknown dialects must be refused")
		}
	})
	t.Run("bounds", func(t *testing.T) {
		db := testDatabase(t)
		for _, options := range []ConnectFixtureOptions{
			{Companies: 0, UsersPerCompany: 7, MessagesPerConversation: 5, Environment: "test", Password: connectFixtureTestPassword},
			{Companies: 2, UsersPerCompany: 3, MessagesPerConversation: 5, Environment: "test", Password: connectFixtureTestPassword},
			{Companies: 2, UsersPerCompany: 7, MessagesPerConversation: 1, Environment: "test", Password: connectFixtureTestPassword},
			{Companies: 51, UsersPerCompany: 7, MessagesPerConversation: 5, Environment: "test", Password: connectFixtureTestPassword},
			{Companies: 2, UsersPerCompany: 7, MessagesPerConversation: 5, Environment: "test", Password: "short"},
		} {
			if _, e := GenerateConnectFixtures(db, options); e == nil {
				t.Fatalf("options %+v should be rejected", options)
			}
		}
	})
}

func TestConnectFixturesDeterministicAndIdempotent(t *testing.T) {
	var first, second []string
	var summary ConnectFixtureSummary
	t.Run("first", func(t *testing.T) {
		db := testDatabase(t)
		var e error
		summary, e = GenerateConnectFixtures(db, connectFixtureTestOptions())
		if e != nil {
			t.Fatal(e)
		}
		first = connectFixtureSnapshot(t, db)
		again, e := GenerateConnectFixtures(db, connectFixtureTestOptions())
		if e != nil {
			t.Fatal(e)
		}
		if again.CreatedCompanies != 0 || again.ExistingCompanies != 2 {
			t.Fatalf("second run must be a no-op, got %+v", again)
		}
		again.CreatedCompanies, again.ExistingCompanies = summary.CreatedCompanies, summary.ExistingCompanies
		if again != summary {
			t.Fatalf("summary for existing companies must report actual counts: first %+v, again %+v", summary, again)
		}
		// Different requested sizes against existing tenants still report what exists.
		larger := connectFixtureTestOptions()
		larger.UsersPerCompany, larger.MessagesPerConversation = 9, 12
		actual, e := GenerateConnectFixtures(db, larger)
		if e != nil {
			t.Fatal(e)
		}
		if actual.Users != summary.Users || actual.Messages != summary.Messages || actual.ThreadReplies != summary.ThreadReplies {
			t.Fatalf("summary reported requested, not actual, counts: %+v vs %+v", actual, summary)
		}
		if after := connectFixtureSnapshot(t, db); !reflect.DeepEqual(first, after) {
			t.Fatal("re-running the generator changed the dataset")
		}
	})
	t.Run("second", func(t *testing.T) {
		db := testDatabase(t)
		if _, e := GenerateConnectFixtures(db, connectFixtureTestOptions()); e != nil {
			t.Fatal(e)
		}
		second = connectFixtureSnapshot(t, db)
	})
	if len(first) == 0 || !reflect.DeepEqual(first, second) {
		for i := range first {
			if i >= len(second) || first[i] != second[i] {
				t.Fatalf("snapshots differ at %d:\n%s\n%v", i, first[i], second)
			}
		}
		t.Fatalf("snapshots differ in length %d vs %d", len(first), len(second))
	}
	// 2 companies x (7 users + shared user), 5 conversations each, 5 messages each.
	if summary.CreatedCompanies != 2 || summary.Users != 15 || summary.Departments != 4 || summary.Conversations != 10 || summary.Messages != 50 || summary.ThreadReplies != 6 {
		t.Fatalf("unexpected summary %+v", summary)
	}
	for _, line := range first {
		if strings.HasPrefix(line, "user ") && !strings.Contains(line, "@"+ConnectFixtureEmailDomain) {
			t.Fatalf("fixture user outside the reserved test domain: %s", line)
		}
	}
}

func TestConnectFixturesTenantIsolation(t *testing.T) {
	db := testDatabase(t)
	if _, e := GenerateConnectFixtures(db, connectFixtureTestOptions()); e != nil {
		t.Fatal(e)
	}
	// Every conversation member and message sender is an active member of the
	// conversation's own company; every message is in its conversation's company.
	var orphanMembers, foreignSenders, crossMessages, foreignAudience int64
	db.Raw(`SELECT COUNT(*) FROM conversation_members cm WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.company_id = cm.company_id AND m.user_id = cm.user_id AND m.active)`).Scan(&orphanMembers)
	db.Raw(`SELECT COUNT(*) FROM messages msg WHERE NOT EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.company_id = msg.company_id AND cm.conversation_id = msg.conversation_id AND cm.user_id = msg.sender_id AND cm.active)`).Scan(&foreignSenders)
	db.Raw(`SELECT COUNT(*) FROM messages msg JOIN conversations c ON c.id = msg.conversation_id WHERE c.company_id <> msg.company_id`).Scan(&crossMessages)
	db.Raw(`SELECT COUNT(*) FROM communication_audiences a JOIN communication_events e ON e.id = a.event_id WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.company_id = e.company_id AND m.user_id = a.user_id)`).Scan(&foreignAudience)
	if orphanMembers+foreignSenders+crossMessages+foreignAudience != 0 {
		t.Fatalf("tenant leak: members=%d senders=%d messages=%d audience=%d", orphanMembers, foreignSenders, crossMessages, foreignAudience)
	}
	// Replies stay inside their own conversation.
	var crossReplies int64
	db.Raw(`SELECT COUNT(*) FROM messages r JOIN messages p ON p.id = r.reply_to_id WHERE r.reply_to_id <> '' AND (p.conversation_id <> r.conversation_id OR p.company_id <> r.company_id)`).Scan(&crossReplies)
	if crossReplies != 0 {
		t.Fatalf("%d replies cross a conversation boundary", crossReplies)
	}

	s, e := New(db, Options{AllowedOrigins: []string{"http://localhost:5173"}})
	if e != nil {
		t.Fatal(e)
	}
	signIn := func(email string) *http.Cookie {
		status, _, w := req(t, s, "POST", "/api/auth/login", map[string]any{"email": email, "password": connectFixtureTestPassword}, nil)
		if status != 200 {
			t.Fatalf("fixture login %s: %d %s", email, status, w.Body.String())
		}
		return w.Result().Cookies()[0]
	}
	companyA, companyB := connectFixtureCompanyID(1), connectFixtureCompanyID(2)
	privateA := connectFixtureConversationID(1, "private")
	ownerA := signIn(connectFixtureEmail(1, 1))
	ownerB := signIn(connectFixtureEmail(2, 1))
	viewerA := signIn(connectFixtureEmail(1, 4))

	status, body, _ := req(t, s, "GET", "/api/companies/"+companyA+"/conversations/"+privateA+"/messages", nil, ownerA)
	if status != 200 || len(body["messages"].([]any)) == 0 {
		t.Fatalf("owner A cannot read own private channel: %d %v", status, body)
	}
	for name, attempt := range map[string]struct {
		session *http.Cookie
		path    string
	}{
		"company B owner reads company A private channel":       {ownerB, "/api/companies/" + companyA + "/conversations/" + privateA + "/messages"},
		"company B owner reads company A channel via own scope": {ownerB, "/api/companies/" + companyB + "/conversations/" + privateA + "/messages"},
		"company B owner lists company A conversations":         {ownerB, "/api/companies/" + companyA + "/conversations"},
		"company A viewer reads private channel it is not in":   {viewerA, "/api/companies/" + companyA + "/conversations/" + privateA + "/messages"},
	} {
		if status, body, _ := req(t, s, "GET", attempt.path, nil, attempt.session); status == 200 {
			t.Fatalf("%s: expected denial, got 200 %v", name, body)
		}
	}
	// The cross-company user sees only the selected company's conversations.
	shared := signIn(ConnectFixtureSharedEmail)
	for _, company := range []string{companyA, companyB} {
		status, body, _ := req(t, s, "GET", "/api/companies/"+company+"/conversations", nil, shared)
		if status != 200 {
			t.Fatalf("shared user list %s: %d %v", company, status, body)
		}
		for _, raw := range body["conversations"].([]any) {
			if got := raw.(map[string]any)["companyId"]; got != company {
				t.Fatalf("company %s listing returned conversation from %v", company, got)
			}
		}
	}
}
