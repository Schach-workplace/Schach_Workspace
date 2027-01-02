package platform

import (
	"bytes"
	"fmt"
	"net/http"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/schema"

	"schach.local/workspace/backend/migrations"
)

// M2-T01: the database and the settings of meeting minutes (migration 133).

// minutesColumns are the eleven columns of migration 133 and the model that
// holds each one.
var minutesColumns = []struct {
	model  any
	table  string
	column string
}{
	{&ConnectCaptionSession{}, "connect_caption_sessions", "purpose"},
	{&ConnectCaptionSession{}, "connect_caption_sessions", "pending"},
	{&ConnectCaptionSession{}, "connect_caption_sessions", "unheard"},
	{&ConnectCaptionSession{}, "connect_caption_sessions", "minutes_state"},
	{&ConnectCaptionSession{}, "connect_caption_sessions", "minutes_attempts"},
	{&ConnectCaptionSession{}, "connect_caption_sessions", "minutes_error"},
	{&ConnectCaptionSession{}, "connect_caption_sessions", "minutes_next_at"},
	{&ConnectCaptionSettings{}, "connect_caption_settings", "minutes_enabled"},
	{&ConnectCaptionSettings{}, "connect_caption_settings", "minutes_mode"},
	{&ConnectMeeting{}, "connect_meetings", "take_minutes"},
	{&ConnectMeetingRecap{}, "connect_meeting_recaps", "origin"},
}

// minutesColumn: migration 133 adds this column, not the migration that
// created the table.
func minutesColumn(table, column string) bool {
	for _, c := range minutesColumns {
		if c.table == table && c.column == column {
			return true
		}
	}
	return false
}

// applyMinutesMigration runs the statements of migration 133 for tables that
// a PostgreSQL test has just created again from their own, older migration:
// the columns, the index of active sessions and the check of consent sources.
func applyMinutesMigration(t *testing.T, db *gorm.DB, tables ...string) {
	t.Helper()
	up, e := os.ReadFile("../migrations/133_meeting_minutes.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, statement := range migrations.Statements(string(up)) {
		table, _, _ := migrations.AlterTable(statement)
		if strings.Contains(statement, " INDEX "+minutesActiveIndex) {
			table = "connect_caption_sessions"
		}
		if slices.Contains(tables, table) {
			if e := db.Exec(statement).Error; e != nil {
				t.Fatalf("%s: %v", statement, e)
			}
		}
	}
}

const (
	minutesActiveIndex = "connect_caption_sessions_active"
	minutesSourceCheck = "connect_caption_consents_source_check"
	// The index of active sessions, the same text in migration 133 and in
	// Migrate (SQLite).
	minutesActiveIndexSQL = "CREATE UNIQUE INDEX connect_caption_sessions_active ON connect_caption_sessions(call_id,purpose) WHERE state = 'active'"
)

// runMigrationFile runs one SQL file of the migrations folder.
func runMigrationFile(t *testing.T, db *gorm.DB, name string) {
	t.Helper()
	raw, e := os.ReadFile("../migrations/" + name)
	if e != nil {
		t.Fatal(e)
	}
	if e := db.Exec(string(raw)).Error; e != nil {
		t.Fatalf("%s: %v", name, e)
	}
}

