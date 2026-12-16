package main

import (
	"math"
	"sort"
	"sync"
	"time"
)

// Recorder collects latency samples (milliseconds) and error counts for one
// named metric. It is safe for concurrent use.
type Recorder struct {
	mu      sync.Mutex
	samples []float64
	errors  int64
	causes  map[string]int64
}

func NewRecorder() *Recorder { return &Recorder{causes: map[string]int64{}} }

// Observe records one successful operation.
func (r *Recorder) Observe(d time.Duration) {
	r.mu.Lock()
	r.samples = append(r.samples, float64(d)/float64(time.Millisecond))
	r.mu.Unlock()
}

// Fail records one failed operation with a short cause label.
func (r *Recorder) Fail(cause string) {
	r.mu.Lock()
	r.errors++
	r.causes[cause]++
	r.mu.Unlock()
}

// Summary is the JSON form of a Recorder.
type Summary struct {
	Count     int              `json:"count"`
	Errors    int64            `json:"errors"`
	ErrorRate float64          `json:"errorRate"`
	MinMs     float64          `json:"minMs"`
	MeanMs    float64          `json:"meanMs"`
	P50Ms     float64          `json:"p50Ms"`
	P95Ms     float64          `json:"p95Ms"`
	P99Ms     float64          `json:"p99Ms"`
	MaxMs     float64          `json:"maxMs"`
	Causes    map[string]int64 `json:"errorCauses,omitempty"`
}

// Summarize computes the summary. Percentiles use the nearest-rank method.
func (r *Recorder) Summarize() Summary {
	r.mu.Lock()
	defer r.mu.Unlock()
	return summarize(r.samples, r.errors, r.causes)
}

func summarize(samples []float64, errs int64, causes map[string]int64) Summary {
	s := Summary{Count: len(samples), Errors: errs}
	if total := int64(len(samples)) + errs; total > 0 {
		s.ErrorRate = float64(errs) / float64(total)
	}
	if len(causes) > 0 {
		s.Causes = map[string]int64{}
		for k, v := range causes {
			s.Causes[k] = v
		}
	}
	if len(samples) == 0 {
		return s
	}
	sorted := append([]float64(nil), samples...)
	sort.Float64s(sorted)
	sum := 0.0
	for _, v := range sorted {
		sum += v
	}
	s.MinMs, s.MaxMs, s.MeanMs = round(sorted[0]), round(sorted[len(sorted)-1]), round(sum/float64(len(sorted)))
	s.P50Ms, s.P95Ms, s.P99Ms = round(percentile(sorted, 50)), round(percentile(sorted, 95)), round(percentile(sorted, 99))
	return s
}

// percentile returns the nearest-rank percentile of an ascending slice.
func percentile(sorted []float64, p float64) float64 {
	if len(sorted) == 0 {
		return 0
	}
	rank := int(math.Ceil(p / 100 * float64(len(sorted))))
	if rank < 1 {
		rank = 1
	}
	if rank > len(sorted) {
		rank = len(sorted)
	}
	return sorted[rank-1]
}

func round(v float64) float64 { return math.Round(v*100) / 100 }

// SLO is one target from docs/connect-2.0/04_DELIVERY_AND_GATES.md.
type SLO struct {
	Name         string  `json:"name"`
	Metric       string  `json:"metric"`
	P95MaxMs     float64 `json:"p95MaxMs,omitempty"`
	P99MaxMs     float64 `json:"p99MaxMs,omitempty"`
	MaxErrorRate float64 `json:"maxErrorRate"`
	Source       string  `json:"source"`
	// Condition is the load or corpus the target is defined at.
	Condition string `json:"condition,omitempty"`
}

// SLOResult is one evaluated target.
type SLOResult struct {
	SLO
	P95Ms    float64  `json:"measuredP95Ms"`
	P99Ms    float64  `json:"measuredP99Ms"`
	ErrRate  float64  `json:"measuredErrorRate"`
	Samples  int      `json:"samples"`
	Met      bool     `json:"met"`
	Failures []string `json:"failures,omitempty"`
}

// Evaluate compares a summary with a target. A metric with no samples is
// never met: the absence of data is not a pass.
func Evaluate(slo SLO, s Summary) SLOResult {
	r := SLOResult{SLO: slo, P95Ms: s.P95Ms, P99Ms: s.P99Ms, ErrRate: s.ErrorRate, Samples: s.Count, Met: true}
	if s.Count == 0 {
		r.Met = false
		r.Failures = append(r.Failures, "no samples")
		return r
	}
	if slo.P95MaxMs > 0 && s.P95Ms > slo.P95MaxMs {
		r.Met = false
		r.Failures = append(r.Failures, "p95 above target")
	}
	if slo.P99MaxMs > 0 && s.P99Ms > slo.P99MaxMs {
		r.Met = false
		r.Failures = append(r.Failures, "p99 above target")
	}
	if s.ErrorRate > slo.MaxErrorRate {
		r.Met = false
		r.Failures = append(r.Failures, "error rate above target")
	}
	return r
}

// Targets are the plan's numeric targets, verbatim (04_DELIVERY_AND_GATES.md
// and baseline/METRICS_BASELINE.md).
var Targets = map[string]SLO{
	"send_commit":         {Name: "Send commit", Metric: "send_commit", P95MaxMs: 300, P99MaxMs: 1000, Source: "04_DELIVERY_AND_GATES.md", Condition: "pilot load: 150 sockets, 10 msg/s, 10 rooms"},
	"visibility":          {Name: "Online message visibility", Metric: "visibility", P95MaxMs: 1000, P99MaxMs: 3000, Source: "04_DELIVERY_AND_GATES.md", Condition: "commit to authorized recipient; here: POST start to hint frame on one clock (render time excluded)"},
	"reconnect_catchup":   {Name: "Reconnect catch-up", Metric: "reconnect_catchup", P95MaxMs: 5000, Source: "04_DELIVERY_AND_GATES.md", Condition: "100 missed events after a healthy network is restored"},
	"search":              {Name: "Search", Metric: "search", P95MaxMs: 750, Source: "04_DELIVERY_AND_GATES.md", Condition: "representative 1M synthetic messages"},
	"notification_fanout": {Name: "Worker commit to fan-out", Metric: "notification_fanout", P95MaxMs: 1000, Source: "04_DELIVERY_AND_GATES.md", Condition: "committed mention to recipient inbox row"},
	"recovery":            {Name: "Recovery after outage", Metric: "recovery", P95MaxMs: 10000, Source: "04_DELIVERY_AND_GATES.md", Condition: "after a 5 s outage ends, provider healthy"},
}
