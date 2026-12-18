package platform

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T050 handlers: tenant flags, catalog, service accounts and tokens, webhook
// endpoints, room workflows (versions, status, runs) and the inbound form
// hook. Access model:
//   - outsiders and flag-off: the uniform 404 (missing());
//   - flags, service accounts, tokens, endpoints: company leadership
//     (founder, ceo, admin), others 403;
//   - room workflows: listing for anyone who can open the room; managing
//     (create, publish, pause/resume) for a room owner/moderator or company
//     leadership who can post in the room; run history and definitions for
//     the same managers (read scope, not posting);
//   - DMs never host workflows.

func (s *Server) automationRoutes() {
	s.route("GET /api/companies/{cid}/connect/v2/features", s.readTenantFeatures)
	s.route("PUT /api/companies/{cid}/connect/v2/features/{feature}", s.writeTenantFeature)
	s.route("GET /api/companies/{cid}/connect/v2/automation/catalog", s.automationCatalog)
	s.route("GET /api/companies/{cid}/connect/v2/automation/service-accounts", s.listServiceAccounts)
	s.route("POST /api/companies/{cid}/connect/v2/automation/service-accounts", s.createServiceAccount)
	s.route("PATCH /api/companies/{cid}/connect/v2/automation/service-accounts/{sa}", s.patchServiceAccount)
	s.route("POST /api/companies/{cid}/connect/v2/automation/service-accounts/{sa}/tokens", s.createServiceToken)
	s.route("DELETE /api/companies/{cid}/connect/v2/automation/service-accounts/{sa}/tokens/{tid}", s.revokeServiceToken)
	s.route("GET /api/companies/{cid}/connect/v2/automation/webhooks", s.listWebhookEndpoints)
	s.route("POST /api/companies/{cid}/connect/v2/automation/webhooks", s.createWebhookEndpoint)
	s.route("DELETE /api/companies/{cid}/connect/v2/automation/webhooks/{eid}", s.disableWebhookEndpoint)
	s.route("POST /api/companies/{cid}/connect/v2/automation/hooks/{wf}", s.automationHook)
	s.route("GET /api/companies/{cid}/conversations/{id}/automation", s.roomAutomation)
	s.route("POST /api/companies/{cid}/conversations/{id}/automation/workflows", s.createWorkflow)
	s.route("PATCH /api/companies/{cid}/conversations/{id}/automation/workflows/{wf}", s.patchWorkflow)
	s.route("GET /api/companies/{cid}/conversations/{id}/automation/workflows/{wf}/versions", s.listWorkflowVersions)
	s.route("POST /api/companies/{cid}/conversations/{id}/automation/workflows/{wf}/versions", s.publishWorkflowVersion)
	s.route("GET /api/companies/{cid}/conversations/{id}/automation/workflows/{wf}/runs", s.listWorkflowRuns)
	s.calendarRoutes()
}

// --- tenant flags -----------------------------------------------------------

func (s *Server) readTenantFeatures(w http.ResponseWriter, r *http.Request) error {
	a, e := s.workReadAccess(r)
	if e != nil {
		return e
	}
	flags := map[string]bool{}
	e = s.workRead(r, func(tx *gorm.DB) error {
		for _, name := range tenantFeatureNames {
			on, e := tenantFeatureOn(tx, a.Company.ID, name)
			if e != nil {
				return e
			}
			flags[name] = on
		}
		return nil
	})
	if e != nil {
		return e
	}
	var connected int64
	if e := s.db.WithContext(r.Context()).Model(&ConnectCalendarConnection{}).Where("company_id=? AND user_id=?", a.Company.ID, a.User.ID).Count(&connected).Error; e != nil {
		return e
	}
	out := map[string]any{
		// What clients may show: a surface exists only when it works.
		"features": map[string]bool{
			"workflowAutomation": flags[featureWorkflowAutomation],
			"calendarConnector":  flags[featureCalendarConnector] && s.opts.CalendarProvider != nil,
			"externalChannels":   flags[featureExternalChannels] && s.opts.ExternalChannelsApproved,
		},
		"canManage": leadership(a.Member.Role),
	}
	if connected > 0 {
		// The caller's own connection stays removable while the connector is off.
		out["calendarConnected"] = true
	}
	if leadership(a.Member.Role) {
		out["flags"] = flags
		out["calendarConfigured"] = s.opts.CalendarProvider != nil
	}
	return respond(w, 200, out)
}

