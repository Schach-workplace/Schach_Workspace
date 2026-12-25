package platform

import (
	"net/http"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"gorm.io/gorm"
)

// The lock order of communication_access.go: a room write takes the company
// reference before its membership and room locks. Before that it took the
// company only at the foreign key check of its audit row, so a business write
// of the same company (company FOR UPDATE, then every membership) and the room
// write waited for each other: "deadlock detected", answered as 500.

type lockOrderAnswer struct {
	status int
	body   string
}

func lockOrderRequest(t *testing.T, s *Server, method, path string, body map[string]any, c *http.Cookie) lockOrderAnswer {
	st, _, w := req(t, s, method, path, body, c)
	return lockOrderAnswer{st, w.Body.String()}
}

// waitForLockWait returns once a backend of the test database waits for a row
// lock. It fails when the later request ends first: then it took no lock that
// the stopped one holds, and the test proves nothing.
func waitForLockWait(t *testing.T, db *gorm.DB, later <-chan lockOrderAnswer) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		select {
		case got := <-later:
			t.Fatalf("the business write did not wait for the room write: %d %s", got.status, got.body)
		default:
		}
		var n int64
		if e := db.Raw("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock'").Scan(&n).Error; e != nil {
			t.Fatal(e)
		}
		if n > 0 {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("the business write never reached a row lock")
}

// A room write stopped between its membership lock and its audit row, and a
// task change of the same company meanwhile: both answer 200.
func TestRoomWriteAndTaskChangeDoNotDeadlock(t *testing.T) {
	cases := []struct {
		name string
		path func(*guestFixture) string
		body func(*guestFixture) map[string]any
	}{
		{"guest_link", (*guestFixture).linksPath, func(f *guestFixture) map[string]any {
			return map[string]any{"occurrenceId": f.occurrence}
		}},
		{"meeting_start", func(f *guestFixture) string { return f.root + "/meetings/" + f.meeting + "/start" }, func(f *guestFixture) map[string]any {
			return map[string]any{"occurrenceId": f.occurrence, "callKind": "video"}
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newGuestFixture(t)
			if f.s.db.Dialector.Name() != "postgres" {
				t.Skip("native row locks")
			}
			task := createTask(t, f.s, f.ownerC, f.cid, taskBody(f.alice))
			path, body := tc.path(f), tc.body(f)

			// Stop the first audit insert: it is the room write's, because the
			// task change starts only after the barrier is reached.
			entered, release := make(chan struct{}), make(chan struct{})
			var releaseOnce sync.Once
			open := func() { releaseOnce.Do(func() { close(release) }) }
			var stopped atomic.Bool
			if e := f.s.db.Callback().Create().Before("gorm:create").Register("company_order_barrier", func(tx *gorm.DB) {
				if tx.Statement.Schema != nil && tx.Statement.Schema.Name == "Activity" && stopped.CompareAndSwap(false, true) {
					close(entered)
					<-release
				}
			}); e != nil {
				t.Fatal(e)
			}
			defer func() { _ = f.s.db.Callback().Create().Remove("company_order_barrier") }()
			defer open()

			room, business := make(chan lockOrderAnswer, 1), make(chan lockOrderAnswer, 1)
			go func() { room <- lockOrderRequest(t, f.s, "POST", path, body, f.ownerC) }()
			select {
			case <-entered:
			case got := <-room:
				t.Fatalf("the room write ended before its audit row: %d %s", got.status, got.body)
			case <-time.After(5 * time.Second):
				t.Fatal("transaction barrier timed out")
			}
			go func() {
				business <- lockOrderRequest(t, f.s, "PATCH", f.root+"/tasks/"+task, map[string]any{"version": 1, "title": "Changed during a room write"}, f.ownerC)
			}()
			// It waits at the company row (before the fix: at a membership row,
			// with the company row in its hands) until the room write commits,
			// so its answer comes only after the release.
			waitForLockWait(t, f.s.db, business)
			open()

			for name, answer := range map[string]<-chan lockOrderAnswer{"room write": room, "task change": business} {
				select {
				case got := <-answer:
					if got.status != 200 {
						t.Errorf("%s: %d %s", name, got.status, got.body)
					}
				case <-time.After(15 * time.Second):
					t.Errorf("%s did not finish", name)
				}
			}
		})
	}
}

// Guest links and task changes of one company at the same time: no request
// ends in a server error.
func TestRoomWritesAndTaskChangesUnderLoad(t *testing.T) {
	f := newGuestFixture(t)
	if f.s.db.Dialector.Name() != "postgres" {
		t.Skip("native row locks")
	}
	const workers, rounds = 8, 10
	tasks := make([]string, workers)
	for i := 1; i < workers; i += 2 {
		tasks[i] = createTask(t, f.s, f.ownerC, f.cid, taskBody(f.alice))
	}
	var links, changes atomic.Int64
	for round := range rounds {
		versions := make([]int64, workers)
		for i := 1; i < workers; i += 2 {
			var row Task
			if e := f.s.db.First(&row, "company_id=? AND id=?", f.cid, tasks[i]).Error; e != nil {
				t.Fatal(e)
			}
			versions[i] = row.Version
		}
		start := make(chan struct{})
		var wg sync.WaitGroup
		for i := range workers {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				var got lockOrderAnswer
				done := &links
				if i%2 == 0 {
					got = lockOrderRequest(t, f.s, "POST", f.linksPath(), map[string]any{"occurrenceId": f.occurrence}, f.ownerC)
				} else {
					done = &changes
					got = lockOrderRequest(t, f.s, "PATCH", f.root+"/tasks/"+tasks[i], map[string]any{"version": versions[i], "title": "Load " + newID("round")}, f.ownerC)
				}
				if got.status >= 500 {
					t.Errorf("round %d worker %d: %d %s", round, i, got.status, got.body)
				}
				if got.status == 200 {
					done.Add(1)
				}
			}()
		}
		close(start)
		wg.Wait()
		// An occurrence has at most 20 open links: close those of this round.
		if e := f.s.db.Model(&ConnectMeetingGuestLink{}).Where("company_id=? AND occurrence_id=? AND revoked_at IS NULL", f.cid, f.occurrence).Update("revoked_at", time.Now().UTC()).Error; e != nil {
			t.Fatal(e)
		}
	}
	if want := int64(workers / 2 * rounds); links.Load() != want || changes.Load() != want {
		t.Errorf("accepted %d guest links and %d task changes, want %d of each", links.Load(), changes.Load(), want)
	}
}
