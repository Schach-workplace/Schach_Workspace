package platform

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T056.03: SLO and incident thresholds for the release cohort.
//
// The rules are code: connect_release_thresholds.json (embedded) names each
// rule, its signal, its limits and its source (the T053 targets from
// 04_DELIVERY_AND_GATES.md, or "proposed" where the plan gives none).
//
// What is counted. Only requests of an authenticated person to a company.
// Client errors (4xx), cancelled requests and "not configured" answers are
// not counted at all, so nobody outside a company, and no missing setting,
// can move a rule. Each count is labelled v2 (the company is in the cohort)
// or v1. The rules judge the v2 track alone, so a failing 5% is not diluted
// by the other 95%; v1 is reported beside it for comparison.
//
// Where it is kept. Each replica adds up five-minute buckets in memory and
// writes them to connect_release_samples (its own rows, absolute values, so a
// repeated write is harmless). Every decision reads the sum over all
// replicas: it does not depend on which replica answers, and it survives a
// restart. Company and (hashed) user identifiers stay in these two tables for
// breadth checks, are deleted after the expansion window, and never appear in
// logs, audit details or API answers.
//
// Who can trigger an action. One person never can: a breach seen by fewer
// than minUsers people is a "notice", which blocks expansion while it lasts
// and changes nothing. The kill switch also needs failures in two companies;
// in a pilot where only one company has traffic, that one is enough.
//
//   - halt window (15 min): critical engages the kill switch, a warning
//     freezes expansion.
//   - expansion window (24 h): growing the cohort needs it healthy. Too few
//     samples is not a pass ("insufficient"); the minimum shrinks with the
//     cohort's headcount so a small pilot can pass.

//go:embed connect_release_thresholds.json
var releaseThresholdsJSON []byte

const (
	releaseHealthy      = "healthy"
	releaseInsufficient = "insufficient"
	releaseNotice       = "notice"
	releaseWarning      = "warning"
	releaseCritical     = "critical"

	releaseTrackV1 = "v1"
	releaseTrackV2 = "v2"
	// releaseClassAPI is every counted request; releaseClassConnect is one
	// outcome per v2 connection (see releaseSocketOutcome).
	releaseClassAPI     = "api"
	releaseClassConnect = "v2_connect"
	// releaseSlowSuffix marks people whose requests were slow.
	releaseSlowSuffix = "~slow"

	releaseBucket5m     = 5 * time.Minute
	releaseUsersPerCell = 10
	// releaseStableSocket is how long a v2 socket must live to count as a
	// success before it ends.
	releaseStableSocket = 30 * time.Second
)

type releaseRule struct {
	ID     string `json:"id"`
	Signal string `json:"signal"` // error_rate | success_rate | slow_share | stuck_rooms
	Class  string `json:"class,omitempty"`
	// LimitMs: slow_share is the share of successful requests above it (a
	// p95 target of 300 ms is "at most 5% above 300 ms").
	LimitMs float64 `json:"limitMs,omitempty"`
	// OlderThanSeconds: stuck_rooms counts rooms whose oldest undelivered
	// event is older than this.
	OlderThanSeconds float64 `json:"olderThanSeconds,omitempty"`
	Warn             float64 `json:"warn,omitempty"`
	Critical         float64 `json:"critical,omitempty"`
	MinSamples       int64   `json:"minSamples,omitempty"`
	FloorSamples     int64   `json:"floorSamples,omitempty"`
	HaltMinSamples   int64   `json:"haltMinSamples,omitempty"`
	Optional         bool    `json:"optional,omitempty"`
	Source           string  `json:"source"`
}

