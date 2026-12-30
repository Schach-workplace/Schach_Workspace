package platform

import (
	"context"
	"net/http"
	"strconv"
	"time"
)

// Each key stores a short-lived attempt count and its window generation.
// Refunds must not change a later window, even across replicas or Redis expiry.
const reserveGuestBudget = `
local generation = redis.call('HGET', KEYS[1], 'generation')
if not generation then
  generation = ARGV[3]
  redis.call('HSET', KEYS[1], 'generation', generation, 'count', 0)
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
local count = tonumber(redis.call('HGET', KEYS[1], 'count'))
local remaining = redis.call('PTTL', KEYS[1])
if remaining < 0 then return redis.error_reply('missing guest budget expiry') end
if count >= tonumber(ARGV[1]) then return {0, remaining, generation} end
redis.call('HINCRBY', KEYS[1], 'count', 1)
return {1, remaining, generation}
`

const refundGuestBudget = `
if redis.call('HGET', KEYS[1], 'generation') == ARGV[1] then
  local count = tonumber(redis.call('HGET', KEYS[1], 'count'))
  if count > 0 then redis.call('HINCRBY', KEYS[1], 'count', -1) end
end
return 1
`

const guestBudgetTimeout = 500 * time.Millisecond

type sharedGuestBudget struct {
	key, generation string
}

func takeSharedGuestBudget(c *respConn, address, kind string, limit int, window time.Duration) (sharedGuestBudget, time.Duration, error) {
	// Use a route namespace and a digest of the normalized address. The
	// budget contains no invitation, guest proof or browser session.
	key := "workspace:meeting-entry:v1:" + kind + ":" + meetingGuestHash("entry-address", address)
	raw, err := c.do(guestBudgetTimeout, "EVAL", reserveGuestBudget, "1", key,
		strconv.Itoa(limit), strconv.FormatInt(window.Milliseconds(), 10), newID("window"))
	if err != nil {
		return sharedGuestBudget{}, 0, err
	}
	reply, ok := raw.([]any)
	if !ok || len(reply) != 3 {
		return sharedGuestBudget{}, 0, errGuestBudgetReply()
	}
	allowed, validAllowed := reply[0].(int64)
	remaining, validTTL := reply[1].(int64)
	generation, validGeneration := reply[2].(string)
	if !validAllowed || (allowed != 0 && allowed != 1) || !validTTL || remaining < 0 ||
		remaining > window.Milliseconds() || !validGeneration || generation == "" {
		return sharedGuestBudget{}, 0, errGuestBudgetReply()
	}
	if allowed == 0 {
		return sharedGuestBudget{}, time.Duration(max(int64(1), remaining)) * time.Millisecond, nil
	}
	return sharedGuestBudget{key, generation}, 0, nil
}

func errGuestBudgetReply() error {
	return respError("invalid guest budget reply")
}

func (b sharedGuestBudget) refund(c *respConn) {
	_, _ = c.do(guestBudgetTimeout, "EVAL", refundGuestBudget, "1", b.key, b.generation)
}

// After local admission, at most the existing active worker count per
// process can connect. Successful valid work refunds the failed-attempt
// reservation. A Redis timeout fails closed before creating or recovering
// a guest. Already established guest snapshots use their normal cookie.
func (s *Server) sharedGuestAttempts(w http.ResponseWriter, r *http.Request, address string, preview bool) (refund, close func(), err error) {
	if !s.opts.MeetingSharedLimits {
		return func() {}, func() {}, nil
	}
	cfg := s.opts.Realtime
	c, err := dialRESP(r.Context(), cfg.RedisAddr, cfg.RedisUsername, cfg.RedisPassword, cfg.RedisDB, guestBudgetTimeout)
	if err != nil {
		return nil, nil, guestSharedBudgetUnavailable(w)
	}
	stop := context.AfterFunc(r.Context(), c.close)
	close = func() {
		stop()
		c.close()
	}
	if preview {
		_, wait, takeErr := takeSharedGuestBudget(c, address, "preview-volume", guestCallAddressLimit, time.Minute)
		if takeErr != nil || wait != 0 {
			close()
			return nil, nil, sharedGuestBudgetError(w, wait, takeErr)
		}
	}
	kind, limit := "redeem-failures", guestRedeemAddressLimit
	if preview {
		kind, limit = "preview-failures", guestCallAddressLimit
	}
	lease, wait, takeErr := takeSharedGuestBudget(c, address, kind, limit, attemptWindow)
	if takeErr != nil || wait != 0 {
		close()
		return nil, nil, sharedGuestBudgetError(w, wait, takeErr)
	}
	return func() { lease.refund(c) }, close, nil
}

func sharedGuestBudgetError(w http.ResponseWriter, wait time.Duration, err error) error {
	if err != nil {
		return guestSharedBudgetUnavailable(w)
	}
	return guestRateLimitResponse(w, wait)
}

func guestSharedBudgetUnavailable(w http.ResponseWriter) error {
	w.Header().Set("Retry-After", "2")
	return &apiError{503, "guest_limits_unavailable", "Meeting entry is temporarily unavailable. Try again in a moment.", nil}
}
