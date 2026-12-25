package platform

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"
	"gorm.io/gorm"
)

// T052.02/.03, guest side: preview, explicit consent, and the one channel.

// --- Invitation -------------------------------------------------------------------

type externalRefusal struct {
	guest  ConnectExternalGuest
	reason string
}

func (e *externalRefusal) Error() string { return "external invitation refused" }

// withExternalInvitation resolves an invitation token under the grant locks
// and runs fn for a usable one. Every unusable token gets one answer; the
// refusal of a real one is audited. Attempts are limited per address.
func (s *Server) withExternalInvitation(r *http.Request, token string, fn func(*gorm.DB, ConnectExternalGuest, Conversation, time.Time) error) error {
	address := s.clientAddress(r)
	if !s.externalInvites.take(address) {
		return tooManyAttempts()
	}
	hash, ok := parseExternalToken(externalInvitePrefix, token)
	if !ok {
		return externalInviteUnavailable()
	}
	now := time.Now().UTC()
	e := s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		var g ConnectExternalGuest
		if e := tx.Where("token_hash=?", hash).Limit(1).Find(&g).Error; e != nil {
			return e
		}
		if g.ID == "" {
			return externalInviteUnavailable()
		}
		if e := lockCompanyReference(tx, g.CompanyID); e != nil {
			return e
		}
		c, e := lockExternalGrant(tx, &g, "UPDATE")
		if e != nil {
			return e
		}
		if g.State != externalInvited {
			return &externalRefusal{g, "already_" + g.State}
		}
		reason, e := s.externalDenial(tx, g, c, now)
		if e != nil {
			return e
		}
		if reason != "" {
			return &externalRefusal{g, reason}
		}
		return fn(tx, g, c, now)
	})
	var refused *externalRefusal
	if errors.As(e, &refused) {
		if ae := s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
			return connectAudit(tx, refused.guest.CompanyID, refused.guest.ID, "external_guest:"+refused.guest.ID, "connect_external_invitation_refused", nil, map[string]any{"reason": refused.reason})
		}); ae != nil {
			return ae
		}
		return externalInviteUnavailable()
	}
	if e == nil {
		s.externalInvites.refund(address)
	}
	return e
}

type externalChannelView struct {
	Company      string    `json:"company"`
	Channel      string    `json:"channel"`
	InvitedBy    string    `json:"invitedBy"`
	Name         string    `json:"name"`
	Organization string    `json:"organization"`
	History      string    `json:"history"`
	ExpiresAt    time.Time `json:"expiresAt"`
}

func loadExternalChannelView(tx *gorm.DB, g ConnectExternalGuest, c Conversation) (externalChannelView, error) {
	var company Company
	if e := tx.Select("id", "name").First(&company, "id=?", g.CompanyID).Error; e != nil {
		return externalChannelView{}, e
	}
	var sponsor User
	if e := tx.Select("id", "name").First(&sponsor, "id=?", g.InvitedBy).Error; e != nil {
		return externalChannelView{}, e
	}
	return externalChannelView{Company: company.Name, Channel: c.Title, InvitedBy: sponsor.Name, Name: g.DisplayName, Organization: g.Organization, History: g.History, ExpiresAt: g.ExpiresAt}, nil
}