type releaseThresholds struct {
	Version                int    `json:"version"`
	Cohort                 string `json:"cohort"`
	HaltWindowSeconds      int    `json:"haltWindowSeconds"`
	ExpansionWindowSeconds int    `json:"expansionWindowSeconds"`
	// FullSampleMembers is the headcount minSamples is meant for; a smaller
	// cohort needs proportionally fewer, never below floorSamples.
	FullSampleMembers int64               `json:"fullSampleMembers"`
	MinUsers          int                 `json:"minUsers"`
	MinCompanies      int                 `json:"minCompanies"`
	Classes           map[string][]string `json:"classes"`
	Rules             []releaseRule       `json:"rules"`
}

// slowLimits are the latency limits of a class, in rule order (at most two).
func (th releaseThresholds) slowLimits(class string) (out [2]float64) {
	n := 0
	for _, r := range th.Rules {
		if r.Signal == "slow_share" && r.Class == class && n < len(out) {
			out[n] = r.LimitMs
			n++
		}
	}
	return out
}

var releaseThresholdConfig = sync.OnceValue(func() releaseThresholds {
	var th releaseThresholds
	d := json.NewDecoder(strings.NewReader(string(releaseThresholdsJSON)))
	d.DisallowUnknownFields()
	if e := d.Decode(&th); e != nil {
		panic(fmt.Sprintf("connect_release_thresholds.json: %v", e))
	}
	slow := map[string]int{}
	for _, r := range th.Rules {
		if !in(r.Signal, "error_rate", "success_rate", "slow_share", "stuck_rooms") {
			panic("connect_release_thresholds.json: unknown signal " + r.Signal)
		}
		if r.Signal == "slow_share" {
			if slow[r.Class]++; slow[r.Class] > 2 {
				panic("connect_release_thresholds.json: more than two latency limits for " + r.Class)
			}
		}
	}
	return th
})

// ConnectReleaseSample is one replica's counts of one five-minute bucket.
type ConnectReleaseSample struct {
	ReplicaID string    `gorm:"primaryKey;size:80"`
	BucketAt  time.Time `gorm:"primaryKey;index:connect_release_samples_bucket"`
	CompanyID string    `gorm:"primaryKey;size:80"`
	Class     string    `gorm:"primaryKey;size:20"`
	Track     string    `gorm:"primaryKey;size:2"`
	Success   int64     `gorm:"not null;default:0"`
	ServerErr int64     `gorm:"not null;default:0"`
	Slow1     int64     `gorm:"column:slow1;not null;default:0"`
	Slow2     int64     `gorm:"column:slow2;not null;default:0"`
}

// ConnectReleaseFailure says that a person (a hash, never the ID) had a
// failure in a bucket, so an action can require several people.
type ConnectReleaseFailure struct {
	BucketAt  time.Time `gorm:"primaryKey"`
	CompanyID string    `gorm:"primaryKey;size:80"`
	Class     string    `gorm:"primaryKey;size:20"`
	Track     string    `gorm:"primaryKey;size:2"`
	UserKey   string    `gorm:"primaryKey;size:32"`
}

// releaseObservation is one counted event. Class is set for a socket outcome;
// for a request the classes follow from the endpoint.
type releaseObservation struct {
	Endpoint, Class string
	Status          int
	Duration        time.Duration
	Company, User   string
}

type releaseCell struct {
	bucket                int64
	company, class, track string // track "" until the cohort is known
}
type releaseCounts struct {
	Success, ServerErr, Slow1, Slow2 int64
	failed, slow                     map[string]bool
	written                          bool
}

func (c *releaseCounts) merge(o *releaseCounts) {
	c.Success, c.ServerErr, c.Slow1, c.Slow2 = c.Success+o.Success, c.ServerErr+o.ServerErr, c.Slow1+o.Slow1, c.Slow2+o.Slow2
	for k := range o.failed {
		c.fail(k)
	}
	for k := range o.slow {
		c.slowUser(k)
	}
	c.written = false
}
func (c *releaseCounts) fail(user string) {
	if c.failed == nil {
		c.failed = map[string]bool{}
	}
	if len(c.failed) < releaseUsersPerCell {
		c.failed[user] = true
	}
}
func (c *releaseCounts) slowUser(user string) {
	if c.slow == nil {
		c.slow = map[string]bool{}
	}
	if len(c.slow) < releaseUsersPerCell {
		c.slow[user] = true
	}
}

