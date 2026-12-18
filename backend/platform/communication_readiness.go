package platform

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// Component states. "configured" means credentials parsed but no side-effect-free
// probe exists; "reachable" means a probe answered within the budget.
const (
	readinessNotConfigured = "not_configured"
	readinessConfigured    = "configured"
	readinessReachable     = "reachable"
	readinessUnreachable   = "unreachable"
)

const (
	readinessProbeTimeout = 2 * time.Second
	readinessCacheTTL     = 5 * time.Second
)

// readinessComponent is operator-only detail. It names settings and internal
// targets but never credential values.
type readinessComponent struct {
	Name        string   `json:"name"`
	State       string   `json:"state"`
	Target      string   `json:"target,omitempty"`
	Environment string   `json:"environment,omitempty"`
	Missing     []string `json:"missing,omitempty"`
	Detail      string   `json:"detail,omitempty"`
}

type featureReadiness struct {
	Available bool   `json:"available"`
	Reason    string `json:"reason,omitempty"`
}

type pushReadiness struct {
	featureReadiness
	Android bool `json:"android"`
	IOS     bool `json:"ios"`
}

type communicationFeatures struct {
	Calls         featureReadiness `json:"calls"`
	MediaScanning featureReadiness `json:"mediaScanning"`
	PushAlerts    pushReadiness    `json:"pushAlerts"`
	// WebPush (T026.02) is optional and does not affect "ready".
	WebPush featureReadiness `json:"webPush"`
}

// mediaScannerProbe is implemented by scanners that can be checked without
// submitting content.
type mediaScannerProbe interface {
	Ping(context.Context) error
}

