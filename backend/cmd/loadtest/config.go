package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config is one harness run. Tier presets set the load shape; every field can
// be overridden by a flag. Credentials come only from the environment.
type Config struct {
	BaseURL   string
	CompanyID string
	Accounts  []string
	Password  string // LOADTEST_PASSWORD; never printed or written to reports
	Tier      string
	Scenarios []string
	EnvClass  string // "local-smoke" or "lab": labels the report

	Sockets        int
	Rooms          int
	Duration       time.Duration
	Rate           float64 // sustained messages per second across all rooms
	BurstRate      float64
	BurstSeconds   int
	HotShare       float64 // share of sends to the hot channel
	ReconnectPct   float64 // fraction of sockets reconnected per ReconnectEvery
	ReconnectEvery time.Duration
	RetryPct       float64 // share of sends retried with the same clientMessageId
	Workers        int     // closed-loop workers for search/notification/upload
	UploadMiB      int
	CorpusMsgs     int // declared synthetic corpus size, for the search SLO label
	SearchSeed     int
	ChaosRestart   string // shell command that restarts the gateway/app
	ChaosDB        string // shell command that interrupts and restores PostgreSQL
	ChaosAfter     time.Duration
	OutDir         string
	SampleEvery    time.Duration
}

type tier struct {
	Sockets, Rooms, BurstSeconds, Workers int
	Rate, BurstRate                       float64
	Duration                              time.Duration
	ReconnectPct                          float64
	ReconnectEvery                        time.Duration
}

// Tiers: pilot and scale are the plan's agreed numbers (04_DELIVERY_AND_GATES.md
// and E029); smoke is a local sanity size and is never evidence.
var tiers = map[string]tier{
	"smoke": {Sockets: 30, Rooms: 4, BurstSeconds: 5, Workers: 6, Rate: 5, BurstRate: 12, Duration: 60 * time.Second, ReconnectPct: 0.10, ReconnectEvery: 10 * time.Second},
	"pilot": {Sockets: 150, Rooms: 10, BurstSeconds: 30, Workers: 20, Rate: 10, BurstRate: 30, Duration: 15 * time.Minute, ReconnectPct: 0.10, ReconnectEvery: time.Minute},
	"scale": {Sockets: 2000, Rooms: 50, BurstSeconds: 30, Workers: 100, Rate: 50, BurstRate: 150, Duration: 30 * time.Minute, ReconnectPct: 0.10, ReconnectEvery: time.Minute},
}

var allScenarios = []string{"fanout", "reconnect", "search", "notifications", "upload", "chaos_gateway", "chaos_db", "call_join", "meeting_fanout"}

func splitList(s string) []string {
	var out []string
	for _, v := range strings.Split(s, ",") {
		if v = strings.TrimSpace(v); v != "" {
			out = append(out, v)
		}
	}
	return out
}