// Migration 133 is mirrored byte for byte for Encore, adds exactly the
// eleven columns of the decisions, the index of active sessions per call and
// purpose, the one of the meetings of a call and the consent check with policy, and its down file takes exactly these
// back. The GORM models (the schema of SQLite) declare the same type, NOT
// NULL and default for each column, Migrate creates the same index, and the
// check is registered for online validation.
func TestMigration133MirrorsAndCoversModels(t *testing.T) {
	files := map[string][]byte{}
	for _, name := range []string{"133_meeting_minutes.up.sql", "133_meeting_minutes.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
		files[name] = a
	}
	locks := []string{
		"SELECT set_config('schach.lock_timeout_before', current_setting('lock_timeout'), true)",
		"SET LOCAL lock_timeout = '5s'",
		"LOCK TABLE connect_meetings IN ACCESS EXCLUSIVE MODE",
		"LOCK TABLE connect_meeting_occurrences IN SHARE MODE",
		"LOCK TABLE connect_caption_settings, connect_caption_sessions, connect_caption_consents, connect_meeting_recaps IN ACCESS EXCLUSIVE MODE",
	}
	want := []string{
		"ALTER TABLE connect_caption_sessions ADD COLUMN purpose varchar(16) NOT NULL DEFAULT 'captions'",
		"ALTER TABLE connect_caption_sessions ADD COLUMN pending bigint NOT NULL DEFAULT 0",
		"ALTER TABLE connect_caption_sessions ADD COLUMN unheard boolean NOT NULL DEFAULT false",
		"ALTER TABLE connect_caption_sessions ADD COLUMN minutes_state varchar(16) NOT NULL DEFAULT ''",
		"ALTER TABLE connect_caption_sessions ADD COLUMN minutes_attempts bigint NOT NULL DEFAULT 0",
		"ALTER TABLE connect_caption_sessions ADD COLUMN minutes_error varchar(64) NOT NULL DEFAULT ''",
		"ALTER TABLE connect_caption_sessions ADD COLUMN minutes_next_at timestamptz",
		"ALTER TABLE connect_caption_settings ADD COLUMN minutes_enabled boolean NOT NULL DEFAULT false",
		"ALTER TABLE connect_caption_settings ADD COLUMN minutes_mode varchar(16) NOT NULL DEFAULT 'policy'",
		"ALTER TABLE connect_meetings ADD COLUMN take_minutes boolean NOT NULL DEFAULT true",
		"ALTER TABLE connect_meeting_recaps ADD COLUMN origin varchar(16) NOT NULL DEFAULT 'person'",
	}
	rest := []string{
		"DROP INDEX " + minutesActiveIndex,
		minutesActiveIndexSQL,
		"CREATE INDEX connect_meeting_occurrences_call ON connect_meeting_occurrences(company_id,call_id) WHERE call_id <> ''",
		"ALTER TABLE connect_caption_consents DROP CONSTRAINT IF EXISTS " + minutesSourceCheck,
		"ALTER TABLE connect_caption_consents ADD CONSTRAINT " + minutesSourceCheck + " CHECK (source IN ('requester','participant','policy')) NOT VALID",
		"SELECT set_config('lock_timeout', current_setting('schach.lock_timeout_before'), true)",
	}
	if up := migrations.Statements(string(files["133_meeting_minutes.up.sql"])); !slices.Equal(up, slices.Concat(locks, want, rest)) {
		t.Fatalf("migration 133 up:\n%q\nwant\n%q", up, slices.Concat(locks, want, rest))
	}
	// SQLite: Migrate replaces an index from before by the very same statement.
	source, e := os.ReadFile("server.go")
	if e != nil || !bytes.Contains(source, []byte(`db.Exec("DROP INDEX IF EXISTS `+minutesActiveIndex+`")`)) || !bytes.Contains(source, []byte(`db.Exec("`+minutesActiveIndexSQL+`")`)) {
		t.Fatal("Migrate does not create the index of migration 133", e)
	}
	if !slices.Contains(migrations.OnlineConstraints, migrations.OnlineConstraint{Version: 133, Table: "connect_caption_consents", Name: minutesSourceCheck}) {
		t.Fatal("the consent check of migration 133 is not validated online")
	}
	if !strings.Contains(rest[4], "'"+captionSourceRequester+"','"+captionSourceParticipant+"','"+captionSourcePolicy+"'") {
		t.Fatal("the consent sources of the code and of migration 133 differ")
	}
	s, _ := testServer(t)
	fromModels, drops := []string{}, []string{}
	for _, c := range minutesColumns {
		statement := &gorm.Statement{DB: s.db}
		if e := statement.Parse(c.model); e != nil {
			t.Fatal(e)
		}
		field := statement.Schema.LookUpField(c.column)
		// Empty means: no further try is planned.
		if c.column == "minutes_next_at" {
			if field == nil || field.NotNull || field.DataType != schema.Time {
				t.Fatal("minutes_next_at: the model needs a time that may be empty")
			}
			fromModels = append(fromModels, "ALTER TABLE "+c.table+" ADD COLUMN minutes_next_at timestamptz")
			drops = append(drops, "ALTER TABLE "+c.table+" DROP COLUMN minutes_next_at")
			continue
		}
		if statement.Schema.Table != c.table || field == nil || !field.NotNull || !field.HasDefaultValue {
			t.Fatalf("%s.%s: the model needs the column, NOT NULL and a default", c.table, c.column)
		}
		kind, value := "", field.DefaultValue
		switch field.DataType {
		case schema.String:
			kind, value = fmt.Sprintf("varchar(%d)", field.Size), "'"+field.DefaultValue+"'"
		case schema.Bool:
			kind = "boolean"
		case schema.Int:
			kind = "bigint"
		}
		fromModels = append(fromModels, "ALTER TABLE "+c.table+" ADD COLUMN "+c.column+" "+kind+" NOT NULL DEFAULT "+value)
		drops = append(drops, "ALTER TABLE "+c.table+" DROP COLUMN "+c.column)
	}
	if !slices.Equal(fromModels, want) {
		t.Fatalf("the models declare\n%q\nmigration 133 adds\n%q", fromModels, want)
	}
	slices.Reverse(drops)
	// Down: first what the old index and the old check cannot hold, then they
	// come back, then the columns go.
	back := slices.Concat([]string{
		"UPDATE connect_caption_sessions SET state = 'ended', reason = 'migration_down', version = version + 1, ended_at = COALESCE(ended_at, now()), expires_at = COALESCE(expires_at, now() + retention_days * interval '1 day'), updated_at = now() WHERE state = 'active' AND purpose = 'minutes'",
		"DROP INDEX " + minutesActiveIndex,
		"CREATE UNIQUE INDEX connect_caption_sessions_active ON connect_caption_sessions(call_id) WHERE state = 'active'",
		"DROP INDEX connect_meeting_occurrences_call",
		"UPDATE connect_caption_consents SET source = 'participant' WHERE source = 'policy'",
		"ALTER TABLE connect_caption_consents DROP CONSTRAINT IF EXISTS " + minutesSourceCheck,
		"ALTER TABLE connect_caption_consents ADD CONSTRAINT " + minutesSourceCheck + " CHECK (source IN ('requester','participant'))",
	}, drops)
	if down := migrations.Statements(string(files["133_meeting_minutes.down.sql"])); !slices.Equal(down, back) {
		t.Fatalf("migration 133 down:\n%q\nwant\n%q", down, back)
	}
	// The old index and the old check are those of migration 98.
	first, e := os.ReadFile("../migrations/98_call_captions.up.sql")
	if e != nil || !bytes.Contains(first, []byte(back[2]+";")) || !bytes.Contains(first, []byte(" source varchar(16) NOT NULL CHECK (source IN ('requester','participant')),")) {
		t.Fatal("migration 133 down does not restore what migration 98 made", e)
	}
}

