package platform

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/coder/websocket"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T056: the Connect 2.0 release cohort (migration 97).
//
// The release cohort answers WHO gets Connect 2.0. It is a platform-wide
// operator control, not a tenant setting: only a platform administrator
// changes it, and every change is audited in connect_release_audits (actions
// carry the "connect:" prefix). T050's tenant feature flags answer a
// different question (WHAT a company's leadership turned on) and stay
// separate; a surface that needs both checks both (see the T056 report).
//
// Evaluation, in order, fails closed:
//   - the gate is not enforced (CONNECT_RELEASE_GATE=off, the non-production
//     default): every tenant keeps the current behaviour, nothing is read;
//   - no cohort row, a read error or an unknown cohort: not in the cohort;
//   - kill switch engaged: not in the cohort;
//   - tenant on the deny list: not in the cohort;
//   - tenant on the allow list: in the cohort;
//   - otherwise in the cohort when its stable hash bucket is below the
//     percentage (0, 5, 25 or 100; growing the percentage only adds tenants).
//
// Gated surface: the v2 realtime gateway (gateway_v2 in the plan's rollout
// list). A tenant outside the cohort gets the same 404 as a server with the
// gateway disabled, so web and mobile fall back to the v1 conversation
// stream they already support. Clients also read the decision, additively,
// from GET connect/v2/capabilities ("release"); older builds ignore it.

const (
	releaseCohortConnect2 = "connect_2_0"
	// releaseSystemActor is the audit actor of automatic SLO actions.
	releaseSystemActor = "system:slo-guard"
	releaseBuckets     = 10000
	releaseDefaultSoak = 24 * time.Hour
)

// releaseLadder is the plan's rollout: internal test tenant (allow list),
// then 5% opt-in pilot, 25% and 100%.
var releaseLadder = []int{0, 5, 25, 100}

// ReleaseOptions configures the release cohort gate (T056).
type ReleaseOptions struct {
	// Enforce applies the cohort to gated surfaces. Off keeps every tenant
	// on the current behaviour (and ignores the kill switch).
	Enforce bool
	// MinSoak is the least time between two expansions (default 24 h: "at
	// least one representative working day").
	MinSoak time.Duration
	// GuardInterval is how often the SLO guard evaluates (default 1 min).
	GuardInterval time.Duration
}

func (o ReleaseOptions) minSoak() time.Duration {
	if o.MinSoak <= 0 {
		return releaseDefaultSoak
	}
	return o.MinSoak
}

// configureRelease reads CONNECT_RELEASE_GATE (enforce|off; default enforce
// in production, off elsewhere), CONNECT_RELEASE_MIN_SOAK and
// CONNECT_RELEASE_GUARD_INTERVAL (Go durations).
func configureRelease(options *Options) error {
	switch raw := strings.TrimSpace(os.Getenv("CONNECT_RELEASE_GATE")); raw {
	case "":
		options.Release.Enforce = options.Production
	case "enforce":
		options.Release.Enforce = true
	case "off":
		options.Release.Enforce = false
	default:
		return invalid("CONNECT_RELEASE_GATE must be enforce or off")
	}
	if raw := strings.TrimSpace(os.Getenv("CONNECT_RELEASE_MIN_SOAK")); raw != "" {
		d, e := time.ParseDuration(raw)
		if e != nil || d < time.Minute || d > 30*24*time.Hour {
			return invalid("CONNECT_RELEASE_MIN_SOAK must be a duration from 1m to 720h")
		}
		options.Release.MinSoak = d
	}
	if raw := strings.TrimSpace(os.Getenv("CONNECT_RELEASE_GUARD_INTERVAL")); raw != "" {
		d, e := time.ParseDuration(raw)
		if e != nil || d < 5*time.Second || d > time.Hour {
			return invalid("CONNECT_RELEASE_GUARD_INTERVAL must be a duration from 5s to 1h")
		}
		options.Release.GuardInterval = d
	}
	return nil
}

