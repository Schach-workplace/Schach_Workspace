package platform

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T051.03: audit export.
//
// An export covers the Connect audit log only (rows keyed "connect:") and the
// retention job's daily counts. It never contains a message, a file name, a
// title or any other text people wrote: asking for content is refused, and
// the refusal is audited (QA-051-02).
//
//   - An export editor requests a range with a purpose. Nothing is produced.
//   - A second export editor approves or rejects it. The requester can never
//     decide their own request, in the handler and in a database constraint.
//   - Only the requester can download, for 24 hours and at most 10 times. The
//     file is produced for that one response and never stored, so nothing
//     outlives the expiry. People and rooms that are not public to the
//     requester appear only under pseudonyms (auditRedactor).
//   - Request, decision, cancellation, every download and every refusal are
//     audit rows themselves.

const (
	auditExportDecideWithin = 7 * 24 * time.Hour
	auditExportUsableFor    = 24 * time.Hour
	auditExportMaxDays      = 366
	auditExportMaxRows      = 20000
	auditExportMaxDownloads = 10
	auditExportMaxPending   = 20
	auditRedacted           = "[redacted]"
)

const (
	exportPending   = "pending"
	exportApproved  = "approved"
	exportRejected  = "rejected"
	exportCancelled = "cancelled"
	exportExpired   = "expired" // shown, never stored
)

// ConnectAuditExport is one request (migration 102).
type ConnectAuditExport struct {
	ID           string     `gorm:"primaryKey;size:80"`
	CompanyID    string     `gorm:"size:80;not null;uniqueIndex:connect_audit_exports_retry,priority:1;index:connect_audit_exports_company_time,priority:1"`
	RequestedBy  string     `gorm:"size:80;not null;uniqueIndex:connect_audit_exports_retry,priority:2"`
	RetryKey     string     `gorm:"size:100;not null;uniqueIndex:connect_audit_exports_retry,priority:3"`
	RequestHash  string     `gorm:"size:64;not null"`
	Purpose      string     `gorm:"size:500;not null"`
	RangeFrom    time.Time  `gorm:"not null"`
	RangeTo      time.Time  `gorm:"not null"`
	ActionPrefix string     `gorm:"size:60;not null"`
	State        string     `gorm:"size:16;not null"`
	RequestedAt  time.Time  `gorm:"not null;index:connect_audit_exports_company_time,priority:2"`
	DecideBy     time.Time  `gorm:"not null"`
	DecidedBy    string     `gorm:"size:80;not null;check:connect_audit_exports_second_person,decided_by <> requested_by"`
	DecidedAt    *time.Time `gorm:""`
	ExpiresAt    *time.Time `gorm:""`
	Downloads    int        `gorm:"type:integer;not null"`
}

func (ConnectAuditExport) TableName() string { return "connect_audit_exports" }

// shownState folds the deadlines into the stored state.
func (x ConnectAuditExport) shownState(now time.Time) string {
	if x.State == exportPending && now.After(x.DecideBy) || x.State == exportApproved && (x.ExpiresAt == nil || now.After(*x.ExpiresAt)) {
		return exportExpired
	}
	return x.State
}

func auditExportView(x ConnectAuditExport, a *conversationScope, now time.Time) map[string]any {
	state := x.shownState(now)
	return map[string]any{"id": x.ID, "state": state, "purpose": x.Purpose, "from": x.RangeFrom, "to": x.RangeTo, "actionPrefix": x.ActionPrefix,
		"requestedBy": x.RequestedBy, "requestedAt": x.RequestedAt, "decideBy": x.DecideBy, "decidedBy": x.DecidedBy, "decidedAt": x.DecidedAt, "expiresAt": x.ExpiresAt,
		"downloads": x.Downloads, "maxDownloads": auditExportMaxDownloads,
		"canDecide":   state == exportPending && x.RequestedBy != a.UserID,
		"canCancel":   state == exportPending && x.RequestedBy == a.UserID,
		"canDownload": state == exportApproved && x.RequestedBy == a.UserID && x.Downloads < auditExportMaxDownloads}
}

func privateContentExportDenied() error {
	return &apiError{403, "private_content_export_denied", "Administrators cannot export private content. Only the redacted audit log can be exported, with a second administrator's approval.", nil}
}

func selfApprovalDenied() error {
	return &apiError{403, "self_approval_denied", "Another administrator must decide your export request.", nil}
}

