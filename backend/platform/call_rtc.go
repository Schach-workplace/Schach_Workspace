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
// (LiveKit's embedded TURN, see docs/connect-2.0/lab/RTC_CONNECTIVITY.md).
// STUN servers alone are refused: a client that is handed ICE servers
// replaces LiveKit's list, which would drop LiveKit's relay.
//
// Credential lifetime: a TURN server re-authenticates every allocation
// refresh (about every 10 minutes) with the same credential, and the
// LiveKit clients expose no way to hand a live peer connection new ICE
// servers short of a full reconnect. The lifetime therefore bounds how long
// a relayed call can last, so it is long (12 hours by default, 1 to 24
// hours). The trade-off: a leaked credential can allocate relay capacity
// until it expires. It names only an opaque grant, is delivered only in
// an authorised join grant (audited), and the relay should cap allocations
// per user name and bandwidth (deploy/coturn.example.conf).

const (
	defaultTURNCredentialTTL = 12 * time.Hour
	minTURNCredentialTTL     = time.Hour
	maxTURNCredentialTTL     = 24 * time.Hour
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
	// Dynacast (CALL_MEDIA_DYNACAST) and CodecPreference
	// (CALL_MEDIA_CODEC_PREFERENCE: H.264 first on iOS) are off until the
	// mixed-client compatibility lab test L029-COMPAT passes with them on.
	Dynacast        bool
	CodecPreference bool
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
	host, port, literal := hostport, "", false
	if strings.HasPrefix(hostport, "[") && strings.HasSuffix(hostport, "]") {
		// An IPv6 literal without a port (RFC 3986 IP-literal).
		host, literal = hostport[1:len(hostport)-1], true
	} else if h, p, e := net.SplitHostPort(hostport); e == nil {
		host, port, literal = h, p, strings.HasPrefix(hostport, "[")
	}
	ip := net.ParseIP(host)
	switch {
	case host == "" || strings.ContainsAny(host, "[]"):
		return "", false, fmt.Errorf("an ICE URL needs a host name or address")
	case literal && (ip == nil || ip.To4() != nil):
		return "", false, fmt.Errorf("only an IPv6 address goes in brackets in an ICE URL")
	case !literal && strings.Contains(host, ":"):
		return "", false, fmt.Errorf("an IPv6 address in an ICE URL must be in brackets, for example turns:[2001:db8::1]:443")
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
		// Range-check the number of seconds before multiplying: a huge
		// value would overflow into the valid range.
		low, high := int64(minTURNCredentialTTL/time.Second), int64(maxTURNCredentialTTL/time.Second)
		n, e := strconv.ParseInt(raw, 10, 64)
		if e != nil || n < low || n > high {
			return invalid(fmt.Sprintf("CALL_TURN_CREDENTIAL_TTL_SECONDS must be between %d and %d.", low, high))
		}
		o.TURNCredentialTTL = time.Duration(n) * time.Second
	}
	if o.STUNURLs, _, _, e = iceURLList("CALL_STUN_URLS", os.Getenv("CALL_STUN_URLS"), "stun", "stuns"); e != nil {
		return e
	}
	if len(o.STUNURLs) > 0 && len(turn) == 0 {
		return invalid("CALL_STUN_URLS needs CALL_TURN_URLS: clients replace LiveKit's own ICE servers (and its relay) with the configured list.")
	}
	for _, flag := range []struct {
		name string
		to   *bool
	}{{"CALL_MEDIA_DYNACAST", &o.Dynacast}, {"CALL_MEDIA_CODEC_PREFERENCE", &o.CodecPreference}} {
		switch strings.TrimSpace(os.Getenv(flag.name)) {
		case "", "false":
		case "true":
			*flag.to = true
		default:
			return invalid(flag.name + " must be true or false.")
		}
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
	Media              callMediaFlags   `json:"media"`
}

// callMediaFlags are the gated media features (off by default).
type callMediaFlags struct {
	Dynacast        bool `json:"dynacast"`
	CodecPreference bool `json:"codecPreference"`
}

func (o CallRTCOptions) grant(subject string, now time.Time) callRTCGrant {
	out := callRTCGrant{IceServers: []map[string]any{}, IceTransportPolicy: "all", Media: callMediaFlags{Dynacast: o.Dynacast, CodecPreference: o.CodecPreference}}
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