// ConnectReleaseCohort is the cohort configuration. No row: nobody is in.
type ConnectReleaseCohort struct {
	Cohort          string `gorm:"primaryKey;size:40"`
	Percentage      int    `gorm:"not null;default:0"`
	Killed          bool   `gorm:"not null;default:false"`
	KillReason      string `gorm:"size:300;not null"`
	ExpansionFrozen bool   `gorm:"not null;default:false"`
	FreezeReason    string `gorm:"size:300;not null"`
	Version         int64  `gorm:"not null;default:0"`
	// LastExpandedAt is the last time the cohort grew (soak clock).
	LastExpandedAt *time.Time
	UpdatedBy      string    `gorm:"size:80;not null"`
	UpdatedAt      time.Time `gorm:"not null"`
}

// ConnectReleaseTenant puts one tenant on the allow or deny list.
type ConnectReleaseTenant struct {
	Cohort    string    `gorm:"primaryKey;size:40"`
	CompanyID string    `gorm:"primaryKey;size:80"`
	Mode      string    `gorm:"size:10;not null"`
	ReviewRef string    `gorm:"size:200;not null"`
	UpdatedBy string    `gorm:"size:80;not null"`
	UpdatedAt time.Time `gorm:"not null"`
}

// ConnectReleaseAudit is one append-only cohort change.
type ConnectReleaseAudit struct {
	ID        string    `gorm:"primaryKey;size:80"`
	Cohort    string    `gorm:"size:40;not null;index:connect_release_audits_cohort,priority:1"`
	Actor     string    `gorm:"size:80;not null"`
	Action    string    `gorm:"size:60;not null"`
	Detail    string    `gorm:"type:text;not null"`
	CreatedAt time.Time `gorm:"not null;index:connect_release_audits_cohort,priority:2"`
}

// releaseBucket maps a tenant to 0..9999, stable for a cohort.
func releaseBucket(cohort, companyID string) int {
	sum := sha256.Sum256([]byte(cohort + "\x00" + companyID))
	return int(binary.BigEndian.Uint64(sum[:8]) % releaseBuckets)
}

func releaseInPercentage(bucket, percentage int) bool {
	return bucket < percentage*releaseBuckets/100
}

type releaseDecision struct {
	Enabled bool
	Reason  string
}

// evaluateReleaseGate is the cohort rule for one tenant. Callers treat an
// error as "not in the cohort".
func evaluateReleaseGate(tx *gorm.DB, cohort, cid string) (releaseDecision, error) {
	var row ConnectReleaseCohort
	if e := tx.Where("cohort=?", cohort).Limit(1).Find(&row).Error; e != nil {
		return releaseDecision{false, "unavailable"}, e
	}
	if row.Cohort == "" {
		return releaseDecision{false, "unconfigured"}, nil
	}
	if row.Killed {
		return releaseDecision{false, "kill_switch"}, nil
	}
	var tenant ConnectReleaseTenant
	if e := tx.Where("cohort=? AND company_id=?", cohort, cid).Limit(1).Find(&tenant).Error; e != nil {
		return releaseDecision{false, "unavailable"}, e
	}
	switch tenant.Mode {
	case "deny":
		return releaseDecision{false, "tenant_denied"}, nil
	case "allow":
		return releaseDecision{true, "allow_list"}, nil
	}
	if releaseInPercentage(releaseBucket(cohort, cid), row.Percentage) {
		return releaseDecision{true, "percentage"}, nil
	}
	return releaseDecision{false, "not_in_cohort"}, nil
}

// releaseOn is the gate as gated surfaces apply it, inside their own read.
func (s *Server) releaseOn(tx *gorm.DB, cid string) releaseDecision {
	if !s.opts.Release.Enforce {
		return releaseDecision{true, "not_enforced"}
	}
	// A savepoint: a failed read must not abort the caller's transaction.
	var d releaseDecision
	e := tx.Transaction(func(inner *gorm.DB) (e error) {
		d, e = evaluateReleaseGate(inner, releaseCohortConnect2, cid)
		return e
	})
	if e != nil {
		slog.Warn("release gate unavailable; keeping the current release", "error_class", "database")
		return releaseDecision{false, "unavailable"}
	}
	return d
}

