package platform

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
)

// M7-T03: small additions to chat messages for the mobile app. Every new field
// is optional, so older clients read the same messages as before.

// ---- Reactions ----

const (
	maxReactionBytes = 64
	// maxMessageEmoji bounds how many different emoji one message collects.
	maxMessageEmoji = 50
)

// The pieces of the one-emoji rule. shared/communication/reactions.ts holds the
// same pieces for web and phone (contract-tested).
const (
	reactionSkin       = `[\x{1F3FB}-\x{1F3FF}]`
	reactionPicture    = `[\x{1F004}\x{1F0CF}\x{1F18E}\x{1F191}-\x{1F19A}\x{1F201}-\x{1F251}\x{1F300}-\x{1F64F}\x{1F680}-\x{1F6FF}\x{1F7E0}-\x{1F7F0}\x{1F900}-\x{1F9FF}\x{1FA70}-\x{1FAFF}]`
	reactionOldPicture = `[\x{231A}\x{231B}\x{23E9}-\x{23EC}\x{23F0}\x{23F3}\x{25FD}\x{25FE}\x{2614}\x{2615}\x{2648}-\x{2653}\x{267F}\x{2693}\x{26A1}\x{26AA}\x{26AB}\x{26BD}\x{26BE}\x{26C4}\x{26C5}\x{26CE}\x{26D4}\x{26EA}\x{26F2}\x{26F3}\x{26F5}\x{26FA}\x{26FD}\x{2705}\x{270A}\x{270B}\x{2728}\x{274C}\x{274E}\x{2753}-\x{2755}\x{2757}\x{2795}-\x{2797}\x{27B0}\x{27BF}\x{2B1B}\x{2B1C}\x{2B50}\x{2B55}]`
	// A sign is an emoji only with the picture mark or a skin colour.
	reactionSign = `[\x{A9}\x{AE}\x{203C}\x{2049}\x{2122}\x{2139}\x{2190}-\x{2BFF}\x{3030}\x{303D}\x{3297}\x{3299}\x{1F170}-\x{1F17F}]`
	// What may follow a joining mark, so two whole emoji never pass as one.
	reactionJoined = `[\x{2194}\x{2195}\x{2620}\x{2640}\x{2642}\x{2695}\x{2696}\x{26A7}\x{2708}\x{2744}\x{2764}\x{27A1}\x{2B1B}\x{1F308}\x{1F32B}\x{1F33E}\x{1F373}\x{1F37C}\x{1F384}\x{1F393}\x{1F3A4}\x{1F3A8}\x{1F3EB}\x{1F3ED}\x{1F430}\x{1F466}-\x{1F469}\x{1F48B}\x{1F4A5}\x{1F4A8}\x{1F4AB}\x{1F4BB}\x{1F4BC}\x{1F525}\x{1F527}\x{1F52C}\x{1F5E8}\x{1F680}\x{1F692}\x{1F7E9}\x{1F7EB}\x{1F91D}\x{1F9AF}-\x{1F9B3}\x{1F9BA}\x{1F9BC}\x{1F9BD}\x{1F9D1}\x{1F9D2}\x{1FA70}\x{1FA79}\x{1FAEF}]`
)

// reactionPattern is, in this order: the flags of England, Scotland and Wales,
// the flags of countries, number keys, and a picture with its joined parts.
var reactionPattern = regexp.MustCompile(`^(?:` +
	`\x{1F3F4}[\x{E0020}-\x{E007E}]+\x{E007F}` +
	`|[\x{1F1E6}-\x{1F1FF}]{2}` +
	`|[0-9#*]\x{FE0F}?\x{20E3}` +
	`|(?:(?:` + reactionPicture + `|` + reactionOldPicture + `)\x{FE0F}?` + reactionSkin + `?|` + reactionSign + `(?:\x{FE0F}` + reactionSkin + `?|` + reactionSkin + `))` +
	`(?:\x{200D}` + reactionJoined + `\x{FE0F}?` + reactionSkin + `?){0,4}` +
	`)$`)

// reactionEmoji returns the emoji a reaction is stored with, or false when the
// text is not exactly one emoji. The first seven reactions keep one spelling,
// with or without the picture mark.
func reactionEmoji(text string) (string, bool) {
	if len(text) > maxReactionBytes {
		return "", false
	}
	plain := strings.ReplaceAll(text, "\uFE0F", "")
	for _, known := range communicationReactionEmoji {
		if plain == strings.ReplaceAll(known, "\uFE0F", "") {
			return known, true
		}
	}
	return text, reactionPattern.MatchString(text)
}

