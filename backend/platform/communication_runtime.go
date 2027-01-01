package platform

import (
	"context"
	"encoding/hex"
	"errors"
	"log/slog"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

func ConfigureCommunication(options *Options) error {
	for name, target := range map[string]*int64{"COMMUNICATION_MEDIA_LIMIT_BYTES": &options.MediaLimitBytes, "COMMUNICATION_USER_QUOTA_BYTES": &options.MediaUserQuotaBytes} {
		if raw := os.Getenv(name); raw != "" {
			n, e := strconv.ParseInt(raw, 10, 64)
			if e != nil || n < 1 {
				return invalid(name + " must be a positive integer")
			}
			if name == "COMMUNICATION_MEDIA_LIMIT_BYTES" {
				n = clampMediaLimit(n)
			}
			*target = n
		}
	}
	for name, target := range map[string]*int{"COMMUNICATION_MEDIA_RETENTION_DAYS": &options.MediaRetentionDays, "COMMUNICATION_UNUSED_UPLOAD_HOURS": &options.UnusedUploadHours, "COMMUNICATION_MESSAGE_RETENTION_DAYS": &options.MessageRetentionDays} {
		if raw := os.Getenv(name); raw != "" {
			if raw == "forever" && name != "COMMUNICATION_UNUSED_UPLOAD_HOURS" {
				*target = keepForeverDays
				continue
			}
			n, e := strconv.Atoi(raw)
			if e != nil || n < 1 {
				return invalid(name + " must be a positive integer")
			}
			*target = n
		}
	}
	// T024.02: CONNECT_OFFLINE_STORAGE=memory keeps drafts and queued sends
	// out of device storage on every client of this deployment.
	if raw := strings.ToLower(strings.TrimSpace(os.Getenv("CONNECT_OFFLINE_STORAGE"))); raw != "" {
		if raw != "device" && raw != "memory" {
			return invalid("CONNECT_OFFLINE_STORAGE must be device or memory")
		}
		options.OfflineStorage = raw
	}
	if key := os.Getenv("MFA_ENCRYPTION_KEY"); key != "" {
		b, e := hex.DecodeString(key)
		if e != nil || len(b) != 32 {
			return invalid("MFA_ENCRYPTION_KEY must contain a 32-byte hexadecimal encryption key.")
		}
		options.MFAEncryptionKey = b
	}
	// T047.01: filesystem (default) or S3-compatible private object storage.
	if e := configureMediaStore(context.Background(), options); e != nil {
		return e
	}
	if raw := os.Getenv("COMMUNICATION_MEDIA_PART_BYTES"); raw != "" {
		n, e := strconv.ParseInt(raw, 10, 64)
		if e != nil || n < mediaMinPartBytes || n > communicationMediaSQLCeiling {
			return invalid("COMMUNICATION_MEDIA_PART_BYTES must be between 5 MiB and 25 MiB")
		}
		options.MediaPartBytes = n
	}
	if address := os.Getenv("CLAMAV_ADDRESS"); address != "" {
		options.MediaScanner = ClamAVScanner{Address: address}
	}
	options.LiveKitURL = os.Getenv("LIVEKIT_INTERNAL_URL")
	options.LiveKitAPIKey = os.Getenv("LIVEKIT_API_KEY")
	options.LiveKitAPISecret = os.Getenv("LIVEKIT_API_SECRET")
	if options.LiveKitURL != "" {
		u, e := url.Parse(options.LiveKitURL)
		if e != nil || u.Host == "" || !in(u.Scheme, "http", "https") || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || options.LiveKitAPIKey == "" || len(options.LiveKitAPISecret) < 32 {
			return invalid("Configure a private LiveKit signaling URL, API key and secret of at least 32 characters.")
		}
	}
	if raw := os.Getenv("COMMUNICATION_CALL_EMPTY_GRACE_SECONDS"); raw != "" {
		n, e := strconv.Atoi(raw)
		if e != nil || n < 1 || n > 600 {
			return invalid("COMMUNICATION_CALL_EMPTY_GRACE_SECONDS must be between 1 and 600")
		}
		options.CallEmptyGrace = time.Duration(n) * time.Second
	}
	if e := configureCallCapacity(options); e != nil {
		return e
	}
	if e := configureCallRTC(options); e != nil {
		return e
	}
	if e := configureRecording(options); e != nil {
		return e
	}
	if e := configureCaptions(options); e != nil {
		return e
	}
	if e := configureRealtime(options); e != nil {
		return e
	}
	if raw := strings.TrimSpace(os.Getenv("WORKSPACE_MEETING_SHARED_LIMITS")); raw != "" {
		enabled, e := strconv.ParseBool(raw)
		if e != nil {
			return invalid("WORKSPACE_MEETING_SHARED_LIMITS must be true or false")
		}
		options.MeetingSharedLimits = enabled
	}
	if e := configureRelease(options); e != nil {
		return e
	}
	if e := configureReplayCursor(options); e != nil {
		return e
	}
	push, e := nativePushFromEnvironment()
	if e != nil {
		return e
	}
	options.PushSender = push
	web, e := webPushFromEnvironment()
	if e != nil {
		return e
	}
	options.WebPush = web
	voip, e := voipFromEnvironment()
	if e != nil {
		return e
	}
	options.VoIPSender = voip
	// T050.04: the optional calendar connector is configured only from the
	// environment; absent or partial configuration leaves it disabled.
	calendar, warning := calendarProviderFromEnv(os.Getenv)
	if warning != "" {
		slog.Warn(warning)
	}
	options.CalendarProvider = calendar
	return nil
}

// RunCommunicationWorker runs the communication background jobs until ctx
// ends. T014.01: every job is scheduled independently in its own goroutine with
// its own interval and run budget, and works through a bounded batch in which
// every item has its own lease (or claim), deadline and failure handling. A
// slow provider in one job (push, email, LiveKit) therefore never delays the
// others, and a poisoned item never blocks its own queue. On cancellation each
// job finishes the item in flight, releases unprocessed claims and returns;
// this function returns when all of them have.
func (s *Server) RunCommunicationWorker(ctx context.Context) {
	now := func() time.Time { return time.Now().UTC() }
	ignore := func(_ int, e error) error { return e }
	const second, minute, budget = time.Second, time.Minute, 30 * time.Second
	// T023: concurrent search index builds run once, outside every job budget.
	indexes := make(chan struct{})
	go func() { defer close(indexes); s.buildSearchIndexes(ctx) }()
	defer func() { <-indexes }()
	// T050: runs in progress outlive their batch; wait for them as well.
	defer s.waitWorkflowRuns()
	// T045: caption capture owns long-lived streams, so it runs as its own
	// loop until ctx ends instead of as a budgeted job.
	captions := make(chan struct{})
	go func() { defer close(captions); s.runCaptionWorker(ctx) }()
	defer func() { <-captions }()
	runWorkerJobs(ctx, []workerJob{
		{"search backfill", second / 2, budget, func(c context.Context) error { return ignore(s.RunSearchBackfillFor(c, searchBackfillTick)) }},
		{"thread backfill", second / 2, budget, func(c context.Context) error { return ignore(s.RunThreadBackfillFor(c, threadBackfillTick)) }},
		{"communication outbox", second, budget, func(c context.Context) error { return ignore(s.RunCommunicationOutbox(c, 100)) }},
		{"email outbox", second, budget, func(c context.Context) error { return ignore(s.RunEmailOutbox(c, 20)) }},
		{"call revocation", second, budget, func(c context.Context) error { return ignore(s.RunCallRevocations(c)) }},
		{"call outcomes", second, budget, func(c context.Context) error {
			_, missed := s.RunMissedCalls(c, now())
			_, expired := s.RunCallParticipantExpiry(c, now())
			return errors.Join(missed, expired)
		}},
		{"call occupancy", second, budget, func(c context.Context) error { return ignore(s.RunCallOccupancy(c, now())) }},
		{"call cleanup", second, budget, func(c context.Context) error { return ignore(s.RunCallCleanup(c)) }},
		{"scheduled messages", second, budget, func(c context.Context) error { return ignore(s.RunScheduledMessages(c, now(), 100)) }},
		{"scheduled message purge", minute, budget, func(c context.Context) error { return ignore(s.RunScheduledMessagePurge(c, now())) }},
		{"meeting reminders", second, budget, func(c context.Context) error { return ignore(s.RunMeetingReminders(c, now())) }},
		{"meeting guest revocation", second, budget, func(c context.Context) error { return ignore(s.RunMeetingGuestRevocations(c)) }},
		{"meeting guest presence", second, budget, func(c context.Context) error { return ignore(s.RunMeetingGuestPresence(c, now())) }},
		{"meeting provider permissions", second, budget, func(c context.Context) error { return ignore(s.RunMeetingProviderOps(c)) }},
		{"meeting breakouts", second, budget, func(c context.Context) error { return ignore(s.RunMeetingBreakouts(c, now())) }},
		{"external guest sweep", second, budget, func(c context.Context) error { return ignore(s.RunExternalGuestSweep(c, now())) }},
		{"communication push", second, budget, func(c context.Context) error { return ignore(s.RunCommunicationPush(c, now())) }},
		// T030: ring stops for native Android devices (call_cancel data messages).
		{"call push cancels", 2 * second, budget, func(c context.Context) error { return ignore(s.RunCallPushCancels(c, now())) }},
		// T031: VoIP rings and cancels for iPhones (CallKit).
		{"call voip push", second, budget, func(c context.Context) error { return ignore(s.RunCallVoIPPush(c, now())) }},
		{"attention push", second, budget, func(c context.Context) error { return ignore(s.RunAttentionPush(c, now())) }},
		{"local attention", minute, budget, func(c context.Context) error { return ignore(s.RunAttention(c, now(), 100)) }},
		// T051: one retention job for every kind of Connect content (messages,
		// files, meeting chat, polls, hands and guest names, webinars,
		// recordings, board exports, workflow runs), with holds. T039's
		// moderation notices and T043's webinar housekeeping run with it.
		{"communication retention", minute, budget, func(c context.Context) error {
			return errors.Join(ignore(s.RunRetention(c, now())), ignore(s.pruneMeetingModeration(c, now())), ignore(s.RunWebinarHousekeeping(c, now())), ignore(s.pruneMeetingBreakouts(c, now())))
		}},
		{"recording expiry notices", minute, budget, func(c context.Context) error { return ignore(s.RunRecordingExpiryNotices(c, now())) }},
		{"call stats retention", minute, budget, func(c context.Context) error { return ignore(s.RunCallStatsRetention(c, now())) }},
		{"meeting hand sweep", minute, budget, func(c context.Context) error { return ignore(s.RunMeetingHandSweep(c)) }},
		{"call transition retention", minute, budget, func(c context.Context) error { return ignore(s.RunCallTransitionRetention(c, now())) }},
		{"AI question cleanup", minute, budget, func(c context.Context) error { return ignore(s.RunChatHistoryCleanup(c, now())) }},
		{"meeting minutes expiry", minute, budget, func(c context.Context) error { return ignore(s.RunMinutesExpiry(c, now())) }},
		// T044 recordings and T045 transcripts expire through the T051 retention
		// job (90 days at most, audited holds keep them).
		{"communication media cleanup", minute, budget, func(c context.Context) error { return ignore(s.RunMediaCleanup(c)) }},
		// T044: recorder start and stop, storage of finished outputs (large
		// files, so a job of its own), and the recording reconciler.
		{"call recording control", second, 2 * minute, func(c context.Context) error { return ignore(s.RunRecordingControl(c)) }},
		{"call recording storage", 2 * second, recordingIngestJobDeadline + minute, func(c context.Context) error { return ignore(s.RunRecordingStorage(c)) }},
		{"call recording reconcile", 5 * second, budget, func(c context.Context) error { return ignore(s.RunRecordingReconcile(c, now())) }},
		{"communication media reconcile", minute, budget, func(c context.Context) error {
			_, e := s.RunMediaReconcile(c, time.Now())
			return e
		}},
		{"communication backlog", minute, 10 * time.Second, s.logCommunicationBacklog},
		// T050.03: workflow triggers (room event cursors) and runs.
		{"workflow triggers", second, budget, func(c context.Context) error { return ignore(s.RunWorkflowTriggers(c, now(), 100)) }},
		{"workflow runs", second, budget, func(c context.Context) error { return ignore(s.RunWorkflowRuns(c, now(), 50)) }},
	})
}
