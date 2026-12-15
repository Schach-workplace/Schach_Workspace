package platform

import (
	"context"
	"encoding/hex"
	"log/slog"
	"net/url"
	"os"
	"strconv"
	"time"
)

func ConfigureCommunication(options *Options) error {
	for name, target := range map[string]*int64{"COMMUNICATION_MEDIA_LIMIT_BYTES": &options.MediaLimitBytes, "COMMUNICATION_USER_QUOTA_BYTES": &options.MediaUserQuotaBytes, "COMMUNICATION_COMPANY_QUOTA_BYTES": &options.MediaCompanyQuotaBytes} {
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
			n, e := strconv.Atoi(raw)
			if e != nil || n < 1 {
				return invalid(name + " must be a positive integer")
			}
			*target = n
		}
	}
	if key := os.Getenv("MFA_ENCRYPTION_KEY"); key != "" {
		b, e := hex.DecodeString(key)
		if e != nil || len(b) != 32 {
			return invalid("MFA_ENCRYPTION_KEY must contain a 32-byte hexadecimal encryption key.")
		}
		options.MFAEncryptionKey = b
	}
	if root := os.Getenv("MEDIA_ROOT"); root != "" {
		store, e := NewFileMediaStore(root)
		if e != nil {
			return e
		}
		options.MediaStore = store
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
	push, e := nativePushFromEnvironment()
	if e != nil {
		return e
	}
	options.PushSender = push
	return nil
}
func (s *Server) RunCommunicationWorker(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	scan := 0
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			// Each step gets its own budget so one slow step cannot time out
			// the steps after it on every tick.
			step := func(name string, run func(context.Context) error) {
				bounded, cancel := context.WithTimeout(ctx, 30*time.Second)
				defer cancel()
				if e := run(bounded); e != nil && ctx.Err() == nil {
					slog.Error(name + " unavailable")
				}
			}
			step("communication outbox", func(c context.Context) error { _, e := s.RunCommunicationOutbox(c, 100); return e })
			step("email outbox", func(c context.Context) error { _, e := s.RunEmailOutbox(c, 20); return e })
			step("call revocation", func(c context.Context) error { _, e := s.RunCallRevocations(c); return e })
			step("call outcomes", func(c context.Context) error { _, e := s.RunMissedCalls(c, time.Now().UTC()); return e })
			step("call occupancy", func(c context.Context) error { _, e := s.RunCallOccupancy(c, time.Now().UTC()); return e })
			step("call cleanup", func(c context.Context) error { _, e := s.RunCallCleanup(c); return e })
			step("communication push", func(c context.Context) error { _, e := s.RunCommunicationPush(c, time.Now().UTC()); return e })
			step("attention push", func(c context.Context) error { _, e := s.RunAttentionPush(c, time.Now().UTC()); return e })
			scan++
			if scan%60 == 0 {
				step("local attention", func(c context.Context) error { _, e := s.RunAttention(c, time.Now().UTC(), 100); return e })
				step("communication retention", func(c context.Context) error { _, e := s.RunMessageRetention(c); return e })
				step("communication media cleanup", func(c context.Context) error { _, e := s.RunMediaCleanup(c); return e })
				step("communication media reconcile", func(c context.Context) error { _, e := s.RunMediaReconcile(c, time.Now()); return e })
			}
		}
	}
}
