package platform

import (
	"errors"
	"net/http"

	"gorm.io/gorm"
)

func (s *Server) listMessages(w http.ResponseWriter, r *http.Request) error {
	const pageSize = 100
	rows := []Message{}
	cursor, eventsCursor := "", ""
	hasMore := false
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		after, e := s.parseCommunicationCursor(a, r.URL.Query().Get("cursor"), "messages")
		if e != nil {
			return e
		}
		if after == 0 {
			after = a.Conversation.NextSequence + 1
		}
		if e := tx.Where("company_id = ? AND conversation_id = ? AND sequence >= ? AND sequence < ?", a.CompanyID, a.Conversation.ID, a.HistoryFromSequence, after).Order("sequence DESC").Limit(pageSize + 1).Find(&rows).Error; e != nil {
			return e
		}
		hasMore = len(rows) > pageSize
		if hasMore {
			rows = rows[:pageSize]
		}
		if len(rows) > 0 {
			after = rows[len(rows)-1].Sequence
		}
		rows = projectMessages(tx, a, rows)
		if e := addMessageExtras(tx, a, rows); e != nil {
			return e
		}
		for left, right := 0, len(rows)-1; left < right; left, right = left+1, right-1 {
			rows[left], rows[right] = rows[right], rows[left]
		}
		cursor = s.makeCommunicationCursor(a, after, "messages")
		if r.URL.Query().Get("cursor") == "" {
			eventsCursor = s.makeCommunicationCursor(a, a.Conversation.NextEvent, "events")
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"messages": rows, "cursor": cursor, "eventsCursor": eventsCursor, "hasMore": hasMore})
}

// replayPage is one page of a room's event log after a cursor, plus (when
// asked) the current authorized rows of the messages those events changed.
type replayPage struct {
	Events   []CommunicationEvent
	Messages []Message
	Cursor   string
	HasMore  bool
}

// replayRoom reads up to replayPageSize events after an events cursor
// (T016.01/.04). The scope a has just been authorized for this request. With
// sources, the changed messages are resolved in one batch and projected for
// the caller (tombstones stay tombstones); messages outside the caller's
// history window are never returned.
func (s *Server) replayRoom(tx *gorm.DB, a *conversationScope, raw string, sources, requireCursor bool) (replayPage, error) {
	page := replayPage{Events: []CommunicationEvent{}}
	if raw == "" && requireCursor {
		return page, &replayRejection{replayCursorMissing}
	}
	after, e := s.parseCommunicationCursor(a, raw, "events")
	if e != nil {
		return page, e
	}
	head := a.Conversation.NextEvent
	if raw != "" {
		if after > head {
			return page, &replayRejection{replayHistoryGap}
		}
		if head-after > replayMaxEvents {
			return page, &replayRejection{replayWindowExceeded}
		}
	}
	personal, args := personalEventFilter("communication_events", a.UserID)
	if e := tx.Where("company_id = ? AND conversation_id = ? AND sequence > ? AND (message_sequence = 0 OR message_sequence >= ?)", a.CompanyID, a.Conversation.ID, after, a.HistoryFromSequence).Where(personal, args...).Order("sequence").Limit(replayPageSize).Find(&page.Events).Error; e != nil {
		return page, e
	}
	for _, event := range page.Events {
		after = event.Sequence
	}
	page.HasMore = len(page.Events) == replayPageSize
	if !page.HasMore {
		after = head
	}
	page.Cursor = s.makeCommunicationCursor(a, after, "events")
	if !sources {
		return page, nil
	}
	page.Messages = []Message{}
	ids, seen := []string{}, map[string]bool{}
	for _, event := range page.Events {
		// M7-T03: a changed reaction resolves its message too, so the new
		// counts arrive with the page.
		if event.MessageID != "" && !seen[event.MessageID] && (event.Kind == eventReactionChanged || in(event.Kind, replaySourceKinds...)) {
			seen[event.MessageID] = true
			ids = append(ids, event.MessageID)
		}
	}
	if len(ids) == 0 {
		return page, nil
	}
	if e := tx.Where("company_id = ? AND conversation_id = ? AND id IN ? AND sequence >= ?", a.CompanyID, a.Conversation.ID, ids, a.HistoryFromSequence).Order("sequence").Find(&page.Messages).Error; e != nil {
		return page, e
	}
	page.Messages = projectMessages(tx, a, page.Messages)
	return page, addMessageExtras(tx, a, page.Messages)
}

// syncCommunication replays a room's events after a cursor (A67). With
// ?include=messages the response also carries "messages": the current
// authorized rows of every message the page changed (T016.01 batch source
// resolution), so clients need no per-message follow-up request.
func (s *Server) syncCommunication(w http.ResponseWriter, r *http.Request) error {
	sources := r.URL.Query().Get("include") == "messages"
	var page replayPage
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var e error
		page, e = s.replayRoom(tx, a, r.URL.Query().Get("cursor"), sources, false)
		return e
	})
	if e != nil {
		return e
	}
	out := map[string]any{"events": page.Events, "cursor": page.Cursor, "hasMore": page.HasMore}
	if sources {
		out["messages"] = page.Messages
	}
	return respond(w, 200, out)
}

// replayBatch (POST /api/companies/{cid}/connect/v2/sync/batch) replays up to
// replayBatchRooms rooms in one request: {"rooms":[{"id","cursor"}],
// "include":"messages"}. Every room is authorized independently through the
// same read boundary as a single-room replay; a room the caller cannot read
// answers not_found and a cursor that cannot resume answers refetch_required
// with a reason, without data for that room.
func (s *Server) replayBatch(w http.ResponseWriter, r *http.Request) error {
	if _, _, e := s.authenticate(r); e != nil {
		return e
	}
	var input struct {
		Include string `json:"include"`
		Rooms   []struct {
			ID     string `json:"id"`
			Cursor string `json:"cursor"`
		} `json:"rooms"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if len(input.Rooms) == 0 || len(input.Rooms) > replayBatchRooms {
		return invalid("Send between 1 and 20 rooms per replay batch.")
	}
	sources := input.Include == "messages"
	out := make([]map[string]any, 0, len(input.Rooms))
	for _, room := range input.Rooms {
		result := map[string]any{"id": room.ID}
		out = append(out, result)
		if room.ID == "" || len(room.ID) > 80 {
			result["error"] = map[string]any{"code": "not_found", "message": missing().Error()}
			continue
		}
		rr := r.Clone(r.Context())
		rr.SetPathValue("id", room.ID)
		var page replayPage
		e := s.withCommunicationRead(rr, func(tx *gorm.DB, a *conversationScope) error {
			var e error
			page, e = s.replayRoom(tx, a, room.Cursor, sources, true)
			return e
		})
		if e != nil {
			var ae *apiError
			if !errors.As(e, &ae) || ae.Status == 401 {
				return e
			}
			detail := map[string]any{"code": ae.Code, "message": ae.Message}
			var rejection *replayRejection
			if errors.As(e, &rejection) {
				detail["reason"], detail["snapshotRequired"] = rejection.Reason, true
			}
			result["error"] = detail
			continue
		}
		result["events"], result["cursor"], result["hasMore"] = page.Events, page.Cursor, page.HasMore
		if sources {
			result["messages"] = page.Messages
		}
	}
	return respond(w, 200, map[string]any{"rooms": out})
}
