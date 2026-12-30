package platform

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"runtime"
	"runtime/metrics"
	"slices"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// TestMeetingPhase3MixedWorkload owns its PostgreSQL fixture. It drives real
// handlers through HTTP recorders without exposing a listening port. Replicas
// execute independently, with a shared test database pool.
func TestMeetingPhase3MixedWorkload(t *testing.T) {
	configured := os.Getenv("TEST_MEETING_MIXED_DURATION")
	if configured == "" || os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("set TEST_MEETING_MIXED_DURATION and a disposable TEST_DATABASE_URL")
	}
	duration, err := time.ParseDuration(configured)
	if err != nil || duration < 10*time.Second || duration > time.Hour {
		t.Fatal("mixed workload duration must be between 10s and 1h")
	}
	replicaCount := 3
	if n := os.Getenv("TEST_MEETING_MIXED_REPLICAS"); n != "" {
		replicaCount, err = strconv.Atoi(n)
		if err != nil || replicaCount < 1 || replicaCount > 3 {
			t.Fatal("mixed workload needs one, two or three replicas")
		}
	}
	cohorts := []int{15, 50, 100, 250, 499}
	if n := os.Getenv("TEST_MEETING_MIXED_SIZE"); n != "" {
		specified, e := strconv.Atoi(n)
		if e != nil || !slices.Contains(cohorts, specified) {
			t.Fatal("mixed workload size must be one of 15, 50, 100, 250, 499")
		}
		cohorts = []int{specified}
	}
	f := newMeetingFixture(t)
	opts := f.s.opts
	if address := os.Getenv("TEST_MEETING_REDIS_ADDR"); address != "" {
		opts.MeetingSharedLimits = true
		opts.Realtime.RedisAddr = address
		opts.ReplayCursorKey = []byte(newID("cursor"))
	}
	type metricGroup struct {
		counts                             map[int]int
		elapsed, queue, transaction, locks []time.Duration
		queries                            int
		queueDepth                         int
	}
	endpointMetrics := map[string]*metricGroup{}
	var mu sync.Mutex
	opts.MetricSink = func(m RequestMetric) {
		mu.Lock()
		defer mu.Unlock()
		g := endpointMetrics[m.Endpoint]
		if g == nil {
			g = &metricGroup{counts: make(map[int]int)}
			endpointMetrics[m.Endpoint] = g
		}
		g.counts[m.Status]++
		g.queries += m.Queries
		g.elapsed = append(g.elapsed, m.Duration)
		if m.GuestQueueDepth != 0 {
			g.queue = append(g.queue, m.GuestQueueWait)
			g.queueDepth = max(g.queueDepth, m.GuestQueueDepth)
		}
		if m.GuestTransaction != 0 {
			g.transaction = append(g.transaction, m.GuestTransaction)
		}
		if m.GuestLockAcquisition != 0 {
			g.locks = append(g.locks, m.GuestLockAcquisition)
		}
	}
	newReplica := func() (*Server, error) { return New(f.s.db, opts) }
	replicas := make([]atomic.Pointer[Server], replicaCount)
	for i := range replicas {
		server, e := newReplica()
		if e != nil {
			t.Fatal(e)
		}
		replicas[i].Store(server)
	}
	get := func(i int) *Server { return replicas[i%replicaCount].Load() }
	const preview = "/api/meeting-guest/preview"
	const redeem = "/api/meeting-guest/redeem"
	const snapshot = "/api/meeting-guest/session"
	batchProof := newID("proof")[6:]
	office := func(i int) string {
		return "2001:db8:" + batchProof[:4] + ":" + batchProof[4:8] + "::" + strconv.FormatInt(int64(i+1), 16)
	}
	ctx := t.Context()
	otherRoom := newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.alice, f.bob}, "group")
	makeMeeting := func(title, room string) *guestFixture {
		item := f.create(f.ownerC, map[string]any{"title": title, "conversationId": room, "localStart": wallIn(5*time.Minute, "UTC"), "durationMinutes": 120, "inviteeIds": []string{f.alice}})
		return &guestFixture{meetingFixture: f, meeting: item["id"].(string), occurrence: occurrencesOf(item)[0]["id"].(string)}
	}
	adminFixture := makeMeeting("Mixed workload controls", otherRoom)
	previewToken, _ := adminFixture.issue(map[string]any{"maxUses": callCapacityMax - 1})
	pool, err := f.s.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	var polls sync.WaitGroup
	workCtx, stop := context.WithCancel(ctx)
	defer stop()
	var pollErrors atomic.Int64
	var snapshots atomic.Int64
	var siteOps atomic.Int64
	var siteErrors atomic.Int64
	p95 := func(values []time.Duration, percentile int) time.Duration {
		if len(values) == 0 {
			return 0
		}
		slices.Sort(values)
		return values[(len(values)*percentile-1)/100]
	}
	type activeGuest struct {
		addr   string
		cookie *http.Cookie
	}
	var guests []activeGuest
	poll := func(all []activeGuest) {
		// Start cohorts during later bursts to exercise a contended application.
		for i, item := range all {
			polls.Go(func() {
				timer := time.NewTimer(6 * time.Second * time.Duration(i) / time.Duration(len(all)))
				defer timer.Stop()
				for round := 0; ; round++ {
					select {
					case <-workCtx.Done():
						return
					case <-timer.C:
						w := phase3Request(workCtx, get(i+round), item.addr, "GET", snapshot, nil, item.cookie)
						if workCtx.Err() == nil {
							snapshots.Add(1)
							if w.Code != 200 {
								pollErrors.Add(1)
							}
						}
						timer.Reset(6 * time.Second)
					}
				}
			})
		}
	}
	var peakLocks, peakInUse int
	polls.Go(func() {
		timer := time.NewTicker(2 * time.Second)
		defer timer.Stop()
		for i := 0; ; i++ {
			select {
			case <-workCtx.Done():
				return
			case <-timer.C:
				w := phase3Request(workCtx, get(i), office(7), "POST", preview, map[string]any{"token": previewToken}, nil)
				if workCtx.Err() == nil && w.Code != 200 {
					siteErrors.Add(1)
				}
				peakInUse = max(peakInUse, pool.Stats().InUse)
				var lockWaiters int
				if err := f.s.db.WithContext(workCtx).Raw("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'").Scan(&lockWaiters).Error; err == nil {
					peakLocks = max(peakLocks, lockWaiters)
				}
				for _, route := range []string{f.root + "/connect/v2/search/meetings?q=Mixed", f.root + "/tasks?limit=20", adminFixture.guestsPath()} {
					w := phase3Request(workCtx, get(i), office(6), "GET", route, nil, f.ownerC)
					if workCtx.Err() == nil {
						siteOps.Add(1)
						if w.Code != 200 {
							siteErrors.Add(1)
						}
					}
				}
			}
		}
	})
	// Abort any workers before leaving an early failed fixture.
	defer func() { stop(); polls.Wait() }()
	for index, size := range cohorts {
		room := newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.alice}, "group")
		item := makeMeeting(fmt.Sprintf("Mixed workload group %d", size), room)
		token, link := item.issue(map[string]any{"maxUses": size})
		address := office(index)
		type result struct {
			first, last  int
			firstElapsed time.Duration
			cookie       *http.Cookie
		}
		var group sync.WaitGroup
		start := make(chan struct{})
		results := make([]result, size)
		cohortGuests := make([]activeGuest, size)
		for i := range size {
			group.Go(func() {
				<-start
				// An interrupted reply can be retried with the same proof.
				// Every worker keeps its own body and never logs its credentials.
				body := map[string]any{"token": token, "displayName": fmt.Sprintf("Synthetic visitor %d", i), "retrySecret": fmt.Sprintf("%s%032x", batchProof, index*500+i+1)}
				begin := time.Now()
				first := phase3Request(ctx, get(i), address, "POST", redeem, body, nil)
				results[i].first, results[i].firstElapsed = first.Code, time.Since(begin)
				last := first
				for attempt := 1; attempt <= 3 && (last.Code == 503 || last.Code == 429); attempt++ {
					wait, parseErr := strconv.Atoi(last.Header().Get("Retry-After"))
					if parseErr != nil || wait > 3 {
						break
					}
					timer := time.NewTimer(time.Duration(max(1, wait))*time.Second + time.Duration(i%100)*time.Millisecond)
					select {
					case <-ctx.Done():
						timer.Stop()
						return
					case <-timer.C:
					}
					last = phase3Request(ctx, get(i+attempt), address, "POST", redeem, body, nil)
				}
				results[i].last = last.Code
				if last.Code == 200 {
					for _, cookie := range last.Result().Cookies() {
						if cookie.Name == guestCookieName {
							results[i].cookie = cookie
						}
					}
				}
			})
		}
		begin := time.Now()
		close(start)
		group.Wait()
		var successfulLatencies []time.Duration
		firstCounts, lastCounts := map[int]int{}, map[int]int{}
		for i, r := range results {
			firstCounts[r.first]++
			lastCounts[r.last]++
			if r.first == 200 {
				successfulLatencies = append(successfulLatencies, r.firstElapsed)
			}
			if r.cookie == nil {
				continue
			}
			cohortGuests[i] = activeGuest{address, r.cookie}
		}
		target := 5 * time.Second
		if size == 250 {
			target = 10 * time.Second
		}
		if size == 499 {
			target = 25 * time.Second
		}
		lat := p95(successfulLatencies, 95)
		t.Logf("replicas=%d arrivals=%d first=%v eventual=%v elapsed=%v first_success_p95=%v target=%v within_target=%t",
			replicaCount, size, firstCounts, lastCounts, time.Since(begin), lat, target, lat < target && firstCounts[200] == size)
		if t.Failed() || lastCounts[200] != size || item.linkUses(link) != size {
			t.Fatalf("cohort %d lost a guest or changed quota", size)
		}
		poll(cohortGuests)
		guests = append(guests, cohortGuests...)
	}

	before := pool.Stats()
	var startMem, endMem runtime.MemStats
	runtime.ReadMemStats(&startMem)
	cpuSample := []metrics.Sample{{Name: "/cpu/classes/user:cpu-seconds"}}
	metrics.Read(cpuSample)
	startCPU := cpuSample[0].Value.Float64()
	begin := time.Now()
	var controlRounds int
	additional := time.NewTicker(10 * time.Second)
	defer additional.Stop()
	restart := time.NewTimer(duration / 2)
	defer restart.Stop()
	finish := time.NewTimer(duration)
	defer finish.Stop()
