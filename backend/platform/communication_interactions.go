package platform

import (
	"net/http"

	"gorm.io/gorm"
)

// communicationReactionEmoji are the first choices, in display order; any other
// single emoji is accepted too (reactionEmoji).
// shared/communication/reactions.ts mirrors it (contract-tested).
var communicationReactionEmoji = []string{"👍", "👎", "❤️", "🎉", "✅", "👀", "❓"}

type communicationReactionSummary struct {
	Emoji   string `json:"emoji"`
	Count   int64  `json:"count"`
	Reacted bool   `json:"reacted"`
}

// communicationMessageInteractions returns the current pin state and every
// first-choice reaction with its count and whether the caller reacted, so
// clients can offer unpin and reaction toggle-off with accessible counts
// (T011 / C10). Other emoji follow while somebody uses them.
// Individual reactor identities are not returned.
func (s *Server) communicationMessageInteractions(w http.ResponseWriter, r *http.Request) error {
	var m Message
	pinned := false
	reactions := make([]communicationReactionSummary, 0, len(communicationReactionEmoji))
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var e error
		if m, e = scopedMessage(tx, a, r.PathValue("mid")); e != nil {
			return e
		}
		if m.Removed {
			return missing()
		}
		var pins int64
		if e := tx.Model(&CommunicationPin{}).Where("company_id=? AND conversation_id=? AND message_id=?", a.CompanyID, a.Conversation.ID, m.ID).Count(&pins).Error; e != nil {
			return e
		}
		pinned = pins > 0
		var rows []CommunicationReaction
		if e := tx.Where("company_id=? AND conversation_id=? AND message_id=?", a.CompanyID, a.Conversation.ID, m.ID).Find(&rows).Error; e != nil {
			return e
		}
		counts, mine := map[string]int64{}, map[string]bool{}
		for _, row := range rows {
			counts[row.Emoji]++
			if row.UserID == a.UserID {
				mine[row.Emoji] = true
			}
		}
		for _, emoji := range communicationReactionEmoji {
			reactions = append(reactions, communicationReactionSummary{Emoji: emoji, Count: counts[emoji], Reacted: mine[emoji]})
			delete(counts, emoji)
		}
		for emoji, count := range counts {
			reactions = append(reactions, communicationReactionSummary{Emoji: emoji, Count: count, Reacted: mine[emoji]})
		}
		sortReactions(reactions)
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"messageId": m.ID, "revision": m.Revision, "pinned": pinned, "reactions": reactions})
}