// A row that is written without the new columns gets their defaults from the
// database, none of them accepts NULL, and a meeting can be stored without
// minutes. On PostgreSQL migration 133 then goes down and up twice: rows from
// before get the defaults, and new rows too.
func TestMinutesColumnsDefaultOnFreshRowsAndDownUp(t *testing.T) {
	_, db := testServer(t)
	if db.Dialector.Name() == "postgres" {
		// These rows are about their own columns; they have no room, call or person behind them.
		for _, table := range []string{"connect_caption_sessions", "connect_caption_settings", "connect_meetings", "connect_meeting_recaps"} {
			if e := db.Exec("ALTER TABLE " + table + " DISABLE TRIGGER ALL").Error; e != nil {
				t.Fatal(e)
			}
		}
	}
	hash := strings.Repeat("a", 64)
	now := time.Now().UTC()
	stamp := now.Format(time.RFC3339Nano)
	type ids struct{ session, company, meeting, recap string }
	fresh := func() ids {
		t.Helper()
		id := ids{newID("cap"), newID("co"), newID("mtg"), newID("rcp")}
		for _, row := range []struct {
			value any
			omit  []string
		}{
			{&ConnectCaptionSession{ID: id.session, CompanyID: id.company, ConversationID: "room", CallID: newID("call"), RequestedBy: "u", RetryKey: "rk", State: captionEnded, RetentionDays: 90, StartedAt: now, UpdatedAt: now}, []string{"purpose", "pending", "unheard"}},
			{&ConnectCaptionSettings{CompanyID: id.company, Enabled: true, Version: 1, UpdatedBy: "u", UpdatedAt: now}, []string{"minutes_enabled", "minutes_mode"}},
			{&ConnectMeeting{ID: id.meeting, CompanyID: id.company, ConversationID: "room", OrganizerID: "u", RetryKey: "rk", RequestHash: hash, Title: "t", Kind: "one_time", TimeZone: "UTC", LocalStart: "2030-01-01T10:00", DurationMinutes: 30, ReminderMinutes: 10, State: meetingScheduled, Version: 1, CreatedAt: stamp, UpdatedAt: stamp}, []string{"take_minutes"}},
			{&ConnectMeetingRecap{ID: id.recap, CompanyID: id.company, ConversationID: "room", CallID: "call", TranscriptID: "cap", CreatedBy: "u", RetryKey: "rk", RequestHash: hash, SegmentSetHash: hash, State: recapStateDraft, CreatedAt: now, UpdatedAt: now, CheckedAt: now}, []string{"origin"}},
		} {
			if e := db.Omit(row.omit...).Create(row.value).Error; e != nil {
				t.Fatalf("%T: %v", row.value, e)
			}
		}
		return id
	}
	check := func(id ids) {
		t.Helper()
		var session ConnectCaptionSession
		var settings ConnectCaptionSettings
		var meeting ConnectMeeting
		var recap ConnectMeetingRecap
		for _, read := range []error{db.First(&session, "id=?", id.session).Error, db.First(&settings, "company_id=?", id.company).Error, db.First(&meeting, "id=?", id.meeting).Error, db.First(&recap, "id=?", id.recap).Error} {
			if read != nil {
				t.Fatal(read)
			}
		}
		if session.Purpose != captionPurposeCaptions || session.Pending != 0 || session.Unheard {
			t.Fatalf("session defaults: %q %d", session.Purpose, session.Pending)
		}
		if settings.MinutesEnabled || settings.MinutesMode != minutesModePolicy || !settings.Enabled {
			t.Fatalf("settings defaults: %+v", settings)
		}
		if !meeting.TakeMinutes {
			t.Fatal("a meeting takes minutes by default")
		}
		if recap.Origin != recapOriginPerson {
			t.Fatalf("recap origin %q", recap.Origin)
		}
		for _, c := range []struct{ table, column, key, value string }{
			{"connect_caption_sessions", "purpose", "id", id.session}, {"connect_caption_sessions", "pending", "id", id.session},
			{"connect_caption_sessions", "unheard", "id", id.session},
			{"connect_caption_settings", "minutes_enabled", "company_id", id.company}, {"connect_caption_settings", "minutes_mode", "company_id", id.company},
			{"connect_meetings", "take_minutes", "id", id.meeting}, {"connect_meeting_recaps", "origin", "id", id.recap},
		} {
			if !minutesColumn(c.table, c.column) {
				t.Fatalf("%s.%s is not a column of migration 133", c.table, c.column)
			}
			if e := db.Exec("UPDATE "+c.table+" SET "+c.column+"=NULL WHERE "+c.key+"=?", c.value).Error; e == nil {
				t.Errorf("%s.%s accepts NULL", c.table, c.column)
			}
		}
	}
	first := fresh()
	check(first)
	// The values that are not the default are stored as they are.
	off := ConnectMeeting{ID: newID("mtg"), CompanyID: first.company, ConversationID: "room", OrganizerID: "u", RetryKey: "off", RequestHash: hash, Title: "t", Kind: "one_time", TimeZone: "UTC", LocalStart: "2030-01-01T10:00", DurationMinutes: 30, ReminderMinutes: 10, State: meetingScheduled, Version: 1, CreatedAt: stamp, UpdatedAt: stamp}
	if e := createMeetingRow(db, &off); e != nil || off.TakeMinutes {
		t.Fatal("a meeting without minutes", e, off.TakeMinutes)
	}
	on := off
	on.ID, on.RetryKey, on.TakeMinutes = newID("mtg"), "on", true
	if e := createMeetingRow(db, &on); e != nil || !on.TakeMinutes {
		t.Fatal("a meeting with minutes", e, on.TakeMinutes)
	}
	minutes := ConnectCaptionSession{ID: newID("cap"), CompanyID: first.company, ConversationID: "room", CallID: newID("call"), RequestedBy: "u", RetryKey: "minutes", State: captionEnded, RetentionDays: 90, StartedAt: now, UpdatedAt: now, Purpose: captionPurposeMinutes, Pending: 3}
	auto := ConnectMeetingRecap{ID: newID("rcp"), CompanyID: first.company, ConversationID: "room", CallID: "call", TranscriptID: "cap", CreatedBy: "u", RetryKey: "auto", RequestHash: hash, SegmentSetHash: hash, State: recapStateDraft, CreatedAt: now, UpdatedAt: now, CheckedAt: now, Origin: recapOriginAuto}
	if e1, e2 := db.Create(&minutes).Error, db.Create(&auto).Error; e1 != nil || e2 != nil {
		t.Fatal(e1, e2)
	}
	stored := func() {
		t.Helper()
		var meetings []ConnectMeeting
		var session ConnectCaptionSession
		var recap ConnectMeetingRecap
		if e := db.Order("retry_key").Find(&meetings, "id IN ?", []string{off.ID, on.ID}).Error; e != nil || len(meetings) != 2 || meetings[0].TakeMinutes || !meetings[1].TakeMinutes {
			t.Fatalf("stored switches: %v %+v", e, meetings)
		}
		if e := db.First(&session, "id=?", minutes.ID).Error; e != nil || session.Purpose != captionPurposeMinutes || session.Pending != 3 {
			t.Fatalf("minutes session: %v %+v", e, session)
		}
		if e := db.First(&recap, "id=?", auto.ID).Error; e != nil || recap.Origin != recapOriginAuto {
			t.Fatalf("recap of the computer: %v %q", e, recap.Origin)
		}
	}
	stored()
	if db.Dialector.Name() != "postgres" {
		return
	}
	redoMigrations(t, db, 133)
	check(first)
	check(fresh())
	// Down removed the values: every meeting takes minutes again.
	if e := db.First(&off, "id=?", off.ID).Error; e != nil || !off.TakeMinutes {
		t.Fatal("the default after down and up", e, off.TakeMinutes)
	}
	if e := db.Model(&ConnectMeeting{}).Where("id=?", off.ID).Update("take_minutes", false).Error; e != nil {
		t.Fatal(e)
	}
	if e := db.Model(&ConnectCaptionSession{}).Where("id=?", minutes.ID).Updates(map[string]any{"purpose": captionPurposeMinutes, "pending": 3}).Error; e != nil {
		t.Fatal(e)
	}
	if e := db.Model(&ConnectMeetingRecap{}).Where("id=?", auto.ID).Update("origin", recapOriginAuto).Error; e != nil {
		t.Fatal(e)
	}
	stored()
	redoMigrations(t, db, 133)
	check(fresh())
}

