package platform

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// T026.02: browser Web Push (RFC 8030) with VAPID (RFC 8292) and message
// encryption (RFC 8291, aes128gcm). The application server key pair comes only
// from configuration; without it Web Push is disabled and readiness says so.
// The encrypted payload carries the same opaque identifiers and fixed copy as
// a native hint (push_providers.go), never message content.

// WebPushProvider sends encrypted Web Push messages to browser push services.
type WebPushProvider struct {
	publicKey  []byte // uncompressed P-256 point (65 bytes)
	privateKey *ecdsa.PrivateKey
	subject    string
	client     *http.Client
	// allowEndpoint guards against using a subscription to reach anything
	// other than a browser push service. Tests replace it.
	allowEndpoint func(*url.URL) bool
}

// webPushHosts are the push services of the major browsers. A subscription
// endpoint must be HTTPS on one of these hosts (or a subdomain of a dotted
// entry).
var webPushHosts = []string{
	"fcm.googleapis.com",                // Chrome, Edge (Chromium), Opera
	"updates.push.services.mozilla.com", // Firefox
	".push.services.mozilla.com",
	".notify.windows.com", // legacy Edge
	"web.push.apple.com",  // Safari
	".push.apple.com",
}

func defaultWebPushEndpoint(u *url.URL) bool {
	if u == nil || u.Scheme != "https" || u.User != nil || u.Port() != "" && u.Port() != "443" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	for _, allowed := range webPushHosts {
		if strings.HasPrefix(allowed, ".") && strings.HasSuffix(host, allowed) || host == allowed {
			return true
		}
	}
	return false
}

var errWebPushConfig = errors.New("WEB_PUSH_VAPID_PUBLIC_KEY, WEB_PUSH_VAPID_PRIVATE_KEY and WEB_PUSH_SUBJECT must be set together")

// webPushFromEnvironment returns nil (disabled) when no VAPID setting is
// present, and an error when the settings are incomplete or inconsistent.
func webPushFromEnvironment() (*WebPushProvider, error) {
	public, private, subject := os.Getenv("WEB_PUSH_VAPID_PUBLIC_KEY"), os.Getenv("WEB_PUSH_VAPID_PRIVATE_KEY"), os.Getenv("WEB_PUSH_SUBJECT")
	if public == "" && private == "" && subject == "" {
		return nil, nil
	}
	if public == "" || private == "" || subject == "" {
		return nil, errWebPushConfig
	}
	return newWebPushProvider(public, private, subject)
}

func decodeBase64URL(v string) ([]byte, error) {
	return base64.RawURLEncoding.DecodeString(strings.TrimRight(strings.TrimSpace(v), "="))
}

// newWebPushProvider validates a VAPID key pair (base64url uncompressed public
// point and 32-byte private scalar) and a mailto: or https: subject.
func newWebPushProvider(publicKey, privateKey, subject string) (*WebPushProvider, error) {
	pub, e := decodeBase64URL(publicKey)
	if e != nil || len(pub) != 65 || pub[0] != 4 {
		return nil, errors.New("WEB_PUSH_VAPID_PUBLIC_KEY must be a base64url uncompressed P-256 public key")
	}
	raw, e := decodeBase64URL(privateKey)
	if e != nil || len(raw) != 32 {
		return nil, errors.New("WEB_PUSH_VAPID_PRIVATE_KEY must be a base64url 32-byte P-256 private key")
	}
	key, e := ecdsa.ParseRawPrivateKey(elliptic.P256(), raw)
	if e != nil {
		return nil, errors.New("WEB_PUSH_VAPID_PRIVATE_KEY is not a valid P-256 private key")
	}
	derived, e := key.PublicKey.Bytes()
	if e != nil || !bytes.Equal(derived, pub) {
		return nil, errors.New("WEB_PUSH_VAPID_PUBLIC_KEY does not match WEB_PUSH_VAPID_PRIVATE_KEY")
	}
	if !strings.HasPrefix(subject, "mailto:") && !strings.HasPrefix(subject, "https://") || len(subject) > 200 {
		return nil, errors.New("WEB_PUSH_SUBJECT must be a mailto: or https: contact")
	}
	return &WebPushProvider{publicKey: pub, privateKey: key, subject: subject, client: &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, allowEndpoint: defaultWebPushEndpoint}, nil
}

