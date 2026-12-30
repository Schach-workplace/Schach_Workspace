package platform

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

// APNSVoIPSender sends PushKit VoIP pushes (T031) with APNs token-based
// authentication. The signing key and identifiers come from the environment
// only (voipFromEnvironment); nothing is committed to the repository.
type APNSVoIPSender struct {
	key    *ecdsa.PrivateKey
	keyID  string
	teamID string
	topic  string // <bundle id>.voip
	// hosts maps a token's APNs environment to the provider origin.
	hosts  map[string]string
	client *http.Client
	now    func() time.Time

	mu     sync.Mutex
	bearer string
	issued time.Time
}

// apnsProviderTokenLifetime: Apple rejects tokens older than an hour and
// throttles refreshes more often than every 20 minutes.
const apnsProviderTokenLifetime = 40 * time.Minute

// voipFromEnvironment returns nil when VoIP pushes are not enabled
// (APNS_VOIP_ENABLED unset or "false"); the server then sends no VoIP push,
// refuses VoIP registrations, and iOS devices keep their ordinary call alerts.
// Enabled with missing or invalid credentials is a startup error.
func voipFromEnvironment() (VoIPSender, error) {
	switch os.Getenv("APNS_VOIP_ENABLED") {
	case "", "false":
		return nil, nil
	case "true":
	default:
		return nil, errors.New("APNS_VOIP_ENABLED must be true or false")
	}
	file := os.Getenv("APNS_AUTH_KEY_FILE")
	keyID, teamID, bundle := os.Getenv("APNS_KEY_ID"), os.Getenv("APNS_TEAM_ID"), os.Getenv("APNS_BUNDLE_ID")
	if file == "" || !clean(keyID, 64) || !clean(teamID, 64) || !clean(bundle, 200) {
		return nil, errors.New("APNS_VOIP_ENABLED requires APNS_AUTH_KEY_FILE, APNS_KEY_ID, APNS_TEAM_ID and APNS_BUNDLE_ID")
	}
	data, e := os.ReadFile(file)
	if e != nil {
		return nil, errors.New("APNs VoIP: the token-signing key file is unreadable")
	}
	key, e := parseAPNSSigningKey(data)
	if e != nil {
		return nil, e
	}
	return newAPNSVoIPSender(key, keyID, teamID, bundle, nil), nil
}

func parseAPNSSigningKey(data []byte) (*ecdsa.PrivateKey, error) {
	block, _ := pem.Decode(data)
	if block == nil {
		return nil, errors.New("APNs requires a PEM token-signing key")
	}
	parsed, e := x509.ParsePKCS8PrivateKey(block.Bytes)
	if e != nil {
		return nil, errors.New("APNs requires a PKCS#8 token-signing key")
	}
	key, ok := parsed.(*ecdsa.PrivateKey)
	if !ok || key.Curve != elliptic.P256() {
		return nil, errors.New("APNs requires an ES256 token-signing key")
	}
	return key, nil
}

// newAPNSVoIPSender builds the sender; hosts overrides the provider origins
// (tests), otherwise Apple's production and sandbox endpoints are used.
func newAPNSVoIPSender(key *ecdsa.PrivateKey, keyID, teamID, bundle string, hosts map[string]string) *APNSVoIPSender {
	if hosts == nil {
		hosts = map[string]string{"production": "https://api.push.apple.com", "sandbox": "https://api.sandbox.push.apple.com"}
	}
	return &APNSVoIPSender{key: key, keyID: keyID, teamID: teamID, topic: bundle + ".voip", hosts: hosts,
		client: &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		now:    time.Now}
}

