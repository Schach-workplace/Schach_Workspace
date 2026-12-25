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
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T056: the Connect 2.0 release cohort (migration 102).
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
	Cohort     string `gorm:"primaryKey;size:40"`
	Percentage int    `gorm:"not null;default:0"`
	Killed     bool   `gorm:"not null;default:false"`
	// KillReasons and FreezeReasons list every open reason (JSON): a second
	// incident is added to the first, never hidden by it.
	KillReasons     string `gorm:"type:text;not null"`
	ExpansionFrozen bool   `gorm:"not null;default:false"`
	FreezeReasons   string `gorm:"type:text;not null"`
	// MinClientCapability is the least client capability that may use v2; a
	// client that does not identify itself has 0.
	MinClientCapability int   `gorm:"not null;default:0"`
	Version             int64 `gorm:"not null;default:0"`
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

// releaseReason is one open reason of the kill switch or the freeze.
type releaseReason struct {
	Reason string    `json:"reason"`
	Actor  string    `json:"actor"`
	At     time.Time `json:"at"`
}

// releaseMaxReasons bounds the open list; every engage is also audited.
const releaseMaxReasons = 50

func releaseReasons(raw string) []releaseReason {
	out := []releaseReason{}
	_ = json.Unmarshal([]byte(raw), &out)
	return out
}

func addReleaseReason(raw, reason, actor string) string {
	list := append(releaseReasons(raw), releaseReason{reason, actor, time.Now().UTC()})
	if len(list) > releaseMaxReasons {
		list = append(list[:1], list[len(list)-releaseMaxReasons+1:]...)
	}
	b, _ := json.Marshal(list)
	return string(b)
}

func releaseReasonBy(raw, actor string) bool {
	for _, r := range releaseReasons(raw) {
		if r.Actor == actor {
			return true
		}
	}
	return false
}

// releaseClientCapability is the capability of the clients built from this
// source (CONNECT_CLIENT_CAPABILITY in shared/communication/clientInfo.ts).
const releaseClientCapability = 1

var releaseClientPattern = regexp.MustCompile(`^(?:web|ios|android)/\d{1,4}(?:\.\d{1,4}){0,3} cap=(\d{1,3})$`)

// requestClientCapability reads the X-Schach-Client header, or the `client`
// query value a browser uses on a WebSocket. Anything missing or malformed is
// an old client (0). It is a compatibility statement, never authorization.
func requestClientCapability(r *http.Request) int {
	raw := r.Header.Get("X-Schach-Client")
	if raw == "" {
		raw = r.URL.Query().Get("client")
	}
	m := releaseClientPattern.FindStringSubmatch(raw)
	if m == nil {
		return 0
	}
	n, _ := strconv.Atoi(m[1])
	return n
}

// releaseCompanies says for every company whether it is in the cohort now,
// and whether it would be without the kill switch.
func (s *Server) releaseCompanies(db *gorm.DB) (now, configured map[string]bool, e error) {
	var ids []string
	if e = db.Model(&Company{}).Pluck("id", &ids).Error; e != nil {
		return nil, nil, e
	}
	var row ConnectReleaseCohort
	if e = db.Where("cohort=?", releaseCohortConnect2).Limit(1).Find(&row).Error; e != nil {
		return nil, nil, e
	}
	var tenants []ConnectReleaseTenant
	if e = db.Where("cohort=?", releaseCohortConnect2).Find(&tenants).Error; e != nil {
		return nil, nil, e
	}
	modes := map[string]string{}
	for _, t := range tenants {
		modes[t.CompanyID] = t.Mode
	}
	now, configured = make(map[string]bool, len(ids)), make(map[string]bool, len(ids))
	live := row
	live.Killed = false
	for _, id := range ids {
		now[id] = !s.opts.Release.Enforce || releaseTenantDecision(row, modes[id], id).Enabled
		configured[id] = !s.opts.Release.Enforce || releaseTenantDecision(live, modes[id], id).Enabled
	}
	return now, configured, nil
}

