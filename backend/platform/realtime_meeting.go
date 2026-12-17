package platform

import (
	"context"
	"log/slog"
	"time"

	"gorm.io/gorm"
)

// Connect 2.0 T040: meeting live frames over the v2 gateway (ephemeral: never
// in the event log, replay or push).
//
// Server: {"type":"meeting_live","conversationId":"c1","occurrenceId":"o1",
// "event":"chat"|"hands"|"polls"|"reaction"} and, for a reaction,
// "reaction":{"emoji","kind","name","userId"?}. A chat, hands or polls frame
// carries no content: the client re-reads the occurrence's live view, which
// authorizes the reader. A reaction frame is the reaction itself.
//
// Who receives it: sockets subscribed to the meeting's room (explicitly or
// through the inbox) whose member row is still active with the
// subscription's room epoch and whose company access epoch is current, AND
// who are admitted to the live meeting by the same rule as the HTTP live view
// (meetingAdmittedMembers: no viewers, no announcement readers, no archived
// room or blocked DM, nobody the lobby holds back), re-checked against the database at delivery, like
// typing. Guests have no socket; they poll /api/meeting-guest/live.
//
// Across replicas a change is published as an ephemeral broker entry
// ("k":"m"); the receiving replica buffers a reaction for its own polling
// clients and delivers to its sockets.

var meetingLiveEvents = []string{"chat", "hands", "polls", "reaction"}

type meetingLiveJob struct {
	company, room, occurrence, event string
	reaction                         *meetingReaction
}

func meetingLiveFrame(job meetingLiveJob) []byte {
	fields := map[string]any{"type": "meeting_live", "conversationId": job.room, "occurrenceId": job.occurrence, "event": job.event}
	if r := job.reaction; r != nil {
		reaction := map[string]any{"emoji": r.Emoji, "kind": r.Kind, "name": r.Name, "seq": r.Seq}
		if r.Kind == meetingPartMember {
			reaction["userId"] = r.ID
		}
		fields["reaction"] = reaction
	}
	return realtimeFrame(fields)
}

// meetingLive delivers job to this replica's sockets (and publishes it for
// the others when publish is set).
func (g *realtimeGateway) meetingLive(job meetingLiveJob, publish bool) {
	if g == nil || job.company == "" || job.room == "" || job.occurrence == "" || !in(job.event, meetingLiveEvents...) {
		return
	}
	if publish {
		participant := "-"
		fields := []string{"c", job.company, "k", "m", "e", job.room, "q", job.occurrence, "a", job.event, "o", g.replicaID}
		if r := job.reaction; r != nil {
			participant = r.ID
			fields = append(fields, "j", r.Emoji, "w", r.Kind, "n", r.Name)
		}
		g.broker.publishEphemeral(append(fields, "u", participant)...)
	}
	g.deliverMeetingLive(context.Background(), job)
}

// receiveRemoteMeetingLive applies another replica's meeting live entry.
func (g *realtimeGateway) receiveRemoteMeetingLive(fields map[string]string) {
	job := meetingLiveJob{company: fields["c"], room: fields["e"], occurrence: fields["q"], event: fields["a"]}
	if job.event == "reaction" {
		if !in(fields["j"], meetingReactionEmoji...) || !in(fields["w"], meetingPartMember, meetingPartGuest) || g.s.meetingReactions == nil {
			return
		}
		r := g.s.meetingReactions.add(meetingReaction{Occurrence: job.occurrence, Emoji: fields["j"], Kind: fields["w"], ID: fields["u"], Name: fields["n"]}, time.Now().UTC())
		job.reaction = &r
	}
	go g.meetingLive(job, false)
}

func (g *realtimeGateway) deliverMeetingLive(ctx context.Context, job meetingLiveJob) {
	recipients := []typingRecipient{}
	users := map[string]bool{}
	g.mu.Lock()
	for _, c := range g.rooms[roomKey{job.company, job.room}] {
		if sub := c.subs[job.room]; sub != nil && sub.roomEpoch > 0 {
			recipients = append(recipients, typingRecipient{c, sub.gen, sub.roomEpoch})
			users[c.userID] = true
		}
	}
	g.mu.Unlock()
	if len(recipients) == 0 {
		return
	}
	var gates map[string]meetingMemberGate
	e := g.readSnapshot(ctx, func(tx *gorm.DB) error {
		var c Conversation
		if e := tx.First(&c, "company_id = ? AND id = ?", job.company, job.room).Error; e != nil {
			return e
		}
		var o ConnectMeetingOccurrence
		if e := tx.First(&o, "company_id = ? AND conversation_id = ? AND id = ?", job.company, job.room, job.occurrence).Error; e != nil {
			return e
		}
		var m ConnectMeeting
		if e := tx.First(&m, "company_id = ? AND id = ?", job.company, o.MeetingID).Error; e != nil {
			return e
		}
		var e error
		gates, e = meetingAdmittedMembers(tx, c, m, o, setKeys(users))
		return e
	})
	if e != nil {
		if ctx.Err() == nil {
			slog.Warn("realtime meeting delivery skipped", "error_class", "database")
		}
		return
	}
	frame := meetingLiveFrame(job)
	for _, r := range recipients {
		gate, member := gates[r.conn.userID]
		// The HTTP rule: only people admitted to the live meeting see it.
		if !member || !gate.Admitted || gate.Epoch != r.epoch || gate.AccessEpoch != r.conn.accessEpoch {
			continue
		}
		g.enqueue(r.conn, gatewayFrame{room: job.room, gen: r.gen, data: frame, ephemeral: true})
	}
}
