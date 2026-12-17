package platform

import (
	"context"
	"log/slog"
	"time"
)

// Connect 2.0 T017.04: read sync over the v2 gateway.
//
// A read (or a receipt the user may see) bumps a per-user revision in
// communication_read_syncs inside the receipt transaction, then wakes the
// user's sockets through the same broker as room wake-ups. The gateway
// compares the stored revisions with what each socket was last told and sends
// {"v":2,"type":"sync","readRevision":n,"receiptRevision":m}: no room, no
// position, no other user. Clients re-read unread summaries and, for an open
// DM or small group, seen-by over HTTP, which re-checks access.
//
// Bounded work: one indexed read per company per pass, however many changes
// happened; at most one frame per socket per SyncInterval (later changes are
// coalesced into one delayed frame); the change detector recovers lost
// wake-ups like it does for rooms.

// dispatchDirtyUsers compares the revisions of users marked by a wake-up.
func (g *realtimeGateway) dispatchDirtyUsers(ctx context.Context) {
	g.mu.Lock()
	if len(g.dirtyUsers) == 0 {
		g.mu.Unlock()
		return
	}
	byCompany := map[string][]string{}
	for key := range g.dirtyUsers {
		byCompany[key.company] = append(byCompany[key.company], key.user)
	}
	g.dirtyUsers = map[userKey]bool{}
	g.mu.Unlock()
	for company, users := range byCompany {
		g.syncUsers(ctx, company, users)
		g.deliverModerationNotices(ctx, company, users)
	}
}

// detectUserChanges compares every connected user's revisions (the safety
// net for wake-ups lost by the broker or published by another replica).
func (g *realtimeGateway) detectUserChanges(ctx context.Context) {
	g.mu.Lock()
	byCompany := map[string][]string{}
	for key := range g.users {
		byCompany[key.company] = append(byCompany[key.company], key.user)
	}
	g.mu.Unlock()
	for company, users := range byCompany {
		g.syncUsers(ctx, company, users)
		g.deliverModerationNotices(ctx, company, users)
	}
}

func (g *realtimeGateway) syncUsers(ctx context.Context, company string, users []string) {
	type revision struct {
		UserID          string
		ReadRevision    int64
		ReceiptRevision int64
	}
	current := map[string]revision{}
	for _, chunk := range chunkStrings(users, 500) {
		var rows []revision
		if e := g.s.db.WithContext(context.WithoutCancel(ctx)).Model(&CommunicationReadSync{}).Select("user_id, read_revision, receipt_revision").Where("company_id = ? AND user_id IN ?", company, chunk).Scan(&rows).Error; e != nil {
			if ctx.Err() == nil {
				slog.Warn("realtime read sync failed; retrying", "error", e)
			}
			return
		}
		for _, row := range rows {
			current[row.UserID] = row
		}
	}
	type queued struct {
		conn  *gatewayConn
		frame []byte
	}
	out := []queued{}
	now := time.Now()
	g.mu.Lock()
	for user, row := range current {
		key := userKey{company, user}
		for _, c := range g.users[key] {
			if row.ReadRevision <= c.readRevision && row.ReceiptRevision <= c.receiptRevision {
				continue
			}
			if wait := g.cfg.SyncInterval - now.Sub(c.syncSentAt); wait > 0 {
				// Coalesce: one frame after the interval carries every change.
				if !c.syncScheduled {
					c.syncScheduled = true
					time.AfterFunc(wait, func() {
						g.mu.Lock()
						c.syncScheduled = false
						g.mu.Unlock()
						g.markUserDirty(key)
					})
				}
				continue
			}
			c.readRevision = max(c.readRevision, row.ReadRevision)
			c.receiptRevision = max(c.receiptRevision, row.ReceiptRevision)
			c.syncSentAt = now
			out = append(out, queued{c, realtimeFrame(map[string]any{"type": "sync", "readRevision": c.readRevision, "receiptRevision": c.receiptRevision})})
		}
	}
	g.mu.Unlock()
	for _, q := range out {
		g.enqueue(q.conn, gatewayFrame{data: q.frame})
	}
}
