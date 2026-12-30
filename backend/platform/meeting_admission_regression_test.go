package platform

import (
	"fmt"
	"net/http"
	"os"
	"runtime"
	"sort"
	"sync"
	"testing"
	"time"
)

func TestMeetingEntrySharedAddressBurst(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("PostgreSQL contention test")
	}
	for _, size := range []int{10, 15, 25, 50, 100, 250, 499} {
		t.Run(fmt.Sprint(size), func(t *testing.T) {
			f := newGuestFixture(t)
			token, link := f.issue(map[string]any{"maxUses": size})
			var mu sync.Mutex
			metrics := []RequestMetric{}
			f.s.opts.MetricSink = func(sample RequestMetric) {
				mu.Lock()
				defer mu.Unlock()
				metrics = append(metrics, sample)
			}
			pool, err := f.s.db.DB()
			if err != nil {
				t.Fatal(err)
			}
			burst := func(name string, call func(int) int) {
				before := pool.Stats()
				var memoryBefore runtime.MemStats
				runtime.ReadMemStats(&memoryBefore)
				metrics = nil
				start := make(chan struct{})
				status := make(chan int, size)
				for i := range size {
					go func() {
						<-start
						status <- call(i)
					}()
				}
				at := time.Now()
				close(start)
				results := map[int]int{}
				for range size {
					results[<-status]++
				}
				elapsed := time.Since(at)
				sort.Slice(metrics, func(i, j int) bool { return metrics[i].Duration < metrics[j].Duration })
				queries := 0
				var queryTime time.Duration
				for _, metric := range metrics {
					queries += metric.Queries
					queryTime += metric.QueryDuration
				}
				if len(metrics) != size {
					t.Fatalf("got %d request measurements for %d requests", len(metrics), size)
				}
				after := pool.Stats()
				var memoryAfter runtime.MemStats
				runtime.ReadMemStats(&memoryAfter)
				percentile := func(p int) time.Duration { return metrics[(size*p-1)/100].Duration }
				t.Logf("%s %d requests took %v: %v, p50 %v, p95 %v, p99 %v, SQL queries %d, SQL elapsed sum %v, pool waits %d (%v), open %d, allocated bytes %d",
					name, size, elapsed, results, percentile(50), percentile(95), percentile(99), queries, queryTime,
					after.WaitCount-before.WaitCount, after.WaitDuration-before.WaitDuration, after.OpenConnections, memoryAfter.TotalAlloc-memoryBefore.TotalAlloc)
				if results[http.StatusOK] != size {
					t.Fatalf("%s did not admit all %d valid requests", name, size)
				}
			}
			burst("preview", func(_ int) int {
				status, _, _ := f.preview(token)
				return status
			})
			if uses := f.linkUses(link); uses != 0 {
				t.Fatalf("preview spent %d uses", uses)
			}
			cookies := make([]*http.Cookie, size)
			burst("redeem", func(i int) int {
				status, _, cookie := f.enter(token, map[string]any{"displayName": fmt.Sprintf("Guest %03d", i), "retrySecret": fmt.Sprintf("%064x", i+1)}, nil)
				cookies[i] = cookie
				return status
			})
			burst("session", func(i int) int {
				status, _, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, cookies[i])
				return status
			})
			if uses := f.linkUses(link); uses != size {
				t.Fatalf("%d uses, want %d", uses, size)
			}
			rows := financeOK(t, f.s, "GET", f.guestsPath(), nil, f.ownerC)
			if n := len(asList(rows["guests"])); n != size {
				t.Fatalf("host saw %d requests, want %d", n, size)
			}
			// Every size still enforces the issued limit after the burst.
			if status, data, _ := f.enter(token, nil, nil); status != http.StatusNotFound || errorCode(data) != "invite_unavailable" {
				t.Fatalf("exhausted link response %d %v", status, data)
			}
		})
	}
}

func TestMeetingModerationKeepsCohostWithLongHistory(t *testing.T) {
	f := newModerationFixture(t)
	f.join(f.aliceC)
	f.must(f.ownerC, "promote_cohost", member(f.alice))
	old := time.Now().UTC().Add(-3 * time.Minute)
	rows := make([]ConnectMeetingParticipant, 500)
	for i := range rows {
		rows[i] = ConnectMeetingParticipant{
			OccurrenceID: f.occurrence, PrincipalID: fmt.Sprintf("mgst_%032d", i), CompanyID: f.cid,
			MeetingID: f.meeting, ConversationID: f.room, PrincipalKind: principalGuest,
			Role: meetingRoleParticipant, CallID: f.call, JoinedAt: &old, InCallAt: &old, Version: 1, UpdatedAt: old,
		}
	}
	if e := f.s.db.CreateInBatches(&rows, 25).Error; e != nil {
		t.Fatal(e)
	}
	state := meOf(f.state(f.aliceC))
	if state["role"] != meetingRoleCohost || state["canModerate"] != true {
		t.Fatal("co-host disappeared from current moderation state", state)
	}
	view := f.lobbyView(f.aliceC)["lobby"].(map[string]any)
	if view["canManage"] != true || view["canShareGuestLinks"] != false {
		t.Fatal("co-host needs decision rights only", view)
	}
}

func TestMeetingGuestLinkLifecycleRegression(t *testing.T) {
	f := newGuestFixture(t)
	policy := defaultCompanyPolicy(f.cid)
	policy.GuestLinkMaxMinutes, policy.Version = policyInt(60), 1
	if err := f.s.db.Create(&policy).Error; err != nil {
		t.Fatal(err)
	}
	for range maxGuestLinksPerOccurrence {
		f.issue(nil)
	}
	if err := f.s.db.Model(&ConnectMeetingGuestLink{}).Where("occurrence_id=?", f.occurrence).
		Update("created_at", time.Now().UTC().Add(-61*time.Minute)).Error; err != nil {
		t.Fatal(err)
	}
	_, active := f.issue(map[string]any{"label": fmt.Sprintf("%080d", 1)})
	var newer ConnectMeetingGuestLink
	if err := f.s.db.First(&newer, "id=?", active).Error; err != nil {
		t.Fatal(err)
	}
	history := make([]ConnectMeetingGuestLink, 200)
	for i := range history {
		row := newer
		row.ID = newID("mgl")
		row.TokenHash = meetingGuestHash("fixture", row.ID)
		row.UseCount = row.MaxUses
		row.CreatedAt = newer.CreatedAt.Add(time.Duration(i+1) * time.Second)
		history[i] = row
	}
	if err := f.s.db.CreateInBatches(&history, 25).Error; err != nil {
		t.Fatal(err)
	}
	list := financeOK(t, f.s, "GET", f.linksPath()+"?occurrenceId="+f.occurrence, nil, f.ownerC)
	first := asList(list["links"])[0].(map[string]any)
	if first["id"] != active || first["state"] != "active" {
		t.Fatal("active link fell behind exhausted links", first)
	}
	start := time.Now().UTC().Add(48 * time.Hour)
	if err := f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).
		Updates(map[string]any{"start_at": start, "end_at": start.Add(time.Hour)}).Error; err != nil {
		t.Fatal(err)
	}
	st, body, _ := req(t, f.s, "POST", f.linksPath(), map[string]any{"occurrenceId": f.occurrence}, f.ownerC)
	if st != 422 || errorCode(body) != "guest_link_expires_before_open" {
		t.Fatalf("unusable expiry issued: %d %v", st, body)
	}
}