// The company's switch for minutes lives in the caption settings: admins read
// and change it, a switch that the body leaves out keeps its value, and the
// mode cannot be chosen.
func TestMinutesCompanySetting(t *testing.T) {
	f := newCaptionFixture(t)
	path := f.root + "/caption-settings"
	row := func() ConnectCaptionSettings {
		t.Helper()
		var row ConnectCaptionSettings
		if e := f.s.db.Limit(1).Find(&row, "company_id=?", f.cid).Error; e != nil {
			t.Fatal(e)
		}
		return row
	}
	// A server that does not offer minutes names no switch for them.
	if b := financeOK(t, f.s, "GET", path, nil, f.ownerC); b["enabled"] != true || b["minutesEnabled"] != nil || b["minutesMode"] != nil {
		t.Fatalf("read without minutes %v", b)
	}
	f.s.opts.MinutesEnabled = true
	// No row yet: captions on, minutes off, nobody is asked.
	if b := financeOK(t, f.s, "GET", path, nil, f.ownerC); b["enabled"] != true || b["minutesEnabled"] != false || b["minutesMode"] != minutesModePolicy {
		t.Fatalf("first read %v", b)
	}
	// Only leadership reads or changes it; another company finds nothing.
	if st, _, _ := req(t, f.s, "GET", path, nil, f.memberC); st != 403 {
		t.Fatalf("member read: %d", st)
	}
	if st, _, _ := req(t, f.s, "PUT", path, map[string]any{"minutesEnabled": true}, f.memberC); st != 403 {
		t.Fatalf("member change: %d", st)
	}
	if st, _, _ := req(t, f.s, "PUT", path, map[string]any{"minutesEnabled": true}, f.eveC); st != 404 {
		t.Fatalf("another company: %d", st)
	}
	// Nothing to change, a wrong type, and the mode (kept for later) are refused.
	for _, c := range []struct {
		body   map[string]any
		status int
	}{{map[string]any{}, 422}, {map[string]any{"minutesEnabled": nil}, 422}, {map[string]any{"minutesEnabled": "yes"}, 400}, {map[string]any{"minutesMode": "ask"}, 400},
		{map[string]any{"minutesEnabled": true, "minutesMode": "ask"}, 400}, {map[string]any{"minutesEnabled": true, "minutesMode": minutesModePolicy}, 400}} {
		if st, _, _ := req(t, f.s, "PUT", path, c.body, f.ownerC); st != c.status {
			t.Fatalf("%v: %d, want %d", c.body, st, c.status)
		}
	}
	if got := row(); got.CompanyID != "" {
		t.Fatalf("a refused request stored %+v", got)
	}
	// Minutes on: captions, which the body does not name, stay on.
	if b := financeOK(t, f.s, "PUT", path, map[string]any{"minutesEnabled": true}, f.ownerC); b["minutesEnabled"] != true || b["enabled"] != true || b["minutesMode"] != minutesModePolicy {
		t.Fatalf("minutes on %v", b)
	}
	if got := row(); !got.MinutesEnabled || !got.Enabled || got.MinutesMode != minutesModePolicy || got.Version != 1 || got.UpdatedBy != f.owner {
		t.Fatalf("row %+v", got)
	}
	// Captions off: minutes, which the body does not name, stay on.
	if b := financeOK(t, f.s, "PUT", path, map[string]any{"enabled": false}, f.ownerC); b["minutesEnabled"] != true || b["enabled"] != false {
		t.Fatalf("captions off %v", b)
	}
	if got := row(); !got.MinutesEnabled || got.Enabled || got.MinutesMode != minutesModePolicy || got.Version != 2 {
		t.Fatalf("row %+v", got)
	}
	// The same value again changes nothing and writes no audit entry.
	if b := financeOK(t, f.s, "PUT", path, map[string]any{"minutesEnabled": true}, f.ownerC); b["minutesEnabled"] != true || row().Version != 2 {
		t.Fatalf("same value %v", b)
	}
	// Both in one request.
	if b := financeOK(t, f.s, "PUT", path, map[string]any{"enabled": true, "minutesEnabled": false}, f.ownerC); b["minutesEnabled"] != false || b["enabled"] != true {
		t.Fatalf("both %v", b)
	}
	if got := row(); got.MinutesEnabled || !got.Enabled || got.MinutesMode != minutesModePolicy || got.Version != 3 {
		t.Fatalf("row %+v", got)
	}
	if b := financeOK(t, f.s, "GET", path, nil, f.ownerC); b["enabled"] != true || b["minutesEnabled"] != false || b["minutesMode"] != minutesModePolicy {
		t.Fatalf("last read %v", b)
	}
	audits := connectAudits(t, f.s, f.cid, "connect_minutes_setting")
	if len(audits) != 2 || len(connectAudits(t, f.s, f.cid, "connect_captions_setting")) != 2 {
		t.Fatalf("audit entries: %v", audits)
	}
	for i, want := range []bool{true, false} {
		before, after := audits[i]["before"].(map[string]any), audits[i]["after"].(map[string]any)
		if audits[i]["actor"] != f.owner || before["minutesEnabled"] != !want || after["minutesEnabled"] != want || len(before) != 1 || len(after) != 1 {
			t.Fatalf("audit %d: %v", i, audits[i])
		}
	}
}

