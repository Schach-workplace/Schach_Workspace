package platform

import (
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// Batch 3 integration: behaviour that only exists once the meeting tasks
// (T036 final, T028 final, T037, T040, T038) run together.

// A series split (T036) removes occurrences with one bulk update; the guests
// and links of each of them end in the same commit (T037), and occurrences
// the split keeps are untouched.
func TestMeetingSeriesSplitEndsRemovedOccurrenceGuests(t *testing.T) {
	f := newMeetingFixture(t)
	clock := time.Now().UTC()
	f.at(&clock)
	monday := nextMonday(clock)
	id := f.weekly(monday, []string{"MO"}, 1, 4)["id"].(string)
	rows := f.rows(id)
	if len(rows) != 4 {
		t.Fatalf("rows %d", len(rows))
	}
	guestOf := func(o ConnectMeetingOccurrence) (string, string) {
		link := financeOK(t, f.s, "POST", f.root+"/meetings/"+id+"/guest-links", map[string]any{"occurrenceId": o.ID}, f.ownerC)["link"].(map[string]any)["id"].(string)
		guest := newID("mgst")
		if e := f.s.db.Create(&ConnectMeetingGuest{ID: guest, CompanyID: o.CompanyID, MeetingID: id, OccurrenceID: o.ID, ConversationID: o.ConversationID, LinkID: link, DisplayName: "Split Guest", SessionHash: meetingGuestHash(guestSessionPrefix, newID("raw")), State: guestWaiting, Version: 1, CreatedAt: time.Now().UTC()}).Error; e != nil {
			t.Fatal(e)
		}
		return link, guest
	}
	heldLink, heldGuest := guestOf(rows[0])
	type pair struct{ link, guest string }
	var removed []pair
	for _, o := range rows[2:] {
		l, g := guestOf(o)
		removed = append(removed, pair{l, g})
	}
	clock = monday.AddDate(0, 0, 8) // two meetings are history
	edited := financeOK(t, f.s, "PATCH", f.root+"/meetings/"+id, map[string]any{"expectedVersion": 1,
		"recurrence": map[string]any{"frequency": "weekly", "interval": 1, "byDay": []string{"MO", "WE"}, "count": 4}}, f.ownerC)
	if edited["id"] == id {
		t.Fatalf("no split: %v", edited)
	}
	state := func(linkID, guestID string) (bool, ConnectMeetingGuest) {
		var l ConnectMeetingGuestLink
		var g ConnectMeetingGuest
		if e := f.s.db.First(&l, "id=?", linkID).Error; e != nil {
			t.Fatal(e)
		}
		if e := f.s.db.First(&g, "id=?", guestID).Error; e != nil {
			t.Fatal(e)
		}
		return l.RevokedAt != nil, g
	}
	for _, p := range removed {
		if revoked, g := state(p.link, p.guest); !revoked || g.State != guestRemoved || g.EndReason != "occurrence_removed" {
			t.Errorf("split left a removed occurrence's guest: revoked=%v guest=%+v", revoked, g)
		}
	}
	if revoked, g := state(heldLink, heldGuest); revoked || g.State != guestWaiting {
		t.Errorf("split ended a held occurrence's guest: revoked=%v guest=%+v", revoked, g)
	}
}

// redoMigrations runs, on PostgreSQL, the down files of every migration from
// version on (newest first) and then their up files again (oldest first).
// Later migrations reference earlier tables, so a down/up of one version
// includes everything after it.
func redoMigrations(t *testing.T, db *gorm.DB, version int) {
	t.Helper()
	if db.Dialector.Name() != "postgres" {
		return
	}
	run := func(file string) {
		t.Helper()
		raw, e := os.ReadFile(file)
		if e != nil {
			t.Fatal(e)
		}
		if e := db.Exec(string(raw)).Error; e != nil {
			t.Fatalf("%s: %v", filepath.Base(file), e)
		}
	}
	files, e := filepath.Glob("../migrations/*.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	number := func(file string) int {
		n, e := strconv.Atoi(strings.SplitN(filepath.Base(file), "_", 2)[0])
		if e != nil {
			t.Fatalf("%s: %v", file, e)
		}
		return n
	}
	var later []string
	for _, file := range files {
		if number(file) >= version {
			later = append(later, file)
		}
	}
	if len(later) == 0 {
		t.Fatalf("no migration from %d on", version)
	}
	sort.Slice(later, func(i, j int) bool { return number(later[i]) < number(later[j]) })
	for i := len(later) - 1; i >= 0; i-- {
		run(strings.Replace(later[i], ".up.sql", ".down.sql", 1))
	}
	for _, file := range later {
		run(file)
	}
}

// TestMigration89DownUp: migration 89 goes down and up with rows in its tables,
// and guests work on the re-created schema.
func TestMigration89DownUp(t *testing.T) {
	f := newGuestFixture(t)
	if f.s.db.Dialector.Name() != "postgres" {
		t.Skip("PostgreSQL only (TEST_DATABASE_URL)")
	}
	token, _ := f.issue(nil)
	f.redeem(token, "Before")
	redoMigrations(t, f.s.db, 89)
	var left int64
	if e := f.s.db.Model(&ConnectMeetingGuestLink{}).Count(&left).Error; e != nil || left != 0 {
		t.Fatalf("down/up kept links: %d %v", left, e)
	}
	token, _ = f.issue(nil)
	f.redeem(token, "After")
	redoMigrations(t, f.s.db, 89)
}