// releaseMonitor collects this replica's counts until they are written.
type releaseMonitor struct {
	replica string
	keep    time.Duration
	classes map[string][]string // endpoint -> classes besides "api"
	limits  map[string][2]float64

	flushMu sync.Mutex // one writer: an older total never replaces a newer one
	mu      sync.Mutex
	cells   map[releaseCell]*releaseCounts
	cohort  map[string]bool // company -> in the cohort; nil until loaded
	// configured is the same without the kill switch: the companies that
	// return when it is released, so a fault must be gone for them first.
	configured map[string]bool
}

func newReleaseMonitor(th releaseThresholds) *releaseMonitor {
	m := &releaseMonitor{replica: newID("rlm"), keep: time.Duration(th.ExpansionWindowSeconds) * time.Second, classes: map[string][]string{}, limits: map[string][2]float64{}, cells: map[releaseCell]*releaseCounts{}}
	for class, endpoints := range th.Classes {
		m.limits[class] = th.slowLimits(class)
		for _, endpoint := range endpoints {
			m.classes[endpoint] = append(m.classes[endpoint], class)
		}
	}
	return m
}

func releaseUserKey(user string) string {
	sum := sha256.Sum256([]byte(releaseCohortConnect2 + "\x00" + user))
	return hex.EncodeToString(sum[:16])
}

func (m *releaseMonitor) observe(o releaseObservation) { m.observeAt(time.Now(), o) }

func (m *releaseMonitor) observeAt(at time.Time, o releaseObservation) {
	if o.Company == "" || o.User == "" || o.Status == http.StatusSwitchingProtocols || (o.Status >= 400 && o.Status < 500) {
		return
	}
	classes := []string{o.Class}
	if o.Class == "" {
		classes = append([]string{releaseClassAPI}, m.classes[o.Endpoint]...)
	}
	ms, user := float64(o.Duration.Microseconds())/1000, releaseUserKey(o.User)
	bucket := at.UTC().Truncate(releaseBucket5m).Unix()
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, class := range classes {
		cell := releaseCell{bucket: bucket, company: o.Company, class: class, track: m.trackLocked(o.Company)}
		if class == releaseClassConnect {
			cell.track = releaseTrackV2
		}
		c := m.cells[cell]
		if c == nil {
			c = &releaseCounts{}
			m.cells[cell] = c
		}
		c.written = false
		if o.Status >= 500 {
			c.ServerErr++
			c.fail(user)
			continue
		}
		c.Success++
		limits := m.limits[class]
		if limits[0] > 0 && ms > limits[0] {
			c.Slow1++
			c.slowUser(user)
		}
		if limits[1] > 0 && ms > limits[1] {
			c.Slow2++
		}
	}
}

// trackLocked labels a company; "" is settled by the next flush.
func (m *releaseMonitor) trackLocked(company string) string {
	member, known := m.cohort[company]
	switch {
	case !known:
		return ""
	case member:
		return releaseTrackV2
	}
	return releaseTrackV1
}

// refreshReleaseCohort reloads which companies are in the cohort. It labels
// counts only; the gate itself always reads the database.
func (s *Server) refreshReleaseCohort(ctx context.Context) error {
	cohort, configured, e := s.releaseCompanies(s.db.WithContext(ctx))
	if e != nil {
		return e
	}
	s.release.mu.Lock()
	s.release.cohort, s.release.configured = cohort, configured
	s.release.mu.Unlock()
	return nil
}