var readinessHTTPClient = &http.Client{
	Timeout:       readinessProbeTimeout,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// communicationReadiness reports whether calling, file scanning and push alerts
// can work, separately from the database-only liveness probe. Members see
// feature availability; only the platform operator sees component detail.
func (s *Server) communicationReadiness(w http.ResponseWriter, r *http.Request) error {
	w.Header().Set("Cache-Control", "no-store")
	a, e := s.access(r)
	if e != nil {
		return e
	}
	out, e := s.readinessReport(r.Context(), a.User.IsPlatformAdmin)
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// readinessReport is ready only when every feature is available and the
// database answers; operators additionally receive component detail.
func (s *Server) readinessReport(ctx context.Context, operator bool) (map[string]any, error) {
	parts, at, e := s.readinessComponents(ctx)
	if e != nil {
		return nil, e
	}
	features := readinessFeatures(parts)
	databaseUp := true
	for _, c := range parts {
		if c.Name == "postgresql" && c.State == readinessUnreachable {
			databaseUp = false
		}
	}
	out := map[string]any{
		"checkedAt": at.UTC().Format(time.RFC3339),
		"ready":     databaseUp && features.Calls.Available && features.MediaScanning.Available && features.PushAlerts.Available,
		"features":  features,
	}
	if operator {
		out["components"] = parts
	}
	return out, nil
}

// readinessFlight is one shared probe round; done closes when parts is set.
type readinessFlight struct {
	done  chan struct{}
	parts []readinessComponent
	at    time.Time
}

// readinessComponents probes dependencies at most once per cache window.
// Concurrent callers share one in-flight round, the lock is never held while
// probing, and a caller whose context ends stops waiting without cancelling
// the shared round.
func (s *Server) readinessComponents(ctx context.Context) ([]readinessComponent, time.Time, error) {
	s.readinessMu.Lock()
	if s.readinessCache != nil && time.Since(s.readinessAt) < readinessCacheTTL {
		parts, at := append([]readinessComponent(nil), s.readinessCache...), s.readinessAt
		s.readinessMu.Unlock()
		return parts, at, nil
	}
	flight := s.readinessFlight
	if flight == nil {
		flight = &readinessFlight{done: make(chan struct{})}
		s.readinessFlight = flight
		// A cancelled reader must not cache a false "unreachable" for others.
		go s.runReadinessProbe(context.WithoutCancel(ctx), flight)
	}
	s.readinessMu.Unlock()
	select {
	case <-flight.done:
		return append([]readinessComponent(nil), flight.parts...), flight.at, nil
	case <-ctx.Done():
		return nil, time.Time{}, ctx.Err()
	}
}

// runReadinessProbe runs the network probes concurrently, so a round takes
// about as long as the slowest probe (each bounded by readinessProbeTimeout).
func (s *Server) runReadinessProbe(ctx context.Context, flight *readinessFlight) {
	var database, liveKit, scanner readinessComponent
	var group sync.WaitGroup
	group.Add(3)
	go func() { defer group.Done(); database = s.databaseReadiness(ctx) }()
	go func() { defer group.Done(); liveKit = s.liveKitReadiness(ctx) }()
	go func() { defer group.Done(); scanner = s.scannerReadiness(ctx) }()
	group.Wait()
	parts := append([]readinessComponent{database, liveKit, s.mediaStoreReadiness(), scanner}, s.pushReadiness()...)
	at := time.Now()
	s.readinessMu.Lock()
	s.readinessCache, s.readinessAt, s.readinessFlight = parts, at, nil
	s.readinessMu.Unlock()
	flight.parts, flight.at = parts, at
	close(flight.done)
}

func (s *Server) databaseReadiness(ctx context.Context) readinessComponent {
	c := readinessComponent{Name: "postgresql"}
	bounded, cancel := context.WithTimeout(ctx, readinessProbeTimeout)
	defer cancel()
	db, e := s.db.DB()
	if e == nil {
		e = db.PingContext(bounded)
	}
	if e != nil {
		c.State = readinessUnreachable
		return c
	}
	if s.db.Dialector.Name() != "postgres" {
		c.State, c.Missing = readinessNotConfigured, []string{"DATABASE_URL"}
		c.Detail = "Embedded SQLite fallback is in use; it is not a shared lab or production database."
		return c
	}
	c.State = readinessReachable
	return c
}

func (s *Server) liveKitReadiness(ctx context.Context) readinessComponent {
	c := readinessComponent{Name: "livekit"}
	if !s.callsConfigured() {
		c.State = readinessNotConfigured
		if s.opts.LiveKitURL == "" {
			c.Missing = append(c.Missing, "LIVEKIT_INTERNAL_URL")
		}
		if s.opts.LiveKitAPIKey == "" {
			c.Missing = append(c.Missing, "LIVEKIT_API_KEY")
		}
		if len(s.opts.LiveKitAPISecret) < 32 {
			c.Missing = append(c.Missing, "LIVEKIT_API_SECRET")
		}
		return c
	}
	target, e := url.Parse(s.opts.LiveKitURL)
	if e == nil {
		c.Target = target.Host
	}
	bounded, cancel := context.WithTimeout(ctx, readinessProbeTimeout)
	defer cancel()
	c.State = readinessUnreachable
	probe, e := http.NewRequestWithContext(bounded, http.MethodGet, strings.TrimRight(s.opts.LiveKitURL, "/")+"/", nil)
	if e != nil {
		return c
	}
	response, e := readinessHTTPClient.Do(probe)
	if e != nil {
		return c
	}
	_ = response.Body.Close()
	if response.StatusCode < 500 {
		c.State = readinessReachable
	}
	return c
}

func (s *Server) mediaStoreReadiness() readinessComponent {
	if s.opts.MediaStore == nil {
		return readinessComponent{Name: "media_store", State: readinessNotConfigured, Missing: []string{"MEDIA_ROOT"}}
	}
	return readinessComponent{Name: "media_store", State: readinessConfigured}
}

func (s *Server) scannerReadiness(ctx context.Context) readinessComponent {
	c := readinessComponent{Name: "clamav"}
	if s.opts.MediaScanner == nil {
		c.State, c.Missing = readinessNotConfigured, []string{"CLAMAV_ADDRESS"}
		return c
	}
	if clam, ok := s.opts.MediaScanner.(ClamAVScanner); ok {
		c.Target = clam.Address
	}
	probe, ok := s.opts.MediaScanner.(mediaScannerProbe)
	if !ok {
		c.State = readinessConfigured
		return c
	}
	bounded, cancel := context.WithTimeout(ctx, readinessProbeTimeout)
	defer cancel()
	c.State = readinessReachable
	if probe.Ping(bounded) != nil {
		c.State = readinessUnreachable
	}
	return c
}

// Push credentials are checked at startup. Delivery itself is proven only by a
// received test notification, so the strongest state reported is "configured".
func (s *Server) pushReadiness() []readinessComponent {
	fcm := readinessComponent{Name: "fcm", State: readinessNotConfigured, Missing: []string{"FCM_SERVICE_ACCOUNT_FILE"}}
	apns := readinessComponent{Name: "apns", State: readinessNotConfigured, Missing: []string{"APNS_AUTH_KEY_FILE", "APNS_KEY_ID", "APNS_TEAM_ID", "APNS_BUNDLE_ID"}}
	switch sender := s.opts.PushSender.(type) {
	case nil:
	case *NativePushProviders:
		if sender.FCMToken != nil {
			fcm = readinessComponent{Name: "fcm", State: readinessConfigured}
		}
		if sender.APNSKey != nil {
			apns = readinessComponent{Name: "apns", State: readinessConfigured, Environment: "production"}
			if sender.APNSSandbox {
				apns.Environment = "sandbox"
			}
		}
	default:
		fcm = readinessComponent{Name: "fcm", State: readinessConfigured, Detail: "Custom push sender"}
		apns = readinessComponent{Name: "apns", State: readinessConfigured, Detail: "Custom push sender"}
	}
	web := readinessComponent{Name: "webpush", State: readinessNotConfigured, Missing: []string{"WEB_PUSH_VAPID_PUBLIC_KEY", "WEB_PUSH_VAPID_PRIVATE_KEY", "WEB_PUSH_SUBJECT"}}
	if s.opts.WebPush != nil {
		web = readinessComponent{Name: "webpush", State: readinessConfigured}
	}
	return []readinessComponent{fcm, apns, web}
}

func readinessFeature(states ...string) featureReadiness {
	for _, state := range states {
		if state == readinessNotConfigured {
			return featureReadiness{Reason: readinessNotConfigured}
		}
	}
	for _, state := range states {
		if state == readinessUnreachable {
			return featureReadiness{Reason: readinessUnreachable}
		}
	}
	return featureReadiness{Available: true}
}

func readinessFeatures(parts []readinessComponent) communicationFeatures {
	state := map[string]string{}
	for _, c := range parts {
		state[c.Name] = c.State
	}
	push := pushReadiness{Android: state["fcm"] != readinessNotConfigured, IOS: state["apns"] != readinessNotConfigured}
	push.featureReadiness = featureReadiness{Available: push.Android || push.IOS}
	if !push.Available {
		push.Reason = readinessNotConfigured
	}
	return communicationFeatures{
		Calls:         readinessFeature(state["livekit"]),
		MediaScanning: readinessFeature(state["media_store"], state["clamav"]),
		PushAlerts:    push,
		WebPush:       readinessFeature(state["webpush"]),
	}
}
