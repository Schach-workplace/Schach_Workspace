package platform

// Connect 2.0 T003.02: deterministic synthetic tenants for local and lab use.
//
// The generator writes only obviously fictional data (fixture-prefixed IDs,
// "Fixture …" names, @example.test addresses) and refuses to run unless the
// caller declares a development/test environment, the PostgreSQL database name
// carries a whole test/dev/lab/fixture/local token and no prod/production/live
// token (never bypassable), and the database holds no non-synthetic accounts
// (unless AllowExistingData is set for a disposable dev database that already
// carries the fictional demo seed). The caller supplies the lab password; this
// package exports no credential. Messages use the production event path
// (appendCommunicationEvent) so sequences, events, audiences and outbox rows
// satisfy the same invariants as messages sent through the API.

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"gorm.io/gorm"
)

const (
	connectFixturePrefix = "fx"
	// ConnectFixtureEmailDomain is reserved for testing (RFC 2606/6761).
	ConnectFixtureEmailDomain = "example.test"
	ConnectFixtureSharedEmail = "fixture-shared@" + ConnectFixtureEmailDomain
	connectFixtureSharedID    = connectFixturePrefix + "usr_shared"
)

var (
	connectFixtureAnchor = time.Date(2026, time.January, 5, 9, 0, 0, 0, time.UTC)
	// Database names are split into tokens on any non-alphanumeric character,
	// so "latest_prod", "slab" or "devices" never match by substring.
	connectFixtureNameSeparators = regexp.MustCompile(`[^a-z0-9]+`)
	connectFixtureLabTokens      = map[string]bool{"test": true, "dev": true, "lab": true, "fixture": true, "local": true}
	connectFixtureLiveTokens     = map[string]bool{"prod": true, "production": true, "live": true}
)

// ConnectFixtureOptions sizes the dataset. Environment must be "development"
// or "test"; everything else is refused. Password is the lab-only credential
// for every synthetic account (at least 12 characters), supplied by the caller.
type ConnectFixtureOptions struct {
	Companies               int
	UsersPerCompany         int
	MessagesPerConversation int
	Environment             string
	AllowExistingData       bool
	Password                string
}

// ConnectFixtureSummary reports what actually exists in the database for the
// requested companies after the run (read back, not computed from the
// requested sizes), plus how many companies this run created or found.
type ConnectFixtureSummary struct {
	CreatedCompanies  int
	ExistingCompanies int
	Users             int
	Departments       int
	Conversations     int
	Messages          int
	ThreadReplies     int
}

type connectFixtureUser struct {
	index      int
	id, email  string
	name, role string
	department string
}

type connectFixtureConversation struct {
	key, title, kind string
	public           bool
	participants     []connectFixtureUser
}

func connectFixtureCompanyID(c int) string { return fmt.Sprintf("%sco_%02d", connectFixturePrefix, c) }
func connectFixtureUserID(c, u int) string {
	return fmt.Sprintf("%susr_%02d_%03d", connectFixturePrefix, c, u)
}
func connectFixtureConversationID(c int, key string) string {
	return fmt.Sprintf("%scon_%02d_%s", connectFixturePrefix, c, key)
}

// connectFixtureEmail: index 1 owner, 2 manager, 3 finance, 4 viewer, 5+ members.
func connectFixtureEmail(c, u int) string {
	return fmt.Sprintf("c%02d-%s@%s", c, connectFixtureRoleLabel(u), ConnectFixtureEmailDomain)
}

func connectFixtureRole(u int) string {
	switch u {
	case 1:
		return "founder"
	case 2:
		return "manager"
	case 3:
		return "finance"
	case 4:
		return "viewer"
	}
	return "member"
}

func connectFixtureRoleLabel(u int) string {
	switch u {
	case 1:
		return "owner"
	case 2, 3, 4:
		return connectFixtureRole(u)
	}
	return fmt.Sprintf("member%02d", u)
}

// connectFixtureDatabaseNameAllowed requires a whole lab token and no
// production token: "schach_test" and "connect-lab" pass; "latest_prod",
// "slab", "devices" and "prod_local" do not.
func connectFixtureDatabaseNameAllowed(name string) bool {
	lab := false
	for _, token := range connectFixtureNameSeparators.Split(strings.ToLower(name), -1) {
		if connectFixtureLiveTokens[token] {
			return false
		}
		lab = lab || connectFixtureLabTokens[token]
	}
	return lab
}