func (p *APNSVoIPSender) providerToken() (string, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := p.now()
	if p.bearer != "" && now.Sub(p.issued) < apnsProviderTokenLifetime {
		return p.bearer, nil
	}
	header, _ := json.Marshal(map[string]string{"alg": "ES256", "kid": p.keyID})
	claims, _ := json.Marshal(map[string]any{"iss": p.teamID, "iat": now.Unix()})
	input := base64.RawURLEncoding.EncodeToString(header) + "." + base64.RawURLEncoding.EncodeToString(claims)
	hash := sha256.Sum256([]byte(input))
	r, s, e := ecdsa.Sign(rand.Reader, p.key, hash[:])
	if e != nil {
		return "", e
	}
	signature := make([]byte, 64)
	r.FillBytes(signature[:32])
	s.FillBytes(signature[32:])
	p.bearer, p.issued = input+"."+base64.RawURLEncoding.EncodeToString(signature), now
	return p.bearer, nil
}

func (p *APNSVoIPSender) resetProviderToken() {
	p.mu.Lock()
	p.bearer = ""
	p.mu.Unlock()
}

// HasVoIPEnvironment reports whether the sender can reach an APNs
// environment ("sandbox" or "production").
func (p *APNSVoIPSender) HasVoIPEnvironment(environment string) bool {
	if p == nil {
		return false
	}
	_, ok := p.hosts[environment]
	return ok
}

// SendVoIP posts one VoIP push. A ring expires with its ring window
// (apns-expiration), and the ring and cancel of a call share a collapse id.
func (p *APNSVoIPSender) SendVoIP(ctx context.Context, token CommunicationVoIPToken, push VoIPPush) error {
	if p == nil || p.key == nil {
		return errors.New("VoIP delivery is not configured")
	}
	if !voipTokenPattern.MatchString(token.Token) {
		return ErrPushDeviceGone
	}
	host, known := p.hosts[token.Environment]
	if !known {
		return ErrPushDeviceGone
	}
	if !push.ExpiresAt.After(p.now()) {
		return ErrPushExpired
	}
	bearer, e := p.providerToken()
	if e != nil {
		return e
	}
	body, e := json.Marshal(push.Payload())
	if e != nil {
		return e
	}
	request, e := http.NewRequestWithContext(ctx, "POST", host+"/3/device/"+token.Token, bytes.NewReader(body))
	if e != nil {
		return e
	}
	request.Header.Set("Authorization", "bearer "+bearer)
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("apns-push-type", "voip")
	request.Header.Set("apns-topic", p.topic)
	request.Header.Set("apns-priority", "10")
	request.Header.Set("apns-expiration", fmt.Sprint(push.ExpiresAt.Unix()))
	request.Header.Set("apns-collapse-id", voipCollapseID(push.CallID))
	response, e := p.client.Do(request)
	if e != nil {
		return errors.New("VoIP push transport unavailable")
	}
	defer response.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(response.Body, 8192))
	if response.StatusCode >= 200 && response.StatusCode < 300 {
		return nil
	}
	var failure struct {
		Reason string `json:"reason"`
	}
	_ = json.Unmarshal(raw, &failure)
	switch {
	// Only "unregistered" (410) means the token is dead.
	case response.StatusCode == http.StatusGone, failure.Reason == "Unregistered":
		return ErrPushDeviceGone
	// Usually the wrong environment for this token: the worker retries the
	// other one and never deletes the token on first sight.
	case failure.Reason == "BadDeviceToken":
		return ErrVoIPBadDeviceToken
	case in(failure.Reason, "DeviceTokenNotForTopic", "BadTopic", "TopicDisallowed"):
		// The VoIP request did not ring. An ordinary alert uses a separate
		// token and the regular app topic. Keep the VoIP registration intact.
		return errVoIPTopicRejected
	case in(failure.Reason, "ExpiredProviderToken", "InvalidProviderToken"):
		p.resetProviderToken()
	}
	// Other provider errors are retried and never held against the token.
	return errors.New("VoIP push provider rejected the push")
}

// voipCollapseID is at most 64 bytes, as APNs requires.
func voipCollapseID(callID string) string {
	id := "call-" + strings.TrimSpace(callID)
	if len(id) > 64 {
		sum := sha256.Sum256([]byte(callID))
		id = "call-" + base64.RawURLEncoding.EncodeToString(sum[:])
	}
	return id
}