func (s *Server) writeTenantFeature(w http.ResponseWriter, r *http.Request) error {
	a, e := s.workReadAccess(r)
	if e != nil {
		return e
	}
	feature := r.PathValue("feature")
	if !in(feature, tenantFeatureNames...) {
		return missing()
	}
	var input struct {
		Enabled bool `json:"enabled"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var row ConnectTenantFeature
	afterCommit := func() {}
	e = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		if !leadership(a.Member.Role) {
			return denied()
		}
		e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND feature=?", a.Company.ID, feature).First(&row).Error
		if e != nil && !errors.Is(e, gorm.ErrRecordNotFound) {
			return e
		}
		exists := e == nil
		if exists && row.Enabled == input.Enabled {
			return nil
		}
		if input.Enabled {
			// T052: the operator approves a pilot (external channels) for the
			// whole server before any company admin can switch it on.
			if e := s.tenantFeatureApproved(feature); e != nil {
				return e
			}
		}
		before := map[string]any{"enabled": exists && row.Enabled}
		row = ConnectTenantFeature{CompanyID: a.Company.ID, Feature: feature, Enabled: input.Enabled, Version: row.Version + 1, UpdatedBy: a.User.ID, UpdatedAt: time.Now().UTC()}
		if e := tx.Save(&row).Error; e != nil {
			return e
		}
		if feature == featureWorkflowAutomation {
			// The company lock (UPDATE) excludes every automation write here.
			apply := cancelCompanyRuns
			if input.Enabled {
				apply = activateCompanyWorkflows
			}
			if e := apply(tx, a.Company.ID, row.UpdatedAt); e != nil {
				return e
			}
		}
		if feature == featureExternalChannels && !input.Enabled {
			// T052: switching the pilot off ends every grant in this commit.
			var e error
			if afterCommit, e = s.endCompanyExternalGrants(tx, a.Company.ID, a.User.ID, row.UpdatedAt); e != nil {
				return e
			}
		}
		return connectAudit(tx, a.Company.ID, a.User.ID, "feature:"+feature, "tenant_feature_changed", before, map[string]any{"enabled": input.Enabled, "version": row.Version})
	})
	if e != nil {
		return e
	}
	afterCommit()
	return respond(w, 200, map[string]any{"feature": feature, "enabled": input.Enabled, "version": row.Version})
}

// automationCompany authorizes a company-level automation surface: outsiders
// and flag-off get 404, then (admin) leadership or 403. Reads run in one
// read snapshot; writes inside the company access fence.
func (s *Server) automationCompany(r *http.Request, feature string, admin, write bool, fn func(*gorm.DB, *access) error) error {
	a, e := s.workReadAccess(r)
	if e != nil {
		return e
	}
	check := func(tx *gorm.DB) error {
		if e := requireFeature(tx, a.Company.ID, feature); e != nil {
			return e
		}
		if admin && !leadership(a.Member.Role) {
			return denied()
		}
		return fn(tx, a)
	}
	if write {
		return s.withAccessTransaction(r, a, check)
	}
	return s.workRead(r, check)
}

func (s *Server) automationCatalog(w http.ResponseWriter, r *http.Request) error {
	if e := s.automationCompany(r, featureWorkflowAutomation, false, false, func(*gorm.DB, *access) error { return nil }); e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"version": automationCatalogVersion, "triggers": automationTriggers, "actions": automationActions, "maxActions": maxWorkflowActions})
}

// --- service accounts and tokens (T050.02) -----------------------------------

type scopeInput struct {
	Name          string   `json:"name"`
	RoomIDs       []string `json:"roomIds"`
	Actions       []string `json:"actions"`
	ExpiresInDays int      `json:"expiresInDays"`
}

func uniqueList(items []string, max int, valid func(string) bool) bool {
	if len(items) == 0 || len(items) > max {
		return false
	}
	seen := map[string]bool{}
	for _, item := range items {
		if seen[item] || !valid(item) {
			return false
		}
		seen[item] = true
	}
	return true
}

func validActionScope(actions []string) bool {
	return uniqueList(actions, len(automationActions), func(v string) bool { return catalogHas(automationActions, v) })
}

func serviceTokenState(t ConnectServiceToken, now time.Time) string {
	switch {
	case t.RevokedAt != nil:
		return "revoked"
	case !t.ExpiresAt.After(now):
		return "expired"
	}
	return "active"
}

func serviceTokenView(t ConnectServiceToken, now time.Time) map[string]any {
	return map[string]any{"id": t.ID, "serviceAccountId": t.ServiceAccountID, "name": t.Name, "roomIds": t.RoomIDs, "actions": t.Actions, "expiresAt": t.ExpiresAt, "createdAt": t.CreatedAt, "lastUsedAt": t.LastUsedAt, "revokedAt": t.RevokedAt, "state": serviceTokenState(t, now)}
}

func serviceAccountView(sa ConnectServiceAccount) map[string]any {
	return map[string]any{"id": sa.ID, "name": sa.Name, "roomIds": sa.RoomIDs, "actions": sa.Actions, "status": sa.Status, "createdAt": sa.CreatedAt}
}

func (s *Server) listServiceAccounts(w http.ResponseWriter, r *http.Request) error {
	out := []map[string]any{}
	e := s.automationCompany(r, featureWorkflowAutomation, true, false, func(tx *gorm.DB, a *access) error {
		var accounts []ConnectServiceAccount
		if e := tx.Where("company_id=?", a.Company.ID).Order("created_at, id").Find(&accounts).Error; e != nil {
			return e
		}
		var tokens []ConnectServiceToken
		if e := tx.Where("company_id=?", a.Company.ID).Order("created_at, id").Find(&tokens).Error; e != nil {
			return e
		}
		now := time.Now().UTC()
		for _, sa := range accounts {
			view := serviceAccountView(sa)
			list := []map[string]any{}
			for _, t := range tokens {
				if t.ServiceAccountID == sa.ID {
					list = append(list, serviceTokenView(t, now))
				}
			}
			view["tokens"] = list
			out = append(out, view)
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"serviceAccounts": out})
}

// automationRoomScope: a service account may be scoped only to group rooms
// and channels the admin can open now (no blind IDs, never a DM).
func automationRoomScope(tx *gorm.DB, a *access, rooms []string) error {
	if !uniqueList(rooms, 50, func(v string) bool { return clean(v, 80) }) {
		return invalid("Choose 1–50 rooms.")
	}
	for _, id := range rooms {
		scope, e := conversationAccess(tx, a.User.ID, a.Company.ID, id)
		if e != nil {
			if isAPIError(e) {
				return invalid("Choose group rooms or channels you can open.")
			}
			return e
		}
		if scope.Conversation.Kind == "dm" {
			return invalid("Choose group rooms or channels you can open.")
		}
	}
	return nil
}

func (s *Server) createServiceAccount(w http.ResponseWriter, r *http.Request) error {
	var input scopeInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var sa ConnectServiceAccount
	e := s.automationCompany(r, featureWorkflowAutomation, true, true, func(tx *gorm.DB, a *access) error {
		if !clean(input.Name, 120) || input.ExpiresInDays != 0 {
			return invalid("Name the service account (up to 120 characters).")
		}
		if !validActionScope(input.Actions) {
			return invalid("Choose actions from the catalog.")
		}
		if e := automationRoomScope(tx, a, input.RoomIDs); e != nil {
			return e
		}
		sa = ConnectServiceAccount{ID: newID("sva"), CompanyID: a.Company.ID, Name: strings.TrimSpace(input.Name), RoomIDs: input.RoomIDs, Actions: input.Actions, Status: serviceAccountActive, CreatedBy: a.User.ID, CreatedAt: time.Now().UTC()}
		if e := tx.Create(&sa).Error; e != nil {
			return e
		}
		return connectAudit(tx, a.Company.ID, a.User.ID, "service_account:"+sa.ID, "service_account_created", nil, serviceAccountView(sa))
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"serviceAccount": serviceAccountView(sa)})
}

// patchServiceAccount disables a service account (irreversible): its tokens
// are revoked in the same commit and every queued run fails closed.
func (s *Server) patchServiceAccount(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Status string `json:"status"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var sa ConnectServiceAccount
	e := s.automationCompany(r, featureWorkflowAutomation, true, true, func(tx *gorm.DB, a *access) error {
		if input.Status != serviceAccountDisabled {
			return invalid("A service account can only be disabled.")
		}
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND id=?", a.Company.ID, r.PathValue("sa")).First(&sa).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return missing()
			}
			return e
		}
		if sa.Status == serviceAccountDisabled {
			return nil
		}
		now := time.Now().UTC()
		if e := tx.Model(&ConnectServiceAccount{}).Where("id=?", sa.ID).Updates(map[string]any{"status": serviceAccountDisabled, "disabled_by": a.User.ID, "disabled_at": now}).Error; e != nil {
			return e
		}
		if e := tx.Model(&ConnectServiceToken{}).Where("company_id=? AND service_account_id=? AND revoked_at IS NULL", a.Company.ID, sa.ID).Updates(map[string]any{"revoked_by": a.User.ID, "revoked_at": now}).Error; e != nil {
			return e
		}
		sa.Status = serviceAccountDisabled
		return connectAudit(tx, a.Company.ID, a.User.ID, "service_account:"+sa.ID, "service_account_disabled", map[string]any{"status": serviceAccountActive}, map[string]any{"status": serviceAccountDisabled})
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"serviceAccount": serviceAccountView(sa)})
}

