package platform

import (
	"net/http"

	"gorm.io/gorm"
)

// T027.03–04: safe forwarding.
//
// A forward posts an audited, independent copy of ONE source message into a
// destination room, through the normal send path (postMessage), so it is
// sequenced, retried and fanned out like any send. The rules:
//
//   - the forwarder must read the source message in its room now (T020
//     resolveRoomWindow through conversationAccess: membership, history floor,
//     bans; a pre-join message of a from_join channel or of a rejoined room is
//     not readable and answers not_found);
//   - the forwarder must be allowed to post in the destination (canPost: T019
//     posting policy, T020 left/ban state, archive, viewer, blocks);
//   - the source room must allow selected content to leave it: a full-history
//     public channel (every company member already reads it), or a room whose
//     owner set the message-sharing policy `forwarding` to "selected".
//     The default "deny" blocks forwards. A forward never changes any room's
//     policy, membership or history visibility (T027.04);
//   - only the selected message's current text and format are copied: never
//     its reply parent or thread context, its mentions (they would notify
//     people of the destination), its revisions or its attachments.
//     Attachments are never re-shared: that would bind the source room's
//     media to a second audience outside the source room's scan and retention
//     lifecycle. With includeFiles (M7-T03) the destination gets own copies,
//     with their own scan, quota and time to live; without it, and for files
//     that cannot be opened any more, the copy records how many were left out;
//   - each reader of the copy sees the source reference only when that
//     reader can read the source message; everyone else sees a neutral
//     "forwarded from a private conversation" with no room, sender or time;
//   - every new forward writes a connect audit row (source and destination
//     IDs and revisions only, never content).

// MessageForward is the source reference of a forwarded copy, projected for
// one reader. When Accessible is false it carries no identifiers.
type MessageForward struct {
	Accessible         bool   `json:"accessible"`
	ConversationID     string `json:"conversationId,omitempty"`
	MessageID          string `json:"messageId,omitempty"`
	SenderID           string `json:"senderId,omitempty"`
	CreatedAt          string `json:"createdAt,omitempty"`
	OmittedAttachments int    `json:"omittedAttachments,omitempty"`
	// Automated (T050): a workflow wrote the words, possibly several forwards
	// ago. Every reader sees this. Automation also names the workflow, only
	// while the source is accessible.
	Automated  bool               `json:"automated,omitempty"`
	Automation *MessageAutomation `json:"automation,omitempty"`
	// External labels a source author from outside the company (T052), only
	// when the source itself is accessible.
	External *ExternalAuthor `json:"external,omitempty"`
}