// exportEditor is the authority for every audit export endpoint.
func exportEditor(tx *gorm.DB, a *conversationScope) error {
	if !leadership(a.CompanyRole) {
		return denied()
	}
	p, e := companyPolicy(tx, a.CompanyID)
	if e != nil {
		return e
	}
	if !canEditPolicy(a.CompanyRole, p.ExportEditor) {
		return denied()
	}
	return nil
}

// auditDenial records a refused export (no right, or not possible in its
// state: undecided, decided, expired) by an active member of the company,
// in its own transaction (the refused one rolled back). One row a minute per
// person, subject, action and refusal code is enough to show the attempt.
func (s *Server) auditDenial(r *http.Request, subject, action string, failure error) error {
	var refused *apiError
	if !errors.As(failure, &refused) || !in(strconv.Itoa(refused.Status), "403", "404", "409", "410") {
		return failure
	}
	u, _, e := s.authenticate(r)
	if e != nil {
		return failure
	}
	ctx, cancel := workerFinishContext(r.Context())
	defer cancel()
	db, cid := s.db.WithContext(ctx), r.PathValue("cid")
	var active int64
	if e := db.Model(&Membership{}).Where("company_id=? AND user_id=? AND active=?", cid, u.ID, true).Count(&active).Error; e != nil {
		return e
	}
	if active == 0 {
		return failure
	}
	raw, e := json.Marshal(map[string]any{"subject": subject, "before": nil, "after": map[string]any{"state": "denied", "code": refused.Code}})
	if e != nil {
		return e
	}
	now := time.Now().UTC()
	row := Activity{ID: "act_" + payloadHash([]string{"denied", cid, u.ID, subject, action, refused.Code, now.Format("2006-01-02T15:04")})[:32], CompanyID: cid, TaskID: "connect:" + subject, UserID: u.ID, Action: action, Detail: string(raw), CreatedAt: now.Format(time.RFC3339Nano)}
	if e := db.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; e != nil {
		// Still refused; an unrecorded refusal is a server error.
		return e
	}
	return failure
}

// auditContentExportDenial audits a refused content export of one room. The
// subject names the room only when it exists in this company.
func (s *Server) auditContentExportDenial(r *http.Request, failure error) error {
	// A stale selection (409) is an ordinary retry, not a refused right.
	var refused *apiError
	if !errors.As(failure, &refused) || refused.Status != 403 && refused.Status != 404 {
		return failure
	}
	subject, id := "room:unknown", r.PathValue("id")
	var n int64
	if e := s.db.WithContext(r.Context()).Model(&Conversation{}).Where("company_id=? AND id=?", r.PathValue("cid"), id).Count(&n).Error; e == nil && n == 1 {
		subject = "room:" + id
	}
	return s.auditDenial(r, subject, "connect_content_export_denied", failure)
}

// listAuditExports: GET /connect/v2/policy/audit-exports.
func (s *Server) listAuditExports(w http.ResponseWriter, r *http.Request) error {
	out := []map[string]any{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if e := exportEditor(tx, a); e != nil {
			return e
		}
		var rows []ConnectAuditExport
		if e := tx.Where("company_id=?", a.CompanyID).Order("requested_at DESC,id").Limit(50).Find(&rows).Error; e != nil {
			return e
		}
		now := time.Now().UTC()
		for _, x := range rows {
			out = append(out, auditExportView(x, a, now))
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"exports": out})
}