// checkConnectFixtureDatabase is the dialect/name decision. It deliberately
// does not receive AllowExistingData, so that option can never bypass the
// PostgreSQL name guard. SQLite files are local by construction (guarded by
// the environment and foreign-account checks); any other dialect is refused.
func checkConnectFixtureDatabase(dialect, name string) error {
	switch dialect {
	case "sqlite":
		return nil
	case "postgres":
		if !connectFixtureDatabaseNameAllowed(name) {
			return fmt.Errorf("refusing to generate synthetic fixtures: database %q is not named as a test/dev/lab target (needs a whole test, dev, lab, fixture or local token and no prod, production or live token)", name)
		}
		return nil
	}
	return fmt.Errorf("refusing to generate synthetic fixtures: unsupported database dialect %q", dialect)
}

func (o *ConnectFixtureOptions) validate() error {
	if o.Companies < 1 || o.Companies > 50 {
		return invalid("Choose 1–50 synthetic companies.")
	}
	if o.UsersPerCompany < 5 || o.UsersPerCompany > 200 {
		return invalid("Choose 5–200 synthetic users per company (owner, manager, finance, viewer and at least one member).")
	}
	if o.MessagesPerConversation < 2 || o.MessagesPerConversation > 500 {
		return invalid("Choose 2–500 messages per conversation.")
	}
	if len(o.Password) < 12 {
		return invalid("Supply a lab-only fixture password of at least 12 characters.")
	}
	return nil
}

// CheckConnectFixtureTarget refuses any database that is not explicitly a
// development/test target. It is fail-closed: unknown means refuse.
func CheckConnectFixtureTarget(db *gorm.DB, options ConnectFixtureOptions) error {
	env := strings.ToLower(strings.TrimSpace(options.Environment))
	if env != "development" && env != "test" {
		return fmt.Errorf("refusing to generate synthetic fixtures: ENVIRONMENT must be development or test, got %q", options.Environment)
	}
	dialect, name := db.Dialector.Name(), ""
	if dialect == "postgres" {
		if e := db.Raw("SELECT current_database()").Scan(&name).Error; e != nil {
			return fmt.Errorf("refusing to generate synthetic fixtures: cannot read database name: %w", e)
		}
	}
	// Always applied; AllowExistingData only relaxes the foreign-account check below.
	if e := checkConnectFixtureDatabase(dialect, name); e != nil {
		return e
	}
	if !options.AllowExistingData {
		var foreign int64
		if e := db.Model(&User{}).Where("email NOT LIKE ?", "%@"+ConnectFixtureEmailDomain).Count(&foreign).Error; e != nil {
			return e
		}
		if foreign > 0 {
			return fmt.Errorf("refusing to generate synthetic fixtures: database holds %d non-synthetic account(s); use a disposable lab database", foreign)
		}
	}
	return nil
}

// GenerateConnectFixtures creates the synthetic tenants. Each company is written
// in its own transaction and skipped when it already exists, so re-running with
// the same options is a no-op and increasing Companies only adds new tenants.
func GenerateConnectFixtures(db *gorm.DB, options ConnectFixtureOptions) (ConnectFixtureSummary, error) {
	summary := ConnectFixtureSummary{}
	if db == nil {
		return summary, errors.New("database is required")
	}
	if e := options.validate(); e != nil {
		return summary, e
	}
	if e := CheckConnectFixtureTarget(db, options); e != nil {
		return summary, e
	}
	hash := ""
	for c := 1; c <= options.Companies; c++ {
		var existing Company
		e := db.Where("id = ?", connectFixtureCompanyID(c)).First(&existing).Error
		if e == nil {
			if existing.Slug != connectFixtureSlug(c) {
				return summary, fmt.Errorf("company %s exists but is not a synthetic fixture", existing.ID)
			}
			summary.ExistingCompanies++
			continue
		}
		if !errors.Is(e, gorm.ErrRecordNotFound) {
			return summary, e
		}
		if hash == "" {
			if hash, e = passwordHash(options.Password); e != nil {
				return summary, e
			}
		}
		if e := db.Transaction(func(tx *gorm.DB) error { return generateConnectFixtureCompany(tx, c, options, hash) }); e != nil {
			return summary, fmt.Errorf("synthetic company %d: %w", c, e)
		}
		summary.CreatedCompanies++
	}
	return summary, countConnectFixtures(db, options.Companies, &summary)
}

func connectFixtureSlug(c int) string { return fmt.Sprintf("fixture-company-%02d", c) }