// sortReactions puts the first seven reactions in display order, then the rest.
func sortReactions(rows []communicationReactionSummary) {
	rank := func(emoji string) int {
		if i := slices.Index(communicationReactionEmoji, emoji); i >= 0 {
			return i
		}
		return len(communicationReactionEmoji)
	}
	sort.Slice(rows, func(i, j int) bool {
		if a, b := rank(rows[i].Emoji), rank(rows[j].Emoji); a != b {
			return a < b
		}
		return rows[i].Emoji < rows[j].Emoji
	})
}

// reactionHasRoom refuses one more different emoji on a full message. The
// caller holds the room lock.
func reactionHasRoom(tx *gorm.DB, a *conversationScope, messageID, emoji string) error {
	var used []string
	if e := tx.Model(&CommunicationReaction{}).Where("company_id=? AND conversation_id=? AND message_id=?", a.CompanyID, a.Conversation.ID, messageID).Distinct().Pluck("emoji", &used).Error; e != nil {
		return e
	}
	if len(used) >= maxMessageEmoji && !in(emoji, used...) {
		return invalid("This message has the largest number of different reactions. Choose one of them.")
	}
	return nil
}

// ---- Message list ----

// MessageTask is a task that was made from a message or that names it as its
// source. A reader gets only tasks the reader may open.
type MessageTask struct {
	ID   string `json:"id"`
	Code string `json:"code"`
}

const maxMessageTasks = 20

// addMessageExtras adds reactions and linked tasks to projected rows. The
// number of queries does not grow with the page. Guests from outside the
// company get neither.
func addMessageExtras(tx *gorm.DB, a *conversationScope, rows []Message) error {
	ids, index := []string{}, map[string]int{}
	for i := range rows {
		if !rows[i].Removed {
			ids = append(ids, rows[i].ID)
			index[rows[i].ID] = i
		}
	}
	if len(ids) == 0 || a.Role == externalScopeRole {
		return nil
	}
	var reactions []struct {
		MessageID string
		Emoji     string
		Total     int64
		Mine      int64
	}
	if e := tx.Model(&CommunicationReaction{}).Select("message_id, emoji, COUNT(*) AS total, SUM(CASE WHEN user_id=? THEN 1 ELSE 0 END) AS mine", a.UserID).
		Where("company_id=? AND conversation_id=? AND message_id IN ?", a.CompanyID, a.Conversation.ID, ids).
		Group("message_id, emoji").Scan(&reactions).Error; e != nil {
		return e
	}
	for _, row := range reactions {
		m := &rows[index[row.MessageID]]
		m.Reactions = append(m.Reactions, communicationReactionSummary{Emoji: row.Emoji, Count: row.Total, Reacted: row.Mine > 0})
	}
	for i := range rows {
		sortReactions(rows[i].Reactions)
	}
	return addMessageTasks(tx, a, rows, ids, index)
}

func addMessageTasks(tx *gorm.DB, a *conversationScope, rows []Message, ids []string, index map[string]int) error {
	var links []struct {
		MessageID string
		TaskID    string
	}
	if e := tx.Raw(`SELECT message_id, task_id FROM communication_work_sources WHERE company_id=? AND conversation_id=? AND message_id IN ?
UNION SELECT anchor_message_id AS message_id, task_id FROM communication_actions WHERE company_id=? AND conversation_id=? AND anchor_message_id IN ?`,
		a.CompanyID, a.Conversation.ID, ids, a.CompanyID, a.Conversation.ID, ids).Scan(&links).Error; e != nil {
		return e
	}
	if len(links) == 0 {
		return nil
	}
	work, e := communicationWorkAccess(tx, a)
	if e != nil {
		return e
	}
	messages, taskIDs := map[string][]string{}, []string{}
	for _, link := range links {
		if messages[link.TaskID] == nil {
			taskIDs = append(taskIDs, link.TaskID)
		}
		messages[link.TaskID] = append(messages[link.TaskID], link.MessageID)
	}
	var tasks []Task
	if e := taskReadQuery(tx, work).Select("id", "code").Where("id IN ?", taskIDs).Order("created_at, id").Find(&tasks).Error; e != nil {
		return e
	}
	for _, t := range tasks {
		for _, id := range messages[t.ID] {
			if m := &rows[index[id]]; len(m.Tasks) < maxMessageTasks {
				m.Tasks = append(m.Tasks, MessageTask{ID: t.ID, Code: t.Code})
			}
		}
	}
	return nil
}

// ---- Documents and voice notes ----

// maxMediaDurationMs mirrors the database check on communication_media.duration_ms.
const maxMediaDurationMs = 24 * 60 * 60 * 1000

// MessageDocument is an attachment that is neither a picture nor a recording.
type MessageDocument struct {
	ID       string `json:"id"`
	FileName string `json:"fileName"`
	// Kind is pdf, word, excel, csv, text or file.
	Kind string `json:"kind"`
	Size int64  `json:"size"`
}