// evaluateReleaseGate is the cohort rule for one tenant and one client.
// Callers treat an error as "not in the cohort".
func evaluateReleaseGate(tx *gorm.DB, cohort, cid string, capability int) (releaseDecision, error) {
	var row ConnectReleaseCohort
	if e := tx.Where("cohort=?", cohort).Limit(1).Find(&row).Error; e != nil {
		return releaseDecision{false, "unavailable"}, e
	}
	var tenant ConnectReleaseTenant
	if e := tx.Where("cohort=? AND company_id=?", cohort, cid).Limit(1).Find(&tenant).Error; e != nil {
		return releaseDecision{false, "unavailable"}, e
	}
	d := releaseTenantDecision(row, tenant.Mode, cid)
	if d.Enabled && capability < row.MinClientCapability {
		return releaseDecision{false, "client_too_old"}, nil
	}
	return d, nil
}

// releaseTenantDecision is the rule itself, for a cohort row (zero: none) and
// the tenant's list entry ("": none).
func releaseTenantDecision(row ConnectReleaseCohort, mode, cid string) releaseDecision {
	switch {
	case row.Cohort == "":
		return releaseDecision{false, "unconfigured"}
	case row.Killed:
		return releaseDecision{false, "kill_switch"}
	case mode == "deny":
		return releaseDecision{false, "tenant_denied"}
	case mode == "allow":
		return releaseDecision{true, "allow_list"}
	case releaseInPercentage(releaseBucket(row.Cohort, cid), row.Percentage):
		return releaseDecision{true, "percentage"}
	}
	return releaseDecision{false, "not_in_cohort"}
}

// releaseOn is the gate as gated surfaces apply it, inside their own read.
func (s *Server) releaseOn(tx *gorm.DB, cid string, capability int) releaseDecision {
	if !s.opts.Release.Enforce {
		return releaseDecision{true, "not_enforced"}
	}
	// A savepoint: a failed read must not abort the caller's transaction.
	var d releaseDecision
	e := tx.Transaction(func(inner *gorm.DB) (e error) {
		d, e = evaluateReleaseGate(inner, releaseCohortConnect2, cid, capability)
		return e
	})
	if e != nil {
		slog.Warn("release gate unavailable; keeping the current release", "error_class", "database")
		return releaseDecision{false, "unavailable"}
	}
	return d
}

// releaseCapability is the additive "release" field of connect/v2/capabilities.
func (s *Server) releaseCapability(tx *gorm.DB, cid string, capability int) map[string]any {
	return map[string]any{"cohort": releaseCohortConnect2, "enabled": s.releaseOn(tx, cid, capability).Enabled, "enforced": s.opts.Release.Enforce}
}

// enforceReleaseOnGateway closes this replica's v2 sockets of tenants that
// are no longer in the cohort; they reconnect, get 404 and use v1.
func (s *Server) enforceReleaseOnGateway(ctx context.Context) {
	g := s.realtime
	if g == nil || !s.opts.Release.Enforce {
		return
	}
	g.mu.Lock()
	// One decision per company and client capability.
	type group struct {
		company    string
		capability int
	}
	groups := map[group]bool{}
	for _, c := range g.conns {
		groups[group{c.companyID, c.capability}] = true
	}
	g.mu.Unlock()
	out := map[group]bool{}
	for k := range groups {
		// An open socket is closed on a decision, not on a failed read (the
		// next guard tick retries; the gateway's own authority check closes
		// sockets when the database stays unavailable).
		d, e := evaluateReleaseGate(s.db.WithContext(ctx), releaseCohortConnect2, k.company, k.capability)
		if e == nil && !d.Enabled {
			out[k] = true
		}
	}
	if len(out) == 0 {
		return
	}
	g.pass(func() {
		g.mu.Lock()
		victims := []*gatewayConn{}
		for _, c := range g.conns {
			if out[group{c.companyID, c.capability}] {
				victims = append(victims, c)
				for room := range c.subs {
					g.detach(c, room)
				}
			}
		}
		g.mu.Unlock()
		for _, c := range victims {
			g.releaseClose(c)
		}
		if len(victims) > 0 {
			slog.Info("release gate closed v2 sockets", "connections", len(victims))
		}
	})
}

// releaseClose sends a client back to v1: it reconnects after a random delay
// (1012), gets the 404 and falls back. Not a fault of the connection.
func (g *realtimeGateway) releaseClose(c *gatewayConn) {
	g.closeWith(c, websocket.StatusServiceRestart, "Realtime v2 is not available for this workspace.", false)
}

// --- operator surface ---------------------------------------------------------

