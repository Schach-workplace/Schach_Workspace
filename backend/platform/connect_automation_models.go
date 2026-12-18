package platform

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/netip"
	"time"

	"gorm.io/gorm"
)

// T050: workflow automation and scoped integrations (migration 90).
//
// Product decision (T002, 2026-12-16): built and tested, but OFF BY DEFAULT
// behind tenant flags. Only company leadership turns a flag on, audited. With
// a flag off every automation and connector surface answers the uniform 404.

const (
	featureWorkflowAutomation = "workflow_automation"
	featureCalendarConnector  = "calendar_connector"
)

// tenantFeatureNames: featureExternalChannels is T052's pilot (migration 101),
// which also needs the operator's approval (tenantFeatureApproved).
var tenantFeatureNames = []string{featureWorkflowAutomation, featureCalendarConnector, featureExternalChannels}

// ConnectTenantFeature is one tenant flag. No row means off.
type ConnectTenantFeature struct {
	CompanyID string    `gorm:"primaryKey;size:80"`
	Feature   string    `gorm:"primaryKey;size:40"`
	Enabled   bool      `gorm:"not null;default:false"`
	Version   int64     `gorm:"not null;default:0"`
	UpdatedBy string    `gorm:"size:80;not null"`
	UpdatedAt time.Time `gorm:"not null"`
}

// tenantFeatureOn reads a tenant flag (fail closed: no row is off).
func tenantFeatureOn(tx *gorm.DB, cid, feature string) (bool, error) {
	var row ConnectTenantFeature
	e := tx.Where("company_id=? AND feature=?", cid, feature).First(&row).Error
	if errors.Is(e, gorm.ErrRecordNotFound) {
		return false, nil
	}
	return row.Enabled, e
}

// requireFeature is the uniform flag gate: the same 404 as an outsider.
func requireFeature(tx *gorm.DB, cid, feature string) error {
	on, e := tenantFeatureOn(tx, cid, feature)
	if e != nil {
		return e
	}
	if !on {
		return missing()
	}
	return nil
}

// --- catalog (T050.01) ----------------------------------------------------

// automationCatalogVersion versions the allow-listed triggers and actions.
// A published workflow version records the catalog version it was checked
// against; a later catalog change never reinterprets an older version.
const automationCatalogVersion = 1

type automationCatalogEntry struct {
	Type        string   `json:"type"`
	Label       string   `json:"label"`
	Description string   `json:"description"`
	Fields      []string `json:"fields"`
	// Source: "event" (room event log) or "token" (inbound service token).
	Source string `json:"source,omitempty"`
}

const (
	triggerMessagePosted    = "message.posted"
	triggerDecisionApproved = "decision.approved"
	triggerTaskLinked       = "task.linked"
	triggerMeetingEnded     = "meeting.ended"
	triggerFormSubmitted    = "form.submitted"

	actionMessagePost = "message.post"
	actionTaskCreate  = "task.create"
	actionWebhookCall = "webhook.call"
)

var automationTriggers = []automationCatalogEntry{
	{triggerMessagePosted, "Message posted", "A person posts a message in this room (optionally containing a keyword). Messages posted by automations never trigger automations.", []string{"keyword"}, "event"},
	{triggerDecisionApproved, "Decision approved", "A decision form in this room is confirmed by its reviewer.", []string{}, "event"},
	{triggerTaskLinked, "Task created from a message", "A person turns a message in this room into a task.", []string{}, "event"},
	{triggerMeetingEnded, "Meeting ended", "A call or meeting in this room ends.", []string{}, "event"},
	{triggerFormSubmitted, "Form submitted", "An integration submits a form with a scoped service-account token.", []string{"fields"}, "token"},
}

var automationActions = []automationCatalogEntry{
	{actionMessagePost, "Post a message", "Posts a message in this room on behalf of the publisher.", []string{"body"}, ""},
	{actionTaskCreate, "Create a task", "Creates a task through the task engine, with an explicit owner the publisher may assign.", []string{"title", "ownerId", "priority"}, ""},
	{actionWebhookCall, "Call a webhook", "Sends a signed request to an endpoint a company admin registered.", []string{"endpointId"}, ""},
}

// eventTriggerKinds maps the room event log to the event triggers.
var eventTriggerKinds = map[string]string{
	eventMessageCreated: triggerMessagePosted,
	eventRecordResponse: triggerDecisionApproved,
	eventWorkLinked:     triggerTaskLinked,
	eventCallEnded:      triggerMeetingEnded,
}