func documentKind(mimeType string) string {
	base, _, _ := strings.Cut(mimeType, ";")
	switch base {
	case "application/pdf":
		return "pdf"
	case officeKinds[".docx"].mime:
		return "word"
	case officeKinds[".xlsx"].mime:
		return "excel"
	case "text/csv":
		return "csv"
	case "text/plain":
		return "text"
	}
	return "file"
}

// officeKind is one accepted Office format: its type, and the type its main
// part declares inside the file. A file with macros declares another one.
type officeKind struct{ mime, main string }

var officeKinds = map[string]officeKind{
	".xlsx": {"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"},
	".docx": {"application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"},
}

const (
	maxOfficeParts     = 10000
	maxOfficeTypesSize = 1 << 20
)

func isOfficeFile(name string) bool {
	_, known := officeKinds[strings.ToLower(filepath.Ext(name))]
	return known
}

func officeRefused() error {
	return invalid("This is not a valid Excel (.xlsx) or Word (.docx) file. Files with macros or a password are not accepted.")
}

// officeType recognises an Excel or Word file by its content: a ZIP archive
// from its first byte, whose list of parts declares the main part of exactly
// this format and which holds no macros. Only the list of parts is unpacked.
func officeType(name string, content []byte) (string, error) {
	kind, known := officeKinds[strings.ToLower(filepath.Ext(name))]
	if !known || !bytes.HasPrefix(content, []byte("PK\x03\x04")) {
		return "", officeRefused()
	}
	archive, e := zip.NewReader(bytes.NewReader(content), int64(len(content)))
	if e != nil || len(archive.File) > maxOfficeParts {
		return "", officeRefused()
	}
	types := ""
	for _, part := range archive.File {
		path := strings.ToLower(part.Name)
		if strings.HasSuffix(path, "vbaproject.bin") {
			return "", officeRefused()
		}
		if path != "[content_types].xml" {
			continue
		}
		reader, e := part.Open()
		if e != nil {
			return "", officeRefused()
		}
		list, e := io.ReadAll(io.LimitReader(reader, maxOfficeTypesSize))
		_ = reader.Close()
		if e != nil {
			return "", officeRefused()
		}
		types += string(list)
	}
	if !strings.Contains(types, kind.main) {
		return "", officeRefused()
	}
	return kind.mime, nil
}

// ---- Forwarded files ----

// forwardCopy is one file of a forwarded message: the source, and the own copy
// for the new chat with its own bytes, scan and time to live.
type forwardCopy struct{ source, own CommunicationMedia }

func forwardStoreUnavailable() error {
	return &apiError{Status: 503, Code: "media_store_unavailable", Message: "The files could not be copied right now. Try again."}
}

// forwardableMedia are the files of source that can still be opened in its
// room. src is the forwarder's scope there.
func (s *Server) forwardableMedia(tx *gorm.DB, src *conversationScope, source Message) ([]CommunicationMedia, error) {
	out := []CommunicationMedia{}
	for _, id := range source.MediaIDs {
		m, e := s.media(tx, src, id)
		if ok, e := readable(e); e != nil {
			return nil, e
		} else if ok && m.State == "clean" && m.MessageID == source.ID {
			out = append(out, m)
		}
	}
	return out, nil
}

// copyForwardFiles reserves and fills own copies of the source's files before
// the message is posted, because storage and scanner never run inside a
// transaction. A repeated request whose message exists copies nothing.
func (s *Server) copyForwardFiles(r *http.Request, input forwardInput) ([]forwardCopy, error) {
	copies := []forwardCopy{}
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		source, src, _, e := s.authorizeForward(tx, a, input)
		if e != nil {
			return e
		}
		var sent int64
		if e := tx.Model(&Message{}).Where("company_id=? AND conversation_id=? AND sender_id=? AND client_message_id=?", a.CompanyID, a.Conversation.ID, a.UserID, input.ClientMessageID).Count(&sent).Error; e != nil || sent > 0 {
			return e
		}
		files, e := s.forwardableMedia(tx, src, source)
		if e != nil || len(files) == 0 {
			return e
		}
		if s.opts.MediaStore == nil || s.opts.MediaScanner == nil {
			return &apiError{Status: 503, Code: "media_unconfigured", Message: "Media storage is not configured."}
		}
		if tx.Dialector.Name() == "postgres" {
			if e := tx.Exec("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", a.CompanyID+":media-quota").Error; e != nil {
				return e
			}
		}
		var size int64
		for _, m := range files {
			size += m.Size
		}
		if e := mediaQuotaHolds(tx, s, a.CompanyID, a.UserID, size); e != nil {
			return e
		}
		expires := time.Now().UTC().Add(time.Duration(s.opts.UnusedUploadHours) * time.Hour).Format(time.RFC3339Nano)
		for _, m := range files {
			own := CommunicationMedia{ID: newID("med"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, UserID: a.UserID, HistorySequence: a.Conversation.NextSequence + 1, FileName: m.FileName, Size: m.Size, SHA256: m.SHA256, DurationMs: m.DurationMs, State: "reserved", CreatedAt: nowString(), ExpiresAt: expires}
			if e := tx.Create(&own).Error; e != nil {
				return e
			}
			copies = append(copies, forwardCopy{source: m, own: own})
		}
		return nil
	})
	if e != nil {
		return nil, e
	}
	for i := range copies {
		if e := s.fillForwardCopy(r.Context(), &copies[i]); e != nil {
			s.discardForwardCopies(r.Context(), copies)
			return nil, e
		}
	}
	return copies, nil
}