// PublicKey is the application server key browsers subscribe with.
func (p *WebPushProvider) PublicKey() string {
	return base64.RawURLEncoding.EncodeToString(p.publicKey)
}

type webPushSubscription struct {
	Endpoint string `json:"endpoint"`
	Keys     struct {
		P256dh string `json:"p256dh"`
		Auth   string `json:"auth"`
	} `json:"keys"`
}

// parseSubscription validates a browser PushSubscription (its JSON form) and
// returns its canonical serialization, which is stored as the push token.
func (p *WebPushProvider) parseSubscription(raw string) (webPushSubscription, string, error) {
	var sub webPushSubscription
	d := json.NewDecoder(strings.NewReader(raw))
	if e := d.Decode(&sub); e != nil {
		return sub, "", errors.New("invalid subscription")
	}
	endpoint, e := url.Parse(sub.Endpoint)
	if e != nil || len(sub.Endpoint) > 2048 || !p.allowEndpoint(endpoint) {
		return sub, "", errors.New("subscription endpoint is not a browser push service")
	}
	ua, e := decodeBase64URL(sub.Keys.P256dh)
	if e != nil || len(ua) != 65 {
		return sub, "", errors.New("invalid subscription key")
	}
	if _, e := ecdh.P256().NewPublicKey(ua); e != nil {
		return sub, "", errors.New("invalid subscription key")
	}
	auth, e := decodeBase64URL(sub.Keys.Auth)
	if e != nil || len(auth) != 16 {
		return sub, "", errors.New("invalid subscription secret")
	}
	canonical := webPushSubscription{Endpoint: sub.Endpoint}
	canonical.Keys.P256dh = base64.RawURLEncoding.EncodeToString(ua)
	canonical.Keys.Auth = base64.RawURLEncoding.EncodeToString(auth)
	out, _ := json.Marshal(canonical)
	return canonical, string(out), nil
}

// webPushRecordSize is the aes128gcm record size advertised in the header.
const webPushRecordSize = 4096

// encryptWebPush encrypts plaintext for one subscription (RFC 8291 section 3,
// a single aes128gcm record). asPrivate and salt are fresh per message; tests
// pass the RFC 8291 example values.
func encryptWebPush(uaPublic, authSecret []byte, asPrivate *ecdh.PrivateKey, salt, plaintext []byte) ([]byte, error) {
	if len(salt) != 16 || len(authSecret) != 16 {
		return nil, errors.New("web push salt and auth secret are 16 bytes")
	}
	if len(plaintext)+1+16 > webPushRecordSize {
		return nil, errors.New("web push payload too large")
	}
	ua, e := ecdh.P256().NewPublicKey(uaPublic)
	if e != nil {
		return nil, e
	}
	secret, e := asPrivate.ECDH(ua)
	if e != nil {
		return nil, e
	}
	asPublic := asPrivate.PublicKey().Bytes()
	prkKey, e := hkdf.Extract(sha256.New, secret, authSecret)
	if e != nil {
		return nil, e
	}
	keyInfo := "WebPush: info\x00" + string(uaPublic) + string(asPublic)
	ikm, e := hkdf.Expand(sha256.New, prkKey, keyInfo, 32)
	if e != nil {
		return nil, e
	}
	prk, e := hkdf.Extract(sha256.New, ikm, salt)
	if e != nil {
		return nil, e
	}
	cek, e := hkdf.Expand(sha256.New, prk, "Content-Encoding: aes128gcm\x00", 16)
	if e != nil {
		return nil, e
	}
	nonce, e := hkdf.Expand(sha256.New, prk, "Content-Encoding: nonce\x00", 12)
	if e != nil {
		return nil, e
	}
	block, e := aes.NewCipher(cek)
	if e != nil {
		return nil, e
	}
	gcm, e := cipher.NewGCM(block)
	if e != nil {
		return nil, e
	}
	record := append(append([]byte{}, plaintext...), 2) // last-record delimiter, no padding
	header := make([]byte, 0, 16+4+1+len(asPublic))
	header = append(header, salt...)
	header = binary.BigEndian.AppendUint32(header, webPushRecordSize)
	header = append(header, byte(len(asPublic)))
	header = append(header, asPublic...)
	return gcm.Seal(header, nonce, record, nil), nil
}

