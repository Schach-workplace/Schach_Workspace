// Package platform implements the shared HTTP application for standalone and Encore runtimes.
package platform

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	_ "time/tzdata"

	"gorm.io/gorm"
)

type Options struct {
	PeopleBulkImportEnabled       bool
	SelfServiceEmailChangeEnabled bool
	// ExternalChannelsApproved is the operator's consent to external shared
	// channels (T052, CONNECT_EXTERNAL_CHANNELS_APPROVED). Without it no
	// company can switch the pilot on. See runbooks/EXTERNAL_CHANNELS.md.
	ExternalChannelsApproved         bool
	ReportQuestionsEnabled           bool
	ReportQuestionRouter             ReportQuestionRouter
	Intelligence                     *IntelligenceConfig
	Transcripts                      TranscriptSource // T045's store, read by recaps (T046); nil: recaps unavailable
	CredentialRetryActiveKeyID       string
	CredentialRetryKeys              map[string][]byte
	CredentialRetryActorCompanyLimit int
	CredentialRetryActorLimit        int
	CredentialRetryMismatchLimit     int
	CredentialRetryConcurrent        int
	CredentialRetryWaiting           int
	CredentialRetryQueueWait         time.Duration
	ReceiptOCRProvider               ReceiptOCRProvider
	FinanceOCRFingerprint            string
	LocalProviderBudget              LocalProviderBudget
	FinanceIntakeStore               MediaStore
	FinanceScanner                   MediaScanner
	FinanceIntakeTTL                 time.Duration
	FinanceActorQuotaBytes           int64
	FinanceCompanyQuotaBytes         int64
	ReportArtifactStore              ReportArtifactStore
	ReportArtifactTTL                time.Duration
	MetricSink                       func(RequestMetric)
	MediaLimitBytes                  int64
	MediaUserQuotaBytes              int64
	MediaRetentionDays               int
	UnusedUploadHours                int
	MessageRetentionDays             int
	OfflineStorage                   string // T024: "device" (default) or "memory"; see offlineStoragePolicy
	MFAEncryptionKey                 []byte
	PushSender                       PushSender

	// WebPush delivers browser Web Push (T026.02); nil when VAPID keys are
	// not configured.
	WebPush *WebPushProvider
	// VoIPSender delivers iOS PushKit VoIP call pushes (T031); nil when
	// APNS_VOIP_ENABLED is off. Then nothing is sent and iOS devices keep
	// their ordinary call alerts.
	VoIPSender VoIPSender

	LiveKitURL       string
	LiveKitAPIKey    string
	LiveKitAPISecret string
	CallEmptyGrace   time.Duration
	// CallCapacity is the most people one call admits (T041.03); zero means
	// 500 in a meeting and 50 in any other call.
	CallCapacity int
	// MeetingFreeSpeakers is how many people come into a meeting with their
	// microphone and camera before the next ones only listen; zero means all.
	MeetingFreeSpeakers int
	// CallRTC holds the optional external TURN/STUN routes delivered with
	// call join grants (T029.01).
	CallRTC      CallRTCOptions
	MediaStore   MediaStore
	MediaScanner MediaScanner
	// MediaPartBytes is the resumable-upload part size (T047); zero means
	// 5 MiB, the smallest part an S3-compatible store accepts.
	MediaPartBytes int64
	// MediaStreamRecheck is how often an in-flight media download is
	// re-authorized (T018.03); zero means one second.
	MediaStreamRecheck time.Duration
	// T044: the recorder provider (nil: recording unavailable, fail
	// closed), the recording retention in days (0: 90), the consent window
	// of a request (0: two minutes) and the largest stored recording (0:
	// 8 GiB).
	RecordingEgress RecordingEgress
	// RecordingCompanies are the companies approved for recording ("*": all).
	RecordingCompanies     []string
	RecordingRetentionDays int
	RecordingConsentWindow time.Duration
	RecordingMaxBytes      int64
	// RecordingKeepPart keeps the part of a recording before a withdrawal
	// when its end is proven. Off (the default) discards all of it: how a
	// real recorder stamps its files has not been verified in the lab yet.
	RecordingKeepPart bool
	// RecordingTrimmer cuts the part after a withdrawal in the private
	// RecordingWorkDir; nil: such a recording is discarded in full.
	RecordingTrimmer RecordingTrimmer
	RecordingWorkDir string
	// Minutes of meetings, written from the captions: MinutesEnabled is the
	// switch of this server, MinutesCompanies the companies that may use them
	// (empty or "*": every company approved for captions).
	MinutesEnabled   bool
	MinutesCompanies []string
	// MinutesSpoolRoot is the private folder where sentences wait until they
	// are written down (empty: minutes are unavailable), MinutesSpoolMaxBytes
	// the most it may hold (0: 4 GiB).
	MinutesSpoolRoot     string
	MinutesSpoolMaxBytes int64
	// T045: live captions. CaptionEngine is the self-hosted speech engine and
	// CaptionAudio the audio source (either nil: captions unavailable, fail
	// closed); CaptionCompanies the approved companies ("*": all). Zero bounds
	// select the defaults of call_captions_runtime.go.
	CaptionEngine    CaptionEngine
	CaptionAudio     CaptionAudioSource
	CaptionCompanies []string
	// CaptionAsk: each person is asked, and only who agrees is captioned.
	// Without it everybody in the call is, and is told so.
	CaptionAsk         bool
	CaptionConcurrency int
	CaptionMaxSessions int
	AllowedOrigins     []string
	TrustedProxies     []netip.Prefix
	SecureCookies      bool
	PageSessions       bool
	BuildRevision      string
	SessionHours       int
	// Mailer sends queued email; nil disables password reset by email.
	Mailer Mailer
	// PublicBaseURL is the browser address used in emailed links.
	PublicBaseURL string
	// Realtime configures the v2 gateway and its optional broker (T015).
	Realtime RealtimeOptions
	// MeetingSharedLimits uses the configured Redis primary for guest entry budgets.
	MeetingSharedLimits bool
	// ReplayCursorKey signs replay cursors (T016; at least 32 bytes, the same
	// on every replica). Empty: derived from MFAEncryptionKey, else random
	// per process.
	ReplayCursorKey []byte
	// ReplayCursorTTL bounds the age of a replay cursor (default 24 h).
	ReplayCursorTTL time.Duration
	// Production marks a production deployment (ENVIRONMENT=production); it
	// requires a configured replay key (T016).
	Production bool
	// CalendarProvider is the optional calendar connector (T050.04); nil
	// (the default, and without CONNECT_CALENDAR_* configuration) disables it.
	CalendarProvider CalendarProvider
	// Release configures the Connect 2.0 release cohort gate and its SLO
	// guard (T056); see configureRelease.
	Release ReleaseOptions
}
type Server struct {
	credentialAdmission *credentialAdmission
	db                  *gorm.DB
	opts                Options
	mux                 *http.ServeMux
	reportMu            sync.Mutex
	mediaCursor         mediaReconcileCursor
	reportSnapshots     map[string]*reportSnapshot
	questionCursorKey   [32]byte
	// release collects this replica's counts for the release guard and
	// routePatterns lists every registered route (T056 checks that the
	// thresholds name real endpoints).
	release       *releaseMonitor
	routePatterns map[string]bool
	// searchIndexed is set once the search backfill has found no row left
	// to fill (T023); until then message search also matches unfilled rows
	// on their body.
	searchIndexed         atomic.Bool
	searchBackfillChecked atomic.Int64
	// searchBackfillMu serializes this process's backfill batches and guards
	// searchBackfillCursor, the last id of the current pass ("" between
	// passes).
	searchBackfillMu     sync.Mutex
	searchBackfillCursor string
	// searchBackfillAfterRead, when set (tests), runs between a batch's read
	// and its write, inside the batch transaction.
	searchBackfillAfterRead func()
	// callSeatExempt, when set, frees a seat from the call participant cap
	// (T041) and leaves it uncounted: the hook T043 uses for stage listeners,
	// who follow the stage audience cap instead. Nil: every seat is capped.
	callSeatExempt func(CommunicationCall, callSeat) bool
	// T022 thread backfill: threadsDone is set once every thread from
	// before migration 78 has its rows (the marker row is written);
	// threadBackfillMu guards the pass state below.
	threadsDone         atomic.Bool
	threadBackfillMu    sync.Mutex
	threadBackfillPass  threadBackfillPass
	threadIndexReady    atomic.Bool
	threadBackfillCheck atomic.Int64
	// replayKey signs communication replay cursors (T016).
	replayKey []byte
	// receiptPeers coalesces "receipts changed" hints to other participants
	// (T017): at most one per reader and room per interval, never dropped.
	receiptPeers receiptPeerCoalescer
	// callParticipants overrides the call provider participant seam (T039,
	// tests); nil uses LiveKit when calling is configured.
	callParticipants CallParticipantProvider
	// callJoins bounds the room-locking call requests (T043).
	callJoins *callJoinGate

	reportQuestionActors     sync.Map
	reportQuestionAdmissions chan struct{}

	// callPushCancelScan is the T030 ring-stop decision cursor.
	callPushCancelScan callPushCancelCursor

	loginPairs       *attemptLimiter
	loginAddresses   *attemptLimiter
	mfaFailures      *attemptLimiter
	passwordRechecks *attemptLimiter
	resetAddresses   *attemptLimiter
	resetEmails      *attemptLimiter
	inviteActors     *attemptLimiter
	inviteAddresses  *attemptLimiter
	peopleImports    *attemptLimiter

	readinessMu     sync.Mutex
	readinessAt     time.Time
	readinessCache  []readinessComponent
	readinessFlight *readinessFlight

	// realtime is the v2 company/device gateway (T015).
	realtime *realtimeGateway

	// captions captures and transcribes live captions (T045).
	captions *captionRuntime

	// meetingClock is the meeting scheduler's clock (T036); nil is time.Now.
	// Tests set it to move a series into the past.
	meetingClock func() time.Time
	// automation holds the T050 rate limits and outgoing-request policy.
	automation automationRuntime
	// routeTable lists every registered pattern and whether it is a meeting
	// guest surface (T037) or an external guest surface (T052); both
	// isolation sweeps walk it.
	routeTable []routeEntry
	// guestRedeems limits meeting link redemptions per client address (T037).
	guestRedeems *attemptLimiter
	// guestCalls limits link previews and repeated requests to enter, per kind
	// and client address.
	guestCalls          *attemptLimiter
	guestPreviewRate    *attemptLimiter
	guestEntryGate      *callJoinGate
	guestEntryQueue     chan struct{}
	guestEntryByAddress guestAddressQueue
	guestEntryByLink    guestLinkQueue
	// meetingReactions rate-limits and briefly buffers meeting reactions
	// (T040; per replica, never stored).
	meetingReactions *meetingReactionHub

	// T051: content types added to the retention registry at run time and
	// smaller run bounds; both are set by tests only.
	extraRetention  []retentionSource
	retentionBounds *retentionBounds

	// externalInvites limits external channel invitation attempts per
	// client address (T052).
	externalInvites *attemptLimiter
	// external bounds what each external guest may use (T052).
	external *externalLimits
	// externalInviteActors and externalInviteRooms limit how many external
	// invitations one admin and one channel create (T052).
	externalInviteActors, externalInviteRooms *attemptLimiter
}