// flushRelease writes this replica's unwritten counts.
func (s *Server) flushRelease(ctx context.Context, now time.Time) error {
	m := s.release
	m.flushMu.Lock()
	defer m.flushMu.Unlock()
	if e := s.refreshReleaseCohort(ctx); e != nil {
		return e
	}
	var samples []ConnectReleaseSample
	var failures []ConnectReleaseFailure
	oldest := now.Add(-m.keep).Unix()
	settled := now.Add(-2 * releaseBucket5m).Unix()
	sent := map[releaseCell]*releaseCounts{}
	m.mu.Lock()
	for cell, c := range m.cells {
		if cell.track != "" {
			continue
		}
		delete(m.cells, cell)
		// Still unknown: not a company (a made-up address), dropped.
		if cell.track = m.trackLocked(cell.company); cell.track == "" {
			continue
		}
		if into := m.cells[cell]; into != nil {
			into.merge(c)
		} else {
			m.cells[cell] = c
		}
	}
	for cell, c := range m.cells {
		if cell.bucket < oldest || (c.written && cell.bucket < settled) {
			delete(m.cells, cell)
			continue
		}
		if c.written {
			continue
		}
		at := time.Unix(cell.bucket, 0).UTC()
		samples = append(samples, ConnectReleaseSample{ReplicaID: m.replica, BucketAt: at, CompanyID: cell.company, Class: cell.class, Track: cell.track, Success: c.Success, ServerErr: c.ServerErr, Slow1: c.Slow1, Slow2: c.Slow2})
		for user := range c.failed {
			failures = append(failures, ConnectReleaseFailure{BucketAt: at, CompanyID: cell.company, Class: cell.class, Track: cell.track, UserKey: user})
		}
		for user := range c.slow {
			failures = append(failures, ConnectReleaseFailure{BucketAt: at, CompanyID: cell.company, Class: cell.class + releaseSlowSuffix, Track: cell.track, UserKey: user})
		}
		c.written, sent[cell] = true, c
	}
	m.mu.Unlock()
	if len(samples) == 0 {
		return nil
	}
	// One order on every replica, so two writers never wait on each other.
	sort.Slice(failures, func(i, j int) bool {
		a, b := failures[i], failures[j]
		if !a.BucketAt.Equal(b.BucketAt) {
			return a.BucketAt.Before(b.BucketAt)
		}
		return a.CompanyID+"\x00"+a.Class+"\x00"+a.Track+"\x00"+a.UserKey < b.CompanyID+"\x00"+b.Class+"\x00"+b.Track+"\x00"+b.UserKey
	})
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if e := tx.Clauses(clause.OnConflict{UpdateAll: true}).CreateInBatches(&samples, 200).Error; e != nil {
			return e
		}
		if len(failures) == 0 {
			return nil
		}
		return tx.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(&failures, 200).Error
	})
	if e != nil {
		m.mu.Lock()
		for _, c := range sent {
			c.written = false
		}
		m.mu.Unlock()
	}
	return e
}

// pruneRelease deletes evidence older than the expansion window.
func (s *Server) pruneRelease(ctx context.Context, now time.Time) error {
	before := now.UTC().Add(-s.release.keep - time.Hour)
	db := s.db.WithContext(ctx)
	if e := db.Where("bucket_at<?", before).Delete(&ConnectReleaseSample{}).Error; e != nil {
		return e
	}
	return db.Where("bucket_at<?", before).Delete(&ConnectReleaseFailure{}).Error
}

// releaseClassStats is one class of one track over a window.
type releaseClassStats struct {
	Success   int64 `json:"success"`
	ServerErr int64 `json:"serverErrors"`
	Slow1     int64 `json:"slow"`
	Slow2     int64 `json:"verySlow"`
	// Companies with any traffic, companies and people with failures, and
	// people with slow requests. Counts only.
	Companies        int `json:"companies"`
	FailingCompanies int `json:"failingCompanies"`
	FailingUsers     int `json:"failingUsers"`
	SlowUsers        int `json:"slowUsers"`
}

// releaseCompanyStats is one company's counts in one class of one track. It
// stays inside the guard (never in an answer): the guard judges each company
// on its own before it counts it toward a finding's breadth.
type releaseCompanyStats struct {
	Success, ServerErr, Slow1, Slow2 int64
	FailingUsers, SlowUsers          int
}