// releaseCapability is the additive "release" field of connect/v2/capabilities.
func (s *Server) releaseCapability(tx *gorm.DB, cid string) map[string]any {
	return map[string]any{"cohort": releaseCohortConnect2, "enabled": s.releaseOn(tx, cid).Enabled, "enforced": s.opts.Release.Enforce}
}

// enforceReleaseOnGateway closes this replica's v2 sockets of tenants that
// are no longer in the cohort; they reconnect, get 404 and use v1.
func (s *Server) enforceReleaseOnGateway(ctx context.Context) {
	g := s.realtime
	if g == nil || !s.opts.Release.Enforce {
		return
	}
	g.mu.Lock()
	companies := map[string]bool{}
	for _, c := range g.conns {
		companies[c.companyID] = true
	}
	g.mu.Unlock()
	out := map[string]bool{}
	for cid := range companies {
		// An open socket is closed on a decision, not on a failed read (the
		// next guard tick retries; the gateway's own authority check closes
		// sockets when the database stays unavailable).
		d, e := evaluateReleaseGate(s.db.WithContext(ctx), releaseCohortConnect2, cid)
		if e == nil && !d.Enabled {
			out[cid] = true
		}
	}
	if len(out) == 0 {
		return
	}
	g.pass(func() {
		g.mu.Lock()
		victims := []*gatewayConn{}
		for _, c := range g.conns {
			if out[c.companyID] {
				victims = append(victims, c)
				for room := range c.subs {
					g.detach(c, room)
				}
			}
		}
		g.mu.Unlock()
		for _, c := range victims {
			g.closeWith(c, websocket.StatusServiceRestart, "Realtime v2 is not available for this workspace.", false)
		}
		if len(victims) > 0 {
			slog.Info("release gate closed v2 sockets", "connections", len(victims), "tenants", len(out))
		}
	})
}

// --- operator surface ---------------------------------------------------------

func (s *Server) releaseRoutes() {
	s.route("GET /api/platform/connect-release", s.releaseState)
	s.route("PUT /api/platform/connect-release", s.releaseSetPercentage)
	s.route("PUT /api/platform/connect-release/tenants/{tenant}", s.releaseSetTenant)
	s.route("POST /api/platform/connect-release/kill-switch", s.releaseKillSwitch)
	s.route("POST /api/platform/connect-release/expansion-freeze", s.releaseFreeze)
	s.route("POST /api/platform/connect-release/evaluate", s.releaseEvaluateNow)
}

// releaseAuthorize refuses everyone but a platform administrator before a
// handler does any work (releaseOperator checks again in its transaction).
func (s *Server) releaseAuthorize(r *http.Request) error {
	u, _, e := s.authenticate(r)
	if e != nil {
		return e
	}
	if !u.IsPlatformAdmin {
		return denied()
	}
	return nil
}

// releaseOperator runs fn for a platform administrator only, re-fencing the
// session and account inside the transaction (a demoted operator or a
// revoked session cannot race a change in).
func (s *Server) releaseOperator(r *http.Request, fn func(tx *gorm.DB, u User) error) error {
	u, _, e := s.authenticate(r)
	if e != nil {
		return e
	}
	if !u.IsPlatformAdmin {
		return denied()
	}
	return s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		raw, e := sessionToken(r)
		if e != nil {
			return e
		}
		var session SessionRecord
		if e := lockCommunicationRow(tx, "SHARE").First(&session, "token_hash=?", hashToken(raw)).Error; e != nil {
			return unauthenticated()
		}
		current, e := fenceSessionUser(tx, session, "SHARE")
		if e != nil {
			return e
		}
		if !current.IsPlatformAdmin {
			return denied()
		}
		return fn(tx, current)
	})
}

func releaseAudit(tx *gorm.DB, actor, action string, detail map[string]any) error {
	b, e := json.Marshal(detail)
	if e != nil {
		return e
	}
	slog.Info("connect release change", "action", action, "actor", actor)
	return tx.Create(&ConnectReleaseAudit{ID: newID("rla"), Cohort: releaseCohortConnect2, Actor: actor, Action: action, Detail: string(b), CreatedAt: time.Now().UTC()}).Error
}