// projectForwardSources resolves the source reference of every forwarded
// copy in rows for the scope's user, with a constant number of queries. It
// uses the single access rule (resolveRoomWindow); any lookup error leaves
// the references neutral (fail closed).
func projectForwardSources(tx *gorm.DB, a *conversationScope, rows []Message) map[string]*MessageForward {
	ids, seen := []string{}, map[string]bool{}
	for _, m := range rows {
		if m.ForwardConversationID != "" && !seen[m.ForwardConversationID] {
			seen[m.ForwardConversationID] = true
			ids = append(ids, m.ForwardConversationID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	windows := map[string]roomWindow{}
	var rooms []Conversation
	var members []ConversationMember
	var bans []string
	if tx.Where("company_id = ? AND id IN ?", a.CompanyID, ids).Find(&rooms).Error == nil &&
		tx.Where("company_id = ? AND user_id = ? AND conversation_id IN ?", a.CompanyID, a.UserID, ids).Find(&members).Error == nil &&
		tx.Model(&ConnectRoomBan{}).Where("company_id = ? AND user_id = ? AND conversation_id IN ?", a.CompanyID, a.UserID, ids).Pluck("conversation_id", &bans).Error == nil {
		rows := map[string]*ConversationMember{}
		for i := range members {
			rows[members[i].ConversationID] = &members[i]
		}
		banned := map[string]bool{}
		for _, id := range bans {
			banned[id] = true
		}
		for _, c := range rooms {
			windows[c.ID] = resolveRoomWindow(c, rows[c.ID], banned[c.ID])
		}
	}
	authors := []string{}
	for _, m := range rows {
		authors = append(authors, m.ForwardSenderID)
	}
	external := externalAuthors(tx, a.CompanyID, authors)
	out := map[string]*MessageForward{}
	sources := []string{}
	for _, m := range rows {
		if m.ForwardConversationID != "" {
			sources = append(sources, m.ForwardMessageID)
		}
	}
	automations := messageAutomations(tx, a.CompanyID, sources)
	automated := automatedOrigins(tx, a.CompanyID, sources)
	for _, m := range rows {
		if m.ForwardConversationID == "" {
			continue
		}
		ref := &MessageForward{OmittedAttachments: m.ForwardOmittedMedia, Automated: automated[m.ForwardMessageID]}
		if w, ok := windows[m.ForwardConversationID]; ok && w.Allowed && m.ForwardSequence >= w.From {
			ref.Accessible = true
			ref.ConversationID, ref.MessageID, ref.SenderID, ref.CreatedAt = m.ForwardConversationID, m.ForwardMessageID, m.ForwardSenderID, m.ForwardCreatedAt
			ref.Automation = automations[m.ForwardMessageID]
			ref.External = external[m.ForwardSenderID]
		}
		out[m.ID] = ref
	}
	return out
}

// forwardChainLimit bounds how many forwards back automatedOrigins looks.
const forwardChainLimit = 20

// automatedOrigins reports which source messages carry a workflow's words:
// the message itself, or the first message of the chain of forwards it
// continues. One query per forward step, for the whole batch.
func automatedOrigins(tx *gorm.DB, cid string, sources []string) map[string]bool {
	out := map[string]bool{}
	starts := map[string][]string{} // message in the chain -> sources it stands for
	for _, id := range sources {
		if !in(id, starts[id]...) {
			starts[id] = append(starts[id], id)
		}
	}
	for range forwardChainLimit {
		ids := make([]string, 0, len(starts))
		for id := range starts {
			ids = append(ids, id)
		}
		if len(ids) == 0 {
			return out
		}
		for id := range messageAutomations(tx, cid, ids) {
			for _, source := range starts[id] {
				out[source] = true
			}
		}
		var parents []struct{ ID, ForwardMessageID string }
		if tx.Model(&Message{}).Select("id", "forward_message_id").Where("company_id=? AND id IN ? AND forward_message_id<>''", cid, ids).Scan(&parents).Error != nil {
			return out
		}
		next := map[string][]string{}
		for _, p := range parents {
			next[p.ForwardMessageID] = append(next[p.ForwardMessageID], starts[p.ID]...)
		}
		starts = next
	}
	return out
}

func forwardingNotAllowed() error {
	return &apiError{Status: 403, Code: "forwarding_not_allowed", Message: "This conversation does not allow forwarding. Its owner can allow selected content to be shared."}
}

// forwardAllowedFrom: selected content may leave the source room.
func forwardAllowedFrom(c Conversation) bool {
	return c.fullPublic() || c.Forwarding == "selected"
}

// forwardSource checks the source side of a forward for the destination
// scope's user and returns the readable source message. Anything the user
// cannot read in the source room answers not_found, like a room read; only
// then does the caller apply the source room's policy (forwardAllowedFrom),
// so the policy of a room the user cannot read is never revealed.
func forwardSource(tx *gorm.DB, dest *conversationScope, conversationID, messageID string) (Message, *conversationScope, error) {
	if !clean(conversationID, 80) || !clean(messageID, 80) {
		return Message{}, nil, invalid("Choose a message to forward.")
	}
	src, e := conversationAccess(tx, dest.UserID, dest.CompanyID, conversationID)
	if e != nil {
		if api, ok := e.(*apiError); ok && api.Status < 500 {
			return Message{}, nil, missing()
		}
		return Message{}, nil, e
	}
	if src.previewOnly() {
		return Message{}, nil, missing()
	}
	m, e := scopedMessage(tx, src, messageID)
	if e != nil {
		return Message{}, nil, e
	}
	if m.Removed || m.ContentPurged {
		return Message{}, nil, missing()
	}
	return m, src, nil
}

type forwardInput struct {
	ClientMessageID      string `json:"clientMessageId"`
	SourceConversationID string `json:"sourceConversationId"`
	SourceMessageID      string `json:"sourceMessageId"`
	// ConfirmExternal: the sender was told that people outside the company
	// read the destination, and forwards anyway (T052).
	ConfirmExternal bool `json:"confirmExternal,omitempty"`
	// IncludeFiles copies the files of the message too. omitempty keeps the
	// retry hash of an older client as it was.
	IncludeFiles bool `json:"includeFiles,omitempty"`
}

// externalConfirmationRequired is a 409, not a refusal of access: the same
// request with confirmExternal succeeds.
func externalConfirmationRequired() error {
	return &apiError{409, "external_confirmation_required", "People outside your company can read this channel. Confirm that you want to share this message with them.", nil}
}

// authorizeForward applies every rule of a forward into a's room and returns
// the source message, the forwarder's scope in its room and whether people
// outside the company read the destination.
func (s *Server) authorizeForward(tx *gorm.DB, a *conversationScope, input forwardInput) (Message, *conversationScope, bool, error) {
	if !a.canPost() {
		return Message{}, nil, false, denied()
	}
	source, src, e := forwardSource(tx, a, input.SourceConversationID, input.SourceMessageID)
	if e != nil {
		return Message{}, nil, false, e
	}
	if !forwardAllowedFrom(src.Conversation) {
		return Message{}, nil, false, forwardingNotAllowed()
	}
	if e := validateMessageContent(source.Format, source.Body); e != nil {
		return Message{}, nil, false, e
	}
	// Decided under the room lock, so a channel shared a moment ago
	// counts, whatever the sender's app showed.
	shared, e := s.externalSharedRooms(tx, a.CompanyID, []string{a.Conversation.ID})
	if e != nil {
		return Message{}, nil, false, e
	}
	external := shared[a.Conversation.ID]
	if external && !input.ConfirmExternal {
		return Message{}, nil, false, externalConfirmationRequired()
	}
	return source, src, external, nil
}

// forwardMessage (POST /api/companies/{cid}/conversations/{id}/forwards)
// posts a forwarded copy into the room {id}.
func (s *Server) forwardMessage(w http.ResponseWriter, r *http.Request) error {
	var input forwardInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !clean(input.ClientMessageID, 100) {
		return invalid("A durable client message ID up to 100 characters is required.")
	}
	var copies []forwardCopy
	if input.IncludeFiles {
		var e error
		if copies, e = s.copyForwardFiles(r, input); e != nil {
			return e
		}
	}
	var result Message
	posted := false
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		// Checked again after the files were copied.
		source, src, external, e := s.authorizeForward(tx, a, input)
		if e != nil {
			return e
		}
		mediaIDs, e := s.releaseForwardCopies(tx, a, src, source, copies)
		if e != nil {
			return e
		}
		omitted := len(source.MediaIDs) - len(copies)
		// The confirmation is not part of the forward's identity: a retry
		// after a lost answer is the same forward with or without it.
		input.ConfirmExternal = false
		ref := Message{ForwardConversationID: source.ConversationID, ForwardMessageID: source.ID, ForwardSequence: source.Sequence, ForwardSenderID: source.SenderID, ForwardCreatedAt: source.CreatedAt, ForwardOmittedMedia: omitted}
		// The retry identity names the source and its revision: a retry
		// after the source was edited is a conflicting reuse, not a resend.
		hash := payloadHash(map[string]any{"forward": input, "revision": source.Revision})
		message, created, e := s.postMessage(tx, a, outgoingMessage{Input: SendMessageInput{ClientMessageID: input.ClientMessageID, Body: forwardBody(source.Body, copies), Format: source.Format, MediaIDs: mediaIDs}, Hash: hash, Forward: &ref})
		if e != nil {
			return e
		}
		result, posted = message, created
		if !created {
			return nil
		}
		return connectAudit(tx, a.CompanyID, a.UserID, "message:"+message.ID, "message_forwarded",
			map[string]any{"conversationId": source.ConversationID, "messageId": source.ID, "revision": source.Revision},
			map[string]any{"conversationId": a.Conversation.ID, "messageId": message.ID, "omittedAttachments": omitted, "copiedAttachments": len(copies), "externalDestination": external})
	})
	if e != nil || !posted {
		// Refused, or the same request was answered at the same time.
		s.discardForwardCopies(r.Context(), copies)
	}
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"message": result})
}

