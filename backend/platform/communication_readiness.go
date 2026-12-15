package platform

import (
	"context"
	"net/http"
	"net/url"
	"strings"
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
	parts, at := s.readinessComponents(r.Context())
	features := readinessFeatures(parts)
	out := map[string]any{
		"checkedAt": at.UTC().Format(time.RFC3339),
		"ready":     features.Calls.Available && features.MediaScanning.Available && features.PushAlerts.Available,
		"features":  features,
	}
	if a.User.IsPlatformAdmin {
		out["components"] = parts
	}
	return respond(w, 200, out)
}

// readinessComponents probes dependencies at most once per cache window so
// repeated reads by members cannot multiply outbound connections.
func (s *Server) readinessComponents(ctx context.Context) ([]readinessComponent, time.Time) {
	s.readinessMu.Lock()
	defer s.readinessMu.Unlock()
	if s.readinessCache != nil && time.Since(s.readinessAt) < readinessCacheTTL {
		return append([]readinessComponent(nil), s.readinessCache...), s.readinessAt
	}
	// A cancelled reader must not cache a false "unreachable" for others.
	probe := context.WithoutCancel(ctx)
	parts := []readinessComponent{s.databaseReadiness(probe), s.liveKitReadiness(probe), s.mediaStoreReadiness(), s.scannerReadiness(probe)}
	parts = append(parts, s.pushReadiness()...)
	s.readinessCache, s.readinessAt = parts, time.Now()
	return append([]readinessComponent(nil), parts...), s.readinessAt
}

func (s *Server) databaseReadiness(ctx context.Context) readinessComponent {
	c := readinessComponent{Name: "postgresql"}
	bounded, cancel := context.WithTimeout(ctx, readinessProbeTimeout)
	defer cancel()
	db, e := s.db.DB()
	if e == nil {
		e = db.PingContext(bounded)
	}
	if s.db.Dialector.Name() != "postgres" {
		c.State, c.Missing = readinessNotConfigured, []string{"DATABASE_URL"}
		c.Detail = "Embedded SQLite fallback is in use; it is not a shared lab or production database."
		return c
	}
	c.State = readinessReachable
	if e != nil {
		c.State = readinessUnreachable
	}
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
	return []readinessComponent{fcm, apns}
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
	}
}