var eventTriggerTypes = []string{triggerMessagePosted, triggerDecisionApproved, triggerTaskLinked, triggerMeetingEnded}

func catalogHas(list []automationCatalogEntry, kind string) bool {
	for _, entry := range list {
		if entry.Type == kind {
			return true
		}
	}
	return false
}

const (
	maxWorkflowActions       = 5
	automationRunMaxAttempts = 5
	// automationMaxDepth bounds chains through external systems: an inbound
	// form whose X-Schach-Automation-Depth is at least this is suppressed.
	// Room events authored by an automation never trigger (depth 1).
	automationMaxDepth = 2
)

type automationTriggerConfig struct {
	Keyword string `json:"keyword,omitempty"`
}

type automationAction struct {
	Type       string `json:"type"`
	Body       string `json:"body,omitempty"`
	Title      string `json:"title,omitempty"`
	OwnerID    string `json:"ownerId,omitempty"`
	Priority   string `json:"priority,omitempty"`
	EndpointID string `json:"endpointId,omitempty"`
}

type automationStep struct {
	Action     string `json:"action"`
	Status     string `json:"status"`
	MessageID  string `json:"messageId,omitempty"`
	TaskID     string `json:"taskId,omitempty"`
	HTTPStatus int    `json:"httpStatus,omitempty"`
}

// --- models ---------------------------------------------------------------

const (
	serviceAccountActive   = "active"
	serviceAccountDisabled = "disabled"
	endpointActive         = "active"
	endpointDisabled       = "disabled"
	workflowActive         = "active"
	workflowPaused         = "paused"

	runQueued      = "queued"
	runSucceeded   = "succeeded"
	runFailed      = "failed"
	runSuppressed  = "suppressed"
	runRateLimited = "rate_limited"
	runCanceled    = "canceled"
)

// ConnectServiceAccount is the principal a workflow runs as. Its scope (rooms
// and action types) is set by a company admin; a run never exceeds it, nor
// what the publisher of the workflow version could do then and can do now.
type ConnectServiceAccount struct {
	ID         string    `gorm:"primaryKey;size:80"`
	CompanyID  string    `gorm:"size:80;not null;index:connect_service_accounts_company"`
	Name       string    `gorm:"size:120;not null"`
	RoomIDs    []string  `gorm:"serializer:json;type:jsonb;not null"`
	Actions    []string  `gorm:"serializer:json;type:jsonb;not null"`
	Status     string    `gorm:"size:20;not null"`
	CreatedBy  string    `gorm:"size:80;not null"`
	CreatedAt  time.Time `gorm:"not null"`
	DisabledBy *string   `gorm:"size:80"`
	DisabledAt *time.Time
}

// ConnectServiceToken is a scoped bearer token of a service account. Only
// its SHA-256 is stored; the secret is shown once at creation.
type ConnectServiceToken struct {
	ID               string    `gorm:"primaryKey;size:80"`
	CompanyID        string    `gorm:"size:80;not null;index:connect_service_tokens_account,priority:1"`
	ServiceAccountID string    `gorm:"size:80;not null;index:connect_service_tokens_account,priority:2"`
	Name             string    `gorm:"size:120;not null"`
	TokenHash        string    `gorm:"size:64;not null;uniqueIndex:connect_service_tokens_hash"`
	RoomIDs          []string  `gorm:"serializer:json;type:jsonb;not null"`
	Actions          []string  `gorm:"serializer:json;type:jsonb;not null"`
	ExpiresAt        time.Time `gorm:"not null"`
	CreatedBy        string    `gorm:"size:80;not null"`
	CreatedAt        time.Time `gorm:"not null"`
	LastUsedAt       *time.Time
	RevokedBy        *string `gorm:"size:80"`
	RevokedAt        *time.Time
}

// ConnectWebhookEndpoint is an outgoing destination a company admin
// approved. The signing secret is generated at runtime and stored only
// encrypted (AES-GCM under a key derived from MFA_ENCRYPTION_KEY).
type ConnectWebhookEndpoint struct {
	ID           string    `gorm:"primaryKey;size:80"`
	CompanyID    string    `gorm:"size:80;not null;index:connect_webhook_endpoints_company"`
	Name         string    `gorm:"size:120;not null"`
	URL          string    `gorm:"size:2048;not null"`
	SecretCipher []byte    `gorm:"not null"`
	Status       string    `gorm:"size:20;not null"`
	CreatedBy    string    `gorm:"size:80;not null"`
	CreatedAt    time.Time `gorm:"not null"`
	DisabledBy   *string   `gorm:"size:80"`
	DisabledAt   *time.Time
}