// previewForward (GET .../conversations/{id}/forwards/preview) tells the
// forwarder, before posting, whether the forward is allowed (and if not, why:
// forwarding_not_allowed or cannot_post) and what the
// destination will receive: the copied text, how many attachments are left
// out (all of them unless the query says includeFiles=true), and whether every
// member of the destination can follow the source reference ("company": the
// source is a full-history public channel) or some see the neutral label
// ("members"). It writes nothing.
func (s *Server) previewForward(w http.ResponseWriter, r *http.Request) error {
	query := r.URL.Query()
	out := map[string]any{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		source, src, e := forwardSource(tx, a, query.Get("sourceConversationId"), query.Get("sourceMessageId"))
		if e != nil {
			return e
		}
		visibility := "members"
		if src.Conversation.fullPublic() {
			visibility = "company"
		}
		// Refusals are answered in the body (not 403), so a client can
		// explain them without treating them as a lost company scope.
		switch {
		case !forwardAllowedFrom(src.Conversation):
			out["allowed"], out["reason"] = false, "forwarding_not_allowed"
		case !a.canPost():
			out["allowed"], out["reason"] = false, "cannot_post"
		default:
			out["allowed"] = true
		}
		shared, e := s.externalSharedRooms(tx, a.CompanyID, []string{a.Conversation.ID})
		if e != nil {
			return e
		}
		if shared[a.Conversation.ID] {
			out["destinationExternal"] = true
		}
		omitted := len(source.MediaIDs)
		if query.Get("includeFiles") == "true" {
			files, e := s.forwardableMedia(tx, src, source)
			if e != nil {
				return e
			}
			omitted -= len(files)
		}
		out["omittedAttachments"] = omitted
		out["sourceVisibility"] = visibility
		out["format"] = source.Format
		out["body"] = source.Body
		return nil
	})
	if e != nil {
		return e
	}
	w.Header().Set("Cache-Control", "no-store")
	return respond(w, 200, out)
}

func (s *Server) forwardRoutes() {
	s.route("POST /api/companies/{cid}/conversations/{id}/forwards", s.forwardMessage)
	s.route("GET /api/companies/{cid}/conversations/{id}/forwards/preview", s.previewForward)
}