// previewExternalInvitation: what the guest is asked to consent to, before
// anything is granted. Opening the link accepts nothing.
func (s *Server) previewExternalInvitation(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Token string `json:"token"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var view externalChannelView
	if e := s.withExternalInvitation(r, input.Token, func(tx *gorm.DB, g ConnectExternalGuest, c Conversation, _ time.Time) error {
		var e error
		view, e = loadExternalChannelView(tx, g, c)
		return e
	}); e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"invitation": view, "noticeVersion": externalNoticeVersion})
}

// acceptExternalInvitation: the explicit consent. It uses the link up, starts
// the history window and issues the session cookie.
func (s *Server) acceptExternalInvitation(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Token         string `json:"token"`
		Accept        bool   `json:"accept"`
		NoticeVersion int    `json:"noticeVersion"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !input.Accept || input.NoticeVersion != externalNoticeVersion {
		return &apiError{422, "consent_required", "Read and accept the notice to open the channel.", nil}
	}
	// One browser, one channel: a second invitation never replaces a working
	// session silently.
	if e := s.externalTransaction(r, true, "", nil, func(*gorm.DB, *conversationScope) error { return nil }); e == nil {
		return &apiError{409, "external_session_active", "This browser already has a shared channel open. Leave it first, or open this link in another browser.", nil}
	} else if !isAPIRefusal(e) {
		return e
	}
	token := ""
	var view map[string]any
	var accepted ConnectExternalGuest
	if e := s.withExternalInvitation(r, input.Token, func(tx *gorm.DB, g ConnectExternalGuest, c Conversation, now time.Time) error {
		raw, hash, e := newExternalToken(externalSessionPrefix)
		if e != nil {
			return e
		}
		g.State, g.SessionHash, g.AcceptedAt, g.NoticeVersion, g.Version, g.CheckedAt = externalActive, &hash, &now, input.NoticeVersion, g.Version+1, now
		g.HistoryFromSequence = c.NextSequence + 1
		g.AcceptSequence = c.NextSequence + 1
		if g.History == externalHistoryFull {
			g.HistoryFromSequence = 1
		}
		if e := tx.Save(&g).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, g.CompanyID, g.ID, "external_guest:"+g.ID, "connect_external_guest_accepted", map[string]any{"state": externalInvited}, map[string]any{"state": externalActive, "conversationId": c.ID, "noticeVersion": input.NoticeVersion, "historyFromSequence": g.HistoryFromSequence}); e != nil {
			return e
		}
		if e := externalAccessChanged(tx, g.CompanyID, g.ID, c); e != nil {
			return e
		}
		token, accepted = raw, g
		view, e = loadExternalSessionView(tx, externalScope(g, c))
		return e
	}); e != nil {
		return e
	}
	s.realtime.publish(accepted.CompanyID, accepted.ConversationID)
	s.setExternalCookie(w, token, accepted.ExpiresAt)
	return respond(w, 200, view)
}

func isAPIRefusal(e error) bool {
	var refused *apiError
	return errors.As(e, &refused)
}