// vapidAuthorization signs a VAPID JWT for the push service origin.
func (p *WebPushProvider) vapidAuthorization(endpoint *url.URL, now time.Time) (string, error) {
	header, _ := json.Marshal(map[string]string{"typ": "JWT", "alg": "ES256"})
	claims, _ := json.Marshal(map[string]any{"aud": endpoint.Scheme + "://" + endpoint.Host, "exp": now.Add(12 * time.Hour).Unix(), "sub": p.subject})
	input := base64.RawURLEncoding.EncodeToString(header) + "." + base64.RawURLEncoding.EncodeToString(claims)
	hash := sha256.Sum256([]byte(input))
	r, s, e := ecdsa.Sign(rand.Reader, p.privateKey, hash[:])
	if e != nil {
		return "", e
	}
	signature := make([]byte, 64)
	r.FillBytes(signature[:32])
	s.FillBytes(signature[32:])
	return "vapid t=" + input + "." + base64.RawURLEncoding.EncodeToString(signature) + ", k=" + p.PublicKey(), nil
}

// webPushPayload is the decrypted content the service worker receives:
// identifiers, a badge count and the fixed native alert copy.
func webPushPayload(device CommunicationDevice, hint PushHint) ([]byte, string) {
	data, collapse := nativePushData(hint)
	body := "Open Workspace for details."
	if hint.CallID != "" {
		body = "Open Workspace to answer."
	}
	payload := map[string]any{"title": nativePushTitle(hint), "body": body, "deviceId": device.ID}
	if hint.Badge != nil {
		payload["badge"] = *hint.Badge
	}
	for k, v := range data {
		payload[k] = v
	}
	out, _ := json.Marshal(payload)
	return out, collapse
}

// webPushTopic turns a collapse key into a valid Topic header (at most 32
// URL-safe base64 characters).
func webPushTopic(collapse string) string {
	sum := sha256.Sum256([]byte(collapse))
	return base64.RawURLEncoding.EncodeToString(sum[:])[:32]
}

// Send encrypts and posts one hint. A provider 201 means the push service
// accepted it; it says nothing about display (T026.04).
func (p *WebPushProvider) Send(ctx context.Context, device CommunicationDevice, hint PushHint) error {
	sub, _, e := p.parseSubscription(device.PushToken)
	if e != nil {
		return ErrPushDeviceGone
	}
	endpoint, _ := url.Parse(sub.Endpoint)
	ttl := 60
	urgency := "normal"
	if hint.CallID != "" {
		remaining := int(time.Until(hint.callExpires).Seconds())
		if remaining <= 0 {
			return ErrPushExpired
		}
		ttl, urgency = remaining, "high"
	}
	plaintext, collapse := webPushPayload(device, hint)
	asPrivate, e := ecdh.P256().GenerateKey(rand.Reader)
	if e != nil {
		return e
	}
	salt := make([]byte, 16)
	if _, e := rand.Read(salt); e != nil {
		return e
	}
	ua, _ := decodeBase64URL(sub.Keys.P256dh)
	auth, _ := decodeBase64URL(sub.Keys.Auth)
	body, e := encryptWebPush(ua, auth, asPrivate, salt, plaintext)
	if e != nil {
		return e
	}
	authorization, e := p.vapidAuthorization(endpoint, time.Now())
	if e != nil {
		return e
	}
	request, e := http.NewRequestWithContext(ctx, http.MethodPost, sub.Endpoint, bytes.NewReader(body))
	if e != nil {
		return e
	}
	request.Header.Set("Authorization", authorization)
	request.Header.Set("Content-Encoding", "aes128gcm")
	request.Header.Set("Content-Type", "application/octet-stream")
	request.Header.Set("TTL", fmt.Sprint(ttl))
	request.Header.Set("Urgency", urgency)
	request.Header.Set("Topic", webPushTopic(collapse))
	response, e := p.client.Do(request)
	if e != nil {
		return errors.New("web push transport unavailable")
	}
	defer response.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 8192))
	switch {
	case response.StatusCode >= 200 && response.StatusCode < 300:
		return nil
	case response.StatusCode == http.StatusNotFound || response.StatusCode == http.StatusGone:
		return ErrPushDeviceGone
	}
	return errors.New("web push service rejected the hint")
}
