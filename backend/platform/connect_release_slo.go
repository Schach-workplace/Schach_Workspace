package platform

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"sync"
	"time"
)

// T056.03: SLO and incident thresholds for the release cohort.
//
// The rules are code: connect_release_thresholds.json (embedded) names each
// rule, its signal, its warning and critical limits and its source (the T053
// targets from 04_DELIVERY_AND_GATES.md, or "proposed" where the plan gives
// none). Every request already produces a RequestMetric (route template,
// status, duration); this replica keeps them in one-minute buckets for the
// expansion window (24 h) as counters and a fixed latency histogram, so
// memory is bounded and nothing identifying is kept.
//
//   - halt window (15 min, small sample minimums): the guard acts on it. A
//     critical breach engages the kill switch; a warning freezes expansion.
//   - expansion window (24 h, full sample minimums): growing the cohort needs
//     it healthy. Too few samples is not a pass ("insufficient").
//
// The windows are per replica and start empty at process start. Production
// monitoring across replicas (an external metrics store and pager) is
// Pending lab; this guard is the in-process fail-safe.

//go:embed connect_release_thresholds.json
var releaseThresholdsJSON []byte

const (
	releaseHealthy      = "healthy"
	releaseInsufficient = "insufficient"
	releaseWarning      = "warning"
	releaseCritical     = "critical"
)

type releaseRule struct {
	ID             string  `json:"id"`
	Signal         string  `json:"signal"` // error_rate | p95_ms | p99_ms | success_rate | gauge
	Class          string  `json:"class,omitempty"`
	Gauge          string  `json:"gauge,omitempty"`
	Warn           float64 `json:"warn"`
	Critical       float64 `json:"critical,omitempty"`
	MinSamples     int64   `json:"minSamples"`
	HaltMinSamples int64   `json:"haltMinSamples"`
	Optional       bool    `json:"optional,omitempty"`
	Source         string  `json:"source"`
}

type releaseThresholds struct {
	Version                int                 `json:"version"`
	Cohort                 string              `json:"cohort"`
	HaltWindowSeconds      int                 `json:"haltWindowSeconds"`
	ExpansionWindowSeconds int                 `json:"expansionWindowSeconds"`
	Classes                map[string][]string `json:"classes"`
	Rules                  []releaseRule       `json:"rules"`
}

var releaseThresholdConfig = sync.OnceValue(func() releaseThresholds {
	var th releaseThresholds
	d := json.NewDecoder(strings.NewReader(string(releaseThresholdsJSON)))
	d.DisallowUnknownFields()
	if e := d.Decode(&th); e != nil {
		panic(fmt.Sprintf("connect_release_thresholds.json: %v", e))
	}
	for _, r := range th.Rules {
		if !in(r.Signal, "error_rate", "p95_ms", "p99_ms", "success_rate", "gauge") {
			panic("connect_release_thresholds.json: unknown signal " + r.Signal)
		}
	}
	return th
})

// releaseLatencyBounds are the histogram upper bounds in ms; the plan's
// limits (300, 750, 1000) are bounds, so an upper-bound percentile is exact
// at the limit and conservative elsewhere.
var releaseLatencyBounds = [...]float64{5, 10, 25, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 7500, 10000, 20000, 30000, 60000}

const releaseHistBins = len(releaseLatencyBounds) + 1

func releaseBin(ms float64) int {
	for i, bound := range releaseLatencyBounds {
		if ms <= bound {
			return i
		}
	}
	return len(releaseLatencyBounds)
}

// releaseClassStats counts one class of requests. Success is 1xx-3xx (except
// upgrades, which are not counted), ClientErr 4xx, ServerErr 5xx.
type releaseClassStats struct {
	Total, Success, ClientErr, ServerErr int64
	Hist                                 [releaseHistBins]int64
}

func (c *releaseClassStats) add(o releaseClassStats) {
	c.Total += o.Total
	c.Success += o.Success
	c.ClientErr += o.ClientErr
	c.ServerErr += o.ServerErr
	for i := range c.Hist {
		c.Hist[i] += o.Hist[i]
	}
}