func (s *Server) declineExternalInvitation(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Token string `json:"token"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var declined ConnectExternalGuest
	if e := s.withExternalInvitation(r, input.Token, func(tx *gorm.DB, g ConnectExternalGuest, c Conversation, now time.Time) error {
		declined = g
		_, e := endExternalGrant(tx, g, c, "declined", g.ID, now)
		return e
	}); e != nil {
		return e
	}
	s.realtime.publish(declined.CompanyID, declined.ConversationID)
	return respond(w, 200, map[string]any{"ok": true})
}

// --- The channel ---------------------------------------------------------------------

func loadExternalSessionView(tx *gorm.DB, a *conversationScope) (map[string]any, error) {
	var g ConnectExternalGuest
	if e := tx.First(&g, "id=? AND company_id=?", a.UserID, a.CompanyID).Error; e != nil {
		return nil, e
	}
	view, e := loadExternalChannelView(tx, g, a.Conversation)
	if e != nil {
		return nil, e
	}
	return map[string]any{"channel": view, "canPost": a.canPost()}, nil
}

func (s *Server) externalSession(w http.ResponseWriter, r *http.Request) error {
	var view map[string]any
	if e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var e error
		view, e = loadExternalSessionView(tx, a)
		return e
	}); e != nil {
		return e
	}
	return respond(w, 200, view)
}

func (s *Server) leaveExternalChannel(w http.ResponseWriter, r *http.Request) error {
	var input struct{}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var uploads []CommunicationMedia
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		var g ConnectExternalGuest
		if e := tx.First(&g, "id=? AND company_id=?", a.UserID, a.CompanyID).Error; e != nil {
			return e
		}
		var e error
		uploads, e = endExternalGrant(tx, g, a.Conversation, "left", g.ID, time.Now().UTC())
		a.appended = true
		return e
	})
	if e != nil {
		// A session that already ended still leaves the browser without its
		// cookie.
		var refused *apiError
		if errors.As(e, &refused) && refused.Status == 401 {
			s.clearExternalCookie(w)
		}
		return e
	}
	s.discardExternalUploads(r.Context(), uploads)
	s.clearExternalCookie(w)
	return respond(w, 200, map[string]any{"ok": true})
}

// externalMessage is all a guest sees of a message. It is built field by
// field: no member, company or room id, no mentions, forward source, thread
// state, receipts, reactions or linked work.
type externalMessage struct {
	ID        string                `json:"id"`
	Sequence  int64                 `json:"sequence"`
	Revision  int64                 `json:"revision"`
	Author    externalMessageAuthor `json:"author"`
	Body      string                `json:"body"`
	Format    string                `json:"format,omitempty"`
	ReplyToID string                `json:"replyToId,omitempty"`
	Removed   bool                  `json:"removed,omitempty"`
	CreatedAt string                `json:"createdAt"`
	Files     []externalFile        `json:"files"`
	// UnavailableFiles counts attachments that are no longer offered (expired,
	// purged or missing), without their names.
	UnavailableFiles int `json:"unavailableFiles,omitempty"`
	// Automated: a company workflow (T050) wrote the words, possibly several
	// forwards ago. Which workflow is never said.
	Automated bool `json:"automated,omitempty"`
}

type externalMessageAuthor struct {
	Name string `json:"name"`
	// Kind is "you", "external" or "member" (of the host company).
	Kind         string `json:"kind"`
	Organization string `json:"organization,omitempty"`
}

type externalFile struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	MimeType string `json:"mimeType"`
	Size     int64  `json:"size"`
}

func projectExternalMessages(tx *gorm.DB, a *conversationScope, rows []Message) ([]externalMessage, error) {
	out := make([]externalMessage, 0, len(rows))
	if len(rows) == 0 {
		return out, nil
	}
	// The shared projection applies the history window to reply parents and
	// empties removed messages.
	rows = projectMessages(tx, a, rows)
	ids, senders, parents := []string{}, []string{}, []string{}
	for _, m := range rows {
		ids = append(ids, m.ID)
		senders = append(senders, m.SenderID)
		if m.ReplyToID != "" {
			parents = append(parents, m.ReplyToID)
		}
	}
	// A reply to a server notice (a huddle's or voice room's thread) keeps
	// its words but not the hidden parent's id.
	notices, e := noticeIDs(tx, parents)
	if e != nil {
		return nil, e
	}
	var users []User
	if e := tx.Select("id", "name").Where("id IN ?", senders).Find(&users).Error; e != nil {
		return nil, e
	}
	names := map[string]string{}
	for _, u := range users {
		names[u.ID] = u.Name
	}
	var media []CommunicationMedia
	if e := tx.Where("company_id=? AND conversation_id=? AND message_id IN ?", a.CompanyID, a.Conversation.ID, ids).Order("id").Find(&media).Error; e != nil {
		return nil, e
	}
	files, fileNames, now := map[string][]externalFile{}, map[string]string{}, time.Now()
	for _, f := range media {
		fileNames[f.ID] = f.FileName
		if f.State != "clean" {
			continue
		}
		if expiry, e := time.Parse(time.RFC3339Nano, f.ExpiresAt); e == nil && now.Before(expiry) {
			files[f.MessageID] = append(files[f.MessageID], externalFile{ID: f.ID, Name: f.FileName, MimeType: f.MimeType, Size: f.Size})
		}
	}
	for _, m := range rows {
		v := externalMessage{ID: m.ID, Sequence: m.Sequence, Revision: m.Revision, Body: m.Body, Format: m.Format, ReplyToID: m.ReplyToID, Removed: m.Removed, CreatedAt: m.CreatedAt, Files: []externalFile{}}
		if notices[m.ReplyToID] {
			v.ReplyToID = ""
		}
		if !m.Removed {
			v.Automated = m.Automation != nil || m.ForwardedFrom != nil && m.ForwardedFrom.Automated
		}
		switch {
		case m.External != nil:
			v.Author = externalMessageAuthor{Name: m.External.Name, Kind: "external", Organization: m.External.Organization}
			if m.SenderID == a.UserID {
				v.Author.Kind = "you"
			}
		default:
			v.Author = externalMessageAuthor{Name: names[m.SenderID], Kind: "member"}
		}
		if !m.Removed && files[m.ID] != nil {
			v.Files = files[m.ID]
		}
		if !m.Removed {
			v.UnavailableFiles = max(0, len(m.MediaIDs)-len(v.Files))
		}
		// A message that is only files has their ids or names as its body.
		// The files say it while they exist; afterwards nothing does.
		if onlyNamesFiles(m, fileNames) {
			v.Body = ""
		}
		out = append(out, v)
	}
	return out, nil
}

// onlyNamesFiles: the body is an attachment's id or name, or the names of all
// of them joined, which is how the clients post files without a text.
func onlyNamesFiles(m Message, names map[string]string) bool {
	all := []string{}
	for _, id := range m.MediaIDs {
		name := names[id]
		if m.Body == id || name != "" && m.Body == name {
			return true
		}
		all = append(all, name)
	}
	return len(all) > 1 && m.Body == strings.Join(all, ", ")
}

// listExternalMessages: GET /api/external/messages?before=&limit=. The newest
// page inside the guest's history window, oldest first.
func (s *Server) listExternalMessages(w http.ResponseWriter, r *http.Request) error {
	limit, before := 50, int64(0)
	q := r.URL.Query()
	if raw := q.Get("limit"); raw != "" {
		n, e := strconv.Atoi(raw)
		if e != nil || n < 1 || n > 200 {
			return invalid("Request 1 to 200 messages.")
		}
		limit = n
	}
	if raw := q.Get("before"); raw != "" {
		n, e := strconv.ParseInt(raw, 10, 64)
		if e != nil || n < 1 {
			return invalid("Invalid message position.")
		}
		before = n
	}
	var out []externalMessage
	hasMore := false
	if e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		// Server notices about calls, recordings and captions are not the
		// guest's business (connect_external_notices.go), nor are the
		// replies in their threads. Pages are filled past hidden rows.
		rows := []Message{}
		cursor := before
		for round := 0; len(rows) <= limit; round++ {
			if round == 20 {
				hasMore = true
				break
			}
			want := limit + 1 - len(rows)
			query := tx.Where("company_id=? AND conversation_id=? AND sequence>=?", a.CompanyID, a.Conversation.ID, a.HistoryFromSequence).Where(noNoticeSQL)
			if cursor > 0 {
				query = query.Where("sequence<?", cursor)
			}
			batch := []Message{}
			if e := query.Order("sequence DESC").Limit(want).Find(&batch).Error; e != nil {
				return e
			}
			hidden, e := underNotice(tx, a.CompanyID, batch)
			if e != nil {
				return e
			}
			for _, m := range batch {
				if !hidden[m.ID] {
					rows = append(rows, m)
				}
			}
			if len(batch) < want {
				break
			}
			cursor = batch[len(batch)-1].Sequence
		}
		if len(rows) > limit {
			hasMore, rows = true, rows[:limit]
		}
		for left, right := 0, len(rows)-1; left < right; left, right = left+1, right-1 {
			rows[left], rows[right] = rows[right], rows[left]
		}
		var e error
		out, e = projectExternalMessages(tx, a, rows)
		return e
	}); e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"messages": out, "hasMore": hasMore})
}

// sendExternalMessage posts through the one send path (postMessage), as plain
// text. The input has no mention, format or forward fields, so a guest can
// neither notify nor probe for a person.
func (s *Server) sendExternalMessage(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ClientMessageID string   `json:"clientMessageId"`
		Body            string   `json:"body"`
		ReplyToID       string   `json:"replyToId"`
		MediaIDs        []string `json:"mediaIds"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !clean(input.ClientMessageID, 100) {
		return invalid("A durable client message ID up to 100 characters is required.")
	}
	if len(input.MediaIDs) > 10 {
		return invalid("Attach at most 10 media objects.")
	}
	if e := validateMessageBody(input.Body); e != nil {
		return e
	}
	send := SendMessageInput{ClientMessageID: input.ClientMessageID, Body: input.Body, ReplyToID: input.ReplyToID, MediaIDs: input.MediaIDs, MentionIDs: []string{}}
	if send.MediaIDs == nil {
		send.MediaIDs = []string{}
	}
	var out []externalMessage
	if e := s.withChatTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if send.ReplyToID != "" {
			// A guest cannot reply into a thread it cannot see.
			if notices, e := noticeIDs(tx, []string{send.ReplyToID}); e != nil || notices[send.ReplyToID] {
				return errors.Join(e, missing())
			}
			if hidden, e := underNotice(tx, a.CompanyID, []Message{{ID: "new", ReplyToID: send.ReplyToID}}); e != nil || hidden["new"] {
				return errors.Join(e, missing())
			}
		}
		m, _, e := s.postMessage(tx, a, outgoingMessage{Input: send, Hash: payloadHash(send)})
		if e != nil {
			return e
		}
		out, e = projectExternalMessages(tx, a, []Message{m})
		return e
	}); e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"message": out[0]})
}