func (s *Server) createServiceToken(w http.ResponseWriter, r *http.Request) error {
	var input scopeInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var token ConnectServiceToken
	secret := randomSecret("swt_")
	e := s.automationCompany(r, featureWorkflowAutomation, true, true, func(tx *gorm.DB, a *access) error {
		var sa ConnectServiceAccount
		if e := lockCommunicationRow(tx, "SHARE").Where("company_id=? AND id=?", a.Company.ID, r.PathValue("sa")).First(&sa).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return missing()
			}
			return e
		}
		if sa.Status != serviceAccountActive {
			return invalid("This service account is disabled.")
		}
		if !clean(input.Name, 120) || input.ExpiresInDays < 1 || input.ExpiresInDays > 365 {
			return invalid("Name the token and choose an expiry of 1–365 days.")
		}
		if !validActionScope(input.Actions) || !containsAll(sa.Actions, input.Actions...) {
			return invalid("A token's actions must be within its service account's actions.")
		}
		if !uniqueList(input.RoomIDs, 50, func(v string) bool { return in(v, sa.RoomIDs...) }) {
			return invalid("A token's rooms must be within its service account's rooms.")
		}
		now := time.Now().UTC()
		token = ConnectServiceToken{ID: newID("swk"), CompanyID: a.Company.ID, ServiceAccountID: sa.ID, Name: strings.TrimSpace(input.Name), TokenHash: hashToken(secret), RoomIDs: input.RoomIDs, Actions: input.Actions, ExpiresAt: now.Add(time.Duration(input.ExpiresInDays) * 24 * time.Hour), CreatedBy: a.User.ID, CreatedAt: now}
		if e := tx.Create(&token).Error; e != nil {
			return e
		}
		return connectAudit(tx, a.Company.ID, a.User.ID, "service_token:"+token.ID, "service_token_created", nil, map[string]any{"serviceAccountId": sa.ID, "name": token.Name, "roomIds": token.RoomIDs, "actions": token.Actions, "expiresAt": token.ExpiresAt})
	})
	if e != nil {
		return e
	}
	// The secret is shown exactly once; only its SHA-256 is stored.
	return respond(w, 200, map[string]any{"token": serviceTokenView(token, time.Now().UTC()), "secret": secret})
}

func (s *Server) revokeServiceToken(w http.ResponseWriter, r *http.Request) error {
	e := s.automationCompany(r, featureWorkflowAutomation, true, true, func(tx *gorm.DB, a *access) error {
		var token ConnectServiceToken
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND service_account_id=? AND id=?", a.Company.ID, r.PathValue("sa"), r.PathValue("tid")).First(&token).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return missing()
			}
			return e
		}
		if token.RevokedAt != nil {
			return nil
		}
		if e := tx.Model(&ConnectServiceToken{}).Where("id=?", token.ID).Updates(map[string]any{"revoked_by": a.User.ID, "revoked_at": time.Now().UTC()}).Error; e != nil {
			return e
		}
		return connectAudit(tx, a.Company.ID, a.User.ID, "service_token:"+token.ID, "service_token_revoked", map[string]any{"state": "active"}, map[string]any{"state": "revoked"})
	})
	if e != nil {
		return e
	}
	return ok(w, r.PathValue("tid"))
}

// --- webhook endpoints (T050.02) ---------------------------------------------

