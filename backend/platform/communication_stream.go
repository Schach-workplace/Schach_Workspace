package platform

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/coder/websocket"
	"gorm.io/gorm"
	"net/http"
	"time"
)

// Exact scheme/host origins, unlike WebSocket library glob patterns.
func (s *Server) communicationOriginAllowed(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return r.Header.Get("Sec-Fetch-Site") != "cross-site"
	}
	for _, allowed := range s.opts.AllowedOrigins {
		if origin == allowed {
			return true
		}
	}
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	return origin == scheme+"://"+r.Host
}

// streamFence is the authority a v1 room stream was opened under. T018: a
// remove/re-add (room epoch) or a company access-epoch bump between two polls
// ends the stream with refetch_required, like the v2 gateway, instead of
// continuing under the new interval.
type streamFence struct{ epoch, access int64 }

var errStreamScopeChanged = errors.New("stream authority changed")

// pollCommunicationHints returns up to 50 authorized events after the cursor,
// or overflow when more are pending, and the room's event high-water mark.
func (s *Server) pollCommunicationHints(r *http.Request, after int64, fence streamFence) ([]CommunicationEvent, int64, bool, error) {
	events := []CommunicationEvent{}
	next := after
	overflow := false
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if a.Epoch != fence.epoch || a.AccessEpoch != fence.access || a.previewOnly() {
			return errStreamScopeChanged
		}
		personal, args := personalEventFilter("communication_events", a.UserID)
		if e := tx.Where("company_id = ? AND conversation_id = ? AND sequence > ? AND (message_sequence = 0 OR message_sequence >= ?)", a.CompanyID, a.Conversation.ID, after, a.HistoryFromSequence).Where(personal, args...).Order("sequence").Limit(51).Find(&events).Error; e != nil {
			return e
		}
		overflow = len(events) > 50
		next = a.Conversation.NextEvent
		return nil
	})
	if e != nil {
		return nil, after, false, e
	}
	return events, next, overflow, nil
}

func (s *Server) streamCommunication(w http.ResponseWriter, r *http.Request) error {
	if !s.communicationOriginAllowed(r) {
		return &apiError{403, "origin_rejected", "Request origin is not allowed.", nil}
	}
	if r.URL.Query().Has("token") {
		return invalid("Use a session cookie, never a URL token.")
	}
	if r.PathValue("id") == "" {
		r.SetPathValue("id", r.URL.Query().Get("conversationId"))
	}
	if r.PathValue("id") == "" {
		return invalid("Choose a conversation.")
	}
	var after int64
	var fence streamFence
	if e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if a.previewOnly() {
			// T020: as on the v2 gateway, no live stream without readable history.
			return denied()
		}
		after, fence = a.Conversation.NextEvent, streamFence{epoch: a.Epoch, access: a.AccessEpoch}
		return nil
	}); e != nil {
		return e
	}
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
	connection, e := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if e != nil {
		return nil
	}
	defer connection.CloseNow()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ctx = connection.CloseRead(ctx)
	request := r.WithContext(ctx)
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	write := func(hint any) error {
		b, e := json.Marshal(hint)
		if e != nil {
			return e
		}
		bounded, stop := context.WithTimeout(ctx, 5*time.Second)
		defer stop()
		return connection.Write(bounded, websocket.MessageText, b)
	}
	if e = write(map[string]any{"kind": "ready", "conversationId": r.PathValue("id"), "eventSequence": after}); e != nil {
		return nil
	}
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
			// Authorize and collect in one read snapshot without row locks, then
			// write after it ends: a slow subscriber never extends a database
			// transaction or delays room writers (T013.04). Hints carry only
			// event metadata authorized in that snapshot; content is fetched
			// through authorized endpoints that re-check access.
			events, next, overflow, e := s.pollCommunicationHints(request, after, fence)
			if overflow || errors.Is(e, errStreamScopeChanged) {
				_ = write(map[string]any{"kind": "refetch_required", "conversationId": r.PathValue("id")})
				_ = connection.Close(websocket.StatusPolicyViolation, "Refresh current access.")
				return nil
			}
			if e != nil {
				_ = connection.Close(websocket.StatusPolicyViolation, "Refresh current access.")
				return nil
			}
			for _, event := range events {
				if e := write(map[string]any{"kind": "changed", "conversationId": event.ConversationID, "eventId": event.ID, "eventSequence": event.Sequence, "eventKind": event.Kind}); e != nil {
					_ = connection.Close(websocket.StatusPolicyViolation, "Refresh current access.")
					return nil
				}
				after = event.Sequence
			}
			if len(events) == 0 {
				after = next
			}
		}
	}
}