// takeMinutes of a meeting: true when the request leaves it out, stored when
// it is sent, returned by the detail and by the calendar, and changed only by
// the organizer with the meeting's other fields.
func TestMeetingTakeMinutes(t *testing.T) {
	f := newMeetingFixture(t)
	stored := func(id string) ConnectMeeting {
		t.Helper()
		var m ConnectMeeting
		if e := f.s.db.First(&m, "id=?", id).Error; e != nil {
			t.Fatal(e)
		}
		return m
	}
	made := f.create(f.ownerC, nil)
	on := made["id"].(string)
	if made["takeMinutes"] != true || occurrencesOf(made)[0]["takeMinutes"] != true || !stored(on).TakeMinutes {
		t.Fatalf("default %v", made)
	}
	if b := f.create(f.ownerC, map[string]any{"takeMinutes": true, "localStart": wallIn(5*time.Hour, "UTC")}); b["takeMinutes"] != true {
		t.Fatalf("explicit true %v", b)
	}
	body := f.body(map[string]any{"takeMinutes": false, "localStart": wallIn(3*time.Hour, "UTC")})
	made = financeOK(t, f.s, "POST", f.root+"/meetings", body, f.ownerC)
	off := made["id"].(string)
	if made["takeMinutes"] != false || occurrencesOf(made)[0]["takeMinutes"] != false || stored(off).TakeMinutes {
		t.Fatalf("created without minutes %v", made)
	}
	// The same request again is the same meeting; another switch with the
	// same retry key is a different request.
	if again := financeOK(t, f.s, "POST", f.root+"/meetings", body, f.ownerC); again["id"] != off || again["takeMinutes"] != false {
		t.Fatalf("retry %v", again)
	}
	body["takeMinutes"] = true
	if st, _, _ := req(t, f.s, "POST", f.root+"/meetings", body, f.ownerC); st != 409 {
		t.Fatalf("retry with another switch: %d", st)
	}
	for _, wrong := range []any{"no", 0} {
		if st, _, _ := req(t, f.s, "POST", f.root+"/meetings", f.body(map[string]any{"takeMinutes": wrong}), f.ownerC); st != 400 {
			t.Fatalf("takeMinutes %v accepted: %d", wrong, st)
		}
	}
	// Detail and calendar, for the organizer and for an invited person.
	for _, c := range []struct {
		name   string
		cookie *http.Cookie
	}{{"organizer", f.ownerC}, {"invitee", f.aliceC}} {
		cookie := c.cookie
		for id, want := range map[string]bool{on: true, off: false} {
			detail := financeOK(t, f.s, "GET", f.root+"/meetings/"+id, nil, cookie)
			if detail["takeMinutes"] != want || occurrencesOf(detail)[0]["takeMinutes"] != want {
				t.Fatalf("%s detail of %s: %v", c.name, id, detail)
			}
		}
		now := time.Now().UTC()
		list := financeOK(t, f.s, "GET", f.root+"/meetings?from="+now.AddDate(0, 0, -1).Format(time.DateOnly)+"&to="+now.AddDate(0, 0, 3).Format(time.DateOnly)+"&timeZone=UTC", nil, cookie)
		seen := map[string]any{}
		for _, o := range occurrencesOf(list) {
			seen[o["meetingId"].(string)] = o["takeMinutes"]
		}
		if seen[on] != true || seen[off] != false {
			t.Fatalf("%s calendar: %v", c.name, seen)
		}
	}
	// Editing: the organizer only, like the title.
	patch := f.root + "/meetings/" + off
	for _, body := range []map[string]any{{"expectedVersion": 1, "takeMinutes": true}, {"expectedVersion": 1, "title": "Not mine"}} {
		if st, _, _ := req(t, f.s, "PATCH", patch, body, f.aliceC); st != 403 {
			t.Fatalf("an invitee edits %v: %d", body, st)
		}
	}
	if st, _, _ := req(t, f.s, "PATCH", patch, map[string]any{"expectedVersion": 1, "takeMinutes": "yes"}, f.ownerC); st != 400 {
		t.Fatalf("wrong type: %d", st)
	}
	if st, _, _ := req(t, f.s, "PATCH", patch, map[string]any{"expectedVersion": 7, "takeMinutes": true}, f.ownerC); st != 409 {
		t.Fatalf("old version: %d", st)
	}
	if stored(off).TakeMinutes || stored(off).Version != 1 {
		t.Fatal("a refused edit changed the meeting")
	}
	edited := financeOK(t, f.s, "PATCH", patch, map[string]any{"expectedVersion": 1, "takeMinutes": true}, f.ownerC)
	if edited["id"] != off || edited["takeMinutes"] != true || num(edited["version"]) != 2 || occurrencesOf(edited)[0]["takeMinutes"] != true || !stored(off).TakeMinutes {
		t.Fatalf("switched on %v", edited)
	}
	edited = financeOK(t, f.s, "PATCH", patch, map[string]any{"expectedVersion": 2, "takeMinutes": false, "title": "Quiet planning"}, f.ownerC)
	if edited["takeMinutes"] != false || edited["title"] != "Quiet planning" || stored(off).TakeMinutes {
		t.Fatalf("switched off %v", edited)
	}
	// An edit that does not name the switch keeps it.
	edited = financeOK(t, f.s, "PATCH", patch, map[string]any{"expectedVersion": 3, "title": "Quiet planning, again", "durationMinutes": 45}, f.ownerC)
	if edited["takeMinutes"] != false || num(edited["durationMinutes"]) != 45 || stored(off).TakeMinutes {
		t.Fatalf("kept %v", edited)
	}
	if detail := financeOK(t, f.s, "GET", f.root+"/meetings/"+on, nil, f.ownerC); detail["takeMinutes"] != true {
		t.Fatalf("the other meeting changed: %v", detail)
	}
}