// ConnectWorkflow is the mutable head of a room workflow; the definitions are
// the immutable ConnectWorkflowVersion rows.
type ConnectWorkflow struct {
	ID             string `gorm:"primaryKey;size:80"`
	CompanyID      string `gorm:"size:80;not null;index:connect_workflows_room,priority:1"`
	ConversationID string `gorm:"size:80;not null;index:connect_workflows_room,priority:2"`
	Name           string `gorm:"size:120;not null"`
	TriggerType    string `gorm:"size:40;not null"`
	Status         string `gorm:"size:20;not null"`
	PausedReason   string `gorm:"size:40;not null;default:''"`
	CurrentVersion int64  `gorm:"not null"`
	// ActiveFromEvent: only room events after this sequence trigger (set at
	// creation and on resume, so a pause never backfills).
	ActiveFromEvent int64     `gorm:"not null;default:0"`
	CreatedBy       string    `gorm:"size:80;not null"`
	CreatedAt       time.Time `gorm:"not null"`
	UpdatedAt       time.Time `gorm:"not null"`
}

// ConnectWorkflowVersion is one published, immutable definition. The
// publisher's company access epoch and room epoch are recorded: a run fails
// closed when either moved (T050.01: never more than the publisher could).
type ConnectWorkflowVersion struct {
	CompanyID            string                  `gorm:"size:80;not null"`
	WorkflowID           string                  `gorm:"primaryKey;size:80"`
	Version              int64                   `gorm:"primaryKey"`
	CatalogVersion       int                     `gorm:"not null"`
	Name                 string                  `gorm:"size:120;not null"`
	ServiceAccountID     string                  `gorm:"size:80;not null"`
	TriggerType          string                  `gorm:"size:40;not null"`
	TriggerConfig        automationTriggerConfig `gorm:"serializer:json;type:jsonb;not null"`
	Actions              []automationAction      `gorm:"serializer:json;type:jsonb;not null"`
	DefinitionHash       string                  `gorm:"size:64;not null"`
	PublishedBy          string                  `gorm:"size:80;not null"`
	PublishedAt          time.Time               `gorm:"not null"`
	PublisherAccessEpoch int64                   `gorm:"not null"`
	PublisherRoomEpoch   int64                   `gorm:"not null"`
}

// ConnectWorkflowCursor is the trigger scanner's position in a room's event
// log (exactly-once run creation: runs and the cursor commit together).
type ConnectWorkflowCursor struct {
	CompanyID      string    `gorm:"primaryKey;size:80"`
	ConversationID string    `gorm:"primaryKey;size:80"`
	EventSequence  int64     `gorm:"not null;default:0"`
	UpdatedAt      time.Time `gorm:"not null"`
}

// ConnectWorkflowRun is one run of one exact workflow version; it is also the
// durable job (lease, attempts, backoff). TriggerKey is the idempotency key:
// one run per workflow and trigger occurrence.
type ConnectWorkflowRun struct {
	ID              string            `gorm:"primaryKey;size:80"`
	CompanyID       string            `gorm:"size:80;not null;uniqueIndex:connect_workflow_runs_trigger,priority:1;index:connect_workflow_runs_history,priority:1;index:connect_workflow_runs_recent,priority:1"`
	WorkflowID      string            `gorm:"size:80;not null;uniqueIndex:connect_workflow_runs_trigger,priority:2;index:connect_workflow_runs_history,priority:2"`
	WorkflowVersion int64             `gorm:"not null"`
	ConversationID  string            `gorm:"size:80;not null"`
	TriggerType     string            `gorm:"size:40;not null"`
	TriggerKey      string            `gorm:"size:200;not null;uniqueIndex:connect_workflow_runs_trigger,priority:3"`
	Source          string            `gorm:"size:20;not null"`
	TokenID         string            `gorm:"size:80;not null;default:''"`
	RequestHash     string            `gorm:"size:64;not null;default:''"`
	TriggerContext  map[string]string `gorm:"serializer:json;type:jsonb;not null"`
	Depth           int               `gorm:"not null;default:0"`
	Status          string            `gorm:"size:20;not null;index:connect_workflow_runs_due,priority:1"`
	ErrorClass      string            `gorm:"size:40;not null;default:''"`
	Attempts        int               `gorm:"not null;default:0"`
	NextAttemptAt   time.Time         `gorm:"not null;index:connect_workflow_runs_due,priority:2"`
	LeaseToken      string            `gorm:"size:80;not null;default:''"`
	LeaseUntil      *time.Time
	Steps           []automationStep `gorm:"serializer:json;type:jsonb;not null"`
	CreatedAt       time.Time        `gorm:"not null;index:connect_workflow_runs_history,priority:3;index:connect_workflow_runs_recent,priority:2"`
	FinishedAt      *time.Time
}

