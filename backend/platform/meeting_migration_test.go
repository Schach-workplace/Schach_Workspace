package platform

import (
	"bytes"
	"os"
	"testing"
	"time"

	"gorm.io/gorm"
)

// Migration 83 (T036 meetings; numbered 82 on c2/t036, renumbered at the M4
// integration) is mirrored byte for byte for Encore, declares every column
// the GORM models write, and goes down and up on PostgreSQL.
func TestMeetingMigration83MirrorsCoversModelsAndDownUp(t *testing.T) {
	up, e := os.ReadFile("../migrations/83_connect_meetings.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	invitationUp, e := os.ReadFile("../migrations/103_connect_meeting_invitations.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	callKindUp, e := os.ReadFile("../migrations/108_meeting_call_kind.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	callHistoryUp, e := os.ReadFile("../migrations/109_meeting_occurrence_calls.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	projectUp, e := os.ReadFile("../migrations/126_mobile_project_chat.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"83_connect_meetings.up.sql", "83_connect_meetings.down.sql", "103_connect_meeting_invitations.up.sql", "103_connect_meeting_invitations.down.sql", "108_meeting_call_kind.up.sql", "108_meeting_call_kind.down.sql", "109_meeting_occurrence_calls.up.sql", "109_meeting_occurrence_calls.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	f := newMeetingFixture(t)
	history := &gorm.Statement{DB: f.s.db}
	if e := history.Parse(&ConnectMeetingOccurrenceCall{}); e != nil {
		t.Fatal(e)
	}
	if !bytes.Contains(callHistoryUp, []byte("CREATE TABLE "+history.Schema.Table+" (")) {
		t.Fatalf("table %s missing", history.Schema.Table)
	}
	for _, field := range history.Schema.Fields {
		if field.DBName != "" && !bytes.Contains(callHistoryUp, []byte("\n "+field.DBName+" ")) {
			t.Errorf("%s.%s is not created by migration 109", history.Schema.Table, field.DBName)
		}
	}
	for _, model := range []any{&ConnectMeeting{}, &ConnectMeetingOccurrence{}, &ConnectMeetingInvitee{}, &ConnectMeetingResponse{}, &ConnectMeetingReminder{}} {
		statement := &gorm.Statement{DB: f.s.db}
		if e := statement.Parse(model); e != nil {
			t.Fatal(e)
		}
		if !bytes.Contains(up, []byte("CREATE TABLE "+statement.Schema.Table+" (")) {
			t.Fatalf("table %s missing", statement.Schema.Table)
		}
		for _, field := range statement.Schema.Fields {
			if statement.Schema.Table == "connect_meetings" && field.DBName == "call_kind" {
				if !bytes.Contains(callKindUp, []byte("ALTER TABLE connect_meetings ADD COLUMN call_kind ")) {
					t.Error("call_kind is missing from migration 108")
				}
				continue
			}
			if statement.Schema.Table == "connect_meetings" && field.DBName == "project_id" {
				if !bytes.Contains(projectUp, []byte("ALTER TABLE connect_meetings ADD COLUMN project_id ")) {
					t.Error("project_id is missing from migration 126")
				}
				continue
			}
			if minutesColumn(statement.Schema.Table, field.DBName) { // Migration 133 adds it (TestMigration133MirrorsAndCoversModels).
				continue
			}
			if statement.Schema.Table == "connect_meeting_invitees" && field.DBName == "invitation_event_id" {
				if !bytes.Contains(invitationUp, []byte("ALTER TABLE connect_meeting_invitees ADD COLUMN invitation_event_id ")) {
					t.Error("invitation_event_id is missing from migration 103")
				}
				continue
			}
			if field.DBName != "" && !bytes.Contains(up, []byte("\n "+field.DBName+" ")) {
				t.Errorf("%s.%s is not created by migration 83", statement.Schema.Table, field.DBName)
			}
		}
	}
	if os.Getenv("TEST_DATABASE_URL") == "" {
		return
	}
	f.create(f.ownerC, nil)
	// Guests, lobby and live content (91 and later) reference these tables, so
	// they go down first and come back after.
	redoMigrations(t, f.s.db, 83)
	var left int64
	f.s.db.Model(&ConnectMeeting{}).Count(&left)
	if left != 0 {
		t.Fatal("down/up kept meetings", left)
	}
	if e := f.s.db.Exec("INSERT INTO connect_meetings(id,company_id,conversation_id,organizer_id,retry_key,request_hash,title,kind,time_zone,local_start,duration_minutes,state,version,sequence,created_at,updated_at) VALUES('m-x',?,?,?,'rk','h','t','weekly','UTC','2027-01-01T10:00',30,'scheduled',1,0,'x','x')", f.cid, f.room, f.owner).Error; e == nil {
		t.Fatal("unbounded meeting kind accepted")
	}
	// The scheduler works on the re-created schema, then down and up again.
	made := f.create(f.ownerC, map[string]any{"localStart": wallIn(3*time.Hour, "UTC")})
	if len(occurrencesOf(made)) != 1 {
		t.Fatalf("meeting after down/up %v", made)
	}
	redoMigrations(t, f.s.db, 83)
}