// percentileMs is the upper bound of the bin holding the p-th sample; above
// the last bound it reports just over it.
func (c releaseClassStats) percentileMs(p float64) float64 {
	var n int64
	for _, v := range c.Hist {
		n += v
	}
	if n == 0 {
		return 0
	}
	rank := int64(math.Ceil(p * float64(n)))
	var seen int64
	for i, v := range c.Hist {
		seen += v
		if seen >= rank {
			if i < len(releaseLatencyBounds) {
				return releaseLatencyBounds[i]
			}
			break
		}
	}
	return releaseLatencyBounds[len(releaseLatencyBounds)-1] + 1
}

type releaseSnapshot struct {
	Classes map[string]releaseClassStats
	Gauges  map[string]float64
}

type releaseMonitor struct {
	mu       sync.Mutex
	keep     time.Duration
	classes  map[string][]string // endpoint -> classes besides "api"
	buckets  map[int64]map[string]*releaseClassStats
	newest   int64
	bucketSz time.Duration
}

func newReleaseMonitor(th releaseThresholds) *releaseMonitor {
	m := &releaseMonitor{keep: time.Duration(th.ExpansionWindowSeconds) * time.Second, classes: map[string][]string{}, buckets: map[int64]map[string]*releaseClassStats{}, bucketSz: time.Minute}
	for class, endpoints := range th.Classes {
		for _, endpoint := range endpoints {
			m.classes[endpoint] = append(m.classes[endpoint], class)
		}
	}
	return m
}

func (m *releaseMonitor) observe(metric RequestMetric) {
	if m != nil {
		m.observeAt(time.Now(), metric)
	}
}

func (m *releaseMonitor) observeAt(at time.Time, metric RequestMetric) {
	if metric.Status == http101 {
		return
	}
	key := at.UnixNano() / int64(m.bucketSz)
	m.mu.Lock()
	defer m.mu.Unlock()
	bucket := m.buckets[key]
	if bucket == nil {
		bucket = map[string]*releaseClassStats{}
		m.buckets[key] = bucket
		if key > m.newest {
			m.newest = key
			oldest := key - int64(m.keep/m.bucketSz)
			for k := range m.buckets {
				if k <= oldest {
					delete(m.buckets, k)
				}
			}
		}
	}
	bin := releaseBin(float64(metric.Duration.Microseconds()) / 1000)
	for _, class := range append([]string{"api"}, m.classes[metric.Endpoint]...) {
		c := bucket[class]
		if c == nil {
			c = &releaseClassStats{}
			bucket[class] = c
		}
		c.Total++
		switch {
		case metric.Status >= 500:
			c.ServerErr++
		case metric.Status >= 400:
			c.ClientErr++
		default:
			c.Success++
		}
		c.Hist[bin]++
	}
}

const http101 = 101

// snapshot sums the buckets of the last window ending at now.
func (m *releaseMonitor) snapshot(now time.Time, window time.Duration) releaseSnapshot {
	out := releaseSnapshot{Classes: map[string]releaseClassStats{}, Gauges: map[string]float64{}}
	last := now.UnixNano() / int64(m.bucketSz)
	first := last - int64(window/m.bucketSz)
	m.mu.Lock()
	defer m.mu.Unlock()
	for k, bucket := range m.buckets {
		if k <= first || k > last {
			continue
		}
		for class, c := range bucket {
			sum := out.Classes[class]
			sum.add(*c)
			out.Classes[class] = sum
		}
	}
	return out
}

type releaseFinding struct {
	Rule     string  `json:"rule"`
	Severity string  `json:"severity"`
	Observed float64 `json:"observed"`
	Limit    float64 `json:"limit"`
	Samples  int64   `json:"samples"`
}

type releaseEvaluation struct {
	Status        string           `json:"status"`
	WindowSeconds int              `json:"windowSeconds"`
	Findings      []releaseFinding `json:"findings"`
}

