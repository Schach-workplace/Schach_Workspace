package platform

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// T015.03 benchmark: in-process fan-out against Redis Streams, with
// PostgreSQL (the event log and outbox) as the recovery source of truth.
// Opt-in: CONNECT_GATEWAY_BENCH=1; Redis scenarios need TEST_REDIS_ADDR and
// PostgreSQL numbers need TEST_DATABASE_URL. Results are recorded in
// docs/connect-2.0/evidence/T015_GATEWAY.md.

type benchLatencies []time.Duration

func (l benchLatencies) summary() string {
	if len(l) == 0 {
		return "n=0"
	}
	sorted := append(benchLatencies(nil), l...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i] < sorted[j] })
	p := func(q float64) time.Duration {
		return sorted[int(q*float64(len(sorted)-1))].Round(10 * time.Microsecond)
	}
	return fmt.Sprintf("n=%d p50=%s p95=%s p99=%s max=%s", len(sorted), p(.5), p(.95), p(.99), sorted[len(sorted)-1].Round(10*time.Microsecond))
}

func TestRealtimeGatewayBenchmark(t *testing.T) {
	if os.Getenv("CONNECT_GATEWAY_BENCH") == "" {
		t.Skip("set CONNECT_GATEWAY_BENCH=1")
	}
	redis := os.Getenv("TEST_REDIS_ADDR")
	database := "sqlite"
	if os.Getenv("TEST_DATABASE_URL") != "" {
		database = "postgres"
	}
	t.Logf("BENCH database=%s redis=%v", database, redis != "")

	t.Run("transport", func(t *testing.T) {
		const burst, paced = 10000, 500
		// In-process: a bounded channel between publisher and dispatcher.
		ch := make(chan time.Time, 4096)
		var got benchLatencies
		done := make(chan struct{})
		go func() {
			for at := range ch {
				got = append(got, time.Since(at))
			}
			close(done)
		}()
		begin := time.Now()
		for i := 0; i < burst; i++ {
			ch <- time.Now()
		}
		for len(ch) > 0 {
			time.Sleep(time.Millisecond)
		}
		elapsed := time.Since(begin)
		for i := 0; i < paced; i++ {
			ch <- time.Now()
			time.Sleep(time.Millisecond)
		}
		close(ch)
		<-done
		t.Logf("BENCH transport inprocess burst=%d %.0f msg/s; paced latency %s", burst, float64(burst)/elapsed.Seconds(), got[burst:].summary())
		if redis == "" {
			return
		}
		// Redis Streams: XADD on one connection, XREAD BLOCK on another.
		stream := newID("bench-stream")
		ctx, cancel := context.WithTimeout(t.Context(), 2*time.Minute)
		defer cancel()
		pub, e := dialRESP(ctx, redis, "", "", 0, time.Second)
		if e != nil {
			t.Fatal(e)
		}
		defer pub.close()
		sub, e := dialRESP(ctx, redis, "", "", 0, time.Second)
		if e != nil {
			t.Fatal(e)
		}
		defer sub.close()
		var latencies benchLatencies
		var mu sync.Mutex
		consumed := make(chan int, 1)
		go func() {
			last, n := "0-0", 0
			for n < burst+paced {
				v, e := sub.do(5*time.Second, "XREAD", "COUNT", "512", "BLOCK", "1000", "STREAMS", stream, last)
				if e != nil {
					break
				}
				now := time.Now().UnixNano()
				for _, entry := range parseXREAD(v) {
					last = entry.id
					at, _ := strconv.ParseInt(entry.fields["t"], 10, 64)
					mu.Lock()
					latencies = append(latencies, time.Duration(now-at))
					mu.Unlock()
					n++
				}
			}
			consumed <- n
		}()
		add := func() {
			if _, e := pub.do(time.Second, "XADD", stream, "MAXLEN", "~", realtimeStreamMaxLen, "*", "c", "company", "r", "room", "t", strconv.FormatInt(time.Now().UnixNano(), 10)); e != nil {
				t.Fatal(e)
			}
		}
		begin = time.Now()
		for i := 0; i < burst; i++ {
			add()
		}
		publishElapsed := time.Since(begin)
		for {
			mu.Lock()
			n := len(latencies)
			mu.Unlock()
			if n >= burst {
				break
			}
			time.Sleep(time.Millisecond)
		}
		endToEnd := time.Since(begin)
		for i := 0; i < paced; i++ {
			add()
			time.Sleep(time.Millisecond)
		}
		if n := <-consumed; n != burst+paced {
			t.Fatalf("consumed %d", n)
		}
		mu.Lock()
		t.Logf("BENCH transport redis burst=%d publish %.0f msg/s, publish+consume %.0f msg/s; burst latency %s; paced latency %s", burst, float64(burst)/publishElapsed.Seconds(), float64(burst)/endToEnd.Seconds(), latencies[:burst].summary(), latencies[burst:].summary())
		mu.Unlock()
		_, _ = pub.do(time.Second, "DEL", stream)
	})

	type scenario struct {
		name   string
		broker string
		cross  bool
		v1     bool
	}
	scenarios := []scenario{{"v1-per-conversation", "", false, true}, {"v2-inprocess-same-replica", realtimeBrokerInProcess, false, false}, {"v2-inprocess-cross-replica", realtimeBrokerInProcess, true, false}}
	if redis != "" {
		scenarios = append(scenarios, scenario{"v2-redis-cross-replica", realtimeBrokerRedis, true, false})
	}
	for _, sc := range scenarios {
		t.Run(sc.name, func(t *testing.T) {
			benchGatewayScenario(t, sc.broker, sc.cross, sc.v1, redis)
		})
	}
}

