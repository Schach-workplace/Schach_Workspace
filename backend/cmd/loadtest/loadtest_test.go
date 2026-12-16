package main

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestPercentileNearestRank(t *testing.T) {
	s := make([]float64, 100)
	for i := range s {
		s[i] = float64(i + 1)
	}
	for p, want := range map[float64]float64{50: 50, 95: 95, 99: 99, 100: 100, 1: 1} {
		if got := percentile(s, p); got != want {
			t.Fatalf("p%v = %v, want %v", p, got, want)
		}
	}
	if percentile(nil, 95) != 0 || percentile([]float64{7}, 99) != 7 {
		t.Fatal("empty and single-sample edges")
	}
}

func TestRecorderSummaryAndErrorRate(t *testing.T) {
	r := NewRecorder()
	for i := 1; i <= 9; i++ {
		r.Observe(time.Duration(i) * 10 * time.Millisecond)
	}
	r.Fail("http_500")
	s := r.Summarize()
	if s.Count != 9 || s.Errors != 1 || s.ErrorRate != 0.1 || s.P50Ms != 50 || s.MaxMs != 90 || s.Causes["http_500"] != 1 {
		t.Fatalf("summary %+v", s)
	}
}

func TestEvaluateAgainstTargets(t *testing.T) {
	slo := Targets["send_commit"]
	if slo.P95MaxMs != 300 || slo.P99MaxMs != 1000 {
		t.Fatalf("send commit target must be p95 300 ms / p99 1 s, got %+v", slo)
	}
	if Targets["visibility"].P95MaxMs != 1000 || Targets["visibility"].P99MaxMs != 3000 || Targets["reconnect_catchup"].P95MaxMs != 5000 ||
		Targets["search"].P95MaxMs != 750 || Targets["notification_fanout"].P95MaxMs != 1000 || Targets["recovery"].P95MaxMs != 10000 {
		t.Fatal("targets drifted from 04_DELIVERY_AND_GATES.md")
	}
	if !Evaluate(slo, Summary{Count: 10, P95Ms: 299, P99Ms: 999}).Met {
		t.Fatal("within target must pass")
	}
	if r := Evaluate(slo, Summary{Count: 10, P95Ms: 301, P99Ms: 999}); r.Met || len(r.Failures) != 1 {
		t.Fatalf("p95 breach: %+v", r)
	}
	if Evaluate(slo, Summary{Count: 10, P95Ms: 1, P99Ms: 1, ErrorRate: 0.01}).Met {
		t.Fatal("any error must fail a zero-error target")
	}
	if Evaluate(slo, Summary{}).Met {
		t.Fatal("no samples is never a pass")
	}
}

func env(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func TestParseConfigTiersAndCredentials(t *testing.T) {
	base := map[string]string{"LOADTEST_BASE_URL": "http://127.0.0.1:1/", "LOADTEST_ACCOUNTS": "a@x.test, b@x.test", "LOADTEST_PASSWORD": "pw"}
	c, e := parseConfig([]string{"-tier", "pilot"}, env(base))
	if e != nil || c.Sockets != 150 || c.Rooms != 10 || c.Rate != 10 || c.BurstRate != 30 || c.ReconnectPct != 0.10 || c.BaseURL != "http://127.0.0.1:1" || len(c.Accounts) != 2 {
		t.Fatalf("pilot tier: %+v %v", c, e)
	}
	c, _ = parseConfig([]string{"-tier", "scale", "-sockets", "5"}, env(base))
	if c.Sockets != 5 || c.Rate != 50 || c.BurstRate != 150 {
		t.Fatalf("scale tier override: %+v", c)
	}
	for _, drop := range []string{"LOADTEST_BASE_URL", "LOADTEST_PASSWORD", "LOADTEST_ACCOUNTS"} {
		m := map[string]string{}
		for k, v := range base {
			if k != drop {
				m[k] = v
			}
		}
		if _, e := parseConfig(nil, env(m)); e == nil {
			t.Fatalf("missing %s must be rejected", drop)
		}
	}
	if _, e := parseConfig([]string{"-scenarios", "nope"}, env(base)); e == nil {
		t.Fatal("unknown scenario")
	}
}

func TestRateAndRoomShares(t *testing.T) {
	c := Config{Rate: 10, BurstRate: 30, BurstSeconds: 10, Duration: 100 * time.Second, Rooms: 10, HotShare: 0.5}
	if c.rateAt(0) != 10 || c.rateAt(50*time.Second) != 30 || c.rateAt(61*time.Second) != 10 {
		t.Fatal("burst window")
	}
	sum := 0.0
	for i := 0; i < c.Rooms; i++ {
		sum += c.roomShare(i)
	}
	if sum < 0.999 || sum > 1.001 || c.roomShare(0) != 0.5 {
		t.Fatalf("shares sum %v", sum)
	}
}

func TestReportHasNoSecretsAndLabelsSmoke(t *testing.T) {
	rep := Report{EnvClass: "local-smoke", Tier: "smoke", BaseHost: hostOnly("http://127.0.0.1:18080/x"), Scenarios: []ScenarioResult{
		{Name: "fanout", Status: "pass", Metrics: map[string]Summary{"send_commit": {Count: 1}}},
		skipped("call_join", "requires T028/T036"),
	}}
	rep.Overall = rep.overall()
	b, _ := json.Marshal(rep)
	if strings.Contains(strings.ToLower(string(b)), "password") || strings.Contains(string(b), "token") {
		t.Fatal("report must not carry credentials")
	}
	md := rep.Markdown()
	if !strings.Contains(md, "NOT EVIDENCE OF THE TARGETS") || !strings.Contains(md, "requires T028/T036") || rep.BaseHost != "127.0.0.1:18080" {
		t.Fatalf("markdown banner/skip missing:\n%s", md)
	}
	if (Report{Scenarios: []ScenarioResult{skipped("x", "y")}}).overall() != "no-data" {
		t.Fatal("all-skipped must not read as pass")
	}
}

func TestCollectStringsAndClassify(t *testing.T) {
	var v any
	_ = json.Unmarshal([]byte(`{"items":[{"messageId":"m1","x":{"messageId":"m2"}}],"messageId":"m3"}`), &v)
	got := map[string]bool{}
	collectStrings(v, "messageId", got)
	if len(got) != 3 || !got["m2"] {
		t.Fatalf("%v", got)
	}
	if classify(&apiStatusError{Status: 503, Code: "scanner_unconfigured"}) != "http_503_scanner_unconfigured" || classify(nil) != "" {
		t.Fatal("classify")
	}
}
