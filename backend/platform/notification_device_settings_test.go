package platform

import (
	"net/http"
	"os"
	"sync"
	"testing"
)

// settingsOf checks the settings of a device against want, a list of the
// fields that differ from the defaults.
func settingsOf(t *testing.T, s *Server, path string, c *http.Cookie, want map[string]any) {
	t.Helper()
	got := financeOK(t, s, "GET", path, nil, c)
	expected := map[string]any{"muted": false, "mentionsOnly": false, "timezone": "UTC", "quietStart": "", "quietEnd": "",
		"calls": true, "mentions": true, "meetings": true, "work": true, "sound": true, "showDetails": false}
	for field, value := range want {
		expected[field] = value
	}
	for field, value := range expected {
		if got[field] != value {
			t.Fatalf("%s is %v, want %v in %v", field, got[field], value, got)
		}
	}
	if len(got) != len(expected)+1 { // and deviceId
		t.Fatalf("fields %v", got)
	}
}

func deviceSettingsFixture(t *testing.T) (*notifyFixture, string) {
	t.Helper()
	f := newNotifyFixture(t)
	if e := f.s.db.Model(&Company{}).Where("id=?", f.cid).Update("timezone", "UTC").Error; e != nil {
		t.Fatal(e)
	}
	return f, "/api/companies/" + f.cid + "/devices/" + f.device + "/preferences"
}

// U-NOTIF-01: a phone without saved settings gets the defaults, one field can
// be saved alone, and a new start of the server reads the same.
func TestDeviceSettingsSaveOnlyWhatIsSent(t *testing.T) {
	f, path := deviceSettingsFixture(t)
	settingsOf(t, f.s, path, f.member, nil)
	save := func(body map[string]any) {
		t.Helper()
		if got := financeOK(t, f.s, "POST", path, body, f.member); got["ok"] != true {
			t.Fatalf("answer %v", got)
		}
	}
	save(map[string]any{"mentionsOnly": true})
	save(map[string]any{"calls": false, "sound": false})
	save(map[string]any{"timezone": "Asia/Kolkata", "quietStart": "22:00", "quietEnd": "07:00"})
	save(map[string]any{"showDetails": true})
	want := map[string]any{"mentionsOnly": true, "calls": false, "sound": false, "showDetails": true, "timezone": "Asia/Kolkata", "quietStart": "22:00", "quietEnd": "07:00"}
	settingsOf(t, f.s, path, f.member, want)
	// One end of the quiet hours can move alone.
	save(map[string]any{"quietEnd": "08:00"})
	want["quietEnd"] = "08:00"
	settingsOf(t, f.s, path, f.member, want)
	// A refused change saves nothing, also not its valid fields.
	for _, bad := range []map[string]any{
		{"work": false, "timezone": "Nowhere/City"},
		{"work": false, "quietStart": ""},
		{"work": false, "quietStart": "25:00"},
	} {
		if st, _, _ := req(t, f.s, "POST", path, bad, f.member); st != 422 {
			t.Fatalf("%v answered %d", bad, st)
		}
	}
	if st, _, _ := req(t, f.s, "POST", path, map[string]any{"vibration": true}, f.member); st != 400 {
		t.Fatal("unknown field", st)
	}
	restarted, e := New(f.s.db, Options{AllowedOrigins: []string{"http://localhost:5173"}})
	if e != nil {
		t.Fatal(e)
	}
	settingsOf(t, restarted, path, f.member, want)
	save(map[string]any{"calls": true, "sound": true, "showDetails": false})
	settingsOf(t, f.s, path, f.member, map[string]any{"mentionsOnly": true, "timezone": "Asia/Kolkata", "quietStart": "22:00", "quietEnd": "08:00"})
}