func envDefault(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

// parseConfig reads flags then the environment. args excludes the program name.
func parseConfig(args []string, getenv func(string) string) (Config, error) {
	fs := flag.NewFlagSet("loadtest", flag.ContinueOnError)
	var c Config
	tierName := fs.String("tier", "smoke", "load tier: smoke | pilot | scale")
	scenarios := fs.String("scenarios", "fanout,reconnect,search,notifications,upload", "comma list; all: "+strings.Join(allScenarios, ","))
	sockets := fs.Int("sockets", 0, "concurrent websockets (0 = tier default)")
	rooms := fs.Int("rooms", 0, "rooms (0 = tier default)")
	duration := fs.Duration("duration", 0, "duration of each scenario (0 = tier default); e.g. 8h for the soak")
	rate := fs.Float64("rate", 0, "sustained msg/s (0 = tier default)")
	burst := fs.Float64("burst-rate", 0, "burst msg/s (0 = tier default)")
	workers := fs.Int("workers", 0, "closed-loop workers for search/notifications/upload (0 = tier default)")
	hot := fs.Float64("hot-share", 0.5, "share of sends to the hot channel")
	retry := fs.Float64("retry-pct", 0.05, "share of sends re-posted with the same clientMessageId to prove idempotency")
	upload := fs.Int("upload-mib", 2, "upload size in MiB")
	seed := fs.Int("search-seed", 50, "messages seeded before the search scenario")
	chaosAfter := fs.Duration("chaos-after", 0, "delay before injecting chaos (0 = a third of the duration)")
	out := fs.String("out", "loadtest-out", "output directory for results.json and summary.md")
	sample := fs.Duration("sample-every", 30*time.Second, "gateway stats sampling interval (platform admin accounts only)")
	if e := fs.Parse(args); e != nil {
		return c, e
	}
	t, ok := tiers[*tierName]
	if !ok {
		return c, fmt.Errorf("unknown tier %q (smoke, pilot, scale)", *tierName)
	}
	pick := func(v, d int) int {
		if v > 0 {
			return v
		}
		return d
	}
	c = Config{
		BaseURL: strings.TrimRight(getenv("LOADTEST_BASE_URL"), "/"), CompanyID: getenv("LOADTEST_COMPANY_ID"),
		Accounts: splitList(getenv("LOADTEST_ACCOUNTS")), Password: getenv("LOADTEST_PASSWORD"),
		Tier: *tierName, Scenarios: splitList(*scenarios), EnvClass: envDefaultFn(getenv, "LOADTEST_ENV_CLASS", "local-smoke"),
		Sockets: pick(*sockets, t.Sockets), Rooms: pick(*rooms, t.Rooms), Duration: t.Duration,
		Rate: t.Rate, BurstRate: t.BurstRate, BurstSeconds: t.BurstSeconds, HotShare: *hot,
		ReconnectPct: t.ReconnectPct, ReconnectEvery: t.ReconnectEvery, RetryPct: *retry,
		Workers: pick(*workers, t.Workers), UploadMiB: *upload, SearchSeed: *seed,
		ChaosRestart: getenv("LOADTEST_CHAOS_RESTART_CMD"), ChaosDB: getenv("LOADTEST_CHAOS_DB_CMD"),
		ChaosAfter: *chaosAfter, OutDir: *out, SampleEvery: *sample,
	}
	if *duration > 0 {
		c.Duration = *duration
	}
	if *rate > 0 {
		c.Rate = *rate
	}
	if *burst > 0 {
		c.BurstRate = *burst
	}
	if v := getenv("LOADTEST_CORPUS_MESSAGES"); v != "" {
		c.CorpusMsgs, _ = strconv.Atoi(v)
	}
	return c, c.validate()
}

func envDefaultFn(getenv func(string) string, name, fallback string) string {
	if v := getenv(name); v != "" {
		return v
	}
	return fallback
}

func (c Config) validate() error {
	switch {
	case c.BaseURL == "":
		return errors.New("LOADTEST_BASE_URL is required")
	case len(c.Accounts) < 2:
		return errors.New("LOADTEST_ACCOUNTS needs at least two demo account emails (comma separated)")
	case c.Password == "":
		return errors.New("LOADTEST_PASSWORD is required (the seeded demo account password; it is never stored)")
	case c.EnvClass != "local-smoke" && c.EnvClass != "lab":
		return errors.New("LOADTEST_ENV_CLASS must be local-smoke or lab")
	case c.Sockets < 1 || c.Rooms < 1 || c.Rooms > 100 || c.Workers < 1:
		return errors.New("sockets, rooms (1-100) and workers must be positive")
	case c.HotShare < 0 || c.HotShare > 1 || c.RetryPct < 0 || c.RetryPct > 1 || c.ReconnectPct < 0 || c.ReconnectPct > 1:
		return errors.New("hot-share, retry-pct and reconnect fractions must be between 0 and 1")
	case c.Duration < 5*time.Second:
		return errors.New("duration must be at least 5s")
	}
	for _, s := range c.Scenarios {
		found := false
		for _, a := range allScenarios {
			found = found || a == s
		}
		if !found {
			return fmt.Errorf("unknown scenario %q", s)
		}
	}
	return nil
}

// rateAt returns the target message rate at elapsed time: the sustained rate
// with one burst window starting at half of the run.
func (c Config) rateAt(elapsed time.Duration) float64 {
	start := c.Duration / 2
	if c.BurstSeconds > 0 && elapsed >= start && elapsed < start+time.Duration(c.BurstSeconds)*time.Second {
		return c.BurstRate
	}
	return c.Rate
}

// roomShare returns each room's share of sends: room 0 is the hot channel.
func (c Config) roomShare(i int) float64 {
	if c.Rooms == 1 {
		return 1
	}
	if i == 0 {
		return c.HotShare
	}
	return (1 - c.HotShare) / float64(c.Rooms-1)
}