// countConnectFixtures reads back what exists for fixture companies 1..n.
func countConnectFixtures(db *gorm.DB, n int, s *ConnectFixtureSummary) error {
	ids := make([]string, 0, n)
	for c := 1; c <= n; c++ {
		ids = append(ids, connectFixtureCompanyID(c))
	}
	var users, departments, conversations, messages, replies int64
	steps := []error{
		db.Model(&Membership{}).Where("company_id IN ?", ids).Distinct("user_id").Count(&users).Error,
		db.Model(&Department{}).Where("company_id IN ?", ids).Count(&departments).Error,
		db.Model(&Conversation{}).Where("company_id IN ?", ids).Count(&conversations).Error,
		db.Model(&Message{}).Where("company_id IN ?", ids).Count(&messages).Error,
		db.Model(&Message{}).Where("company_id IN ? AND reply_to_id <> ''", ids).Count(&replies).Error,
	}
	if e := errors.Join(steps...); e != nil {
		return e
	}
	s.Users, s.Departments, s.Conversations, s.Messages, s.ThreadReplies = int(users), int(departments), int(conversations), int(messages), int(replies)
	return nil
}

func connectFixtureTime(c, conversation, seq int) string {
	return connectFixtureAnchor.Add(time.Duration(c)*24*time.Hour + time.Duration(conversation)*time.Hour + time.Duration(seq)*time.Minute).Format(time.RFC3339Nano)
}

func generateConnectFixtureCompany(tx *gorm.DB, c int, o ConnectFixtureOptions, hash string) error {
	companyID := connectFixtureCompanyID(c)
	company := Company{ID: companyID, Name: fmt.Sprintf("Fixture Company %02d", c), Slug: connectFixtureSlug(c), Industry: "Synthetic test data", Timezone: "UTC", Color: "#64748B", Currency: "INR", FiscalYearStartMonth: 4, CreatedAt: connectFixtureTime(c, 0, 0)}
	if e := tx.Create(&company).Error; e != nil {
		return e
	}
	departments := []Department{
		{ID: fmt.Sprintf("%sdep_%02d_1", connectFixturePrefix, c), CompanyID: companyID, Name: "Fixture Engineering", HeadID: connectFixtureUserID(c, 2), Color: "#0EA5E9", Description: "Synthetic department for Connect tests."},
		{ID: fmt.Sprintf("%sdep_%02d_2", connectFixturePrefix, c), CompanyID: companyID, Name: "Fixture Operations", HeadID: connectFixtureUserID(c, 1), Color: "#22C55E", Description: "Synthetic department for Connect tests."},
	}
	for i := range departments {
		if e := tx.Create(&departments[i]).Error; e != nil {
			return e
		}
	}
	users := make([]connectFixtureUser, 0, o.UsersPerCompany)
	for u := 1; u <= o.UsersPerCompany; u++ {
		label := connectFixtureRoleLabel(u)
		users = append(users, connectFixtureUser{
			index: u, id: connectFixtureUserID(c, u), email: connectFixtureEmail(c, u),
			name:       fmt.Sprintf("Fixture C%02d %s", c, strings.ToUpper(label[:1])+label[1:]),
			role:       connectFixtureRole(u),
			department: departments[(u-1)%2].ID,
		})
	}
	for _, u := range users {
		if e := tx.Create(&User{ID: u.id, Name: u.name, Email: u.email, PasswordHash: hash}).Error; e != nil {
			return e
		}
		if e := tx.Create(&Membership{ID: fmt.Sprintf("%smem_%02d_%03d", connectFixturePrefix, c, u.index), CompanyID: companyID, UserID: u.id, Role: u.role, DepartmentID: u.department, Title: "Synthetic " + u.role, CapacityHours: 40, Active: true}).Error; e != nil {
			return e
		}
	}
	var shared User
	e := tx.Where("id = ?", connectFixtureSharedID).First(&shared).Error
	if errors.Is(e, gorm.ErrRecordNotFound) {
		shared = User{ID: connectFixtureSharedID, Name: "Fixture Shared Member", Email: ConnectFixtureSharedEmail, PasswordHash: hash}
		e = tx.Create(&shared).Error
	}
	if e != nil {
		return e
	}
	if e := tx.Create(&Membership{ID: fmt.Sprintf("%smem_%02d_shared", connectFixturePrefix, c), CompanyID: companyID, UserID: shared.ID, Role: "member", DepartmentID: departments[0].ID, Title: "Synthetic cross-company member", CapacityHours: 40, Active: true}).Error; e != nil {
		return e
	}
	if e := defaultExpenseCategories(tx, companyID); e != nil {
		return e
	}
	if e := audit(tx, companyID, "", users[0].id, "company_created", "Synthetic Connect fixture company created."); e != nil {
		return e
	}
	owner, manager, finance, member := users[0], users[1], users[2], users[4]
	everyone := append([]connectFixtureUser{}, users...)
	everyone = append(everyone, connectFixtureUser{id: shared.ID, role: "member"})
	conversations := []connectFixtureConversation{
		{key: "dm_owner_manager", title: "Direct message", kind: "dm", participants: []connectFixtureUser{owner, manager}},
		{key: "dm_manager_member", title: "Direct message", kind: "dm", participants: []connectFixtureUser{manager, member}},
		{key: "group", title: "Fixture group", kind: "group", participants: []connectFixtureUser{owner, manager, finance, member}},
		{key: "public", title: "fixture-general", kind: "channel", public: true, participants: everyone},
		{key: "private", title: "fixture-private", kind: "channel", participants: []connectFixtureUser{owner, manager, member}},
	}
	for n, spec := range conversations {
		if e := generateConnectFixtureConversation(tx, c, n+1, companyID, spec, o.MessagesPerConversation); e != nil {
			return fmt.Errorf("conversation %s: %w", spec.key, e)
		}
	}
	return nil
}