// requestAuditExport: POST /connect/v2/policy/audit-exports.
func (s *Server) requestAuditExport(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Scope        string `json:"scope"`
		From         string `json:"from"`
		To           string `json:"to"`
		ActionPrefix string `json:"actionPrefix"`
		Purpose      string `json:"purpose"`
		RetryKey     string `json:"retryKey"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	input.Purpose = strings.TrimSpace(input.Purpose)
	var out map[string]any
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if e := exportEditor(tx, a); e != nil {
			return e
		}
		if input.Scope != "connect_audit" {
			return privateContentExportDenied()
		}
		if input.Purpose == "" || utf8.RuneCountInString(input.Purpose) > 500 || !clean(input.RetryKey, 100) {
			return invalid("An export needs a purpose (up to 500 characters) and a retry key.")
		}
		if input.ActionPrefix != "" && (len(input.ActionPrefix) > 60 || !auditAction.MatchString(input.ActionPrefix)) {
			return invalid("Filter by an action name such as connect_room.")
		}
		from, e1 := time.Parse("2006-01-02", input.From)
		to, e2 := time.Parse("2006-01-02", input.To)
		now := time.Now().UTC()
		if e1 != nil || e2 != nil || to.Before(from) || from.After(now) || to.Sub(from) >= auditExportMaxDays*24*time.Hour {
			return invalid("Choose a range of up to 366 days that has started.")
		}
		hash := payloadHash([]string{input.From, input.To, input.ActionPrefix, input.Purpose})
		var same []ConnectAuditExport
		if e := tx.Where("company_id=? AND requested_by=? AND retry_key=?", a.CompanyID, a.UserID, input.RetryKey).Limit(1).Find(&same).Error; e != nil {
			return e
		}
		if len(same) == 1 {
			if same[0].RequestHash != hash {
				return conflict()
			}
			out = auditExportView(same[0], a, now)
			return nil
		}
		// The range never reaches past the request, so what the second person
		// approves is what is exported.
		until := to.AddDate(0, 0, 1)
		if until.After(now) {
			until = now.Truncate(time.Second)
		}
		if !until.After(from) {
			return invalid("This range holds nothing yet.")
		}
		var pending int64
		if e := tx.Model(&ConnectAuditExport{}).Where("company_id=? AND requested_by=? AND state=? AND decide_by>?", a.CompanyID, a.UserID, exportPending, now).Count(&pending).Error; e != nil {
			return e
		}
		if pending >= auditExportMaxPending {
			return &apiError{409, "too_many_exports", "Too many of your export requests are waiting. Cancel one first.", nil}
		}
		x := ConnectAuditExport{ID: newID("aexp"), CompanyID: a.CompanyID, RequestedBy: a.UserID, RetryKey: input.RetryKey, RequestHash: hash, Purpose: input.Purpose, RangeFrom: from, RangeTo: until, ActionPrefix: input.ActionPrefix, State: exportPending, RequestedAt: now, DecideBy: now.Add(auditExportDecideWithin)}
		if _, e := auditExportRows(tx, x); e != nil {
			return e
		}
		if e := tx.Create(&x).Error; e != nil {
			return e
		}
		out = auditExportView(x, a, now)
		return connectAudit(tx, a.CompanyID, a.UserID, "audit_export:"+x.ID, "connect_audit_export_requested", nil, exportAudit(x))
	})
	if e != nil {
		return s.auditDenial(r, "audit_export:new", "connect_audit_export_denied", e)
	}
	return respond(w, 200, map[string]any{"export": out})
}

func exportAudit(x ConnectAuditExport) map[string]any {
	return map[string]any{"state": x.State, "from": x.RangeFrom.UTC().Format(time.RFC3339), "to": x.RangeTo.UTC().Format(time.RFC3339), "purpose": x.Purpose, "downloads": x.Downloads}
}

// changeAuditExport locks one export and applies fn to it.
func (s *Server) changeAuditExport(r *http.Request, fn func(tx *gorm.DB, a *conversationScope, x *ConnectAuditExport, now time.Time) error) error {
	subject := "audit_export:unknown"
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if e := exportEditor(tx, a); e != nil {
			return e
		}
		var rows []ConnectAuditExport
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND id=?", a.CompanyID, r.PathValue("xid")).Limit(1).Find(&rows).Error; e != nil {
			return e
		}
		if len(rows) == 0 {
			return missing()
		}
		subject = "audit_export:" + rows[0].ID
		return fn(tx, a, &rows[0], time.Now().UTC())
	})
	if e != nil {
		return s.auditDenial(r, subject, "connect_audit_export_denied", e)
	}
	return nil
}

func exportNotPending(x ConnectAuditExport, now time.Time) error {
	switch x.shownState(now) {
	case exportPending:
		return nil
	case exportExpired:
		return &apiError{410, "export_expired", "This export request has expired. Make a new one.", nil}
	}
	return &apiError{409, "export_decided", "This export request was already decided or cancelled.", nil}
}

// decideAuditExport: POST .../{xid}/approve and .../{xid}/reject.
func (s *Server) decideAuditExport(state, action string) endpoint {
	return func(w http.ResponseWriter, r *http.Request) error {
		if e := decode(w, r, &struct{}{}); e != nil {
			return e
		}
		var out map[string]any
		e := s.changeAuditExport(r, func(tx *gorm.DB, a *conversationScope, x *ConnectAuditExport, now time.Time) error {
			if x.RequestedBy == a.UserID {
				return selfApprovalDenied()
			}
			if e := exportNotPending(*x, now); e != nil {
				return e
			}
			before := exportAudit(*x)
			x.State, x.DecidedBy, x.DecidedAt = state, a.UserID, &now
			if state == exportApproved {
				until := now.Add(auditExportUsableFor)
				x.ExpiresAt = &until
			}
			if e := tx.Save(x).Error; e != nil {
				return e
			}
			out = auditExportView(*x, a, now)
			return connectAudit(tx, a.CompanyID, a.UserID, "audit_export:"+x.ID, action, before, exportAudit(*x))
		})
		if e != nil {
			return e
		}
		return respond(w, 200, map[string]any{"export": out})
	}
}

// cancelAuditExport: POST .../{xid}/cancel, by the requester.
func (s *Server) cancelAuditExport(w http.ResponseWriter, r *http.Request) error {
	if e := decode(w, r, &struct{}{}); e != nil {
		return e
	}
	var out map[string]any
	e := s.changeAuditExport(r, func(tx *gorm.DB, a *conversationScope, x *ConnectAuditExport, now time.Time) error {
		if x.RequestedBy != a.UserID {
			return denied()
		}
		if e := exportNotPending(*x, now); e != nil {
			return e
		}
		before := exportAudit(*x)
		x.State = exportCancelled
		if e := tx.Save(x).Error; e != nil {
			return e
		}
		out = auditExportView(*x, a, now)
		return connectAudit(tx, a.CompanyID, a.UserID, "audit_export:"+x.ID, "connect_audit_export_cancelled", before, exportAudit(*x))
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"export": out})
}

// downloadAuditExport: POST .../{xid}/download (a write: it is counted and
// audited before the first byte leaves).
func (s *Server) downloadAuditExport(w http.ResponseWriter, r *http.Request) error {
	if e := decode(w, r, &struct{}{}); e != nil {
		return e
	}
	var file []byte
	count := 0
	e := s.changeAuditExport(r, func(tx *gorm.DB, a *conversationScope, x *ConnectAuditExport, now time.Time) error {
		if x.RequestedBy != a.UserID {
			return denied()
		}
		switch x.shownState(now) {
		case exportApproved:
		case exportExpired:
			return &apiError{410, "export_expired", "This export has expired. Make a new request.", nil}
		default:
			return &apiError{409, "export_not_approved", "Another administrator has not approved this export.", nil}
		}
		if x.Downloads >= auditExportMaxDownloads {
			return &apiError{409, "export_download_limit", "This export was downloaded the maximum number of times. Make a new request.", nil}
		}
		rows, e := auditExportRows(tx, *x)
		if e != nil {
			return e
		}
		if file, e = s.redactedAuditCSV(tx, *x, rows, now); e != nil {
			return e
		}
		count = len(rows)
		x.Downloads++
		if e := tx.Save(x).Error; e != nil {
			return e
		}
		sum := sha256.Sum256(file)
		return connectAudit(tx, a.CompanyID, a.UserID, "audit_export:"+x.ID, "connect_audit_export_downloaded", nil, map[string]any{"downloads": x.Downloads, "rows": count, "sha256": hex.EncodeToString(sum[:])})
	})
	if e != nil {
		return e
	}
	h := w.Header()
	h.Set("Content-Type", "text/csv; charset=utf-8")
	h.Set("Content-Disposition", `attachment; filename="connect-audit-`+time.Now().UTC().Format("2006-01-02")+`.csv"`)
	h.Set("Cache-Control", "no-store")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Export-Rows", strconv.Itoa(count))
	w.WriteHeader(200)
	_, e = w.Write(file)
	return e
}

type auditExportRow struct{ At, Actor, Action, Subject, Detail string }

// auditExportRows reads the rows of an export: "connect:" audit entries of
// this company in the range, plus the retention job's complete days.
func auditExportRows(tx *gorm.DB, x ConnectAuditExport) ([]auditExportRow, error) {
	const layout = "2006-01-02T15:04:05"
	var activities []Activity
	q := tx.Where("company_id=? AND task_id LIKE ? AND substr(created_at,1,19)>=? AND substr(created_at,1,19)<?", x.CompanyID, "connect:%", x.RangeFrom.UTC().Format(layout), x.RangeTo.UTC().Format(layout))
	if x.ActionPrefix != "" {
		q = q.Where("substr(action,1,?)=?", len(x.ActionPrefix), x.ActionPrefix)
	}
	if e := q.Order("created_at,id").Limit(auditExportMaxRows + 1).Find(&activities).Error; e != nil {
		return nil, e
	}
	out := make([]auditExportRow, 0, len(activities))
	for _, a := range activities {
		out = append(out, auditExportRow{a.CreatedAt, a.UserID, a.Action, strings.TrimPrefix(a.TaskID, "connect:"), a.Detail})
	}
	const purged = "connect_retention_purged"
	if strings.HasPrefix(purged, x.ActionPrefix) {
		var ledger []ConnectRetentionLedger
		if e := tx.Where("company_id=? AND day>=? AND day<?", x.CompanyID, x.RangeFrom.UTC().Format("2006-01-02"), x.RangeTo.UTC().Format("2006-01-02")).Order("day,conversation_id,kind").Limit(auditExportMaxRows + 1).Find(&ledger).Error; e != nil {
			return nil, e
		}
		for _, l := range ledger {
			detail, e := json.Marshal(map[string]any{"kind": l.Kind, "count": l.Purged})
			if e != nil {
				return nil, e
			}
			out = append(out, auditExportRow{l.Day, "system", purged, "room:" + l.ConversationID, string(detail)})
		}
		sort.SliceStable(out, func(i, j int) bool { return out[i].At < out[j].At })
	}
	if len(out) > auditExportMaxRows {
		return nil, &apiError{422, "export_too_large", "This range holds more than 20,000 entries. Choose a shorter range or an action filter.", nil}
	}
	return out, nil
}

var (
	auditRoomID  = regexp.MustCompile(`\bcon_[0-9a-f]{32}\b`)
	auditIDValue = regexp.MustCompile(`^[a-z]{2,16}_[0-9a-f]{32}$`)
	auditKey     = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9]{0,39}$`)
	auditWord    = regexp.MustCompile(`^[a-z][a-z0-9_:.-]{0,39}$`)
	auditAction  = regexp.MustCompile(`^[a-z][a-z0-9_]{0,79}$`)
)

