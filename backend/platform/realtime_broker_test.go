package platform

import (
	"bufio"
	"context"
	"fmt"
	"net"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
	"time"
)

// Connect 2.0 T015.03/.04: optional Redis Streams broker, lag metrics and the
// fail-safe fallback to in-process fan-out.

func closedTCPAddress(t *testing.T) string {
	t.Helper()
	l, e := net.Listen("tcp", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	address := l.Addr().String()
	_ = l.Close()
	return address
}

// An unreachable broker never stops hints: the gateway falls back to
// in-process fan-out with PostgreSQL (the event log) as the source of truth.
func TestRealtimeBrokerUnavailableFailsSafeToInProcess(t *testing.T) {
	f := realtimeFixture(t, func(o *RealtimeOptions) {
		o.Broker, o.RedisAddr, o.SafetyInterval = realtimeBrokerRedis, closedTCPAddress(t), 5*time.Second
	})
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "group")
	c := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	c.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	c.waitFor(isRoomType("ready", room), 3*time.Second)
	sendMessage(t, f.s, f.oc.c, f.cid, room, "broker-down-1", "One")
	sendMessage(t, f.s, f.oc.c, f.cid, room, "broker-down-2", "Two")
	// Well inside the 5 s safety sweep: the fallback polls at the in-process rate.
	c.waitFor(isHint(room, 2), 2*time.Second)
	stats := f.s.RealtimeStats()
	if stats.Broker != realtimeBrokerInProcess || stats.BrokerFallbacks < 1 || stats.BrokerErrors < 1 {
		t.Fatalf("fallback not recorded: %+v", stats)
	}
}

func TestRealtimeGatewayAdminSwitchesBrokerAtRuntime(t *testing.T) {
	f := realtimeFixture(t, nil)
	if st, _, _ := req(t, f.s, "GET", "/api/platform/realtime-gateway", nil, f.mc.c); st != 403 {
		t.Fatalf("non-admin read %d", st)
	}
	if st, _, _ := req(t, f.s, "PUT", "/api/platform/realtime-gateway", map[string]any{"broker": "inprocess"}, f.mc.c); st != 403 {
		t.Fatalf("non-admin switch %d", st)
	}
	st, body, _ := req(t, f.s, "GET", "/api/platform/realtime-gateway", nil, f.oc.c)
	if st != 200 || body["broker"] != "inprocess" || body["brokerConfigured"] != false {
		t.Fatalf("stats %d %v", st, body)
	}
	for _, key := range []string{"connections", "subscriptions", "queueLimit", "queueDepthMax", "overflows", "slowDisconnects", "brokerLagMs", "brokerLagMaxMs", "brokerPublished", "brokerConsumed", "brokerFallbacks"} {
		if _, ok := body[key]; !ok {
			t.Fatalf("stats lack %s: %v", key, body)
		}
	}
	if st, _, _ := req(t, f.s, "PUT", "/api/platform/realtime-gateway", map[string]any{"broker": "nats"}, f.oc.c); st != 422 {
		t.Fatalf("unknown broker %d", st)
	}
	// Redis cannot be selected when it was not configured at startup.
	if st, _, _ := req(t, f.s, "PUT", "/api/platform/realtime-gateway", map[string]any{"broker": "redis"}, f.oc.c); st != 409 {
		t.Fatalf("unconfigured redis %d", st)
	}
	// A configured but unreachable broker is refused and the gateway stays
	// in-process (fail safe).
	f.s.useRealtime(RealtimeOptions{RedisAddr: closedTCPAddress(t), PollInterval: 50 * time.Millisecond})
	if st, _, _ := req(t, f.s, "PUT", "/api/platform/realtime-gateway", map[string]any{"broker": "redis"}, f.oc.c); st != 503 {
		t.Fatalf("unreachable redis %d", st)
	}
	if f.s.RealtimeStats().Broker != realtimeBrokerInProcess {
		t.Fatal("unreachable broker selected")
	}
	if st, body, _ := req(t, f.s, "PUT", "/api/platform/realtime-gateway", map[string]any{"broker": "inprocess"}, f.oc.c); st != 200 || body["broker"] != "inprocess" {
		t.Fatalf("switch to in-process %d %v", st, body)
	}
}