// U-NOTIF-01: an app from before sends its whole form without the new fields
// and without mentionsOnly. It works as before and loses none of them.
func TestDeviceSettingsKeepOldAppsWorking(t *testing.T) {
	f, path := deviceSettingsFixture(t)
	// A row that the server from before wrote means: everything on.
	if e := f.s.db.Exec("INSERT INTO communication_preferences (company_id,device_id,muted,mentions_only,timezone,quiet_start,quiet_end) VALUES (?,?,?,?,?,?,?)",
		f.cid, f.device, true, true, "UTC", "", "").Error; e != nil {
		t.Fatal(e)
	}
	settingsOf(t, f.s, path, f.member, map[string]any{"muted": true, "mentionsOnly": true})
	financeOK(t, f.s, "POST", path, map[string]any{"work": false}, f.member)
	financeOK(t, f.s, "POST", path, map[string]any{"muted": false, "timezone": "UTC", "quietStart": "20:00", "quietEnd": "06:00"}, f.member)
	settingsOf(t, f.s, path, f.member, map[string]any{"mentionsOnly": true, "work": false, "quietStart": "20:00", "quietEnd": "06:00"})
	// It clears the quiet hours by leaving them out.
	financeOK(t, f.s, "POST", path, map[string]any{"muted": false, "timezone": "UTC"}, f.member)
	settingsOf(t, f.s, path, f.member, map[string]any{"mentionsOnly": true, "work": false})
}

// U-NOTIF-01: two saves at the same time change two fields; both are there.
func TestDeviceSettingsSavedAtTheSameTime(t *testing.T) {
	f, path := deviceSettingsFixture(t)
	for round := range 5 {
		on := round%2 == 1
		statuses := make([]int, 2)
		var wg sync.WaitGroup
		for i, field := range []string{"calls", "work"} {
			wg.Add(1)
			go func() {
				defer wg.Done()
				statuses[i], _, _ = req(t, f.s, "POST", path, map[string]any{field: on}, f.member)
			}()
		}
		wg.Wait()
		if statuses[0] != 200 || statuses[1] != 200 {
			t.Fatal("concurrent saves", statuses)
		}
		settingsOf(t, f.s, path, f.member, map[string]any{"calls": on, "work": on})
	}
}

// U-NOTIF-01: only the session of the phone reads and changes its settings,
// and every other caller gets the answer of a device that does not exist.
func TestDeviceSettingsAccess(t *testing.T) {
	f, path := deviceSettingsFixture(t)
	other := otherCompany(t, f.s, f.owner)
	sameUser := login(t, f.s, "member@example.com")
	for name, probe := range map[string]struct {
		path string
		c    *http.Cookie
	}{
		"another person":              {path, f.owner},
		"another session":             {path, sameUser},
		"a company without the owner": {"/api/companies/" + other + "/devices/" + f.device + "/preferences", f.member},
		"another person's company":    {"/api/companies/" + other + "/devices/" + f.device + "/preferences", f.owner},
		"no such device":              {"/api/companies/" + f.cid + "/devices/dev_missing/preferences", f.member},
	} {
		for _, method := range []string{"GET", "POST"} {
			if st, _, _ := req(t, f.s, method, probe.path, map[string]any{"muted": true}, probe.c); st != 404 {
				t.Fatalf("%s: %s answered %d", name, method, st)
			}
		}
	}
	if st, _, _ := req(t, f.s, "GET", path, nil, nil); st != 401 {
		t.Fatal("signed out", st)
	}
	settingsOf(t, f.s, path, f.member, nil)
}

// Migration 119 is the same file for both migration owners and goes down and
// up on PostgreSQL, also with an alert about an update in the table.
func TestDeviceSettingsMigration119(t *testing.T) {
	for _, direction := range []string{"up", "down"} {
		name := "119_mobile_notification_settings." + direction + ".sql"
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || string(a) != string(b) {
			t.Fatal(name, "differs", e1, e2)
		}
	}
	f, path := deviceSettingsFixture(t)
	if e := f.s.db.Create(&AttentionPush{ItemID: "an-update", DeviceID: f.device, EventID: "event", CompanyID: f.cid, UserID: f.memberID, Done: true, Notice: true}).Error; e != nil {
		t.Fatal(e)
	}
	redoMigrations(t, f.s.db, 119)
	financeOK(t, f.s, "POST", path, map[string]any{"meetings": false}, f.member)
	settingsOf(t, f.s, path, f.member, map[string]any{"meetings": false})
}
