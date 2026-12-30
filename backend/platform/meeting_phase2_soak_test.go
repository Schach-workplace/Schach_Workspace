package platform

import (
	"fmt"
	"net/http"
	"os"
	"runtime"
	"slices"
	"sync"
	"testing"
	"time"
)

// Opt in only against a disposable PostgreSQL instance. These two windows
// exercise the HTTP session handler at the old and new foreground cadences.
func TestMeetingPhase2SessionSoak(t *testing.T) {
	configured := os.Getenv("TEST_MEETING_SOAK_WINDOW")
	if configured == "" || os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("set TEST_MEETING_SOAK_WINDOW and a disposable TEST_DATABASE_URL")
	}
	window, err := time.ParseDuration(configured)
	if err != nil || window < 18*time.Second || window > 30*time.Minute {
		t.Fatal("TEST_MEETING_SOAK_WINDOW must be between 18s and 30m")
	}
	for _, size := range []int{15, 50, 100, 250, 499} {
		t.Run(fmt.Sprint(size), func(t *testing.T) {
			t.Parallel()
			f := newGuestFixture(t)
			token, id := f.issue(map[string]any{"maxUses": size})
			cookies := make([]*http.Cookie, size)
			// The sustained-read run measures established sessions. Create them
			// in waves so admission backpressure is measured by the burst test.
			for start := 0; start < size; start += 20 {
				var accepted sync.WaitGroup
				for i := start; i < min(size, start+20); i++ {
					accepted.Go(func() {
						st, body, cookie := f.enter(token, map[string]any{"displayName": fmt.Sprintf("Soak Guest %03d", i)}, nil)
						if st != http.StatusOK || cookie == nil {
							t.Errorf("setup %d failed: %d %v", i, st, body)
							return
						}
						cookies[i] = cookie
					})
				}
				accepted.Wait()
			}
			if t.Failed() || f.linkUses(id) != size {
				t.Fatal("missing soak fixture guests")
			}
			pool, err := f.s.db.DB()
			if err != nil {
				t.Fatal(err)
			}
			for _, interval := range []time.Duration{3 * time.Second, 6 * time.Second} {
				var mu sync.Mutex
				var latencies []time.Duration
				var queries, failures int
				var sqlElapsed time.Duration
				f.s.opts.MetricSink = func(metric RequestMetric) {
					mu.Lock()
					defer mu.Unlock()
					latencies = append(latencies, metric.Duration)
					queries += metric.Queries
					sqlElapsed += metric.QueryDuration
					if metric.Status != http.StatusOK {
						failures++
					}
				}
				poolBefore := pool.Stats()
				var memoryBefore, memoryAfter runtime.MemStats
				runtime.ReadMemStats(&memoryBefore)
				start := time.Now()
				deadline := start.Add(window)
				var reads sync.WaitGroup
				reads.Add(size)
				for i, cookie := range cookies {
					go func() {
						defer reads.Done()
						at := start.Add(interval * time.Duration(i) / time.Duration(size))
						for at.Before(deadline) {
							time.Sleep(time.Until(at))
							if time.Now().After(deadline) {
								break
							}
							guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, cookie)
							at = at.Add(interval)
							// Avoid a catch-up burst if a snapshot ran late.
							if now := time.Now(); at.Before(now) {
								at = now.Add(interval)
							}
						}
					}()
				}
				reads.Wait()
				duration := time.Since(start)
				poolAfter := pool.Stats()
				runtime.ReadMemStats(&memoryAfter)
				slices.Sort(latencies)
				if len(latencies) == 0 || failures != 0 {
					t.Fatalf("%v polls: requests=%d failures=%d", interval, len(latencies), failures)
				}
				percentile := func(p int) time.Duration { return latencies[(len(latencies)*p-1)/100] }
				t.Logf("size=%d interval=%v elapsed=%v requests=%d rate=%.2f/s errors=%d p50=%v p95=%v p99=%v SQL=%d sqlElapsed=%v poolWaits=%d poolWait=%v connections=%d heapStart=%d heapEnd=%d",
					size, interval, duration, len(latencies), float64(len(latencies))/duration.Seconds(), failures,
					percentile(50), percentile(95), percentile(99), queries, sqlElapsed, poolAfter.WaitCount-poolBefore.WaitCount,
					poolAfter.WaitDuration-poolBefore.WaitDuration, poolAfter.OpenConnections, memoryBefore.HeapAlloc, memoryAfter.HeapAlloc)
			}
		})
	}
}