// ConnectWorkflowEffect records what a run wrote (a message or a task), so
// an automation-authored event never triggers automations (loop prevention).
type ConnectWorkflowEffect struct {
	CompanyID  string    `gorm:"primaryKey;size:80"`
	Kind       string    `gorm:"primaryKey;size:20"`
	TargetID   string    `gorm:"primaryKey;size:80"`
	RunID      string    `gorm:"size:80;not null"`
	WorkflowID string    `gorm:"size:80;not null"`
	Step       int       `gorm:"not null"`
	CreatedAt  time.Time `gorm:"not null"`
}

// ConnectCalendarConnection is one person's calendar connection in one
// company (T050.04). The refresh token is stored only encrypted.
type ConnectCalendarConnection struct {
	ID                 string    `gorm:"primaryKey;size:80"`
	CompanyID          string    `gorm:"size:80;not null;uniqueIndex:connect_calendar_connections_user,priority:1"`
	UserID             string    `gorm:"size:80;not null;uniqueIndex:connect_calendar_connections_user,priority:2"`
	Provider           string    `gorm:"size:40;not null"`
	Status             string    `gorm:"size:20;not null"`
	AccountHint        string    `gorm:"size:200;not null;default:''"`
	RefreshTokenCipher []byte    `gorm:"not null"`
	ConnectedAt        time.Time `gorm:"not null"`
	UpdatedAt          time.Time `gorm:"not null"`
}

// ConnectOAuthState is a pending authorization: single use, bound to the
// company, user, session and provider, expiring after ten minutes. Only the state's
// hash is stored; the PKCE verifier is stored encrypted.
type ConnectOAuthState struct {
	StateHash string `gorm:"primaryKey;size:64"`
	CompanyID string `gorm:"size:80;not null;index:connect_oauth_states_user,priority:1"`
	UserID    string `gorm:"size:80;not null;index:connect_oauth_states_user,priority:2"`
	// SessionHash binds the state to the server session that started it (a
	// hash of the session's token hash, useless as a credential).
	SessionHash    string    `gorm:"size:64;not null"`
	Provider       string    `gorm:"size:40;not null"`
	VerifierCipher []byte    `gorm:"not null"`
	ExpiresAt      time.Time `gorm:"not null"`
	CreatedAt      time.Time `gorm:"not null"`
}

// TableName keeps the migration's name (GORM would say connect_o_auth_states).
func (ConnectOAuthState) TableName() string { return "connect_oauth_states" }

func automationModels() []any {
	return []any{&ConnectTenantFeature{}, &ConnectServiceAccount{}, &ConnectServiceToken{}, &ConnectWebhookEndpoint{}, &ConnectWorkflow{}, &ConnectWorkflowVersion{}, &ConnectWorkflowCursor{}, &ConnectWorkflowRun{}, &ConnectWorkflowEffect{}, &ConnectCalendarConnection{}, &ConnectOAuthState{}}
}

// --- attribution --------------------------------------------------------------

// MessageAutomation says that a workflow posted a message, under the name of
// the version that ran. It only travels with a message its reader can read.
type MessageAutomation struct {
	WorkflowID   string `json:"workflowId"`
	WorkflowName string `json:"workflowName"`
}

