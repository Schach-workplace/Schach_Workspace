package platform

import (
	"sync"
	"time"

	"gorm.io/gorm"
)

// receiptPeerInterval bounds how often one user's receipts in one room may
// tell the room's other participants that receipts changed (T017 review).
const receiptPeerInterval = time.Second

// receiptPeerCoalescer limits peer receipt-revision bumps to one per
// (company, room, reader) per interval. The reader's own read and applied
// watermarks are always written at once; only the "receipts changed" hint
// to others is coalesced. A coalesced advance is never lost: one deferred
// bump runs when the interval ends, re-authorizes the reader and recomputes
// the audience, so peers then refetch and see the latest values.
type receiptPeerCoalescer struct {
	mu       sync.Mutex
	interval time.Duration // zero means receiptPeerInterval
	last     map[string]time.Time
	deferred map[string]bool
}

func (c *receiptPeerCoalescer) window() time.Duration {
	if c.interval > 0 {
		return c.interval
	}
	return receiptPeerInterval
}

// admit reports whether a peer bump may happen now. When it may not, one
// deferred bump is scheduled for the end of the interval.
func (c *receiptPeerCoalescer) admit(s *Server, company, room, user string) bool {
	key := company + "\x00" + room + "\x00" + user
	now := time.Now()
	window := c.window()
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.last == nil {
		c.last = map[string]time.Time{}
		c.deferred = map[string]bool{}
	}
	if len(c.last) > 10000 {
		for k, at := range c.last {
			if now.Sub(at) > window && !c.deferred[k] {
				delete(c.last, k)
			}
		}
	}
	at, seen := c.last[key]
	if !seen || now.Sub(at) >= window {
		c.last[key] = now
		return true
	}
	if !c.deferred[key] {
		c.deferred[key] = true
		time.AfterFunc(window-now.Sub(at), func() {
			c.mu.Lock()
			delete(c.deferred, key)
			c.last[key] = time.Now()
			c.mu.Unlock()
			s.bumpReceiptPeers(company, room, user)
		})
	}
	return false
}

// bumpReceiptPeers is the deferred, coalesced peer notification. The reader
// must still read the room and share receipts; the audience is recomputed
// under the rules in force now (membership, size, blocks, opt-outs).
func (s *Server) bumpReceiptPeers(company, room, user string) {
	var others []string
	e := s.db.Transaction(func(tx *gorm.DB) error {
		a, e := conversationAccess(tx, user, company, room)
		if e != nil {
			return e
		}
		if others, e = receiptAudience(tx, a); e != nil || len(others) == 0 {
			return e
		}
		bumps := map[string]syncBump{}
		for _, id := range others {
			bumps[id] = syncBump{receipt: 1}
		}
		return bumpReadSyncs(tx, company, bumps)
	})
	if e != nil {
		// Lost access or a closed database: there is nothing to tell.
		return
	}
	s.wakeReadSync(company, others)
}