func generateConnectFixtureConversation(tx *gorm.DB, c, n int, companyID string, spec connectFixtureConversation, messages int) error {
	id := connectFixtureConversationID(c, spec.key)
	creator := spec.participants[0]
	pair := ""
	if spec.kind == "dm" {
		ids := []string{spec.participants[0].id, spec.participants[1].id}
		if ids[0] > ids[1] {
			ids[0], ids[1] = ids[1], ids[0]
		}
		pair = strings.Join(ids, ":")
	}
	conversation := Conversation{ID: id, CompanyID: companyID, Title: spec.title, Kind: spec.kind, Public: spec.public, PairKey: pair, Forwarding: "deny", Version: 1, CreatedBy: creator.id, CreatedAt: connectFixtureTime(c, n, 0)}
	if e := tx.Create(&conversation).Error; e != nil {
		return e
	}
	senders := []connectFixtureUser{}
	for _, p := range spec.participants {
		role := "member"
		if p.id == creator.id {
			role = "owner"
		}
		if e := tx.Create(&ConversationMember{CompanyID: companyID, ConversationID: id, UserID: p.id, Role: role, Active: true, HistoryFromSequence: 1, Epoch: 1}).Error; e != nil {
			return e
		}
		if e := tx.Create(&ConversationInterval{ID: fmt.Sprintf("%sjoin_%s_%s", connectFixturePrefix, strings.TrimPrefix(id, connectFixturePrefix), p.id), CompanyID: companyID, ConversationID: id, UserID: p.id, FromSequence: 1, JoinedAt: conversation.CreatedAt}).Error; e != nil {
			return e
		}
		if p.role != "viewer" {
			senders = append(senders, p)
		}
	}
	rootID := ""
	var root Message
	for seq := 1; seq <= messages; seq++ {
		sender := senders[(seq-1)%len(senders)]
		scope, e := conversationAccess(tx, sender.id, companyID, id)
		if e != nil {
			return e
		}
		if !scope.canPost() {
			return fmt.Errorf("fixture sender %s cannot post", sender.id)
		}
		input := SendMessageInput{MentionIDs: []string{}, MediaIDs: []string{}, ClientMessageID: fmt.Sprintf("fixture-%s-%03d", id, seq), Body: fmt.Sprintf("Synthetic fixture message %d in %s.", seq, spec.title)}
		if spec.kind != "dm" && rootID != "" && (seq-1)%3 == 0 {
			input.ReplyToID = rootID
			input.Body = fmt.Sprintf("Synthetic fixture thread reply %d in %s.", seq, spec.title)
		}
		at := connectFixtureTime(c, n, seq)
		message := Message{MentionIDs: input.MentionIDs, MediaIDs: input.MediaIDs, ID: fmt.Sprintf("%smsg_%s_%03d", connectFixturePrefix, strings.TrimPrefix(id, connectFixturePrefix+"con_"), seq), CompanyID: companyID, ConversationID: id, SenderID: sender.id, ClientMessageID: input.ClientMessageID, RequestHash: payloadHash(input), Body: input.Body, ReplyToID: input.ReplyToID, Sequence: scope.Conversation.NextSequence + 1, Revision: 1, CreatedAt: at, UpdatedAt: at}
		if e := tx.Create(&message).Error; e != nil {
			return e
		}
		if e := tx.Create(&MessageRevision{CompanyID: companyID, ConversationID: id, MessageID: message.ID, Revision: 1, Body: message.Body, CreatedAt: at}).Error; e != nil {
			return e
		}
		// T022: fixtures keep thread summaries like the send path.
		var parent *Message
		if message.ReplyToID != "" {
			parent = &root
		}
		if e := recordThreadMessage(tx, scope, message, parent); e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, scope, eventMessageCreated, message.ID, message.Sequence); e != nil {
			return e
		}
		if seq == 1 {
			rootID, root = message.ID, message
		}
	}
	return nil
}
