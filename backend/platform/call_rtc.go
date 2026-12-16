package platform

import (
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"fmt"
	"net"
	"os"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
)

// T029.01: ICE routes for calls.
//
// Media normally flows directly between a device and LiveKit (UDP 7882, or
// TCP 7881 when UDP is blocked); LiveKit announces those candidates itself.
// Networks that block both (corporate proxies, captive Wi-Fi, some mobile
// carriers) need a TURN relay reachable over TLS on 443. This file holds
// the optional external TURN configuration (TURN REST API shared secret,
// for example coturn with use-auth-secret) and mints short-lived per-grant
// credentials. They are minted only inside the join-token transaction,
// after the call access check, and are delivered with the join grant.
//
// When no external TURN is configured the grant carries an empty ICE server
// list and clients keep the servers LiveKit sends in its join response
// (LiveKit's embedded TURN, see docs/connect-2.0/deploy/RTC_CONNECTIVITY.md).

const (
	defaultTURNCredentialTTL = 10 * time.Minute
	minTURNCredentialTTL     = 2 * time.Minute
	maxTURNCredentialTTL     = time.Hour
	maxICEURLs               = 8
)

// CallRTCOptions is the validated ICE configuration (from the environment
// only). TURNSecret never leaves the server.
type CallRTCOptions struct {
	TURNURLs          []string
	TURNSecret        string
	TURNCredentialTTL time.Duration
	STUNURLs          []string
	// RelayOnly asks clients to use relay candidates only
	// (iceTransportPolicy "relay"): a lab switch for QA-029-01/E014 and a
	// last resort for deployments that must hide client addresses from peers.
	RelayOnly bool
}

func (o CallRTCOptions) configured() bool { return len(o.TURNURLs) > 0 && o.TURNSecret != "" }

// iceURL validates one stun:/stuns:/turn:/turns: URI (RFC 7064/7065). It
// returns whether the route survives a UDP block (TCP or TLS transport).
func iceURL(raw string, schemes ...string) (string, bool, error) {
	v := strings.TrimSpace(raw)
	if v == "" || strings.ContainsAny(v, " \t\r\n@#/") {
		return "", false, fmt.Errorf("an ICE URL must be scheme:host[:port][?transport=udp|tcp] without credentials or paths")
	}
	scheme, rest, ok := strings.Cut(v, ":")
	if !ok || !in(scheme, schemes...) {
		return "", false, fmt.Errorf("an ICE URL here must use %s", strings.Join(schemes, " or "))
	}
	hostport, query, _ := strings.Cut(rest, "?")
	transport := ""
	if query != "" {
		key, value, _ := strings.Cut(query, "=")
		if key != "transport" || !in(value, "udp", "tcp") || strings.HasPrefix(scheme, "stun") {
			return "", false, fmt.Errorf("the only ICE URL query is transport=udp or transport=tcp on a TURN URL")
		}
		transport = value
	}
	host, port := hostport, ""
	if h, p, e := net.SplitHostPort(hostport); e == nil {
		host, port = h, p
	}
	if host == "" || strings.ContainsAny(host, "[]") || (strings.Contains(host, ":") && net.ParseIP(host) == nil) {
		return "", false, fmt.Errorf("an ICE URL needs a host name or address")
	}
	if port != "" {
		n, e := strconv.Atoi(port)
		if e != nil || n < 1 || n > 65535 {
			return "", false, fmt.Errorf("an ICE URL port must be 1-65535")
		}
	}
	if (scheme == "turns" || scheme == "stuns") && transport == "udp" {
		return "", false, fmt.Errorf("a TLS ICE URL cannot use transport=udp")
	}
	return v, scheme == "turns" || transport == "tcp", nil
}

func iceURLList(name, raw string, schemes ...string) ([]string, bool, bool, error) {
	var out []string
	tcp, tls := false, false
	for _, part := range strings.Split(raw, ",") {
		if strings.TrimSpace(part) == "" {
			continue
		}
		v, viaTCP, e := iceURL(part, schemes...)
		if e != nil {
			return nil, false, false, invalid(name + ": " + e.Error())
		}
		tcp = tcp || viaTCP
		tls = tls || strings.HasPrefix(v, "turns:")
		out = append(out, v)
	}
	if len(out) > maxICEURLs {
		return nil, false, false, invalid(fmt.Sprintf("%s: at most %d URLs", name, maxICEURLs))
	}
	return out, tcp, tls, nil
}