func releaseCohortJSON(c ConnectReleaseCohort) map[string]any {
	return map[string]any{"percentage": c.Percentage, "killed": c.Killed, "killReason": c.KillReason, "expansionFrozen": c.ExpansionFrozen, "freezeReason": c.FreezeReason, "version": c.Version}
}

// lockReleaseCohort reads the cohort row for update; a missing row is the
// zero configuration (version 0).
func lockReleaseCohort(tx *gorm.DB) (ConnectReleaseCohort, error) {
	var row ConnectReleaseCohort
	e := lockCommunicationRow(tx, "UPDATE").Where("cohort=?", releaseCohortConnect2).Limit(1).Find(&row).Error
	if row.Cohort == "" {
		row = ConnectReleaseCohort{Cohort: releaseCohortConnect2}
	}
	return row, e
}

// ensureReleaseCohort locks the cohort row for an operator change, creating
// the empty configuration first: without a row there is nothing to lock, and
// two first writes could overwrite each other (losing a kill switch).
func ensureReleaseCohort(tx *gorm.DB) (ConnectReleaseCohort, error) {
	empty := ConnectReleaseCohort{Cohort: releaseCohortConnect2, UpdatedAt: time.Now().UTC()}
	if e := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&empty).Error; e != nil {
		return empty, e
	}
	return lockReleaseCohort(tx)
}

func saveReleaseCohort(tx *gorm.DB, row *ConnectReleaseCohort, actor string) error {
	row.Version++
	row.UpdatedBy, row.UpdatedAt = actor, time.Now().UTC()
	return tx.Save(row).Error
}

func expansionBlocked(reason string) error {
	return &apiError{409, "expansion_blocked", "Cohort expansion is blocked: " + reason, nil}
}

// expansionAllowed applies the expansion rules that do not depend on SLO
// data; checkSLO adds the evidence rule.
func (s *Server) expansionAllowed(row ConnectReleaseCohort, now time.Time, evidence releaseEvaluation, checkSLO bool) error {
	if row.Killed {
		return expansionBlocked("the kill switch is engaged; reconcile and release it first.")
	}
	if row.ExpansionFrozen {
		return expansionBlocked("expansion is frozen (" + row.FreezeReason + ").")
	}
	if !checkSLO {
		return nil
	}
	if row.LastExpandedAt != nil && now.Sub(*row.LastExpandedAt) < s.opts.Release.minSoak() {
		return expansionBlocked("the soak period since the last expansion has not elapsed.")
	}
	if evidence.Status != releaseHealthy {
		return expansionBlocked("SLO evidence is " + evidence.Status + " (" + evidence.summary() + ").")
	}
	return nil
}