// validateWebhookURL accepts https URLs (plain http only in tests) without
// credentials or fragments. An IP literal must be public; a host name is
// checked again at connection time, after resolution (DNS rebinding).
func (s *Server) validateWebhookURL(raw string) (*url.URL, error) {
	u, e := url.Parse(raw)
	if e != nil || len(raw) > 2048 || u.Host == "" || u.User != nil || u.Fragment != "" || strings.Contains(raw, "#") || u.Opaque != "" {
		return nil, invalid("Use an https URL without credentials or fragment.")
	}
	if u.Scheme != "https" && !(s.automation.allowHTTP && u.Scheme == "http") {
		return nil, invalid("Use an https URL without credentials or fragment.")
	}
	host := u.Hostname()
	if host == "" {
		return nil, invalid("Use an https URL without credentials or fragment.")
	}
	if addr, e := netip.ParseAddr(host); e == nil && !s.automationAddrAllowed(addr) {
		return nil, invalid("Webhooks cannot target private, loopback or link-local addresses.")
	}
	if port := u.Port(); port != "" {
		if n, e := strconv.Atoi(port); e != nil || n < 1 || n > 65535 {
			return nil, invalid("Use a valid port.")
		}
	}
	return u, nil
}

func webhookEndpointView(e ConnectWebhookEndpoint) map[string]any {
	host := ""
	if u, err := url.Parse(e.URL); err == nil {
		host = u.Host
	}
	return map[string]any{"id": e.ID, "name": e.Name, "url": e.URL, "host": host, "status": e.Status, "createdAt": e.CreatedAt}
}