// routeEntry is one registered pattern. guest marks a meeting guest surface
// (T037), external an external channel surface (T052); at most one is set,
// and each credential is refused on every route without its own marker.
type routeEntry struct {
	pattern  string
	guest    bool
	external bool
}
type apiError struct {
	Status  int
	Code    string
	Message string
	Rows    []RowError
}
type RowError struct {
	Row     int    `json:"row"`
	Message string `json:"message"`
}

func (e *apiError) Error() string { return e.Message }
func invalid(s string) error      { return &apiError{Status: 422, Code: "validation", Message: s} }
func denied() error {
	return &apiError{Status: 403, Code: "forbidden", Message: "Your role does not permit this action."}
}
func missing() error {
	return &apiError{Status: 404, Code: "not_found", Message: "This resource was not found in your accessible workspace."}
}
func conflict() error {
	return &apiError{Status: 409, Code: "version_conflict", Message: "This record changed since you opened it. Refresh and retry your edit intentionally."}
}
func newID(prefix string) string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return prefix + "_" + hex.EncodeToString(b[:])
}
func nowString() string { return time.Now().UTC().Format(time.RFC3339Nano) }
func Migrate(db *gorm.DB) error {
	if err := db.AutoMigrate(&KnowledgeArticle{}, &KnowledgeReview{}, &DevelopmentPlan{}, &DevelopmentReview{}, &IntelligenceJob{}, &IntelligenceSource{}, &IntelligencePublication{}, &CompanyDeparture{}, &DepartureTransfer{}, &AccessReview{}, &AccessReviewDecision{}, &OnboardingPreset{}, &PeoplePreview{}, &OnboardingApplication{}, &GoalReminderPreference{}, &GoalMeasurement{}, &GoalRevision{}, &GoalAudit{}, &FinanceReconciliationAttentionWork{}, &FinanceAssistanceHistory{}, &FinanceReconciliationAllocation{}, &FinanceReconciliationDecision{}, &FinanceStatementPreview{}, &FinanceStatementImport{}, &FinanceStatementRow{}, &FinanceStatementAudit{}, &FinanceDuplicateCandidate{}, &FinanceDuplicateDecision{}, &FinanceExtractionAcceptance{}, &ReceiptExtractionResult{}, &FinanceAssistanceIntake{}, &ReceiptEvidenceFingerprint{}, &FinanceAssistanceJob{}, &ReportScheduleFailure{}, &SavedReportDefinition{}, &SavedReportRevision{}, &ReportSchedule{}, &ReportExportJob{}, &ReportArtifact{}, &ReportDeliveryIntent{}, &HistoricalReportSnapshot{}, &HistoricalReportRow{}, &ReportSnapshotSource{}, &TaskFact{}, &TaskHistoryCoverage{}, &TaskHistoryGap{}, &TaskAcceptanceFact{}, &TaskTimeFact{}, &TaskScheduleProposal{}, &ProjectMilestone{}, &MilestoneAcceptance{}, &MilestoneEvent{}, &TaskTemplate{}, &TaskTemplateApplication{}, &BusinessMutationRetry{}, &Company{}, &User{}, &Membership{}, &Department{}, &Project{}, &Task{}, &Comment{}, &TimeEntry{}, &Attachment{}, &Goal{}, &Activity{}, &Notification{}, &SessionRecord{}, &AutomationRecord{}, &ExpenseCategory{}, &Budget{}, &Expense{}, &ExpenseReceipt{}, &FinanceEvent{}, &Conversation{}, &ConversationMember{}, &ConversationInterval{}, &Message{}, &MessageRevision{}, &CommunicationEvent{}, &CommunicationAudience{}, &CommunicationOutbox{}, &CommunicationInbox{}, &CommunicationAction{}, &CommunicationRetry{}, &CommunicationWorkSource{}, &CommunicationBookmark{}, &CommunicationReaction{}, &CommunicationMedia{}, &CommunicationDevice{}, &CommunicationPreference{}, &CommunicationCall{}, &CommunicationCallGrant{}, &CommunicationRecord{}, &CommunicationRecipient{}, &CommunicationRequest{}, &CommunicationRecordRevision{}, &CommunicationExportAudit{}, &CommunicationCallJob{}, &CommunicationExpenseLink{}, &CommunicationExpenseRetry{}, &CommunicationBlock{}, &CommunicationPin{}, &CommunicationBundle{}, &CommunicationBundleAction{}, &UserMFA{}, &MFARecovery{}, &CommunicationPush{}, &AttentionItem{}, &AttentionRetry{}, &AttentionPreference{}, &AttentionReminder{}, &AttentionDelivery{}, &AttentionPush{}, &EmailOutbox{}, &PasswordResetToken{}, &CompanyInvitation{}, &WorkRequest{}); err != nil {
		return err
	}
	if err := db.AutoMigrate(&CompanyLogo{}, &CommunicationCallDecline{}, &CommunicationProviderEvent{}, &CommunicationJobFailure{}, &DeviceRoomReceipt{}, &CommunicationReceiptSetting{}, &CommunicationReadSync{}, &AccountEmailChange{}); err != nil {
		return err
	}
	if err := db.AutoMigrate(&ConnectSpace{}, &ConnectSpaceMember{}, &ConnectCategory{}, &ConnectRoomPreference{}, &ConnectNavSection{}); err != nil {
		return err
	}
	if err := migrateConnectMembership(db); err != nil {
		return err
	}
	// T022: thread summaries, forum tags and thread follow (migration 78).
	if err := migrateCommunicationThreads(db); err != nil {
		return err
	}
	if err := migrateCommunicationAudience(db); err != nil {
		return err
	}
	if err := migrateGoalMeasurements(db); err != nil {
		return err
	}
	// T025: last seen timestamps (migration 74).
	if err := db.AutoMigrate(&CommunicationPresenceSetting{}); err != nil {
		return err
	}
	// T026: notification rules, DND and push delivery states (migration 77).
	if err := db.AutoMigrate(&CommunicationNotificationRule{}, &CommunicationNotificationSetting{}); err != nil {
		return err
	}
	// T027: scheduled send (migration 79).
	if err := db.AutoMigrate(&ConnectScheduledMessage{}); err != nil {
		return err
	}
	// T047: resumable multipart upload sessions and verified parts (migration 80).
	if err := db.AutoMigrate(&CommunicationMediaUpload{}, &CommunicationMediaPart{}); err != nil {
		return err
	}
	// T028: call participants and their lifecycle history (migration 81).
	if err := db.AutoMigrate(&CommunicationCallParticipant{}, &CommunicationCallParticipantEvent{}); err != nil {
		return err
	}
	// T029.04: call media summary and bounded WebRTC stats (migration 82).
	if err := db.AutoMigrate(&CommunicationCallMedia{}, &CommunicationCallStat{}); err != nil {
		return err
	}
	// T036: meeting series, occurrences, invitees, answers and reminders (migration 83).
	if err := db.AutoMigrate(&ConnectMeeting{}, &ConnectMeetingOccurrence{}, &ConnectMeetingOccurrenceCall{}, &ConnectMeetingInvitee{}, &ConnectMeetingResponse{}, &ConnectMeetingReminder{}); err != nil {
		return err
	}
	// T030: native call delivery ring stops (migration 84).
	if err := db.AutoMigrate(&CommunicationCallPushCancel{}); err != nil {
		return err
	}
	// T034: voice room definitions, one per channel (migration 85).
	if err := db.AutoMigrate(&CommunicationVoiceRoom{}); err != nil {
		return err
	}
	if err := db.Exec("CREATE UNIQUE INDEX IF NOT EXISTS communication_voice_rooms_channel ON communication_voice_rooms(company_id,conversation_id) WHERE state <> 'deleted'").Error; err != nil {
		return err
	}
	// T031: PushKit VoIP registrations and VoIP call pushes (migration 86).
	if err := db.AutoMigrate(&CommunicationVoIPToken{}, &CommunicationCallVoIPPush{}); err != nil {
		return err
	}
	// T049: room tabs for existing projects/tasks and the meeting action
	// item -> task idempotency ledger (migration 87).
	if err := db.AutoMigrate(&ConnectRoomTab{}, &CommunicationActionItemTask{}); err != nil {
		return err
	}
	// T033: renewal and handoff measurements (migration 88).
	if err := db.AutoMigrate(&CommunicationCallTransition{}); err != nil {
		return err
	}
	// T048: boards and notes, their revision ledger and exports (migration 89).
	if err := db.AutoMigrate(&ConnectBoard{}, &ConnectBoardElement{}, &ConnectBoardRevision{}, &ConnectBoardExport{}); err != nil {
		return err
	}
	// T050: tenant flags, service accounts, webhooks, workflows, runs and the
	// calendar connector (migration 90).
	if err := db.AutoMigrate(automationModels()...); err != nil {
		return err
	}
	// T037: meeting guest links, guests and their call grants (migration 91).
	if err := migrateMeetingGuests(db); err != nil {
		return err
	}
	// T040: meeting chat, hands and polls (migration 92).
	if err := migrateMeetingLive(db); err != nil {
		return err
	}
	// T038: meeting lobby settings, member lobby entries and host notices (migration 93).
	if err := migrateMeetingLobby(db); err != nil {
		return err
	}
	// T039: meeting controls, participants, moderation notices and provider
	// operations (migration 94).
	if err := migrateMeetingModeration(db); err != nil {
		return err
	}
	// T043: stage roles, webinars, registrations and questions (migration 95).
	if err := migrateStageWebinar(db); err != nil {
		return err
	}
	// T044: call recordings, consent decisions, transition audit and jobs (migration 96).
	if err := db.AutoMigrate(&ConnectCallRecording{}, &ConnectCallRecordingConsent{}, &ConnectCallRecordingParticipant{}, &ConnectCallRecordingTransition{}, &ConnectCallRecordingJob{}, &ConnectCallStrayEgress{}); err != nil {
		return err
	}
	for _, index := range []string{
		"CREATE UNIQUE INDEX IF NOT EXISTS connect_call_recordings_active ON connect_call_recordings(call_id) WHERE state IN ('requested','consent_pending','recording','stopping')",
		"CREATE INDEX IF NOT EXISTS connect_call_recordings_egress ON connect_call_recordings(egress_id) WHERE egress_id <> ''",
	} {
		if err := db.Exec(index).Error; err != nil {
			return err
		}
	}
	// T042: breakout rooms (migration 102).
	if err := migrateMeetingBreakouts(db); err != nil {
		return err
	}
	// T045: caption sessions, consent, segments, revisions and the company switch (migration 98).
	if err := db.AutoMigrate(&ConnectCaptionSession{}, &ConnectCaptionConsent{}, &ConnectCaptionSegment{}, &ConnectCaptionRevision{}, &ConnectCaptionSettings{}); err != nil {
		return err
	}
	// Migration 133: one active session per call and purpose (captions and
	// minutes may run together). An index from before, on the call alone, is
	// replaced.
	if err := db.Exec("DROP INDEX IF EXISTS connect_caption_sessions_active").Error; err != nil {
		return err
	}
	if err := db.Exec("CREATE UNIQUE INDEX connect_caption_sessions_active ON connect_caption_sessions(call_id,purpose) WHERE state = 'active'").Error; err != nil {
		return err
	}
	// T051: admin policy, retention holds and audit exports (migration 99).
	if err := db.AutoMigrate(connectPolicyModels()...); err != nil {
		return err
	}
	// T046: meeting recaps (migration 100).
	if err := db.AutoMigrate(&ConnectMeetingRecap{}, &ConnectMeetingRecapSource{}, &ConnectMeetingRecapItem{}, &ConnectMeetingRecapRecipient{}); err != nil {
		return err
	}
	// T052: external shared channels, off by default (migration 101).
	if err := migrateExternalChannels(db); err != nil {
		return err
	}
	// T056: release cohort, tenant allow/deny list and audit (migration 102).
	if err := db.AutoMigrate(&ConnectReleaseCohort{}, &ConnectReleaseTenant{}, &ConnectReleaseAudit{}, &ConnectReleaseSample{}, &ConnectReleaseFailure{}); err != nil {
		return err
	}
	// History of AI questions and answers (migration 115).
	if err := db.AutoMigrate(&ChatHistoryEntry{}); err != nil {
		return err
	}
	// Reports about messages, people and AI answers (migration 131).
	if err := db.AutoMigrate(&ContentReport{}); err != nil {
		return err
	}
	// People of a call: invited, rung, asked to unmute (migration 120).
	if err := db.AutoMigrate(&CommunicationCallPerson{}); err != nil {
		return err
	}
	// The main chat of a project (migration 126).
	if err := db.AutoMigrate(&ProjectConversation{}); err != nil {
		return err
	}
	if err := db.Exec("CREATE UNIQUE INDEX IF NOT EXISTS company_invitations_one_pending ON company_invitations(company_id,email) WHERE status = 'pending'").Error; err != nil {
		return err
	}
	if err := db.Exec("CREATE UNIQUE INDEX IF NOT EXISTS finance_allocation_active_row ON finance_reconciliation_allocations(company_id,row_id) WHERE active").Error; err != nil {
		return err
	}
	if err := db.Exec("CREATE UNIQUE INDEX IF NOT EXISTS finance_allocation_active_expense ON finance_reconciliation_allocations(company_id,expense_id) WHERE active").Error; err != nil {
		return err
	}
	return db.Exec("INSERT INTO finance_reconciliation_attention_works(company_id,revision,processed_revision,cursor,updated_at) SELECT DISTINCT company_id,1,0,'',? FROM finance_statement_rows r WHERE NOT EXISTS(SELECT 1 FROM finance_reconciliation_attention_works w WHERE w.company_id=r.company_id)", time.Now().UTC()).Error
}
func New(db *gorm.DB, opts Options) (*Server, error) {
	if db == nil {
		return nil, errors.New("database is required")
	}
	if opts.MeetingSharedLimits && opts.Realtime.RedisAddr == "" {
		return nil, errors.New("WORKSPACE_MEETING_SHARED_LIMITS requires CONNECT_REDIS_URL")
	}
	if e := validateCredentialOptions(&opts); e != nil {
		return nil, e
	}
	if opts.LocalProviderBudget == nil {
		opts.LocalProviderBudget = processLocalProviderBudget
	}
	// T046: recaps read T045's transcript store (nil would answer
	// transcript_unavailable everywhere).
	if opts.Transcripts == nil {
		opts.Transcripts = transcriptStore{}
	}
	if opts.FinanceIntakeTTL == 0 {
		opts.FinanceIntakeTTL = 7 * 24 * time.Hour
	}
	if opts.FinanceActorQuotaBytes == 0 {
		opts.FinanceActorQuotaBytes = 50 << 20
	}
	if opts.FinanceCompanyQuotaBytes == 0 {
		opts.FinanceCompanyQuotaBytes = 500 << 20
	}
	if opts.FinanceIntakeTTL < 24*time.Hour || opts.FinanceIntakeTTL > 30*24*time.Hour || opts.FinanceActorQuotaBytes < 10<<20 || opts.FinanceCompanyQuotaBytes < opts.FinanceActorQuotaBytes || opts.FinanceActorQuotaBytes > 500<<20 || opts.FinanceCompanyQuotaBytes > 500<<20 {
		return nil, errors.New("Invalid finance scratch bounds")
	}
	if opts.MediaLimitBytes == 0 {
		opts.MediaLimitBytes = 25 << 20
	}
	if opts.MediaUserQuotaBytes == 0 {
		opts.MediaUserQuotaBytes = 5 << 30
	}
	if opts.MediaRetentionDays == 0 {
		opts.MediaRetentionDays = keepForeverDays
	}
	if opts.UnusedUploadHours == 0 {
		opts.UnusedUploadHours = 24
	}
	if opts.MediaPartBytes == 0 {
		opts.MediaPartBytes = mediaMinPartBytes
	}
	if opts.MessageRetentionDays == 0 {
		opts.MessageRetentionDays = keepForeverDays
	}
	opts.MediaLimitBytes = clampMediaLimit(opts.MediaLimitBytes)
	if opts.MediaLimitBytes < 1 || opts.MediaUserQuotaBytes < opts.MediaLimitBytes || opts.MediaRetentionDays < 1 || opts.UnusedUploadHours < 1 || opts.MessageRetentionDays < 1 {
		return nil, errors.New("Invalid communication capacity or retention limits")
	}
	if opts.ReportArtifactTTL == 0 {
		opts.ReportArtifactTTL = 7 * 24 * time.Hour
	}
	if opts.ReportArtifactTTL < time.Hour || opts.ReportArtifactTTL > 365*24*time.Hour {
		return nil, errors.New("ReportArtifactTTL must be 1 hour–365 days")
	}
	if opts.SessionHours == 0 {
		opts.SessionHours = 72
	}
	if opts.SessionHours < 1 || opts.SessionHours > 24*30 {
		return nil, errors.New("SessionHours must be 1–720")
	}
	for _, origin := range opts.AllowedOrigins {
		u, err := url.Parse(origin)
		if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") || u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
			return nil, fmt.Errorf("invalid allowed origin %q; use scheme://host[:port]", origin)
		}
	}
	s := &Server{credentialAdmission: newCredentialAdmission(opts), db: db.Session(&gorm.Session{Logger: measuredLogger{}}), opts: opts, mux: http.NewServeMux(), loginPairs: newAttemptLimiter(loginPairLimit), loginAddresses: newAttemptLimiter(loginAddressLimit), mfaFailures: newAttemptLimiter(mfaFailureLimit), passwordRechecks: newAttemptLimiter(passwordRecheckLimit), resetAddresses: newAttemptLimiter(passwordResetAddressLimit), resetEmails: newAttemptLimiter(passwordResetEmailLimit), inviteActors: newAttemptLimiter(invitationActorLimit), inviteAddresses: newAttemptLimiter(invitationAddressLimit)}
	s.peopleImports = newAttemptLimiter(3)
	s.release, s.routePatterns = newReleaseMonitor(releaseThresholdConfig()), map[string]bool{}
	s.guestRedeems = newAttemptLimiter(guestRedeemAddressLimit)
	s.guestCalls = newAttemptLimiter(guestCallAddressLimit)
	s.guestPreviewRate = newWindowLimiter(guestCallAddressLimit, time.Minute)
	s.guestEntryGate = newCallJoinGate()
	s.guestEntryQueue = make(chan struct{}, callCapacityMax+callTotalSlots)
	s.meetingReactions = newMeetingReactionHub()
	s.automation = newAutomationRuntime()
	s.callJoins = newCallJoinGate()
	s.externalInvites = newAttemptLimiter(externalInviteAddressLimit)
	s.external = newExternalLimits()
	s.externalInviteActors, s.externalInviteRooms = newAttemptLimiter(externalInviteCreateLimit), newAttemptLimiter(externalInviteCreateLimit)
	if opts.ReportQuestionsEnabled {
		if _, err := rand.Read(s.questionCursorKey[:]); err != nil {
			return nil, fmt.Errorf("initialize report question cursors: %w", err)
		}
		if opts.ReportQuestionRouter != nil {
			// One active inference and at most one report proposal waiting for the shared budget.
			s.reportQuestionAdmissions = make(chan struct{}, 2)
		}
	}
	if err := s.initReplayKey(); err != nil {
		return nil, err
	}
	s.realtime = newRealtimeGateway(s, opts.Realtime)
	s.captions = newCaptionRuntime(s)
	s.routes()
	return s, nil
}