func (e releaseEvaluation) summary() string {
	parts := []string{}
	for _, f := range e.Findings {
		parts = append(parts, f.Rule+" "+f.Severity)
	}
	if len(parts) == 0 {
		return "no findings"
	}
	return strings.Join(parts, ", ")
}

var releaseSeverityRank = map[string]int{releaseHealthy: 0, releaseInsufficient: 1, releaseWarning: 2, releaseCritical: 3}

// evaluateReleaseSLO checks every rule against a snapshot. halt selects the
// halt-window sample minimums. The status is the worst finding.
func evaluateReleaseSLO(th releaseThresholds, snap releaseSnapshot, halt bool) releaseEvaluation {
	window := th.ExpansionWindowSeconds
	if halt {
		window = th.HaltWindowSeconds
	}
	ev := releaseEvaluation{Status: releaseHealthy, WindowSeconds: window, Findings: []releaseFinding{}}
	add := func(r releaseRule, severity string, observed, limit float64, samples int64) {
		ev.Findings = append(ev.Findings, releaseFinding{Rule: r.ID, Severity: severity, Observed: observed, Limit: limit, Samples: samples})
		if releaseSeverityRank[severity] > releaseSeverityRank[ev.Status] {
			ev.Status = severity
		}
	}
	for _, r := range th.Rules {
		if r.Signal == "gauge" {
			v, ok := snap.Gauges[r.Gauge]
			switch {
			case !ok:
				add(r, releaseInsufficient, 0, r.Warn, 0)
			case r.Critical > 0 && v > r.Critical:
				add(r, releaseCritical, v, r.Critical, 1)
			case v > r.Warn:
				add(r, releaseWarning, v, r.Warn, 1)
			}
			continue
		}
		c := snap.Classes[r.Class]
		samples, need := c.Total, r.MinSamples
		if r.Signal == "success_rate" {
			samples = c.Success + c.ServerErr
		}
		if halt {
			need = r.HaltMinSamples
		}
		if samples == 0 || samples < need {
			if !r.Optional {
				add(r, releaseInsufficient, float64(samples), float64(need), samples)
			}
			continue
		}
		var observed float64
		switch r.Signal {
		case "error_rate":
			observed = float64(c.ServerErr) / float64(c.Total)
		case "p95_ms":
			observed = c.percentileMs(0.95)
		case "p99_ms":
			observed = c.percentileMs(0.99)
		case "success_rate":
			observed = float64(c.Success) / float64(samples)
			switch {
			case r.Critical > 0 && observed < r.Critical:
				add(r, releaseCritical, observed, r.Critical, samples)
			case observed < r.Warn:
				add(r, releaseWarning, observed, r.Warn, samples)
			}
			continue
		}
		switch {
		case r.Critical > 0 && observed > r.Critical:
			add(r, releaseCritical, observed, r.Critical, samples)
		case observed > r.Warn:
			add(r, releaseWarning, observed, r.Warn, samples)
		}
	}
	return ev
}

// releaseEvaluations evaluates the halt and expansion windows with the
// current outbox lag. A failed lag read leaves the gauge missing
// (insufficient), never healthy.
func (s *Server) releaseEvaluations(ctx context.Context, now time.Time) (halt, expansion releaseEvaluation) {
	th := releaseThresholdConfig()
	gauges := map[string]float64{}
	if backlog, e := s.communicationBacklog(ctx, now); e == nil {
		for _, b := range backlog {
			if b.Queue == "communication_outbox" {
				gauges["outbox_oldest_pending_seconds"] = b.OldestPendingSeconds
			}
		}
	}
	short := s.release.snapshot(now, time.Duration(th.HaltWindowSeconds)*time.Second)
	long := s.release.snapshot(now, time.Duration(th.ExpansionWindowSeconds)*time.Second)
	short.Gauges, long.Gauges = gauges, gauges
	return evaluateReleaseSLO(th, short, true), evaluateReleaseSLO(th, long, false)
}