func (s *Server) listWebhookEndpoints(w http.ResponseWriter, r *http.Request) error {
	out := []map[string]any{}
	e := s.automationCompany(r, featureWorkflowAutomation, true, false, func(tx *gorm.DB, a *access) error {
		var rows []ConnectWebhookEndpoint
		if e := tx.Where("company_id=?", a.Company.ID).Order("created_at, id").Find(&rows).Error; e != nil {
			return e
		}
		for _, row := range rows {
			out = append(out, webhookEndpointView(row))
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"endpoints": out})
}

func (s *Server) createWebhookEndpoint(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Name string `json:"name"`
		URL  string `json:"url"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var endpoint ConnectWebhookEndpoint
	secret := randomSecret("whsec_")
	e := s.automationCompany(r, featureWorkflowAutomation, true, true, func(tx *gorm.DB, a *access) error {
		if !clean(input.Name, 120) {
			return invalid("Name the endpoint (up to 120 characters).")
		}
		u, e := s.validateWebhookURL(strings.TrimSpace(input.URL))
		if e != nil {
			return e
		}
		endpoint = ConnectWebhookEndpoint{ID: newID("whk"), CompanyID: a.Company.ID, Name: strings.TrimSpace(input.Name), URL: u.String(), Status: endpointActive, CreatedBy: a.User.ID, CreatedAt: time.Now().UTC()}
		if endpoint.SecretCipher, e = s.sealIntegrationSecret([]byte(secret), webhookSecretAAD(endpoint)); e != nil {
			return e
		}
		if e := tx.Create(&endpoint).Error; e != nil {
			return e
		}
		return connectAudit(tx, a.Company.ID, a.User.ID, "webhook_endpoint:"+endpoint.ID, "webhook_endpoint_created", nil, map[string]any{"name": endpoint.Name, "host": u.Host})
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"endpoint": webhookEndpointView(endpoint), "secret": secret})
}

func (s *Server) disableWebhookEndpoint(w http.ResponseWriter, r *http.Request) error {
	e := s.automationCompany(r, featureWorkflowAutomation, true, true, func(tx *gorm.DB, a *access) error {
		var endpoint ConnectWebhookEndpoint
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND id=?", a.Company.ID, r.PathValue("eid")).First(&endpoint).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return missing()
			}
			return e
		}
		if endpoint.Status == endpointDisabled {
			return nil
		}
		if e := tx.Model(&ConnectWebhookEndpoint{}).Where("id=?", endpoint.ID).Updates(map[string]any{"status": endpointDisabled, "disabled_by": a.User.ID, "disabled_at": time.Now().UTC()}).Error; e != nil {
			return e
		}
		return connectAudit(tx, a.Company.ID, a.User.ID, "webhook_endpoint:"+endpoint.ID, "webhook_endpoint_disabled", map[string]any{"status": endpointActive}, map[string]any{"status": endpointDisabled})
	})
	if e != nil {
		return e
	}
	return ok(w, r.PathValue("eid"))
}

// --- room workflows (T050.01) ------------------------------------------------

func canManageAutomation(scope *conversationScope) bool {
	return scope.Conversation.Kind != "dm" && scope.canPost() && (scope.canManage() || leadership(scope.CompanyRole))
}

// canSeeAutomationRuns also guards the definitions (action text): a preview
// visitor of a from_join channel reads none of its content, whatever their
// company role.
func canSeeAutomationRuns(scope *conversationScope) bool {
	if !scope.Joined && scope.Conversation.HistoryVisibility == historyFromJoin {
		return false
	}
	return scope.Conversation.Kind != "dm" && scope.Role != "viewer" && (scope.canManage() || leadership(scope.CompanyRole))
}

type workflowInput struct {
	ExpectedVersion  int64                   `json:"expectedVersion"`
	Name             string                  `json:"name"`
	ServiceAccountID string                  `json:"serviceAccountId"`
	Trigger          string                  `json:"trigger"`
	TriggerConfig    automationTriggerConfig `json:"triggerConfig"`
	Actions          []automationAction      `json:"actions"`
}

var taskPriorities = []string{"critical", "high", "medium", "low"}

// validateWorkflowDefinition checks a definition against the catalog, the
// service account's scope and the publisher's own authority now.
func validateWorkflowDefinition(tx *gorm.DB, scope *conversationScope, input workflowInput) (ConnectWorkflowVersion, error) {
	v := ConnectWorkflowVersion{CompanyID: scope.CompanyID, CatalogVersion: automationCatalogVersion, Name: strings.TrimSpace(input.Name), ServiceAccountID: input.ServiceAccountID, TriggerType: input.Trigger, PublishedBy: scope.UserID, PublishedAt: time.Now().UTC(), PublisherAccessEpoch: scope.AccessEpoch, PublisherRoomEpoch: scope.Epoch}
	if !clean(input.Name, 120) {
		return v, invalid("Name the workflow (up to 120 characters).")
	}
	if !catalogHas(automationTriggers, input.Trigger) {
		return v, invalid("Choose a trigger from the catalog.")
	}
	keyword := strings.TrimSpace(input.TriggerConfig.Keyword)
	if keyword != "" && (input.Trigger != triggerMessagePosted || utf8.RuneCountInString(keyword) > 100) {
		return v, invalid("Only a message trigger takes a keyword (up to 100 characters).")
	}
	v.TriggerConfig = automationTriggerConfig{Keyword: keyword}
	if len(input.Actions) == 0 || len(input.Actions) > maxWorkflowActions {
		return v, invalid("Choose 1–5 actions.")
	}
	types := []string{}
	actions := make([]automationAction, 0, len(input.Actions))
	var work *access
	for _, action := range input.Actions {
		if !catalogHas(automationActions, action.Type) {
			return v, invalid("Choose actions from the catalog.")
		}
		types = append(types, action.Type)
		switch action.Type {
		case actionMessagePost:
			body := strings.TrimSpace(action.Body)
			if action.Title != "" || action.OwnerID != "" || action.Priority != "" || action.EndpointID != "" || utf8.RuneCountInString(body) > 2000 {
				return v, invalid("A message action takes only a body of up to 2,000 characters.")
			}
			if e := validateMessageContent("", body); e != nil {
				return v, e
			}
			actions = append(actions, automationAction{Type: action.Type, Body: body})
		case actionTaskCreate:
			title := strings.TrimSpace(action.Title)
			if action.Body != "" || action.EndpointID != "" || !clean(title, 240) {
				return v, invalid("A task action takes a title (up to 240 characters), an owner and a priority.")
			}
			if action.OwnerID == "" {
				return v, invalid("Choose the task owner explicitly.")
			}
			priority := action.Priority
			if priority == "" {
				priority = "medium"
			}
			if !in(priority, taskPriorities...) {
				return v, invalid("Choose critical, high, medium or low priority.")
			}
			if work == nil {
				a, e := communicationWorkAccess(tx, scope)
				if e != nil {
					return v, e
				}
				work = a
			}
			if !work.activeUser(action.OwnerID) {
				return v, invalid("The task owner must be an active company member.")
			}
			if !work.canCreate(action.OwnerID, "") {
				return v, denied()
			}
			actions = append(actions, automationAction{Type: action.Type, Title: title, OwnerID: action.OwnerID, Priority: priority})
		case actionWebhookCall:
			if action.Body != "" || action.Title != "" || action.OwnerID != "" || action.Priority != "" {
				return v, invalid("A webhook action takes only an endpoint.")
			}
			var endpoint ConnectWebhookEndpoint
			if e := tx.Where("company_id=? AND id=? AND status=?", scope.CompanyID, action.EndpointID, endpointActive).First(&endpoint).Error; e != nil {
				if errors.Is(e, gorm.ErrRecordNotFound) {
					return v, invalid("Choose an active webhook endpoint.")
				}
				return v, e
			}
			actions = append(actions, automationAction{Type: action.Type, EndpointID: endpoint.ID})
		}
	}
	var sa ConnectServiceAccount
	if e := tx.Where("company_id=? AND id=?", scope.CompanyID, input.ServiceAccountID).First(&sa).Error; e != nil && !errors.Is(e, gorm.ErrRecordNotFound) {
		return v, e
	}
	if sa.ID == "" || sa.Status != serviceAccountActive || !in(scope.Conversation.ID, sa.RoomIDs...) || !containsAll(sa.Actions, types...) {
		return v, invalid("Choose an active service account scoped to this room and these actions.")
	}
	v.Actions = actions
	v.DefinitionHash = payloadHash(map[string]any{"catalogVersion": v.CatalogVersion, "name": v.Name, "serviceAccountId": v.ServiceAccountID, "trigger": v.TriggerType, "triggerConfig": v.TriggerConfig, "actions": v.Actions})
	return v, nil
}

func actionTypes(v ConnectWorkflowVersion) []string {
	out := []string{}
	for _, a := range v.Actions {
		out = append(out, a.Type)
	}
	return out
}

func workflowVersionView(v ConnectWorkflowVersion) map[string]any {
	return map[string]any{"version": v.Version, "catalogVersion": v.CatalogVersion, "name": v.Name, "trigger": v.TriggerType, "triggerConfig": v.TriggerConfig, "actions": v.Actions, "serviceAccountId": v.ServiceAccountID, "publishedBy": v.PublishedBy, "publishedAt": v.PublishedAt, "definitionHash": v.DefinitionHash}
}

func workflowView(wf ConnectWorkflow, v ConnectWorkflowVersion, manage bool) map[string]any {
	view := map[string]any{"id": wf.ID, "name": wf.Name, "trigger": wf.TriggerType, "status": wf.Status, "currentVersion": wf.CurrentVersion, "actionTypes": actionTypes(v), "updatedAt": wf.UpdatedAt}
	if wf.PausedReason != "" {
		view["pausedReason"] = wf.PausedReason
	}
	if manage {
		view["definition"] = workflowVersionView(v)
		view["serviceAccountId"] = v.ServiceAccountID
	}
	return view
}

// automationRoom runs fn inside the room boundary (read snapshot or the room
// write lock) after the flag gate.
func (s *Server) automationRoom(r *http.Request, write bool, fn func(*gorm.DB, *conversationScope) error) error {
	gate := func(tx *gorm.DB, scope *conversationScope) error {
		if e := requireFeature(tx, scope.CompanyID, featureWorkflowAutomation); e != nil {
			return e
		}
		return fn(tx, scope)
	}
	if write {
		return s.communicationTransactionFenced(r, nil, false, "UPDATE", lockAutomationCompany, gate)
	}
	return s.withCommunicationRead(r, gate)
}

func scopedWorkflow(tx *gorm.DB, scope *conversationScope, id string, lock bool) (ConnectWorkflow, ConnectWorkflowVersion, error) {
	var wf ConnectWorkflow
	var v ConnectWorkflowVersion
	q := tx
	if lock {
		q = lockCommunicationRow(tx, "UPDATE")
	}
	if e := q.Where("company_id=? AND conversation_id=? AND id=?", scope.CompanyID, scope.Conversation.ID, id).First(&wf).Error; e != nil {
		if errors.Is(e, gorm.ErrRecordNotFound) {
			return wf, v, missing()
		}
		return wf, v, e
	}
	e := tx.Where("company_id=? AND workflow_id=? AND version=?", scope.CompanyID, wf.ID, wf.CurrentVersion).First(&v).Error
	return wf, v, e
}

func (s *Server) roomAutomation(w http.ResponseWriter, r *http.Request) error {
	out := map[string]any{}
	e := s.automationRoom(r, false, func(tx *gorm.DB, scope *conversationScope) error {
		manage := canManageAutomation(scope)
		var rows []ConnectWorkflow
		if e := tx.Where("company_id=? AND conversation_id=?", scope.CompanyID, scope.Conversation.ID).Order("created_at, id").Find(&rows).Error; e != nil {
			return e
		}
		items := []map[string]any{}
		for _, wf := range rows {
			var v ConnectWorkflowVersion
			if e := tx.Where("company_id=? AND workflow_id=? AND version=?", scope.CompanyID, wf.ID, wf.CurrentVersion).First(&v).Error; e != nil {
				return e
			}
			items = append(items, workflowView(wf, v, manage || canSeeAutomationRuns(scope)))
		}
		out["workflows"], out["canManage"], out["canSeeRuns"] = items, manage, canSeeAutomationRuns(scope)
		if !manage {
			return nil
		}
		var accounts []ConnectServiceAccount
		if e := tx.Where("company_id=? AND status=?", scope.CompanyID, serviceAccountActive).Order("created_at, id").Find(&accounts).Error; e != nil {
			return e
		}
		available := []map[string]any{}
		for _, sa := range accounts {
			if in(scope.Conversation.ID, sa.RoomIDs...) {
				available = append(available, map[string]any{"id": sa.ID, "name": sa.Name, "actions": sa.Actions})
			}
		}
		var endpoints []ConnectWebhookEndpoint
		if e := tx.Where("company_id=? AND status=?", scope.CompanyID, endpointActive).Order("created_at, id").Find(&endpoints).Error; e != nil {
			return e
		}
		hooks := []map[string]any{}
		for _, endpoint := range endpoints {
			view := webhookEndpointView(endpoint)
			delete(view, "url")
			hooks = append(hooks, view)
		}
		out["serviceAccounts"], out["endpoints"], out["catalogVersion"] = available, hooks, automationCatalogVersion
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

func (s *Server) createWorkflow(w http.ResponseWriter, r *http.Request) error {
	var input workflowInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var view map[string]any
	e := s.automationRoom(r, true, func(tx *gorm.DB, scope *conversationScope) error {
		if scope.Conversation.Kind == "dm" {
			return invalid("Automations run in group rooms and channels, never in direct messages.")
		}
		if !canManageAutomation(scope) {
			return denied()
		}
		if input.ExpectedVersion != 0 {
			return invalid("A new workflow has no expected version.")
		}
		v, e := validateWorkflowDefinition(tx, scope, input)
		if e != nil {
			return e
		}
		now := time.Now().UTC()
		wf := ConnectWorkflow{ID: newID("wfl"), CompanyID: scope.CompanyID, ConversationID: scope.Conversation.ID, Name: v.Name, TriggerType: v.TriggerType, Status: workflowActive, CurrentVersion: 1, ActiveFromEvent: scope.Conversation.NextEvent, CreatedBy: scope.UserID, CreatedAt: now, UpdatedAt: now}
		v.WorkflowID, v.Version = wf.ID, 1
		if e := tx.Create(&wf).Error; e != nil {
			return e
		}
		if e := tx.Create(&v).Error; e != nil {
			return e
		}
		if e := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&ConnectWorkflowCursor{CompanyID: scope.CompanyID, ConversationID: scope.Conversation.ID, EventSequence: scope.Conversation.NextEvent, UpdatedAt: now}).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, scope.CompanyID, scope.UserID, "workflow:"+wf.ID, "workflow_published", nil, map[string]any{"conversationId": wf.ConversationID, "version": 1, "definitionHash": v.DefinitionHash, "trigger": v.TriggerType, "actions": actionTypes(v), "serviceAccountId": v.ServiceAccountID}); e != nil {
			return e
		}
		view = workflowView(wf, v, true)
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"workflow": view})
}

// publishWorkflowVersion appends version n+1; published versions are never
// changed, and runs keep the version they recorded.
func (s *Server) publishWorkflowVersion(w http.ResponseWriter, r *http.Request) error {
	var input workflowInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var view map[string]any
	e := s.automationRoom(r, true, func(tx *gorm.DB, scope *conversationScope) error {
		wf, prior, e := scopedWorkflow(tx, scope, r.PathValue("wf"), true)
		if e != nil {
			return e
		}
		if !canManageAutomation(scope) {
			return denied()
		}
		if input.ExpectedVersion != wf.CurrentVersion {
			return conflict()
		}
		v, e := validateWorkflowDefinition(tx, scope, input)
		if e != nil {
			return e
		}
		v.WorkflowID, v.Version = wf.ID, wf.CurrentVersion+1
		if e := tx.Create(&v).Error; e != nil {
			return constraintConflict(e)
		}
		now := time.Now().UTC()
		updates := map[string]any{"current_version": v.Version, "name": v.Name, "trigger_type": v.TriggerType, "updated_at": now}
		if v.TriggerType != prior.TriggerType || v.TriggerConfig != prior.TriggerConfig {
			// A new trigger starts now: room history never matches it.
			updates["active_from_event"], wf.ActiveFromEvent = scope.Conversation.NextEvent, scope.Conversation.NextEvent
		}
		res := tx.Model(&ConnectWorkflow{}).Where("id=? AND current_version=?", wf.ID, wf.CurrentVersion).Updates(updates)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return conflict()
		}
		wf.CurrentVersion, wf.Name, wf.TriggerType, wf.UpdatedAt = v.Version, v.Name, v.TriggerType, now
		if e := connectAudit(tx, scope.CompanyID, scope.UserID, "workflow:"+wf.ID, "workflow_published", map[string]any{"version": v.Version - 1}, map[string]any{"conversationId": wf.ConversationID, "version": v.Version, "definitionHash": v.DefinitionHash, "trigger": v.TriggerType, "actions": actionTypes(v), "serviceAccountId": v.ServiceAccountID}); e != nil {
			return e
		}
		view = workflowView(wf, v, true)
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"workflow": view})
}

// patchWorkflow pauses or resumes. Resuming (also after the circuit breaker)
// starts from the room's current event: nothing from the pause backfills.
func (s *Server) patchWorkflow(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Status string `json:"status"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var view map[string]any
	e := s.automationRoom(r, true, func(tx *gorm.DB, scope *conversationScope) error {
		wf, v, e := scopedWorkflow(tx, scope, r.PathValue("wf"), true)
		if e != nil {
			return e
		}
		if !canManageAutomation(scope) {
			return denied()
		}
		if !in(input.Status, workflowActive, workflowPaused) {
			return invalid("Choose active or paused.")
		}
		if wf.Status != input.Status {
			before := map[string]any{"status": wf.Status, "pausedReason": wf.PausedReason}
			now := time.Now().UTC()
			updates := map[string]any{"status": input.Status, "updated_at": now}
			if input.Status == workflowActive {
				updates["paused_reason"], updates["active_from_event"] = "", scope.Conversation.NextEvent
				wf.PausedReason, wf.ActiveFromEvent = "", scope.Conversation.NextEvent
			} else {
				updates["paused_reason"] = "manual"
				wf.PausedReason = "manual"
				if e := cancelWorkflowRuns(tx, wf, now); e != nil {
					return e
				}
			}
			if e := tx.Model(&ConnectWorkflow{}).Where("id=?", wf.ID).Updates(updates).Error; e != nil {
				return e
			}
			wf.Status, wf.UpdatedAt = input.Status, now
			if e := connectAudit(tx, scope.CompanyID, scope.UserID, "workflow:"+wf.ID, "workflow_status_changed", before, map[string]any{"status": wf.Status, "pausedReason": wf.PausedReason}); e != nil {
				return e
			}
		}
		view = workflowView(wf, v, true)
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"workflow": view})
}

func (s *Server) listWorkflowVersions(w http.ResponseWriter, r *http.Request) error {
	out := []map[string]any{}
	e := s.automationRoom(r, false, func(tx *gorm.DB, scope *conversationScope) error {
		wf, _, e := scopedWorkflow(tx, scope, r.PathValue("wf"), false)
		if e != nil {
			return e
		}
		if !canSeeAutomationRuns(scope) {
			return denied()
		}
		var rows []ConnectWorkflowVersion
		if e := tx.Where("company_id=? AND workflow_id=?", scope.CompanyID, wf.ID).Order("version").Find(&rows).Error; e != nil {
			return e
		}
		for _, v := range rows {
			out = append(out, workflowVersionView(v))
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"versions": out})
}

func workflowRunView(run ConnectWorkflowRun) map[string]any {
	view := map[string]any{"id": run.ID, "version": run.WorkflowVersion, "trigger": run.TriggerType, "source": run.Source, "status": run.Status, "attempts": run.Attempts, "createdAt": run.CreatedAt, "finishedAt": run.FinishedAt, "steps": run.Steps}
	if run.ErrorClass != "" {
		view["error"] = run.ErrorClass
	}
	if run.Status == runQueued && run.Attempts > 0 {
		view["nextAttemptAt"] = run.NextAttemptAt
	}
	return view
}

func (s *Server) listWorkflowRuns(w http.ResponseWriter, r *http.Request) error {
	limit := 50
	if raw := r.URL.Query().Get("limit"); raw != "" {
		n, e := strconv.Atoi(raw)
		if e != nil || n < 1 || n > 100 {
			return invalid("limit must be 1–100.")
		}
		limit = n
	}
	out := []map[string]any{}
	e := s.automationRoom(r, false, func(tx *gorm.DB, scope *conversationScope) error {
		wf, _, e := scopedWorkflow(tx, scope, r.PathValue("wf"), false)
		if e != nil {
			return e
		}
		if !canSeeAutomationRuns(scope) {
			return denied()
		}
		var rows []ConnectWorkflowRun
		if e := tx.Where("company_id=? AND workflow_id=?", scope.CompanyID, wf.ID).Order("created_at DESC, id DESC").Limit(limit).Find(&rows).Error; e != nil {
			return e
		}
		for _, run := range rows {
			out = append(out, workflowRunView(run))
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"runs": out})
}

// --- inbound form hook (T050.02 / T050.03) -----------------------------------

var formFieldKey = regexp.MustCompile(`^[a-z][a-z0-9_]{0,39}$`)

func unauthenticatedToken() error {
	return &apiError{401, "unauthenticated", "A valid service token is required.", nil}
}

// automationHook accepts a form submission authenticated by a scoped
// service-account token. Order: token (401), tenant path, flag, workflow and
// token scope (404, uniform), then the request. The Idempotency-Key makes a
// replay return the same run; a changed replay is 409.
func (s *Server) automationHook(w http.ResponseWriter, r *http.Request) error {
	raw, found := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !found || !strings.HasPrefix(raw, "swt_") || len(raw) > 200 {
		return unauthenticatedToken()
	}
	now := time.Now().UTC()
	var token ConnectServiceToken
	if e := s.db.WithContext(r.Context()).Where("token_hash=?", hashToken(raw)).First(&token).Error; e != nil {
		if errors.Is(e, gorm.ErrRecordNotFound) {
			return unauthenticatedToken()
		}
		return e
	}
	if serviceTokenState(token, now) != "active" {
		return unauthenticatedToken()
	}
	var sa ConnectServiceAccount
	if e := s.db.WithContext(r.Context()).Where("company_id=? AND id=?", token.CompanyID, token.ServiceAccountID).First(&sa).Error; e != nil || sa.Status != serviceAccountActive {
		return unauthenticatedToken()
	}
	if token.CompanyID != r.PathValue("cid") {
		return missing()
	}
	cid := token.CompanyID
	key := r.Header.Get("Idempotency-Key")
	depth := 0
	if d := r.Header.Get("X-Schach-Automation-Depth"); d != "" {
		n, e := strconv.Atoi(d)
		if e != nil || n < 0 || n > 100 {
			return invalid("X-Schach-Automation-Depth must be a small non-negative integer.")
		}
		depth = n
	}
	var input struct {
		Fields map[string]any `json:"fields"`
	}
	var parsed error
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if e := d.Decode(&input); e != nil {
		parsed = &apiError{400, "invalid_json", "Send one JSON object with fields.", nil}
	}
	var result struct {
		ID       string
		Status   string
		Replayed bool
	}
	e := s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		if e := lockAutomationCompany(tx, cid); e != nil {
			return e
		}
		if e := requireFeature(tx, cid, featureWorkflowAutomation); e != nil {
			return e
		}
		// A workflow never changes rooms, so an unlocked read names the room
		// to lock before the workflow itself.
		var at ConnectWorkflow
		if e := tx.Select("conversation_id").Where("company_id=? AND id=?", cid, r.PathValue("wf")).First(&at).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return missing()
			}
			return e
		}
		if e := lockAutomationRoom(tx, cid, at.ConversationID); e != nil {
			return e
		}
		var wf ConnectWorkflow
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND id=?", cid, r.PathValue("wf")).First(&wf).Error; e != nil {
			return e
		}
		var v ConnectWorkflowVersion
		if e := tx.Where("company_id=? AND workflow_id=? AND version=?", cid, wf.ID, wf.CurrentVersion).First(&v).Error; e != nil {
			return e
		}
		types := actionTypes(v)
		if wf.TriggerType != triggerFormSubmitted || !in(wf.ConversationID, token.RoomIDs...) || !in(wf.ConversationID, sa.RoomIDs...) || !containsAll(token.Actions, types...) || v.ServiceAccountID != sa.ID {
			return missing()
		}
		if !clean(key, 100) {
			return invalid("Send an Idempotency-Key header (up to 100 characters).")
		}
		if parsed != nil {
			return parsed
		}
		fields := map[string]string{}
		if len(input.Fields) > 20 {
			return invalid("Send at most 20 fields.")
		}
		for k, raw := range input.Fields {
			value, isString := raw.(string)
			if !formFieldKey.MatchString(k) || !isString || !utf8.ValidString(value) || utf8.RuneCountInString(value) > 1000 {
				return invalid("Fields are lower-case keys with text values of up to 1,000 characters.")
			}
			fields[k] = value
		}
		hash := payloadHash(fields)
		triggerKey := "form:" + key
		var prior ConnectWorkflowRun
		err := tx.Where("company_id=? AND workflow_id=? AND trigger_key=?", cid, wf.ID, triggerKey).First(&prior).Error
		if err == nil {
			if prior.RequestHash != hash {
				return conflict()
			}
			result.ID, result.Status, result.Replayed = prior.ID, prior.Status, true
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if wf.Status != workflowActive {
			return &apiError{409, "workflow_paused", "This workflow is paused.", nil}
		}
		context := map[string]string{}
		for k, value := range fields {
			context["form."+k] = value
		}
		run := ConnectWorkflowRun{ID: newID("wfr"), CompanyID: cid, WorkflowID: wf.ID, WorkflowVersion: v.Version, ConversationID: wf.ConversationID, TriggerType: triggerFormSubmitted, TriggerKey: triggerKey, Source: "token", TokenID: token.ID, RequestHash: hash, TriggerContext: context, Depth: depth, Status: runQueued, NextAttemptAt: now, Steps: []automationStep{}, CreatedAt: now}
		admitted, e := s.admitRun(tx, &wf, v, now)
		if e != nil {
			return e
		}
		run.Status, run.ErrorClass = admitted.status, admitted.class
		if run.Status == runQueued && depth >= automationMaxDepth {
			run.Status, run.ErrorClass = runSuppressed, "loop_prevented"
		}
		if run.Status == runRateLimited {
			// The sender may retry: a refused submission never uses up its key.
			run.TriggerKey = "limited:" + run.ID
			if !admitted.record {
				result.Status = runRateLimited
				return nil
			}
		}
		if e := tx.Create(&run).Error; e != nil {
			return constraintConflict(e)
		}
		if run.Status != runQueued {
			run.FinishedAt = &now
			if e := tx.Model(&run).Update("finished_at", now).Error; e != nil {
				return e
			}
			if e := auditRun(tx, run, v, sa.ID); e != nil {
				return e
			}
		}
		if e := tx.Model(&ConnectServiceToken{}).Where("id=?", token.ID).Update("last_used_at", now).Error; e != nil {
			return e
		}
		result.ID, result.Status = run.ID, run.Status
		return nil
	})
	if e != nil {
		return e
	}
	body := map[string]any{"status": result.Status, "replayed": result.Replayed}
	if result.ID != "" {
		body["runId"] = result.ID
	}
	switch {
	case result.Replayed:
		return respond(w, 200, body)
	case result.Status == runRateLimited:
		w.Header().Set("Retry-After", strconv.Itoa(int(s.automation.window.Seconds())))
		return respond(w, 429, body)
	}
	return respond(w, 202, body)
}
