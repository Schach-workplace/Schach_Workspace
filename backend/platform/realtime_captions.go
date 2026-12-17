package platform

import (
	"context"
	"log/slog"
	"strconv"
	"time"

	"gorm.io/gorm"
)

// T045.02: live caption hints over the v2 gateway (ephemeral).
//
// Server: {"type":"captions","conversationId":"c1","callId":"k1","sequence":7}.
//
// A hint carries no speech, speaker or language: it only tells a client that
// captions up to a sequence can be read from GET /calls/{id}/captions, which
// re-checks access. It goes to sockets that follow the room (a person in a
// call may have another room open) of people who are, at delivery, connected
// to that call and current members with the socket's company access epoch and
// the subscription's room epoch. A lost hint costs latency only: clients also
// poll while captions are on.

const (
	captionHintQueue  = 256
	captionHintMaxAge = 5 * time.Second
)

type captionHint struct {
	company, room, call string
	sequence            int64
	publish             bool
	at                  time.Time
}

// publishCaption announces a stored caption. It never blocks.
func (g *realtimeGateway) publishCaption(company, room, call string, sequence int64) {
	if g == nil {
		return
	}
	g.queueCaption(captionHint{company: company, room: room, call: call, sequence: sequence, publish: true, at: time.Now()})
}

func (g *realtimeGateway) queueCaption(hint captionHint) {
	select {
	case g.captionHints <- hint:
	default:
		g.stats.ephemeralDropped.Add(1)
	}
}

func (g *realtimeGateway) receiveRemoteCaption(fields map[string]string, now time.Time) {
	sequence, e := strconv.ParseInt(fields["x"], 10, 64)
	if e != nil || sequence <= 0 || fields["c"] == "" || fields["e"] == "" || fields["v"] == "" {
		return
	}
	g.queueCaption(captionHint{company: fields["c"], room: fields["e"], call: fields["v"], sequence: sequence, at: now})
}

func (g *realtimeGateway) captionWorker(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case hint := <-g.captionHints:
			g.deliverCaption(ctx, hint)
		}
	}
}

// deliverCaption sends one hint to the local sockets that may have it and
// returns the people it was sent to.
func (g *realtimeGateway) deliverCaption(ctx context.Context, hint captionHint) []string {
	if time.Since(hint.at) > captionHintMaxAge {
		g.stats.ephemeralDropped.Add(1)
		return nil
	}
	if hint.publish {
		g.broker.publishEphemeral("c", hint.company, "k", "c", "e", hint.room, "v", hint.call, "x", strconv.FormatInt(hint.sequence, 10), "o", g.replicaID)
	}
	recipients := []typingRecipient{}
	users := map[string]bool{}
	g.mu.Lock()
	for _, c := range g.rooms[roomKey{hint.company, hint.room}] {
		if sub := c.subs[hint.room]; sub != nil && sub.roomEpoch > 0 {
			recipients = append(recipients, typingRecipient{c, sub.gen, sub.roomEpoch})
			users[c.userID] = true
		}
	}
	g.mu.Unlock()
	if len(recipients) == 0 {
		return nil
	}
	epochs, access := map[string]int64{}, map[string]int64{}
	e := g.readSnapshot(ctx, func(tx *gorm.DB) error {
		for _, chunk := range chunkStrings(setKeys(users), 500) {
			var people []CommunicationCallParticipant
			if e := tx.Where("company_id=? AND call_id=? AND user_id IN ? AND state IN ?", hint.company, hint.call, chunk, recordingSubjectStates).Find(&people).Error; e != nil {
				return e
			}
			connected := make([]string, 0, len(people))
			for _, p := range people {
				connected = append(connected, p.UserID)
			}
			if len(connected) == 0 {
				continue
			}
			var members []ConversationMember
			if e := tx.Where("company_id=? AND conversation_id=? AND user_id IN ? AND active=?", hint.company, hint.room, connected, true).Find(&members).Error; e != nil {
				return e
			}
			// Integration fix: only people who still hold a live join grant
			// of their current room membership (a grant revoked by an
			// archive, an announcement-only switch or a DM block no longer
			// counts, nor one of an earlier membership).
			var grants []CommunicationCallGrant
			if e := tx.Select("user_id", "member_epoch").Where("company_id=? AND call_id=? AND user_id IN ? AND active=?", hint.company, hint.call, connected, true).Find(&grants).Error; e != nil {
				return e
			}
			granted := map[string]map[int64]bool{}
			for _, g := range grants {
				if granted[g.UserID] == nil {
					granted[g.UserID] = map[int64]bool{}
				}
				granted[g.UserID][g.MemberEpoch] = true
			}
			for _, m := range members {
				if granted[m.UserID][m.Epoch] {
					epochs[m.UserID] = m.Epoch
				}
			}
			var company []Membership
			if e := tx.Where("company_id=? AND user_id IN ? AND active=?", hint.company, connected, true).Find(&company).Error; e != nil {
				return e
			}
			for _, m := range company {
				access[m.UserID] = m.AccessEpoch
			}
		}
		return nil
	})
	if e != nil {
		if ctx.Err() == nil {
			slog.Warn("realtime caption hint skipped", "error_class", "database")
		}
		return nil
	}
	frame := realtimeFrame(map[string]any{"type": "captions", "conversationId": hint.room, "callId": hint.call, "sequence": hint.sequence})
	sent := []string{}
	for _, r := range recipients {
		epoch, member := epochs[r.conn.userID]
		current, ok := access[r.conn.userID]
		if member && ok && epoch == r.epoch && current == r.conn.accessEpoch {
			g.enqueue(r.conn, gatewayFrame{room: hint.room, gen: r.gen, data: frame, ephemeral: true})
			sent = append(sent, r.conn.userID)
		}
	}
	return sent
}