type endpoint func(http.ResponseWriter, *http.Request) error

// route registers a member (or public) endpoint. Such an endpoint never
// serves a request that presents a meeting guest credential (T037: guests are
// deny-by-default; only guestRoute endpoints accept them) or an external
// channel credential (T052: only the externalRoute allow-list accepts it).
func (s *Server) route(pattern string, fn endpoint) { s.register(pattern, fn, routeMember) }

// guestRoute registers a meeting guest surface (T037), always under
// /api/meeting-guest/. Its handler authenticates the guest credential itself
// and never a member session.
func (s *Server) guestRoute(pattern string, fn endpoint) {
	if !strings.HasPrefix(pattern[strings.IndexByte(pattern, ' ')+1:], guestRoutePrefix) {
		panic("guest route outside " + guestRoutePrefix + ": " + pattern)
	}
	s.register(pattern, fn, routeMeetingGuest)
}

// routeKind says which credential a registered route serves.
type routeKind int

const (
	routeMember       routeKind = iota
	routeMeetingGuest           // T037, only under /api/meeting-guest/
	routeExternal               // T052, only the externalRoute allow-list
)

func (s *Server) register(pattern string, fn endpoint, kind routeKind) {
	guest, external := kind == routeMeetingGuest, kind == routeExternal
	s.routePatterns[pattern] = true
	s.routeTable = append(s.routeTable, routeEntry{pattern: pattern, guest: guest, external: external})
	s.mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
		begin := time.Now()
		queries := &queryMeasurement{}
		measured := &measuredResponse{ResponseWriter: w}
		caller := &requestCaller{}
		r = r.WithContext(context.WithValue(context.WithValue(r.Context(), measurementKey{}, queries), requestCallerKey{}, caller))
		expected := false
		errorCode := ""
		defer func() {
			queries.mu.Lock()
			count, duration, rows := queries.count, queries.duration, queries.rows
			queueWait, queueDepth, guestTransaction, guestLocks := queries.guestQueueWait, queries.guestQueueDepth, queries.guestTransaction, queries.guestLockAcquisition
			queries.mu.Unlock()
			metric := RequestMetric{Endpoint: pattern, Status: measured.status, ErrorCode: errorCode, Bytes: measured.bytes, Duration: time.Since(begin), Queries: count, QueryDuration: duration, QueryRows: rows, GuestQueueWait: queueWait, GuestQueueDepth: queueDepth, GuestTransaction: guestTransaction, GuestLockAcquisition: guestLocks}
			// The person left before the answer: not a server failure.
			canceled := errors.Is(r.Context().Err(), context.Canceled)
			if canceled && metric.Status == http.StatusInternalServerError {
				metric.Status = statusClientClosedRequest
			}
			if !canceled && !expected {
				s.release.observe(releaseObservation{Endpoint: pattern, Status: metric.Status, Duration: metric.Duration, Company: caller.companyOr(r.PathValue("cid")), User: caller.user()})
			}
			if s.opts.MetricSink != nil {
				s.opts.MetricSink(metric)
			} else {
				slog.Debug("endpoint metrics", "endpoint", metric.Endpoint, "status", metric.Status, "error_code", metric.ErrorCode, "bytes", metric.Bytes, "duration_ms", float64(metric.Duration.Microseconds())/1000, "queries", metric.Queries, "query_rows", metric.QueryRows, "query_ms", float64(metric.QueryDuration.Microseconds())/1000, "guest_queue_ms", float64(metric.GuestQueueWait.Microseconds())/1000, "guest_queue_depth", metric.GuestQueueDepth, "guest_transaction_ms", float64(metric.GuestTransaction.Microseconds())/1000, "guest_lock_acquisition_ms", float64(metric.GuestLockAcquisition.Microseconds())/1000)
			}
		}()
		w = measured
		if !guest && presentsGuestCredential(r) {
			s.writeError(w, guestNotAllowed())
			return
		}
		if !external && presentsExternalCredential(r) {
			s.writeError(w, externalNotAllowed())
			return
		}
		if err := fn(w, r); err != nil {
			var answer *apiError
			if errors.As(err, &answer) {
				errorCode = answer.Code
				expected = releaseExpected[answer.Code]
			}
			if measured.status == 0 {
				s.writeError(w, err)
			} else {
				slog.Error("response interrupted", "endpoint", pattern)
			}
		}
	})
}
func (s *Server) routes() {
	s.financeIntakeRoutes()
	s.financeExtractionRoutes()
	s.receiptAcceptanceRoutes()
	s.financeDuplicateRoutes()
	s.financeStatementRoutes()
	s.financeReconciliationRoutes()
	s.reportExportRoutes()
	s.savedReportRoutes()
	s.historicalReportRoutes()
	s.communicationRoutes()
	s.workIntegrationRoutes()
	s.automationRoutes()
	s.meetingRecapRoutes()
	s.route("POST /api/companies/{cid}/calls/{call}/minutes/retry", s.retryMinutes)
	s.peopleRoutes()
	s.developmentRoutes()
	s.knowledgeRoutes()
	s.templateRoutes()
	s.milestoneRoutes()
	s.scheduleRoutes()
	s.attentionRoutes()
	s.releaseRoutes()
	s.meetingGuestRoutes()
	s.meetingLiveRoutes()
	s.meetingLobbyRoutes()
	s.meetingModerationRoutes()
	s.meetingBreakoutRoutes()
	s.externalChannelRoutes()
	// Public liveness covers the process and database only. Calling, scanning
	// and alert readiness is reported by the authenticated readiness endpoint.
	s.route("GET /api/health", func(w http.ResponseWriter, r *http.Request) error {
		db, e := s.db.DB()
		if e != nil {
			return e
		}
		if e = db.PingContext(r.Context()); e != nil {
			return &apiError{503, "unavailable", "Database unavailable.", nil}
		}
		status := map[string]any{"ok": true, "scope": "database", "checks": map[string]string{"database": readinessReachable}}
		if s.opts.BuildRevision != "" {
			status["revision"] = s.opts.BuildRevision
		}
		return respond(w, 200, status)
	})
	s.route("POST /api/auth/login", s.login)
	s.route("GET /api/auth/session", s.session)
	s.route("POST /api/auth/logout", s.logout)
	s.route("POST /api/auth/password", s.changePassword)
	s.route("GET /api/auth/email", s.emailChangeStatus)
	s.route("POST /api/auth/email/request", s.requestEmailChange)
	s.route("POST /api/auth/email/confirm", s.confirmEmailChange)
	s.passwordResetRoutes()
	s.accountRulesRoutes()
	s.personalStorageRoutes()
	s.contentReportRoutes()
	s.invitationRoutes()
	s.workRequestRoutes()
	s.route("GET /api/companies", s.companies)
	s.route("POST /api/companies", s.createCompany)
	s.route("PATCH /api/companies/{cid}", s.patchCompany)
	s.route("GET /api/companies/{cid}/logo", s.companyLogo)
	s.route("PUT /api/companies/{cid}/logo", s.saveCompanyLogo)
	s.route("DELETE /api/companies/{cid}/logo", s.deleteCompanyLogo)
	s.route("GET /api/companies/{cid}/workspace", s.workspace)
	s.route("GET /api/companies/{cid}/bootstrap", s.bootstrap)
	s.route("GET /api/companies/{cid}/tasks", s.taskList)
	s.route("GET /api/companies/{cid}/tasks/{id}", s.taskDetail)
	s.route("GET /api/companies/{cid}/tasks/{id}/{kind}", s.taskEvidence)
	s.route("GET /api/companies/{cid}/tasks/{id}/history", s.taskHistory)
	s.route("GET /api/companies/{cid}/finance/events", s.financeEvents)
	s.route("POST /api/companies/{cid}/finance/expense-export", s.expenseExport)
	s.route("GET /api/companies/{cid}/expenses", s.expenseList)
	s.route("GET /api/companies/{cid}/expenses/{id}", s.expenseDetail)
	s.route("GET /api/companies/{cid}/expenses/{id}/receipts", s.expenseEvidence)
	s.route("GET /api/companies/{cid}/reports/tasks/summary", s.reportSummary)
	s.route("GET /api/companies/{cid}/reports/tasks/rows", s.reportRows)
	s.route("GET /api/companies/{cid}/reports/tasks/export", s.reportExport)
	s.route("GET /api/companies/{cid}/reports/tasks", s.taskReport)
	s.route("GET /api/companies/{cid}/reports/questions/capabilities", s.reportQuestionCapabilities)
	s.route("POST /api/companies/{cid}/reports/questions", s.reportQuestions)
	s.route("POST /api/companies/{cid}/reports/questions/route", s.proposeReportQuestion)
	s.route("POST /api/companies/{cid}/projects/{projectId}/chat", s.projectChat)
	s.route("POST /api/companies/{cid}/chat", s.workspaceChat)
	s.route("GET /api/companies/{cid}/chat/history", s.chatHistory)
	s.route("DELETE /api/companies/{cid}/chat/history", s.deleteChatHistory)
	s.route("DELETE /api/companies/{cid}/chat/history/{entryId}", s.deleteChatHistory)
	s.route("POST /api/companies/{cid}/departments", s.saveDepartment)
	s.route("PATCH /api/companies/{cid}/departments/{id}", s.saveDepartment)
	s.route("POST /api/companies/{cid}/people", s.addPerson)
	s.route("POST /api/companies/{cid}/people/import/preview", s.previewPeopleImport)
	s.route("POST /api/companies/{cid}/people/import/apply", s.applyPeopleImport)
	s.route("PATCH /api/companies/{cid}/people/{id}", s.patchPerson)
	s.route("POST /api/companies/{cid}/projects", s.saveProject)
	s.route("PATCH /api/companies/{cid}/projects/{id}", s.saveProject)
	s.route("GET /api/companies/{cid}/planning/warnings", s.planningWarnings)
	s.route("GET /api/companies/{cid}/planning/schedule-seed", s.planningScheduleSeed)
	s.route("GET /api/companies/{cid}/planning/overview", s.planningOverview)
	s.route("GET /api/companies/{cid}/planning/overview-summary", s.planningOverviewSummary)
	s.route("GET /api/companies/{cid}/planning/summary", s.planningSummary)
	s.route("GET /api/companies/{cid}/planning/calendar", s.planningCalendar)
	s.route("GET /api/companies/{cid}/planning/tasks", s.planningTasks)
	s.route("GET /api/companies/{cid}/goals", s.goalsList)
	s.route("POST /api/companies/{cid}/intelligence/selection-preview", s.intelligenceSelectionPreview)
	s.route("POST /api/companies/{cid}/intelligence/jobs/{id}/task-preview", s.intelligenceTaskPreview)
	s.route("POST /api/companies/{cid}/intelligence/jobs/{id}/publication-access", s.intelligencePublicationCurrent)
	s.route("GET /api/companies/{cid}/intelligence/capabilities", s.intelligenceCapabilities)
	s.route("POST /api/companies/{cid}/intelligence/jobs", s.intelligenceEnqueue)
	s.route("GET /api/companies/{cid}/intelligence/jobs", s.intelligenceList)
	s.route("GET /api/companies/{cid}/intelligence/jobs/{id}", s.intelligenceRead)
	s.route("POST /api/companies/{cid}/intelligence/jobs/{id}/cancel", s.intelligenceCancel)
	s.route("GET /api/companies/{cid}/goals/{id}", s.goalDetail)
	s.route("GET /api/companies/{cid}/goals/{id}/reminder-preference", s.goalReminderRead)
	s.route("PATCH /api/companies/{cid}/goals/{id}/reminder-preference", s.goalReminderWrite)
	s.route("GET /api/companies/{cid}/goals/{id}/evidence-preview", s.goalEvidencePreview)
	s.route("GET /api/companies/{cid}/goals/{id}/evidence-options", s.goalEvidenceOptions)
	s.route("GET /api/companies/{cid}/goals/{id}/measurements", s.goalHistory)
	s.route("POST /api/companies/{cid}/goals/{id}/measurements", s.goalMeasurement)
	s.route("POST /api/companies/{cid}/goals", s.saveGoal)
	s.route("PATCH /api/companies/{cid}/goals/{id}", s.saveGoal)
	s.route("POST /api/companies/{cid}/tasks", s.createTask)
	s.route("PATCH /api/companies/{cid}/tasks/{id}", s.patchTask)
	s.route("POST /api/companies/{cid}/tasks/import", s.importTasks)
	s.route("POST /api/companies/{cid}/tasks/{id}/take-back", s.takeBackTask)
	s.route("POST /api/companies/{cid}/tasks/{id}/comments", s.addComment)
	s.route("POST /api/companies/{cid}/tasks/{id}/time", s.addTime)
	s.route("POST /api/companies/{cid}/tasks/{id}/review", s.reviewTask)
	s.route("POST /api/companies/{cid}/tasks/{id}/nudge", s.nudge)
	s.route("POST /api/companies/{cid}/tasks/{id}/attachments", s.upload)
	s.route("GET /api/companies/{cid}/attachments/{id}", s.download)
	s.route("POST /api/companies/{cid}/notifications/read", s.readNotifications)
	s.route("POST /api/companies/{cid}/automations/run", s.runAutomationsHTTP)
	s.route("POST /api/companies/{cid}/expense-categories", s.saveExpenseCategory)
	s.route("PATCH /api/companies/{cid}/expense-categories/{id}", s.saveExpenseCategory)
	s.route("POST /api/companies/{cid}/budgets", s.saveBudget)
	s.route("PATCH /api/companies/{cid}/budgets/{id}", s.saveBudget)
	s.route("POST /api/companies/{cid}/expenses", s.createExpense)
	s.route("PATCH /api/companies/{cid}/expenses/{id}", s.patchExpense)
	s.route("POST /api/companies/{cid}/expenses/{id}/transition", s.transitionExpense)
	s.route("POST /api/companies/{cid}/expenses/{id}/receipts", s.uploadExpenseReceipt)
	s.route("DELETE /api/companies/{cid}/expenses/{id}/receipts/{receiptId}", s.removeExpenseReceipt)
	s.route("GET /api/companies/{cid}/expense-receipts/{id}", s.downloadExpenseReceipt)
	s.route("/api/", func(w http.ResponseWriter, r *http.Request) error { return missing() })
}