func TestConfigureRealtimeFromEnvironment(t *testing.T) {
	for _, tc := range []struct {
		broker, url, v2 string
		ok              bool
	}{
		{"", "", "", true},
		{"inprocess", "", "false", true},
		{"redis", "redis://:secret@cache.internal:6380/2", "", true},
		{"redis", "", "", false},
		{"redis", "rediss://cache.internal:6380", "", false},
		{"redis", "http://cache.internal", "", false},
		{"nats", "", "", false},
		{"", "", "maybe", false},
	} {
		t.Setenv("CONNECT_REALTIME_BROKER", tc.broker)
		t.Setenv("CONNECT_REDIS_URL", tc.url)
		t.Setenv("CONNECT_GATEWAY_V2", tc.v2)
		options := Options{}
		e := ConfigureCommunication(&options)
		if (e == nil) != tc.ok {
			t.Fatalf("%+v: %v", tc, e)
		}
		if !tc.ok {
			continue
		}
		if tc.broker == "redis" && (options.Realtime.RedisAddr != "cache.internal:6380" || options.Realtime.RedisPassword != "secret" || options.Realtime.RedisDB != 2 || options.Realtime.Broker != realtimeBrokerRedis) {
			t.Fatalf("redis options %+v", options.Realtime)
		}
		if tc.broker == "" && options.Realtime.Broker != "" {
			t.Fatalf("default must stay in-process: %+v", options.Realtime)
		}
		if options.Realtime.Disabled != (tc.v2 == "false") {
			t.Fatalf("v2 flag %+v", options.Realtime)
		}
	}
}

// The RESP client parses every reply type the gateway uses, against a scripted
// server, so the optional broker needs no third-party client library.
func TestRESPClientParsesReplies(t *testing.T) {
	l, e := net.Listen("tcp", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	defer l.Close()
	replies := []string{
		"+PONG\r\n",
		":42\r\n",
		"$5\r\nhello\r\n",
		"$-1\r\n",
		"*-1\r\n",
		"-ERR wrong\r\n",
		"*1\r\n*2\r\n$6\r\nstream\r\n*1\r\n*2\r\n$3\r\n1-0\r\n*4\r\n$1\r\nc\r\n$2\r\nc1\r\n$1\r\nr\r\n$2\r\nr1\r\n",
	}
	commands := make(chan []string, len(replies))
	go func() {
		conn, e := l.Accept()
		if e != nil {
			return
		}
		defer conn.Close()
		r := bufio.NewReader(conn)
		for _, reply := range replies {
			v, e := readRESP(r)
			if e != nil {
				return
			}
			args := []string{}
			for _, a := range v.([]any) {
				args = append(args, a.(string))
			}
			commands <- args
			_, _ = conn.Write([]byte(reply))
		}
	}()
	c, e := dialRESP(context.Background(), l.Addr().String(), "", 0, time.Second)
	if e != nil {
		t.Fatal(e)
	}
	defer c.close()
	check := func(want string, args ...string) any {
		t.Helper()
		v, e := c.do(time.Second, args...)
		if got := <-commands; strings.Join(got, " ") != strings.Join(args, " ") {
			t.Fatalf("sent %v", got)
		}
		if got := fmt.Sprintf("%v %v", v, e); got != want {
			t.Fatalf("%v: got %q", args, got)
		}
		return v
	}
	check("PONG <nil>", "PING")
	check("42 <nil>", "XLEN", "s")
	check("hello <nil>", "GET", "k")
	check("<nil> <nil>", "GET", "missing")
	check("<nil> <nil>", "XREAD", "BLOCK", "1", "STREAMS", "s", "$")
	check("<nil> redis: ERR wrong", "BAD")
	v := check("[[stream [[1-0 [c c1 r r1]]]]] <nil>", "XREAD", "COUNT", "1", "STREAMS", "s", "0")
	entries := parseXREAD(v)
	if len(entries) != 1 || entries[0].id != "1-0" || entries[0].fields["c"] != "c1" || entries[0].fields["r"] != "r1" {
		t.Fatalf("entries %+v", entries)
	}
}

// QA-015-02 with the broker: two replicas consume one Redis stream. Killing
// the broker connections mid-send loses no committed event: both replicas fall
// back to in-process fan-out and PostgreSQL replay delivers each event once.
// Needs TEST_REDIS_ADDR (a disposable Redis).
func TestRealtimeRedisCrossReplicaFanoutAndBrokerKill(t *testing.T) {
	address := os.Getenv("TEST_REDIS_ADDR")
	if address == "" {
		t.Skip("needs TEST_REDIS_ADDR")
	}
	stream := newID("t015-stream")
	options := func(o *RealtimeOptions) {
		o.Broker, o.RedisAddr, o.RedisStream, o.SafetyInterval = realtimeBrokerRedis, address, stream, 5*time.Second
	}
	f := realtimeFixture(t, options)
	replica, e := New(f.s.db, Options{AllowedOrigins: []string{"http://localhost:5173"}})
	if e != nil {
		t.Fatal(e)
	}
	o := RealtimeOptions{PollInterval: 50 * time.Millisecond, RevalidateInterval: 100 * time.Millisecond}
	options(&o)
	replica.useRealtime(o)
	second := httptest.NewServer(replica)
	defer second.Close()
	defer replica.DrainRealtime(context.Background())
	ctx, cancel := context.WithTimeout(t.Context(), 40*time.Second)
	defer cancel()
	room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid, f.uid2}, "group")
	onA := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	onB := mustDialV2(t, ctx, second, f.cid, f.mc2.c)
	for _, c := range []*v2Client{onA, onB} {
		c.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
		c.waitFor(isRoomType("ready", room), 3*time.Second)
	}
	// The broker consumer starts with the first socket; let it reach XREAD.
	waitUntil(t, 3*time.Second, func() bool { return f.s.realtime.broker.consuming() && replica.realtime.broker.consuming() })
	for i := 1; i <= 5; i++ {
		begin := time.Now()
		sendMessage(t, f.s, f.oc.c, f.cid, room, fmt.Sprintf("redis-%d", i), "Via broker")
		hint := onB.waitFor(isHint(room, int64(i)), 2*time.Second)
		t.Logf("cross-replica hint via redis %d: %s", i, hint.at.Sub(begin))
	}
	a, b := f.s.RealtimeStats(), replica.RealtimeStats()
	if a.Broker != realtimeBrokerRedis || b.Broker != realtimeBrokerRedis || a.BrokerPublished < 5 || b.BrokerConsumed < 5 || b.BrokerLagMaxMs < 0 {
		t.Fatalf("broker path not used: A %+v B %+v", a, b)
	}
	// Kill every broker client connection while sends continue.
	admin, e := dialRESP(ctx, address, "", 0, time.Second)
	if e != nil {
		t.Fatal(e)
	}
	defer admin.close()
	done := make(chan struct{})
	go func() {
		defer close(done)
		for i := 6; i <= 15; i++ {
			sendMessage(t, f.s, f.oc.c, f.cid, room, fmt.Sprintf("redis-%d", i), "During kill")
			time.Sleep(20 * time.Millisecond)
		}
	}()
	time.Sleep(50 * time.Millisecond)
	if _, e := admin.do(time.Second, "CLIENT", "KILL", "TYPE", "normal", "SKIPME", "yes"); e != nil {
		t.Fatal(e)
	}
	<-done
	for _, c := range []*v2Client{onA, onB} {
		c.waitFor(isHint(room, 15), 3*time.Second)
		seen := map[float64]int{}
		for _, h := range c.hints(room) {
			seen[h.body["eventSequence"].(float64)]++
		}
		keys := []float64{}
		for k, n := range seen {
			keys = append(keys, k)
			if n != 1 {
				t.Fatalf("event %v hinted %d times", k, n)
			}
		}
		sort.Float64s(keys)
		if len(keys) != 15 {
			t.Fatalf("events hinted %v", keys)
		}
	}
	a, b = f.s.RealtimeStats(), replica.RealtimeStats()
	if a.BrokerFallbacks < 1 || b.BrokerFallbacks < 1 || a.Broker != realtimeBrokerInProcess || b.Broker != realtimeBrokerInProcess {
		t.Fatalf("broker kill did not fail safe: A %+v B %+v", a, b)
	}
}