type releaseStuckRoom struct {
	company string
	age     float64
}

type releaseSnapshot struct {
	Tracks map[string]map[string]releaseClassStats // track -> class
	// PerCompany is track -> class -> company.
	PerCompany map[string]map[string]map[string]releaseCompanyStats
	Stuck      []releaseStuckRoom
	// StuckKnown is false when the outbox could not be read.
	StuckKnown bool
	// Members is the cohort's active headcount, Cohort its company count.
	Members int64
	Cohort  int
}

// loadReleaseSnapshot sums every replica's evidence since the given time.
func loadReleaseSnapshot(db *gorm.DB, since time.Time) (map[string]map[string]releaseClassStats, map[string]map[string]map[string]releaseCompanyStats, error) {
	out := map[string]map[string]releaseClassStats{releaseTrackV1: {}, releaseTrackV2: {}}
	per := map[string]map[string]map[string]releaseCompanyStats{releaseTrackV1: {}, releaseTrackV2: {}}
	company := func(track, class, id string) releaseCompanyStats {
		if per[track] == nil {
			per[track] = map[string]map[string]releaseCompanyStats{}
		}
		if per[track][class] == nil {
			per[track][class] = map[string]releaseCompanyStats{}
		}
		return per[track][class][id]
	}
	var rows []struct {
		Track, Class, CompanyID          string
		Success, ServerErr, Slow1, Slow2 int64
	}
	if e := db.Model(&ConnectReleaseSample{}).
		Select("track, class, company_id, SUM(success) AS success, SUM(server_err) AS server_err, SUM(slow1) AS slow1, SUM(slow2) AS slow2").
		Where("bucket_at>?", since.UTC()).Group("track, class, company_id").Scan(&rows).Error; e != nil {
		return nil, nil, e
	}
	for _, r := range rows {
		c := out[r.Track][r.Class]
		c.Success, c.ServerErr, c.Slow1, c.Slow2 = c.Success+r.Success, c.ServerErr+r.ServerErr, c.Slow1+r.Slow1, c.Slow2+r.Slow2
		c.Companies++
		if r.ServerErr > 0 {
			c.FailingCompanies++
		}
		out[r.Track][r.Class] = c
		pc := company(r.Track, r.Class, r.CompanyID)
		pc.Success, pc.ServerErr, pc.Slow1, pc.Slow2 = pc.Success+r.Success, pc.ServerErr+r.ServerErr, pc.Slow1+r.Slow1, pc.Slow2+r.Slow2
		per[r.Track][r.Class][r.CompanyID] = pc
	}
	var people []struct {
		Track, Class string
		People       int
	}
	if e := db.Model(&ConnectReleaseFailure{}).Select("track, class, COUNT(DISTINCT user_key) AS people").
		Where("bucket_at>?", since.UTC()).Group("track, class").Scan(&people).Error; e != nil {
		return nil, nil, e
	}
	for _, p := range people {
		class, slow := strings.CutSuffix(p.Class, releaseSlowSuffix)
		c := out[p.Track][class]
		if slow {
			c.SlowUsers = p.People
		} else {
			c.FailingUsers = p.People
		}
		out[p.Track][class] = c
	}
	var companyPeople []struct {
		Track, Class, CompanyID string
		People                  int
	}
	if e := db.Model(&ConnectReleaseFailure{}).Select("track, class, company_id, COUNT(DISTINCT user_key) AS people").
		Where("bucket_at>?", since.UTC()).Group("track, class, company_id").Scan(&companyPeople).Error; e != nil {
		return nil, nil, e
	}
	for _, p := range companyPeople {
		class, slow := strings.CutSuffix(p.Class, releaseSlowSuffix)
		pc := company(p.Track, class, p.CompanyID)
		if slow {
			pc.SlowUsers = p.People
		} else {
			pc.FailingUsers = p.People
		}
		per[p.Track][class][p.CompanyID] = pc
	}
	return out, per, nil
}