// configureCallRTC reads CALL_TURN_URLS, CALL_TURN_SHARED_SECRET,
// CALL_TURN_CREDENTIAL_TTL_SECONDS, CALL_STUN_URLS and
// CALL_ICE_TRANSPORT_POLICY. Any inconsistent value refuses to start.
func configureCallRTC(options *Options) error {
	var o CallRTCOptions
	turn, tcp, tls, e := iceURLList("CALL_TURN_URLS", os.Getenv("CALL_TURN_URLS"), "turn", "turns")
	if e != nil {
		return e
	}
	secret := os.Getenv("CALL_TURN_SHARED_SECRET")
	switch {
	case len(turn) == 0 && secret != "":
		return invalid("CALL_TURN_SHARED_SECRET is set without CALL_TURN_URLS.")
	case len(turn) > 0 && len(secret) < 32:
		return invalid("CALL_TURN_URLS needs CALL_TURN_SHARED_SECRET of at least 32 characters (the TURN server's REST API secret).")
	case len(turn) > 0 && !tcp:
		return invalid("CALL_TURN_URLS must include a TCP or TLS relay route (for example turns:turn.example.com:443?transport=tcp) for networks that block UDP.")
	case len(turn) > 0 && options.Production && !tls:
		return invalid("CALL_TURN_URLS must include a turns: (TLS) relay route in production.")
	}
	o.TURNURLs, o.TURNSecret, o.TURNCredentialTTL = turn, secret, defaultTURNCredentialTTL
	if raw := strings.TrimSpace(os.Getenv("CALL_TURN_CREDENTIAL_TTL_SECONDS")); raw != "" {
		n, e := strconv.Atoi(raw)
		ttl := time.Duration(n) * time.Second
		if e != nil || ttl < minTURNCredentialTTL || ttl > maxTURNCredentialTTL {
			return invalid(fmt.Sprintf("CALL_TURN_CREDENTIAL_TTL_SECONDS must be between %d and %d.", int(minTURNCredentialTTL.Seconds()), int(maxTURNCredentialTTL.Seconds())))
		}
		o.TURNCredentialTTL = ttl
	}
	if o.STUNURLs, _, _, e = iceURLList("CALL_STUN_URLS", os.Getenv("CALL_STUN_URLS"), "stun", "stuns"); e != nil {
		return e
	}
	switch policy := strings.ToLower(strings.TrimSpace(os.Getenv("CALL_ICE_TRANSPORT_POLICY"))); policy {
	case "", "all":
	case "relay":
		if !o.configured() {
			return invalid("CALL_ICE_TRANSPORT_POLICY=relay needs CALL_TURN_URLS and CALL_TURN_SHARED_SECRET.")
		}
		o.RelayOnly = true
	default:
		return invalid("CALL_ICE_TRANSPORT_POLICY must be all or relay.")
	}
	options.CallRTC = o
	return nil
}

// turnCredential is the TURN REST API credential (draft-uberti-behave-turn-rest):
// username "<expiry unix>:<subject>", password base64(HMAC-SHA1(secret, username)).
func turnCredential(secret, subject string, expires time.Time) (string, string) {
	username := strconv.FormatInt(expires.Unix(), 10) + ":" + subject
	mac := hmac.New(sha1.New, []byte(secret))
	mac.Write([]byte(username))
	return username, base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

// callRTCGrant is the ICE part of a join grant. The subject is the opaque
// grant id: the TURN server's logs never name a person or a device.
type callRTCGrant struct {
	IceServers         []map[string]any `json:"iceServers"`
	IceTransportPolicy string           `json:"iceTransportPolicy"`
	RelayExpiresAt     *time.Time       `json:"relayExpiresAt,omitempty"`
}

func (o CallRTCOptions) grant(subject string, now time.Time) callRTCGrant {
	out := callRTCGrant{IceServers: []map[string]any{}, IceTransportPolicy: "all"}
	if len(o.STUNURLs) > 0 {
		out.IceServers = append(out.IceServers, map[string]any{"urls": o.STUNURLs})
	}
	if o.configured() {
		expires := now.Add(o.TURNCredentialTTL).UTC().Truncate(time.Second)
		username, credential := turnCredential(o.TURNSecret, subject, expires)
		out.IceServers = append(out.IceServers, map[string]any{"urls": o.TURNURLs, "username": username, "credential": credential})
		out.RelayExpiresAt = &expires
		if o.RelayOnly {
			out.IceTransportPolicy = "relay"
		}
	}
	return out
}

// issueCallRTC returns the grant's ICE routes and audits relay credential
// issuance (never the credential itself).
func issueCallRTC(tx *gorm.DB, o CallRTCOptions, a *conversationScope, call CommunicationCall, grant CommunicationCallGrant) (callRTCGrant, error) {
	rtc := o.grant(grant.ID, time.Now().UTC())
	if rtc.RelayExpiresAt == nil {
		return rtc, nil
	}
	return rtc, connectAudit(tx, a.CompanyID, a.UserID, "call:"+call.ID, "connect_call_relay_issued", nil,
		map[string]any{"grantId": grant.ID, "deviceId": grant.DeviceID, "expiresAt": rtc.RelayExpiresAt, "iceTransportPolicy": rtc.IceTransportPolicy, "routes": len(o.TURNURLs)})
}
