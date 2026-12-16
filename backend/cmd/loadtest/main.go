// loadtest is the Connect 2.0 scale and reliability harness (T053). It drives a
// running server with demo accounts, measures p50/p95/p99 latency and error
// rate per scenario against the plan's targets, and writes results.json and
// summary.md. Real target-scale runs are lab-gated; see
// docs/connect-2.0/runbooks/SCALE_RELIABILITY.md.
//
//	LOADTEST_BASE_URL=http://127.0.0.1:18080 LOADTEST_ACCOUNTS=a@x,b@x LOADTEST_PASSWORD=... \
//	  go run ./cmd/loadtest -tier smoke
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"os"
	"os/signal"
	"runtime"
	"time"
)

func main() {
	if e := run(); e != nil {
		fmt.Fprintln(os.Stderr, "loadtest:", e)
		os.Exit(1)
	}
}

func run() error {
	cfg, e := parseConfig(os.Args[1:], os.Getenv)
	if e != nil {
		return e
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	cl := NewClient(cfg.BaseURL, cfg.CompanyID)
	var accts []*Account
	for _, email := range cfg.Accounts {
		a, company, e := cl.Login(ctx, email, cfg.Password)
		if e != nil {
			return e
		}
		if cl.CompanyID == "" {
			cl.CompanyID = company
		}
		accts = append(accts, a)
	}
	if cl.CompanyID == "" {
		return fmt.Errorf("accounts have no company; set LOADTEST_COMPANY_ID")
	}
	var id [4]byte
	_, _ = rand.Read(id[:])
	env := &Env{Cfg: cfg, Cl: cl, Accts: accts, RunID: hex.EncodeToString(id[:])}
	rep := Report{Started: time.Now().UTC(), EnvClass: cfg.EnvClass, Tier: cfg.Tier, BaseHost: hostOnly(cfg.BaseURL), Go: runtime.Version(), CPUs: runtime.NumCPU(), RunID: env.RunID}
	for _, name := range cfg.Scenarios {
		if ctx.Err() != nil {
			break
		}
		fmt.Printf("== %s\n", name)
		var r ScenarioResult
		switch name {
		case "fanout":
			r = runFanout(ctx, env, false, name)
		case "reconnect":
			r = runFanout(ctx, env, true, name)
		case "search":
			r = runSearch(ctx, env)
		case "notifications":
			r = runNotifications(ctx, env)
		case "upload":
			r = runUpload(ctx, env)
		case "chaos_gateway":
			r = runChaos(ctx, env, name, cfg.ChaosRestart, "gateway_restart", "LOADTEST_CHAOS_RESTART_CMD")
		case "chaos_db":
			r = runChaos(ctx, env, name, cfg.ChaosDB, "db_failover", "LOADTEST_CHAOS_DB_CMD")
		case "stage_audience":
			r = runStageAudience(ctx, env)
		default:
			r = stubScenario(name)
		}
		fmt.Printf("   %s %s\n", r.Status, r.Reason)
		rep.Scenarios = append(rep.Scenarios, r)
	}
	rep.Finished = time.Now().UTC()
	rep.Overall = rep.overall()
	if e := rep.Write(cfg.OutDir); e != nil {
		return e
	}
	fmt.Printf("results: %s/results.json, %s/summary.md (overall %s, class %s)\n", cfg.OutDir, cfg.OutDir, rep.Overall, rep.EnvClass)
	if rep.Overall == "fail" || rep.Overall == "error" {
		os.Exit(2)
	}
	return nil
}