// messageAutomations reads, in one query, which of the messages a workflow
// posted. A failed read aborts a PostgreSQL transaction, so a response can
// never silently present an automated message as a person's.
func messageAutomations(tx *gorm.DB, cid string, ids []string) map[string]*MessageAutomation {
	out := map[string]*MessageAutomation{}
	for start := 0; start < len(ids); start += 500 {
		var rows []struct{ TargetID, WorkflowID, Name string }
		if e := tx.Table("connect_workflow_effects e").Select("e.target_id, e.workflow_id, v.name").
			Joins("JOIN connect_workflow_runs r ON r.company_id=e.company_id AND r.id=e.run_id").
			Joins("JOIN connect_workflow_versions v ON v.company_id=r.company_id AND v.workflow_id=r.workflow_id AND v.version=r.workflow_version").
			Where("e.company_id=? AND e.kind=? AND e.target_id IN ?", cid, "message", ids[start:min(start+500, len(ids))]).Scan(&rows).Error; e != nil {
			return out
		}
		for _, row := range rows {
			out[row.TargetID] = &MessageAutomation{WorkflowID: row.WorkflowID, WorkflowName: row.Name}
		}
	}
	return out
}

// projectAutomations attributes a page of messages (tombstones excluded).
func projectAutomations(tx *gorm.DB, cid string, rows []Message) map[string]*MessageAutomation {
	ids := []string{}
	for _, m := range rows {
		if !m.Removed {
			ids = append(ids, m.ID)
		}
	}
	return messageAutomations(tx, cid, ids)
}

// --- runtime knobs ----------------------------------------------------------

// automationRuntime holds rate limits and the outgoing-request policy.
// Tests lower the limits and may allow loopback receivers.
type automationRuntime struct {
	perWorkflow int
	perTenant   int
	pool        *automationPool
	window      time.Duration
	// allowHTTP permits plain-HTTP endpoints (tests only).
	allowHTTP bool
	// allowAddr overrides the public-address policy (tests only).
	allowAddr func(netip.Addr) bool
}

func newAutomationRuntime() automationRuntime {
	return automationRuntime{perWorkflow: 30, perTenant: 300, window: time.Minute, pool: &automationPool{slots: make(chan struct{}, automationConcurrency)}}
}

// --- integration secrets ----------------------------------------------------

// integrationCipher is AES-256-GCM under a key derived (HMAC-SHA256) from the
// deployment's MFA_ENCRYPTION_KEY, the existing secret-storage key. Without it
// no integration secret can be stored: the call fails closed with 503.
func (s *Server) integrationCipher() (cipher.AEAD, error) {
	if len(s.opts.MFAEncryptionKey) != 32 {
		return nil, &apiError{503, "secrets_unconfigured", "Integration secrets need the workspace encryption key (MFA_ENCRYPTION_KEY). Contact the workspace operator.", nil}
	}
	mac := hmac.New(sha256.New, s.opts.MFAEncryptionKey)
	mac.Write([]byte("schach connect integration secrets v1"))
	block, e := aes.NewCipher(mac.Sum(nil))
	if e != nil {
		return nil, e
	}
	return cipher.NewGCM(block)
}

// sealIntegrationSecret encrypts plain bound to aad (tenant and owner ids),
// so a ciphertext copied to another row or tenant does not open.
func (s *Server) sealIntegrationSecret(plain []byte, aad string) ([]byte, error) {
	a, e := s.integrationCipher()
	if e != nil {
		return nil, e
	}
	nonce := make([]byte, a.NonceSize())
	if _, e = rand.Read(nonce); e != nil {
		return nil, e
	}
	return a.Seal(nonce, nonce, plain, []byte(aad)), nil
}

func (s *Server) openIntegrationSecret(data []byte, aad string) ([]byte, error) {
	a, e := s.integrationCipher()
	if e != nil {
		return nil, e
	}
	if len(data) < a.NonceSize() {
		return nil, errors.New("integration secret is corrupt")
	}
	return a.Open(nil, data[:a.NonceSize()], data[a.NonceSize():], []byte(aad))
}

// randomSecret returns prefix + 64 hex characters from crypto/rand.
func randomSecret(prefix string) string {
	var b [32]byte
	if _, e := rand.Read(b[:]); e != nil {
		panic(e)
	}
	return prefix + hex.EncodeToString(b[:])
}

func webhookSecretAAD(e ConnectWebhookEndpoint) string {
	return "webhook|" + e.CompanyID + "|" + e.ID
}

func calendarSecretAAD(c ConnectCalendarConnection) string {
	return "calendar|" + c.CompanyID + "|" + c.UserID + "|" + c.ID
}

func oauthStateAAD(st ConnectOAuthState) string {
	return "oauth_state|" + st.CompanyID + "|" + st.UserID + "|" + st.StateHash
}

func containsAll(set []string, items ...string) bool {
	for _, item := range items {
		if !in(item, set...) {
			return false
		}
	}
	return true
}