func (s *Server) releaseRoutes() {
	s.route("GET /api/platform/connect-release", s.releaseState)
	s.route("PUT /api/platform/connect-release", s.releaseSetPercentage)
	s.route("PUT /api/platform/connect-release/tenants/{tenant}", s.releaseSetTenant)
	s.route("PUT /api/platform/connect-release/min-client", s.releaseSetMinClient)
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
// revoked session cannot race a change in). companies names the tenants fn
// writes a row about: their reference is taken before the session and user.
func (s *Server) releaseOperator(r *http.Request, fn func(tx *gorm.DB, u User) error, companies ...string) error {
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
		for _, cid := range companies {
			if e := lockCompanyReference(tx, cid); e != nil {
				return e
			}
		}
		var session SessionRecord
		if e := lockCommunicationRow(tx, "SHARE").First(&session, "token_hash=?", hashToken(raw)).Error; e != nil {
			return sessionLookupFailure(e)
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
	return map[string]any{"percentage": c.Percentage, "killed": c.Killed, "killReasons": releaseReasons(c.KillReasons), "expansionFrozen": c.ExpansionFrozen, "freezeReasons": releaseReasons(c.FreezeReasons), "minClientCapability": c.MinClientCapability, "version": c.Version}
}

// lockReleaseCohort reads the cohort row for update; a missing row is the
// zero configuration (version 0).
func lockReleaseCohort(tx *gorm.DB) (ConnectReleaseCohort, error) {
	var row ConnectReleaseCohort
	e := lockCommunicationRow(tx, "UPDATE").Where("cohort=?", releaseCohortConnect2).Limit(1).Find(&row).Error
	if row.Cohort == "" {
		row = ConnectReleaseCohort{Cohort: releaseCohortConnect2, KillReasons: "[]", FreezeReasons: "[]"}
	}
	return row, e
}

// ensureReleaseCohort locks the cohort row for an operator change, creating
// the empty configuration first: without a row there is nothing to lock, and
// two first writes could overwrite each other (losing a kill switch).
func ensureReleaseCohort(tx *gorm.DB) (ConnectReleaseCohort, error) {
	empty := ConnectReleaseCohort{Cohort: releaseCohortConnect2, KillReasons: "[]", FreezeReasons: "[]", UpdatedAt: time.Now().UTC()}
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
		return expansionBlocked("expansion is frozen; see freezeReasons.")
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
	halt, expansion, e := s.releaseEvaluations(r.Context(), now)
	if e != nil {
		return e
	}
	var out map[string]any
	e = s.releaseOperator(r, func(tx *gorm.DB, _ User) error {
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
		out["clientCapability"] = releaseClientCapability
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
	_, evidence, e := s.releaseEvaluations(r.Context(), now)
	if e != nil {
		return e
	}
	var row ConnectReleaseCohort
	e = s.releaseOperator(r, func(tx *gorm.DB, u User) error {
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
	s.releaseChanged(r.Context())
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
	_, evidence, e := s.releaseEvaluations(r.Context(), now)
	if e != nil {
		return e
	}
	var row ConnectReleaseCohort
	e = s.releaseOperator(r, func(tx *gorm.DB, u User) error {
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
	}, tenantID)
	if e != nil {
		return e
	}
	s.releaseChanged(r.Context())
	return respond(w, 200, map[string]any{"companyId": tenantID, "mode": input.Mode, "version": row.Version})
}

// releaseChanged applies a change on this replica at once: new traffic labels
// and closed v2 sockets. Other replicas follow on their next guard tick.
func (s *Server) releaseChanged(ctx context.Context) {
	if e := s.refreshReleaseCohort(ctx); e != nil {
		slog.Warn("release cohort labels not refreshed", "error_class", "database")
	}
	s.enforceReleaseOnGateway(ctx)
}

// releaseSetMinClient sets the least client capability that may use v2.
// Clients below it, and clients that do not identify themselves, use v1.
func (s *Server) releaseSetMinClient(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedVersion int64  `json:"expectedVersion"`
		Capability      int    `json:"capability"`
		ReviewRef       string `json:"reviewRef"`
	}
	if e := s.releaseAuthorize(r); e != nil {
		return e
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var row ConnectReleaseCohort
	e := s.releaseOperator(r, func(tx *gorm.DB, u User) error {
		if input.Capability < 0 || input.Capability > releaseClientCapability {
			return invalid("capability must be between 0 and the capability of this release's clients (" + strconv.Itoa(releaseClientCapability) + ").")
		}
		if !clean(input.ReviewRef, 200) {
			return invalid("Name the release review (ticket or decision record) in reviewRef.")
		}
		var e error
		if row, e = ensureReleaseCohort(tx); e != nil {
			return e
		}
		if row.Version != input.ExpectedVersion {
			return conflict()
		}
		before := row.MinClientCapability
		if before == input.Capability {
			return nil
		}
		// A lower minimum lets more clients in.
		if input.Capability < before {
			if e := s.expansionAllowed(row, time.Now(), releaseEvaluation{}, false); e != nil {
				return e
			}
		}
		row.MinClientCapability = input.Capability
		if e := saveReleaseCohort(tx, &row, u.ID); e != nil {
			return e
		}
		return releaseAudit(tx, u.ID, "connect:release_min_client", map[string]any{"before": before, "after": input.Capability, "reviewRef": input.ReviewRef})
	})
	if e != nil {
		return e
	}
	s.releaseChanged(r.Context())
	return respond(w, 200, releaseCohortJSON(row))
}

// releaseKillSwitch engages the global kill switch at once (no version: an
// emergency must not lose a race). Every engage is audited and its reason is
// kept, also while the switch is already engaged. Releasing lifts all open
// reasons, so it needs the version the operator read them at, reconciliation,
// and shared evidence without a critical breach.
func (s *Server) releaseKillSwitch(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedVersion int64  `json:"expectedVersion"`
		Engaged         bool   `json:"engaged"`
		Reason          string `json:"reason"`
		Reconciled      bool   `json:"reconciled"`
	}
	if e := s.releaseAuthorize(r); e != nil {
		return e
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var halt releaseEvaluation
	if !input.Engaged {
		var e error
		if halt, _, e = s.releaseEvaluations(r.Context(), time.Now()); e != nil {
			return e
		}
	}
	var row ConnectReleaseCohort
	e := s.releaseOperator(r, func(tx *gorm.DB, u User) error {
		if !clean(input.Reason, 300) {
			return invalid("Give the incident or decision reference in reason.")
		}
		var e error
		if row, e = ensureReleaseCohort(tx); e != nil {
			return e
		}
		detail := map[string]any{"engaged": input.Engaged, "reason": input.Reason}
		if input.Engaged {
			detail["alreadyEngaged"] = row.Killed
			row.Killed, row.KillReasons = true, addReleaseReason(row.KillReasons, input.Reason, u.ID)
		} else {
			if row.Version != input.ExpectedVersion {
				return conflict()
			}
			if !row.Killed {
				return nil
			}
			if !input.Reconciled {
				return &apiError{409, "reconcile_first", "Reconcile (runbook: incident and kill switch) and confirm with reconciled: true before releasing the kill switch.", nil}
			}
			if halt.Status == releaseCritical {
				return &apiError{409, "slo_breached", "A critical threshold is still breached (" + halt.summary() + ").", nil}
			}
			detail["reconciled"], detail["halt"], detail["lifted"] = true, halt.Status, releaseReasons(row.KillReasons)
			row.Killed, row.KillReasons = false, "[]"
		}
		if e := saveReleaseCohort(tx, &row, u.ID); e != nil {
			return e
		}
		return releaseAudit(tx, u.ID, "connect:release_kill_switch", detail)
	})
	if e != nil {
		return e
	}
	s.releaseChanged(r.Context())
	out := releaseCohortJSON(row)
	// The switch has no effect on a deployment that does not enforce the gate.
	out["enforced"] = s.opts.Release.Enforce
	return respond(w, 200, out)
}

// releaseFreeze sets or clears the expansion freeze, with the same rules for
// reasons and versions as the kill switch. Clearing needs the halt window
// free of warnings and critical breaches.
func (s *Server) releaseFreeze(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedVersion int64  `json:"expectedVersion"`
		Frozen          bool   `json:"frozen"`
		Reason          string `json:"reason"`
	}
	if e := s.releaseAuthorize(r); e != nil {
		return e
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var halt releaseEvaluation
	if !input.Frozen {
		var e error
		if halt, _, e = s.releaseEvaluations(r.Context(), time.Now()); e != nil {
			return e
		}
	}
	var row ConnectReleaseCohort
	e := s.releaseOperator(r, func(tx *gorm.DB, u User) error {
		if !clean(input.Reason, 300) {
			return invalid("Give the review or incident reference in reason.")
		}
		var e error
		if row, e = ensureReleaseCohort(tx); e != nil {
			return e
		}
		detail := map[string]any{"frozen": input.Frozen, "reason": input.Reason}
		if input.Frozen {
			detail["alreadyFrozen"] = row.ExpansionFrozen
			row.ExpansionFrozen, row.FreezeReasons = true, addReleaseReason(row.FreezeReasons, input.Reason, u.ID)
		} else {
			if row.Version != input.ExpectedVersion {
				return conflict()
			}
			if !row.ExpansionFrozen {
				return nil
			}
			if halt.Status == releaseWarning || halt.Status == releaseCritical {
				return &apiError{409, "slo_breached", "Thresholds are still breached (" + halt.summary() + ").", nil}
			}
			detail["halt"], detail["lifted"] = halt.Status, releaseReasons(row.FreezeReasons)
			row.ExpansionFrozen, row.FreezeReasons = false, "[]"
		}
		if e := saveReleaseCohort(tx, &row, u.ID); e != nil {
			return e
		}
		return releaseAudit(tx, u.ID, "connect:release_expansion_freeze", detail)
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
	halt, expansion, e := s.releaseGuardTick(r.Context(), time.Now())
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"halt": halt, "expansion": expansion})
}

// releaseGuardTick writes this replica's evidence, evaluates the shared halt
// window and acts: a critical breach engages the kill switch, a warning
// freezes expansion. The guard adds one reason and one audit row per open
// episode, also when a person had already engaged the switch. A cohort that
// was never configured is left alone: nobody is in it.
func (s *Server) releaseGuardTick(ctx context.Context, now time.Time) (halt, expansion releaseEvaluation, e error) {
	halt, expansion, e = s.releaseEvaluations(ctx, now)
	if e == nil && (halt.Status == releaseWarning || halt.Status == releaseCritical) {
		slog.Error("connect release SLO breach", "status", halt.Status, "rules", halt.summary())
		e = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			row, e := lockReleaseCohort(tx)
			if e != nil || row.Version == 0 {
				return e
			}
			reason := "auto-halt: " + halt.summary()
			if len(reason) > 300 {
				reason = reason[:300]
			}
			detail := map[string]any{"findings": halt.Findings, "windowSeconds": halt.WindowSeconds}
			switch {
			case halt.Status == releaseCritical && !releaseReasonBy(row.KillReasons, releaseSystemActor):
				detail["alreadyEngaged"] = row.Killed
				row.Killed, row.KillReasons = true, addReleaseReason(row.KillReasons, reason, releaseSystemActor)
				if e := saveReleaseCohort(tx, &row, releaseSystemActor); e != nil {
					return e
				}
				return releaseAudit(tx, releaseSystemActor, "connect:release_auto_halt", detail)
			case halt.Status == releaseWarning && !row.Killed && !releaseReasonBy(row.FreezeReasons, releaseSystemActor):
				detail["alreadyFrozen"] = row.ExpansionFrozen
				row.ExpansionFrozen, row.FreezeReasons = true, addReleaseReason(row.FreezeReasons, reason, releaseSystemActor)
				if e := saveReleaseCohort(tx, &row, releaseSystemActor); e != nil {
					return e
				}
				return releaseAudit(tx, releaseSystemActor, "connect:release_auto_freeze", detail)
			}
			return nil
		})
	}
	// Also after an error: an engaged switch must reach this replica's sockets.
	s.releaseChanged(ctx)
	return halt, expansion, e
}

// RunReleaseGuard evaluates the SLO thresholds on an interval until ctx ends,
// then writes the last counts so a planned restart loses no evidence.
func (s *Server) RunReleaseGuard(ctx context.Context) {
	interval := s.opts.Release.GuardInterval
	if interval <= 0 {
		interval = time.Minute
	}
	if e := s.refreshReleaseCohort(ctx); e != nil && ctx.Err() == nil {
		slog.Warn("release cohort labels not loaded", "error_class", "database")
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			last, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			defer cancel()
			if e := s.flushRelease(last, time.Now()); e != nil {
				slog.Warn("release evidence not written at shutdown", "error_class", "database")
			}
			return
		case now := <-ticker.C:
			if _, _, e := s.releaseGuardTick(ctx, now); e != nil && !errors.Is(e, context.Canceled) {
				slog.Error("connect release guard failed", "error_class", "database")
			}
			if e := s.pruneRelease(ctx, now); e != nil && !errors.Is(e, context.Canceled) {
				slog.Warn("release evidence not pruned", "error_class", "database")
			}
		}
	}
}