loop:
	for {
		select {
		case <-finish.C:
			break loop
		case <-restart.C:
			server, e := newReplica()
			if e != nil {
				t.Fatal(e)
			}
			replicas[0].Store(server)
			canceled, cancel := context.WithCancel(ctx)
			cancel()
			_ = phase3Request(canceled, get(0), guests[0].addr, "GET", snapshot, nil, guests[0].cookie)
			if w := phase3Request(ctx, get(0), guests[0].addr, "GET", snapshot, nil, guests[0].cookie); w.Code != 200 {
				t.Fatalf("reconnect after API handler replacement returned %d", w.Code)
			}
		case <-additional.C:
			index := controlRounds
			if index%6 == 0 {
				_ = makeMeeting(fmt.Sprintf("Mixed workload scheduled %d", index), otherRoom)
			}
			token, link := adminFixture.issue(map[string]any{"maxUses": 1})
			s := get(index)
			if w := phase3Request(ctx, s, office(8), "POST", preview, map[string]any{"token": token}, nil); w.Code != 200 {
				t.Fatalf("background preview returned %d", w.Code)
			}
			w := phase3Request(ctx, s, office(8), "POST", redeem, map[string]any{"token": token, "displayName": "Background visitor"}, nil)
			var received struct{ Guest struct{ ID string } }
			if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &received) != nil || received.Guest.ID == "" {
				t.Fatalf("background redemption returned %d", w.Code)
			}
			decision := adminFixture.guestsPath()
			decision = decision[:len(decision)-len("?occurrenceId="+adminFixture.occurrence)] + "/" + received.Guest.ID + "/admit"
			if w := phase3Request(ctx, get(index+1), office(9), "POST", decision, map[string]any{"expectedVersion": 1}, f.ownerC); w.Code != 200 {
				t.Fatalf("background admission returned %d", w.Code)
			}
			if w := phase3Request(ctx, s, office(9), "POST", adminFixture.linksPath()+"/"+link+"/revoke", nil, f.ownerC); w.Code != 200 {
				t.Fatalf("background revoke returned %d", w.Code)
			}
			controlRounds++
		}
	}
	stop()
	polls.Wait()
	after := pool.Stats()
	runtime.ReadMemStats(&endMem)
	metrics.Read(cpuSample)
	t.Logf("replicas=%d elapsed=%v active=%d snapshots=%d snapshot_errors=%d workspace_reads=%d workspace_errors=%d admin_rounds=%d pool_waits=%d pool_wait=%v pool_after=%d pool_in_use=%d sampled_pool_peak=%d sampled_lock_waiters=%d heap_before=%d heap_after=%d allocated=%d go_user_cpu_seconds=%.3f",
		replicaCount, time.Since(begin), len(guests), snapshots.Load(), pollErrors.Load(), siteOps.Load(), siteErrors.Load(), controlRounds,
		after.WaitCount-before.WaitCount, after.WaitDuration-before.WaitDuration, after.OpenConnections, after.InUse, peakInUse, peakLocks, startMem.HeapAlloc, endMem.HeapAlloc, endMem.TotalAlloc-startMem.TotalAlloc, cpuSample[0].Value.Float64()-startCPU)
	paths := make([]string, 0, len(endpointMetrics))
	for path := range endpointMetrics {
		paths = append(paths, path)
	}
	slices.Sort(paths)
	for _, path := range paths {
		g := endpointMetrics[path]
		t.Logf("endpoint=%s statuses=%v SQL=%d p50=%v p95=%v p99=%v queue_p95=%v depth=%d transaction_p95=%v lock_acquisition_p95=%v",
			path, g.counts, g.queries, p95(g.elapsed, 50), p95(g.elapsed, 95), p95(g.elapsed, 99), p95(g.queue, 95), g.queueDepth, p95(g.transaction, 95), p95(g.locks, 95))
	}
	if snapshots.Load() == 0 || pollErrors.Load() != 0 || siteErrors.Load() != 0 || after.InUse != 0 {
		t.Fatal("mixed workload recorded an unexpected result")
	}
}
