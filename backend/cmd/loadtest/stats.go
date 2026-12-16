package main

import (
	"math"
	"sort"
	"sync"
	"time"
)

// Recorder collects latency samples (milliseconds) and error counts for one
// named metric. It is safe for concurrent use. Up to exactLimit samples are
// kept exactly; beyond that they fold into a log-bucket histogram (about 1%
// relative error) so an 8 h soak uses bounded memory.
type Recorder struct {
	mu      sync.Mutex
	samples []float64
	hist    *histogram
	errors  int64
	causes  map[string]int64
}

const exactLimit = 100000

func NewRecorder() *Recorder { return &Recorder{causes: map[string]int64{}} }

// Observe records one successful operation.
func (r *Recorder) Observe(d time.Duration) {
	v := float64(d) / float64(time.Millisecond)
	r.mu.Lock()
	if r.hist != nil {
		r.hist.add(v)
	} else {
		r.samples = append(r.samples, v)
		if len(r.samples) > exactLimit {
			r.hist = newHistogram()
			for _, x := range r.samples {
				r.hist.add(x)
			}
			r.samples = nil
		}
	}
	r.mu.Unlock()
}

// Fail records one failed operation with a short cause label.
func (r *Recorder) Fail(cause string) {
	r.mu.Lock()
	r.errors++
	r.causes[cause]++
	r.mu.Unlock()
}

const (
	histMin   = 0.001 // ms
	histGamma = 1.01
	histMax   = 2200
)

type histogram struct {
	counts   [histMax]int64
	n        int64
	sum      float64
	min, max float64
}

func newHistogram() *histogram { return &histogram{min: math.MaxFloat64} }

func (h *histogram) add(v float64) {
	i := 0
	if v > histMin {
		i = int(math.Ceil(math.Log(v/histMin) / math.Log(histGamma)))
	}
	if i >= histMax {
		i = histMax - 1
	}
	h.counts[i]++
	h.n++
	h.sum += v
	h.min, h.max = math.Min(h.min, v), math.Max(h.max, v)
}

func (h *histogram) percentile(p float64) float64 {
	rank := int64(math.Ceil(p / 100 * float64(h.n)))
	if rank < 1 {
		rank = 1
	}
	var seen int64
	for i, c := range h.counts {
		seen += c
		if seen >= rank {
			return math.Min(histMin*math.Pow(histGamma, float64(i)), h.max)
		}
	}
	return h.max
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
	if r.hist != nil {
		s := summarize(nil, r.errors, r.causes)
		h := r.hist
		s.Count = int(h.n)
		if total := h.n + r.errors; total > 0 {
			s.ErrorRate = float64(r.errors) / float64(total)
		}
		s.MinMs, s.MaxMs, s.MeanMs = round(h.min), round(h.max), round(h.sum/float64(h.n))
		s.P50Ms, s.P95Ms, s.P99Ms = round(h.percentile(50)), round(h.percentile(95)), round(h.percentile(99))
		return s
	}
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
	P95Ms   float64 `json:"measuredP95Ms"`
	P99Ms   float64 `json:"measuredP99Ms"`
	ErrRate float64 `json:"measuredErrorRate"`
	Samples int     `json:"samples"`
	Met     bool    `json:"met"`
	// Informational targets are reported but never fail a scenario: the
	// conditions they are defined at (corpus size, outage length) were not met.
	Informational bool     `json:"informational,omitempty"`
	Why           string   `json:"informationalReason,omitempty"`
	Failures      []string `json:"failures,omitempty"`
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
	"send_queue_wait":     {Name: "Harness send queue wait", Metric: "send_queue_wait", P95MaxMs: 100, P99MaxMs: 500, Source: "harness validity, not a plan target", Condition: "scheduled send instant to actual send start; above this the harness did not hold the configured open-loop rate"},
	"recovery":            {Name: "Recovery after outage", Metric: "recovery", P95MaxMs: 10000, Source: "04_DELIVERY_AND_GATES.md", Condition: "measured from the end of a 5 s outage (target reachable again), provider healthy"},
}