// The v2 frame types are registered once per language and kept in step.
func TestRealtimeFrameTypesMatchSharedRegistry(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "shared", "communication", "events.ts"))
	if err != nil {
		t.Fatal(err)
	}
	block := regexp.MustCompile(`(?s)REALTIME_V2_FRAME_TYPES = \[(.*?)\] as const`).FindSubmatch(raw)
	if block == nil {
		t.Fatal("REALTIME_V2_FRAME_TYPES not found in shared registry")
	}
	shared := []string{}
	for _, m := range regexp.MustCompile(`"([a-z_]+)"`).FindAllSubmatch(block[1], -1) {
		shared = append(shared, string(m[1]))
	}
	version := regexp.MustCompile(`REALTIME_PROTOCOL_VERSION = (\d+)`).FindSubmatch(raw)
	if version == nil || string(version[1]) != fmt.Sprint(realtimeProtocolVersion) {
		t.Fatalf("protocol version drift %q", version)
	}
	goTypes := append([]string(nil), realtimeV2FrameTypes...)
	sort.Strings(shared)
	sort.Strings(goTypes)
	if strings.Join(shared, ",") != strings.Join(goTypes, ",") {
		t.Fatalf("frame types drift\nshared: %v\ngo:     %v", shared, goTypes)
	}
}