// A series: the switch belongs to the series, like the title. An edit that
// splits a running series gives the new series the edited switch, or carries
// the old one over, and the ended series keeps what it had.
func TestMeetingTakeMinutesFollowsTheSeriesLikeTheTitle(t *testing.T) {
	f := newMeetingFixture(t)
	clock := time.Now().UTC()
	f.at(&clock)
	monday := nextMonday(clock)
	weekly := func(extra map[string]any) string {
		t.Helper()
		body := map[string]any{"kind": "recurring", "localStart": monday.Format(wallTimeLayout), "recurrence": map[string]any{"frequency": "weekly", "interval": 1, "byDay": []string{"MO"}, "count": 6}}
		for k, v := range extra {
			body[k] = v
		}
		return f.create(f.ownerC, body)["id"].(string)
	}
	stored := func(id string) ConnectMeeting {
		t.Helper()
		var m ConnectMeeting
		if e := f.s.db.First(&m, "id=?", id).Error; e != nil {
			t.Fatal(e)
		}
		return m
	}
	quiet, written := weekly(map[string]any{"takeMinutes": false, "title": "Quiet weekly"}), weekly(map[string]any{"title": "Written weekly"})
	clock = monday.AddDate(0, 0, 1) // The first meeting of both series is held.
	// Carried over: the edit changes only the duration.
	next := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+quiet, map[string]any{"expectedVersion": 1, "durationMinutes": 45}, f.ownerC)
	if next["id"] == quiet || next["previousSeriesId"] != quiet || next["takeMinutes"] != false || next["title"] != "Quiet weekly" {
		t.Fatalf("carried over: %v", next)
	}
	if stored(next["id"].(string)).TakeMinutes || stored(quiet).TakeMinutes {
		t.Fatal("the split lost the switch")
	}
	for _, o := range occurrencesOf(next) {
		if o["takeMinutes"] != false {
			t.Fatalf("occurrence of the new series: %v", o)
		}
	}
	// Edited with the split: the new series has the new switch and title,
	// the ended one keeps its own.
	next = financeOK(t, f.s, "PATCH", f.root+"/meetings/"+written, map[string]any{"expectedVersion": 1, "durationMinutes": 45, "takeMinutes": false, "title": "Written no more"}, f.ownerC)
	if next["id"] == written || next["previousSeriesId"] != written || next["takeMinutes"] != false || next["title"] != "Written no more" {
		t.Fatalf("edited with the split: %v", next)
	}
	if old := stored(written); !old.TakeMinutes || old.Title != "Written weekly" || old.NextSeriesID != next["id"] {
		t.Fatalf("the ended series changed: %+v", old)
	}
	if stored(next["id"].(string)).TakeMinutes {
		t.Fatal("the new series takes minutes")
	}
	// In place, on the new series: every meeting of it follows.
	edited := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+next["id"].(string), map[string]any{"expectedVersion": 1, "takeMinutes": true}, f.ownerC)
	if edited["id"] != next["id"] || edited["takeMinutes"] != true || len(occurrencesOf(edited)) == 0 {
		t.Fatalf("in place: %v", edited)
	}
	for _, o := range occurrencesOf(edited) {
		if o["takeMinutes"] != true {
			t.Fatalf("occurrence after the edit: %v", o)
		}
	}
}

