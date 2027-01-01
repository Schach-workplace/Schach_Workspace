package platform

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

func TestMeetingPhase2RedemptionRecovery(t *testing.T) {
	f := newGuestFixture(t)
	token, link := f.issue(map[string]any{"maxUses": 1})
	proof := strings.Repeat("a", 64)
	body := map[string]any{"token": token, "displayName": "Recovery Guest", "retrySecret": proof}
	const path = "/api/meeting-guest/redeem"
	// A failure after the guest and quota have been written must still roll back.
	const hook = "test:fail_guest_request"
	callback := f.s.db.Callback().Create()
	if err := callback.Before("gorm:create").Register(hook, func(tx *gorm.DB) {
		if tx.Statement.Table == "connect_meeting_guest_requests" {
			_ = tx.AddError(errors.New("simulated unavailable guest request store"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	status, _, _ := guestReq(t, f.s, "POST", path, body, nil)
	if err := callback.Remove(hook); err != nil {
		t.Fatal(err)
	}
	if status < 500 || f.linkUses(link) != 0 {
		t.Fatalf("rollback returned %d and spent %d uses", status, f.linkUses(link))
	}
	// Discard the entire first response, including Set-Cookie.
	status, first, _ := guestReq(t, f.s, "POST", path, body, nil)
	if status != http.StatusOK {
		t.Fatalf("redemption failed: %d %v", status, first)
	}
	id := f.guestID(first)
	replica, err := New(f.s.db, f.s.opts)
	if err != nil {
		t.Fatal(err)
	}
	verify := func(server *Server, input any, want int) {
		t.Helper()
		got, data, response := guestReq(t, server, "POST", path, input, nil)
		if got != want {
			t.Fatalf("got %d, want %d: %v", got, want, data)
		}
		if want == http.StatusOK {
			if f.guestID(data) != id || len(response.Result().Cookies()) != 1 {
				t.Fatal("recovery did not restore the original identity and cookie")
			}
		} else if len(response.Result().Cookies()) != 0 {
			t.Fatal("refused recovery returned credentials")
		}
	}
	verify(replica, body, 200)
	recovery := map[string]any{"token": token, "retrySecret": proof, "recoverOnly": true}
	verify(replica, recovery, 200)
	verify(replica, map[string]any{"token": token, "retrySecret": strings.Repeat("b", 64), "recoverOnly": true}, 404)
	verify(replica, map[string]any{"token": token, "retrySecret": proof, "displayName": "Changed Guest"}, 409)
	otherToken, otherLink := f.issue(map[string]any{"maxUses": 1})
	verify(replica, map[string]any{"token": otherToken, "retrySecret": proof, "recoverOnly": true}, 404)
	if f.linkUses(link) != 1 || f.linkUses(otherLink) != 0 {
		t.Fatal("retries changed link quota")
	}
	financeOK(t, f.s, "POST", f.linksPath()+"/"+link+"/revoke", map[string]any{}, f.ownerC)
	verify(replica, recovery, 404)
}

func TestMeetingPhase2ConcurrentRedemptionReplicas(t *testing.T) {
	f := newGuestFixture(t)
	servers := []*Server{f.s}
	for range 2 {
		server, err := New(f.s.db, f.s.opts)
		if err != nil {
			t.Fatal(err)
		}
		servers = append(servers, server)
	}
	for nodes := 1; nodes <= len(servers); nodes++ {
		token, link := f.issue(map[string]any{"maxUses": 1})
		body := map[string]any{"token": token, "displayName": "Simultaneous Guest", "retrySecret": strings.Repeat("c", 64)}
		type result struct {
			status int
			body   map[string]any
		}
		results := make(chan result, 6)
		start := make(chan struct{})
		for i := range cap(results) {
			go func(server *Server) {
				<-start
				status, data, _ := guestReq(t, server, "POST", "/api/meeting-guest/redeem", body, nil)
				results <- result{status, data}
			}(servers[i%nodes])
		}
		close(start)
		var id string
		for range cap(results) {
			r := <-results
			if r.status != 200 {
				t.Errorf("%d replicas returned %d %v", nodes, r.status, r.body)
				continue
			}
			if got := f.guestID(r.body); id == "" {
				id = got
			} else if id != got {
				t.Errorf("%d replicas returned different guests", nodes)
			}
		}
		if f.linkUses(link) != 1 {
			t.Fatalf("%d replicas consumed the wrong quota", nodes)
		}
	}
}

func TestMeetingPhase2LocalEntryLimits(t *testing.T) {
	const office = "192.0.2.10"
	const other = "192.0.2.11"
	server := func() *Server {
		return &Server{guestEntryGate: newCallJoinGate(), guestEntryQueue: make(chan struct{}, callCapacityMax+callTotalSlots), guestRedeems: newAttemptLimiter(30)}
	}
	one, two, three := server(), server(), server()
	hold := func(s *Server, address string) func() {
		t.Helper()
		request := httptest.NewRequest(http.MethodPost, "/api/meeting-guest/redeem", nil)
		release, err := s.enterGuestEntry(httptest.NewRecorder(), request, address)
		if err != nil {
			t.Fatal(err)
		}
		return release
	}
	for range callRoomSlots {
		defer hold(one, office)()
	}
	defer hold(one, other)()
	defer hold(two, office)()
	defer hold(three, office)()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		request := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/meeting-guest/redeem", nil)
		release, err := one.enterGuestEntry(httptest.NewRecorder(), request, office)
		if release != nil {
			release()
		}
		done <- err
	}()
	deadline := time.Now().Add(time.Second)
	for len(one.guestEntryQueue) == callRoomSlots+1 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) || len(one.guestEntryQueue) != callRoomSlots+1 {
		t.Fatalf("cancelled queue slot leaked or returned the wrong error: %v", err)
	}
	for range 30 {
		if !one.guestRedeems.take(office) {
			t.Fatal("office budget expired early")
		}
	}
	if one.guestRedeems.take(office) || !two.guestRedeems.take(office) || !three.guestRedeems.take(office) || !server().guestRedeems.take(office) {
		t.Fatal("replica and restart budgets were not independent")
	}
}

func TestMeetingPhase2LinkHistory(t *testing.T) {
	for _, count := range []int{200, 500, 1000} {
		t.Run(fmt.Sprint(count), func(t *testing.T) {
			f := newGuestFixture(t)
			_, active := f.issue(nil)
			token, pinned := f.issue(map[string]any{"maxUses": 1})
			f.redeem(token, "Waiting Guest")
			var template ConnectMeetingGuestLink
			if err := f.s.db.First(&template, "id=?", active).Error; err != nil {
				t.Fatal(err)
			}
			rows := make([]ConnectMeetingGuestLink, count)
			for i := range rows {
				row := template
				row.ID = fmt.Sprintf("mgl_history_%05d", i)
				row.TokenHash = meetingGuestHash("fixture", row.ID)
				row.UseCount = row.MaxUses
				row.CreatedAt = template.CreatedAt.Truncate(time.Second).Add(-time.Hour)
				rows[i] = row
			}
			if err := f.s.db.CreateInBatches(&rows, 25).Error; err != nil {
				t.Fatal(err)
			}
			if count == 1000 && f.s.db.Dialector.Name() == "postgres" && os.Getenv("TEST_MEETING_EXPLAIN") == "1" {
				var plan []string
				if err := f.s.db.Exec("ANALYZE connect_meeting_guest_links").Error; err != nil {
					t.Fatal(err)
				}
				if err := f.s.db.Raw("EXPLAIN (ANALYZE, BUFFERS) SELECT id FROM connect_meeting_guest_links WHERE company_id=? AND meeting_id=? AND occurrence_id=? AND (created_at<? OR (created_at=? AND id>?)) ORDER BY created_at DESC,id LIMIT 201", f.cid, f.meeting, f.occurrence, rows[0].CreatedAt, rows[0].CreatedAt, rows[199].ID).Scan(&plan).Error; err != nil {
					t.Fatal(err)
				}
				for _, line := range plan {
					t.Log(line)
				}
			}
			path := f.linksPath() + "?occurrenceId=" + f.occurrence
			cursor := ""
			seen := map[string]bool{}
			i := 0
			for round := 0; ; round++ {
				url := path
				if cursor != "" {
					url += "&historyCursor=" + cursor
				}
				page := financeOK(t, f.s, "GET", url, nil, f.ownerC)
				links := asList(page["links"])
				if round == 0 && (len(links) < 2 || links[0].(map[string]any)["id"] != active || links[1].(map[string]any)["id"] != pinned) {
					t.Fatal("current links were not pinned")
				}
				for _, raw := range links {
					link := raw.(map[string]any)
					id := link["id"].(string)
					if seen[id] || link["token"] != nil || link["url"] != nil {
						t.Fatal("duplicate link or exposed credentials", id)
					}
					seen[id] = true
					if id != active && id != pinned {
						if i >= len(rows) || id != rows[i].ID {
							t.Fatalf("history at %d is %s", i, id)
						}
						i++
					}
				}
				cursor, _ = page["nextHistoryCursor"].(string)
				if cursor == "" {
					break
				}
				if round > count/200 {
					t.Fatal("history did not terminate")
				}
			}
			if len(seen) != count+2 {
				t.Fatalf("listed %d of %d links", len(seen), count+2)
			}
			if got, _, _ := req(t, f.s, "GET", path+"&historyCursor=mgl_unknown", nil, f.ownerC); got != 422 {
				t.Fatalf("out-of-scope cursor gave %d", got)
			}
		})
	}
}