// --- Live hints ------------------------------------------------------------------

// externalStreamKinds are the only room events a guest's socket reacts to.
// Calls, meetings, records, requests, tasks, expenses, pins, reactions and
// membership changes are not even hinted at.
var externalStreamKinds = []string{eventMessageCreated, eventMessageEdited, eventMessageRemoved, eventContentExpired}

// streamExternalChannel: GET /api/external/stream. The socket says only that
// the messages changed; the guest reads them through the authorized list. All
// open sockets are checked together on every recheck (connect_external_limits.go),
// so a revocation closes this one within that interval.
func (s *Server) streamExternalChannel(w http.ResponseWriter, r *http.Request) error {
	if !s.communicationOriginAllowed(r) {
		return &apiError{403, "origin_rejected", "Request origin is not allowed.", nil}
	}
	var watched *externalSocket
	if e := s.withCommunicationRead(r, func(_ *gorm.DB, a *conversationScope) error {
		watched = newExternalSocket(a)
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
	ctx, cancel := context.WithCancel(context.WithoutCancel(r.Context()))
	defer cancel()
	ctx = connection.CloseRead(ctx)
	write := func(kind string) error {
		b, e := json.Marshal(map[string]string{"kind": kind})
		if e != nil {
			return e
		}
		bounded, stop := context.WithTimeout(ctx, 5*time.Second)
		defer stop()
		return connection.Write(bounded, websocket.MessageText, b)
	}
	if write("ready") != nil {
		return nil
	}
	defer s.watchExternalSocket(watched)()
	// A dead connection must not keep one of the guest's few places.
	ping := time.NewTicker(externalSocketPing)
	defer ping.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-watched.ended:
			_ = write("ended")
			_ = connection.Close(websocket.StatusPolicyViolation, "Access ended.")
			return nil
		case <-watched.changed:
			if write("changed") != nil {
				return nil
			}
		case <-ping.C:
			bounded, stop := context.WithTimeout(ctx, 10*time.Second)
			e := connection.Ping(bounded)
			stop()
			if e != nil {
				return nil
			}
		}
	}
}