// fillForwardCopy copies the bytes, verified against the recorded size, hash
// and type, and scans the copy.
func (s *Server) fillForwardCopy(ctx context.Context, c *forwardCopy) error {
	owned := withMediaCompany(ctx, c.own.CompanyID)
	reader, e := s.opts.MediaStore.Open(owned, c.source.ID)
	if errors.Is(e, fs.ErrNotExist) {
		return mediaUnavailable()
	}
	if e != nil {
		return forwardStoreUnavailable()
	}
	verifier := &mediaUploadVerifier{source: reader, hash: sha256.New(), expected: c.own}
	e = s.opts.MediaStore.Put(owned, c.own.ID, verifier)
	_ = reader.Close()
	if e != nil {
		var rejected *apiError
		if errors.As(e, &rejected) {
			return mediaUnavailable()
		}
		return forwardStoreUnavailable()
	}
	c.own.MimeType = verifier.kind
	copied, e := s.opts.MediaStore.Open(owned, c.own.ID)
	if e != nil {
		return forwardStoreUnavailable()
	}
	e = s.opts.MediaScanner.Scan(ctx, copied)
	_ = copied.Close()
	if errors.Is(e, ErrMediaScanRejected) {
		return invalid("Media scanning rejected a file of this message. It was not forwarded.")
	}
	if e != nil {
		slog.Warn("media scanner unavailable; forward not sent", "company", c.own.CompanyID, "conversation", c.own.ConversationID, "media", c.own.ID)
		return &apiError{Status: 503, Code: "media_scanner_unavailable", Message: "The file scanner is temporarily unavailable. Nothing was forwarded; try again in a moment."}
	}
	return nil
}

// releaseForwardCopies makes the scanned copies attachable, in the transaction
// that posts the message, only while each source is still open to the forwarder.
func (s *Server) releaseForwardCopies(tx *gorm.DB, a, src *conversationScope, source Message, copies []forwardCopy) ([]string, error) {
	ids := []string{}
	if len(copies) == 0 {
		return ids, nil
	}
	if e := mediaQuotaHolds(tx, s, a.CompanyID, a.UserID, 0); e != nil {
		return nil, e
	}
	for _, c := range copies {
		m, e := s.media(tx, src, c.source.ID)
		if e != nil {
			return nil, e
		}
		if m.State != "clean" || m.MessageID != source.ID || m.SHA256 != c.own.SHA256 {
			return nil, missing()
		}
		update := tx.Model(&CommunicationMedia{}).Where("company_id=? AND id=? AND state=? AND message_id=?", a.CompanyID, c.own.ID, "reserved", "").Updates(map[string]any{"state": "clean", "mime_type": c.own.MimeType})
		if update.Error != nil {
			return nil, update.Error
		}
		if update.RowsAffected != 1 {
			return nil, conflict()
		}
		if e := mediaUploadAudit(tx, c.own, a.UserID, "connect_media_scanned", map[string]any{"state": "reserved"}, map[string]any{"state": "clean", "sha256": c.own.SHA256, "size": c.own.Size}); e != nil {
			return nil, e
		}
		ids = append(ids, c.own.ID)
	}
	return ids, nil
}

// forwardBody is the text of the copy. A message that is only a file can carry
// the file's ID as its text; the copy then names its own file.
func forwardBody(body string, copies []forwardCopy) string {
	for _, c := range copies {
		if body == c.source.ID {
			return c.own.ID
		}
	}
	return body
}

// discardForwardCopies removes copies that no message uses, with their bytes.
func (s *Server) discardForwardCopies(ctx context.Context, copies []forwardCopy) {
	ctx = context.WithoutCancel(ctx)
	for _, c := range copies {
		update := s.db.WithContext(ctx).Model(&CommunicationMedia{}).Where("company_id=? AND id=? AND message_id=? AND state<>?", c.own.CompanyID, c.own.ID, "", "purged").Update("state", "purged")
		if update.Error != nil {
			slog.Warn("unused forward copy not purged; expiry removes it", "media", c.own.ID)
		} else if update.RowsAffected == 1 {
			s.discardMediaBytes(ctx, c.own, CommunicationMediaUpload{})
		}
	}
}