// auditSafeKeys are the detail fields whose values this code base writes from
// a fixed vocabulary. Every other text value (names, titles, topics, labels,
// reasons, purposes, tags) is redacted; a new field is redacted until it is
// added here.
var auditSafeKeys = map[string]bool{"state": true, "status": true, "kind": true, "role": true, "phase": true, "code": true, "layout": true, "historyVisibility": true, "upload": true, "multipart": true, "retentionEditor": true, "guestEditor": true, "holdEditor": true, "exportEditor": true}

// auditSafeWords are the policies audited as a bare before/after value.
var auditSafeWords = []string{postingOpen, postingAnnouncement, historyFull, historyFromJoin}

// auditRedactor rewrites one export's rows. A row is open when everything
// it refers to is public to the administrator who requested the export: a
// public channel they can open, or a company-level setting. Only open rows
// name people and channels. In every other row (private rooms, messages,
// calls, meetings, spaces, media) people and things become pseudonyms:
// stable inside this export, so one person or room can be followed through
// the file, and different in every other export. They are keyed with a
// server secret, so nobody can compute one from a known ID.
type auditRedactor struct {
	key    []byte
	export string
	public map[string]bool
}

func (a auditRedactor) pseudonym(id string) string {
	mac := hmac.New(sha256.New, a.key)
	mac.Write([]byte(a.export + "|" + id))
	return strings.SplitN(id, "_", 2)[0] + "_ref_" + hex.EncodeToString(mac.Sum(nil)[:8])
}