// The origin of a recap is part of what clients read, "person" for every
// recap that a person asked for, and no request can set it.
func TestRecapOriginIsReadOnly(t *testing.T) {
	f := newRecapFixture(t)
	origins := func() []string {
		t.Helper()
		var out []string
		if e := f.s.db.Model(&ConnectMeetingRecap{}).Where("company_id=?", f.cid).Order("created_at,id").Pluck("origin", &out).Error; e != nil {
			t.Fatal(e)
		}
		return out
	}
	// A client that names the origin is refused, on create and on approve.
	body := f.selection("named", "seg_1", "seg_2", "seg_3")
	body["origin"] = recapOriginAuto
	if st, _, w := req(t, f.s, "POST", f.root+"/recaps", body, f.ownerC); st != 422 || len(origins()) != 0 {
		t.Fatalf("create with origin: %d %s", st, w.Body.String())
	}
	draft := f.draft("first")
	id := draft["id"].(string)
	if draft["origin"] != recapOriginPerson || !slices.Equal(origins(), []string{recapOriginPerson}) {
		t.Fatalf("draft %v %v", draft["origin"], origins())
	}
	_, approval := f.approveBody(draft)
	approval["origin"] = recapOriginAuto
	if st, _, w := req(t, f.s, "POST", f.root+"/recaps/"+id+"/approve", approval, f.ownerC); st != 422 {
		t.Fatalf("approve with origin: %d %s", st, w.Body.String())
	}
	if !slices.Equal(origins(), []string{recapOriginPerson}) {
		t.Fatalf("a request changed the origin: %v", origins())
	}
	approved := f.approve(draft)
	if approved["state"] != recapStateApproved || approved["origin"] != recapOriginPerson {
		t.Fatalf("approved %v", approved)
	}
	listed := func() any {
		t.Helper()
		rows := asList(financeOK(t, f.s, "GET", f.root+"/recaps", nil, f.ownerC)["recaps"])
		if len(rows) != 1 {
			t.Fatalf("list %v", rows)
		}
		return rows[0].(map[string]any)["origin"]
	}
	if listed() != recapOriginPerson || f.get(id, f.ownerC)["origin"] != recapOriginPerson {
		t.Fatal("origin of a recap that a person asked for")
	}
	// Only the server writes "auto"; the read model shows what is stored.
	if e := f.s.db.Model(&ConnectMeetingRecap{}).Where("id=?", id).Update("origin", recapOriginAuto).Error; e != nil {
		t.Fatal(e)
	}
	if listed() != recapOriginAuto || f.get(id, f.ownerC)["origin"] != recapOriginAuto {
		t.Fatal("origin of minutes that the server wrote")
	}
}

// minutesSession writes a session of the fixture's call straight into the
// database, as the server will for minutes.
func (f *captionFixture) minutesSession(purpose, state string) (ConnectCaptionSession, error) {
	now := time.Now().UTC()
	row := ConnectCaptionSession{ID: newID("cap"), CompanyID: f.cid, ConversationID: f.room, CallID: f.call, RequestedBy: f.owner, RetryKey: newID("rk"), State: state, Reason: "test", Version: 1,
		RetentionDays: 90, StartedAt: now, UpdatedAt: now, Purpose: purpose}
	return row, f.s.db.Create(&row).Error
}

// One call holds at most one active captions session and one active minutes
// session, and the live-captions routes do not see the minutes session.
func TestCaptionsAndMinutesRunInOneCall(t *testing.T) {
	f := newCaptionFixture(t)
	captions := f.startCaptions()
	if _, e := f.minutesSession(captionPurposeCaptions, captionActive); e == nil {
		t.Fatal("two active captions sessions in one call")
	}
	minutes, e := f.minutesSession(captionPurposeMinutes, captionActive)
	if e != nil {
		t.Fatal("captions and minutes in one call:", e)
	}
	if _, e := f.minutesSession(captionPurposeMinutes, captionActive); e == nil {
		t.Fatal("two active minutes sessions in one call")
	}
	// Sessions that ended do not count.
	for _, purpose := range []string{captionPurposeCaptions, captionPurposeMinutes, captionPurposeMinutes} {
		if _, e := f.minutesSession(purpose, captionEnded); e != nil {
			t.Fatal("an ended session:", e)
		}
	}
	// The server writes the consent of minutes with source policy.
	policy := ConnectCaptionConsent{SessionID: minutes.ID, UserID: f.member, CompanyID: f.cid, Decision: transcriptConsentGranted, Source: captionSourcePolicy, Version: 1, DecidedAt: time.Now().UTC()}
	if e := f.s.db.Create(&policy).Error; e != nil {
		t.Fatal("consent by policy:", e)
	}
	// Live captions: the status, a decision and the stop know only captions.
	live := func() any {
		t.Helper()
		st := f.status(f.ownerC)
		if st["live"] != true {
			return nil
		}
		return st["session"].(map[string]any)["id"]
	}
	if live() != captions {
		t.Fatalf("status shows %v, captions are %s", live(), captions)
	}
	if st, b := f.decide(f.memberC, minutes.ID, "declined"); st != 404 {
		t.Fatalf("a decision on the minutes session: %d %v", st, b)
	}
	if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/captions/stop", map[string]any{"sessionId": minutes.ID}, f.ownerC); st != 404 {
		t.Fatalf("captions stop on the minutes session: %d %v", st, b)
	}
	if st, b := f.decide(f.memberC, captions, "declined"); st != 200 {
		t.Fatalf("a decision on captions: %d %v", st, b)
	}
	f.stopCaptions(captions)
	if row := f.session(minutes.ID); row.State != captionActive || row.Purpose != captionPurposeMinutes {
		t.Fatalf("stopping captions touched the minutes: %+v", row)
	}
	// Only minutes run: for live captions nothing runs, a guest is not
	// refused because of captions, and captions can start again.
	if live() != nil {
		t.Fatalf("status shows %v while only minutes run", live())
	}
	if e := f.s.db.Transaction(func(tx *gorm.DB) error { return captionsGuestRefusal(tx, f.cid, f.call) }); e != nil {
		t.Fatal("minutes refuse a guest as captions do:", e)
	}
	again := f.startCaptions()
	if again == captions || again == minutes.ID || live() != again {
		t.Fatalf("captions beside minutes: %s, status %v", again, live())
	}
	// The company's captions switch ends captions, not minutes.
	if b := financeOK(t, f.s, "PUT", f.root+"/caption-settings", map[string]any{"enabled": false}, f.ownerC); b["enabled"] != false {
		t.Fatal(b)
	}
	if row := f.session(again); row.State != captionEnded || row.Reason != "company_disabled" {
		t.Fatalf("captions after the switch: %+v", row)
	}
	if row := f.session(minutes.ID); row.State != captionActive {
		t.Fatalf("minutes after the captions switch: %+v", row)
	}
}

