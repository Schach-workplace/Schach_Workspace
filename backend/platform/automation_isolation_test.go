package platform

import (
	"testing"
	"time"
)

// One company's failure (here an unloadable timezone) must not stop recurring
// work and reminders for every company scanned after it.
func TestAutomationFailureInOneCompanyDoesNotStopOthers(t *testing.T) {
	s, db := testServer(t)
	c := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, c)
	if e := db.Create(&Company{ID: "co_0000_broken", Name: "Broken", Slug: "broken-tz", Timezone: "Invalid/Zone", CreatedAt: "2000-01-01T00:00:00Z"}).Error; e != nil {
		t.Fatal(e)
	}
	overdue := taskBody(me(t, s, c))
	overdue["dueDate"] = time.Now().UTC().AddDate(0, 0, -1).Format("2006-01-02")
	overdue["startDate"] = ""
	createTask(t, s, c, cid, overdue)
	_, reminders, err := s.RunAutomations(t.Context())
	if err == nil {
		t.Fatal("broken company error was swallowed")
	}
	if reminders != 1 {
		t.Fatalf("healthy company starved by earlier failure: reminders=%d err=%v", reminders, err)
	}
}