func (a auditRedactor) id(id string, open bool) string {
	if a.public[id] || open && strings.HasPrefix(id, "usr_") {
		return id
	}
	return a.pseudonym(id)
}

// open decides from the subject and from every room the detail refers to.
// What is not known to be public is not: a new subject kind stays closed
// until it is added here.
func (a auditRedactor) open(r auditExportRow) bool {
	kind, id, _ := strings.Cut(r.Subject, ":")
	if !(kind == "room" && (a.public[id] || id == "unknown") || in(kind, "policy", "hold", "audit_export")) {
		return false
	}
	for _, room := range auditRoomID.FindAllString(r.Detail, -1) {
		if !a.public[room] {
			return false
		}
	}
	return true
}

func (a auditRedactor) text(key, v string, open bool) string {
	switch {
	case v == "":
		return v
	case auditIDValue.MatchString(v):
		return a.id(v, open)
	case auditSafeKeys[key] && auditWord.MatchString(v):
		return v
	case in(key, "before", "after") && in(v, auditSafeWords...):
		return v
	}
	if _, e := time.Parse(time.RFC3339Nano, v); e == nil {
		return v
	}
	return auditRedacted
}

func (a auditRedactor) value(key string, v any, open bool) any {
	switch v := v.(type) {
	case string:
		return a.text(key, v, open)
	case map[string]any:
		out := map[string]any{}
		for k, item := range v {
			if !auditKey.MatchString(k) {
				k = auditRedacted
			}
			out[k] = a.value(k, item, open)
		}
		return out
	case []any:
		out := make([]any, len(v))
		for i, item := range v {
			out[i] = a.value(key+"[]", item, open)
		}
		return out
	}
	return v // numbers, booleans, null
}