// PostgreSQL, on the tables as migration 98 makes them: migration 133 lets
// captions and minutes run together and accepts the source policy; down ends
// running minutes, turns policy into participant and brings back the old
// index and check; up works again after it.
func TestMigration133IndexAndSourceCheckOnPostgres(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("needs TEST_DATABASE_URL")
	}
	f := newCaptionFixture(t)
	db := f.s.db
	runMigrationFile(t, db, "98_call_captions.down.sql")
	runMigrationFile(t, db, "98_call_captions.up.sql")
	applyMinutesMigration(t, db, "connect_caption_sessions", "connect_caption_settings", "connect_caption_consents")
	index := func() string {
		t.Helper()
		var def string
		if e := db.Raw("SELECT indexdef FROM pg_indexes WHERE schemaname=current_schema() AND indexname=?", minutesActiveIndex).Scan(&def).Error; e != nil {
			t.Fatal(e)
		}
		return def
	}
	consent := func(session, user, source string) error {
		return db.Exec("INSERT INTO connect_caption_consents(session_id,user_id,company_id,decision,source,version,decided_at) VALUES(?,?,?,?,?,1,now())", session, user, f.cid, transcriptConsentGranted, source).Error
	}
	source := func(session, user string) string {
		t.Helper()
		var out string
		if e := db.Raw("SELECT source FROM connect_caption_consents WHERE session_id=? AND user_id=?", session, user).Scan(&out).Error; e != nil {
			t.Fatal(e)
		}
		return out
	}
	together := func() (ConnectCaptionSession, ConnectCaptionSession) {
		t.Helper()
		captions, e1 := f.minutesSession(captionPurposeCaptions, captionActive)
		_, e2 := f.minutesSession(captionPurposeCaptions, captionActive)
		minutes, e3 := f.minutesSession(captionPurposeMinutes, captionActive)
		_, e4 := f.minutesSession(captionPurposeMinutes, captionActive)
		if e1 != nil || e2 == nil || e3 != nil || e4 == nil {
			t.Fatalf("one active session per call and purpose: %v %v %v %v", e1, e2, e3, e4)
		}
		if e := consent(minutes.ID, f.member, captionSourcePolicy); e != nil {
			t.Fatal("source policy:", e)
		}
		if e := consent(minutes.ID, f.owner, "nobody"); e == nil {
			t.Fatal("an unknown consent source accepted")
		}
		return captions, minutes
	}
	if def := index(); !strings.Contains(def, "(call_id, purpose)") || !strings.Contains(def, "UNIQUE") {
		t.Fatalf("index after up: %s", def)
	}
	captions, minutes := together()
	// The new check is NOT VALID at first and validates online.
	if present, validated, e := migrations.OnlineConstraintState(t.Context(), db); e != nil || !present[minutesSourceCheck] || validated[minutesSourceCheck] {
		t.Fatal("the check must be added NOT VALID", present[minutesSourceCheck], validated[minutesSourceCheck], e)
	}
	if e := db.Exec("ALTER TABLE connect_caption_consents VALIDATE CONSTRAINT " + minutesSourceCheck).Error; e != nil {
		t.Fatal(e)
	}
	// Down, with captions and minutes running in one call.
	runMigrationFile(t, db, "133_meeting_minutes.down.sql")
	if def := index(); !strings.Contains(def, "(call_id)") {
		t.Fatalf("index after down: %s", def)
	}
	var ended struct {
		State     string
		Reason    string
		Version   int64
		EndedAt   *time.Time
		ExpiresAt *time.Time
	}
	if e := db.Raw("SELECT state, reason, version, ended_at, expires_at FROM connect_caption_sessions WHERE id=?", minutes.ID).Scan(&ended).Error; e != nil || ended.State != captionEnded || ended.Reason != "migration_down" || ended.Version != 2 || ended.EndedAt == nil || ended.ExpiresAt == nil || !ended.ExpiresAt.After(ended.EndedAt.AddDate(0, 0, 89)) {
		t.Fatalf("minutes after down: %v %+v", e, ended)
	}
	var state string
	if e := db.Raw("SELECT state FROM connect_caption_sessions WHERE id=?", captions.ID).Scan(&state).Error; e != nil || state != captionActive {
		t.Fatalf("captions after down: %v %q", e, state)
	}
	if got := source(minutes.ID, f.member); got != captionSourceParticipant {
		t.Fatalf("policy after down: %q", got)
	}
	if e := consent(minutes.ID, f.owner, captionSourcePolicy); e == nil {
		t.Fatal("the old check accepts policy")
	}
	if db.Migrator().HasColumn(&ConnectCaptionSession{}, "purpose") || db.Migrator().HasColumn(&ConnectMeeting{}, "take_minutes") || db.Migrator().HasColumn(&ConnectMeetingRecap{}, "origin") {
		t.Fatal("down left columns")
	}
	// Up again: the session that still runs is captions, minutes fit beside it.
	runMigrationFile(t, db, "133_meeting_minutes.up.sql")
	if def := index(); !strings.Contains(def, "(call_id, purpose)") {
		t.Fatalf("index after the second up: %s", def)
	}
	if row := f.session(captions.ID); row.State != captionActive || row.Purpose != captionPurposeCaptions {
		t.Fatalf("captions after the second up: %+v", row)
	}
	if _, e := f.minutesSession(captionPurposeCaptions, captionActive); e == nil {
		t.Fatal("two active captions sessions after the second up")
	}
	if again, e := f.minutesSession(captionPurposeMinutes, captionActive); e != nil {
		t.Fatal("minutes after the second up:", e)
	} else if e := consent(again.ID, f.member, captionSourcePolicy); e != nil {
		t.Fatal("source policy after the second up:", e)
	}
	runMigrationFile(t, db, "133_meeting_minutes.down.sql")
	runMigrationFile(t, db, "133_meeting_minutes.up.sql")
}
