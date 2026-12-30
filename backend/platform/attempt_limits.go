package platform

import (
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"
)

// Process-local credential guessing limits. They complement, not replace, a
// gateway limit: counters reset on restart and are per replica.
const (
	attemptWindow        = 15 * time.Minute
	loginPairLimit       = 6  // one client address + one email
	loginAddressLimit    = 40 // one client address across all emails (spraying)
	mfaFailureLimit      = 10 // wrong second factors for one account, any address
	passwordRecheckLimit = 6  // wrong current password inside a signed-in session
	attemptPruneAt       = 10000
)

type loginAttempt struct {
	Count int
	Until time.Time
}

type attemptLimiter struct {
	mu      sync.Mutex
	limit   int
	window  time.Duration
	entries map[string]loginAttempt
}

func newAttemptLimiter(limit int) *attemptLimiter {
	return newWindowLimiter(limit, attemptWindow)
}

// newWindowLimiter is an attemptLimiter with its own window.
func newWindowLimiter(limit int, window time.Duration) *attemptLimiter {
	return &attemptLimiter{limit: limit, window: window, entries: map[string]loginAttempt{}}
}

func (l *attemptLimiter) current(key string, now time.Time) loginAttempt {
	a := l.entries[key]
	if a.Until.Before(now) {
		a = loginAttempt{Until: now.Add(l.window)}
	}
	return a
}

// take reserves one attempt before the expensive check, so concurrent
// requests cannot all pass a check-then-record race. It reports false when
// the budget is exhausted.
func (l *attemptLimiter) take(key string) bool {
	_, ok := l.takeWindow(key)
	return ok
}

// reserve returns a release function that refunds this window at most once.
func (l *attemptLimiter) reserve(key string) (func(), bool) {
	window, ok := l.takeWindow(key)
	if !ok {
		return nil, false
	}
	return sync.OnceFunc(func() {
		l.mu.Lock()
		defer l.mu.Unlock()
		if entry := l.entries[key]; entry.Until.Equal(window) && entry.Count > 0 {
			entry.Count--
			l.entries[key] = entry
		}
	}), true
}

func (l *attemptLimiter) takeWindow(key string) (time.Time, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	a := l.current(key, now)
	if a.Count >= l.limit {
		return time.Time{}, false
	}
	a.Count++
	l.entries[key] = a
	if len(l.entries) > attemptPruneAt {
		for k, v := range l.entries {
			if v.Until.Before(now) {
				delete(l.entries, k)
			}
		}
	}
	return a.Until, true
}

// blocked reports whether the budget is exhausted without consuming it.
func (l *attemptLimiter) blocked(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.current(key, time.Now()).Count >= l.limit
}

// refund returns a reserved attempt that turned out to be legitimate.
func (l *attemptLimiter) refund(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if a, ok := l.entries[key]; ok && a.Count > 0 {
		a.Count--
		l.entries[key] = a
	}
}

func (l *attemptLimiter) reset(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.entries, key)
}

func tooManyAttempts() error {
	return &apiError{429, "too_many_attempts", "Too many attempts. Try again in 15 minutes.", nil}
}

// clientAddress returns the address used for abuse limits. X-Forwarded-For is
// honoured only when the direct peer is a configured trusted proxy; the
// rightmost hop that is not itself a trusted proxy is the client.
func (s *Server) clientAddress(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	peer, err := netip.ParseAddr(host)
	if err != nil {
		return host
	}
	peer = peer.Unmap().WithZone("")
	host = peer.String()
	if !s.trustedProxy(peer) {
		return host
	}
	hops := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
	for i := len(hops) - 1; i >= 0; i-- {
		hop := strings.TrimSpace(hops[i])
		if hop == "" {
			continue
		}
		addr, err := netip.ParseAddr(hop)
		if err != nil {
			return host
		}
		addr = addr.Unmap().WithZone("")
		if !s.trustedProxy(addr) {
			return addr.String()
		}
	}
	return host
}

func (s *Server) trustedProxy(addr netip.Addr) bool {
	addr = addr.Unmap()
	for _, p := range s.opts.TrustedProxies {
		if p.Contains(addr) {
			return true
		}
	}
	return false
}

// ParseTrustedProxies parses a comma-separated CIDR or address list.
func ParseTrustedProxies(v string) ([]netip.Prefix, error) {
	var out []netip.Prefix
	for _, part := range strings.Split(v, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		if !strings.Contains(part, "/") {
			addr, err := netip.ParseAddr(part)
			if err != nil {
				return nil, err
			}
			out = append(out, netip.PrefixFrom(addr.Unmap(), addr.Unmap().BitLen()))
			continue
		}
		p, err := netip.ParsePrefix(part)
		if err != nil {
			return nil, err
		}
		out = append(out, p.Masked())
	}
	return out, nil
}