func (s *Server) releaseState(w http.ResponseWriter, r *http.Request) error {
	w.Header().Set("Cache-Control", "no-store")
	if e := s.releaseAuthorize(r); e != nil {
		return e
	}
	now := time.Now()
	halt, expansion := s.releaseEvaluations(r.Context(), now)
	var out map[string]any
	e := s.releaseOperator(r, func(tx *gorm.DB, _ User) error {
		var row ConnectReleaseCohort
		if e := tx.Where("cohort=?", releaseCohortConnect2).Limit(1).Find(&row).Error; e != nil {
			return e
		}
		var tenants []ConnectReleaseTenant
		if e := tx.Where("cohort=?", releaseCohortConnect2).Order("company_id").Find(&tenants).Error; e != nil {
			return e
		}
		var audits []ConnectReleaseAudit
		if e := tx.Where("cohort=?", releaseCohortConnect2).Order("created_at DESC, id DESC").Limit(50).Find(&audits).Error; e != nil {
			return e
		}
		tenantRows := make([]map[string]any, 0, len(tenants))
		for _, t := range tenants {
			tenantRows = append(tenantRows, map[string]any{"companyId": t.CompanyID, "mode": t.Mode, "reviewRef": t.ReviewRef, "updatedBy": t.UpdatedBy, "updatedAt": t.UpdatedAt})
		}
		auditRows := make([]map[string]any, 0, len(audits))
		for _, a := range audits {
			auditRows = append(auditRows, map[string]any{"id": a.ID, "actor": a.Actor, "action": a.Action, "detail": json.RawMessage(a.Detail), "createdAt": a.CreatedAt})
		}
		out = releaseCohortJSON(row)
		out["cohort"], out["configured"], out["enforced"] = releaseCohortConnect2, row.Version > 0, s.opts.Release.Enforce
		out["lastExpandedAt"], out["updatedBy"], out["updatedAt"] = row.LastExpandedAt, row.UpdatedBy, row.UpdatedAt
		out["ladder"], out["minSoakSeconds"] = releaseLadder, int64(s.opts.Release.minSoak().Seconds())
		out["tenants"], out["audit"] = tenantRows, auditRows
		out["halt"], out["expansion"] = halt, expansion
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

func (s *Server) releaseSetPercentage(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedVersion int64  `json:"expectedVersion"`
		Percentage      int    `json:"percentage"`
		ReviewRef       string `json:"reviewRef"`
	}
	if e := s.releaseAuthorize(r); e != nil {
		return e
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := time.Now()
	_, evidence := s.releaseEvaluations(r.Context(), now)
	var row ConnectReleaseCohort
	e := s.releaseOperator(r, func(tx *gorm.DB, u User) error {
		if !clean(input.ReviewRef, 200) {
			return invalid("Name the release review (ticket or decision record) in reviewRef.")
		}
		step := -1
		for i, p := range releaseLadder {
			if p == input.Percentage {
				step = i
			}
		}
		if step < 0 {
			return invalid("percentage must be one of 0, 5, 25 or 100.")
		}
		var e error
		if row, e = ensureReleaseCohort(tx); e != nil {
			return e
		}
		if row.Version != input.ExpectedVersion {
			return conflict()
		}
		before := row.Percentage
		if input.Percentage == before {
			return nil
		}
		if input.Percentage > before {
			current := 0
			for i, p := range releaseLadder {
				if p == before {
					current = i
				}
			}
			if step != current+1 {
				return invalid("Expand one step at a time: 0, 5, 25, then 100.")
			}
			if before == 0 {
				var allowed int64
				if e := tx.Model(&ConnectReleaseTenant{}).Where("cohort=? AND mode=?", releaseCohortConnect2, "allow").Count(&allowed).Error; e != nil {
					return e
				}
				if allowed == 0 || row.LastExpandedAt == nil {
					return expansionBlocked("start with an internal test tenant on the allow list.")
				}
			}
			if e := s.expansionAllowed(row, now, evidence, true); e != nil {
				return e
			}
			at := now.UTC()
			row.LastExpandedAt = &at
		}
		row.Percentage = input.Percentage
		if e := saveReleaseCohort(tx, &row, u.ID); e != nil {
			return e
		}
		return releaseAudit(tx, u.ID, "connect:release_percentage_changed", map[string]any{"before": before, "after": input.Percentage, "reviewRef": input.ReviewRef, "evidence": evidence.Status})
	})
	if e != nil {
		return e
	}
	s.enforceReleaseOnGateway(r.Context())
	return respond(w, 200, releaseCohortJSON(row))
}

func (s *Server) releaseSetTenant(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedVersion int64  `json:"expectedVersion"`
		Mode            string `json:"mode"`
		ReviewRef       string `json:"reviewRef"`
	}
	if e := s.releaseAuthorize(r); e != nil {
		return e
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	tenantID := r.PathValue("tenant")
	now := time.Now()
	_, evidence := s.releaseEvaluations(r.Context(), now)
	var row ConnectReleaseCohort
	e := s.releaseOperator(r, func(tx *gorm.DB, u User) error {
		if !in(input.Mode, "allow", "deny", "none") {
			return invalid("mode must be allow, deny or none.")
		}
		if !clean(input.ReviewRef, 200) {
			return invalid("Name the release review (ticket or decision record) in reviewRef.")
		}
		var company Company
		if e := tx.Where("id=?", tenantID).Limit(1).Find(&company).Error; e != nil {
			return e
		}
		if company.ID == "" {
			return missing()
		}
		var e error
		if row, e = ensureReleaseCohort(tx); e != nil {
			return e
		}
		if row.Version != input.ExpectedVersion {
			return conflict()
		}
		var current ConnectReleaseTenant
		if e := tx.Where("cohort=? AND company_id=?", releaseCohortConnect2, tenantID).Limit(1).Find(&current).Error; e != nil {
			return e
		}
		before := current.Mode
		if before == "" {
			before = "none"
		}
		if before == input.Mode {
			return nil
		}
		// Expansion: adding an allow entry, or lifting a deny entry.
		if input.Mode == "allow" || before == "deny" {
			var allowed int64
			if e := tx.Model(&ConnectReleaseTenant{}).Where("cohort=? AND mode=?", releaseCohortConnect2, "allow").Count(&allowed).Error; e != nil {
				return e
			}
			// The first internal test tenant needs no SLO history yet.
			first := allowed == 0 && row.Percentage == 0 && input.Mode == "allow"
			if e := s.expansionAllowed(row, now, evidence, !first); e != nil {
				return e
			}
			at := now.UTC()
			row.LastExpandedAt = &at
		}
		if e := saveReleaseCohort(tx, &row, u.ID); e != nil {
			return e
		}
		if input.Mode == "none" {
			if e := tx.Where("cohort=? AND company_id=?", releaseCohortConnect2, tenantID).Delete(&ConnectReleaseTenant{}).Error; e != nil {
				return e
			}
		} else if e := tx.Save(&ConnectReleaseTenant{Cohort: releaseCohortConnect2, CompanyID: tenantID, Mode: input.Mode, ReviewRef: input.ReviewRef, UpdatedBy: u.ID, UpdatedAt: now.UTC()}).Error; e != nil {
			return e
		}
		return releaseAudit(tx, u.ID, "connect:release_tenant_changed", map[string]any{"companyId": tenantID, "before": before, "after": input.Mode, "reviewRef": input.ReviewRef, "evidence": evidence.Status})
	})
	if e != nil {
		return e
	}
	s.enforceReleaseOnGateway(r.Context())
	return respond(w, 200, map[string]any{"companyId": tenantID, "mode": input.Mode, "version": row.Version})
}

// releaseKillSwitch engages the global kill switch at once (no version: an
// emergency must not lose a race), or releases it after reconciliation and
// only while no critical threshold is breached.
func (s *Server) releaseKillSwitch(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Engaged    bool   `json:"engaged"`
		Reason     string `json:"reason"`
		Reconciled bool   `json:"reconciled"`
	}
	if e := s.releaseAuthorize(r); e != nil {
		return e
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	halt, _ := s.releaseEvaluations(r.Context(), time.Now())
	var row ConnectReleaseCohort
	e := s.releaseOperator(r, func(tx *gorm.DB, u User) error {
		if !clean(input.Reason, 300) {
			return invalid("Give the incident or decision reference in reason.")
		}
		var e error
		if row, e = ensureReleaseCohort(tx); e != nil {
			return e
		}
		if row.Killed == input.Engaged {
			return nil
		}
		if !input.Engaged {
			if !input.Reconciled {
				return &apiError{409, "reconcile_first", "Reconcile (runbook: incident and kill switch) and confirm with reconciled: true before releasing the kill switch.", nil}
			}
			if halt.Status == releaseCritical {
				return &apiError{409, "slo_breached", "A critical threshold is still breached (" + halt.summary() + ").", nil}
			}
		}
		row.Killed, row.KillReason = input.Engaged, ""
		if input.Engaged {
			row.KillReason = input.Reason
		}
		if e := saveReleaseCohort(tx, &row, u.ID); e != nil {
			return e
		}
		return releaseAudit(tx, u.ID, "connect:release_kill_switch", map[string]any{"engaged": input.Engaged, "reason": input.Reason, "reconciled": input.Reconciled, "halt": halt.Status})
	})
	if e != nil {
		return e
	}
	s.enforceReleaseOnGateway(r.Context())
	out := releaseCohortJSON(row)
	// The switch has no effect on a deployment that does not enforce the gate.
	out["enforced"] = s.opts.Release.Enforce
	return respond(w, 200, out)
}

// releaseFreeze sets or clears the expansion freeze. Clearing needs the halt
// window free of warnings and critical breaches.
func (s *Server) releaseFreeze(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Frozen bool   `json:"frozen"`
		Reason string `json:"reason"`
	}
	if e := s.releaseAuthorize(r); e != nil {
		return e
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	halt, _ := s.releaseEvaluations(r.Context(), time.Now())
	var row ConnectReleaseCohort
	e := s.releaseOperator(r, func(tx *gorm.DB, u User) error {
		if !clean(input.Reason, 300) {
			return invalid("Give the review or incident reference in reason.")
		}
		var e error
		if row, e = ensureReleaseCohort(tx); e != nil {
			return e
		}
		if row.ExpansionFrozen == input.Frozen {
			return nil
		}
		if !input.Frozen && (halt.Status == releaseWarning || halt.Status == releaseCritical) {
			return &apiError{409, "slo_breached", "Thresholds are still breached (" + halt.summary() + ").", nil}
		}
		row.ExpansionFrozen, row.FreezeReason = input.Frozen, ""
		if input.Frozen {
			row.FreezeReason = input.Reason
		}
		if e := saveReleaseCohort(tx, &row, u.ID); e != nil {
			return e
		}
		return releaseAudit(tx, u.ID, "connect:release_expansion_freeze", map[string]any{"frozen": input.Frozen, "reason": input.Reason, "halt": halt.Status})
	})
	if e != nil {
		return e
	}
	return respond(w, 200, releaseCohortJSON(row))
}

// releaseEvaluateNow runs one guard tick on this replica (operator only).
func (s *Server) releaseEvaluateNow(w http.ResponseWriter, r *http.Request) error {
	if e := s.releaseOperator(r, func(*gorm.DB, User) error { return nil }); e != nil {
		return e
	}
	now := time.Now()
	halt, e := s.releaseGuardTick(r.Context(), now)
	if e != nil {
		return e
	}
	_, expansion := s.releaseEvaluations(r.Context(), now)
	return respond(w, 200, map[string]any{"halt": halt, "expansion": expansion})
}

// releaseGuardTick evaluates the halt window and acts: a critical breach
// engages the kill switch, a warning freezes expansion. Each action is
// audited once (an engaged switch or a frozen cohort is left as it is). A
// cohort that was never configured is left alone: nobody is in it.
func (s *Server) releaseGuardTick(ctx context.Context, now time.Time) (releaseEvaluation, error) {
	halt, _ := s.releaseEvaluations(ctx, now)
	if halt.Status == releaseWarning || halt.Status == releaseCritical {
		slog.Error("connect release SLO breach", "status", halt.Status, "rules", halt.summary())
		e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			row, e := lockReleaseCohort(tx)
			if e != nil || row.Version == 0 {
				return e
			}
			reason := "auto-halt: " + halt.summary()
			if len(reason) > 300 {
				reason = reason[:300]
			}
			switch {
			case halt.Status == releaseCritical && !row.Killed:
				row.Killed, row.KillReason = true, reason
				if e := saveReleaseCohort(tx, &row, releaseSystemActor); e != nil {
					return e
				}
				return releaseAudit(tx, releaseSystemActor, "connect:release_auto_halt", map[string]any{"findings": halt.Findings, "windowSeconds": halt.WindowSeconds})
			case halt.Status == releaseWarning && !row.ExpansionFrozen && !row.Killed:
				row.ExpansionFrozen, row.FreezeReason = true, reason
				if e := saveReleaseCohort(tx, &row, releaseSystemActor); e != nil {
					return e
				}
				return releaseAudit(tx, releaseSystemActor, "connect:release_auto_freeze", map[string]any{"findings": halt.Findings, "windowSeconds": halt.WindowSeconds})
			}
			return nil
		})
		if e != nil {
			return halt, e
		}
	}
	s.enforceReleaseOnGateway(ctx)
	return halt, nil
}

// RunReleaseGuard evaluates the SLO thresholds on an interval until ctx ends.
func (s *Server) RunReleaseGuard(ctx context.Context) {
	interval := s.opts.Release.GuardInterval
	if interval <= 0 {
		interval = time.Minute
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			if _, e := s.releaseGuardTick(ctx, now); e != nil && !errors.Is(e, context.Canceled) {
				slog.Error("connect release guard failed", "error_class", "database")
			}
		}
	}
}