// releaseStuckRooms lists the rooms of cohort companies with an undelivered
// event, with the age of the oldest. One entry per room: an event that can
// never be delivered is one room, not a platform incident.
func releaseStuckRooms(db *gorm.DB, cohort map[string]bool, now time.Time) ([]releaseStuckRoom, error) {
	if len(cohortIDs(cohort)) == 0 {
		return []releaseStuckRoom{}, nil
	}
	var rows []struct{ CompanyID, Oldest string }
	if e := db.Table("communication_outboxes o").Select("o.company_id, MIN(ev.created_at) AS oldest").
		Joins("JOIN communication_events ev ON ev.id=o.event_id").
		// Only cohort companies: stuck rooms of v1 companies must not fill
		// the limit and hide the cohort's.
		Where("o.delivered=? AND o.dead_lettered_at IS NULL AND o.company_id IN ?", false, cohortIDs(cohort)).
		Group("o.company_id, o.conversation_id").Order("oldest").Limit(1000).Scan(&rows).Error; e != nil {
		return nil, e
	}
	out := []releaseStuckRoom{}
	for _, r := range rows {
		at, e := time.Parse(time.RFC3339Nano, r.Oldest)
		if e == nil && cohort[r.CompanyID] {
			out = append(out, releaseStuckRoom{r.CompanyID, now.Sub(at).Seconds()})
		}
	}
	return out, nil
}

type releaseFinding struct {
	Rule     string  `json:"rule"`
	Severity string  `json:"severity"`
	Observed float64 `json:"observed"`
	Limit    float64 `json:"limit"`
	Samples  int64   `json:"samples"`
	// Breadth of the problem, as counts.
	Users     int `json:"users"`
	Companies int `json:"companies"`
}