// benchGatewayScenario connects 150 sockets (3 users, 3 rooms), measures idle
// database statements per second, then send-to-hint latency for 100 messages
// at 10/s followed by a burst of 30 within one second. With the broker it
// also kills the broker connections mid-load and checks PostgreSQL recovery.
func benchGatewayScenario(t *testing.T, broker string, cross, v1 bool, redis string) {
	stream := newID("bench")
	f := realtimeFixture(t, func(o *RealtimeOptions) {
		*o = RealtimeOptions{Broker: broker, RedisStream: stream}
		if broker == realtimeBrokerRedis {
			o.RedisAddr = redis
		}
	})
	target, targetServer := f.s, f.server
	if cross {
		replica, e := New(f.s.db, Options{AllowedOrigins: []string{"http://localhost:5173"}})
		if e != nil {
			t.Fatal(e)
		}
		o := RealtimeOptions{Broker: broker, RedisStream: stream}
		if broker == realtimeBrokerRedis {
			o.RedisAddr = redis
		}
		replica.useRealtime(o)
		targetServer = httptest.NewServer(replica)
		defer targetServer.Close()
		defer replica.DrainRealtime(context.Background())
		target = replica
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Minute)
	defer cancel()
	rooms := []string{
		newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid, f.uid2}, "group"),
		newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid, f.uid2}, "group"),
		newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid, f.uid2}, "group"),
	}
	jars := []*http.Cookie{f.mc.c, f.mc2.c, f.oc.c}
	// arrivals[room#sequence] collects receive times on every socket.
	var mu sync.Mutex
	arrivals := map[string][]time.Time{}
	record := func(room string, sequence int64) {
		mu.Lock()
		key := room + "#" + strconv.FormatInt(sequence, 10)
		arrivals[key] = append(arrivals[key], time.Now())
		mu.Unlock()
	}
	const sockets = 150
	for i := 0; i < sockets; i++ {
		if v1 {
			room := rooms[i%len(rooms)]
			path := "ws" + strings.TrimPrefix(targetServer.URL, "http") + "/api/companies/" + f.cid + "/conversations/" + room + "/stream"
			ws, _, e := websocket.Dial(ctx, path, &websocket.DialOptions{HTTPHeader: http.Header{"Cookie": {jars[i%3].String()}, "Origin": {targetServer.URL}}})
			if e != nil {
				t.Fatal(e)
			}
			defer ws.CloseNow()
			go func() {
				for {
					_, b, e := ws.Read(context.Background())
					if e != nil {
						return
					}
					var hint struct {
						Kind           string
						ConversationID string
						EventSequence  int64
					}
					if json.Unmarshal(b, &hint) == nil && hint.Kind == "changed" {
						record(hint.ConversationID, hint.EventSequence)
					}
				}
			}()
			continue
		}
		c := mustDialV2(t, ctx, targetServer, f.cid, jars[i%3])
		c.send(map[string]any{"type": "subscribe", "inbox": true})
		c.waitFor(isType("subscribed"), 10*time.Second)
		go func() {
			seen := 0
			for {
				select {
				case <-c.closed:
					return
				case <-c.notify:
				case <-time.After(50 * time.Millisecond):
				}
				frames := c.snapshot()
				for _, frame := range frames[seen:] {
					if frame.body["type"] == "hint" {
						mu.Lock()
						key := frame.body["conversationId"].(string) + "#" + strconv.FormatInt(int64(frame.body["eventSequence"].(float64)), 10)
						arrivals[key] = append(arrivals[key], frame.at)
						mu.Unlock()
					}
				}
				seen = len(frames)
			}
		}()
	}
	if broker == realtimeBrokerRedis {
		waitUntil(t, 5*time.Second, func() bool { return target.realtime.broker.consuming() })
	}
	statements := countStatements(f.s.db)
	time.Sleep(time.Second)
	statements.Store(0)
	time.Sleep(3 * time.Second)
	idle := float64(statements.Load()) / 3
	sent := map[string]time.Time{}
	bursty := map[string]bool{}
	next := map[string]int64{}
	send := func(i int, label string) {
		room := rooms[i%len(rooms)]
		begin := time.Now()
		st, _, w := req(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": fmt.Sprintf("%s-%d", label, i), "body": "Benchmark"}, jars[i%2*2])
		if st != 200 {
			t.Fatalf("send %d %s", st, w.Body.String())
		}
		next[room]++
		key := room + "#" + strconv.FormatInt(next[room], 10)
		sent[key], bursty[key] = begin, label == "burst"
	}
	statements.Store(0)
	loadBegin := time.Now()
	for i := 0; i < 100; i++ {
		send(i, "steady")
		time.Sleep(100 * time.Millisecond)
	}
	loadStatements := float64(statements.Load()) / time.Since(loadBegin).Seconds()
	killed := false
	for i := 0; i < 30; i++ {
		if broker == realtimeBrokerRedis && i == 15 {
			admin, e := dialRESP(ctx, redis, "", "", 0, time.Second)
			if e != nil {
				t.Fatal(e)
			}
			_, _ = admin.do(time.Second, "CLIENT", "KILL", "TYPE", "normal", "SKIPME", "yes")
			admin.close()
			killed = true
		}
		send(i, "burst")
		time.Sleep(33 * time.Millisecond)
	}
	// Every v2 socket follows all three rooms through its inbox; a v1 socket follows one.
	perEvent := sockets
	if v1 {
		perEvent = sockets / len(rooms)
	}
	deadline := time.Now().Add(20 * time.Second)
	for {
		mu.Lock()
		complete := true
		for key := range sent {
			if len(arrivals[key]) < perEvent {
				complete = false
				break
			}
		}
		mu.Unlock()
		if complete || time.Now().After(deadline) {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	var steady, burst benchLatencies
	missing, duplicate := 0, 0
	mu.Lock()
	for key, begin := range sent {
		got := arrivals[key]
		if len(got) < perEvent {
			missing += perEvent - len(got)
		}
		if len(got) > perEvent {
			duplicate += len(got) - perEvent
		}
		for _, at := range got {
			if !bursty[key] {
				steady = append(steady, at.Sub(begin))
			} else {
				burst = append(burst, at.Sub(begin))
			}
		}
	}
	mu.Unlock()
	stats := target.RealtimeStats()
	t.Logf("BENCH e2e %s sockets=%d idle_statements_per_s=%.1f load_statements_per_s=%.1f steady(10/s) %s; burst(30/s) %s; missing=%d duplicates=%d brokerKilled=%v fallbacks=%d brokerLagMaxMs=%d queueMax=%d", t.Name(), sockets, idle, loadStatements, steady.summary(), burst.summary(), missing, duplicate, killed, stats.BrokerFallbacks, stats.BrokerLagMaxMs, stats.QueueDepthMax)
	if missing != 0 || duplicate != 0 {
		t.Fatalf("missing %d duplicate %d", missing, duplicate)
	}
}