func (a auditRedactor) row(r auditExportRow) []string {
	open := a.open(r)
	kind, id, named := strings.Cut(r.Subject, ":")
	subject := auditRedacted
	if auditWord.MatchString(kind) {
		switch {
		case !named:
			subject = kind
		case auditIDValue.MatchString(id):
			subject = kind + ":" + a.id(id, open)
		case in(id, "company", "new", "unknown"):
			subject = r.Subject
		default:
			subject = kind + ":" + auditRedacted
		}
	}
	actor, action, detail := r.Actor, r.Action, auditRedacted
	if auditIDValue.MatchString(actor) {
		actor = a.id(actor, open)
	} else if !auditWord.MatchString(actor) {
		actor = auditRedacted
	}
	if !auditAction.MatchString(action) {
		action = auditRedacted
	}
	decoder := json.NewDecoder(strings.NewReader(r.Detail))
	decoder.UseNumber()
	var parsed map[string]any
	if decoder.Decode(&parsed) == nil && parsed != nil {
		delete(parsed, "subject")
		if raw, e := json.Marshal(a.value("", parsed, open)); e == nil {
			detail = string(raw)
		}
	}
	return []string{r.At, actor, action, subject, detail}
}

func (s *Server) redactedAuditCSV(tx *gorm.DB, x ConnectAuditExport, rows []auditExportRow, now time.Time) ([]byte, error) {
	seen := map[string]bool{}
	ids := []string{}
	for _, r := range rows {
		for _, id := range auditRoomID.FindAllString(r.Subject+" "+r.Detail, -1) {
			if !seen[id] {
				seen[id] = true
				ids = append(ids, id)
			}
		}
	}
	redactor := auditRedactor{key: s.connectSecret("audit export pseudonyms v1"), export: x.ID, public: map[string]bool{}}
	for len(ids) > 0 {
		n := min(500, len(ids))
		var public []string
		if e := tx.Model(&Conversation{}).Where("company_id=? AND public=? AND id IN ?", x.CompanyID, true, ids[:n]).
			Where("NOT EXISTS (SELECT 1 FROM connect_room_bans b WHERE b.company_id=conversations.company_id AND b.conversation_id=conversations.id AND b.user_id=?)", x.RequestedBy).Pluck("id", &public).Error; e != nil {
			return nil, e
		}
		for _, id := range public {
			redactor.public[id] = true
		}
		ids = ids[n:]
	}
	var out bytes.Buffer
	writer := csv.NewWriter(&out)
	if e := writer.Write([]string{"time", "actor", "action", "subject", "detail"}); e != nil {
		return nil, e
	}
	// The file says itself what was done to it.
	if e := writer.Write([]string{now.UTC().Format(time.RFC3339), "system", "export_notice", "audit_export",
		"Names, titles, reasons and other text are redacted. In entries about anything that is not public to the administrator who requested this export, people and rooms are replaced by pseudonyms that are valid only inside this file."}); e != nil {
		return nil, e
	}
	for _, r := range rows {
		cells := redactor.row(r)
		for i := range cells {
			cells[i] = safeCSV(cells[i])
		}
		if e := writer.Write(cells); e != nil {
			return nil, e
		}
	}
	writer.Flush()
	return out.Bytes(), writer.Error()
}

func (s *Server) auditExportRoutes() {
	base := "/api/companies/{cid}/connect/v2/policy/audit-exports"
	s.route("GET "+base, s.listAuditExports)
	s.route("POST "+base, s.requestAuditExport)
	s.route("POST "+base+"/{xid}/approve", s.decideAuditExport(exportApproved, "connect_audit_export_approved"))
	s.route("POST "+base+"/{xid}/reject", s.decideAuditExport(exportRejected, "connect_audit_export_rejected"))
	s.route("POST "+base+"/{xid}/cancel", s.cancelAuditExport)
	s.route("POST "+base+"/{xid}/download", s.downloadAuditExport)
}