type releaseEvaluation struct {
	Status        string           `json:"status"`
	WindowSeconds int              `json:"windowSeconds"`
	Findings      []releaseFinding `json:"findings"`
	// Tracks holds the counts behind the decision; v1 is for comparison.
	Tracks map[string]map[string]releaseClassStats `json:"tracks,omitempty"`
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

var releaseSeverityRank = map[string]int{releaseHealthy: 0, releaseInsufficient: 1, releaseNotice: 2, releaseWarning: 3, releaseCritical: 4}

// releaseSeverity lowers a breach that too few people or companies saw.
// companies counts only companies that breach the rule on their own
// (releaseCompanyBreaches), never companies with a stray error.
func (th releaseThresholds) releaseSeverity(severity string, users, companies int) string {
	if users < th.MinUsers {
		return releaseNotice
	}
	// A critical finding engages the kill switch for every company, so it
	// needs MinCompanies companies even while fewer have v2 traffic (product
	// owner, 2026-12-17): accounts of one company, or one company's flaky
	// networks, only freeze the rollout and never halt it for everyone.
	if severity == releaseCritical && companies < th.MinCompanies {
		return releaseWarning
	}
	return severity
}

// evaluateReleaseSLO checks every rule against the v2 track of a snapshot.
// halt selects the halt-window sample minimums. The status is the worst
// finding.
func evaluateReleaseSLO(th releaseThresholds, snap releaseSnapshot, halt bool) releaseEvaluation {
	ev := releaseEvaluation{Status: releaseHealthy, WindowSeconds: th.ExpansionWindowSeconds, Findings: []releaseFinding{}, Tracks: snap.Tracks}
	if halt {
		ev.WindowSeconds = th.HaltWindowSeconds
	}
	add := func(f releaseFinding) {
		ev.Findings = append(ev.Findings, f)
		if releaseSeverityRank[f.Severity] > releaseSeverityRank[ev.Status] {
			ev.Status = f.Severity
		}
	}
	for _, r := range th.Rules {
		if r.Signal == "stuck_rooms" {
			if !snap.StuckKnown {
				add(releaseFinding{Rule: r.ID, Severity: releaseInsufficient})
				continue
			}
			rooms, companies := 0, map[string]bool{}
			for _, room := range snap.Stuck {
				if room.age > r.OlderThanSeconds {
					rooms++
					companies[room.company] = true
				}
			}
			severity, limit := "", r.Warn
			switch {
			case r.Critical > 0 && float64(rooms) >= r.Critical:
				severity, limit = releaseCritical, r.Critical
				if len(companies) < th.MinCompanies {
					severity = releaseWarning
				}
			case r.Warn > 0 && float64(rooms) >= r.Warn:
				severity = releaseWarning
			}
			if severity != "" {
				add(releaseFinding{Rule: r.ID, Severity: severity, Observed: float64(rooms), Limit: limit, Samples: int64(rooms), Companies: len(companies)})
			}
			continue
		}
		c := snap.Tracks[releaseTrackV2][r.Class]
		samples, need := c.Success+c.ServerErr, r.HaltMinSamples
		if r.Signal == "slow_share" {
			samples = c.Success
		}
		if !halt {
			share := 1.0
			if th.FullSampleMembers > 0 {
				share = min(1, float64(snap.Members)/float64(th.FullSampleMembers))
			}
			need = max(r.FloorSamples, int64(math.Ceil(float64(r.MinSamples)*share)))
		}
		if samples == 0 || samples < need {
			if !r.Optional {
				add(releaseFinding{Rule: r.ID, Severity: releaseInsufficient, Observed: float64(samples), Limit: float64(need), Samples: samples})
			}
			continue
		}
		observed, users := th.releaseObserved(r, releaseCompanyStats{Success: c.Success, ServerErr: c.ServerErr, Slow1: c.Slow1, Slow2: c.Slow2, FailingUsers: c.FailingUsers, SlowUsers: c.SlowUsers}, samples)
		// Breadth: only companies that breach the warning limit on their own,
		// with enough samples and people of their own, count.
		breaching := th.releaseCompanyBreaches(r, snap.PerCompany[releaseTrackV2][r.Class])
		severity, limit := "", r.Warn
		switch {
		case r.Critical > 0 && releaseBreached(r, observed, r.Critical):
			severity, limit = releaseCritical, r.Critical
		case releaseBreached(r, observed, r.Warn):
			severity = releaseWarning
		case breaching > 0:
			// A company that breaches alone, hidden under healthy ones in the
			// total, freezes the rollout; it never kills it alone.
			add(releaseFinding{Rule: r.ID, Severity: releaseWarning, Observed: observed, Limit: r.Warn, Samples: samples, Users: users, Companies: breaching})
			continue
		default:
			continue
		}
		add(releaseFinding{Rule: r.ID, Severity: th.releaseSeverity(severity, users, breaching), Observed: observed, Limit: limit, Samples: samples, Users: users, Companies: breaching})
	}
	return ev
}

// releaseObserved is a rule's measure on some counts, and the people behind
// it (failing people, or slow people for a latency rule).
func (th releaseThresholds) releaseObserved(r releaseRule, c releaseCompanyStats, samples int64) (float64, int) {
	switch r.Signal {
	case "error_rate":
		return float64(c.ServerErr) / float64(samples), c.FailingUsers
	case "success_rate":
		return float64(c.Success) / float64(samples), c.FailingUsers
	case "slow_share":
		slow := c.Slow1
		if th.slowLimits(r.Class)[1] == r.LimitMs {
			slow = c.Slow2
		}
		return float64(slow) / float64(samples), c.SlowUsers
	}
	return 0, 0
}

// releaseBreached says whether an observed value is past a limit.
func releaseBreached(r releaseRule, observed, limit float64) bool {
	if r.Signal == "success_rate" {
		return observed < limit
	}
	return observed > limit
}

// releaseCompanyBreaches counts the companies that breach a rule's warning
// limit on their own: at least the rule's floor of samples and MinUsers
// failing (or, for a latency rule, slow) people of their own.
func (th releaseThresholds) releaseCompanyBreaches(r releaseRule, companies map[string]releaseCompanyStats) int {
	n := 0
	for _, c := range companies {
		samples := c.Success + c.ServerErr
		if r.Signal == "slow_share" {
			samples = c.Success
		}
		if samples == 0 || samples < max(1, r.FloorSamples) {
			continue
		}
		observed, users := th.releaseObserved(r, c, samples)
		if users >= th.MinUsers && releaseBreached(r, observed, r.Warn) {
			n++
		}
	}
	return n
}

// releaseEvaluations writes this replica's counts and evaluates both windows
// on the shared evidence.
func (s *Server) releaseEvaluations(ctx context.Context, now time.Time) (halt, expansion releaseEvaluation, e error) {
	th := releaseThresholdConfig()
	if e = s.flushRelease(ctx, now); e != nil {
		return halt, expansion, e
	}
	db := s.db.WithContext(ctx)
	var snap releaseSnapshot
	s.release.mu.Lock()
	cohort, ids := s.release.configured, []string{}
	s.release.mu.Unlock()
	for id, member := range cohort {
		if member {
			ids = append(ids, id)
		}
	}
	snap.Cohort = len(ids)
	if e = db.Model(&Membership{}).Where("company_id IN ? AND active=?", ids, true).Distinct("user_id").Count(&snap.Members).Error; e != nil {
		return halt, expansion, e
	}
	stuck, stuckErr := releaseStuckRooms(db, cohort, now)
	snap.Stuck, snap.StuckKnown = stuck, stuckErr == nil
	if stuckErr != nil {
		slog.Warn("release guard could not read the outbox", "error_class", "database")
	}
	if snap.Tracks, snap.PerCompany, e = loadReleaseSnapshot(db, now.Add(-time.Duration(th.HaltWindowSeconds)*time.Second)); e != nil {
		return halt, expansion, e
	}
	halt = evaluateReleaseSLO(th, snap, true)
	if snap.Tracks, snap.PerCompany, e = loadReleaseSnapshot(db, now.Add(-time.Duration(th.ExpansionWindowSeconds)*time.Second)); e != nil {
		return halt, expansion, e
	}
	return halt, evaluateReleaseSLO(th, snap, false), nil
}

// releaseExpected are answers that say a feature is not set up here. They are
// a deployment's configuration, not a failure of the release.
var releaseExpected = map[string]bool{
	"calls_unconfigured": true, "media_unconfigured": true, "scanner_unconfigured": true, "mfa_unconfigured": true,
	"web_push_unavailable": true, "email_unavailable": true, "media_resumable_unavailable": true, "credential_retry_unavailable": true,
}

// observeReleaseSocket counts one outcome of a v2 socket: a success once it
// has lived releaseStableSocket or ended properly, a failure when the server
// closed it because of a fault or it was cut off before that. The returned
// function runs when the socket ends.
func (s *Server) observeReleaseSocket(c *gatewayConn) func() {
	outcome := func(status int) {
		s.release.observe(releaseObservation{Class: releaseClassConnect, Status: status, Company: c.companyID, User: c.userID})
	}
	var once sync.Once
	stable := time.AfterFunc(releaseStableSocket, func() { once.Do(func() { outcome(http.StatusOK) }) })
	return func() {
		stable.Stop()
		counted := true
		once.Do(func() { counted = false })
		switch {
		case c.fault.Load():
			outcome(http.StatusInternalServerError)
		case counted:
		case c.cut.Load():
			outcome(http.StatusInternalServerError)
		default:
			outcome(http.StatusOK)
		}
	}
}

// cohortIDs lists the companies of a cohort set, sorted.
func cohortIDs(cohort map[string]bool) []string {
	ids := make([]string, 0, len(cohort))
	for id, on := range cohort {
		if on {
			ids = append(ids, id)
		}
	}
	sort.Strings(ids)
	return ids
}