// corsAllowedHeaders lists the request headers an allowed cross-origin web
// client may send. X-Part-SHA256 carries the checksum of a resumable media
// part (T047); the server verifies it on every part. X-Schach-Client names
// the client version (T056).
const corsAllowedHeaders = "Content-Type, X-Part-SHA256, X-Schach-Client"

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "same-origin")
	origin := r.Header.Get("Origin")
	allowed := origin == ""
	if origin != "" {
		u, err := url.Parse(origin)
		allowed = err == nil && u.Host == r.Host && ((r.TLS != nil && u.Scheme == "https") || (r.TLS == nil && u.Scheme == "http"))
		for _, v := range s.opts.AllowedOrigins {
			if origin == v {
				allowed = true
			}
		}
	}
	unsafe := r.Method != "GET" && r.Method != "HEAD" && r.Method != "OPTIONS"
	if (unsafe || r.Method == "OPTIONS") && (!allowed || (origin == "" && r.Header.Get("Sec-Fetch-Site") == "cross-site")) {
		s.writeError(w, &apiError{403, "origin_rejected", "Request origin is not allowed.", nil})
		return
	}
	if origin != "" && allowed {
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Set("Access-Control-Allow-Credentials", "true")
		w.Header().Add("Vary", "Origin")
	}
	if r.Method == "OPTIONS" {
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", corsAllowedHeaders)
		w.WriteHeader(204)
		return
	}
	defer func() {
		if v := recover(); v != nil {
			slog.Error("request panic")
			s.writeError(w, errors.New("internal error"))
		}
	}()
	s.mux.ServeHTTP(w, r)
}
func (s *Server) writeError(w http.ResponseWriter, err error) {
	var a *apiError
	if !errors.As(err, &a) {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			a = &apiError{404, "not_found", "Resource not found.", nil}
		} else {
			// The type, never the text: an error of the database can hold what people wrote.
			slog.Error("request failed", "code", "internal_error", "type", fmt.Sprintf("%T", err), "canceled", errors.Is(err, context.Canceled))
			a = &apiError{500, "internal_error", "The operation could not be completed. Please try again.", nil}
		}
	}
	data := map[string]any{"code": a.Code, "message": a.Message}
	if len(a.Rows) > 0 {
		data["rows"] = a.Rows
	}
	var refusal *retentionRefusal
	if errors.As(err, &refusal) {
		// T051: what the change would delete now, with a new confirmation.
		data["effect"] = refusal.effect
	}
	var rejection *replayRejection
	if errors.As(err, &rejection) {
		// T016: a definitive "load an authorized snapshot" answer.
		data["reason"], data["snapshotRequired"] = rejection.Reason, true
	}
	_ = respond(w, a.Status, map[string]any{"error": data})
}
func respond(w http.ResponseWriter, status int, v any) error {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	return json.NewEncoder(w).Encode(v)
}
func ok(w http.ResponseWriter, id string) error {
	v := map[string]any{"ok": true}
	if id != "" {
		v["id"] = id
	}
	return respond(w, 200, v)
}
func decode(w http.ResponseWriter, r *http.Request, v any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 2<<20)
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		return &apiError{400, "invalid_json", "Invalid JSON body: " + err.Error(), nil}
	}
	var extra any
	if err := d.Decode(&extra); err != io.EOF {
		return &apiError{400, "invalid_json", "Send exactly one JSON object.", nil}
	}
	return nil
}
func audit(db *gorm.DB, cid, tid, uid, action, detail string) error {
	return db.Create(&Activity{ID: newID("act"), CompanyID: cid, TaskID: tid, UserID: uid, Action: action, Detail: detail, CreatedAt: nowString()}).Error
}
func notification(db *gorm.DB, cid, tid, uid, title, body, kind string) error {
	if uid == "" {
		return nil
	}
	return db.Create(&Notification{ID: newID("not"), CompanyID: cid, TaskID: tid, UserID: uid, Title: title, Body: body, Kind: kind, CreatedAt: nowString()}).Error
}
func validDate(v string) bool {
	if v == "" {
		return true
	}
	t, e := time.Parse("2006-01-02", v)
	return e == nil && t.Format("2006-01-02") == v && t.Year() >= 1900 && t.Year() <= 2200
}
func in(v string, vals ...string) bool {
	for _, x := range vals {
		if v == x {
			return true
		}
	}
	return false
}
func clean(s string, max int) bool { return len(strings.TrimSpace(s)) > 0 && len(s) <= max }
func person(u User, m Membership, companyEpoch int64) Person {
	return Person{CompanyPermissionEpoch: companyEpoch, MembershipVersion: m.Version, MemberAccessEpoch: m.AccessEpoch, ID: u.ID, MembershipID: m.ID, Name: u.Name, Email: u.Email, EmployeeID: m.EmployeeID, Role: m.Role, DepartmentID: m.DepartmentID, ManagerID: m.ManagerID, Title: m.Title, CapacityHours: m.CapacityHours, Avatar: m.Avatar, Active: m.Active}
}
