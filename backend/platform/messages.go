package platform

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"gorm.io/gorm"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"
)

type Message struct {
	ContentPurged bool               `json:"-"`
	MentionIDs    []string           `json:"mentionIds" gorm:"serializer:json;type:jsonb"`
	MentionAll    bool               `json:"mentionAll"`
	MediaIDs      []string           `json:"mediaIds" gorm:"serializer:json;type:jsonb"`
	Images        []MessageImage     `json:"images,omitempty" gorm:"-"`
	Recordings    []MessageRecording `json:"recordings,omitempty" gorm:"-"`
	Documents     []MessageDocument  `json:"documents,omitempty" gorm:"-"`
	// Reactions and Tasks come with the message list and the replay only
	// (addMessageExtras).
	Reactions []communicationReactionSummary `json:"reactions,omitempty" gorm:"-"`
	Tasks     []MessageTask                  `json:"tasks,omitempty" gorm:"-"`
	// Attachments whose stored bytes are missing; clients show them as unavailable.
	UnavailableMediaIDs []string `json:"unavailableMediaIds,omitempty" gorm:"-"`
	// DeletedMediaIDs: the person who sent these files deleted them to free
	// storage (personal_storage.go).
	DeletedMediaIDs []string `json:"deletedMediaIds,omitempty" gorm:"-"`
	ID                  string   `json:"id" gorm:"primaryKey;size:80"`
	CompanyID           string   `json:"-" gorm:"index;uniqueIndex:message_send;uniqueIndex:message_order"`
	ConversationID      string   `json:"conversationId" gorm:"index;uniqueIndex:message_send;uniqueIndex:message_order"`
	SenderID            string   `json:"senderId" gorm:"uniqueIndex:message_send"`
	ClientMessageID     string   `json:"clientMessageId" gorm:"uniqueIndex:message_send"`
	RequestHash         string   `json:"-"`
	Body                string   `json:"body"`
	// Format names the body's grammar (T021): "" is legacy plain text and is
	// omitted, so older builds see the same JSON as before.
	Format    string `json:"format,omitempty" gorm:"not null;default:''"`
	ReplyToID string `json:"replyToId"`
	Sequence  int64  `json:"sequence" gorm:"uniqueIndex:message_order"`
	Revision  int64  `json:"revision"`
	Removed   bool   `json:"removed"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
	// T027.03: a forwarded copy records its source (migration 79). The raw
	// source columns are never serialized: each reader gets ForwardedFrom,
	// projected for what that reader can read (projectForwardSources).
	ForwardConversationID string          `json:"-" gorm:"size:80;not null;default:''"`
	ForwardMessageID      string          `json:"-" gorm:"size:80;not null;default:''"`
	ForwardSequence       int64           `json:"-" gorm:"not null;default:0"`
	ForwardSenderID       string          `json:"-" gorm:"size:80;not null;default:''"`
	ForwardCreatedAt      string          `json:"-" gorm:"not null;default:''"`
	ForwardOmittedMedia   int             `json:"-" gorm:"not null;default:0"`
	ForwardedFrom         *MessageForward `json:"forwardedFrom,omitempty" gorm:"-"`
	// Automation (T050) names the workflow that posted the message; the
	// sender is the workflow's publisher. Absent on a person's message.
	Automation *MessageAutomation `json:"automation,omitempty" gorm:"-"`
	// External labels an author from outside the company (T052).
	External *ExternalAuthor `json:"external,omitempty" gorm:"-"`
	// SearchText is the indexed words of the plain text (T023), written by
	// BeforeSave and never read back or serialized. NULL on rows written
	// before migration 76 until the search backfill fills them; queries fall
	// back to the body for those.
	SearchText string `json:"-" gorm:"column:search_text;->:false;<-"`
	// shownMedia counts the attachments projectMessages lets the caller see
	// (any kind); search's hasFile flag and filter read it.
	shownMedia int
}

// shownMediaStates are the attachment states a room shows (clean inline, or
// marked unavailable); every other state (reserved, uploaded and not yet
// scanned, rejected, purged) is never shown.
var shownMediaStates = []string{"clean", "unavailable"}

type MessageRevision struct {
	CompanyID      string `json:"-"`
	ConversationID string `json:"conversationId"`
	MessageID      string `json:"messageId" gorm:"primaryKey;size:80"`
	Revision       int64  `json:"revision" gorm:"primaryKey"`
	Body           string `json:"body"`
	Format         string `json:"format,omitempty" gorm:"not null;default:''"`
	Removed        bool   `json:"removed"`
	CreatedAt      string `json:"createdAt"`
}
type SendMessageInput struct {
	MentionIDs      []string `json:"mentionIds"`
	MentionAll      bool     `json:"mentionAll"`
	MediaIDs        []string `json:"mediaIds"`
	ClientMessageID string   `json:"clientMessageId"`
	Body            string   `json:"body"`
	ReplyToID       string   `json:"replyToId"`
	// Format is optional (T021). omitempty keeps the retry hash of a legacy
	// send identical to the hash stored before this field existed.
	Format string `json:"format,omitempty"`
}

func payloadHash(v any) string {
	b, _ := json.Marshal(v)
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}
func validateMessageBody(body string) error {
	if !utf8.ValidString(body) || strings.TrimSpace(body) == "" || utf8.RuneCountInString(body) > 10000 {
		return invalid("Messages require 1–10,000 Unicode characters.")
	}
	return nil
}
func scopedMessage(tx *gorm.DB, a *conversationScope, id string) (Message, error) {
	var m Message
	e := tx.Where("company_id = ? AND conversation_id = ? AND id = ? AND sequence >= ?", a.CompanyID, a.Conversation.ID, id, a.HistoryFromSequence).First(&m).Error
	if e == gorm.ErrRecordNotFound {
		return m, missing()
	}
	if e == nil && a.Role == externalScopeRole {
		// T052: an external guest reads no server notice and no reply in its
		// thread, by any path that loads one message (its media included).
		hidden, he := externalHidesMessage(tx, a.CompanyID, m)
		if he != nil {
			return Message{}, he
		}
		if hidden {
			return Message{}, missing()
		}
	}
	return m, e
}
func projectMessage(tx *gorm.DB, a *conversationScope, m Message) Message {
	return projectMessages(tx, a, []Message{m})[0]
}

// projectMessages projects rows for the caller: a tombstone carries no
// content, a reply keeps its parent only while the parent is visible to the
// caller (history window) and not removed, and only clean or unavailable,
// unexpired attachments of the message itself are inlined. Parents and
// attachments are each read in one query for the whole batch (T016.01), so a
// page costs a constant number of queries. Lookup errors fail closed (no
// parent, no media).
func projectMessages(tx *gorm.DB, a *conversationScope, rows []Message) []Message {
	parentIDs, mediaOwners := []string{}, []string{}
	for i := range rows {
		m := &rows[i]
		if m.Removed {
			m.Body = ""
			m.Format = ""
			m.ReplyToID = ""
			m.MediaIDs = []string{}
			m.Images = nil
			m.Recordings = nil
			m.Documents = nil
			m.MentionIDs = []string{}
			m.MentionAll = false
			m.ForwardConversationID = ""
		}
		if m.ReplyToID != "" {
			parentIDs = append(parentIDs, m.ReplyToID)
		}
		if len(m.MediaIDs) > 0 {
			mediaOwners = append(mediaOwners, m.ID)
		}
	}
	visibleParents := map[string]bool{}
	if len(parentIDs) > 0 {
		var parents []struct {
			ID      string
			Removed bool
		}
		if e := tx.Model(&Message{}).Select("id", "removed").Where("company_id = ? AND conversation_id = ? AND id IN ? AND sequence >= ?", a.CompanyID, a.Conversation.ID, parentIDs, a.HistoryFromSequence).Find(&parents).Error; e == nil {
			for _, parent := range parents {
				visibleParents[parent.ID] = !parent.Removed
			}
		}
	}
	media := map[string][]CommunicationMedia{}
	if len(mediaOwners) > 0 {
		var attachments []CommunicationMedia
		if e := tx.Select("id", "message_id", "file_name", "mime_type", "size", "duration_ms", "expires_at", "state", "deleted_by").Where("company_id=? AND conversation_id=? AND message_id IN ? AND (state IN ? OR deleted_by<>?)", a.CompanyID, a.Conversation.ID, mediaOwners, shownMediaStates, "").Find(&attachments).Error; e == nil {
			for _, attachment := range attachments {
				media[attachment.MessageID] = append(media[attachment.MessageID], attachment)
			}
		}
	}
	forwards := projectForwardSources(tx, a, rows)
	automations := projectAutomations(tx, a.CompanyID, rows)
	labelExternalAuthors(tx, a.CompanyID, rows)
	now := time.Now()
	for i := range rows {
		m := &rows[i]
		m.ForwardedFrom = forwards[m.ID]
		m.Automation = automations[m.ID]
		if m.ReplyToID != "" && !visibleParents[m.ReplyToID] {
			m.ReplyToID = ""
		}
		for _, attachment := range media[m.ID] {
			if !in(attachment.ID, m.MediaIDs...) {
				continue
			}
			if attachment.DeletedBy != "" {
				m.DeletedMediaIDs = append(m.DeletedMediaIDs, attachment.ID)
				continue
			}
			if expiry, e := time.Parse(time.RFC3339Nano, attachment.ExpiresAt); e == nil && now.Before(expiry) {
				m.shownMedia++
				if attachment.State == "unavailable" {
					m.UnavailableMediaIDs = append(m.UnavailableMediaIDs, attachment.ID)
				} else {
					m.addInlineMedia(attachment)
				}
			}
		}
	}
	return rows
}

func (m *Message) addInlineMedia(attachment CommunicationMedia) {
	if in(attachment.MimeType, communicationImageTypes...) {
		m.Images = append(m.Images, MessageImage{ID: attachment.ID, FileName: attachment.FileName})
	} else if kind, _ := attachment.recordingType(); kind != "" {
		m.Recordings = append(m.Recordings, MessageRecording{ID: attachment.ID, FileName: attachment.FileName, Kind: kind, Size: attachment.Size, DurationMs: attachment.DurationMs})
	} else {
		m.Documents = append(m.Documents, MessageDocument{ID: attachment.ID, FileName: attachment.FileName, Kind: documentKind(attachment.MimeType), Size: attachment.Size})
	}
}
func (s *Server) sendMessage(w http.ResponseWriter, r *http.Request) error {
	var input SendMessageInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !clean(input.ClientMessageID, 100) {
		return invalid("A durable client message ID up to 100 characters is required.")
	}
	if input.MentionIDs == nil {
		input.MentionIDs = []string{}
	}
	if input.MediaIDs == nil {
		input.MediaIDs = []string{}
	}
	if len(input.MediaIDs) > 10 {
		return invalid("Attach at most 10 media objects.")
	}
	if e := validateMessageContent(input.Format, input.Body); e != nil {
		return e
	}
	var result Message
	e := s.withChatTransaction(r, input.MentionIDs, func(tx *gorm.DB, a *conversationScope) error {
		var e error
		result, _, e = s.postMessage(tx, a, outgoingMessage{Input: input, Hash: payloadHash(input)})
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"message": result})
}

// outgoingMessage is one new message for postMessage. Hash is its retry
// identity (the payload hash of a normal send). Forward, when set, makes the
// message a forwarded copy (T027.03).
type outgoingMessage struct {
	Input   SendMessageInput
	Hash    string
	Forward *Message
}

// postMessage is the one send path (T027): an interactive send, a scheduled
// dispatch and a forward all go through it, so a delivered scheduled message
// or forward is stored, sequenced, retried and fanned out exactly like a
// normal send. The caller holds the room lock (withCommunicationTransaction
// or the scheduled dispatch) and has validated the content. created reports
// whether a new message was written (false for an idempotent retry).
func (s *Server) postMessage(tx *gorm.DB, a *conversationScope, out outgoingMessage) (Message, bool, error) {
	input := out.Input
	if input.MentionIDs == nil {
		input.MentionIDs = []string{}
	}
	if input.MediaIDs == nil {
		input.MediaIDs = []string{}
	}
	if !a.canPost() {
		return Message{}, false, denied()
	}
	var old Message
	e := tx.Where("company_id = ? AND conversation_id = ? AND sender_id = ? AND client_message_id = ?", a.CompanyID, a.Conversation.ID, a.UserID, input.ClientMessageID).First(&old).Error
	if e == nil {
		if old.RequestHash != out.Hash {
			return Message{}, false, conflict()
		}
		if old.Sequence < a.HistoryFromSequence {
			return Message{}, false, missing()
		}
		return projectMessage(tx, a, old), false, nil
	}
	if e != gorm.ErrRecordNotFound {
		return Message{}, false, e
	}
	if e := verifyMentions(tx, a, input); e != nil {
		return Message{}, false, e
	}
	var parent *Message
	if input.ReplyToID != "" {
		p, e := scopedMessage(tx, a, input.ReplyToID)
		if e != nil {
			return Message{}, false, e
		}
		if p.Removed {
			return Message{}, false, missing()
		}
		parent = &p
	}
	media := []CommunicationMedia{}
	seen := map[string]bool{}
	for _, id := range input.MediaIDs {
		if seen[id] {
			return Message{}, false, invalid("Media references must be unique.")
		}
		seen[id] = true
		m, e := s.media(tx, a, id)
		if e != nil {
			return Message{}, false, e
		}
		if m.UserID != a.UserID || m.MessageID != "" || m.State != "clean" {
			return Message{}, false, missing()
		}
		media = append(media, m)
	}

	result := Message{MentionIDs: input.MentionIDs, MentionAll: input.MentionAll, MediaIDs: input.MediaIDs, ID: newID("msg"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, SenderID: a.UserID, ClientMessageID: input.ClientMessageID, RequestHash: out.Hash, Body: input.Body, Format: input.Format, ReplyToID: input.ReplyToID, Sequence: a.Conversation.NextSequence + 1, Revision: 1, CreatedAt: nowString(), UpdatedAt: nowString()}
	if f := out.Forward; f != nil {
		result.ForwardConversationID, result.ForwardMessageID, result.ForwardSequence = f.ForwardConversationID, f.ForwardMessageID, f.ForwardSequence
		result.ForwardSenderID, result.ForwardCreatedAt, result.ForwardOmittedMedia = f.ForwardSenderID, f.ForwardCreatedAt, f.ForwardOmittedMedia
	}
	if e := tx.Create(&result).Error; e != nil {
		return Message{}, false, e
	}
	expiresAt := ""
	if len(media) > 0 {
		// T051: the room's file retention (the deployment default until set).
		var e error
		if expiresAt, e = s.fileExpiry(tx, a.CompanyID, a.Conversation.ID, time.Now()); e != nil {
			return Message{}, false, e
		}
	}
	for _, m := range media {
		if e := tx.Model(&CommunicationMedia{}).Where("company_id=? AND id=?", a.CompanyID, m.ID).Updates(map[string]any{"message_id": result.ID, "history_sequence": result.Sequence, "expires_at": expiresAt}).Error; e != nil {
			return Message{}, false, e
		}
		result.addInlineMedia(m)
	}

	if e := tx.Create(&MessageRevision{CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, MessageID: result.ID, Revision: 1, Body: result.Body, Format: result.Format, CreatedAt: result.CreatedAt}).Error; e != nil {
		return Message{}, false, e
	}
	a.Conversation.NextSequence = result.Sequence
	// T022: thread summary, forum topic and participation (same commit), for
	// every send path: interactive, scheduled dispatch and forward.
	if e := recordThreadMessage(tx, a, result, parent); e != nil {
		return Message{}, false, e
	}
	if e := appendCommunicationEvent(tx, a, "message_created", result.ID, result.Sequence); e != nil {
		return Message{}, false, e
	}
	if result.ForwardConversationID != "" {
		result.ForwardedFrom = projectForwardSources(tx, a, []Message{result})[result.ID]
	}
	return result, true, nil
}

// narrowMentions applies an edit's mentions: only people already mentioned
// may stay, and @everyone may only be dropped (T021.02).
func narrowMentions(m *Message, ids *[]string, all *bool) error {
	if ids != nil {
		kept := []string{}
		seen := map[string]bool{}
		for _, id := range *ids {
			if seen[id] || !in(id, m.MentionIDs...) {
				return invalid("An edit can only remove mentions.")
			}
			seen[id] = true
			kept = append(kept, id)
		}
		m.MentionIDs = kept
	}
	if all != nil {
		if *all && !m.MentionAll {
			return invalid("An edit can only remove mentions.")
		}
		m.MentionAll = *all
	}
	return nil
}

// saveMessageRevision writes a changed or removed message with its history row.
func saveMessageRevision(tx *gorm.DB, m *Message, mentionsBefore []string) error {
	m.Revision++
	m.UpdatedAt = nowString()
	if e := tx.Save(m).Error; e != nil {
		return e
	}
	if e := tx.Create(&MessageRevision{CompanyID: m.CompanyID, ConversationID: m.ConversationID, MessageID: m.ID, Revision: m.Revision, Body: m.Body, Format: m.Format, Removed: m.Removed, CreatedAt: m.UpdatedAt}).Error; e != nil {
		return e
	}
	// T022: a removal, or an edit that changes mentions, recomputes the
	// thread from its live messages (count, newest reply, participation).
	if m.Removed || !sameStringSet(mentionsBefore, m.MentionIDs) {
		if e := refreshThreadOf(tx, m.CompanyID, m.ConversationID, m.ID, m.ReplyToID); e != nil {
			return e
		}
	}
	return nil
}

func (s *Server) editMessage(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedRevision int64   `json:"expectedRevision"`
		Body             *string `json:"body"`
		Removed          bool    `json:"removed"`
		// T021: optional. An absent format keeps the message's format (an
		// older build edits the readable source); mentions may only narrow,
		// so an edit never notifies or reveals anyone new.
		Format     *string   `json:"format"`
		MentionIDs *[]string `json:"mentionIds"`
		MentionAll *bool     `json:"mentionAll"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var result Message
	e := s.withChatTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		action := roomSend
		if input.Removed {
			action = roomRemoveOwn
		}
		if !a.can(action) {
			return denied()
		}
		m, e := scopedMessage(tx, a, r.PathValue("mid"))
		if e != nil {
			return e
		}
		if m.SenderID != a.UserID && !(input.Removed && a.canManage()) {
			return denied()
		}
		if m.Removed {
			return missing()
		}
		if input.ExpectedRevision != m.Revision {
			return conflict()
		}
		// T027.03: a forwarded copy keeps the source's words; it may be
		// removed, never rewritten under the source reference.
		if !input.Removed && m.ForwardConversationID != "" {
			return invalid("A forwarded message cannot be edited. Remove it and forward again.")
		}
		if !input.Removed && m.Format == meetingInvitationMessage {
			return invalid("Edit the meeting to change its invitation.")
		}
		// T050: an automated message keeps the workflow's words, so nobody
		// can put their own under its name.
		if !input.Removed {
			automated, e := automationAuthored(tx, a.CompanyID, m.ID)
			if e != nil {
				return e
			}
			if automated {
				return invalid("An automated message cannot be edited. Remove it instead.")
			}
		}
		kind := "message_edited"
		mentionsBefore := append([]string{}, m.MentionIDs...)
		if input.Removed {
			m.Body = ""
			m.Format = ""
			m.Removed = true
			kind = "message_removed"
			// Nobody can open the files of a removed message, so they stop using
			// the storage of their sender. A hold still keeps the bytes
			// (RunMediaCleanup).
			if len(m.MediaIDs) > 0 {
				if e := tx.Model(&CommunicationMedia{}).Where("company_id=? AND message_id=? AND state<>?", m.CompanyID, m.ID, "purged").Update("expires_at", nowString()).Error; e != nil {
					return e
				}
			}
		} else {
			if input.Body == nil {
				return invalid("Supply a message body.")
			}
			format := m.Format
			if input.Format != nil {
				format = *input.Format
			}
			if e := validateMessageContent(format, *input.Body); e != nil {
				return e
			}
			if e := narrowMentions(&m, input.MentionIDs, input.MentionAll); e != nil {
				return e
			}
			m.Body = *input.Body
			m.Format = format
		}
		if e := saveMessageRevision(tx, &m, mentionsBefore); e != nil {
			return e
		}
		result = projectMessage(tx, a, m)
		return appendCommunicationEvent(tx, a, kind, m.ID, m.Sequence)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"message": result})
}
